import { test, before } from "node:test";
import assert from "node:assert/strict";
import { AssistantMessageComponent, ToolExecutionComponent, createReadToolDefinition, initTheme } from "@earendil-works/pi-coding-agent";
import { Container, MouseRegion, Text, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { ActivityStore } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";
import { adjacentToolGroups } from "../src/tool-group.js";
import mindfold from "../index.js";

before(() => initTheme("dark", false));
const theme = { fg: (_color, s) => s, italic: s => s };
const clean = lines => lines.map(stripTerminalSequences).join("\n");
function harness(t, count = 5) {
  const store = new ActivityStore({ language: "zh-CN" }), controller = new CompactController(store);
  const tui = { requestRender() {} };
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_k, f) { f?.(tui, theme); } } });
  t.after(() => controller.dispose());
  store.begin();
  const args = i => ({ path: `file_${i}.txt`, displaySummary: "读取思考折叠的状态和投影实现" });
  const message = { role: "assistant", timestamp: 400, stopReason: "toolUse", content: Array.from({ length: count }, (_, i) => ({ type: "toolCall", id: `call_${i}`, name: "read", arguments: args(i) })) };
  store.assistant(message);
  const definition = createReadToolDefinition(process.cwd());
  controller.definitions.set("read", { definition });
  const roots = message.content.map((block, i) => {
    store.startTool({ toolCallId: block.id, toolName: block.name, args: block.arguments });
    const component = new ToolExecutionComponent("read", block.id, args(i), {}, definition, tui, process.cwd());
    component.setArgsComplete(); component.markExecutionStarted();
    component.updateResult({ content: [{ type: "text", text: `RESULT_${i}` }], isError: false });
    return component;
  });
  return { store, controller, roots, message, tui, args, render: (width = 100) => roots.flatMap(c => c.render(width)) };
}
function click(view, row, x = 2) {
  return view.handleMouse({ type: "click", button: "left", x, y: row, width: 100, height: 500 });
}

test("assistant body between calls is a grouping barrier and stays visible", t => {
  const h = harness(t, 2);
  h.message.content.splice(1, 0, { type: "text", text: "BODY_BETWEEN_CALLS" });
  const view = new AssistantMessageComponent(h.message);
  assert.match(clean(view.render(100)), /BODY_BETWEEN_CALLS/);
  assert.equal(clean(h.render()).split("\n").filter(line => line.includes("read —")).length, 2);
});

test("five adjacent identical read intents occupy one row and open five native blocks directly", t => {
  const h = harness(t);
  let output = clean(h.render());
  assert.equal(output.split("\n").filter(line => line.includes("read —")).length, 1);
  assert.match(output, /▸ ✓ read — 读取思考折叠的状态和投影实现 · 5 次调用/);
  assert.doesNotMatch(output, /file_\d|RESULT_/);
  const row = h.controller.itemLocations.get("tool:call_0").row;
  click(h.roots[0], row);
  output = clean(h.render());
  for (let i = 0; i < 5; i++) {
    assert.equal((output.match(new RegExp(`RESULT_${i}`, "g")) ?? []).length, 1);
    assert.match(output, new RegExp(`file_${i}\\.txt`));
    assert.ok(h.controller.expandedTools.has(`call_${i}`));
  }
  assert.equal(output.split("\n").filter(line => line.includes("read —")).length, 1, "no second summary list");
  assert.equal(h.controller.recordOverrides.get(h.store.current), true);
  assert.equal(h.controller.stageOverrides.get(h.store.calls.get("call_0").stage.id), true);
  click(h.roots[0], row);
  assert.doesNotMatch(clean(h.render()), /RESULT_|file_\d/);
  assert.equal(h.controller.expandedTools.size, 0);
  for (const width of [0, 1, 8, 20, 80]) for (const line of h.render(width)) assert.ok(visibleWidth(line) <= width);
});

