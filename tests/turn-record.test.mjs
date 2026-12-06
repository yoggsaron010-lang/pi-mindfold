import { test, before } from "node:test";
import assert from "node:assert/strict";
import { AssistantMessageComponent, ToolExecutionComponent, createReadToolDefinition, initTheme } from "@earendil-works/pi-coding-agent";
import { Container, Input, MouseRegion, ScrollView, Text, TuiAltScreen, VStack, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { ActivityStore, messageKey } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";
import { turnRecordLabel, turnRecordStats } from "../src/turn-record.js";
import mindfold from "../index.js";

before(() => initTheme("dark", false));
const clean = (lines) => lines.map(stripTerminalSequences).join("\n");
const theme = { fg: (_color, text) => text, italic: (text) => text };
const assistant = (timestamp, content, stopReason = "toolUse") => ({ role: "assistant", timestamp, content, stopReason });

function harness(t, tui = { requestRender() {} }, widgets) {
  let time = 1000;
  const store = new ActivityStore({ clock: () => time });
  const controller = new CompactController(store);
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) {
    const widget = factory?.(tui, theme); widgets?.clear(); if (widget) widgets?.addChild(widget);
  } } });
  t.after(() => controller.dispose());
  store.begin();
  const first = assistant(1, [{ type: "thinking", thinking: "RECEIVED_REASONING" }, { type: "toolCall", id: "root", name: "read", arguments: { path: "private.txt", displaySummary: "Inspect configuration" } }]);
  store.assistant(first, true, true);
  const firstView = new AssistantMessageComponent(first);
  const args = first.content[1].arguments;
  const call = store.startTool({ toolCallId: "root", toolName: "read", args });
  const tool = new ToolExecutionComponent("read", "root", args, {}, createReadToolDefinition(process.cwd()), tui, process.cwd());
  tool.setArgsComplete(); tool.markExecutionStarted();
  const output = { content: [{ type: "text", text: "SAVED_TOOL_RESULT" }], isError: false };
  store.result({ toolCallId: "root", result: output }); tool.updateResult(output);
  const final = assistant(2, [{ type: "text", text: "# ANSWER\n\nFull answer stays visible" }], "stop");
  let finalView;
  const finish = () => {
    store.assistant(final); store.text(final, { complete: true, finished: true });
    finalView ??= new AssistantMessageComponent(final);
    time = 29000;
    return finalView;
  };
  const render = () => [...firstView.render(80), ...tool.render(80), ...(finalView?.render(80) ?? [])];
  return { store, controller, first, firstView, tool, call, finish, render };
}

test("live records expand by default, finish only at settlement, and never fold the answer", (t) => {
  const h = harness(t), group = h.store.current;
  assert.match(clean(h.render()), /^▾ 执行中 · 1 个工具/m);
  assert.match(clean(h.render()), /▸ Thinking|read — Inspect configuration/);
  assert.doesNotMatch(clean(h.render()), /SAVED_TOOL_RESULT|private.txt/);
  h.finish(); h.render();
  assert.equal(h.controller.isRecordExpanded(group), true, "final response alone is not settlement");
  assert.match(clean(h.render()), /read — Inspect configuration/);
  h.controller.settle();
  const text = clean(h.render());
  assert.match(text, /^▸ 执行记录 · 1 个工具 · 28s/m);
  assert.doesNotMatch(text, /Thinking|read —|RECEIVED_REASONING|SAVED_TOOL_RESULT/);
  assert.match(text, /Full answer stays visible/);
  assert.equal(text.split("\n").filter((line) => line.includes("执行记录")).length, 1);
  assert.deepEqual(h.first.content[0], { type: "thinking", thinking: "RECEIVED_REASONING" });
});

test("manual parent choice and individual inspection survive settlement without opening every tool", (t) => {
  const h = harness(t), group = h.store.current;
  h.render(); h.controller.toggleRecord(group);
  assert.equal(h.controller.isRecordExpanded(group), false);
  h.render(); h.controller.toggleRecord(group);
  h.finish(); h.controller.settle(); h.render();
  assert.equal(h.controller.isRecordExpanded(group), true);
  assert.match(clean(h.render()), /▸ ✓ read —/);
  assert.doesNotMatch(clean(h.render()), /SAVED_TOOL_RESULT/);
  h.controller.toggleItem("tool", "root");
  assert.match(clean(h.render()), /SAVED_TOOL_RESULT/);
  h.controller.toggleRecord(group); h.render();
  assert.doesNotMatch(clean(h.render()), /SAVED_TOOL_RESULT/);
  assert.ok(h.controller.expandedTools.has("root"));
  h.controller.toggleRecord(group); h.render();
  assert.match(clean(h.render()), /SAVED_TOOL_RESULT/);
});

test("default thinking summary does not pin the record at settlement", (t) => {
  const h = harness(t); h.render();
  assert.equal(h.controller.expandedThinking.size, 0);
  assert.equal(h.controller.recordOverrides.size, 0);
  h.finish(); h.controller.settle();
  assert.equal(h.controller.isRecordExpanded(h.store.current), false);
  assert.doesNotMatch(clean(h.render()), /RECEIVED_REASONING/);
  assert.doesNotMatch(clean(h.render()), /SAVED_TOOL_RESULT/);
});

