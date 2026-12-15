# Proposal: vault-move-note

## Why

A chat agent can read, list, search, create, edit and append to notes, but not rename or move one. Its only way around is a copy that leaves the original behind, which breaks every link to the note and leaves a duplicate. Tidying a vault, filing inbox notes and renaming wiki pages are ordinary requests, and Obsidian already does the hard part: its own rename moves the file and updates the links to it (Kinetic V1, issue kinetic-changes #9).

## What Changes

- A new write tool **`vault_move_note`** (`path`, `new_path`) renames a note or moves it to another folder through Obsidian's own rename. A link with a folder moves the note there, a link without a folder renames it in its folder, and a vault path is taken from the vault root. Missing folders are created.
- **Checked at both places** like the other write tools: "Agents can change notes", then the read scope and the write scope for the note's place and for its new place, with the selected agent's folders. Nothing is ever overwritten, and a new name follows the rules a created note's name follows.
- **Links are Obsidian's job.** With "Automatically update internal links" on, it updates them silently. With it off (Obsidian's default) its own dialog asks, and the call waits for the answer. The agent is told whether links were updated, still work, or still use the old name.
- **Reviewed afterwards, no card.** A move joins the note's review and shows as "moved from …" under Changed notes, in its reply's group. Accept keeps it. Decline moves the note back, per note, per reply and for all, and never overwrites a note that took the old place. The agent hears of a declined move with the next message.
- **Links Obsidian updates do not count as the user's edits.** In a note with an open review, a link updated for an agent's move or its Decline becomes part of the review's texts, so Decline does not ask about it and keeps the updated link.
- Offered wherever the other write tools are: chat sessions while note changes are on, sub-agents, the known tools, the system message, and agent notes that list `edit`. The Notes Explorer stays read-only. `vault_create_note`'s description points to it.

Out of scope: moving or renaming folders; deleting notes; attachments and other files; frontmatter (`vault-note-properties`, issue #8); showing the links Obsidian rewrites in other notes as changes; reviews that survive a restart.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: ADDED the move tool, its refusals, its checks at both places, what happens to links, that updated links are not the user's edits, the order of writes, the move in the review, its Decline (alone, with a later reply's move, in a reply with other notes), its description and its logging. MODIFIED the requirements that list the write tools or say what a write logs, what its row shows, what the agent hears after a decline, or what counts as the user's edit ("Decline asks before it overwrites the user's edits").
- `chat-controls`: MODIFIED the Changed notes requirements: a moved note's row, the dialogs of a reply's and of all declines, Decline of a moved note, and where a moved note opens.
- `custom-agents`: MODIFIED "Copilot tool names map to tools the chat can run": `edit` includes the move tool.
- `chat-session`: MODIFIED "A new chat session's system message is logged by its kind, not its text": the tool count and the tools removed from an agent with `edit`.

`tool-permissions` names no plugin tool one by one; "Plugin write tools run without a card" and "Tools the plugin does not know are denied" cover the new tool, and tests show both.

Settings (`plugin-settings`): none added or changed; the descriptions of "Agents can change notes" and "Writable folders" name moves too. Log output (`diagnostics-logging`): no new source; new `vault-tools` lines (design.md, Log points).

ADR: [0050](../../../docs/adr/0050-agent-moves-go-through-obsidians-rename-and-are-reviewed-like-writes.md), **Accepted** (2026-12-15).

## Known gaps

- Partly fixed: "The agent cannot delete, rename or move notes, and has no tools for frontmatter or attachments" (vault-tools, open since 2026-12-01). After this change: renaming and moving notes works; deleting, folders, frontmatter and attachments stay open.
- Found (docs only): `docs/adr/README.md` lists ADR 0049 as Proposed, although the ADR says Accepted. Corrected with the index row of ADR 0050.

## Impact

- Code: `src/core/vault-tools/` (`write-tools.ts`, `plan.ts`, `note-ref.ts`, `note-name.ts`, `note-queue.ts`, `journal.ts`, `review.ts`, new `moves.ts` and `link-rewrites.ts`, `review-notices.ts`, `declined-notes.ts`, `service.ts`, `agent-tool-map.ts`), `src/core/ports/vault.ts`, `src/adapters/obsidian/vault.ts`, `src/core/chat-session/session-manager.ts`, `src/ui/chat/changed-notes.ts`, `src/ui/chat/review-host.ts`, `src/ui/chat/renderers/blocks.ts`, `src/ui/settings/vault-tools-section.ts`, `styles.css`. `src/main.ts` needs no new wiring.
- Dependencies: none.
- Docs: `docs/architecture.md`, `AGENTS.md` (one pitfall), ADR 0050.
- Overlap: none with the open pull requests (33, 32 and 37 are dependency bumps). An Obsidian update needs the re-check AGENTS.md will name.
- Release-worthy (changes `main.js` and `styles.css`): a feature, `0.16.0` at ARCHIVE; gate V cuts `0.16.0-beta.N`.
