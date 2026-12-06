import { test, before } from "node:test";
import assert from "node:assert/strict";
import { AssistantMessageComponent, ToolExecutionComponent, createReadToolDefinition, initTheme } from "@earendil-works/pi-coding-agent";
import { Container, Input, MouseRegion, ScrollView, Text, TuiAltScreen, VStack, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { ActivityStore, messageKey } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";
import { readStageIntent } from "../src/activity-stage.js";
import mindfold from "../index.js";

before(() => initTheme("dark", false));
const clean = (lines) => lines.map(stripTerminalSequences).join("\n");
const theme = { fg: (_color, text) => text, italic: (text) => text };
const msg = (timestamp, text, ids = [], thinking = "PRIVATE", stopReason = "toolUse") => ({ role: "assistant", timestamp, stopReason, content: [
  ...(thinking ? [{ type: "thinking", thinking }] : []), ...(text ? [{ type: "text", text }] : []),
  ...ids.map((id) => ({ type: "toolCall", id, name: "read", arguments: { path: id, displaySummary: `tool-purpose-${id}` } })),
] });
function setup(t, tui = { requestRender() {} }) {
  const store = new ActivityStore(), controller = new CompactController(store), views = [];
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) { factory?.(tui, theme); } } });
  t.after(() => controller.dispose()); store.begin();
  const add = (message) => { store.assistant(message, false, true); const view = new AssistantMessageComponent(message); views.push(view); return view; };
  const tool = (id, parentToolCallId) => {
    const call = store.startTool({ toolCallId: id, toolName: "read", args: { path: id, displaySummary: `tool-purpose-${id}` }, parentToolCallId });
    const view = new ToolExecutionComponent("read", id, call.args, {}, createReadToolDefinition(process.cwd()), tui, process.cwd());
    view.setArgsComplete(); view.markExecutionStarted(); views.push(view); return view;
  };
  const render = (width = 100) => views.flatMap((view) => view.render(width));
  return { store, controller, add, tool, views, render };
}
const click = (view, y, x = 1) => view.handleMouse({ type: "click", button: "left", x, y, width: 100, height: 100 });
const stageLines = (text) => text.split("\n").filter((line) => /^  [▾▸] (?:Alpha|Beta|Gamma|未命名活动) ·/.test(line));

test("only complete explicit public first lines create boundaries in either language", () => {
  for (const text of ["Activity intent: Alpha", "活动意图：Alpha", "Turn intent: goal\n\nActivity intent: Alpha\nbody", "用户目的：目标\n\n活动意图：Alpha\n正文"]) {
    assert.equal(readStageIntent(msg(1, text), { complete: true }), "Alpha");
  }
  assert.equal(readStageIntent(msg(1, "Activity intent: part")), undefined);
  assert.equal(readStageIntent(msg(1, "Activity intent: done\nbody")), "done");
  for (const text of ["normal\nActivity intent: no", "> Activity intent: quote", "```\n活动意图：code\n```", "- 活动意图：list", "    Activity intent: code", "\t活动意图：code", "    Turn intent: code\nActivity intent: code"]) assert.equal(readStageIntent(msg(1, text), { complete: true }), undefined);
  assert.equal(readStageIntent(msg(1, "", [], "活动意图：SECRET"), { complete: true }), undefined);
  assert.equal(readStageIntent({ role: "user", content: [{ type: "text", text: "活动意图：no" }] }, { complete: true }), undefined);
  const title = readStageIntent(msg(1, `Activity intent: \x1b[31m${"A".repeat(150)}\x1b[0m`), { complete: true });
  assert.equal(title.length, 96); assert.doesNotMatch(title, /\x1b/);
});

