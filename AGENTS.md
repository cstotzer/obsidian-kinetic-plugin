# AGENTS.md

Guidance for AI coding agents (GitHub Copilot, Claude Code, Codex, …) working in this repository. Keep this file short: it is loaded on every task. Architecture details live in `docs/architecture.md`.

## Project

Kinetic (plugin id `kinetic`) is an Obsidian desktop plugin that runs GitHub Copilot inside the vault. It talks to a locally installed Copilot CLI through `@microsoft/copilot-sdk` (v2; formerly `@github/copilot-sdk`). Desktop only; must work on Windows, macOS and Linux.

## Where things are

| Document | Answers |
|---|---|
| `docs/architecture.md` | How the code is built today |
| `docs/adr/` | Why: decisions that span capabilities or constrain future changes |
| `openspec/specs/` | What the plugin does, one spec per capability |
| `openspec/config.yaml` | Rules for OpenSpec artifacts |

The product spec (goals, capabilities, build order) and the known-gaps register live outside this repo, in the maintainer's planning folder, and are updated there after each merge. A change does not edit them: it lists the known gaps it fixes, partly fixes or finds in its proposal and `tasks.md`.

## Commands

```bash
npm install              # Install dependencies
npm test                 # node --test "tests/*.test.cjs" (CI: Linux, Windows, macOS)
npm run lint             # ESLint: ADR 0011 dependency rules (errors) + recommended rules (runs in CI)
npm run typecheck        # tsc --noEmit (runs in CI)
npm run test:integration # Opt-in tests against the installed Copilot CLI (needs copilot login; not in CI)
npm run build            # Build + copy to the local dev vault (needs copy-to-obsidian.sh)
npm run build:release    # Production build only (used by CI)
npm run dev              # Watch mode with auto-copy to the vault
```

Local setup: copy `copy-to-obsidian.sh.sample` to `copy-to-obsidian.sh` and set the vault path. Use a dedicated dev vault.

## Pitfalls

