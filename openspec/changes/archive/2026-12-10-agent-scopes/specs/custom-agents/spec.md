## ADDED Requirements

### Requirement: An agent note can narrow its folders with kinetic-read and kinetic-write
An agent note MAY give `kinetic-read` and `kinetic-write`: a list of folders, or one text as one folder; absent or empty SHALL mean no narrowing. A `kinetic-read` entry SHALL count only inside "Allowed folders", a `kinetic-write` entry only inside "Writable folders" and the agent's read folders. A wider entry SHALL be ignored with its reason, checked on every call. If every entry of a field is ignored, it SHALL allow nothing.

#### Scenario: A list of folders
- **GIVEN** `Kinetic/agents/Wiki Curator.md`, otherwise valid, with `kinetic-read: [Wiki/test]` and `kinetic-write: [Wiki/test/pages]`, and "Allowed folders" and "Writable folders" empty
- **WHEN** the agents are read
- **THEN** the agent `wiki-curator` is valid, reads in `Wiki/test` and writes in `Wiki/test/pages`

#### Scenario: One folder as text
- **GIVEN** an otherwise valid note with `kinetic-read: "Projects, 2026"`
- **WHEN** the agents are read
- **THEN** the agent's read folders are the one folder `Projects, 2026`, not split at the comma

#### Scenario: No field or an empty list
- **GIVEN** an otherwise valid note without `kinetic-read` and with `kinetic-write: []`
- **WHEN** the agent is selected
- **THEN** it reads and writes in the global folders, as before

#### Scenario: An entry wider than "Allowed folders"
- **GIVEN** "Allowed folders" holds `Wiki/test` and the agent's `kinetic-read` holds `Wiki` and `Wiki/test/pages`
- **WHEN** the agent is selected
- **THEN** `Wiki` is ignored as outside the allowed folders, and the agent reads only in `Wiki/test/pages`

#### Scenario: A write entry outside the agent's read folders
- **GIVEN** "Allowed folders" and "Writable folders" are empty, `kinetic-read: [Wiki/test]` and `kinetic-write: [Archive, Wiki/test/pages]`
- **WHEN** the agent is selected
- **THEN** `Archive` is ignored as outside the agent's read folders, and the agent writes only in `Wiki/test/pages`

#### Scenario: A write entry outside "Writable folders"
- **GIVEN** "Writable folders" holds `Wiki/test/meta` and `kinetic-write: [Wiki/test/pages]`
- **WHEN** the agent is selected
- **THEN** `Wiki/test/pages` is ignored as outside the writable folders, and the agent can change no note

#### Scenario: The Kinetic folder
- **GIVEN** "Allowed folders" holds `Projects` and the agent's `kinetic-read` holds `Kinetic/instructions`
- **WHEN** the agent is selected
- **THEN** `Kinetic/instructions` is ignored as outside the allowed folders, and the agent can read no note

#### Scenario: A settings change applies to the next call
- **GIVEN** the agent is selected, "Allowed folders" holds `Wiki/test` and the agent's `kinetic-read` holds `Wiki/test` and `Archive`
- **WHEN** the user adds `Archive` to "Allowed folders" and the agent then reads `Archive/Old.md`
- **THEN** the read succeeds without a new session

### Requirement: A selected agent's folders narrow the session's scope
While a note agent is a conversation's selected agent, its folders SHALL narrow the read and write scope of the conversation's session and of the sub-agents it starts. The session SHALL take the agent's entries when it is created or resumed. "Chat" SHALL keep the global folders; a note agent started by delegation from "Chat" SHALL run with the global folders. The open-note chip SHALL keep the global read scope; a note linked in the message SHALL follow the agent's read folders.

#### Scenario: The selected agent reads and writes inside its folders
- **GIVEN** "Agents can change notes" is on, the global folders are empty, and `wiki-curator` with `kinetic-read: [Wiki/test]` and `kinetic-write: [Wiki/test/pages]` is selected
- **WHEN** the agent creates `Wiki/test/pages/Topic.md` and edits `Wiki/test/raw/Source.md`
- **THEN** the create applies and is listed in Changed notes, and the edit is refused and changes nothing

#### Scenario: Switching to "Chat" brings back the global folders
- **GIVEN** a conversation with `wiki-curator` selected
- **WHEN** the user switches to "Chat" and asks for a note outside `Wiki/test`
- **THEN** the read succeeds

#### Scenario: The Notes Explorer of a selected agent
- **GIVEN** `wiki-curator` with `tools: [read, agent]` and `kinetic-read: [Wiki/test]` is selected and the user allowed a sub-agent start
- **WHEN** the Notes Explorer reads `Projects/Plan.md`
- **THEN** the read is refused as outside the agent's read folders

