# Pi compatibility

`pi-mindfold` **0.4.0** is tested against managed Pi **1.5.0** and **1.8.0** on Node.js `>=22.19.0` (verified on Node.js `v24.16.0`), using one active CLI session per process.

## Results

| Check | Pi 1.5.0 | Pi 1.8.0 |
|---|---|---|
| Full regression suite (`npm test`) | 160 passed, 0 failed, 0 skipped | 160 passed, 0 failed, 0 skipped |
| Syntax checks (`npm run check`) | Passed | Passed |
| Extension loader smoke (`compat-smoke.mjs`) | 18 extensions, 0 errors, 35 tools | 18 extensions, 0 errors, 35 tools |
| Command & MCP codemode contract | `/mindfold`, `code` required, `reachesTools` function | `/mindfold`, `code` required, `reachesTools` function |
| External model calls in smoke check | 0 | 0 |

Earlier `0.2.0` / `0.3.0` releases validated Pi `1.0.0` and `1.3.0`; those older Pi versions are not installed on the current host and were not re-tested for `0.4.0`.

## Host compatibility notes

- **Pi 1.8.0 layout adapter**: supports Pi `1.8.0`'s `Container.childLines` layout alongside Pi `1.5.0`'s `mouseLayout`, and forwards assistant `messageId` and `timestamp` fields cleanly.
- **Custom Pi root**: tests resolve Pi's managed installation automatically; set `COMPACT_PI_ROOT` to an installed `@earendil-works/pi-coding-agent` package directory when validating another installation path.

## Fullscreen requirements

Use Pi **fullscreen** mode with terminal mouse support (`pi --tui-mode fullscreen` or `"tuiMode": "fullscreen"` in `~/.pi/agent/settings.json`; on Windows `%USERPROFILE%\.pi\agent\settings.json`) for clickable turn, stage, Thinking, and tool summary headers, interactive **Turns** navigation, and automatic scroll anchoring.

Regular mode still renders indented summaries and tool intents, while scrolling remains terminal-managed and per-item mouse expansion is unavailable. Global folding controls and `Ctrl+Alt+T` are removed in `0.4.0`.

## Limits and upgrade note

- Remote MCP server calls and arbitrary third-party approval widgets beyond standard interactive TUI components remain outside automated test coverage.
- `/reload` reloads extensions inside a running Pi process, but upgrading Pi itself requires exiting and restarting Pi.
