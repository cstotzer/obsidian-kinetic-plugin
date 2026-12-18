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

### Requirement: Copilot tool names map to tools the chat can run
An agent's `tools` SHALL be mapped by Copilot's aliases: `read` and `view` to the read and list tools, `search` to the search and related-notes tools, `edit` to the create, edit, append and move tools, `web` and `fetch` to `web_fetch`, `agent` and `custom-agent` to the sub-agent tools, `todo` to the CLI's todo tool. Vault tool names and names the chat filter offers SHALL be kept, every other name dropped with a warning. An agent SHALL never get a tool its session does not offer.

#### Scenario: Mapped, kept and dropped names
- **GIVEN** a note with `tools: [read, edit, web_fetch, execute, github/*]`
- **WHEN** the agents are read
- **THEN** the agent's tools are `vault_read_note`, `vault_list_folder`, `vault_create_note`, `vault_edit_note`, `vault_append_note`, `vault_move_note` and `web_fetch`
- **AND** one warning per dropped name names the note and `execute`, then `github/*`

#### Scenario: `search` maps to the search and related-notes tools
- **GIVEN** a note with `tools: [search]`
- **WHEN** the agents are read
- **THEN** the agent's tools are `vault_search_notes` and `vault_related_notes`, and no warning names `search`

#### Scenario: The related-notes tool by name
- **GIVEN** a note with `tools: [vault_related_notes]`
- **WHEN** the agents are read
- **THEN** the agent's tools are `vault_related_notes`, and no warning names it

#### Scenario: `search` in a session without Latent
- **GIVEN** Latent is not installed and a valid note with `tools: [search]`
- **WHEN** a chat session is created for that agent
- **THEN** the agent gets only `vault_search_notes`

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

#### Scenario: The move tool by name
- **GIVEN** a note with `tools: [read, vault_move_note]`
- **WHEN** the agents are read
- **THEN** the agent's tools are `vault_read_note`, `vault_list_folder` and `vault_move_note`, and no warning names it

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

### Requirement: Each new or resumed chat session gets the current valid agents
Every chat session created or resumed SHALL be offered the Notes Explorer and the valid agent notes as they are when it opens, after any change to the notes or to "Kinetic folder" has been read, and SHALL run with the conversation's selected agent. Starting any other agent SHALL ask first through the sub-agent card.

#### Scenario: A new note reaches the next session
- **GIVEN** an open conversation and a new valid note `Kinetic/agents/Writer.md`
- **WHEN** the user starts a new conversation and sends a message
- **THEN** its session is offered `writer`

#### Scenario: A resumed session
- **GIVEN** a conversation whose session was closed, and the note `Writer.md` edited to `tools: [read]` meanwhile
- **WHEN** the user continues the conversation
- **THEN** the resumed session's `writer` has only the read tools

#### Scenario: A resumed session runs with the selected agent
- **GIVEN** a conversation whose session ran with `writer`, and the user selected `Researcher` since
- **WHEN** the user continues the conversation after a restart
- **THEN** the resumed session runs with `researcher`, not `writer`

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

### Requirement: A conversation has one selected agent
Each conversation SHALL have one selected agent: "Chat", Copilot's main agent with the plugin's system message, or one valid agent note, also one with `infer: false`. A conversation without a stored choice SHALL be "Chat". The selected agent SHALL answer the conversation's messages itself, without a sub-agent card; it SHALL get no tool its session does not offer; and "Chat" SHALL keep today's tools and system message.

#### Scenario: A note agent answers
- **GIVEN** a valid agent note `Kinetic/agents/Wiki curator.md` whose prompt asks it to end every reply with "HERON"
- **WHEN** the user selects `Wiki curator` and sends "Say hello"
- **THEN** the reply ends with "HERON", and no card asks to start a sub-agent

#### Scenario: An older conversation
- **GIVEN** a conversation saved before agents could be selected
- **WHEN** the user opens it and sends a message
- **THEN** it runs with "Chat", as it did before

#### Scenario: `infer: false` can be selected
- **GIVEN** a valid agent note with `infer: false`
- **WHEN** the user opens the agent menu
- **THEN** the agent is listed and can be selected

#### Scenario: The selected agent's tools stay within the session's
- **GIVEN** a valid agent note with `tools: [view, bash, shell]`
- **WHEN** the user selects it and asks it to run a shell command
- **THEN** no shell or file built-in starts

#### Scenario: "Chat" can still delegate
- **GIVEN** "Chat" is selected and a valid note agent `researcher` fits the request
- **WHEN** the main agent starts `researcher`
- **THEN** a card asks to start the sub-agent first, as before

