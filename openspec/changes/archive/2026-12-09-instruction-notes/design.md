# Design

## Context

See proposal.md (Why). Today, on `main` at `a3b47a7`:

- `readInstructionsNote(vault, log)` (`src/core/chat-session/instructions-note.ts:39`) finds the root `AGENTS` note (exact name, else the first case variant in code-point order), strips frontmatter through `VaultPort.withoutFrontmatter`, trims, cuts at `INSTRUCTIONS_CAP = 8000` (`:11`) and warns. `instructionsCutNoticeParts` (`:57`) builds R1's notice.
- `ChatSessionManager` (`src/core/chat-session/session-manager.ts`): option `instructions` (`:136`) and `onInstructionsCut` (`:138`); `readInstructions(signal)` (`:256`) reads once per `openSession` (`:216`) and `resumeForRewind` (`:447`); `sessionOptions(thread, note)` (`:268`) puts `note.text` into `SessionOptions.instructions`; `register()` (`:280`) logs "Session created" with `instructions`, `instructionsLength`, `instructionsCut` (`:290`) and calls `onInstructionsCut` (`:294`).
- `SdkCopilotRuntime.sessionConfig()` maps `SessionOptions.instructions` to `instructions.organizationText` for chat sessions only (`src/adapters/sdk/copilot-runtime.ts:~553`). Unchanged by this change.
- The scope: `checkLocation` (`src/core/vault-tools/scope.ts:54`, rules absolute, parent, config, trash), `effectiveFolders` (`:80`), `checkPath` (`:105`). Every tool goes through `scopeOf(ctx)` and `checkScoped` (`src/core/vault-tools/context.ts:23`, `:37`; a refusal logs at warn). Listings filter children with `checkPath` (`src/core/vault-tools/read-tools.ts:197`), search filters candidates with it (`src/core/vault-tools/search.ts:103`), `VaultTools.canRead` uses it (`src/core/vault-tools/service.ts:89`), and the note picker and chips use `canRead` (`src/core/notes/note-picker.ts:96`, `src/ui/chat/chat-context.ts:102`, `:167`). So one new rule in `checkPath` reaches every tool, listing, search result, picker entry and chip: the picker leaves the note out, the chip marks it not readable (Q8).
- `main.ts` already registers vault `create`/`delete`/`rename` for the name index (`src/main.ts:266`) and re-reads the picker when `vaultTools` settings change (`:275`).
- Settings sections: `TabSectionInfo` orders 100 (Copilot CLI), 200 (Chat), 225 (Conversations), 250 (Vault tools), 300 (Editor actions), 900 (Diagnostics).
- `VaultPort.createIfAbsent(path, text)` creates missing folders (`src/adapters/obsidian/vault.ts:138`).

### Evidence: baseline requirements touched (tests first)

| Requirement | Today | Planned | Test |
| --- | --- | --- | --- |
| chat-session: Instructions over 8,000 characters are cut with a notice (RENAMED, MODIFIED) | `instructions-note.ts:11`, `:43`–`:49`, `:57` | `instruction-notes.ts` (budget, whole notes) | today `tests/instructions-note.test.cjs:52`, `:59`, `:73`, `:98`; planned `tests/instruction-notes.test.cjs` (task 3.1) |
| chat-session: Instructions are logged by length (RENAMED, MODIFIED) | `instructions-note.ts:47`, `:52` | `instruction-notes.ts` warn per left-out and unreadable note | today `tests/instructions-note.test.cjs:79`, `:92`; planned task 3.1 |
| chat-session: "Session created" logged by kind (MODIFIED) | `session-manager.ts:286`–`:290` | same line, `instructionNotes` field | `tests/chat-session-manager.test.cjs:685`, `:714`, `:1095`; task 3.2 |
| chat-session: AGENTS note gives instructions; only chat sessions; ordinary note (unchanged) | `session-manager.ts:216`, `:268`; `copilot-runtime.ts:~553` | AGENTS is note 1 of the list | `tests/chat-session-manager.test.cjs` (R1 cases), `tests/sdk-copilot-runtime.test.cjs`; task 3.2 keeps them green |
| vault-tools: Vault tools reach only Markdown notes inside the scope; config folder | `scope.ts:54`–`:66`, `:105` | rule `kinetic folder` after `trash` | `tests/vault-scope.test.cjs:54`, `:68`, `:82`; `tests/vault-read-tools.test.cjs:97` |
| vault-tools: The user limits vault tools to allowed folders (MODIFIED) | `scope.ts:80`, `:116`–`:126` | entry inside the Kinetic folder opens that part in addition; the other entries alone narrow the rest | `tests/vault-scope.test.cjs:88`, `:102`, `:113` |
| vault-tools: list without config folder and `.trash` | `read-tools.ts:197` | children filtered by the new rule too | `tests/vault-read-tools.test.cjs:160` |
| vault-tools: search inside the scope | `search.ts:103` | candidates filtered by the new rule too | `tests/vault-search.test.cjs:122` |
| vault-tools: refused path logged at warn (MODIFIED) | `context.ts:44` | debug for `kinetic folder` | `tests/vault-read-tools.test.cjs:121` |
| vault-context: picker hides, chip marks not readable (no delta) | `note-picker.ts:96`, `chat-context.ts:102`, `:167`, `main.ts:275` | also re-read when "Kinetic folder" changes | `tests/note-picker.test.cjs:92`, `tests/chat-context.test.cjs:90` |
| plugin-settings: sections in a fixed order (MODIFIED) | `main.ts:87`, `tab-sections.ts` | new section at 240 | `tests/settings-tab-sections.test.cjs:35` |

