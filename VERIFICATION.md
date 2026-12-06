# Verification — 0.4.0

- **Date**: 2026-12-06
- **Release**: `0.4.0`
- **Runtime**: Node.js `v24.16.0` on Pi **1.5.0** and Pi **1.8.0**

## Automated test and package summary

| Check | Pi 1.5.0 | Pi 1.8.0 |
|---|---|---|
| `npm test` | 160 passed, 0 failed, 0 skipped | 160 passed, 0 failed, 0 skipped |
| `npm run check` | Passed | Passed |
| `node --import ./tests/host-imports.mjs ./scripts/compat-smoke.mjs` | 18 extensions, 0 errors, 35 tools, `/mindfold`, `externalModelCalls: 0` | 18 extensions, 0 errors, 35 tools, `/mindfold`, `externalModelCalls: 0` |
| `npm pack --dry-run` | 32 files packaged (`pi-mindfold-0.4.0.tgz`; tests, scripts, and local drafts excluded) | 32 files packaged (`pi-mindfold-0.4.0.tgz`; tests, scripts, and local drafts excluded) |

## Verified 0.4.0 behaviors

- **Whole-turn records & stages**:
  - Live turns stay open while active and fold automatically only on `agent_settled`, leaving assistant response text readable outside.
  - Explicit leading public `Activity intent:` lines (English and Chinese) form chronological stages (`current stage` open, earlier stages folded); manual overrides survive streaming, new stages, and parent folds; single-message tool-before-stage-switch ordering preserves earlier stage ownership.
- **Hierarchical indentation & grouped tool summaries**:
  - Nested structure shifts two spaces right per level (`record → stage → Thinking / tools → native details`), translating mouse `x` / `width` hitboxes and clamping cleanly on narrow terminals.
  - Adjacent matching calls group within the same record, stage, batch, parent, and source segment (`A → B → A`, body text, and Thinking blocks remain barriers); clicking expands all members' native Pi components in place with editor focus preserved.
  - Each assistant message provides an independent `▸ Thinking — <public intent>` row (falling back to `▸ Thinking` when no public label is emitted).
  - Pending interactive tool calls keep controls visible under `[needs attention]` even through folded ancestors; missing-first-host fallback and synthetic-to-native state sync keep headers and outputs consistent.
- **Compaction, reload, and Turns navigation**:
  - Active compaction migrates Thinking and stage overrides only via unambiguous retained-message identity mappings (settled compaction skips unnecessary snapshots); reloads and tree switches reset transient overrides and default history records closed.
  - `Turns` directory (`‹ 1/3 ›  [Turns]`, `/mindfold`, `/mindfold prev|next|turns|start|status`, and `/compact-thinking` alias) jumps directly to response bodies or turn starts while preserving editor focus.
- **Live Pi 1.8.0 demo & documentation verification**:
  - Real Pi `1.8.0` fullscreen `InteractiveMode` sessions captured English demos ([`assets/demo-collapse.gif`](./assets/demo-collapse.gif), [`assets/demo-turns.gif`](./assets/demo-turns.gif), [`assets/demo-collapsed.png`](./assets/demo-collapsed.png), [`assets/demo-expanded.png`](./assets/demo-expanded.png)), visually checked for 2-space indentation, folding transitions, Turns scrolling, and zero CJK leakage.
  - All local links and heading anchors verified across `README.md`, `README.zh-CN.md`, `COMPATIBILITY.md`, `VERIFICATION.md`, and `THIRD_PARTY.md`.

## Reproduce checks

With Node.js `22.19+` and Pi installed, run from the repository root:

```sh
npm test
npm run check
node --import ./tests/host-imports.mjs ./scripts/compat-smoke.mjs
npm pack --dry-run --json
git diff --check
```

To target another installed Pi release, set `COMPACT_PI_ROOT` to that host's `@earendil-works/pi-coding-agent` package directory before running `npm test` or `compat-smoke.mjs`.
