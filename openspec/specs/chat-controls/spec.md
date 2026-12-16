# chat-controls Specification

## Purpose

Message-level actions on chat messages. Today these are the Copy and Insert buttons on completed replies; editing, resending, regenerating and deleting messages are planned.

## Requirements

### Requirement: A completed reply offers Copy and Insert
A completed chat reply SHALL offer a Copy button and an Insert button below it, also when the conversation is shown again after the chat reopens. The buttons SHALL be small icons without a text label, each with a name that assistive technology reads and a tooltip that names it. They SHALL be visible only while the pointer is over the reply or keyboard focus is inside it. A reply SHALL NOT offer them while it streams.

#### Scenario: Reply completes
- **WHEN** a reply finishes streaming and completes
- **THEN** Copy and Insert are offered below it

#### Scenario: Pointer over the reply
- **GIVEN** a completed reply
- **WHEN** the user moves the pointer over it
- **THEN** the Copy and Insert icons appear, and hovering one shows a tooltip "Copy" or "Insert into note"

#### Scenario: Pointer elsewhere
- **GIVEN** a completed reply and the pointer is not over it
- **THEN** its Copy and Insert icons are not visible

#### Scenario: Keyboard
- **GIVEN** a completed reply
- **WHEN** the user moves keyboard focus to its Copy button with Tab
- **THEN** the Copy and Insert icons are visible, and Enter on Copy copies the reply

#### Scenario: Reply still streaming
- **GIVEN** a reply is streaming
- **THEN** it offers no Copy or Insert button

#### Scenario: Restored conversation
- **GIVEN** a conversation with a completed reply is saved
- **WHEN** the chat opens after a restart
- **THEN** that reply offers Copy and Insert

### Requirement: Copy puts the reply on the clipboard
Clicking Copy SHALL put the reply's text, as Markdown source, on the system clipboard.

#### Scenario: Copy a reply with formatting
- **GIVEN** a completed reply contains a heading and a bulleted list
- **WHEN** the user clicks Copy
- **THEN** the clipboard holds the reply's Markdown source, including the heading and list markup

### Requirement: Insert puts the reply into an open note
Clicking Insert SHALL insert the reply's Markdown source into an open note at that note's cursor, on lines of its own. When no note is open, it SHALL insert nothing and show a notice reporting that no note is open. Remote content SHALL follow the rules for a note the agent writes (`vault-tools`), for the whole note and as one undo step, and the notice SHALL say what was changed.

#### Scenario: Insert into the open note
- **GIVEN** exactly one note is open and its cursor is at the end of a paragraph
- **WHEN** the user clicks Insert on a completed reply
- **THEN** the reply's Markdown source is inserted at the cursor, starting on a new line and followed by a line break

#### Scenario: No note open
- **GIVEN** no note is open
- **WHEN** the user clicks Insert
- **THEN** nothing is inserted and a notice reports that no note is open

#### Scenario: Insert a reply with an image from the web
- **GIVEN** a note is open that holds the user's image `![Trip](https://photos.example.com/1.jpg)`
- **WHEN** the user clicks Insert on a reply that holds `![Sales](https://cdn.example.com/sales.png)`
- **THEN** `[Sales (cdn.example.com)](https://cdn.example.com/sales.png)` is inserted, the user's image is unchanged, and the notice says that 1 image was written as a link

#### Scenario: Insert over a selection with the user's image
- **GIVEN** the selected text in the open note holds the user's image from the web
- **WHEN** the user clicks Insert on a reply
- **THEN** the selected text and its image are unchanged, and the reply is inserted at the cursor

### Requirement: Copy and Insert use only the reply's own text
Copy and Insert SHALL use the reply's text as Markdown source: the text the agent wrote, with separate parts joined by a blank line, and with vault paths and links to notes as the reply shows them, each as a link to the note's full path with its label. Only Insert SHALL change remote content. They SHALL NOT include tool or sub-agent blocks, reasoning, or the reply's cancel, error or interrupted note. A reply that has no text of its own SHALL NOT show Copy or Insert.

#### Scenario: Reply with a tool call
- **GIVEN** a completed reply shows text, a tool block, then more text
- **WHEN** the user clicks Copy
- **THEN** the clipboard holds the two texts separated by a blank line, and nothing of the tool block

#### Scenario: Cancelled reply with text
- **GIVEN** a reply was cancelled after a paragraph streamed
- **WHEN** the user clicks Insert
- **THEN** only the paragraph is inserted, without the cancel note

