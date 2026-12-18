# chat-session Specification

## Purpose

Creates and runs Copilot sessions for conversations: sending prompts, streaming replies, cancelling turns, choosing the model and showing agent activity.

## Requirements

### Requirement: Sessions run in a plugin-owned working directory
The Copilot CLI process and every session the plugin creates SHALL use a dedicated working directory owned by the plugin, outside the vault, and never Obsidian's own process working directory. The location per OS is fixed by ADR 0009.

#### Scenario: Default location on macOS
- **WHEN** the plugin starts the Copilot CLI on macOS
- **THEN** the CLI and its sessions use `~/Library/Application Support/kinetic/workspace` as working directory

#### Scenario: Default location on Windows
- **WHEN** the plugin starts the Copilot CLI on Windows
- **THEN** the CLI and its sessions use `%LOCALAPPDATA%\kinetic\workspace` as working directory

#### Scenario: Default location on Linux
- **WHEN** the plugin starts the Copilot CLI on Linux
- **THEN** the CLI and its sessions use `$XDG_STATE_HOME/kinetic/workspace`, or `~/.local/state/kinetic/workspace` when `XDG_STATE_HOME` is not set

### Requirement: The working directory is created before the CLI starts
The plugin SHALL create the working directory if it does not exist before it starts the Copilot CLI. If the directory cannot be created, the plugin SHALL NOT start the CLI and SHALL show a notice that names the directory and the reason.

#### Scenario: First start
- **WHEN** the plugin starts and the working directory does not exist
- **THEN** the directory is created and the CLI starts in it

#### Scenario: Directory cannot be created
- **WHEN** the working directory cannot be created, for example because a parent folder is not writable
- **THEN** the CLI is not started
- **AND** a notice names the directory and the error

### Requirement: A chat turn has no fixed time limit
A chat turn SHALL run until the reply completes, the user cancels, the CLI reports an error, or the inactivity limit is reached. There SHALL be no limit on the total duration of a turn.

#### Scenario: Reply that takes longer than a minute
- **WHEN** the CLI keeps streaming a reply for more than 60 seconds
- **THEN** the reply streams to the end and is shown as complete, without an error

### Requirement: A chat turn ends after 5 minutes without activity
When the CLI has sent no event for a running turn for 5 minutes, the plugin SHALL stop the turn on the CLI and show an error in the message saying that Copilot did not respond for 5 minutes. While an approval card of the turn waits for the user, this limit SHALL be paused; when the last open card is answered, the 5 minutes SHALL start again.

#### Scenario: CLI stops responding
- **GIVEN** a chat turn is running
- **WHEN** no event arrives from the CLI for 5 minutes
- **THEN** the turn is stopped on the CLI
- **AND** the message keeps the text received so far and shows the inactivity error

#### Scenario: Slow but active reply
- **WHEN** the CLI sends at least one event every few minutes, for a total of more than 5 minutes
- **THEN** the turn is not stopped

#### Scenario: A card left open
- **GIVEN** an approval card of a running turn is open
- **WHEN** the user leaves it unanswered for 6 minutes and then allows the call
- **THEN** the turn was not stopped, and the call runs

#### Scenario: Silence after the card
- **GIVEN** the user answered the last open card
- **WHEN** no event arrives from the CLI for 5 minutes after the answer
- **THEN** the turn is stopped with the inactivity error

### Requirement: Cancel stops the chat turn on the CLI
When the user cancels a running chat turn, with the Stop button or with Escape in the chat input, the plugin SHALL deny every open approval card of the turn, stop the turn on the CLI, keep the text and the blocks received so far, show tool calls and sub-agents that were still running as stopped, mark the message as cancelled, and add nothing further to it.

#### Scenario: Cancel with the Stop button
- **GIVEN** a reply is streaming
- **WHEN** the user clicks Stop
- **THEN** the CLI is told to stop the turn
- **AND** the message keeps the text received so far, is marked as cancelled, and does not grow afterwards

#### Scenario: Cancel with Escape
- **GIVEN** a reply is streaming
- **WHEN** the user presses Escape in the chat input
- **THEN** the CLI is told to stop the turn
- **AND** the message keeps the text received so far, is marked as cancelled, and does not grow afterwards

#### Scenario: Cancel while a tool runs
- **GIVEN** a tool call of the reply is running
- **WHEN** the user cancels the turn
- **THEN** the tool's block shows it as stopped, the earlier blocks keep their status, and the message is marked as cancelled

#### Scenario: Cancel while a card is open
- **GIVEN** an approval card of the reply is open
- **WHEN** the user clicks Stop
- **THEN** the card's call is denied and does not run, the card shrinks to one line saying the turn was stopped, and the message is marked as cancelled

### Requirement: The chat shows a Stop button while a turn runs
While a chat turn runs, the button next to the chat input SHALL read Stop instead of Send and cancel the turn when clicked. After a cancel it SHALL stay disabled until the turn has ended, and then read Send again.

#### Scenario: Stop replaces Send during a turn
- **WHEN** the user sends a message
- **THEN** the button reads Stop and can be clicked until the turn ends

#### Scenario: Stop while the cancel is being confirmed
- **GIVEN** the user clicked Stop or pressed Escape
- **WHEN** the CLI has not yet confirmed the cancel
- **THEN** the button is disabled

#### Scenario: Send is back after the turn
- **WHEN** a turn completes, fails or is cancelled
- **THEN** the button reads Send and is enabled

### Requirement: Chat turns do not overlap
The plugin SHALL NOT start a new turn in a conversation until the previous turn has ended, including a cancelled turn that the CLI has not yet confirmed. Output of a turn SHALL appear only in that turn's message.

#### Scenario: Send right after cancel
- **GIVEN** the user cancelled a turn and the CLI has not yet confirmed
- **WHEN** the user types another message and presses Enter
- **THEN** the message is queued and no turn starts while the cancelled turn has not ended
- **AND** when the cancelled turn ends, the message stays in the queue as held and is not sent

#### Scenario: No output from an earlier turn
- **WHEN** the user sends a message after an earlier turn was cancelled
- **THEN** the new message shows only output of the new turn

### Requirement: A cancel the CLI does not confirm drops the session
When the CLI does not confirm a cancel within 10 seconds, the plugin SHALL end the turn, drop that conversation's session, and start a new session for the next message in that conversation.

#### Scenario: Cancel not confirmed
- **GIVEN** the user cancelled a turn
- **WHEN** the CLI has not confirmed after 10 seconds
- **THEN** the turn ends, the message is marked as cancelled, and sending is possible again
- **AND** the next message in that conversation runs in a new session

### Requirement: A failed chat turn shows the error and stays final
When the CLI reports an error for a running turn, the plugin SHALL keep the text and the blocks received so far, show the error below them, and ignore any later output for that turn.

#### Scenario: Error mid-reply
- **GIVEN** part of a reply has streamed
- **WHEN** the CLI reports an error for the turn
- **THEN** the message shows the partial text and the error
- **AND** the message does not change afterwards

#### Scenario: Error after a tool call
- **GIVEN** a reply shows a finished tool call
- **WHEN** the CLI reports an error for the turn
- **THEN** the tool's block stays, and the error is shown below it

### Requirement: The chat opens from the ribbon and commands
The plugin SHALL offer a ribbon icon and an "Open chat" command that open the chat view in the right sidebar, or focus it when it is already open, and a "Toggle chat" command that closes every open chat view, or opens one when none is open.

#### Scenario: Open the chat for the first time
- **GIVEN** no chat view is open
- **WHEN** the user clicks the chat ribbon icon or runs "Open chat"
- **THEN** a chat view opens in the right sidebar and gets focus

#### Scenario: Open an already open chat
- **GIVEN** a chat view is open
- **WHEN** the user runs "Open chat"
- **THEN** the existing chat view gets focus and no second view opens

#### Scenario: Toggle the chat
- **GIVEN** a chat view is open
- **WHEN** the user runs "Toggle chat"
- **THEN** every chat view closes, and running "Toggle chat" again opens one

### Requirement: The user sends a message from the chat input
Pressing Enter in the chat input, or clicking Send, SHALL send the input's text with surrounding whitespace removed, clear the input, and show the user's message followed by a reply placeholder. While a turn runs, Enter SHALL queue the text instead of sending it, and the button SHALL keep acting as Stop. Shift+Enter SHALL add a new line instead. An input that is empty or only whitespace SHALL send or queue nothing. Text that chat-commands handles as a command SHALL NOT be sent.

#### Scenario: Send with Enter
- **WHEN** the user types "Summarize this note" and presses Enter
- **THEN** the input is cleared, the message "Summarize this note" appears in the conversation, and a reply placeholder appears below it

#### Scenario: Enter while a turn runs
- **GIVEN** a reply is streaming
- **WHEN** the user types "Then list the open tasks" and presses Enter
- **THEN** the input is cleared and the message is shown as queued below the running reply
- **AND** no second turn starts, and the streaming reply is not changed

#### Scenario: New line with Shift+Enter
- **WHEN** the user presses Shift+Enter in the chat input
- **THEN** a new line is added to the input and nothing is sent

#### Scenario: Empty input
- **WHEN** the input holds only spaces and the user presses Enter
- **THEN** nothing is sent and no message appears

#### Scenario: Empty input while a turn runs
- **GIVEN** a reply is streaming
- **WHEN** the input holds only spaces and the user presses Enter
- **THEN** nothing is queued

#### Scenario: A command is not sent as a message
- **WHEN** the user types `/history` and presses Enter
- **THEN** the conversation picker opens, the input is cleared and no message appears in the conversation

#### Scenario: A command while a turn runs is not queued
- **GIVEN** a reply is streaming
- **WHEN** the user types `/rename Q4 plan` and presses Enter
- **THEN** the conversation is renamed, nothing is queued and the reply keeps streaming

#### Scenario: A leading space sends a slash as text
- **WHEN** the user types ` /history` and presses Enter
- **THEN** the message "/history" is sent as a prompt

### Requirement: The reply streams into the chat
While a reply streams, the chat SHALL show the text received so far rendered as Markdown and grow it as more arrives. Finished parts of the text SHALL keep their rendered form while later text arrives. A completed reply SHALL show rendered as Markdown; one without streamed text SHALL show the CLI's final message. While the chat shows the end, it SHALL keep showing it as a reply grows, also when its embeds load later; a user who scrolled up SHALL NOT be pulled down.

#### Scenario: Streaming reply
- **WHEN** the CLI streams a reply in several chunks
- **THEN** the reply message shows the text received so far after each chunk, rendered as Markdown
- **AND** once the reply completes it is shown rendered as Markdown

#### Scenario: A finished paragraph stays rendered
- **GIVEN** a reply has streamed a heading and a finished paragraph, and a second paragraph is still arriving
- **WHEN** more text arrives for the second paragraph
- **THEN** the heading and the first paragraph keep their rendered form, and only the second paragraph changes

#### Scenario: An open code block
- **WHEN** a reply streams a code block whose closing fence has not arrived yet
- **THEN** the received lines show as a code block

#### Scenario: Reply without streamed chunks
- **WHEN** the CLI completes a turn with a final message but sent no streamed text
- **THEN** the reply message shows that final message

#### Scenario: A reply whose embeds load late
- **GIVEN** the chat shows the end of the conversation
- **WHEN** a reply with two image embeds from the vault is shown and the images load after its text
- **THEN** once the images have loaded, the chat still shows the end of the conversation

#### Scenario: A reopened conversation with embeds in its replies
- **WHEN** the user reopens a conversation whose last replies embed images
- **THEN** once the images have loaded, the chat shows the end of the conversation

#### Scenario: A user who scrolled up stays where they are
- **GIVEN** the user scrolled up to read an earlier message
- **WHEN** a reply's embeds load and the reply grows
- **THEN** the chat stays where the user scrolled to

### Requirement: Each conversation has its own session
The plugin SHALL give each conversation its own Copilot session, opened when the conversation's next message is sent: a conversation that recorded no session gets a new one, created with the conversation's model; a conversation that recorded sessions resumes its last one. The session SHALL be reused for later messages in that conversation while it stays open. Different conversations SHALL NOT share a session.

#### Scenario: Follow-up question
- **GIVEN** the user sent a message in a conversation and the reply completed
- **WHEN** the user sends a follow-up message in the same conversation
- **THEN** it runs in the same session, so the model knows the earlier turn

#### Scenario: New conversation
- **GIVEN** a conversation has a session
- **WHEN** the user starts a new conversation and sends a message
- **THEN** that message runs in a new session

### Requirement: The user picks the model per conversation
The chat SHALL show a model picker below the input that lists the connection's model catalog and shows the current conversation's model. Choosing a model SHALL store it with the conversation and close its session, so the next message resumes the conversation's session with that model and the model still knows the earlier turns. The picker SHALL be disabled while a turn runs.

#### Scenario: Change the model
- **GIVEN** a conversation uses model Auto, has a session and its earlier turns mention the word "Heron"
- **WHEN** the user picks GPT in the model picker and asks which word was mentioned earlier
- **THEN** the conversation's saved model is GPT
- **AND** the message runs with GPT in the conversation's resumed session, so the reply can name "Heron"

#### Scenario: Picker during a turn
- **WHEN** a reply is streaming
- **THEN** the model picker cannot be changed until the turn has ended

#### Scenario: Catalog arrives after the chat opened
- **GIVEN** the chat view is open and the model catalog was empty
- **WHEN** the catalog loads
- **THEN** the picker lists the models and shows the conversation's model

### Requirement: A conversation whose model is not offered falls back to the first model
When the catalog does not contain the current conversation's model, the picker SHALL select the first model in the catalog, store it as the conversation's model, and close the conversation's session. When the conversation has messages, the chat SHALL show a notice once that names the old and the new model. When the catalog does contain it, the conversation and its session SHALL stay as they are, and no notice SHALL show.

#### Scenario: Model no longer offered
- **GIVEN** the current conversation uses a model that the refreshed catalog does not contain
- **WHEN** the catalog loads
- **THEN** the conversation's model becomes the first model in the catalog and is saved
- **AND** the next message runs in a new session

#### Scenario: The user is told about the fallback
- **GIVEN** the conversation on screen has messages and uses model "gpt-old", which the catalog no longer offers, and the catalog's first model is "Auto"
- **WHEN** the catalog loads
- **THEN** a notice names gpt-old as no longer offered and Auto as the model the conversation now uses
- **AND** when the same catalog loads again, no second notice shows

#### Scenario: A conversation without messages falls back silently
- **GIVEN** the user started a new conversation and sent nothing, and its model is not in the catalog
- **WHEN** the catalog loads
- **THEN** the conversation's model becomes the first model in the catalog, and no notice shows

#### Scenario: Model still offered
- **GIVEN** the current conversation uses model Auto and has a session
- **WHEN** a refreshed catalog that contains Auto loads
- **THEN** the conversation keeps Auto and its session, and no notice shows

### Requirement: A new conversation starts with the chat default model
The plugin SHALL offer the setting `defaultChatModel` ("Default chat model" in the settings tab's Chat section; a model id from the connection's model catalog; default `auto`), stored with the plugin options. A new conversation SHALL start with it; existing conversations keep their model. The field SHALL list the catalog's models, and a saved model that is not in the catalog SHALL still be shown as selected.

#### Scenario: Fresh install
- **GIVEN** no chat data has been saved, and the model catalog is empty or contains `auto`
- **WHEN** the chat view opens and creates its first conversation
- **THEN** the conversation's model is `auto`

#### Scenario: Change the default chat model
- **GIVEN** the chat shows a conversation that uses `auto`
- **WHEN** the user sets "Default chat model" to GPT in the settings tab and starts a new conversation
- **THEN** the new conversation uses GPT, without a restart
- **AND** the earlier conversation still uses `auto`

#### Scenario: Saved chat model not in the catalog
- **GIVEN** `defaultChatModel` holds a model id that the current catalog does not contain
- **WHEN** the user opens the settings tab
- **THEN** the "Default chat model" field shows that model id as selected

### Requirement: Without a running Copilot the reply says why
A message sent while Copilot is starting, a start is queued or a Reconnect is under way SHALL wait as runtime-connection specifies, with a reply that says Copilot is starting. In any other state where Copilot is not running, the plugin SHALL show the user's message, clear the input, create no session, and fail the reply with a note and a notice that say why Copilot is not running and what to do, such as using Reconnect.

#### Scenario: CLI not found at start
- **GIVEN** no Copilot CLI was found when the plugin started
- **WHEN** the user types a message and presses Enter
- **THEN** the user's message appears in the conversation and the input is cleared
- **AND** the reply fails with a note that Copilot isn't running, with the reason, pointing to Reconnect, and a notice says the same
- **AND** no session is created

#### Scenario: Signed out
- **GIVEN** the Copilot CLI is running but not signed in
- **WHEN** the user sends a message
- **THEN** the user's message appears, no session is created, and the reply fails with a note that says to sign in with copilot login and then use Check again

#### Scenario: Message while Copilot starts
- **GIVEN** Copilot is starting
- **WHEN** the user sends a message
- **THEN** the user's message appears and the reply says that Copilot is starting
- **AND** once Copilot is ready, the message is sent and the reply streams

### Requirement: A session that cannot be created fails the turn and is retried
When the session for a conversation cannot be created, the turn SHALL fail: the reply message SHALL show an error and a notice SHALL show it. The next message in that conversation SHALL try to create a session again.

#### Scenario: Session creation fails
- **GIVEN** a connection exists but the CLI rejects creating a session
- **WHEN** the user sends a message
- **THEN** the user's message stays in the conversation and the reply shows an error
- **AND** sending is possible again, and the next message tries to create a new session

