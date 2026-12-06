import { ActivityStore } from "./src/activity-store.js";
import { retainedMessageKeys, snapshotMessages } from "./src/retained-messages.js";
import { CompactController } from "./src/controller.js";
import { IntentDecorator } from "./src/intent.js";
import { installRegistryBridge } from "./src/registry-bridge.js";
import { nestedResultReceipt, saveDisplayPayload, toolStartReceipt } from "./src/activity-journal.js";
import { addPublicActivityGuideline } from "./src/thinking-intent.js";
import { turnIntentGuideline } from "./src/turn-intent.js";
import { messages, requestLanguage, resolveLanguage, resolveLanguageMode } from "./src/locale.js";

export default function mindfold(pi) {
  const mode = resolveLanguageMode();
  const language = resolveLanguage();
  const store = new ActivityStore({ language, languageMode: mode });
  const controller = new CompactController(store);
  const decorator = new IntentDecorator({ language });
  const registryBridge = installRegistryBridge(decorator, (registry) => { controller.definitions = registry ?? new Map(); });

  const restore = (_event, ctx) => {
    controller.clear();
    const entries = ctx.sessionManager.buildContextEntries();
    store.restore(entries, ctx.sessionManager.getSessionDir());
    for (const entry of entries) if (entry.type === "message" && entry.message.role === "assistant") controller.rememberToolSegments(entry.message);
    controller.attach(ctx);
  };
  pi.on("session_start", restore);
  pi.on("session_tree", restore);
  pi.on("session_compact", (_event, ctx) => {
    const previous = store.current;
    const active = Boolean(previous && !previous.settled);
    const override = active ? controller.recordOverrides.get(previous) : undefined;
    const stages = active ? (previous.stages ?? []).filter((stage) => controller.stageOverrides.has(stage.id))
      .map((stage) => ({ key: stage.boundaryKey ?? stage.firstMessageKey,
        tools: [...store.calls.values()].filter((call) => call.stage === stage).map((call) => call.id),
        value: controller.stageOverrides.get(stage.id) })) : undefined;
    const evidence = active ? snapshotMessages(store.assistantSources, store.assistantEntryIds) : undefined;
    const callIds = active ? new Set([...store.calls.values()].filter((call) => call.group === previous).map((call) => call.id)) : undefined;
    const tools = active ? new Set(controller.expandedTools) : undefined;
    const thinking = active ? new Set(controller.expandedThinking) : undefined;
    const keys = active ? new Set([...store.messages].filter(([, group]) => group === previous).map(([key]) => key)) : undefined;
    restore(_event, ctx);
    if (active && store.current) {
      const mapping = retainedMessageKeys(evidence, snapshotMessages(store.assistantSources, store.assistantEntryIds));
      const retained = [...mapping].some(([oldKey, newKey]) => keys.has(oldKey) && store.messages.get(newKey) === store.current)
        || [...callIds].some((id) => store.calls.get(id)?.group === store.current);
      if (!retained) return;
      store.current.settled = false;
      store.current.startedAt = previous.startedAt;
      if (override !== undefined) controller.recordOverrides.set(store.current, override);
      const stageChoices = new Map();
      for (const choice of stages) {
        const mappedKey = mapping.get(choice.key);
        // A removed boundary must not transfer its choice to another stage.
        // Only genuinely message-free stages may use stable tool-call anchors.
        const targets = choice.key !== undefined
          ? store.current.stages.filter((stage) => mappedKey !== undefined && (stage.boundaryKey ?? stage.firstMessageKey) === mappedKey)
          : [...new Set(choice.tools.map((id) => store.calls.get(id)).filter((call) => call?.group === store.current).map((call) => call.stage))];
        if (targets.length !== 1) continue;
        const choices = stageChoices.get(targets[0]) ?? [];
        choices.push(choice.value); stageChoices.set(targets[0], choices);
      }
      for (const [stage, choices] of stageChoices) if (choices.length === 1) controller.stageOverrides.set(stage.id, choices[0]);
      for (const id of tools) if (store.calls.get(id)?.group === store.current) controller.expandedTools.add(id);
      for (const key of thinking) {
        const nextKey = mapping.get(key);
        if (keys.has(key) && nextKey !== undefined && store.messages.get(nextKey) === store.current) controller.expandedThinking.add(nextKey);
      }
    }
  });
  pi.on("before_agent_start", (event) => {
    const next = requestLanguage(event.prompt, mode, store.language);
    const changed = next !== decorator.language;
    const replacements = decorator.setLanguage(next);
    if (changed) {
      registryBridge.refresh();
      // The event holds a snapshot taken before the registry refresh. Update only
      // our guidelines so earlier handlers' other prompt edits remain intact.
      for (const guidelines of Object.values(event.systemPromptOptions?.toolGuidelines ?? {})) {
        for (let i = 0; i < guidelines.length; i++) guidelines[i] = replacements.get(guidelines[i]) ?? guidelines[i];
      }
    }
    store.language = next;
    if (!store.current || store.current.settled) store.begin();
    store.current.language = next;
    if (typeof event.prompt === "string") store.current.prompt ??= event.prompt;
    addPublicActivityGuideline(event, next);
    if (event.systemPromptOptions && !store.current.intentSummary) {
      const guideline = turnIntentGuideline(next);
      if (!event.systemPromptOptions.promptGuidelines.includes(guideline)) event.systemPromptOptions.promptGuidelines.push(guideline);
    }
  });
  pi.on("message_start", (event) => {
    if (event.message.role === "user") {
      if (store.current?.finalResponse) store.begin();
      store.user(event.message);
    }
    if (event.message.role === "assistant") {
      store.assistant(event.message, true, true);
      controller.rememberToolSegments(event.message);
    }
    controller.changed();
  });
  pi.on("message_update", (event) => {
    if (event.message.role !== "assistant") return;
    const type = event.assistantMessageEvent.type;
    if (type === "thinking_start") store.startThinking(event.message);
    else store.assistant(event.message, type === "thinking_delta", false, false);
    controller.rememberToolSegments(event.message);
    if (type === "text_start" || type === "text_delta" || type === "text_end") {
      store.text(event.message, { complete: type === "text_end" });
    }
    controller.changed();
  });
  pi.on("message_end", (event) => {
    if (event.message.role === "assistant") {
      const group = store.assistant(event.message);
      controller.rememberToolSegments(event.message);
      const finished = ["stop", "aborted", "error", "length"].includes(event.message.stopReason);
      store.text(event.message, { complete: true, finished });
      if (group?.intentSummary && !group.savedIntentSummary) {
        pi.appendEntry("mindfold.turn-intent", { summary: group.intentSummary });
        group.savedIntentSummary = true;
      }
      if (finished && group) group.finalResponse = true;
    }
    controller.changed();
  });
  pi.on("tool_execution_start", (event, ctx) => {
    const call = store.startTool(event);
    pi.appendEntry("mindfold.tool-start", saveDisplayPayload(toolStartReceipt(event), ctx.sessionManager.getSessionDir()));
    controller.startNested(call);
    controller.changed();
  });
  pi.on("tool_execution_update", (event) => {
    controller.updateNested(store.result(event, true));
    controller.changed();
  });
  pi.on("tool_execution_end", (event, ctx) => {
    if (event.parentToolCallId) pi.appendEntry("mindfold.nested", saveDisplayPayload(nestedResultReceipt(event), ctx.sessionManager.getSessionDir()));
    controller.updateNested(store.result(event));
    controller.changed();
  });
  // agent_end is a low-level boundary; recovery/queued continuations can follow.
  pi.on("agent_settled", () => { controller.settle(); });
  pi.on("session_shutdown", () => { controller.dispose(); registryBridge.dispose(); });

  const commandHandler = async (args, ctx) => {
    const action = args.trim() || "turns";
    if (action === "status") {
      ctx.ui.notify(messages(store.language).status(store.groups.length, decorator.originals.size, [...decorator.skipped]), "info");
    } else if (action === "start") controller.start();
    else if (action === "turns") controller.directory.toggle();
    else if (action === "prev" || action === "next") controller.select(action === "prev" ? -1 : 1);
    else ctx.ui.notify(messages(store.language).usage, "warning");
  };

  pi.registerCommand("mindfold", {
    description: messages(language).command,
    handler: commandHandler,
  });
  pi.registerCommand("compact-thinking", {
    description: messages(language).alias,
    handler: commandHandler,
  });
}
