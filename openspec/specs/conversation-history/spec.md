# conversation-history Specification

## Purpose

Saves chat conversations in their own files in the plugin folder, not with the plugin data, and restores them, so the user finds their conversation again after closing the chat or restarting Obsidian, and lets the user start a new conversation.

## Requirements

### Requirement: A conversation is saved when a reply ends
When a reply ends, whether it completed, failed or was cancelled, the plugin SHALL save the conversation apart from the plugin options: each message with its role, text and time, the conversation's model, the Copilot sessions it used, and which conversation is current. A reply SHALL be saved with its timeline. The chat SHALL also save its conversations when the chat view closes.

#### Scenario: Completed reply survives a restart
- **GIVEN** the user sent a message and the reply completed
- **WHEN** the user restarts Obsidian and opens the chat
- **THEN** the conversation shows the user's message and the reply

#### Scenario: Failed reply is saved too
- **GIVEN** a reply failed with an error after part of it streamed
- **WHEN** the user restarts Obsidian and opens the chat
- **THEN** the conversation shows the user's message and the reply with the text received and the error

#### Scenario: Reply with a tool call
- **GIVEN** a reply called a tool that was denied, then completed
- **WHEN** the user restarts Obsidian and opens the chat
- **THEN** the reply shows its text and the tool's block as denied, with its name and title

#### Scenario: The plugin data file holds no conversation
- **GIVEN** the user sent a message and the reply completed
- **WHEN** the conversation is saved
- **THEN** the plugin data file holds no message, prompt or reply text

#### Scenario: A save that fails is reported once per run
- **GIVEN** conversations cannot be saved, for example because the disk is full
- **WHEN** a reply completes, and later another reply completes in the same run
- **THEN** one notice says that a conversation could not be saved and points to the log
- **AND** the second failure shows no further notice, and both failures are logged

### Requirement: The chat reopens the current conversation
When the chat view opens and conversations are saved, it SHALL show the current conversation's messages in their order: the user's messages rendered as Markdown, and replies with their saved timeline, their text rendered as Markdown. Saved tool and sub-agent blocks SHALL expand like those of a live reply.

#### Scenario: Reopen after a restart
- **GIVEN** a conversation with two exchanges is the current conversation
- **WHEN** Obsidian restarts and the user opens the chat
- **THEN** the chat shows the four messages in the order they were sent, with the user's messages and the replies rendered as Markdown

#### Scenario: Close and reopen the chat
- **GIVEN** the chat shows a conversation
- **WHEN** the user closes the chat view and opens it again
- **THEN** the same conversation is shown

#### Scenario: Expand a saved tool block
- **GIVEN** the chat reopened a reply with a tool block
- **WHEN** the user clicks the block
- **THEN** it expands and shows the saved arguments and output

### Requirement: The first chat starts a conversation
When the chat view opens and no conversation is saved, it SHALL create a new, empty conversation, make it current and save it.

#### Scenario: First open in a vault
- **GIVEN** no conversation has been saved in this vault
- **WHEN** the user opens the chat
- **THEN** the chat shows an empty conversation
- **AND** the saved data holds that conversation as the current one

### Requirement: The user starts a new conversation
The chat SHALL offer a "New conversation" button. Clicking it SHALL create an empty conversation, make it current, show it in place of the previous one, and save the conversations. The previous conversation SHALL stay in the saved data. When the current conversation has no messages, the chat SHALL keep it as the new conversation instead of adding another. Command blocks (chat-commands) SHALL NOT count as messages here.

#### Scenario: Start a new conversation
- **GIVEN** the chat shows a conversation with messages
- **WHEN** the user clicks "New conversation"
- **THEN** the chat shows an empty conversation
- **AND** after a restart the chat shows the new conversation, and the saved data still holds the previous one

#### Scenario: The current conversation is still empty
- **GIVEN** the chat shows a conversation without messages
- **WHEN** the user clicks "New conversation"
- **THEN** the chat still shows that conversation, and no other conversation is saved

#### Scenario: A conversation with only a command block
- **GIVEN** the chat shows a conversation whose only content is a /help block
- **WHEN** the user clicks "New conversation"
- **THEN** the chat still shows that conversation with its /help block, and no other conversation is saved

