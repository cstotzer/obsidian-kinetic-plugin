# Vault tools

The plugin's own tools on notes, and the review of what agents wrote. What it does: [spec](../../openspec/specs/vault-tools/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## How the tools reach a session

- **Plugin tools** ([ADR 0022](../adr/0022-plugin-tools-and-writes-against-an-approved-plan.md)):
  - the plugin's own tools are core `PluginTool`s, passed per session in `SessionOptions.tools`.
  - `ChatSessionManager` asks its `tools` provider (`plugin.vaultTools.tools(agent)`: the read tools always, the write tools while "Agents can change notes" is on, bound to the selected agent's folders when it names any) for each new chat session
  - the SDK adapter maps them to `tools.definitions` (`adapters/sdk/plugin-tools.ts`: `skipPermission` and `idempotent` for read tools, `defer: 'never'`, results never spill to a file) for chat sessions only.
  - Handlers never throw: they return a failure result, and the adapter's guard turns an exception into one ("failed inside the plugin") with an error line from `vault-tools`.
  - Each tool registers a rule in `plugin.toolRules` at load.
  - Plugin tools' arguments and output are left out of `chat-session`'s debug lines.

## Source files

### `src/core/vault-tools/`

Remote content in notes the agent writes ([ADR 0052](../adr/0052-agent-writes-add-nothing-remote-to-a-note.md)):

- `certain-code.ts`: which characters are certainly code (fences, one-line inline code); everything after a doubtful place is uncertain
- `remote-scan.ts`: finds the pieces that could load (images, embeds of bases, HTML, formulas, live blocks) by key, without a parser
- `remote-content.ts`: `withoutNewRemoteContent(before, after, kept)` replaces every new piece by its harmless form and scans again until nothing is new; `safeInsertion` does the same for one range of an editor
- `insertion.ts`: `planInsertion`, the plan an editor action, inline edit or Insert follows (one change, a notice, or a refusal)
- create, edit and append (`write-tools.ts`) and Decline (`review.ts`, `declineEdited`) pass their text through the step inside the function given to `transform`, so a throw writes nothing

Scope and the Kinetic folder:

- the Kinetic folder, [ADR 0042](../adr/0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md):
  - `scope.ts` applies the folder's rule (`kinetic folder`) to paths, listings, search and the `[[` picker
  - the `[[` picker keeps the global read scope, also while an agent with folders is selected
  - the context chip of an open note there treats it as not readable, as for a note outside "Allowed folders" (small: inline; large: left out)
  - `EffectiveFolders` is `{ folders, kinetic, ignored, hadEntries, hadOthers }`
  - `VaultTools.opensKineticFolder()`

Modules:

- vault-tools, reads and writes ([ADR 0022](../adr/0022-plugin-tools-and-writes-against-an-approved-plan.md)):
  - `plan.ts` (`checkEdit`, `checkCreate`, `checkAppend`: the arguments, the note's place and scope, or a refusal, with no read of the note; `replaceOnce`, the pure find-once-and-replace of an edit with the Windows line-ending fallback; the edit and append refusals)
  - `append.ts`:
    - vault-append-note: `headingsIn`, the headings of a note's text as Obsidian's cache reads them, and `appendAt`, which adds text at the end of the note or after the last non-blank line of the section a link's heading names, subsections included
    - the append reads them from the note's current text inside the write queue, while `vault_read_note` keeps the metadata cache
  - `note-name.ts` (note-name-check: the name rules of a new note and of the folders it makes, the same on every OS, with the refusal's text and suggested link; `checkCreate` runs them, `placeNewNote` for a `\` or an empty `#` in a link; any later tool that names a new note, such as rename or move, uses it)
  - `note-queue.ts` (`NoteWriteQueue`: the plugin's writes to one note, one after another, by lowercased path; one per plugin, owned by `VaultTools`)
  - `write-tools.ts`:
    - `vault_create_note`, `vault_edit_note`, `vault_append_note` and their rules with write access ([ADR 0037](../adr/0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md))
    - an edit and an append run `VaultPort.transform` inside the note's queue, a create runs `createIfAbsent` there, and each applied write is recorded in the journal
  - `journal.ts` (`UndoJournal`, now a record: the last 100 applied writes in memory, by tool call id; `changed` events and `onRecorded`, through which the review set learns of a write)
  - `review.ts`:
    - turn-review ([ADR 0036](../adr/0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md)) and change-sets ([ADR 0049](../adr/0049-a-replys-note-changes-are-accepted-and-declined-as-one-change-set.md)): `ReviewSet`, one open review per note and conversation, its parts keyed by turn
    - per reply: `groups`, `acceptReply`, `declineReply` and a `turn` option on `accept`/`decline`
    - `editedNotes` finds the notes the user edited by replaying the agent's own text, and `overwrite` takes those lines back
    - `bind(toolCallId, conversationId, turn)`, `add`, `accept`/`acceptAll`
    - `decline`/`declineAll` (a note's parts go back inside one `VaultPort.transform`)
    - `renamed`/`deleted` from the vault events
    - `firstChange`, `subscribe`, and `openCount`, which it writes to the `ReviewCountStore` when it changes
  - `three-way.ts` (pure, on `node-diff3`: `revertWrite` by line with the F1 split of a conflict region, `changeCount`, `firstChangeLine`)
  - `highlights.ts`:
    - change-highlights: `highlightLines`, pure and part by part on `three-way.ts`'s helpers: the lines of the note as it is now that the agent added or changed, and the lines above which it removed lines
    - `ReviewSet.highlightsOf(path, current)` merges every conversation's open review of a note, skips created notes and never throws
  - `review-notices.ts` (every review notice as `NoticePart[]`, which the UI shows as links)
  - `declined-notes.ts` (`DeclinedNotes`: a decline's line for the review's conversation, taken once with the next message as the turn's prompt context, or put back; `declinedNotesText`, the marked block the agent gets, naming a note by its link)
  - `note-ref.ts`:
    - note-link-tools, [ADR 0031](../adr/0031-note-tools-take-a-path-or-a-note-link.md): where a link becomes a path.
    - `parseNoteArg` tells a path from a link and splits `[[Note#Heading|text]]`
    - `resolveNoteArg` asks the port for Obsidian's pick and runs the scope check on the note it resolved to
    - `ambiguityClause`, the other notes as links
    - `placeNewNote` (note-link-create, [ADR 0035](../adr/0035-the-create-tool-takes-a-note-link-and-places-it-as-obsidian-does.md)) turns a create's `path` argument into the path to check, placed by `link folder`, `new-note location` (`port.newNoteFolder()`) or `path`; a link that already names a file that is not a note is refused by the Markdown rule
    - Pure: no log line, no scope check of the final path.
    - `checkCreate` runs it, then the scope on the final path (with the hint where new notes go when "Allowed folders" refuses a link without a folder), then exists, case and parent folders
    - `CreateCheck.placement` goes into the info line "placed by …"
  - `scope.ts`:
    - `checkPath`, the one scope check of every vault tool
    - `effectiveFolders` for "Allowed folders" with the ignored entries
    - pass-through folders
    - writable-folders, [ADR 0045](../adr/0045-writes-have-their-own-folder-scope-inside-the-read-scope.md):
      - the write scope next to it
      - `effectiveWritableFolders` returns `WritableFolders { folders, ignored, hadEntries }`, `folders` null without entries and `[]` when every entry is ignored; an entry `checkPath` does not open fully is ignored as "outside the allowed folders"
      - `checkWritable` (rule `writable`), which the write tools call after the read scope through `context.ts`'s `writableOf` and `checkWritableScoped`, which logs the refusal at warn and, for a create from a link without a folder, adds the hint with a link in the first writable folder
    - agent-scopes, [ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md):
      - `effectiveAgentFolders` reads each `kinetic-read`/`kinetic-write` entry like a global one, and `checkPath`/`checkWritable` refuse with the rules `agent read`/`agent write`
  - `read-tools.ts` (`vault_read_note`, which takes a path or a link and reads only the section of a `[[Note#Heading]]`, and `vault_list_folder`; notes in results, listings and headers through `noteLink()`, [ADR 0034](../adr/0034-the-agent-sees-notes-only-as-full-folder-links.md))
  - `search.ts` (`vault_search_notes`: after the argument and folder checks, a search with a text runs by meaning while the semantic index is ready, else on the port's simple search with a line saying why when Latent is installed; 3 s time limit; lines as `[[Folder/Note]]`)
  - `semantic-search.ts`:
    - semantic-tools, the `SemanticIndex` port's first consumer: `chooseSearch` picks the search from `status()`
    - `searchFilter` turns the session's read scope, the folder and the tag into a Latent `where`, leaving the scope part out above 60 filters
    - `searchByMeaning` waits with `settle` for the notes agents wrote in the last minutes (`UndoJournal.recentPaths`), searches, retries once without the cutoff, and names each hit that passes `checkPath` by its full-folder link from `noteLink`, without path or score
    - a failed search answers a fallback
  - `related.ts`:
    - semantic-related-tools: `vault_related_notes`, the notes or sections `related` finds close to a note, a section (sent as its text) or a passage
    - a note target is resolved and scope-checked as `vault_read_note` does before Latent is asked, a note Latent has not indexed is asked again as its text, the target note's own hits are dropped, and while Latent cannot run the call one line says why and points to the search
  - `semantic-results.ts` (what both Latent tools share: the scope as a `where`, `hitLine` with its `checkPath`, the `settle` wait, the retry without the cutoff, the head, `partial` and unsettled lines)
  - `scope-argument.ts` (the `scope` parameter, its refusals and `resolveScope`, which asks `scopes()`; the reason a scope was not applied)
  - `search-scopes.ts`:
    - agent-search-scopes: `pickScope` and `checkScope`, the pure rules of the agent's search scopes: the default, the choice, the refusals
    - `scope-argument.ts` asks `scopes()` once per scoped call with a query or a target, and the search falls back to the text search with a line saying why the scope was not applied, while the related tool looks nothing up
  - `search-name.ts` (the tool's name, which both need)
  - `results.ts` (failure texts, every note named by its link; `refused()` builds every refusal: `refused: true`, a reason "refused: <reason>", and text that `refusal()` starts with "Not a user decision: the plugin refused this call because")
  - `context.ts` (what each tool works with: port, `vault-tools` log, live settings, clock)
  - `notes-explorer.ts` (`NOTES_EXPLORER` and `NOTES_EXPLORER_WITH_RELATED`, the Notes Explorer sub-agent: the three read-only vault tools, and `vault_related_notes` when the session has it, a prompt that ends with the chat's note-link guidance; ADR 0024)
  - `service.ts`:
    - `VaultTools`: `tools(agent?)`, the read tools always and the write tools while note changes are on, a set of its own with the agent in its context when the agent names folders or search scopes
    - `agents()`, always the Notes Explorer
    - both offer the related-notes tool only while `latentInstalled()` is true at the time a session is created or resumed (Latent's status is available, or failed), and a session keeps the tools it was created with
    - `registerRules()`
    - `writesEnabled`
    - the one `NoteWriteQueue`
    - `journal`
    - `reviews`, the `ReviewSet` fed by the journal's `onRecorded`
    - `declinedNotes`, with `conversationExists` from `main.ts`
  - `settings.ts` (data section `vaultTools`: `vaultWriteToolsEnabled`, `vaultToolsFolders`, `vaultWritableFolders`; tab section "Vault tools").
- No vault text or query text is logged.
- **Moves** ([ADR 0050](../adr/0050-agent-moves-go-through-obsidians-rename-and-are-reviewed-like-writes.md)): `vault_move_note` (`write-tools.ts`, `checkMove` in `plan.ts`, `placeMovedNote` in `note-ref.ts`) runs in the write queue under both places' keys (`NoteWriteQueue.run` takes one path or several, joined in one step)
- `UndoEntry` is `text` or `move` (`journal.ts`), and a `Review` keeps `parts` (text) and `moves`, closing when both are empty.
- `moves.ts` (`planMoveBack`) decides how declined moves become one rename back
- `link-rewrites.ts` finds links outside code, tells a links-only rewrite from any other change and replaces links in a text, and `ReviewSet.relink` puts the links Obsidian rewrote into the stored texts of every review of the note so they do not count as the user's edits.

### `src/core/ports/vault.ts`

- `VaultPort` (vault-tools):
  - config folder
  - `normalize` (Obsidian's `normalizePath`)
  - `stat`, `readNote`, `withoutFrontmatter` (Obsidian's `getFrontMatterInfo`), `listFolder`, `notes`, `tagsOf`
  - `prepareSearch`, `prepareFuzzy` (Obsidian's `prepareFuzzySearch`, for the note picker)
  - the links ([ADR 0031](../adr/0031-note-tools-take-a-path-or-a-note-link.md)): `resolveLink` (Obsidian's pick for a link path from the vault root, plus every Markdown note the name fits), `headingSection` (a heading's first and last line) and `headingsOf`
  - the only writes: `readFresh`, `createIfAbsent`, `findIgnoringCase`, `transform` (read and write in one `vault.process`: an agent's edit and a decline), and `trashIfUnchanged` for declining a created note.
- `newNoteFolder()` ([ADR 0035](../adr/0035-the-create-tool-takes-a-note-link-and-places-it-as-obsidian-does.md)) is the folder Obsidian creates a note in for a link without a folder followed from no note (`''` for the root), read on each call.
- No Obsidian types.
- **Moves (vault-move-note):** `moveNote(from, to, { onMoved, reviewed })` renames a note through Obsidian's own rename ([ADR 0050](../adr/0050-agent-moves-go-through-obsidians-rename-and-are-reviewed-like-writes.md))
- it returns `moved` with the link state (`none`, `intact`, `updated`, `kept`, `unknown`), the notes in which Obsidian changed only links (`rewritten`) and a count of unclear ones, or `missing` / `exists`.

### `src/adapters/obsidian/vault.ts`

- `ObsidianVault`, the `VaultPort` on `app.vault`, `app.metadataCache` (`getFirstLinkpathDest(linkpath, '')`, `fileToLinktext(file, '', true)`, `resolveSubpath` and the cached headings for the link methods), `normalizePath`, `prepareSimpleSearch` and `getAllTags`
- writes through `vault.process` (`transform`), `vault.create` and `vault.createFolder`
- `newNoteFolder()` is `fileManager.getNewFileParent('')`
- `trashIfUnchanged` reads the note and moves it with `fileManager.trashFile` (Obsidian's "Deleted files" setting)
- `plugin.vaultPort` in `main.ts` (created lazily), behind `plugin.vaultTools`.
- **Moves:** `moveNote` chains moves, creates missing folders, snapshots the links of the note's referrers and of the reviewed notes before the rename, takes the new place from the vault's `rename` event (`onMoved`) because `renameFile` waits for Obsidian's "update links" dialog and can resolve before the note has moved, then compares the reviewed notes with `linkChanges`.

### `src/adapters/sdk/plugin-tools.ts`

- `toSdkTool()`: a core `PluginTool` as an SDK tool definition, with the handler guard
- `toSdkResult()`
- `EndingsSink`, one per session, created next to its broker in `copilot-runtime.ts`: a plugin tool's failure reports its ending there (`refused: true` → *refused*, else *failed*) before the result returns, and `SdkSession` maps it, like the broker's `ended`, to a `tool-ending` turn event (dropped without a tool call id).
