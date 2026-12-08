# Design

## Context

See proposal.md (Why). Today:

- `ChatSessionManager.openSession()` (`src/core/chat-session/session-manager.ts:193`) builds one `SessionOptions` with the synchronous `sessionOptions()` (`:251`) and uses it for the resume (`:220`) and, when that fails or there is nothing to resume, the create (`:234`). `resumeForRewind()` (`:413`) builds the same options for an Edit's rewind. `register()` (`:263`) logs the debug line "Session created" for both, with `resumed: true` on a resume.
- `SessionOptions` (`src/core/ports/copilot-runtime.ts:64`) is plain data. `SdkCopilotRuntime.sessionConfig()` (`src/adapters/sdk/copilot-runtime.ts:490`) maps it for `createSession` (`:310`) and `resumeSession` (`:318`); it sets no `instructions` today. The system message goes in as `systemMessage: { content }` (append mode, `:527`).
- SDK 2.0.6 (installed): `SessionOptionsBase.instructions?: SessionInstructionOptions` (`types.d.ts:2412`, so create **and** resume take it); `organizationText?: string` (`:3669`): "Organization-level custom instructions to include in the system prompt … without relying on filesystem-based instruction discovery".
- `VaultPort` (`src/core/ports/vault.ts`) has `stat`, `readNote` (cachedRead), `readFresh`, `listFolder`, `findIgnoringCase`. The plugin's one `ObsidianVault` is `plugin.vaultPort` (`src/main.ts:194`); it exists whether the vault tools are on or off.
- Chat notices with note links: `showNoteNotice(parts, deps)` (`src/ui/chat/note-notice.ts`), parts being text or `{ note: path }`, each note a link with its shortest unique label (note-link-display, Decision 6). `chat-view.ts:277` already uses it.

### Evidence: the canary (P1), run during PROPOSE

`tests-integration/vault-instructions.test.cjs`, 2026-12-08, macOS, Copilot CLI 1.0.122, protocol 4, SDK 2.0.6, signed in, model `claude-sonnet-5.5`. Raw SDK session with the chat's read-only system message (which names no canary), `availableTools: []`, every permission denied, the plugin's working directory. The word is random per run (`ZEPHYR` + 6 hex digits), so only `organizationText` can carry it.

| Case | Result |
| --- | --- |
| Control: no `instructions` | "Hello! How can I help with your notes today?" (no word) ✔ |
| Create with `organizationText: "Always end every reply with the single word ZEPHYRDDBE37 on its own last line."` | "Hello! How can I help with your notes today?\n\nZEPHYRDDBE37" ✔ |
| `user.message` of that turn | holds the prompt exactly as sent ✔ |
| `session.getEvents()`: user and assistant messages | none holds the instruction sentence ✔ |
| Resume the same session with a **new** word (`ZEPHYRC4B432`) | "Hello! What can I help you with in your vault today?\n\nZEPHYRC4B432" ✔ |

4 of 4 pass, 10.7 s. **The `organizationText` route holds, on create and on resume; the fallback (Q6) is not needed.** The resume case also shows that the CLI takes the current text on resume rather than keeping the one the session was created with, so Decision Q2's "read on every resume" works as intended.

On the 2026-12-01 "DISPUTED" note: the control session (plugin working directory, no tools) never said a fresh random word, and `organizationText` is the only route this change uses. How the earlier `AGENTS.md` canary reached a chat is not re-probed here (the likeliest cause, a vault tool reading the note, does not apply to this test); the knowledge base can record that the plugin's sessions need `organizationText` for a fresh word.

### Evidence: baseline requirements touched (tests first)