### Requirement: A saved reply keeps its timeline in compact form
A saved reply SHALL keep its text, its notes, and its tool and sub-agent blocks with name, title, status, how each ended and its short reason, summary, arguments and output. Arguments, output and the full reason longer than the saved limit SHALL be cut, and the block SHALL say that the rest was not saved. Reasoning SHALL NOT be saved. A block saved without how it ended SHALL keep its look, except a sub-agent's error, which moves onto its row.

#### Scenario: Long tool output
- **GIVEN** a reply's tool call returned output longer than the saved limit
- **WHEN** the conversation is saved and the chat is opened after a restart
- **THEN** the tool's block shows the output up to the limit and says that the rest was not saved

#### Scenario: Reasoning is not kept
- **GIVEN** a reply showed reasoning
- **WHEN** the user restarts Obsidian and opens the chat
- **THEN** the reply shows no reasoning line

#### Scenario: How a call ended is kept
- **GIVEN** a reply holds a refused write and a call the user denied with a comment
- **WHEN** the user restarts Obsidian and opens the chat
- **THEN** the write's block shows a red cross and "refused: <reason>", and the denied call's block shows "denied by you" with the comment when expanded

#### Scenario: A reply saved by an earlier version
- **GIVEN** a reply was saved by a version without endings, with a denied and a failed tool call
- **WHEN** the user opens the chat
- **THEN** the denied call shows the denied icon and the failed call a red cross, as before

#### Scenario: A failed sub-agent saved by an earlier version
- **GIVEN** a reply was saved by a version without endings, with a sub-agent that failed with a multi-line error
- **WHEN** the user opens the chat
- **THEN** the sub-agent's block shows a red cross and the error's first line on its row, with no line below the row
- **AND** expanding it shows the whole error

### Requirement: A reply saved while it ran shows as interrupted
When the conversations are saved while a reply still runs and the reply cannot be saved again once it has ended, for example because Obsidian quits during the reply, a later start SHALL show that reply as ended: its text rendered as Markdown, its running blocks as stopped, a note that the reply was interrupted, and Copy and Insert when it has text. A reply whose chat view was closed SHALL show as cancelled instead.

#### Scenario: Obsidian quits during a reply
- **GIVEN** a reply was streaming and had shown a paragraph and a running tool call
- **WHEN** Obsidian quits and starts again, and the user opens the chat
- **THEN** the reply shows the paragraph rendered as Markdown, the tool call as stopped, and a note that the reply was interrupted
- **AND** the reply shows Copy and Insert

#### Scenario: The chat view was closed during a reply
- **GIVEN** a reply was streaming in a chat view and had shown a paragraph
- **WHEN** the user closes that chat view and opens the chat again
- **THEN** the reply shows the paragraph and the note "Cancelled", not that it was interrupted

### Requirement: Conversations saved by earlier versions still show
Conversations saved by an earlier version of the plugin SHALL show after the update: each reply as its text rendered as Markdown. A "Cancelled" or "Error" note that an earlier version added at the end of a reply's text SHALL show as the reply's note, not as part of its text.

#### Scenario: A reply from an earlier version
- **GIVEN** a conversation saved by an earlier version holds a completed reply
- **WHEN** the user updates the plugin and opens the chat
- **THEN** the reply shows its text rendered as Markdown

#### Scenario: A cancelled reply from an earlier version
- **GIVEN** an earlier version saved a cancelled reply as its text followed by the note "Cancelled"
- **WHEN** the user updates the plugin and opens the chat
- **THEN** the reply shows its text, and "Cancelled" as its note
- **AND** Copy puts only the text on the clipboard

### Requirement: Saving a conversation leaves the others and the plugin options untouched
Saving a conversation SHALL write only that conversation and the list of conversations. It SHALL NOT rewrite other conversations or the plugin data file, so the time a save takes does not grow with the number of saved conversations.

#### Scenario: Reply in one of many conversations
- **GIVEN** 200 conversations are saved
- **WHEN** a reply in the current conversation completes
- **THEN** the other 199 conversations and the plugin data file are not written

#### Scenario: Option change with conversations saved
- **GIVEN** conversations are saved
- **WHEN** the user changes an option in the settings tab
- **THEN** no conversation is written

### Requirement: Conversations stay on this device
Conversations SHALL be saved on the device where they were held, in a folder the plugin owns, and SHALL NOT be copied to other devices with the plugin options.

