# Design: change-sets

## Context

See proposal.md, Why. turn-review (ADR 0036) keeps one review per note and conversation in `ReviewSet` (`src/core/vault-tools/review.ts`): the note's first `before` (`baseline`), `created`, and `parts`, each a write with `before`, `after`, `toolCallId`, `at`, `changes` and `turn`. `turn` is set by `ChatSessionManager` when it binds a tool call (`turnNotes.bind`, `session-manager.ts`): the turn's `user-turn` event id, or `local-<n>` until that event arrives. The chat stores the same event id on the user message (`message.cli.eventId`, set in `send-flow.ts` from the first `user-turn`). Decline reverts all parts of a note newest first through `revertWrite` (`three-way.ts`); a created note is trashed only while every part starts where the previous one ended and the note holds the last `after` (`trashIfUnchanged`). The Changed notes block (`src/ui/chat/changed-notes.ts`) draws one row per review through `ReviewHost` (`review-host.ts`); highlights (`highlights.ts`) are worked out per part over every open review of the note. Nothing in the review set uses `turn` yet.

## Goals / Non-Goals

**Goals:** a reply is a first-class unit of the review set (list, accept, decline) without changing the note-level review that the command, the highlights, leaving a conversation and the restart count use; one dialog for edited notes; the declined text of an earlier reply never comes back when a later reply is declined.

**Non-Goals:** a second store of reviews; reviews per reply as separate objects; any new port method; any change to how writes are recorded or bound.

## Accepted picks (from the runs file, `runs/change-sets.md`)

- **Pick 1 A** (Christoph, 2026-12-12, "Both picks A"): "one group per agent reply, oldest first, headed by the reply (label detailed by PROPOSE) with Accept and Decline for the whole reply; under it the notes that reply changed, created ones marked; a note changed by two replies shows under both, and its row's Accept and Decline act on that reply's changes only. Accept all and Decline all stay."
- **Pick 2 A** (Christoph, 2026-12-12, "Both picks A"): "before it reverts, Decline (of a reply, a note, or all) shows one dialog listing the notes the user edited after the agent, with "Keep my edits" (today's three-way merge: the user's lines stay; a created note the user edited stays) or "Overwrite my edits" (warning style: the agent's lines go back even where the user changed them; a created note goes to the trash), and Cancel. No edited note: no extra question (Decline of a reply asks like Decline all, ADR 0014)."

Decided without Christoph (runs file): no git; the decline works from the stored parts; the declined-notes block and the highlights follow what is still open; the command keeps declining the whole note; no restart survival; Edit and Regenerate decline nothing.

## Decisions

### D0. Placement (ADR 0011)

- `src/core/vault-tools/review.ts`: the per-reply API and the edited-note check (D1 to D3). `three-way.ts`: the overwrite option of `revertWrite` (D3). `review-notices.ts`: the reply notice and the new outcome texts (D6). All pure core, no new port.
- `src/ui/chat/review-host.ts`: reply methods and the ask flows. New `src/ui/chat/decline-dialog.ts`: the dialog for edited notes (an Obsidian `Modal`, D5). `src/ui/chat/changed-notes.ts`: the grouped block (D4). `src/ui/chat/message-list.ts`: `scrollTo(messageId)`. `src/ui/chat/chat-view.ts`: wiring of the reply label and the scroll. `src/main.ts`: the command asks through the same dialog (D7).
- `styles.css`: new `kinetic-changed-notes-group*` and `kinetic-changed-notes-created` classes (ADR 0040).
- No new folder, no new ESLint block. `docs/architecture.md` is updated (task 4.1).

### D1. Q1: how per-reply parts are held and listed (**Accepted**, Christoph 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW57qpsu8QzCZXsQnPjywYu8w, "accept")

The note-level `Review` stays the only stored object (ADR 0036 Decision 1); a reply is the set of parts with the same `turn` across a conversation's reviews. Parts can now leave a review without the review closing.

