# Diagnostics logging

The logger, its sinks and redaction. What it does: [spec](../../openspec/specs/diagnostics-logging/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Key patterns

- **Logging:** code logs through `logger.forSource('<capability>')` ([ADR 0015](../adr/0015-one-logger-with-named-sources.md)).
  - Sinks: the log file (`FileLogSink`; place, rotation and CLI level: [ADR 0008](../adr/0008-log-location-rotation-and-cli-level.md), file name: [ADR 0016](../adr/0016-log-file-name-with-vault-path-id.md)) and the developer console (`console-sink.ts`).
  - The Copilot CLI gets the level only when it starts (`--log-level`), so a change reaches it at the next start.
  - Logging happens where errors are translated ([Events and errors](../architecture.md#events-and-errors)).

## Source files

### `src/core/diagnostics/`

- The logger (diagnostics-logging, [ADR 0015](../adr/0015-one-logger-with-named-sources.md)):
  - `levels.ts`: `LogLevel`, `isEnabled`, `cliLogLevel` (warn → `warning` for the CLI).
  - `redact.ts`: structural and text-pattern redaction of tokens and credentials.
  - `format.ts`: the line format (local time with offset, level, `[source]`, message and details).
  - `logger.ts`: `Logger` and `Log` (`forSource('<capability>')`); filters by level, keeps a startup buffer until the first file sink, never throws.
  - `console-sink.ts`: the developer console sink; the only module that calls `console.*`, apart from the settings store's fallback for a listener error.
  - `settings.ts`: data section `diagnostics` (`logLevel`, `logFilePath`) and its tab section info ("Diagnostics").
  - `service.ts`: `DiagnosticsService` applies the settings live (level at once, path 1 s after the last change), swaps file sinks, falls back to the console and reports a failed file once per path.

### `src/core/ports/log-sink.ts`

- `LogSink` port: `write(record)`, `flush()`, `close()`; records hold the redacted line.

### `src/adapters/node/`

- `file-log-sink.ts`: `FileLogSink`, the `LogSink` on `rotating-file-stream` 3.2.10 in classical mode (`size: '5M'`, `rotate: 3`: `<file>.1` to `<file>.3`).
- `log-paths.ts`: the default log path per OS (ADR 0008) with the vault id in the file name (`<vault>-<id>.log`, [ADR 0016](../adr/0016-log-file-name-with-vault-path-id.md)), and the "Log-file path" setting.

### `src/adapters/electron/shell.ts`

- `openFolder()` through Electron's `shell.openPath` ("Open log folder").
