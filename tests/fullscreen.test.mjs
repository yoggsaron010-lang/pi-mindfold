import { test } from "node:test";
import assert from "node:assert/strict";
import { AssistantMessageComponent, ToolExecutionComponent, createReadToolDefinition, initTheme } from "@earendil-works/pi-coding-agent";
import { Container, Input, ScrollView, Spacer, Text, TuiAltScreen, VStack, stripTerminalSequences } from "@earendil-works/pi-tui";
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

test("native fullscreen opens thinking only from its summary, body clicks never fold and typing focus stays", () => {
  initTheme("dark", false);
  const terminal = new Terminal();
  const tui = new TuiAltScreen(terminal, false, undefined, { mouse: true, copyOnSelect: false });
  const store = new ActivityStore();
  const controller = new CompactController(store);
  const document = new Container(), widgets = new Container(), editor = new Input();
  const theme = { fg: (_color, text) => text, italic: (text) => text };
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) { widgets.clear(); if (factory) widgets.addChild(factory(tui, theme)); } } });
  store.begin();
  const initial = { role: "assistant", timestamp: 50, stopReason: "toolUse", content: [{ type: "thinking", thinking: "ORIGINAL_VISIBLE_REASONING" }] };
  store.assistant(initial, true, true);
  const component = new AssistantMessageComponent(initial);
  document.addChild(component);
  const scroll = new ScrollView(document, { primary: true, follow: "end" });
  tui.setLayoutRoot(new VStack([
    { component: scroll, basis: 0, grow: 1, minSize: 1 },
    { component: widgets, shrink: 0 },
    { component: editor, basis: 1, shrink: 0 },
  ]));
  tui.setFocus(editor);
  const paint = () => { tui.renderNow(); tui.renderNow(); };
  const screen = () => tui.getScreenLines().map(stripTerminalSequences).join("\n");
  try {
    tui.start(); paint();
    assert.doesNotMatch(screen(), /ORIGINAL_VISIBLE_REASONING/);
    assert.match(screen(), /▸ Thinking/);
    terminal.click(2, tui.getScreenLines().map(stripTerminalSequences).findIndex(line => line.includes("▸ Thinking"))); paint();
    assert.match(screen(), /ORIGINAL_VISIBLE_REASONING/);
    const progress = { ...initial, content: [...initial.content, { type: "text", text: "活动意图：检查当前恢复状态\n" }] };
    store.assistant(progress); store.text(progress);
    component.updateContent(progress, true); paint();
    assert.match(screen(), /ORIGINAL_VISIBLE_REASONING/);
    assert.doesNotMatch(screen(), /活动意图：/);
    terminal.click(2, tui.getScreenLines().map(stripTerminalSequences).findIndex(line => line.includes("ORIGINAL_VISIBLE_REASONING"))); paint();
    assert.match(screen(), /ORIGINAL_VISIBLE_REASONING/);
    assert.doesNotMatch(screen(), /活动意图：/);
    assert.equal(tui.getFocusedComponent(), editor);
    terminal.click(2, tui.getScreenLines().map(stripTerminalSequences).findIndex(line => line.includes("ORIGINAL_VISIBLE_REASONING"))); paint();
    assert.match(screen(), /ORIGINAL_VISIBLE_REASONING/);
    terminal.input("中");
    assert.equal(editor.getValue(), "中");
    const final = { ...progress, stopReason: "stop", content: [initial.content[0], { type: "text", text: "活动意图：检查当前恢复状态\n\n# 最终正文\n\n内容完整保留" }] };
    store.assistant(final); store.text(final, { complete: true, finished: true }); store.settle();
    component.updateContent(final, false); paint();
    assert.match(screen(), /ORIGINAL_VISIBLE_REASONING/, "explicit detail interest survives settlement");
    terminal.click(2, tui.getScreenLines().map(stripTerminalSequences).findIndex(line => line.includes("▾ Thinking"))); paint();
    assert.doesNotMatch(screen(), /ORIGINAL_VISIBLE_REASONING/);
    assert.match(screen(), /▸ Thinking/);
    assert.match(screen(), /内容完整保留/);
    assert.equal(tui.getFocusedComponent(), editor);
  } finally { controller.dispose(); tui.stop({ preserveScreen: true }); }
});

