## ADDED Requirements

### Requirement: The agent renames or moves a note
While "Agents can change notes" is on, a chat agent SHALL be able to rename a Markdown note or move it to another folder, as Obsidian's own rename does, without an approval card. A new place given as a link with a folder, or as a vault path, SHALL be taken from the vault root; a link without a folder SHALL rename the note in its current folder. Missing folders SHALL be created. The result SHALL name the old and the new link.

#### Scenario: Rename in place
- **GIVEN** `Projects/Plan.md` exists and "Default location for new notes" is the folder `Inbox`
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap]]`
- **THEN** no card opens, the note is at `Projects/Roadmap.md` with its text unchanged, nothing is at `Projects/Plan.md` or in `Inbox`, and the agent is told that `[[Projects/Plan]]` is now `[[Projects/Roadmap]]`

#### Scenario: Move into a new folder
- **GIVEN** `Inbox/Plan.md` exists and there is no folder `Projects/2027`
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/2027/Plan]]`
- **THEN** the folder is created and the note is at `Projects/2027/Plan.md`

#### Scenario: A vault path without a folder is the vault root
- **GIVEN** `Projects/Plan.md` exists
- **WHEN** the agent moves it to `Plan.md`
- **THEN** the note is at `Plan.md` in the vault root, and the result names `[[Plan]]`

#### Scenario: Only the case changes
- **GIVEN** `Projects/plan.md` exists
- **WHEN** the agent moves `[[Projects/plan]]` to `[[Plan]]`
- **THEN** the note is at `Projects/Plan.md` with its text unchanged, also on a file system that ignores case

#### Scenario: The new name also fits a note elsewhere
- **GIVEN** `Projects/Plan.md` and `Archive/Roadmap.md` exist
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap]]`
- **THEN** the note is at `Projects/Roadmap.md`, `Archive/Roadmap.md` is unchanged, and the result names `[[Projects/Roadmap]]`

#### Scenario: Display text in the new link
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap|Our roadmap]]`
- **THEN** the note is at `Projects/Roadmap.md`, and the result says the display text was dropped

### Requirement: A move that cannot be done is refused and moves nothing
A move SHALL be refused as a plugin refusal, moving nothing and creating no folder, when the note does not exist, the new place is its current one, is taken by another note or folder in any case, names only a folder, has a heading or block, or lies under a folder that exists with a different case. A new name SHALL be refused as for a create; a name the note keeps SHALL NOT be checked.

#### Scenario: The new place is taken
- **GIVEN** `Inbox/Plan.md` and `Projects/Plan.md` exist
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/Plan]]`
- **THEN** both notes are unchanged, the block's row reads "refused: note exists", and the agent is told that `[[Projects/Plan]]` exists and to give another name or folder

#### Scenario: A missing note
- **WHEN** the agent moves `[[Missing]]`, and no note resolves from it
- **THEN** the block's row reads "refused: note missing" and the agent is told to search for the note

#### Scenario: The same place
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Plan]]`, and the note is `Projects/Plan.md`
- **THEN** the block's row reads "refused: nothing to change"

#### Scenario: A folder as the new place
- **GIVEN** the folder `Archive` exists
- **WHEN** the agent moves `[[Projects/Plan]]` to `Archive` or `Archive/`, without brackets
- **THEN** nothing is moved, the block's row reads "refused: is a folder", and the agent is told to give `[[Archive/Plan]]` to move the note there

#### Scenario: A new name Obsidian cannot use
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Plan: v2?]]`
- **THEN** nothing is moved, the block's row reads "refused: invalid name", and the refusal names `:` and `?` and suggests `[[Projects/Plan v2]]`

#### Scenario: A kept name is not checked
- **GIVEN** the user's note `Inbox/Topic [draft].md` exists
- **WHEN** the agent moves `Inbox/Topic [draft].md` to `Projects/Topic [draft].md`
- **THEN** the note is moved

#### Scenario: A heading in the new link
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap#Goals]]`
- **THEN** nothing is moved and the agent is told that a note's new link takes no heading

### Requirement: A move is checked at both places
A move SHALL be refused while "Agents can change notes" is off. Then the note's current place, and after it the new place, SHALL each be checked against the read scope and then the write scope, with the selected agent's folders, as an edit is, before the plugin says whether anything exists at the new place. A sub-agent's move SHALL be checked the same way.