test("streaming completion, subsequent body and thinking_start yield one immutable message boundary", () => {
  const store = new ActivityStore(); store.begin();
  const stream = msg(1, "", [], "PRIVATE"); delete stream.stopReason;
  store.assistant(stream, true, true);
  for (const text of ["Act", "Activity intent:", "Activity intent: Alpha"]) {
    stream.content = [{ type: "text", text }]; store.assistant(stream, false, false, false); store.text(stream);
    assert.equal(store.current.stages.length, 1); assert.equal(store.current.stages[0].title, undefined);
  }
  store.text(stream, { complete: true }); const stage = store.current.stages[0];
  assert.equal(stage.title, "Alpha");
  stream.content.push({ type: "text", text: "Body after complete first block" });
  store.startThinking(stream); store.text(stream, { complete: true });
  stream.content[0].text += "\nActivity intent: NOT_ANOTHER_BOUNDARY"; store.text(stream, { complete: true });
  assert.equal(store.current.stages.length, 1); assert.equal(store.messageStages.get(messageKey(stream)), stage);
});

test("chronological A B A stages, adjacent normalized repeats and unlabeled continuations replay identically", () => {
  const store = new ActivityStore(); store.begin();
  const messages = [msg(1, "Activity intent: Alpha\nBody 1", ["a"]), msg(2, "活动意图： Alpha  \nBody 2", ["b"]), msg(3, "Activity intent: Beta\nBody 3", ["c"]), msg(4, "Plain body", ["d"]), msg(5, "Activity intent: Alpha\nBody 5", ["e"])];
  for (const message of messages) store.assistant(message, false, true);
  assert.deepEqual(store.current.stages.map((stage) => stage.title), ["Alpha", "Beta", "Alpha"]);
  const snapshot = () => messages.map((message) => ({ stage: store.messageStages.get(messageKey(message)).id, calls: message.content.filter((b) => b.type === "toolCall").map((b) => store.calls.get(b.id).stage.id) }));
  const live = snapshot();
  store.restore(messages.map((message) => ({ type: "message", message })));
  assert.deepEqual(snapshot(), live); assert.equal(store.current.stages.length, 3);
});

test("tool-before-text declarations retain their earlier stage through streaming and replay", () => {
  const store = new ActivityStore(); store.begin();
  const alpha = msg(100, "Activity intent: Alpha\nBody A", [], "");
  store.assistant(alpha, false, true);
  const beta = { role: "assistant", timestamp: 101, content: [] };
  store.assistant(beta, true, true);
  beta.content.push({ type: "toolCall", id: "early", name: "read", arguments: { path: "early" } });
  store.assistant(beta, false, false, false);
  beta.content.push({ type: "text", text: "Activity intent: Beta\nBody B" });
  store.assistant(beta, false, false, false); store.text(beta, { complete: true });
  beta.content.push({ type: "toolCall", id: "later", name: "read", arguments: { path: "later" } });
  store.assistant(beta, false, false, false);
  beta.stopReason = "toolUse"; store.assistant(beta);
  store.startTool({ toolCallId: "early" });
  store.startTool({ toolCallId: "child", parentToolCallId: "early" });
  const snapshot = () => ({ stages: store.current.stages.map((stage) => stage.title),
    tools: ["early", "later", "child"].map((id) => store.calls.get(id).stage.title),
    message: store.messageStages.get(messageKey(beta)).title });
  const live = snapshot();
  assert.deepEqual(live, { stages: ["Alpha", "Beta"], tools: ["Alpha", "Beta", "Alpha"], message: "Beta" });
  store.restore([
    ...[alpha, beta].map((message) => ({ type: "message", message })),
    { type: "custom", customType: "mindfold.tool-start", data: { toolCallId: "early", toolName: "read" } },
    { type: "custom", customType: "mindfold.tool-start", data: { toolCallId: "child", parentToolCallId: "early", toolName: "read" } },
  ]);
  assert.deepEqual(snapshot(), live);
});

test("a completed status block without newline precedes later tool ownership during replay", () => {
  const store = new ActivityStore(); store.begin();
  const alpha = msg(110, "Activity intent: Alpha", [], ""); store.assistant(alpha, false, true);
  const beta = { role: "assistant", timestamp: 111, content: [] };
  store.assistant(beta, true, true);
  beta.content.push({ type: "text", text: "Activity intent: Beta" });
  store.text(beta, { complete: true });
  beta.content.push({ type: "toolCall", id: "after-label", name: "read", arguments: {} });
  beta.stopReason = "toolUse"; store.assistant(beta);
  assert.equal(store.calls.get("after-label").stage.title, "Beta");
  store.restore([alpha, beta].map((message) => ({ type: "message", message })));
  assert.equal(store.calls.get("after-label").stage.title, "Beta");
});

