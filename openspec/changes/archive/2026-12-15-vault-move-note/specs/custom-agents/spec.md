## MODIFIED Requirements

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
