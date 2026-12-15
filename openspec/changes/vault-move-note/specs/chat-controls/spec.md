## MODIFIED Requirements

### Requirement: The chat lists the conversation's changed notes above the input
While the shown conversation has open reviews, the chat view SHALL show a "Changed notes" block above the input: one group per agent reply, oldest first, each with a header and one row per note the reply changed, as a link, marked when the reply created or moved it, with Accept and Decline (warning style). A note several replies changed SHALL be in each group. Accept all and Decline all SHALL follow the groups. It SHALL be hidden without an open review and update in every view.

#### Scenario: Two notes changed
- **GIVEN** in one reply the agent edited `Projects/Plan.md` and created `Projects/Ideas.md` in the shown conversation
- **THEN** the block has one group for that reply, listing "Plan" and "Ideas" (marked created), each with Accept and Decline, the header with Accept and Decline for the reply, and offers Accept all and Decline all

#### Scenario: Two replies
- **GIVEN** the user asked "Ingest the March notes" and the agent changed `Projects/Plan.md`, then asked "Fix the links" and the agent changed `Projects/Plan.md` and `Projects/Log.md`
- **THEN** the block shows a group headed "Ingest the March notes" listing "Plan", then a group headed "Fix the links" listing "Plan" and "Log"

#### Scenario: Nothing changed
- **WHEN** the shown conversation has no open review
- **THEN** no Changed notes block is shown

#### Scenario: Two views of one conversation
- **GIVEN** two chat views show the same conversation, which lists "Plan"
- **WHEN** the user accepts "Plan" in one view
- **THEN** neither view lists "Plan"

#### Scenario: A moved note
- **GIVEN** in one reply the agent moved `Inbox/Plan.md` to `Projects/Roadmap.md`
- **THEN** the reply's group lists "Roadmap" as a link to `Projects/Roadmap`, followed by "moved from Inbox/Plan"

#### Scenario: A note created and moved in one reply
- **GIVEN** in one reply the agent created `Inbox/Ideas.md` and moved it to `Projects/Ideas.md`
- **THEN** the reply's group lists "Ideas" marked created, without a place it was moved from

### Requirement: Accept and Decline in the block act on one note
Accept on a note's row SHALL accept that reply's changes in the note, and Decline SHALL decline them. Neither SHALL act on another reply's changes in the same note. Decline SHALL NOT open a dialog of the plugin unless the user edited the note after the agent (see "Decline asks about the user's edits in one dialog"); Obsidian may ask about links when a note is moved back. The row SHALL leave its group once that reply's changes in the note are closed; a refused decline SHALL leave the row.

#### Scenario: Accept one note
- **GIVEN** a group lists "Plan" and "Ideas"
- **WHEN** the user clicks Accept on "Plan"
- **THEN** the group lists only "Ideas", and `Projects/Plan.md` is unchanged

#### Scenario: Decline one note
- **GIVEN** a group lists "Plan", and the user did not edit `Projects/Plan.md`
- **WHEN** the user clicks Decline on "Plan"
- **THEN** that reply's changes in `Projects/Plan.md` are reverted without a dialog, and "Plan" leaves the group

#### Scenario: A note in two groups
- **GIVEN** two groups list "Plan"
- **WHEN** the user clicks Decline on "Plan" in the second group
- **THEN** only the second reply's changes in `Projects/Plan.md` are reverted, and the first group still lists "Plan"

#### Scenario: Decline a moved note
- **GIVEN** a group lists "Plan", moved from `Inbox/Plan`
- **WHEN** the user clicks Decline on "Plan"
- **THEN** the note is moved back to `Inbox/Plan.md` without a dialog of the plugin, "Plan" leaves the group, and a notice names the folder it is back in

#### Scenario: The old place is taken
- **GIVEN** a group lists "Plan", moved from `Inbox/Plan`, and another note is now at `Inbox/Plan.md`
- **WHEN** the user clicks Decline on "Plan"
- **THEN** "Plan" stays in the group, and a notice says it was not moved back because `Inbox/Plan` exists

### Requirement: Accept all and Decline all act on every listed note
Accept all SHALL accept every open review of the conversation without a dialog. Decline all SHALL first ask in a dialog: without a note the user edited after the agent, the dialog SHALL say how many notes it reverts, that created notes go to the trash and moved ones back, with Cancel and a warning-style confirm button; otherwise it SHALL be the dialog for edited notes. On confirm it SHALL decline each review, every reply's changes, and one notice SHALL sum up the outcome.

#### Scenario: Decline all
- **GIVEN** the block lists three notes, none edited by the user
- **WHEN** the user clicks Decline all and confirms
- **THEN** each review is declined, the block is hidden unless a decline was refused, and one notice sums up

#### Scenario: Decline all with an edited note
- **GIVEN** the block lists three notes, and the user edited a line the agent changed in one of them
- **WHEN** the user clicks Decline all
- **THEN** one dialog lists that note and offers "Keep my edits", "Overwrite my edits" and Cancel, and no second dialog follows

#### Scenario: Cancel Decline all
- **WHEN** the user clicks Decline all and then Cancel
- **THEN** nothing changes

### Requirement: A note in the block opens at its first change
Clicking a note in the Changed notes block SHALL open it, also when it is not open in an editor, scrolled to the first line the agent changed in its current text; a note the agent created or only moved SHALL open at the top. Modifier clicks SHALL open it as Obsidian's links do. A click SHALL NOT create a note that no longer exists.

#### Scenario: A note that is not open
- **GIVEN** the agent changed line 120 of `Projects/Plan.md`, which no editor shows
- **WHEN** the user clicks "Plan" in the block
- **THEN** `Projects/Plan.md` opens with line 120 in view

### Requirement: Accept and Decline of a reply in the block
Accept in a group's header SHALL accept that reply's changes in every note of the group, without a dialog. Decline in the header SHALL first ask: without an edited note, a dialog SHALL say how many notes it reverts, that notes it created go to the trash and notes it moved go back, with Cancel and a warning-style confirm button; otherwise the dialog for edited notes. On confirm it SHALL decline the reply's changes in every note, and one notice SHALL sum up, notes as links.

#### Scenario: Accept a reply
- **GIVEN** a group lists "Plan" and "Log"
- **WHEN** the user clicks the group's Accept
- **THEN** the group leaves the block, and both notes keep their text

#### Scenario: Decline a reply
- **GIVEN** a group lists "Plan" and "Ideas" (created), and the user edited neither
- **WHEN** the user clicks the group's Decline and confirms
- **THEN** that reply's changes in `Projects/Plan.md` are reverted, `Projects/Ideas.md` is in the trash, the group leaves the block, and one notice sums up

#### Scenario: Cancel a reply's decline
- **WHEN** the user clicks a group's Decline and then Cancel
- **THEN** nothing changes

#### Scenario: Decline a reply that moved a note
- **GIVEN** a group lists "Plan", moved from `Inbox/Plan`, and "Log", and the user edited neither
- **WHEN** the user clicks the group's Decline
- **THEN** the dialog says that notes this reply moved go back, and after the confirmation "Plan" is back at `Inbox/Plan.md` and one notice sums up both notes