- `Review.created` and `Review.baseline` become derived from the review's oldest remaining part (`parts[0].before === null`, `parts[0].before`). Accepting the creating reply's part of a note that a later reply also changed leaves a review of an existing note whose baseline is the later part's `before`, which is what Decline and `firstChange` then need.
- New types and methods:

```ts
export interface ReviewGroupNote { path: string; created: boolean; changes: number }
export interface ReviewGroup { turn: string; at: number; notes: ReviewGroupNote[] }

groups(conversationId: string): ReviewGroup[];            // oldest reply first, by its oldest part's `at`
accept(conversationId, path, trigger, turn?: string);     // with `turn`: only that turn's parts of the note
acceptReply(conversationId, turn, trigger): { notes: number; changes: number };
decline(conversationId, path, trigger, options?: { turn?: string; overwrite?: boolean }): Promise<DeclineOutcome> | null;
declineReply(conversationId, turn, trigger, options?: { overwrite?: boolean }): Promise<DeclineOutcome[]>;
declineAll(conversationId, trigger, options?: { overwrite?: boolean }): Promise<DeclineOutcome[]>;
editedNotes(conversationId, target: { turn?: string; path?: string }): Promise<string[]>; // D3
```

- A group's note is `created` when that turn's oldest part of the note has `before === null`. `changes` sums that turn's parts. A note is in every group that has a part of it, so the same path can appear in two groups (pick 1 A).
- `list()`, `reviewsOf()`, `firstChange()` and `acceptAll()` keep their meaning (whole notes); `declineAll` passes `overwrite` down. `ReviewTrigger` gains `'reply'` for the per-note lines written during a reply's accept or decline.
- The running-decline guard keys by conversation, path and turn (`''` for the whole note), and a whole-note decline also waits for any running decline of the same note, so two declines never transform the same note at once.
- **Keys:** a group is keyed by the stored `turn` string. A turn whose writes were bound before its `user-turn` event keeps `local-<n>` and shows as its own group without a message (D4). That only happens when the CLI sends a tool start before the user message event, which the current CLI does not do (Evidence).

