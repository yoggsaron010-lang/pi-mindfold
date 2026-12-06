import { normalizeDisplaySummary } from "../vendor/pi-tool-explain/display-summary.js";

export function hasTurnWork(group) {
  return !group.settled || group.hasThinking || group.assistantError || group.declared.length > 0 || group.calls.length > 0;
}

export function turnRecordStats(store, group, instances) {
  const calls = [...new Set([...group.calls, ...group.declared])].map((id) => store.calls.get(id)).filter(Boolean);
  const failed = calls.filter((call) => call.failedBeforeStart || call.isError || instances.get(call.id)?.result?.isError).length;
  return { count: calls.length, failed, error: failed > 0 || !!group.assistantError };
}

/** Labels are derived from public metadata and lifecycle, never reasoning text. */
export function turnRecordLabel(group, expanded, stats) {
  const english = group.language === "en";
  const state = group.settled ? (english ? "Worked" : "执行记录") : (english ? "Working" : "执行中");
  const parts = [state, english ? `${stats.count} tools` : `${stats.count} 个工具`];
  if (stats.error) parts.push(english ? (stats.failed ? `${stats.failed} failed` : "interrupted") : (stats.failed ? `${stats.failed} 项失败` : "已中断"));
  if (group.settled && Number.isFinite(group.startedAt) && Number.isFinite(group.endedAt)) {
    const seconds = Math.max(0, Math.round((group.endedAt - group.startedAt) / 1000));
    parts.push(seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`);
  }
  const purpose = !group.settled && normalizeDisplaySummary(group.intentSummary);
  if (purpose) parts.push(purpose);
  return `${expanded ? "▾" : "▸"} ${parts.join(" · ")}`;
}
