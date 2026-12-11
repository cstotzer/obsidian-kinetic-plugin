## ADDED Requirements

### Requirement: Skill notes live in the skills folder of the Kinetic folder
Every Markdown note directly in `<Kinetic folder>/skills/`, and every note named `SKILL.md` in a folder directly in it, SHALL be read as a skill note; other files, other notes in such a folder and deeper notes SHALL NOT. The skill's name SHALL be its `name` field, else the note's title, else the folder's name for `SKILL.md`, kebab-cased. The plugin SHALL read skill notes whatever the vault tools' scope says; the vault tools SHALL keep refusing them as any note in the Kinetic folder.

#### Scenario: Both forms
- **GIVEN** `Kinetic/skills/Wiki ingest.md` and `Kinetic/skills/lint-links/SKILL.md`, both valid
- **WHEN** a chat session is created
- **THEN** the session's skills are `wiki-ingest` and `lint-links`

#### Scenario: A downloaded folder with other files
- **GIVEN** `Kinetic/skills/pdf/SKILL.md`, `Kinetic/skills/pdf/reference.md` and `Kinetic/skills/pdf/scripts/fill.py`
- **WHEN** the skills are read
- **THEN** only `pdf` is a skill; `reference.md` and `fill.py` are not skills and are not offered to the session

#### Scenario: `name` overrides the title
- **GIVEN** `Kinetic/skills/Ingest.md` with `name: wiki-ingest`
- **WHEN** a chat session is created
- **THEN** the session's skill is `wiki-ingest`

#### Scenario: A title that is not kebab-case
- **GIVEN** `Kinetic/skills/Wiki Ingest.md` without `name`
- **WHEN** the skills are read
- **THEN** the skill's name is `wiki-ingest`

#### Scenario: Another Kinetic folder
- **GIVEN** "Kinetic folder" is `Config/Agent` and `Config/Agent/skills/Weekly review.md` is valid
- **WHEN** a chat session is created
- **THEN** the session's skill is `weekly-review`, and notes in `Kinetic/skills/` are not read

#### Scenario: The vault tools still refuse skill notes
- **GIVEN** "Allowed folders" is empty
- **WHEN** the agent reads, lists or searches `Kinetic/skills/Wiki ingest.md`
- **THEN** the call is refused by the Kinetic folder rule

### Requirement: A skill note follows Copilot's skill file format
A skill note's frontmatter SHALL give `name`, `description`, `argument-hint`, `user-invocable` and `disable-model-invocation`; its instructions SHALL be the body without frontmatter. When the frontmatter is not valid YAML, the top-level `name:` and `description:` lines, folded lines included, SHALL be read as text. Other fields SHALL be ignored with a warning and SHALL NOT change what the skill can do; a known field of the wrong type SHALL be ignored with a warning.

#### Scenario: The fields reach the session
- **GIVEN** `Kinetic/skills/Wiki ingest.md` with `description: "Turns a raw note into wiki pages"`, `argument-hint: "[note]"`, `disable-model-invocation: true` and a body
- **WHEN** a chat session is created
- **THEN** its skill `wiki-ingest` has that description, that argument hint, can be run by the user and is marked not for the model

#### Scenario: YAML that Obsidian cannot read
- **GIVEN** a `SKILL.md` whose folded `description` holds ` #` so that its YAML does not parse, with top-level `name: implement-enhancement` and the folded description on the following indented lines
- **WHEN** the skills are read
- **THEN** the skill `implement-enhancement` is valid, and its description is the folded lines joined by spaces

#### Scenario: Fields the plugin does not use
- **GIVEN** a valid skill note with `allowed-tools: Bash`, `hooks` and `metadata`
- **WHEN** the skills are read
- **THEN** the skill is valid and reaches the session without them, one warning per field names the note and the field, and the session's tools are unchanged

#### Scenario: A flag of the wrong type
- **GIVEN** a valid skill note with `user-invocable: "no"`
- **WHEN** the skills are read
- **THEN** the skill is valid, can be run by the user, and a warning names the note and the field

