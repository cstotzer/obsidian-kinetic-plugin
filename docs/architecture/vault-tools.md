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

Scope and the Kinetic folder:

- the Kinetic folder, [ADR 0042](../adr/0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md):
  - `scope.ts` refuses every path inside the Kinetic folder with the rule `kinetic folder` and leaves it out of listings, search and the `[[` picker (that picker and the open-note chip keep the global read scope; a linked note is read by a tool, inside the selected agent's folders), while the context chip of an open note there treats it as not readable, as for a note outside "Allowed folders" (small: inline; large: left out), unless an "Allowed folders" entry is the folder or inside it
  - such entries open that part in addition and never narrow the rest of the vault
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
    - `vault_create_note`, `vault_edit_note`, `vault_append_note`, their rules with write access: no card shows for a write
    - an edit and an append run `VaultPort.transform` on the note's current text inside the note's queue, a create runs `createIfAbsent` there, and each applied write is recorded in the journal
    - no approval card, [ADR 0037](../adr/0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md)
  - `journal.ts` (`UndoJournal`, now a record: the last 100 applied writes in memory, by tool call id; `changed` events and `onRecorded`, through which the review set learns of a write)
  - `review.ts`:
    - turn-review, [ADR 0036](../adr/0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md): `ReviewSet`, one open review per note and conversation, spanning turns
    - its parts keyed by turn, and a reply is the parts of one turn across a conversation's reviews (change-sets, [ADR 0049](../adr/0049-a-replys-note-changes-are-accepted-and-declined-as-one-change-set.md)): `groups`, `acceptReply`, `declineReply` and a `turn` option on `accept`/`decline`
    - declining an earlier reply keeps later replies' text and rebases their stored parts
    - `editedNotes` finds the notes the user changed where the declined parts changed them, by replaying the agent's own text, and `overwrite` takes those lines back
    - `bind(toolCallId, conversationId, turn)`, `add`, `accept`/`acceptAll`
    - `decline`/`declineAll` (an edited note is reverted part by part, newest first, inside one `VaultPort.transform`, so the user's edits stay; a created note goes to the trash only while the user did not edit it; with "Overwrite my edits" the agent's changes go back also over the user's lines, and an edited created note goes to the trash too; independent of the scope and of "Agents can change notes")
    - `renamed`/`deleted` from the vault events
    - `firstChange`, `subscribe`, and `openCount`, which it writes to the `ReviewCountStore` when it changes
  - `three-way.ts` (pure, on `node-diff3`: `revertWrite` by line with the F1 split of a conflict region, `changeCount`, `firstChangeLine`)
  - `highlights.ts`:
    - change-highlights: `highlightLines`, pure and part by part on `three-way.ts`'s helpers: the lines of the note as it is now that the agent added or changed, and the lines above which it removed lines
    - `ReviewSet.highlightsOf(path, current)` merges every conversation's open review of a note, skips created notes and never throws
  - `review-notices.ts` (every review notice as `NoticePart[]`, which the UI shows as links)
  - `declined-notes.ts` (`DeclinedNotes`: a decline's line for the review's conversation, taken once with the next message as the turn's prompt context, or put back; `declinedNotesText`, the marked block the agent gets, naming a note by its link)
  - `note-ref.ts`:
    - note-link-tools, ADR 0031: where a link becomes a path.
    - `parseNoteArg` tells a path from a link and splits `[[Note#Heading|text]]`
    - `resolveNoteArg` asks the port for Obsidian's pick, runs the scope check on the note it resolved to (a refusal never names that note's path, only same-named notes inside the scope) and logs the link by its note part
    - `ambiguityClause`, the other notes as links
    - `placeNewNote` (note-link-create, ADR 0035) turns a create's `path` argument into the path to check: a wrapped link, or text that does not end in `.md` and no location rule refuses, is a link
    - display text is dropped, a heading or block is refused, a link that already resolves to a file is refused (a note in scope with its full-folder link, a note outside the scope without it, another file by the Markdown rule)
    - a link with a `/` goes to that path from the root (`link folder`), one without to `port.newNoteFolder()` (`new-note location`), a path stays as written (`path`).
    - Pure: no log line, no scope check of the final path.
    - `checkCreate` runs it, then the scope on the final path (with the hint where new notes go when "Allowed folders" refuses a link without a folder), then exists, case and parent folders
    - `CreateCheck.placement` goes into the info line "placed by …"
  - `scope.ts`:
    - `checkPath`, the one scope check of every vault tool
    - `effectiveFolders` for "Allowed folders" with the ignored entries
    - pass-through folders
    - writable-folders, [ADR 0045](../adr/0045-writes-have-their-own-folder-scope-inside-the-read-scope.md):
      - the write scope next to it
      - `effectiveWritableFolders` (each "Writable folders" entry through the allowed-entry rules, then `checkPath` must open it fully, else it is ignored as "outside the allowed folders", never clipped; `WritableFolders { folders, ignored, hadEntries }`, `folders` null without entries and `[]` when every entry is ignored)
      - `checkWritable` (rule `writable`), which the write tools call after the read scope through `context.ts`'s `writableOf` and `checkWritableScoped`, which logs the refusal at warn and, for a create from a link without a folder, adds the hint with a link in the first writable folder
    - agent-scopes, [ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md):
      - a selected agent's folders narrow both scopes and never widen them, `effectiveAgentFolders` reads each `kinetic-read`/`kinetic-write` entry like a global one and ignores an entry outside the global scope, and `checkPath`/`checkWritable` refuse outside the rest with the rules `agent read`/`agent write`
  - `read-tools.ts` (`vault_read_note`, which takes a path or a link and reads only the section of a `[[Note#Heading]]`, and `vault_list_folder`; notes in results, listings and headers as their full-folder link from `noteLink()`, never a path)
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
  - `settings.ts` (data section `vaultTools`: `vaultWriteToolsEnabled`, `vaultToolsFolders`, `vaultWritableFolders`; tab section "Vault tools", 250).
- No vault text or query text is logged.
- **Moves:** `vault_move_note` (`write-tools.ts`, `checkMove` in `plan.ts`, `placeMovedNote` in `note-ref.ts`) runs in the write queue under both places' keys (`NoteWriteQueue.run` takes one path or several, joined in one step)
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
- **Moves (vault-move-note):** `moveNote(from, to, { onMoved, reviewed })` renames a note through Obsidian's own rename so links are updated as the user has configured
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
