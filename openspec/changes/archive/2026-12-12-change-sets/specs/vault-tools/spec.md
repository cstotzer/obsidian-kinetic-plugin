## MODIFIED Requirements

### Requirement: Accept closes a review and leaves the note as it is
Accepting a review SHALL close it and SHALL NOT change the note. Accepting one reply's changes in a note SHALL close only that reply's changes; the review SHALL close once no change of any reply is left open in it.

#### Scenario: Accept an edit
- **GIVEN** an open review of `Projects/Plan.md`
- **WHEN** the user accepts it
- **THEN** the review is closed and `Projects/Plan.md` keeps its current text

#### Scenario: Accept one of two replies' changes
- **GIVEN** two replies of the conversation changed `Projects/Plan.md`
- **WHEN** the user accepts the first reply's changes in `Projects/Plan.md`
- **THEN** `Projects/Plan.md` keeps its current text, and the second reply's changes in it are still open

### Requirement: Decline reverts only the agent's changes the user did not touch
Declining a review of a note that existed before SHALL revert each change of the agent's writes in it, newest first, on the note's current text, and SHALL keep every change the user made unless the user chose "Overwrite my edits". Where the user edited a line the agent changed, the user's text SHALL stay. A line the user only added or removed next to an agent change SHALL NOT keep that change. A notice SHALL say the changes were declined and how many stayed. The review SHALL close.

#### Scenario: The user edited another line
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then added a line "Owner: Kim" elsewhere in the note
- **WHEN** the user declines the review
- **THEN** the note holds "Status: draft" and still holds "Owner: Kim"

#### Scenario: The user added a line right below the agent's line
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then added a line "Owner: Kim" directly below it
- **WHEN** the user declines the review
- **THEN** the note holds "Status: draft" followed by "Owner: Kim", and the notice does not say that a change stayed

#### Scenario: The user edited the agent's line
- **GIVEN** the agent changed "Status: draft" to "Status: final", and the user then changed that line to "Status: final (checked)"
- **WHEN** the user declines the review and chooses "Keep my edits"
- **THEN** the line stays "Status: final (checked)", and the notice says one change stayed because the user had edited it

#### Scenario: A typed key during a decline
- **WHEN** the user declines a review while typing in the note
- **THEN** no typed character is lost

### Requirement: Decline of a note the agent created moves it to the trash
Declining a review that started with the agent creating the note SHALL move the note to the trash as Obsidian's "Deleted files" setting says. If the user edited the note, the decline SHALL first ask: with "Overwrite my edits" the note SHALL go to the trash; with "Keep my edits" nothing SHALL change, a notice SHALL say the note stays because the user edited it, and the review SHALL stay open.

#### Scenario: Decline a created note
- **GIVEN** the agent created `Projects/Ideas.md`
- **WHEN** the user declines its review
- **THEN** `Projects/Ideas.md` is in the trash and the review is closed

#### Scenario: Decline a created note the user edited
- **GIVEN** the agent created `Projects/Ideas.md`, and the user then typed in it
- **WHEN** the user declines its review and chooses "Keep my edits"
- **THEN** the note stays, a notice says it was not moved to the trash because the user edited it, and the review stays open

#### Scenario: Decline a created note the user edited, overwriting the edits
- **GIVEN** the agent created `Projects/Ideas.md`, and the user then typed in it
- **WHEN** the user declines its review and chooses "Overwrite my edits"
- **THEN** `Projects/Ideas.md` is in the trash and the review is closed

### Requirement: The command "Decline agent changes in this note"
The plugin SHALL offer the command "Decline agent changes in this note", without a default hotkey. After saving the note's open editors it SHALL decline the open review of the active note, every reply's changes in it, asking first when the user edited the note. With open reviews in two conversations it SHALL decline the one shown in the active chat view, else the one with the newest write. Without an active note or an open review, a notice SHALL say so.

#### Scenario: Decline from the command
- **GIVEN** the agent edited `Projects/Plan.md`, and `Projects/Plan.md` is the active note
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** the agent's change is reverted without a dialog and its review is closed

#### Scenario: Two replies changed the note
- **GIVEN** two replies of the conversation changed `Projects/Plan.md`, and it is the active note
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** both replies' changes in `Projects/Plan.md` are reverted, and no change of it is left open

#### Scenario: The user edited the agent's line
- **GIVEN** the agent changed a line of `Projects/Plan.md`, the user then edited that line, and `Projects/Plan.md` is the active note
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** a dialog asks whether to keep or overwrite the user's edits before anything is reverted

#### Scenario: No open review
- **WHEN** the user runs the command on a note without an open review
- **THEN** a notice says the note has no agent changes to decline