### Requirement: Closing the chat view ends its sessions
When a chat view closes, including when the plugin unloads, the plugin SHALL deny every open approval card of the view, cancel a turn that is still running and close every session of the view once that turn has ended or after 2 seconds. The reply SHALL keep its text, be saved as cancelled and never as completed, and show its running blocks as cancelled because the chat closed. Other chat views SHALL keep running.

#### Scenario: Close the chat while a reply streams
- **GIVEN** a reply is streaming in a chat view
- **WHEN** the user closes that chat view
- **THEN** the turn is cancelled on the CLI and the view's sessions are closed
- **AND** when the user opens the chat again, the reply shows the text received so far and is marked as cancelled

#### Scenario: Close the chat while a tool runs
- **GIVEN** a tool call of the reply is running in a chat view
- **WHEN** the user closes that chat view
- **THEN** the saved reply shows the tool's block as stopped with "cancelled: chat closed", and is marked as cancelled

#### Scenario: Close the chat while a card is open
- **GIVEN** an approval card is open in a chat view
- **WHEN** the user closes that chat view
- **THEN** the card's call is denied and does not run, and the view's sessions are closed

#### Scenario: The CLI does not confirm the cancel
- **GIVEN** a reply is streaming in a chat view
- **WHEN** the user closes that chat view and the CLI does not confirm the cancel
- **THEN** the view's sessions are closed after 2 seconds, and the reply is saved as cancelled, not as completed

#### Scenario: The plugin unloads while a reply streams
- **GIVEN** a reply is streaming in a chat view
- **WHEN** the plugin unloads
- **THEN** the turn is cancelled and the view's sessions are closed
- **AND** the reply is never saved as completed

#### Scenario: Another chat view keeps running
- **GIVEN** two chat views are open and a reply is streaming in each
- **WHEN** the user closes one of them
- **THEN** the reply in the other view keeps streaming and completes

### Requirement: The reply shows the agent's work as a timeline
A reply SHALL show what the agent does, in the order it happens: its text, its tool calls, its sub-agents, its reasoning when the model sends any, and notes about how the turn went. Each part SHALL appear while the turn runs, as soon as the CLI reports it, and SHALL keep its place when later parts arrive. Text written in separate model steps SHALL show as separate paragraphs, not run together.

#### Scenario: Text, a tool call, then more text
- **GIVEN** the user asks something the agent first comments on, then tries to read a file for, then answers
- **WHEN** the turn runs
- **THEN** the reply shows the first text, then a block for the file read, then the answer below it, in that order

#### Scenario: Activity before the first text
- **WHEN** the agent calls a tool before it writes any text
- **THEN** the tool's block appears while it runs, before any text is shown

#### Scenario: A tool result the CLI reports without its start
- **WHEN** the CLI reports the end of a tool call the chat has not seen start
- **THEN** the reply still shows a block for that call, with its result

### Requirement: Tool calls show as compact blocks that expand
Each tool call SHALL show as one row with its state (running, or how it ended), its name, its title or an argument summary, the MCP server for an MCP tool, its short reason when it did not succeed, and its duration once it ends. Clicking the row, outside a link in it, SHALL expand it to show the arguments, main argument first, and the output or the full reason. Output longer than the display limit SHALL be cut and offer "Show all"; a diff SHALL show as a diff.

#### Scenario: A running tool
- **WHEN** the agent starts a tool call
- **THEN** a row with a running status, the tool's name and its title appears in the reply

#### Scenario: Expand a finished call
- **GIVEN** a tool call has succeeded
- **WHEN** the user clicks its row
- **THEN** the row expands and shows the call's arguments and its output
- **AND** clicking the row again collapses it

#### Scenario: Long output
- **GIVEN** an expanded tool call whose output is longer than the display limit
- **THEN** the output is cut and a "Show all" control is shown
- **AND** clicking "Show all" shows the whole output

#### Scenario: An MCP tool
- **WHEN** the agent calls a tool of an MCP server
- **THEN** the row names the MCP server next to the tool

#### Scenario: A click on a link in the row
- **GIVEN** a collapsed tool row whose path links to a file
- **WHEN** the user clicks the link
- **THEN** the file opens and the row stays collapsed

### Requirement: A denied tool call shows as denied, with the reason
A tool call that the user or the policy did not allow to run SHALL show as denied, not as failed, with who denied it on its row and the reason when expanded. A call the plugin refused SHALL show as refused, not as denied.

#### Scenario: A call the user denied
- **GIVEN** the user denied a web fetch with the comment "not needed"
- **WHEN** the user expands the fetch's block
- **THEN** the block shows the fetch as denied by the user, with "not needed" as the reason

#### Scenario: A file read under the deny-all policy
- **GIVEN** chat does not offer the built-in file tools, and the deny-all rule now covers only requests for tools the plugin does not offer
- **WHEN** a request to read a file reaches the plugin anyway and is denied without a card
- **THEN** the reply shows the file read as denied, with "not allowed: <reason>" on its row
- **AND** expanding it shows that tools are not available in this plugin

### Requirement: Calls in a row of the same MCP tool fold into one row
Two or more calls of the same tool of the same MCP server, with nothing else between them, SHALL show as one row with the tool's name and the number of calls. Expanding that row SHALL show each call as its own block.

#### Scenario: Three searches in a row
- **WHEN** the agent calls the same MCP search tool three times in a row
- **THEN** the reply shows one row for that tool with the count 3
- **AND** expanding it shows the three calls

#### Scenario: A call in between
- **WHEN** the agent calls an MCP tool, then another tool, then the first MCP tool again
- **THEN** the reply shows three rows

### Requirement: Sub-agent work is grouped under its sub-agent
When the agent hands work to a sub-agent, the reply SHALL show one block for the sub-agent with its name, its status and its duration, and the sub-agent's own text and tool calls SHALL show nested inside that block, not in the main timeline. A sub-agent that did not succeed SHALL show its short reason on its row, as a tool call does.

#### Scenario: A delegated task
- **WHEN** the agent starts a sub-agent that writes a short answer
- **THEN** the reply shows a block with the sub-agent's name and a running status
- **AND** the sub-agent's answer shows inside that block when it arrives
- **AND** the block shows the sub-agent as finished, with its duration, when it ends

#### Scenario: A sub-agent that fails
- **WHEN** a sub-agent ends with an error
- **THEN** its block shows it as failed, with the error's first line on its row
- **AND** expanding it shows the whole error

### Requirement: Reasoning shows collapsed, only when the model sends it
When the model sends reasoning, the reply SHALL show one collapsed line "Thought for N s", where N is the time from the first to the last piece of that reasoning in whole seconds, and at least 1. Expanding it SHALL show the reasoning text. A reply whose model sends no reasoning SHALL show no reasoning line.

#### Scenario: A reasoning model
- **WHEN** the model sends reasoning for 3 seconds before it answers
- **THEN** the reply shows the line "Thought for 3 s" above the answer, collapsed
- **AND** clicking it shows the reasoning text

#### Scenario: No reasoning
- **WHEN** the model answers without sending reasoning
- **THEN** the reply shows no reasoning line

### Requirement: The chat shows a status line
Below the conversation the chat SHALL show a status line. While a turn runs it SHALL show that the turn is working, what the agent says it is doing ("Working" when it says nothing), the time since the message was sent, and "Esc to stop". When no turn runs it SHALL show the conversation's model and, once known, the share of the model's context window the conversation uses. A part the CLI gave no data for SHALL be hidden.

#### Scenario: A running turn
- **WHEN** a turn has run for 12 seconds and the agent reported that it is reading files
- **THEN** the status line shows a working indicator, what the agent is doing, "12 s" and "Esc to stop"

#### Scenario: Nothing reported
- **WHEN** a turn runs and the agent has reported nothing about what it is doing
- **THEN** the status line shows "Working"

#### Scenario: Idle after a turn
- **GIVEN** a turn ended and the CLI reported that the conversation uses 30,000 of 200,000 tokens
- **THEN** the status line shows the conversation's model and "15%" context use

#### Scenario: Context use not known
- **GIVEN** the chat has just opened and no turn has run in this session
- **THEN** the status line shows the model and no context use

### Requirement: The chat shows the agent's todo list
When the agent keeps a todo list in a conversation, the chat SHALL show it as a checklist above the status line, with each item's title and status (pending, in progress or done), and SHALL update it when the agent changes the list. When a new prompt starts or its Copilot session reopens and every item shown is done, the chat SHALL hide them; later items, or a hidden item taken up again, show. When the list cannot be read, the chat SHALL hide the checklist for that session and go on without it.

#### Scenario: A three-step task
- **WHEN** the agent creates a todo list with three items and later marks them done
- **THEN** the checklist shows the three items, first unchecked, then checked

#### Scenario: A finished list stays until the next prompt
- **GIVEN** the agent marked every item of its todo list done and the reply ended
- **THEN** the checklist still shows the items, all checked

#### Scenario: A finished list is hidden at the next prompt and the new list shows alone
- **GIVEN** the checklist shows three items, all checked, in a conversation with "Chat" or a note agent
- **WHEN** the user sends the next prompt
- **THEN** the checklist is hidden
- **AND WHEN** the agent then creates a todo list with two items
- **THEN** the checklist shows only those two items

#### Scenario: A half-done list keeps showing at the next prompt
- **GIVEN** the checklist shows three items, two checked and one pending
- **WHEN** the user sends the next prompt
- **THEN** the checklist still shows all three items

#### Scenario: A hidden item taken up again
- **GIVEN** a finished list was hidden at the user's last prompt
- **WHEN** the agent sets one of its items back to in progress
- **THEN** the checklist shows that item, and not the other hidden items

#### Scenario: A reopened conversation whose list is finished
- **GIVEN** a conversation whose agent finished its todo list, and whose Copilot session was closed (for example after a restart)
- **WHEN** the user sends a message in the conversation and its session is resumed
- **THEN** the finished list is not shown, and items the agent adds in that turn show on their own

#### Scenario: The list cannot be read
- **WHEN** reading the todo list fails
- **THEN** no checklist is shown for the rest of that session, the reply is not affected, and the failure is logged

### Requirement: The conversation shows as one column on a line of markers
The chat SHALL show the conversation as one column at the full width of the chat view, with no message aligned to the right. A vertical line SHALL run along the left of each reply, with a marker for each part: text a neutral marker; tool calls, sub-agents, reasoning and notes their status. The line SHALL break at each user message, so each turn has its own segment. The user's message SHALL be set apart by a background and SHALL have no marker.

#### Scenario: A reply with only text
- **GIVEN** the user asked a question the agent answers without tools
- **WHEN** the reply is shown
- **THEN** the reply's text runs at the full width of the chat, with a neutral marker on the line next to it

#### Scenario: A reply with a denied tool call and a sub-agent
- **WHEN** a reply shows text, a denied tool call, a sub-agent and more text
- **THEN** each of the four parts has its own marker on the same line, in that order, and the tool call's marker shows it was denied

#### Scenario: The user's message
- **WHEN** the user sends a message
- **THEN** it shows at the full width of the column, on a background of its own, with no marker and not aligned to the right
- **AND** the line of the reply above it ends before it, and the line of the next reply starts below it

#### Scenario: A cancelled reply
- **GIVEN** the user cancelled a reply after a paragraph streamed
- **THEN** the paragraph and the cancel note each have a marker on the line, and the note's marker shows the reply was stopped

### Requirement: Each message shows its time
Each reply SHALL show the time it started below it, in compact and in verbose, without the pointer over it. The user's message SHALL show the time it was sent below its text, inside the message, without the pointer over it. Both times SHALL end at the same right edge.

#### Scenario: Reply time in verbose
- **GIVEN** the chat shows a reply in verbose
- **THEN** the reply shows the time it started below it, next to its duration and tokens, without the pointer over it

#### Scenario: The user's message time
- **GIVEN** the chat shows a message the user sent
- **THEN** the time it was sent shows below its text, inside the message, without the pointer over it

### Requirement: The user switches the transcript between compact and verbose
The chat SHALL show the transcript compact by default. A toolbar button and the command "Toggle verbose transcript" (no default hotkey) SHALL switch the chat view between compact and verbose. Verbose SHALL also show the start time of each block, each reply's duration and tokens when known, all of a tool call's arguments, and reasoning expanded. The choice SHALL apply to that chat view until it closes, and SHALL NOT be saved.

#### Scenario: Switch to verbose
- **GIVEN** the chat shows a reply with a tool call and reasoning in compact form
- **WHEN** the user clicks the verbose button in the toolbar
- **THEN** the reply shows the start time of each block, its duration and tokens, the reasoning text and every argument of the tool call

#### Scenario: Message times in compact
- **GIVEN** the chat shows the transcript compact
- **THEN** each reply shows the time it started below it, and the user's message shows the time it was sent

#### Scenario: Command
- **WHEN** the user runs "Toggle verbose transcript" from the command palette
- **THEN** the chat view switches between compact and verbose

#### Scenario: Reopen the chat
- **GIVEN** the user switched a chat view to verbose
- **WHEN** the chat view is closed and opened again
- **THEN** it shows the transcript compact

### Requirement: A part of the transcript that fails to render does not break the chat
When one part of a reply cannot be shown, the chat SHALL show an error line in its place, keep showing every other part, and keep accepting messages. When Markdown cannot be rendered, the text SHALL show as plain text instead.

#### Scenario: One block fails
- **WHEN** showing one tool block throws an error
- **THEN** that block shows an error line, the rest of the reply is shown, and the next message can be sent

#### Scenario: Markdown fails
- **WHEN** rendering a text part as Markdown fails
- **THEN** the text shows as plain text

### Requirement: Chat turns are logged without their content
For each chat turn the plugin SHALL log, from `chat-session` at info, that it started and how it ended: its status, its duration, the number of tool calls and of denied calls, the number of refused calls when there are any, and the tokens when known. Prompt text, reply text, reasoning, tool arguments and tool output SHALL NOT be logged at info; tool arguments and output MAY be logged at debug, after redaction.

#### Scenario: A turn at level info
- **GIVEN** "Log level" is info
- **WHEN** a turn with two tool calls, one of them denied, completes
- **THEN** the log has a `chat-session` line that the turn started and one that it completed, with its duration, "2 tool calls" and "1 denied"
- **AND** the log holds neither the prompt nor the reply text

#### Scenario: A tool event out of order
- **WHEN** the CLI reports progress for a tool call the chat has not seen start
- **THEN** the log has a `chat-session` warning naming the tool call id

### Requirement: Links to notes in the chat behave as in Obsidian
A wikilink or Markdown link to a note in a chat message SHALL look and act as in Obsidian's reading view. An embedded note SHALL show as a link with its shortest unique label; vault images, audio and video SHALL show embedded. Links SHALL resolve from the vault root. Cmd/Ctrl-click or a middle click SHALL open a new tab. With page preview on, hovering SHALL show the preview. An agent's link to an existing note, unlabelled or labelled with its path, SHALL show its shortest unique label.

#### Scenario: Click a note link
- **GIVEN** a reply contains a link to the note "SQL Guide"
- **WHEN** the user clicks the link
- **THEN** the note "SQL Guide" opens in the current tab

#### Scenario: A link with an alias
- **GIVEN** a reply contains a link to the note "Projects/Plan" shown as "the plan"
- **THEN** the reply shows "the plan" as a link
- **AND** clicking it opens "Projects/Plan"

#### Scenario: A link to a heading or a block
- **GIVEN** a reply contains a link to the heading "Agenda" of the note "Meeting notes", and one to a block of that note
- **WHEN** the user clicks either link
- **THEN** "Meeting notes" opens at that heading or block

#### Scenario: An embedded note
- **GIVEN** the vault has `Projects/Plan.md` and no other note named "Plan", and a reply contains `![[Projects/Plan]]`
- **WHEN** the reply is shown
- **THEN** it shows "Plan" as a link and nothing of the note's content
- **AND** clicking the link opens the note

#### Scenario: An embedded note with a remote image
- **GIVEN** the note "Plan" holds an image from a web address
- **WHEN** a reply that embeds "Plan" is shown
- **THEN** nothing is requested from that address

#### Scenario: An embedded image from the vault
- **GIVEN** the vault has `Files/chart.png`
- **WHEN** a reply contains `![[Files/chart.png]]` and `![Chart](Files/chart.png)`
- **THEN** the reply shows the image twice

#### Scenario: A Markdown link to a note in a reply
- **GIVEN** a reply contains a Markdown link to `Folder/My%20Note.md` and the vault has the note "Folder/My Note.md"
- **WHEN** the user clicks the link
- **THEN** "Folder/My Note.md" opens

#### Scenario: Open in a new tab
- **GIVEN** a message contains a link to a note
- **WHEN** the user clicks it with Cmd/Ctrl held, or with the middle mouse button
- **THEN** the note opens in a new tab

#### Scenario: Preview on hover
- **GIVEN** page preview is on and a message contains a link to a note
- **WHEN** the user hovers the link with Cmd/Ctrl held
- **THEN** the note's preview is shown

#### Scenario: A reopened conversation with another note active
- **GIVEN** a saved reply links "Plan", and the vault has both "Plan.md" and "Archive/Plan.md"
- **WHEN** the user reopens the conversation while a note in "Archive" is active and clicks the link
- **THEN** the same note opens as when the reply was first shown, resolved from the vault root and not from the active note

#### Scenario: An external link
- **GIVEN** a reply contains a link to `https://obsidian.md`
- **WHEN** the user clicks it
- **THEN** it behaves as an external link in Obsidian and opens no note

#### Scenario: A Markdown link to a note in the user's message
- **GIVEN** the vault has the note "Projects/Plan.md"
- **WHEN** the user sends "See [the plan](Projects/Plan.md)" and clicks "the plan"
- **THEN** "Projects/Plan.md" opens

