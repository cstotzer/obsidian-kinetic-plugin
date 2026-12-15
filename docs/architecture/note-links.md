# Note links

How notes are named, linked and picked, in the chat and towards the agent. Several capabilities share this code. Overview, layers and ports: [architecture.md](../architecture.md).

## Source files

### `src/core/notes/note-identity.ts`

- note-link-display ([ADR 0032](../adr/0032-a-note-has-one-canonical-link-and-is-shown-by-its-shortest-unique-label.md)), pure:
  - `NoteIdentity` (`link`, the canonical link, and `label`, what the user reads)
  - `isNotePath()`
  - `noteLink(path, subpath?)` (note-link-guidance, [ADR 0034](../adr/0034-the-agent-sees-notes-only-as-full-folder-links.md): the link the agent reads, shared with `identity()`; a path a wikilink cannot carry stays its vault path, in backticks)
  - `NoteNameIndex`:
    - `identity()`
    - `has()`
    - `notes()` (every note's real-case path with `.md`, as of the last rebuild: the list the note picker offers)
    - `pathsIgnoringCase()` (the real-case paths of the notes that match a path without regard to case, from a second map `realPathsByLower` that `build()` fills next to the others)
    - `invalidate()`: a map from the lower-cased file name to the notes with that name, built lazily from a list source, one debug line `Note name index rebuilt` per rebuild.

### `src/core/notes/note-picker.ts`

- note-link-input (design.md Decisions 1 to 4, 6, 7), pure:
  - `linkQueryAt(line, caret)` (the open `[[` link around the caret: the replaced range, the note text and the heading query after `#`; null after `|`, for a block link or a single `[`)
  - `NotePicker` over `NotePickerDeps` (functions only: the shared index's `notes()` and `identity()`, `inScope` (the vault tools' scope), `pathsIgnoringCase`, `resolveLink`, `headingsOf`, `VaultPort.prepareFuzzy`, the `chat-session` log).
- `notes(query)` ranks the in-scope notes whose path a link can carry in two tiers, notes whose name matches, then notes that match only through their folder:
  - in the name tier the names starting with the query come first in case-insensitive dictionary order, a name that is a prefix of another before it, then the other name matches by score of the name
  - the folder tier by score of the path
  - ties: shorter path, then path
  - at most 20, by path for an empty query
  - from a cache built once and again after `invalidate()` (a failing build gives `[]` and one warn until then)
