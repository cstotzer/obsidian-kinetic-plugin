## ADDED Requirements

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