#### Scenario: Two devices with Obsidian Sync (human)
- **GIVEN** Obsidian Sync syncs installed community plugins on two devices, and each device has its own conversations
- **WHEN** a reply completes on the first device and Sync has run on both
- **THEN** the second device still shows its own conversations, and the plugin options changed on either device reach the other as before

### Requirement: An interrupted save does not lose a conversation
When Obsidian stops while a conversation is being saved, the next start SHALL show that conversation either as it was saved before or as it was being saved, never empty or missing.

#### Scenario: Obsidian quits during a save
- **GIVEN** a conversation with two exchanges is saved, and a third reply completes
- **WHEN** Obsidian stops before the save of the third reply has finished, and starts again
- **THEN** the chat shows the conversation with two or with three exchanges

### Requirement: A conversation that cannot be read is skipped and kept
When a saved conversation cannot be read, or lacks its id, messages, model, creation time or update time, the plugin SHALL load the other conversations and the plugin options as usual. It SHALL show one notice per load naming how many conversations could not be read, and SHALL NOT overwrite or remove that conversation.

#### Scenario: One broken conversation
- **GIVEN** three conversations are saved and one of them was damaged by hand so it is not valid JSON
- **WHEN** Obsidian restarts and the user opens the chat
- **THEN** the chat works with the two others, and one notice says that one saved conversation could not be read
- **AND** after a reply completes and the user changes an option, the damaged conversation is unchanged on disk and the option change is saved

### Requirement: A conversation saved by a newer version is not overwritten
When a saved conversation was written by a newer version of the plugin, the plugin SHALL show what it can read of it, SHALL NOT write it for the rest of the session, and SHALL show one notice per load that changes to such conversations will not be saved. Other conversations SHALL be saved as usual.

#### Scenario: Conversation from a newer version
- **GIVEN** the current conversation was saved by a newer version of the plugin in a format this version can still read
- **WHEN** the user opens the chat and a reply completes
- **THEN** the conversation and the reply are shown, and a notice says that changes to conversations from a newer version will not be saved
- **AND** after a restart the conversation is as the newer version saved it

### Requirement: A malformed saved message is dropped on its own
When the plugin loads a saved conversation, it SHALL drop each message that lacks a required field (id, role of user, assistant or system, text, time) or has one of the wrong type, and keep the other messages in their order.

#### Scenario: One malformed message
- **GIVEN** the current conversation holds four messages, one of which has a role that is not user, assistant or system
- **WHEN** the user opens the chat
- **THEN** the chat shows the three valid messages in their order

### Requirement: The list of conversations is rebuilt when it is lost
When the saved list of conversations is missing or cannot be read, the plugin SHALL still load every readable conversation, rebuild the list from them, and make the most recently updated conversation current.

#### Scenario: The list is deleted
- **GIVEN** three conversations are saved and the list of conversations was deleted by hand
- **WHEN** Obsidian restarts and the user opens the chat
- **THEN** the chat shows the most recently updated of the three conversations, and after the next restart all three are still saved

### Requirement: A missing current conversation is replaced
When the saved current conversation cannot be found among the readable conversations, the plugin SHALL make the most recently updated conversation current. When no conversation can be read, the chat SHALL start a new, empty conversation as on first open.

#### Scenario: The current conversation is gone
- **GIVEN** two conversations are saved, and the current one was removed or damaged by hand
- **WHEN** Obsidian restarts and the user opens the chat
- **THEN** the chat shows the other conversation, and a message sent next goes to it

#### Scenario: No conversation can be read
- **GIVEN** the only saved conversation was damaged by hand
- **WHEN** Obsidian restarts and the user opens the chat
- **THEN** the chat shows a new, empty conversation and a message can be sent

### Requirement: A conversation has a title
Every conversation SHALL have a title: the name the user gave it, or else the first line of its first message with each wikilink shown as its label, or as its note's name without a label, cut to about 60 characters with an ellipsis when longer. A conversation without messages SHALL be titled "New conversation". Conversations saved before titles existed SHALL get a derived title without being changed. The given name SHALL be saved with the conversation and SHALL survive a restart.

#### Scenario: Title from the first message
- **GIVEN** a conversation whose first message is "Summarise the meeting notes from Monday" followed by a second line
- **WHEN** the user looks at the conversation's title
- **THEN** the title is "Summarise the meeting notes from Monday"

