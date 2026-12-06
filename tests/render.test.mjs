import { test, before } from "node:test";
import assert from "node:assert/strict";
import { AssistantMessageComponent, ToolExecutionComponent, createReadToolDefinition, initTheme } from "@earendil-works/pi-coding-agent";
import { Box, Container, MouseRegion, Text, visibleWidth, stripTerminalSequences } from "@earendil-works/pi-tui";
import { ActivityStore, messageKey } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";

before(() => initTheme("dark", false));
const clean = (lines) => lines.map(stripTerminalSequences).join("\n");
const assistant = (timestamp, content, stopReason = "toolUse") => ({ role: "assistant", timestamp, content, stopReason });
const theme = { fg: (_color, text) => text, italic: (text) => text };
function harness(t) {
  const store = new ActivityStore(), controller = new CompactController(store);
  const tui = { requestRender() {} };
  let widget;
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) { widget = factory?.(tui, theme); } } });
  store.begin();
  t.after(() => controller.dispose());
  function tool(id, name = "read", parentToolCallId) {
    const args = { path: `${id}.txt`, displaySummary: `检查 ${id} 的配置` };
    const call = store.startTool({ toolCallId: id, toolName: name, args, parentToolCallId });
    const definition = createReadToolDefinition(process.cwd());
    controller.definitions.set(name, { definition });
    if (parentToolCallId) { controller.startNested(call); return controller.nested.get(id); }
    const component = new ToolExecutionComponent(name, id, args, {}, definition, tui, process.cwd());
    component.markExecutionStarted(); component.setArgsComplete();
    return component;
  }
  return { store, controller, tui, tool, get widget() { return widget; } };
}
const click = (component, y = component.__compactRenderedTools?.[0]?.row ?? (component.__mindfoldRecord ? 1 : 0), x = 3) => component.handleMouse({ type: "click", button: "left", x, y, width: 80, height: 200 });

test("every tool keeps a single private-by-default intent line; independent details persist across tools and output", (t) => {
  const h = harness(t), a = h.tool("first"), b = h.tool("second");
  a.updateResult({ content: [{ type: "text", text: Array.from({ length: 120 }, (_, i) => `RESULT_${i}`).join("\n") }], isError: false });
  assert.match(clean(a.render(80)), /^  ▸ ✓ read — 检查 first 的配置$/m);
  assert.doesNotMatch(clean(a.render(80)), /first.txt|RESULT/);
  b.render(80); a.render(80); click(a);
  assert.match(clean(a.render(80)), /RESULT_119/);
  click(b); b.render(80);
  h.tool("third"); a.updateResult({ content: [{ type: "text", text: "NEW_OUTPUT" }], isError: false });
  assert.match(clean(a.render(80)), /NEW_OUTPUT/);
  assert.deepEqual([...h.controller.expandedTools], ["first", "second"]);
  click(a); assert.doesNotMatch(clean(a.render(80)), /NEW_OUTPUT/);
  assert.ok(h.controller.expandedTools.has("second"));
});

test("parallel roots and recursively nested calls aggregate in actual start order exactly once, with item-local clicks", (t) => {
  const h = harness(t);
  h.store.assistant(assistant(42, ["a", "b"].map(id => ({ type: "toolCall", id, name: "read", arguments: {} }))));
  const a = h.tool("a", "codemode"), b = h.tool("b");
  const n = h.tool("a/1", "read", "a"), deep = h.tool("a/1/1", "read", "a/1");
  n.updateResult({ content: [{ type: "text", text: "NESTED_OUTPUT" }], isError: true });
  deep.updateResult({ content: [{ type: "text", text: "DEEP_OUTPUT" }], isError: false });
  const text = clean([...a.render(80), ...b.render(80), ...n.render(80)]);
  assert.equal(text.split("\n").filter((line) => !line.includes("执行中")).length, 4);
  assert.ok(text.indexOf("检查 b 的配置") < text.indexOf("检查 a/1 的配置"));
  assert.doesNotMatch(text, /OUTPUT|\.txt/);
  a.render(80); click(a, a.__compactRenderedTools.find((entry) => entry.id === "a/1").row); assert.match(clean(a.render(80)), /NESTED_OUTPUT/);
  assert.doesNotMatch(clean(a.render(80)), /DEEP_OUTPUT/);
  h.controller.toggleItem("tool", "a/1/1"); assert.match(clean(a.render(80)), /DEEP_OUTPUT/);
  assert.equal(b.render(80).length, 0);
});