Alternatives: a `Map<turn, Review>` beside the note reviews (two stores to keep in step on rename, delete and leave); one review per note and turn (breaks ADR 0036 Decision 1 and the command's "whole note"). Pick: derive groups from the parts.

### D2. Q2: declining a reply when later replies changed the same note (**Accepted** as written, Christoph 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW58cYckXLMzoYLTk8SUkF4gs, "OK")

- **Order within a note:** the declined turn's parts are reverted newest first, each by `revertWrite` on the note's current text, as today. The current text already holds every later reply's changes, so they count as the "other side" of the merge: where a later reply changed a line the declined reply changed, the later text stays (counted as `keptLater`, D6), and a later change next to it stays as the user's lines do.
- **Rebase of later parts:** after the transform, every remaining part of the same note that is newer than the oldest declined part gets `before` and `after` rewritten by the same reverts (`revertWrite(part.before, declined)` and `revertWrite(part.after, declined)`, newest declined first), and its `changes` recounted. A later decline of those parts then restores text without the declined reply's change, so declined text never comes back (spec "The later reply is declined after the earlier one"). Highlights read the rebased parts and stay right.
- **Declining a reply in a note where an earlier reply's parts stay open:** nothing older is touched; older parts are not rebased (their `after` is not on top of the declined change).
- **A created note:** declining the turn whose part has `before === null` trashes the note (subject to D3) and closes all parts of that note in the conversation, also later replies' (spec "Decline the reply that created a note a later reply changed"); the notice names the note once, as trashed. Declining only a later reply of a created note is a normal three-way revert of its parts. The untouched test for the trash ignores later replies' writes as edits: they are agent writes, and each starts where the previous part ended unless the user typed between.
- **Decline all and the command** decline whole notes as today (every part, newest first), so D2's rebase does not arise there.

Alternatives: declining an earlier reply also declines the later replies' colliding changes (surprising: the user did not ask for the later reply to go); refusing to decline a reply when a later reply touched the same lines (blocks the main wiki case, a fix-up reply after an ingest). Pick: keep later text, rebase later parts.

### D3. Q3: "edited after the agent" and how "Overwrite my edits" resolves a line (**Accepted** with the gap fix below, Christoph 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW56Xzegseb6b1R94EyChoJgv, "yes")

- **The agent's text.** For the parts being declined in a note, the agent's text is the note as the agent alone would have left it from the oldest declined part on: start from that part's `before`, then apply that part's change and every newer part's change of the note in order, each as a three-way merge (origin the part's `before`, sides the text so far and the part's `after`; where they collide, the part's `after` wins). A gap between parts (a part's `before` differing from the previous part's `after`, the chain test the created note already uses) is the user's edit, and it drops out here. When the parts chain, the agent's text is the newest part's `after`, as before. Gaps older than the oldest declined part are inside its `before`, so the decline restores them and they are not the user's edit for this check.
- **A note that existed before:** the check runs the decline twice as a dry run (no write): once on the note's current text (`readFresh`, after the editors were saved) and once on the agent's text. A change the dry run keeps on the current text but not on the agent's text is the user's, made after the newest part or in a gap between parts: the note counts as edited when the first run keeps more changes than the second. Collisions with later replies' changes show in both runs and do not count (spec "A later reply's change is not the user's edit"); a user edit on other lines keeps no change and does not count (spec "An edit elsewhere does not ask"); a user edit between two replies on a line the declined reply changed counts (spec "An edit between two replies asks").
- **A note the agent created** (only when the declined parts include the creating part): edited when a part does not start where the previous one ended, or the current text is not the newest part's `after`. This is today's untouched test.
- **"Overwrite my edits" on a changed note:** `revertWrite(current, write, { agentText })`, with the agent's text above. An agent hunk that collides with the user's hunks on the current text but not on `agentText` (the same comparison as the check, so a gap edit counts) is applied anyway: the span of the current text that covers the agent hunk and the user hunks it collides with is replaced by the origin's lines before the agent hunk, the agent hunk's `before` lines, and the origin's lines after it, within that span. The user's text inside that span goes; the user's lines outside it stay. A hunk that also collides on `agentText` (a later reply's change) stays kept: Overwrite never overwrites a later reply's open change. The D2 rebase of later parts uses the same option and agent's text, so a later part's `before` and `after` lose the overwritten gap edit too.
- **Counts:** a change kept because of the user's edit (after the newest part or in a gap) is `kept`, or `overwritten` with Overwrite; only a change kept on both runs is `keptLater` (D6). So the notice never calls the user's edit a later reply's.
- **"Overwrite my edits" on a created note:** read the note fresh and `trashIfUnchanged(path, thatText)`. No new port method; a keystroke between the read and the trash refuses as today (`note-edited`), and the notice says so.
- The check runs once per Decline, before the dialog, for every note the Decline would touch (one note, the reply's notes, or all notes), after saving each note's editors (as the decline does today). It logs one debug line (Log points).

Alternatives: "edited" as any difference from what the agent left (asks also for edits on other lines, which a decline keeps anyway, so the question would be noise); a byte check per note only (cannot tell a later reply from the user). Pick: two dry runs.

### D4. Q4: the group header (**Accepted** as written, Christoph 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW56Mj3WKFrzBTcJb29xkGdVu, "ok")

- **Label:** the reply's user message, found among the shown conversation's messages by `message.cli.eventId === group.turn`: its first non-empty line, whitespace collapsed, cut at 48 characters with "…". Then " · " and the time of the group's oldest part, `HH:MM` in the user's locale, with the date in front when it is not today. No message found (a `local-<n>` key, or a message Edit or Regenerate removed): the time alone, prefixed "Reply at " (for example "Reply at 14:32").
- **Click:** when the message is found, a click on the label scrolls the chat to that user message (`MessageList.scrollTo(messageId)`: `scrollIntoView({ block: 'start' })` on the message's element). No message: plain text, no click action, no pointer cursor. This is cheap because `MessageList` already keeps each message's view by id.
- **Buttons:** icon buttons `check` and `x` (warning style, as the rows), aria labels `Accept the agent's changes from "<label>"` and `Decline the agent's changes from "<label>"`, label without the time.
- **Created mark:** a `file-plus` icon before the note's label, aria label "Created by the agent in this reply".
- **Rows:** as today (label as link, opens at its first change), but Accept and Decline carry the group's turn; aria labels `Accept this reply's changes in <name>` and `Decline this reply's changes in <name>`.
- The block's count shows the number of notes (distinct paths), as today.
- `ChangedNotesContext` gains `reply(turn): { text: string; messageId: string } | null` and `scrollTo(messageId)`; `ChangedNotesView` stays free of Obsidian imports. The label builder `replyLabel(text, at, now)` is exported for tests.

Alternatives: the reply's own answer text as label (long, often starts with "I'll …"); a number "Reply 3" (meaningless after Edit). Pick: the user's message.

### D5. Q5: dialog wording (**Accepted** as written, Christoph 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW5PcZAf1bSWBMMrWiV48dZhL, "ok")

Edited notes, for a note, a reply or all (`decline-dialog.ts`, returns `'keep' | 'overwrite' | 'cancel'`; Escape counts as Cancel):

- Title: "You edited notes the agent changed" (one note: "You edited a note the agent changed")
- Message: "You changed lines the agent wrote in:" followed by the notes' labels as a list (plain labels, not links, so a click cannot leave the dialog). Then: "Keep my edits: your lines stay, and a note the agent created that you edited stays. Overwrite my edits: the agent's changes are taken back also where you changed them, and such a note goes to the trash."
- Buttons: "Cancel", "Keep my edits" (call to action, the safe primary), "Overwrite my edits" (warning style, not call to action).

No edited note:

- Reply: title "Decline this reply's changes?", message "Reverts the agent's changes from this reply in N notes. Your own edits stay." plus " Notes this reply created go to the trash." when the group has a created note; confirm "Decline reply" (warning, ADR 0014 `confirmDialog`).
- All: today's Decline all dialog, unchanged.
- One note: no dialog (ADR 0036 Consequences, ADR 0014 exception, unchanged).

### D6. Notices and the agent

- `DeclineOutcome` `declined` gains `keptLater: number` and `overwritten: number`; `kept` stays the user's kept changes.
- Per note (a row, the command): today's texts, plus "; kept N changes a later reply made" and "; overwrote your edits" where they apply, for example "Declined the agent's changes in [[Plan]]; overwrote your edits." An edited created note with Overwrite: "Moved [[Ideas]] to the trash." A created note refused with Keep: today's text.
- Per reply (`declineReplyNoticeParts(outcomes)`): one notice, sentences in this order, each only when its count is above 0: "Declined this reply's changes in N notes." / "Moved [[A]] to the trash." (names, up to three, then "and N more") / "Kept your edits in [[B]]." / "Overwrote your edits in [[C]]." / "N changes stayed because a later reply made them." / "N notes were not declined; see Changed notes." Nothing declined: "No agent changes to decline."
- Decline all's summary adds the overwrite sentence by count ("Overwrote your edits in N notes.").
- The agent's block (ADR 0036 Decision 5) is unchanged in form: one line per declined note through `onDeclined`, `kept` passed as `kept + keptLater` (the changes that stayed). A reply decline queues its notes in decline order.

### D7. Highlights, the command, leaving

- Highlights need no new code path: they are worked out from the parts still open and the rebased parts; `changed` fires on every part removal, so the editor redraws (spec "One reply accepted"). A test covers it.
- `declineActiveNote()` (`main.ts`): after saving, `editedNotes(id, { path })`; edited → the D5 dialog (Cancel stops, Overwrite passes `overwrite: true`); then `decline(id, path, 'command', { overwrite })` for the whole note.
- Leaving a conversation, delete and restart accept whole notes as today.

## Libraries considered

| Library | Use | Decision |
| --- | --- | --- |
| `node-diff3` (already a dependency) | dry runs and the overwrite option build on `revertWrite`/`hunksOf` | Use, unchanged |
| `@codemirror/merge` | per-chunk review | Not used: out of scope (ADR 0036 Alternatives) |
| git / `isomorphic-git` | restore a reply's notes | Not used: no git (runs file) |

No new library.

## Log points

All from `vault-tools` through the review set's existing `Log` (`<n> notes` is written `1 note` for one); the block, the host and the dialog add none beyond the existing error line "A Changed notes action failed". Paths appear as today's review lines do; never note text.

| Level | Text | When |
| --- | --- | --- |
| info | `Reply accepted by <trigger>: <n> notes (<changes> changes)` | `acceptReply` |
| info | `Reply declined by <trigger>: <n> notes (<reverted> reverted, <trashed> trashed, <kept> kept your edits, <overwritten> overwritten, <refused> refused)` | end of `declineReply` |
| info | `Decline overwrites user edits: <n> notes` | a decline runs with `overwrite: true` and at least one edited note |
| debug | `Edited-note check: <checked> notes checked, <edited> edited (<ms> ms)` | `editedNotes` |
| info (changed) | `Review accepted by <trigger>: <path> (<changes> changes)` and `Review declined by …` | as today; also per note during a reply (`reply` trigger), and `, turn only` appended when one turn's parts closed |

Each gets a recording-Log test (source `vault-tools`, level, text, no note text) in task 2.5.

## Evidence

| Claim | Source |
| --- | --- |
| Every part carries its turn | `ReviewPart.turn`, `review.ts:26-29`; ADR 0036 Decision 6 |
| The turn key is the `user-turn` event id, `local-<n>` before it | `session-manager.ts:639` (`local-<n>`), `:651` (`bind` on `tool-start`/`permission-request`), `:656` (`turnKey = event.eventId`) |
| The user message stores the same id | `send-flow.ts:280`: `userMessage.cli = { sessionId, eventId }` on the first `user-turn` |
| The `user-turn` event comes before the turn's tool calls on CLI 1.0.124 | `tests-integration/session-rewind.test.cjs:97` and `:127-129` read the `user.message` ids at turn start; no write in the integration runs got a `local-` key (APPLY confirms with a debug log check in 4.2) |
| Decline is a three-way merge per part, newest first | `ReviewSet.declineEdited`, `review.ts:332`; `revertWrite`, `three-way.ts:70` (`hunksOf`, `:28`) |
| Created notes are trashed only while untouched | `ReviewSet.declineCreated`, `review.ts:353` and `:358`; `VaultPort.trashIfUnchanged`, `ports/vault.ts:88` |
| Highlights are per part over open reviews | `ReviewSet.highlightsOf`, `review.ts:160`; `highlightLines`, `highlights.ts:25` |
| The block draws without Obsidian imports | `changed-notes.ts:5` (header comment) |
| `MessageList` keeps each view by message id | `message-list.ts:54` (`views`) |
| The confirm dialog has one confirm button | `confirmDialog`, `src/ui/settings/confirm-modal.ts:38`, hence the new dialog |

Checked by hand, not by a test: the look of the groups and the dialog wording (gate V "(human)" check on the beta); the scroll to a message and the groups in a real conversation (task 4.2, dev Obsidian, VERIFY).

## Risks / Trade-offs

- [Rebasing later parts runs `revertWrite` on stored texts; a wrong rebase would make a later decline wrong] → Tests for the spec scenarios plus a property test: declining replies in any order ends at the baseline when the user did not edit.
- [Overwrite replaces the user's text inside a collision span] → The dialog names the notes first; Cancel is there; the notice says which notes were overwritten.
- [Many groups in a long conversation make the block tall] → The block keeps its existing max height and scrolls (`styles.css`); groups never fold in this change.
- [A `local-<n>` group has no message] → It still works and is labelled by time.

## ADR

[ADR 0049](../../../docs/adr/0049-a-replys-note-changes-are-accepted-and-declined-as-one-change-set.md) (**Accepted**, Christoph 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW57qpsu8QzCZXsQnPjywYu8w, "accept"): a reply's changes are accepted and declined as one change set inside the note reviews; Decline asks before it overwrites the user's edits, also edits made between two replies, and Overwrite trashes an edited created note. It amends ADR 0036 Decisions 1 and 2 and narrows nothing else.
