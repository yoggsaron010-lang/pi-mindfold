import { test } from "node:test";
import assert from "node:assert/strict";
import { ActivityStore, messageKey } from "../src/activity-store.js";
import { CompactController } from "../src/controller.js";
import { retainedMessageKeys, snapshotMessages } from "../src/retained-messages.js";
import mindfold from "../index.js";

const msg = (text) => ({ role: "assistant", timestamp: 910, content: [{ type: "text", text }] });
const snapshot = (pairs, ids) => snapshotMessages(new Map(pairs), ids);

test("full source JSON matches independent of field order, never timestamp alone", () => {
  const before = snapshot([["a", msg("A")], ["b", msg("B")]]);
  const after = snapshot([["a", { content: [{ text: "B", type: "text" }], timestamp: 910, role: "assistant" }]]);
  assert.deepEqual([...retainedMessageKeys(before, after)], [["b", "a"]]);
  assert.equal(retainedMessageKeys(before, snapshot([["a", msg("unrelated")]])).size, 0);
});

test("identical cloned messages fail closed, including duplicates remaining after a reference match", () => {
  const a = msg("same"), b = structuredClone(a);
  const before = snapshot([["a", a], ["b", b]]);
  assert.equal(retainedMessageKeys(before, snapshot([["x", structuredClone(a)]])).size, 0);
  assert.deepEqual([...retainedMessageKeys(before, snapshot([["x", a], ["y", structuredClone(b)]]))], [["a", "x"]]);
  assert.equal(retainedMessageKeys(snapshot([["a", a]]), snapshot([["x", structuredClone(a)], ["y", structuredClone(a)]])).size, 0);
});

test("durable session entry IDs outrank duplicate content and contradictory IDs veto fallback", () => {
  const a = msg("same"), b = structuredClone(a);
  const before = snapshot([["a", a], ["b", b]], new Map([["a", "entry-a"], ["b", "entry-b"]]));
  const after = snapshot([["x", structuredClone(b)]], new Map([["x", "entry-b"]]));
  assert.deepEqual([...retainedMessageKeys(before, after)], [["b", "x"]]);
  assert.equal(retainedMessageKeys(snapshot([["a", a]], new Map([["a", "one"]])), snapshot([["x", a]], new Map([["x", "two"]]))).size, 0);
});

test("collision replay reconstructs batches, boundaries, first-message keys and tool segments", () => {
  const store = new ActivityStore(), controller = new CompactController(store);
  const a = msg("Activity intent: Alpha\n");
  const b = msg("Activity intent: Beta\n");
  a.content.push({ type: "toolCall", id: "removed-call", name: "read", arguments: {} });
  b.content.push({ type: "toolCall", id: "retained-call", name: "read", arguments: {} });
  store.begin(); store.assistant(a, false, true); store.assistant(b, false, true);
  controller.rememberToolSegments(a); controller.rememberToolSegments(b);
  const evidence = snapshotMessages(store.assistantSources);
  const clone = structuredClone(b);
  controller.clear(); store.restore([{ type: "message", message: clone }]); controller.rememberToolSegments(clone);
  const key = messageKey(clone), stage = store.messageStages.get(key);
  assert.equal(retainedMessageKeys(evidence, snapshotMessages(store.assistantSources)).get(messageKey(b)), key);
  assert.equal(store.current.firstMessageKey, key);
  assert.equal(stage.firstMessageKey, key); assert.equal(stage.boundaryKey, key);
  assert.equal(stage.title, "Beta"); assert.deepEqual([...store.stageBoundaries], [key]);
  assert.equal(store.calls.get("retained-call").batch, key);
  assert.equal(store.calls.get("retained-call").stage, stage);
  assert.equal(store.calls.has("removed-call"), false);
  assert.deepEqual([...controller.toolSegments.keys()], [key]);
  assert.equal(controller.toolSegments.has(messageKey(b)), false);
});

test("store evidence follows latest streamed source object and reset clears read-only indexes", () => {
  const store = new ActivityStore(); store.begin();
  const initial = msg("partial"); store.assistant(initial, true, true);
  const latest = msg("complete"); store.assistant(latest, false);
  const key = messageKey(latest);
  assert.equal(store.assistantSources.get(key), latest);
  store.assistantSources.clear(); assert.equal(store.assistantSources.get(key), latest);
  const before = snapshotMessages(store.assistantSources);
  const clone = structuredClone(latest);
  store.restore([{ type: "message", id: "persisted", message: clone }]);
  assert.deepEqual([...retainedMessageKeys(before, snapshotMessages(store.assistantSources))], [[key, messageKey(clone)]]);
  assert.equal(store.assistantEntryIds.get(messageKey(clone)), "persisted");
  store.reset(); assert.equal(store.assistantSources.size, 0); assert.equal(store.assistantEntryIds.size, 0);
});

test("session_compact skips full-source fingerprinting when the current turn is already settled", () => {
  const handlers = new Map();
  let entries = [];
  const ctx = { mode: "headless", cwd: process.cwd(), sessionManager: { buildContextEntries: () => entries, getSessionDir: () => undefined } };
  mindfold({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, appendEntry() {} });
  let reads = 0;
  const assistant = { role: "assistant", timestamp: 950, stopReason: "stop", content: [{ type: "text", text: "done" }] };
  Object.defineProperty(assistant, "trap", { enumerable: true, get() { reads++; return "observed"; } });
  const user = { role: "user", content: "idle compact" };
  try {
    handlers.get("session_start")({}, ctx);
    handlers.get("before_agent_start")({ prompt: user.content, systemPromptOptions: { promptGuidelines: [] } });
    handlers.get("message_start")({ message: user });
    handlers.get("message_start")({ message: assistant });
    handlers.get("message_end")({ message: assistant });
    handlers.get("agent_settled")();
    entries = [{ type: "message", message: user }, { type: "message", message: structuredClone({ role: "assistant", timestamp: 950, stopReason: "stop", content: [{ type: "text", text: "done" }] }) }];
    reads = 0;
    handlers.get("session_compact")({}, ctx);
    assert.equal(reads, 0, "settled compaction must not hash historical messages");

    handlers.get("before_agent_start")({ prompt: "active compact", systemPromptOptions: { promptGuidelines: [] } });
    handlers.get("message_start")({ message: user });
    handlers.get("message_start")({ message: assistant });
    handlers.get("message_end")({ message: assistant });
    reads = 0;
    handlers.get("session_compact")({}, ctx);
    assert.ok(reads > 0, "active compaction snapshots retained message evidence");
  } finally { handlers.get("session_shutdown")(); }
});
