## ADDED Requirements

### Requirement: The agent appends text at the end of a note or a section
While "Agents can change notes" is on, a chat agent SHALL be able to add text at the end of a Markdown note, or at the end of a section named by a heading link, without a card. A section SHALL include its subsections and end before the next heading of the same or a higher level; its trailing blank lines SHALL stay after the added text. The section SHALL be found in the note's text as it is when the write runs. The result SHALL name the note by its link.

#### Scenario: Append to the end of a note
- **GIVEN** `Wiki/test/log.md` ends with the line "- 2026-12-13 ingest A"
- **WHEN** the agent appends "- 2026-12-14 ingest B" to `[[Wiki/test/log]]`
- **THEN** no card opens, the note's last two lines are "- 2026-12-13 ingest A" and "- 2026-12-14 ingest B", nothing else changed, and the agent is told it appended 1 line to `[[Wiki/test/log]]`

#### Scenario: Append to a section with a subsection
- **GIVEN** `Wiki/test/meta/index.md` has "## Concepts" with two entries, a subsection "### Older" with one entry, a blank line, then "## Sources"
- **WHEN** the agent appends "- [[Wiki/test/pages/New]]" to `[[Wiki/test/meta/index#Concepts]]`
- **THEN** the new line comes right after the entry under "### Older", the blank line stays before "## Sources", and nothing else changed

#### Scenario: Two entries end alike
- **GIVEN** `Wiki/test/log.md` holds two entries that both end with the line "Status: done"
- **WHEN** the agent appends an entry to `[[Wiki/test/log]]`
- **THEN** the entry is written at the end of the note, without reading the note first

#### Scenario: The first of two headings with the same text
- **GIVEN** `Projects/Plan.md` has two headings "## Notes"
- **WHEN** the agent appends a line to `[[Projects/Plan#Notes]]`
- **THEN** the line ends the first "## Notes" section

#### Scenario: Headings in code blocks and frontmatter do not count
- **GIVEN** `Projects/Plan.md` has a frontmatter field and a fenced code block holding a line "# Notes", and one heading "## Notes" after them
- **WHEN** the agent appends a line to `[[Projects/Plan#Notes]]`
- **THEN** the line ends the section under the heading "## Notes"

#### Scenario: A heading the agent added a moment ago
- **GIVEN** the agent appended "## Today" to `Wiki/test/log.md`
- **WHEN** it appends a line to `[[Wiki/test/log#Today]]` right after, in the same step
- **THEN** the line is written under "## Today", although Obsidian has not yet re-read the note

### Requirement: Appended text starts and ends its own line
The appended text SHALL start on its own line: one line break SHALL be added before it when the note or section does not end with one. It SHALL end its own line when more of the note follows it or the note ended with a line break; a note without one SHALL stay without one. Before an underlined (setext) heading, one blank line SHALL follow it, so the heading stays a heading. Nothing else SHALL be added: the text, its blank lines included, SHALL be written as given, in the note's line endings.

#### Scenario: A note without a final line break
- **GIVEN** `Wiki/test/log.md` ends with "- A" and no line break
- **WHEN** the agent appends "- B"
- **THEN** the note ends with "- A", a line break and "- B", and no line break after "- B"

#### Scenario: A note that ends with a line break keeps it
- **GIVEN** `Wiki/test/log.md` ends with "- A" and a line break
- **WHEN** the agent appends "- B", without a final line break
- **THEN** the note ends with "- A", a line break, "- B" and a line break

#### Scenario: Blank lines the agent asks for
- **WHEN** the agent appends a text that starts with a blank line to the end of a note that ends with a line break
- **THEN** exactly one blank line separates the old last line from the new text

#### Scenario: A section followed by a heading
- **GIVEN** in `Projects/Plan.md` the line "- old" is directly followed by "## Next"
- **WHEN** the agent appends "- new", without a final line break, to `[[Projects/Plan#Goals]]`, the section that ends with "- old"
- **THEN** "- new" is on its own line between "- old" and "## Next"

