# Runtime connection

How Kinetic finds, starts, watches and stops the Copilot CLI. What it does: [spec](../../openspec/specs/runtime-connection/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Runtime lifecycle

In `src/core/runtime/manager.ts`:

- **One owner.**
  - `RuntimeManager` owns the CLI:
    - it finds and prepares the launch through the `CliLauncher` port, starts one CLI process per `CopilotRuntime` (the SDK adapter), and publishes one `RuntimeState`:
      - `stopped`, `starting`, `ready` (with the CLI path, how it was found, the CLI version and who is signed in), `missing` (no CLI found), `failed` (with the reason), `incompatible` (protocol or version not supported; the CLI is stopped) `signed-out` (nobody signed in; the CLI keeps running for "Check again") or `crashed` (the CLI exited on its own; with the exit, the last stderr lines and the restart).
  - A failed start keeps no runtime.
- **Start step** (runtime-health-checks):
  - prepare → start (the SDK's protocol check; a mismatch becomes `incompatible` through `CliProtocolMismatch`, with the version from `--version`) → `getStatus()` (below the SDK's `COPILOT_CLI_VERSION` → `incompatible`) → `getAuthStatus()` (`signed-out` or `ready`).
  - The whole step is bounded at 30 s; then the CLI is ended and the state is `failed`.
  - A failed check on a running CLI keeps `ready` with `versionError` or `authError`, each shown with its own text.
  - A request that fails while `ready` checks the sign-in once.
- **One at a time.** Start, stop, Reconnect and the unload stop run in a small queue in core (`serial-queue.ts`). A Reconnect that has not yet begun its start is joined, so a double click starts one CLI.
- **Background start.**
  - `onload()` registers the settings tab, view, ribbon icon and commands first, then calls `runtime.start()` without awaiting it.
  - Chat messages and actions sent while Copilot starts wait for it (Stop or Escape cancels the wait).
  - A request waits while the CLI is starting, while a start is queued, and while a Reconnect has not yet stopped the old CLI; `runtime.waiting` says so, and chat and actions then show "Copilot is starting".
  - In any other state that isn't `ready`, they report that Copilot isn't running and point to Reconnect.
- **Settings apply without Reconnect.**
  - A change to `cliPathOverride`, `cliPath`, `useLoginShellEnvironment`, `extraPathEntries` or the "Environment variables" restarts the CLI 1 s after the last change, when the CLI to start differs and no chat turn or action runs (`beginActivity()`).
  - Otherwise the restart is pending, shown in the Copilot CLI section, and runs when the last turn or action ends.
- **Crash** (runtime-crash-recovery).
  - The SDK adapter's `onExit` fires for an exit that neither `stop()` nor `forceStop()` caused.
  - During the start step it makes the start `failed`.
  - Afterwards, for the current runtime in `ready` or `signed-out`, the manager:
    - drops the runtime (`forceStop()` only)
    - calls `onRuntimeLost`, which ends running chat replies and editor actions at once with "Copilot stopped unexpectedly" (`RuntimeLost` abort reason, `src/core/turn/run-turn.ts`; nothing is sent again, sessions are forgotten without `disconnect()`)
    - sets `crashed`
    - logs the error with the last stderr lines
    - schedules a queued start: 3 restarts within 10 minutes, after 2 s, 10 s and 30 s (`crash-policy.ts`).
  - Requests wait while a restart is scheduled.
  - Reconnect, `stop()` and the unload cancel it; Reconnect starts the count again.
- **CLI stderr and left-behind CLIs** (runtime-crash-recovery, [ADR 0018](../adr/0018-end-only-processes-the-plugin-can-prove-it-started.md)).
  - The SDK adapter finds the spawned child while `start()` runs, logs each stderr line at debug (cut at 2 KB, redacted), keeps the last 50 per process, and records the process in a PID file next to the default log file (`<vault>-<id>.cli-pids.json`, outside the vault), removing it at the exit.
  - Before the first start after load, the launcher's sweep ends each recorded process that still runs only when its image and its start time (±2 s) match the record (`leftovers.ts`); otherwise it is kept and logged.
  - Every entry is then removed.
- **Unload.**
  - `shutdown()` ends every waiting session request (`RuntimeNotRunning`), cancels chat turns, closes chat sessions, then stops the CLI and ends it after 5 s.
  - The SDK adapter's stop waits for the CLI process's exit event, so the exit is logged before the log file closes afterwards.
  - Obsidian does not await `onunload()` (known gaps).

## CLI environment and discovery

In `src/adapters/node/cli-launch.ts` ([ADR 0017](../adr/0017-cli-environment-policy.md); details in the design of `cli-environment-and-discovery`).
Read once per CLI start, including Reconnect and settings restarts:

- **Environment source:**
  - on macOS and Linux the user's login shell (`$SHELL -i -l -c`, `env -0` between random markers, 10 s limit with a process-group kill; `src/adapters/node/login-shell-env.ts`), unless "Use login shell environment" is off.
  - On Windows Obsidian's environment with `Path` rebuilt from the registry (machine, user, then Obsidian-only entries) through `reg.exe` (`src/adapters/node/windows-registry-path.ts`).
  - On failure, or with the login shell off, Obsidian's environment with the known install folders first on `PATH`; Status names the source and the reason.
- **Merge** (`src/core/runtime/environment.ts`):
  - everything passes except a denylist of Electron, Chromium and Node controls (`ELECTRON_*`, `CHROME_*`, `NODE_OPTIONS`, `NODE_DEBUG`, Node's IPC variables) and the plugin's marker; then "Extra PATH entries" first on `PATH`, then "Environment variables" (secret storage) last.
  - Obsidian's own `process.env` is never changed.
  - The log has variable names, never values.
- **Discovery order** (`src/core/runtime/discovery.ts`):
  - the path override
  - `copilot` on the resolved `PATH` (on Windows each `PATHEXT` extension, never `.ps1`)
  - the known folders: macOS `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`
  - Linux `~/.local/bin`, `/usr/local/bin`, Linuxbrew, `/usr/bin`
  - Windows `%LOCALAPPDATA%\GitHubCopilotCLI`, WinGet `Links`, the npm prefix (`npm_config_prefix`, `.npmrc`, `%APPDATA%\npm`), scoop.
  - Not found names Flatpak and Snap Obsidian as unsupported.
- **Native binary first:**
  - when the hit (or the override) is the npm loader or a Windows `.cmd`/`.bat`/`.ps1` shim, the native `copilot-<os>-<arch>` binary of the same install is started (nested, then hoisted; `linuxmusl` first on musl).
  - Without one, a `.cmd` shim is started through `cmd.exe` ([Build](build-and-tests.md#build)), a POSIX loader symlink is started as is, and a `.js` path or a `.ps1` is reported as `failed`.

## Working directory

- The CLI process and every session run in an empty, plugin-owned directory outside the vault, created before the CLI starts (macOS `~/Library/Application Support/kinetic/workspace`, Windows `%LOCALAPPDATA%\kinetic\workspace`, Linux `$XDG_STATE_HOME/kinetic/workspace`).
- If it cannot be created, the CLI is not started.

## Source files

### `src/core/runtime/`

- runtime-connection in core:
  - `state.ts`: `RuntimeState`, `PendingRestart`, `RuntimeStateChanged`, `describeRuntimeState()` (status and "not running" texts), `RuntimeNotRunning`.
  - `versions.ts`: `compareVersions()`, `installKind()` (from the CLI path) and `updateHint()`.
  - `auth.ts`: `AuthStatus`, `AuthKind` and `describeAuthKind()`.
  - `serial-queue.ts`: `SerialQueue`, the lock for start, stop and Reconnect.
  - `manager.ts`: `RuntimeManager` (state machine, Reconnect join, `beforeStop(cause)` with `'unload'` from `shutdown()` and `'restart'` from a stop or Reconnect (gap-cleanup-2, Decision 11), waiting while starting for `createSession` and `resumeSession` (conversation-resume), activity count, deferred restart, bounded shutdown).
  - `restart-policy.ts`: `RESTART_FIELDS`, `launchKey()` (with the parsed environment variables as launch inputs), the 1 s debounce.
  - `crash-policy.ts`: the restart policy after a crash (`nextRestart()`, `recentCrashes()`: 3 within 10 minutes, after 2 s, 10 s, 30 s).
  - `leftovers.ts`: `leftoverAction()`, whether a recorded process is the plugin's CLI (image and start time; ADR 0018).
  - `settings.ts`: the `runtime` data section ([plugin-settings.md](plugin-settings.md)), and the secret-storage id of "Environment variables".
  - `environment.ts`: the CLI environment merge, the denylist, the guard variables, `PATH` helpers, parsing of the two text settings, `logNames()`.
  - `shell-env.ts`: login-shell flags per shell, the marker command and the output parser.
  - `discovery.ts`: discovery candidates and known folders per OS (with WinGet's newest `GitHub.Copilot_…` package folder, `pickWingetPackage()`), the npm prefix, `classifyHit()` and the native-binary paths, sandbox detection, the not-found reason.

### `src/core/ports/copilot-runtime.ts`

- `CopilotRuntime<S>` (one CLI process: start, stop, forceStop, create and resume sessions, list models, `getStatus()`, `getAuthStatus()`, `onExit()` with `CliExit`), `CopilotRuntimeFactory` (with `minCliVersion`), `CliLauncher` (`prepare()` → `LaunchPlan`, `probeVersion()`), `CliProtocolMismatch` and their core types.
- `S` is the session type; core never names the SDK's.
- `ModelInfo.maxPromptTokens?` (the model's `capabilities.limits.max_prompt_tokens`, only a positive finite number); `CatalogModel` is what `listModels()` returns.

### `src/core/ports/processes.ts`

- `PidRecord`, `PidFile` (read, add, remove), `ProcessInfo` and `ProcessTable` (`lookup()`, `endTree()`), for the PID file and the leftover sweep (runtime-crash-recovery).

### `src/core/ports/environment.ts`

- `EnvironmentSource` (one lookup per start), `FileProbe` (executable check, `realpath`, text, existence, folder listing, musl) and `SecretStore`.

### `src/adapters/node/cli-launch.ts`

- `NodeCliLauncher.prepare()`: environment source → core merge → override or candidates → native binary → working directory (ADR 0009) → `warnOnCliApprovals` → `LaunchPlan` with its `environment`.
- Options `permissionLog` and `readTextFile` serve the approvals check.
- The first `prepare()` per launcher (that is, per plugin load) runs the leftover sweep first.

### `src/adapters/node/pid-file.ts`

- `JsonPidFile` (`{ version: 1, entries }`, temp file plus rename, calls one after the other) and `pidFilePath()`.

### `src/adapters/node/process-table.ts`

- `NodeProcessTable`: `LC_ALL=C ps -ww -o lstart=,comm=` on macOS and Linux; `tasklist` and a PowerShell `Get-Process` start time on Windows; `endTree()` with `taskkill /T /F` on Windows, SIGTERM then SIGKILL after 2 s elsewhere.
- All through `execFile` with a 5 s timeout.

### `src/adapters/node/login-shell-env.ts`, `windows-registry-path.ts`, `file-probe.ts`

- the environment sources and the file checks behind the ports above.

### `src/adapters/node/cli-version.ts`

- `probeCliVersion()`:
  - `<cliPath> --no-auto-update --version` (5 s; without the flag the CLI reports the newest version in its update cache; a `.cmd` through `cmd.exe /d /e:on /v:off /s /c` with the line from `quoteCmdLine` in `build-patches/windows-cmd-line.cjs`, the same quoting the SDK patch uses; typed by `windows-cmd-line.d.cts`), used after a protocol mismatch.

### `src/adapters/obsidian/secret-store.ts`

- `ObsidianSecretStore` on `app.secretStorage` (Obsidian ≥ 1.11.4); "Environment variables" live there, not in `data.json`.

### `build-patches/windows-cmd-line.cjs`

- the `cmd.exe` line for `.cmd`/`.bat` shims, ported from cross-spawn 7.1.1; `build.js` injects it into the SDK patch.

### `src/adapters/sdk/copilot-runtime.ts`

- `SdkCopilotRuntime` on `CopilotClient`:
  - spawned connection with explicit `path` and `env`, TCP on Windows and stdio elsewhere, `mode: 'coding-agent'`, the CLI log level, and the session options (working directory, streaming, and per `kind` the tool filter, the hook and the permission handler on a new `PermissionBroker`, and for chat sessions `policy.managedSettings` with the managed `ask` rules, for create and resume).
- A session the CLI refuses over a managed rule is logged under `tool-permissions` and the original error rethrown.
- Runtime options `permissionLog` (the `tool-permissions` log), `toolRules` (default: an empty registry) and `pluginToolLog` (the `vault-tools` log of the plugin tools' handler guard).
- Chat sessions get `SessionOptions.tools` as `tools.definitions` (`plugin-tools.ts`, ADR 0022), and `SessionOptions.agents` and `hiddenBuiltinAgents` as `agents.definitions` and `agents.excludedBuiltinAgents` (`agentsConfig`, ADR 0024; action sessions get no `agents`).
- Chat sessions get `SessionOptions.skills` as `skills.provider` (`listSkills`, `readSkill`, never a `directory`) with the CLI's built-in skills turned off by name (`skills.disabledSkills: CLI_BUILTIN_SKILL_NAMES`, `permissions.ts`; not `includedBuiltinSkills: []`, which leaves the CLI hanging after a session closed without a turn), on create and resume (ADR 0047).
- It logs each spawned CLI process (pid, transport, path), its exit (code, signal, lifetime) and the live count across the factory's runtimes; the pid is read from the SDK's private `CopilotClient.cliProcess` (`CLI_PROCESS_FIELD`), guarded by `tests/build-patches.test.cjs`, every 25 ms while `start()` runs and once after it.
- It also logs the CLI's stderr lines, keeps the last 50, records the process in the PID file, and fires `onExit` for an exit it did not cause.

### `src/adapters/node/workspace-directory.ts`

- `getWorkspaceDirectory()` for the per-OS working directory ([ADR 0009](../adr/0009-deny-tools-and-own-working-directory.md)) and `PLUGIN_ID`; `cli-launch.ts` uses it.
- The deny-all handler is gone: tool permissions live in `src/core/permissions/` and `src/adapters/sdk/permissions.ts`.
