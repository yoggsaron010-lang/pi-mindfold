import { MouseRegion, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import {
  patchAggregateViewport, recordAggregateViewportRegion, releaseAggregateViewportRegion,
  resetAggregateViewportOwner, restoreAggregateViewport, scrollAggregateViewportComponent, scrollAggregateViewportRunStart, toggleAggregateViewportRun,
} from "../vendor/pi-tool-explain/aggregate-viewport.ts";
import { hydrateTurnTitles } from "./turn-history.js";
import { TurnsDirectory } from "./turns-directory.js";
import { messages } from "./locale.js";
import { installRenderBridge } from "./render-bridge.js";
import { hasStages } from "./activity-stage.js";
import { messageKey } from "./activity-store.js";
import { toolSourceSegments } from "./tool-group.js";

export class CompactController {
  assistants = new Set();
  tools = new Set();
  nested = new Map();
  instances = new Map();
  batchHosts = new Map();
  syntheticTools = new WeakSet();
  syntheticState = new WeakMap();
  resolvingTool = 0;
  definitions = new Map();
  runs = new Map();
  anchors = new Map();
  bodyAnchors = new Map();
  expandedTools = new Set();
  expandedThinking = new Set();
  itemLocations = new Map();
  recordOverrides = new Map();
  stageOverrides = new Map();
  stageHosts = new Map();
  toolSegments = new Map();
  constructor(store) {
    this.store = store;
    this.directory = new TurnsDirectory(this);
  }

  attach(ctx) {
    this.ctx = ctx;
    if (ctx.mode !== "tui") return;
    this.theme = ctx.ui.theme;
    if (!this.disposeRender) {
      patchAggregateViewport();
      this.disposeRender = installRenderBridge(this);
    }
    ctx.ui.setWidget("mindfold", (tui, theme) => {
      this.tui = tui;
      this.theme = theme;
      const control = {
        render: (width) => {
          const group = this.store.selected ?? this.store.current;
          const index = this.store.groups.indexOf(group);
          const text = theme.fg("muted", `‹ ${index + 1}/${this.store.groups.length} ›  [Turns]`);
          return [...this.directory.render(width), truncateToWidth(text, Math.max(0, width), "")];
        },
        invalidate() {},
      };
      return new MouseRegion(control, (event) => {
        const menu = this.directory.handleMouse(event);
        if (menu) return menu;
        if (event.y !== this.directory.rowCount) return;
        if (event.button !== "left" || !["press", "release", "click"].includes(event.type)) return;
        const group = this.store.selected ?? this.store.current;
        const index = this.store.groups.indexOf(group);
        const nav = `‹ ${index + 1}/${this.store.groups.length} ›`;
        const turnsX = visibleWidth(nav) + 2;
        let action;
        if (event.x >= turnsX && event.x < turnsX + 7) action = () => this.directory.toggle();
        else if (event.x === 0) action = () => this.select(-1);
        else if (event.x === visibleWidth(nav) - 1) action = () => this.select(1);
        if (!action) return;
        // Claim the press so repeated clicks are not interpreted as word selection.
        if (event.type === "click") action();
        return { handled: true };
      });
    }, { placement: "aboveEditor" });
    for (const call of this.store.calls.values()) {
      if (call.parent) { this.startNested(call); this.updateNested(call); }
    }
    this.changed();
  }

  record(component, group, width, height) {
    if (height === 0 || width <= 0) { releaseAggregateViewportRegion(component); return; }
    let run = this.runs.get(group);
    if (!run) {
      run = {
        owner: this, id: String(group.id), isValid: () => this.store.groups.includes(group),
        expanded: false,
        isExpanded: () => run.expanded, label: () => messages(this.store.language).dialogue(group.id),
        toggle: () => { run.action?.(); run.expanded = !run.expanded; this.changed(); },
      };
      this.runs.set(group, run);
    }
    this.anchors.set(group, component);
    recordAggregateViewportRegion(component, { run, width, height, titleRow: 0 });
  }

  rememberToolSegments(message) {
    const key = messageKey(message);
    if (key) this.toolSegments.set(key, toolSourceSegments(message));
  }

  locateItem(kind, id, component, group, row) {
    this.itemLocations.set(`${kind}:${id}`, { component, group, row });
  }

  isStageExpanded(stage) {
    if (!stage || !hasStages(stage.group)) return true;
    return this.stageOverrides.get(stage.id) ?? (!stage.group.settled && stage.group.stages.at(-1) === stage);
  }

  toggleStage(stage) {
    const location = this.itemLocations.get(`stage:${stage.id}`);
    if (!location) return;
    this.changeAt(location, () => {
      const open = !this.isStageExpanded(stage);
      this.stageOverrides.set(stage.id, open);
      this.recordOverrides.set(stage.group, true);
    }, () => this.itemLocations.get(`stage:${stage.id}`)?.row);
  }

  isRecordExpanded(group) {
    return this.recordOverrides.get(group) ?? !group.settled;
  }

  toggleRecord(group) {
    const location = this.itemLocations.get(`record:${group.id}`);
    if (!location) return;
    this.changeAt(location, () => this.recordOverrides.set(group, !this.isRecordExpanded(group)),
      () => this.itemLocations.get(`record:${group.id}`)?.row);
  }

  changeAt(location, action, offset) {
    const run = this.runs.get(location.group);
    if (!run) { action(); this.changed(); return; }
    run.action = action;
    try {
      toggleAggregateViewportRun(location.component, run, { position: "body", component: location.component, offset });
    } finally { run.action = undefined; }
  }

  settle() {
    const group = this.store.current;
    if (!group || group.settled) return;
    const automatic = !this.recordOverrides.has(group);
    const body = this.bodyAnchors.get(group);
    if (automatic && body) {
      this.changeAt({ ...body, group }, () => this.store.settle(), () => this.bodyAnchors.get(group)?.row);
    } else {
      this.store.settle();
      this.changed();
    }
  }

  toggleItem(kind, id) {
    if (kind !== "tool" && kind !== "thinking") return;
    const location = this.itemLocations.get(`${kind}:${id}`);
    if (!location) return;
    const set = kind === "thinking" ? this.expandedThinking : this.expandedTools;
    const ids = kind === "tool" ? location.members ?? [id] : [id];
    const action = () => {
      if (ids.some((member) => set.has(member))) for (const member of ids) set.delete(member);
      else {
        for (const member of ids) set.add(member);
        // Inspecting a detail is explicit interest in the execution record.
        this.recordOverrides.set(location.group, true);
        const stage = kind === "thinking" ? this.store.messageStages.get(id) : this.store.calls.get(id)?.stage;
        if (stage) this.stageOverrides.set(stage.id, true);
      }
    };
    this.changeAt(location, action, () => this.itemLocations.get(`${kind}:${id}`)?.row);
  }

  start() {
    const group = this.store.selected ?? this.store.current;
    const run = this.runs.get(group);
    const anchor = this.anchors.get(group);
    if (run && anchor) scrollAggregateViewportRunStart(anchor, run);
    this.changed();
  }

  refreshTurnTitles() {
    if (!this.store.groups.some((group) => !group.intentSummary && !group.prompt?.trim())) return;
    const entries = this.ctx?.sessionManager?.buildContextEntries?.();
    if (entries) hydrateTurnTitles(this.store, entries);
  }

  select(direction) {
    const index = this.store.groups.indexOf(this.store.selected ?? this.store.current);
    const group = this.store.groups[Math.max(0, Math.min(this.store.groups.length - 1, index + direction))];
    this.selectGroup(group);
  }

  selectGroup(group) {
    if (!this.store.groups.includes(group)) return;
    this.store.selected = group;
    const body = this.bodyAnchors.get(group);
    if (!body || !scrollAggregateViewportComponent(body.component, body.row)) {
      const anchor = this.anchors.get(group);
      if (anchor) scrollAggregateViewportComponent(anchor);
    }
    this.changed();
  }

  changed() {
    // Native updates and our render keys invalidate content when needed. Rebuilding
    // every historical Markdown component for each streamed token is quadratic.
    this.tui?.requestRender();
  }

  registerTool(component) {
    if (this.resolvingTool || this.syntheticTools.has(component)) return;
    this.instances.set(component.toolCallId, component);
  }

  batchHost(call) {
    let hosts = this.batchHosts.get(call.group);
    if (!hosts) { hosts = new Map(); this.batchHosts.set(call.group, hosts); }
    if (!hosts.has(call.batch)) {
      // Declaration order wins among real native roots already constructed.
      // Once chosen, late roots and execution reorder cannot move the anchor.
      const root = [...this.store.calls.values()].find((entry) => entry.group === call.group
        && entry.batch === call.batch && !entry.parent && this.instances.has(entry.id)
        && !this.syntheticTools.has(this.instances.get(entry.id)));
      if (root) hosts.set(call.batch, this.instances.get(root.id));
    }
    return hosts.get(call.batch);
  }

  syncSyntheticTool(component, call) {
    if (!component || !call || !this.syntheticTools.has(component)) return;
    const state = this.syntheticState.get(component) ?? {};
    const nextArgs = call.args ?? {};
    let dirty = false;
    if (state.args !== nextArgs) {
      component.args = nextArgs;
      state.args = nextArgs;
      dirty = true;
    }
    if (call.started && !state.started) {
      component.argsComplete = true;
      component.executionStarted = true;
      state.started = true;
      dirty = true;
    }
    const isError = Boolean(call.isError);
    const partial = Boolean(call.partial);
    if (call.result && (state.result !== call.result || state.isError !== isError || state.partial !== partial)) {
      component.result = { ...call.result, isError };
      component.isPartial = partial;
      state.result = call.result;
      state.isError = isError;
      state.partial = partial;
      dirty = true;
    }
    this.syntheticState.set(component, state);
    if (dirty) component.updateDisplay();
  }

  resolveTool(call) {
    const existing = this.instances.get(call.id);
    if (existing) {
      this.syncSyntheticTool(existing, call);
      return existing;
    }
    if (!this.tui) return undefined;
    const definition = this.definitions.get(call.name)?.definition;
    let component;
    this.resolvingTool++;
    try {
      component = new ToolExecutionComponent(call.name, call.id, call.args ?? {}, {}, definition, this.tui, this.ctx.cwd);
      this.syntheticTools.add(component);
    } finally { this.resolvingTool--; }
    this.syntheticState.set(component, { args: call.args ?? {} });
    this.syncSyntheticTool(component, call);
    this.instances.set(call.id, component);
    return component;
  }

  startNested(call) {
    if (!call.parent || !this.tui) return;
    const component = this.resolveTool(call);
    this.nested.set(call.id, component);
  }

  updateNested(call) {
    const component = call && (this.nested.get(call.id) ?? this.instances.get(call.id));
    if (!component) return;
    if (this.syntheticTools.has(component)) this.syncSyntheticTool(component, call);
    else if (call.parent && call.result) component.updateResult({ ...call.result, isError: call.isError }, call.partial);
  }

  clear() {
    this.directory.close();
    resetAggregateViewportOwner(this);
    this.assistants.clear();
    this.tools.clear();
    this.nested.clear();
    this.instances.clear();
    this.batchHosts.clear();
    this.syntheticTools = new WeakSet();
    this.syntheticState = new WeakMap();
    this.runs.clear();
    this.anchors.clear();
    this.bodyAnchors.clear();
    this.expandedTools.clear();
    this.expandedThinking.clear();
    this.itemLocations.clear();
    this.recordOverrides.clear();
    this.stageOverrides.clear();
    this.stageHosts.clear();
    this.toolSegments.clear();
  }

  dispose() {
    this.disposeRender?.();
    this.disposeRender = undefined;
    this.clear();
    restoreAggregateViewport();
    if (this.ctx?.mode === "tui") this.ctx.ui.setWidget("mindfold", undefined);
    this.tui = undefined;
  }
}
