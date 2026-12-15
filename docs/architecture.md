# Architecture

How the plugin is built today: this overview, and one file per capability or shared area in `architecture/`.
Where it is going is in the product spec, kept outside this repo; why it is built this way is in `adr/`.
A rule is stated in its ADR; the architecture file names the code that carries it out and links to the ADR. The dependency rules of ADR 0011 are the exception: [their table](#dependency-rules) is here.
Update the file of the area in the same change that alters its structure, and this overview when layers, ports or `main.ts` change.
Write one sentence or bullet per line.

## Where the details are

| File | Read it for |
|---|---|
| [runtime-connection](architecture/runtime-connection.md) | starting, checking, restarting and stopping the CLI; its environment and discovery |
| [tool-permissions](architecture/tool-permissions.md) | tool filter, hook, permission broker, approval cards, session approvals |
| [vault-tools](architecture/vault-tools.md) | the plugin's tools on notes, scopes, the write queue, reviews and declines |
| [custom-agents](architecture/custom-agents.md) | sub-agents, instruction notes, agent notes, skill notes, the Kinetic folder |
| [semantic-context](architecture/semantic-context.md) | the Latent port and adapter |
| [vault-context](architecture/vault-context.md) | context chips, the size budget, the prompt's context blocks |
| [chat-session](architecture/chat-session.md) | turns, Copilot sessions per conversation, the reply transcript |
| [chat-controls](architecture/chat-controls.md) | sending, queue, Stop, Edit, Regenerate, prompt recall |
| [chat-commands](architecture/chat-commands.md) | slash commands and their registry |
| [conversation-history](architecture/conversation-history.md) | stored conversations, the list, retention, session cleanup |
| [editor-actions](architecture/editor-actions.md) | actions on the selection, diff review, change highlights |
| [plugin-settings](architecture/plugin-settings.md) | `data.json`, settings sections, migrations, the settings tab |
| [diagnostics-logging](architecture/diagnostics-logging.md) | logger, sinks, redaction |
| [chat-view](architecture/chat-view.md) | the chat panel and its UI modules: input, message and transcript rendering, safe rendering |
| [note-links](architecture/note-links.md) | note names, links, the `[[` picker, links in replies |
| [build-and-tests](architecture/build-and-tests.md) | build, unit tests, CI, integration tests |
| [migration](architecture/migration.md) | history: which change moved which code |

The first 13 files are named like the specs in `openspec/specs/`; the last four are shared by several capabilities.

## Runtime model

The plugin runs inside Obsidian's renderer process.
It does not call Copilot directly: `@microsoft/copilot-sdk` spawns the locally installed Copilot CLI as a separate process and talks to it over JSON-RPC (stdio on macOS/Linux, TCP on Windows).
The CLI runs the agent loop, model calls and tools.
See ADR 0002.

## Composition root

### `src/main.ts`

- Plugin entry point and composition root.
- `CopilotPlugin` (extends Obsidian `Plugin`) creates the logger first (`logger`, `consoleSink`; lazy getters), opens the settings store and the conversation store together (`loadSettings()` → `openStores()`, which moves the conversations out of `data.json` once; [ADR 0025](adr/0025-conversations-are-stored-outside-the-plugin-data-file.md)) with the list of settings sections and the logger for listener errors, and builds `plugin.chatData`, the chat views' shared `ChatData` (accessors onto `plugin.conversations.data` and the `chat` settings section).
- It shows one notice per load for conversations that could not be read and for ones from a newer version, and one per run for the first failed conversation save (`reportConversationSaveFailure()`).
- Then it starts the `DiagnosticsService` (`startDiagnostics()`) with the file sink and the default log path for this vault.
- `startVaultTools()` creates `plugin.vaultTools` on the settings store and the vault port, and registers their read and write rules in `plugin.toolRules`
- it also builds an `ObsidianReviewCount` (`src/adapters/obsidian/review-count.ts`, Obsidian's per-vault local storage, key `kinetic-open-reviews`) for the review set, and shows the restart notice, with one info line, when the count stored by the last run is above 0, then writes 0 (turn-review, Decision 10).
- The vault's `rename` and `delete` events (already registered for the name index) also reach `vaultTools.reviews.renamed` / `deleted`.
- The command "Decline agent changes in this note" (id `undo-last-agent-edit`, kept so a hotkey set for the old command still works; no default hotkey) runs `declineActiveNote()`:
  - the active Markdown file's open review (of the conversation the active chat view shows, else the one with the newest write) is declined with trigger `command` (every reply's parts; when `editedNotes` finds that the user edited the note, the dialog for edited notes asks first, change-sets), and the notice is shown through `showNoteNotice` (the notice's notes as links, ADR 0032).
- `plugin.noteNames` is the one `NoteNameIndex` (built on first use from `VaultPort.notes()`, marked stale by the vault's `create`, `delete` and `rename` events, registered in `onload()`); `chatViewHost().noteNames()` hands it to the chat views.
- `plugin.notePicker` is the one `NotePicker` (note-link-input; a lazy getter on `plugin.noteNames`, `vaultTools.canReadNote` and the vault port); the same events and a change of the `vaultTools` settings ("Allowed folders") mark it stale, and `chatViewHost().notePicker()` hands it to the chat views.
- The commands "Open conversation history" (`open-conversation-history`) and "Rename current conversation" (`rename-current-conversation`), no hotkeys, act on the active chat view, else the first, opening the chat when none is open (`chatViews.withView()`)
- `refreshChatTitles()` updates every chat view's title after a rename (conversation-list).
- The open chat views, the ribbon and chat commands' open and toggle, and what the plugin does to every view at once (delete, messages removed, titles, runtime loss, session reset, model selectors, retention) live in `ui/chat/chat-views.ts`
- `plugin.chatViews` is a lazy getter on closures, and `deleteConversation()`, `messagesRemoved()` and `refreshChatTitles()` stay as one-line delegates for the view's host.
- `chatViewHost()` builds the `ChatViewHost` the chat view gets, from closures over the plugin.
- `createRuntime()` wires the `RuntimeManager` to the Node launcher and the SDK adapter; `onRuntimeStateChanged()` shows the start notices and loads the model catalog when the runtime is ready.
- It registers the settings tab sections and builds the tab's context (store, runtime state, model catalog, Retry, Reconnect, confirmation dialog).
- The editor-action flow is not here: `plugin.editorActions` (a lazy getter) builds one `EditorActions` on an `EditorActionsHost` of closures, and `executeAction()` is a one-line delegate to its `run()`.
- Registers the action palette, the inline edit command and one command per action (ids from `actionCommandId()`) on top of `EditorActions`, the Escape listener (`registerDomEvent(activeDocument, 'keydown', editorActions.onKeydown)`) and the "Send to Copilot Chat" context menu (one `registerEvent` with `sendSelectionMenu()` from `ui/chat/send-selection.ts`), then starts the runtime in the background
- `onRuntimeLost` and `onunload` call `editorActions.abortAll()`.

## Target architecture

Where the code is going (ADR 0011).
[Where the details are](#where-the-details-are) describes today's code; new modules go straight into this structure, and existing code moves when a change touches it.

```mermaid
flowchart LR
  UI["ui/<br/>views, modals, settings tab, CM6"] --> CORE
  MAIN["main.ts<br/>composition root"] --> UI
  MAIN --> ADP
  ADP["adapters/<br/>sdk · obsidian · latent · node"] -- implement --> PORTS
  subgraph CORE["core/ (no outside imports)"]
    SVC["services and domain logic"] --> PORTS["ports/<br/>interfaces"]
  end
  ADP --> EXT["Copilot SDK/CLI · Obsidian API · Latent plugin (api.v1) · file system"]
```

### Dependency rules

| Folder | May import | Must not import |
|---|---|---|
| `src/core/` (incl. `ports/`) | other `core/` modules | `obsidian`, `@microsoft/copilot-sdk`, `@codemirror/*`, `node:*` (also no type-only imports), `main.ts` |
| `src/adapters/<system>/` | `core/`, its own outside system | `ui/`, other adapters, `main.ts` |
| `src/ui/` | `core/`, `obsidian`, `@codemirror/*` | `@microsoft/copilot-sdk`, `adapters/`, `main.ts` |
| `src/main.ts` | everything | — |

- Enforced by `npm run lint` (`eslint.config.mjs`, also in CI), one block per folder.
- Package bans use `@typescript-eslint/no-restricted-imports`, which also catches `import type` and `import x = require()`.
- Bare Node built-in names come from `node:module`'s `builtinModules`.
- Relative imports between folders are checked by the local rule `architecture/folder-boundaries` (`eslint-rules/folder-boundaries.mjs`).
- It maps both ends of an import to `core`, `adapters/<system>` or `ui` relative to ESLint's working directory, so it covers any adapter folder without listing them.
- In `src/core/`, `no-restricted-syntax` also forbids `import('…')` types, dynamic `import()` and `require()`.
- `src/main.ts` is the one file directly in `src/`: a block on `src/*.ts` (except `main.ts`) reports any other file there, and the folder rule maps `main.ts` to an `entry` layer that `core`, `adapters` and `ui` may not import (the dependency rules above).
- `tests/architecture-rules.test.cjs` lints fixtures under `tests/fixtures/architecture/` and checks that each forbidden import is reported and the allowed ones are not.

### Ports

| Port | Purpose | Adapter |
|---|---|---|
| `CopilotRuntime` | start/stop one CLI process, create and resume sessions, list models, read the CLI's version and sign-in. The `RuntimeManager` in core owns the state (`stopped`, `starting`, `ready`, `missing`, `failed`, `incompatible`, `signed-out`, `crashed`) | `adapters/sdk`. **Built** (`src/core/ports/copilot-runtime.ts`, `src/adapters/sdk/copilot-runtime.ts`); its sessions are the `CopilotSession` port |
| `CliLauncher` | find the CLI and prepare its launch (path, environment, working directory, log level) | `adapters/node`. **Built** (`src/adapters/node/cli-launch.ts`) |
| `EnvironmentSource` | read the CLI's environment for one start | `adapters/node` (login shell; Windows registry `Path`). **Built** (`src/core/ports/environment.ts`, `src/adapters/node/login-shell-env.ts`, `src/adapters/node/windows-registry-path.ts`) |
| `FileProbe` | check discovery candidates and native binaries on disk | `adapters/node`. **Built** (`src/adapters/node/file-probe.ts`) |
| `PidFile`, `ProcessTable` | record the CLIs the plugin starts; look up and end a recorded process (ADR 0018) | `adapters/node`. **Built** (`src/core/ports/processes.ts`, `src/adapters/node/pid-file.ts`, `src/adapters/node/process-table.ts`) |
| `SecretStore` | keep secrets outside the plugin data file | `adapters/obsidian` (`app.secretStorage`). **Built** (`src/adapters/obsidian/secret-store.ts`) |
| `CopilotSession` | send a prompt, receive core `TurnEvent`s (including `permission-request`/`permission-resolved`/`permission-covered`), answer and deny approval cards (`answerPermission`, `denyOpenPermissions`), abort, close, read the todo list, `rewindTo(eventId)` (message-edit), `reloadSkills()`, and `send` with a `skill`, which the adapter turns into the CLI's `commands.invoke` prompt followed by the context part (vault-skills); `id` is the CLI's session id. There is no separate `PermissionPrompt` port: cards reach the UI as turn events through the transcript (tool-permissions design.md Decision 1) | `adapters/sdk` (maps SDK `SessionEvent` to `TurnEvent`). **Built** (`src/core/ports/copilot-session.ts`, `src/adapters/sdk/session.ts`) |
| `SettingsStorage` | read and write the plugin data file, back it up once | `adapters/obsidian` (reads `data.json` through the vault adapter, saves with `saveData`). **Built** (`src/core/ports/settings-storage.ts`, `src/adapters/obsidian/settings-storage.ts`) |
| `ConversationStorage` | read and replace one file per conversation and the list | `adapters/obsidian` (`<plugin folder>/conversations/` through the vault adapter, temp-file replace). **Built** (`src/core/ports/conversation-storage.ts`, `src/adapters/obsidian/conversation-storage.ts`) |
| `LogSink` | write log lines | `adapters/node` (rotating file on `rotating-file-stream` 3.2.10, ADR 0008); the developer console sink is in `core/diagnostics`. **Built** (`src/core/ports/log-sink.ts`, `src/adapters/node/file-log-sink.ts`) |
| `VaultPort` | read, list and search notes, write, transform, trash for a decline | `adapters/obsidian`. **Built** (`src/core/ports/vault.ts`, `src/adapters/obsidian/vault.ts`) |
| `SemanticIndex` | semantic search, related notes, section reads, a note's links, waiting for written notes | `adapters/latent` (ADR 0048). **Built** (`src/core/ports/semantic-index.ts`, `src/adapters/latent/semantic-index.ts`); consumers `core/vault-tools/semantic-search.ts` and `related.ts` |
| `Clock` / timers | time and timeouts, faked in tests | `adapters/node` |

### Modules per capability

| Capability | `core/` | Adapters | `ui/` |
|---|---|---|---|
| [`plugin-settings`](architecture/plugin-settings.md) | settings model, defaults, validation, migration, `SettingsStore` with change events. **Built:** `core/settings/`, `core/events/`, sections in `core/runtime/`, `core/actions/`, `core/chat/` ([ADR 0012](adr/0012-settings-sections-and-change-events.md), [ADR 0013](adr/0013-settings-versions-and-newer-data.md)) | `SettingsStorage` (obsidian) | settings tab shell, one section per capability. **Built:** `ui/settings/` ([ADR 0014](adr/0014-settings-tab-sections-and-button-styles.md)) |
| [`diagnostics-logging`](architecture/diagnostics-logging.md) | `Logger` (levels, redaction), `DiagnosticsService`. **Built:** `core/diagnostics/` ([ADR 0015](adr/0015-one-logger-with-named-sources.md), [ADR 0016](adr/0016-log-file-name-with-vault-path-id.md)) | `LogSink` (node), "Open log folder" (electron); the CLI log level goes into the launch (`adapters/node/cli-launch.ts`) and the SDK adapter | Diagnostics section. **Built:** `ui/settings/diagnostics-section.ts` |
| [`runtime-connection`](architecture/runtime-connection.md) | runtime state machine, lock, deferred restart, CLI environment merge and discovery candidates, version policy and sign-in texts, the start timeout, the crash restart policy and the leftover check. **Built (4a: runtime-manager, cli-environment-and-discovery; 4b: runtime-health-checks, runtime-crash-recovery):** `core/runtime/` | `CopilotRuntime` with `getStatus`/`getAuthStatus`/`onExit` (sdk), `CliLauncher` with `probeVersion` and the leftover sweep, `EnvironmentSource`, `FileProbe`, `PidFile`, `ProcessTable` (node), `SecretStore` (obsidian). **Built** | runtime status display. **Built:** Status (with the environment source, the version and sign-in, "Check again" while signed out, and a crash with the last stderr lines), Reconnect and the environment settings in `ui/settings/runtime-section.ts` |
| [`chat-session`](architecture/chat-session.md) | `runTurn`, turn and conversation-session lifecycle, the transcript reducer. **Built (chat-transcript):** `core/turn/`, `core/chat-session/`, `core/chat/transcript/` | `CopilotSession` (sdk). **Built** | chat view; **built:** the transcript in `ui/chat/` |
| [`chat-controls`](architecture/chat-controls.md) | edit/resend and regenerate rules | — | message actions |
| [`conversation-history`](architecture/conversation-history.md) | conversation model, store, file formats, the move out of `data.json`. **Built (conversation-store):** `core/conversation-history/` ([ADR 0025](adr/0025-conversations-are-stored-outside-the-plugin-data-file.md)) | `ConversationStorage` (obsidian). **Built** | conversation list (F14) |
| [`vault-context`](architecture/vault-context.md) | context building, size limits | `VaultPort` (obsidian) | context chips |
| [`custom-agents`](architecture/custom-agents.md) | agent and skill note parsing and validation (`core/custom-agents/`, `core/skills/`) | vault file loading (obsidian) | agent picker, skills in the `/` menu, settings sections |
| `mcp-servers` | MCP config parsing, server status and failure model (ADR 0010) | status from `CopilotRuntime` (sdk) | MCP status, failure notices |
| [`tool-permissions`](architecture/tool-permissions.md) | policy, session approvals, tool rules, broker, card data. **Built:** `core/permissions/` ([ADR 0021](adr/0021-tool-permission-policy-filter-and-approval-card.md)) | request and decision mapping, filter, hook (`adapters/sdk/permissions.ts`), the session's tool list (`adapters/sdk/offered-tools.ts`); CLI-saved approvals check (`adapters/node/cli-approvals.ts`). **Built** | approval card. **Built:** `ui/chat/renderers/permission.ts` |
| [`semantic-context`](architecture/semantic-context.md) | the `SemanticIndex` port and the two tools on it, `vault_search_notes` (by meaning) and `vault_related_notes`. **Built:** `core/ports/semantic-index.ts`, `core/vault-tools/` ([ADR 0048](adr/0048-semantic-context-comes-from-latent-through-one-adapter.md)) | `SemanticIndex` (latent). **Built** | "Semantic search" status. **Built:** `ui/settings/vault-tools-section.ts` |
| [`vault-tools`](architecture/vault-tools.md) | tool definitions, scoping, journal and reviews of agent writes. **Built:** `core/vault-tools/` (scope, read and search tools, write checks and tools, the per-note write queue, journal, reviews, three-way revert, declined notes, settings, `VaultTools`) | `VaultPort` (obsidian, with writes), SDK tool definitions (`adapters/sdk/plugin-tools.ts`). **Built** | settings section (**built:** `ui/settings/vault-tools-section.ts`); Accept and Decline in the Changed notes block (**built:** `ui/chat/changed-notes.ts`); the command "Decline agent changes in this note" (**built:** `main.ts`) |
| [`editor-actions`](architecture/editor-actions.md) | action model, prompt building | — | action palette, inline edit, CM6 helpers |

### Events and errors

- Core services expose typed events (for example `RuntimeStateChanged` (built, `core/runtime/state.ts`), `SettingsChanged`, `TurnEvent`, `McpServerFailed`) through a small subscribe/unsubscribe emitter in `core/`; the UI subscribes, core never calls the UI.
- Failures cross the boundary as core error types with a user-facing reason (`CliMissing`, `CliIncompatible`, `SignedOut`, `McpServerFailed`, `TurnInactive`, …). Adapters translate SDK and OS errors into these; the UI decides how to show them (notice, inline message, status). Logging happens where the error is translated.

#### `src/core/events/emitter.ts`

- Small typed emitter (`subscribe` returns unsubscribe; a listener that throws is reported and does not stop the others).