for (const boundary of ["name", "intent", "stage", "batch", "parent", "record", "unavailable", "missing intent"]) {
  test(`adjacent groups do not cross ${boundary}; A B A is never coalesced`, () => {
    const record = { language: "zh-CN" }, stage = {};
    const rows = [0, 1, 2].map(i => ({ entry: { id: `id${i}`, name: "read", args: { displaySummary: "相同公开意图" }, group: record, stage, batch: "one", parent: "root" }, component: {} }));
    const middle = rows[1];
    if (boundary === "name") middle.entry.name = "write";
    if (boundary === "intent") middle.entry.args.displaySummary = "其它意图";
    if (boundary === "stage") middle.entry.stage = {};
    if (boundary === "batch") middle.entry.batch = "two";
    if (boundary === "parent") middle.entry.parent = "another-root";
    if (boundary === "record") middle.entry.group = { language: "zh-CN" };
    if (boundary === "unavailable") middle.component = undefined;
    if (boundary === "missing intent") middle.entry.args = {};
    assert.deepEqual(adjacentToolGroups(rows).map(g => g.members.map(m => m.entry.id)), [["id0"], ["id1"], ["id2"]]);
  });
}

test("intent normalization merges only sanitized equal public summaries", () => {
  const group = { language: "zh-CN" };
  const rows = [" 检查  配置\n", "检查 配置"].map((displaySummary, i) => ({ entry: { id: String(i), name: "read", args: { displaySummary }, group }, component: {} }));
  assert.equal(adjacentToolGroups(rows).length, 1);
  assert.equal(adjacentToolGroups(rows)[0].intent, "检查 配置");
  const before = JSON.stringify(rows);
  adjacentToolGroups(rows);
  assert.equal(JSON.stringify(rows), before);
});

test("opened single calls absorbed into growing nested groups stay open and retain start order across parent folds", t => {
  const h = harness(t, 1), root = h.roots[0];
  const add = id => {
    const call = h.store.startTool({ toolCallId: id, toolName: "read", args: { path: id, displaySummary: "读取嵌套状态" }, parentToolCallId: "call_0" });
    h.controller.startNested(call);
    const component = h.controller.nested.get(id);
    component.updateResult({ content: [{ type: "text", text: `OUTPUT_${id}` }], isError: false });
    return component;
  };
  add("n1"); h.render();
  h.controller.toggleItem("tool", "n1");
  assert.match(clean(h.render()), /OUTPUT_n1/);
  add("n2");
  let output = clean(h.render());
  assert.match(output, /读取嵌套状态 · 2 次调用/);
  assert.ok(output.indexOf("OUTPUT_n1") < output.indexOf("OUTPUT_n2"));
  assert.ok(h.controller.expandedTools.has("n2"));
  h.controller.toggleRecord(h.store.current);
  assert.doesNotMatch(clean(h.render()), /OUTPUT_n/);
  h.controller.toggleRecord(h.store.current);
  assert.match(clean(h.render()), /OUTPUT_n2/);
  add("n3").updateResult({ content: [{ type: "text", text: "STREAM_N3" }], isError: false }, true);
  output = clean(h.render());
  assert.match(output, /3 次调用 \(2\/3 running\)/);
  assert.match(output, /STREAM_N3/);
  const row = h.controller.itemLocations.get("tool:n2").row;
  click(root, row);
  assert.doesNotMatch(clean(h.render()), /OUTPUT_n|STREAM_N3/);
  assert.equal(h.controller.expandedTools.size, 0);
});

test("queued reordering retains member selection, failure precedence and correct completion count", t => {
  const h = harness(t, 3);
  for (const call of h.store.calls.values()) { call.started = false; }
  h.store.current.calls = [];
  for (const component of h.roots) { component.result = undefined; component.isPartial = true; }
  assert.match(clean(h.render()), /queued read.*3 次调用 \(0\/3 queued\)/);
  h.controller.toggleItem("tool", "call_0");
  h.store.startTool({ toolCallId: "call_2", toolName: "read" });
  let output = clean(h.render());
  assert.match(output, /running read.*3 次调用 \(0\/3 running queued\)/);
  for (let i = 0; i < 3; i++) assert.match(output, new RegExp(`file_${i}\\.txt`));
  h.roots[2].updateResult({ content: [{ type: "text", text: "FAILURE_RESULT" }], isError: true });
  output = clean(h.render());
  assert.match(output, /✗ read.*3 次调用 \(1\/3 queued\)/);
  assert.match(output, /FAILURE_RESULT/);
  h.store.startTool({ toolCallId: "call_1", toolName: "read" });
  assert.match(clean(h.render()), /✗ read.*running queued/);
  click(h.roots[0], h.controller.itemLocations.get("tool:call_0").row);
  assert.doesNotMatch(clean(h.render()), /FAILURE_RESULT/);
  assert.match(clean(h.render()), /✗ read/);
});