#### Scenario: A section followed by an underlined heading
- **GIVEN** in `Projects/Plan.md` the heading "## Goals" has an empty section and is directly followed by the line "Next" and the line "----"
- **WHEN** the agent appends "- new" to `[[Projects/Plan#Goals]]`
- **THEN** "- new" is on its own line after "## Goals", one blank line separates it from "Next", and "Next" is still a heading of the note

#### Scenario: Windows line endings
- **GIVEN** a note whose lines end in carriage return and line feed
- **WHEN** the agent appends two lines written with plain line feeds
- **THEN** the note keeps carriage return and line feed on every line

### Requirement: An append that cannot be done is refused and writes nothing
An append SHALL be refused as a plugin refusal, writing nothing, when the section is not in the note's current text (listing the note's headings), the note does not exist (pointing to the create tool; an append never creates a note or a section), the link names a block (`#^id`), the text is empty, or the note would grow past the size the edit tool allows.

#### Scenario: A missing section
- **GIVEN** `Projects/Plan.md` has the headings "## Goals" and "## Risks"
- **WHEN** the agent appends to `[[Projects/Plan#Budget]]`
- **THEN** nothing is written, the block's row reads "refused: heading not found", and the message starts with "Not a user decision: the plugin refused this call because", names `[[Projects/Plan]]` and lists "## Goals" and "## Risks"

#### Scenario: A missing note
- **WHEN** the agent appends to `[[Wiki/test/New log]]`, and no note resolves from it
- **THEN** nothing is created, the block's row reads "refused: note missing", and the agent is told to use `vault_create_note` for a new note

#### Scenario: A block link
- **WHEN** the agent appends to `[[Projects/Plan#^abc123]]`
- **THEN** nothing is written, the block's row reads "refused: block link", and the agent is told to name a heading or the whole note

#### Scenario: Empty text
- **WHEN** the agent appends an empty text to `[[Projects/Plan]]`
- **THEN** nothing is written and the block's row reads "refused: nothing to append"

### Requirement: Several appends to one note in one step all apply
When the agent sends several appends to the same note in one step, each SHALL apply to the note's text as the writes before it left it, in the order the calls arrive, so that none is lost and each lands at the end of its note or section at that moment. Each applied append SHALL join the note's open review in the conversation.

#### Scenario: Two log entries in one step
- **GIVEN** "Agents can change notes" is on
- **WHEN** the agent appends two entries to `[[Wiki/test/log]]` in one step
- **THEN** both calls succeed, the note ends with both entries in the order the calls arrived, and the Changed notes block lists the note once

### Requirement: An append is checked and reviewed like an edit
An append SHALL be refused while "Agents can change notes" is off, then checked against the read scope, then the write scope and the selected agent's folders, as an edit is, before the note is read. An applied append SHALL join the conversation's review of the note: its added lines are marked in the editor, and Decline takes it back while keeping the user's own edits. A sub-agent's append SHALL do the same.

#### Scenario: Decline one of two appends
- **GIVEN** `Wiki/test/log.md` ends with a line break, and the agent appended an entry to `[[Wiki/test/log]]` in one reply and another in the next reply
- **WHEN** the user declines the first reply's changes in the note
- **THEN** the first entry is gone, the second stays, and no blank line is left where the first entry was

#### Scenario: The added lines are marked
- **GIVEN** `Wiki/test/log.md` is open in Live Preview
- **WHEN** the agent appends two lines to it
- **THEN** the two new lines have a bar in the gutter and no other line has one

#### Scenario: Note changes off
- **GIVEN** a conversation whose session has the write tools, and the user turned "Agents can change notes" off
- **WHEN** the agent appends to a note
- **THEN** the call is refused with "refused: note changes off" and nothing is written

#### Scenario: A sub-agent appends
- **GIVEN** the user allowed a sub-agent start, and "Agents can change notes" is on
- **WHEN** the sub-agent appends a line to `[[Wiki/test/log]]`
- **THEN** no card opens, the append's block shows inside the sub-agent's block, and the Changed notes block lists `log`

### Requirement: The append tool's description says when to use it
The description of `vault_append_note` SHALL say to use it for logs and lists that grow at the end, that a heading link names a section and no heading the end of the note, and that it does not create a note or a section. The description of `vault_edit_note` SHALL point to `vault_append_note` for adding text at the end of a note or a section.

