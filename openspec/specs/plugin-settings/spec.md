# plugin-settings Specification

## Purpose

Stores the plugin's settings and other persisted data, applies defaults and validation, and keeps saved data intact across saves, restarts and upgrades.

## Requirements

### Requirement: Saving plugin options keeps saved conversations
When the user changes an option in the settings tab, the plugin SHALL save it without removing or changing the saved conversations.

#### Scenario: Change an option with conversations saved
- **GIVEN** at least one conversation is saved
- **WHEN** the user changes any option in the settings tab
- **THEN** every conversation is still saved unchanged
- **AND** after restarting Obsidian the conversations are still there

#### Scenario: Change an option while the chat view is closed
- **GIVEN** conversations are saved and no chat view is open
- **WHEN** the user changes an option and then restarts Obsidian
- **THEN** the conversations are still there when the chat view is opened

### Requirement: Saving conversations keeps plugin options
When the chat view saves conversations, the plugin SHALL keep all plugin options as they were last saved.

#### Scenario: Send a message after changing an option
- **GIVEN** the user changed an option in the settings tab
- **WHEN** a chat reply completes and the conversation is saved
- **THEN** the saved data contains the changed option

### Requirement: Overlapping saves are all kept
When a save starts while another save is still running, the plugin SHALL apply both, in the order they were started, so neither change is lost.

#### Scenario: Option change and conversation save at the same time
- **WHEN** a conversation save and a plugin option save are started before either has finished
- **THEN** the saved data contains both the new option value and the new conversation state

### Requirement: Plugin options start from their defaults
When the saved data is missing, empty or not an object, the plugin SHALL use the default of every plugin option, as each owning capability defines it.

#### Scenario: First start
- **GIVEN** the plugin has never saved data in this vault
- **WHEN** the plugin loads
- **THEN** every plugin option has its default value, for example `cliPathOverride` is off and `cliPath` is empty

#### Scenario: Unreadable data
- **GIVEN** the saved data is not an object, for example a plain string
- **WHEN** the plugin loads
- **THEN** every plugin option has its default value and the plugin loads normally

### Requirement: An invalid saved option falls back on its own
When the plugin loads, a saved plugin option whose value has the wrong type SHALL be replaced by its default, while every other option keeps its saved value. In a saved list option, each malformed entry SHALL be dropped and the valid entries kept.

#### Scenario: Wrong type for one option
- **GIVEN** the saved data has `cliPathOverride` set to the text `"yes"` and `cliPath` set to a valid file path
- **WHEN** the plugin loads
- **THEN** `cliPathOverride` is off and `cliPath` keeps the saved path

#### Scenario: One malformed entry in a list
- **GIVEN** a saved list option contains one entry that lacks a required field and two valid entries
- **WHEN** the plugin loads
- **THEN** the two valid entries are loaded and the malformed entry is not

### Requirement: Option changes are saved as they are made
Each change to a plugin option in the settings tab SHALL be saved right away, without a separate save step, and SHALL still be set after Obsidian restarts.

#### Scenario: Toggle an option and restart
- **WHEN** the user turns on "Use custom CLI path" in the settings tab and then restarts Obsidian
- **THEN** the option is still on, without the user having pressed any save button

#### Scenario: Type into a text option
- **WHEN** the user types a path into "Path to Copilot executable"
- **THEN** the saved data holds the typed path after each change

### Requirement: Saved data carries a settings version
The plugin SHALL store `settingsVersion` (a whole number; this plugin writes version 5) with every save. Saved data without `settingsVersion`, or with a value that is not a whole number of 0 or more, SHALL count as version 0.

#### Scenario: The next save adds the version
- **GIVEN** the saved data has no `settingsVersion` and holds no conversations
- **WHEN** the user changes an option in the settings tab
- **THEN** the saved data holds `settingsVersion` 5, the changed option, and every other option as before

#### Scenario: A new setting with a default keeps the version
- **GIVEN** the saved data has `settingsVersion` 5 and no "Allowed folders" setting
- **WHEN** the plugin loads and the user changes "Allowed folders"
- **THEN** the saved data holds `settingsVersion` 5 and the new setting, and every other option and conversation as before

### Requirement: Older saved data is migrated when it loads
When the plugin loads saved data of an older version, it SHALL migrate it step by step to the current version without writing the data file, except for step 4 → 5; the next save writes it. Step 0 → 1 SHALL only add the version. Step 1 → 2 SHALL move the chat default model from the chat data to the plugin options, keeping its value. Step 2 → 3 SHALL turn each saved reply into a timeline of its text, with the note an older version appended (cancelled, error, stopped unexpectedly) as a notice.