### Requirement: An invalid skill note is never passed to Copilot
A skill note SHALL be invalid, and never passed to Copilot, when it cannot be read, its frontmatter and its fallback lines give no description, its description is longer than 1,024 characters, its name is empty, does not start with a letter or is longer than 64 characters, its name is the name or alias of a plugin `/` command or of a Copilot CLI command, or its name is taken by a skill note earlier in code-point path order. Each invalid note SHALL keep its reason.

#### Scenario: No description
- **GIVEN** `Kinetic/skills/Draft.md` with a body and no `description`
- **WHEN** a chat session is created
- **THEN** the session has no skill `draft`, and the note's reason says it has no description

#### Scenario: Two notes with one name
- **GIVEN** valid `Kinetic/skills/a/SKILL.md` and `Kinetic/skills/b.md`, both with `name: wiki-ingest`
- **WHEN** the skills are read
- **THEN** `Kinetic/skills/a/SKILL.md` is the skill `wiki-ingest`, and `Kinetic/skills/b.md` is invalid with a reason naming the note that holds the name

#### Scenario: A plugin command's name
- **GIVEN** a valid skill note with `name: help`
- **WHEN** the skills are read
- **THEN** the note is invalid, and its reason says the name `help` is reserved

#### Scenario: A Copilot CLI command's name
- **GIVEN** a valid skill note with `name: model`
- **WHEN** the skills are read
- **THEN** the note is invalid, the session has no skill `model`, and its reason says the name `model` is reserved for a Copilot command

#### Scenario: A name without letters or digits
- **GIVEN** a skill note titled `---` without `name`
- **WHEN** the skills are read
- **THEN** the note is invalid, and its reason says it has no usable name

#### Scenario: A name that cannot be a / command
- **GIVEN** a valid skill note titled `2026 review` without `name`
- **WHEN** the skills are read
- **THEN** the note is invalid, and its reason says the name `2026-review` must start with a letter

### Requirement: Chat sessions get the valid skills and read them when used
Each new or resumed chat session SHALL get the conversation's valid skills as name, description, argument hint and the two flags, never a path. A skill's instructions SHALL be read from its note each time Copilot asks for them, so an edit applies to the next use. A skill that is gone SHALL give no instructions.

#### Scenario: An edit applies at the next run
- **GIVEN** a conversation that ran `/wiki-ingest` once
- **WHEN** the user edits the body of `Kinetic/skills/Wiki ingest.md` and runs `/wiki-ingest` again
- **THEN** the second run follows the edited body, without a restart

#### Scenario: A resumed session
- **GIVEN** a saved conversation whose last session had the skill `wiki-ingest`
- **WHEN** the user continues it after a restart
- **THEN** the resumed session offers `wiki-ingest` again

#### Scenario: Only chat sessions
- **WHEN** an editor action runs
- **THEN** its session has no skills from skill notes

### Requirement: Open chat sessions get changed skills
When skill notes change, every open chat session SHALL get the changed list within a second. A session whose turn runs SHALL get it when that turn ends, before its next message is sent; the running turn SHALL NOT be stopped.

#### Scenario: A skill added while a conversation is open
- **GIVEN** an open conversation whose session is created
- **WHEN** the user creates a valid `Kinetic/skills/Lint links.md`
- **THEN** the conversation's session offers `lint-links` without a new session

#### Scenario: A skill removed while a conversation is open
- **GIVEN** an open conversation with the skill `lint-links`
- **WHEN** the user deletes its note
- **THEN** the session no longer offers `lint-links`, and a request for its instructions gets none

#### Scenario: A skill added while a reply runs
- **GIVEN** a reply is streaming in an open conversation
- **WHEN** the user creates a valid `Kinetic/skills/Lint links.md` and queues `/lint-links`
- **THEN** the reply goes on, the session gets `lint-links` when the reply ends, and the queued `/lint-links` is sent after that and runs the skill

