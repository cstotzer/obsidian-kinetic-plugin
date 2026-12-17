## ADDED Requirements

### Requirement: An instruction note can name the agents it is for
A note in the instructions folder MAY give `kinetic-agents`: a list of agent names, or one text as one name. The name `Chat` SHALL stand for plain chat. Names SHALL be matched as `kinetic-skills` matches skill names (`Wiki curator` names `wiki-curator`). A note with the property SHALL apply to the agents it names; a note without it, or with no value, SHALL apply to every agent and to Chat. An empty list SHALL apply to no session.

#### Scenario: A note for one agent
- **GIVEN** valid agents `wiki-curator` and `researcher`, and `Kinetic/instructions/Wiki rules` with `kinetic-agents: [Wiki curator]`
- **WHEN** a conversation with `Wiki curator` selected opens its session
- **THEN** the session gets `Wiki rules`
- **AND** a conversation with `Researcher` selected, and one with "Chat", do not get it

#### Scenario: One name as text
- **GIVEN** `Kinetic/instructions/Wiki rules` with `kinetic-agents: wiki-curator`
- **WHEN** a conversation with `Wiki curator` selected opens its session
- **THEN** the session gets `Wiki rules`

#### Scenario: A note for an agent and Chat
- **GIVEN** `Kinetic/instructions/Glossary` with `kinetic-agents: [wiki-curator, Chat]`
- **WHEN** a conversation with "Chat" opens its session, and then one with `Wiki curator`
- **THEN** both sessions get `Glossary`

#### Scenario: A note without the property
- **GIVEN** `Kinetic/instructions/House rules` without `kinetic-agents`
- **WHEN** conversations with "Chat", `Wiki curator` and `Researcher` open their sessions
- **THEN** each session gets `House rules`, as before

#### Scenario: The property without a value
- **GIVEN** `Kinetic/instructions/House rules` with the line `kinetic-agents:` and nothing after it
- **WHEN** a conversation with any agent opens its session
- **THEN** the session gets `House rules`

#### Scenario: An empty list
- **GIVEN** `Kinetic/instructions/Draft rules` with `kinetic-agents: []`
- **WHEN** conversations with "Chat" and `Wiki curator` open their sessions
- **THEN** no session gets `Draft rules`

#### Scenario: Names in another spelling
- **GIVEN** `Kinetic/instructions/Wiki rules` with `kinetic-agents: [WIKI CURATOR, chat]`
- **WHEN** conversations with `Wiki curator` and "Chat" open their sessions
- **THEN** both get `Wiki rules`

### Requirement: A session gets the instruction notes of its selected agent
At each create and resume, a chat session SHALL get the root `AGENTS` note and the instruction notes that apply to its selected agent, and no other. Chat SHALL get the notes without `kinetic-agents` and those that name `Chat`. A switch, and a fall back to "Chat", SHALL bring the set of the agent that now runs. An open session SHALL keep its set. A sub-agent, also a delegated note agent, SHALL run with the session's instructions.

#### Scenario: A switch brings the other agent's notes
- **GIVEN** a conversation with "Chat" and an open session, and `Kinetic/instructions/Wiki rules` with `kinetic-agents: wiki-curator` that asks to end every reply with HERON
- **WHEN** the user selects `Wiki curator` and sends a message
- **THEN** the session runs with `Wiki rules`, and the reply ends with HERON
- **AND** after the user selects "Chat" again and sends a message, the reply does not end with HERON

#### Scenario: A fall back to Chat
- **GIVEN** a conversation with `Wiki curator` selected, `Wiki rules` for `wiki-curator` only, and `Wiki curator.agent.md` deleted
- **WHEN** the user sends a message
- **THEN** the conversation falls back to "Chat", and its session does not get `Wiki rules`

#### Scenario: AGENTS reaches every agent
- **GIVEN** the root `AGENTS` note and the valid agent `researcher`
- **WHEN** a conversation with `Researcher` selected opens its session
- **THEN** the session gets `AGENTS`