#### Scenario: Data from a version before settings versions
- **GIVEN** the saved data has no `settingsVersion` and holds `cliPathOverride` on, a custom action and two conversations
- **WHEN** the plugin loads
- **THEN** `cliPathOverride` is on, the custom action is listed and both conversations are there
- **AND** the data file holds the same options and action, and no conversation

#### Scenario: Data from a version before settings versions without conversations
- **GIVEN** the saved data has no `settingsVersion`, holds `cliPathOverride` on and no conversation
- **WHEN** the plugin loads
- **THEN** `cliPathOverride` is on
- **AND** the data file has not been written

#### Scenario: The chat default model is carried over
- **GIVEN** the saved data has `settingsVersion` 1 and its chat data holds the chat default model `gpt-x`
- **WHEN** the plugin loads and the user starts a new conversation
- **THEN** "Default chat model" shows `gpt-x` and the new conversation uses `gpt-x`
- **AND** after the next save the saved data holds `defaultChatModel` `gpt-x` among the plugin options and no longer in the chat data

#### Scenario: Version 1 data without a chat default model
- **GIVEN** the saved data has `settingsVersion` 1 and its chat data has no chat default model
- **WHEN** the plugin loads
- **THEN** "Default chat model" is `auto`, and every other option and conversation is as saved

#### Scenario: A cancelled reply from version 2
- **GIVEN** the saved data has `settingsVersion` 2 and a reply whose text ends with the note "_Cancelled_"
- **WHEN** the plugin loads and the user opens that conversation
- **THEN** the reply shows its text without the note, and a cancelled notice below it

### Requirement: Saved data the plugin does not know is kept
When the plugin saves, it SHALL keep every key in the saved data that it does not use, both at the top level and inside saved conversations, messages and actions. This way a plugin downgrade, or another tool that adds keys, loses nothing.

#### Scenario: Unknown top-level key
- **GIVEN** the saved data holds a key `futureOption` that this plugin version does not know
- **WHEN** the user changes an option in the settings tab
- **THEN** the saved data still holds `futureOption` with its value

#### Scenario: Unknown key in a conversation
- **GIVEN** a saved conversation holds a key this plugin version does not know
- **WHEN** a reply in that conversation completes and the conversation is saved
- **THEN** the saved conversation still holds that key with its value

### Requirement: Data from a newer plugin version is not overwritten
When the saved `settingsVersion` is higher than the version this plugin writes, the plugin SHALL:
- load every option it can read, and use the default for any it cannot
- not write the data file for the rest of the session; changes still apply until Obsidian restarts
- show a notice that the settings were saved by a newer version of the plugin and that changes will not be saved
- load and save the conversations as usual, since they are not part of the data file

#### Scenario: Load data from a newer version
- **GIVEN** the saved data holds `settingsVersion` 6 and `cliPathOverride` on, and one conversation is saved
- **WHEN** the plugin loads
- **THEN** `cliPathOverride` is on and the conversation is shown in the chat
- **AND** a notice says that the settings come from a newer version of the plugin and changes will not be saved

#### Scenario: Change an option after loading newer data
- **GIVEN** the plugin loaded saved data with `settingsVersion` 6
- **WHEN** the user changes an option in the settings tab and a chat reply completes
- **THEN** the option change applies in this session
- **AND** the data file is unchanged
- **AND** after a restart the reply is still there

### Requirement: Saved data that cannot be read is not overwritten
When the saved data cannot be read, for example because the data file is not valid JSON, the plugin SHALL load with the default of every option, SHALL NOT write the data file for the rest of the session, and SHALL show a notice that the settings could not be read and changes will not be saved. Conversations saved apart from the data file SHALL load and be saved as usual.

#### Scenario: Data file that is not valid JSON
- **GIVEN** the data file holds text that is not valid JSON, and two conversations are saved
- **WHEN** the plugin loads
- **THEN** the plugin loads with default options and the chat shows the current conversation
- **AND** a notice says the settings could not be read and changes will not be saved
- **AND** the data file is unchanged after the user changes an option

#### Scenario: Unreadable data file before the move
- **GIVEN** the data file holds text that is not valid JSON and the conversations were never moved out of it
- **WHEN** the plugin loads
- **THEN** the plugin loads with default options and the chat starts without saved conversations
- **AND** the data file is unchanged