#### Scenario: Out of the writable folders
- **GIVEN** "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent moves `[[Wiki/test/raw/Source]]` to `[[Wiki/test/pages/Source]]`
- **THEN** nothing is moved, and the call is refused with "refused: writable", naming `[[Wiki/test/raw/Source]]`

#### Scenario: Into a folder that is not writable
- **GIVEN** "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent moves `[[Wiki/test/pages/Topic]]` to `[[Archive/Topic]]`
- **THEN** nothing is moved, and the call is refused with "refused: writable", naming `[[Archive/Topic]]` and the writable folders, and telling the agent to ask the user

#### Scenario: A taken place outside the read scope is not given away
- **GIVEN** "Allowed folders" holds `Projects`, and `Private/Plan.md` exists
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Private/Plan]]`
- **THEN** the call is refused with "refused: allowed", and the message does not say that the note exists

#### Scenario: Into the Kinetic folder
- **GIVEN** "Kinetic folder" is `Kinetic` and "Allowed folders" does not open it
- **WHEN** the agent moves `[[Projects/Helper]]` to `[[Kinetic/agents/Helper]]`
- **THEN** the call is refused with "refused: kinetic folder"

#### Scenario: Note changes off
- **GIVEN** a conversation whose session has the write tools, and the user turned "Agents can change notes" off
- **WHEN** the agent moves a note
- **THEN** the call is refused with "refused: note changes off" and nothing is moved

### Requirement: Obsidian updates the links to a moved note
Links to a moved note SHALL be left to Obsidian and its setting "Automatically update internal links", also in notes outside the allowed or writable folders. While the setting is off and links would change, Obsidian's own dialog SHALL ask, and the call SHALL wait for the answer; the note is already moved by then. The result SHALL say whether links in other notes were updated, still work, or still use the old name, with a count of notes but no name; when that is not known, it SHALL say so.

#### Scenario: The setting is on
- **GIVEN** "Automatically update internal links" is on, and 3 notes link to `[[Plan]]`, the note `Projects/Plan.md`
- **WHEN** the agent moves it to `[[Roadmap]]`
- **THEN** no dialog opens, the links in the 3 notes open `Projects/Roadmap.md`, and the agent is told that Obsidian updated the links in 3 notes

#### Scenario: The dialog, links updated
- **GIVEN** the setting is off and a note links to `[[Plan]]`
- **WHEN** the agent renames that note and the user chooses "Just once" in Obsidian's dialog
- **THEN** the call ends after the answer, and the agent is told that Obsidian updated the links in 1 note

#### Scenario: The dialog, links not updated
- **GIVEN** the setting is off and a note links to `[[Plan]]`
- **WHEN** the agent renames that note and the user chooses "Do not update" or closes the dialog
- **THEN** the note keeps its new name, and the agent is told that links in 1 note still use the old name, that Obsidian did not update them, and to change them only if the user asks

#### Scenario: Links that keep working
- **GIVEN** a note links to `[[Plan]]`, and `Inbox/Plan.md` is the only note of that name
- **WHEN** the agent moves it to `[[Projects/Plan]]`
- **THEN** no dialog opens and the agent is told that the links to it still work

#### Scenario: A linking note outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, the setting is on, and `Private/Diary.md` links to `[[Plan]]`
- **WHEN** the agent renames `Projects/Plan.md`
- **THEN** the link in `Private/Diary.md` is updated, and the result counts 1 note and does not contain "Diary" or "Private"

#### Scenario: The turn is stopped while the dialog is open
- **GIVEN** Obsidian's dialog is open after an agent's move
- **WHEN** the user stops the reply
- **THEN** the note stays at its new place, the dialog still decides about the links, and Changed notes lists the move

### Requirement: Moves and other writes to a note run one after another
A move SHALL run after the writes to the note and to its new place that the agents started before it, and writes to either place started after it SHALL wait for it to end. Two moves in opposite directions, or a change of case only, SHALL NOT block each other for good. Writes to other notes SHALL NOT wait.

#### Scenario: An edit and a move in one step
- **WHEN** the agent edits `[[Inbox/Plan]]` and moves it to `[[Projects/Plan]]` in one step, in this order
- **THEN** both calls succeed, and `Projects/Plan.md` holds the edited text

#### Scenario: A move and an edit of the old link in one step
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/Plan]]` and, in the same step, then edits `[[Inbox/Plan]]`
- **THEN** the move succeeds, and the edit is refused because no note exists at `[[Inbox/Plan]]`