#### Scenario: A delegated agent gets the session's notes
- **GIVEN** "Chat" is selected, `Wiki rules` names only `wiki-curator`, and the main agent starts `wiki-curator` as a sub-agent
- **WHEN** the sub-agent runs
- **THEN** it runs with the session's instructions, which do not hold `Wiki rules`

### Requirement: An unknown or invalid kinetic-agents is shown and never widens
A name in `kinetic-agents` that matches no valid agent and is not `Chat` SHALL be a warning; the note SHALL still apply to the names that match. A value that is neither text nor a list of texts SHALL make the note reach no session and show as invalid. A note whose frontmatter cannot be read and holds a `kinetic-agents` line SHALL reach no session and show as invalid. On the root `AGENTS` note `kinetic-agents` SHALL be ignored with a warning: the note SHALL keep reaching every chat.

#### Scenario: One unknown name
- **GIVEN** `Kinetic/instructions/Wiki rules` with `kinetic-agents: [wiki-curator, wiki-curatr]` and no agent `wiki-curatr`
- **WHEN** the user opens the settings tab, and a conversation with `Wiki curator` opens its session
- **THEN** the section shows a warning that names `wiki-curatr` for `Wiki rules`
- **AND** the session gets `Wiki rules`

#### Scenario: Only unknown names
- **GIVEN** `Kinetic/instructions/Old rules` with `kinetic-agents: [retired-agent]` and no such agent
- **WHEN** conversations with "Chat" and every agent open their sessions
- **THEN** no session gets `Old rules`, and the section shows the warning

#### Scenario: A value of the wrong type
- **GIVEN** `Kinetic/instructions/Wiki rules` with `kinetic-agents: 3`, or with a list that holds a number
- **WHEN** any conversation opens its session
- **THEN** no session gets `Wiki rules`, and the section shows it as invalid

#### Scenario: Frontmatter that does not parse
- **GIVEN** `Kinetic/instructions/Wiki rules` whose frontmatter has `kinetic-agents: [wiki-curator` without the closing bracket
- **WHEN** any conversation opens its session
- **THEN** no session gets `Wiki rules`, and the section shows it as invalid

#### Scenario: Broken frontmatter without the property
- **GIVEN** `Kinetic/instructions/House rules` whose frontmatter does not parse and has no `kinetic-agents` line
- **WHEN** a conversation opens its session
- **THEN** the session gets `House rules`, as before

#### Scenario: The property on AGENTS
- **GIVEN** the root `AGENTS` note with `kinetic-agents: wiki-curator`
- **WHEN** a conversation with "Chat" opens its session
- **THEN** the session gets `AGENTS`, and the section shows a warning that the property on `AGENTS` is ignored

### Requirement: kinetic-agents is logged by path and name, never by text
At each session create or resume, the plugin SHALL log from `chat-session` at warn once per note and unknown name (path, name as typed), once per note with an invalid value (path), and once when `AGENTS` has the property (path). The session's debug line SHALL name the notes left out for other agents. It SHALL never log a note's text, nothing new at info, and nothing for the section's or the row's reads.

#### Scenario: An unknown name
- **GIVEN** `Kinetic/instructions/Wiki rules.md` names the unknown agent `wiki-curatr`
- **WHEN** a chat session is created
- **THEN** the log has one `chat-session` warning that an instruction note names an unknown agent, with `Kinetic/instructions/Wiki rules.md` and `wiki-curatr`, and none of the note's text

#### Scenario: An invalid value
- **GIVEN** `Kinetic/instructions/Wiki rules.md` has `kinetic-agents: 3`
- **WHEN** a chat session is created
- **THEN** the log has one `chat-session` warning that the note has an invalid `kinetic-agents` and reaches no session, with its path

#### Scenario: Notes for other agents
- **GIVEN** "Log level" is debug and `Kinetic/instructions/Wiki rules.md` names only `wiki-curator`
- **WHEN** a "Chat" session is created
- **THEN** the "Session created" line lists `Kinetic/instructions/Wiki rules.md` as left out for other agents

#### Scenario: The settings tab
- **GIVEN** a note names an unknown agent
- **WHEN** the user opens the settings tab
- **THEN** the log has no new line about it
