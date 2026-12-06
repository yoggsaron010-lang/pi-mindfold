import { test } from "node:test";
import assert from "node:assert/strict";
import { AssistantMessageComponent, ToolExecutionComponent, createReadToolDefinition, initTheme } from "@earendil-works/pi-coding-agent";
import { Container, Input, MouseRegion, ScrollView, Text, TuiAltScreen, VStack, stripTerminalSequences } from "@earendil-works/pi-tui";
import { ActivityStore } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";

class Terminal {
  columns = 90; rows = 24; kittyProtocolActive = false;
  start(input, resize) { this.input = input; this.resize = resize; }
  stop() { this.input = this.resize = undefined; }
  async drainInput() {}
  write() {} moveBy() {} hideCursor() {} showCursor() {} clearLine() {} clearFromCursor() {} clearScreen() {} setTitle() {} setProgress() {}
  click(x, y) { this.input?.(`\x1b[<0;${x + 1};${y + 1}M`); this.input?.(`\x1b[<0;${x + 1};${y + 1}m`); }
}

function harness(t) {
  initTheme("dark", false);
  const terminal = new Terminal();
  const tui = new TuiAltScreen(terminal, false, undefined, { mouse: true, copyOnSelect: false });
  const store = new ActivityStore(), controller = new CompactController(store);
  const document = new Container(), widgets = new Container(), editor = new Input();
  const theme = { fg: (_color, text) => text, italic: (text) => text };
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) { widgets.clear(); if (factory) widgets.addChild(factory(tui, theme)); } } });
  const scroll = new ScrollView(document, { primary: true, follow: "end" });
  tui.setLayoutRoot(new VStack([
    { component: new Text("HEADER", 0, 0), basis: 1, shrink: 0 },
    { component: scroll, basis: 0, grow: 1, minSize: 1 },
    { component: widgets, shrink: 0 },
    { component: editor, basis: 1, shrink: 0 },
  ]));
  tui.setFocus(editor);
  const paint = () => { tui.renderNow(); tui.renderNow(); };
  const screen = () => tui.getScreenLines().map(stripTerminalSequences);
  t.after(() => { controller.dispose(); tui.stop({ preserveScreen: true }); });
  return { terminal, tui, store, controller, document, editor, scroll, paint, screen };
}

