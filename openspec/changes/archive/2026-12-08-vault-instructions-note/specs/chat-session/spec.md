## ADDED Requirements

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

### Requirement: Instructions over 8,000 characters are cut with a notice
At most the first 8,000 characters of the note's text without frontmatter SHALL be given to Copilot. When the text is longer, the rest SHALL be left out, and a notice SHALL show once each time a chat session is created or resumed with the cut text. The notice SHALL name the note as a link with its shortest unique label, never with `.md` or a path.

#### Scenario: A long note
- **GIVEN** `AGENTS` holds 9,000 characters of text, starting with "Always end your reply with the word PINEAPPLE."
- **WHEN** the user starts a new conversation and sends "hello"
- **THEN** the session gets the first 8,000 characters, and the reply ends with PINEAPPLE
- **AND** a notice says that only the first 8,000 characters of the note reach Copilot, with `AGENTS` as a link that opens the note

#### Scenario: Once per session
- **GIVEN** the session of a conversation got a cut text and showed the notice
- **WHEN** the user sends another message in that conversation
- **THEN** no notice shows

#### Scenario: Exactly 8,000 characters
- **GIVEN** `AGENTS` holds exactly 8,000 characters of text
- **WHEN** a chat session is created
- **THEN** the session gets the whole text, and no notice shows

### Requirement: Instructions are logged by length, never by text
The plugin SHALL log from `chat-session` at warn when the note is over the cap, with its length and the cap, and when the note exists but cannot be read, with the error as details. It SHALL never log the note's text, and SHALL log nothing new at info.

#### Scenario: Over the cap
- **GIVEN** `AGENTS` holds 9,000 characters of text
- **WHEN** a chat session is created
- **THEN** the log has one `chat-session` warning that the instructions note is over the cap, with the length 9,000 and the cap 8,000, and none of the note's text

#### Scenario: A failed read
- **GIVEN** reading `AGENTS` fails
- **WHEN** a chat session is created
- **THEN** the log has one `chat-session` warning that the instructions note could not be read, with the error as details
- **AND** the session is created without instructions

#### Scenario: Level info
- **GIVEN** "Log level" is info and `AGENTS` exists
- **WHEN** a chat session is created
- **THEN** the log has no new line about the instructions

## MODIFIED Requirements

### Requirement: A new chat session's system message is logged by its kind, not its text
When a chat session is created or resumed, the plugin SHALL log from `chat-session` at debug one line with the conversation, the model, the kind and length of the system message, the plugin tool count, the plugin's sub-agents, the hidden built-in sub-agents, and the route, length and cut of the `AGENTS` note's instructions. The line SHALL NOT contain the system message's text, a sub-agent's prompt or the note's text.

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
- **GIVEN** "Log level" is debug and `AGENTS` holds 1,200 characters of text
- **WHEN** a chat session is created or resumed
- **THEN** the "Session created" line names how the instructions were given, the length 1,200 and no cut
- **AND** the log holds none of the note's text

#### Scenario: No instructions at level debug
- **GIVEN** "Log level" is debug and the vault root has no note `AGENTS`
- **WHEN** a chat session is created
- **THEN** the "Session created" line says the session got no instructions from the note

#### Scenario: Level info
- **GIVEN** "Log level" is info
- **WHEN** a chat session is created
- **THEN** the log has no "Session created" line
