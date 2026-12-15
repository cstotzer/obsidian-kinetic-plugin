---
applyTo: "tests/**,tests-integration/**,src/ui/chat/**,src/main.ts"
paths:
  - "tests/**"
  - "tests-integration/**"
  - "src/ui/chat/**"
  - "src/main.ts"
---

# Tests

- **Tests:** tests transpile `src/**/*.ts` with TypeScript (`tests/helpers/load-source.cjs`). A relative import that is not stubbed loads the real module. Stub only modules that touch Obsidian, the SDK, CodeMirror or Node, and list such a new import in the `mocks` of the tests that load `main.ts` or `src/ui/chat/chat-view.ts`; the same holds for a new import in a chat view controller (`src/ui/chat/`) that touches one of them. The diagnostics adapters are stubbed by `tests/helpers/diagnostics-stubs.cjs`. The fake launcher (`tests/helpers/fake-launcher.cjs`) reads CLI config files only from its `cliFiles` option, never the real `~/.copilot`. `tests/helpers/fake-session.cjs` implements `answerPermission`/`denyOpenPermissions` and records the calls.
- **node-diff3:** the three-way revert's `node-diff3` is ESM-only; the tests load it with `require(esm)` (Node ≥ 22.12).