- **SDK patches:** `build.js` patches the bundled SDK and `vscode-jsonrpc` (no `process.env` fallback for the CLI environment, no `XDG_RUNTIME_DIR` read, Windows `.cmd`/`.bat` shims via `cmd.exe /d /e:on /v:off /s /c "<line>"` with verbatim arguments, quoted by `build-patches/windows-cmd-line.cjs`, ported from cross-spawn 7.1.1; the `--version` probe in `src/adapters/node/cli-version.ts` imports the same `quoteCmdLine`). `build.js` also reads the SDK's `COPILOT_CLI_VERSION` (`dist/cliVersion.js`) into the define `__COPILOT_SDK_CLI_VERSION__`, the minimum CLI version. The build fails if a patch or that constant stops matching; re-check them after every SDK update, and the protocol-mismatch guard (`tests/sdk-protocol-guard.test.cjs`). After every CLI update also re-check the chat tool allowlist (`CHAT_AVAILABLE_TOOLS` in `src/adapters/sdk/permissions.ts`) and the pre-tool hook with `tests-integration/tool-permissions.test.cjs` ([ADR 0021](docs/adr/0021-tool-permission-policy-filter-and-approval-card.md)): a renamed built-in or a hook the CLI stops calling changes what chat can run. A new CLI tool can also pass the allowlist's `mcp:*`, as `lexical_code_search` did in 1.0.122; the pre-tool hook denies the next such tool because the plugin does not know it ([ADR 0041](docs/adr/0041-chat-denies-tools-the-plugin-does-not-know.md)). `CHAT_EXCLUDED_TOOLS` (same file) keeps `lexical_code_search` because excluding it brings back the GitHub server's `search_code`. The hook's check reads the experimental `rpc.tools.getCurrentMetadata()`: after every CLI or SDK update re-run `tests-integration/unknown-tools-probe.test.cjs` and the case "a tool the plugin does not know is denied" in `tests-integration/tool-permissions.test.cjs`, which also fails on any other case that logs an unknown-tool warning; a renamed `name` or `mcpServerName` field denies every MCP tool. Also re-check the case "an agent's tool list does not widen the chat filter" in the same file and the CLI's built-in sub-agents (`rpc.agent.list({ includeBuiltInAgents: true })`) against `CHAT_HIDDEN_BUILTIN_AGENTS` ([ADR 0024](docs/adr/0024-agents-skills-and-instructions-reach-the-cli-as-data.md)). Also re-check the managed ask rule `CHAT_MANAGED_ASK_RULES` (`Mcp(*)`, same file) with the cases "a session with the managed ask rules is created", the GitHub read cases, "a user server's tool asks once" and the two sub-agent GitHub read cases in `tests-integration/tool-permissions.test.cjs`: a CLI that rejects the rule breaks every chat session, and one that stops honouring it lets the built-in GitHub server's reads run without a card. Also re-run `tests-integration/session-resume.test.cjs` after every CLI or SDK update ([ADR 0026](docs/adr/0026-a-conversation-resumes-its-last-copilot-session.md)): a CLI that stops resuming sessions, or rejects a changed model on resume, sends every continued conversation into the "earlier turns" fallback. Also re-run `tests-integration/session-rewind.test.cjs` after every CLI or SDK update ([ADR 0028](docs/adr/0028-editing-a-message-rewinds-the-conversations-copilot-session-in-place.md)): Edit relies on the experimental `history.rewind`, on the `user.message` event id matching `history.listRewindPoints()`, and on `session-busy` while a turn runs; a CLI that changes them makes every edit fail with a notice. Also re-run `tests-integration/note-links.test.cjs` after every CLI or SDK update ([ADR 0034](docs/adr/0034-the-agent-sees-notes-only-as-full-folder-links.md)): the chat's link reminder relies on `onUserPromptSubmitted` being called for root prompts only, on its `additionalContext` reaching the model, and on `user.message` keeping the text as typed; a CLI that changes any of these either drops the reminder or leaks it into the transcript and the edit's rewind points. The same file covers the per-turn block of declined notes ([ADR 0036](docs/adr/0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md)): it must reach the model once and stay out of the transcript. `node-diff3` (the three-way revert) is ESM-only; the tests load it with `require(esm)` (Node ≥ 22.12). Also re-run `tests-integration/no-response.test.cjs` after every CLI or SDK update (gap-cleanup-2, design.md Decisions 7 and 9): the editor actions recognise the CLI's no-response failure by an empty main-agent message, then `session.error` with `errorType` "query" and `errorCode` "empty_turn" (none before CLI 1.0.122); a changed `errorType` or `errorCode` or a dropped empty message brings back "Copilot error: …" for it. Also re-run `tests-integration/vault-instructions.test.cjs` after every CLI or SDK update (vault-instructions-note): the vault's `AGENTS` note reaches chat sessions as `instructions.organizationText`; a CLI that drops it silently ignores the note. Also re-run `tests-integration/session-delete.test.cjs` ([ADR 0027](docs/adr/0027-a-deleted-conversations-sessions-are-deleted-now-or-at-the-next-start.md)): the SDK adapter reads the CLI's "Session file not found" as an already deleted session.
- **SDK ↔ CLI versions:** v2 SDK speaks protocol 4; SDK 2.0.6 needs CLI ≥ 1.0.119 (its `COPILOT_CLI_VERSION`). Always use a spawned connection with an explicit CLI `path` and `env` and `mode: 'coding-agent'`. Never omit `runtime`: the v2 default loads a native in-process runtime (needs `koffi`); without a `path` the SDK downloads its own runtime.
- **Transport per OS:** Windows uses TCP (`RuntimeConnection.forSpawnedTcp`), macOS/Linux use stdio (`RuntimeConnection.forSpawnedStdio`).
- **Externals:** `obsidian`, `electron`, `@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/autocomplete`, `@codemirror/language`, `@lezer/common`, `@lezer/highlight` (provided by Obsidian; one instance each) and `koffi` (unused in-process transport) are not bundled (`EXTERNALS` in `build.js`, checked by `tests/build-externals.test.cjs`). `style-mod` is bundled when something imports it (the merge view and its dependency were removed in `change-highlights`).
- **One completion in the chat input:** the input has one `autocompletion()`. Add a source to `inputCompletion` (`src/ui/chat/input-completion.ts`), never a second `autocompletion`: its `override` has no merge rule and the editor throws "Config merge conflict for field override". Commands register in a `CommandRegistry` (`src/core/commands/`), never straight into the menu.
- **CSS names:** every class, custom property and keyframe the plugin owns starts with `kinetic-` ([ADR 0040](docs/adr/0040-the-plugins-css-names-start-with-kinetic.md)); `tests/css-prefix.test.cjs` fails on a `copilot-` name in `styles.css` or `src/`; a non-CSS `copilot-` token in `src/` goes on its allow list with a comment.
- **Architecture lint:** `eslint.config.mjs` has one rule block per folder (`src/core/`, `src/adapters/`, `src/ui/`). A new top-level folder under `src/` gets no rules until you add a block for it, and a case in `tests/architecture-rules.test.cjs`. A guard block reports any `.ts` file directly in `src/` except `main.ts`, and no folder may import `main.ts`.
- **Tests:** tests transpile `src/**/*.ts` with TypeScript (`tests/helpers/load-source.cjs`). A relative import that is not stubbed loads the real module. Stub only modules that touch Obsidian, the SDK, CodeMirror or Node, and list such a new import in the `mocks` of the tests that load `main.ts` or `src/ui/chat/chat-view.ts`; the same holds for a new import in a chat view controller (`src/ui/chat/`) that touches one of them. The diagnostics adapters are stubbed by `tests/helpers/diagnostics-stubs.cjs`. The fake launcher (`tests/helpers/fake-launcher.cjs`) reads CLI config files only from its `cliFiles` option, never the real `~/.copilot`. `tests/helpers/fake-session.cjs` implements `answerPermission`/`denyOpenPermissions` and records the calls.
- **Copilot runtime:** only `src/adapters/sdk/` constructs `CopilotClient`. Everything else goes through `plugin.runtime` (`RuntimeManager`, `src/core/runtime/`): `createSession()` waits while Copilot starts and throws `RuntimeNotRunning` otherwise; wrap a running turn or action in `beginActivity()` so a settings restart waits for it. Test the error with `isRuntimeNotRunning()`, not `instanceof`: `loadSource` gives each loaded copy of a module its own classes. Sessions are the `CopilotSession` port (`src/core/ports/copilot-session.ts`): the SDK adapter (`src/adapters/sdk/session.ts`) maps SDK events to core `TurnEvent`s, and `runTurn`/`RuntimeLost` live in `src/core/turn/`. A new SDK event the chat should show gets a mapping there and a case in the transcript reducer (ADR 0019).
- **Tool permissions:** every request is decided in core (`src/core/permissions/`, one `PermissionBroker` per session); the SDK adapter only maps. The pre-tool hook denies every tool the plugin does not know, decided in core too (`KnownTools`, [ADR 0041](docs/adr/0041-chat-denies-tools-the-plugin-does-not-know.md)): a new built-in the chat should run goes on `CHAT_AVAILABLE_TOOLS`. Session approvals live in core: the plugin answers covered calls with `approve-once` and never sends `approve-for-session`, `approve-for-location` or `approve-permanently`, so every call reaches the handler and is logged. Never set the CLI's permission mode to allow-all. Plugin tools (`PluginTool`, ADR 0022) return failure results and never throw: a thrown message never reaches the model. Their names keep the `vault_` prefix (no clash with CLI built-ins; never set `overridesBuiltInTool`).
- **Model limit:** the chat's context budget comes from `Model.capabilities.limits.max_prompt_tokens` (experimental), read defensively in `src/adapters/sdk/copilot-runtime.ts` (`ModelInfo.maxPromptTokens`, positive finite numbers only; without it the budget falls back to 32,000 characters). After every SDK update re-check that field with `tests/model-catalog.test.cjs` and a real model list ([ADR 0029](docs/adr/0029-chat-context-is-a-list-of-items-with-one-delivery-rule.md)): a renamed field silently turns every model into the fallback budget.
- **Logging:** log through `logger.forSource('<capability>')` ([ADR 0015](docs/adr/0015-one-logger-with-named-sources.md)), never `console.*` in `src/` (`npm run lint` enforces `no-console`). Log where errors are translated, and pass errors and objects as details so redaction sees their keys.
- **rotating-file-stream:** stays on 3.2.x (4.x needs Node ≥ 22, newer than older Obsidian installers) and only in classical mode (`rotate`). Its `maxFiles` mode with an absolute path writes rotated files under the process's working directory.
- **Settings in the tab:** a capability with settings adds a data section (core) and a tab section (`TabSectionInfo` in core plus a renderer in `src/ui/settings/`), both registered in `main.ts`, and follows the button-style rule. One call-to-action button per section at most; deleting or discarding uses the warning style and a confirmation dialog ([ADR 0014](docs/adr/0014-settings-tab-sections-and-button-styles.md)).
- **Settings versions:** renaming, moving or removing a stored setting needs a migration step in `src/core/settings/migrations.ts`, a raised `SETTINGS_VERSION` and a test (ADR 0013). A new setting with a default needs neither.
- **Conversations:** they live in `<plugin folder>/conversations/` (one `<id>.json` each, plus `index.json`) behind the `ConversationStorage` port and `plugin.conversations` (`ConversationStore`), never in `data.json` ([ADR 0025](docs/adr/0025-conversations-are-stored-outside-the-plugin-data-file.md)). Save one with `conversations.save(id)`; the chat views read `plugin.chatData`. Tests that load the plugin pass `tests/helpers/plugin-disk.cjs`'s `ports` to `loadSettings()`; store tests use `tests/helpers/memory-conversation-storage.cjs`.