#### Scenario: A first message with picked links
- **GIVEN** a conversation whose first message is "[[Projects/Plan|Plan]] compare with [[Archive/Old Plan]]"
- **WHEN** the user looks at the conversation's title
- **THEN** the title is "Plan compare with Old Plan"

#### Scenario: A link to a heading
- **GIVEN** a conversation whose first message is "Check [[Projects/Plan#Goals]]"
- **WHEN** the user looks at the conversation's title
- **THEN** the title is "Check Plan > Goals"

#### Scenario: Brackets that are not a link
- **GIVEN** a conversation whose first message is "Why does [[Plan stay open"
- **WHEN** the user looks at the conversation's title
- **THEN** the title is "Why does [[Plan stay open"

#### Scenario: A given name keeps its links
- **GIVEN** the user renamed a conversation to "About [[Plan]]"
- **WHEN** the user looks at the conversation's title
- **THEN** the title is "About [[Plan]]"

#### Scenario: A long first line is cut
- **GIVEN** a conversation whose first message is one line of 200 characters
- **WHEN** the user looks at the conversation's title
- **THEN** the title shows the start of that line, about 60 characters, ending with an ellipsis

#### Scenario: An empty conversation
- **GIVEN** the user started a new conversation and sent nothing
- **WHEN** the user looks at the conversation's title
- **THEN** the title is "New conversation"

#### Scenario: A conversation saved by an earlier version
- **GIVEN** a conversation was saved before titles existed
- **WHEN** Obsidian restarts and the user opens the history
- **THEN** the conversation is listed with the first line of its first message as its title, its links shown as their labels

### Requirement: The user finds an earlier conversation in the history
The chat SHALL offer a History button in its toolbar and the command "Open conversation history". Both SHALL open a list of the saved conversations that have messages, most recent activity first. Each entry SHALL show the title, its last activity, its number of messages and its model, and SHALL mark the conversation shown in this chat view. Typing SHALL keep only conversations whose title holds every typed word, ignoring case. Command blocks (chat-commands) SHALL NOT count as messages.

#### Scenario: Open the history
- **GIVEN** three conversations with messages are saved, last active yesterday, today and last week
- **WHEN** the user clicks the History button
- **THEN** a list shows the three conversations, today's first and last week's last, each with its title, last activity, message count and model

#### Scenario: Filter by title
- **GIVEN** the history lists "Weekly review" and "Plan the garden"
- **WHEN** the user types "garden"
- **THEN** only "Plan the garden" is listed

#### Scenario: Empty conversations are not listed
- **GIVEN** the user started two new conversations and sent nothing in either
- **WHEN** the user opens the history
- **THEN** neither empty conversation is listed

#### Scenario: Open the history from the command palette
- **GIVEN** the chat view is open
- **WHEN** the user runs "Open conversation history"
- **THEN** the history list opens for that chat view

#### Scenario: A conversation with only a command block is not listed
- **GIVEN** the user started a new conversation and only ran `/help` in it
- **WHEN** the user opens the history
- **THEN** that conversation is not listed

#### Scenario: Command blocks are not counted
- **GIVEN** a conversation holds one prompt, its reply and a /help block
- **WHEN** the user opens the history
- **THEN** its entry shows 2 messages

### Requirement: The user switches to an earlier conversation
Picking a conversation in the history SHALL show it in the chat view in place of the current one, as the chat shows a reopened conversation, with its model in the model picker, make it the current conversation and save which conversation is current. The next message SHALL go into it. Picking the conversation already shown SHALL change nothing. Another open chat view SHALL keep showing its own conversation.

#### Scenario: Switch to an earlier conversation
- **GIVEN** the chat shows conversation "Plan the garden" and "Weekly review" is saved with four messages
- **WHEN** the user picks "Weekly review" in the history
- **THEN** the chat shows the four messages of "Weekly review" and its model
- **AND** a message sent next is added to "Weekly review"

#### Scenario: The switch survives a restart
- **GIVEN** the user switched to "Weekly review"
- **WHEN** Obsidian restarts and the user opens the chat
- **THEN** the chat shows "Weekly review"

#### Scenario: Two chat views
- **GIVEN** two chat views are open, both showing "Plan the garden"
- **WHEN** the user switches the first view to "Weekly review"
- **THEN** the second view still shows "Plan the garden"