#### Scenario: An agent's full-folder link without a label
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and `Archive/Pipapo.md`
- **WHEN** a reply contains `[[Tools/File Formats/Pipapo]]` and `[[Archive/Pipapo]]`
- **THEN** the reply shows "File Formats/Pipapo" and "Archive/Pipapo", each a link to its own note

#### Scenario: An agent's link to a heading without a label
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo"
- **WHEN** a reply contains `[[Tools/File Formats/Pipapo#Goals]]`
- **THEN** the reply shows "Pipapo > Goals" as a link that opens the note at "Goals"

#### Scenario: An agent's link with its own label, or to a note that does not exist
- **GIVEN** the vault has `Projects/Plan.md` and no note "Ideas"
- **WHEN** a reply contains `[[Projects/Plan|the plan]]` and `[[Ideas]]`
- **THEN** the reply shows "the plan" and "Ideas" as before

#### Scenario: An agent's link without a label in a table
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo"
- **WHEN** a reply has a table with a cell holding `[[Tools/File Formats/Pipapo]]`
- **THEN** the cell shows "Pipapo" as a link and the table keeps its columns

#### Scenario: A Markdown link labelled with its own path
- **GIVEN** the vault has `Projects/Plan.md` and no other note named "Plan"
- **WHEN** a reply contains `[Projects/Plan.md](Projects/Plan.md)` and `[the plan](Projects/Plan.md)`
- **THEN** the reply shows "Plan" for the first and "the plan" for the second, each a link that opens `Projects/Plan.md`

### Requirement: Starting another conversation ends the running turn
When the user starts a new conversation while a turn of the current conversation runs, with or without an open approval card, the plugin SHALL deny the turn's open approval cards and cancel the turn before the new conversation starts, and close the conversation's session once the turn has ended. The ended reply SHALL stay with the earlier conversation, marked as cancelled, and SHALL NOT appear in the new one. Queued messages SHALL move into the input as with Up and SHALL NOT be sent.

#### Scenario: New conversation while a card waits
- **GIVEN** an approval card is open in the current conversation
- **WHEN** the user starts a new conversation
- **THEN** the card's call is denied and does not run, the earlier turn is marked as cancelled, and the new conversation starts empty

#### Scenario: New conversation while a reply streams
- **GIVEN** a reply is streaming and no approval card is open
- **WHEN** the user starts a new conversation
- **THEN** the turn is cancelled on the CLI and the new conversation starts empty
- **AND** the earlier conversation's saved reply keeps the text received so far and is marked as cancelled
- **AND** once the CLI has confirmed the cancel, the button reads Send and the earlier conversation's session is closed

#### Scenario: New conversation with queued messages
- **GIVEN** a reply is streaming and two messages are queued
- **WHEN** the user starts a new conversation
- **THEN** both messages are in the input, in the order they were queued, separated by a blank line
- **AND** no queued message is shown and neither is sent

### Requirement: A link to a note that does not exist shows as unresolved
A note link in a chat message whose note does not exist SHALL show as unresolved, as in Obsidian, and clicking it SHALL create the note and open it, as in reading view. A link's resolved or unresolved look SHALL reflect the vault when the message was shown; a click SHALL act on the vault as it is when clicked.

#### Scenario: A link to a note that does not exist
- **GIVEN** the vault has no note "Ideas"
- **WHEN** a reply or the user's message contains a link to "Ideas"
- **THEN** the link shows as unresolved, as in Obsidian
- **AND** clicking it creates the note "Ideas" and opens it

#### Scenario: The note is created after the message was shown
- **GIVEN** a reply shows an unresolved link to "Ideas"
- **WHEN** the note "Ideas" is created and the user then clicks the link
- **THEN** the existing note "Ideas" opens and no second note is created
- **AND** when the conversation is shown again, the link shows as resolved

### Requirement: A tool call's path to a vault file links to it
When a tool call's main argument names an existing vault file, by path or by a note link, the row and the expanded arguments SHALL link to that file. The row SHALL show a note by its label and another file as its shortened path; the expanded arguments SHALL show the argument as written. Other arguments SHALL show as text, except a path to a missing note. Clicking such a link SHALL never create a file: when the file is gone, the chat SHALL say that the note or file was not found.

#### Scenario: A tool reads a vault note
- **GIVEN** the vault has "notes/today.md"
- **WHEN** the agent calls a tool with "notes/today.md" as its main argument
- **THEN** the row shows "today" as a link to "notes/today.md"
- **AND** clicking it opens the note without expanding the row
- **AND** the expanded arguments show "notes/today.md"

#### Scenario: A tool reads a vault note by its link
- **GIVEN** the vault has "notes/today.md", and Obsidian resolves `[[today]]` to it
- **WHEN** the agent calls a tool with `[[today|the day]]` as its main argument
- **THEN** the row shows "today" as a link to "notes/today.md", without brackets and without "the day"
- **AND** the expanded arguments show `[[today|the day]]`

#### Scenario: A tool reads one of two notes with the same name
- **GIVEN** the vault has "notes/today.md" and "archive/today.md"
- **WHEN** the agent calls a tool with "notes/today.md" as its main argument
- **THEN** the row shows "notes/today" as a link to "notes/today.md"

#### Scenario: A tool reads a vault file that is not a note
- **GIVEN** the vault has "assets/photo.png"
- **WHEN** the agent calls a tool with that path as its main argument
- **THEN** the row's shortened path is a link to "assets/photo.png"

#### Scenario: A path outside the vault
- **WHEN** the agent calls a tool with a path outside the vault folder
- **THEN** the row shows the shortened path as text

#### Scenario: A link to nothing
- **WHEN** the agent calls a tool with `[[Missing]]` as its main argument, and no note resolves from it
- **THEN** the row shows `[[Missing]]` as text

#### Scenario: The file was removed after the row was shown
- **GIVEN** a tool row links "notes/today.md"
- **WHEN** the file is deleted and the user then clicks the link
- **THEN** the chat says that the note was not found, naming it by its label "today" as text
- **AND** no file is created

#### Scenario: A file that is not a note was removed after the row was shown
- **GIVEN** a tool row links "assets/photo.png"
- **WHEN** the file is deleted and the user then clicks the link
- **THEN** the chat says that the file was not found, naming it by its path "assets/photo.png"
- **AND** no file is created

### Requirement: Chat sessions are told whether they may change notes
Every chat session SHALL get a system message saying that it is an assistant inside Obsidian that reads, lists and searches notes with the vault tools, that notes are Obsidian Flavored Markdown, and that every note it mentions is written as a wikilink. With "Agents can change notes" on when the session is created, it SHALL say that the agent changes notes only with the vault write tools, each approved by the user. With it off, it SHALL say that the agent never creates, changes or saves files.

#### Scenario: Note changes on
- **GIVEN** "Agents can change notes" is on
- **WHEN** a chat session is created
- **THEN** its system message tells the model that it can read, list and search notes with the vault tools, and to change notes only with the vault write tools, each change approved by the user

#### Scenario: Ask for an edit
- **GIVEN** "Agents can change notes" is off
- **WHEN** a chat session is created
- **THEN** its system message tells the model that it can read, list and search notes with the vault tools, that it never creates, changes or saves files, and to give the changed content in its reply for the user to apply
- **AND** it names no vault write tool

#### Scenario: Notes are named by links
- **WHEN** a chat session is created, with "Agents can change notes" on or off
- **THEN** its system message tells the model, without a condition, to write every note it mentions anywhere in its reply as an Obsidian wikilink with the note's full path from the vault root and without `.md`, exactly as the vault tools give it, with the example `[[Projects/Plan]]`; never as a vault path, never as a bare note name and never inside backticks or code
- **AND** to link a heading as `[[Folder/Note#Heading]]` with the heading text exactly as written in the note; to link a block as `[[Folder/Note#^block-id]]`; to give other link text as `[[Folder/Note|shown text]]`, but not inside a table; never to write a Markdown link such as `[text](#anchor)` or `[text](Note.md)` for a note; to link a heading or block only when it has seen that heading or block in the note's text; and to write folders as paths

#### Scenario: The Notes Explorer gets the same rule
- **WHEN** a chat session is created
- **THEN** the Notes Explorer sub-agent's prompt holds the same link rule as the system message

#### Scenario: Note content is Obsidian Flavored Markdown
- **WHEN** a chat session is created, with "Agents can change notes" on or off
- **THEN** its system message tells the model that notes are Obsidian Flavored Markdown, for everything written into a note and for note content given in a reply; to put properties in YAML frontmatter at the very top between `---` lines, with `tags` and `aliases` as lists; to write tags as `#tag` or `#parent/child`; to embed with full-folder links such as `![[Projects/Plan]]`, `![[Projects/Plan#Goals]]` or `![[image.png]]`, with no bare `![[Note]]` example; to write callouts as `> [!note] Title`; never to wrap a note's text in a code fence; and, when editing, to keep the note's existing conventions

### Requirement: A tool block shows how a call ended and why, whatever the route
A finished tool call or sub-agent SHALL show how it ended: succeeded, failed, refused by the plugin, denied by the user, denied by policy, or cancelled. Its look SHALL depend only on that ending, never on how the ending was reported. Every ending other than succeeded SHALL show a short reason on its row, and the full text SHALL show only when the block is expanded.

#### Scenario: Succeeded
- **WHEN** a tool call succeeds
- **THEN** its block shows a green check and no reason

#### Scenario: A refused read and a refused write look the same
- **WHEN** the agent reads `.obsidian/app.json`, and then creates `.obsidian/Notes.md`
- **THEN** both blocks show a red cross, the read's row reads "refused: config", and the write's row reads "refused: config"
- **AND** neither block shows the denied icon

#### Scenario: A failed call
- **WHEN** an MCP tool call fails with a long error message
- **THEN** its block shows a red cross and the message's first line on its row, in the error colour
- **AND** expanding it shows the whole message

#### Scenario: Denied by the user
- **WHEN** the user denies a card with the comment "keep it"
- **THEN** the call's block shows the denied icon and "denied by you" on its row
- **AND** expanding it shows "keep it"

#### Scenario: Denied by policy
- **WHEN** a request the plugin does not offer is denied without a card
- **THEN** the call's block shows the denied icon and "not allowed: <reason>" on its row

#### Scenario: Cancelled with a card open
- **GIVEN** a card is open
- **WHEN** the user presses Stop
- **THEN** the call's block shows a muted marker and "cancelled: turn stopped", however the Copilot CLI reports the end of the call

#### Scenario: Cancelled by another conversation
- **GIVEN** a card is open
- **WHEN** the user starts a new conversation
- **THEN** the call's block in the earlier conversation shows "cancelled: conversation switched"

#### Scenario: A denied sub-agent start
- **WHEN** the user denies the card for starting a sub-agent
- **THEN** the call's block shows the denied icon and "denied by you"

#### Scenario: Note changes off
- **GIVEN** "Agents can change notes" was turned off while the conversation was open
- **WHEN** the agent edits a note
- **THEN** its block shows a red cross and "refused: note changes off", not the denied icon

#### Scenario: The full text shows once
- **WHEN** a call is refused
- **THEN** its collapsed row shows only the short reason
- **AND** expanding it shows the full refusal, without "The user rejected this tool call"

#### Scenario: Inside a sub-agent
- **WHEN** a tool call inside a sub-agent's block is refused
- **THEN** that block shows a red cross and "refused: <reason>", as it would outside the sub-agent

### Requirement: A new chat session's system message is logged by its kind, not its text
When a chat session is created or resumed, the plugin SHALL log from `chat-session` at debug one line with the conversation, the model, the system message's kind and length, the plugin tool count, the sub-agents with any tools the session's filter removed, the invalid agent note count, the hidden built-ins, and the instruction notes with path, size and status. It SHALL NOT contain the system message, a sub-agent's prompt or description, or a note's text.

#### Scenario: A session is created at level debug
- **GIVEN** "Log level" is debug
- **WHEN** a chat session is created with "Agents can change notes" on
- **THEN** the log has one `chat-session` debug line "Session created" with the conversation, the model, `read-write`, the message's length, the tool count 7, the sub-agent `notes-explorer` and the hidden built-in `explore`
- **AND** the log holds none of the system message's text and none of the sub-agent's prompt

#### Scenario: Note changes off at level debug
- **GIVEN** "Log level" is debug
- **WHEN** a chat session is created with "Agents can change notes" off
- **THEN** the "Session created" line names `read-only`, the tool count 3, the sub-agent `notes-explorer` and the hidden built-in `explore`

#### Scenario: Agent notes at level debug
- **GIVEN** "Log level" is debug, "Agents can change notes" is off, a valid note agent `writer` with `tools: [read, edit]` and one invalid agent note
- **WHEN** a chat session is created
- **THEN** the "Session created" line names the sub-agents `notes-explorer` and `writer`, the invalid count 1, and `vault_create_note`, `vault_edit_note`, `vault_append_note` and `vault_move_note` as removed from `writer`
- **AND** the line holds neither agent's prompt or description

#### Scenario: The kind of system message
- **WHEN** a chat session is created
- **THEN** the line names `read-write` when the session got the message with note changes on, `read-only` when it got the message with note changes off, and `other` otherwise

#### Scenario: Instructions from the note at level debug
- **GIVEN** "Log level" is debug, `AGENTS` holds 1,200 characters and `Kinetic/instructions/A` 30,000 characters
- **WHEN** a chat session is created or resumed
- **THEN** the "Session created" line names `AGENTS.md` with 1,200 as used and `Kinetic/instructions/A.md` with 30,000 as left out
- **AND** the log holds none of the notes' text

#### Scenario: No instructions at level debug
- **GIVEN** "Log level" is debug, the vault root has no note `AGENTS` and the instructions folder holds no note
- **WHEN** a chat session is created
- **THEN** the "Session created" line says the session got no instructions

#### Scenario: Level info
- **GIVEN** "Log level" is info
- **WHEN** a chat session is created
- **THEN** the log has no "Session created" line

### Requirement: Messages typed while a turn runs wait in a queue
A message queued while a turn runs SHALL be shown below the running reply and above the input, in the conversation's column, in the order queued, as a muted block marked as queued. It SHALL keep the selection that was attached to the input when it was queued, and the input SHALL lose that selection as on send. A queued message SHALL NOT be part of the saved conversation until it is sent.

#### Scenario: Two messages queued
- **GIVEN** a reply is streaming
- **WHEN** the user queues "First" and then "Second"
- **THEN** both are shown as queued below the reply, "First" above "Second"

#### Scenario: A queued message keeps its selection
- **GIVEN** a reply is streaming and the input has a selection from note "Plan" attached
- **WHEN** the user queues a message
- **THEN** the queued message shows that selection, and the input shows no selection

#### Scenario: Not saved while it waits
- **GIVEN** a message is queued
- **WHEN** the conversation is saved because the running reply ended with an error
- **THEN** the saved conversation does not hold the queued message

### Requirement: Queued messages are sent one by one after a completed turn
When a turn completes and messages are queued and not held, the plugin SHALL send the first queued message as its own turn, as if the user had typed it then: it SHALL leave the queue, appear as the user's message with its own reply, and the active note SHALL be read when it is sent. It SHALL carry the selection it was queued with. The next queued message SHALL wait for that turn to end.

#### Scenario: Two queued messages after a completed turn
- **GIVEN** the user queued "First" and "Second" while a reply streamed
- **WHEN** the reply completes
- **THEN** "First" is sent as a new turn with its own reply, and "Second" stays queued
- **AND** when that reply completes, "Second" is sent as a new turn with its own reply

#### Scenario: The active note at send time
- **GIVEN** automatic note context is on, a message was queued while note "A" was active, and the user then opened note "B"
- **WHEN** the running reply completes and the queued message is sent
- **THEN** the message is sent with note "B" as its context

#### Scenario: The selection goes with the queued message
- **GIVEN** a message was queued with a selection from note "Plan" attached
- **WHEN** it is sent
- **THEN** the prompt includes that selection

### Requirement: A turn that does not complete holds the queue
When a turn ends in any way other than completed, namely cancelled, failed, inactive, ended because Copilot stopped unexpectedly, or failed because Copilot is not running, the plugin SHALL send no queued message. The queued messages SHALL stay, in order, as held, each with a Play and an Edit action. A message queued while the queue is held SHALL be held as well. The queue SHALL stop being held when it is empty.

#### Scenario: Stop holds the queue
- **GIVEN** two messages are queued while a reply streams
- **WHEN** the user clicks Stop and the turn ends
- **THEN** no message is sent, and both are shown as held, in order, each with Play and Edit

#### Scenario: A failed turn holds the queue
- **GIVEN** a message is queued while a reply streams
- **WHEN** the CLI reports an error for the turn
- **THEN** the message is not sent and is shown as held

#### Scenario: An inactive turn holds the queue
- **GIVEN** a message is queued while a turn runs
- **WHEN** the turn ends after 5 minutes without activity
- **THEN** the message is not sent and is shown as held

#### Scenario: Copilot stops unexpectedly
- **GIVEN** a message is queued while a reply streams
- **WHEN** Copilot stops unexpectedly and the reply ends
- **THEN** the message is not sent and is shown as held

#### Scenario: Copilot is not running for a queued message
- **GIVEN** two messages are queued and the running reply completes
- **WHEN** the first queued message's turn fails because Copilot is not running
- **THEN** the second message is not sent and is shown as held

#### Scenario: Queued while held
- **GIVEN** the queue is held and the user played one held message
- **WHEN** the user queues another message while that turn runs
- **THEN** the new message is shown as held after the earlier held messages

