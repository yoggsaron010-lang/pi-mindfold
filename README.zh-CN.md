# pi-mindfold

收起冗长的思考与工具记录，直接找到你需要的回答。

[![npm version](https://img.shields.io/npm/v/pi-mindfold.svg)](https://www.npmjs.com/package/pi-mindfold)
[![Pi compatibility](https://img.shields.io/badge/Pi-1.5.0%20%7C%201.8.0-blue.svg)](./COMPATIBILITY.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) · [功能](#功能) · [安装与运行](#安装与运行) · [操作速查](#操作速查)

Mindfold 是 [Pi Coding Agent](https://github.com/earendil-works/pi) 的对话展示插件。它将每一轮的思考、阶段与工具详情整理为带意图标签的层级缩进折叠树，让回答正文清晰可读。对话变长后，还可以通过 **Turns 轮次目录**按请求目的直接跳回以前的回答。

## 看看实际效果

### 折叠视图：层级缩进与按需展开

执行期间以层级缩进展示当前进度，完成后自动收起记录并保留回答正文；点击记录、阶段、Thinking 或工具摘要标题即可原地展开详情。

<p align="center">
  <img src="./assets/demo-collapse.gif" alt="折叠视图演示：层级缩进的阶段与工具摘要在完成后自动收起，点击可逐层展开详情" width="960">
</p>

### Turns：按请求目的找回回答

打开 **Turn History**，按一句话请求摘要选择轮次，通过键盘或鼠标在历史回答之间快速跳转。

<p align="center">
  <img src="./assets/demo-turns.gif" alt="Turns 演示：展开 Turn History 目录并在三个轮次的回答正文之间跳转" width="960">
</p>

## 功能

- **整轮执行记录**：执行期间保持展开，完成后自动收起，助手回答保留在外部。
- **层级缩进阶段**：根据公开进度标签划分阶段，每一级子树（`轮次 → 阶段 → 思考 / 工具 → 详情`）向右缩进 2 个空格。
- **合并工具摘要**：同批次、同阶段中相邻且工具名与意图一致的调用合并为一行摘要，点击原地展开各成员的原生 Pi 详情。
- **独立 Thinking 折叠**：每条助手消息开头显示一行 `▸ Thinking — <意图>`，点击可展开或收起 API 返回的思考内容。
- **交互审批安全保留**：需要交互确认的挂起调用会标记 `[needs attention]`，即使父级折叠也保持控件可见。
- **请求目录导航**：通过 **Turns**（`‹ 1/3 ›  [Turns]`）按意图摘要浏览轮次，直接定位到对应回答正文。
- **自动切换意图语言**：中文输入使用中文意图，其他语言输入使用英文意图。
- **会话恢复**：重载或恢复会话后，继续保留已保存的轮次摘要与工具记录。
- **不增加模型请求**：意图标签直接在正常回答与工具调用中生成。

## 安装与运行

### 1. 安装插件

需要 Node.js **22.19 或更新版本**，以及可正常运行的 [Pi CLI](https://github.com/earendil-works/pi#readme)。Mindfold 已在 Pi **1.5.0** 和 **1.8.0** 上测试，面向同一进程中只有一个活动会话的 CLI 使用方式，详见[兼容性说明](./COMPATIBILITY.md)。

```sh
pi install npm:pi-mindfold
```

这会安装 **npm 上已发布的版本**。如需运行本地工作目录中的功能，改为在该目录安装：

```sh
cd pi-mindfold
pi install .
```

也可以直接安装 GitHub 版本：

```sh
pi install git:github.com/yoggsaron010-lang/pi-mindfold
```

选择一种安装来源，避免 Pi 同时加载多份 Mindfold。

### 2. 启动 Pi

```sh
pi --tui-mode fullscreen
```

如果 Pi 已经在运行，输入 `/reload` 加载插件。若同时升级了 Pi 本身，需要退出后重新启动。继续使用你已配置好的 Pi 模型连接，Mindfold 不需要额外的 API Key。

点击标题、使用 Turns 目录以及自动滚动定位，需要 Pi 的 **fullscreen 模式**。如需设为默认，可在 `~/.pi/agent/settings.json`（Windows 上为 `%USERPROFILE%\.pi\agent\settings.json`）中设置 `"tuiMode": "fullscreen"` 后重启 Pi。普通终端模式仍可显示摘要，滚动与点击交互由 fullscreen 模式提供。

### 3. 发送请求

例如，在 Pi 输入：

```text
检查这个项目，并说明如何运行测试。
```

输入框上方会显示控制栏：

```text
‹ 1/3 ›  [Turns]
```

`1/3` 表示当前选中第 1 轮，共有 3 轮可浏览。一轮包含一次用户请求及完成该请求所需的工具执行过程。

## 使用方法

### 按层级缩进跟踪一轮执行

执行过程中，整轮记录默认展开，每往下一层向右缩进 2 个空格，一眼区分轮次、阶段与具体工具调用：

```text
▾ Working · 4 tools
  ▸ Inspect project structure · 2 tools
  ▾ Verify changes · 2 tools
    ▸ Thinking — Verify changes
    ▸ ✓ read — Find the test command
    ▸ running nushell — Run the tests

回答正文…

‹ 1/3 ›  [Turns]
```

请求最终完成后，整轮记录会自动收起为 `▸ Worked · …`（显示耗时以及失败或中断状态），回答正文保留在外面。工具循环与重试期间不会提前收起。

点击整轮记录、阶段、`Thinking` 或工具摘要标题即可手动切换展开状态。合上再重新打开父级会保留各子项的展开选择；手动展开或折叠后，完成时不会覆盖你的选择。

### 按需查看思考与工具详情

点击 `▸ Thinking — <公开意图>`（未提供意图时显示 `▸ Thinking`），即可原地查看该条助手消息实际收到的思考内容，再次点击收起。点击工具摘要，可在其下方以更深两格缩进原地展开 Pi 原生参数、输出以及嵌套工具调用。

同批次、同阶段、同一父级中相邻且工具名与显式意图相同的调用会合并为一行摘要；点击时会完整展开每个成员的原生区块，同时保留输入框焦点。待处理的交互式工具调用会显示 `[needs attention]`，避免审批按钮被父级折叠遮挡。

展开仅能显示 Pi 实际收到的内容，工具已截断或模型未返回的内容无法恢复。输入 `/mindfold start` 可定位到选中轮次的思考或工具活动开头。

### 用 Turns 浏览请求目录

点击 `[Turns]` 或输入 `/mindfold turns`，目录会向上展开。每行显示轮次编号和一句用户目的摘要。

- 点击条目，或用 `↑` / `↓` 选择后按 `Enter`，跳到对应回答。
- 使用鼠标滚轮浏览，目录一次最多显示 8 条。
- `●` 标记当前选中的轮次，`Esc` 关闭目录。
- 直接打字会关闭目录并继续在输入框输入。

新轮次的摘要由模型在正常回答中生成。旧轮次或没有摘要的回答，显示用户原消息的简短预览。摘要会消耗少量输出 token，不额外调用模型。

浏览相邻轮次时，也可以点击 `‹` 或 `›`。箭头和目录条目都会跳到**该轮正文开头**，保留原有的折叠或展开状态。目录只包含当前会话分支及上下文压缩后保留的轮次。

## 操作速查

| 操作 | 按钮 | 命令 |
|---|---|---|
| 展开或折叠整轮执行记录 | 点击记录标题 | — |
| 展开或折叠某个阶段 | 点击阶段标题 | — |
| 展开或折叠工具组原生详情 | 点击工具摘要 | — |
| 展开或折叠单条消息的 Thinking | 点击 Thinking 摘要 | — |
| 跳到最早的思考或工具活动 | — | `/mindfold start` |
| 跳到上一轮或下一轮回答 | `‹` / `›` | `/mindfold prev`、`/mindfold next` |
| 打开或关闭请求目录 | `[Turns]` | `/mindfold turns` |
| 查看插件状态 | — | `/mindfold status` |

单独输入 `/mindfold` 可切换 Turns 目录，`/compact-thinking` 作为兼容别名接受相同参数。

## 恢复、备份与卸载

按 Pi 原有方式恢复会话，Mindfold 会恢复可用的轮次标题与已保存的工具记录。复制或备份会话文件时，**同时保留旁边的 `.mindfold/` 文件夹**，较大的工具显示记录保存在其中。

卸载时使用安装时的同一来源，随后执行 `/reload` 或重启 Pi：

```sh
pi remove npm:pi-mindfold
```

GitHub 安装使用 `pi remove git:github.com/yoggsaron010-lang/pi-mindfold`；本地安装则传入对应目录路径。已有会话记录仍保留在磁盘中。

## 文档与贡献

详见[兼容性说明](./COMPATIBILITY.md)、[验证记录](./VERIFICATION.md)和 [Pi 文档](https://github.com/earendil-works/pi#readme)。遇到问题可提交 [GitHub Issue](https://github.com/yoggsaron010-lang/pi-mindfold/issues)，也欢迎通过 Pull Request 改进项目。

验证本地修改时，需要 Node.js 22.19+ 和已安装的 Pi：

```sh
npm test
npm run check
```

测试会自动查找 Pi 的 managed 安装。使用其他安装布局时，先将 `COMPACT_PI_ROOT` 设置为本机 `@earendil-works/pi-coding-agent` 包所在目录，再运行 `npm test`。

## 致谢与许可

感谢 [@Nyarlathoteppppp](https://github.com/Nyarlathoteppppp) 及 [pi-tool-explain](https://github.com/Nyarlathoteppppp/pi-tool-explain) 提供 Mindfold 使用的意图与展示代码。上游工作还包括 [MasuRii 的 pi-tool-display](https://github.com/MasuRii) 和 [Mert Deveci 的 pi-tool-display-summary](https://github.com/mertdeveci5)，完整许可说明见 [THIRD_PARTY.md](./THIRD_PARTY.md)。

本项目采用 [MIT License](./LICENSE)。