### Requirement: The user renames a conversation
The chat toolbar SHALL show the current conversation's title. Clicking it, or running the command "Rename current conversation", SHALL open a dialog to edit the name. Saving SHALL give the conversation that name and save it; saving an empty name SHALL remove the given name, so the derived title shows again. Cancelling SHALL change nothing. Renaming SHALL NOT change the conversation's last activity.

#### Scenario: Rename a conversation
- **GIVEN** the chat shows a conversation titled "Summarise the meeting notes from Monday"
- **WHEN** the user clicks the title, enters "Meeting notes" and saves
- **THEN** the toolbar and the history show "Meeting notes"
- **AND** after a restart the conversation is still titled "Meeting notes"

#### Scenario: Remove the given name
- **GIVEN** a conversation is named "Meeting notes" and its first message is "Summarise the meeting notes from Monday"
- **WHEN** the user clears the name and saves
- **THEN** the title is "Summarise the meeting notes from Monday" again

#### Scenario: Cancel a rename
- **GIVEN** the rename dialog is open
- **WHEN** the user presses Escape
- **THEN** the title is unchanged and nothing is saved

### Requirement: A conversation records the Copilot sessions it started
When the plugin starts a new Copilot session for a conversation, it SHALL save the session's id with the conversation and keep the ids of the conversation's earlier sessions, in the order they started. A resumed session SHALL NOT be recorded a second time. The plugin SHALL delete those sessions only when the conversation is deleted.

#### Scenario: A session that could not be resumed is followed by a second one
- **GIVEN** a conversation with one recorded session that the CLI no longer has
- **WHEN** the user sends a message in it and Obsidian restarts
- **THEN** the saved conversation holds the ids of both sessions, the old one first

#### Scenario: A resumed session is recorded once
- **GIVEN** a conversation with one recorded session
- **WHEN** the user changes its model, sends a message, restarts Obsidian and sends another message
- **THEN** the saved conversation still holds that one session id

#### Scenario: A reset by Edit keeps the earlier session
- **GIVEN** a conversation with one recorded session
- **WHEN** the user confirms an edit that resets Copilot's memory and sends the text
- **THEN** the saved conversation holds the ids of both sessions, the old one first
- **AND** deleting the conversation deletes both sessions

### Requirement: The user deletes a conversation
Each conversation in the history SHALL offer a delete button, and the command "Delete current conversation" SHALL delete the conversation the chat view shows. Before deleting, the plugin SHALL ask in a dialog that names the conversation, with Cancel and a warning-style Delete button. A confirmed delete SHALL remove the conversation from the history and from the saved data. There SHALL be no undo.

#### Scenario: Delete from the history
- **GIVEN** the history lists the conversations "Pipeline review" and "Spark tuning"
- **WHEN** the user clicks the delete button of "Spark tuning" and confirms
- **THEN** the history lists only "Pipeline review"
- **AND** after a restart "Spark tuning" is still gone

#### Scenario: Cancel the delete
- **GIVEN** the delete dialog for a conversation is open
- **WHEN** the user clicks Cancel or presses Escape
- **THEN** the conversation stays, and nothing is saved

#### Scenario: Delete the current conversation by command
- **GIVEN** the chat shows a conversation with messages
- **WHEN** the user runs "Delete current conversation" and confirms
- **THEN** that conversation is deleted

### Requirement: A deleted conversation's Copilot sessions are deleted
When a conversation is deleted, the plugin SHALL delete every Copilot session the conversation recorded. A session the Copilot CLI no longer has SHALL count as deleted. When Copilot is not running, the conversation SHALL be deleted at once and its sessions SHALL be deleted after Copilot next starts, also after a restart of Obsidian. A session that could not be deleted SHALL be tried again after the next start, at most three times in all.

#### Scenario: Copilot is running
- **GIVEN** a conversation with two recorded sessions, and Copilot is running
- **WHEN** the user deletes the conversation
- **THEN** the Copilot CLI no longer has either session

#### Scenario: Copilot is not running
- **GIVEN** a conversation with a recorded session, and Copilot is stopped
- **WHEN** the user deletes the conversation and then restarts Obsidian
- **THEN** the conversation is gone at once, and its session is deleted once Copilot has started

#### Scenario: The session is already gone
- **GIVEN** a conversation whose recorded session the CLI no longer has
- **WHEN** the user deletes the conversation
- **THEN** the delete completes, and no later start tries that session again

