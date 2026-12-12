# Proposal: change-sets

## Why

In the wiki setup (wiki requirement K-7, phase W2) one agent reply, an ingest, touches 10 to 15 notes. The Changed notes block lists those notes one row each, with no sign of which reply changed what, so declining a bad ingest means finding its notes and declining them one by one: slow and easy to get half wrong. The user needs to see the agent's changes grouped by the reply that made them, and to take back one reply as a whole, without losing their own edits unless they choose to. turn-review already keys every stored write by its turn (ADR 0036, Decision 6), so this works from the parts the review set holds today, with no git and no external restore.

## What Changes

- **Change sets in the Changed notes block (pick 1 A, Christoph 2026-12-12).** The block shows one group per agent reply, oldest first. Each group's header names the reply (the start of the user's message and the time; a click scrolls the chat to that message) and has Accept and Decline for the whole reply. Under it are the notes that reply changed, the ones it created marked. A note changed by two replies shows under both, and its row's Accept and Decline act on that reply's changes only. Accept all and Decline all stay.
- **Accept of a reply** closes that reply's changes in every note it touched; a note with no open change left leaves the block.
- **Decline of a reply** reverts that reply's changes in each note by today's three-way merge, newest first, on top of what later replies wrote, and moves the notes that reply created to the trash. Later replies' changes stay, and stay declinable on their own. Declining the reply that created a note also closes later replies' changes to it, because the note is gone.
- **Edited notes (pick 2 A, Christoph 2026-12-12).** Before it reverts, a Decline (of a reply, a note, or all) whose notes the user edited after the agent shows one dialog listing those notes, with "Keep my edits" (today's merge: the user's lines stay; a created note the user edited stays), "Overwrite my edits" (warning style: the agent's lines go back also where the user changed them; a created note goes to the trash even when edited), and Cancel. With no edited note, Decline of a reply asks like Decline all does (ADR 0014), and Decline of one note does not ask. The command "Decline agent changes in this note" declines the whole note across replies as today, with the same dialog when the note was edited.
- **Notices and the agent.** One notice per reply decline sums up what happened (reverted, trashed, kept edits, overwritten, refused), notes as links. The agent's declined-notes block (ADR 0036, Decision 5) names each declined note as today.
- **Highlights** show only the changes still open: after accepting or declining one reply, the other replies' marks stay.
- A new ADR, **Proposed**, amends ADR 0036 Decisions 1 and 2 (accept and decline per reply inside a note's review; a created note can be trashed after the user edited it when they choose Overwrite).
- Docs: `docs/architecture.md` (the review set's per-reply API, the grouped block, the decline dialog).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: a review's changes are accepted and declined per reply as well as per note; the edited-note question before a decline and "Overwrite my edits"; a created note trashed on Overwrite; marks of the replies still open; log lines per reply.
- `chat-controls`: the Changed notes block groups the notes by reply, with Accept and Decline for a reply and per note inside it; the decline dialog for edited notes; Decline of a reply asks first.

Settings (`plugin-settings`): none added or changed, no migration, `SETTINGS_VERSION` unchanged. Log output (`diagnostics-logging`): new `vault-tools` info lines for a reply's accept and decline and for "Overwrite my edits", a debug line for the edited-note check (design.md, Log points). No new log source; no note text in any line.

## Out of scope

- Reviews that survive a restart (V9 `lasting-reviews`).
- Declining the turns Edit or Regenerate drop (H4 `rewind-note-edits`); their groups stay in the block, labelled without the removed message.
- Per-chunk Accept and Decline inside a note.
- Git, file history or any external restore.
- Runs without a chat (A11 `agent-runs`, which will reuse the groups).

## Known gaps

- **Partly fixes** the vault-tools row "Undoing a created note follows Obsidian's "Deleted files" setting … Now the Decline of a created note (turn-review, PR #50): it is refused when the user edited the note." New status: partly fixed (change-sets): the user can now choose "Overwrite my edits" and the edited created note goes to the trash; with "Keep my edits" it stays as before. The part about Obsidian's "Deleted files" setting is unchanged.
- **Stays open:** the chat-controls row "Editing a message does not undo the agent's note edits from the removed turns; they stay in the notes (the dialog says so)." (`rewind-note-edits`). Its groups now make those changes visible per reply and declinable by hand.
- No other row is fixed or found by the plan. APPLY and VERIFY list any find in `tasks.md`.

## Release

Release-worthy (`main.js` and `styles.css` change): a feature, next minor, `0.11.0` as of now. Gate V cuts a BRAT beta from the branch; ARCHIVE bumps.