for (const reason of ["error", "aborted", "length"]) test(`text-only ${reason} retains record and stage error summaries after settlement and replay`, (t) => {
  const h = setup(t); h.store.current.language = "en";
  const message = msg(120, "Activity intent: Alpha\nPUBLIC BODY", [], "", reason);
  message.errorMessage = "NETWORK FAILED";
  const view = h.add(message); h.render(); h.controller.settle();
  let output = clean(view.render(100));
  assert.match(output, /Worked · 0 tools · interrupted/);
  assert.match(output, /PUBLIC BODY/);
  h.controller.toggleRecord(h.store.current); output = clean(view.render(100));
  assert.match(output, /Alpha · 0 tools · interrupted/);
  h.controller.clear(); h.store.restore([{ type: "message", message }]);
  const history = new AssistantMessageComponent(message); output = clean(history.render(100));
  assert.match(output, /执行记录 · 0 个工具 · 已中断|Worked · 0 tools · interrupted/);
  h.controller.toggleRecord(h.store.current); output = clean(history.render(100));
  assert.match(output, /Alpha · 0 (?:tools · interrupted|个工具 · 已中断)/);
});

test("fallback naming never reclassifies assigned tools and summaries cannot manufacture stages", () => {
  const store = new ActivityStore(); store.begin(); store.assistant(msg(1, "plain", ["a"]));
  const fallback = store.current.stages[0]; assert.equal(fallback.title, undefined);
  store.assistant(msg(2, "plain again", ["b"])); assert.equal(store.current.stages.length, 1);
  store.assistant(msg(3, "Activity intent: Alpha\nBody", ["c"]));
  assert.equal(store.current.stages.length, 2); assert.equal(store.calls.get("a").stage, fallback);
  const empty = new ActivityStore(); empty.begin(); empty.assistant(msg(4, "plain thinking"));
  const initial = empty.current.stages[0]; empty.assistant(msg(5, "Activity intent: Beta\nBody"));
  assert.equal(empty.current.stages.length, 1); assert.equal(empty.current.stages[0], initial); assert.equal(initial.title, "Beta");
});

test("late roots and recursive descendants retain declaration ownership and actual start order", () => {
  const store = new ActivityStore(); store.begin(); store.assistant(msg(1, "Activity intent: Alpha", ["a", "b"]));
  const stage = store.calls.get("a").stage;
  store.assistant(msg(2, "Activity intent: Beta", ["c"])); store.startTool({ toolCallId: "c" }); store.startTool({ toolCallId: "b" });
  store.startTool({ toolCallId: "child", parentToolCallId: "a" }); store.startTool({ toolCallId: "grandchild", parentToolCallId: "child" }); store.startTool({ toolCallId: "a" });
  for (const id of ["a", "b", "child", "grandchild"]) assert.equal(store.calls.get(id).stage, stage);
  const current = store.current.stages.at(-1); store.result({ toolCallId: "a", result: { content: [] } });
  assert.equal(store.current.stages.at(-1), current);
  assert.deepEqual(store.batchCalls(store.calls.get("a")).map((call) => call.id), ["b", "child", "grandchild", "a"]);
});

