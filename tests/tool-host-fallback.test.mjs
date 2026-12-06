import { test, before } from "node:test";
import assert from "node:assert/strict";
import { ToolExecutionComponent, createReadToolDefinition, initTheme } from "@earendil-works/pi-coding-agent";
import { MouseRegion, Text, stripTerminalSequences } from "@earendil-works/pi-tui";
import { ActivityStore } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";
import mindfold from "../index.js";

before(() => initTheme("dark", false));
const clean = lines => lines.map(stripTerminalSequences).join("\n");
function harness(t) {
  const store = new ActivityStore(), controller = new CompactController(store), tui = { requestRender() {} };
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme: { fg: (_c, s) => s, italic: s => s }, setWidget(_k, factory) { factory?.(tui, this.theme); } } });
  store.begin(); t.after(() => controller.dispose());
  const declare = (stamp, ids, name = "read") => {
    const message = { role: "assistant", timestamp: stamp, stopReason: "toolUse", content: ids.map(id => ({ type: "toolCall", id, name,
      arguments: { path: `${id}.txt`, id, displaySummary: "宿主边界" } })) };
    store.assistant(message); controller.rememberToolSegments(message); return message;
  };
  const native = (id, definition = createReadToolDefinition(process.cwd()), name = "read") => {
    controller.definitions.set(name, { definition });
    return new ToolExecutionComponent(name, id, store.calls.get(id).args, {}, definition, tui, process.cwd());
  };
  return { store, controller, declare, native };
}
const click = (view, row, x = 2) => view.handleMouse({ type: "click", button: "left", x, y: row, width: 100, height: 200 });

for (const event of ["session_start", "session_tree", "session_compact"]) test(`${event} rebuilds physical hosting without inheriting the old fallback instance`, () => {
  const handlers = new Map(), tui = { requestRender() {} };
  mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  const args = id => ({ path: id + ".txt", displaySummary: "恢复宿主" });
  const message = { role: "assistant", timestamp: 19000, stopReason: "toolUse", content: ["first", "second"].map(id => ({ type: "toolCall", id, name: "read", arguments: args(id) })) };
  const entries = [{ type: "message", message: { role: "user", content: "fixture", timestamp: 18999 } }, { type: "message", message }];
  const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => structuredClone(entries), getSessionDir() {} },
    ui: { theme: { fg: (_c, s) => s, italic: s => s }, setWidget(_k, factory) { factory?.(tui, this.theme); } } };
  const native = id => new ToolExecutionComponent("read", id, args(id), {}, createReadToolDefinition(process.cwd()), tui, process.cwd());
  try {
    handlers.get("session_start")({}, ctx);
    const second = native("second");
    click(second, 0); second.render(100);
    // Historical record is closed initially; open it using its fallback header.
    if (!second.__compactRenderedTools.length) { click(second, 0); second.render(100); }
    assert.match(clean(second.render(100)), /恢复宿主/);
    handlers.get(event)({}, ctx);
    const first = native("first"), rebuiltSecond = native("second");
    assert.equal(rebuiltSecond.render(100).length, 0);
    const output = clean(first.render(100));
    assert.match(output, /执行/);
    assert.doesNotMatch(output, /first\.txt|second\.txt/);
  } finally { handlers.get("session_shutdown")(); }
});

test("only second native root hosts summary, count and independent details; synthetic first and late real first cannot steal it", t => {
  const h = harness(t); h.declare(20000, ["first", "second"]);
  h.store.startTool({ toolCallId: "second", toolName: "read" });
  const second = h.native("second"); second.markExecutionStarted();
  assert.match(clean(second.render(100)), /执行中.*2 个工具/);
  assert.match(clean(second.render(100)), /宿主边界.*2 次调用.*0\/2 running queued/);
  click(second, h.controller.itemLocations.get("tool:second").row);
  assert.match(clean(second.render(100)), /first\.txt/);
  assert.match(clean(second.render(100)), /second\.txt/);
  const synthetic = h.controller.instances.get("first");
  assert.equal(synthetic.render(100).length, 0, "synthetic details are never physical hosts");
  const first = h.native("first");
  assert.notEqual(first, synthetic);
  h.store.startTool({ toolCallId: "first", toolName: "read" }); first.markExecutionStarted();
  assert.equal(first.render(100).length, 0);
  assert.equal(h.controller.itemLocations.get("tool:first").component, second);
  assert.match(clean(second.render(100)), /first\.txt/);
  assert.equal((clean([...first.render(100), ...second.render(100)]).match(/宿主边界/g) ?? []).length, 1);
  assert.ok(h.controller.expandedTools.has("first") && h.controller.expandedTools.has("second"));
  click(second, h.controller.itemLocations.get("tool:second").row);
  assert.doesNotMatch(clean(second.render(100)), /\.txt/);
});