test("closed records still reveal late pending controls and error summaries without ordinary details", (t) => {
  const h = harness(t), colors = [];
  h.controller.theme = { ...theme, fg: (color, text) => { colors.push(color); return text; } };
  h.render(); h.controller.toggleRecord(h.store.current); h.render();
  const args = { ready: false, displaySummary: "Approve command" };
  h.store.startTool({ toolCallId: "approval", toolName: "approval", args, parentToolCallId: "root" });
  const approval = new ToolExecutionComponent("approval", "approval", args, {}, {
    renderCall: (value) => value.ready ? new MouseRegion(new Text("APPROVE_BUTTON", 0, 0), () => ({ handled: true })) : new Text("WAITING_HIDDEN", 0, 0),
  }, h.controller.tui, process.cwd());
  h.render(); assert.doesNotMatch(clean(h.render()), /WAITING_HIDDEN|APPROVE_BUTTON|Inspect configuration/);
  approval.updateArgs({ ...args, ready: true });
  assert.match(clean(h.render()), /APPROVE_BUTTON/);
  assert.match(clean(h.render()), /needs attention/);
  assert.ok(colors.includes("warning"));
  const error = { content: [{ type: "text", text: "HIDDEN_ERROR_DETAILS" }], isError: true };
  h.store.result({ toolCallId: "root", result: error, isError: true }); h.tool.updateResult(error);
  h.finish(); h.controller.settle();
  assert.equal(h.controller.isRecordExpanded(h.store.current), false);
  const output = clean(h.render());
  assert.match(output, /1 项失败/); assert.match(output, /Full answer stays visible/);
  assert.doesNotMatch(output, /HIDDEN_ERROR_DETAILS|private.txt/); assert.ok(colors.includes("error"));
  assert.equal(turnRecordStats(h.store, h.store.current, h.controller.instances).count, 2);
});

test("records span several tool batches without duplicate headers or hiding intermediate body text", (t) => {
  const h = harness(t);
  const middle = assistant(3, [{ type: "text", text: "Intermediate body remains" }, { type: "toolCall", id: "second", name: "read", arguments: {} }]);
  h.store.assistant(middle, false, true);
  const middleView = new AssistantMessageComponent(middle);
  h.store.startTool({ toolCallId: "second", toolName: "read", args: { path: "second", displaySummary: "Second batch" } });
  const tool = new ToolExecutionComponent("read", "second", { path: "second" }, {}, createReadToolDefinition(process.cwd()), h.controller.tui, process.cwd());
  const text = () => clean([...h.render(), ...middleView.render(80), ...tool.render(80)]);
  assert.equal(text().split("\n").filter((line) => line.includes("执行中")).length, 1);
  h.finish(); h.controller.settle();
  assert.equal(text().split("\n").filter((line) => line.includes("执行记录")).length, 1);
  assert.match(text(), /Intermediate body remains|Full answer stays visible/);
  assert.doesNotMatch(text(), /Second batch|read —|Thinking/);
  for (const width of [0, 1, 8, 20, 80]) for (const line of h.firstView.render(width)) assert.ok(visibleWidth(line) <= width);
});

test("replay defaults to closed without invented duration, reload clears manual overrides, and no-work answers have no shell", (t) => {
  const h = harness(t); h.render(); h.controller.toggleRecord(h.store.current);
  const entries = [
    { type: "message", message: { role: "user", content: "Inspect" } },
    { type: "message", message: h.first },
    { type: "message", message: { role: "toolResult", toolCallId: "root", content: [{ type: "text", text: "SAVED" }] } },
    { type: "message", message: assistant(9, [{ type: "text", text: "Saved answer" }], "stop") },
  ];
  h.controller.clear(); h.store.restore(entries);
  assert.equal(h.controller.recordOverrides.size, 0);
  const view = new AssistantMessageComponent(h.first), label = clean(view.render(80));
  assert.match(label, /▸ 执行记录/); assert.doesNotMatch(label, /Thinking|\d+s/);
  h.store.begin();
  const plain = assistant(10, [{ type: "text", text: "Simple answer" }], "stop");
  h.store.assistant(plain); h.store.settle();
  assert.doesNotMatch(clean(new AssistantMessageComponent(plain).render(80)), /执行记录/);
  const group = h.store.groups[0];
  assert.match(turnRecordLabel({ ...group, language: "en" }, false, { count: 1, failed: 0, error: false }), /Worked/);
});

test("only agent_settled drives automatic folding, not agent_end or tool completion", async () => {
  const handlers = new Map();
  mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {} });
  try {
    assert.equal(handlers.has("agent_end"), false);
    await handlers.get("agent_settled")();
  } finally { await handlers.get("session_shutdown")(); }
});