test("per-item headers anchor in fullscreen across nested expansion, output, resize and reload without taking focus", (t) => {
  const h = harness(t);
  const group = h.store.begin();
  const args = id => ({ path: id + ".txt", displaySummary: "Inspect " + id });
  const message = { role: "assistant", timestamp: 1, stopReason: "toolUse", content: [
    { type: "thinking", thinking: "RECEIVED_THINKING" },
    ...["root", "sibling"].map(id => ({ type: "toolCall", id, name: "read", arguments: args(id) })),
  ] };
  h.store.assistant(message);
  h.document.addChild(new Text(Array.from({length: 40}, (_, i) => "PREFIX_" + i).join("\n"), 0, 0));
  h.document.addChild(new AssistantMessageComponent(message));
  const definition = createReadToolDefinition(process.cwd());
  h.controller.definitions.set("read", { definition });
  const roots = ["root", "sibling"].map(id => {
    h.store.startTool({ toolCallId: id, toolName: "read", args: args(id) });
    const tool = new ToolExecutionComponent("read", id, args(id), {}, definition, h.tui, process.cwd());
    tool.setArgsComplete(); tool.markExecutionStarted(); h.document.addChild(tool); return tool;
  });
  const nested = h.store.startTool({ toolCallId: "nested", toolName: "read", args: args("nested"), parentToolCallId: "root" });
  h.controller.startNested(nested);
  h.controller.nested.get("nested").updateResult({content:[{type:"text",text:"NESTED_RESULT"}], isError:false});
  roots[0].updateResult({ content: [{ type: "text", text: Array.from({ length: 100 }, (_, i) => "ROOT_OUTPUT_" + i).join("\n") }], isError: false });
  h.document.addChild(new Text(Array.from({length: 40}, (_, i) => "SUFFIX_" + i).join("\n"), 0, 0));
  h.tui.start(); h.paint();
  h.controller.start(); h.paint();
  assert.match(h.screen()[1], /执行中/);
  const headerRow = () => h.screen().findIndex(line => line.includes("Inspect root"));
  const row = headerRow(); assert.ok(row > 0);
  h.terminal.click(3, row); h.paint();
  assert.equal(headerRow(), row, "expansion retains the clicked header screen row");
  assert.ok(h.controller.expandedTools.has("root"));
  assert.equal(h.tui.getFocusedComponent(), h.editor);
  roots[0].updateResult({ content: [{type:"text",text:"STREAMED_OUTPUT"}], isError:false }, true); h.paint();
  assert.ok(h.controller.expandedTools.has("root"));
  assert.match(h.screen().join("\n"), /STREAMED_OUTPUT/);
  const nestedRow = h.screen().findIndex(line => line.includes("Inspect nested"));
  h.terminal.click(3, nestedRow); h.paint();
  assert.ok(h.controller.expandedTools.has("root") && h.controller.expandedTools.has("nested"));
  assert.match(h.screen().join("\n"), /NESTED_RESULT/);
  h.terminal.click(3, headerRow()); h.paint();
  assert.ok(!h.controller.expandedTools.has("root") && h.controller.expandedTools.has("nested"));
  h.terminal.columns = 32; h.terminal.rows = 14; h.terminal.resize?.(); h.paint();
  assert.ok(h.controller.expandedTools.has("nested"));
  assert.equal(h.tui.getFocusedComponent(), h.editor);
  h.terminal.input("继续"); assert.equal(h.editor.getValue(), "继续");
  h.controller.dispose();
  h.controller.attach({mode:"tui", cwd:process.cwd(), ui:{theme:{fg:(_c,s)=>s,italic:s=>s},setWidget(){}}});
  h.controller.tui = h.tui;
  h.paint();
  assert.equal(h.controller.expandedTools.size, 0);
  assert.doesNotMatch(h.screen().join("\n"), /NESTED_RESULT|STREAMED_OUTPUT/);
  assert.equal(group.expanded, false);
});

test("queued siblings starting out of order during a header click retain anchor, details and single rendering", (t) => {
  const h = harness(t);
  h.store.begin();
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "PREFIX").join("\n"), 0, 0));
  const args = (id) => ({ path: id + ".txt", displaySummary: "Inspect " + id });
  const message = { role: "assistant", timestamp: 99, stopReason: "toolUse", content: ["a", "b"].map((id) => ({ type: "toolCall", id, name: "read", arguments: args(id) })) };
  h.store.assistant(message);
  const definition = createReadToolDefinition(process.cwd());
  const roots = ["a", "b"].map((id) => {
    const component = new ToolExecutionComponent("read", id, args(id), {}, definition, h.tui, process.cwd());
    h.document.addChild(component); return component;
  });
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "SUFFIX").join("\n"), 0, 0));
  h.tui.start(); h.paint(); h.controller.start(); h.paint();
  const row = h.screen().findIndex((line) => line.includes("Inspect a"));
  assert.ok(row >= 1);
  const host = h.controller.itemLocations.get("tool:a").component;
  h.terminal.click(3, row);
  // Interleave a start before the requested open frame is painted.
  h.store.startTool({ toolCallId: "b", toolName: "read", args: args("b") });
  roots[1].markExecutionStarted();
  h.paint();
  assert.equal(h.controller.itemLocations.get("tool:a").component, host);
  assert.equal(h.screen().findIndex((line) => line.includes("Inspect a")), row);
  assert.ok(h.controller.expandedTools.has("a"));
  assert.match(h.screen().join("\n"), /a\.txt/);
  assert.equal((h.screen().join("\n").match(/Inspect a/g) ?? []).length, 1);
  h.store.startTool({ toolCallId: "a", toolName: "read", args: args("a") }); roots[0].markExecutionStarted(); h.paint();
  assert.ok(h.controller.expandedTools.has("a"));
  h.terminal.click(3, h.screen().findIndex((line) => line.includes("Inspect a"))); h.paint();
  assert.equal(h.controller.expandedTools.has("a"), false);
  assert.equal(h.tui.getFocusedComponent(), h.editor);
});