test("round arrows navigate to body after thinking in collapsed and expanded history without taking focus", () => {
  initTheme("dark", false);
  const terminal = new Terminal();
  const tui = new TuiAltScreen(terminal, false, undefined, { mouse: true, copyOnSelect: false });
  const store = new ActivityStore();
  const controller = new CompactController(store);
  const document = new Container(), widgets = new Container(), editor = new Input();
  const theme = { fg: (_color, text) => text, italic: (text) => text };
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) { widgets.clear(); if (factory) widgets.addChild(factory(tui, theme)); } } });
  document.addChild(new Spacer(30));
  for (let round = 1; round <= 3; round++) {
    store.begin();
    const intermediate = { role: "assistant", timestamp: round * 10, stopReason: "toolUse", content: [{ type: "text", text: `PROGRESS_${round}` }] };
    store.assistant(intermediate);
    document.addChild(new AssistantMessageComponent(intermediate));
    const final = { role: "assistant", timestamp: round * 10 + 1, stopReason: "stop", content: [
      { type: "thinking", thinking: Array.from({ length: 35 }, (_, i) => `THOUGHT_${round}_${i}`).join("\n") },
      { type: "text", text: Array.from({ length: 40 }, (_, i) => `BODY_${round}_${i}`).join("\n") },
    ] };
    store.assistant(final); store.settle();
    document.addChild(new AssistantMessageComponent(final));
  }
  const scroll = new ScrollView(document, { primary: true, follow: "end", scrollbar: "always" });
  tui.setLayoutRoot(new VStack([
    { component: new Text("APPLICATION", 0, 0), basis: 1, shrink: 0 },
    { component: scroll, basis: 0, grow: 1, minSize: 1 },
    { component: widgets, shrink: 0 },
    { component: editor, basis: 1, shrink: 0 },
  ]));
  tui.setFocus(editor);
  const paint = () => { tui.renderNow(); tui.renderNow(); };
  const screen = () => tui.getScreenLines().map(stripTerminalSequences);
  const arrow = (direction) => {
    const line = screen()[terminal.rows - 2];
    terminal.click(line.indexOf(direction < 0 ? "‹" : "›"), terminal.rows - 2);
    paint();
  };
  const expectBody = (round) => {
    assert.ok(screen()[1].includes(`BODY_${round}_0`), screen().join("\n"));
    assert.equal(store.selected, store.groups[round - 1]);
    assert.equal(tui.getFocusedComponent(), editor);
    assert.equal(scroll.isFollowingEnd, false);
  };
  try {
    tui.start(); paint();
    arrow(-1); expectBody(2);
    arrow(-1); expectBody(1);
    arrow(-1); expectBody(1);
    arrow(1); expectBody(2);
    arrow(1); expectBody(3);
    for (const group of store.groups) controller.recordOverrides.set(group, true);
    paint();
    arrow(-1); expectBody(2);
    arrow(-1); expectBody(1);
    assert.ok(store.groups.every((group) => controller.isRecordExpanded(group)), "navigation preserves expansion state");
    terminal.columns = 44; terminal.rows = 14; terminal.resize?.(); paint();
    arrow(1); expectBody(2);
    controller.select(1); paint(); expectBody(3);
    terminal.input("继续");
    assert.equal(editor.getValue(), "继续");
    const active = store.begin();
    const pending = { role: "assistant", timestamp: 40, content: [{ type: "thinking", thinking: "IN_PROGRESS" }] };
    store.assistant(pending, true, true);
    document.addChild(new AssistantMessageComponent(pending));
    document.addChild(new Spacer(30));
    paint();
    controller.select(-1); paint(); expectBody(3);
    arrow(1);
    assert.equal(store.selected, active);
    assert.ok(screen()[1].includes("执行中"), screen().join("\n"));
    assert.equal(tui.getFocusedComponent(), editor);
  } finally { controller.dispose(); tui.stop({ preserveScreen: true }); }
});