test("received thinking is private until its summary opens; body clicks and parent folds preserve selection", (t) => {
  const h = harness(t);
  const m = assistant(1, [{ type: "thinking", thinking: "PRIVATE_REASONING" }, { type: "text", text: "# BODY" }], "stop");
  h.store.assistant(m); h.store.text(m, { complete: true, finished: true }); h.store.settle();
  const view = new AssistantMessageComponent(m);
  assert.doesNotMatch(clean(view.render(80)), /PRIVATE_REASONING|Thinking/);
  h.controller.toggleRecord(h.store.current);
  assert.match(clean(view.render(80)), /^  ▸ Thinking$/m);
  assert.doesNotMatch(clean(view.render(80)), /PRIVATE_REASONING/);
  click(view, h.controller.bodyAnchors.get(h.store.current).row);
  assert.doesNotMatch(clean(view.render(80)), /PRIVATE_REASONING/);
  click(view, h.controller.itemLocations.get(`thinking:${messageKey(m)}`).row);
  assert.match(clean(view.render(80)), /PRIVATE_REASONING/);
  assert.match(clean(view.render(80)), /^  ▾ Thinking$/m);
  const tool = h.tool("next"); tool.render(80); click(tool); tool.render(80);
  h.controller.toggleItem("thinking", "next");
  assert.ok(h.controller.expandedTools.has("next"));
  h.controller.toggleRecord(h.store.current);
  assert.doesNotMatch(clean(view.render(80)), /PRIVATE_REASONING/);
  assert.match(clean(view.render(80)), /BODY/);
  h.controller.toggleRecord(h.store.current);
  assert.match(clean(view.render(80)), /PRIVATE_REASONING/);
});

test("streamed reasoning stays private behind one intent summary, retains order when opened and never resets selection", (t) => {
  const h = harness(t);
  const m = assistant(200, [{ type: "thinking", thinking: "" },
    { type: "text", text: "用户目的：检查顺序\n活动意图：公开阶段\n" }]);
  h.store.assistant(m, true, true); h.store.text(m, { complete: true });
  const view = new AssistantMessageComponent(m); view.updateContent(m, true);
  assert.match(clean(view.render(80)), /^    ▸ Thinking — 公开阶段$/m);
  assert.doesNotMatch(clean(view.render(80)), /用户目的：|活动意图：/);
  assert.equal(h.controller.recordOverrides.size, 0);
  assert.equal(h.controller.stageOverrides.size, 0);
  m.content[0].thinking = "REASON_ONE";
  view.updateContent(m, true);
  let output = clean(view.render(80));
  assert.doesNotMatch(output, /REASON_ONE|用户目的：|活动意图：/);
  click(view, h.controller.itemLocations.get(`thinking:${messageKey(m)}`).row);
  assert.match(clean(view.render(80)), /REASON_ONE/);
  m.content.push({ type: "text", text: "FIRST_BODY" }, { type: "thinking", thinking: "REASON_TWO" },
    { type: "text", text: "> 活动意图：引用不应删除\n\nLAST_BODY" });
  h.store.text(m, { complete: true }); view.updateContent(m, true);
  output = clean(view.render(80));
  for (const [a, b] of [["REASON_ONE", "FIRST_BODY"], ["FIRST_BODY", "REASON_TWO"], ["REASON_TWO", "LAST_BODY"]]) {
    assert.ok(output.indexOf(a) < output.indexOf(b));
    assert.equal(output.split(a).length - 1, 1);
  }
  assert.match(output, /引用不应删除/);
  assert.equal(h.controller.recordOverrides.get(h.store.current), true);
  assert.equal(h.controller.expandedThinking.has(messageKey(m)), true);
  const body = h.controller.bodyAnchors.get(h.store.current);
  assert.match(view.render(80)[body.row], /活动意图：公开阶段/);
  h.controller.toggleRecord(h.store.current);
  assert.doesNotMatch(clean(view.render(80)), /REASON_ONE|REASON_TWO/);
  assert.match(clean(view.render(80)), /FIRST_BODY/);
  h.controller.toggleRecord(h.store.current);
  assert.match(clean(view.render(80)), /REASON_TWO/);
  assert.equal(m.content[0].thinking, "REASON_ONE");
});

for (const reason of ["aborted", "error", "length", "toolUse"]) {
  test(`queued or ${reason} before start has a safe header and optional complete native details`, (t) => {
    const h = harness(t), args = { path: "SECRET_PATH" };
    h.store.assistant(assistant(80, [{ type: "toolCall", id: "queued", name: "read", arguments: args }], reason));
    const tool = new ToolExecutionComponent("read", "queued", args, {}, createReadToolDefinition(process.cwd()), h.tui, process.cwd());
    const text = clean(tool.render(80));
    assert.match(text, reason === "toolUse" ? /queued read/ : /✗ read/);
    assert.doesNotMatch(text, /SECRET_PATH|Operation|Unknown error/);
    click(tool); assert.match(clean(tool.render(80)), /SECRET_PATH/);
    assert.equal(h.store.calls.get("queued").started, false);
  });
}

