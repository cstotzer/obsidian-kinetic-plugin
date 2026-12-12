# 0049. A reply's note changes are accepted and declined as one change set

- Status: Accepted (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW57qpsu8QzCZXsQnPjywYu8w, "accept"; proposed by change-sets PROPOSE)
- Amends: [0036](0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md) Decisions 1 and 2
- Related: [0014](0014-settings-tab-sections-and-button-styles.md) (dialogs before discarding)
- Date: 2026-12-12
- Capabilities: vault-tools, chat-controls; constrains `agent-runs` (A11) and `rewind-note-edits` (H4)

## Context

ADR 0036 made the review per note and conversation the unit of Accept and Decline, and keyed every part by its turn (Decision 6) so that one turn's part could be declined later. In the wiki setup one reply touches 10 to 15 notes, and the user wants to take a whole reply back. Christoph chose (2026-12-12, runs file `change-sets`, picks 1 A and 2 A) to group the Changed notes block by reply, with Accept and Decline for the reply and per note inside it, and to ask before a decline overwrites the user's edits.

## Decision

1. **A reply is a change set inside the note reviews.** The note review stays the only stored object. A reply is the set of a conversation's parts with the same turn. Accept and Decline can act on one reply (every note it changed) or on one reply's parts of one note; a review closes when no part is left. A review's "created" and its baseline follow its oldest remaining part.
2. **Declining an earlier reply keeps later replies' changes.** Its parts are reverted on the current text by the three-way merge, so later text stays where both changed a line. The later parts' stored texts are rebased by the same reverts, so declining them later does not bring the declined text back. Declining the reply that created a note trashes it and closes later replies' parts of it.
3. **Decline asks before it overwrites the user's edits.** A note counts as edited when the user changed lines the declined changes changed, after the agent's last change or between two replies' changes: a gap between parts (a part's `before` differing from the previous part's `after`) is the user's edit (for a created note: it no longer holds what the agent last wrote). Then one dialog offers "Keep my edits" (ADR 0036's merge), "Overwrite my edits" (the declined changes go back also over the user's lines, never over a later reply's open change; a created note goes to the trash even when edited) and Cancel. This replaces ADR 0036 Decision 2's "Otherwise the decline is refused" for a created note: it is refused only after "Keep my edits".
4. **Dialogs (ADR 0014).** Decline of a reply asks like Decline all when nothing was edited; Decline of one unedited note does not ask (ADR 0036's exception stands); the edited-notes dialog replaces, never adds to, those dialogs.

## Alternatives considered

- **A separate store of reviews per reply.** Two stores to keep in step on rename, delete, leave and restart.
- **Groups by reply, but a note only under its newest reply, acting on all its changes** (pick 1 B). Simpler, but cannot take back one reply where a later reply touched the same note. Not chosen.
- **Never overwrite** (pick 2 B). Safer, but leaves a bad ingest half in place when the user touched its notes. Not chosen.
- **Declining an earlier reply also declines later colliding changes.** Takes back work the user did not ask to drop.

## Consequences

- `agent-runs` (A11) can reuse the groups: a run is a turn key without a chat message.
- `rewind-note-edits` (H4) can decline the turns an Edit drops through the same per-reply decline.
- ADR 0036's other decisions (leaving accepts, restart drops, the agent hears declines, the command declines the whole note) stand.
