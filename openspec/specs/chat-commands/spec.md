# chat-commands Specification

## Purpose

Commands in the chat: a `/` menu in the chat input, running a typed `/name input` instead of sending it, the plugin's own commands, and the blocks a command leaves in the conversation. The plugin interprets every `/`; nothing typed reaches the Copilot CLI as a command.

## Requirements

### Requirement: Typing / at the start of the chat input offers commands
When `/` is the first character of the chat input, ignoring leading blank lines, the chat SHALL open a menu of the commands whose name or alias matches what follows the `/`, updated as the user types, until the caret leaves the command's name. A `/` anywhere else SHALL stay text and open nothing. The `[[` note picker SHALL work as before, also in text that starts with a command.

#### Scenario: / in an empty input
- **WHEN** the user types `/` into the empty chat input
- **THEN** a menu lists /new, /help, /history, /rename and /agent, each with its description

#### Scenario: Typing filters the menu
- **WHEN** the user types `/re`
- **THEN** the menu lists /rename first

#### Scenario: A / in the middle of the text
- **WHEN** the user types `see a/b` or `Notes/2026`
- **THEN** no menu opens

#### Scenario: After blank lines
- **GIVEN** the input holds two empty lines
- **WHEN** the user types `/` on the third line
- **THEN** the menu opens

#### Scenario: The menu closes after the name
- **GIVEN** the menu is open on `/rename`
- **WHEN** the user types a space
- **THEN** the menu closes and the input holds `/rename `

#### Scenario: The note picker next to a command
- **GIVEN** the input holds `/rename `
- **WHEN** the user types `[[pla`
- **THEN** the note picker lists matching notes, and `#` still accepts the highlighted note

### Requirement: The command menu lists commands by match and source
Each row SHALL show the command's `/name`, its description, its input hint when it takes input, and a tag for its source (none for the plugin's own). Rows whose name or alias starts with the typed text SHALL come first, then other matches; inside each group the plugin's commands, then skills, then Copilot CLI commands. The menu SHALL show at most 10 rows. A command that cannot run now SHALL be shown dimmed with its reason.

#### Scenario: A row's parts
- **WHEN** the menu lists /rename
- **THEN** the row shows "/rename", the command's description and its input hint, with no source tag

#### Scenario: Prefix matches first
- **GIVEN** commands "rename" and "unread" are registered
- **WHEN** the user types `/re`
- **THEN** /rename is listed before /unread

#### Scenario: Sources in order
- **GIVEN** a plugin command "sum" and a skill "summary" both start with the typed text
- **WHEN** the user types `/su`
- **THEN** /sum is listed before /summary, and /summary carries the skills source tag

#### Scenario: At most ten rows
- **GIVEN** 14 registered commands match the typed text
- **WHEN** the menu opens
- **THEN** it lists 10 of them, and typing more narrows the list

#### Scenario: A command that cannot run now
- **GIVEN** a source registers a command that cannot run now, with the reason "after the reply"
- **WHEN** the menu lists it
- **THEN** its row is dimmed and reads "after the reply"

### Requirement: Keys act on the command menu while it is open
While the command menu is open, Enter, Tab and a click SHALL accept the selected row by putting `/name ` at the start of the input with the caret after it; Enter on a command that takes no input and can run now SHALL run it at once. Up and Down SHALL move in the list and Escape SHALL close it, keeping the text. None of these keys SHALL send or queue a message, recall a prompt or cancel a running turn. Enter that confirms a composition SHALL NOT accept a row.

#### Scenario: Enter on /new
- **GIVEN** the conversation has a reply and the menu is open on `/new`
- **WHEN** the user presses Enter
- **THEN** a new conversation starts and the input is empty

#### Scenario: Tab inserts, Enter then runs
- **GIVEN** the menu is open on `/ren` with /rename selected
- **WHEN** the user presses Tab
- **THEN** the input holds `/rename ` with the caret at its end and nothing runs
- **AND** when the user then presses Enter, the rename dialog opens

#### Scenario: Escape keeps the text
- **GIVEN** a reply is streaming and the menu is open on `/re`
- **WHEN** the user presses Escape
- **THEN** the menu closes, the input holds `/re` and the reply keeps streaming

#### Scenario: Up and Down move in the menu
- **GIVEN** earlier prompts exist and the menu is open
- **WHEN** the user presses Down and then Up
- **THEN** the selection moves in the menu and the input's text does not change

#### Scenario: A dimmed row is only inserted
- **GIVEN** the menu lists a dimmed command that takes no input
- **WHEN** the user selects it and presses Enter
- **THEN** the input holds `/name ` and the command does not run

#### Scenario: A composition is not accepted
- **GIVEN** the menu is open and the user is composing text with an input method
- **WHEN** the user presses Enter to confirm the composition
- **THEN** no row is accepted and nothing runs

### Requirement: Sending /name runs the command instead of a message
When the user sends text whose first line, ignoring leading blank lines, starts with `/` and the name or alias of a command that is not a skill, the plugin SHALL run it with the rest of the text as its input instead of sending a message, also while a turn runs, SHALL clear the input, and SHALL let Up recall the text until Obsidian restarts. A command that cannot run now SHALL NOT run; a notice SHALL give its reason and the text SHALL stay. Context chips SHALL stay for the next message.