### Requirement: A held message is sent only by its Play
A held message SHALL be sent only when the user chooses Play on it, and Play SHALL be offered only while no turn runs. Play SHALL send that message as a normal turn and SHALL NOT send the other held messages, whatever the turn's outcome. Sending a typed message while the queue is held SHALL send only the typed message.

#### Scenario: Play one held message
- **GIVEN** two messages are held
- **WHEN** the user chooses Play on the second
- **THEN** the second is sent as a new turn with its own reply
- **AND** when that reply completes, the first stays held and is not sent

#### Scenario: No Play while a turn runs
- **GIVEN** two messages are held and the user played the first
- **WHEN** its reply is streaming
- **THEN** the other held message shows no Play action
- **AND** once that reply has ended, it shows Play again

#### Scenario: A typed message while the queue is held
- **GIVEN** a message is held and no turn runs
- **WHEN** the user types a new message and presses Enter
- **THEN** the typed message is sent, and the held message stays held

### Requirement: Up and Edit return queued messages to the input
With the caret on the input's first line and no text selected, Up SHALL move every queued message, waiting or held, into the input, in order, separated by a blank line, before any text already in the input, with the caret at the end. Elsewhere in the input, Up SHALL keep its normal behaviour. Edit on a queued message SHALL move only that message into the input in the same way. A message taken back SHALL NOT be sent unless the user sends it again.

#### Scenario: Up takes back the queue
- **GIVEN** "First" and "Second" are queued and the input holds "Third"
- **WHEN** the user presses Up with the caret on the input's first line
- **THEN** the input holds "First", a blank line, "Second", a blank line and "Third", with the caret at the end
- **AND** no queued message is shown

#### Scenario: Up on a middle line
- **GIVEN** a message is queued and the input holds three lines
- **WHEN** the user presses Up with the caret on the second line
- **THEN** the caret moves to the first line, and the message stays queued

#### Scenario: Up with text selected
- **GIVEN** a message is queued and the user has selected text on the input's first line
- **WHEN** the user presses Up
- **THEN** the input behaves as it does without a queue, and the message stays queued

#### Scenario: Edit one queued message
- **GIVEN** "First" and "Second" are queued
- **WHEN** the user chooses Edit on "Second"
- **THEN** the input holds "Second", and "First" stays queued

#### Scenario: Take back, change and queue again
- **GIVEN** a reply is streaming and "Frist" is queued
- **WHEN** the user takes it back with Up, corrects it to "First" and presses Enter
- **THEN** "First" is queued, and "Frist" is not sent

### Requirement: The queue is logged without message text
The plugin SHALL log from `chat-session` when the queue is held, at info, with the number of held messages and how the turn ended. It SHALL log queuing, taking back, sending a queued message and playing a held message at debug, with counts only. No queue log line SHALL contain a message's text or its selection.

#### Scenario: Held after Stop at level info
- **GIVEN** "Log level" is info and two messages are queued
- **WHEN** the user clicks Stop and the turn ends
- **THEN** the log has one `chat-session` info line that the queue is held, with 2 messages and the reason `cancelled`
- **AND** the log holds neither queued message's text

### Requirement: Up and Down recall earlier prompts
With no message queued, the caret on the input's first line and no text selected, Up SHALL replace the input with the next older prompt the user sent, from any saved conversation, newest first. With the caret on the last line, Down SHALL step back towards newer prompts, and past the newest SHALL bring back the unsent draft. Up after the oldest SHALL do nothing. Editing a recalled prompt SHALL make it the draft. Elsewhere in the input, Up and Down SHALL keep their normal behaviour.

#### Scenario: Recall after a restart
- **GIVEN** the user sent "Summarize this note" and then restarted Obsidian
- **WHEN** the user opens the chat and presses Up in the empty input
- **THEN** the input holds "Summarize this note"

#### Scenario: Step back to older prompts
- **GIVEN** the user sent "One", then "Two", then "Three"
- **WHEN** the user presses Up three times in the empty input
- **THEN** the input holds "Three", then "Two", then "One"
- **AND** a fourth Up leaves "One" in the input

#### Scenario: The draft comes back
- **GIVEN** the user typed "Half a thought" without sending it, and earlier prompts exist
- **WHEN** the user presses Up twice and then Down twice
- **THEN** the input holds "Half a thought" again

#### Scenario: Editing a recalled prompt makes it the draft
- **GIVEN** the user recalled "Summarize this note" with Up
- **WHEN** the user changes it to "Summarize this note in German" and presses Down
- **THEN** the input still holds "Summarize this note in German"
- **AND** the next Up recalls the newest prompt, and Down past it brings back "Summarize this note in German"

#### Scenario: Up on a middle line moves the caret
- **GIVEN** earlier prompts exist and the input holds three lines
- **WHEN** the user presses Up with the caret on the second line
- **THEN** the caret moves to the first line and the input's text does not change

#### Scenario: The queue comes back before history
- **GIVEN** earlier prompts exist and "Queued one" is queued while a reply streams
- **WHEN** the user presses Up in the empty input
- **THEN** the input holds "Queued one", and no message is queued
- **AND** the next Up, with the caret on the first line, recalls the newest earlier prompt, and Down past it brings back "Queued one"

#### Scenario: Repeated prompts are recalled once
- **GIVEN** the user sent "Continue" three times in a row, after "Start"
- **WHEN** the user presses Up twice in the empty input
- **THEN** the input holds "Continue", then "Start"

### Requirement: The idle status line describes the conversation on screen
When a turn ends, the status line SHALL show the idle state of the conversation on screen at that moment, its model and, once known, its context use, also when the turn that ended belongs to another conversation.

#### Scenario: A new conversation while a turn runs
- **GIVEN** a turn runs in a conversation for which the CLI reported 4% context use
- **WHEN** the user starts a new conversation and the earlier turn then ends
- **THEN** the status line shows the new conversation's model and no context use

### Requirement: The turn log counts a call as its block shows it
In a turn's end line, a call SHALL count as denied only when its block shows it as denied, by the user or by policy, and as refused only when its block shows it as refused by the plugin. A call that failed or was cancelled SHALL count as neither.

#### Scenario: A refused call is not counted as denied
- **GIVEN** "Log level" is info
- **WHEN** a turn with three tool calls completes, one denied by the user, one refused by the plugin and one that succeeded
- **THEN** the turn's end line shows "3 tool calls", one denied call and, apart from it, one refused call

#### Scenario: A cancelled call is not counted as denied
- **GIVEN** an approval card is open
- **WHEN** the user presses Stop
- **THEN** the turn's end line counts no denied and no refused call

### Requirement: Switching to an earlier conversation ends the running turn
When the user switches to an earlier conversation while a turn of the current conversation runs, the plugin SHALL end the turn as it does when the user starts a new conversation: deny the turn's open approval cards and cancel the turn before the other conversation is shown, and close the conversation's session once the turn has ended. The ended reply SHALL stay with the earlier conversation, marked as cancelled. Queued messages SHALL move into the input and SHALL NOT be sent.

#### Scenario: Switch while a reply streams
- **GIVEN** a reply is streaming in "Plan the garden" and "Weekly review" is saved
- **WHEN** the user picks "Weekly review" in the history
- **THEN** the turn is cancelled on the CLI and the chat shows "Weekly review" without the cancelled reply
- **AND** "Plan the garden" keeps the reply's text received so far, marked as cancelled

#### Scenario: Switch while a card waits
- **GIVEN** an approval card is open in the current conversation
- **WHEN** the user switches to an earlier conversation
- **THEN** the card's call is denied and does not run

#### Scenario: Switch with queued messages
- **GIVEN** a reply is streaming and two messages are queued
- **WHEN** the user switches to an earlier conversation
- **THEN** both messages are in the input, in the order they were queued, and neither is sent

### Requirement: A continued conversation resumes its last session
When a message is sent in a conversation that has no open session in this chat view but recorded sessions before, the plugin SHALL resume the conversation's last recorded Copilot session, so the model knows the earlier turns. The resumed session SHALL get the same model, system message, tools, sub-agents and permission rules a new session would get now. Approvals for the session SHALL start empty, and work that was interrupted SHALL stay interrupted.

#### Scenario: Switch back to an earlier conversation
- **GIVEN** an earlier conversation in which the user told the agent "My cat is called Miso"
- **WHEN** the user switches to it in the history and asks "What is my cat called?"
- **THEN** the message runs in that conversation's last session, and the reply can name Miso

#### Scenario: After a restart
- **GIVEN** the user had a conversation with completed turns
- **WHEN** Obsidian restarts and the user sends a message in that conversation
- **THEN** the message runs in the conversation's last session, and no new session is recorded for it

#### Scenario: Viewing does not resume
- **WHEN** the user switches to an earlier conversation and sends nothing
- **THEN** no session is opened for it

#### Scenario: Settings changed since
- **GIVEN** "Agents can change notes" was off when a conversation's session was created, and is on now
- **WHEN** the user sends a message in that conversation after a restart
- **THEN** the resumed session is told that it may change notes with the vault write tools, and gets them

#### Scenario: Approvals start again
- **GIVEN** the user chose "Allow for this session" for a tool in a conversation, and then Obsidian restarted
- **WHEN** the agent calls that tool again in the resumed session
- **THEN** the approval card asks again

#### Scenario: A dropped session is not resumed
- **GIVEN** the CLI did not confirm a cancel in a conversation, so its session was dropped
- **WHEN** the user sends the next message in that conversation in the same chat view
- **THEN** it runs in a new session

### Requirement: A session that cannot be resumed is replaced by a new one
When a conversation's last session cannot be resumed, because the CLI no longer has it or rejects the resume, the plugin SHALL create a new session for the message, as for a conversation without sessions, and SHALL record it. The reply SHALL start with the "earlier turns" divider, a soft warning accent that says "Copilot no longer has the earlier turns of this conversation". A failed resume SHALL NOT fail the turn.

#### Scenario: The session is gone
- **GIVEN** a conversation whose recorded session no longer exists in the CLI
- **WHEN** the user sends a message in it
- **THEN** the message runs in a new session, the reply starts with the "earlier turns" divider that says "Copilot no longer has the earlier turns of this conversation", and the new session's id is recorded with the conversation

#### Scenario: The new session cannot be created either
- **GIVEN** a conversation whose recorded session cannot be resumed, and the CLI also rejects creating a session
- **WHEN** the user sends a message in it
- **THEN** the turn fails as when a session cannot be created, and the next message tries again

#### Scenario: The line is saved
- **GIVEN** a reply that started with the divider about the earlier turns
- **WHEN** Obsidian restarts and the user opens that conversation
- **THEN** the reply still starts with the "earlier turns" divider

### Requirement: A resumed session is marked in the reply
When a message resumes the conversation's last Copilot session, the reply SHALL start with a plain, informational divider labelled "Resumed". Only the message that resumed the session SHALL show it, and it SHALL be saved with the conversation.

A divider SHALL run across the transcript as a thin straight line on both sides of its label, with no marker on the reply's line, and SHALL take its colours from the theme: "Resumed" in muted text, the "earlier turns" divider in the warning tone.

#### Scenario: Switch back and continue
- **GIVEN** an earlier conversation whose last session the CLI still has
- **WHEN** the user switches to it and sends a message
- **THEN** the reply starts with the "Resumed" divider, followed by the reply's content

#### Scenario: Only the first message after a resume
- **GIVEN** a conversation whose session was resumed by the previous message
- **WHEN** the user sends another message
- **THEN** that reply has no divider

#### Scenario: A new conversation has no divider
- **WHEN** the user sends the first message in a new conversation
- **THEN** the reply has no divider

#### Scenario: The divider is saved
- **GIVEN** a reply that started with the "Resumed" divider
- **WHEN** Obsidian restarts and the user opens that conversation
- **THEN** the reply still starts with the "Resumed" divider

#### Scenario: A calm look
- **GIVEN** a conversation that shows both dividers
- **WHEN** the user looks at them
- **THEN** each runs as a straight line on both sides of its label, with no wave and no marker
- **AND** "Resumed" shows muted text, a resume glyph and a line in the border colour, with no green
- **AND** the "earlier turns" divider shows its label text and a warning glyph in the warning tone and a faint warning-coloured line, with no red

#### Scenario: A divider saved before this change
- **GIVEN** a conversation saved with a "Resumed" and an "earlier turns" divider before their look changed
- **WHEN** the user opens it
- **THEN** both dividers show in the calm look

#### Scenario: Theme colours
- **GIVEN** a conversation that shows both dividers
- **WHEN** the user switches between a light and a dark theme
- **THEN** both dividers take their text, border and warning colours from the theme and stay readable

### Requirement: The user's message is rendered as Markdown
The user's message SHALL be rendered as Obsidian Markdown with the same look and limits as a reply's text: formatting, lists, code, tables, callouts, tags, note links and embeds. It SHALL be rendered once when shown, live and reopened. Links to missing notes, and to notes outside "Allowed folders", SHALL show as unresolved, as in the chat input. When the message cannot be rendered, it SHALL show its text as typed, with its wikilinks as note links, and the chat SHALL keep working.

#### Scenario: Formatting in the user's message
- **WHEN** the user sends "Compare **this** with:" followed by a list of two items
- **THEN** the message shows "this" in bold and the two items as a list, without the asterisks and dashes

#### Scenario: A code block in the user's message
- **WHEN** the user sends a message with a fenced code block in SQL
- **THEN** the message shows the code as a code block, highlighted as in a note

#### Scenario: A callout in the user's message
- **WHEN** the user sends "> [!note] Context" followed by a line of text
- **THEN** the message shows a note callout titled "Context" holding the text

#### Scenario: A wikilink in the user's message
- **GIVEN** the vault has the note "Plan"
- **WHEN** the user sends "See [[Plan]]"
- **THEN** the message shows "Plan" as a link to the note "Plan"

#### Scenario: An alias in the user's message
- **WHEN** the user sends "Read [[Projects/Plan|the plan]]" and the vault has "Projects/Plan.md"
- **THEN** the message shows "the plan" as a link to "Projects/Plan"

#### Scenario: A link to a missing note in the user's message
- **GIVEN** the vault has no note "Ideas"
- **WHEN** the user sends "Maybe [[Ideas]]"
- **THEN** "Ideas" shows as an unresolved link, as in a reply

#### Scenario: A link to a note outside Allowed folders in the user's message
- **GIVEN** "Allowed folders" is `Projects` and the vault has `Private/Plan.md`
- **WHEN** the user sends "Read [[Private/Plan|Plan]]"
- **THEN** "Plan" shows as an unresolved link, as it did in the chat input
- **AND** clicking it opens `Private/Plan.md` and creates no note

#### Scenario: A wikilink in backticks
- **WHEN** the user sends "Type `[[Plan]]` to link"
- **THEN** "[[Plan]]" shows as inline code and is not a link

#### Scenario: An embed in the user's message
- **GIVEN** the vault has the note "Plan"
- **WHEN** the user sends "![[Plan]]"
- **THEN** the message shows "Plan" as a link to the note, as a reply would

#### Scenario: A long message with embeds
- **GIVEN** the chat shows the end of the conversation
- **WHEN** the user sends a message of 45 lines with two image embeds from the vault
- **THEN** once the images have loaded and the reply is shown, the chat still shows the end of the conversation

#### Scenario: The message cannot be rendered
- **WHEN** rendering the user's message as Markdown fails
- **THEN** the message shows its text as typed, with its wikilinks as note links
- **AND** the log has a `chat-session` warning that names the message but holds none of its text

### Requirement: The user's message keeps the text as typed
Rendering SHALL NOT change the user's text: the saved conversation, the prompt sent to Copilot, prompt recall and the title of a new conversation SHALL use the text exactly as typed. The user's message SHALL offer Copy, which copies the text as typed. Queued messages SHALL still show their text as typed, without Markdown formatting.

#### Scenario: Recall a formatted prompt
- **GIVEN** the user sent "Use **bold** here"
- **WHEN** the user presses Up in the empty input
- **THEN** the input holds "Use **bold** here"

#### Scenario: Copy the user's message
- **GIVEN** the chat shows the user's message "Use **bold** here" rendered with "bold" in bold
- **WHEN** the user clicks Copy on that message
- **THEN** the clipboard holds "Use **bold** here"

#### Scenario: A queued message stays plain
- **GIVEN** a turn is running
- **WHEN** the user sends "Then **this**"
- **THEN** the queued block shows "Then **this**" as typed

### Requirement: After a reset by Edit the next message starts a new session
After an edit that reset Copilot's memory of a conversation, the conversation's next message SHALL run in a new session, in every chat view and also after a restart of Obsidian, and the new session SHALL be recorded with the conversation. When the conversation still has earlier messages, that reply SHALL start with the "earlier turns" divider "Copilot no longer has the earlier turns of this conversation". Later messages SHALL resume the new session as usual.

#### Scenario: Reset, restart, send
- **GIVEN** the user confirmed an edit that reset Copilot's memory, and one earlier turn remains
- **WHEN** Obsidian restarts and the user sends a message in that conversation
- **THEN** the message runs in a new session, not the conversation's earlier one, and the reply starts with the "earlier turns" divider

#### Scenario: Reset of the only turn
- **GIVEN** the user confirmed an edit of the conversation's first and only message, which reset Copilot's memory
- **WHEN** the user sends the text again
- **THEN** it runs in a new session, and the reply has no divider

#### Scenario: The message after that
- **GIVEN** the first message after a reset ran in a new session
- **WHEN** the user sends another message
- **THEN** it runs in that same new session

