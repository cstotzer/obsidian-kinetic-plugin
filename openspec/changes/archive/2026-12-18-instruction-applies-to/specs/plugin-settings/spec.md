## MODIFIED Requirements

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

## ADDED Requirements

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