test("stage folds independently from children and parent, retaining every public body across batches", (t) => {
  const h = setup(t);
  const a = h.add(msg(1, "Activity intent: Alpha\nALPHA_BODY", ["a", "b"])); const ta = h.tool("b"), tb = h.tool("a");
  h.tool("child", "a"); h.tool("grandchild", "child");
  const b = h.add(msg(2, "Activity intent: Beta\nBETA_BODY", ["c"])); h.tool("c");
  const continuation = h.add(msg(3, "CONTINUATION_BODY", ["d"])); h.tool("d");
  const [alpha, beta] = h.store.current.stages;
  let text = clean(h.render()); assert.deepEqual(stageLines(text).map((s) => s.trimStart().slice(0, 1)), ["▸", "▾"]);
  assert.doesNotMatch(text, /tool-purpose-a|tool-purpose-b/); assert.match(text, /tool-purpose-c/);
  const stageLoc = h.controller.itemLocations.get(`stage:${alpha.id}`); assert.equal(stageLoc.component, a);
  click(a, stageLoc.row); h.render();
  assert.match(clean(h.render()), /tool-purpose-a/);
  const item = h.controller.itemLocations.get("tool:a"); assert.equal(item.component, tb, "declared first root remains physical batch host");
  assert.deepEqual(tb.__compactRenderedTools.map((entry) => entry.id), ["b", "a", "child", "grandchild"]);
  h.controller.toggleItem("tool", "a"); h.render();
  h.controller.toggleStage(alpha); h.render(); assert.ok(h.controller.expandedTools.has("a"));
  assert.doesNotMatch(clean(a.render(100)), /PRIVATE/);
  h.controller.toggleStage(alpha); h.render(); assert.doesNotMatch(clean(h.render()), /PRIVATE/);
  h.controller.toggleItem("thinking", messageKey(a.lastMessage)); h.render();
  assert.match(clean(h.render()), /PRIVATE/);
  h.controller.toggleRecord(h.store.current); text = clean(h.render());
  assert.equal(stageLines(text).length, 0); assert.doesNotMatch(text, /tool-purpose-|PRIVATE/);
  for (const body of ["ALPHA_BODY", "BETA_BODY", "CONTINUATION_BODY"]) assert.match(text, new RegExp(body));
  h.controller.toggleRecord(h.store.current); h.render(); assert.equal(h.controller.isStageExpanded(alpha), true);
  assert.equal(h.controller.isStageExpanded(beta), true); assert.equal(h.controller.isRecordExpanded(h.store.current), true);
  assert.equal(stageLines(clean(h.render())).length, 2); assert.equal(ta.render(100).length, 0);
  assert.ok(continuation.render(100).length); assert.ok(b.render(100).length);
  for (const width of [0, 1, 8, 20, 42]) for (const line of h.render(width)) assert.ok(visibleWidth(line) <= width);
});

test("tool-only stage host is pinned when assistant views arrive later or queued siblings start", (t) => {
  const h = setup(t);
  const message = msg(1, "Activity intent: Alpha\nBODY", ["a", "b"]);
  h.store.assistant(message, false, true); const toolB = h.tool("b"), toolA = h.tool("a");
  const stage = h.store.current.stages[0];
  let output = clean(toolA.render(100)); assert.equal(stageLines(output).length, 1);
  assert.equal(h.controller.stageHosts.get(stage.id), toolA);
  const view = new AssistantMessageComponent(message); h.views.unshift(view);
  h.store.startTool({ toolCallId: "nested", toolName: "read", parentToolCallId: "a", args: { displaySummary: "nested work" } });
  h.store.result({ toolCallId: "b", partialResult: { content: [{ type: "text", text: "LATE_DELTA" }] } }, true);
  output = clean(h.render()); assert.equal(stageLines(output).length, 1);
  assert.equal(h.controller.stageHosts.get(stage.id), toolA); assert.equal(toolB.render(100).length, 0);
  assert.match(output, /BODY/); assert.doesNotMatch(output, /LATE_DELTA/);
});

test("assistant errors appear at stage and record levels with localized safe labels", (t) => {
  const h = setup(t); h.store.current.language = "en";
  h.add(msg(1, "Activity intent: Alpha\nPUBLIC_BODY", [], "PRIVATE", "error")); h.render();
  let output = clean(h.render()); assert.match(output, /Working · 0 tools · interrupted/);
  assert.match(output, /Alpha · 0 tools · interrupted/); assert.doesNotMatch(output, /PRIVATE/);
  h.controller.settle(); output = clean(h.render()); assert.match(output, /Worked · 0 tools · interrupted/);
  assert.match(output, /PUBLIC_BODY/); assert.equal(stageLines(output).length, 0);
});