#### Scenario: A note agent started from "Chat"
- **GIVEN** "Chat" is selected and the user allowed the start of `wiki-curator` by delegation
- **WHEN** the delegated agent reads `Projects/Plan.md`
- **THEN** the read succeeds, because the global folders apply

#### Scenario: The open note outside the agent's folders
- **GIVEN** `wiki-curator` with `kinetic-read: [Wiki/test]` is selected and `Projects/Plan.md` is the open note
- **WHEN** the user keeps the open-note chip and sends a message
- **THEN** the note reaches the agent as context, as it would in "Chat"

#### Scenario: A linked note outside the agent's folders
- **GIVEN** `wiki-curator` with `kinetic-read: [Wiki/test]` is selected
- **WHEN** the user sends a message with the link `[[Projects/Plan]]` and the agent reads the note
- **THEN** the read is refused as outside the agent's read folders

#### Scenario: An edited agent note reaches the next session
- **GIVEN** a conversation with `wiki-curator` selected and its session open
- **WHEN** the user changes the note's `kinetic-write` and a session is next created or resumed for the conversation
- **THEN** that session takes the new entries

#### Scenario: The session lines count the folders
- **GIVEN** "Log level" is debug
- **WHEN** a session is created or resumed with `wiki-curator` selected
- **THEN** its `chat-session` line names the selected agent and the number of its read and write folder entries, and no folder text of other agents or note text

## MODIFIED Requirements

### Requirement: An agent note follows Copilot's agent file format
An agent note's frontmatter SHALL give `name` (default: the note's title), `description`, `tools`, `model`, `infer` and the Kinetic fields `kinetic-read` and `kinetic-write`; its prompt SHALL be the note body without frontmatter, trimmed, followed by the chat's rule for linking notes. The name SHALL be kebab-cased; the title or the `name` as typed SHALL be the display name. `model` SHALL be a preference. Kinetic fields SHALL never reach Copilot; other fields SHALL be ignored with a warning.

#### Scenario: The fields reach the session
- **GIVEN** `Kinetic/agents/Researcher.agent.md` with `description: "Finds notes on a topic"`, `tools: [read, search]`, `model: gpt-5` and the body "Research the topic."
- **WHEN** a chat session is created
- **THEN** it is offered the agent `researcher`, display name `Researcher`, with that description, the tools `vault_read_note`, `vault_list_folder` and `vault_search_notes`, the model `gpt-5` as a preference, and a prompt that starts with "Research the topic." and holds the link rule

#### Scenario: Flat lines when the YAML does not parse
- **GIVEN** a note whose frontmatter has a YAML error in an unrelated line but readable top-level lines `name: Writer`, `description: Drafts notes` and `tools: edit, read`
- **WHEN** a chat session is created
- **THEN** it is offered `writer` with those values

#### Scenario: Kinetic fields in a frontmatter that does not parse
- **GIVEN** a note whose frontmatter has a YAML error and readable flat lines `name: Writer`, `tools: edit` and `kinetic-write: Wiki/test/pages`
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says the frontmatter could not be read

#### Scenario: `infer: false`
- **GIVEN** a valid note with `infer: false`
- **WHEN** a chat session is created
- **THEN** the agent is passed to the session with delegation turned off

#### Scenario: Ignored fields
- **GIVEN** a valid note with `handoffs`, `mcp-servers` and `color`
- **WHEN** the agents are read
- **THEN** the agent is valid and passed without them, and one warning per field names the note and the field

#### Scenario: Kinetic fields are not ignored fields
- **GIVEN** a valid note with `kinetic-read: [Wiki]`
- **WHEN** the agents are read
- **THEN** no warning names `kinetic-read`, and the agent passed to the session has no such field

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

### Requirement: An invalid agent note is never passed to Copilot
An agent note SHALL be invalid, and never passed to Copilot, when its frontmatter and its flat lines cannot be read, it has no `tools` list, every listed tool was dropped, its body is empty, it has no usable name, a Kinetic field has a value that is not a folder or a list of folders, or its name is `chat`, is taken by `notes-explorer`, a Copilot CLI built-in sub-agent, or a note earlier in code-point path order. `tools: []` SHALL be valid. Each invalid note SHALL keep its reason.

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

#### Scenario: A Kinetic field of the wrong type
- **GIVEN** otherwise valid notes with `kinetic-write: 3`, `kinetic-read: {Wiki: true}` and `kinetic-read: [Wiki, 2]`
- **WHEN** the agents are read
- **THEN** all three are invalid, each with a reason that names the field and says it is not a list of folders, and none is offered to a session or listed in the agent menu

#### Scenario: Name clash between notes
- **GIVEN** `Kinetic/agents/a/Writer.md` and `Kinetic/agents/b/Writer.agent.md`, both otherwise valid
- **WHEN** the agents are read
- **THEN** `Kinetic/agents/a/Writer.md` is offered as `writer`, and the other note is invalid with a reason that links the first