for (const open of [false, true]) {
  test(`active compaction preserves manual record ${open ? "open" : "closed"} state and retained child detail`, async () => {
    const handlers = new Map();
    mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
    let entries = [];
    const tui = { requestRender() {} };
    const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: {
      buildContextEntries: () => entries, getSessionDir: () => undefined,
    }, ui: { theme, setWidget(_key, factory) { factory?.(tui, theme); } } };
    const click = (view, y) => view.handleMouse({ type: "click", button: "left", x: 2, y, width: 80, height: 100 });
    try {
      handlers.get("session_start")({}, ctx);
      handlers.get("before_agent_start")({ prompt: "检查配置", systemPromptOptions: { promptGuidelines: [] } });
      const user = { role: "user", content: "检查配置" };
      const pending = assistant(200, [{ type: "thinking", thinking: "RETAINED_THINKING" }]);
      handlers.get("message_start")({ message: user });
      handlers.get("message_start")({ message: pending });
      const view = new AssistantMessageComponent(pending); view.render(80);
      click(view, 1); view.render(80); // Explicitly open thinking, not just its parent.
      if (!open) { click(view, 0); view.render(80); }
      entries = [{ type: "message", message: user }, { type: "message", message: pending }];
      handlers.get("session_compact")({}, ctx);
      const restored = new AssistantMessageComponent(pending);
      assert.equal(clean(restored.render(80)).includes("RETAINED_THINKING"), open);
      assert.match(clean(restored.render(80)), open ? /^▾ 执行中/ : /^▸ 执行中/);
      handlers.get("agent_settled")();
      assert.match(clean(restored.render(80)), open ? /^▾ 执行记录/ : /^▸ 执行记录/);
      if (!open) { click(restored, 0); assert.match(clean(restored.render(80)), /RETAINED_THINKING/); }
    } finally { handlers.get("session_shutdown")(); }
  });
}

class Terminal {
  columns = 90; rows = 24; kittyProtocolActive = false;
  start(input, resize) { this.input = input; this.resize = resize; }
  stop() { this.input = this.resize = undefined; }
  async drainInput() {}
  write() {} moveBy() {} hideCursor() {} showCursor() {} clearLine() {} clearFromCursor() {} clearScreen() {} setTitle() {} setProgress() {}
  click(x, y) { this.input?.(`\x1b[<0;${x + 1};${y + 1}M`); this.input?.(`\x1b[<0;${x + 1};${y + 1}m`); }
}

test("whole-record clicks anchor locally and automatic folding keeps the final body reading line", (t) => {
  const terminal = new Terminal(), tui = new TuiAltScreen(terminal, false, undefined, { mouse: true, copyOnSelect: false });
  const widgets = new Container(), editor = new Input();
  const h = harness(t, tui, widgets), document = new Container();
  t.after(() => tui.stop({ preserveScreen: true }));
  document.addChild(new Text(Array.from({ length: 40 }, () => "PREFIX").join("\n"), 0, 0));
  document.addChild(h.firstView); document.addChild(h.tool);
  const finalView = h.finish();
  const body = assistant(2, [{ type: "thinking", thinking: Array.from({ length: 80 }, () => "FINAL_THOUGHT").join("\n") },
    { type: "text", text: Array.from({ length: 60 }, (_, i) => `FINAL_BODY_${i}`).join("\n") }], "stop");
  h.store.assistant(body); finalView.updateContent(body);
  document.addChild(finalView);
  const scroll = new ScrollView(document, { primary: true, follow: "end" });
  tui.setLayoutRoot(new VStack([{ component: scroll, basis: 0, grow: 1, minSize: 1 }, { component: widgets, shrink: 0 }, { component: editor, basis: 1, shrink: 0 }]));
  tui.setFocus(editor); const paint = () => { tui.renderNow(); tui.renderNow(); };
  const screen = () => tui.getScreenLines().map(stripTerminalSequences);
  tui.start(); paint(); h.controller.start(); paint();
  assert.match(screen()[0], /▾ 执行中/);
  terminal.click(2, 0); paint(); assert.match(screen()[0], /▸ 执行中/);
  assert.equal(tui.getFocusedComponent(), editor);
  terminal.click(2, 0); paint(); assert.match(screen()[0], /▾ 执行中/);
  assert.match(screen().join("\n"), /read — Inspect configuration/);
  // Return to automatic behavior, then settle while reading the final body.
  h.controller.recordOverrides.delete(h.store.current);
  h.controller.selectGroup(h.store.current); paint(); scroll.scrollBy(8); paint();
  const before = screen()[0]; assert.match(before, /FINAL_BODY_8/);
  h.controller.settle(); paint(); assert.equal(screen()[0], before);
  h.controller.start(); paint(); assert.match(screen()[0], /▸ 执行记录/);
  assert.doesNotMatch(screen().join("\n"), /read — Inspect configuration|Thinking/);
  terminal.click(2, 0); paint();
  terminal.columns = 42; terminal.rows = 14; terminal.resize?.(); paint();
  assert.equal(h.controller.isRecordExpanded(h.store.current), true);
  assert.equal(tui.getFocusedComponent(), editor);
  terminal.input("继续"); assert.equal(editor.getValue(), "继续");
});