#### Scenario: /rename with a title
- **WHEN** the user sends `/rename Q4 plan`
- **THEN** the conversation is titled "Q4 plan", the input is empty and no message appears in the conversation

#### Scenario: Up recalls a command
- **GIVEN** the user sent `/rename Q4 plan`
- **WHEN** the user presses Up in the empty input
- **THEN** the input holds `/rename Q4 plan`

#### Scenario: /rename without a title
- **WHEN** the user sends `/rename`
- **THEN** the rename dialog opens with the current title

#### Scenario: /history
- **WHEN** the user sends `/history`
- **THEN** the conversation picker opens

#### Scenario: /new while a reply runs
- **GIVEN** a reply is streaming
- **WHEN** the user sends `/new`
- **THEN** the turn is cancelled as with the New conversation button, and the new conversation starts empty

#### Scenario: An alias
- **GIVEN** a command registers the alias "ls"
- **WHEN** the user sends `/ls`
- **THEN** that command runs

#### Scenario: The selection stays
- **GIVEN** a selection chip is shown above the input
- **WHEN** the user sends `/help`
- **THEN** the selection chip is still shown and goes with the next message

#### Scenario: A command that cannot run now
- **GIVEN** a source registers a command that cannot run now, with the reason "after the reply"
- **WHEN** the user sends it
- **THEN** a notice says it cannot run now, with that reason, and the input keeps the text

### Requirement: An unknown command is not sent
A command name starts with a letter and holds only letters, digits, `-` and `_`. When the user sends `/` and a name that no command registers, the plugin SHALL NOT send or run anything; a notice SHALL say the command is unknown, that `/` shows the commands and that a leading space sends it as text. The text SHALL stay. Text that starts with a space, or whose first word after the `/` cannot be a command name, SHALL be sent as a message.

#### Scenario: /nope
- **WHEN** the user sends `/nope`
- **THEN** a notice says that /nope is an unknown command, that typing `/` shows the commands, and that starting with a space sends it as text
- **AND** the input still holds `/nope` and no message appears

#### Scenario: A leading space sends the text
- **WHEN** the user sends ` /nope`
- **THEN** the message "/nope" is sent as a prompt

#### Scenario: A path
- **WHEN** the user sends `/Users/me/notes is empty`
- **THEN** it is sent as a message

#### Scenario: A number after the slash
- **WHEN** the user sends `/2026 plan`
- **THEN** it is sent as a message

### Requirement: The plugin offers New, Help, History and Rename as commands
The plugin SHALL register /new (start a new conversation), /help (list the commands), /history (open the history), /rename with an optional title (rename this conversation; no title opens the rename dialog) and /agent with an optional name (select that agent; no name opens the agent menu). Each SHALL do what its button, menu or Obsidian command does; all but /agent SHALL run while a turn runs. /help SHALL list the commands available now, by source.

#### Scenario: /help lists the commands
- **WHEN** the user sends `/help`
- **THEN** a command block lists /new, /help, /history, /rename and /agent with their descriptions under the heading for the plugin's commands

#### Scenario: /rename with an empty title after the name
- **WHEN** the user sends `/rename   `
- **THEN** the rename dialog opens

### Requirement: A command's result shows as a block that is not sent to the model
A command that has a result to show SHALL add a command block at the end of the conversation: the command as typed and its result below, collapsible. The block SHALL be saved with the conversation and shown again when it is reopened. It SHALL NOT be sent to Copilot, SHALL NOT offer Edit or Regenerate, and SHALL NOT give the conversation its title. In this change only /help leaves a block.

#### Scenario: The block after reopening
- **GIVEN** the user sent `/help` in a conversation
- **WHEN** the user restarts Obsidian and opens that conversation
- **THEN** the /help block is shown where it was

#### Scenario: Not sent to the model
- **GIVEN** the user sent `/help` and then "What did I just type?"
- **THEN** the reply does not see the /help block or its text

#### Scenario: Collapse
- **WHEN** the user clicks the /help block's header
- **THEN** its result is hidden, and a second click shows it again

#### Scenario: Edit of an earlier message
- **GIVEN** a conversation of two turns with a /help block after the first reply
- **WHEN** the user edits the first message
- **THEN** the edit works as without the block, and the block is removed with the messages after the edited one

#### Scenario: A block that cannot be read
- **GIVEN** a saved conversation holds a command block whose result is not text
- **WHEN** the user opens it
- **THEN** the other messages show and the block is left out

### Requirement: Commands are logged without their input
Each command run SHALL be logged at info with the command's name, its source, its result kind and its duration, never with its input. Its input MAY be logged at debug only. A command that fails SHALL be logged at error with its name and the error, and a notice SHALL say that the command failed. Typing and filtering in the menu SHALL NOT be logged.

#### Scenario: A run is logged
- **WHEN** the user sends `/rename Q4 plan`
- **THEN** the log has one info line from "chat-commands" naming "rename", its source and its duration, and the info line does not hold "Q4 plan"