### Requirement: Edits are logged without message text
The plugin SHALL log from `chat-session` each edit's result: at info when Copilot forgot the turns, with the conversation, the session, the number of messages removed and the number of Copilot events removed; at warning when Copilot did not, with the reason; at warning when Copilot forgot the turns but reported that its cleanup failed; at info when an edit reset Copilot's memory. It SHALL log at debug where each sent message is in Copilot's session. No line SHALL contain a prompt or reply text.

#### Scenario: A successful edit at level info
- **GIVEN** "Log level" is info
- **WHEN** the user edits the second of three user messages and Copilot forgets the turns
- **THEN** the log has one `chat-session` info line "Conversation rewound" with the conversation id, the session id and 4 messages removed
- **AND** the line holds no text of any message

#### Scenario: A failed edit
- **WHEN** Copilot answers an edit that its session is busy
- **THEN** the log has one `chat-session` warning "Rewind failed" with the reason `session-busy`

#### Scenario: A reset
- **WHEN** the user confirms an edit of a message from before this feature
- **THEN** the log has one `chat-session` info line "Rewind not possible; session reset" with the conversation id

### Requirement: Regenerates are logged without message text
The plugin SHALL log from `chat-session` each regenerate's result: at info when Copilot forgot the turn, with the conversation, the session and the number of Copilot events removed; at info when a regenerate reset Copilot's memory, as an edit's reset is logged. A regenerate Copilot did not confirm, and one whose cleanup failed, SHALL be logged as for an edit. No line SHALL contain a prompt or reply text.

#### Scenario: A successful regenerate at level info
- **GIVEN** "Log level" is info
- **WHEN** the user regenerates the last reply and Copilot forgets the turn
- **THEN** the log has one `chat-session` info line "Reply regenerated" with the conversation id and the session id
- **AND** the line holds no text of any message

#### Scenario: A failed regenerate
- **WHEN** Copilot answers a regenerate that its session is busy
- **THEN** the log has one `chat-session` warning "Rewind failed" with the reason `session-busy`, and no "Reply regenerated" line

#### Scenario: A reset
- **WHEN** the user regenerates a reply whose message was sent before editing existed and confirms
- **THEN** the log has one `chat-session` info line "Rewind not possible; session reset" with the conversation id

### Requirement: Enter that confirms a composition does not send
While text is being composed with an input method in the chat input, Enter SHALL only confirm the composed text and SHALL NOT send or queue anything.

#### Scenario: Enter confirms a composition
- **GIVEN** the user is typing "日本" with a Japanese input method and the text is still being composed
- **WHEN** the user presses Enter to confirm the composition
- **THEN** the input holds "日本" and nothing is sent or queued
- **AND** a second Enter sends "日本"

#### Scenario: A dead key does not send
- **GIVEN** the user starts an "ä" with a dead key in the chat input
- **WHEN** the user finishes the character and presses Enter
- **THEN** the message sent holds "ä"

### Requirement: The chat input supports undo and redo
Undo in the chat input SHALL revert the user's last edit of its text, and Redo SHALL apply it again, with the platform's usual keys. Text the plugin puts into the input SHALL start a fresh undo history, so Undo SHALL NOT bring back a sent or queued message nor the text the plugin replaced. Undo and Redo in the chat input SHALL NOT change any note.

#### Scenario: Undo typing
- **GIVEN** the input holds "Summarize"
- **WHEN** the user types " this note" and presses Undo (Cmd+Z on macOS, Ctrl+Z elsewhere)
- **THEN** the input holds "Summarize" again
- **AND** Redo (Cmd+Shift+Z on macOS, Ctrl+Y or Ctrl+Shift+Z elsewhere) brings back "Summarize this note"

#### Scenario: Undo after a send
- **GIVEN** the user sent "Summarize this note" and the input is empty
- **WHEN** the user presses Undo in the input
- **THEN** the input stays empty and nothing is sent

#### Scenario: Undo after a queued message
- **GIVEN** a reply is streaming and the user queued "Then list the tasks"
- **WHEN** the user presses Undo in the empty input
- **THEN** the input stays empty and the message stays queued

#### Scenario: Undo after a recall, Edit or take-back
- **GIVEN** the input is empty and the user recalled "Summarize this note" with Up
- **WHEN** the user types " in German" and presses Undo until the text stops changing
- **THEN** the input holds "Summarize this note", not the empty draft
- **AND** the same holds for the text of an edited message and for messages taken back from the queue

#### Scenario: Undo does not touch the open note
- **GIVEN** a note is open in an editor and the chat input has the focus
- **WHEN** the user types in the chat input and presses Undo
- **THEN** only the chat input changes, and the note is unchanged

### Requirement: A note the plugin shows is named by its shortest unique label and links to its full path
On the cards, undo notices, tool row, context chips (restore chip included), labels under a message and a queued message's selection, the plugin SHALL name a vault note by its label, linked to its full path from the vault root. The label SHALL be the file name without `.md`, with folder parts added from the right only while another note has the same name, ignoring case, and SHALL NOT depend on Obsidian's "New link format". Raw tool input and output and log lines are not affected.

#### Scenario: A note with a unique name
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo"
- **WHEN** the plugin names that note
- **THEN** it shows "Pipapo" as a link to `Tools/File Formats/Pipapo`, without `.md`

#### Scenario: Two notes with the same name
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and `Archive/Pipapo.md`
- **WHEN** the plugin names each of them
- **THEN** it shows "File Formats/Pipapo" and "Archive/Pipapo", each linking to its own full path

#### Scenario: Names that differ only in case
- **GIVEN** the vault has `A/Plan.md` and `B/plan.md`
- **WHEN** the plugin names `A/Plan.md`
- **THEN** it shows "A/Plan"

#### Scenario: A note that does not exist yet
- **GIVEN** the vault has `Projects/Plan.md` and no `Ideas/Plan.md`
- **WHEN** the plugin names `Ideas/Plan.md`
- **THEN** it shows "Ideas/Plan" in the unresolved look, linking to `Ideas/Plan`

#### Scenario: A note at the vault root that another note's name ends with
- **GIVEN** the vault has `Plan.md` and `Archive/Plan.md`
- **WHEN** the plugin names both
- **THEN** it shows "Plan" for `Plan.md` and "Archive/Plan" for `Archive/Plan.md`, and each link opens its own note

#### Scenario: The link behaves as other note links in the chat
- **GIVEN** page preview is on and the plugin shows a note's label as a link in the chat
- **WHEN** the user hovers it with Cmd/Ctrl held, clicks it, or clicks it with Cmd/Ctrl held
- **THEN** the note's preview shows, the note opens, or the note opens in a new tab

#### Scenario: A same-named note appears while a label is on screen
- **GIVEN** the chat shows the label "Pipapo" for `Tools/File Formats/Pipapo.md`
- **WHEN** the user creates `Archive/Pipapo.md` and then clicks the label
- **THEN** `Tools/File Formats/Pipapo.md` opens
- **AND** when that part of the chat is drawn again, it shows "File Formats/Pipapo"

### Requirement: A link to a note that does not exist never creates it
On the surfaces named in "A note the plugin shows is named by its shortest unique label and links to its full path", a note that does not exist SHALL show as unresolved, and a click on its link SHALL NOT create the note, unless a later change says otherwise. Instead, a notice SHALL say that the note was not found, naming it by its label as plain text.

#### Scenario: A link to a note that does not exist
- **GIVEN** the plugin shows `Ideas/Plan.md`, which does not exist, as an unresolved link
- **WHEN** the user clicks it
- **THEN** the chat says that the note was not found
- **AND** no note is created

### Requirement: A tool call's path to a note the vault tools may not use shows without `.md`
When a tool call's main argument is a path inside the vault folder to a note (`.md`) that does not exist, and the vault tools' scope refuses that path (outside "Allowed folders", the trash, the config folder), the row SHALL show the argument without `.md`, as text and not a link. The expanded arguments SHALL show the argument as written.

#### Scenario: A path in the trash
- **WHEN** the agent calls a tool with `.trash/Old.md` as its main argument, and no file is there
- **THEN** the row shows ".trash/Old" as text, not a link, without `.md`
- **AND** the expanded arguments show `.trash/Old.md`

### Requirement: Vault paths in a reply show as note links
In a reply, its reasoning and todo items, the chat SHALL show an existing note's vault path as a link with its shortest unique label: a `.md` path in prose, a path without `.md` or spaces in prose, a code span with only a note path, an absolute path in the vault, each also with a heading or block. Case SHALL not matter when exactly one note matches. Code blocks, URLs, Markdown links with a label of their own, embeds and bare names SHALL stay. Saved conversations SHALL keep the agent's text.

#### Scenario: A path in prose
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo"
- **WHEN** a reply says "see Tools/File Formats/Pipapo.md for details"
- **THEN** the reply shows "see Pipapo for details", with "Pipapo" a link to `Tools/File Formats/Pipapo`
- **AND** clicking it opens `Tools/File Formats/Pipapo.md`

#### Scenario: A path with spaces in prose
- **GIVEN** the vault has `Projects/My Plan.md`
- **WHEN** a reply says "I updated Projects/My Plan.md."
- **THEN** the reply shows "I updated My Plan." with "My Plan" a link to `Projects/My Plan`

#### Scenario: A path in backticks
- **GIVEN** the vault has `Projects/Plan.md` and `Archive/Plan.md`
- **WHEN** a reply says "see `Projects/Plan.md`" and "see `Archive/Plan`"
- **THEN** the reply shows "Projects/Plan" and "Archive/Plan" as links, not as code

#### Scenario: A path without `.md` in prose
- **GIVEN** the vault has `Projects/Plan.md`
- **WHEN** a reply says "see Projects/Plan for details"
- **THEN** the reply shows "see Plan for details", with "Plan" a link to `Projects/Plan`

#### Scenario: A path with spaces and without `.md` in prose
- **GIVEN** the vault has `Projects/My Plan.md`
- **WHEN** a reply says "see Projects/My Plan for details"
- **THEN** the text stays as written, without a link

#### Scenario: A path to a heading or a block
- **GIVEN** the vault has `Projects/Plan.md` and no other note named "Plan"
- **WHEN** a reply says "see `Projects/Plan.md#Goals`" and "see Projects/Plan.md#^step1."
- **THEN** the reply shows "Plan > Goals" and "Plan > ^step1" as links
- **AND** clicking "Plan > Goals" opens `Projects/Plan.md` at the heading "Goals"

#### Scenario: A path in another case than the note
- **GIVEN** the vault has `Projects/Plan.md` and no other note whose path differs from it only by case
- **WHEN** a reply says "see projects/plan.md"
- **THEN** the reply shows "Plan" as a link to `Projects/Plan`

#### Scenario: A path that matches two notes without regard to case
- **GIVEN** on Linux the vault has `Notes/plan.md` and `notes/Plan.md`
- **WHEN** a reply says "see NOTES/PLAN.md"
- **THEN** the text stays as written, without a link

#### Scenario: An absolute path inside the vault on macOS or Linux
- **GIVEN** on macOS or Linux the vault folder is `/Users/me/Vault` and has `Projects/Plan.md`
- **WHEN** a reply says "see `/Users/me/Vault/Projects/Plan.md`"
- **THEN** the reply shows "Plan" as a link to `Projects/Plan`

#### Scenario: An absolute path on Windows
- **GIVEN** on Windows the vault folder is `C:\Users\me\Vault` and has `Projects/Plan.md`
- **WHEN** a reply says "see c:\users\me\vault\Projects\Plan.md"
- **THEN** the reply shows "Plan" as a link to `Projects/Plan`

#### Scenario: A path outside the vault on macOS or Linux
- **GIVEN** on macOS or Linux the vault folder is `/Users/me/Vault`
- **WHEN** a reply says "see `/etc/hosts.md`"
- **THEN** the text stays as written

#### Scenario: A code block
- **GIVEN** the vault has `Projects/Plan.md`
- **WHEN** a reply has a fenced code block holding `Projects/Plan.md`
- **THEN** the code block shows `Projects/Plan.md` unchanged

#### Scenario: Text that is left alone
- **GIVEN** the vault has `Projects/Plan.md`
- **WHEN** a reply holds `https://example.com/Projects/Plan.md`, `[the plan](Projects/Plan.md)`, `![[Projects/Plan]]`, "see Plan" and the code span `cat Projects/Plan.md`
- **THEN** each shows as it would without this rule

#### Scenario: A path inside a table
- **GIVEN** the vault has `Projects/Plan.md`
- **WHEN** a reply has a table with a cell holding `Projects/Plan.md`
- **THEN** the cell shows "Plan" as a link and the table keeps its columns

#### Scenario: While the reply streams
- **GIVEN** the vault has `Projects/Plan.md`
- **WHEN** a reply streams "see Projects/Plan.md", then ".bak is the old one"
- **THEN** no part of "Projects/Plan.md.bak" is ever shown as a link
- **AND** when a reply streams "see Projects/Plan.md", then " now", "Plan" shows as a link once " now" has arrived

#### Scenario: Reasoning and todo items
- **GIVEN** the vault has `Projects/Plan.md`
- **WHEN** the reasoning text says "read Projects/Plan.md first" and a todo item is "Update `Projects/Plan.md`"
- **THEN** the expanded reasoning and the todo item show "Plan" as a link, and the rest stays plain text

#### Scenario: The saved conversation keeps the agent's text
- **GIVEN** a reply said "see `Projects/Plan.md`" and showed "Plan" as a link
- **WHEN** the conversation is saved and reopened
- **THEN** the saved reply holds "see `Projects/Plan.md`"
- **AND** the reopened reply shows "Plan" as a link

#### Scenario: The converter fails
- **WHEN** converting a reply's paths fails
- **THEN** the reply shows the agent's text unchanged and a warning is logged without the text

### Requirement: Each chat turn reminds the agent to link notes
Every chat turn SHALL reach the agent with one short reminder line, separate from the user's text and in line with the system message, to write every note it mentions as its wikilink, never as a path or in backticks. A sub-agent's prompt, an editor action and an inline edit SHALL NOT get it. The user's text SHALL reach the agent unchanged, the reminder SHALL never be shown to the user, and a failure to add it SHALL NOT fail the turn.

#### Scenario: A chat message
- **WHEN** the user sends "Which notes mention the budget?" in a chat
- **THEN** the agent gets the reminder with that message, and the user's text as typed

#### Scenario: Nothing of the reminder is shown
- **GIVEN** the user sent "Which notes mention the budget?" and the turn completed
- **WHEN** the user looks at the transcript, reopens the saved conversation, presses Up in the empty input, or clicks Edit on that message
- **THEN** each shows only "Which notes mention the budget?"

#### Scenario: Note changes on or off, Edit and Regenerate
- **WHEN** the user sends a message with "Agents can change notes" on or off, edits a sent message, or regenerates a reply
- **THEN** the turn that runs gets the reminder

#### Scenario: A resumed conversation
- **GIVEN** a conversation whose Copilot session was resumed after Obsidian restarted
- **WHEN** the user sends a message in it
- **THEN** the agent gets the reminder with that message

#### Scenario: A sub-agent
- **GIVEN** the user allowed the start of a Notes Explorer sub-agent
- **WHEN** the sub-agent gets its prompt
- **THEN** no reminder is added to it

#### Scenario: An editor action
- **WHEN** the user runs an editor action or an inline edit on a selection
- **THEN** its prompt gets no reminder

#### Scenario: The reminder cannot be added
- **WHEN** adding the reminder fails inside the plugin
- **THEN** the turn runs with the user's text and no reminder, and a warning is logged

### Requirement: The link reminder is logged without its text
For each chat turn that got the link reminder, the plugin SHALL log from `chat-session` at debug one line naming the session, without the reminder's text or the user's text. A failure to add the reminder SHALL be logged from `chat-session` at warn with the session and the error, without the user's text.

#### Scenario: A turn at level debug
- **GIVEN** "Log level" is debug
- **WHEN** the user sends a message in a chat
- **THEN** the log has one `chat-session` debug line "Link reminder added" with the session id
- **AND** the log holds neither the reminder's text nor the message's text

#### Scenario: Level info
- **GIVEN** "Log level" is info
- **WHEN** the user sends a message in a chat
- **THEN** the log has no "Link reminder added" line

#### Scenario: The reminder fails
- **WHEN** adding the reminder throws inside the plugin
- **THEN** the log has a `chat-session` warning with the session id and the error, and no user text

### Requirement: Typing [[ in the chat input offers notes to link
Typing `[[` in the chat input SHALL open a bounded note picker of the Markdown notes the vault tools may read, matching the text after `[[` fuzzily on name and folder: names starting with it in dictionary order, other name matches best first, then folder-only. A row SHALL show the note's shortest unique label and, dimmed on a line below, its folder; never `.md`. A single `[` or a caret after `|` SHALL NOT open it. A note whose path holds `[`, `]`, `|`, `#` or `^` SHALL NOT be offered.

#### Scenario: The picker opens on [[
- **WHEN** the user types "Read [[pla"
- **THEN** a list of matching notes opens at the caret, best match first, and nothing is sent

#### Scenario: Name matches come before folder matches
- **GIVEN** the vault has `Concepts/Data Governance.md` and `Tools/Databases/MySQL.md`
- **WHEN** the user types "[[dat"
- **THEN** "Data Governance" is listed before "MySQL", which matches only through its folder

#### Scenario: A name that starts with the query comes first
- **GIVEN** the vault has `Concepts/Data Management/Data Governance.md` and `Guides/Data Governance Guide.md`
- **WHEN** the user types "[[data gov"
- **THEN** the picker lists "Data Governance" before "Data Governance Guide"

