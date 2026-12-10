## ADDED Requirements

### Requirement: The user limits note changes to writable folders
The "Vault tools" section SHALL offer "Writable folders": folders, one per line (default empty: same as "Allowed folders"), each with all below it. It SHALL narrow only where write tools create and edit notes, never reads. An entry "Allowed folders" would ignore, or one outside the allowed folders, SHALL be ignored and listed with the reason. If every entry is ignored, nothing SHALL be writable. A change SHALL apply from the next tool call.

#### Scenario: Empty keeps today's behaviour
- **GIVEN** "Allowed folders" holds `Projects`, "Writable folders" is empty and "Agents can change notes" is on
- **WHEN** the agent edits `Projects/Plan.md`
- **THEN** the edit applies, as it did before the setting existed

#### Scenario: Pages writable, raw sources read-only
- **GIVEN** "Allowed folders" holds `Wiki/test`, "Writable folders" holds `Wiki/test/pages` and "Agents can change notes" is on
- **WHEN** the agent reads `Wiki/test/raw/Source.md`, creates `[[Wiki/test/pages/Topic]]` and edits `Wiki/test/raw/Source.md`
- **THEN** the read succeeds, the create applies and joins the Changed notes block, and the edit is refused and `Wiki/test/raw/Source.md` is unchanged

#### Scenario: Several wikis
- **GIVEN** "Writable folders" holds `Wiki/data-platform/pages`, `Wiki/data-platform/meta`, `Wiki/ai-dev/pages` and `Wiki/ai-dev/meta`, and "Allowed folders" is empty
- **WHEN** the agent edits a note in `Wiki/ai-dev/meta` and one in `Wiki/ai-dev/raw`
- **THEN** the first edit applies and the second is refused

#### Scenario: An entry outside the allowed folders
- **GIVEN** "Allowed folders" holds `Wiki` and "Writable folders" holds `Wiki/test/pages` and `Archive`
- **WHEN** the user looks at the "Vault tools" section, and the agent creates a note in `Archive`
- **THEN** a line under "Writable folders" lists `Archive` as ignored, outside the allowed folders, and the create is refused, while a create in `Wiki/test/pages` applies

#### Scenario: Entries checked like allowed entries
- **GIVEN** "Writable folders" holds `../outside`, `.obsidian` and `.trash/old`
- **WHEN** the user looks at the "Vault tools" section
- **THEN** the line under "Writable folders" lists each as ignored with the reason "outside the vault", "config folder" and ".trash"

#### Scenario: Every entry ignored
- **GIVEN** "Allowed folders" holds `Wiki`, "Writable folders" holds only `Archive`, and "Agents can change notes" is on
- **WHEN** the user looks at the section, and the agent edits `Wiki/test/pages/Topic.md`
- **THEN** a warning under "Writable folders" says that no folder is writable, the edit is refused, and a read of the same note still succeeds

#### Scenario: The notes follow both fields while typing
- **GIVEN** "Writable folders" holds `Archive`, and "Allowed folders" holds `Wiki`
- **WHEN** the user adds the line `Archive` to "Allowed folders", without leaving the field
- **THEN** the line under "Writable folders" no longer lists `Archive` as ignored, and the warning goes

#### Scenario: The Kinetic folder only where Allowed folders opens it
- **GIVEN** "Kinetic folder" is `Kinetic`, "Allowed folders" holds `Projects` and `Kinetic/instructions`, and "Writable folders" holds `Kinetic/instructions` and `Kinetic/agents`
- **WHEN** the agent edits `Kinetic/instructions/House rules.md` and `Kinetic/agents/Writer.md`
- **THEN** the first edit applies, the second is refused as outside the folders the user allows, and the section lists `Kinetic/agents` as ignored, outside the allowed folders

#### Scenario: Note changes off
- **GIVEN** "Writable folders" holds `Wiki/test/pages` and "Agents can change notes" is off
- **WHEN** the agent edits a note in `Wiki/test/pages` in an open conversation
- **THEN** the call is refused with "refused: note changes off", as without "Writable folders"