### Requirement: An invalid saved chat option falls back on its own
When the plugin loads the saved chat data, a chat option of the wrong type SHALL be replaced by its default, while the other chat options keep their saved values. Chat data that is not an object SHALL load with default chat options. The conversations SHALL NOT be affected. The chat options are:
- automatic note context: on or off; default on

#### Scenario: Chat option with the wrong type
- **GIVEN** the saved chat data has automatic note context set to the text `"yes"`, and two conversations are saved
- **WHEN** the plugin loads
- **THEN** automatic note context is on and both conversations are loaded

#### Scenario: Chat data that is not an object
- **GIVEN** the saved chat data is the text `"broken"`, the plugin options are valid, and one conversation is saved
- **WHEN** the plugin loads and the user opens the chat
- **THEN** automatic note context is on and the chat shows the saved conversation
- **AND** the plugin options keep their saved values

### Requirement: All chat views share the saved conversations
All open chat views SHALL work on the same saved conversations and chat options, so a save from one chat view keeps every change made in another. Each chat view SHALL keep showing and continuing its own current conversation. The conversation that is current after a restart SHALL be the one most recently started in any chat view.

#### Scenario: New conversation in one view, reply in another
- **GIVEN** two chat views are open and show the same conversation
- **WHEN** the user starts a new conversation in the first view, and then a reply completes in the second view
- **THEN** the saved data holds the new conversation and the second view's reply
- **AND** the second view still shows its conversation, and its next message goes to that conversation

#### Scenario: Restart after using two views
- **GIVEN** two chat views are open and the user started a new conversation in the first view
- **WHEN** the user restarts Obsidian and opens the chat
- **THEN** the chat shows the conversation started in the first view, and the saved data still holds every other conversation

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

### Requirement: Buttons in the settings tab follow one style rule
In the settings tab, at most one button per section SHALL use the call-to-action style, and only for the button that applies changes. Buttons that delete or discard something SHALL use the warning style and SHALL ask for confirmation in a dialog whose confirm button also uses the warning style. Every other button SHALL use the default style.

#### Scenario: Button styles with the path override on
- **GIVEN** "Use custom CLI path" is on
- **WHEN** the user opens the settings tab
- **THEN** Reconnect is the only button in the call-to-action style
- **AND** each action's Delete button and "Restore default actions" use the warning style
- **AND** Browse, Retry, "Add action" and "Open log folder" use the default style

#### Scenario: Button styles with the path override off
- **GIVEN** "Use custom CLI path" is off
- **WHEN** the user opens the settings tab
- **THEN** Reconnect is shown and is the only button in the call-to-action style

### Requirement: Migration step 3 → 4 keeps the vault tools setting as the note-changes setting
When the plugin migrates saved data of version 3, the step to version 4 SHALL rename the vault tools setting to "Agents can change notes", keeping its value when it is on or off. Any other stored value SHALL be dropped, so the setting's default (off) applies. Like every step, it SHALL NOT write the data file; the next save writes it.

#### Scenario: Vault tools off in version 3
- **GIVEN** the saved data has `settingsVersion` 3, the vault tools setting off and no conversation
- **WHEN** the plugin loads
- **THEN** "Agents can change notes" is off, a new chat session can read notes, and the data file has not been written
- **AND** after the next save the saved data holds `settingsVersion` 5, the note-changes setting off and no vault tools setting, and every other option as before

#### Scenario: Vault tools on in version 3
- **GIVEN** the saved data has `settingsVersion` 3 and the vault tools setting on
- **WHEN** the plugin loads
- **THEN** "Agents can change notes" is on

#### Scenario: Version 3 data without a vault tools setting
- **GIVEN** the saved data has `settingsVersion` 3 and no vault tools setting, or one that is not on or off
- **WHEN** the plugin loads
- **THEN** "Agents can change notes" is off, and every other option and conversation is as saved

### Requirement: Migration step 4 → 5 moves the conversations out of the plugin data
On the first load of saved data of version 4 or lower that holds conversations, the plugin SHALL keep a copy of the data file as it was, save each conversation apart from the data file, read each back and compare it, and only then remove the conversations from the data file. The chat SHALL show the same conversations, with the same current one.