#### Scenario: Opposite moves
- **GIVEN** `A/Plan.md` exists and `B/Plan.md` does not
- **WHEN** two agents at once move `[[A/Plan]]` to `[[B/Plan]]` and `[[B/Plan]]` to `[[A/Plan]]`
- **THEN** both calls end

### Requirement: A move joins the note's open review
An applied move SHALL join the conversation's open review of the note, or open one, at the note's new place, as soon as the note is moved. The reply that made it SHALL list the note with the place it was moved from. Open reviews other conversations have of the note SHALL follow it. Accept SHALL close the move and leave the note where it is. A move SHALL mark no line in the editor. A search by meaning SHALL wait for a note just moved as for a note just written.

#### Scenario: A move and an edit in one reply
- **GIVEN** one reply edited `Inbox/Plan.md` and then moved it to `Projects/Plan.md`
- **THEN** the conversation has one open review, of `Projects/Plan.md`, and the reply lists it once, moved from `Inbox/Plan`
- **AND** only the edited lines are marked in the editor

#### Scenario: Accept a move
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`
- **WHEN** the user accepts the review
- **THEN** the note stays at `Projects/Plan.md` and no change of it is open

#### Scenario: A sub-agent's move
- **GIVEN** the user allowed a sub-agent start
- **WHEN** the sub-agent moves a note
- **THEN** the move is listed in the conversation that started the sub-agent

### Requirement: Decline moves a moved note back
Declining a move SHALL first take back the declined text changes, then move the note back to where it was before the oldest declined move, as Obsidian's own rename does, creating that folder again if it is gone. A notice SHALL say where the note is back. Declining a note the agent created SHALL move it to the trash from where it is now, instead of moving it back.

#### Scenario: Decline a move
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and Obsidian updated the links
- **WHEN** the user declines the review
- **THEN** the note is at `Inbox/Plan.md`, the links to it open it once Obsidian updated them again, the review is closed, and a notice says "Plan" was moved back to `Inbox`

#### Scenario: Decline an edit and a move
- **GIVEN** one reply changed "Status: draft" to "Status: final" in `Inbox/Plan.md` and moved it to `Projects/Plan.md`, and the user then added "Owner: Kim"
- **WHEN** the user declines that reply
- **THEN** the note is at `Inbox/Plan.md` and holds "Status: draft" and "Owner: Kim"

#### Scenario: Outside the folders since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user then set "Writable folders" to `Projects`
- **WHEN** the user declines the review
- **THEN** the note is moved back to `Inbox/Plan.md`

#### Scenario: A note the agent created and moved
- **GIVEN** the agent created `Inbox/Ideas.md` and moved it to `Projects/Ideas.md`, and the user did not edit it
- **WHEN** the user declines the review
- **THEN** the note is in the trash, and nothing is at `Inbox/Ideas.md`

### Requirement: A move back overwrites nothing and keeps a move made since
When the old place is taken, a declined move SHALL NOT be taken back: the note SHALL stay, a notice SHALL say so, and the move SHALL stay open. When the note was moved again since, by the user or in another conversation, it SHALL stay there, a notice SHALL say that it was moved again, not by whom, and the move SHALL close; a folder the user renamed SHALL NOT count as such a move. Declined text changes SHALL be taken back in either case. "Overwrite my edits" SHALL change none of this.

#### Scenario: The old place is taken
- **GIVEN** the agent edited `Inbox/Plan.md` and moved it to `Projects/Plan.md`, and the user then created a new `Inbox/Plan.md`
- **WHEN** the user declines the review
- **THEN** the edit is taken back, both notes stay where they are, the new `Inbox/Plan.md` is unchanged, and a notice says the note was not moved back because `Inbox/Plan` exists
- **AND** the move stays listed, and declining it again after the user removed the new note moves it back

#### Scenario: The user moved the note since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user then moved it to `Archive/Plan.md`
- **WHEN** the user declines the review
- **THEN** the note stays at `Archive/Plan.md`, a notice says "Plan" was moved again since and stays where it is, and no change of it is open

#### Scenario: Another conversation's agent moved the note since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md` in one conversation, and then to `Archive/Plan.md` in another
- **WHEN** the user declines the review in the first conversation
- **THEN** the note stays at `Archive/Plan.md`, the notice says it was moved again since and does not say that the user moved it, and the other conversation's move is still open

