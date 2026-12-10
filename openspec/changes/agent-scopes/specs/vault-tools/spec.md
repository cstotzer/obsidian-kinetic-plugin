## ADDED Requirements

### Requirement: A read or write outside the selected agent's folders is refused and names them
While a note agent with Kinetic folder fields is selected, a vault tool call outside its read folders, or a write outside its write folders, SHALL be refused after the global checks and write nothing. A search SHALL leave such notes out; a listing SHALL show only the way to its folders. The refusal SHALL name the agent and its folders and say the user can change them in the agent note; a write refusal SHALL end by telling the agent not to write elsewhere but to ask the user.

#### Scenario: A read outside the agent's read folders
- **GIVEN** `wiki-curator` with `kinetic-read: [Wiki/test]` is selected and "Allowed folders" is empty
- **WHEN** the agent reads `Projects/Plan.md`
- **THEN** the call is refused with "refused: agent read", and the agent is told that `Projects/Plan.md` is outside the folders `wiki-curator` reads, `Wiki/test`, and that the user can change them in the agent note

#### Scenario: A write outside the agent's write folders
- **GIVEN** "Agents can change notes" is on and `wiki-curator` with `kinetic-read: [Wiki/test]` and `kinetic-write: [Wiki/test/pages]` is selected
- **WHEN** the agent edits `Wiki/test/raw/Source.md`
- **THEN** the call is refused with "refused: agent write", the note is unchanged, the Changed notes block does not list it
- **AND** the agent is told the note is outside the folders `wiki-curator` changes, `Wiki/test/pages`, that it can still read it, and not to create or change another note instead but to tell the user and ask where it should go

#### Scenario: A create outside the agent's write folders
- **GIVEN** the same agent is selected
- **WHEN** the agent creates `[[Wiki/test/raw/New]]`
- **THEN** the call is refused with "refused: agent write" and no note is created anywhere

#### Scenario: The global checks come first
- **GIVEN** "Allowed folders" holds `Wiki` and `wiki-curator` with `kinetic-read: [Wiki/test]` is selected
- **WHEN** the agent reads `Projects/Plan.md`
- **THEN** the call is refused with "refused: allowed", as for "Chat"

#### Scenario: Search and listings stay inside the agent's folders
- **GIVEN** `wiki-curator` with `kinetic-read: [Wiki/test]` is selected and the vault has notes in `Wiki/test`, `Wiki/other` and `Projects`
- **WHEN** the agent searches the whole vault and lists the vault root and `Wiki`
- **THEN** the search returns only notes in `Wiki/test`, the root listing shows only `Wiki`, and the `Wiki` listing shows only `test`

#### Scenario: Every read entry ignored
- **GIVEN** "Allowed folders" holds `Projects` and the selected agent's `kinetic-read` holds only `Wiki`
- **WHEN** the agent reads `Projects/Plan.md`
- **THEN** the call is refused with "refused: agent read", and the agent is told that every folder of `kinetic-read` is ignored, so it can read no note

#### Scenario: The refusal is logged without note text
- **GIVEN** "Log level" is warn
- **WHEN** a write of the selected agent is refused for its folders
- **THEN** the log has one `vault-tools` warning with the rule, the tool, the path and the agent's name, and no note text

#### Scenario: "Chat" is not narrowed
- **GIVEN** "Chat" is selected and an agent note with `kinetic-read: [Wiki/test]` exists
- **WHEN** the agent reads `Projects/Plan.md`
- **THEN** the read succeeds

## MODIFIED Requirements

### Requirement: Sub-agents use the vault tools like the agent that started them
A sub-agent that a chat agent starts SHALL get the same vault tools, with the same scope, the same writable folders, the same selected agent's folders and the same setting. Its reads, and its writes while "Agents can change notes" is on, SHALL run without a card and show as tool blocks inside the sub-agent's block. Its applied writes SHALL join the open reviews of the conversation that started it.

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

#### Scenario: A sub-agent of a selected agent
- **GIVEN** "Agents can change notes" is on, the global folders are empty, `wiki-curator` with `tools: [read, edit, agent]`, `kinetic-read: [Wiki/test]` and `kinetic-write: [Wiki/test/pages]` is selected, and it started a note agent with the write tools by delegation
- **WHEN** the delegated agent edits `Wiki/test/raw/Source.md`
- **THEN** the call is refused with "refused: agent write" and names `wiki-curator`'s write folders