### Requirement: The chat shows the selected agent and lets the user switch
A button left of the model picker SHALL show the conversation's selected agent by its icon and its display name next to the icon, with "Agent: <display name>" as tooltip and accessible name. Clicking it SHALL open a menu with "Chat" first, then the valid agent notes by display name, the selected one checked; invalid notes SHALL NOT be listed. The button SHALL be disabled while a turn runs.

#### Scenario: The menu
- **GIVEN** valid agent notes `Researcher.agent.md` and `Wiki curator.md`, an invalid `Draft.md`, and "Chat" selected
- **WHEN** the user clicks the agent button
- **THEN** the menu lists "Chat" (checked), "Researcher" and "Wiki curator", and not "Draft"

#### Scenario: The button names the agent
- **GIVEN** the conversation's selected agent is `Researcher`
- **WHEN** the user hovers over the agent button
- **THEN** the tooltip reads "Agent: Researcher", and the button's accessible name says the same

#### Scenario: The button shows the agent's name next to its icon
- **GIVEN** the conversation's selected agent is `Researcher`
- **WHEN** the chat view is shown
- **THEN** the agent button shows the note agents' icon and "Researcher" next to it
- **AND WHEN** the user selects "Chat"
- **THEN** the button shows the "Chat" icon and "Chat" next to it

#### Scenario: A long name is shortened
- **GIVEN** the selected agent's display name is too long for the button
- **WHEN** the chat view is shown
- **THEN** the button shows the start of the name ending in an ellipsis, on one line, and the tooltip and accessible name carry the full name

#### Scenario: A narrow chat view
- **GIVEN** the chat view is narrower than the width the design names
- **WHEN** the chat view is shown
- **THEN** the button shows only the agent's icon, and the tooltip and accessible name carry the full name

#### Scenario: During a turn
- **WHEN** a reply is streaming
- **THEN** the agent button cannot be clicked until the turn has ended, and it still shows the agent's icon and name

#### Scenario: Another conversation
- **GIVEN** conversation A has `Researcher` selected and conversation B "Chat"
- **WHEN** the user switches from A to B in the history
- **THEN** the button shows the "Chat" icon and "Chat"

### Requirement: Switching the agent keeps the conversation
Selecting another agent SHALL store it with the conversation. In a conversation with messages it SHALL keep the transcript, add a line naming the new agent, and make the next message continue the conversation with the new agent, with the earlier turns known and the current agent notes. The line SHALL be saved and shown again, and SHALL NOT be sent to the model. In an empty conversation only the choice SHALL change.

#### Scenario: Switch mid-conversation
- **GIVEN** a conversation with "Chat" whose first message said "My word is Heron"
- **WHEN** the user selects `Researcher` and asks which word was given
- **THEN** the transcript still shows the earlier messages, then a line "Agent: Researcher", and `researcher` answers "Heron"

#### Scenario: Back to "Chat"
- **GIVEN** a conversation with `Researcher` selected and messages
- **WHEN** the user selects "Chat" and sends a message
- **THEN** the main agent answers, and a line "Agent: Chat" is shown before the message

#### Scenario: The line after a restart
- **GIVEN** the user switched to `Researcher` in a conversation
- **WHEN** the user restarts Obsidian and opens that conversation
- **THEN** the line "Agent: Researcher" is shown where it was, and `Researcher` is still selected

#### Scenario: An empty conversation
- **GIVEN** a new conversation without messages
- **WHEN** the user selects `Researcher`
- **THEN** no line is added, and the first message runs with `researcher`

#### Scenario: A switch brings the current notes
- **GIVEN** an open conversation with "Chat", and the note `Researcher.agent.md` changed to `tools: [read]` since its session opened
- **WHEN** the user selects `Researcher` and sends a message
- **THEN** `researcher` has only the read tools

#### Scenario: Selecting the agent that is already selected
- **WHEN** the user selects the agent that is checked
- **THEN** nothing changes and no line is added

### Requirement: A selected agent that is gone falls back to "Chat"
When a conversation's selected agent is no valid agent note when its session is created or resumed, the conversation SHALL switch to "Chat", save it, show one notice naming the agent and saying the conversation now uses "Chat", and run the message with "Chat".

#### Scenario: The note was deleted
- **GIVEN** a conversation with `Researcher` selected, and `Researcher.agent.md` deleted
- **WHEN** the user sends a message
- **THEN** a notice says that the agent "Researcher" is no longer available and the conversation now uses "Chat"
- **AND** the message runs with "Chat", and the agent button shows "Chat"

