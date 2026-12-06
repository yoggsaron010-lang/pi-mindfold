import { assistantPublicText } from "./thinking-intent.js";
import { readTurnIntent } from "./turn-intent.js";
import { normalizeDisplaySummary } from "../vendor/pi-tool-explain/display-summary.js";

/** A boundary requires a complete, explicit leading public line, never reasoning. */
export function readStageIntent(message, { complete = false } = {}) {
  if (message?.role !== "assistant") return undefined;
  const turn = readTurnIntent(message, { complete });
  if (turn.pending) return undefined;
  const source = assistantPublicText(message);
  if (turn.range && !/^(?:[ \t]*\r?\n)*(?:Turn intent:|用户目的[：:])/iu.test(source)) return undefined;
  const text = source.slice(turn.range?.end ?? 0);
  const match = /^(?:[ \t]*\r?\n)*(?:活动意图[：:]|Activity intent:)[ \t]*([^\r\n]*)(?:\r?\n|$)/iu.exec(text);
  if (!match || (!complete && !match[0].endsWith("\n"))) return undefined;
  return normalizeDisplaySummary(match[1]);
}

export function assignStage(store, group, message, key, complete) {
  let stage = store.messageStages.get(key);
  if (!stage) {
    stage = group.stages.at(-1);
    if (!stage) {
      stage = { id: `stage:${key}`, group, firstMessageKey: key };
      group.stages.push(stage);
    }
    stage.firstMessageKey ??= key;
    store.messageStages.set(key, stage);
  }
  if (store.stageBoundaries.has(key)) return stage;
  const title = readStageIntent(message, { complete });
  if (!title) return stage;
  store.stageBoundaries.add(key);
  const current = group.stages.at(-1);
  if (current.title === title) stage = current;
  else if (!current.title && ![...store.calls.values()].some((call) => call.stage === current)) {
    current.title = title;
    current.boundaryKey = key;
    stage = current;
  } else {
    stage = { id: `stage:marker:${key}`, group, title, boundaryKey: key, firstMessageKey: key };
    group.stages.push(stage);
  }
  store.messageStages.set(key, stage);
  return stage;
}

export function hasStages(group) { return group.stages.some((stage) => stage.title); }

export function stageStats(store, stage, instances) {
  const calls = [...store.calls.values()].filter((call) => call.stage === stage);
  const failed = calls.filter((call) => call.isError || call.failedBeforeStart || instances.get(call.id)?.result?.isError).length;
  return { count: calls.length, failed, error: failed > 0 || !!stage.assistantError };
}

export function stageLabel(stage, open, stats) {
  const english = stage.group.language === "en";
  const title = stage.title ?? (english ? "Unlabeled activity" : "未命名活动");
  const error = stats.failed ? (english ? `${stats.failed} failed` : `${stats.failed} 项失败`) : (english ? "interrupted" : "已中断");
  const failure = stats.error ? ` · ${error}` : "";
  return `${open ? "▾" : "▸"} ${title} · ${stats.count} ${english ? "tools" : "个工具"}${failure}`;
}