### Requirement: The Copilot CLI's built-in skills do not reach chat sessions
A chat session SHALL NOT offer the skills that come with the Copilot CLI; it SHALL offer only skills read from skill notes.

#### Scenario: A new chat session
- **GIVEN** the Copilot CLI comes with the skills `customize-cloud-agent`, `github-pr-media` and `pr-stack`
- **WHEN** the plugin creates or resumes a chat session
- **THEN** the session's skills include none of them

### Requirement: A selected agent's kinetic-skills limits the session's skills
An agent note MAY give `kinetic-skills`: a list of skill names, or one text as one name. While that agent is selected, the session's skills SHALL be the valid skills it names. No field, and "Chat", SHALL give all valid skills; an empty list SHALL give none. A name that matches no valid skill SHALL be a warning, and the agent SHALL stay valid. Sub-agents SHALL see the session's skills.

#### Scenario: An agent with two skills
- **GIVEN** valid skills `wiki-ingest`, `lint-links` and `weekly-review`, and the agent `wiki-curator` with `kinetic-skills: [wiki-ingest, lint-links]`
- **WHEN** the user selects `wiki-curator` and sends a message
- **THEN** the session's skills are `wiki-ingest` and `lint-links`

#### Scenario: "Chat" and an agent without the field
- **GIVEN** the same skills and an agent `researcher` without `kinetic-skills`
- **WHEN** the conversation runs "Chat", and then `researcher`
- **THEN** both sessions get all three skills

#### Scenario: An empty list
- **GIVEN** an agent with `kinetic-skills: []`
- **WHEN** it is selected
- **THEN** its session has no skills from skill notes

#### Scenario: An unknown name
- **GIVEN** an agent with `kinetic-skills: [wiki-ingest, nope]` and no valid skill `nope`
- **WHEN** the agents are read
- **THEN** the agent is valid, its session gets `wiki-ingest`, and one warning names the agent and `nope`

#### Scenario: One name as text
- **GIVEN** an agent with `kinetic-skills: wiki-ingest`
- **WHEN** it is selected
- **THEN** its session's only skill is `wiki-ingest`

#### Scenario: A skill the agent names becomes invalid
- **GIVEN** the selected agent names `wiki-ingest`, and its note loses its description while the conversation is open
- **WHEN** the skills are read again
- **THEN** the session no longer offers `wiki-ingest`

### Requirement: The Skills section lists the skill notes
The "Skills" section SHALL list the skill notes of `<Kinetic folder>/skills/`, updated when they change: each valid skill as a link with its name, description, argument hint and flags; each invalid note as a link with its reason; ignored fields as warnings. It SHALL say that skills run with `/name` and that a selected agent's `kinetic-skills` limits them. A missing skills folder SHALL show as one line, not as an error. The section SHALL store no setting.

#### Scenario: Valid and invalid notes
- **GIVEN** a valid `Kinetic/skills/Wiki ingest.md` with `user-invocable: false`, `Kinetic/skills/lint-links/SKILL.md` with `hooks`, and `Kinetic/skills/Draft.md` without description
- **WHEN** the user opens the settings tab
- **THEN** the section lists `Wiki ingest` with the name `wiki-ingest`, its description and "not in the / menu"
- **AND** `lint-links` with the warning that `hooks` is ignored, and `Draft` with the reason that it has no description

#### Scenario: A link opens the note
- **WHEN** the user clicks a skill note's link in the section
- **THEN** the note opens in the editor, and the link of a `SKILL.md` note shows its folder's name, never a path or `.md`

#### Scenario: A change while the tab is open
- **GIVEN** the settings tab is open
- **WHEN** the user adds a description to `Kinetic/skills/Draft.md`
- **THEN** the section lists `Draft` as a valid skill

#### Scenario: No skills folder yet
- **GIVEN** the vault has no folder `Kinetic/skills`
- **WHEN** the user opens the settings tab
- **THEN** the section says that `Kinetic/skills/` does not exist yet, and shows "New skill"