- `headings(noteText, query)` resolves the note as the tools do (an exact path first, else Obsidian's pick), keeps the note in scope and lists its headings (at most 50)
- `insertText(option)` is `[[link|label]]` (ADR 0032).
- note-link-hash-accept (Decisions 3 and 5):
  - `hashAcceptAt(line, caret)` says whether a typed `#` accepts a note (the caret ends the target of an open link in note mode, not blank, only `]]` or `|` after it) and which range it replaces
  - `hashText(option)` is `[[link#`
  - `hashChoice(note, shown)` is the shown row when built for the same note text, else the first ranked note, else null.
- The heading rule "exact path, then Obsidian's pick" holds unchanged when no list is shown (the picker closed, no results, `[[#`).
- No matching logic lives in the UI.

### `src/ui/chat/note-links.ts`, `src/ui/chat/note-notice.ts`

- `noteIdentityLinkEl(identity, path, exists)` is the one element for a note the plugin shows:
  - `a.internal-link` with the label as text, the canonical link in `data-href`, the vault path with `.md` in `data-note-path` (the no-create mark), `is-unresolved` when the note does not exist
  - `contextNoteLinkEl()` builds it for chips, labels and the queued selection (without a resolver, with the note's own name).
- `noteLookupOf(resolver)` makes the converter's `NoteLookup` from the chat's resolver (`notePath` = `notePathOf`, `resolveLink` = `resolveNote` for notes only, `identity`)
- `appendPlainWithNoteLinks(el, text, ctx, id)` shows plain text (reasoning, todo items) with the vault paths of notes as the same element (a missing note unresolved; without a resolver, or when converting fails with one warn, the text as is).
- `showNoteNotice(parts, deps)` shows a review notice (`NoticePart[]` from core's `review-notices.ts`) with each note as such a link, with its own click listener (a notice is outside the chat view): it checks at click time and never creates a note.
- A tool row shows a path to a note that does not exist yet as the unresolved link (`missingNote`, from the row's own path argument); a create given a link whose note does not exist shows its note part as text, and links once the note exists.
- No approval card names a note (plugin tools open no card, ADR 0037); `readSavedItems` drops the removed note field of conversations saved earlier.
- The tool row's summary and the chips, restore chip, labels and queued selection use the same element.

### `src/ui/chat/note-actions.ts`

- `NoteActions`: note links (note-links).
- It builds the `NoteResolver` for `RenderContext.notes`:
  - `resolveNote` through the metadata cache, `vaultPathOf` through the vault's files, both from the vault root
  - `noteIdentity` and `noteExists` through the name index
  - `noteInScope` from the host's vault tools scope
  - `notePathOf` gives the note a written path names for the converter of replies (relative or absolute inside the vault folder, with or without `.md`: the exact note, else the one note that matches without case, two or more `null`, none the first `.md` candidate with `exists: false`, outside the vault `null`)
  - `missingNote` gives the `.md` vault path a path argument names that does not exist, with whether the vault tools' scope allows it, `null` without the vault tools service
- It has one click and hover handler on the messages: `linkOf` finds an `a.internal-link` (a link inside an embed wins) or an `.internal-embed[src]`
- `open` opens it with `openLinkText(linktext, '', Keymap.isModEvent(event))`, so a missing note is created as in reading view, and Cmd/Ctrl or a middle click opens a new tab
- a link with `data-note-path` opens only the note at that vault path (with the `#heading` of its `data-href`), checked at click time, else a "Note not found: <label>" notice and nothing is created, except a missing note in agent text (reasoning, todo items), marked `data-note-create` by `appendPlainWithNoteLinks` alone ([ADR 0035](../adr/0035-the-create-tool-takes-a-note-link-and-places-it-as-obsidian-does.md)), which goes to `openLinkText(<path without .md>, '', newTab)` and creates the note where a reply's link would
- a tool-row path to a file that is not a note (`data-tool-path`) opens only an existing file, else a "File not found" notice
- `preview` triggers `hover-link` with source path `''`
- `insert` writes a reply into the document.
- Links resolve from the vault root, never from the active note.

### `src/core/chat/note-links.ts`

- Note links in plain text and tool paths (note-links), pure:
  - `findWikilinks()` splits the user's text into text, wikilink/embed (`linktext`, Obsidian's display text) and code-span segments
  - `vaultPathCandidates()` lists the vault paths a tool path may name (vault-relative, or absolute inside the vault folder; Windows without case)
  - `isExternalHref()`
  - `NoteLinkKind`
  - for the chat input (note-link-input-pills):
    - `inputNoteLinks(text, cuts)` lists the complete non-embed wikilinks with their offsets and labels (a link with a cut, a caret or selection end, strictly inside is left out: it is still being typed) and `inputLabel(linktext, alias)` gives what one reads (the alias, else the note's name without folder and `.md`, plus ` > Heading`).
- Nothing resolves here.

### `src/core/chat/note-paths.ts`

- note-link-replies ([ADR 0033](../adr/0033-replies-show-vault-paths-as-note-links.md)), pure:
  - `linkNotePaths(markdown, lookup, { open })` rewrites a reply's Markdown by the ADR's rule (a prose `.md` path by the longest start that names a note; the bar of a label escaped in a table row)
  - `notePathSegments(text, lookup)` is the same scan for plain text (text and note segments).
- A block pass leaves fenced code (the fence rule of `core/chat/transcript/markdown-blocks.ts`), `$$` math, HTML blocks and indented code whole; an inline pass masks other Markdown links and images, autolinks and tags, inline math, URLs, a `[[` or (in an open block) a backtick run that is not closed.
- `NoteLookup` (`notePath`, `resolveLink`, `identity`) is the core port the UI implements; `open: true` leaves what may still grow at the very end of a streaming block.
- Callers: `TextView` through `MarkdownStream`'s `prepare` hook (each closed block once, the open block with `open`, the final text), `ReasoningView` and `TodoList` through `appendPlainWithNoteLinks`, `MessageView` for Copy and Insert at click time and for the debug line `Reply note paths shown as links` (counts only).

### `src/adapters/sdk/prompt-hook.ts`

- `createPromptContextHook({ reminder, perTurn }, log)` (note-link-guidance, [ADR 0034](../adr/0034-the-agent-sees-notes-only-as-full-folder-links.md); turn-review): the `onUserPromptSubmitted` handler of a chat session.
- It gets the reminder from `SessionOptions.linkReminder` (`CHAT_NOTE_LINKS_REMINDER`, one fixed line) and the per-turn block (the declined notes, [ADR 0036](../adr/0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md)) from `SessionOptions.promptContext`; `ChatSessionManager` passes both on every chat create and resume, never for an editor action.
- A root prompt (no `agentId`) gets `{ additionalContext }`: the link reminder, then the per-turn block; never `modifiedPrompt` or `decision`.
- It logs the debug line `Prompt context added` with the session id, whether there was a reminder, and the block's length.
- A sub-agent's prompt gets nothing and does not take the per-turn block; with neither part there is no context and no log line.
- Anything that throws ends in the warn line `Prompt context not added` and no context, never in a failed turn.
- `session.ts` drops the CLI's `hook.start` / `hook.end` events for it like those of the pre-tool hook, so the context reaches no transcript, no saved conversation and no prompt recall.