### Requirement: Deleting the conversation on screen shows another
When the conversation a chat view shows is deleted, the view SHALL stop its running turn and close its session, as when switching away, and SHALL show the most recently used other conversation that has messages, command blocks (chat-commands) not counted, or a new empty conversation when there is none. Every chat view that shows the deleted conversation SHALL do the same.

#### Scenario: Delete the conversation on screen
- **GIVEN** the chat shows conversation A, and conversation B was used before it
- **WHEN** the user deletes A
- **THEN** the chat shows B

#### Scenario: Delete the last conversation
- **GIVEN** only one conversation with messages is saved, and the chat shows it
- **WHEN** the user deletes it
- **THEN** the chat shows a new empty conversation

#### Scenario: A reply is running
- **GIVEN** a reply is running in the conversation on screen
- **WHEN** the user deletes that conversation
- **THEN** the reply is stopped before the conversation is deleted

#### Scenario: A conversation with only a command block is not shown next
- **GIVEN** the chat shows conversation A, and the only other saved conversation holds only a /help block
- **WHEN** the user deletes A
- **THEN** the chat shows a new empty conversation

### Requirement: Empty conversations are removed at load
When the plugin loads, it SHALL remove saved conversations that have no messages, command blocks not counted, except the current conversation and conversations saved by a newer version.

#### Scenario: Empty conversations from earlier sessions
- **GIVEN** the saved data holds three conversations without messages, one of them current
- **WHEN** Obsidian restarts
- **THEN** only the current one of them is still saved

#### Scenario: A conversation with only a command block
- **GIVEN** a saved conversation that is not current holds only a /help block
- **WHEN** Obsidian restarts
- **THEN** it is no longer saved

### Requirement: The backup of the old plugin data is removed after the move
When the plugin loads and the conversations have been moved out of the plugin data file, the plugin SHALL remove the backup `data.json.bak-v4` from the plugin folder. While the move has not finished, the backup SHALL be kept.

#### Scenario: The move finished on an earlier load
- **GIVEN** the plugin folder holds `data.json.bak-v4` and the conversations were moved
- **WHEN** Obsidian restarts
- **THEN** `data.json.bak-v4` is gone, and the conversations still show

#### Scenario: The move did not finish
- **GIVEN** the move of the conversations failed on this load
- **WHEN** the plugin loads
- **THEN** `data.json.bak-v4` is kept

### Requirement: A saved message remembers its place in Copilot's session
The plugin SHALL save with each user message it sends where that message is in Copilot's session, so that the message can still be edited without a reset after the chat closes or Obsidian restarts. A conversation saved before this feature SHALL still show, and its messages SHALL be edited with a reset. An earlier version of the plugin SHALL still read a conversation saved by this one.

#### Scenario: Edit after a restart
- **GIVEN** the user sent three messages in a conversation, and Obsidian restarted
- **WHEN** the user edits the second message and confirms
- **THEN** the dialog does not say that Copilot's memory is reset, and Copilot forgets only the second and third turns

#### Scenario: A malformed record
- **GIVEN** a saved user message whose record of its place in Copilot's session is malformed
- **WHEN** the conversation is shown
- **THEN** the message shows as usual, and editing it resets Copilot's memory

### Requirement: An edited conversation is saved at once
When an edit or a regenerate removes messages, the plugin SHALL save the conversation at once, without the removed messages and before anything is sent again, and SHALL NOT change the Copilot sessions it recorded.

#### Scenario: Restart right after an edit
- **GIVEN** the user confirmed an edit that removed two messages and did not send the text
- **WHEN** Obsidian restarts and the user opens that conversation
- **THEN** the conversation shows without the two removed messages

#### Scenario: Save before the regenerated message is sent
- **GIVEN** the user clicked Regenerate on the last reply and Copilot forgot the turn
- **WHEN** the conversation is saved before the message is sent again
- **THEN** the saved conversation holds neither the old reply nor its user message, and its recorded sessions are unchanged

### Requirement: Conversations without a reply for longer than the limit are deleted
The plugin SHALL offer the setting "Delete conversations after", with the values Never, 30, 90, 180 and 365 days without a reply, default 90 days. When the plugin loads, and right after the setting changes, it SHALL delete every conversation whose last activity is older than the limit, as a confirmed Delete does, without a notice. With Never it SHALL delete none. It SHALL NOT run on a timer.