### Requirement: New skill creates a skill note from a template
One button "New skill" in the "Skills" section, the only button there in the call-to-action style, and the command "New skill" SHALL create `<Kinetic folder>/skills/New skill.md`, or the next free `New skill <n>.md`, with its folders, from a template that is a valid skill note whose properties Obsidian can show, and open it.

#### Scenario: The first skill note
- **GIVEN** `Kinetic/skills/` does not exist
- **WHEN** the user runs the command "New skill"
- **THEN** the folders are created, `Kinetic/skills/New skill.md` is created and opens in the editor
- **AND** the note has a quoted `description`, `user-invocable: true` and a body, and the Skills section lists it as valid
- **AND** the log has one `custom-agents` info line naming the new note's path

#### Scenario: The name is taken
- **GIVEN** `Kinetic/skills/New skill.md` exists
- **WHEN** the user clicks "New skill"
- **THEN** `Kinetic/skills/New skill 1.md` is created and opens, and the existing note is unchanged

### Requirement: Skill notes are logged by path and name, never by text
The plugin SHALL log from `custom-agents` skill reloads at debug, each invalid skill note at warn once per version (path, reason), each ignored field at warn (path, field), an agent's unknown skill at warn (agent, name), each instructions read at debug (name, length), a failed provider call at error, "New skill" at info; and from `chat-session` each reload of the open sessions' skills at debug and its failure at warn. No line SHALL hold a skill's text or description.

#### Scenario: An invalid skill is warned once
- **GIVEN** "Log level" is warn
- **WHEN** an invalid skill note is read on two reloads without changing in between
- **THEN** the log has one `custom-agents` warning naming its path and reason

#### Scenario: No text in the log
- **GIVEN** "Log level" is debug
- **WHEN** skill notes are read, a session is created and `/wiki-ingest` runs
- **THEN** no log line holds a skill's body or description, and the instructions read is logged with the name `wiki-ingest` and a length

#### Scenario: A provider call that fails
- **WHEN** reading a skill's note fails while Copilot asks for its instructions
- **THEN** the log has one `custom-agents` error naming the skill, and the turn goes on without the instructions

## MODIFIED Requirements

### Requirement: An agent note follows Copilot's agent file format
An agent note's frontmatter SHALL give `name` (default: its title), `description`, `tools`, `model`, `infer` and the Kinetic fields `kinetic-read`, `kinetic-write` and `kinetic-skills`; its prompt SHALL be the body without frontmatter, trimmed, followed by the chat's rule for linking notes. The name SHALL be kebab-cased; the title or `name` as typed SHALL be the display name. `model` SHALL be a preference. Kinetic fields SHALL never reach Copilot; other fields SHALL be ignored with a warning.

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
- **GIVEN** a valid note with `kinetic-read: [Wiki]` and `kinetic-skills: [wiki-ingest]`
- **WHEN** the agents are read
- **THEN** no warning names `kinetic-read` or `kinetic-skills`, and the agent passed to the session has neither field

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

### Requirement: The Agents section lists the agent notes
The "Agents" section SHALL list the agent notes of `<Kinetic folder>/agents/` as a new chat session would get them, read again each time the section is shown: each valid agent as a link with its name, tools, model, skills, folders and ignored entries with their reasons, each invalid note as a link with its reason. It SHALL say that a selected agent gets its folders and exactly its listed tools. A missing agents folder SHALL show as one line, not as an error. The section SHALL store no setting.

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

#### Scenario: An agent's skills
- **GIVEN** valid skills `wiki-ingest` and `lint-links`, an agent with `kinetic-skills: [wiki-ingest, nope]`, one with `kinetic-skills: []` and one without the field
- **WHEN** the user opens the settings tab
- **THEN** the first agent shows the skills `wiki-ingest` and a warning that `nope` is no valid skill, the second shows "skills: none" and the third "all skills"
- **AND** the section says that a selected agent's conversation gets only its skills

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
