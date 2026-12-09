# custom-agents Specification

## Purpose

Sub-agents the user defines as notes in the vault's Kinetic folder, in the format of Copilot's agent files, offered to every new or resumed chat session within the chat's tool limits, and listed in the settings tab's "Agents" section.

## Requirements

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
- **THEN** the agent is passed to the session with delegation turned off

#### Scenario: Ignored fields
- **GIVEN** a valid note with `handoffs`, `mcp-servers` and `color`
- **WHEN** the agents are read
- **THEN** the agent is valid and passed without them, and one warning per field names the note and the field

#### Scenario: No description
- **GIVEN** a valid note without `description`
- **WHEN** the agents are read
- **THEN** the agent is valid, and a warning names the note and the missing description

#### Scenario: A model not in the list
- **GIVEN** a valid note with `model: not-a-model` and a known model list that does not offer it
- **WHEN** the agents are read
- **THEN** the agent is valid and passed with that model as a preference
- **AND** one `custom-agents` warning names the note's path and the model id

#### Scenario: The model list is not known yet
- **GIVEN** a valid note with `model: gpt-5` and no model list known yet
- **WHEN** the agents are read
- **THEN** the agent is valid and no warning names its model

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
Every chat session created or resumed SHALL be offered the Notes Explorer and the valid agent notes as they are when it opens, after any change to the notes or to "Kinetic folder" has been read. Starting any agent SHALL ask first through the sub-agent card.

#### Scenario: A new note reaches the next session
- **GIVEN** an open conversation and a new valid note `Kinetic/agents/Writer.md`
- **WHEN** the user starts a new conversation and sends a message
- **THEN** its session is offered `writer`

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
An agent in the Copilot CLI's user agents folder and a skill in its user skills folder SHALL NOT be offered in a plugin chat session. The plugin SHALL pass the CLI agents only as data it read from agent notes.

#### Scenario: A user-level agent and skill
- **GIVEN** an agent file in the Copilot CLI's user agents folder and a skill in its user skills folder
- **WHEN** the plugin creates a chat session
- **THEN** the session lists neither of them

### Requirement: The Agents section lists the agent notes
The "Agents" section SHALL list the agent notes of `<Kinetic folder>/agents/` as a new chat session would get them, read again each time the section is shown: each valid agent as a link with its name, tools and model, each invalid note as a link with its reason. A missing agents folder SHALL show as one line, not as an error. The section SHALL store no setting.

#### Scenario: Valid and invalid notes
- **GIVEN** a valid `Kinetic/agents/Researcher.agent.md` with `tools: [read, search]` and `model: gpt-5`, `Kinetic/agents/Draft.md` without `tools`, and `Kinetic/agents/Broken.md` whose frontmatter cannot be read
- **WHEN** the user opens the settings tab
- **THEN** the section lists `Researcher` with the name `researcher`, the tools `vault_read_note`, `vault_list_folder`, `vault_search_notes` and the model `gpt-5`
- **AND** `Draft` with the reason that it has no `tools` list, and `Broken` with the reason that its frontmatter could not be read

#### Scenario: A model not in the list
- **GIVEN** a valid agent note whose `model` the known model list does not offer
- **WHEN** the user opens the settings tab
- **THEN** the section shows the agent's model with a mark that it is not in the model list

#### Scenario: A link opens the note
- **WHEN** the user clicks an agent note's link in the section
- **THEN** the note opens in the editor
- **AND** the link shows the note's shortest unique label with a final `.agent` dropped, unless another note has that shorter label, never a path or `.md`

#### Scenario: Two notes whose labels differ only by `.agent`
- **GIVEN** both `Kinetic/agents/Researcher.md` and `Kinetic/agents/Researcher.agent.md` exist
- **WHEN** the user opens the settings tab
- **THEN** the section shows their links with distinct labels, `Researcher` and `Researcher.agent`

#### Scenario: No agents folder yet
- **GIVEN** the vault has no folder `Kinetic/agents`
- **WHEN** the user opens the settings tab
- **THEN** the section says that `Kinetic/agents/` does not exist yet, and shows "New agent"

#### Scenario: A changed note
- **GIVEN** the settings tab is open
- **WHEN** the user edits an agent note so that it becomes invalid and shows the tab again
- **THEN** the section lists the note with its new reason

### Requirement: New agent creates an agent note from a template
One button "New agent" in the "Agents" section, the only button there in the call-to-action style, and the command "New agent" SHALL create `<Kinetic folder>/agents/New agent.md`, or the next free `New agent <n>.md`, with its folders, from a template that is a valid agent note whose properties Obsidian can show, and open it.

#### Scenario: The first agent note
- **GIVEN** `Kinetic/agents/` does not exist
- **WHEN** the user clicks "New agent"
- **THEN** the folders are created, `Kinetic/agents/New agent.md` is created and opens in the editor
- **AND** the note has a quoted `description`, a `tools` block list and a body, and the section lists it as valid
- **AND** the log has one `custom-agents` info line naming the new note's path

#### Scenario: The name is taken
- **GIVEN** `Kinetic/agents/New agent.md` exists
- **WHEN** the user runs the command "New agent"
- **THEN** `Kinetic/agents/New agent 1.md` is created and opens, and the existing note is unchanged

#### Scenario: Button style
- **WHEN** the user opens the settings tab
- **THEN** "New agent" is the only button in the "Agents" section and uses the call-to-action style

### Requirement: Agent notes are logged by path and name, never by text
The plugin SHALL log from `custom-agents`: each reload at debug (event, path); each invalid note at warn (path, reason), once per version of the note; each dropped tool, ignored field, missing description or model the known model list does not offer at warn (path, name or model id); an unreadable note at error (path, error); a note "New agent" created at info (path), or failed to create at error (folder, error). No line SHALL hold a note's text, prompt or description.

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