test("thinking summary anchors disclosure while content clicks and Turns preserve body focus", (t) => {
  const h = harness(t);
  h.document.addChild(new Text(Array.from({length:30},()=>"PREFIX").join("\n"),0,0));
  const group = h.store.begin();
  const message = { role:"assistant",timestamp:10,stopReason:"stop",content:[
    {type:"thinking",thinking:Array.from({length:50},(_,i)=>"THOUGHT_"+i).join("\n")},
    {type:"text",text:Array.from({length:50},(_,i)=>"BODY_"+i).join("\n")},
  ]};
  h.store.assistant(message); h.store.settle();
  const component = new AssistantMessageComponent(message); h.document.addChild(component);
  h.tui.start(); h.paint(); h.controller.start(); h.paint();
  assert.match(h.screen()[1], /执行记录/);
  h.terminal.click(2, 1); h.paint();
  const summaryRow = h.screen().findIndex(line=>line.includes("▸ Thinking"));
  assert.ok(summaryRow >= 0);
  h.terminal.click(2,summaryRow); h.paint();
  assert.equal(h.screen().findIndex(line=>line.includes("▾ Thinking")), summaryRow);
  const row = h.screen().findIndex(line=>line.includes("THOUGHT_0"));
  h.terminal.click(2,row); h.paint();
  assert.match(h.screen()[row], /THOUGHT_0/);
  assert.match(h.screen().join("\n"), /THOUGHT_0/);
  h.controller.selectGroup(group); h.paint();
  assert.match(h.screen()[1], /BODY_0/);
  assert.equal(h.controller.expandedThinking.size, 1);
  assert.equal(h.tui.getFocusedComponent(),h.editor);
  h.controller.start(); h.paint();
  h.terminal.click(2,h.screen().findIndex(line=>line.includes("THOUGHT_0"))); h.paint();
  assert.equal(h.controller.expandedThinking.size, 1);
  assert.match(h.screen().join("\n"), /THOUGHT_0/);
  h.terminal.click(2,h.screen().findIndex(line=>line.includes("▾ Thinking"))); h.paint();
  assert.equal(h.controller.expandedThinking.size, 0);
  assert.doesNotMatch(h.screen().join("\n"), /THOUGHT_0/);
  assert.equal(h.scroll.isFollowingEnd,false);
});

test("missing first native root keeps fallback viewport, selection and focus when original arrives and starts", t => {
  const h = harness(t); h.store.begin();
  const args = id => ({ path: id + ".txt", displaySummary: "Fallback anchor" });
  const message = { role: "assistant", timestamp: 1190, stopReason: "toolUse", content: ["late", "mounted"].map(id => ({ type: "toolCall", id, name: "read", arguments: args(id) })) };
  h.store.assistant(message); h.controller.rememberToolSegments(message);
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "PREFIX").join("\n"), 0, 0));
  // Reserve the original physical location, then insert its native root late.
  const slot = new Container(); h.document.addChild(slot);
  const definition = createReadToolDefinition(process.cwd()); h.controller.definitions.set("read", { definition });
  const mounted = new ToolExecutionComponent("read", "mounted", args("mounted"), {}, definition, h.tui, process.cwd());
  h.document.addChild(mounted);
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "SUFFIX").join("\n"), 0, 0));
  h.tui.start(); h.paint(); h.controller.start(); h.paint();
  const headerRow = () => h.screen().findIndex(line => line.includes("Fallback anchor"));
  const row = headerRow(); assert.ok(row > 0);
  h.terminal.click(2, row);
  h.store.startTool({ toolCallId: "mounted", toolName: "read" }); mounted.markExecutionStarted(); h.paint();
  assert.equal(headerRow(), row);
  assert.match(h.screen().join("\n"), /mounted\.txt/);
  const late = new ToolExecutionComponent("read", "late", args("late"), {}, definition, h.tui, process.cwd()); slot.addChild(late);
  h.store.startTool({ toolCallId: "late", toolName: "read" }); late.markExecutionStarted(); h.paint();
  assert.equal(headerRow(), row);
  assert.equal(h.controller.itemLocations.get("tool:late").component, mounted);
  assert.equal((h.screen().join("\n").match(/Fallback anchor/g) ?? []).length, 1);
  assert.equal(late.render(90).length, 0);
  h.terminal.click(2, row); h.paint(); assert.equal(headerRow(), row);
  assert.equal(h.controller.expandedTools.size, 0);
  h.terminal.click(2, row); h.paint(); assert.equal(h.controller.expandedTools.size, 2);
  h.terminal.columns = 40; h.terminal.rows = 16; h.terminal.resize?.(); h.paint();
  assert.equal(h.controller.itemLocations.get("tool:mounted").component, mounted);
  assert.equal(h.tui.getFocusedComponent(), h.editor);
  h.terminal.input("继续"); assert.equal(h.editor.getValue(), "继续");
});