#### Scenario: The descriptions
- **WHEN** a chat session with the write tools is created
- **THEN** the description of `vault_append_note` names logs and lists, a heading link for a section and the end of the note without one
- **AND** the description of `vault_edit_note` names `vault_append_note` for adding at the end

### Requirement: Appends are logged without note content
An applied append SHALL be logged from `vault-tools` at info with the tool, the path, whether it went to a section or the end of the note, the number of lines added and the note's size before and after. A refused append SHALL be logged at warn with the tool, the path and the reason. No log line SHALL contain note text, the appended text or the heading of the link.

#### Scenario: An applied append to a section
- **WHEN** the agent appends two lines to `[[Wiki/test/meta/index#Concepts]]` and they are written
- **THEN** the log has a `vault-tools` info line naming `vault_append_note`, `Wiki/test/meta/index.md`, "section", 2 lines and both sizes
- **AND** no log line holds "Concepts" or the appended text

#### Scenario: A refused append
- **WHEN** an append to `[[Projects/Plan#Budget]]` is refused because the section is missing
- **THEN** the log has a `vault-tools` warn line naming `vault_append_note`, `Projects/Plan.md` and "heading not found", and no line holds "Budget" or the headings of the note

## MODIFIED Requirements

### Requirement: The user turns note changes on and off
The "Vault tools" section SHALL offer "Agents can change notes" (on or off; default off); its description SHALL say that changes apply at once and are reviewed in the Changed notes block. Every new chat session SHALL get the vault read tools, and only while the setting is on also the tools that create, edit and append to notes. While it is off, a write call in an open session SHALL be refused, telling the agent that changing notes is turned off. The change SHALL apply without a restart.

#### Scenario: Off by default
- **GIVEN** the plugin was just installed
- **WHEN** the user opens the "Vault tools" section
- **THEN** "Agents can change notes" is off

#### Scenario: The setting's description
- **WHEN** the user opens the "Vault tools" section
- **THEN** the description of "Agents can change notes" says that changes apply at once and that they are reviewed in the Changed notes block above the chat input
- **AND** it does not say that each change waits for the user's approval

#### Scenario: Turned off
- **GIVEN** "Agents can change notes" is off
- **WHEN** the user starts a new conversation and asks the agent about a note
- **THEN** the session offers the vault tools that read a note, list a folder and search notes, and the Notes Explorer sub-agent, but no vault tool that creates, edits or appends to a note
- **AND** the agent reads the note without a card

#### Scenario: Turned on
- **GIVEN** "Agents can change notes" is on
- **WHEN** the user starts a new conversation
- **THEN** the session offers the three vault read tools and the vault tools that create, edit and append to a note

#### Scenario: Turned off during a conversation
- **GIVEN** a conversation whose session has the vault write tools
- **WHEN** the user turns "Agents can change notes" off and the agent then edits a note in that conversation
- **THEN** no card opens, the call is refused, the block's row reads "refused: note changes off", and the agent is told that changing notes is turned off in the plugin settings
- **AND** a read of a note in the same conversation still returns the note's text

### Requirement: The write tools describe note text as Obsidian Flavored Markdown
The tool definitions of `vault_create_note`, `vault_edit_note` and `vault_append_note` SHALL say that the note text is Obsidian Flavored Markdown. The `content` parameter descriptions of the create and append tools and the `new_text` parameter description of the edit tool SHALL say the same and SHALL say that the text is not wrapped in a code fence, so every caller of the write tools, including sub-agents, sees the note format.

#### Scenario: The write tool definitions
- **WHEN** the vault tools are offered to a chat session
- **THEN** the descriptions of `vault_create_note`, `vault_edit_note` and `vault_append_note` say Obsidian Flavored Markdown
- **AND** the `content` descriptions of `vault_create_note` and `vault_append_note` and the `new_text` description of `vault_edit_note` say Obsidian Flavored Markdown and not in a code fence

