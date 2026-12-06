import { test } from "node:test";
import assert from "node:assert/strict";
import { AssistantMessageComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { ActivityStore, messageKey } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";
import mindfold from "../index.js";

const theme = { fg: (_color, text) => text, italic: (text) => text };
const clean = (view) => view.render(100).map(stripTerminalSequences).join("\n");
const message = (timestamp, title, thinking) => ({ role: "assistant", timestamp, stopReason: "toolUse", content: [
  { type: "thinking", thinking }, { type: "text", text: `活动意图：${title}\n` },
] });
const clickLabel = (view, pattern) => {
  const y = clean(view).split("\n").findIndex((line) => pattern.test(line));
  assert.ok(y >= 0, clean(view));
  view.handleMouse({ type: "click", button: "left", x: 2, y, width: 100, height: 200 });
};

test("thinking selection is per message and explicit reading survives a new stage and settlement", (t) => {
  initTheme("dark", false);
  const store = new ActivityStore(), controller = new CompactController(store);
  controller.attach({ mode: "tui", cwd: process.cwd(), ui: { theme, setWidget(_key, factory) { factory?.({ requestRender() {} }, theme); } } });
  t.after(() => controller.dispose());
  store.begin();
  const a = message(901, "阶段甲", "FIRST_PRIVATE"), b = message(902, "阶段乙", "SECOND_PRIVATE");
  store.assistant(a, true, true); store.text(a, { complete: true });
  const av = new AssistantMessageComponent(a);
  assert.doesNotMatch(clean(av), /FIRST_PRIVATE/);
  clickLabel(av, /▸ Thinking/);
  assert.match(clean(av), /FIRST_PRIVATE/);
  const stageA = store.messageStages.get(messageKey(a));
  store.assistant(b, true, true); store.text(b, { complete: true });
  const bv = new AssistantMessageComponent(b);
  assert.match(clean(av), /FIRST_PRIVATE/);
  assert.doesNotMatch(clean(bv), /SECOND_PRIVATE/);
  assert.equal(controller.isStageExpanded(stageA), true);
  controller.toggleStage(stageA);
  assert.doesNotMatch(clean(av), /FIRST_PRIVATE/);
  assert.ok(controller.expandedThinking.has(messageKey(a)));
  controller.toggleStage(stageA);
  assert.match(clean(av), /FIRST_PRIVATE/);
  controller.settle();
  assert.equal(controller.isRecordExpanded(store.current), true);
  assert.match(clean(av), /FIRST_PRIVATE/);
  assert.doesNotMatch(clean(bv), /SECOND_PRIVATE/);
  clickLabel(av, /▾ Thinking/);
  assert.doesNotMatch(clean(av), /FIRST_PRIVATE/);
});

for (const timestamp of [910, undefined]) for (const selected of ["removed", "retained"]) {
  test(`cloned compaction collision ${timestamp} preserves only ${selected} selection`, () => {
    initTheme("dark", false);
    const handlers = new Map();
    mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
    let entries = [];
    const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined },
      ui: { theme, setWidget(_key, factory) { factory?.({ requestRender() {} }, theme); } } };
    const user = { role: "user", content: "collision fixture" };
    const removed = message(timestamp, "相同阶段", "REMOVED_FIXTURE"), retained = message(timestamp, "相同阶段", "RETAINED_FIXTURE");
    const emit = (m) => { handlers.get("message_start")({ message: m }); handlers.get("message_end")({ message: m }); };
    try {
      handlers.get("session_start")({}, ctx);
      handlers.get("before_agent_start")({ prompt: user.content, systemPromptOptions: { promptGuidelines: [] } });
      emit(user); emit(removed); emit(retained);
      const a = new AssistantMessageComponent(removed), b = new AssistantMessageComponent(retained);
      clean(a); clean(b); clickLabel(selected === "removed" ? a : b, /▸ Thinking/);
      entries = [user, retained].map((m) => ({ type: "message", message: structuredClone(m) }));
      handlers.get("session_compact")({}, ctx);
      const output = clean(new AssistantMessageComponent(entries[1].message));
      if (selected === "retained") assert.match(output, /RETAINED_FIXTURE/);
      else assert.doesNotMatch(output, /RETAINED_FIXTURE/);
    } finally { handlers.get("session_shutdown")(); }
  });
}