#### Scenario: An old conversation is deleted at load
- **GIVEN** the limit is 90 days, and a conversation that is not current had its last reply 120 days ago and recorded one Copilot session
- **WHEN** Obsidian starts
- **THEN** the history no longer lists that conversation, and after a restart it is still gone
- **AND** its Copilot session is deleted once Copilot is running

#### Scenario: A recent conversation is kept
- **GIVEN** the limit is 90 days, and a conversation had its last reply 30 days ago
- **WHEN** Obsidian starts
- **THEN** the history still lists that conversation

#### Scenario: Never keeps every conversation
- **GIVEN** the limit is Never, and a conversation had its last reply two years ago
- **WHEN** Obsidian starts
- **THEN** the history still lists that conversation

#### Scenario: The default applies to a vault that never set it
- **GIVEN** the saved settings do not hold "Delete conversations after", and a conversation that is not current had its last reply 100 days ago
- **WHEN** Obsidian starts with this version for the first time
- **THEN** "Delete conversations after" shows 90 days, and that conversation is deleted without a dialog

#### Scenario: Raising the limit deletes nothing
- **GIVEN** the limit is 90 days
- **WHEN** the user sets it to 365 days
- **THEN** no conversation is deleted and no dialog is shown

#### Scenario: A run is logged without content
- **GIVEN** the limit is 90 days, and two conversations are older than that
- **WHEN** Obsidian starts
- **THEN** the log holds one info line that names two deleted conversations and the limit of 90 days, and no title or message text
- **AND** a start with no conversation older than the limit adds no such line

### Requirement: The retention limit measures age from a conversation's last activity
A conversation's last activity SHALL be the latest of: the end of its last reply, the last edit or regenerate that removed messages from it, and its newest message, even one whose reply never ended. Renaming a conversation and adding a command block (chat-commands) SHALL NOT count as activity.

#### Scenario: An edit counts as activity
- **GIVEN** the limit is 30 days, and a conversation's last reply was 40 days ago, but 10 days ago the user confirmed an edit in it that removed messages
- **WHEN** Obsidian starts
- **THEN** the history still lists that conversation

#### Scenario: An interrupted reply counts as activity
- **GIVEN** the limit is 30 days, and a conversation's last finished reply was 40 days ago, but 10 days ago the user sent a message in it and Obsidian quit before the reply ended
- **WHEN** Obsidian starts
- **THEN** the history still lists that conversation

#### Scenario: A command block is not activity
- **GIVEN** the limit is 30 days, and a conversation's last reply was 40 days ago, and 10 days ago the user ran `/help` in it
- **WHEN** Obsidian starts
- **THEN** the history no longer lists that conversation

### Requirement: The retention limit is skipped on unreadable, newer or unmoved settings
The retention limit SHALL NOT delete any conversation at load when the plugin's saved settings could not be read or were saved by a newer version of the plugin, or when the move of conversations out of the settings file has not finished. When the user changes the limit while the plugin cannot save its settings, it SHALL NOT delete any conversation, and the setting SHALL show the saved value again.

#### Scenario: The settings file cannot be read
- **GIVEN** the plugin's saved settings file cannot be read, and a conversation that is not current had its last reply 200 days ago
- **WHEN** Obsidian starts
- **THEN** no conversation is deleted, and the history still lists that conversation

#### Scenario: The settings were saved by a newer version
- **GIVEN** the plugin's saved settings were written by a newer version of the plugin, and a conversation that is not current had its last reply 200 days ago
- **WHEN** Obsidian starts
- **THEN** no conversation is deleted, and the history still lists that conversation

#### Scenario: The move of conversations out of the settings file has not finished
- **GIVEN** the settings file still holds conversations that the move to the conversations folder could not finish, and a conversation that is not current had its last reply 200 days ago
- **WHEN** Obsidian starts
- **THEN** no conversation is deleted, and the history still lists that conversation

#### Scenario: The limit is changed while the settings cannot be saved
- **GIVEN** the plugin's saved settings were written by a newer version of the plugin, the limit shows Never, and a conversation not on screen had its last reply 200 days ago
- **WHEN** the user sets the limit to 30 days
- **THEN** no dialog is shown, no conversation is deleted, and the setting shows Never again