test("without public markers the existing two levels stay undivided", (t) => {
  const h = setup(t); h.add(msg(1, "Public body", ["a"])); h.tool("a"); h.add(msg(2, "More public body", ["b"])); h.tool("b");
  assert.equal(h.store.current.stages.length, 1); assert.equal(stageLines(clean(h.render())).length, 0);
  assert.equal(h.controller.stageHosts.size, 0); assert.match(clean(h.render()), /tool-purpose-a/);
});

test("folded stage and record retain pending native controls, with failures on both summary levels", (t) => {
  const h = setup(t); const a = h.add(msg(1, "Activity intent: Alpha\nPUBLIC", ["a"])); const root = h.tool("a");
  h.add(msg(2, "Activity intent: Beta\nPUBLIC_B", ["b"])); h.tool("b"); h.render();
  h.store.startTool({ toolCallId: "approval", parentToolCallId: "a", toolName: "approval", args: { ready: false } });
  let approvals = 0;
  const view = new ToolExecutionComponent("approval", "approval", { ready: false }, {}, {
    renderCall: (args) => args.ready ? new MouseRegion(new Text("APPROVE_VISIBLE", 0, 0), () => { approvals++; return { handled: true }; }) : new Text("HIDDEN_WAIT", 0, 0),
  }, h.controller.tui, process.cwd());
  h.render(); assert.doesNotMatch(clean(h.render()), /APPROVE_VISIBLE|HIDDEN_WAIT/);
  view.updateArgs({ ready: true }); assert.match(clean(h.render()), /APPROVE_VISIBLE/);
  const result = { content: [{ type: "text", text: "HIDDEN_ERROR" }], isError: true };
  h.store.result({ toolCallId: "a", result, isError: true }); root.updateResult(result);
  let text = clean(h.render()); assert.match(text, /Alpha · 2 个工具 · 1 项失败/); assert.match(text, /执行中 · 3 个工具 · 1 项失败/);
  h.controller.toggleRecord(h.store.current); text = clean(h.render()); assert.match(text, /APPROVE_VISIBLE/); assert.doesNotMatch(text, /HIDDEN_ERROR|HIDDEN_WAIT/);
  assert.equal(stageLines(text).length, 0); assert.ok(a.render(100).length);
  const rendered = root.__compactRenderedTools.find((entry) => entry.id === "approval");
  const renderedLines = clean(root.render(100)).split("\n");
  const approveRow = renderedLines.findIndex((line, i) => i >= rendered.offset && i < rendered.offset + rendered.height && line.includes("APPROVE_VISIBLE"));
  assert.ok(approveRow >= 0); click(root, approveRow, renderedLines[approveRow].indexOf("APPROVE_VISIBLE")); assert.equal(approvals, 1);
  assert.equal(h.controller.isRecordExpanded(h.store.current), false);
});

for (const open of [false, true]) test(`active compaction preserves stable stage override ${open}, reload/tree clears it`, () => {
  const handlers = new Map(); mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  let entries = []; const tui = { requestRender() {} };
  const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined }, ui: { theme, setWidget(_key, factory) { factory?.(tui, theme); } } };
  const user = { role: "user", content: "Stage request" }, first = msg(10, "Activity intent: Alpha\nBODY_A"), second = msg(11, "Activity intent: Beta\nBODY_B");
  try {
    handlers.get("session_start")({}, ctx); handlers.get("before_agent_start")({ prompt: "Stage request", systemPromptOptions: { promptGuidelines: [] } });
    for (const message of [user, first]) { handlers.get("message_start")({ message }); handlers.get("message_end")({ message }); }
    const view = new AssistantMessageComponent(first); view.render(100);
    click(view, 1); view.render(100); // explicit stage choice pins the parent
    click(view, 1); view.render(100);
    if (!open) { click(view, 1); view.render(100); }
    handlers.get("message_start")({ message: second }); handlers.get("message_end")({ message: second });
    entries = [user, first, second].map((message) => ({ type: "message", message }));
    handlers.get("session_compact")({}, ctx);
    const restored = new AssistantMessageComponent(first); let output = clean(restored.render(100));
    assert.match(output, open ? /▾ Alpha/ : /▸ Alpha/); assert.doesNotMatch(output, /PRIVATE/);
    handlers.get("session_tree")({}, ctx); const tree = new AssistantMessageComponent(first); output = clean(tree.render(100));
    assert.doesNotMatch(output, /Alpha ·|PRIVATE/);
    handlers.get("session_start")({ reason: "reload" }, ctx); const reload = new AssistantMessageComponent(first);
    assert.doesNotMatch(clean(reload.render(100)), /Alpha ·|PRIVATE/);
  } finally { handlers.get("session_shutdown")(); }
});

