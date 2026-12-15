---
applyTo: "src/adapters/sdk/**,src/adapters/node/**,src/core/runtime/**,src/core/turn/**,src/core/chat-session/**,src/core/vault-context/**,src/core/ports/copilot-*.ts,tests-integration/**,src/ui/editor/**,src/ui/chat/send-flow.ts,src/ui/chat/chat-view.ts,src/main.ts"
paths:
  - "src/adapters/sdk/**"
  - "src/adapters/node/**"
  - "src/core/runtime/**"
  - "src/core/turn/**"
  - "src/core/chat-session/**"
  - "src/core/vault-context/**"
  - "src/core/ports/copilot-*.ts"
  - "tests-integration/**"
  - "src/ui/editor/**"
  - "src/ui/chat/send-flow.ts"
  - "src/ui/chat/chat-view.ts"
  - "src/main.ts"
---

# Copilot runtime, SDK and CLI

- **SDK ↔ CLI versions:** v2 SDK speaks protocol 4; SDK 2.0.6 needs CLI ≥ 1.0.119 (its `COPILOT_CLI_VERSION`). Always use a spawned connection with an explicit CLI `path` and `env` and `mode: 'coding-agent'`. Never omit `runtime`: the v2 default loads a native in-process runtime (needs `koffi`); without a `path` the SDK downloads its own runtime.
- **Transport per OS:** Windows uses TCP (`RuntimeConnection.forSpawnedTcp`), macOS/Linux use stdio (`RuntimeConnection.forSpawnedStdio`).
- **Copilot runtime:** only `src/adapters/sdk/` constructs `CopilotClient`. Everything else goes through `plugin.runtime` (`RuntimeManager`, `src/core/runtime/`): `createSession()` waits while Copilot starts and throws `RuntimeNotRunning` otherwise; wrap a running turn or action in `beginActivity()` so a settings restart waits for it. Test the error with `isRuntimeNotRunning()`, not `instanceof`: `loadSource` gives each loaded copy of a module its own classes. Sessions are the `CopilotSession` port (`src/core/ports/copilot-session.ts`): the SDK adapter (`src/adapters/sdk/session.ts`) maps SDK events to core `TurnEvent`s, and `runTurn`/`RuntimeLost` live in `src/core/turn/`. A new SDK event the chat should show gets a mapping there and a case in the transcript reducer (ADR 0019).
- **Model limit:** the chat's context budget comes from `Model.capabilities.limits.max_prompt_tokens` (experimental), read defensively in `src/adapters/sdk/copilot-runtime.ts` (`ModelInfo.maxPromptTokens`, positive finite numbers only; without it the budget falls back to 32,000 characters). [ADR 0029](../../docs/adr/0029-chat-context-is-a-list-of-items-with-one-delivery-rule.md). After every SDK update re-check that field: `docs/cli-sdk-update-checklist.md`.