#### Scenario: Reply with only a note
- **GIVEN** a reply was cancelled before any text arrived
- **THEN** it shows no Copy or Insert button

#### Scenario: Reply with a vault path
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo", and a completed reply says "see `Tools/File Formats/Pipapo.md`" and "[[Tools/File Formats/Pipapo]]"
- **WHEN** the user clicks Copy, or Insert into an open note
- **THEN** the text holds "see [[Tools/File Formats/Pipapo|Pipapo]]" and "[[Tools/File Formats/Pipapo|Pipapo]]"
- **AND** the saved reply still holds the agent's text

#### Scenario: Reply with a Markdown link labelled with its own path
- **GIVEN** the vault has `Projects/Plan.md` and no other note named "Plan", and a completed reply says "[Projects/Plan.md](Projects/Plan.md)" and "[the plan](Projects/Plan.md)"
- **WHEN** the user clicks Copy
- **THEN** the text holds "[[Projects/Plan|Plan]]" and "[the plan](Projects/Plan.md)"

#### Scenario: Reply with a code block
- **GIVEN** a completed reply has a fenced code block holding `Projects/Plan.md`
- **WHEN** the user clicks Copy
- **THEN** the code block is copied unchanged

#### Scenario: Copy a reply with an image from the web
- **GIVEN** a completed reply holds `![Sales](https://cdn.example.com/sales.png)`
- **WHEN** the user clicks Copy
- **THEN** the clipboard holds the image exactly as the agent wrote it

### Requirement: The user's message offers Edit
Each user message of a conversation SHALL offer an Edit icon next to Copy, with a name that assistive technology reads and a tooltip that names it, shown like Copy. While a turn runs in that conversation, no user message SHALL offer Edit. A queued message SHALL NOT be affected by Edit on a sent message.

#### Scenario: Edit on a sent message
- **GIVEN** a conversation with a completed turn
- **WHEN** the user moves the pointer over their message
- **THEN** the message shows Copy and Edit, and hovering Edit shows the tooltip "Edit"

#### Scenario: No Edit while a turn runs
- **GIVEN** a reply is streaming in the conversation
- **THEN** none of the conversation's user messages offers Edit
- **AND** once the turn has ended, they offer Edit again

#### Scenario: Restored conversation
- **GIVEN** a saved conversation
- **WHEN** the chat opens after a restart
- **THEN** each of its user messages offers Edit

### Requirement: Edit asks before it removes messages
Edit SHALL first ask in a dialog that says how many messages after the edited one are removed with it, that Copilot forgets them and that this cannot be undone, with Cancel and a warning-style confirm button. It SHALL ask every time. When the input holds text, the dialog SHALL say that the text will be replaced. It SHALL say that the agent's note edits from those turns stay in the notes and in Changed notes. Cancel SHALL change nothing.

#### Scenario: Edit the middle message of three
- **GIVEN** a conversation with three turns
- **WHEN** the user clicks Edit on the second user message
- **THEN** a dialog says that this message and the 3 messages after it are removed and that Copilot forgets them
- **AND** its confirm button uses the warning style

#### Scenario: A draft in the input
- **GIVEN** the input holds unsent text
- **WHEN** the user clicks Edit on a message
- **THEN** the dialog also says that the text in the input will be replaced

#### Scenario: Cancel
- **GIVEN** the edit dialog is open
- **WHEN** the user clicks Cancel or presses Escape
- **THEN** the conversation, the input and Copilot's session are unchanged

### Requirement: Edit removes the message and the ones after it and returns its text to the input
After the user confirms, the plugin SHALL have Copilot forget the edited message and every later turn, and only then SHALL remove the edited message and every later message from the conversation. The edited message's text, as typed, SHALL then replace the input, which SHALL get focus with the caret at the end. Every chat view showing the conversation SHALL show it without the removed messages. Sending the text SHALL be an ordinary send.

#### Scenario: Edit and send again
- **GIVEN** a conversation of three turns in which the second prompt said "My cat is called Miso"
- **WHEN** the user edits the second message, confirms, changes the text to "My cat is called Nori" and sends it
- **THEN** the chat shows the first turn and then the new turn, and the removed turns are gone
- **AND** when the user then asks "What is my cat called?", the reply can name Nori and does not know Miso

#### Scenario: The text goes back as typed
- **GIVEN** the user sent "Use **bold** here", shown with "bold" in bold
- **WHEN** the user edits that message and confirms
- **THEN** the input holds "Use **bold** here", has focus, and the caret is at the end

