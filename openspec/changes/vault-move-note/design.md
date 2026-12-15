# Design: vault-move-note

## Context

See proposal.md (Why). Today's write tools (`src/core/vault-tools/write-tools.ts`) check, then write inside the note's `NoteWriteQueue`, then record the write in the `UndoJournal`, which opens the review (`review.ts`, ADR 0036, 0049). Everything after the check assumes a write is a text change: `UndoEntry` and `ReviewPart` hold `before` and `after`, and the merge, the highlights and "created" are built on them.

**What Obsidian does** (read in the app bundle of 1.15.1 on 2026-12-15; `fileManager.renameFile` is the public call):

1. It waits until its metadata cache is clean, notes every link in the vault and what it resolves to, renames the file (the vault's `rename` event fires here), then works out which links no longer resolve to the same file.
2. No such link: it is done. Else, with "Automatically update internal links" on, it rewrites them and shows its own notice. With it off (the default) it opens its dialog, and the promise **waits for the answer**. "Do not update" and closing the dialog are the same to it: nothing is rewritten. It rewrites all affected links or none.
3. Renames run one after another. While a dialog is open, the next `renameFile` waits for it, also one the user makes.
4. **`renameFile` can resolve before the note has moved:** a call that arrives while another rename is between its two phases is handed to that one and returns at once.
5. A rename that changes only the case is allowed on a file system that ignores case. Any other existing destination is an error ("Destination file already exists!"). A missing destination folder is not created.

`ReviewSet.renamed()` already lets open reviews follow a rename (`src/main.ts:492`).

## Goals / Non-Goals

**Goals:** one new write tool on Obsidian's rename; a move as its own kind of change in the journal and the review; Decline that never overwrites; the text merge code unchanged.

**Non-Goals:** a link updater of our own; reading or setting Obsidian's link setting (`getConfig` is not public); skipping or replacing its dialog; folder moves, deletes.

## Decisions

### Accepted picks (Christoph, 2026-12-15)

Christoph answered "Picks ok" (2026-12-15 17:03 UTC, `cmsg_01JFeYtwwdns7gBVg3jASaW5JmXuV8aARKWfp5at7rMrUB`), so the recommended option of each:

| # | Pick | Accepted |
| --- | --- | --- |
| 1a | No card; the move shows in Changed notes and Decline moves the note back | Accepted |
| 2a | With the link setting off, Obsidian shows its own dialog and the agent waits for the answer | Accepted |
| 3a | Obsidian updates links in notes outside "Writable folders" too | Accepted |
| 4a | Notes only; moving folders and deleting stay out | Accepted |
| 5a | Agent notes that list `edit` get the move tool too | Accepted |

### Accepted decisions (Christoph, 2026-12-15)

Christoph answered "picks ok" at gate P (2026-12-15 17:20 UTC, `cmsg_01JFeYtwwdns7gBVg3jASaW59HgcW7JW6wmMLHW1uK8ZoD`). So D1 to D3 and D5 to D12 are **Accepted** as proposed, D4 is **Accepted** as a fix in this change instead of a documented limit, and ADR 0050 is **Accepted**. D1 to D9 answer the brief's open questions 1 to 9; D10 to D12 are new.

### D1. A move is its own kind of change (Accepted)

The journal's `UndoEntry` becomes a union: `{ kind: 'text', …, path, before, after }` and `{ kind: 'move', …, from, to }`. A `Review` keeps its text parts in `parts` as today and gets a second list, `moves: MovePart[]` (`toolCallId`, `turn`, `from`, `to`, `at`).

Why two lists and not one mixed list: `revertParts`, `rebase`, `unbroken`, `highlightLines` and `baseline` index into `parts` and compare neighbours. With their own list, moves cannot get between two text parts by mistake, and none of that code changes. The order between a text change and a move does not matter, because text is taken back wherever the note is. What must change: a review closes when both lists are empty; the newest time, the groups and the counts read both (a move counts as one change).

Rejected: a text part with equal texts (it would count as a change in no line, and "created" and the merge would have to skip it); one mixed list (every index-based function needs a filter).

### D2. A later reply moved the note again (Accepted)

Declining the earlier reply leaves the note where the later one put it and says so, as ADR 0049 Decision 2 does for text. The later move's `from` becomes the earlier move's `from`, so declining it afterwards lands at the first place. A later move left with `from` equal to `to` is dropped.

One pure function in a new `src/core/vault-tools/moves.ts` decides all cases: `planMoveBack(moves, declined, path)` walks the declined moves newest first and returns `{ target, remaining, keptLater, keptSince }`:

- a later open move starts where this one ended: rebase it (`keptLater`);
- no later open move, and the note is where this one put it: the target is this one's `from`, and the walk goes on from there;
- else the note was moved in between or since, by the user or by another conversation's agent (the moves here do not tell which): that place wins (`keptSince`).

So several declined moves become **one** rename, and Obsidian asks about links at most once per note.

### D3. Order: text, then the move (Accepted)

Decline takes the text parts back first, at the note's current place, then moves the note. A failure in the text step leaves the note where it is. When the creating part is among the declined ones, the note goes to the trash from where it is now, and its moves go with it; neither a move nor a link Obsidian rewrote (D4) counts as the user's edit of a created note.

### D4. Links Obsidian rewrites in reviewed notes follow into the review (Accepted as a fix)

Without this, a rewritten link looks like the user's edit: a created note that links to the moved one is reported as edited and "Keep my edits" refuses its decline; an edit on the same line as the link is reported as edited and kept. One reply that writes notes and renames a note they link to is enough.

Obsidian rewrites each note in one `vault.process` that changes only links (1.15.1, `updateInternalLinks`), and `renameFile` resolves after the last one. So:

1. **The adapter compares.** Right before the rename, when its turn has come (D5), it reads from disk the notes with an open review in any conversation (`reviewed()`) and the moved note itself, and resolves their links (`getFirstLinkpathDest`). It reads all of them, because the metadata cache may not know a note written a moment ago. After `renameFile` resolved or failed, it reads them again; a note is followed by its `TFile`, not its path.
2. **Only links, or nothing.** `linkChanges(before, after)` in a new pure `src/core/vault-tools/link-rewrites.ts` gives the old and new link texts (whole links, `[[Plan|our plan]]` or `[our plan](Plan.md)`) when the text around the links is the same and replacing the old link texts in `before` gives exactly `after`. The adapter also requires that each new link opens the file the old one opened before the move, so a link that another write changed meanwhile is not taken for Obsidian's. A note that changed in any other way, or cannot be read, is only counted (`unclear`): its stored texts stay, and Decline asks, as today.
3. **Core follows.** `ReviewSet.relink(rewritten)` puts the new link texts into `before` and `after` of all the note's parts, in every conversation, in one pass per text (so two links that swap do not mix), also in writes still waiting for their conversation, and counts the changes again. A part left without a change is dropped, as in `rebase`.
4. **In order with declines.** For a review with a decline running, the step goes to the end of that review's chain (`tails`), so a later decline sees the new texts and a running one is not changed under its feet. Otherwise it runs at once. It is never awaited by a decline. The declined note's own remaining parts are relinked directly inside its decline, which already holds the chain.

A move back does the same, also between the notes of one reply's decline. The result for the agent, the notices and the log hold no name, link or text from this step.

Not covered: a note Obsidian rewrites later, after an early return (D5), and renames made by hand, which behave as today. A link text that only stands in the stored text and no longer in the note is not rewritten, so declining brings it back as it was, as undoing by hand would.

Rejected: the documented limit of the first plan; taking the link pairs from the metadata cache (it lags behind a write).

### D5. Waiting for Obsidian's dialog (Accepted)

The call waits, as the agent needs the outcome. The move is recorded **as soon as the note has moved**, not when the promise resolves: the port calls `onMoved` on the vault's `rename` event. This covers:

- **The turn is stopped while the dialog is open:** the move is already in the review; the late result goes nowhere.
- **The plugin unloads:** the dialog is Obsidian's and still works; reviews end with a reload anyway. The adapter drops its listener when the rename event arrived or the call ended.
- **Other writes to the note or its new place** wait in the queue until the call ends (D7); writes to other notes do not. Another move waits inside Obsidian.
- **`renameFile` resolves early** (Context, 4): the adapter runs its own moves one after another, and after the promise resolves it checks the file's path. If the note has not moved, it waits up to 10 s for the rename event, then rejects. The link outcome is then `unknown`.

Alternative: return at once and tell the agent that links are still open. Rejected: it would go on with links that may change under it, and pick 2a says the agent waits.

### D6. What became of the links (Accepted)

Public API only. Before the move the adapter collects, from `metadataCache.resolvedLinks`, the other notes that link to this one, and from their cached `links`, `embeds` and `frontmatterLinks` the references that resolve to it (`getFirstLinkpathDest`). After `renameFile` resolves:

| State | When | Told to the agent |
| --- | --- | --- |
| `none` | no other note links to it | No other note links to it. |
| `intact` | every reference still resolves to the note | Links to it in N notes still work. |
| `updated` | references broke, and their old text is gone from the notes | Obsidian updated the links to it in N notes. |
| `kept` | references broke, and their old text is still there | Links to it in N notes still use the old name and no longer open it; Obsidian did not update them. Change them only if the user asks. |
| `unknown` | Obsidian failed after the move, the early return of D5, a note cannot be read, or notes disagree | It is not known whether links to it were updated. |

N counts notes whose links broke (for `intact`: all that link). Obsidian rewrites all or none, so at most 20 of the broken notes are read. Neither their text nor their names leave the adapter (pick 3a, ADR 0042, 0045). Apart from this, the port returns the link changes of D4, only for notes core already has a review of.

Known edge: a link written in the same moment as the move may not be in the cache yet and is then missing from the count. Obsidian itself waits for its cache, so it still updates that link.

### D7. The queue takes both places in one step (Accepted, differs from the brief's default)

`NoteWriteQueue.run` takes one path or several. It waits for the tails of all its keys and puts itself at the end of all of them **in the same synchronous step**. So any two calls are in the same order on every key they share, and a circle of waiting calls cannot form. Taking the keys one after the other in sorted order (the brief's default) works too, but needs two waits where this needs one. Two spellings of one key count once (case-only renames).

### D8. Case-only renames are supported (Accepted)

Obsidian allows them (Context, 5), so the cost is one exception in the check: an entry found at the new place ignoring case is not a conflict when it is the note itself. Only the note's own name can change its case; a folder that exists with another case is refused as for a create.

### D9. A new name that fits another note elsewhere is allowed (Accepted)

Only the exact place matters. `placeNewNote`'s "link names a note" refusal does not apply: there the link would open another note, here the agent names a place. The result gives the full-folder link.

### D10. What a refused move back leaves open (Accepted)

- **The old place is taken:** the move stays open and its row stays, as after a refused decline today; the user can clear the place and decline again.
- **The note was moved again since,** by the user or in another conversation: the move closes. The newer place wins, as the user's text does, and a row that can never be declined would only stay in the way. "Overwrite my edits" is about text and does not change this.
- **A folder the user renamed** is the same place: `ReviewSet.renamed()` also rewrites the `from` and `to` of open moves under that folder.

### D11. Declining several notes (Accepted)

"Archive the old plan and start a new one" is one move and one create at the place it freed. Declined oldest first, the move back finds the place taken. So `declineEach` runs the notes whose place was taken again after the others, as long as a pass frees at least one. Two notes that swapped places by three moves stay as they are, with the notice; no temporary names.

### D12. Arguments, names and texts (Accepted)

`path`: "The note: its link, e.g. `[[Inbox/Plan]]`, or its vault path." `new_path`: "Its new place: `[[Projects/Plan]]` to move it there, `[[Roadmap]]` to rename it in its folder, or a vault path from the vault root, e.g. `Projects/Plan.md`."

Tool description:

> Rename a note in the user's Obsidian vault or move it to another folder. Give the note as its link, e.g. `[[Inbox/Plan]]`, and its new place in new_path: a link with folders, e.g. `[[Projects/Plan]]`, moves it there, with missing folders; a link without a folder, e.g. `[[Roadmap]]`, renames it in its folder. Use this instead of creating a copy. Obsidian handles the links to the note, so do not edit them yourself. It moves one note, never a folder. The change applies at once; the user reviews the agent's changes afterwards.

`vault_create_note` gets: "To rename or move a note, use vault_move_note."

Success: `Moved [[Inbox/Plan]] to [[Projects/Plan]].` followed by the sentence of D6, the dropped display text as for a create, and the ambiguity clause of the `path` link.

| Reason (row: "refused: …") | Message after "Not a user decision: the plugin refused this call because " |
| --- | --- |
| `note missing` | `no note found for [[X]]. Use vault_search_notes to find it` |
| `nothing to change` | `[[Projects/Plan]] is already there, so there is nothing to change` |
| `note exists` | `[[Projects/Plan]] exists, so nothing was moved. Give another name or folder` (the existing spelling, also in another case) |
| `folder exists with other case`, `parent is not a folder` | as for a create |
| `is a folder` | `` `Archive` is a folder; to move the note there, give [[Archive/Plan]] `` |
| `link with heading` | `a note's new link takes no heading or block; give [[Roadmap]]` |
| `invalid name`, `invalid arguments` | as for a create |

Scope refusals are the shared ones. An error: `Moving [[Inbox/Plan]] failed inside the plugin; it may not have been moved. Tell the user; do not retry.`

Changed notes row: the note's label, then "moved from Inbox/Plan" in muted text (where this reply's first open move started; not shown when the reply also created the note or the note is back there). Decline dialogs add "Notes this reply moved go back." and "Notes the agent moved go back." when there are any.

Notices: "Moved Plan back to Inbox." ("the vault root"); with text "Declined the agent's changes in Plan and moved it back to Inbox."; "Plan was not moved back: Inbox/Plan exists."; "Plan was moved again since, so it stays here."; "Plan stays here because a later reply moved it." A reply's and Decline all's one notice: "Moved A and B back.", "A was not moved back: its old place is taken; see Changed notes.", "N notes were moved again since, so they stay where they are." (also for a later reply's move).

The notice does not say who moved the note, because `planMoveBack` cannot know (D2).

To the agent: `- The user declined moving [[Inbox/Plan]] to [[Projects/Plan]]; it is back at [[Inbox/Plan]].`, followed by the text line when text was taken back too. Nothing about a move that was not taken back.

The tool row shows its `path` argument. After a move by full link nothing is there any more, so the row gets the note part as text, as a refused create does today (`blocks.ts:216`).

### Order of checks

1. `refuseWriteWhenOff`. 2. `path` and `new_path` are texts.
3. The note: `resolveNoteArg` (read scope), `checkWritableScoped`, then missing or a folder.
4. The new place: `placeMovedNote` (new, in `note-ref.ts`, next to `placeNewNote`, sharing its heading, `\` and `#` rules), read scope, `checkWritableScoped`.
5. Same place; taken, ignoring case, the note itself apart; parent folders.
6. The names the move would make: `nameRefusal` with the note's name left out when it is kept.
7. In the queue of both places: `port.moveNote`, which checks both places again (`missing`, `exists`).

### Placement (ADR 0011)

Core: `checkMove` in `plan.ts`, `placeMovedNote` in `note-ref.ts`, the handler in `write-tools.ts`, `moves.ts`, `link-rewrites.ts` (D4), the review in `review.ts`. Port, `VaultPort`:

```ts
/**
 * Renames or moves the note with Obsidian's own rename, creating missing parent folders. `onMoved` runs once, when
 * the note is at `to`, before Obsidian handles its links. `reviewed` is asked right before the rename (D4).
 */
moveNote(from: string, to: string, options: { onMoved: () => void; reviewed: () => readonly string[] }): Promise<
  | { type: 'moved'; links: MovedLinks; rewritten: RewrittenNote[]; unclear: number; error?: unknown }
  | { type: 'missing' } | { type: 'exists' }>;
type MovedLinks = { state: 'none' | 'unknown' } | { state: 'intact' | 'updated' | 'kept'; notes: number };
/** A reviewed note, or the moved one, in which Obsidian changed only links. */
type RewrittenNote = { path: string; changes: { from: string; to: string }[] };
```

`error` is a failure after the move. Adapter: `ObsidianVault.moveNote`. UI: `changed-notes.ts`, `review-host.ts`, `blocks.ts`. The tool's handler and the decline both call `reviews.renamed(from, to)` from `onMoved` before they change the review; when the vault's event in `main.ts` ran first or runs later, the second call finds nothing to do. So core does not depend on the order of listeners.

`recentPaths` (the wait before a search by meaning) gives a move's new path and leaves out the paths it moved away from.

ADR: [0050](../../../docs/adr/0050-agent-moves-go-through-obsidians-rename-and-are-reviewed-like-writes.md), Accepted.

## Libraries considered

| Option | Verdict |
| --- | --- |
| None: `fileManager.renameFile` | **Chosen**: the public call, the same rename and link update as by hand |
| `vault.rename` plus our own link rewriting | Rejected: Obsidian's link formats, embeds, frontmatter and canvas links again in our code, past the user's setting |

## Log points

All from `vault-tools`, paths only, each with a recording-Log test:

| Level | Where | Text |
| --- | --- | --- |
| info | move handler | `Write applied: vault_move_note <from> → <to> (links: updated in 3 notes)`; also `none`, `intact in N notes`, `kept in N notes`, `unknown` |
| debug | move handler, `onMoved` | `Note moved, Obsidian handles its links: <from> → <to>` (a later info line shows how long its dialog was open) |
| warn | `plan.ts` `refuseWrite` | `Write refused (<reason>): vault_move_note <from> → <new place>` |
| warn / debug | `context.ts`, `note-ref.ts` (unchanged) | `Path refused (<rule>): vault_move_note …`, note changes off, link resolved |
| error | move handler | `Moving <from> failed`, `Links of <to> failed after the move`, with the error |
| info | `review.ts` | `Move declined by <trigger>: <path> → <target>`; `Move kept by <trigger> (moved again since \| moved by a later reply): <path>` |
| warn | `review.ts` | `Move back refused by <trigger> (place taken): <path> → <target>` |
| error | `review.ts` | `Moving <path> back by <trigger> failed`, `Links of <target> failed after the move`, with the error |
| debug | `review.ts` `relink` | `Updated links followed in N reviewed notes, M unclear`, only when N or M is not 0; counts, no path |
| debug | `journal.ts` | `Journal: recorded vault_move_note <from> → <to>; …` |

## Evidence table

| Requirement | Today | Planned | Test |
| --- | --- | --- | --- |
| Renames or moves a note | `note-ref.ts:202` `placeNewNote`, `plan.ts:309` `checkCreate` | `placeMovedNote`, `checkMove`, `moveNote` tool; adapter next to `vault.ts:152` | `tests/vault-note-ref.test.cjs`, `vault-write-plan`, `vault-write-tools`, `obsidian-vault-write` |
| Refused moves | `plan.ts:347`–`370`, `note-name.ts:105` | `checkMove`, `nameRefusal` with a kept name | `tests/vault-write-plan.test.cjs`, `vault-note-name` |
| Checked at both places | `context.ts` `checkWritableScoped`, `plan.ts:115` `askBeforeElsewhere` | both, twice | baseline `tests/vault-write-tools.test.cjs:72`, `:84`, `:622`, `:704`; new move cases |
| Links | — | adapter, `MovedLinks` | `tests/obsidian-vault-write.test.cjs`, UI check 5.1 |
| One after another | `note-queue.ts:18` | several keys in one step | baseline: the edit and append cases in `tests/vault-write-tools.test.cjs`; new queue cases |
| Joins the review | `journal.ts:61`, `review.ts:427` `attach`, `:400` `renamed`, `:255` `groups` | `moves` list | baseline `tests/review-set.test.cjs:96`, `:422`; new cases |
| Search by meaning waits | `journal.ts:78` `recentPaths` | follows moves | baseline `tests/vault-journal.test.cjs:74` |
| Decline moves back; overwrites nothing | `review.ts:526` `run`, `:576`, `:612` | text, then `planMoveBack` and `moveNote` | baseline `tests/review-set.test.cjs:177`, `:188`, `:297`, `:315`; new `tests/review-moves.test.cjs` |
| A later reply's move | `review.ts:600` `rebase` | `planMoveBack` | baseline `tests/review-set.test.cjs:469`, `:493`; new cases |
| Updated links are not the user's edits | `review.ts:565` `editedSince`, `:600` `rebase`, `declineCreated` | `linkChanges`, `relink`, the adapter's comparison | baseline `tests/review-set.test.cjs` (edited check, created notes); new `tests/link-rewrites.test.cjs`, cases in `tests/review-moves.test.cjs`, `obsidian-vault-write`; UI check 5.2 |
| Several notes | `review.ts:479` `declineEach` | repeat for taken places | `tests/review-moves.test.cjs` |
| The agent hears of it | `declined-notes.ts:26` `line` | move line | `tests/declined-notes.test.cjs` |
| Description, offered, counts | `write-tools.ts:27`, `agent-tool-map.ts:12`, `session-manager.ts:67` | move added | `tests/agent-tool-map.test.cjs:12`, `:34`, `:57`; `vault-tools-service:25`, `:45`; `chat-session-manager:594` |
| Changed notes, dialogs, row | `changed-notes.ts`, `review-host.ts`, `blocks.ts:216` | moved mark, sentences, row text | `tests/changed-notes.test.cjs:285`, `:403`; `transcript-view` |
| Logging | `write-tools.ts`, `review.ts` | Log points | recording-Log cases in the files above |

## Risks / Trade-offs

- [The user is away and Obsidian's dialog waits] → the call stays open, as it does for an approval card; the note is already moved and listed. How long the Copilot CLI waits for a plugin tool is not documented: UI check 5.1 leaves the dialog open for three minutes. If the CLI gives up, the move stays in the review and only the agent misses the result; that outcome is reported, not worked around.
- [Several declined moves show several Obsidian dialogs, one after another] → only with the setting off and broken links; "Always update" ends it.
- [A reviewed note changes in another way while Obsidian's dialog is open (another agent's write, a sync)] → the link change is not followed, and Decline asks about edits, as today; nothing is lost.
- [Every note with an open review is read twice per move] → a few small files; reviews end when the user leaves the conversation.
- [After "Do not update", a link to another note of the new name may open the moved note] → the same as a rename by hand.
- [Obsidian changes `renameFile` or how it rewrites links] → the adapter checks the path after the call and follows links only when nothing else changed, tests cover the early return, and AGENTS.md names the re-check after an Obsidian update.
- [The old place is freed only for a moment, or a sync creates a note there] → the port checks again just before the rename, and Obsidian refuses an existing destination itself.
- [The agent works with the old link later in the same turn] → "note missing"; the result named the new link.
- [A wrong `Plan.md` moves a note to the vault root] → the parameter text says so, the result names the link, and Decline takes it back.

## Migration Plan

None: a new tool, no setting, no stored data. Rollback is reverting the change.