test("duplicate group opens all native blocks at the clicked viewport row and keeps editor focus through resize and folds", t => {
  const h = harness(t);
  h.store.begin();
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "PREFIX").join("\n"), 0, 0));
  const args = i => ({ path: `group_${i}.txt`, displaySummary: "检查重复工具组" });
  const message = { role: "assistant", timestamp: 1200, stopReason: "toolUse", content: Array.from({ length: 5 }, (_, i) => ({ type: "toolCall", id: `g${i}`, name: "read", arguments: args(i) })) };
  h.store.assistant(message);
  const definition = createReadToolDefinition(process.cwd());
  const roots = message.content.map((block, i) => {
    h.store.startTool({ toolCallId: block.id, toolName: "read", args: block.arguments });
    const component = new ToolExecutionComponent("read", block.id, args(i), {}, definition, h.tui, process.cwd());
    component.setArgsComplete(); component.markExecutionStarted();
    component.updateResult({ content: [{ type: "text", text: `GROUP_OUTPUT_${i}` }], isError: false });
    h.document.addChild(component);
    return component;
  });
  const final = { role: "assistant", timestamp: 1201, stopReason: "stop", content: [{ type: "text", text: "ALWAYS_VISIBLE_FINAL" }] };
  h.store.assistant(final);
  h.document.addChild(new AssistantMessageComponent(final));
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "SUFFIX").join("\n"), 0, 0));
  h.tui.start(); h.paint(); h.controller.start(); h.paint();
  const row = h.screen().findIndex(line => line.includes("检查重复工具组"));
  assert.ok(row > 0);
  h.terminal.click(2, row); h.paint();
  assert.equal(h.screen().findIndex(line => line.includes("检查重复工具组")), row);
  assert.equal(h.controller.expandedTools.size, 5);
  const native = roots[0].render(90).map(stripTerminalSequences).join("\n");
  for (let i = 0; i < 5; i++) assert.match(native, new RegExp(`GROUP_OUTPUT_${i}`));
  assert.equal(h.tui.getFocusedComponent(), h.editor);
  h.terminal.click(2, row); h.paint();
  assert.equal(h.controller.expandedTools.size, 0);
  assert.equal(h.screen().findIndex(line => line.includes("检查重复工具组")), row);
  h.terminal.click(2, row); h.paint();
  h.terminal.columns = 40; h.terminal.rows = 16; h.terminal.resize?.(); h.paint();
  assert.equal(h.controller.expandedTools.size, 5);
  assert.equal(h.tui.getFocusedComponent(), h.editor);
  h.controller.toggleRecord(h.store.current); h.paint();
  assert.equal(h.controller.expandedTools.size, 5);
  assert.doesNotMatch(roots[0].render(40).map(stripTerminalSequences).join("\n"), /GROUP_OUTPUT_/);
  h.controller.toggleRecord(h.store.current); h.paint();
  assert.match(roots[0].render(40).map(stripTerminalSequences).join("\n"), /GROUP_OUTPUT_4/);
  h.controller.selectGroup(h.store.current); h.paint();
  assert.match(h.screen()[1], /ALWAYS_VISIBLE_FINAL/);
  h.terminal.input("继续");
  assert.equal(h.editor.getValue(), "继续");
  assert.equal(h.tui.getFocusedComponent(), h.editor);
});