test("native call and result custom controls remain clickable without local collapse or renderer rebuild", (t) => {
  const h = harness(t); let clicks = 0;
  h.store.startTool({ toolCallId: "custom", toolName: "custom", args: {} });
  const control = label => ({ render: () => [label], invalidate() {}, handleMouse(e) { if (e.type === "click") { clicks++; return { handled: true }; } } });
  const tool = new ToolExecutionComponent("custom", "custom", {}, {}, { renderCall: () => control("CALL_BUTTON"), renderResult: () => control("RESULT_BUTTON") }, h.tui, process.cwd());
  // Pending custom interactions are a safety exception to default folding.
  assert.match(clean(tool.render(80)), /needs attention/);
  assert.match(clean(tool.render(80)), /CALL_BUTTON/);
  tool.updateResult({ content: [], isError: false });
  tool.render(80); click(tool); const lines = tool.render(80), native = tool.callRendererComponent;
  for (const label of ["CALL_BUTTON", "RESULT_BUTTON"]) {
    const row = lines.findIndex((l) => stripTerminalSequences(l).includes(label));
    click(tool, row, stripTerminalSequences(lines[row]).indexOf(label));
  }
  assert.equal(clicks, 2); assert.equal(tool.expanded, true); assert.equal(tool.callRendererComponent, native);
  assert.ok(h.controller.expandedTools.has("custom"));
});

test("history before attach and streamed thinking preserve sources, cached compact views, widths and restoration", (t) => {
  const args = { path: "historical.txt", displaySummary: "检查历史" }, tui = { requestRender() {} };
  const historical = new ToolExecutionComponent("read", "history", args, {}, createReadToolDefinition(process.cwd()), tui, process.cwd());
  historical.updateResult({ content: [{ type: "text", text: "HISTORY_OUTPUT" }], isError: false });
  const h = harness(t); h.store.startTool({ toolCallId: "history", toolName: "read", args });
  assert.match(clean(historical.render(80)), /检查历史/); click(historical); assert.match(clean(historical.render(80)), /HISTORY_OUTPUT/);
  const m = assistant(84, [{ type: "thinking", thinking: "part 0" }]);
  h.store.assistant(m, true); const view = new AssistantMessageComponent(m); view.updateContent(m, true); view.render(80); const cache = view.__compactView;
  m.content[0].thinking += " PRIVATE_DELTA"; view.updateContent(m, true); view.render(80);
  assert.equal(view.__compactView, cache, "hidden thinking does not rebuild public Markdown");
  assert.doesNotMatch(clean(view.render(80)), /PRIVATE_DELTA/);
  click(view, h.controller.itemLocations.get(`thinking:${messageKey(m)}`).row);
  view.render(80);
  assert.notEqual(view.__compactView, cache);
  assert.match(clean(view.render(80)), /PRIVATE_DELTA/);
  assert.equal(h.controller.recordOverrides.size, 1, "only the earlier tool inspection pins the record");
  for (const width of [0, 1, 8, 20, 80]) for (const line of [...view.render(width), ...historical.render(width), ...h.widget.render(width)]) assert.ok(visibleWidth(line) <= width);
  const original = m.content[0].thinking;
  h.controller.dispose(); assert.match(clean(view.render(80)), /PRIVATE_DELTA/); assert.equal(m.content[0].thinking, original);
});