Task 1.1 adds the missing baseline cases against today's code before anything moves (a root listing and a search with the config folder and `.trash` side by side; the picker leaving out, and a chip marking not readable, a note outside "Allowed folders").

### Evidence: integration (canary for Q1), run during PROPOSE

See "Integration result" at the end of this file.

## Goals / Non-Goals

**Goals:**

- The vault carries its agent instructions as notes in one folder; the agent cannot read or change them unless the user opens that.
- Whole notes only, one budget, and the user sees what the conversation got and what changed since.
- Core decides (which notes, order, budget, scope, marker); adapters only read and watch; the UI only shows.
- A3, A2 and A9 build on the same setting and the same watcher without changing them.

**Non-Goals:**

- Re-reading or restarting an open session when a note changes.
- Any meaning for a note's frontmatter.
- Instructions for editor actions or inline edits.

## Decisions

### Accepted picks (Christoph, 2026-12-09)

All thirteen picks of the BRIEF (`runs/instruction-notes.md`, "Picks") were accepted as recommended: Christoph, 2026-12-09 13:45Z, "Picks ok!" (message `cmsg_01JFeYtwwdns7gBVg3jASaW54kEMUQdGUMkLUxXRbF8RBn`). No pick in the runs file differs from the brief.

- **P1. The folder setting. Accepted.** "Kinetic folder", default `Kinetic`, a new setting with a default (no migration). An entry outside the vault, the root, `.obsidian` or `.trash` is shown with its reason and the default applies. A3, A2 and A9 read the same setting.
- **P2. Hidden from the vault tools (D4). Accepted.** A new scope rule: read, list, search and write refuse paths in the folder; root listings and search results leave it out, unless an "Allowed folders" entry is the folder or inside it (that part only). Empty "Allowed folders" still hides it. The picker and the chips follow (the picker hides the note, the chip marks it not readable, Q8). Root `AGENTS` stays ordinary. The refusal names the folder and how the user opens it.
- **P3. Which notes, in what order. Accepted.** Root `AGENTS`, then every Markdown note in `<Kinetic folder>/instructions/` and subfolders, code-point path order; frontmatter stripped, trimmed, empty skipped; each under a short heading with its link; read through the vault port at every create and resume.
- **P4. Budget. Accepted.** 24,000 characters, a constant; whole notes in order, a misfit left out and the next tried; `AGENTS` too (R1's cut goes); one notice per created or resumed session.
- **P5. What the chat shows. Accepted.** The "Instructions:" row (Q4).
- **P6. "Changed" marker. Accepted.** A debounced watcher adapter, the marker text as in the spec, no re-read, A3 extends the watcher (Q5, Watcher).
- **P7. Settings section. Accepted.** "Kinetic folder" with the setting, the notes, the budget used, "New instructions note".
- **P8. Logging. Accepted.** Log points table below.
- **P9. Libraries. Accepted.** None.
- **P10. ADR and specs. Accepted.** ADR 0042 Proposed; deltas in chat-session, vault-tools, plugin-settings.
- **P11. Size and split. Accepted.** One change; 15 tasks (tasks.md), so no split.
- **P12. Checks. Accepted.** Integration and UI checks as tasks 3.3, 6.1, 6.2.
- **P13. Known gaps. Accepted.** Fixes none; finds listed in proposal.md.

### Q1. What the model gets — accepted by Christoph on 2026-12-09 (gate P)

`organizationText` is one string:

```
The user keeps standing instructions as notes in the vault. Each note below starts with a heading that links to it; follow them in this order. Notes in `Kinetic/` are not available to the vault tools; do not try to read them.

## [[AGENTS]]

<text of AGENTS>

## [[Kinetic/instructions/House rules]]

<text of House rules>
```

- **The heading** is `## ` plus the note's canonical link `[[Folder/Note]]` (ADR 0034: full path from the root, no `.md`), so the model can tell the notes apart and cite them as links the chat renders. `##` and not `#`: the CLI frames `organizationText` under its own heading.
- **The intro line** (one, fixed apart from the folder name) says that the headings are links, that the order is the order to follow, and that the Kinetic folder is closed to the vault tools. The last clause is left out when "Allowed folders" opens part of the folder (the tools then can read that part). No note count and no sizes: they cost tokens and say nothing the headings don't.
- **Budget counting**: the budget counts what reaches Copilot. The intro line counts once, then each note counts its heading line, the blank lines around it and its text (`heading.length + 2 + text.length + 2`). So what reaches the CLI is never over 24,000 UTF-16 code units, and the settings section's budget line shows the same number (so a 1,200-character `AGENTS` alone shows more than 1,200 used). "Exactly at the budget" in the spec means this count.
- With no note at all, no `instructions` key is sent (R1 rule kept).
- Canary: two notes in this format both reach the model, in order (Integration result).

Alternatives: XML-like tags per note (rejected: not how Obsidian users read notes; links are what the chat already renders); no intro (rejected: the model then tries to read `Kinetic/…` links with the vault tools and gets refusals).

### Q2. Where the setting lives — accepted by Christoph on 2026-12-09 (gate P)

A new core folder `src/core/kinetic-folder/` (inside `src/core/`, so the existing core lint block covers it; no new top-level `src/` folder):

- `settings.ts`: `KineticFolderSettings { kineticFolder: string }`, `kineticFolderSection` (`keys: ['kineticFolder']`, `readNonEmptyString(data.kineticFolder, 'Kinetic')`, so a wrong type falls back on its own), `KINETIC_FOLDER_DEFAULT = 'Kinetic'`, `kineticFolderTabSection: TabSectionInfo = { id: 'plugin-settings', heading: 'Kinetic folder', order: 240 }` (between Conversations and Vault tools: the vault tools section talks about it, so it comes first).
- `folder.ts`: `effectiveKineticFolder(raw, ctx: { normalize; configDir }) → { folder: string; invalid?: { value: string; reason: 'empty' | 'vault root' | 'outside the vault' | 'config folder' | '.trash' } }`, reusing the scope's `checkLocation` rules (exported from `scope.ts` for this) so the folder rules and the scope never disagree. `instructionsFolderOf(folder) = `${folder}/instructions``.

Other capabilities read it as `effectiveKineticFolder(settingsStore.get('kineticFolder').kineticFolder, vaultPort).folder`, through one plugin method `kineticFolder()` in `main.ts` passed to whoever needs it (vault tools context, instruction-notes reader, watcher filter, settings section). The `PluginSettings` type gains `kineticFolder: KineticFolderSettings`. No migration: a new key with a default (AGENTS.md, Settings versions). The plugin-settings warn for an invalid value is logged when the value is read at load and on each change (once per distinct invalid value, so the tab redraw does not repeat it).

Alternative: a field in the vault-tools section (rejected: the setting is shared by chat-session, vault-tools and A3/A2/A9, and owned by plugin-settings per the brief).

### Q3. Hiding in listings and search — accepted by Christoph on 2026-12-09 (gate P)

`ScopeContext` gains `kineticFolder: string` (normalized, from `effectiveKineticFolder`). `ScopeRule` gains `'kinetic folder'`. `effectiveFolders` splits the valid entries in two: **Kinetic entries** (the Kinetic folder or a folder inside it) and **the rest**. Kinetic entries only ever open; they never narrow the vault outside the Kinetic folder (Q7). In `checkPath`, after the location rules and the Markdown rule:

- **A path in the Kinetic folder** (the folder or below it, `isWithin`): with no Kinetic entry, refused with rule `kinetic folder`. With Kinetic entries, a path within one of them is in the scope (`full`); a folder that is an ancestor of one (e.g. `Kinetic` itself when `Kinetic/instructions` is allowed) passes through, so a listing of `Kinetic` shows only `instructions/`; any other path is refused by the allowed-folders rule (outside the allowed folders).
- **A path outside the Kinetic folder** is decided by the rest only, as today: no other entry means the whole vault (apart from the config folder, `.trash` and the Kinetic folder); other entries narrow it to themselves, with the usual pass-through for their ancestors; when the rest had entries and all were ignored, nothing outside the Kinetic folder is in the scope. So `Kinetic/instructions` alone keeps `Projects/Plan.md` readable, and `Projects` plus `Kinetic/instructions` still refuses `Archive/Old.md`.
- A rest entry that is an **ancestor** of the Kinetic folder (e.g. `Config` when the folder is `Config/Agent`) does not open it: the Kinetic folder is decided by the first branch.
- The "no folder is available" warning keeps its meaning: it shows when no entry is left at all (Kinetic entries count). When the rest are all ignored next to a Kinetic entry, the "Ignored:" line and the section line (Q6) show, not the warning, whose text ("No folder is available to vault tools") would be untrue. Accepted by Christoph on 2026-12-09 (gate P).

Listings and search need no code of their own: their child and candidate filters already call `checkPath`, so the root listing drops `Kinetic/` and search drops its notes, without a log line (the model did not ask for them). Only a path the model names gets the refusal, logged in `checkScoped` at debug for this rule (warn for the others). The message (a clause, `refusal()` makes it the sentence):

> `Kinetic` holds the user's agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders"

Root `AGENTS` is outside the folder by construction (the folder can't be the root), so it stays ordinary. `effectiveFolders` keeps accepting entries inside the Kinetic folder (that is how the user opens it); the "Vault tools" section shows no warning for them, but one line under the field names them as opening part of the Kinetic folder with the rest of the vault unchanged (text in Q6), so the different behaviour is visible in the field (Q7).

### Q4. The row without an open session — accepted by Christoph on 2026-12-09 (gate P)

The row's model is a core `InstructionsView` value: `{ source: 'session' | 'preview'; notes: { path; size; status: 'used' | 'left-out' | 'unreadable'; changed?: 'changed' | 'added' | 'removed' }[] }`.

- With an open session: the list the session got (kept in the session record, Q5) plus the markers. No read at all.
- Without one (new conversation, a conversation whose session is closed): a preview read with the same reader the session uses (`readInstructionNotes`, which only does `cachedRead`s), at three moments only: when the view opens or switches conversation, when the watcher reports a change in the watched notes (already debounced, Q5), and when "Kinetic folder" changes. Never on a timer or per keystroke. The reader's result is cached by the view until one of these happens. A preview read logs nothing (no warn per left-out note): the warnings belong to sessions.
- The settings section uses the same preview read when it renders.

### Q5. Marker record and the watcher — accepted by Christoph on 2026-12-09 (gate P)

**Port** `src/core/ports/vault-watch.ts`: `VaultWatchPort.watch(filter: (path: string) => boolean, listener: (changes: VaultChange[]) => void): () => void`, `VaultChange = { event: 'create' | 'modify' | 'delete' | 'rename'; path: string; oldPath?: string }`. The filter decides by path (a rename passes when the old or the new path passes).

**Adapter** `src/adapters/obsidian/vault-watcher.ts`: `ObsidianVaultWatcher`, registered once by `main.ts` with `registerEvent` on `create`, `modify`, `delete`, `rename` of `app.vault`; Markdown files only; batches changes per subscriber and flushes after 300 ms of quiet (one `setTimeout` per subscriber, cleared on unload). The existing name-index handler (`main.ts:266`) stays as it is (it needs no debounce).

**Extension point for A3**: a new subscriber, not a change to the watcher. Instruction notes subscribe with `isInstructionPath(path, kineticFolder)` (root `AGENTS` case-insensitively, or within `<folder>/instructions/`); A3 adds its own `watch(isAgentPath, …)` for `<folder>/agents/`. The filter reads the current Kinetic folder on each call, so a changed setting needs no re-subscribe.

**Core record** `src/core/chat-session/instruction-changes.ts`: `InstructionChanges` keeps per open session `{ startedAt; got: Map<path, NoteEntry> ; changes: Map<path, 'changed' | 'added' | 'removed'> }`, created in `register()` from the session's note list and dropped when the session closes. A batch is applied to every open record:

- `modify` of a path in `got` → `changed`; `create` of a path not in `got` → `added`; `delete` of a path in `got` → `removed` (a deleted `added` note is simply dropped).
- `rename old → new`: `old` (if in `got`) → `removed`; `new` (if it passes the filter) → `added`. So the row keeps the old name marked and shows the new name marked, as the spec says; no "renamed" state.
- Any create in the watched notes is `added`, even an empty note: a new session would read it (and skip it while empty).
- Each applied change logs one `chat-session` debug line `Instruction note changed since session start` with `event` and `path`.

The record holds paths and markers only, never text. A new session gets a fresh record, so a new conversation shows no markers.

### Q6. Names — accepted by Christoph on 2026-12-09 (gate P)

| Thing | Name |
| --- | --- |
| Core reader (replaces `instructions-note.ts`) | `src/core/chat-session/instruction-notes.ts`: `readInstructionNotes(vault, kineticFolder, opts: { log?: Log; toolsCanRead: boolean })` → `InstructionNotes { text: string \| null; notes: InstructionNoteEntry[]; used: number }`; `INSTRUCTIONS_BUDGET = 24000`; `instructionsLeftOutNoticeParts(notes)` |
| Notice text | "Left out of this conversation's instructions, over the budget of 24,000 characters: [A] (20,000 characters), [B] (30,000 characters)." (each note a link part) |
| Manager options | `instructions?: () => Promise<InstructionNotes>` (replaces R1's), `onInstructionsLeftOut?(threadId, notes)` (replaces `onInstructionsCut`), `instructionChanges?: InstructionChanges` |
| Log field | "Session created" gains `instructionNotes: [{ path, size, status }]` and keeps `instructions: 'organization-text' \| 'none'`; `instructionsLength` and `instructionsCut` go |
| Scope rule | `'kinetic folder'` (`ScopeRule`), block row "refused: kinetic folder" |
| Core folder | `src/core/kinetic-folder/` (`settings.ts`, `folder.ts`) |
| Port, adapter | `VaultWatchPort` (`src/core/ports/vault-watch.ts`), `ObsidianVaultWatcher` (`src/adapters/obsidian/vault-watcher.ts`) |
| UI | `src/ui/chat/instructions-row.ts` (`InstructionsRow`), `src/ui/settings/kinetic-folder-section.ts` |
| CSS | `kinetic-instructions-row`, `kinetic-instructions-label`, `kinetic-instructions-note`, `kinetic-instructions-note-left-out`, `kinetic-instructions-note-unreadable`, `kinetic-instructions-changed` (ADR 0040) |
| Row label and tooltips | "Instructions:"; left out: "Left out: 30,000 characters, over the budget of 24,000"; unreadable: "Could not be read"; marker: "Changed since this conversation's session started; applies in a new conversation." |
| "Vault tools" section line (Q3, Q7) | "Opens part of the Kinetic folder: `Kinetic/instructions`. The rest of the vault is unchanged." (entries comma-separated) |
| "Allowed folders" description (replaces `ALLOWED_FOLDERS_DESCRIPTION`, Q3, Q7) | "One folder per line. Empty: the whole vault apart from the Kinetic folder. The config folder and .trash are never available. A folder inside the Kinetic folder opens that part, in addition to the rest." |
| Settings texts | Setting "Kinetic folder", description "The folder that holds your agent configuration: instruction notes in its `instructions` folder. The vault tools cannot see it unless "Allowed folders" names it or a folder inside it."; invalid line "<reason>: `Kinetic` applies."; missing folder line "`Kinetic/instructions/` does not exist yet."; budget line "<used> of 24,000 characters used" (`<used>` counted as in Q1, intro line and headings included, with thousands separators); button "New instructions note" |

### Q7. An entry in the Kinetic folder opens that part in addition — accepted by Christoph on 2026-12-09 (gate P)

"Allowed folders" has no entry for "the whole vault": an empty list means the whole vault, and ordinary entries narrow the scope to themselves. An entry that is the Kinetic folder or inside it therefore works differently: it **opens that part in addition and does not narrow the rest of the vault**. The scope outside the Kinetic folder is decided by the other entries only (none: the whole vault apart from the config folder, `.trash` and the Kinetic folder; all of them ignored: nothing outside the Kinetic folder). The rule is in Q3.

Why: the Kinetic folder is the one place closed by default, so naming part of it can only mean "open this"; P2's wording ("unless an Allowed folders entry is the folder or a folder inside it, that part only") already reads this way. The "Vault tools" section names such entries in a line under the field ("opens part of the Kinetic folder; the rest of the vault is unchanged", Q6), so the different behaviour is visible where the user types it. No whole-vault entry (`/`) is added and nothing is deferred: no known gap.

Alternative: entries in the Kinetic folder narrow like any other (PROPOSE's pick, with a known gap). Rejected by Christoph at gate P: a change does not create new known gaps, and the user would have to list every other folder to open one instruction folder.

### Q8. The chip of an open note in the Kinetic folder — accepted by Christoph on 2026-12-09 (after VERIFY-1)

The `@`/`[[` picker offers no note in the Kinetic folder. The active note's chip is not hidden: it follows the vault-context baseline for any note the vault tools cannot read (`readable` false; a small note goes inline, a large one is left out and its chip says so before the send). No vault-context delta and no code change: APPLY-1 built it this way (`tests/chat-context.test.cjs`, "instruction-notes 2.3") and VERIFY-1 saw it in the dev Obsidian (task 6.2(c)).

Why: the user opened the note themself, so sending a small one inline shows the model nothing the user did not choose; the vault tools still cannot read or list it.

Alternative: hide the chip (the earlier wording of the vault-tools scenario and tasks 1.1/2.3). Not chosen: it needs a code change in the chat context for one folder, and the baseline already covers notes outside the scope.

### The budget and the reader in detail

- Notes: `AGENTS` as R1 finds it (exact `AGENTS.md`, else the first case variant in code-point order); then `vault.notes()` filtered to `isWithin(path, '<folder>/instructions')` and `.md`, sorted by code-point order (`<` on strings, not `localeCompare`). A root `AGENTS` inside the folder is impossible (the folder is never the root).
- Each note: `withoutFrontmatter(await readNote(path)).trim()`; empty → `status: 'empty'` (not sent, not in the row; listed in the settings section); a thrown read → `unreadable` with the warn; else its cost is counted, and `used` if it fits in what is left, else `left-out` with the warn. The intro line is counted first.
- Never rejects. Reads run one after another (a handful of `cachedRead`s).
- `size` is the note text's length (code units), the number the user sees; the budget counts the cost (Q1).

### Placement (ADR 0011)

| Part | Where |
| --- | --- |
| Setting, validation | `src/core/kinetic-folder/` (new) |
| Reader, order, budget, text, notice parts | `src/core/chat-session/instruction-notes.ts` (new; `instructions-note.ts` removed) |
| Marker record | `src/core/chat-session/instruction-changes.ts` (new) |
| Session record, notice call, log fields | `src/core/chat-session/session-manager.ts` |
| Scope rule, debug refusal | `src/core/vault-tools/scope.ts`, `context.ts` |
| Watch port | `src/core/ports/vault-watch.ts` (new) |
| Watcher | `src/adapters/obsidian/vault-watcher.ts` (new) |
| Row | `src/ui/chat/instructions-row.ts` (new), `chat-view.ts` |
| Section | `src/ui/settings/kinetic-folder-section.ts` (new), `settings-tab.ts` |
| Wiring | `src/main.ts`, `src/ui/chat/chat-view-host.ts` |

Platform: no OS difference; paths are vault paths (`/`), and Obsidian's vault events are the same on Windows, macOS and Linux.

### ADR

**ADR 0042 "The Kinetic folder holds agent config and is hidden from the vault tools"** ([docs/adr/0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md](../../../docs/adr/0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md)), **accepted by Christoph on 2026-12-09 (gate P)**, with Q7's additive entries in its Decision 3: it constrains A3, A2 and A9 and the vault tools' scope. It extends ADR 0024 (notes reach the CLI as data, never as vault paths).

### Libraries considered

None (P9). The vault port (`readNote`, `notes`, `listFolder`, `withoutFrontmatter` through Obsidian's `getFrontMatterInfo`, `createIfAbsent`) and Obsidian's vault events. `chokidar` and other file watchers rejected: Obsidian's events already cover every change in the vault, also from sync, and a file watcher would see the config folder and non-vault files too.

### Log points (ADR 0015)

| Source | Level | When | What | Redaction | Where |
| --- | --- | --- | --- | --- | --- |
| `chat-session` | debug | every session create and resume (existing "Session created") | `instructions`: `organization-text` / `none`; `instructionNotes`: `[{ path, size, status }]` (used and left out; unreadable with status) | never note text; paths are vault paths of the user's own notes, as other debug lines already log | `session-manager.ts` `register()` |
| `chat-session` | warn | a note left out over the budget, per session read | "Instruction note left out over the budget" `{ note, size, budget: 24000 }` | no text | `instruction-notes.ts` (where the decision is made) |
| `chat-session` | warn | a note that exists but cannot be read | "Instruction note could not be read; the chat starts without it" `{ note }`, error as details | error as details so redaction sees its keys | `instruction-notes.ts` (where the error is translated into "unreadable") |
| `chat-session` | debug | the watcher's change applied to an open session's record | "Instruction note changed since session start" `{ event, path }` | no text | `instruction-changes.ts` |
| `vault-tools` | debug | the Kinetic-folder rule refuses a path the model named | "Path refused (kinetic folder): <tool> <path>" | the path as given, as for every refusal | `context.ts` `checkScoped()` |
| `plugin-settings` | info | "New instructions note" created a note | "Instructions note created" `{ path }` | no text | the section's action in `main.ts` (core helper `newInstructionsNotePath`) |
| `plugin-settings` | warn | an invalid "Kinetic folder" value (load, change; once per distinct value) | "Kinetic folder is invalid; the default applies" `{ value, reason, default: 'Kinetic' }` | the value as typed (a folder name, not a secret) | `main.ts` `kineticFolder()` via core `effectiveKineticFolder` |

Removed: R1's "Instructions note over the cap" warn and the `instructionsLength` / `instructionsCut` fields. A preview read (row without session, settings section) logs nothing at warn. Each point gets a recording-Log test (tasks 2.1, 2.2, 3.1, 3.2, 4.2, 5.2).

## Risks / Trade-offs

- [Every turn carries up to 24,000 characters, three times R1's cap] → the budget, the row and the section show what is used; left-out notes are named. A budget derived from the model's limit is out of scope.
- [A vault whose `AGENTS` is over 24,000 characters loses it entirely, where R1 sent the first 8,000] → the notice and the row name it with its size; called out as BREAKING in proposal.md.
- [The model sees links to notes it cannot read] → the intro line tells it so (Q1).
- [A synced or shared vault's instruction notes steer the agent] → as R1: guidance only; tool approvals, the write review and the tool filter still decide; and now the agent cannot edit the folder unless the user opens it.
- [V11 `writable-folders` also edits `scope.ts`] → whichever merges second rebases on `main` and re-runs the scope tests; the new rule is one function and one `ScopeContext` field.
- [The watcher misses a change made while Obsidian was closed] → the row's markers are for the open session only; a resumed session reads the notes again anyway.

## Migration Plan

No migration: one new setting with a default; no stored format changes. Rollback: revert the change; R1's behaviour returns, and the notes in `Kinetic/` become ordinary notes the vault tools see again.

## Integration result

`tests-integration/vault-instructions.test.cjs`, new subtest "two notes in the instruction-notes format reach the model in order" (raw SDK, the Q1 format built in the test; APPLY switches it to the core function and adds the budget case, task 3.3). Run 2026-12-09, macOS, Copilot CLI 1.0.123, protocol 4, SDK 2.0.6, signed in, model `claude-sonnet-5.5` (`node --test --test-name-pattern=canary tests-integration/vault-instructions.test.cjs`): 5 of 5 pass, 12.2 s.

| Case | Result |
| --- | --- |
| Control: no `instructions` | "Hello! How can I help with your notes today?" (no word) ✔ |
| R1: one instruction, create | "…\n\nZEPHYR123786" ✔ |
| R1: resume with a new word | "…\n\nZEPHYR9A2EFA" ✔ |
| **Two notes in the Q1 format** (intro, `## [[AGENTS]]` asks for a first word, `## [[Kinetic/instructions/House rules]]` for a last word) | "ZEPHYR94D475\n\nHello! How can I help you today?\n\nZEPHYR7CF60C" ✔ both, in order |

The Q1 format holds on CLI 1.0.123: both notes reach the model and are followed. The budget case needs the plugin's reader and comes in APPLY (task 3.3).
