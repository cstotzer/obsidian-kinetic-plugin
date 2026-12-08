# Proposal

## Why

Users who know Copilot write their standing guidance in an `AGENTS.md`. The plugin's CLI runs in its own empty working directory, outside the vault (ADR 0009), so an `AGENTS.md` in the vault is never read as instructions: the agent sees it only if it happens to read the note with a vault tool. The maintainer decided on 2026-12-02 (agent config as notes, option A, scored against three criteria: the CLI gets no file access to the vault, the config travels with the vault, and Copilot's own names feel familiar) that the plugin reads such notes itself and passes their text to the CLI as data. ADR 0024 (Accepted) already states the rule: later changes such as "instructions from a note" read notes through the vault port and pass text. The product's FR-8 covers user-written agent config; this change is its instructions part only.

## What Changes

- A note named `AGENTS` at the vault root (`AGENTS.md`) gives every chat its standing instructions. Each time a chat session is created or a conversation's session is resumed, the plugin reads the note through the vault port and passes its text to the CLI as `instructions.organizationText` (route confirmed by the canary, design.md P1). No setting, no folder and no frontmatter are needed; a missing or empty note means no instructions.
- Frontmatter, when the note has any, is not passed (design.md Q3). The text the CLI gets is cut at 8,000 characters; when it is cut, an Obsidian notice names the note as a link once per session start, and a warning is logged.
- The note stays an ordinary note: the vault tools read and edit it like any other note, and the plugin reads it for instructions whatever the vault tools' Allowed folders say.
- Chat sessions only. Editor actions and inline edits get no instructions.
- Log output (diagnostics-logging): the chat-session "Session created" debug line gains the instructions' route, length and whether they were cut, never their text; two new `chat-session` warnings (note over the cap; note that cannot be read). Nothing new at info.
- A new opt-in integration test, `tests-integration/vault-instructions.test.cjs` (the canary), joins the AGENTS.md list of tests to re-run after every CLI or SDK update.
- No settings are added or changed (plugin-settings untouched): a missing note is the off switch.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-session`: new requirements for instructions from the root `AGENTS` note (read on create and resume, cap and notice, chat only, a normal note, logged by length); the requirement "A new chat session's system message is logged by its kind, not its text" gains the instructions fields.

## Out of scope

- Skills from notes (`vault-skills`), agents from notes (`vault-agents`), the agent-note editor card, and frontmatter handling for agents and skills.
- A folder setting or a configurable note name; `Copilot/instructions/*.instructions.md` with `applyTo`.
- Instructions for editor actions and inline edits.
- Live reload inside a running session (`agent.setPrompt` or similar): an edit applies to the next session created or resumed.
- `instructions.directories`, `refreshCustomInstructions`, `onDemandDiscovery`, `COPILOT_CUSTOM_INSTRUCTIONS_DIRS`, or any other path into the vault (ADR 0024).
- Which parts of `~/.copilot/` reach plugin sessions (roadmap question 7): stays open; the canary observes it only.
- A settings section or toggle for the note.

## Known gaps

The register has no row this change fixes or partly fixes (checked 2026-12-08 for instruction, system-message and chat-session rows). Found: none so far; the canary's result settles the 2026-12-01 "DISPUTED" knowledge-base note on how an `AGENTS.md` canary reached the chat (design.md, Evidence), which is a knowledge-base update, not a gap.

## Impact

- `src/core/chat-session/`: a new module `instructions-note.ts` (find, read, strip, cut, log); `session-manager.ts` reads it before `sessionOptions()` on create, resume and the rewind resume.
- `src/core/ports/copilot-runtime.ts`: `SessionOptions.instructions?: string` (plain text, ADR 0024).
- `src/core/ports/vault.ts` and `src/adapters/obsidian/vault.ts`: `withoutFrontmatter(text)` (Obsidian's `getFrontMatterInfo`).
- `src/adapters/sdk/copilot-runtime.ts`: `sessionConfig()` maps `instructions` to `instructions.organizationText` for chat sessions only.
- `src/ui/chat/chat-view.ts` (and `chat-view-host.ts`, `main.ts` wiring): the instructions provider and the cut notice through `showNoteNotice`.
- Tests: `tests/` unit tests for the reader, the session manager and the SDK adapter; `tests-integration/vault-instructions.test.cjs`.
- Docs: `docs/architecture.md`, `AGENTS.md` (pitfall list).
- No new dependency, no settings migration, no SDK or CLI version change.