test("manually closing the current stage pins the parent open through settlement", (t) => {
  const h = setup(t); h.add(msg(1, "Activity intent: Alpha\nBODY", ["a"])); h.tool("a"); h.render();
  const stage = h.store.current.stages[0]; h.controller.toggleStage(stage); h.render(); h.controller.settle();
  assert.equal(h.controller.isRecordExpanded(h.store.current), true);
  assert.equal(h.controller.isStageExpanded(stage), false);
  assert.match(clean(h.render()), /▸ Alpha/); assert.doesNotMatch(clean(h.render()), /tool-purpose-a/);
});

test("detail interest before the first marker keeps the earlier fallback open", (t) => {
  const h = setup(t); h.add(msg(1, "Body before labels", ["a"])); h.tool("a"); h.render();
  h.controller.toggleItem("tool", "a");
  const fallback = h.store.current.stages[0];
  h.add(msg(2, "Activity intent: Beta\nNew stage", ["b"])); h.tool("b"); h.render();
  assert.equal(h.controller.isStageExpanded(fallback), true);
  assert.equal(h.controller.isRecordExpanded(h.store.current), true);
  assert.match(clean(h.render()), /▾ 未命名活动/);
});

test("compaction migrates a renamed initial stage by its surviving marker, not its removed first message", () => {
  const handlers = new Map(); mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  let entries = []; const tui = { requestRender() {} };
  const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined }, ui: { theme, setWidget(_key, factory) { factory?.(tui, theme); } } };
  const user = { role: "user", content: "request" }, initial = msg(1, ""), marker = msg(2, "Activity intent: Alpha\nBODY_A"), next = msg(3, "Activity intent: Beta\nBODY_B");
  try {
    handlers.get("session_start")({}, ctx); handlers.get("before_agent_start")({ prompt: "request", systemPromptOptions: { promptGuidelines: [] } });
    for (const message of [user, initial, marker]) { handlers.get("message_start")({ message }); handlers.get("message_end")({ message }); }
    const view = new AssistantMessageComponent(marker); const text = clean(view.render(100)).split("\n");
    click(view, text.findIndex((line) => /▾ Alpha/.test(line))); view.render(100);
    handlers.get("message_start")({ message: next }); handlers.get("message_end")({ message: next });
    // Initial reasoning is compacted out; the public marker and its identity survive.
    entries = [user, marker, next].map((message) => ({ type: "message", message }));
    handlers.get("session_compact")({}, ctx);
    const restored = new AssistantMessageComponent(marker); const output = clean(restored.render(100));
    assert.match(output, /▸ Alpha/); assert.match(output, /BODY_A/); assert.doesNotMatch(output, /PRIVATE/);
  } finally { handlers.get("session_shutdown")(); }
});

class Terminal {
  columns = 90; rows = 24; kittyProtocolActive = false;
  start(input, resize) { this.input = input; this.resize = resize; } stop() {} async drainInput() {}
  write() {} moveBy() {} hideCursor() {} showCursor() {} clearLine() {} clearFromCursor() {} clearScreen() {} setTitle() {} setProgress() {}
  click(x, y) { this.input?.(`\x1b[<0;${x + 1};${y + 1}M`); this.input?.(`\x1b[<0;${x + 1};${y + 1}m`); }
}