#### Scenario: Rows show the label and the folder
- **WHEN** the user types `[[` and the picker lists `Projects/Alpha/Plan.md` and `Inbox.md`
- **THEN** one row reads "Plan" with "Projects/Alpha" dimmed on a line below it, and one reads "Inbox" with no folder line
- **AND** no row shows `.md`

#### Scenario: Two notes with the same name
- **GIVEN** the vault has `Work/Plan.md` and `Home/Plan.md`
- **WHEN** the user types "[[plan"
- **THEN** the two rows read "Work/Plan" with "Work" dimmed below it and "Home/Plan" with "Home" dimmed below it

#### Scenario: A note outside Allowed folders is not offered
- **GIVEN** "Allowed folders" is `Projects` and the vault has `Private/Plan.md` and `Projects/Alpha/Plan.md`
- **WHEN** the user types "[[plan"
- **THEN** only the note in `Projects/Alpha` is listed

#### Scenario: A single bracket does not open the picker
- **WHEN** the user types "[x] done"
- **THEN** no picker opens

#### Scenario: Editing the label does not open the picker
- **GIVEN** "Auto pair brackets" is on and the user is still typing a link: they typed `[[Projects/Alpha/Plan|`, so the input holds `[[Projects/Alpha/Plan|]]` with the caret before `]]`
- **WHEN** the user types "Plan" after the `|`
- **THEN** no picker opens

### Requirement: Picking a note inserts its canonical link
Picking a note in the note picker with Enter, Tab or a click SHALL replace the typed link, including a `]]` already after the caret, with `[[Folder/Note|Label]]`: the note's full path without `.md` and its shortest unique label, caret after `]]`. The input SHALL show the inserted link by its label as a note link, and the message SHALL be sent with the text as typed. One Undo SHALL revert a pick.

#### Scenario: Pick a note
- **GIVEN** the vault has `Projects/Alpha/Plan.md` and no other note named "Plan", and "Auto pair brackets" is on
- **WHEN** the user types "Read [[pla", so the input holds "Read [[pla]]", and presses Enter
- **THEN** the input holds "Read [[Projects/Alpha/Plan|Plan]]" with the caret after `]]`, no extra `]]`, and nothing is sent
- **AND** the input shows "Read Plan" with "Plan" as a link; the folder, `[[`, `|` and `]]` are not visible

#### Scenario: Pick one of two notes with the same name
- **GIVEN** the vault has `Work/Plan.md` and `Home/Plan.md`, and "Auto pair brackets" is off
- **WHEN** the user types "[[plan" and picks "Home/Plan"
- **THEN** the input holds `[[Home/Plan|Home/Plan]]` and shows the link "Home/Plan"

#### Scenario: Tab picks too
- **GIVEN** "Auto pair brackets" is on and the user typed "[[pla", so the input holds `[[pla]]`
- **WHEN** the picker is open with "Plan" selected and the user presses Tab
- **THEN** the input holds `[[Projects/Alpha/Plan|Plan]]` and the focus stays in the input

#### Scenario: An auto-paired ]] is replaced
- **GIVEN** the input holds `[[pla]]` with the caret before `]]`
- **WHEN** the user picks "Plan"
- **THEN** the input holds `[[Projects/Alpha/Plan|Plan]]` with the caret at the end, and no extra `]]`

#### Scenario: The link is sent as typed
- **GIVEN** the input shows "Summarize Plan" and holds "Summarize [[Projects/Alpha/Plan|Plan]]" from a pick
- **WHEN** the user presses Enter
- **THEN** the message is sent with the text "Summarize [[Projects/Alpha/Plan|Plan]]"
- **AND** the sent message shows "Summarize Plan" with "Plan" as a link to `Projects/Alpha/Plan`
- **AND** Up in the empty input brings back "Summarize [[Projects/Alpha/Plan|Plan]]", shown as "Summarize Plan" with "Plan" as a link

#### Scenario: Undo a pick
- **GIVEN** "Auto pair brackets" is on, the user typed "[[pla", so the input held "[[pla]]", and picked "Plan"
- **WHEN** the user presses Undo
- **THEN** the input holds "[[pla]]" again with the caret before `]]`, shown as text

### Requirement: A heading of the note can be linked
When the text after `[[` holds a `#`, the note picker SHALL list, bounded and fuzzily matched, the headings of the note named before it, in order, if the vault tools may read it. A `#` typed at the name's end while notes are listed, or about to be, SHALL first make it the highlighted note's full path. A pick SHALL insert `[[Folder/Note#Heading|Label > Heading]]`, caret after `]]`. No note, no headings or `#^` SHALL open no list. Headings holding `[ ] | # ^`, and aliases, SHALL NOT be offered.

#### Scenario: Link a heading
- **GIVEN** `Projects/Alpha/Plan.md` has the headings "Goals" and "Risks", and "Auto pair brackets" is on
- **WHEN** the user types "[[Projects/Alpha/Plan#ri", so the input holds `[[Projects/Alpha/Plan#ri]]`, and presses Enter
- **THEN** the input holds `[[Projects/Alpha/Plan#Risks|Plan > Risks]]`

#### Scenario: Headings after an inserted link
- **GIVEN** "Auto pair brackets" is on and the input shows the picked link "Plan", holding `[[Projects/Alpha/Plan|Plan]]`
- **WHEN** the user presses Backspace, types "[[pla", then "#", and picks "Goals"
- **THEN** the input holds `[[Projects/Alpha/Plan#Goals|Plan > Goals]]` and shows "Plan > Goals" as a link

#### Scenario: A note without headings
- **GIVEN** `Inbox.md` has no headings and "Auto pair brackets" is off
- **WHEN** the user types "[[Inbox#"
- **THEN** the input holds `[[Inbox#`, no list opens, and Enter sends the message as before

#### Scenario: # accepts the highlighted note
- **GIVEN** `Projects/Alpha/Plan.md` has the headings "Goals" and "Risks", it is the only note named "Plan", and "Auto pair brackets" is on
- **WHEN** the user types "[[pla", so the picker lists "Plan" highlighted and the input holds `[[pla]]`, and then types "#"
- **THEN** the input holds `[[Projects/Alpha/Plan#]]` with the caret after `#`, and the picker lists "Goals" and "Risks"
- **AND** picking "Risks" gives `[[Projects/Alpha/Plan#Risks|Plan > Risks]]`

#### Scenario: # typed before the list appears
- **GIVEN** `Projects/Alpha/Plan.md` has the headings "Goals" and "Risks", it is the first note ranked for "plan", and "Auto pair brackets" is off
- **WHEN** the user types "[[plan#" so fast that the picker has not yet listed notes for "plan" when "#" comes
- **THEN** the input holds `[[Projects/Alpha/Plan#` with the caret after `#`, and the picker lists "Goals" and "Risks"

#### Scenario: A moved highlight wins over the typed name
- **GIVEN** the vault has `Work/Plan.md` and `Home/Plan.md`, "Auto pair brackets" is off, and "[[plan" would resolve to `Work/Plan`
- **WHEN** the user types "[[plan", moves the highlight to "Home/Plan" and types "#"
- **THEN** the input holds `[[Home/Plan#` and the picker lists the headings of `Home/Plan`

#### Scenario: # after a note without headings
- **GIVEN** `Inbox.md` has no headings and "Auto pair brackets" is off
- **WHEN** the user types "[[inb", so the picker lists "Inbox" highlighted, and then types "#"
- **THEN** the input holds `[[Inbox#`, no list opens, and Backspace removes the `#`

#### Scenario: No notes listed keeps # as text
- **GIVEN** no note matches "zzq" and "Auto pair brackets" is off
- **WHEN** the user types "[[zzq#"
- **THEN** the input holds `[[zzq#` and no list opens

#### Scenario: # after an empty query is typed
- **GIVEN** "Auto pair brackets" is off
- **WHEN** the user types "[[#"
- **THEN** the input holds `[[#` and no note is chosen

#### Scenario: # in the middle of the name or in the label is typed
- **GIVEN** the user is still typing a link: the input holds `[[plan]]` with the caret between "pl" and "an"
- **WHEN** the user types "#"
- **THEN** the input holds `[[pl#an]]`
- **AND** while the user is still typing a link, with the input holding `[[Projects/Alpha/Plan|Plan]]` and the caret after the label's "Pl", typing "#" gives `[[Projects/Alpha/Plan|Pl#an]]`

#### Scenario: Undo the # accept
- **GIVEN** "Auto pair brackets" is on and the user typed "[[pla" and then "#", so the input holds `[[Projects/Alpha/Plan#]]`
- **WHEN** the user presses Undo
- **THEN** the input holds `[[pla]]` with the caret before `]]`

#### Scenario: A composition does not accept a note
- **GIVEN** the picker lists notes for "[[pla" and the user is composing with an input method
- **WHEN** the composition produces "#"
- **THEN** the input holds `[[pla#` as composed and no note is accepted

### Requirement: Keys act on the note picker while it is open
While the note picker is open in the chat input, Enter and Tab SHALL pick the selected row, Up and Down SHALL move in the list, and Escape SHALL close it. None of them SHALL send or queue a message, take back the queue, recall a prompt or cancel a running turn. Enter that confirms a composition SHALL NOT pick. While the picker is closed, these keys SHALL behave as before.

#### Scenario: Enter while the note picker is open
- **GIVEN** "Auto pair brackets" is off, the input holds "Read [[Proj" and the note picker is open
- **WHEN** the user presses Enter
- **THEN** the selected note's link is inserted, nothing is sent or queued, and the input keeps the focus

#### Scenario: Escape closes the note picker first
- **GIVEN** a reply is streaming and the note picker is open in the chat input
- **WHEN** the user presses Escape
- **THEN** the picker closes, the input keeps its text, and the turn keeps running
- **AND** a second Escape stops the turn

#### Scenario: Up and Down while the note picker is open
- **GIVEN** a message is queued, earlier prompts exist and the note picker is open on the input's first line
- **WHEN** the user presses Down and then Up
- **THEN** the selection moves in the picker, the input's text does not change, and the message stays queued

#### Scenario: The keys after the picker closed
- **GIVEN** "Auto pair brackets" is off, the user closed the note picker with Escape and the input holds "Read [[Proj"
- **WHEN** the user presses Enter
- **THEN** "Read [[Proj" is sent as before

#### Scenario: A composition is not picked
- **GIVEN** the note picker is open and the user is composing "日本" with an input method
- **WHEN** the user presses Enter to confirm the composition
- **THEN** the input holds the composed text, no row is picked and nothing is sent

### Requirement: The chat input auto-pairs brackets as the editor does
While Obsidian's "Auto pair brackets" is on, typing `[`, `(`, `{` or a backtick in the chat input SHALL insert its closing partner after the caret; typing the closing character over it SHALL step past it, and Backspace in an empty pair SHALL delete both. Quotes SHALL never be paired. With the setting off nothing SHALL be paired; when it cannot be read, pairing SHALL be on. A changed setting SHALL apply when the input next gets the focus.

#### Scenario: Typing [[ with pairing on
- **GIVEN** "Auto pair brackets" is on
- **WHEN** the user types `[[` in the empty input
- **THEN** the input holds `[[]]` with the caret between the brackets, and the note picker is open

#### Scenario: Pairing off
- **GIVEN** "Auto pair brackets" is off
- **WHEN** the user types `(` and `[[`
- **THEN** the input holds `([[` and the note picker is open
- **AND** picking a note inserts the link with its closing `]]`

#### Scenario: Quotes are not paired
- **GIVEN** "Auto pair brackets" is on
- **WHEN** the user types a double quote
- **THEN** the input holds only that quote

#### Scenario: Backspace in an empty pair
- **GIVEN** "Auto pair brackets" is on and the user typed `(`, so the input holds `()`
- **WHEN** the user presses Backspace
- **THEN** the input is empty

### Requirement: The note picker is logged without note names
The plugin SHALL log from `chat-session` at debug when a link is inserted from the note picker, with its kind (`note` or `heading`) only. It SHALL log at warn when the notes for the picker cannot be listed (the picker then shows nothing), at most once until the vault or "Allowed folders" change, and when "Auto pair brackets" cannot be read, at most once per chat view. No line SHALL contain the input's text, a note's name, path or label, or a heading. Typing in the picker SHALL NOT log.

#### Scenario: A pick at level debug
- **GIVEN** "Log level" is debug
- **WHEN** the user picks a heading in the note picker
- **THEN** the log has one `chat-session` debug line that a link was inserted, with kind `heading`
- **AND** the line holds no note name, path, label or heading

#### Scenario: The setting cannot be read
- **GIVEN** Obsidian gives no value for "Auto pair brackets"
- **WHEN** the user opens the chat
- **THEN** brackets are paired, and the log has one `chat-session` warn line saying the setting could not be read

### Requirement: A tool call's note that does not exist yet shows its label
When a tool call's main argument is a path inside the vault folder to a note (`.md`) that does not exist, and the vault tools' scope allows that path, the row SHALL show the note's label as a link in the unresolved look, and a click on it SHALL NOT create the note. A create given a link SHALL show the link's note as text. Once the note exists, the row SHALL link to it the next time it is updated or drawn. The expanded arguments SHALL show the argument as written.

#### Scenario: A note the agent creates, while the call runs
- **GIVEN** the vault has no note named "New" and no `Ideas/New.md`
- **WHEN** the agent's call to create `Ideas/New.md` runs
- **THEN** the row shows "New" as a link in the unresolved look, without `.md`
- **AND** when the user clicks "New", the chat says that the note "New" was not found, and no note is created
- **AND** the expanded arguments show `Ideas/New.md`

#### Scenario: The note now exists
- **GIVEN** the row of a call that creates `Ideas/New.md` shows "New" in the unresolved look
- **WHEN** the call ends and the note was created
- **THEN** the row shows "New" as a link that opens `Ideas/New.md`

#### Scenario: The note was not created
- **GIVEN** the row of a call that creates `Ideas/New.md` shows "New" in the unresolved look
- **WHEN** the call fails and no note is created
- **THEN** the row still shows "New" in the unresolved look, and a click on it creates no note

#### Scenario: A link the agent creates
- **GIVEN** the vault has no note named "Ideas"
- **WHEN** the agent's call to create `[[Ideas]]` runs, and again if it fails
- **THEN** the row shows "Ideas" as text, not a link, without brackets
- **AND** the expanded arguments show `[[Ideas]]`

#### Scenario: The link's note now exists
- **GIVEN** the row of a create of `[[Ideas]]` shows "Ideas" as text
- **WHEN** the call ends and the note was created at `Inbox/Ideas.md`
- **THEN** the row shows "Ideas" as a link that opens `Inbox/Ideas.md`

#### Scenario: A link with a heading that is refused
- **GIVEN** the vault has no note named "Ideas"
- **WHEN** the agent creates `[[Ideas#Goals]]` and the call is refused
- **THEN** the row shows "Ideas" as text, not a link, without brackets

### Requirement: A path to a missing note in a reply shows as an unresolved link
In a reply, its expanded reasoning and the todo list, the chat SHALL show a `.md` path inside the vault to a note that does not exist as an unresolved link named by its shortest unique label, without `.md`, when the path is a code span's only content or stands in prose without spaces. A click on such a link SHALL create the note and open it, as a click on an unresolved link in a reply does, in the reply, the reasoning and the todo list alike.

#### Scenario: A path to a note that does not exist
- **GIVEN** the vault has no `Ideas/New.md` and no `Ideas/Other idea.md`
- **WHEN** a reply says "see Ideas/New.md" and "see `Ideas/Other idea.md`"
- **THEN** the reply shows "New" and "Other idea" as unresolved links, without `.md`
- **AND** each looks and acts as an unresolved note link the agent wrote

#### Scenario: A path to a missing note in reasoning or a todo item
- **GIVEN** the vault has no `Ideas/New.md`
- **WHEN** a todo item is "Write `Ideas/New.md`" and the user clicks "New"
- **THEN** "New" shows as an unresolved link, and the click creates `Ideas/New.md` and opens it, as the same link in a reply would

#### Scenario: The note was created after the todo item was shown
- **GIVEN** a todo item shows "New" as an unresolved link to `Ideas/New`
- **WHEN** `Ideas/New.md` is created and the user then clicks "New"
- **THEN** the existing note opens and no second note is created

#### Scenario: A missing note in an undo notice still is not created
- **GIVEN** an undo notice names "Ideas", which no longer exists
- **WHEN** the user clicks "Ideas"
- **THEN** a notice says that the note was not found, and no note is created

### Requirement: The chat input shows note links by their label
Each complete wikilink in the chat input, wherever its text came from, SHALL be shown as a note link that reads only its label: the text after `|`; else the note's name without its folder; with a heading, "Name > Heading"; never `.md`. A link SHALL NOT form while the caret is inside it. A link in a code span and an embed SHALL stay text. The text SHALL stay as typed for send, queue, Copy and Cut. Links SHALL open, open in a new tab and preview as other chat note links.

#### Scenario: A picked link shows its label
- **GIVEN** the vault has `Projects/Alpha/Plan.md` and no other note named "Plan"
- **WHEN** the user picks "Plan" in the note picker
- **THEN** the input shows the link "Plan" while its text holds `[[Projects/Alpha/Plan|Plan]]`

#### Scenario: A hand-typed link shows once it is complete
- **GIVEN** "Auto pair brackets" is on and the vault has `Inbox.md`
- **WHEN** the user types "[[Inbox", so the input holds `[[Inbox]]` with the caret before `]]`
- **THEN** the input shows `[[Inbox]]` as text, and the note picker is open
- **AND** when the user types "]]", which steps over the paired brackets, the input shows the link "Inbox"

#### Scenario: A hand-typed link without pairing
- **GIVEN** "Auto pair brackets" is off and the vault has `Inbox.md`
- **WHEN** the user types "[[Inbox]]"
- **THEN** the input shows the link "Inbox" after the last `]`

