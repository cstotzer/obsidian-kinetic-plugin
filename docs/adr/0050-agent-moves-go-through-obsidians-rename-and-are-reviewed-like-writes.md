# 0050. Agent moves go through Obsidian's rename and are reviewed like writes

- Status: Accepted (Christoph, 2026-12-15, cmsg_01JFeYtwwdns7gBVg3jASaW59HgcW7JW6wmMLHW1uK8ZoD, "picks ok"; proposed by vault-move-note PROPOSE)
- Extends: [0036](0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md), [0045](0045-writes-have-their-own-folder-scope-inside-the-read-scope.md), [0049](0049-a-replys-note-changes-are-accepted-and-declined-as-one-change-set.md)
- Related: [0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md), [0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)
- Date: 2026-12-15
- Capabilities: vault-tools, chat-controls, custom-agents; constrains later tools that move, rename or delete notes or folders

## Context

Until now every agent write changed the text of one note. The scopes (ADR 0045, 0046), the review (ADR 0036) and the change sets (ADR 0049) are written for that. Renaming or moving a note is different in two ways: what changes is the note's place, and Obsidian may rewrite links in many other notes, also in notes the agent may not change or even read. With "Automatically update internal links" off, Obsidian's default, it asks the user in a dialog first.

Christoph chose on 2026-12-15 (picks 1a, 2a and 3a of `vault-move-note`): no card, a move is reviewed like a write; Obsidian's setting and dialog decide about links; links in notes outside the writable folders are updated too.

## Decision

1. **The plugin moves notes only through Obsidian's own rename** (`fileManager.renameFile`, behind one port method). It never rewrites links itself and never skips, answers or imitates Obsidian's dialog. An agent's call waits for the user's answer.
2. **A move is checked at both places.** The note's place and its new place each pass the read scope and then the write scope, with the selected agent's folders. A move never overwrites.
3. **The links Obsidian rewrites are not an agent write.** They are the one exception to ADR 0045 Decision 3: they may change notes outside the writable and the allowed folders, because the user's own setting or answer allows it and broken links would be worse. The agent learns only how many notes were concerned, never which. These rewrites are not shown in the review and are not taken for the user's edits: in a note with an open review, the review's stored texts follow them.
4. **A move is a change of its own kind in the note's review**, next to the text changes and keyed by its turn. Accept keeps the place. Decline takes the text back first, then moves the note back, without looking at the scopes (ADR 0036).
5. **A place behaves like text under Decline.** A later reply's move stays and is rebased (ADR 0049 Decision 2). A later move by the user or in another conversation stays. A place that is taken is never overwritten; the move then stays open.

## Alternatives considered

- **An approval card for each move.** A second way to say no next to the review, against ADR 0037. Not chosen (pick 1b).
- **Move without Obsidian's link handling and report the broken links.** No dialog, but every move could break links. Not chosen (pick 2b).
- **Refuse a move when a note outside the writable folders links to it.** Keeps ADR 0045 without exception, but refuses most moves in a vault with a narrow write scope, and the refusal would reveal that such a note exists. Not chosen (pick 3b).
- **A move as a text change with equal texts.** No new kind, but the merge, the marks and "created" would all have to leave it out.

## Consequences

- With the link setting off, an agent's call, and a Decline, can wait on Obsidian's dialog for as long as the user takes.
- Around each move, the adapter compares the notes with an open review before and after Obsidian's link update and hands core the old and new link texts. Only when nothing but links changed do the stored texts follow; else Decline asks about edits, as for any change the agent did not make.
- A later tool that moves folders or deletes notes follows Decisions 1 to 3 and adds its own kind of change.
- `renameFile` is public, but when it resolves is not documented. The adapter checks the result, and the behaviour is checked again after Obsidian updates.
