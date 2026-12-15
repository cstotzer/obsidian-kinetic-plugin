# Diagnostics logging

The logger, its sinks and redaction. What it does: [spec](../../openspec/specs/diagnostics-logging/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Key patterns

- **Logging:** code logs through `logger.forSource('<capability>')`, never `console.*` (ESLint `no-console`; ADR 0015).
  - The logger filters by "Log level", formats one line per entry and redacts it before any sink sees it.
  - Sinks: the log file (`FileLogSink`, default `<OS log folder>/kinetic/<vault>-<id>.log`, rotated at 5 MB with `.1` to `.3` kept) and the developer console (warn and error; everything while the file can't be written).
  - `DiagnosticsService` applies a new level at once and a new path 1 s after the last change. A file that can't be written gives one notice per path, and logging continues in the console.
  - The Copilot CLI gets the level only when it starts (`--log-level`), so a change reaches it at the next start.
  - Logging happens where errors are translated ([Events and errors](../architecture.md#events-and-errors)).

## Source files

### `src/core/diagnostics/`

- The logger (diagnostics-logging, [ADR 0015](../adr/0015-one-logger-with-named-sources.md)):
  - `levels.ts`: `LogLevel`, `isEnabled`, `cliLogLevel` (warn → `warning` for the CLI).
  - `redact.ts`: structural and text-pattern redaction of tokens and credentials.
  - `format.ts`: the line format (local time with offset, level, `[source]`, message and details).
  - `logger.ts`: `Logger` and `Log` (`forSource('<capability>')`); filters by level, redacts before any sink, keeps a startup buffer until the first file sink, never throws.
  - `console-sink.ts`: the developer console sink (warn and error, or everything while the file fails); the only module that calls `console.*`.
  - `settings.ts`: data section `diagnostics` (`logLevel`, `logFilePath`) and its tab section info ("Diagnostics", 900).
  - `service.ts`: `DiagnosticsService` applies the settings live (level at once, path 1 s after the last change), swaps file sinks, falls back to the console and reports a failed file once per path.

### `src/core/ports/log-sink.ts`

- `LogSink` port: `write(record)`, `flush()`, `close()`; records hold the redacted line.

### `src/adapters/node/`

- `file-log-sink.ts`: `FileLogSink`, the `LogSink` on `rotating-file-stream` 3.2.10 in classical mode (`size: '5M'`, `rotate: 3`: `<file>.1` to `<file>.3`).
- `log-paths.ts`: the default log path per OS (ADR 0008) with the vault id in the file name (`<vault>-<id>.log`, [ADR 0016](../adr/0016-log-file-name-with-vault-path-id.md)), and the "Log-file path" setting.

### `src/adapters/electron/shell.ts`

- `openFolder()` through Electron's `shell.openPath` ("Open log folder").
