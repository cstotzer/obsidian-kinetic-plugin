## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: The plugin offers New, Help, History and Rename as commands
The plugin SHALL register /new (start a new conversation), /help (list the commands), /history (open the history), /rename with an optional title (rename this conversation; no title opens the rename dialog) and /agent with an optional name (select that agent; no name opens the agent menu). Each SHALL do what its button, menu or Obsidian command does; all but /agent SHALL run while a turn runs. /help SHALL list the commands available now, by source.

#### Scenario: /help lists the commands
- **WHEN** the user sends `/help`
- **THEN** a command block lists /new, /help, /history, /rename and /agent with their descriptions under the heading for the plugin's commands

#### Scenario: /rename with an empty title after the name
- **WHEN** the user sends `/rename   `
- **THEN** the rename dialog opens