test("grouped native controls keep distinct offsets and approval pierces folded record/stage without opening siblings", t => {
  const h = harness(t, 0);
  const parent = h.store.startTool({ toolCallId: "parent", toolName: "codemode", args: { code: "// 意图：检查审批" } });
  // The transcript owns a native root; resolveTool creates detail-only views.
  const parentComponent = new ToolExecutionComponent(parent.name, parent.id, parent.args, {}, undefined, h.tui, process.cwd());
  parentComponent.setArgsComplete(); parentComponent.markExecutionStarted();
  h.roots.push(parentComponent);
  let clicks = [];
  const nested = ["one", "two"].map(id => {
    const call = h.store.startTool({ toolCallId: id, toolName: "custom", args: { displaySummary: "等待工具审批", id }, parentToolCallId: "parent" });
    h.controller.definitions.set("custom", { definition: { renderCall(args) {
      const wrapper = new Container();
      wrapper.addChild(new MouseRegion(new Text(`APPROVE_${args.id}`, 0, 0), () => { clicks.push(args.id); return { handled: true }; }));
      return wrapper;
    } } });
    h.controller.startNested(call);
    return h.controller.nested.get(id);
  });
  let lines = h.render();
  assert.match(clean(lines), /2 次调用.*needs attention/);
  for (const id of ["one", "two"]) {
    const row = lines.findIndex(l => stripTerminalSequences(l).includes(`APPROVE_${id}`));
    click(parentComponent, row, stripTerminalSequences(lines[row]).indexOf(`APPROVE_${id}`));
  }
  assert.deepEqual(clicks, ["one", "two"]);
  assert.equal(h.controller.expandedTools.size, 0);
  h.controller.recordOverrides.set(h.store.current, false);
  h.controller.stageOverrides.set(parent.stage.id, false);
  lines = h.render();
  assert.match(clean(lines), /APPROVE_one/);
  assert.match(clean(lines), /APPROVE_two/);
  nested[0].updateResult({ content: [{ type: "text", text: "FINISHED_SECRET" }], isError: false });
  assert.doesNotMatch(clean(h.render()), /APPROVE_one|FINISHED_SECRET/);
  assert.match(clean(h.render()), /APPROVE_two/);
  nested[1].updateResult({ content: [], isError: false });
  assert.doesNotMatch(clean(h.render()), /needs attention|APPROVE_/);
});

test("restored body barriers are known before assistant components are constructed", () => {
  const handlers = new Map();
  mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  const blocks = ["first", "second"].map(id => ({ type: "toolCall", id, name: "read", arguments: { path: id, displaySummary: "检查正文分隔" } }));
  const message = { role: "assistant", timestamp: 810, stopReason: "toolUse", content: [blocks[0], { type: "text", text: "PUBLIC_BODY_BARRIER" }, blocks[1]] };
  const entries = [{ type: "message", message: { role: "user", content: "检查历史" } }, { type: "message", message }];
  const tui = { requestRender() {} };
  const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined }, ui: { theme, setWidget(_k, f) { f?.(tui, theme); } } };
  try {
    handlers.get("session_start")({}, ctx);
    const root = new ToolExecutionComponent("read", "first", blocks[0].arguments, {}, createReadToolDefinition(process.cwd()), tui, process.cwd());
    root.render(100); click(root, 0);
    assert.equal(clean(root.render(100)).split("\n").filter(l => l.includes("read —")).length, 2);
  } finally { handlers.get("session_shutdown")(); }
});