#### Scenario: A link without a label shows the note's name
- **WHEN** the input holds `see [[Projects/Alpha/Plan]]` with the caret at the end
- **THEN** the input shows "see Plan" with "Plan" as a link

#### Scenario: A heading link
- **WHEN** the user picks the heading "Goals" of `Projects/Alpha/Plan.md`
- **THEN** the input holds `[[Projects/Alpha/Plan#Goals|Plan > Goals]]` and shows the link "Plan > Goals"

#### Scenario: A link to a missing note
- **GIVEN** the vault has no note "Ideas"
- **WHEN** the input holds `[[Ideas]]` with the caret at the end
- **THEN** the input shows the link "Ideas" in the unresolved look

#### Scenario: A link to a note outside Allowed folders
- **GIVEN** "Allowed folders" is `Projects` and the vault has `Private/Plan.md`
- **WHEN** the input holds `[[Private/Plan|Plan]]` with the caret at the end
- **THEN** the input shows the link "Plan" in the unresolved look

#### Scenario: A link in inline code stays text
- **WHEN** the input holds "use `[[Plan]]` literally" with the caret at the end
- **THEN** the input shows "use `[[Plan]]` literally" as text, without a link

#### Scenario: An embed stays text
- **WHEN** the input holds `![[Plan]]` with the caret at the end
- **THEN** the input shows `![[Plan]]` as text

#### Scenario: A recalled prompt shows its links
- **GIVEN** the user sent "Summarize [[Projects/Alpha/Plan|Plan]]"
- **WHEN** the user presses Up in the empty input
- **THEN** the input shows "Summarize Plan" with "Plan" as a link
- **AND** the same holds for a message taken back from the queue with Up or Edit, and for a sent message put back by Edit

#### Scenario: Copy and Cut give the text as typed
- **GIVEN** the input shows "Read Plan" and holds "Read [[Projects/Alpha/Plan|Plan]]"
- **WHEN** the user selects all, copies, and pastes into a note
- **THEN** the note receives "Read [[Projects/Alpha/Plan|Plan]]"
- **AND** Cut gives the same text and leaves the input empty

#### Scenario: Click a link in the input
- **GIVEN** the input shows the link "Plan" to `Projects/Alpha/Plan.md`
- **WHEN** the user clicks it
- **THEN** `Projects/Alpha/Plan.md` opens in the current tab and the input keeps its text
- **AND** a click with Cmd/Ctrl held, or with the middle mouse button, opens it in a new tab

#### Scenario: Preview a link in the input
- **GIVEN** page preview is on and the input shows the link "Plan"
- **WHEN** the user hovers it with Cmd/Ctrl held
- **THEN** the note's preview is shown

#### Scenario: Click a link to a missing note in the input
- **GIVEN** the input shows the unresolved link "Ideas" for `[[Ideas]]`
- **WHEN** the user clicks it
- **THEN** a notice says the note was not found and no note is created

### Requirement: A note link in the chat input is edited as one unit
A note link shown in the chat input SHALL behave as one character while editing: the arrow keys, with or without Shift or word modifiers, SHALL move over it in one step, and neither the caret nor either end of a selection SHALL stop inside it. Backspace right after it and Delete right before it SHALL remove the whole link, and one Undo SHALL bring it back. Its text SHALL never be shown raw while it stays a link.

#### Scenario: The caret skips the link
- **GIVEN** the input shows "Read Plan now" holding "Read [[Projects/Alpha/Plan|Plan]] now", with the caret after "Read "
- **WHEN** the user presses Right
- **THEN** the caret is after the link, before " now"
- **AND** Left brings it back before the link

#### Scenario: Backspace removes the whole link
- **GIVEN** the input holds "Read [[Projects/Alpha/Plan|Plan]]" with the caret at the end
- **WHEN** the user presses Backspace
- **THEN** the input holds "Read "
- **AND** one Undo brings back "Read [[Projects/Alpha/Plan|Plan]]", shown as "Read Plan"

#### Scenario: Delete removes the whole link
- **GIVEN** the input holds "[[Inbox]] first" with the caret at the start
- **WHEN** the user presses Delete
- **THEN** the input holds " first"

#### Scenario: Two links side by side
- **GIVEN** the input holds `[[A]][[B]]` with the caret at the end
- **WHEN** the user presses Backspace
- **THEN** the input holds `[[A]]` and shows the link "A"

#### Scenario: A selection covers whole links
- **GIVEN** the input holds "Read [[Projects/Alpha/Plan|Plan]] now"
- **WHEN** the user extends a selection with Shift+Left from the end, or drags the mouse across part of the link
- **THEN** the selection ends before or after the link, never inside it
- **AND** typing over the selection replaces the whole link

#### Scenario: Up and Down still decide on text lines
- **GIVEN** the input holds "Read [[Projects/Alpha/Plan|Plan]]" on one line and earlier prompts exist
- **WHEN** the user presses Up with the caret after the link
- **THEN** the previous prompt is recalled, as on any first line

#### Scenario: A composition next to a link
- **GIVEN** the input shows the link "Plan" with the caret right after it
- **WHEN** the user composes "日本" with an input method
- **THEN** the input holds `[[Projects/Alpha/Plan|Plan]]日本`, the link still shows as "Plan", and the caret is after the composed text

### Requirement: A note named AGENTS at the vault root gives every chat its instructions
Each time a chat session is created or a conversation's session is resumed, the plugin SHALL read the note `AGENTS` at the vault root and give its text to Copilot as standing instructions, without its frontmatter. The note SHALL need no setting and no frontmatter. A missing or empty note SHALL give no instructions and no notice. An edit SHALL apply to the next session created or resumed, never to a session already open.

#### Scenario: A new chat gets the note's text
- **GIVEN** the vault root has a note `AGENTS` that says "Always end your reply with the word PINEAPPLE."
- **WHEN** the user starts a new conversation and sends "hello"
- **THEN** the reply ends with PINEAPPLE

#### Scenario: A continued conversation gets the current text
- **GIVEN** a conversation whose session was created while `AGENTS` asked for PINEAPPLE, and the note now asks for MANGO
- **WHEN** Obsidian restarts and the user sends a message in that conversation
- **THEN** the resumed session gets the note's current text, and the reply ends with MANGO

#### Scenario: An edit does not reach the open session
- **GIVEN** a conversation whose session is open and got PINEAPPLE
- **WHEN** the user changes `AGENTS` to ask for MANGO and sends another message in that conversation
- **THEN** the reply still follows the text the session got, PINEAPPLE
- **AND** a new conversation started afterwards gets MANGO

#### Scenario: No note
- **GIVEN** the vault root has no note named `AGENTS`
- **WHEN** a chat session is created
- **THEN** it gets no instructions from the vault, and no notice shows

#### Scenario: An empty note
- **GIVEN** `AGENTS` holds only frontmatter, blank lines or nothing
- **WHEN** a chat session is created
- **THEN** it gets no instructions from the vault, and no notice shows

#### Scenario: Frontmatter is not passed
- **GIVEN** `AGENTS` starts with frontmatter holding `tags: [config]`, followed by its text
- **WHEN** a chat session is created
- **THEN** it gets the text after the frontmatter, and not the frontmatter

#### Scenario: The name in another case
- **GIVEN** the vault root has a note `agents` and no note `AGENTS`
- **WHEN** a chat session is created
- **THEN** it gets the text of `agents`

#### Scenario: A note in a subfolder
- **GIVEN** the only note named `AGENTS` is in the folder `Projects`
- **WHEN** a chat session is created
- **THEN** it gets no instructions from the vault

#### Scenario: A note that cannot be read
- **GIVEN** `AGENTS` exists but reading it fails
- **WHEN** the user sends a message in a new conversation
- **THEN** the turn runs in a session without instructions from the vault

### Requirement: Only chat sessions get the instructions note
The text of the `AGENTS` note SHALL reach only chat sessions, never editor actions or inline edits. It SHALL reach the model as instructions, never as part of the user's message, the transcript or the conversation's stored messages.

#### Scenario: An editor action
- **GIVEN** `AGENTS` asks to end every reply with PINEAPPLE
- **WHEN** the user runs an editor action on a note
- **THEN** the result holds no PINEAPPLE that the action's prompt did not ask for

#### Scenario: Not in the user's message or the transcript
- **GIVEN** `AGENTS` says "Always end your reply with the word PINEAPPLE."
- **WHEN** the user sends "hello" in a new conversation
- **THEN** the user's message shows and is stored as "hello", and no part of the transcript shows the note's text

### Requirement: The instructions note is an ordinary note
`AGENTS` SHALL stay an ordinary note: the vault tools SHALL read it and change it under the usual rules, like any other note. The plugin SHALL read it for instructions whatever the vault tools' Allowed folders say.

#### Scenario: The root is outside Allowed folders
- **GIVEN** Allowed folders is set to `Projects`, and `AGENTS` at the vault root asks for PINEAPPLE
- **WHEN** the user starts a new conversation and sends "hello"
- **THEN** the reply ends with PINEAPPLE

#### Scenario: The agent edits the note
- **GIVEN** "Agents can change notes" is on and the vault root is in Allowed folders
- **WHEN** the user asks the agent to add a line to `AGENTS`
- **THEN** the agent edits it with the vault write tools, and the change is reviewed like any other note's

### Requirement: Instruction notes share one budget of 24,000 characters, whole notes only
The instruction notes of a session SHALL share one budget of 24,000 characters, counting what reaches Copilot: intro line, headings and texts. Only the notes for the session's agent SHALL count. Notes SHALL be taken in order; a note that does not fit SHALL be left out whole, never cut, and later notes SHALL still be tried. `AGENTS` too. When a note is left out, one notice SHALL show at each create or resume, naming each left-out note as a link with its size and the budget.

#### Scenario: A long note
- **GIVEN** `AGENTS` holds 9,000 characters of text, starting with "Always end your reply with the word PINEAPPLE."
- **WHEN** the user starts a new conversation and sends "hello"
- **THEN** the session gets the whole text, the reply ends with PINEAPPLE, and no notice shows

#### Scenario: A note that does not fit is left out whole and the next one is still tried
- **GIVEN** `AGENTS` holds 10,000 characters, `Kinetic/instructions/A` 20,000 characters and `Kinetic/instructions/B` 2,000 characters
- **WHEN** a chat session is created
- **THEN** the session gets `AGENTS` and `B` whole and nothing of `A`
- **AND** one notice names `A` as a link, with its size 20,000 and the budget 24,000

#### Scenario: Notes for other agents take no budget
- **GIVEN** `Kinetic/instructions/Data` holds 15,000 characters for `data-curator`, `Kinetic/instructions/Tech` 15,000 characters for `tech-curator`, and `House rules` 500 characters for every agent
- **WHEN** a session with `Data curator` is created, and then one with `Tech curator`
- **THEN** each session gets its own wiki's note and `House rules` whole, and no notice shows

#### Scenario: A note that travels with the agent counts
- **GIVEN** `AGENTS` holds 10,000 characters, `Kinetic/instructions/Wiki rules` 20,000 characters for `wiki-curator`
- **WHEN** a session with `Wiki curator` selected is created
- **THEN** the session gets `AGENTS` and nothing of `Wiki rules`, and the notice names `Wiki rules`

#### Scenario: AGENTS over the budget
- **GIVEN** `AGENTS` holds 30,000 characters and `Kinetic/instructions/House rules` 500 characters
- **WHEN** a chat session is created
- **THEN** the session gets `House rules` and nothing of `AGENTS`, and the notice names `AGENTS`

#### Scenario: Once per session
- **GIVEN** the session of a conversation left a note out and showed the notice
- **WHEN** the user sends another message in that conversation
- **THEN** no notice shows

#### Scenario: Exactly 8,000 characters
- **GIVEN** `AGENTS` holds exactly 8,000 characters of text and there is no other instruction note
- **WHEN** a chat session is created
- **THEN** the session gets the whole text, and no notice shows

#### Scenario: Exactly at the budget
- **GIVEN** the notes, with the intro line and the headings, hold exactly 24,000 characters
- **WHEN** a chat session is created
- **THEN** the session gets every note, and no notice shows

### Requirement: Instruction notes are logged by path and size, never by text
The plugin SHALL log from `chat-session` at warn once per left-out note, with its path, its size and the budget, and once per note that exists but cannot be read, with its path and the error as details. It SHALL never log a note's text, and SHALL log nothing new at info.

#### Scenario: Over the cap
- **GIVEN** `Kinetic/instructions/A` holds 30,000 characters
- **WHEN** a chat session is created
- **THEN** the log has one `chat-session` warning that the instruction note was left out, with `Kinetic/instructions/A.md`, the size 30,000 and the budget 24,000, and none of the note's text

#### Scenario: A failed read
- **GIVEN** reading `Kinetic/instructions/B` fails
- **WHEN** a chat session is created
- **THEN** the log has one `chat-session` warning that the instruction note could not be read, with its path and the error as details
- **AND** the session is created with the other notes

#### Scenario: Level info
- **GIVEN** "Log level" is info and instruction notes exist
- **WHEN** a chat session is created
- **THEN** the log has no new line about the instructions

### Requirement: Notes in the instructions folder give every chat further instructions
At each chat session create and resume, the plugin SHALL give Copilot as instructions the root `AGENTS` note first, then every Markdown note in the Kinetic folder's `instructions` folder and its subfolders that applies to the selected agent (custom-agents), by path in code-point order. Each note SHALL go without its frontmatter, trimmed, under a heading with its link; an empty note SHALL be skipped. The notes SHALL reach chat sessions only, never the user's message or the transcript.

#### Scenario: Two notes in order
- **GIVEN** "Kinetic folder" is `Kinetic`, `AGENTS` asks to start each reply with APPLE, and `Kinetic/instructions/House rules` asks to end each reply with PEAR
- **WHEN** the user starts a new conversation and sends "hello"
- **THEN** the reply starts with APPLE and ends with PEAR
- **AND** the session got `AGENTS` before `House rules`

#### Scenario: Subfolders and order
- **GIVEN** the instructions folder holds `b.md`, `a/z.md` and `B.md`
- **WHEN** a chat session is created
- **THEN** the notes come in the order `B.md`, `a/z.md`, `b.md` (code-point order of the path)

#### Scenario: Order with notes for other agents
- **GIVEN** the instructions folder holds `a.md` for every agent, `b.md` with `kinetic-agents: wiki-curator` and `c.md` for every agent
- **WHEN** a "Chat" session is created
- **THEN** the notes come in the order `a.md`, `c.md`, with nothing of `b.md`

#### Scenario: A note for the selected agent
- **GIVEN** `Kinetic/instructions/Wiki rules` with `kinetic-agents: wiki-curator`, and `House rules` for every agent
- **WHEN** a session with `Wiki curator` selected is created
- **THEN** `AGENTS` and `House rules` reach the session's instructions, and `Wiki rules` reaches the agent with its own instructions (custom-agents)

#### Scenario: Only Markdown notes
- **GIVEN** the instructions folder holds `schema.md` and `diagram.png`
- **WHEN** a chat session is created
- **THEN** the session gets `schema` and nothing of `diagram.png`

#### Scenario: An empty note is skipped
- **GIVEN** `Kinetic/instructions/Draft` holds only frontmatter
- **WHEN** a chat session is created
- **THEN** the session gets no heading for `Draft`, and the row does not list it

#### Scenario: No instructions folder
- **GIVEN** the Kinetic folder has no `instructions` folder, and `AGENTS` exists
- **WHEN** a chat session is created
- **THEN** the session gets `AGENTS` alone, and nothing is logged at warn

#### Scenario: A note that cannot be read
- **GIVEN** reading `Kinetic/instructions/B` fails
- **WHEN** the user sends a message in a new conversation
- **THEN** the turn runs with the other notes, and the row marks `B` as unreadable

#### Scenario: An editor action
- **GIVEN** an instruction note asks to end every reply with PINEAPPLE
- **WHEN** the user runs an editor action on a note
- **THEN** the result holds no PINEAPPLE that the action's prompt did not ask for

#### Scenario: Another Kinetic folder
- **GIVEN** "Kinetic folder" is `Config/Agent`, and `Config/Agent/instructions/Rules` asks for MANGO
- **WHEN** a chat session is created
- **THEN** the session gets `Rules`, and notes in `Kinetic/instructions/` are not read

### Requirement: The chat shows which instruction notes the conversation got
Under the chat header, an "Instructions:" row SHALL list the instruction notes of the conversation's open session as links with their shortest unique label, never with `.md` or a path. A left-out or unreadable note SHALL be listed marked, with the reason as a tooltip; a note for other agents SHALL not be listed. Without an open session, the row SHALL show what a new session with the selected agent would get. Without any such note, the row SHALL be hidden.

#### Scenario: A session with two notes
- **GIVEN** the open session got `AGENTS` and `House rules`
- **WHEN** the user looks at the chat
- **THEN** the row reads "Instructions:" followed by `AGENTS` and `House rules` as links, and clicking one opens the note

#### Scenario: A left-out note
- **GIVEN** the open session left `A` out over the budget
- **WHEN** the user looks at the row
- **THEN** `A` is listed marked as left out, and its tooltip names its size and the budget

#### Scenario: No open session
- **GIVEN** the chat shows a new conversation that has no session yet, and `AGENTS` exists
- **WHEN** the user looks at the chat
- **THEN** the row lists `AGENTS`, what a new session would get

#### Scenario: The selected agent changes before the first message
- **GIVEN** a new conversation with "Chat", and `Wiki rules` for `wiki-curator` only
- **WHEN** the user selects `Wiki curator`
- **THEN** the row lists `Wiki rules`, and after the user selects "Chat" again it no longer does