#### Scenario: The user renamed the folder since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user then renamed the folder `Projects` to `Work`
- **WHEN** the user declines the review
- **THEN** the note is moved back to `Inbox/Plan.md`

### Requirement: Links Obsidian updates do not count as the user's edits
When Obsidian updates links for an agent's move, or for a Decline that moves a note back, those links SHALL NOT count as the user's edits in any note with an open review, in any conversation, nor in the moved note itself. A Decline SHALL keep the updated links. When such a note changed in another way during the update, the links MAY count as the user's edits, so that Decline asks rather than loses text.

#### Scenario: A created note with an updated link
- **GIVEN** one reply created `Projects/Ideas.md` with a link `[[Plan]]` and then renamed `Projects/Plan.md` to `Projects/Roadmap.md`, Obsidian updated the link to `[[Roadmap]]`, and the user edited nothing
- **WHEN** the user declines the reply's changes in `Projects/Ideas.md`
- **THEN** no dialog asks about edits, and `Projects/Ideas.md` is in the trash

#### Scenario: An edited line with an updated link
- **GIVEN** the agent changed "Draft, see [[Plan]]" to "Final, see [[Plan]]" in `Projects/Log.md` and then renamed `Projects/Plan.md` to `Projects/Roadmap.md`, and Obsidian updated the link
- **WHEN** the user declines the agent's changes in `Projects/Log.md` only
- **THEN** no dialog asks about edits, and the line is "Draft, see [[Roadmap]]"

#### Scenario: An updated link and the user's own edit
- **GIVEN** the agent changed "Draft, see [[Plan]]" to "Final, see [[Plan]]" in `Projects/Log.md`, renamed `Projects/Plan.md` to `Projects/Roadmap.md`, Obsidian updated the link, and the user then changed the line to "Final (checked), see [[Roadmap]]"
- **WHEN** the user declines the agent's changes in `Projects/Log.md`
- **THEN** before anything is reverted, the user is asked to keep or overwrite their edits in `Projects/Log.md`

#### Scenario: Another change during the update
- **GIVEN** the agent created `Projects/Ideas.md` with a link `[[Plan]]` and renamed that note, and a sync added a line to `Projects/Ideas.md` while Obsidian's dialog was open
- **WHEN** the user declines the changes in `Projects/Ideas.md`
- **THEN** the user is asked before the note goes to the trash

### Requirement: Declining one reply's move keeps a later reply's move
When a later reply moved the note again, declining an earlier reply's move SHALL leave the note where the later reply put it, and a notice SHALL say so. Declining the later reply afterwards SHALL move the note to where it was before the earlier reply. Declining the later reply first SHALL move the note to where the earlier reply put it.

#### Scenario: The earlier reply first
- **GIVEN** the first reply moved `Inbox/Plan.md` to `Projects/Plan.md`, and the second moved it to `Archive/Plan.md`
- **WHEN** the user declines the first reply, then the second
- **THEN** after the first decline the note is still at `Archive/Plan.md`, and after the second it is at `Inbox/Plan.md`

#### Scenario: The later reply first
- **GIVEN** the first reply moved `Inbox/Plan.md` to `Projects/Plan.md`, and the second moved it to `Archive/Plan.md`
- **WHEN** the user declines the second reply
- **THEN** the note is at `Projects/Plan.md`, and the first reply's move is still open

### Requirement: Declining several notes frees places before notes are moved back
When a decline of a reply or of all changes cannot move a note back because another note it also declines is at the old place, it SHALL try again once that other note is gone or moved, before the one notice sums up.

#### Scenario: A new note at the old place
- **GIVEN** one reply moved `Projects/Plan.md` to `Archive/Plan.md` and then created a new `Projects/Plan.md`
- **WHEN** the user declines that reply
- **THEN** the created note is in the trash, the moved note is back at `Projects/Plan.md`, and no change of that reply is open

### Requirement: The move tool's description says when to use it
The description of `vault_move_note` SHALL say that it renames a note or moves it to another folder, how a link with and without a folder is taken, to use it instead of creating a copy, that Obsidian handles the links to the note, and that it does not move folders. The description of `vault_create_note` SHALL point to it for renaming or moving a note.

#### Scenario: The descriptions
- **WHEN** a chat session with the write tools is created
- **THEN** the description of `vault_move_note` says to use it instead of creating a copy and that Obsidian handles links, and the description of `vault_create_note` names `vault_move_note`