#### Scenario: Update with saved conversations
- **GIVEN** the saved data has `settingsVersion` 4, three conversations with replies that hold tool blocks, and the second is current
- **WHEN** the plugin loads after the update and the user opens the chat
- **THEN** the chat shows the second conversation with its replies and tool blocks as before
- **AND** the data file holds `settingsVersion` 5, every option as before and no conversation
- **AND** a copy of the data file as it was is kept beside it

#### Scenario: A conversation moved earlier and changed since
- **GIVEN** an earlier load moved a conversation and saved a newer reply in it, but the move did not finish, so the data file still holds the older copy
- **WHEN** the plugin loads again and the move finishes
- **THEN** the conversation shows the newer reply

#### Scenario: A malformed conversation is left out of the move
- **GIVEN** the saved data has `settingsVersion` 4 and three conversations, one of which has no messages list, and the current conversation is one of the valid ones
- **WHEN** the plugin loads after the update, the user opens the chat and a reply completes
- **THEN** the chat shows the current conversation with its messages, and the two valid conversations are saved apart from the data file
- **AND** the malformed conversation is not moved and not shown, and the copy of the data file kept beside it still holds it

### Requirement: A failed move keeps the conversations in the plugin data
When any step of the move fails, the plugin SHALL leave the data file as it was, show the conversations from it for this session, and try the move again on the next load. Options changed in this session SHALL be saved without removing the conversations from the data file.

#### Scenario: A conversation cannot be saved during the move
- **GIVEN** the saved data has `settingsVersion` 4 and two conversations, and saving the second one fails
- **WHEN** the plugin loads and the user opens the chat
- **THEN** both conversations are shown
- **AND** the data file still holds both conversations and `settingsVersion` 4
- **AND** after the user changes an option, the data file holds the new option and both conversations

#### Scenario: The next load finishes the move
- **GIVEN** an earlier load failed to move the conversations
- **WHEN** the plugin loads again and saving works
- **THEN** the conversations are moved and the data file no longer holds them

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
Below the setting, the section SHALL list the instruction notes in their order, each as a link with its size, its status for a new "Chat" session (used, left out (over budget), unreadable or empty) and its agents, then the budget lines. A missing Kinetic folder or `instructions` folder SHALL show as one line, not as an error. One button "New instructions note", in the call-to-action style, SHALL create a note in the instructions folder and open it.

#### Scenario: Notes with their status
- **GIVEN** `AGENTS` holds 1,200 characters, `Kinetic/instructions/A` 30,000 and `Kinetic/instructions/B` only frontmatter, none with `kinetic-agents`
- **WHEN** the user opens the settings tab
- **THEN** the section lists `AGENTS` 1,200 used, `A` 30,000 left out (over budget), `B` empty, each for all agents
- **AND** one budget line shows the characters used out of 24,000, counting the intro line and `AGENTS` with its heading, so more than 1,200, and names `A` as left out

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

### Requirement: The Kinetic folder section shows each set of instruction notes
Each listed note SHALL show its agents: "all agents", its names, "no session" for an empty list, or "invalid `kinetic-agents`"; an unknown name, and the property on `AGENTS`, SHALL show as a warning under it. The section SHALL show one budget line per set, counted as for a session: Chat first, then the valid agents in picker order, equal sets sharing a line; a line SHALL name its left-out notes. One sentence SHALL explain delegation (see the scenario).

#### Scenario: One line per set
- **GIVEN** valid agents `data-curator`, `data-linter` and `researcher`; `Data rules` for `data-curator` and `data-linter`; `House rules` for all agents
- **WHEN** the user opens the settings tab
- **THEN** `Data rules` shows its agents `data-curator, data-linter`
- **AND** the section shows one budget line for "Chat, Researcher" and one for "Data curator, Data linter"

#### Scenario: A warning under a note
- **GIVEN** `Data rules` with `kinetic-agents: [data-curator, data-curatr]` and no agent `data-curatr`
- **WHEN** the user opens the settings tab
- **THEN** a warning under `Data rules` names `data-curatr` as no valid agent

#### Scenario: An invalid value
- **GIVEN** `Data rules` with `kinetic-agents: 3`
- **WHEN** the user opens the settings tab
- **THEN** `Data rules` shows "invalid `kinetic-agents`" and counts in no budget line

#### Scenario: Delegation is explained
- **GIVEN** at least one instruction note
- **WHEN** the user opens the settings tab
- **THEN** the section says that an agent started by delegation gets only the notes that name it, not `AGENTS` or the notes for all agents, and that a note shared by several agents lists each of them
