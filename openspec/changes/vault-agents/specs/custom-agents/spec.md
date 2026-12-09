# custom-agents

## Purpose

Sub-agents the user defines as notes in the vault's Kinetic folder, in the format of Copilot's agent files, offered to every new or resumed chat session within the chat's tool limits.

## ADDED Requirements

### Requirement: Agent notes live in the agents folder of the Kinetic folder
Every Markdown note in `<Kinetic folder>/agents/` and its subfolders SHALL be read as an agent note, whether it is named `<name>.md` or `<name>.agent.md`. Other files SHALL be ignored. The plugin SHALL read agent notes whatever the vault tools' scope says, and the vault tools SHALL keep refusing them unless "Allowed folders" opens that part of the Kinetic folder.

#### Scenario: Both file names
- **GIVEN** `Kinetic/agents/Wiki keeper.md` and `Kinetic/agents/review/Reviewer.agent.md`, both valid
- **WHEN** a chat session is created
- **THEN** the session is offered the agents `wiki-keeper` and `reviewer`, next to the Notes Explorer

#### Scenario: Not an agent note
- **GIVEN** `Kinetic/agents/diagram.png`, `Kinetic/instructions/A.md` and `Projects/Agent.agent.md`
- **WHEN** a chat session is created
- **THEN** none of them is offered as an agent

#### Scenario: Another Kinetic folder
- **GIVEN** "Kinetic folder" is `Config/Agent` and `Config/Agent/agents/Writer.md` is valid
- **WHEN** a chat session is created
- **THEN** the session is offered `writer`, and notes in `Kinetic/agents/` are not read

#### Scenario: The vault tools still refuse agent notes
- **GIVEN** "Allowed folders" is empty
- **WHEN** the agent reads, lists or searches `Kinetic/agents/Writer.md`
- **THEN** the call is refused by the Kinetic folder rule, as for any note in the Kinetic folder

### Requirement: An agent note follows Copilot's agent file format
An agent note's frontmatter SHALL give `name` (default: the note's title), `description`, `tools`, `model` and `infer`; its prompt SHALL be the note body without frontmatter, trimmed, followed by the chat's rule for linking notes. The name SHALL be kebab-cased; the title or the `name` as typed SHALL be the display name. `model` SHALL be passed as a preference. Other fields SHALL be ignored with a warning.

#### Scenario: The fields reach the session
- **GIVEN** `Kinetic/agents/Researcher.agent.md` with `description: "Finds notes on a topic"`, `tools: [read, search]`, `model: gpt-5` and the body "Research the topic."
- **WHEN** a chat session is created
- **THEN** it is offered the agent `researcher`, display name `Researcher`, with that description, the tools `vault_read_note`, `vault_list_folder` and `vault_search_notes`, the model `gpt-5` as a preference, and a prompt that starts with "Research the topic." and holds the link rule

#### Scenario: Flat lines when the YAML does not parse
- **GIVEN** a note whose frontmatter has a YAML error in an unrelated line but readable top-level lines `name: Writer`, `description: Drafts notes` and `tools: edit, read`
- **WHEN** a chat session is created
- **THEN** it is offered `writer` with those values

#### Scenario: `infer: false`
- **GIVEN** a valid note with `infer: false`
- **WHEN** a chat session is created
- **THEN** the agent is passed to the session but not offered to the main agent for delegation

#### Scenario: Ignored fields
- **GIVEN** a valid note with `handoffs`, `mcp-servers` and `color`
- **WHEN** the agents are read
- **THEN** the agent is valid and passed without them, and one warning per field names the note and the field

#### Scenario: No description
- **GIVEN** a valid note without `description`
- **WHEN** the agents are read
- **THEN** the agent is valid, and a warning names the note and the missing description

### Requirement: Copilot tool names map to tools the chat can run
An agent's `tools` SHALL be mapped: `read` and `view` to the vault tools that read a note and list a folder, `search` to the vault search tool, `edit` to the vault tools that create and edit notes, `web` and `fetch` to `web_fetch`. Vault tool names and names the chat filter offers SHALL be kept; every other name SHALL be dropped with a warning. An agent SHALL never get a tool its session does not offer.

#### Scenario: Mapped, kept and dropped names
- **GIVEN** a note with `tools: [read, edit, web_fetch, execute, github/*]`
- **WHEN** the agents are read
- **THEN** the agent's tools are `vault_read_note`, `vault_list_folder`, `vault_create_note`, `vault_edit_note` and `web_fetch`
- **AND** one warning per dropped name names the note and `execute`, then `github/*`

#### Scenario: Note changes off
- **GIVEN** "Agents can change notes" is off and a valid note with `tools: [read, edit]`
- **WHEN** a chat session is created
- **THEN** the agent gets only `vault_read_note` and `vault_list_folder`

#### Scenario: A mapped tool is never denied as unknown
- **WHEN** a note agent started through the `task` card calls one of its mapped tools
- **THEN** the call is not denied as a tool the plugin does not know