#### Scenario: Text typed just before the command
- **GIVEN** the agent edited `Projects/Plan.md`, and the user typed "Owner: Kim" in it a moment ago on another line, not yet saved
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** the agent's change is reverted and "Owner: Kim" is in the note

### Requirement: Reviews are logged without note content
Reviews SHALL be logged from `vault-tools`: at info when accepted or declined (path, number of changes, and what did it: button, reply, all, command, leaving the conversation, restart), at info when a decline kept user-edited changes (path, count), at warn when a decline or trash is refused (path, reason), at error when it fails, with a notice. No log line SHALL contain note text.

#### Scenario: A decline that kept changes
- **WHEN** a decline from the block's button keeps 2 changes the user edited in `Projects/Plan.md`
- **THEN** the log has `vault-tools` info lines naming `Projects/Plan.md`, `button` and 2, and no text of the note

#### Scenario: A refused trash
- **WHEN** the decline of a created note is refused because the user edited it and chose "Keep my edits"
- **THEN** the log has a `vault-tools` warn line naming the path and the reason

### Requirement: The marks go when the review closes
When a review is accepted, declined or closed because its note was deleted, the editor SHALL remove that review's marks at once. When only one reply's changes in a note are accepted or declined, the marks of the replies still open in it SHALL stay. Marks of another conversation's open review of the same note SHALL stay.

#### Scenario: Accept
- **GIVEN** `Projects/Plan.md` shows bars of an open review
- **WHEN** the user accepts that review
- **THEN** the bars go and the text stays as it is

#### Scenario: Decline keeps the user's line unmarked
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user added a line "Owner: Kim"
- **WHEN** the user declines the review
- **THEN** the note holds "Status: draft" and "Owner: Kim", and no line has a bar

#### Scenario: Another conversation's review stays
- **GIVEN** `Projects/Plan.md` has open reviews in two conversations
- **WHEN** the user accepts one of them
- **THEN** only the other review's lines keep their bars

#### Scenario: One reply accepted
- **GIVEN** one reply changed line 3 of `Projects/Plan.md` and a later reply changed line 10
- **WHEN** the user accepts the first reply's changes
- **THEN** line 3 loses its bar and line 10 keeps it

## ADDED Requirements

### Requirement: A conversation's changes are grouped by the reply that made them
The review set SHALL list a conversation's open changes per agent reply, oldest reply first: for each reply the notes it changed with open changes, each with the number of that reply's changes in it and marked created when that reply created the note. A note changed by several replies SHALL be listed under each of them. A reply SHALL leave the list once none of its changes is open.

#### Scenario: Two replies, one shared note
- **GIVEN** the first reply changed `Projects/Plan.md` and created `Projects/Ideas.md`, and the second reply changed `Projects/Plan.md` and `Projects/Log.md`
- **THEN** the first reply lists `Projects/Plan.md` and `Projects/Ideas.md` (created), the second lists `Projects/Plan.md` and `Projects/Log.md`, in that order

#### Scenario: A reply whose changes were all accepted
- **GIVEN** a reply changed only `Projects/Plan.md`
- **WHEN** the user accepts that reply's changes in `Projects/Plan.md`
- **THEN** that reply is no longer listed

### Requirement: Accept and Decline act on one reply's changes
Accepting a reply SHALL close its changes in every note it changed, without changing a note. Declining a reply SHALL revert its changes in every note it changed, as a decline of a review does, and SHALL move the notes it created to the trash, as the decline of a created note does. Accepting or declining one reply's changes in one note SHALL do the same for that note only. Other replies' changes SHALL stay as they are and stay open.

#### Scenario: Decline a reply
- **GIVEN** one reply changed "Status: draft" to "Status: final" in `Projects/Plan.md` and created `Projects/Ideas.md`
- **WHEN** the user declines that reply
- **THEN** `Projects/Plan.md` holds "Status: draft", `Projects/Ideas.md` is in the trash, and no change of that reply is open

#### Scenario: Decline one reply's changes in one note
- **GIVEN** one reply changed `Projects/Plan.md` and `Projects/Log.md`
- **WHEN** the user declines that reply's changes in `Projects/Plan.md`
- **THEN** only `Projects/Plan.md` is reverted, and the reply's change in `Projects/Log.md` stays open

#### Scenario: Accept a reply
- **GIVEN** one reply changed `Projects/Plan.md` and `Projects/Log.md`
- **WHEN** the user accepts that reply
- **THEN** both notes keep their text, and no change of that reply is open