#### Scenario: A note for the selected agent is listed
- **GIVEN** the open session of a conversation with `Wiki curator`, and `Wiki rules` for `wiki-curator` only
- **WHEN** the user looks at the row
- **THEN** the row lists `AGENTS` and `Wiki rules`, though `Wiki rules` travels with the agent's own instructions

#### Scenario: Notes for other agents are not listed
- **GIVEN** the open session of a "Chat" conversation, and `Wiki rules` for `wiki-curator` only
- **WHEN** the user looks at the row
- **THEN** `Wiki rules` is not listed

#### Scenario: No notes
- **GIVEN** there is no `AGENTS` note and no note in the instructions folder
- **WHEN** the user looks at the chat
- **THEN** no "Instructions:" row shows

### Requirement: The row marks instruction notes changed since the session started
While a conversation's session is open, a note in its "Instructions:" row that was changed, added or removed after the session started SHALL get a marker whose tooltip says that the note changed since the session started and that the change applies in a new conversation. An edit of `kinetic-agents` SHALL count as a change; a note for other agents SHALL get no marker when edited. The open session SHALL keep the instructions it started with; nothing SHALL be read again or restarted.

#### Scenario: An edited note
- **GIVEN** a conversation's session is open and got `House rules`
- **WHEN** the user edits `House rules`
- **THEN** within a second `House rules` in the row gets the marker
- **AND** the next reply in that conversation still follows the old text

#### Scenario: An edited kinetic-agents
- **GIVEN** a "Chat" session is open and got `House rules`
- **WHEN** the user adds `kinetic-agents: wiki-curator` to `House rules`
- **THEN** `House rules` in the row gets the marker, and the open session keeps it
- **AND** a new "Chat" conversation does not get it

#### Scenario: A note for other agents is edited
- **GIVEN** a "Chat" session is open, and `Wiki rules` for `wiki-curator` only
- **WHEN** the user edits `Wiki rules`
- **THEN** the row does not list `Wiki rules` and shows no marker

#### Scenario: An added note
- **GIVEN** a conversation's session is open
- **WHEN** the user creates `Kinetic/instructions/New`
- **THEN** the row lists `New` with the marker

#### Scenario: A removed or renamed note
- **GIVEN** a conversation's session is open and got `House rules`
- **WHEN** the user deletes or renames `House rules`
- **THEN** the row keeps `House rules` with the marker, and a renamed note is also listed under its new name with the marker

#### Scenario: A new conversation
- **GIVEN** a note was marked in a conversation
- **WHEN** the user starts a new conversation and sends a message
- **THEN** its row shows the current notes without markers

#### Scenario: A note outside the watched notes
- **WHEN** the user edits a note that is neither `AGENTS` nor in the instructions folder
- **THEN** no marker appears

### Requirement: A session opens with the conversation's selected agent
A new session SHALL start with the conversation's selected agent. A resumed session SHALL run with the conversation's selected agent, also when it last ran with another one. When a resumed session cannot be set to its agent, the plugin SHALL start a new session instead, as for a session that cannot be resumed.

#### Scenario: A new conversation with an agent
- **GIVEN** a new conversation with `Researcher` selected
- **WHEN** the user sends the first message
- **THEN** a new session is created and `researcher` answers

#### Scenario: A switch resumes the session with the new agent
- **GIVEN** a conversation with "Chat", a session and earlier turns that mention "Heron"
- **WHEN** the user selects `Researcher` and asks which word was mentioned
- **THEN** the message runs in the conversation's resumed session with `researcher`, so the reply can name "Heron"

#### Scenario: The resumed session cannot take the agent
- **GIVEN** a conversation with `Researcher` selected whose last session Copilot resumes but refuses to set to `researcher`
- **WHEN** the user sends a message
- **THEN** the message runs in a new session with `researcher`, and the reply says that the earlier turns were not resumed

### Requirement: A "Chat" conversation asks Copilot about agents only after a note agent
A conversation with "Chat" whose session has never run with a note agent SHALL resume without any request to Copilot to select or deselect an agent. One whose session has run with a note agent SHALL be set back to "Chat" when it resumes. Resuming for an edit SHALL follow the same rules.

#### Scenario: A plain chat resumes without an agent request
- **GIVEN** a conversation that has only ever used "Chat", with a closed session
- **WHEN** the user sends a message
- **THEN** the session is resumed and the main agent answers, and the plugin asks Copilot neither to select nor to deselect an agent

#### Scenario: Back to "Chat" after a note agent
- **GIVEN** a conversation whose session ran with `researcher`, and the user selected "Chat" since
- **WHEN** the user sends a message
- **THEN** the session is resumed and set back to the main agent, and the main agent answers

### Requirement: Switching the agent closes the conversation's session
Selecting another agent in a conversation with an open session SHALL deny the session's open approval cards and close the session, as a model change does, so the next message opens it again with the new agent. The agent can only be switched while no turn runs.

#### Scenario: Close on switch
- **GIVEN** a conversation with an open session
- **WHEN** the user selects another agent
- **THEN** the session is closed, and the next message resumes it

#### Scenario: Another view's conversation
- **GIVEN** two chat views show different conversations, each with an open session
- **WHEN** the user switches the agent in the first view
- **THEN** only the first view's session is closed

### Requirement: A new conversation starts with the default agent
The plugin SHALL offer the setting `defaultAgent` ("Default agent" in the Chat section, under "Default chat model"; `chat` for "Chat" or the name of a valid agent note; default `chat`), stored with the plugin options. A new conversation SHALL start with it when it names a valid agent, else with "Chat". The field SHALL list "Chat" and the valid agents; a saved agent that is not valid SHALL show as selected with "(missing)".

#### Scenario: Fresh install
- **GIVEN** no plugin data has been saved
- **WHEN** the chat creates its first conversation
- **THEN** the conversation's agent is "Chat"

#### Scenario: Change the default agent
- **GIVEN** the chat shows a conversation with "Chat"
- **WHEN** the user sets "Default agent" to `Researcher` and starts a new conversation
- **THEN** the new conversation has `Researcher` selected, without a restart, and the earlier one keeps "Chat"

#### Scenario: The default agent is gone
- **GIVEN** "Default agent" is `researcher` and its note was deleted
- **WHEN** the user opens the settings tab and then starts a new conversation
- **THEN** the field shows "researcher (missing)", and the new conversation starts with "Chat" without a notice

#### Scenario: A default agent with a model
- **GIVEN** "Default agent" is `Reviewer` with `model: gpt-5`, which the catalog offers, and "Default chat model" is Auto
- **WHEN** the user starts a new conversation
- **THEN** the conversation has `Reviewer` selected and uses GPT-5, and the model picker shows GPT-5 and cannot be changed while `Reviewer` is selected

### Requirement: Sessions are logged with their selected agent
The "Session created" and "Session resumed" lines SHALL name the conversation's selected agent (`chat` for "Chat"). A resumed session that cannot be set to its agent SHALL be logged at error with the conversation, the session and the agent.

#### Scenario: A resumed session's line
- **GIVEN** "Log level" is debug and a conversation with `researcher` selected
- **WHEN** its session is resumed
- **THEN** the "Session resumed" line names `researcher`, and no line holds the agent's prompt or description

### Requirement: A skill the model loads shows as one row
Each skill the model loads SHALL show as one compact row in the tool-row style, "Loaded skill <name>", linking the name to the skill note while a valid skill of that name exists; a failed or refused load SHALL show "Could not load skill <name>" with its short reason. The row SHALL never show the skill's text or the call's arguments, and SHALL be saved and dropped like a tool row. A `/name` run SHALL itself show no row; a later load by the model SHALL show one.

#### Scenario: A load by the model
- **WHEN** the model loads the skill `wiki-ingest`
- **THEN** the reply shows one row "Loaded skill wiki-ingest" in the tool-row style, without a card
- **AND** clicking `wiki-ingest` opens the skill note

#### Scenario: Expanding the row
- **GIVEN** a reply with the row "Loaded skill wiki-ingest"
- **WHEN** the user expands it
- **THEN** it shows neither the skill's instructions nor the call's arguments

#### Scenario: A refused load
- **WHEN** the model asks for a skill the session does not list
- **THEN** the reply shows "Could not load skill <name>" as failed, with "skill not available" on its row and the reason when expanded

#### Scenario: Inside a sub-agent
- **WHEN** a sub-agent loads `wiki-ingest`
- **THEN** the row shows inside that sub-agent's block

#### Scenario: Saved, reloaded and edited
- **GIVEN** a reply with the row "Loaded skill wiki-ingest"
- **WHEN** the user reopens the conversation after a restart
- **THEN** the row is shown again, without the skill's text
- **AND** when the user edits the message of that turn, the row goes with the turn's reply

#### Scenario: A skill gone since
- **GIVEN** a saved reply with the row "Loaded skill wiki-ingest" and the skill note deleted since
- **WHEN** the user opens the conversation
- **THEN** the row shows `wiki-ingest` as plain text, without a link

#### Scenario: A `/name` run
- **WHEN** the user runs `/wiki-ingest`
- **THEN** the run itself shows no "Loaded skill" row
- **AND** if the model loads `wiki-ingest` again during the reply, that load shows its own row

### Requirement: Nothing in the chat loads from outside the vault by itself
Showing Markdown in the chat (replies, command blocks, the user's message, diffs) SHALL NOT request anything from outside the vault, streaming, complete or reopened. Vault images, audio and video, and `data:` images, SHALL show. Any other address SHALL load nothing. Other plugins SHALL NOT be given the chat's external links, also from remote images or formulas, during a render. A formula SHALL be drawn only if it holds just commands the plugin knows; any other SHALL show as its source.

#### Scenario: A remote image in a reply
- **WHEN** a reply contains `![chart](https://example.com/c.png?q=text)`
- **THEN** showing it sends no request to example.com

#### Scenario: A remote image written another way
- **WHEN** a reply contains a remote image with a reference (`![chart][1]`), inside a link, in a table cell or in a callout
- **THEN** showing it sends no request

#### Scenario: A remote image while the reply streams
- **WHEN** a reply streams `![chart](https://exam`, then `ple.com/c.png)`
- **THEN** no request is sent at any time, not to a shortened address either

#### Scenario: HTML that loads content
- **WHEN** a reply contains an HTML image, frame, video, audio, object or SVG image, or an HTML element with a style that names a remote address
- **THEN** showing it sends no request

#### Scenario: A video or a post
- **WHEN** a reply contains `![](https://www.youtube.com/watch?v=abc)` or an image link to a post on x.com
- **THEN** no player or post loads, and each shows as a link

#### Scenario: A file outside the vault or a network share
- **WHEN** a reply contains `![a](file:///etc/a.png)`, `![b](//server/share/b.png)` and, on Windows, `![c](\\server\share\c.png)`
- **THEN** nothing is read from the disk or the network, and each shows as text, not as a link

#### Scenario: An image in the text itself
- **WHEN** a reply contains an image with a `data:image/png` address
- **THEN** the image shows

#### Scenario: The user's own message
- **WHEN** the user sends a message with a remote image
- **THEN** it shows as in a reply, and no request is sent

#### Scenario: A plugin that adds a site icon to external links
- **GIVEN** a plugin loads a site icon for each external link it is given when Markdown is rendered
- **WHEN** a reply contains `[report](https://example.com/r)` and `![chart](https://cdn.example.com/c.png)`
- **THEN** the plugin is given neither link and no icon is requested
- **AND** both show as links that open in the browser on a click

#### Scenario: A link inside a formula
- **GIVEN** a plugin loads a site icon for each external link it is given when Markdown is rendered
- **WHEN** a reply contains the formula `$\href{https://example.com/r}{x}$`
- **THEN** the plugin is given no link and no icon is requested
- **AND** the formula shows

#### Scenario: A formula that would load an image while it is drawn
- **WHEN** a reply contains the formula `$\mmlToken{mglyph}[src="https://example.com/a.png"]{}$` between two paragraphs
- **THEN** no request is sent and the formula shows as its source
- **AND** the rest of the reply renders

#### Scenario: A formula with a command the plugin does not know
- **WHEN** a reply contains the formulas `$\frac{a}{b}$` and `$\unknowncommand{x}$`
- **THEN** the first is drawn and the second shows as its source

#### Scenario: A reopened conversation
- **GIVEN** a conversation saved by an earlier version holds a reply with a remote image
- **WHEN** the user opens it
- **THEN** no request is sent

### Requirement: A remote image shows as a link that names its host
An image with an `http` or `https` address in the chat SHALL show as a link with its alt text, if it has one, followed by the host of its address. Hovering it SHALL show the full address. Only a click SHALL open it, in the browser. A remote image inside a link SHALL leave that link working and show as its alt text, or its host without one. The host shown SHALL be the one the address leads to.

#### Scenario: With alt text
- **WHEN** a reply contains `![Sales chart](https://cdn.example.com/c.png)`
- **THEN** it shows the link "Sales chart (cdn.example.com)"
- **AND** hovering it shows `https://cdn.example.com/c.png`

#### Scenario: Without alt text
- **WHEN** a reply contains `![](https://cdn.example.com/c.png)`
- **THEN** it shows the link "Image (cdn.example.com)"

#### Scenario: Click
- **WHEN** the user clicks the link
- **THEN** the address opens in the browser and nothing loads in the chat

#### Scenario: An address that looks like another host
- **WHEN** a reply contains `![logo](https://github.com@evil.example/x.png)`
- **THEN** the link names evil.example

#### Scenario: An image inside a link
- **WHEN** a reply contains `[![build](https://img.example/b.svg)](https://example.com/ci)`
- **THEN** it shows "build" as a link to `https://example.com/ci`

### Requirement: Code in the chat is shown and never run
Fenced, indented and inline code in the chat SHALL show as code, whatever its language, and SHALL NOT be run or replaced by Obsidian or by another plugin. This includes Mermaid, `query` and `base` blocks. Only a code span that holds a note's path still shows as a link to the note. Fenced code SHALL keep its highlighting and its copy button, and the button SHALL copy the code as written.

#### Scenario: A block another plugin handles
- **GIVEN** a plugin handles code blocks of the language "probe"
- **WHEN** a reply contains a fenced code block in "probe"
- **THEN** the plugin's handler is not called and the block shows its code

#### Scenario: Inline code another plugin looks for
- **GIVEN** a plugin replaces inline code that starts with "="
- **WHEN** a reply contains the inline code `= 1 + 1`
- **THEN** the reply shows "= 1 + 1" as inline code

#### Scenario: A Mermaid block
- **WHEN** a reply contains a Mermaid block
- **THEN** it shows as a code block

#### Scenario: Highlighting and copy
- **WHEN** a reply contains a fenced code block in JavaScript
- **THEN** it is highlighted as in a note, and its copy button copies the code as written

#### Scenario: Image or HTML syntax inside code
- **WHEN** a reply contains a code block holding `![a](https://example.com/a.png)` and `<img src="x">`
- **THEN** the code shows exactly these characters

#### Scenario: Notes are not affected
- **GIVEN** a plugin handles code blocks of the language "probe"
- **WHEN** the user opens a note with such a block
- **THEN** the plugin's handler runs as before

### Requirement: HTML in the chat shows as text
HTML in the chat SHALL show as the text that was written, except formatting tags without attributes (`br`, `hr`, `b`, `strong`, `i`, `em`, `u`, `s`, `del`, `ins`, `mark`, `small`, `sub`, `sup`, `kbd`, `q`, `code`, `pre`, `details`, `summary`), which SHALL format, and closed comments, which SHALL stay hidden. An address in angle brackets inside an HTML block such as `<details>` MAY be missing from what is shown.

#### Scenario: A formatting tag
- **WHEN** a reply contains `H<sub>2</sub>O` and a table cell with `one<br>two`
- **THEN** the 2 is a subscript and the cell has two lines

#### Scenario: Any other tag
- **WHEN** a reply contains `<iframe src="https://example.com"></iframe>` or `<b onclick="x()">bold</b>`
- **THEN** it shows these tags as text

#### Scenario: A comparison and math
- **WHEN** a reply contains `a < b` and `$x<y$`
- **THEN** it shows "a < b", and the formula as before

### Requirement: Chat text that cannot be made safe shows as plain text
When the plugin cannot apply these limits to a text, it SHALL show that text as plain text and SHALL NOT render it without them. Copy, Insert and the saved conversation SHALL keep the text unchanged by these limits.

#### Scenario: The guard fails
- **WHEN** preparing a reply's text for rendering fails
- **THEN** the reply shows its text as plain text, no request is sent, and the chat keeps working

#### Scenario: Copy and Insert
- **GIVEN** a completed reply contains `![chart](https://example.com/c.png)` and an HTML tag
- **WHEN** the user clicks Copy, or Insert into an open note
- **THEN** the text holds both as the agent wrote them

### Requirement: Content the chat did not load is logged without its address
When a text holds content the chat did not load, or a formula it did not draw because of an unknown command, the plugin SHALL log once per shown text, from `chat-session` at debug, how many pieces of each kind. It SHALL log a warning when the check after a render finds something that points outside, and when a text shows as plain text because the guard failed. These lines SHALL NOT hold an address, a host or any of the text.

#### Scenario: A reply with two remote images
- **GIVEN** "Log level" is debug
- **WHEN** a reply with two remote images completes
- **THEN** the log has one `chat-session` line that says two images were not loaded, without their addresses or hosts

#### Scenario: The guard fails
- **WHEN** the guard fails for a reply
- **THEN** the log has a `chat-session` warning that names the message but holds none of its text