#### Scenario: The list never widens the chat filter
- **GIVEN** a note with `tools: [view, bash, shell]`
- **WHEN** the agent is started and asked to run a shell command
- **THEN** no shell or file built-in starts

### Requirement: An invalid agent note is never passed to Copilot
An agent note SHALL be invalid, and never passed to Copilot, when its frontmatter and its flat lines cannot be read, it has no `tools` list, every listed tool was dropped, its body is empty, it has no usable name, or its name is taken by `notes-explorer`, a Copilot CLI built-in sub-agent, or a note earlier in code-point path order. `tools: []` SHALL be valid. Each invalid note SHALL keep its reason.

#### Scenario: Missing tools
- **GIVEN** a note with `description` and a body but no `tools`
- **WHEN** a chat session is created
- **THEN** the session is not offered the agent, and the note's reason says it has no `tools` list

#### Scenario: Every tool dropped
- **GIVEN** a note with `tools: [execute, shell]`
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason names the dropped tools

#### Scenario: An agent without tools
- **GIVEN** a note with `tools: []` and a body
- **WHEN** a chat session is created
- **THEN** the session is offered the agent with an empty tool list, never with all tools

#### Scenario: Empty body
- **GIVEN** a note with valid frontmatter and no text below it
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says it has no prompt

#### Scenario: Name clash between notes
- **GIVEN** `Kinetic/agents/a/Writer.md` and `Kinetic/agents/b/Writer.agent.md`, both otherwise valid
- **WHEN** the agents are read
- **THEN** `Kinetic/agents/a/Writer.md` is offered as `writer`, and the other note is invalid with a reason that links the first

#### Scenario: Reserved names
- **GIVEN** notes named `notes-explorer`, `general-purpose` and `explore`
- **WHEN** the agents are read
- **THEN** all three are invalid, each with a reason that its name is reserved

#### Scenario: Unreadable frontmatter
- **GIVEN** a note whose frontmatter neither parses as YAML nor has a readable flat `name`, `description` or `tools` line
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says the frontmatter could not be read

### Requirement: Each new or resumed chat session gets the current valid agents
Every chat session created or resumed SHALL be offered the Notes Explorer and the valid agent notes as they are when it opens, after any change to the notes or to "Kinetic folder" has been read. A session already open SHALL keep its agents. Starting any agent SHALL ask first through the sub-agent card.

#### Scenario: A new note reaches the next session
- **GIVEN** an open conversation and a new valid note `Kinetic/agents/Writer.md`
- **WHEN** the user starts a new conversation and sends a message
- **THEN** its session is offered `writer`, and the open conversation's session is not

#### Scenario: A resumed session
- **GIVEN** a conversation whose session was closed, and the note `Writer.md` edited to `tools: [read]` meanwhile
- **WHEN** the user continues the conversation
- **THEN** the resumed session's `writer` has only the read tools

#### Scenario: A deleted note
- **GIVEN** the note `Writer.md` was deleted
- **WHEN** the next chat session is created
- **THEN** it is not offered `writer`

#### Scenario: Delegation asks first
- **GIVEN** a valid note agent `researcher` whose description fits the user's request
- **WHEN** the main agent starts it
- **THEN** a card asks to start the sub-agent, and nothing runs before the user allows it

### Requirement: The Copilot CLI's own user agents and skills do not reach chat sessions
An agent in the user's Copilot CLI agents folder (`~/.copilot/agents/`) and a skill in its skills folder (`~/.copilot/skills/`) SHALL NOT be offered in a plugin chat session. The plugin SHALL pass the CLI agents only as data it read from agent notes.

#### Scenario: A user-level agent and skill
- **GIVEN** an agent file in `~/.copilot/agents/` and a skill in `~/.copilot/skills/`
- **WHEN** the plugin creates a chat session
- **THEN** the session lists neither of them

### Requirement: Agent notes are logged by path and name, never by text
The plugin SHALL log from `custom-agents`: each reload at debug (event, path), each invalid note at warn (path, reason) once per version of the note, each dropped tool or ignored field at warn (path, name), and a note that cannot be read at error (path, error). No line SHALL hold a note's text, prompt or description.

#### Scenario: An invalid note is warned once
- **GIVEN** "Log level" is warn
- **WHEN** an invalid note is read on two reloads without changing in between
- **THEN** the log has one `custom-agents` warning naming its path and reason

#### Scenario: The note changes and stays invalid
- **GIVEN** an invalid note was warned about
- **WHEN** the user edits it and it is still invalid
- **THEN** the log has a second warning for it

#### Scenario: A note that cannot be read
- **WHEN** reading an agent note fails
- **THEN** the log has one `custom-agents` error with its path and the error as details, the note is invalid, and the other notes are still read

#### Scenario: No text in the log
- **GIVEN** "Log level" is debug
- **WHEN** agent notes are read and a chat session is created
- **THEN** no log line holds a note's body, prompt or description