### Requirement: Moves are logged without note content
Moves SHALL be logged from `vault-tools`: at info an applied move (tool, old and new path, what became of the links with a count), and a move taken back by a decline or left because of a later move; at warn a refused move and a move back refused because the old place is taken; at error a move or link update that failed; at debug that the note is moved, and how many reviewed notes got updated links. No line SHALL contain note text or the path of a note that links to the moved one.

#### Scenario: An applied move
- **WHEN** the agent moves `Inbox/Plan.md` to `Projects/Plan.md` and Obsidian updates links in 3 notes
- **THEN** the log has a `vault-tools` info line naming `vault_move_note`, both paths, "updated" and 3, and none of the 3 notes

#### Scenario: A move back that is refused
- **WHEN** a decline cannot move `Projects/Plan.md` back because `Inbox/Plan.md` exists
- **THEN** the log has a `vault-tools` warn line naming both paths

#### Scenario: Obsidian fails after the move
- **WHEN** the note is moved, and Obsidian then fails while it updates links
- **THEN** the log has an error line, the move is listed in Changed notes, and the agent is told that the note was moved and that it is not known whether the links were updated

## MODIFIED Requirements

### Requirement: The user turns note changes on and off
The "Vault tools" section SHALL offer "Agents can change notes" (on or off; default off); its description SHALL say that changes apply at once and are reviewed in the Changed notes block. Every new chat session SHALL get the vault read tools, and only while the setting is on also the tools that create, edit, append to and move notes. While it is off, a write call in an open session SHALL be refused, telling the agent that changing notes is turned off. The change SHALL apply without a restart.

#### Scenario: Off by default
- **GIVEN** the plugin was just installed
- **WHEN** the user opens the "Vault tools" section
- **THEN** "Agents can change notes" is off

#### Scenario: The setting's description
- **WHEN** the user opens the "Vault tools" section
- **THEN** the description of "Agents can change notes" says that changes apply at once and that they are reviewed in the Changed notes block above the chat input
- **AND** it does not say that each change waits for the user's approval

#### Scenario: Turned off
- **GIVEN** "Agents can change notes" is off
- **WHEN** the user starts a new conversation and asks the agent about a note
- **THEN** the session offers the vault tools that read a note, list a folder and search notes, and the Notes Explorer sub-agent, but no vault tool that creates, edits, appends to or moves a note
- **AND** the agent reads the note without a card

#### Scenario: Turned on
- **GIVEN** "Agents can change notes" is on
- **WHEN** the user starts a new conversation
- **THEN** the session offers the three vault read tools and the vault tools that create, edit, append to and move a note

#### Scenario: Turned off during a conversation
- **GIVEN** a conversation whose session has the vault write tools
- **WHEN** the user turns "Agents can change notes" off and the agent then edits a note in that conversation
- **THEN** no card opens, the call is refused, the block's row reads "refused: note changes off", and the agent is told that changing notes is turned off in the plugin settings
- **AND** a read of a note in the same conversation still returns the note's text

### Requirement: Vault writes are logged without note content
An applied create, edit or append SHALL be logged from `vault-tools` at info with the tool, the path, the note's size before and after and, for a created note, the rule that placed it. A refused write SHALL be logged at warn with the tool, the path or link and the reason, also when an edit's passage is missing or occurs several times, or the note is outside the writable folders. A failed write SHALL be logged at error. No log line SHALL contain note text, the passage or the new text.

#### Scenario: An applied edit
- **WHEN** the agent edits `Projects/Plan.md` and it is written
- **THEN** the log has a `vault-tools` info line naming `vault_edit_note`, `Projects/Plan.md` and both sizes, and no text of the note

#### Scenario: A note that changed
- **WHEN** an edit is refused because the note changed and its passage is no longer in the note's current text
- **THEN** the log has a `vault-tools` warn line naming the tool, the path and that the old text was not found, and no text of the passage

#### Scenario: A write call at debug
- **GIVEN** "Log level" is debug
- **WHEN** the agent creates a note
- **THEN** no log line, from any source, holds the note's text

#### Scenario: A note created from a link without a folder
- **GIVEN** "Default location for new notes" is the folder `Inbox`
- **WHEN** the agent creates `[[Ideas]]` and it is written
- **THEN** the log has a `vault-tools` info line naming `vault_create_note`, `Inbox/Ideas.md`, its size and that the location for new notes placed it