#### Scenario: The note became invalid
- **GIVEN** a conversation with `Researcher` selected, and the note edited so it has no `tools` list
- **WHEN** the user sends a message
- **THEN** the conversation falls back to "Chat" with the notice

### Requirement: A selected agent's offered model sets and locks the conversation's model
While the selected agent note has a `model` that the model catalog offers, the conversation SHALL run on that model, and the model picker SHALL show it and SHALL NOT let the user change it, with a tooltip saying that the agent sets the model. Selecting an agent without a `model`, or "Chat", SHALL let the user change the model again; the conversation SHALL keep the model it had last.

#### Scenario: An offered model
- **GIVEN** a conversation using Auto and a valid note `Reviewer.md` with `model: gpt-5` that the catalog offers
- **WHEN** the user selects `Reviewer`
- **THEN** the model picker shows GPT-5 and the next message runs with it

#### Scenario: The model picker is locked
- **GIVEN** `Reviewer` (`model: gpt-5`) is selected and the conversation uses GPT-5
- **WHEN** the user hovers over the model picker and tries to open it
- **THEN** the picker cannot be opened, and its tooltip says that the agent `Reviewer` sets the model

#### Scenario: Unlocking
- **GIVEN** `Reviewer` (`model: gpt-5`) is selected and the conversation uses GPT-5
- **WHEN** the user selects "Chat"
- **THEN** the model picker can be changed again and still shows GPT-5, and the next message runs with GPT-5

### Requirement: An agent's model that is not offered leaves the model free
When the selected agent's `model` is not offered by the model catalog, the model picker SHALL stay changeable, the conversation SHALL keep its model, one notice SHALL say that the agent's model is not offered, and the agent SHALL run without that model.

#### Scenario: A model that is not offered
- **GIVEN** a valid note `Odd.md` with `model: not-a-model`
- **WHEN** the user selects `Odd`
- **THEN** the conversation keeps its model, the model picker can still be changed, and a notice says that `not-a-model` is not offered

### Requirement: Selecting an agent is logged by name
The plugin SHALL log from `custom-agents` at info each agent the user selects (conversation, from, to), at warn each fallback to "Chat" (conversation, agent, reason) and each agent model that is not offered (agent, model). Session lines SHALL name the selected agent. No line SHALL hold a prompt or a description.

#### Scenario: A switch is logged
- **WHEN** the user switches a conversation from "Chat" to `Researcher`
- **THEN** the log has one `custom-agents` info line with the conversation's id, `chat` and `researcher`

#### Scenario: A fallback is logged
- **WHEN** a conversation falls back from a deleted `researcher` to "Chat"
- **THEN** the log has one `custom-agents` warning with the conversation's id, `researcher` and the reason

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

### Requirement: The model may load a listed skill
In a chat session, the model SHALL be able to load any skill the session lists that is not marked `disable-model-invocation: true`, without the user typing `/name`; its instructions SHALL be read from the note at that moment. A selected agent SHALL NOT need to list `skill` in its `tools`; a `skill` entry there SHALL be accepted without a warning. The model SHALL never reach a skill the session does not list.

#### Scenario: The curator picks its skill
- **GIVEN** the selected agent `wiki-curator` with `kinetic-skills: [wiki-ingest, lint-links]` and `tools: [read, edit]`
- **WHEN** the user writes "ingest [[Inbox/Raw note]] into the wiki"
- **THEN** the model can load `wiki-ingest`, and it follows the note's body as it is now

#### Scenario: `skill` in an agent's tools
- **GIVEN** an agent note with `tools: [read, skill]`
- **WHEN** the agents are read
- **THEN** the agent is valid and no warning names `skill`

#### Scenario: A skill outside the agent's list
- **GIVEN** valid skills `wiki-ingest` and `weekly-review`, and the selected agent with `kinetic-skills: [wiki-ingest]`
- **WHEN** the model asks to load `weekly-review`
- **THEN** nothing is loaded and the agent is told that `weekly-review` is not one of this conversation's skills

#### Scenario: A sub-agent loads a skill
- **GIVEN** a session that lists `wiki-ingest`, and a sub-agent it started
- **WHEN** the sub-agent loads `wiki-ingest`
- **THEN** the skill loads without a card

### Requirement: A skill not for the model stays out of its reach
A skill whose note has `disable-model-invocation: true` SHALL NOT be loaded by the model; a request for it SHALL be denied, telling the agent that the user runs it with `/name`. The user SHALL still be able to run it with `/name`, and it SHALL stay in the `/` menu.