for (const scenario of ["stage-removed", "stage-retained", "ambiguous", "unrelated", "stream-latest"]) test(`collision compaction integration: ${scenario}`, () => {
  initTheme("dark", false);
  const handlers = new Map();
  mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  let entries = [];
  const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined },
    ui: { theme, setWidget(_key, factory) { factory?.({ requestRender() {} }, theme); } } };
  const user = { role: "user", content: "collision fixture" };
  const a = message(910, "阶段甲", "FIRST_FIXTURE");
  let b = scenario === "ambiguous" ? structuredClone(a) : message(910, "阶段乙", "SECOND_FIXTURE");
  const emit = (m) => { handlers.get("message_start")({ message: m }); handlers.get("message_end")({ message: m }); };
  try {
    handlers.get("session_start")({}, ctx);
    handlers.get("before_agent_start")({ prompt: user.content, systemPromptOptions: { promptGuidelines: [] } });
    emit(user); emit(a);
    const av = new AssistantMessageComponent(a); clean(av);
    if (scenario !== "stage-retained" && scenario !== "stream-latest") clickLabel(av, /▸ Thinking/);
    if (scenario === "stage-removed") clickLabel(av, /▾ 阶段甲/);
    emit(b);
    if (scenario === "stream-latest") {
      b = structuredClone(b); b.content[0].thinking = "LATEST_FIXTURE";
      handlers.get("message_update")({ message: b, assistantMessageEvent: { type: "thinking_delta" } });
    }
    const bv = new AssistantMessageComponent(b); clean(bv);
    if (scenario === "stage-retained" || scenario === "stream-latest") clickLabel(bv, /▸ Thinking/);
    if (scenario === "stage-retained") clickLabel(bv, /▾ 阶段乙/);
    const survivor = scenario === "unrelated" ? message(910, "无关阶段", "UNRELATED_FIXTURE") : b;
    entries = [user, survivor].map((m) => ({ type: "message", message: structuredClone(m) }));
    handlers.get("session_compact")({}, ctx);
    const restored = new AssistantMessageComponent(entries[1].message);
    const output = clean(restored);
    if (scenario === "stage-removed") { assert.match(output, /▾ 阶段乙/); assert.doesNotMatch(output, /SECOND_FIXTURE/); }
    if (scenario === "stage-retained") { assert.match(output, /▸ 阶段乙/); clickLabel(restored, /▸ 阶段乙/); assert.match(clean(restored), /SECOND_FIXTURE/); }
    if (scenario === "ambiguous" || scenario === "unrelated") {
      assert.match(output, /▸ 执行记录/);
      assert.doesNotMatch(output, /FIRST_FIXTURE|UNRELATED_FIXTURE|Thinking/);
    }
    if (scenario === "stream-latest") assert.match(output, /LATEST_FIXTURE/);
  } finally { handlers.get("session_shutdown")(); }
});

for (const reset of ["session_tree", "session_start"]) test(`compaction prunes removed thinking choices and ${reset} clears retained choices`, () => {
  initTheme("dark", false);
  const handlers = new Map();
  mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  let entries = [];
  const ctx = { mode: "tui", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined },
    ui: { theme, setWidget(_key, factory) { factory?.({ requestRender() {} }, theme); } } };
  const user = { role: "user", content: "检查压缩状态" };
  const removed = message(910, "相同阶段", "REMOVED_PRIVATE"), retained = message(911, "相同阶段", "RETAINED_PRIVATE");
  const emitMessage = (m) => { handlers.get("message_start")({ message: m }); handlers.get("message_end")({ message: m }); };
  try {
    handlers.get("session_start")({}, ctx);
    handlers.get("before_agent_start")({ prompt: user.content, systemPromptOptions: { promptGuidelines: [] } });
    emitMessage(user); emitMessage(removed); emitMessage(retained);
    const rv = new AssistantMessageComponent(removed), kv = new AssistantMessageComponent(retained);
    clean(rv); clean(kv);
    clickLabel(rv, /▸ Thinking/); clickLabel(kv, /▸ Thinking/);
    assert.match(clean(rv), /REMOVED_PRIVATE/); assert.match(clean(kv), /RETAINED_PRIVATE/);
    entries = [user, retained].map((m) => ({ type: "message", message: structuredClone(m) }));
    handlers.get("session_compact")({}, ctx);
    const restored = new AssistantMessageComponent(entries[1].message);
    assert.match(clean(restored), /RETAINED_PRIVATE/);
    const reused = structuredClone(removed); emitMessage(reused);
    const reusedView = new AssistantMessageComponent(reused);
    assert.match(clean(reusedView), /▸ Thinking/);
    assert.doesNotMatch(clean(reusedView), /REMOVED_PRIVATE/, "removed key must not retain an expansion choice");
    handlers.get(reset)({}, ctx);
    const resetView = new AssistantMessageComponent(entries[1].message);
    assert.doesNotMatch(clean(resetView), /RETAINED_PRIVATE|Thinking/);
    clickLabel(resetView, /▸ 执行记录/);
    clickLabel(resetView, /▸ 相同阶段/);
    assert.match(clean(resetView), /▸ Thinking/);
    assert.doesNotMatch(clean(resetView), /RETAINED_PRIVATE/);
  } finally { handlers.get("session_shutdown")(); }
});