test("missing first native root with two live approvals survives late insertion, resize and clicks", (t) => {
  const h = harness(t);
  h.store.begin();
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "PREFIX").join("\n"), 0, 0));
  const args = (id) => ({ id, displaySummary: "批处理审批" });
  const message = { role: "assistant", timestamp: 1300, stopReason: "toolUse", content: ["late", "approve_a", "approve_b"].map((id) => ({ type: "toolCall", id, name: "custom", arguments: args(id) })) };
  h.store.assistant(message);
  h.controller.rememberToolSegments(message);
  const clicks = { a: 0, b: 0 };
  const definition = {
    name: "custom",
    label: "custom",
    renderCall: (callArgs) => {
      if (callArgs.id === "approve_a") return new MouseRegion(new Text("APPROVE_ALPHA", 0, 0), (event) => { if (event.type === "click") clicks.a++; return { handled: true }; });
      if (callArgs.id === "approve_b") return new MouseRegion(new Text("APPROVE_BETA", 0, 0), (event) => { if (event.type === "click") clicks.b++; return { handled: true }; });
      return new Text("ORDINARY_SIBLING_HIDDEN", 0, 0);
    },
  };
  h.controller.definitions.set("custom", { definition });
  const syntheticLate = h.controller.resolveTool(h.store.calls.get("late"));
  assert.equal(syntheticLate.render(90).length, 0);

  const slot = new Container();
  h.document.addChild(slot);
  const mountedA = new ToolExecutionComponent("custom", "approve_a", args("approve_a"), {}, definition, h.tui, process.cwd());
  const mountedB = new ToolExecutionComponent("custom", "approve_b", args("approve_b"), {}, definition, h.tui, process.cwd());
  h.store.startTool({ toolCallId: "approve_a", toolName: "custom" });
  h.store.startTool({ toolCallId: "approve_b", toolName: "custom" });
  mountedA.markExecutionStarted();
  mountedB.markExecutionStarted();
  h.document.addChild(mountedA);
  h.document.addChild(mountedB);
  h.document.addChild(new Text(Array.from({ length: 40 }, () => "SUFFIX").join("\n"), 0, 0));
  h.controller.recordOverrides.set(h.store.current, false);
  h.tui.start();
  h.paint();
  h.controller.start();
  h.paint();

  const clickText = (needle) => {
    const lines = h.screen();
    const row = lines.findIndex((line) => line.includes(needle));
    assert.ok(row >= 0, `missing ${needle}`);
    h.terminal.click(lines[row].indexOf(needle), row);
    h.paint();
  };

  let screenText = h.screen().join("\n");
  assert.match(screenText, /APPROVE_ALPHA/);
  assert.match(screenText, /APPROVE_BETA/);
  assert.doesNotMatch(screenText, /ORDINARY_SIBLING_HIDDEN/);
  clickText("APPROVE_ALPHA");
  clickText("APPROVE_BETA");
  assert.equal(clicks.a, 1);
  assert.equal(clicks.b, 1);
  assert.equal(h.controller.expandedTools.size, 0);

  const realLate = new ToolExecutionComponent("custom", "late", args("late"), {}, definition, h.tui, process.cwd());
  slot.addChild(realLate);
  h.store.startTool({ toolCallId: "late", toolName: "custom" });
  realLate.markExecutionStarted();
  h.paint();
  assert.equal(realLate.render(90).length, 0);
  assert.equal(h.controller.itemLocations.get("tool:late").component, mountedA);
  screenText = h.screen().join("\n");
  assert.equal((screenText.match(/APPROVE_ALPHA/g) ?? []).length, 1);
  assert.equal((screenText.match(/APPROVE_BETA/g) ?? []).length, 1);
  assert.doesNotMatch(screenText, /ORDINARY_SIBLING_HIDDEN/);

  h.terminal.columns = 34;
  h.terminal.rows = 16;
  h.terminal.resize?.();
  h.paint();
  h.controller.start();
  h.paint();
  clickText("APPROVE_ALPHA");
  clickText("APPROVE_BETA");
  assert.equal(clicks.a, 2);
  assert.equal(clicks.b, 2);
  assert.equal(h.tui.getFocusedComponent(), h.editor);
  h.terminal.input("继续");
  assert.equal(h.editor.getValue(), "继续");
});