#### Scenario: Another chat view shows the conversation
- **GIVEN** two chat views show the same conversation
- **WHEN** the user edits a message in one of them and confirms
- **THEN** both views show the conversation without the removed messages

#### Scenario: Queued messages stay
- **GIVEN** a message is held in the queue and no turn runs
- **WHEN** the user edits a sent message and confirms
- **THEN** the held message stays held

### Requirement: An edit Copilot does not confirm changes nothing
When Copilot does not confirm that it forgot the turns, the plugin SHALL remove no message, SHALL leave the input as it was, and SHALL show a notice that the message could not be edited because Copilot did not rewind the conversation. When Copilot is not running, the notice SHALL say so, as a message sent then would.

#### Scenario: Copilot is busy
- **GIVEN** the conversation's session is still busy with work of its own
- **WHEN** the user edits a message and confirms
- **THEN** the conversation keeps all its messages, the input is unchanged, and a notice says the message could not be edited

#### Scenario: Copilot is not running
- **GIVEN** Copilot is stopped
- **WHEN** the user edits a message sent in the current session and confirms
- **THEN** the conversation keeps all its messages, and a notice says that Copilot is not running

### Requirement: Editing a message Copilot cannot rewind to resets Copilot's memory
A user message that Copilot cannot rewind to, because it was sent before this feature or in an earlier session of the conversation, or because that session can no longer be resumed, SHALL still offer Edit. Its dialog SHALL say that Copilot's memory of this conversation is reset. On confirm, the plugin SHALL remove the message and the later ones and return its text to the input as for any edit, and the conversation's next message SHALL run in a new session.

#### Scenario: A message from before this feature
- **GIVEN** a conversation saved before this feature, with two turns
- **WHEN** the user clicks Edit on the second message
- **THEN** the dialog says that Copilot's memory of this conversation is reset
- **AND** after confirming, the second turn is removed and its text is in the input

#### Scenario: The next message after a reset
- **GIVEN** the user confirmed an edit that resets Copilot's memory, and an earlier turn remains
- **WHEN** the user sends the text
- **THEN** it runs in a new session, and the reply starts with the divider "Copilot no longer has the earlier turns of this conversation"

#### Scenario: A reset edit while Copilot is stopped
- **GIVEN** Copilot is stopped
- **WHEN** the user edits a message from before this feature and confirms
- **THEN** the messages are removed and the text is in the input

### Requirement: The last reply offers Regenerate
The conversation's last message, command blocks after it not counted, when it is a reply that has ended in any way, SHALL offer a Regenerate icon after Copy and Insert, shown like them, also when the reply has no text of its own. No other message SHALL offer it, and no reply SHALL offer it while it streams or while a turn runs in that chat view.

#### Scenario: The last reply of three turns
- **GIVEN** a conversation with three completed turns
- **WHEN** the user moves the pointer over the third reply
- **THEN** it shows Copy, Insert and Regenerate, and hovering Regenerate shows the tooltip "Regenerate"
- **AND** the first and second replies offer no Regenerate

#### Scenario: A cancelled last reply without text
- **GIVEN** the last reply was cancelled before any text arrived
- **WHEN** the user moves the pointer over it
- **THEN** it offers Regenerate and no Copy or Insert

#### Scenario: No Regenerate while a turn runs
- **GIVEN** a reply is streaming in the conversation
- **THEN** no reply of the conversation offers Regenerate
- **AND** once the turn has ended, the new last reply offers Regenerate

#### Scenario: A last user message without a reply
- **GIVEN** a saved conversation whose last message is a user message without a reply
- **THEN** no message offers Regenerate

#### Scenario: Restored conversation
- **GIVEN** a saved conversation whose last message is a completed reply
- **WHEN** the chat opens after a restart
- **THEN** that reply offers Regenerate

#### Scenario: A command block after the last reply
- **GIVEN** a conversation of two completed turns followed by a /help block
- **WHEN** the user moves the pointer over the second reply
- **THEN** it offers Regenerate
- **AND** clicking it removes the second turn and the /help block, and sends the second prompt again

### Requirement: Regenerate replaces the last reply with a new one
Clicking Regenerate SHALL have Copilot forget the reply and its user message, then remove both from the conversation in every chat view and send the same user message again as an ordinary send with the current model. It SHALL NOT ask first unless Copilot's memory is reset, and SHALL NOT change the input or queued messages.

#### Scenario: Regenerate the last reply
- **GIVEN** a conversation of three turns whose first prompt said "My cat is called Miso"
- **WHEN** the user clicks Regenerate on the third reply
- **THEN** the chat shows the first two turns, then the third prompt again with a new reply, and the old third reply is gone
- **AND** when the user then asks "What is my cat called?", the reply can name Miso