test("plain containers stay private but late and partial interactive controls stay visible", (t) => {
  const h = harness(t);
  const box = new Box(0, 0), container = new Container();
  container.addChild(new Text("ORDINARY_SECRET_ARGUMENT", 0, 0)); box.addChild(container);
  h.store.startTool({ toolCallId: "ordinary", toolName: "ordinary", args: {} });
  const ordinary = new ToolExecutionComponent("ordinary", "ordinary", {}, {}, { renderCall: () => box }, h.tui, process.cwd());
  assert.doesNotMatch(clean(ordinary.render(80)), /ORDINARY_SECRET_ARGUMENT|needs attention/);
  let renders = 0;
  const button = () => new MouseRegion(new Text("APPROVAL_BUTTON", 0, 0), () => ({ handled: true }));
  h.store.startTool({ toolCallId: "delayed", toolName: "delayed", args: {} });
  const delayed = new ToolExecutionComponent("delayed", "delayed", { ready: false }, {}, {
    renderCall: (args) => { renders++; const wrapper = new Container(); wrapper.addChild(args.ready ? button() : new Text("waiting", 0, 0)); return wrapper; },
  }, h.tui, process.cwd());
  assert.doesNotMatch(clean(delayed.render(80)), /waiting|APPROVAL_BUTTON/);
  delayed.updateArgs({ ready: true });
  assert.match(clean(delayed.render(80)), /APPROVAL_BUTTON/);
  assert.match(clean(delayed.render(80)), /needs attention/);
  assert.notEqual(delayed.argsPending, true, "deferred arguments are flushed on hosts that defer them");
  const count = renders; delayed.render(80); delayed.render(80);
  assert.equal(renders, count, "unchanged compact paints do not rebuild native renderers");
  delayed.updateResult({ content: [], isError: false }, true);
  assert.match(clean(delayed.render(80)), /APPROVAL_BUTTON/);
  delayed.updateResult({ content: [], isError: false }, false);
  assert.doesNotMatch(clean(delayed.render(80)), /APPROVAL_BUTTON|needs attention/);
});

test("folded failures and attention labels use distinct error and warning colors", (t) => {
  const h = harness(t), colors = [];
  h.controller.theme = { ...theme, fg: (color, value) => { colors.push(color); return value; } };
  const failed = h.tool("failed");
  failed.updateResult({ content: [], isError: true });
  assert.match(clean(failed.render(80)), /✗ read/);
  assert.ok(colors.includes("error")); colors.length = 0;
  h.store.startTool({ toolCallId: "attention", toolName: "attention", args: {} });
  const pending = new ToolExecutionComponent("attention", "attention", {}, {}, {
    renderCall: () => new MouseRegion(new Text("APPROVAL", 0, 0), () => ({ handled: true })),
  }, h.tui, process.cwd());
  pending.render(80); assert.ok(colors.includes("warning"));
});

test("queued roots retain their declared physical host when another sibling starts first", (t) => {
  const h = harness(t);
  h.store.assistant(assistant(90, ["a", "b"].map((id) => ({ type: "toolCall", id, name: "read", arguments: { path: id, displaySummary: `Inspect ${id}` } }))));
  const definition = createReadToolDefinition(process.cwd());
  const roots = ["a", "b"].map((id) => new ToolExecutionComponent("read", id, { path: id }, {}, definition, h.tui, process.cwd()));
  roots[0].render(80); roots[1].render(80);
  const before = h.controller.itemLocations.get("tool:a").component;
  h.controller.toggleItem("tool", "a");
  h.store.startTool({ toolCallId: "b", toolName: "read" });
  const rendered = clean(roots.flatMap((root) => root.render(80)));
  assert.equal(h.controller.itemLocations.get("tool:a").component, before);
  assert.equal(h.controller.itemLocations.get("tool:b").component, before);
  assert.equal(roots[1].__compactRenderedTools.length, 0);
  assert.ok(rendered.indexOf("Inspect b") < rendered.indexOf("Inspect a"));
  assert.equal((rendered.match(/Inspect a/g) ?? []).length, 1);
  assert.ok(h.controller.expandedTools.has("a"));
});

test("controls contain only turn navigation and never use group.expanded as UI authority", (t) => {
  const h = harness(t); h.store.current.expanded = true;
  assert.equal(clean(h.widget.render(80)), "‹ 1/1 ›  [Turns]");
  assert.equal(h.controller.toggle, undefined);
  const result = h.widget.handleMouse({ type: "click", button: "left", x: 11, y: 0, width: 80, height: 1 });
  assert.equal(result.handled, true); assert.equal(result.focus, undefined); assert.equal(h.controller.directory.open, true);
});

test("proxy AssistantMessageComponent forwards messageId and timestamp to markdownTransformers when supported", (t) => {
  const h = harness(t);
  const seen = [];
  const message = assistant(4567, [{ type: "text", text: "TRANSFORMER_BODY" }], "stop");
  h.store.assistant(message);
  h.store.text(message, { complete: true, finished: true });
  h.store.settle();
  const view = new AssistantMessageComponent(message, false, undefined, undefined, 1, [
    (markdown, context) => { seen.push({ messageId: context.messageId, timestamp: context.timestamp }); return markdown; },
  ], "msg-id-42", 4567);
  const output = clean(view.render(80));
  assert.match(output, /TRANSFORMER_BODY/);
  if ("messageId" in view) {
    assert.ok(seen.length > 0);
    assert.deepEqual(seen.at(-1), { messageId: "msg-id-42", timestamp: 4567 });
  }
});

