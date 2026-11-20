# Change Log

All notable changes to the "Notebook Cell Notifier" extension are documented here.

## [0.2.0] - 2026-11-20

- Added support for standard **VS Code + Jupyter** via `onDidChangeNotebookCellExecutionState` and `executionSummary`.
- Automatic environment detection: Positron path and standard VS Code path switch seamlessly.
- Log file now goes to `~/.notebook-cell-notifier/` under standard VS Code (was always `~/.positron/`).
- Standardized the extension name to **Notebook Cell Notifier** (identifier `notebook-cell-notifier`) across the package, settings, commands and docs, and prepared for Open VSX publishing.

## [0.1.1] - 2026-11-16

- Failure notification: persistent red popup with the last error line and a **Copy error** button.
- Failure popups ignore the `minDurationSeconds` gate.

## [0.1.0] - 2026-11-16

- Initial release for Positron.
- Live status-bar timer for running cells.
- Success/failure completion notifications with elapsed time and **Jump** action.
- Diagnostic commands (`diagnose`, `apiDump`, `testRun`, `testFail`, `testClean`).
