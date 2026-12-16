# Update checklist: Copilot SDK, Copilot CLI, Obsidian, Latent

What to check again when one of these changes. Kinetic relies on experimental calls and on behaviour the CLI does not promise, so a green `npm test` is not enough. The integration tests need the installed CLI and `copilot login`:

```bash
npm run test:integration
```

When a change adds a new dependency on CLI, SDK, Obsidian or Latent behaviour, add its check here.

## After an SDK update

- [ ] **Patches:** `npm run build:release` passes. It fails if a patch in `build.js` or the constant `COPILOT_CLI_VERSION` (`dist/cliVersion.js`) stops matching. Check that each patch is still right, not only that it still matches:
  - no `process.env` fallback for the CLI environment;
  - no `XDG_RUNTIME_DIR` read;
  - Windows `.cmd`/`.bat` shims start through `cmd.exe` with verbatim arguments.
- [ ] **Protocol guard:** `tests/sdk-protocol-guard.test.cjs`, the protocol-mismatch guard.
- [ ] **Versions:** update the protocol and minimum CLI version named in `.github/instructions/copilot-runtime.instructions.md`.
- [ ] **Model limit** ([ADR 0029](adr/0029-chat-context-is-a-list-of-items-with-one-delivery-rule.md)): check `Model.capabilities.limits.max_prompt_tokens` with `tests/model-catalog.test.cjs` and a real model list. A renamed field silently turns every model into the fallback budget.

## After a CLI or SDK update

### Chat tools and permissions

Files: `tests-integration/tool-permissions.test.cjs` and `tests-integration/unknown-tools-probe.test.cjs`. The constants are in `src/adapters/sdk/permissions.ts` unless another file is named.

- [ ] **Allowlist and pre-tool hook** ([ADR 0021](adr/0021-tool-permission-policy-filter-and-approval-card.md)): check `CHAT_AVAILABLE_TOOLS` and the hook with `tool-permissions.test.cjs`. A renamed built-in, or a hook the CLI stops calling, changes what chat can run.
- [ ] **New CLI tools** ([ADR 0041](adr/0041-chat-denies-tools-the-plugin-does-not-know.md)): a new tool can pass the allowlist's `mcp:*`, as `lexical_code_search` did in 1.0.122. The pre-tool hook denies the next such tool because the plugin does not know it. `CHAT_EXCLUDED_TOOLS` keeps `lexical_code_search` because excluding it brings back the GitHub server's `search_code`.
- [ ] **Unknown tools:** re-run `unknown-tools-probe.test.cjs` and the case "a tool the plugin does not know is denied" in `tool-permissions.test.cjs`, which also fails on any other case that logs an unknown-tool warning. The hook reads the experimental `rpc.tools.getCurrentMetadata()`; a renamed `name` or `mcpServerName` field denies every MCP tool.
- [ ] **Managed ask rule** `CHAT_MANAGED_ASK_RULES` (`Mcp(*)`): the cases "a session with the managed ask rules is created", the GitHub read cases, "a user server's tool asks once" and the two sub-agent GitHub read cases in `tool-permissions.test.cjs`. A CLI that rejects the rule breaks every chat session; one that stops honouring it lets the built-in GitHub server's reads run without a card.
- [ ] **Slow approval:** with `COPILOT_IT_SLOW=1`, the case "a url request waiting 6 minutes gets no CLI event and is accepted late" in `tool-permissions.test.cjs`.

### Agents

- [ ] **Chat filter** ([ADR 0024](adr/0024-agents-skills-and-instructions-reach-the-cli-as-data.md)): the case "an agent's tool list does not widen the chat filter" in `tool-permissions.test.cjs`.
- [ ] **Built-in sub-agents:** compare the CLI's list (`rpc.agent.list({ includeBuiltInAgents: true })`) with `CHAT_HIDDEN_BUILTIN_AGENTS` and with the reserved names `CLI_BUILTIN_AGENT_NAMES` (`src/core/custom-agents/validity.ts`, [ADR 0043](adr/0043-agent-notes-format-validity-and-tool-names.md)).
- [ ] **Tool map:** compare its kept built-ins (`src/core/vault-tools/agent-tool-map.ts`) with `CHAT_AVAILABLE_TOOLS`.
- [ ] **User config stays out:** `tests-integration/user-config-probe.test.cjs`. The CLI's `~/.copilot/` agents and skills must stay out of plugin sessions; a CLI or SDK that turns config discovery on brings them in around the validity and tool map.
- [ ] **Note agents do not widen the filter:** the case "a note agent's tool list does not widen the chat filter" in `tool-permissions.test.cjs`.
- [ ] **Selected agent's tools** ([ADR 0046](adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)): the case "a selected agent cannot call a tool outside its list" in `tool-permissions.test.cjs`. The pre-tool hook denies a selected agent's tools outside its mapped list, and `todo` stays the CLI's `sql`.
- [ ] **Model and `infer`:** `tests-integration/vault-agents.test.cjs` shows what the CLI does with an agent's `model`, listed or unknown, and with `infer: false`. CLI 1.0.123 starts both and does not hide an `infer: false` agent from delegation.
- [ ] **Agent picker** ([ADR 0044](adr/0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md)): `tests-integration/agent-picker.test.cjs`. The CLI ignores `agents.selected` on resume, so the adapter calls the experimental `rpc.agent.select` / `deselect` after a resume; a CLI that honours `selected` or renames those calls changes which agent answers.
- [ ] **Agent folder line** (agent-folders-hint): the case "a resume with the same selected agent uses the prompt sent on resume" in `agent-picker.test.cjs` covers the folder line a selected agent's prompt ends with. A CLI that keeps the first prompt on resume leaves that line stale.

