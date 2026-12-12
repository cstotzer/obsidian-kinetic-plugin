## MODIFIED Requirements

### Requirement: The chat lists the conversation's changed notes above the input
While the shown conversation has open reviews, the chat view SHALL show a "Changed notes" block above the input: one group per agent reply, oldest first, each with a header and one row per note the reply changed, as a link, marked when the reply created it, with Accept and Decline (warning style). A note several replies changed SHALL be in each of their groups. Accept all and Decline all SHALL follow the groups. It SHALL be hidden without an open review and update in every view showing it.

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

### Requirement: Accept and Decline in the block act on one note
Accept on a note's row SHALL accept that reply's changes in the note, and Decline SHALL decline them. Neither SHALL act on another reply's changes in the same note. Decline SHALL NOT open a dialog unless the user edited the note after the agent (see "Decline asks about the user's edits in one dialog"). The row SHALL leave its group once that reply's changes in the note are closed; a refused decline SHALL leave the row.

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

### Requirement: Accept all and Decline all act on every listed note
Accept all SHALL accept every open review of the conversation without a dialog. Decline all SHALL first ask in a dialog: when no listed note was edited by the user after the agent, the dialog SHALL say how many notes it reverts and that notes the agent created go to the trash, with Cancel and a warning-style confirm button; otherwise it SHALL be the dialog for edited notes. On confirm it SHALL decline each review, every reply's changes, and one notice SHALL sum up the outcome.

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

## ADDED Requirements

### Requirement: Accept and Decline of a reply in the block
Accept in a group's header SHALL accept that reply's changes in every note of the group, without a dialog. Decline in the header SHALL first ask: without an edited note, a dialog SHALL say how many notes it reverts and that notes this reply created go to the trash, with Cancel and a warning-style confirm button; otherwise the dialog for edited notes. On confirm it SHALL decline the reply's changes in every note of the group, and one notice SHALL sum up the outcome, notes as links.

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

### Requirement: Decline asks about the user's edits in one dialog
When a Decline in the block (of a note, a reply, or all) would decline a note the user edited after the agent, one dialog SHALL ask before anything is reverted. It SHALL list those notes by their labels, say what each choice does to the user's lines and to an edited note the agent created, and offer "Keep my edits", "Overwrite my edits" (warning style) and Cancel. No other dialog SHALL follow it for the same Decline.

#### Scenario: Decline a reply with an edited note
- **GIVEN** a group lists "Plan" and "Log", and the user edited a line the agent changed in `Projects/Plan.md`
- **WHEN** the user clicks the group's Decline
- **THEN** one dialog lists "Plan" and offers "Keep my edits", "Overwrite my edits" and Cancel

#### Scenario: Keep my edits
- **GIVEN** that dialog is open
- **WHEN** the user chooses "Keep my edits"
- **THEN** the reply's changes are declined in both notes, the user's edited line in `Projects/Plan.md` stays, and the notice says the user's edits were kept in "Plan"

#### Scenario: Overwrite my edits
- **GIVEN** that dialog is open
- **WHEN** the user chooses "Overwrite my edits"
- **THEN** the reply's changes are declined in both notes, the edited line in `Projects/Plan.md` is back to its text from before the reply, and the notice says the user's edits were overwritten in "Plan"

### Requirement: A group's header names the reply
A group's header SHALL name the reply by the start of the user's message and the time of its first change, and SHALL label its Accept and Decline with that reply. A click on the label SHALL scroll the chat to that message. A reply whose message is no longer in the conversation SHALL be named by its time alone, and its label SHALL have no click action.

#### Scenario: A group header click
- **GIVEN** the group headed "Fix the links" is in the block and its message is in the chat
- **WHEN** the user clicks the header's label
- **THEN** the chat scrolls to the message "Fix the links"

#### Scenario: The reply's message was removed
- **GIVEN** a reply changed `Projects/Plan.md`, and the user then edited the message before it, which removed that reply
- **THEN** the group for the removed reply is still shown, named by its time, and its label has no click action
