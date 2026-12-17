## MODIFIED Requirements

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