### Requirement: The retention limit spares conversations in use and ones it cannot write
The retention limit SHALL NOT delete the conversation a chat view shows, a conversation with a running reply, or the saved current conversation, however old it is. It SHALL NOT delete or change a conversation that could not be read or that a newer version of the plugin saved.

#### Scenario: The conversation on screen is older than the limit
- **GIVEN** the chat shows a conversation whose last reply was 200 days ago
- **WHEN** the user sets the limit to 90 days
- **THEN** the chat still shows that conversation, and the history still lists it

#### Scenario: The current conversation at load
- **GIVEN** the limit is 90 days, and the saved current conversation had its last reply 200 days ago
- **WHEN** Obsidian starts and the user opens the chat
- **THEN** the chat shows that conversation

#### Scenario: A conversation from a newer version
- **GIVEN** the limit is 30 days, and a conversation saved by a newer version of the plugin had its last reply 60 days ago
- **WHEN** Obsidian starts
- **THEN** that conversation's file is unchanged on disk

#### Scenario: A conversation that cannot be read
- **GIVEN** the limit is 30 days, and a conversation file was damaged by hand 60 days ago
- **WHEN** Obsidian starts
- **THEN** that file is unchanged on disk

### Requirement: Lowering the retention limit asks first
When the user picks a value of "Delete conversations after" that would delete conversations that exist now, the plugin SHALL ask first in a dialog that says how many conversations will be deleted, with Cancel and a warning-style Delete button. Delete SHALL save the value and delete them. Cancel SHALL keep the old value and show it in the setting. When the value would delete none, the plugin SHALL save it without a dialog.

#### Scenario: Lower the limit with old conversations
- **GIVEN** the limit is Never, and three conversations not on screen had their last reply more than 180 days ago
- **WHEN** the user sets the limit to 180 days
- **THEN** a dialog says that 3 conversations will be deleted
- **AND** after the user confirms, the history no longer lists the three conversations and the setting shows 180 days

#### Scenario: Cancel the dialog
- **GIVEN** the dialog asks whether to delete conversations after the user lowered the limit from 365 to 30 days
- **WHEN** the user clicks Cancel or presses Escape
- **THEN** the setting shows 365 days, no conversation is deleted, and after a restart the limit is still 365 days

#### Scenario: Lower the limit with nothing to delete
- **GIVEN** the limit is 365 days, and every conversation had a reply in the last 30 days
- **WHEN** the user sets the limit to 30 days
- **THEN** no dialog is shown, and the limit is saved as 30 days

### Requirement: A conversation keeps its selected agent
A conversation SHALL save its selected agent by name with its other fields, and SHALL have it again after a restart and in every chat view. A conversation saved without one, or with a value that is not text, SHALL load as "Chat" and SHALL otherwise load unchanged. The agent switch lines SHALL be saved with the conversation, SHALL NOT count as activity and SHALL NOT give it its title.

#### Scenario: After a restart
- **GIVEN** a conversation with `Researcher` selected
- **WHEN** the user restarts Obsidian and opens it from the history
- **THEN** `Researcher` is still selected

#### Scenario: A conversation saved by an earlier version
- **GIVEN** a conversation file saved before agents could be selected
- **WHEN** the plugin loads it
- **THEN** it shows its messages and has "Chat" selected

#### Scenario: A malformed value
- **GIVEN** a saved conversation whose agent field is the number `3`
- **WHEN** the plugin loads it
- **THEN** it loads with "Chat" and its messages

#### Scenario: A new conversation with only a switch
- **GIVEN** a new conversation without messages
- **WHEN** the user selects `Researcher` and sends nothing
- **THEN** the conversation is still empty, and is removed at the next load like any empty conversation

### Requirement: A conversation records whether its session ran a note agent
A conversation SHALL save whether its current Copilot session has run with a note agent, and SHALL have that record again after a restart. A conversation saved without the record, or with one that is not text, SHALL load as one whose session never ran a note agent.

#### Scenario: The session record after a restart
- **GIVEN** a conversation whose session ran with `Researcher`, then switched to "Chat"
- **WHEN** the user restarts Obsidian and sends a message in it
- **THEN** the resumed session is set back to the main agent before the message runs

#### Scenario: A conversation saved by an earlier version resumes plainly
- **GIVEN** a conversation file saved before agents could be selected, with a closed session
- **WHEN** the user sends a message in it
- **THEN** the session is resumed without asking Copilot to select or deselect an agent
