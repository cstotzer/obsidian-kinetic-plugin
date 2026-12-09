## MODIFIED Requirements

### Requirement: The settings tab has one section per capability, in a fixed order
The settings tab SHALL group the settings into one section per capability. Each section has a heading. The sections appear in this order: "Copilot CLI" (runtime-connection), "Chat" (chat-session), "Conversations" (conversation-history), "Kinetic folder" (plugin-settings), "Agents" (custom-agents), "Vault tools" (vault-tools), "Editor actions" (editor-actions), "Diagnostics" (diagnostics-logging). Each setting SHALL appear in the section of the capability that owns it.

#### Scenario: Open the settings tab
- **WHEN** the user opens the plugin's settings tab
- **THEN** it shows the headings "Copilot CLI", "Chat", "Conversations", "Kinetic folder", "Agents", "Vault tools", "Editor actions" and "Diagnostics" in this order
- **AND** the runtime status, "Use custom CLI path", the path field, "Use login shell environment" (macOS and Linux), "Extra PATH entries", "Environment variables", Reconnect and "Model catalog" are under "Copilot CLI"
- **AND** "Default chat model" is under "Chat"
- **AND** "Delete conversations after" is under "Conversations"
- **AND** the "Kinetic folder" setting, the instruction notes and "New instructions note" are under "Kinetic folder"
- **AND** the agent notes and "New agent" are under "Agents"
- **AND** "Agents can change notes" and "Allowed folders" are under "Vault tools"
- **AND** "Default action model" and the action list are under "Editor actions"
- **AND** "Log level", "Log-file path" and "Open log folder" are under "Diagnostics"

## ADDED Requirements

### Requirement: The Agents section lists the agent notes
The "Agents" section SHALL list the agent notes of `<Kinetic folder>/agents/` as a new chat session would get them, read again each time the section is shown: each valid agent as a link with its name, tools and model, each invalid note as a link with its reason. A missing agents folder SHALL show as one line, not as an error. The section SHALL store no setting.

#### Scenario: Valid and invalid notes
- **GIVEN** a valid `Kinetic/agents/Researcher.agent.md` with `tools: [read, search]` and `model: gpt-5`, `Kinetic/agents/Draft.md` without `tools`, and `Kinetic/agents/Broken.md` whose frontmatter cannot be read
- **WHEN** the user opens the settings tab
- **THEN** the section lists `Researcher` with the name `researcher`, the tools `vault_read_note`, `vault_list_folder`, `vault_search_notes` and the model `gpt-5`
- **AND** `Draft` with the reason that it has no `tools` list, and `Broken` with the reason that its frontmatter could not be read

#### Scenario: A link opens the note
- **WHEN** the user clicks an agent note's link in the section
- **THEN** the note opens in the editor
- **AND** the link shows the note's shortest unique label, never a path or `.md`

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
- **AND** the log has one `plugin-settings` info line naming the new note's path

#### Scenario: The name is taken
- **GIVEN** `Kinetic/agents/New agent.md` exists
- **WHEN** the user runs the command "New agent"
- **THEN** `Kinetic/agents/New agent 1.md` is created and opens, and the existing note is unchanged

#### Scenario: Button style
- **WHEN** the user opens the settings tab
- **THEN** "New agent" is the only button in the "Agents" section and uses the call-to-action style
