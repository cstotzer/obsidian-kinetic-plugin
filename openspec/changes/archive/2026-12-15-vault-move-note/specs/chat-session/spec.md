## MODIFIED Requirements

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
