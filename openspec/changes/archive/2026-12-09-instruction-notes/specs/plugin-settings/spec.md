## MODIFIED Requirements

### Requirement: The settings tab has one section per capability, in a fixed order
The settings tab SHALL group the settings into one section per capability. Each section has a heading. The sections appear in this order: "Copilot CLI" (runtime-connection), "Chat" (chat-session), "Conversations" (conversation-history), "Kinetic folder" (plugin-settings), "Vault tools" (vault-tools), "Editor actions" (editor-actions), "Diagnostics" (diagnostics-logging). Each setting SHALL appear in the section of the capability that owns it.

#### Scenario: Open the settings tab
- **WHEN** the user opens the plugin's settings tab
- **THEN** it shows the headings "Copilot CLI", "Chat", "Conversations", "Kinetic folder", "Vault tools", "Editor actions" and "Diagnostics" in this order
- **AND** the runtime status, "Use custom CLI path", the path field, "Use login shell environment" (macOS and Linux), "Extra PATH entries", "Environment variables", Reconnect and "Model catalog" are under "Copilot CLI"
- **AND** "Default chat model" is under "Chat"
- **AND** "Delete conversations after" is under "Conversations"
- **AND** the "Kinetic folder" setting, the instruction notes and "New instructions note" are under "Kinetic folder"
- **AND** "Agents can change notes" and "Allowed folders" are under "Vault tools"
- **AND** "Default action model" and the action list are under "Editor actions"
- **AND** "Log level", "Log-file path" and "Open log folder" are under "Diagnostics"

## ADDED Requirements

### Requirement: The user sets the Kinetic folder
The "Kinetic folder" section SHALL offer the setting "Kinetic folder": one vault folder that holds the user's agent configuration (default `Kinetic`). A value that is empty, the vault root, outside the vault, the config folder or `.trash`, or inside one of them, SHALL be kept as typed and shown under the field with its reason, and the default SHALL apply. A change SHALL apply to the next session, tool call and section view, without a restart.

#### Scenario: The default
- **GIVEN** the plugin has never saved the setting
- **WHEN** the user opens the settings tab
- **THEN** "Kinetic folder" shows `Kinetic`, and instruction notes are read from `Kinetic/instructions/`

#### Scenario: Another folder
- **WHEN** the user sets "Kinetic folder" to `Config/Agent`
- **THEN** the next chat session reads its instruction notes from `Config/Agent/instructions/`, and the vault tools hide `Config/Agent` instead of `Kinetic`

#### Scenario: An invalid value
- **WHEN** the user sets "Kinetic folder" to `../outside`, `/`, `.obsidian` or `.trash/agent`
- **THEN** the field keeps the value, a line under it names the reason and says that `Kinetic` applies
- **AND** the log has one `plugin-settings` warning naming the value and the reason

#### Scenario: A stored value of the wrong type
- **GIVEN** the saved data holds `kineticFolder` as a number
- **WHEN** the plugin loads
- **THEN** "Kinetic folder" is `Kinetic`, and every other option keeps its saved value

### Requirement: The Kinetic folder section lists the instruction notes
Below the setting, the section SHALL list the instruction notes a new chat session would get, in their order, each as a link with its size and status: used, left out (over budget), unreadable or empty, then the budget used out of 24,000 characters, counted as for a session. A missing Kinetic folder or `instructions` folder SHALL show as one line, not as an error. One button "New instructions note", in the call-to-action style, SHALL create a note in the instructions folder and open it.

#### Scenario: Notes with their status
- **GIVEN** `AGENTS` holds 1,200 characters, `Kinetic/instructions/A` 30,000 and `Kinetic/instructions/B` only frontmatter
- **WHEN** the user opens the settings tab
- **THEN** the section lists `AGENTS` 1,200 used, `A` 30,000 left out (over budget), `B` empty
- **AND** a budget line shows the characters used out of 24,000, counting the intro line and `AGENTS` with its heading, so more than 1,200

#### Scenario: No folder yet
- **GIVEN** the vault has no folder `Kinetic`
- **WHEN** the user opens the settings tab
- **THEN** the section says that `Kinetic/instructions/` does not exist yet, and shows "New instructions note"

#### Scenario: New instructions note
- **GIVEN** `Kinetic/instructions/` does not exist
- **WHEN** the user clicks "New instructions note"
- **THEN** the folders are created, the note `Kinetic/instructions/Instructions.md` is created and opens in the editor
- **AND** the log has one `plugin-settings` info line naming the new note's path

#### Scenario: The name is taken
- **GIVEN** `Kinetic/instructions/Instructions.md` exists
- **WHEN** the user clicks "New instructions note"
- **THEN** a note with a new unique name, `Kinetic/instructions/Instructions 1.md`, is created and opens, and the existing note is unchanged
