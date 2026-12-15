---
applyTo: "build.js,build-patches/**,package.json,src/adapters/node/cli-version.ts,src/adapters/node/file-log-sink.ts,tests/build-*.test.cjs"
paths:
  - "build.js"
  - "build-patches/**"
  - "package.json"
  - "src/adapters/node/cli-version.ts"
  - "src/adapters/node/file-log-sink.ts"
  - "tests/build-*.test.cjs"
---

# Build and dependencies

- **SDK patches:** `build.js` patches the bundled SDK and `vscode-jsonrpc` (no `process.env` fallback for the CLI environment, no `XDG_RUNTIME_DIR` read, Windows `.cmd`/`.bat` shims via `cmd.exe /d /e:on /v:off /s /c "<line>"` with verbatim arguments, quoted by `build-patches/windows-cmd-line.cjs`, ported from cross-spawn 7.1.1; the `--version` probe in `src/adapters/node/cli-version.ts` imports the same `quoteCmdLine`). `build.js` also reads the SDK's `COPILOT_CLI_VERSION` (`dist/cliVersion.js`) into the define `__COPILOT_SDK_CLI_VERSION__`, the minimum CLI version. The build fails if a patch or that constant stops matching. After every SDK or CLI update work through `docs/cli-sdk-update-checklist.md`.
- **Externals:** `obsidian`, `electron`, `@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/autocomplete`, `@codemirror/language`, `@lezer/common`, `@lezer/highlight` (provided by Obsidian; one instance each) and `koffi` (unused in-process transport) are not bundled (`EXTERNALS` in `build.js`, checked by `tests/build-externals.test.cjs`). `style-mod` is bundled when something imports it (the merge view and its dependency were removed in `change-highlights`).
- **rotating-file-stream:** stays on 3.2.x (4.x needs Node ≥ 22, newer than older Obsidian installers) and only in classical mode (`rotate`). Its `maxFiles` mode with an absolute path writes rotated files under the process's working directory.