test("missing ordinary root cannot hide mounted approval under folded record and stage or leak siblings", t => {
  const h = harness(t); let clicks = 0;
  h.store.assistant({ role: "assistant", timestamp: 20999, stopReason: "toolUse", content: [{ type: "text", text: "Activity intent: Alpha\nfixture" }] });
  h.declare(21000, ["missing", "visible"], "custom");
  h.store.assistant({ role: "assistant", timestamp: 21001, stopReason: "toolUse", content: [{ type: "text", text: "Activity intent: Beta\nfixture" }] });
  assert.equal(h.store.current.stages.length, 2);
  const definition = { name: "custom", label: "custom", renderCall: args => args.id === "visible"
    ? new MouseRegion(new Text("APPROVAL", 0, 0), event => { if (event.type === "click") clicks++; return { handled: true }; })
    : new Text("ORDINARY_SECRET", 0, 0) };
  h.store.startTool({ toolCallId: "visible", toolName: "custom" });
  const visible = h.native("visible", definition, "custom");
  h.controller.recordOverrides.set(h.store.current, false);
  h.controller.stageOverrides.set(h.store.calls.get("visible").stage.id, false);
  const lines = visible.render(100), text = clean(lines);
  assert.match(text, /APPROVAL/); assert.match(text, /needs attention/);
  assert.doesNotMatch(text, /ORDINARY_SECRET/);
  const projection = visible.__compactRenderedTools.find(row => row.id === "visible");
  const expanded = visible.expanded;
  const approvalRow = projection.offset + lines.slice(projection.offset).findIndex(line => clean([line]).includes("APPROVAL"));
  assert.equal(click(visible, approvalRow, clean([lines[approvalRow]]).indexOf("APPROVAL")).handled, true);
  assert.equal(clicks, 1); assert.equal(visible.expanded, expanded);
  assert.equal(h.controller.expandedTools.size, 0);
  const missing = h.native("missing", definition, "custom");
  assert.equal(missing.render(100).length, 0);
  for (const recordOpen of [true, false]) {
    h.controller.recordOverrides.set(h.store.current, recordOpen);
    assert.equal(h.controller.isStageExpanded(h.store.calls.get("visible").stage), false);
    const output = clean(visible.render(100));
    assert.match(output, /APPROVAL/);
    assert.doesNotMatch(output, /ORDINARY_SECRET/);
  }
});

test("batch hosts do not cross batches or records and clear permits fresh declared-first ownership", t => {
  const h = harness(t); h.declare(22000, ["a", "b"]);
  const b = h.native("b"); assert.match(clean(b.render(100)), /宿主边界/);
  h.declare(22001, ["c", "d"]);
  const c = h.native("c"), d = h.native("d");
  assert.match(clean(d.render(100)), /^$/); assert.match(clean(c.render(100)), /宿主边界/);
  h.store.begin(); h.declare(22002, ["e", "f"]);
  const f = h.native("f"); assert.match(clean(f.render(100)), /宿主边界/);
  assert.equal(h.controller.itemLocations.get("tool:a").component, b);
  assert.equal(h.controller.itemLocations.get("tool:c").component, c);
  assert.equal(h.controller.itemLocations.get("tool:e").component, f);
  h.controller.clear();
  assert.equal(h.controller.batchHosts.size, 0);
  assert.equal(h.controller.instances.size, 0);
  const a = h.native("a"), newB = h.native("b");
  assert.equal(newB.render(100).length, 0); assert.match(clean(a.render(100)), /宿主边界/);
});

test("cached synthetic component syncs later arg updates, start state and result without becoming physical host", t => {
  const h = harness(t);
  const initialArgs = { path: "queued.txt", displaySummary: "同步合成状态" };
  const updatedArgs = { path: "updated-synthetic.txt", displaySummary: "同步合成状态" };
  const message = { role: "assistant", timestamp: 23000, stopReason: "toolUse", content: [
    { type: "toolCall", id: "missing", name: "read", arguments: initialArgs },
    { type: "toolCall", id: "mounted", name: "read", arguments: { path: "mounted.txt", displaySummary: "同步合成状态" } },
  ] };
  h.store.assistant(message, true, true);
  h.controller.rememberToolSegments(message);
  const mounted = h.native("mounted");
  assert.match(clean(mounted.render(100)), /同步合成状态.*2 次调用/);
  const synthetic = h.controller.instances.get("missing");
  assert.equal(h.controller.syntheticTools.has(synthetic), true);
  assert.equal(synthetic.render(100).length, 0);

  message.content[0].arguments = updatedArgs;
  h.store.assistant(message, true, false, false);
  h.controller.updateNested(h.store.startTool({ toolCallId: "missing", toolName: "read", args: updatedArgs }));
  h.controller.updateNested(h.store.result({ toolCallId: "missing", result: { content: [{ type: "text", text: "SYNTHETIC_DONE_OUTPUT" }], isError: false } }));
  click(mounted, h.controller.itemLocations.get("tool:mounted").row);
  const output = clean(mounted.render(100));
  assert.match(output, /updated-synthetic\.txt/);
  assert.match(output, /SYNTHETIC_DONE_OUTPUT/);
  assert.equal(synthetic.render(100).length, 0);
  assert.equal(h.controller.batchHost(h.store.calls.get("missing")), mounted);
});
