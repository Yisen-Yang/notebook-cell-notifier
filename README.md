# Notebook Cell Notifier

[![Open VSX Version](https://img.shields.io/open-vsx/v/Yisen-Yang/notebook-cell-notifier?label=Open%20VSX)](https://open-vsx.org/extension/Yisen-Yang/notebook-cell-notifier)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A lightweight extension that keeps an eye on your notebook cells for you. Works in both **VS Code + Jupyter** and **Positron**, automatically detecting the environment.

一个轻量级插件，替你盯着 Notebook 的 cell 运行：运行时状态栏实时计时，结束弹窗提醒（成功/失败、耗时、可一键跳回该 cell）。自动识别 VS Code + Jupyter 与 Positron 两种环境。

- **Live timer** in the status bar while a cell is running (`12.3s` / `3:42` / `1:05:23`), refreshing every 0.5s.
- **Completion popup** with success/failure status and elapsed time, with a **Jump** button to return to that cell.
- **Failure popup** (persistent, red) including the last error line, plus a **Copy error** button.

## Install / 安装

- **Positron**: Extensions → search `Notebook Cell Notifier` → Install (from Open VSX).
- **VS Code / VSCodium / Cursor**: Extensions → search `Notebook Cell Notifier` → Install.
- **Offline / 离线**: download the `.vsix` from [Releases](https://github.com/Yisen-Yang/notebook-cell-notifier/releases), then `Extensions → … → Install from VSIX…`.

## Features / 功能

| Capability | VS Code + Jupyter | Positron |
|---|---|---|
| Live run timer | ✓ | ✓ |
| Success notification | ✓ | ✓ |
| Failure notification with error text | ✓ | ✓ |
| Jump to finished cell | ✓ | ✓ |
| Environment detection | `onDidChangeNotebookCellExecutionState` | `positron.runtime` / `positron.notebooks` |

## Configuration / 配置

| Setting | Default | Description |
|---|---|---|
| `notebookCellNotifier.enabled` | `true` | Master switch for the timer and notifications. |
| `notebookCellNotifier.showTimer` | `true` | Show elapsed time in the status bar while running. |
| `notebookCellNotifier.notifyOnSuccess` | `true` | Notify on successful completion. |
| `notebookCellNotifier.notifyOnFailure` | `true` | Notify on failure (ignores `minDurationSeconds`). |
| `notebookCellNotifier.minDurationSeconds` | `0` | Minimum run time before a success popup. `0` = always. |

Example `settings.json`:

```json
{
  "notebookCellNotifier.enabled": true,
  "notebookCellNotifier.showTimer": true,
  "notebookCellNotifier.notifyOnSuccess": true,
  "notebookCellNotifier.notifyOnFailure": true,
  "notebookCellNotifier.minDurationSeconds": 30
}
```

## Commands / 命令

Open the Command Palette (`Ctrl/Cmd + Shift + P`) and type `Notebook Cell Notifier:`.

| Command | Description |
|---|---|
| `Notebook Cell Notifier: Jump to running cell` | Focus the currently running cell. |
| `Notebook Cell Notifier: Diagnose cell execution states` | Write all cells' execution state to the log. |
| `Notebook Cell Notifier: Dump Positron extension API` | *(Positron only)* Dump the `positron` API surface. |
| `Notebook Cell Notifier: Run a cell (diagnostic)` | *(Positron only)* Run a cell by index. |
| `Notebook Cell Notifier: Self-test failure notification` | *(Positron only)* Append a failing cell and run it. |
| `Notebook Cell Notifier: Clean up self-test cells` | *(Positron only)* Remove self-test cells. |

## Sound alerts (optional) / 声音提醒（可选）

This extension shows popups only. For audio cues, add to `settings.json`:

```json
{
  "accessibility.signals.notebookCellCompleted": { "sound": "on" },
  "accessibility.signals.notebookCellFailed": { "sound": "on" },
  "accessibility.signalOptions.volume": 80
}
```

## Logs / 日志

- Positron: `~/.positron/notebook-cell-notifier.log`
- VS Code: `~/.notebook-cell-notifier/notebook-cell-notifier.log`

If notifications don't fire, run `Notebook Cell Notifier: Diagnose cell execution states` and check the log.

若不弹提醒，运行 `Notebook Cell Notifier: Diagnose cell execution states`，然后查看上面的日志文件。

## Privacy / 隐私

Runs entirely locally. No network requests, no telemetry, no data collection.

完全本地运行，无网络请求、无遥测、不收集任何数据（适合医疗/敏感数据环境）。

## Build / 打包

```bash
npx @vscode/vsce package
```

## License

MIT © Yisen-Yang
