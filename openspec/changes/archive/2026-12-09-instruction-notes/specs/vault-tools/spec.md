## MODIFIED Requirements

### Requirement: The user limits vault tools to allowed folders
The "Vault tools" section SHALL offer "Allowed folders": vault folders, one per line (default empty: all but the config folder, `.trash` and the Kinetic folder). A folder SHALL count with all below it. An entry that is absolute, contains `..`, or names the config folder or `.trash` SHALL be ignored and listed with the reason. A Kinetic-folder entry SHALL open that part, not narrow the rest. If every entry is ignored, the scope SHALL be empty. A change SHALL apply from the next tool call on.

#### Scenario: One allowed folder
- **GIVEN** "Allowed folders" holds `Projects`
- **WHEN** the agent reads `Projects/Plan.md` and `Projects/2026/Q4.md`
- **THEN** both reads succeed

#### Scenario: Only ignored entries
- **GIVEN** "Allowed folders" holds only `../outside`
- **WHEN** the user looks at the section, and the agent reads any note
- **THEN** the section lists `../outside` as ignored, a warning under the field says that no folder is available to vault tools, and the read fails because no note is in the scope

#### Scenario: The default leaves out the Kinetic folder
- **GIVEN** "Allowed folders" is empty and "Kinetic folder" is `Kinetic`
- **WHEN** the agent reads `Projects/Plan.md` and `Kinetic/instructions/House rules.md`
- **THEN** the first read succeeds and the second is refused

### Requirement: Vault tool calls are logged without note content
Each read, list and search SHALL be logged from `vault-tools` at debug with the tool, the path or the query's length, the number of results and the duration. A note link SHALL be logged at debug with the note it resolved to, never with its heading or display text. A refused path or link SHALL be logged at warn (Kinetic folder: debug) with the tool, the path or link and the rule. A failure inside a tool SHALL be logged at error. No log line SHALL contain note text or the text of a search query.

#### Scenario: A search at debug
- **GIVEN** "Log level" is debug
- **WHEN** the agent searches for "salary review"
- **THEN** the log has a `vault-tools` line with the query's length (13), the number of results and the duration, and the words "salary review" appear in no log line

#### Scenario: A refused path at warn
- **WHEN** the agent reads `.obsidian/app.json`
- **THEN** the log has a `vault-tools` warn line naming the tool, the path and the config-folder rule

#### Scenario: A path in the Kinetic folder at debug
- **GIVEN** "Log level" is debug and "Allowed folders" is empty
- **WHEN** the agent reads `Kinetic/instructions/House rules.md`
- **THEN** the log has a `vault-tools` debug line naming the tool, the path and the Kinetic-folder rule, and no warn line for it

#### Scenario: A link at debug
- **GIVEN** "Log level" is debug
- **WHEN** the agent reads `[[Plan#Salary review]]`, which resolves to `Projects/Plan.md`
- **THEN** the log has a `vault-tools` debug line naming the tool, the link's note part and `Projects/Plan.md`, and the words "Salary review" appear in no log line

## ADDED Requirements

### Requirement: The Kinetic folder is hidden from the vault tools unless Allowed folders opens it
Every vault tool SHALL refuse a path in the Kinetic folder, and folder listings and search results SHALL leave the folder and its notes out, also with empty "Allowed folders". An "Allowed folders" entry that is the Kinetic folder or a folder inside it SHALL open that part, in addition to the rest. The refusal SHALL tell the agent that the folder holds the user's agent configuration and that the user can open it in "Allowed folders". The root `AGENTS` note SHALL stay an ordinary note.

#### Scenario: Read, create and edit are refused
- **GIVEN** "Allowed folders" is empty, "Kinetic folder" is `Kinetic` and "Agents can change notes" is on
- **WHEN** the agent reads, edits or creates a note in `Kinetic/instructions/`
- **THEN** each call is refused, the message starts with "Not a user decision: the plugin refused this call because", names the folder as the user's agent configuration and says the user can open it in "Allowed folders"
- **AND** the block's row reads "refused: kinetic folder"

#### Scenario: Listings leave it out
- **GIVEN** "Allowed folders" is empty and the vault root holds the folders `Kinetic` and `Projects`
- **WHEN** the agent lists the vault root
- **THEN** the list holds `Projects/` and not `Kinetic/`

#### Scenario: A listing inside it is refused
- **GIVEN** "Allowed folders" is empty
- **WHEN** the agent lists `Kinetic`
- **THEN** the call is refused by the Kinetic-folder rule

#### Scenario: Search leaves it out
- **GIVEN** "Allowed folders" is empty, and `Projects/Plan.md` and `Kinetic/instructions/Schema.md` both contain "wiki schema"
- **WHEN** the agent searches for "wiki schema"
- **THEN** it gets `[[Projects/Plan]]` only

#### Scenario: Allowed folders opens part of it
- **GIVEN** "Allowed folders" holds only `Kinetic/instructions`
- **WHEN** the agent reads `Projects/Plan.md`, `Kinetic/instructions/House rules.md` and `Kinetic/agents/Writer.md`
- **THEN** the first two reads succeed and the third is refused, as outside the allowed folders

#### Scenario: The other entries still narrow the rest
- **GIVEN** "Allowed folders" holds `Projects` and `Kinetic/instructions`
- **WHEN** the agent reads `Kinetic/instructions/House rules.md` and `Archive/Old.md`
- **THEN** the first read succeeds and the second is refused, as outside the allowed folders

#### Scenario: The section names an entry that opens part of it
- **GIVEN** "Allowed folders" holds `Projects` and `Kinetic/instructions`
- **WHEN** the user looks at the "Vault tools" section
- **THEN** a line under the field names `Kinetic/instructions` as opening part of the Kinetic folder and says the rest of the vault is unchanged, and no warning shows

#### Scenario: The note picker hides it and the chip marks it unreadable
- **GIVEN** "Allowed folders" is empty
- **WHEN** the user types `[[House` in the chat input, or opens `Kinetic/instructions/House rules.md` in the editor
- **THEN** the picker offers no note in `Kinetic/`, and the open note's context chip treats it as a note the agent cannot read, as for a note outside the allowed folders: sent inline when small, left out when too large

#### Scenario: Another Kinetic folder
- **GIVEN** "Kinetic folder" is `Config/Agent`
- **WHEN** the agent reads `Kinetic/Notes.md` and `Config/Agent/instructions/Rules.md`
- **THEN** the first read succeeds and the second is refused

#### Scenario: The root AGENTS note
- **GIVEN** "Allowed folders" is empty
- **WHEN** the agent reads `AGENTS.md`
- **THEN** the read succeeds
