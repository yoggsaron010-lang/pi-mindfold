import { getDisplaySummary } from "../vendor/pi-tool-explain/display-summary.js";
import { intentFor } from "./intent.js";

/** Non-tool source blocks are conservative barriers, even in one batch. */
export function toolSourceSegments(message) {
  const segments = new Map();
  let segment = 0;
  for (const block of message?.content ?? []) {
    if (block.type === "toolCall") segments.set(block.id, segment);
    else segment++;
  }
  return segments;
}

/** Only adjacent siblings in one physical batch host may share a summary.
 * Work on the unfiltered order: unavailable/hidden calls remain separators.
 * Member call IDs, never a frame index, are the disclosure identities.
 */
export function adjacentToolGroups(rows) {
  const groups = [];
  for (const row of rows) {
    const call = row.entry;
    const intent = intentFor(call.args, call.name, call.group.language);
    const explicit = getDisplaySummary(call.args) || (call.name === "codemode"
      && /^\s*(?:\/\/\s*@options:[^\r\n]*\r?\n)?\s*\/\/\s*(?:意图[：:]|intent:)\s*\S/iu.test(call.args?.code ?? ""));
    const previous = groups.at(-1), first = previous?.members[0].entry;
    if (explicit && row.component && previous?.explicit && previous.members.at(-1).component
      && first.name === call.name && previous.intent === intent && first.group === call.group
      && first.stage === call.stage && first.batch === call.batch && first.parent === call.parent
      && previous.members[0].segment === row.segment) {
      previous.members.push(row);
    } else groups.push({ id: call.id, intent, explicit: Boolean(explicit), members: [row] });
  }
  return groups;
}

export function toolStatus({ entry, component }) {
  if (entry.failedBeforeStart || entry.isError || component?.result?.isError) return "✗";
  if ((entry.result && !entry.partial) || (component?.result && !component.isPartial)) return "✓";
  return entry.started ? "running" : "queued";
}

export function toolGroupStatus(members) {
  const statuses = members.map(toolStatus);
  const running = statuses.includes("running"), queued = statuses.includes("queued");
  return {
    status: statuses.includes("✗") ? "✗" : running ? "running" : queued ? "queued" : "✓",
    completed: statuses.filter(status => status === "✓" || status === "✗").length,
    running, queued,
  };
}