#### Scenario: A change applies from the next call
- **GIVEN** a conversation is open and "Writable folders" is empty
- **WHEN** the user sets "Writable folders" to `Wiki/test/pages`, leaves the field, and the agent then edits `Wiki/test/raw/Source.md` in that conversation
- **THEN** the edit is refused

### Requirement: A write outside the writable folders is refused and names them
A create or edit on a note inside the allowed folders but outside the writable folders SHALL be refused before anything is written, as a plugin refusal whose block row reads "refused: writable". The message SHALL name the note by its link, say that it stays readable, list the writable folders, and tell the agent not to write elsewhere instead but to ask the user. For a create from a link without a folder, it SHALL also say where such notes go and suggest a link inside a writable folder.

#### Scenario: An edit of a raw source
- **GIVEN** "Allowed folders" holds `Wiki/test` and "Writable folders" holds `Wiki/test/pages` and `Wiki/test/meta`
- **WHEN** the agent edits `Wiki/test/raw/Source.md`
- **THEN** no card opens and nothing is written
- **AND** the message starts with "Not a user decision: the plugin refused this call because", names `[[Wiki/test/raw/Source]]`, says the agent may still read it, and lists `Wiki/test/pages` and `Wiki/test/meta`
- **AND** it tells the agent not to create or change another note instead, but to tell the user and ask where the change should go
- **AND** it does not contain `.md`, and the block's row reads "refused: writable"

#### Scenario: A create from a link without a folder
- **GIVEN** "Allowed folders" is empty, "Writable folders" holds `Wiki/test/pages`, and "Default location for new notes" is the vault root
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** nothing is written, and the agent is told that `[[Ideas]]` is outside the folders it may change, that new notes without a folder go to the vault root, and to give a link with a folder inside them, such as `[[Wiki/test/pages/Ideas]]`
- **AND** it is told that if the user named a folder for the note, it must not put the note in another folder, but tell the user and ask where it should go

#### Scenario: Nothing is writable
- **GIVEN** "Allowed folders" holds `Wiki` and every entry in "Writable folders" is ignored
- **WHEN** the agent creates `[[Wiki/test/pages/Topic]]`
- **THEN** the call is refused with "refused: writable", and the agent is told that no folder is writable because every entry in "Writable folders" is ignored
- **AND** it is told not to create or change another note instead, but to tell the user and ask where it should go

#### Scenario: The read scope still decides first
- **GIVEN** "Allowed folders" holds `Wiki` and "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent edits `Projects/Plan.md`
- **THEN** the call is refused with "refused: allowed", as outside the folders the user allows

### Requirement: A write refused for its folder tells the agent to ask the user
When a create or edit is refused because the note is outside "Allowed folders" or in the Kinetic folder, the message SHALL also tell the agent not to write elsewhere instead but to ask the user. A read refused for the same reasons SHALL keep its message unchanged.

#### Scenario: An edit outside the allowed folders
- **GIVEN** "Allowed folders" holds `Wiki` and "Agents can change notes" is on
- **WHEN** the agent edits `Archive/Plan.md`
- **THEN** the call is refused with "refused: allowed" and nothing is written
- **AND** the message tells the agent not to create or change another note instead, but to tell the user and ask where the change should go

#### Scenario: A create in the Kinetic folder
- **GIVEN** "Kinetic folder" is `Kinetic`, "Allowed folders" does not open it, and "Agents can change notes" is on
- **WHEN** the agent creates `Kinetic/agents/Helper.md`
- **THEN** the call is refused with "refused: kinetic folder", nothing is written, and the message tells the agent not to write elsewhere instead but to ask the user

#### Scenario: A read outside the allowed folders is unchanged
- **GIVEN** "Allowed folders" holds `Wiki`
- **WHEN** the agent reads `Archive/Plan.md`
- **THEN** the call is refused with "refused: allowed" and the message does not tell the agent to ask the user