#### Scenario: A write outside the writable folders
- **GIVEN** "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent edits `Wiki/test/raw/Source.md`, replacing "Status: draft"
- **THEN** the log has a `vault-tools` warn line naming the writable rule, `vault_edit_note` and `Wiki/test/raw/Source.md`, and no log line holds "Status: draft" or the new text

### Requirement: The agent is told about a declined note with the next message
After a decline, the conversation's next user message SHALL tell the agent, as context the chat does not show, one line per declined note: its link from the vault root, that the user declined the changes, how many stayed or that a created note is in the trash, the places a note was moved back from and to, and to read it again after a text change. No note text. Notes go once, in order; a refused decline sends none.

#### Scenario: Decline and ask
- **GIVEN** the user declined the review of `Animals/Sloths.md` in a conversation
- **WHEN** the user sends "What did you change in Sloths?" there
- **THEN** the agent gets, as context of that message, a line that the user declined its changes to `[[Animals/Sloths]]` and to read it again; the chat and the saved message show only the user's text
- **AND** the line does not contain `Animals/Sloths.md`

#### Scenario: Two declines in a row
- **GIVEN** the user declined `B.md`, then `A.md`, both in one conversation
- **WHEN** the user sends the next message there
- **THEN** the agent gets two lines, `B.md` first, and the message after that gets none

#### Scenario: A decline while a reply runs
- **GIVEN** a reply of the conversation is running
- **WHEN** the user declines a review of that conversation, and after the reply sends the next message
- **THEN** the line goes with that message, and the running reply got none

#### Scenario: A declined move
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user declined it
- **WHEN** the user sends the next message there
- **THEN** the agent gets a line that the user declined the move and that `[[Projects/Plan]]` is back at `[[Inbox/Plan]]`

#### Scenario: A move back that did not happen
- **GIVEN** the user declined a move, and the note was not moved back because the old place is taken
- **WHEN** the user sends the next message there
- **THEN** no line says that the note was moved back

### Requirement: A write shows in the chat as its tool block
An agent's write SHALL show in the reply as its tool block, as a read does: the row names the note by its label (the shortest unique name without `.md`), linked to the note once it exists (a moved note: its old place as text), and the block holds the tool's result. No approval card and no "Allowed …" line SHALL show for it.

#### Scenario: An edit's row
- **GIVEN** the vault has `Projects/Plan.md`, the only note named "Plan"
- **WHEN** the agent edits `Projects/Plan.md`
- **THEN** the call's row names "Plan" as a link to `Projects/Plan`, without `.md`, and expanding it shows the result naming `[[Projects/Plan]]`

#### Scenario: A created note's row
- **GIVEN** "Default location for new notes" is the folder `Inbox`, and the vault has no note named "Ideas"
- **WHEN** the agent creates `[[Ideas]]` and the call ends
- **THEN** the call's row names "Ideas" as a link to `Inbox/Ideas`

