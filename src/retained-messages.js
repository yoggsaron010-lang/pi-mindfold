import { createHash } from "node:crypto";

// Compaction only: full source identity is opaque evidence, never a UI summary
// or persisted payload. Sorting object keys makes JSON field order irrelevant.
function fingerprint(message) {
  try {
    const json = JSON.stringify(message, (_key, value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
    });
    return json === undefined ? undefined : createHash("sha256").update(json).digest("hex");
  } catch { return undefined; } // Non-JSON/cyclic evidence cannot authorize disclosure.
}

export function snapshotMessages(sources, entryIds = new Map()) {
  return [...sources].map(([key, message]) => ({ key, message, entryId: entryIds.get(key), fingerprint: fingerprint(message) }));
}

/** Only globally unique evidence pairs qualify. Never infer duplicate clone
 * identity by position or by elimination after another duplicate matched.
 * Persisted entry IDs outrank references, which outrank full-source JSON.
 * A changed clone without an ID/reference is deliberately not retained.
 */
export function retainedMessageKeys(before, after) {
  const result = new Map(), used = new Set();
  for (const field of ["entryId", "message", "fingerprint"]) {
    const index = (rows) => {
      const values = new Map();
      for (const row of rows) {
        const value = row[field];
        if (value === undefined) continue;
        const matches = values.get(value) ?? [];
        matches.push(row); values.set(value, matches);
      }
      return values;
    };
    const oldIndex = index(before), newIndex = index(after);
    for (const [value, oldRows] of oldIndex) {
      const newRows = newIndex.get(value);
      if (oldRows.length !== 1 || newRows?.length !== 1) continue;
      const old = oldRows[0], next = newRows[0];
      if (result.has(old.key) || used.has(next.key)) continue;
      if (old.entryId !== undefined && next.entryId !== undefined && old.entryId !== next.entryId) continue;
      result.set(old.key, next.key); used.add(next.key);
    }
  }
  return result;
}