## MODIFIED Requirements

### Requirement: Sub-agents use the vault tools like the agent that started them
A sub-agent that a chat agent starts SHALL get the same vault tools, with the same scope, the same writable folders and the same setting. Its reads, and its writes while "Agents can change notes" is on, SHALL run without a card and show as tool blocks inside the sub-agent's block. Its applied writes SHALL join the open reviews of the conversation that started it.

#### Scenario: A sub-agent reads a note
- **GIVEN** the user allowed a sub-agent start
- **WHEN** the sub-agent reads `Projects/Plan.md`
- **THEN** it gets the note's text without a card, and the read's block shows inside the sub-agent's block

#### Scenario: A sub-agent edits a note
- **GIVEN** the user allowed a sub-agent start, and "Agents can change notes" is on
- **WHEN** the sub-agent edits `Projects/Plan.md`
- **THEN** no card opens, the edit's block shows inside the sub-agent's block, and the Changed notes block lists `Plan`

#### Scenario: A sub-agent writes outside the writable folders
- **GIVEN** "Agents can change notes" is on, "Writable folders" holds `Wiki/test/pages`, and a note agent with the write tools was started by delegation
- **WHEN** the note agent edits `Wiki/test/raw/Source.md`
- **THEN** the call is refused with "refused: writable", the note is unchanged, and the Changed notes block does not list it

### Requirement: Vault writes are logged without note content
An applied write SHALL be logged from `vault-tools` at info with the tool, the path, the note's size before and after and, for a created note, the rule that placed it. A refused write SHALL be logged at warn with the tool, the path or link and the reason, also when an edit's passage is missing from the note's current text or occurs several times, or the note is outside the writable folders. A failed write SHALL be logged at error. No log line SHALL contain note text, the passage or the new text.

#### Scenario: An applied edit
- **WHEN** the agent edits `Projects/Plan.md` and it is written
- **THEN** the log has a `vault-tools` info line naming `vault_edit_note`, `Projects/Plan.md` and both sizes, and no text of the note

#### Scenario: A note that changed
- **WHEN** an edit is refused because the note changed and its passage is no longer in the note's current text
- **THEN** the log has a `vault-tools` warn line naming the tool, the path and that the old text was not found, and no text of the passage

#### Scenario: A write call at debug
- **GIVEN** "Log level" is debug
- **WHEN** the agent creates a note
- **THEN** no log line, from any source, holds the note's text

#### Scenario: A note created from a link without a folder
- **GIVEN** "Default location for new notes" is the folder `Inbox`
- **WHEN** the agent creates `[[Ideas]]` and it is written
- **THEN** the log has a `vault-tools` info line naming `vault_create_note`, `Inbox/Ideas.md`, its size and that the location for new notes placed it

#### Scenario: A write outside the writable folders
- **GIVEN** "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent edits `Wiki/test/raw/Source.md`, replacing "Status: draft"
- **THEN** the log has a `vault-tools` warn line naming the writable rule, `vault_edit_note` and `Wiki/test/raw/Source.md`, and no log line holds "Status: draft" or the new text

### Requirement: Decline does not depend on the scope or the note-changes setting
A decline SHALL NOT depend on "Allowed folders", "Writable folders" or "Agents can change notes". It only reverts the agent's own writes.

#### Scenario: The folder is no longer allowed
- **GIVEN** the agent edited `Projects/Plan.md`, and the user then set "Allowed folders" to `Journal` and turned "Agents can change notes" off
- **WHEN** the user declines the review of `Projects/Plan.md`
- **THEN** the agent's change is reverted

#### Scenario: The folder is no longer writable
- **GIVEN** the agent edited `Wiki/test/pages/Topic.md`, and the user then set "Writable folders" to `Wiki/test/meta`
- **WHEN** the user declines the review of `Wiki/test/pages/Topic.md`
- **THEN** the agent's change is reverted
