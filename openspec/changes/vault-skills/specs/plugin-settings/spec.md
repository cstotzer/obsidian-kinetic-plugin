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
- **AND** "Agents can change notes", "Allowed folders" and "Writable folders" are under "Vault tools", in this order
- **AND** "Default action model" and the action list are under "Editor actions"
- **AND** "Log level", "Log-file path" and "Open log folder" are under "Diagnostics"

#### Scenario: A new list setting starts empty
- **GIVEN** saved data from a plugin version without "Writable folders"
- **WHEN** the plugin loads
- **THEN** "Writable folders" is empty, every other option keeps its saved value, and the settings version is unchanged