## Manual checks in Obsidian

Agents run manual checks themselves. The human only confirms what cannot be checked this way, such as taste and feel.

**UI checks (preferred): click, look, screenshot.** A separate dev Obsidian instance and the Playwright MCP server `obsidian-ui` let the agent use the UI like a user ([docs/ui-checks.md](docs/ui-checks.md) for setup and risks).

- **Loop:** `npm run dev:obsidian -- status` (if not running: `-- start`; if the dev vault is open in the normal Obsidian, ask the human to close it) → `npm run build` → `npm run dev:obsidian -- reload` → `browser_snapshot` → click through the change (`browser_click`, `browser_type`, `browser_press_key`) → `browser_take_screenshot` with `filename: ".ui-checks/<change>-<step>.png"` at each state that matters, and look at it → `browser_console_messages` for errors.
- **A click times out** ("waiting for element to be visible, enabled and stable"): the window is hidden or minimized; run `npm run dev:obsidian -- show` and retry.
- **Reload** only with `dev:obsidian -- reload`. Never disable and enable the plugin to reload it; that once crashed Obsidian.
- **Don't** navigate, open new tabs or close the window with the MCP tools. `browser_evaluate` follows the `eval` rule below.
- The Obsidian CLI talks to the normal Obsidian, not to the dev instance. While the dev instance runs, use the loop above, not `obsidian eval` or `obsidian plugin:reload`.
- `npm run dev:obsidian -- stop` when the checks are done.

