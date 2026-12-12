## MODIFIED Requirements

### Requirement: An agent note follows Copilot's agent file format
An agent note's frontmatter SHALL give `name` (default: its title), `description`, `tools`, `model`, `infer` and the Kinetic fields (`kinetic-read`, `kinetic-write`, `kinetic-skills`, `kinetic-search`); its prompt SHALL be the trimmed body followed by the chat's rule for linking notes. The name SHALL be kebab-cased; the title or `name` as typed SHALL be the display name. `model` SHALL be a preference. Kinetic fields SHALL never reach Copilot; other fields SHALL be ignored with a warning.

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
- **GIVEN** a valid note with `kinetic-read: [Wiki]`, `kinetic-skills: [wiki-ingest]` and `kinetic-search: [wiki pages]`
- **WHEN** the agents are read
- **THEN** no warning names `kinetic-read`, `kinetic-skills` or `kinetic-search`, and the agent passed to the session has none of these fields

#### Scenario: Copilot's skills field is still ignored
- **GIVEN** a valid note with `skills: [wiki-ingest]`
- **WHEN** the agents are read
- **THEN** the agent is valid and passed without a skills list, and one warning names the note and the field `skills`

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
An agent note SHALL be invalid, and never passed to Copilot, when its frontmatter and its flat lines cannot be read, it has no `tools` list, every listed tool was dropped, its body is empty, it has no usable name, a Kinetic field has a value of the wrong type, or its name is `chat`, is taken by `notes-explorer`, a Copilot CLI built-in sub-agent, or a note earlier in code-point path order. `tools: []` SHALL be valid. Each invalid note SHALL keep its reason.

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

#### Scenario: kinetic-skills of the wrong type
- **GIVEN** an otherwise valid note with `kinetic-skills: 3`
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says that `kinetic-skills` is not a list of skill names

#### Scenario: kinetic-search of the wrong type
- **GIVEN** otherwise valid notes with `kinetic-search: 3` and `kinetic-search: [wiki, 2]`
- **WHEN** the agents are read
- **THEN** both notes are invalid, each with a reason that says `kinetic-search` is not a list of search scope names, and neither is offered to a session or listed in the agent menu

#### Scenario: kinetic-search in a frontmatter that does not parse
- **GIVEN** a note whose frontmatter has a YAML error and readable flat lines `name: Curator`, `tools: search` and `kinetic-search: wiki`
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says the frontmatter could not be read

## ADDED Requirements

### Requirement: An agent note can name search scopes with kinetic-search
An agent note MAY give `kinetic-search`: a list of names of search scopes the user defines in Latent's settings, or one text as one name. Names SHALL be trimmed, blank ones dropped, and names that differ only in case counted once. An absent field or an empty list SHALL mean no search scopes. The names SHALL NOT be checked against Latent when the notes are read, so the note is valid with or without Latent.

#### Scenario: A list of scope names
- **GIVEN** `Kinetic/agents/Wiki Curator.md`, otherwise valid, with `tools: [read, search]` and `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** the agents are read
- **THEN** the agent `wiki-curator` is valid and has the search scopes `wiki pages` and `wiki sources`

#### Scenario: One name as text
- **GIVEN** an otherwise valid note with `kinetic-search: "pages, drafts"`
- **WHEN** the agents are read
- **THEN** the agent has the one search scope `pages, drafts`

#### Scenario: Names that differ only in case
- **GIVEN** an otherwise valid note with `kinetic-search: [Wiki, wiki, " WIKI "]`
- **WHEN** the agents are read
- **THEN** the agent has one search scope, `Wiki`

#### Scenario: An empty list
- **GIVEN** an otherwise valid note with `kinetic-search: []`
- **WHEN** the agent is selected
- **THEN** its search tool is the same as for an agent without the field

#### Scenario: Latent is not installed
- **GIVEN** Latent is not installed and a note with `kinetic-search: [wiki pages]`, otherwise valid
- **WHEN** the agents are read
- **THEN** the agent is valid, and no warning names its scopes

### Requirement: A selected agent's search scopes reach its session's search tool
While a note agent with search scopes is a conversation's selected agent, the search tool of the conversation's session, and of the sub-agents it starts, SHALL offer those scopes. The session SHALL take the agent's scopes when it is created or resumed. "Chat", a selected agent without search scopes, and a note agent started by delegation from "Chat" SHALL get the search tool without scopes. The session's `chat-session` line SHALL count the selected agent's scopes, never name them.

#### Scenario: The selected agent's session
- **GIVEN** `wiki-curator` with `tools: [read, search]` and `kinetic-search: [wiki pages]` is selected
- **WHEN** a session is created for the conversation
- **THEN** its search tool offers the scope `wiki pages`

#### Scenario: The Notes Explorer of a selected agent
- **GIVEN** `wiki-curator` with `tools: [read, search, agent]` and `kinetic-search: [wiki pages]` is selected, and the user allowed a sub-agent start
- **WHEN** the Notes Explorer searches
- **THEN** its search tool offers the scope `wiki pages`

#### Scenario: A note agent started from "Chat"
- **GIVEN** "Chat" is selected and the user allowed the start of `wiki-curator` by delegation
- **WHEN** the delegated agent searches
- **THEN** its search tool offers no scope

#### Scenario: An edited agent note reaches the next session
- **GIVEN** a conversation with `wiki-curator` selected and its session open
- **WHEN** the user adds `wiki sources` to the note's `kinetic-search` and a session is next created or resumed for the conversation
- **THEN** that session's search tool offers `wiki pages` and `wiki sources`, and the open session's tool does not change before that

#### Scenario: The session line counts the scopes
- **GIVEN** "Log level" is debug
- **WHEN** a session is created with `wiki-curator` selected
- **THEN** its `chat-session` line gives the number of the agent's search scopes, and no scope name appears in any log line