### Requirement: The write texts say that changes apply at once
The descriptions of `vault_create_note`, `vault_edit_note` and `vault_append_note`, and the chat's system message while "Agents can change notes" is on, SHALL NOT say that the user approves each change. The system message SHALL say that the user reviews the changes afterwards and may decline them. The edit tool's description SHALL still say that its passage must be copied from the note's current text and occur exactly once, and to call it once per change.

#### Scenario: The tool descriptions
- **WHEN** a chat session with the write tools is created
- **THEN** no write tool's description says that the user approves or must approve the change
- **AND** the edit tool's description says to call it once per change

#### Scenario: The system message
- **GIVEN** "Agents can change notes" is on
- **WHEN** a new conversation starts
- **THEN** its system message does not say that the user approves each change, and says that the user reviews the changes and may decline them

### Requirement: The user limits note changes to writable folders
The "Vault tools" section SHALL offer "Writable folders": folders, one per line (default empty: same as "Allowed folders"), each with all below it. It SHALL narrow only where write tools create, edit and append to notes, never reads. An entry "Allowed folders" would ignore, or one outside the allowed folders, SHALL be ignored and listed with the reason. If every entry is ignored, nothing SHALL be writable. A change SHALL apply from the next tool call.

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
A create, edit or append on a note inside the allowed folders but outside the writable folders SHALL be refused before anything is written, as a plugin refusal whose block row reads "refused: writable". The message SHALL name the note by its link, say that it stays readable, list the writable folders, and tell the agent not to write elsewhere instead but to ask the user. For a create from a link without a folder, it SHALL also say where such notes go and suggest a link inside a writable folder.

#### Scenario: An edit of a raw source
- **GIVEN** "Allowed folders" holds `Wiki/test` and "Writable folders" holds `Wiki/test/pages` and `Wiki/test/meta`
- **WHEN** the agent edits `Wiki/test/raw/Source.md`
- **THEN** no card opens and nothing is written
- **AND** the message starts with "Not a user decision: the plugin refused this call because", names `[[Wiki/test/raw/Source]]`, says the agent may still read it, and lists `Wiki/test/pages` and `Wiki/test/meta`
- **AND** it tells the agent not to create or change another note instead, but to tell the user and ask where the change should go
- **AND** it does not contain `.md`, and the block's row reads "refused: writable"

#### Scenario: An append to a raw source
- **GIVEN** "Allowed folders" holds `Wiki/test` and "Writable folders" holds `Wiki/test/pages` and `Wiki/test/meta`
- **WHEN** the agent appends a line to `[[Wiki/test/raw/Source]]`
- **THEN** nothing is written, the block's row reads "refused: writable", and the message lists `Wiki/test/pages` and `Wiki/test/meta` and tells the agent to ask the user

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
When a create, edit or append is refused because the note is outside "Allowed folders" or in the Kinetic folder, the message SHALL also tell the agent not to write elsewhere instead but to ask the user. A read refused for the same reasons SHALL keep its message unchanged.

#### Scenario: An edit outside the allowed folders
- **GIVEN** "Allowed folders" holds `Wiki` and "Agents can change notes" is on
- **WHEN** the agent edits `Archive/Plan.md`
- **THEN** the call is refused with "refused: allowed" and nothing is written
- **AND** the message tells the agent not to create or change another note instead, but to tell the user and ask where the change should go

#### Scenario: A create in the Kinetic folder
- **GIVEN** "Kinetic folder" is `Kinetic`, "Allowed folders" does not open it, and "Agents can change notes" is on
- **WHEN** the agent creates `Kinetic/agents/Helper.md`
- **THEN** the call is refused with "refused: kinetic folder", nothing is written, and the message tells the agent not to write elsewhere instead but to ask the user

#### Scenario: An append outside the allowed folders
- **GIVEN** "Allowed folders" holds `Wiki` and "Agents can change notes" is on
- **WHEN** the agent appends to `[[Archive/Log]]`
- **THEN** the call is refused with "refused: allowed", nothing is written, and the message tells the agent to ask the user where the change should go

#### Scenario: A read outside the allowed folders is unchanged
- **GIVEN** "Allowed folders" holds `Wiki`
- **WHEN** the agent reads `Archive/Plan.md`
- **THEN** the call is refused with "refused: allowed" and the message does not tell the agent to ask the user