#### Scenario: Typing is not logged
- **WHEN** the user types `/his` and closes the menu
- **THEN** no "chat-commands" line is logged

#### Scenario: A failing command
- **GIVEN** a command throws when it runs
- **WHEN** the user sends it
- **THEN** the log has one error line naming the command, and a notice says the command failed

### Requirement: /agent selects the conversation's agent by name
`/agent <name>` SHALL select the agent whose name or display name matches, ignoring case, exactly as picking it in the agent menu does; `chat` SHALL select "Chat". While the caret is after `/agent `, the chat SHALL offer "Chat" and the valid agents as completions, filtered by what is typed. An unknown name SHALL select nothing, show a notice naming it and keep the text. /agent SHALL NOT run while a turn runs.

#### Scenario: Select by name
- **GIVEN** a valid agent note `Wiki curator.md`
- **WHEN** the user sends `/agent wiki-curator`
- **THEN** `Wiki curator` is the conversation's agent, the input is empty and no message appears

#### Scenario: Completions
- **GIVEN** valid agents `researcher` and `reviewer`
- **WHEN** the user types `/agent re`
- **THEN** a list offers `researcher` and `reviewer` with their display names, and Enter on `researcher` puts `/agent researcher` in the input

#### Scenario: Without a name
- **WHEN** the user sends `/agent`
- **THEN** the agent menu opens

#### Scenario: Back to "Chat"
- **GIVEN** `Researcher` is selected
- **WHEN** the user sends `/agent chat`
- **THEN** "Chat" is selected

#### Scenario: An unknown name
- **WHEN** the user sends `/agent nobody`
- **THEN** a notice says that there is no agent `nobody`, nothing changes and the input keeps the text

#### Scenario: During a turn
- **GIVEN** a reply is streaming
- **WHEN** the user opens the `/` menu
- **THEN** /agent is dimmed with "after the reply", and sending it shows that reason

### Requirement: The conversation's skills appear in the / menu
The `/` menu SHALL list the skills the conversation's session gets, with the source tag "Skill", their description and their argument hint, after the plugin's commands as the menu orders sources. A skill with `user-invocable: false` SHALL NOT be listed and SHALL NOT run as a command. The list SHALL follow skill note changes and agent switches while the chat is open. The Copilot CLI's built-in skills SHALL NOT be listed.

#### Scenario: A skill row
- **GIVEN** a valid skill `wiki-ingest` with the description "Turns a raw note into wiki pages" and `argument-hint: "[note]"`
- **WHEN** the user types `/wi`
- **THEN** the menu lists /wiki-ingest with that description, the hint `[note]` and the tag "Skill"

#### Scenario: A skill the user cannot run
- **GIVEN** a valid skill `wiki-internals` with `user-invocable: false`
- **WHEN** the user types `/wiki`
- **THEN** the menu does not list /wiki-internals, and sending `/wiki-internals` gives the unknown-command notice

#### Scenario: The selected agent's skills
- **GIVEN** valid skills `wiki-ingest` and `weekly-review`, and the selected agent has `kinetic-skills: [wiki-ingest]`
- **WHEN** the user types `/`
- **THEN** the menu lists /wiki-ingest and not /weekly-review

#### Scenario: A skill added while the chat is open
- **GIVEN** the chat view is open
- **WHEN** the user creates a valid `Kinetic/skills/Lint links.md` and then types `/li`
- **THEN** the menu lists /lint-links

#### Scenario: /help lists the skills
- **GIVEN** a valid skill `wiki-ingest`
- **WHEN** the user sends `/help`
- **THEN** the block lists /wiki-ingest with its hint and description under the heading "Skills"

### Requirement: Sending /name of a skill runs it as a message
When the first line, ignoring leading blank lines, starts with `/` and the name of a skill the menu lists, the plugin SHALL send the text as a message that runs the skill with the rest of the text as its input. The message SHALL show the text as typed, take the context chips as any message does, wait in the queue while a turn runs, and offer Edit and Regenerate as any message does.

#### Scenario: Running a skill
- **GIVEN** a valid skill `wiki-ingest` whose body says how to turn a raw note into wiki pages
- **WHEN** the user sends `/wiki-ingest [[Raw/Kafka talk]]`
- **THEN** the conversation shows the user message `/wiki-ingest [[Raw/Kafka talk]]` and the reply follows the skill's instructions for that note

#### Scenario: Context chips go along
- **GIVEN** a selection chip is shown above the input
- **WHEN** the user sends `/wiki-ingest`
- **THEN** the selection goes with that message and the chip is gone

#### Scenario: While a reply runs
- **GIVEN** a reply is streaming
- **WHEN** the user sends `/wiki-ingest [[Raw/Kafka talk]]`
- **THEN** it shows as a queued message and is sent after the reply has completed

#### Scenario: Logged without input
- **WHEN** the user sends `/wiki-ingest [[Raw/Kafka talk]]`
- **THEN** the log has one `chat-commands` info line naming `wiki-ingest`, the source `skills` and the result `message`, without the input