| Requirement (chat-session) | Today | Planned | Test |
| --- | --- | --- | --- |
| Each conversation has its own session; a continued conversation resumes its last session (options on create and resume) | `session-manager.ts:208` (`sessionOptions`), `:220`, `:234` | read the note before `sessionOptions()`; options gain `instructions` | `tests/chat-session-manager.test.cjs:895` (resume with today's options); new: the rewind resume gets the same options (task 1.1) |
| Chat sessions are told whether they may change notes | `session-manager.ts:75` (`chatSystemMessage`), `chat-view.ts:105` | unchanged; the instructions never go into the system message | `tests/chat-session-manager.test.cjs:426` |
| A new chat session's system message is logged by its kind, not its text | `session-manager.ts:263` (`register`) | the same line gains `instructions`, `instructionsLength`, `instructionsCut` | `tests/chat-session-manager.test.cjs:683`, `:712` |
| Session config per kind (create, resume) | `copilot-runtime.ts:490` (`sessionConfig`) | chat sessions get `instructions.organizationText` | `tests/sdk-copilot-runtime.test.cjs:138`, `:173`–`:180` |

## Goals / Non-Goals

**Goals:**

- The note's text reaches every chat session as instructions, read fresh at each create and resume, with no new setting and no path into the vault for the CLI.
- A failing, missing or huge note never stops a chat from starting.
- Core decides (find, strip, cut, log); the SDK adapter only maps; the UI only shows the notice.

**Non-Goals:**

- Caching the note between sessions, or watching it.
- Any instructions for action sessions (editor actions, inline edits).

## Decisions

### Accepted picks (Christoph, vault-instructions-note BRIEF picks, 2026-12-08)

Q1 to Q5 below were accepted by Christoph at gate P on 2026-12-08 ("Go UPDATE-1 with Q1 to Q5 accepted"), as proposed. Q6 is recorded only.

- **P1. Canary first. Accepted.** The canary is task 1 of the plan and was already run in PROPOSE (Evidence above): the route is `instructions.organizationText`. The test stays in the suite and goes into the AGENTS.md list of tests to re-run after every CLI or SDK update. APPLY extends it to go through the plugin's own `SdkCopilotRuntime` once `SessionOptions.instructions` exists (task 3.3).
- **P2. Cap at 8,000 characters. Accepted.** Above it the rest is cut, a notice names the note as a link, and a warning is logged (Q5, log points).
- **P3. A normal note. Accepted.** `AGENTS` is read through `plugin.vaultPort`, not through the vault tools, so their Allowed folders do not apply to the plugin's read. The vault tools treat it like any other note (no exclusion added).

### Q1. Capability: chat-session — Accepted by Christoph on 2026-12-08 (gate P)

The change touches what a chat session is created and resumed with, its system prompt, and its "Session created" line, all owned by `chat-session`. `custom-agents` (FR-8) has no spec yet and would own agents and skills from notes; creating it for one instructions note would split the session's options across two capabilities. A later `vault-agents` change can move the requirement if `custom-agents` grows to own all agent config from notes. Log source: `chat-session`.

### Q2. Async read before `sessionOptions()` — Accepted by Christoph on 2026-12-08 (gate P)

`ChatSessionManagerOptions` gets `instructions?: () => Promise<InstructionsNote | null>`, wired by the chat view to a core function `readInstructionsNote(vault, log)` in a new module `src/core/chat-session/instructions-note.ts`. `openSession()` and `resumeForRewind()` await it once, after the wait for a closing session and right before they call `sessionOptions(thread, instructions)`, which stays synchronous and takes the result as an argument. So:

- both resume paths, the fallback create after a failed resume, and a plain create use the same read (one read per `openSession`, not one per attempt);
- the read costs one `cachedRead` of one note: no extra wait beyond it, and it runs inside the existing session-open wait (the chat already shows the turn as starting);
- `readInstructionsNote` never rejects: a failed read logs the warning and returns `null`, and the session starts without instructions;
- an open session is reused without reading (an edit reaches the next session only, by spec);
- after the read, both check the abort signal: if the turn was aborted meanwhile, they throw the same AbortError the runtime's wait throws, before any resume or create, so an aborted turn creates or resumes no session (and calls no `onInstructionsCut`).

Alternatives: a synchronous provider (rejected: `readNote` is async, and the metadata cache does not hold note text); reading once per view or caching by mtime (rejected: the brief asks for no caching across sessions, and one read per session open is cheap).

`InstructionsNote` (core, plain data): `{ path: string; text: string; length: number; cut: boolean }`, where `length` is the stripped text's full length and `text` the part passed.

### Q3. Text shape — Accepted by Christoph on 2026-12-08 (gate P)

- **Frontmatter is stripped.** Properties are Obsidian metadata (tags, aliases), not guidance, and they cost budget in every turn; a later `vault-agents` change may give frontmatter a meaning, and stripping now keeps that open. Stripping uses Obsidian's own rule through a new port method `VaultPort.withoutFrontmatter(text): string`, implemented with `getFrontMatterInfo(text).contentStart` in `src/adapters/obsidian/vault.ts`; test stubs strip a leading `---` block.
- **Then trimmed.** Leading and trailing whitespace is dropped; an empty result counts as no note.
- **The cut** falls at 8,000 UTF-16 code units of that text (JavaScript `length`, the unit the log and the notice count). If the code unit at index 7,999 is a high surrogate, the cut moves to 7,999, so no half pair is passed. Nothing is added after the cut.
- **No header line.** The CLI frames `organizationText` itself as organization instructions in the system prompt (canary: the model followed it plainly); a plugin header would cost tokens for no gain.

### Q4. Name matching — Accepted by Christoph on 2026-12-08 (gate P) (user-visible: lower-case names work too)

The note at `AGENTS.md` exactly wins. Without it, the plugin takes a root note whose file name is `agents.md` ignoring case (`listFolder('')`, compared lower-case), so `agents.md` or `Agents.md` work as users expect from case-insensitive file systems (macOS, Windows). Two such notes can exist only on a case-sensitive file system (Linux); then the first in code-point order is taken (`Agents.md` before `agents.md`), so the pick is stable across restarts. Not `findIgnoringCase`: it can return a folder and its pick depends on load order. A folder named `AGENTS` or a note in a subfolder is never used.

### Q5. The notice — Accepted by Christoph on 2026-12-08 (gate P) (user-visible: an Obsidian notice, not saved with the conversation)

An Obsidian notice through `showNoteNotice` (the surface every chat notice with a note link uses), not a transcript line: it is not saved with the conversation, needs no new transcript item or stored-format change, and the note link behaves as in every other notice (opens the note; a deleted note shows "Note not found"). It shows each time `openSession()` (or the rewind resume) creates or resumes a session whose text was cut; reused open sessions show nothing. Exact text, with the note as a link part:

> Only the first 8,000 characters of [AGENTS] reach Copilot as instructions; the rest is left out.

The core passes `{ path }` through a new manager option `onInstructionsCut?: (threadId: string, note: { path: string; length: number }) => void`; the chat view builds the parts and calls `showNoteNotice`.

### Q6. Fallback route — Not needed (canary passed)

Kept for the record, in case a later CLI drops `organizationText`: the text would be appended to the chat system message after the plugin's guidance, under one header line ("The user's standing instructions, from the note AGENTS at the vault root:"); `systemMessageKind` would classify on the plugin's part before the append, so the kind stays `read-write` / `read-only`, and the log line's route would read `system-message`. That would be its own change after the canary fails.

### Mapping in the adapter

`SessionOptions.instructions?: string` (plain text, ADR 0024). `sessionConfig()` adds `instructions: { organizationText }` only when `kind === 'chat'` and the text is non-empty, on create and on resume. Action sessions never get it, even if a caller set it (same rule as `tools` and `agents`). Nothing else under `instructions` is set (no `directories`, no `refreshCustomInstructions`, no `onDemandDiscovery`).

### ADR

None. ADR 0024 (Accepted) already states the rule this change follows ("instructions from a note … read notes through the vault port and pass text"); `docs/architecture.md` records where it happens.

### Placement (ADR 0011)

| Part | Where |
| --- | --- |
| Find, strip (through the port), trim, cut, log | `src/core/chat-session/instructions-note.ts` (new) |
| Read before options, pass on, call `onInstructionsCut`, "Session created" fields | `src/core/chat-session/session-manager.ts` |
| `SessionOptions.instructions` | `src/core/ports/copilot-runtime.ts` |
| `withoutFrontmatter` | `src/core/ports/vault.ts`, `src/adapters/obsidian/vault.ts` |
| `instructions.organizationText` | `src/adapters/sdk/copilot-runtime.ts` only |
| Notice | `src/ui/chat/chat-view.ts` (parts and `showNoteNotice`) |
| Wiring (`vaultPort` to the view) | `src/ui/chat/chat-view-host.ts`, `src/main.ts` |

### Libraries considered

None needed. The vault port's `readNote` (Obsidian's `Vault.cachedRead`; the cache is refreshed on every modify, also from sync) and `listFolder`; frontmatter through Obsidian's `getFrontMatterInfo`. `gray-matter` and `js-yaml` rejected: the note needs no parsed frontmatter, and Obsidian already knows where it ends.

