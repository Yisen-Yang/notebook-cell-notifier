# Notebook Cell Notifier

A lightweight extension that keeps an eye on your notebook cells for you.

- **Live timer** in the status bar while a cell is running (`12.3s` / `3:42` / `1:05:23`), refreshing every 0.5s.
- **Completion popup** with success/failure status and elapsed time, with a **Jump** button to return to that cell.
- **Failure popup** (persistent, red) including the last error line, plus a **Copy error** button.

Works in both **VS Code + Jupyter** and **Positron**, automatically detecting the environment.

## Features

| Capability | VS Code + Jupyter | Positron |
|---|---|---|
| Live run timer | ✓ | ✓ |
| Success notification | ✓ | ✓ |
| Failure notification with error text | ✓ | ✓ |
| Jump to finished cell | ✓ | ✓ |
| Environment detection | `onDidChangeNotebookCellExecutionState` | `positron.runtime` / `positron.notebooks` |

## Configuration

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

## Commands

Open the Command Palette (`Ctrl/Cmd + Shift + P`) and type `Notebook Cell Notifier:`.

| Command | Description |
|---|---|
| `Notebook Cell Notifier: Jump to running cell` | Focus the currently running cell. |
| `Notebook Cell Notifier: Diagnose cell execution states` | Write all cells' execution state to the log. |
| `Notebook Cell Notifier: Dump Positron extension API` | *(Positron only)* Dump the `positron` API surface. |
| `Notebook Cell Notifier: Run a cell (diagnostic)` | *(Positron only)* Run a cell by index. |
| `Notebook Cell Notifier: Self-test failure notification` | *(Positron only)* Append a failing cell and run it. |
| `Notebook Cell Notifier: Clean up self-test cells` | *(Positron only)* Remove self-test cells. |

## Sound alerts (optional)

This extension shows popups only. For audio cues, add to `settings.json`:

```json
{
  "accessibility.signals.notebookCellCompleted": { "sound": "on" },
  "accessibility.signals.notebookCellFailed": { "sound": "on" },
  "accessibility.signalOptions.volume": 80
}
```

## Logs

- Positron: `~/.positron/notebook-cell-notifier.log`
- VS Code: `~/.notebook-cell-notifier/notebook-cell-notifier.log`

## Privacy

Runs entirely locally. No network requests, no telemetry, no data collection.

## License

MIT © Yisen-Yang