#### Scenario: The model asks for a user-only skill
- **GIVEN** the valid skill `weekly-review` with `disable-model-invocation: true`
- **WHEN** the model asks to load `weekly-review`
- **THEN** nothing is loaded, no card is shown, and the agent is told that `weekly-review` runs only when the user types `/weekly-review`

#### Scenario: The user runs it
- **GIVEN** the same skill
- **WHEN** the user runs `/weekly-review`
- **THEN** the skill runs as before

### Requirement: Skill notes reload sessions only on a real change
Open chat sessions, the settings sections and the `/` menu SHALL get a new skill list only when a skill's name, note, description, argument hint, flags or ignored fields changed, a skill appeared or went away, or a note became valid or invalid or changed its reason. An edit of a skill's body alone, or of an ignored field's value alone, SHALL NOT reload anything; the next load SHALL use the edited body.

#### Scenario: Opening the settings
- **GIVEN** an open conversation with the skill `wiki-ingest` and no change to any skill note
- **WHEN** the user opens the plugin's settings
- **THEN** the conversation's session does not reload its skills, and the debug line "Skill notes reloaded" says `changed: false`

#### Scenario: A body edit
- **GIVEN** an open conversation with the skill `wiki-ingest`
- **WHEN** the user edits only the body of its note and the model then loads `wiki-ingest`
- **THEN** no reload happens, and the load uses the edited body

#### Scenario: A description edit
- **GIVEN** an open conversation with the skill `wiki-ingest`
- **WHEN** the user changes its `description`
- **THEN** the conversation's session gets the new description within a second, and the debug line says `changed: true`

#### Scenario: An ignored field added while the settings are open
- **GIVEN** the settings tab open and a valid skill `wiki-ingest` without ignored fields
- **WHEN** the user adds `hooks: x` to its frontmatter
- **THEN** the Skills section shows the warning that `hooks` is ignored, and the debug line says `changed: true`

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
At each create and resume, a chat session SHALL get the root `AGENTS` note and the instruction notes that apply to its selected agent, and no other. Chat SHALL get the notes without `kinetic-agents` and those that name `Chat`. A switch, and a fall back to "Chat", SHALL bring the set of the agent that now runs. An open session SHALL keep its set.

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

### Requirement: A note agent's notes travel with the agent
The instruction notes that name a note agent SHALL reach it with its own instructions, when selected and when started by delegation, counted per set as for a session; a note that names several agents SHALL travel with each. They SHALL NOT reach the main agent of a session in which that agent is not selected. A delegated agent SHALL get only its own instructions and those notes, not `AGENTS` or the notes without `kinetic-agents`.

#### Scenario: A delegated agent gets its own notes
- **GIVEN** "Chat" is selected, and `Wiki rules` names only `wiki-curator` and asks to start every reply with HERON
- **WHEN** the main agent starts `wiki-curator` as a sub-agent through `task`
- **THEN** the sub-agent's reply starts with HERON
- **AND** the main agent's own reply does not follow `Wiki rules`

#### Scenario: A note shared by two wikis' agents travels with each
- **GIVEN** "Chat" is selected, and `Wiki conventions` has `kinetic-agents: [data-curator, tech-curator]`
- **WHEN** the main agent starts `data-curator`, and later `tech-curator`, as a sub-agent through `task`
- **THEN** each sub-agent gets `Wiki conventions`

#### Scenario: A delegated agent does not get the shared notes
- **GIVEN** "Chat" is selected, `AGENTS` asks to end every reply with APPLE, and the main agent starts `wiki-curator` as a sub-agent
- **WHEN** the sub-agent runs
- **THEN** it does not get `AGENTS` or the notes without `kinetic-agents`, and its reply need not end with APPLE

#### Scenario: Another agent's notes stay out of the main agent
- **GIVEN** "Chat" is selected, the valid agent `wiki-curator`, and `Wiki rules` for `wiki-curator` only holds a marker word
- **WHEN** the user asks the main agent, without delegation, for every marker word in its instructions
- **THEN** the reply does not hold the marker word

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
At each session create or resume, the plugin SHALL log from `chat-session` at warn once per note and unknown name (path, name as typed), once per note with an invalid value (path), and once when `AGENTS` has the property (path). The session's debug line SHALL name the notes left out for other agents and, per note agent, the notes it carries and those its set left out. It SHALL never log a note's text, nothing new at info, and nothing for the section's or the row's reads.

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