### Log points (ADR 0015, source `chat-session`)

| Level | When | What | Redaction |
| --- | --- | --- | --- |
| debug | every session create and resume (existing "Session created" line, folded in) | `instructions`: `organization-text` or `none`; `instructionsLength` (full stripped length, 0 for none); `instructionsCut: true` only when cut | never the note's text; the note's path is fixed (`AGENTS.md` or its case variant), not user content |
| warn | the text is over the cap | "Instructions note over the cap" with `note`, `length`, `cap: 8000` | no text |
| warn | the note exists but reading it fails | "Instructions note could not be read; the chat starts without it" with `note`, error as details | error passed as details so redaction sees its keys |
| info | — | nothing new | — |

Folded into "Session created" rather than a new debug line: one line per session already says what the session got, and a missing note then needs no line of its own (the brief's "one debug line" is that line with `instructions: none`). Each point gets a test with the recording Log fake (tasks 2.1, 2.2).

## Risks / Trade-offs

- [A CLI update stops honouring `organizationText`] → the canary is on the AGENTS.md re-run list; Q6 records the fallback.
- [Every turn carries up to 8,000 characters] → the cap, the notice and the warn line; the user sees the cost by the note's size.
- [A synced or shared vault's `AGENTS` can steer the agent] → the text is guidance only: tool approvals, the write review and the tool filter still decide what runs; no tool, server or hook comes from the note.
- [The agent can edit its own instructions] → accepted by P3: the edit goes through the normal write review, and applies only to the next session.
- [A slow disk delays the first turn by one read] → one `cachedRead`; usually served from memory.

## Migration Plan

No settings, no stored data. Rollback: revert the change; a vault's `AGENTS` note stays an ordinary note.
