# 0035. The create tool takes a note link and places it as Obsidian does

- Status: Accepted (Christoph, 2026-12-04, gate P of note-link-create: "All as recommended")
- Amends: [0031](0031-note-tools-take-a-path-or-a-note-link.md) point 1, [0034](0034-the-agent-sees-notes-only-as-full-folder-links.md) point 3; settles the open click question in [0033](0033-replies-show-vault-paths-as-note-links.md) Consequences
- Amended by [0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md): a create shows no approval card, so no card names the folder before the write (point 4)
- Date: 2026-12-05
- Capabilities: vault-tools, chat-session; constrains every later tool that creates a note and every surface that shows agent text

## Context

ADR 0031 point 1 lets tools that name an existing note take a path or a link, but keeps `vault_create_note` on paths. Since ADR 0034 the agent reads every note as `[[Folder/Note]]`, so it naturally gives the create tool a link, which is refused with the Markdown wording. Christoph decided (BRIEF (rework) thread, 2026-12-04 19:40Z, picks 9 and 10) that the create tool accepts a link and creates the note as Obsidian does for an unresolved link, using "Default location for new notes", with "Allowed folders" applied.

In the chat, a click on an unresolved link in a reply creates the note (Obsidian's reading view, `openLinkText(linktext, '')`), while the same missing note in reasoning or a todo item only says "Note not found" (ADR 0033 Consequences, left to this change).

## Decision

1. **`vault_create_note` takes a note link or a vault path.** A link is placed as Obsidian's `createNewMarkdownFileFromLinktext(linktext, '')` places it: a link with a folder part at that path from the vault root; a link without a folder in `fileManager.getNewFileParent('')`, the folder a click on the same link in the chat uses. The port exposes only that folder (`VaultPort.newNoteFolder()`); parsing, placing, adding `.md`, the scope check on the final path and the exists checks stay in core (ADR 0011, ADR 0031 point 2).
2. **A create link that already names a file is refused**, as Obsidian would open that file instead of creating one; a note outside the scope is not named (ADR 0031 point 2). A heading or block part is refused; display text is ignored. A clash is refused, never renamed (no " 1" suffix).
3. **The create tool's description shows a full-folder link**, so ADR 0034 point 3's exception for the create tool ends: no tool description shows a `.md` example.
4. **The plugin keeps the resolved path** (ADR 0031 point 4): the card, the undo journal and log lines hold the vault path; the card names the new note's folder before approval.
5. **A missing-note link in agent text creates the note on click** (reply, reasoning, todo items), as reading view does. Links the plugin itself shows for a note it names (cards, undo notices, tool row, chips, labels, a queued message's selection) never create a note (ADR 0032 Consequences, unchanged).

## Alternatives considered

- Let Obsidian create the note (`createNewMarkdownFileFromLinktext` in the adapter) — no scope check or card before the write, and a clash renames instead of refusing.
- Use the active note as source for "Same folder as current file" — the result would depend on what is open and differ from a click in the chat, which has no source note.
- Drop heading and block parts as Obsidian does — silent; the agent may believe the note has a section it never wrote.
- Make reply links say "Note not found" too — breaks the rule that links in the chat behave as in Obsidian.

## Consequences

- A later tool that creates a note reuses `placeNewNote()` and `VaultPort.newNoteFolder()`.
- Where a new note goes depends on the user's Obsidian setting; the result's full-folder link and the card tell the agent and the user.
- A create of `[[Ideas]]` beside an existing `Projects/Ideas.md` is refused; the agent gives a folder to make a second note of that name.
- ADR 0031, 0033 and 0034 carry "Amended by 0035" lines.
