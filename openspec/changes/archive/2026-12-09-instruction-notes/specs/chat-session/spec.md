## RENAMED Requirements

- FROM: `### Requirement: Instructions over 8,000 characters are cut with a notice`
- TO: `### Requirement: Instruction notes share one budget of 24,000 characters, whole notes only`

- FROM: `### Requirement: Instructions are logged by length, never by text`
- TO: `### Requirement: Instruction notes are logged by path and size, never by text`

## MODIFIED Requirements

### Requirement: Instruction notes share one budget of 24,000 characters, whole notes only
The instruction notes of a session SHALL share one budget of 24,000 characters, counting what reaches Copilot: intro line, headings and texts. Notes SHALL be taken in order; a note that does not fit SHALL be left out whole, never cut, and later notes SHALL still be tried. The root `AGENTS` note SHALL follow the same rule. When a note is left out, one notice SHALL show each time a chat session is created or resumed, naming each left-out note as a link with its size and the budget.

#### Scenario: A long note
- **GIVEN** `AGENTS` holds 9,000 characters of text, starting with "Always end your reply with the word PINEAPPLE."
- **WHEN** the user starts a new conversation and sends "hello"
- **THEN** the session gets the whole text, the reply ends with PINEAPPLE, and no notice shows

#### Scenario: A note that does not fit is left out whole and the next one is still tried
- **GIVEN** `AGENTS` holds 10,000 characters, `Kinetic/instructions/A` 20,000 characters and `Kinetic/instructions/B` 2,000 characters
- **WHEN** a chat session is created
- **THEN** the session gets `AGENTS` and `B` whole and nothing of `A`
- **AND** one notice names `A` as a link, with its size 20,000 and the budget 24,000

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

### Requirement: A new chat session's system message is logged by its kind, not its text
When a chat session is created or resumed, the plugin SHALL log from `chat-session` at debug one line with the conversation, the model, the kind and length of the system message, the plugin tool count, the plugin's sub-agents, the hidden built-in sub-agents, the instruction notes the session got with the path and size of each, and the notes left out. The line SHALL NOT contain the system message's text, a sub-agent's prompt or a note's text.

#### Scenario: A session is created at level debug
- **GIVEN** "Log level" is debug
- **WHEN** a chat session is created with "Agents can change notes" on
- **THEN** the log has one `chat-session` debug line "Session created" with the conversation, the model, `read-write`, the message's length, the tool count 5, the sub-agent `notes-explorer` and the hidden built-in `explore`
- **AND** the log holds none of the system message's text and none of the sub-agent's prompt

#### Scenario: Note changes off at level debug
- **GIVEN** "Log level" is debug
- **WHEN** a chat session is created with "Agents can change notes" off
- **THEN** the "Session created" line names `read-only`, the tool count 3, the sub-agent `notes-explorer` and the hidden built-in `explore`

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

## ADDED Requirements

### Requirement: Notes in the instructions folder give every chat further instructions
At each chat session create and resume, the plugin SHALL give Copilot as instructions the root `AGENTS` note first, then every Markdown note in the `instructions` folder of the Kinetic folder and its subfolders, by path in code-point order. Each note SHALL go without its frontmatter, trimmed, under a heading with its link; an empty note SHALL be skipped. The notes SHALL reach chat sessions only, never the user's message or the transcript.

#### Scenario: Two notes in order
- **GIVEN** "Kinetic folder" is `Kinetic`, `AGENTS` asks to start each reply with APPLE, and `Kinetic/instructions/House rules` asks to end each reply with PEAR
- **WHEN** the user starts a new conversation and sends "hello"
- **THEN** the reply starts with APPLE and ends with PEAR
- **AND** the session got `AGENTS` before `House rules`

#### Scenario: Subfolders and order
- **GIVEN** the instructions folder holds `b.md`, `a/z.md` and `B.md`
- **WHEN** a chat session is created
- **THEN** the notes come in the order `B.md`, `a/z.md`, `b.md` (code-point order of the path)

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
Under the chat header, an "Instructions:" row SHALL list the instruction notes of the conversation's open session as links with their shortest unique label, never with `.md` or a path. A left-out or unreadable note SHALL be listed marked, with the reason as a tooltip. Without an open session, the row SHALL show what a new session would get. Without any instruction note, the row SHALL be hidden.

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

#### Scenario: No notes
- **GIVEN** there is no `AGENTS` note and no note in the instructions folder
- **WHEN** the user looks at the chat
- **THEN** no "Instructions:" row shows

### Requirement: The row marks instruction notes changed since the session started
While a conversation's session is open, a note in its "Instructions:" row that was changed, added or removed after the session started SHALL get a marker whose tooltip says that the note changed since the session started and that the change applies in a new conversation. The open session SHALL keep the instructions it started with; nothing SHALL be read again or restarted.

#### Scenario: An edited note
- **GIVEN** a conversation's session is open and got `House rules`
- **WHEN** the user edits `House rules`
- **THEN** within a second `House rules` in the row gets the marker
- **AND** the next reply in that conversation still follows the old text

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