### Requirement: Declining an earlier reply keeps later replies' changes
When a later reply also changed a note, declining an earlier reply's changes in it SHALL revert only the earlier reply's changes and SHALL keep the later reply's text, also on lines both replies changed. The later reply's changes SHALL stay open, and declining them afterwards SHALL NOT bring back the earlier reply's declined changes. Declining the reply that created a note SHALL move the note to the trash and close every later reply's changes to it in that conversation.

#### Scenario: Two replies changed different lines
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the second reply added a line "Owner: Kim"
- **WHEN** the user declines the first reply
- **THEN** the note holds "Status: draft" and "Owner: Kim", and the second reply's change is still open

#### Scenario: The later reply is declined after the earlier one
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, the second reply added "Owner: Kim", and the user declined the first reply
- **WHEN** the user declines the second reply
- **THEN** the note holds "Status: draft" and no "Owner: Kim"

#### Scenario: Both replies changed the same line
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the second reply changed it to "Status: done"
- **WHEN** the user declines the first reply
- **THEN** the line stays "Status: done", and the notice says one change stayed because a later reply changed it

#### Scenario: Decline the reply that created a note a later reply changed
- **GIVEN** the first reply created `Projects/Ideas.md`, and the second reply added a line to it
- **WHEN** the user declines the first reply
- **THEN** `Projects/Ideas.md` is in the trash, and the second reply no longer lists it

### Requirement: Decline asks before it overwrites the user's edits
Before a decline reverts anything, it SHALL check each note it would decline: a note that existed before counts as edited when the user changed a line the declined changes changed, also between two replies; a created note, when it no longer holds what the agent last wrote. A later reply's changes SHALL NOT count as the user's. When one is edited, it SHALL ask once, listing the edited notes, with "Keep my edits", "Overwrite my edits" (warning style) and Cancel. Cancel SHALL change nothing.

#### Scenario: An edit elsewhere does not ask
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then added "Owner: Kim" elsewhere
- **WHEN** the user declines the agent's changes in `Projects/Plan.md`
- **THEN** no dialog asks about edits, the line is "Status: draft", and "Owner: Kim" stays

#### Scenario: An edited line asks
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then changed that line to "Status: final (checked)"
- **WHEN** the user declines the agent's changes in `Projects/Plan.md`
- **THEN** before anything is reverted, the user is asked to keep or overwrite their edits in `Projects/Plan.md`

#### Scenario: Cancel
- **GIVEN** the user edited a line the agent changed in `Projects/Plan.md`
- **WHEN** the user declines its changes and chooses Cancel
- **THEN** the note and its review are unchanged

#### Scenario: A later reply's change is not the user's edit
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the second reply changed it to "Status: done"; the user did not edit the note
- **WHEN** the user declines the first reply
- **THEN** no dialog asks about edits, and the line stays "Status: done"

#### Scenario: An edit between two replies asks
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, the user then changed that line to "Status: final (checked)", and a second reply then added "Owner: Kim"
- **WHEN** the user declines the first reply
- **THEN** before anything is reverted, the user is asked to keep or overwrite their edits in `Projects/Plan.md`; with "Keep my edits" the line stays "Status: final (checked)" and the notice says the user's edit was kept, not a later reply's; with "Overwrite my edits" the line is "Status: draft"; with either choice "Owner: Kim" stays

### Requirement: "Overwrite my edits" takes the declined changes back over the user's lines
With "Overwrite my edits", a decline SHALL put back the text from before the declined changes also on lines the user changed, and SHALL move a note the agent created to the trash even though the user edited it. It SHALL NOT overwrite a later reply's open changes, and the user's edits on lines the declined changes did not touch SHALL stay. "Keep my edits" SHALL decline keeping the user's text, as without the question.

#### Scenario: Overwrite an edited line
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then changed that line to "Status: final (checked)" and added "Owner: Kim" elsewhere
- **WHEN** the user declines the agent's changes in `Projects/Plan.md` and chooses "Overwrite my edits"
- **THEN** the line is "Status: draft", and "Owner: Kim" is still in the note

### Requirement: A reply's accept and decline are logged without note content
The review set SHALL log from `vault-tools`: at info when a reply's changes are accepted or declined as a whole (what did it, number of notes, and for a decline how many notes were reverted, trashed, kept the user's edits, had them overwritten, and were refused), at info when a decline runs with "Overwrite my edits" (number of edited notes), and at debug when the edited-note check ran (notes checked and found edited). No line SHALL contain note text.

#### Scenario: A reply declined with overwrite
- **WHEN** the user declines a reply that changed three notes, one of which the user edited, and chooses "Overwrite my edits"
- **THEN** the log has a `vault-tools` info line that edits in 1 note are overwritten, and one info line for the reply's decline with 3 notes, and no text of any note
