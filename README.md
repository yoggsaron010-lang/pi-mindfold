# pi-mindfold

Keep Pi conversations readable, then jump straight to the answer you need.

[![npm version](https://img.shields.io/npm/v/pi-mindfold.svg)](https://www.npmjs.com/package/pi-mindfold)
[![Pi compatibility](https://img.shields.io/badge/Pi-1.5.0%20%7C%201.8.0-blue.svg)](./COMPATIBILITY.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[简体中文](./README.zh-CN.md) · [Features](#features) · [Install and run](#install-and-run) · [Controls](#controls)

Mindfold is an extension for [Pi Coding Agent](https://github.com/earendil-works/pi). It organizes each turn's thinking, stages, and tool details into an indented collapsible tree with short intent labels while keeping the assistant's response readable. When a conversation grows, open **Turns** to find an earlier request by its purpose and jump straight to its answer.

## See it in action

### Folding: indented stages and tool details

Live work stays visible in an indented tree while running, then auto-folds on completion with the answer outside. Click any record, stage, Thinking, or tool summary header to inspect details in place.

<p align="center">
  <img src="./assets/demo-collapse.gif" alt="Folding demo: live indented stages and tool summaries auto-fold on completion, then expand on click" width="960">
</p>

### Turns: find an earlier answer

Open **Turn History**, browse requests by their one-sentence intent summary, and jump between earlier answers with keys or clicks.

<p align="center">
  <img src="./assets/demo-turns.gif" alt="Turns demo: open Turn History and jump directly between three response bodies" width="960">
</p>

## Features

- **Whole-turn records** — stay open while working and fold automatically at settlement, leaving the final answer readable outside.
- **Indented stages** — organize work under explicit public progress labels, shifting each nested level (`record → stage → Thinking / tools → details`) two spaces right.
- **Grouped tool summaries** — adjacent matching calls in the same batch and stage share one summary; click to open all members' native Pi details in place.
- **Independent Thinking disclosure** — each assistant message starts with one `▸ Thinking — <intent>` row; click to show or fold API-returned thinking.
- **Safe pending approvals** — interactive tool calls show `[needs attention]` and stay visible even when parent headers are folded.
- **A directory of requests** — open **Turns** (`‹ 1/3 ›  [Turns]`) to browse intent summaries and jump straight to earlier response bodies.
- **Automatic intent language** — Chinese requests get Chinese labels; other languages get English labels.
- **Session recovery** — retain saved turn summaries and tool records across reloads and session resumption.
- **No extra model requests** — generate intent labels within normal responses and tool calls.

## Install and run

### 1. Install the extension

You need Node.js **22.19 or newer** and a working [Pi CLI installation](https://github.com/earendil-works/pi#readme). Mindfold is tested with Pi **1.5.0** and **1.8.0**, using one active CLI session per process; see [compatibility](./COMPATIBILITY.md).

```sh
pi install npm:pi-mindfold
```

This installs the latest **published npm release**. To run the features in a local checkout, install that checkout instead:

```sh
cd pi-mindfold
pi install .
```

To install the GitHub version directly:

```sh
pi install git:github.com/yoggsaron010-lang/pi-mindfold
```

Choose one installation source so Pi loads one copy of Mindfold.

### 2. Start Pi

```sh
pi --tui-mode fullscreen
```

If Pi is already running, enter `/reload` to load the extension. Restart Pi if you also upgraded Pi itself. Use your existing Pi model connection; Mindfold needs no additional API key.

For clickable headers, the Turns menu, and automatic scroll positioning, use Pi's **fullscreen** mode. To make it default, set `"tuiMode": "fullscreen"` in `~/.pi/agent/settings.json` (on Windows, `%USERPROFILE%\.pi\agent\settings.json`) and restart Pi. Regular mode still shows summaries, while scrolling and mouse interactions depend on fullscreen mode.

### 3. Send a request

For example, ask Pi:

```text
Inspect this project and explain how to run its tests.
```

The control bar appears above the editor:

```text
‹ 1/3 ›  [Turns]
```

`1/3` means turn 1 is selected out of 3 available turns. A turn covers one user request and the tool work needed to answer it.

## Use Mindfold

### Follow a turn as an indented tree

Active turns stay expanded as work streams in, shifting each nested level two spaces right so structure stays clear at a glance:

```text
▾ Working · 4 tools
  ▸ Inspect project structure · 2 tools
  ▾ Verify changes · 2 tools
    ▸ Thinking — Verify changes
    ▸ ✓ read — Find the test command
    ▸ running nushell — Run the tests

Answer body…

‹ 1/3 ›  [Turns]
```

When a request settles, its turn record folds into `▸ Worked · …` (with elapsed time and any failure or interruption markers) while the answer stays visible outside. Only final settlement closes an automatic record; tool loops and retries stay open until completion.

Click any turn, stage, Thinking, or tool summary header to toggle it manually. Closing and reopening a record or stage preserves each child's open state, and manual choices override automatic closing at settlement.

### Inspect Thinking and tool details

Click `▸ Thinking — <public intent>` (or `▸ Thinking` when no intent was provided) to reveal API-returned thinking in place for that assistant message, then click again to fold it. Click any tool summary to open native Pi arguments, results, and nested tool calls directly beneath it, also shifted two spaces deeper.

Adjacent calls in the same batch, stage, and parent share one summary when their tool names and explicit intents match; clicking that summary expands every member's native block cleanly, keeping editor focus intact. Pending interactive calls show `[needs attention]` so approval controls never vanish behind collapsed parents.

Only content Pi actually received can be shown. Content already truncated by a tool or withheld by a model cannot be recovered. Use `/mindfold start` to jump to the start of the selected turn's thinking or tool activity.

### Browse requests with Turns

Click `[Turns]` or enter `/mindfold turns`. The directory opens upward, showing each turn number and a one-sentence summary of the user's goal.

- Click a row, or use `↑` / `↓` and `Enter`, to jump to its response.
- Use the mouse wheel to browse; the menu shows up to eight entries at a time.
- `●` marks the selected turn. `Esc` closes the menu.
- Typing closes the menu and continues in the editor.

New turn summaries come from the model's normal response. Older turns and responses without a summary show a short preview of the original user message. Labels use a few output tokens and require no separate model call.

For adjacent turns, click `‹` or `›`. Both the arrows and Turns entries jump to the **start of the response body**, preserving manual fold states. Navigation covers the active session branch and the turns retained after context compaction.

## Controls

| Action | Button | Command |
|---|---|---|
| Open or fold the whole record | Click its header | — |
| Open or fold a stage | Click its stage header | — |
| Open or fold a tool group's native details | Click its summary | — |
| Open or fold one message's Thinking | Click its Thinking summary | — |
| Go to the earliest thinking or tool activity | — | `/mindfold start` |
| Jump to the previous / next answer | `‹` / `›` | `/mindfold prev`, `/mindfold next` |
| Open or close the request directory | `[Turns]` | `/mindfold turns` |
| Check extension status | — | `/mindfold status` |

`/mindfold` alone toggles Turns. `/compact-thinking` accepts the same arguments as a compatibility alias.

## Resume, back up, or remove

Resume a session through Pi as usual; Mindfold restores its available turn titles and saved tool records. When copying or backing up session files, **keep the `.mindfold/` folder alongside them**: large tool display records are stored there.

To uninstall, pass the same source you installed from, then run `/reload` or restart Pi:

```sh
pi remove npm:pi-mindfold
```

For a GitHub installation, use `pi remove git:github.com/yoggsaron010-lang/pi-mindfold`. For a local installation, pass its directory path. Existing session records remain on disk.

## Documentation and contributing

See the [compatibility notes](./COMPATIBILITY.md), [verification notes](./VERIFICATION.md), and [Pi documentation](https://github.com/earendil-works/pi#readme). Report problems through [GitHub Issues](https://github.com/yoggsaron010-lang/pi-mindfold/issues) or submit a pull request.

To check a local change, use Node.js 22.19+ with Pi installed:

```sh
npm test
npm run check
```

Tests find Pi's managed installation automatically. For another installation layout, set `COMPACT_PI_ROOT` to the installed `@earendil-works/pi-coding-agent` package directory before running `npm test`.

## Credits and license

Thanks to [@Nyarlathoteppppp](https://github.com/Nyarlathoteppppp) and [pi-tool-explain](https://github.com/Nyarlathoteppppp/pi-tool-explain) for the intent and display code used by Mindfold. Upstream work includes [MasuRii's pi-tool-display](https://github.com/MasuRii) and [Mert Deveci's pi-tool-display-summary](https://github.com/mertdeveci5). See [THIRD_PARTY.md](./THIRD_PARTY.md) for notices.

[MIT License](./LICENSE).
