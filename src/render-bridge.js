import { AssistantMessageComponent, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import { Markdown, MouseRegion, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { messageKey } from "./activity-store.js";
import { adjacentToolGroups, toolGroupStatus } from "./tool-group.js";
import { hasStages, stageLabel, stageStats } from "./activity-stage.js";
import { hasInteractiveControl } from "./tool-interaction.js";
import { hasTurnWork, turnRecordLabel, turnRecordStats } from "./turn-record.js";
import { readTurnIntent } from "./turn-intent.js";
import { compactAssistantContent, readPublicActivity } from "./thinking-intent.js";

const OWNER = Symbol.for("pi-mindfold.render.v1");
const primary = (event) => event.button === "left" && ["press", "release", "click"].includes(event.type);

function containerChildren(container) {
  if (container?.childLines && Array.isArray(container.childLines.children)
    && Array.isArray(container.childLines.parts)
    && container.childLines.children.length === container.childLines.parts.length) {
    return container.childLines.children.map((component, index) => ({
      component,
      height: container.childLines.parts[index]?.length ?? 0,
    }));
  }
  return container?.mouseLayout?.children ?? [];
}

const INDENT_STEP = 2;

function indentFor(rawIndent, width, reserve = 4) {
  if (rawIndent <= 0 || width <= reserve) return 0;
  return Math.min(rawIndent, width - reserve);
}

function callDepth(store, call) {
  let depth = 0;
  let current = call;
  const visited = new Set();
  while (current?.parent && !visited.has(current.id)) {
    visited.add(current.id);
    const parent = store.calls.get(current.parent);
    if (!parent) break;
    depth++;
    current = parent;
  }
  return depth;
}

function indentThinkingChildren(view, rawIndent) {
  if (!rawIndent) return;
  const children = view.contentContainer?.children;
  if (!Array.isArray(children)) return;
  for (const child of children) {
    if (!(child instanceof MouseRegion)) continue;
    const render = child.render.bind(child);
    child.render = (width) => {
      const pad = indentFor(rawIndent, width, 8);
      const innerWidth = width - pad;
      const prefix = pad > 0 ? " ".repeat(pad) : "";
      return render(innerWidth).map((line) => truncateToWidth(prefix + line, width, ""));
    };
  }
}

/** Adapt only the visible projection. Native arguments, renderers and results stay intact. */
export function installRenderBridge(controller) {
  const assistant = AssistantMessageComponent.prototype;
  assistant[OWNER]?.dispose();
  const tool = ToolExecutionComponent.prototype;
  const patches = [], views = new WeakMap(), prepared = new WeakSet(), mouseLocked = new WeakSet();
  const nativeUpdate = assistant.updateContent, nativeAssistantRender = assistant.render;
  const nativeSetExpanded = tool.setExpanded, nativeToolRender = tool.render;
  let enabled = true;
  function patch(target, key, make) {
    const original = target[key];
    if (typeof original !== "function") throw new Error(`Unsupported Pi component: ${key}`);
    const replacement = make(original);
    target[key] = replacement;
    patches.push(() => { if (target[key] === replacement) target[key] = original; });
  }
  const groupFor = (component) => controller.store.messages.get(messageKey(component.lastMessage));
  const defersStageToBatch = (key, stage) => {
    if (!key || !stage) return false;
    let hasEarlier = false, hasCurrent = false;
    for (const entry of controller.store.calls.values()) {
      if (entry.batch !== key || !entry.stage) continue;
      if (entry.stage === stage) hasCurrent = true;
      else hasEarlier = true;
    }
    return hasEarlier && hasCurrent;
  };
  function recordHeader(component, group, width) {
    component.__mindfoldRecord = group;
    controller.locateItem("record", group.id, component, group, 0);
    const stats = turnRecordStats(controller.store, group, controller.instances);
    const label = turnRecordLabel(group, controller.isRecordExpanded(group), stats);
    return truncateToWidth(controller.theme?.fg(stats.error ? "error" : "muted", label) ?? label, width, "…");
  }
  function stageHeader(component, stage, width, row) {
    if (!stage || !hasStages(stage.group) || !hasTurnWork(stage.group)) return undefined;
    const key = `stage:${stage.id}`;
    if (!controller.isRecordExpanded(stage.group)) {
      if (controller.itemLocations.get(key)?.component === component) controller.itemLocations.delete(key);
      return undefined;
    }
    let host = controller.stageHosts.get(stage.id);
    if (!host) {
      host = [...controller.assistants].find((view) => {
        const viewKey = messageKey(view.lastMessage);
        return controller.store.messageStages.get(viewKey) === stage && !defersStageToBatch(viewKey, stage);
      });
      host ??= component;
      controller.stageHosts.set(stage.id, host);
    }
    if (host !== component) return undefined;
    controller.locateItem("stage", stage.id, component, stage.group, row);
    const stats = stageStats(controller.store, stage, controller.instances);
    const label = stageLabel(stage, controller.isStageExpanded(stage), stats);
    const pad = indentFor(INDENT_STEP, width);
    const styled = controller.theme?.fg(stats.error ? "error" : "muted", label) ?? label;
    return truncateToWidth(`${" ".repeat(pad)}${styled}`, width, "…");
  }
  function stageMouse(component, event) {
    if (!primary(event)) return undefined;
    for (const stage of controller.store.groups.flatMap((group) => group.stages)) {
      const location = controller.itemLocations.get(`stage:${stage.id}`);
      if (location?.component !== component || event.y !== location.row) continue;
      if (event.type === "click") controller.toggleStage(stage);
      return { handled: true };
    }
  }
  patch(assistant, "updateContent", (original) => function (message, streaming = this.isStreaming) {
    if (!enabled || !controller.store.messages.has(messageKey(message))) return original.call(this, message, streaming);
    this.lastMessage = message;
    this.isStreaming = streaming;
    this.hasToolCalls = message.content.some((block) => block.type === "toolCall");
    controller.assistants.add(this);
  });
  patch(assistant, "invalidate", (original) => function () { views.delete(this); return original.call(this); });
  patch(assistant, "render", (original) => function (width) {
    if (width <= 0) return [];
    if (!enabled) return original.call(this, width);
    const group = groupFor(this);
    if (!group || !this.lastMessage) return original.call(this, width);
    controller.assistants.add(this);
    controller.rememberToolSegments(this.lastMessage);
    const key = messageKey(this.lastMessage);
    const received = this.lastMessage.content.some((block) => block.type === "thinking" && block.thinking?.trim());
    const active = !group.settled && (this.isStreaming || !["stop", "error", "aborted", "length"].includes(this.lastMessage.stopReason))
      && group.activity?.kind === "thinking" && group.activity.key === key;
    const recordOpen = controller.isRecordExpanded(group);
    const stage = controller.store.messageStages.get(key);
    const thinking = (received || active) && recordOpen && controller.isStageExpanded(stage);
    const header = group.firstMessageKey === key && hasTurnWork(group);
    const stageLine = defersStageToBatch(key, stage) ? undefined : stageHeader(this, stage, width, header ? 1 : 0);
    delete this.__mindfoldRecord;
    controller.itemLocations.delete(`thinking:${key}`);
    const expanded = thinking && controller.expandedThinking.has(key);
    const thinkingDepth = hasStages(group) ? 2 : 1;
    const thinkingIndent = thinkingDepth * INDENT_STEP;
    const thinkingContentIndent = expanded ? (thinkingDepth + 1) * INDENT_STEP : 0;
    const summary = readTurnIntent(this.lastMessage, { complete: !this.isStreaming });
    const status = active ? { kind: "status", intent: group.activity.intent, range: group.thinkingStatusRange }
      : readPublicActivity(this.lastMessage, { offset: summary.range?.end ?? 0, complete: !this.isStreaming, language: group.language });
    const content = compactAssistantContent(this.lastMessage, status.range, summary.range, { keepThinking: expanded });
    const signature = JSON.stringify([content.filter((block) => block.type === "text" || block.type === "thinking"),
      this.hasToolCalls, this.lastMessage.stopReason, this.lastMessage.errorMessage, this.isStreaming, thinkingContentIndent]);
    let cache = views.get(this);
    if (!cache || cache.signature !== signature) {
      const view = new AssistantMessageComponent(undefined, false, this.markdownTheme, "", this.outputPad, this.markdownTransformers, this.messageId, this.timestamp);
      nativeUpdate.call(view, { ...this.lastMessage, content }, this.isStreaming);
      indentThinkingChildren(view, thinkingContentIndent);
      cache = { view, signature };
      views.set(this, cache);
    }
    const lines = nativeAssistantRender.call(cache.view, width).map((line) => truncateToWidth(line, width, ""));
    this.__compactView = cache.view;
    const prefix = (thinking ? 1 : 0) + (header ? 1 : 0) + (stageLine === undefined ? 0 : 1);
    controller.record(this, group, width, lines.length + prefix);
    if (!this.hasToolCalls) {
      let row = prefix, textIndex = 0;
      const publicBlocks = content.filter((block) => block.type === "text" && block.text.trim());
      for (const child of containerChildren(cache.view.contentContainer)) {
        if (child.component instanceof Markdown) {
          const block = publicBlocks[textIndex++];
          if (readTurnIntent({ content: block ? [block] : [] }, { complete: true }).range) {
            row += child.height;
            continue;
          }
          const first = lines.slice(row - prefix, row - prefix + child.height).findIndex((line) => stripTerminalSequences(line).trim());
          if (first >= 0) controller.bodyAnchors.set(group, { component: this, row: row + first });
          break;
        }
        row += child.height;
      }
    }
    const result = [];
    if (header) result.push(recordHeader(this, group, width));
    if (stageLine !== undefined) result.push(stageLine);
    if (thinking) {
      controller.locateItem("thinking", key, this, group, result.length);
      const intent = status.kind === "status" ? status.intent : undefined;
      const label = `${expanded ? "▾" : "▸"} Thinking${intent ? ` — ${intent}` : ""}`;
      const pad = indentFor(thinkingIndent, width);
      const styled = controller.theme?.fg("muted", label) ?? label;
      result.push(truncateToWidth(`${" ".repeat(pad)}${styled}`, width, "…"));
    }
    return [...result, ...lines];
  });
  patch(assistant, "handleMouse", (original) => function (event) {
    if (!enabled || !groupFor(this)) return original.call(this, event);
    if (event.y === 0 && this.__mindfoldRecord && primary(event)) {
      if (event.type === "click") controller.toggleRecord(this.__mindfoldRecord);
      return { handled: true };
    }
    const stageAction = stageMouse(this, event);
    if (stageAction) return stageAction;
    const key = messageKey(this.lastMessage);
    const location = controller.itemLocations.get(`thinking:${key}`);
    if (location?.component === this && event.y === location.row && primary(event)) {
      if (event.type === "click") controller.toggleItem("thinking", key);
      return { handled: true };
    }
    // Do not forward managed content clicks to Pi’s local thinking toggles.
    return undefined;
  });
  patch(tool, "updateDisplay", (original) => function (...args) {
    if (enabled && this.toolCallId) controller.registerTool(this);
    const result = original.apply(this, args);
    if (enabled) prepared.add(this);
    return result;
  });
  patch(tool, "setExpanded", (original) => function (expanded) {
    if (!enabled || !mouseLocked.has(this)) return original.call(this, expanded);
  });
  function renderNative(component, width, indent = 0) {
    if (width <= 0) return [];
    if (!prepared.has(component)) component.updateDisplay();
    if (!component.expanded) nativeSetExpanded.call(component, true);
    const pad = indentFor(indent, width, 8);
    const innerWidth = width - pad;
    const prefix = pad > 0 ? " ".repeat(pad) : "";
    return nativeToolRender.call(component, innerWidth).map((line) => truncateToWidth(prefix + line, width, ""));
  }
  controller.renderNativeTool = renderNative;
  patch(tool, "render", (original) => function (width) {
    if (width <= 0) return [];
    if (!enabled) return original.call(this, width);
    const call = controller.store.calls.get(this.toolCallId);
    if (!call) return original.call(this, width);
    controller.tools.add(this);
    controller.registerTool(this);
    const batch = controller.store.batchCalls(call);
    // Synthetic detail views are not evidence that a missing physical root
    // exists. A real fallback hosts the whole batch, including folded controls.
    const host = controller.batchHost(call);
    if (host !== this) {
      this.__compactRenderedTools = [];
      controller.record(this, call.group, width, 0);
      return [];
    }
    const lines = [];
    this.__compactRenderedTools = [];
    delete this.__mindfoldRecord;
    const recordOpen = controller.isRecordExpanded(call.group);
    const firstTool = [...controller.store.calls.values()].find((entry) => entry.group === call.group && !entry.parent);
    const hasAssistantHost = [...controller.assistants].some((component) => groupFor(component) === call.group
      && messageKey(component.lastMessage) === call.group.firstMessageKey);
    if (!hasAssistantHost && firstTool?.batch === call.batch) lines.push(recordHeader(this, call.group, width));
    const shownStages = new Set();
    const source = [...controller.assistants].find((component) => messageKey(component.lastMessage) === call.batch);
    if (source) controller.rememberToolSegments(source.lastMessage);
    const segments = controller.toolSegments.get(call.batch);
    const rows = batch.map((entry) => {
      controller.itemLocations.delete(`tool:${entry.id}`);
      const component = controller.resolveTool(entry);
      // Flush streamed arguments before inspecting controls, even under folds.
      if (component && (!prepared.has(component) || component.argsPending)) component.updateDisplay();
      const attention = Boolean(component?.isPartial && (hasInteractiveControl(component.callRendererComponent)
        || hasInteractiveControl(component.resultRendererComponent)));
      return { entry, component, attention, segment: segments?.get(controller.store.rootCall(entry.id)?.id) };
    });
    for (const group of adjacentToolGroups(rows)) {
      const members = group.members;
      const entry = members[0].entry;
      if (entry.stage && !shownStages.has(entry.stage)) {
        shownStages.add(entry.stage);
        const stageLine = stageHeader(this, entry.stage, width, lines.length);
        if (stageLine !== undefined) lines.push(stageLine);
      }
      const attention = members.some((member) => member.attention);
      const parentsOpen = recordOpen && controller.isStageExpanded(entry.stage);
      if (!parentsOpen && !attention) continue;
      if (!members.some((member) => member.component)) continue;
      // Existing per-call choices are the stable member mapping. An already
      // opened singleton or group stays open when queued/start order changes or
      // streaming appends another sibling. No frame-index or duplicate state.
      const selected = members.some((member) => controller.expandedTools.has(member.entry.id));
      if (selected && members.length > 1) for (const member of members) controller.expandedTools.add(member.entry.id);
      const expanded = parentsOpen && selected;
      const { status, completed, running, queued } = toolGroupStatus(members);
      const row = lines.length;
      const ids = members.map((member) => member.entry.id);
      for (const id of ids) {
        controller.locateItem("tool", id, this, entry.group, row);
        controller.itemLocations.get(`tool:${id}`).members = ids;
      }
      const count = members.length > 1 ? entry.group.language === "zh-CN"
        ? ` · ${members.length} 次调用` : ` · ${members.length} calls` : "";
      const progress = members.length > 1 && completed < members.length
        ? ` (${completed}/${members.length}${running ? " running" : ""}${queued ? " queued" : ""})` : "";
      const baseDepth = recordOpen ? (hasStages(entry.group) ? 2 : 1) : 1;
      const toolIndent = (baseDepth + callDepth(controller.store, entry)) * INDENT_STEP;
      const headerPad = indentFor(toolIndent, width);
      const detailIndent = toolIndent + INDENT_STEP;
      const detailPad = indentFor(detailIndent, width, 8);
      const label = `${expanded || attention ? "▾" : "▸"} ${status} ${entry.name} — ${group.intent}${count}${progress}${attention ? " [needs attention]" : ""}`;
      const color = status === "✗" ? "error" : attention ? "warning" : "muted";
      const styled = controller.theme?.fg(color, label) ?? label;
      lines.push(truncateToWidth(`${" ".repeat(headerPad)}${styled}`, width, "…"));
      for (const member of members) {
        if (!member.component) continue;
        // Safety controls pierce both group and ancestor folds, without opening
        // unrelated members or manufacturing a manual reading preference.
        const rendered = expanded || member.attention ? renderNative(member.component, width, detailIndent) : [];
        this.__compactRenderedTools.push({ id: member.entry.id, component: member.component, row, offset: lines.length, height: rendered.length, indent: detailPad });
        lines.push(...rendered);
      }
    }
    controller.record(this, call.group, width, lines.length);
    return lines;
  });
  patch(tool, "handleMouse", (original) => function (event) {
    if (!enabled || !controller.store.calls.has(this.toolCallId)) return original.call(this, event);
    if (event.y === 0 && this.__mindfoldRecord && primary(event)) {
      if (event.type === "click") controller.toggleRecord(this.__mindfoldRecord);
      return { handled: true };
    }
    const stageAction = stageMouse(this, event);
    if (stageAction) return stageAction;
    for (const { id, component, row, offset, height, indent = 0 } of this.__compactRenderedTools ?? []) {
      if (event.y === row && primary(event)) {
        if (event.type === "click") controller.toggleItem("tool", id);
        return { handled: true };
      }
      if (event.y < offset || event.y >= offset + height) continue;
      if (event.x < indent) return undefined;
      mouseLocked.add(component);
      try {
        return original.call(component, {
          ...event,
          x: event.x - indent,
          y: event.y - offset,
          width: Math.max(1, (event.width ?? 0) - indent),
          height,
        });
      } finally { mouseLocked.delete(component); }
    }
    return undefined;
  });
  const state = {
    dispose() {
      if (!enabled) return;
      enabled = false;
      for (const component of controller.assistants) {
        if (component.lastMessage) nativeUpdate.call(component, component.lastMessage, component.isStreaming);
        delete component.__compactView;
        delete component.__mindfoldRecord;
      }
      for (const undo of patches.reverse()) undo();
      for (const component of new Set([...controller.tools, ...controller.instances.values()])) {
        delete component.__compactRenderedTools;
        delete component.__mindfoldRecord;
        component.invalidate();
      }
      if (assistant[OWNER] === state) delete assistant[OWNER];
    },
  };
  assistant[OWNER] = state;
  return () => state.dispose();
}