test("Turns menu opens upward, scrolls, selects bodies with mouse and keyboard, and releases input on close", () => {
  initTheme("dark", false);
  const terminal = new Terminal();
  const tui = new TuiAltScreen(terminal, false, undefined, { mouse: true, copyOnSelect: false });
  const store = new ActivityStore(), controller = new CompactController(store);
  const document = new Container(), widgets = new Container(), editor = new Input();
  const theme = { fg: (_color, text) => text, italic: (text) => text };
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) { widgets.clear(); if (factory) widgets.addChild(factory(tui, theme)); } } });
  for (let round = 1; round <= 12; round++) {
    const group = store.begin();
    store.user({ content: `Original request ${round}` });
    if (round % 2 === 0) group.intentSummary = `Inspect configuration ${round}`;
    const body = Array.from({ length: 30 }, (_, row) => `ROUND_${round}_BODY_${row}`).join("\n");
    const final = { role: "assistant", timestamp: round, stopReason: "stop", content: [
      { type: "thinking", thinking: Array.from({ length: 10 }, () => "ORIGINAL_THINKING").join("\n") },
      { type: "text", text: round % 2 === 0 ? `Turn intent: Inspect configuration ${round}\n\n${body}` : body },
    ] };
    store.assistant(final); store.settle();
    document.addChild(new AssistantMessageComponent(final));
  }
  const scroll = new ScrollView(document, { primary: true, follow: "end" });
  tui.setLayoutRoot(new VStack([
    { component: scroll, basis: 0, grow: 1, minSize: 1 },
    { component: widgets, shrink: 0 },
    { component: editor, basis: 1, shrink: 0 },
  ]));
  tui.setFocus(editor);
  const paint = () => { tui.renderNow(); tui.renderNow(); };
  const screen = () => tui.getScreenLines().map(stripTerminalSequences);
  const open = () => {
    const line = screen()[terminal.rows - 2];
    terminal.click(line.indexOf("[Turns]") + 2, terminal.rows - 2); paint();
    assert.equal(controller.directory.open, true);
    assert.match(screen().join("\n"), /Turn History/);
    assert.equal(tui.getFocusedComponent(), editor);
  };
  try {
    tui.start();
    controller.recordOverrides.set(store.groups[5], true);
    paint(); open();
    assert.equal(controller.directory.rowCount, 10, "eight entries plus heading and help");
    assert.match(screen().join("\n"), /Inspect configuration 12/);
    assert.match(screen().join("\n"), /Original request 11/);
    const row = screen().findIndex((line) => line.includes("Inspect configuration 6"));
    terminal.click(8, row); paint();
    assert.equal(store.selected.id, 6);
    assert.equal(controller.directory.open, false);
    assert.match(screen()[0], /ROUND_6_BODY_0/);
    assert.equal(tui.getFocusedComponent(), editor);
    open();
    terminal.input("\x1b[A"); paint();
    terminal.input("\r"); paint();
    assert.equal(store.selected.id, 5);
    assert.match(screen()[0], /ROUND_5_BODY_0/);
    assert.equal(editor.getValue(), "");
    open();
    terminal.input("\x1b"); paint();
    assert.equal(controller.directory.open, false);
    assert.equal(store.selected.id, 5);
    open();
    terminal.input("继续"); paint();
    assert.equal(controller.directory.open, false);
    assert.equal(editor.getValue(), "继续");
    open();
    const header = screen().findIndex((line) => line.includes("Turn History"));
    terminal.input(`\x1b[<64;8;${header + 2}M`); paint();
    assert.equal(controller.directory.cursor, 3);
    for (let i = 0; i < 4; i++) terminal.input("\x1b[A");
    paint();
    assert.equal(controller.directory.cursor, 0);
    assert.match(screen().join("\n"), /Original request 1/);
    terminal.columns = 36; terminal.rows = 14; terminal.resize?.(); paint();
    assert.equal(controller.directory.rowCount, 8);
    terminal.input("\r"); paint();
    assert.match(screen()[0], /ROUND_1_BODY_0/);
    assert.equal(tui.getFocusedComponent(), editor);
    open();
    controller.clear(); paint();
    assert.equal(controller.directory.open, false);
    terminal.input("x");
    assert.equal(editor.getValue(), "继续x");
  } finally { controller.dispose(); tui.stop({ preserveScreen: true }); }
});