**Without the dev instance:** the official Obsidian CLI (`obsidian`, Obsidian 1.12+, enabled in Settings → General → Command line interface) against the running dev vault. It covers state, logs and the DOM; its screenshots can be stale.

- **Dev vault only.** The dev vault is the one `copy-to-obsidian.sh` copies into. Before any check, confirm the open vault is the dev vault (e.g. `obsidian eval code="app.vault.getName()"`); if it is not, stop and ask. Never run checks against another vault.
- **Loop:** `npm run build` → `obsidian plugin:reload id=kinetic` → act (`obsidian eval code="…"`, commands) → verify (`obsidian dev:errors`, `obsidian dev:console level=error`, `obsidian dev:screenshot path=…`, DOM queries through `eval`).
- **`eval` runs arbitrary code inside Obsidian.** Use it to drive the plugin's UI and read state; never to change settings, delete files or touch files outside the dev vault.
- **Behaviour of the Copilot CLI itself** (e.g. which tools ask for permission) is checked with the opt-in integration tests (`npm run test:integration`, needs the installed CLI and `copilot login`), not through Obsidian.
- Record what was checked and how in the change's `tasks.md`, so the check can be repeated.

## Workflow (OpenSpec)

- Plan and build changes with OpenSpec; use the skills (`openspec-propose`, `openspec-apply-change`, `openspec-verify-change`, `openspec-archive-change`, `openspec-explore`) rather than editing specs ad hoc.
- Specs live in `openspec/specs/<capability>/spec.md`, named exactly as in the product spec.
- Before archiving a change, run the verify workflow (`openspec-verify-change`), and again after every fix. Archive only when it reports no critical issues and every warning is fixed or accepted by the human.
- Agents fix critical issues and warnings themselves (code and tests, or the artifacts via `openspec-update-change` when the spec or design was wrong). Only the human accepts a warning without a fix; record it with its reason in `tasks.md`.
- A decision in a change's `design.md` that affects more than one capability or constrains future changes becomes an ADR in `docs/adr/`; `design.md` links to it.
- Place code per the target architecture (`docs/architecture.md`, ADR 0011): `src/core/` imports nothing from Obsidian, the SDK, CodeMirror or Node; outside systems live in `src/adapters/`; Obsidian UI in `src/ui/`; `main.ts` wires them. `npm run lint` enforces these rules (`eslint.config.mjs`). Move existing code into this structure when a change touches it.
- When a change alters structure, update `docs/architecture.md` in the same change.
- Before refactoring code that baseline requirements cover, add tests for the requirements it touches against the current code, then move the code.

## Releases

CI (`.github/workflows/ci.yml`) checks every pull request: version checks, lint, type check, build, dependency review and the tests on Linux, Windows and macOS (keep tests free of OS-specific paths and line endings). `CI / result` sums them up and must be green before a merge. Node comes from `.nvmrc`.

Pull requests that bump `@microsoft/copilot-sdk` or `obsidian` also get a risk comment from Claude (`.github/workflows/bump-review.yml`). It is advice: act on it, but it does not replace the integration tests.

`.github/workflows/release.yml` runs CI first, then releases `main.js`, `manifest.json` and `styles.css`:

- **Stable** (`x.y.z`): merge a version-bump PR into `main`; the release is a draft to edit and publish. A hotfix is bumped on `hotfix/x.y.z` and run by hand there.
- **Pre-release for BRAT** (`x.y.z-beta.N`): run the workflow by hand on `main` or any branch with the version. It goes only into the released `manifest.json`; a new number for every build.
- The repo carries only stable versions. `0.0.0` is the placeholder until the first release; pushing it releases nothing.
- A bump changes `package.json`, `package-lock.json`, `manifest.json` and `versions.json` together (`.github/scripts/check-versions.mjs` checks them). Do not bump versions inside OpenSpec changes.