#### Scenario: Reserved names
- **GIVEN** notes named `notes-explorer`, `general-purpose` and `explore`
- **WHEN** the agents are read
- **THEN** all three are invalid, each with a reason that its name is reserved

#### Scenario: The name of "Chat"
- **GIVEN** a note `Kinetic/agents/Chat.md`, otherwise valid
- **WHEN** the agents are read
- **THEN** the note is invalid with a reason that its name is reserved, and the agent menu lists only the built-in "Chat"

#### Scenario: Unreadable frontmatter
- **GIVEN** a note whose frontmatter neither parses as YAML nor has a readable flat `name`, `description` or `tools` line
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says the frontmatter could not be read

### Requirement: Copilot tool names map to tools the chat can run
An agent's `tools` SHALL be mapped: `read` and `view` to the vault read and list tools, `search` to the vault search tool, `edit` to the vault create and edit tools, `web` and `fetch` to `web_fetch`, `agent` and `custom-agent` to the sub-agent tools, `todo` to the CLI's todo tool. Vault tool names and names the chat filter offers SHALL be kept; every other name SHALL be dropped with a warning. An agent SHALL never get a tool its session does not offer.

#### Scenario: Mapped, kept and dropped names
- **GIVEN** a note with `tools: [read, edit, web_fetch, execute, github/*]`
- **WHEN** the agents are read
- **THEN** the agent's tools are `vault_read_note`, `vault_list_folder`, `vault_create_note`, `vault_edit_note` and `web_fetch`
- **AND** one warning per dropped name names the note and `execute`, then `github/*`

#### Scenario: `agent` maps to the sub-agent tools
- **GIVEN** a note with `tools: [read, agent]`
- **WHEN** the agents are read
- **THEN** the agent's tools are `vault_read_note`, `vault_list_folder`, `task`, `list_agents`, `read_agent` and `write_agent`, and no warning names `agent`

#### Scenario: `todo` maps to the CLI's todo tool
- **GIVEN** a note with `tools: [todo]`
- **WHEN** the agents are read
- **THEN** the agent's tools are the CLI's todo tool `sql`, and no warning names `todo`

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

### Requirement: The Agents section lists the agent notes
The "Agents" section SHALL list the agent notes of `<Kinetic folder>/agents/` as a new chat session would get them, read again each time the section is shown: each valid agent as a link with its name, tools, model, folders and ignored folder entries with their reasons, each invalid note as a link with its reason. It SHALL say that a selected agent gets its folders and exactly its listed tools. A missing agents folder SHALL show as one line, not as an error. The section SHALL store no setting.

#### Scenario: Valid and invalid notes
- **GIVEN** a valid `Kinetic/agents/Researcher.agent.md` with `tools: [read, search]` and `model: gpt-5`, `Kinetic/agents/Draft.md` without `tools`, and `Kinetic/agents/Broken.md` whose frontmatter cannot be read
- **WHEN** the user opens the settings tab
- **THEN** the section lists `Researcher` with the name `researcher`, the tools `vault_read_note`, `vault_list_folder`, `vault_search_notes` and the model `gpt-5`
- **AND** `Draft` with the reason that it has no `tools` list, and `Broken` with the reason that its frontmatter could not be read

#### Scenario: An agent's folders
- **GIVEN** a valid agent with `kinetic-read: [Wiki/test]` and `kinetic-write: [Wiki/test/pages]`, and a valid agent without either field
- **WHEN** the user opens the settings tab
- **THEN** the first agent shows read `Wiki/test` and write `Wiki/test/pages`, the second shows "all allowed folders" and "all writable folders"
- **AND** the section says that an agent's folders apply while it is the conversation's selected agent, and that it then gets exactly the tools it lists

#### Scenario: Ignored folder entries
- **GIVEN** "Allowed folders" holds `Wiki/test` and a valid agent's `kinetic-read` holds `Wiki/test` and `Archive`
- **WHEN** the user opens the settings tab
- **THEN** the agent shows `Archive` as ignored, outside the allowed folders

#### Scenario: Every entry of a field ignored
- **GIVEN** "Writable folders" holds `Wiki/test/meta` and a valid agent's `kinetic-write` holds only `Wiki/test/pages`
- **WHEN** the user opens the settings tab
- **THEN** the agent shows a warning that it can change no note

#### Scenario: The global folders change while the tab is open
- **GIVEN** the settings tab is open and an agent's `kinetic-read` entry `Archive` is listed as ignored
- **WHEN** the user adds `Archive` to "Allowed folders"
- **THEN** the agent's ignored line no longer lists `Archive`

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
