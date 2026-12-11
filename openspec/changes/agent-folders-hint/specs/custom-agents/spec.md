## ADDED Requirements

### Requirement: A selected agent is told its folders when its session opens
When a chat session is created or resumed with a selected note agent whose note gives a non-empty `kinetic-read` or `kinetic-write`, the agent SHALL be told in one line where it reads notes, for a `kinetic-read`, and where it creates and changes notes, for a `kinetic-write`. The line SHALL name the folders that apply when the session opens, as vault paths, never an ignored entry; a field whose every entry is ignored SHALL say the agent can read, or change, no note.

#### Scenario: The selected agent knows its folders from the first turn
- **GIVEN** "Agents can change notes" is on, the global folders are empty, and `wiki-curator` with `kinetic-read: [Wiki/test]` and `kinetic-write: [Wiki/test/pages]` is selected
- **WHEN** a session is created for the conversation
- **THEN** the agent is told that it reads notes only in `Wiki/test` and creates and changes notes only in `Wiki/test/pages`

#### Scenario: A resumed session tells the agent again
- **GIVEN** "Agents can change notes" is on, a conversation with `wiki-curator` selected whose session was closed, and its `kinetic-write` changed to `[Wiki/test/meta]` meanwhile
- **WHEN** the user continues the conversation
- **THEN** the resumed session tells the agent that it creates and changes notes only in `Wiki/test/meta`

#### Scenario: Only the fields the note gives
- **GIVEN** `reader` with `kinetic-read: [Projects]` and no `kinetic-write` is selected
- **WHEN** a session is created
- **THEN** the agent is told that it reads notes only in `Projects`, and nothing about where it changes notes

#### Scenario: Ignored entries are not named
- **GIVEN** "Allowed folders" holds `Wiki/test` and the selected agent's `kinetic-read` holds `Wiki/test` and `Archive`
- **WHEN** a session is created
- **THEN** the agent is told that it reads notes only in `Wiki/test`, and `Archive` is not named

#### Scenario: Every entry of a field ignored
- **GIVEN** "Agents can change notes" is on, "Writable folders" holds `Wiki/test/meta` and the selected agent's `kinetic-write` holds only `Wiki/test/pages`
- **WHEN** a session is created
- **THEN** the agent is told that it can change no note, and `Wiki/test/pages` is not named

### Requirement: Only the selected agent is told its folders, once per session
The folder line SHALL leave out the write part when the session offers the agent no tool that changes notes. "Chat", a note agent without either field, a note agent started by delegation from "Chat" and the sub-agents a selected agent starts SHALL get no line. The line SHALL not change during the session, and nothing new SHALL be shown to the user.

#### Scenario: No write tool, no write part
- **GIVEN** `wiki-curator` with `kinetic-read: [Wiki/test]` and `kinetic-write: [Wiki/test/pages]` is selected, and either "Agents can change notes" is off or its `tools` lists only `read`
- **WHEN** a session is created
- **THEN** the agent is told that it reads notes only in `Wiki/test`, and nothing about where it changes notes

#### Scenario: No line without folders or for "Chat"
- **WHEN** a session is created with "Chat" selected, or with a selected note agent that gives neither field or only empty ones
- **THEN** no agent of the session is told folders

#### Scenario: Delegated and sub-agents are not told
- **GIVEN** a session with `wiki-curator` (with both fields) selected, and another session with "Chat" selected that may delegate to `wiki-curator`
- **WHEN** the Notes Explorer runs in the first session, or `wiki-curator` runs by delegation in the second
- **THEN** neither is told folders

#### Scenario: A settings change waits for the next session
- **GIVEN** a session with `wiki-curator` selected was told it reads only in `Wiki/test`
- **WHEN** the user adds `Archive` to the agent's `kinetic-read` and the agent sends another turn in the same session
- **THEN** the agent is not told again, and a read in `Archive/` is decided by the tools' own check

#### Scenario: The session line says whether the agent was told
- **GIVEN** "Log level" is debug
- **WHEN** a session is created or resumed with a note agent selected
- **THEN** its `chat-session` "Session created" line says whether the folder line was added, and holds neither the line's text nor any folder