for (const reset of ["session_tree", "session_start"]) test(`active compact retains surviving group members after first member removal; ${reset} clears disclosure`, () => {
  const handlers = new Map();
  mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  let entries = [];
  const tui = { requestRender() {} };
  const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined },
    ui: { theme, setWidget(_key, factory) { factory?.(tui, theme); } } };
  const user = { role: "user", content: "检查压缩工具组" };
  const message = { role: "assistant", timestamp: 800, stopReason: "toolUse", content: ["removed", "kept1", "kept2"].map(id => ({ type: "toolCall", id, name: "read", arguments: { path: `${id}.txt`, displaySummary: "检查压缩状态" } })) };
  const emit = m => { handlers.get("message_start")({ message: m }); handlers.get("message_end")({ message: m }); };
  const definition = createReadToolDefinition(process.cwd());
  const component = block => new ToolExecutionComponent("read", block.id, block.arguments, {}, definition, tui, process.cwd());
  try {
    handlers.get("session_start")({}, ctx);
    emit(user); emit(message);
    const first = component(message.content[0]);
    assert.match(clean(first.render(100)), /3 次调用/);
    click(first, first.__compactRenderedTools[0].row);
    assert.match(clean(first.render(100)), /kept2\.txt/);
    const retained = structuredClone(message);
    retained.content.shift();
    entries = [user, retained].map(message => ({ type: "message", message }));
    handlers.get("session_compact")({}, ctx);
    const kept = component(retained.content[0]);
    assert.match(clean(kept.render(100)), /▾ queued read.*2 次调用/);
    assert.match(clean(kept.render(100)), /kept1\.txt/);
    assert.match(clean(kept.render(100)), /kept2\.txt/);
    assert.doesNotMatch(clean(kept.render(100)), /removed\.txt/);
    handlers.get(reset)({}, ctx);
    const resetView = component(retained.content[0]);
    assert.doesNotMatch(clean(resetView.render(100)), /kept1\.txt|kept2\.txt/);
    click(resetView, 0);
    assert.match(clean(resetView.render(100)), /▸ queued read.*2 次调用/);
    assert.doesNotMatch(clean(resetView.render(100)), /kept1\.txt|kept2\.txt/);
    click(resetView, resetView.__compactRenderedTools[0].row);
    assert.match(clean(resetView.render(100)), /kept1\.txt/);
  } finally { handlers.get("session_shutdown")(); }
});

test("history replay restores grouped native results losslessly, while record and stage folds preserve group selection", t => {
  const h = harness(t, 0);
  const summary = "检查历史工具";
  const message = { role: "assistant", timestamp: 900, stopReason: "toolUse", content: [
    { type: "text", text: "活动意图：历史阶段\n" },
    ...["history1", "history2"].map(id => ({ type: "toolCall", id, name: "read", arguments: { path: id, displaySummary: summary } })),
  ] };
  const next = { role: "assistant", timestamp: 901, stopReason: "stop", content: [{ type: "text", text: "活动意图：最终阶段\n\nALWAYS_VISIBLE_BODY" }] };
  h.store.restore([{ type: "message", message: { role: "user", content: "历史请求" } }, { type: "message", message },
    ...["history1", "history2"].map((id, i) => ({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text: `REPLAY_${i}_` + "x".repeat(2000) }], isError: i === 1 } })),
    { type: "message", message: next }]);
  const body = new AssistantMessageComponent(next);
  // Replayed transcript roots are native components, not synthetic detail views.
  const call = h.store.calls.get("history1");
  const root = new ToolExecutionComponent(call.name, call.id, call.args, {}, createReadToolDefinition(process.cwd()), h.tui, process.cwd());
  root.setArgsComplete(); root.markExecutionStarted();
  root.updateResult({ ...call.result, isError: call.isError }, call.partial);
  const stage = call.stage;
  h.controller.recordOverrides.set(h.store.current, true);
  h.controller.stageOverrides.set(stage.id, true);
  assert.match(clean(root.render(100)), /▸ ✗ read.*2 次调用/);
  h.controller.toggleItem("tool", "history2");
  assert.match(clean(root.render(100)), /REPLAY_0_/);
  assert.match(clean(root.render(100)), /REPLAY_1_/);
  const result = h.store.calls.get("history1").result.content[0].text;
  h.controller.toggleStage(stage);
  assert.doesNotMatch(clean(root.render(100)), /REPLAY_/);
  assert.match(clean(body.render(100)), /ALWAYS_VISIBLE_BODY/);
  root.render(100); h.controller.toggleStage(stage);
  assert.match(clean(root.render(100)), /REPLAY_1_/);
  h.controller.settle();
  assert.equal(h.controller.isRecordExpanded(h.store.current), true);
  assert.equal(h.store.calls.get("history1").result.content[0].text, result);
  h.controller.clear();
  assert.equal(h.controller.expandedTools.size, 0);
});