test("real fullscreen stage clicks anchor locally, retain focus and body navigation after resize", (t) => {
  const terminal = new Terminal(), tui = new TuiAltScreen(terminal, false, undefined, { mouse: true, copyOnSelect: false });
  const h = setup(t, tui), doc = new Container(), editor = new Input(); t.after(() => tui.stop({ preserveScreen: true }));
  doc.addChild(new Text(Array.from({ length: 40 }, () => "PREFIX").join("\n"), 0, 0));
  const a = h.add(msg(1, "Activity intent: Alpha\nALPHA_BODY", ["a"])); const tool = h.tool("a");
  const b = h.add(msg(2, "Activity intent: Beta\nBETA_BODY", ["b"])); const toolB = h.tool("b");
  const final = h.add(msg(3, Array.from({ length: 40 }, (_, i) => `ANSWER_${i}`).join("\n"), [], "", "stop"));
  for (const view of [a, tool, b, toolB, final]) doc.addChild(view);
  const scroll = new ScrollView(doc, { primary: true, follow: "end" });
  tui.setLayoutRoot(new VStack([{ component: scroll, basis: 0, grow: 1, minSize: 1 }, { component: editor, basis: 1, shrink: 0 }])); tui.setFocus(editor);
  const paint = () => { tui.renderNow(); tui.renderNow(); }; const screen = () => tui.getScreenLines().map(stripTerminalSequences);
  tui.start(); paint(); h.controller.start(); paint(); assert.match(screen()[0], /执行中/);
  assert.match(screen()[1], /▸ Alpha/); terminal.click(2, 1); paint(); assert.match(screen()[1], /▾ Alpha/);
  assert.equal(tui.getFocusedComponent(), editor); assert.match(screen().join("\n"), /tool-purpose-a/);
  terminal.click(2, 1); paint(); assert.match(screen()[1], /▸ Alpha/); assert.equal(h.controller.expandedTools.size, 0);
  h.controller.selectGroup(h.store.current); paint(); assert.match(screen()[0], /ANSWER_0/);
  terminal.columns = 28; terminal.rows = 14; terminal.resize?.(); paint();
  assert.equal(tui.getFocusedComponent(), editor); terminal.input("继续"); assert.equal(editor.getValue(), "继续");
  h.controller.start(); paint(); assert.match(screen()[0], /执行中/); assert.match(screen()[1], /Alpha/);
});

test("single-message tool-before-stage-switch renders earlier stage before new stage and folds independently", (t) => {
  const h = setup(t);
  const message = {
    role: "assistant",
    timestamp: 300,
    stopReason: "toolUse",
    content: [
      { type: "toolCall", id: "early", name: "read", arguments: { path: "early.txt", displaySummary: "早期工具" } },
      { type: "text", text: "Activity intent: Beta\nBODY_B" },
      { type: "toolCall", id: "later", name: "read", arguments: { path: "later.txt", displaySummary: "后续工具" } },
    ],
  };
  const view = h.add(message);
  h.tool("early");
  h.tool("later");
  const text = clean(h.render());
  const unnamedPos = text.indexOf("▸ 未命名活动 · 1 个工具");
  const betaPos = text.indexOf("▾ Beta · 1 个工具");
  const laterPos = text.indexOf("tool-purpose-later");
  assert.ok(unnamedPos >= 0, text);
  assert.ok(betaPos > unnamedPos, "earlier stage header must precede later stage header");
  assert.ok(laterPos > betaPos, "later tool must appear under Beta stage");
  assert.doesNotMatch(text, /tool-purpose-early/);
  assert.match(text, /BODY_B/);
  const [unnamed, beta] = h.store.current.stages;
  h.controller.toggleStage(unnamed);
  const withUnnamed = clean(h.render());
  assert.match(withUnnamed, /tool-purpose-early/);
  assert.ok(withUnnamed.indexOf("tool-purpose-early") < withUnnamed.indexOf("▾ Beta"));
  h.controller.toggleStage(beta);
  const betaFolded = clean(h.render());
  assert.match(betaFolded, /▸ Beta · 1 个工具/);
  assert.doesNotMatch(betaFolded, /tool-purpose-later/);
  assert.match(betaFolded, /tool-purpose-early/);
  assert.match(betaFolded, /BODY_B/);
  assert.ok(view.render(100).length > 0);
});