test("hierarchical indentation shifts each open level right while keeping body unindented and mouse coordinates accurate", (t) => {
  const h = harness(t);
  const msg = assistant(700, [
    { type: "thinking", thinking: "INDENTED_THOUGHT" },
    { type: "text", text: "Activity intent: StageOne\nUNINDENTED_BODY" },
    { type: "toolCall", id: "root", name: "read", arguments: { path: "root.txt", displaySummary: "根工具" } },
  ], "toolUse");
  h.store.assistant(msg, false, true);
  h.store.text(msg, { complete: true });
  const assistantView = new AssistantMessageComponent(msg);
  const root = h.tool("root");
  root.updateResult({ content: [{ type: "text", text: "ROOT_DETAIL_LINE" }], isError: false });
  const child = h.tool("child", "read", "root");
  child.updateResult({ content: [{ type: "text", text: "CHILD_DETAIL_LINE" }], isError: false });
  const grandchild = h.tool("grand", "read", "child");
  grandchild.updateResult({ content: [{ type: "text", text: "GRAND_DETAIL_LINE" }], isError: false });

  assistantView.render(80);
  root.render(80);
  h.controller.toggleItem("thinking", messageKey(msg));
  h.controller.toggleItem("tool", "root");
  const assistantOutput = clean(assistantView.render(80));
  assert.match(assistantOutput, /^▾ 执行中 · 3 个工具/m);
  assert.match(assistantOutput, /^  ▾ StageOne · 3 个工具/m);
  assert.match(assistantOutput, /^    ▾ Thinking$/m);
  assert.match(assistantOutput, /^       INDENTED_THOUGHT/m);
  assert.match(assistantOutput, /^ UNINDENTED_BODY/m);

  const toolOutput = clean(root.render(80));
  assert.match(toolOutput, /^    ▾ ✓ read — 检查 root 的配置/m);
  assert.match(toolOutput, /^      .*ROOT_DETAIL_LINE/m);
  assert.match(toolOutput, /^      ▸ ✓ read — 检查 child 的配置/m);
  assert.match(toolOutput, /^        ▸ ✓ read — 检查 grand 的配置/m);

  for (const width of [0, 1, 4, 8, 20, 42]) {
    for (const line of [...assistantView.render(width), ...root.render(width)]) assert.ok(visibleWidth(line) <= width);
  }

  const plain = harness(t);
  const plainMsg = assistant(701, [
    { type: "thinking", thinking: "PLAIN_THOUGHT" },
    { type: "text", text: "PLAIN_BODY" },
    { type: "toolCall", id: "p_root", name: "read", arguments: { path: "p.txt", displaySummary: "无阶段根" } },
  ], "toolUse");
  plain.store.assistant(plainMsg, false, true);
  plain.store.text(plainMsg, { complete: true });
  const plainView = new AssistantMessageComponent(plainMsg);
  const plainRoot = plain.tool("p_root");
  plain.tool("p_child", "read", "p_root");
  plainView.render(80);
  plain.controller.toggleItem("thinking", messageKey(plainMsg));
  const plainOut = clean([...plainView.render(80), ...plainRoot.render(80)]);
  assert.match(plainOut, /^▾ 执行中 · 2 个工具/m);
  assert.match(plainOut, /^  ▾ Thinking$/m);
  assert.match(plainOut, /^     PLAIN_THOUGHT/m);
  assert.match(plainOut, /^ PLAIN_BODY/m);
  assert.match(plainOut, /^  ▸ running read — 检查 p_root 的配置/m);
  assert.match(plainOut, /^    ▸ running read — 检查 p_child 的配置/m);

  const auth = harness(t);
  let clicks = 0;
  auth.store.startTool({ toolCallId: "auth", toolName: "custom", args: {} });
  const authTool = new ToolExecutionComponent("custom", "auth", {}, {}, {
    renderCall: () => new MouseRegion(new Text("INDENTED_APPROVAL", 0, 0), (e) => { if (e.type === "click") clicks++; return { handled: true }; }),
  }, auth.tui, process.cwd());
  const authLines = clean(authTool.render(80)).split("\n");
  const authRow = authLines.findIndex((line) => line.includes("INDENTED_APPROVAL"));
  assert.ok(authRow >= 0);
  assert.equal(click(authTool, authRow, 0), undefined);
  assert.equal(clicks, 0);
  assert.equal(click(authTool, authRow, authLines[authRow].indexOf("INDENTED_APPROVAL"))?.handled, true);
  assert.equal(clicks, 1);
});