#### Scenario: A moved note's row
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/Roadmap]]` and the call ends
- **THEN** the call's row names `Inbox/Plan` as text, without brackets, because no note is there any more, and expanding it shows the result naming `[[Projects/Roadmap]]`

### Requirement: The write texts say that changes apply at once
The descriptions of `vault_create_note`, `vault_edit_note`, `vault_append_note` and `vault_move_note`, and the chat's system message while "Agents can change notes" is on, SHALL NOT say that the user approves each change. The system message SHALL say that the user reviews the changes afterwards and may decline them. The edit tool's description SHALL still say that its passage must be copied from the note's current text and occur exactly once, and to call it once per change.

#### Scenario: The tool descriptions
- **WHEN** a chat session with the write tools is created
- **THEN** no write tool's description says that the user approves or must approve the change
- **AND** the edit tool's description says to call it once per change

#### Scenario: The system message
- **GIVEN** "Agents can change notes" is on
- **WHEN** a new conversation starts
- **THEN** its system message does not say that the user approves each change, and says that the user reviews the changes and may decline them

#### Scenario: The system message names the move tool
- **GIVEN** "Agents can change notes" is on
- **WHEN** a new conversation starts
- **THEN** its system message names `vault_move_note` with the other write tools

### Requirement: The user limits note changes to writable folders
The "Vault tools" section SHALL offer "Writable folders": folders, one per line (default empty: same as "Allowed folders"), each with all below it. It SHALL narrow only where write tools create, edit, append to and move notes, never reads. An entry "Allowed folders" would ignore, or one outside the allowed folders, SHALL be ignored and listed with the reason. If every entry is ignored, nothing SHALL be writable. A change SHALL apply from the next tool call.

#### Scenario: Empty keeps today's behaviour
- **GIVEN** "Allowed folders" holds `Projects`, "Writable folders" is empty and "Agents can change notes" is on
- **WHEN** the agent edits `Projects/Plan.md`
- **THEN** the edit applies, as it did before the setting existed

#### Scenario: Pages writable, raw sources read-only
- **GIVEN** "Allowed folders" holds `Wiki/test`, "Writable folders" holds `Wiki/test/pages` and "Agents can change notes" is on
- **WHEN** the agent reads `Wiki/test/raw/Source.md`, creates `[[Wiki/test/pages/Topic]]` and edits `Wiki/test/raw/Source.md`
- **THEN** the read succeeds, the create applies and joins the Changed notes block, and the edit is refused and `Wiki/test/raw/Source.md` is unchanged

#### Scenario: Several wikis
- **GIVEN** "Writable folders" holds `Wiki/data-platform/pages`, `Wiki/data-platform/meta`, `Wiki/ai-dev/pages` and `Wiki/ai-dev/meta`, and "Allowed folders" is empty
- **WHEN** the agent edits a note in `Wiki/ai-dev/meta` and one in `Wiki/ai-dev/raw`
- **THEN** the first edit applies and the second is refused

#### Scenario: An entry outside the allowed folders
- **GIVEN** "Allowed folders" holds `Wiki` and "Writable folders" holds `Wiki/test/pages` and `Archive`
- **WHEN** the user looks at the "Vault tools" section, and the agent creates a note in `Archive`
- **THEN** a line under "Writable folders" lists `Archive` as ignored, outside the allowed folders, and the create is refused, while a create in `Wiki/test/pages` applies

#### Scenario: Entries checked like allowed entries
- **GIVEN** "Writable folders" holds `../outside`, `.obsidian` and `.trash/old`
- **WHEN** the user looks at the "Vault tools" section
- **THEN** the line under "Writable folders" lists each as ignored with the reason "outside the vault", "config folder" and ".trash"

#### Scenario: Every entry ignored
- **GIVEN** "Allowed folders" holds `Wiki`, "Writable folders" holds only `Archive`, and "Agents can change notes" is on
- **WHEN** the user looks at the section, and the agent edits `Wiki/test/pages/Topic.md`
- **THEN** a warning under "Writable folders" says that no folder is writable, the edit is refused, and a read of the same note still succeeds

#### Scenario: The notes follow both fields while typing
- **GIVEN** "Writable folders" holds `Archive`, and "Allowed folders" holds `Wiki`
- **WHEN** the user adds the line `Archive` to "Allowed folders", without leaving the field
- **THEN** the line under "Writable folders" no longer lists `Archive` as ignored, and the warning goes

#### Scenario: The Kinetic folder only where Allowed folders opens it
- **GIVEN** "Kinetic folder" is `Kinetic`, "Allowed folders" holds `Projects` and `Kinetic/instructions`, and "Writable folders" holds `Kinetic/instructions` and `Kinetic/agents`
- **WHEN** the agent edits `Kinetic/instructions/House rules.md` and `Kinetic/agents/Writer.md`
- **THEN** the first edit applies, the second is refused as outside the folders the user allows, and the section lists `Kinetic/agents` as ignored, outside the allowed folders

#### Scenario: Note changes off
- **GIVEN** "Writable folders" holds `Wiki/test/pages` and "Agents can change notes" is off
- **WHEN** the agent edits a note in `Wiki/test/pages` in an open conversation
- **THEN** the call is refused with "refused: note changes off", as without "Writable folders"

#### Scenario: A change applies from the next call
- **GIVEN** a conversation is open and "Writable folders" is empty
- **WHEN** the user sets "Writable folders" to `Wiki/test/pages`, leaves the field, and the agent then edits `Wiki/test/raw/Source.md` in that conversation
- **THEN** the edit is refused

### Requirement: A write outside the writable folders is refused and names them
A write inside the allowed folders but outside the writable folders, for a move at either place, SHALL be refused before anything is written, with the block row "refused: writable". The message SHALL name the note by its link, say that it stays readable, list the writable folders, and tell the agent not to write elsewhere instead but to ask the user. For a create from a link without a folder, it SHALL say where such notes go and suggest a link in a writable folder.

#### Scenario: An edit of a raw source
- **GIVEN** "Allowed folders" holds `Wiki/test` and "Writable folders" holds `Wiki/test/pages` and `Wiki/test/meta`
- **WHEN** the agent edits `Wiki/test/raw/Source.md`
- **THEN** no card opens and nothing is written
- **AND** the message starts with "Not a user decision: the plugin refused this call because", names `[[Wiki/test/raw/Source]]`, says the agent may still read it, and lists `Wiki/test/pages` and `Wiki/test/meta`
- **AND** it tells the agent not to create or change another note instead, but to tell the user and ask where the change should go
- **AND** it does not contain `.md`, and the block's row reads "refused: writable"

#### Scenario: An append to a raw source
- **GIVEN** "Allowed folders" holds `Wiki/test` and "Writable folders" holds `Wiki/test/pages` and `Wiki/test/meta`
- **WHEN** the agent appends a line to `[[Wiki/test/raw/Source]]`
- **THEN** nothing is written, the block's row reads "refused: writable", and the message lists `Wiki/test/pages` and `Wiki/test/meta` and tells the agent to ask the user

#### Scenario: A create from a link without a folder
- **GIVEN** "Allowed folders" is empty, "Writable folders" holds `Wiki/test/pages`, and "Default location for new notes" is the vault root
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** nothing is written, and the agent is told that `[[Ideas]]` is outside the folders it may change, that new notes without a folder go to the vault root, and to give a link with a folder inside them, such as `[[Wiki/test/pages/Ideas]]`
- **AND** it is told that if the user named a folder for the note, it must not put the note in another folder, but tell the user and ask where it should go

#### Scenario: Nothing is writable
- **GIVEN** "Allowed folders" holds `Wiki` and every entry in "Writable folders" is ignored
- **WHEN** the agent creates `[[Wiki/test/pages/Topic]]`
- **THEN** the call is refused with "refused: writable", and the agent is told that no folder is writable because every entry in "Writable folders" is ignored
- **AND** it is told not to create or change another note instead, but to tell the user and ask where it should go

#### Scenario: The read scope still decides first
- **GIVEN** "Allowed folders" holds `Wiki` and "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent edits `Projects/Plan.md`
- **THEN** the call is refused with "refused: allowed", as outside the folders the user allows

### Requirement: A write refused for its folder tells the agent to ask the user
When a create, edit, append or move is refused because the note or its new place is outside "Allowed folders" or in the Kinetic folder, the message SHALL also tell the agent not to write elsewhere instead but to ask the user. A read refused for the same reasons SHALL keep its message unchanged.

#### Scenario: An edit outside the allowed folders
- **GIVEN** "Allowed folders" holds `Wiki` and "Agents can change notes" is on
- **WHEN** the agent edits `Archive/Plan.md`
- **THEN** the call is refused with "refused: allowed" and nothing is written
- **AND** the message tells the agent not to create or change another note instead, but to tell the user and ask where the change should go

#### Scenario: A create in the Kinetic folder
- **GIVEN** "Kinetic folder" is `Kinetic`, "Allowed folders" does not open it, and "Agents can change notes" is on
- **WHEN** the agent creates `Kinetic/agents/Helper.md`
- **THEN** the call is refused with "refused: kinetic folder", nothing is written, and the message tells the agent not to write elsewhere instead but to ask the user

#### Scenario: An append outside the allowed folders
- **GIVEN** "Allowed folders" holds `Wiki` and "Agents can change notes" is on
- **WHEN** the agent appends to `[[Archive/Log]]`
- **THEN** the call is refused with "refused: allowed", nothing is written, and the message tells the agent to ask the user where the change should go

#### Scenario: A read outside the allowed folders is unchanged
- **GIVEN** "Allowed folders" holds `Wiki`
- **WHEN** the agent reads `Archive/Plan.md`
- **THEN** the call is refused with "refused: allowed" and the message does not tell the agent to ask the user

### Requirement: Decline asks before it overwrites the user's edits
Before a decline reverts anything, it SHALL check each note it would decline: an existing note counts as edited when the user changed a line the declined changes changed, also between replies; a created note, when it no longer holds what the agent last wrote. Later replies' changes and links Obsidian updated for an agent's move SHALL NOT count. If any is edited, it SHALL ask once, listing them, with "Keep my edits", "Overwrite my edits" (warning style) and Cancel, which SHALL change nothing.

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
