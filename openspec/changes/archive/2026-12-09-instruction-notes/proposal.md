# Proposal

## Why

A vault should carry its own agent setup as notes: an LLM-wiki schema, house rules, guidance per topic, not just one root note. Today (R1 `vault-instructions-note`, PR 12) every chat session gets only the root `AGENTS` note, cut at 8,000 characters. With several notes, a cut in the middle of the last one is worse than leaving that note out, and the user needs to see which notes a conversation actually got and whether they changed since its session started. The notes that steer the agent must not be edited by the agent itself unless the user opens that up, so the folder that holds them is hidden from the vault tools (research D4, decided with the wiki requirements on 2026-12-09). The folder is a setting because agents (A3 `vault-agents`), skills (A2 `vault-skills`) and per-agent scopes (A9 `agent-scopes`) will live there too; this change brings it first. Kinetic A8, issue kinetic-changes #68, wiki requirement K-2.

## What Changes

- **New setting "Kinetic folder"** (default `Kinetic`): the vault folder that holds the user's agent configuration. An invalid value (outside the vault, the root, Obsidian's config folder, `.trash`) is shown with its reason and the default applies. Other capabilities read the same value.
- **The Kinetic folder is hidden from the vault tools**: read, list, search, create and edit refuse paths in it, and root listings, folder listings and search results leave it out, unless an "Allowed folders" entry is the folder or a folder inside it: that opens that part in addition, and the rest of the vault stays as the other entries say. Empty "Allowed folders" (the whole vault) still hides it. The `@`/`[[` note picker follows the scope, so it hides the folder; the context chip of an open note in it follows the scope too, treating it as a note the agent cannot read (sent inline when small, left out when too large). The refusal tells the agent the folder holds the user's agent configuration and that the user can open it in "Allowed folders". The root `AGENTS` note stays an ordinary note.
- **Instruction notes**: every chat session, at create and at resume, gets as instructions the root `AGENTS` note first, then every Markdown note in `<Kinetic folder>/instructions/` and its subfolders, by path in code-point order; frontmatter stripped, trimmed, empty notes skipped; each under a short heading with its link.
- **One shared budget of 24,000 characters** replaces R1's 8,000-character cut (also for `AGENTS`): notes are taken in order, a note that does not fit is left out whole, and later notes are still tried. One notice per created or resumed session names the left-out notes as links, with their size and the budget. **BREAKING** for a vault whose `AGENTS` note is over 24,000 characters: it is now left out instead of cut (between 8,000 and 24,000 it now reaches Copilot whole).
- **"Instructions:" row** under the chat header: the session's notes as links; left-out and unreadable notes marked, with the reason as a tooltip; without an open session, what a new session would get; hidden when there are no notes.
- **"Changed" marker**: a small debounced vault watcher (create, modify, delete, rename) over `AGENTS` and the instructions folder marks a note in the row that changed, was added or was removed since the open session started ("Changed since this conversation's session started; applies in a new conversation"). No re-read and no restart of the open session. A3 extends the same watcher to `agents/`.
- **Settings section "Kinetic folder"**: the setting, the instruction notes with size and status (used / left out, over budget / unreadable / empty), the budget used, a missing folder as a line, and one button "New instructions note" that creates `<Kinetic folder>/instructions/Instructions.md` (unique name, folders created) and opens it.
- **Logging** (diagnostics-logging is unchanged as a capability; new and changed log points in chat-session, vault-tools, plugin-settings): see design.md, Log points. Never note text.
- **ADR 0042** (Accepted at gate P): "The Kinetic folder holds agent config and is hidden from the vault tools".

Settings: **adds** one setting, "Kinetic folder" (stored key `kineticFolder`, a string with a default; no migration, no settings version raise). Log output: **adds and changes** log lines (chat-session "Session created" fields and warnings, a vault-tools debug line for the new rule, plugin-settings info and warn lines, a watcher debug line).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-session`: instructions come from the root `AGENTS` note and the notes in `<Kinetic folder>/instructions/`, under one shared budget with whole notes only (R1's cut and its notice go); a notice for left-out notes; the "Instructions:" row with the changed marker; the "Session created" line and the instructions log points name notes and sizes.
- `vault-tools`: a new scope rule hides the Kinetic folder unless "Allowed folders" opens it; the default of "Allowed folders" no longer covers the Kinetic folder; a refusal by that rule is logged at debug.
- `plugin-settings`: the "Kinetic folder" setting and its settings section, in the fixed section order.

`vault-context` needs no delta: the note picker already follows the vault tools' scope (its scope check), and the chips already treat a note the vault tools cannot read as not readable (inline when small, left out when too large, as for a note outside the allowed folders), so both follow the new rule without a requirement change. Tests cover it (tasks.md 2.3).

## Out of scope

- Agents, skills and per-agent scopes in the Kinetic folder (A3 `vault-agents`, A2 `vault-skills`, A9 `agent-scopes`).
- Restarting an open session with new instructions, or a "use the new instructions" action (known-gap candidate below).
- Per-note frontmatter switches (on/off, order, priority).
- Instructions for editor actions or inline edits (R1: chat only).
- A budget setting, or a budget derived from the model's prompt limit.
- The header card editor for agent notes (agent-config draft, pick 5).
- Write folders (V11 `writable-folders`, runs in parallel and also edits `src/core/vault-tools/scope.ts`).

## Known gaps

- Fixes: none. Partly fixes: none (the register has no row on instructions or the config folder, checked 2026-12-09).
- Finds (new, open): **"An open session keeps its old instructions until a new conversation"**: an edit to an instruction note reaches only the next created or resumed session; the row marks it, but there is no action to apply it now (restart action later).

## Impact

- Core: new `src/core/kinetic-folder/` (setting, validation); `src/core/chat-session/instructions-note.ts` replaced by `instruction-notes.ts` (reading, order, budget, headings); `session-manager.ts` (session record, notice, log fields); new `src/core/chat-session/instruction-changes.ts` (marker record); `src/core/vault-tools/scope.ts`, `context.ts` (rule `kinetic`, debug log); new port `src/core/ports/vault-watch.ts`.
- Adapters: new `src/adapters/obsidian/vault-watcher.ts`; `src/adapters/sdk/copilot-runtime.ts` unchanged (still `instructions.organizationText`).
- UI: new `src/ui/chat/instructions-row.ts`, `src/ui/settings/kinetic-folder-section.ts`; `chat-view.ts`, `chat-view-host.ts`, `styles.css` (`kinetic-` classes).
- Wiring: `src/main.ts` (setting, section, watcher, picker invalidation).
- Tests: unit tests per task; `tests-integration/vault-instructions.test.cjs` extended (two notes in order; one over the budget left out).
- Docs: `docs/architecture.md`, `AGENTS.md`, `docs/adr/0042-…` (Accepted).
- Dependencies: none.
