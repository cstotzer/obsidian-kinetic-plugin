# Build and tests

How the plugin is built and checked. Overview, layers and ports: [architecture.md](../architecture.md).

## Build

- esbuild (`build.js`): entry `src/main.ts` → `dist/main.js` (CommonJS, ES2018).
- `build.js` also patches the bundled SDK; see `.github/instructions/build.instructions.md` for the patch list and externals (Obsidian provides `@codemirror/state`, `view`, `commands`, `autocomplete`, `language`, `@lezer/common` and `@lezer/highlight`; the plugin bundles `style-mod` if something imports it).
- The Windows shim patch starts a `.cmd`/`.bat` CLI as `cmd.exe /d /e:on /v:off /s /c "<line>"` with `windowsVerbatimArguments`, the line quoted by `build-patches/windows-cmd-line.cjs` (cross-spawn 7.1.1's batch-file escaping).
- A `banner` carries the licence notices of `rotating-file-stream` and of the ported cross-spawn code, which have no `/*!` comment for esbuild to keep.
- `build.js` also reads the SDK's `COPILOT_CLI_VERSION` from `dist/cliVersion.js` and passes it as the define `__COPILOT_SDK_CLI_VERSION__` (the minimum CLI version, `MIN_CLI_VERSION` in the SDK adapter); the build fails when it is not found.

## Tests

### Unit tests

- `node --test "tests/*.test.cjs"`.
- Tests transpile `src/**/*.ts` with TypeScript and stub `obsidian`, the SDK and modules that touch them.
- Shared helpers live in `tests/helpers/`: `loadSource(file, mocks)` transpiles a module and resolves its imports from `mocks` first, then loads relative imports from `src/` the same way (so core modules run for real).
- Tests of the Latent adapter load the real `obsidian-latent` package and its fake, `obsidian-latent/testing`, both ES modules loaded with `require(esm)`.
- `fakeTimers()` is a manual clock for `runTurn`'s injectable timers.
- `fakeSession()` (`fake-session.cjs`) is a `CopilotSession` whose `emit(type, data)` goes through the real adapter mapping.
- `fake-dom.cjs` is a minimal Obsidian-style DOM (`createDiv`, `setText`, classes, clicks, `focus` recorded in `FakeElement.focused`) for renderer and chat view tests.
- `tests/chat-view-wiring.test.cjs` opens the real view (`onOpen`, `buildUI`) and checks that the controllers are wired.
- `fakeSession()` also records `answerPermission`, `denyOpenPermissions` and `rewindTo` (its `rewindAnswer` is what a rewind answers or throws).
- `tests/fixtures/permission-requests/` holds recorded, redacted `permission.requested` requests per kind.
- `tests/fixtures/turn-events/` holds recorded, redacted event logs of real turns (denied tool, todos, reasoning, question, sub-agent; CLI 1.0.117).
- `storeWith(data)` builds a real `SettingsStore` with the plugin's sections on in-memory data.
- `diagnosticsStubs()` stubs the three diagnostics adapters for tests that load `main.ts` or `src/ui/chat/chat-view.ts`, and records what `main.ts` passes them.
- `recordingLogger()` / `useRecordingLogger(plugin)` give a real `Logger` whose lines a test can check (source, level, text).
- `fakeRuntimeWorld()` (`fake-runtime.cjs`) fakes the `CopilotRuntime` and `CliLauncher` ports, with starts and stops a test can hold open.
- `attachRuntime()` / `readyRuntime()` / `stubRuntime()` (`plugin-runtime.cjs`) give a test plugin a real `RuntimeManager` on those fakes, or a runtime that is simply ready.

### CI

- CI (`.github/workflows/ci.yml`) runs on pull requests and on pushes to `main`, on the Node version in `.nvmrc`: the version checks (`.github/scripts/check-versions.mjs` and its tests), then lint, type check and the release build on Linux, `npm test` on Linux, Windows and macOS, and a dependency review on pull requests.
- `CI / result` is the one name that sums them up.
- The release workflow (`release.yml`) calls CI before it builds and publishes; its channels, the version bump and the branch betas are in `docs/ci-and-releases.md`.
- A separate workflow (`bump-review.yml`) has Claude comment on pull requests that change the version of `@microsoft/copilot-sdk` or `obsidian`; it reads only, and it is not a required check.

### Integration tests

- `npm run test:integration` (`node --test "tests-integration/*.test.cjs"`) runs opt-in tests against the installed Copilot CLI with the real SDK:
  - `tool-permissions.test.cjs` starts the plugin's `SdkCopilotRuntime` and creates `chat` and `action` sessions:
    - the offered tools are exactly the chat allowlist plus MCP tools (none for `action`)
    - a shell command neither runs nor raises a request
    - `task` raises a `hook` request (a denied one starts no sub-agent; after "allow for this session" the next start still reaches the handler and is allowed without a card)
    - an MCP tool allowed for the session reaches the handler again and is answered `approve-once` (session-level stdio test server in `tests-integration/fixtures/`), and
    - opt-in with `COPILOT_IT_SLOW=1`, a URL request waiting 6 minutes gets no CLI event and is accepted late
    - with the exclusion of `lexical_code_search` dropped in the test, the plugin's hook denies it at the root and in a sub-agent, and every other case logs no unknown-tool warning
    - the model loads a listed skill without a card and the hook denies a user-only one
  - `vault-skills.test.cjs` records what the CLI does with its `skill` built-in
  - `unknown-tools-probe.test.cjs` records what the hook and the tool list say (hook calls, MCP server names, the deny reason reaching the model)
  - `turn-lifecycle.test.cjs` runs `runTurn()` against the CLI and checks that a turn ends with `session.idle` and that `session.abort()` is confirmed by `session.idle` within 10 s, with the session usable afterwards.
  - `turn-events.test.cjs` checks the CLI behaviour the chat transcript relies on: a denied call starts before its permission request and ends with code `denied`, `session.todos_changed` fires and the todo read returns rows, and without a user-input handler no question is asked.
  - `cli-log-level.test.cjs` starts the CLI with each mapped log level and checks that it connects and lists models; it sends no model requests.
- The others need `copilot login` and network access, use premium requests, take a few minutes, and skip when the CLI is missing or signed out.
- They are not part of `npm test` or CI.