### Skills

File: `tests-integration/vault-skills.test.cjs` (vault-skills, [ADR 0047](adr/0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md)).

- [ ] **Provider and run path:** re-run the file. `skills.provider`, `skills.reload` and the run path are experimental. The run path is `commands.invoke`, because a plain send of `/name input` runs no skill on CLI 1.0.124.
- [ ] **Built-in skill names:** compare them with `CLI_BUILTIN_SKILL_NAMES` (`src/adapters/sdk/permissions.ts`); case (b) fails on a built-in skill it does not name.
- [ ] **Empty built-in list:** never use `includedBuiltinSkills: []`. On CLI 1.0.124 a session created with it and closed without a turn makes every later turn hang; the case "a session closed without a turn leaves later turns running" covers it.
- [ ] **CLI command names:** compare them with the names no skill may take, `CLI_COMMAND_NAMES` (`src/core/skills/validity.ts`).
- [ ] **The `skill` tool** (skill-tool): the `skill` cases of `vault-skills.test.cjs` and `tool-permissions.test.cjs`. They cover the argument that names the skill, no card and no permission request, `disableModelInvocation` kept out, and the event order.

### Sessions and turns

- [ ] **End of a turn:** `tests-integration/turn-lifecycle.test.cjs`. A turn ends with `session.idle`, and `session.abort()` is confirmed by `session.idle` within 10 s, with the session usable afterwards.
- [ ] **Transcript events** ([ADR 0019](adr/0019-chat-transcript-as-a-timeline-of-typed-items.md)): `tests-integration/turn-events.test.cjs`. A denied call starts before its permission request and ends with code `denied`, `session.todos_changed` fires and the todo read returns rows, and without a user-input handler no question is asked.
- [ ] **Log level** ([ADR 0008](adr/0008-log-location-rotation-and-cli-level.md)): `tests-integration/cli-log-level.test.cjs`. The CLI starts with each mapped log level, connects and lists models.
- [ ] **Resume** ([ADR 0026](adr/0026-a-conversation-resumes-its-last-copilot-session.md)): `tests-integration/session-resume.test.cjs`. A CLI that stops resuming sessions, or rejects a changed model on resume, sends every continued conversation into the "earlier turns" fallback.
- [ ] **Rewind** ([ADR 0028](adr/0028-editing-a-message-rewinds-the-conversations-copilot-session-in-place.md)): `tests-integration/session-rewind.test.cjs`. Edit relies on the experimental `history.rewind`, on the `user.message` event id matching `history.listRewindPoints()`, and on `session-busy` while a turn runs. A CLI that changes them makes every edit fail with a notice.
- [ ] **Delete** ([ADR 0027](adr/0027-a-deleted-conversations-sessions-are-deleted-now-or-at-the-next-start.md)): `tests-integration/session-delete.test.cjs`. The SDK adapter reads the CLI's "Session file not found" as an already deleted session.
- [ ] **No response** (gap-cleanup-2, design.md Decisions 7 and 9): `tests-integration/no-response.test.cjs`. The editor actions recognise the CLI's no-response failure by an empty main-agent message, then `session.error` with `errorType` "query" and `errorCode` "empty_turn" (none before CLI 1.0.122). A changed `errorType` or `errorCode`, or a dropped empty message, brings back "Copilot error: …" for it.

### What reaches the model

- [ ] **Link reminder** ([ADR 0034](adr/0034-the-agent-sees-notes-only-as-full-folder-links.md)): `tests-integration/note-links.test.cjs`. The reminder relies on `onUserPromptSubmitted` being called for root prompts only, on its `additionalContext` reaching the model, and on `user.message` keeping the text as typed. A CLI that changes any of these either drops the reminder or leaks it into the transcript and the edit's rewind points.
- [ ] **Declined notes** ([ADR 0036](adr/0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md)): the same file covers the per-turn block of declined notes. It must reach the model once and stay out of the transcript.
- [ ] **Instruction notes** (vault-instructions-note, instruction-notes): `tests-integration/vault-instructions.test.cjs`. The vault's `AGENTS` note and the notes in the Kinetic folder's `instructions` folder share one 24,000-character budget and reach chat sessions as `instructions.organizationText`. A CLI that drops it silently ignores them; the budget case fails when a note left out whole still reaches the model.

## After an Obsidian update

- [ ] **Moving notes:** re-run the probe of `openspec/changes/archive/2026-12-15-vault-move-note/tasks.md` task 1.2 (event order, queued second rename, missing folder) and `tests/obsidian-vault-write.test.cjs`.
- [ ] **Chat Markdown** ([ADR 0051](adr/0051-text-in-the-chat-is-untrusted-when-it-is-rendered.md)): repeat the dev-vault probes of `openspec/changes/archive/2026-12-15-safe-reply-rendering/tasks.md` 1.2 (b) and (c) (processor order, marks in Obsidian's parser) and 4.2.
- [ ] **Remote content in notes** ([ADR 0052](adr/0052-agent-writes-add-nothing-remote-to-a-note.md)): repeat the probes of `openspec/changes/agent-note-remote-images/tasks.md` 1.1 (what each form loads, in Reading view and Live Preview) and check the list of Obsidian's own live blocks for a new one that can load.
- [ ] **Formulas:** repeat the formula check of 4.2 too, since MathJax may change (a command it reads differently makes a hole).

## After a Latent update

- [ ] Renew the package per [vendor/README.md](../vendor/README.md), then re-run `tests/latent-semantic-index.test.cjs`, `tests/vault-search-semantic.test.cjs` and `tests/vault-related-notes.test.cjs` with the new file.