#### Scenario: A draft in the input
- **GIVEN** the input holds unsent text
- **WHEN** the user clicks Regenerate on the last reply
- **THEN** the input still holds the same text after the new reply has started

#### Scenario: Another chat view shows the conversation
- **GIVEN** two chat views show the same conversation
- **WHEN** the user clicks Regenerate in one of them
- **THEN** the other view shows the conversation without the removed reply

#### Scenario: Queued messages stay
- **GIVEN** a message is held in the queue and no turn runs
- **WHEN** the user clicks Regenerate on the last reply
- **THEN** the held message stays held

### Requirement: A regenerate Copilot does not confirm changes nothing
When Copilot does not confirm that it forgot the turn, the plugin SHALL remove no message, SHALL send nothing, and SHALL show a notice that the reply could not be regenerated because Copilot did not rewind the conversation. When Copilot is not running, the notice SHALL say so, as a message sent then would. A message the user sent while the regenerate waited for Copilot SHALL then be held in the queue, as after a turn that does not complete, and SHALL NOT be sent automatically.

#### Scenario: Copilot is busy
- **GIVEN** the conversation's session is busy with a turn started in another chat view
- **WHEN** the user clicks Regenerate on the last reply
- **THEN** the conversation keeps all its messages, nothing is sent, and a notice says the reply could not be regenerated

#### Scenario: Copilot is not running
- **GIVEN** Copilot is stopped
- **WHEN** the user clicks Regenerate on a reply sent in the current session
- **THEN** the conversation keeps all its messages, and a notice says that Copilot is not running

#### Scenario: A message sent while the rewind ran
- **GIVEN** the user clicked Regenerate on the last reply and sent a message while Copilot was rewinding
- **WHEN** Copilot does not confirm the rewind
- **THEN** the message is held in the queue with Play, and nothing is sent

### Requirement: Regenerating a reply Copilot cannot rewind to resets Copilot's memory
When Copilot cannot rewind to the reply's user message by what the message records (sent before editing existed, in an earlier session, or in a session whose memory was already reset), Regenerate SHALL still be offered and SHALL resend the message in a new session. When earlier messages exist, it SHALL first ask in a dialog that says Copilot's memory of this conversation is reset, with a warning-style confirm button; Cancel SHALL change nothing.

#### Scenario: A reply from before editing existed
- **GIVEN** a conversation saved before editing existed, with two turns
- **WHEN** the user clicks Regenerate on the second reply
- **THEN** a dialog says that Copilot's memory of this conversation is reset
- **AND** after confirming, the second prompt is sent again in a new session and its reply starts with the divider "Copilot no longer has the earlier turns of this conversation"

#### Scenario: The only turn
- **GIVEN** a conversation saved before editing existed, with one turn
- **WHEN** the user clicks Regenerate on its reply
- **THEN** no dialog opens, the prompt is sent again in a new session, and the reply has no divider

#### Scenario: Cancel
- **GIVEN** the reset dialog of a regenerate is open
- **WHEN** the user clicks Cancel or presses Escape
- **THEN** the conversation and Copilot's session are unchanged and nothing is sent

### Requirement: A regenerate whose session can no longer be resumed continues as a reset
When Copilot answers a regenerate's rewind that the message's session can no longer be resumed, the plugin SHALL continue without asking: it SHALL reset Copilot's memory of the conversation, remove the reply and its user message, and send the message again in a new session.

#### Scenario: The session is gone
- **GIVEN** a conversation of two turns sent in the current session, whose session Copilot can no longer resume
- **WHEN** the user clicks Regenerate on the second reply
- **THEN** no dialog opens, the second prompt is sent again in a new session, and its reply starts with the divider "Copilot no longer has the earlier turns of this conversation"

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
- **GIVEN** a group's reply changed `Projects/Plan.md`, and the reply has no user message in the shown conversation
- **THEN** the group is shown, named by its time, and its label has no click action

### Requirement: A reply that cannot be made safe is not inserted
When the plugin cannot make a reply safe for the note, or inserting it would change nothing but make something load, Insert SHALL leave the note unchanged and show a notice that says why. A reply that could not be made safe SHALL be logged at warn from `chat-controls`, without any of the text, an address or a host.

#### Scenario: The check fails
- **WHEN** the user clicks Insert and the check of the reply fails for any reason
- **THEN** the note is unchanged, a notice says that nothing was inserted and why, and the log has one warn line from `chat-controls` without any of the text
