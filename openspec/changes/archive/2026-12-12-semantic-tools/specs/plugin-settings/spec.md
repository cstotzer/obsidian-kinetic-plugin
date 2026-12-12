## MODIFIED Requirements

### Requirement: The settings tab has one section per capability, in a fixed order
The settings tab SHALL group the settings into one section per capability. Each section has a heading. The sections appear in this order: "Copilot CLI" (runtime-connection), "Chat" (chat-session), "Conversations" (conversation-history), "Kinetic folder" (plugin-settings), "Agents" and "Skills" (custom-agents), "Vault tools" (vault-tools), "Editor actions" (editor-actions), "Diagnostics" (diagnostics-logging). Each setting SHALL appear in the section of the capability that owns it.

#### Scenario: Open the settings tab
- **WHEN** the user opens the plugin's settings tab
- **THEN** it shows the headings "Copilot CLI", "Chat", "Conversations", "Kinetic folder", "Agents", "Skills", "Vault tools", "Editor actions" and "Diagnostics" in this order
- **AND** the runtime status, "Use custom CLI path", the path field, "Use login shell environment" (macOS and Linux), "Extra PATH entries", "Environment variables", Reconnect and "Model catalog" are under "Copilot CLI"
- **AND** "Default chat model" and "Default agent", in this order, are under "Chat"
- **AND** "Delete conversations after" is under "Conversations"
- **AND** the "Kinetic folder" setting, the instruction notes and "New instructions note" are under "Kinetic folder"
- **AND** the agent notes and "New agent" are under "Agents"
- **AND** the skill notes and "New skill" are under "Skills"
- **AND** the "Semantic search" status, "Agents can change notes", "Allowed folders" and "Writable folders" are under "Vault tools", in this order
- **AND** "Default action model" and the action list are under "Editor actions"
- **AND** "Log level", "Log-file path" and "Open log folder" are under "Diagnostics"

#### Scenario: A new list setting starts empty
- **GIVEN** saved data from a plugin version without "Writable folders"
- **WHEN** the plugin loads
- **THEN** "Writable folders" is empty, every other option keeps its saved value, and the settings version is unchanged

## ADDED Requirements

### Requirement: The settings tab shows whether agents search by meaning
The "Vault tools" section SHALL show a read-only "Semantic search" line saying whether Latent is not installed, starting, indexing (with its progress), ready (with its note count) or unable to search by meaning, and whether agents therefore search notes by meaning or by text. It SHALL show Latent's status as of when the settings tab opens, have no control, and not be stored.

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed
- **WHEN** the user opens the settings tab
- **THEN** "Semantic search" under "Vault tools" says Latent is not installed or not enabled and agents search notes by text

#### Scenario: Latent indexing
- **GIVEN** Latent is indexing, 1,234 of 5,000 notes done
- **WHEN** the user opens the settings tab
- **THEN** "Semantic search" says Latent is indexing (1,234 of 5,000 notes) and agents search by text until it is ready

#### Scenario: Latent ready
- **GIVEN** Latent is ready with 5,000 notes and can search by meaning
- **WHEN** the user opens the settings tab
- **THEN** "Semantic search" says Latent is ready (5,000 notes) and agents search notes by meaning
