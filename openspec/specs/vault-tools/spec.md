# vault-tools Specification

## Purpose

Gives Copilot agents in the chat scoped tools to read, search and change the vault's Markdown notes, so that every vault access goes through the plugin, stays inside the folders the user allows, and every change is either approved before it runs or listed for review after it is written (ADR 0037).

## Requirements

### Requirement: Chat agents read notes inside the scope without asking
A chat agent SHALL be able to read the text of a Markdown note inside the scope, either the whole note or a range of its lines, without an approval card, shown as a tool block that names the note. The result SHALL name the note by its link from the vault root (`[[Folder/Note]]`), not by its vault path. When a note is too long for one call, the agent SHALL get the first part and be told the total number of lines and from which line to read on.

#### Scenario: Read a note
- **GIVEN** the vault has the note `Projects/Plan.md`
- **WHEN** the agent reads `Projects/Plan.md`
- **THEN** it gets the note's text, no card opens, and the reply shows a tool block naming `Projects/Plan.md`
- **AND** the result names the note as `[[Projects/Plan]]` and does not contain `Projects/Plan.md`

#### Scenario: Read a note by its link
- **GIVEN** the vault has the note `Projects/Plan.md` and no other note named "Plan"
- **WHEN** the agent reads `[[Plan]]`
- **THEN** it gets the text of `Projects/Plan.md`, no card opens, and the result names the note as `[[Projects/Plan]]`

#### Scenario: Read a range of lines
- **WHEN** the agent reads lines 10 to 20 of a note with 300 lines
- **THEN** it gets those 11 lines and is told the note has 300 lines

#### Scenario: A very long note
- **WHEN** the agent reads a note longer than one call returns
- **THEN** it gets the first part, cut at the end of a line, and is told from which line to read on

### Requirement: Chat agents list a folder inside the scope
A chat agent SHALL be able to list a folder inside the scope, or the vault root. The list SHALL hold the folder's subfolders and Markdown notes, not its other files, and SHALL NOT include the config folder or `.trash`. Each subfolder SHALL be named by its vault path ending in `/`; each note SHALL be named by its link from the vault root (`[[Folder/Note]]`), not by its vault path. A very long list SHALL be cut and say how many entries were left out. A list SHALL run without an approval card.

#### Scenario: List the vault root
- **GIVEN** no allowed folders are set
- **WHEN** the agent lists the vault root
- **THEN** it gets the root's folders and Markdown notes, without the config folder, `.trash` and non-Markdown files

#### Scenario: Notes are listed with their links
- **GIVEN** the folder `Projects` holds the note `Projects/Plan.md` and the folder `Projects/Work`
- **WHEN** the agent lists `Projects`
- **THEN** the list names `Projects/Work/` and `[[Projects/Plan]]`, and does not contain `Projects/Plan.md`

#### Scenario: Allowed folders deeper in the tree
- **GIVEN** "Allowed folders" holds only `Projects/Work`
- **WHEN** the agent lists the vault root, then `Projects`
- **THEN** the root shows only `Projects/`, and `Projects` shows only `Work/`, without the notes beside them

### Requirement: Chat agents search notes inside the scope
A chat agent SHALL be able to search the Markdown notes inside the scope by text, by tag, or both, optionally inside one folder. A text search SHALL match the note's path and its content, with path matches first, except when it runs by meaning through Latent. A tag search SHALL match the tag and its nested tags. A search SHALL run without an approval card.

#### Scenario: Search by text
- **GIVEN** Latent is not installed, and `Projects/Plan.md` and `Notes/Review.md` contain "quarterly review"
- **WHEN** the agent searches for "quarterly review"
- **THEN** it gets both notes, as `[[Projects/Plan]]` and `[[Notes/Review]]`

#### Scenario: Search by tag
- **GIVEN** one note has the tag `#project/alpha` and another `#project`
- **WHEN** the agent searches for the tag `#project`
- **THEN** both notes are found

#### Scenario: No query and no tag
- **WHEN** the agent searches with neither a text nor a tag
- **THEN** the call fails and the agent is told to give a text, a tag or both

### Requirement: Search results are short and bounded
Each search result SHALL name the note by its link from the vault root, not by its vault path, and give a short one-line excerpt: for a text match, around the first match; for a search by meaning, the passage Latent found. A result SHALL NOT show a score. The number of results SHALL be limited. A text search that stops early because of its time limit SHALL say how many notes it searched.

#### Scenario: Excerpts
- **WHEN** a text search matches the content of `Projects/Plan.md`
- **THEN** the result gives `[[Projects/Plan]]` and a one-line excerpt around the match, and does not contain `Projects/Plan.md`

#### Scenario: Excerpts by meaning
- **GIVEN** Latent is ready and finds `Projects/Plan.md`
- **WHEN** the agent searches by meaning
- **THEN** the hit names `[[Projects/Plan]]` (or a section of it) with a one-line excerpt, and the result contains no vault path and no score

#### Scenario: A large vault
- **GIVEN** Latent is not installed, and a vault whose notes take longer to scan than the search's time limit
- **WHEN** the agent searches for a text
- **THEN** it gets the results found so far and is told how many of the notes were searched

### Requirement: Vault tools reach only Markdown notes inside the scope
Every vault tool SHALL refuse a path that is absolute, that contains a `..` segment, that is in the vault's config folder or in `.trash`, that names a file that is not a Markdown note (for a note path), or that lies outside the allowed folders when allowed folders are set. Paths SHALL be compared after Obsidian's path normalization, with case as written. A refused call SHALL write nothing and read nothing outside the scope.

#### Scenario: The config folder
- **WHEN** the agent reads `.obsidian/app.json`
- **THEN** the call fails, telling the agent that the config folder is not available to vault tools

#### Scenario: Leaving the vault
- **WHEN** the agent reads `../secrets.md` or `/etc/hosts`
- **THEN** the call fails, telling the agent that only paths inside the vault are allowed

#### Scenario: A file that is not a note
- **WHEN** the agent reads `Attachments/photo.png`
- **THEN** the call fails, telling the agent that vault tools read Markdown notes only

#### Scenario: Outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`
- **WHEN** the agent reads `Journal/2026-12-01.md`
- **THEN** the call fails, telling the agent that the note is outside the folders the user allows

### Requirement: A refused or failed vault tool call tells the agent why
A vault tool call that cannot be done SHALL fail with a message for the agent that names the reason. A plugin refusal SHALL start with "Not a user decision: the plugin refused this call because" and its block SHALL show "refused: <reason>"; any other failure SHALL show as failed with its short reason. A message SHALL name a note by its link from the vault root, not by its path or in backticks, and a folder by its path. The turn SHALL go on; a failure inside the plugin SHALL NOT break the chat.

#### Scenario: A refusal is not the user's
- **WHEN** the agent reads `.obsidian/app.json`
- **THEN** the message the agent gets starts with "Not a user decision: the plugin refused this call because" and names the config folder
- **AND** the block's row reads "refused: config"

#### Scenario: Turned off
- **GIVEN** "Agents can change notes" was turned off while the conversation was open
- **WHEN** the agent edits a note
- **THEN** the block's row reads "refused: note changes off"

#### Scenario: A note that does not exist
- **WHEN** the agent reads `Projects/Missing.md`, which does not exist
- **THEN** the call fails with "Note not found: [[Projects/Missing]]", the block shows as failed with "not found", and the reply continues

#### Scenario: A link that resolves to nothing
- **WHEN** the agent reads `[[Missing]]`, and no note in the vault resolves from it
- **THEN** the call fails with "No note found for [[Missing]]", the block shows as failed with "not found", and the reply continues

#### Scenario: An edit whose passage is missing
- **GIVEN** `Projects/Plan.md` does not contain "Status: draft"
- **WHEN** the agent edits `Projects/Plan.md`, replacing "Status: draft"
- **THEN** no card opens, and the refusal names `[[Projects/Plan]]` and does not contain `Projects/Plan.md`

#### Scenario: A create whose path exists with a different case
- **GIVEN** `projects/ideas.md` exists
- **WHEN** the agent creates `Projects/Ideas.md`
- **THEN** no card opens, and the refusal names `[[projects/ideas]]`, says it exists with a different case and tells the agent to use the edit tool
- **AND** it does not contain `projects/ideas.md`

#### Scenario: A create under a folder that exists with a different case
- **GIVEN** the folder `projects` exists and holds no `Ideas.md`
- **WHEN** the agent creates `Projects/Ideas.md`
- **THEN** no card opens, and the refusal names the folder `projects/` by its path, says it exists with a different case and tells the agent to create the note under that folder
- **AND** it does not contain `.md`

#### Scenario: A folder is named by its path
- **WHEN** the agent reads `Projects`, which is a folder
- **THEN** the call fails, naming `Projects` as a folder and telling the agent to list it

#### Scenario: An error inside the plugin
- **WHEN** reading a note throws an error inside the plugin
- **THEN** the call fails with a message that the tool failed inside the plugin, an error is logged, and the chat keeps accepting messages

### Requirement: The user turns note changes on and off
The "Vault tools" section SHALL offer "Agents can change notes" (on or off; default off); its description SHALL say that changes apply at once and are reviewed in the Changed notes block. Every new chat session SHALL get the vault read tools, and only while the setting is on also the tools that create, edit, append to and move notes. While it is off, a write call in an open session SHALL be refused, telling the agent that changing notes is turned off. The change SHALL apply without a restart.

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
- **THEN** the session offers the vault tools that read a note, list a folder and search notes, and the Notes Explorer sub-agent, but no vault tool that creates, edits, appends to or moves a note
- **AND** the agent reads the note without a card

#### Scenario: Turned on
- **GIVEN** "Agents can change notes" is on
- **WHEN** the user starts a new conversation
- **THEN** the session offers the three vault read tools and the vault tools that create, edit, append to and move a note

#### Scenario: Turned off during a conversation
- **GIVEN** a conversation whose session has the vault write tools
- **WHEN** the user turns "Agents can change notes" off and the agent then edits a note in that conversation
- **THEN** no card opens, the call is refused, the block's row reads "refused: note changes off", and the agent is told that changing notes is turned off in the plugin settings
- **AND** a read of a note in the same conversation still returns the note's text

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

### Requirement: The agent edits a note by replacing one exact passage
While "Agents can change notes" is on, a chat agent SHALL be able to change a Markdown note inside the scope, without a card, by giving a passage and its replacement. The passage SHALL be looked for in the note's text as it is when the write runs, in one read-and-write step that loses no key the user types meanwhile, and SHALL occur there exactly once; otherwise nothing SHALL be written and the agent SHALL be told to read the note again. The result SHALL name the note by its link.

#### Scenario: Edit a note
- **GIVEN** `Projects/Plan.md` contains "Status: draft" once
- **WHEN** the agent replaces "Status: draft" with "Status: final"
- **THEN** no card opens, and the note contains "Status: final" where "Status: draft" was, and nothing else in it changed

#### Scenario: Edit a note by its link
- **GIVEN** `Projects/Plan.md` contains "Status: draft" once, and Obsidian resolves `[[Plan]]` to it
- **WHEN** the agent edits `[[Plan]]`, replacing "Status: draft" with "Status: final"
- **THEN** that note changes, and the agent is told `[[Projects/Plan]]` was edited
- **AND** Decline on `Plan` in the Changed notes block restores "Status: draft"

#### Scenario: Edit a note by a heading link
- **GIVEN** `Projects/Plan.md` has a heading "## Goals" and contains "Status: draft" once, above that heading
- **WHEN** the agent edits `[[Plan#Goals]]`, replacing "Status: draft" with "Status: final"
- **THEN** the passage is found in the whole note, not only in the section, and `Projects/Plan.md` contains "Status: final"

#### Scenario: The user edited another line first
- **GIVEN** the agent read `Projects/Plan.md`, which contains "Status: draft" once, and the user then added a line "Owner: Kim" elsewhere in it
- **WHEN** the agent replaces "Status: draft" with "Status: final"
- **THEN** the note contains "Status: final" and still contains "Owner: Kim"

#### Scenario: The user changed the passage first
- **GIVEN** the agent read `Projects/Plan.md`, which contained "Status: draft", and the user then changed that line to "Status: review"
- **WHEN** the agent replaces "Status: draft" with "Status: final"
- **THEN** nothing is written, the note keeps "Status: review", the block's row reads "refused: old text not found", and the agent is told to read the note again

#### Scenario: The passage occurs twice
- **GIVEN** `Projects/Plan.md` contains "TODO" twice
- **WHEN** the agent replaces "TODO" with "DONE"
- **THEN** nothing is written, and the agent is told the passage occurs 2 times in `[[Projects/Plan]]` and to include more of the surrounding text

#### Scenario: Windows line endings
- **GIVEN** a note whose lines end in carriage return and line feed
- **WHEN** the agent replaces a passage of two lines that it wrote with plain line feeds
- **THEN** the passage is found, and the note keeps its line endings

### Requirement: Vault writes are logged without note content
An applied create, edit or append SHALL be logged from `vault-tools` at info with the tool, the path, the note's size before and after and, for a created note, the rule that placed it. A refused write SHALL be logged at warn with the tool, the path or link and the reason, also when an edit's passage is missing or occurs several times, or the note is outside the writable folders. A failed write SHALL be logged at error. No log line SHALL contain note text, the passage or the new text.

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

### Requirement: The write tools describe note text as Obsidian Flavored Markdown
The tool definitions of `vault_create_note`, `vault_edit_note` and `vault_append_note` SHALL say that the note text is Obsidian Flavored Markdown. The `content` parameter descriptions of the create and append tools and the `new_text` parameter description of the edit tool SHALL say the same and SHALL say that the text is not wrapped in a code fence, so every caller of the write tools, including sub-agents, sees the note format.

#### Scenario: The write tool definitions
- **WHEN** the vault tools are offered to a chat session
- **THEN** the descriptions of `vault_create_note`, `vault_edit_note` and `vault_append_note` say Obsidian Flavored Markdown
- **AND** the `content` descriptions of `vault_create_note` and `vault_append_note` and the `new_text` description of `vault_edit_note` say Obsidian Flavored Markdown and not in a code fence

### Requirement: Every chat session offers the Notes Explorer for note research
Every chat session SHALL offer a "Notes Explorer" sub-agent, whatever "Agents can change notes" says, with only the vault tools that read, list and search notes (and the related-notes tool when the session offers it), on the conversation's model, linking the notes it used as wikilinks. The agent SHALL be able to pick it unnamed. No session SHALL offer the built-in `explore` sub-agent. Starting it SHALL ask first, like every sub-agent start.

#### Scenario: Offered with note changes on or off
- **WHEN** a chat session is created, with "Agents can change notes" on or off
- **THEN** the agent is offered the Notes Explorer sub-agent, whose only tools are the vault tools that read a note, list a folder and search notes, and the related-notes tool when the session offers it

#### Scenario: The Notes Explorer with and without Latent
- **GIVEN** Latent is installed in one vault and not installed in another
- **WHEN** a chat session is created in each
- **THEN** the Notes Explorer's tools include the related-notes tool in the first vault and not in the second

#### Scenario: The Notes Explorer cannot write
- **GIVEN** the user allowed the start of a Notes Explorer sub-agent
- **WHEN** it is asked to change a note
- **THEN** it has no tool that creates or edits a note, no write card appears, and the note is unchanged

#### Scenario: `explore` is not offered
- **WHEN** a chat session is created, with "Agents can change notes" on or off
- **THEN** the built-in `explore` sub-agent is not among the sub-agents the agent is offered

#### Scenario: A sub-agent asked about notes reads them through the vault tools
- **GIVEN** `Projects/Plan.md` mentions a code word
- **WHEN** the user asks the agent to use a sub-agent to find which note mentions the code word, without naming a sub-agent
- **THEN** a card asks to start the sub-agent
- **AND** after the user allows it, the reply shows a "Notes Explorer" sub-agent block with vault tool calls inside it and no card for them
- **AND** the reply names the note as `[[Projects/Plan]]`

### Requirement: Note tools take a vault path or a note link
The tools that read or edit one note SHALL accept a vault path or an Obsidian note link (`[[Note]]`, `[[Folder/Note]]`, `[[Note#Heading]]`, `[[Note|text]]`, or the bare link text), resolved to the note Obsidian opens from the vault root, ignoring display text. An argument that ends in `.md`, names an existing entry, or is refused as a location SHALL count as a path. Their descriptions SHALL give full-folder links as examples, say a path works too, and show no `.md` example.

#### Scenario: A link with display text
- **GIVEN** Obsidian resolves `[[Plan]]` to `Projects/Plan.md`
- **WHEN** the agent reads `[[Plan|the plan]]`
- **THEN** it gets the text of `Projects/Plan.md`

#### Scenario: Link text without brackets
- **GIVEN** Obsidian resolves `Plan` to `Projects/Plan.md`, and nothing in the vault is at the path `Plan`
- **WHEN** the agent reads `Plan`
- **THEN** it gets the text of `Projects/Plan.md`

#### Scenario: A full-folder link
- **GIVEN** the vault has `Projects/Plan.md` and `Archive/Plan.md`
- **WHEN** the agent reads `[[Archive/Plan]]`
- **THEN** it gets the text of `Archive/Plan.md`, and the result says nothing about another note of that name

#### Scenario: A path that holds a hash
- **GIVEN** the vault has the note `Code/C#.md`
- **WHEN** the agent reads `Code/C#.md`
- **THEN** it gets the text of `Code/C#.md`, read as a path

#### Scenario: The tool descriptions
- **WHEN** a chat session is created
- **THEN** the descriptions of the read and edit tools give an example full-folder link such as `[[Projects/Plan]]`, say that a vault path works too, and contain no example ending in `.md`

### Requirement: A link that fits more than one note says which note was used
When a note link's name fits more than one Markdown note, the tool SHALL use the note Obsidian resolves the link to, and its result SHALL say that the link fits more than one note, name the note that was read or changed by its link from the vault root, and name the other fitting notes inside the scope by their links from the vault root, in a bounded list.

#### Scenario: Two notes named "Plan"
- **GIVEN** the vault has `Projects/Plan.md` and `Archive/Plan.md`, and Obsidian resolves `[[Plan]]` to `Projects/Plan.md`
- **WHEN** the agent reads `[[Plan]]`
- **THEN** it gets the text of `Projects/Plan.md`, and the result names it as `[[Projects/Plan]]`, says that `[[Plan]]` fits 2 notes, and names `[[Archive/Plan]]`
- **AND** the result contains neither `Projects/Plan.md` nor `Archive/Plan.md`

#### Scenario: The other note is outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, the vault has `Projects/Plan.md` and `Archive/Plan.md`, and Obsidian resolves `[[Plan]]` to `Projects/Plan.md`
- **WHEN** the agent reads `[[Plan]]`
- **THEN** the result names neither `Archive/Plan.md` nor `[[Archive/Plan]]`

### Requirement: A heading link reads only that section
When the agent reads `[[Note#Heading]]`, the read SHALL return only that heading's section: from the heading to the next heading of the same or a higher level, or the note's end. The result SHALL give the note's own line numbers and its total number of lines, so that a read by line numbers continues from it. A heading the note does not have SHALL fail and list the note's headings, in a bounded list. A block link (`#^id`) SHALL fail with a short reason.

#### Scenario: Read one section
- **GIVEN** `Projects/Plan.md` has 120 lines, a heading "## Goals" on line 12 and the next heading of level 2 or higher on line 31
- **WHEN** the agent reads `[[Plan#Goals]]`
- **THEN** it gets lines 12 to 30 and is told the note has 120 lines

#### Scenario: A missing heading
- **WHEN** the agent reads `[[Plan#Budget]]` and `Projects/Plan.md` has no heading "Budget"
- **THEN** the call fails, telling the agent the heading was not found and listing the note's headings

#### Scenario: A block link
- **WHEN** the agent reads `[[Plan#^abc123]]`
- **THEN** the call fails, telling the agent that block links are not supported and to read the note without the block

### Requirement: A note link is checked on the note it resolves to
A note link SHALL be checked by the scope rules on the note it resolves to. When that note is refused, the call SHALL be refused without trying another note of the same name, and the refusal SHALL NOT name the refused note, by path or by full-folder link. When the link's name also fits notes inside the scope, the refusal SHALL name those notes by their links from the vault root, in a bounded list, so that the agent can call again with one of them.

#### Scenario: A link to a note outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, and Obsidian resolves `[[Diary]]` to `Journal/Diary.md`
- **WHEN** the agent reads `[[Diary]]`
- **THEN** the call fails, telling the agent that `[[Diary]]` names a note outside the folders the user allows, without naming `Journal/Diary.md` or `[[Journal/Diary]]`
- **AND** nothing is read

#### Scenario: A note of the same name inside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, the vault has `Journal/Diary.md` and `Projects/Diary.md`, and Obsidian resolves `[[Diary]]` to `Journal/Diary.md`
- **WHEN** the agent reads `[[Diary]]`
- **THEN** the call is refused, the refusal names `[[Projects/Diary]]` and tells the agent to call again with it, and names neither `Journal/Diary.md` nor `[[Journal/Diary]]`
- **AND** nothing is read, neither note

#### Scenario: A link to a file that is not a note
- **WHEN** the agent reads `[[photo.png]]` and Obsidian resolves it to `Attachments/photo.png`
- **THEN** the call fails, telling the agent that vault tools read Markdown notes only

### Requirement: A create link places the note as Obsidian does
The create tool SHALL place a note given as a link where Obsidian creates the note for an unresolved link followed from no note: a link with a folder part at that path from the vault root; a link without a folder in the folder "Default location for new notes" gives, where a click on that link in the chat creates it. A bracketed link's display text SHALL be ignored and the result SHALL say so; bare link text SHALL be the whole note name. The scope rules SHALL be checked on the resulting path.

#### Scenario: A link without a folder
- **GIVEN** "Default location for new notes" is the folder `Inbox`, and the vault has no note named "Ideas"
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** the note `Inbox/Ideas.md` exists with the agent's text, and the agent is told that `[[Inbox/Ideas]]` was created

#### Scenario: A link without a folder lands where a click in the chat creates it
- **GIVEN** the vault has no note named "Ideas", whatever "Default location for new notes" is
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** the note is created in the folder where a click on an unresolved `[[Ideas]]` in a reply would create it

#### Scenario: A link with a folder
- **GIVEN** the vault has no folder `Some Folder` and no note named "Scratch"
- **WHEN** the agent creates `[[Some Folder/Scratch]]`
- **THEN** the folder `Some Folder` and the note `Some Folder/Scratch.md` exist, whatever "Default location for new notes" is

#### Scenario: A link without a folder outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, and "Default location for new notes" is the vault root
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** no card opens and nothing is written
- **AND** the agent is told that `[[Ideas]]` is outside the folders the user allows, that new notes without a folder go to the vault root, and to give a link with a folder inside them, such as `[[Projects/Ideas]]`

#### Scenario: A bracketed link with display text
- **GIVEN** no note resolves from `[[Plan]]`, and "Default location for new notes" is the vault root
- **WHEN** the agent creates `[[Plan|v2]]`
- **THEN** the note `Plan.md` is created, and the agent is told that `[[Plan]]` was created and that the display text `v2` was dropped

### Requirement: A create link that names a note or a heading is refused
The create tool SHALL refuse a link that already names a note, as Obsidian would open that note instead of creating one, without naming a note outside the scope; and a link with a heading or block part. The refusal of a link with a heading SHALL also say that `#` cannot be part of a note name and suggest a link without it.

#### Scenario: A link that already names a note
- **GIVEN** the vault has `Projects/Ideas.md`, and Obsidian resolves `[[Ideas]]` to it
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** no card opens, nothing is written, and the agent is told that `[[Ideas]]` already names `[[Projects/Ideas]]` and to use the edit tool

#### Scenario: A link that names a note outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, and Obsidian resolves `[[Diary]]` to `Journal/Diary.md`
- **WHEN** the agent creates `[[Diary]]`
- **THEN** no card opens and nothing is written
- **AND** the agent is told that `[[Diary]]` already names a note outside the folders the user allows, without `Journal/Diary.md` or `[[Journal/Diary]]`

#### Scenario: A link with a heading
- **WHEN** the agent creates `[[Ideas#Goals]]`
- **THEN** no card opens, nothing is written, and the agent is told that a new note's link takes no heading or block

#### Scenario: An empty heading on a link that names a note
- **GIVEN** Obsidian resolves `[[C]]` to `Projects/C.md`
- **WHEN** the agent creates `[[C#]]`
- **THEN** nothing is written, and the agent is told that `[[C]]` already names `[[Projects/C]]` and to use the edit tool, not that `#` is refused

#### Scenario: A hash meant as part of the name
- **WHEN** the agent creates `[[C# notes]]`
- **THEN** nothing is written, the agent is told that a new note's link takes no heading, that `#` cannot be part of a note name, and is given `[[C notes]]` as a link without it

### Requirement: The create tool's description gives a link
The create tool's description SHALL give a full-folder link as its example, say where a link without a folder puts the note and that a vault path works too, and show no example ending in `.md`.

#### Scenario: The description
- **WHEN** a chat session is created
- **THEN** the create tool's description gives an example full-folder link such as `[[Projects/Ideas]]`, says that a link without a folder goes where Obsidian creates new notes and that a vault path works too, and contains no example ending in `.md`

### Requirement: Each note the agent changed has one open review per conversation
An applied agent write SHALL open a review of its note in the conversation it ran in, or add to that conversation's open review of the note. A review SHALL span turns: later writes to the same note add to it until it is accepted or declined. A write in another conversation SHALL open that conversation's own review. Sending the next message SHALL NOT wait for any review.

#### Scenario: Two turns edit the same note
- **GIVEN** in one conversation the agent edited `Projects/Plan.md` in one turn
- **WHEN** the agent edits `Projects/Plan.md` again in the next turn
- **THEN** the conversation has one open review of `Projects/Plan.md`, holding both edits

#### Scenario: A write after a decline
- **GIVEN** the user declined the review of `Projects/Plan.md`
- **WHEN** the agent edits `Projects/Plan.md` again
- **THEN** a new review of `Projects/Plan.md` opens, starting from the note's text before that edit

#### Scenario: The next message is not blocked
- **GIVEN** the conversation has an open review
- **WHEN** the user sends a message
- **THEN** the message is sent and the review stays open

### Requirement: Accept closes a review and leaves the note as it is
Accepting a review SHALL close it and SHALL NOT change the note. Accepting one reply's changes in a note SHALL close only that reply's changes; the review SHALL close once no change of any reply is left open in it.

#### Scenario: Accept an edit
- **GIVEN** an open review of `Projects/Plan.md`
- **WHEN** the user accepts it
- **THEN** the review is closed and `Projects/Plan.md` keeps its current text

#### Scenario: Accept one of two replies' changes
- **GIVEN** two replies of the conversation changed `Projects/Plan.md`
- **WHEN** the user accepts the first reply's changes in `Projects/Plan.md`
- **THEN** `Projects/Plan.md` keeps its current text, and the second reply's changes in it are still open

### Requirement: Decline reverts only the agent's changes the user did not touch
Declining a review of a note that existed before SHALL revert each change of the agent's writes in it, newest first, on the note's current text, and SHALL keep every change the user made unless the user chose "Overwrite my edits". Where the user edited a line the agent changed, the user's text SHALL stay. A line the user only added or removed next to an agent change SHALL NOT keep that change. A notice SHALL say the changes were declined and how many stayed. The review SHALL close.

#### Scenario: The user edited another line
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then added a line "Owner: Kim" elsewhere in the note
- **WHEN** the user declines the review
- **THEN** the note holds "Status: draft" and still holds "Owner: Kim"

#### Scenario: The user added a line right below the agent's line
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then added a line "Owner: Kim" directly below it
- **WHEN** the user declines the review
- **THEN** the note holds "Status: draft" followed by "Owner: Kim", and the notice does not say that a change stayed

#### Scenario: The user edited the agent's line
- **GIVEN** the agent changed "Status: draft" to "Status: final", and the user then changed that line to "Status: final (checked)"
- **WHEN** the user declines the review and chooses "Keep my edits"
- **THEN** the line stays "Status: final (checked)", and the notice says one change stayed because the user had edited it

#### Scenario: A typed key during a decline
- **WHEN** the user declines a review while typing in the note
- **THEN** no typed character is lost

### Requirement: Decline of a note the agent created moves it to the trash
Declining a review that started with the agent creating the note SHALL move the note to the trash as Obsidian's "Deleted files" setting says. If the user edited the note, the decline SHALL first ask: with "Overwrite my edits" the note SHALL go to the trash; with "Keep my edits" nothing SHALL change, a notice SHALL say the note stays because the user edited it, and the review SHALL stay open.

#### Scenario: Decline a created note
- **GIVEN** the agent created `Projects/Ideas.md`
- **WHEN** the user declines its review
- **THEN** `Projects/Ideas.md` is in the trash and the review is closed

#### Scenario: Decline a created note the user edited
- **GIVEN** the agent created `Projects/Ideas.md`, and the user then typed in it
- **WHEN** the user declines its review and chooses "Keep my edits"
- **THEN** the note stays, a notice says it was not moved to the trash because the user edited it, and the review stays open

#### Scenario: Decline a created note the user edited, overwriting the edits
- **GIVEN** the agent created `Projects/Ideas.md`, and the user then typed in it
- **WHEN** the user declines its review and chooses "Overwrite my edits"
- **THEN** `Projects/Ideas.md` is in the trash and the review is closed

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

### Requirement: A review follows a renamed note and closes with a deleted one
When a note with an open review is renamed or moved, the review SHALL follow it to its new path. When the note is deleted, its open reviews SHALL close without a notice. A decline of a note that no longer exists SHALL change nothing, SHALL say so in a notice, and SHALL close the review.

#### Scenario: The note is renamed
- **GIVEN** an open review of `Projects/Plan.md`
- **WHEN** the user renames it to `Projects/Roadmap.md` and then declines the review
- **THEN** the agent's change is reverted in `Projects/Roadmap.md`

#### Scenario: The note is deleted
- **GIVEN** an open review of `Projects/Plan.md`
- **WHEN** the user deletes `Projects/Plan.md`
- **THEN** the conversation has no review of `Projects/Plan.md`

### Requirement: The command "Decline agent changes in this note"
The plugin SHALL offer the command "Decline agent changes in this note", without a default hotkey. After saving the note's open editors it SHALL decline the open review of the active note, every reply's changes in it, asking first when the user edited the note. With open reviews in two conversations it SHALL decline the one shown in the active chat view, else the one with the newest write. Without an active note or an open review, a notice SHALL say so.

#### Scenario: Decline from the command
- **GIVEN** the agent edited `Projects/Plan.md`, and `Projects/Plan.md` is the active note
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** the agent's change is reverted without a dialog and its review is closed

#### Scenario: Two replies changed the note
- **GIVEN** two replies of the conversation changed `Projects/Plan.md`, and it is the active note
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** both replies' changes in `Projects/Plan.md` are reverted, and no change of it is left open

#### Scenario: The user edited the agent's line
- **GIVEN** the agent changed a line of `Projects/Plan.md`, the user then edited that line, and `Projects/Plan.md` is the active note
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** a dialog asks whether to keep or overwrite the user's edits before anything is reverted

#### Scenario: No open review
- **WHEN** the user runs the command on a note without an open review
- **THEN** a notice says the note has no agent changes to decline

#### Scenario: Text typed just before the command
- **GIVEN** the agent edited `Projects/Plan.md`, and the user typed "Owner: Kim" in it a moment ago on another line, not yet saved
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** the agent's change is reverted and "Owner: Kim" is in the note

### Requirement: A conversation's open reviews are accepted when the user leaves it
When the user switches a chat view to another conversation or starts a new conversation, and no other chat view still shows the conversation left, its open reviews SHALL be accepted. When the user deletes a conversation, its open reviews SHALL be accepted, also while another chat view shows it. Each time, a notice SHALL say how many notes were accepted.

#### Scenario: Switching conversations
- **GIVEN** the shown conversation has open reviews of two notes, and no other chat view shows it
- **WHEN** the user switches to another conversation
- **THEN** both reviews are accepted, and a notice says the agent's changes in 2 notes were accepted

#### Scenario: Another view still shows it
- **GIVEN** two chat views show the same conversation, which has an open review
- **WHEN** the user switches one of them to another conversation
- **THEN** the review stays open, and the other view still lists it

#### Scenario: Deleting a conversation another view shows
- **GIVEN** two chat views show the same conversation, which has an open review of `Projects/Plan.md`
- **WHEN** the user deletes that conversation
- **THEN** the review is accepted, `Projects/Plan.md` keeps its current text, and a notice says the agent's changes in "Plan" were accepted

### Requirement: Open reviews do not survive a restart
Open reviews SHALL last until Obsidian restarts or the plugin reloads, and then count as accepted. On the next start, when reviews were open at the end of the last run, a notice SHALL say how many were dropped and that their changes stay in the notes. Only that count SHALL be kept across the restart.

#### Scenario: Plugin reload with open reviews
- **GIVEN** three reviews are open
- **WHEN** the plugin reloads
- **THEN** a notice says that the agent's changes in 3 notes were kept because reviews end with a restart, and no review is open

### Requirement: The agent is told about a declined note with the next message
After a decline, the conversation's next user message SHALL tell the agent, as context the chat does not show, one line per declined note: its link from the vault root, that the user declined the changes, how many stayed or that a created note is in the trash, the places a note was moved back from and to, and to read it again after a text change. No note text. Notes go once, in order; a refused decline sends none.

#### Scenario: Decline and ask
- **GIVEN** the user declined the review of `Animals/Sloths.md` in a conversation
- **WHEN** the user sends "What did you change in Sloths?" there
- **THEN** the agent gets, as context of that message, a line that the user declined its changes to `[[Animals/Sloths]]` and to read it again; the chat and the saved message show only the user's text
- **AND** the line does not contain `Animals/Sloths.md`

#### Scenario: Two declines in a row
- **GIVEN** the user declined `B.md`, then `A.md`, both in one conversation
- **WHEN** the user sends the next message there
- **THEN** the agent gets two lines, `B.md` first, and the message after that gets none

#### Scenario: A decline while a reply runs
- **GIVEN** a reply of the conversation is running
- **WHEN** the user declines a review of that conversation, and after the reply sends the next message
- **THEN** the line goes with that message, and the running reply got none

#### Scenario: A declined move
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user declined it
- **WHEN** the user sends the next message there
- **THEN** the agent gets a line that the user declined the move and that `[[Projects/Plan]]` is back at `[[Inbox/Plan]]`

#### Scenario: A move back that did not happen
- **GIVEN** the user declined a move, and the note was not moved back because the old place is taken
- **WHEN** the user sends the next message there
- **THEN** no line says that the note was moved back

### Requirement: Reviews are logged without note content
Reviews SHALL be logged from `vault-tools`: at info when accepted or declined (path, number of changes, and what did it: button, reply, all, command, leaving the conversation, restart), at info when a decline kept user-edited changes (path, count), at warn when a decline or trash is refused (path, reason), at error when it fails, with a notice. No log line SHALL contain note text.

#### Scenario: A decline that kept changes
- **WHEN** a decline from the block's button keeps 2 changes the user edited in `Projects/Plan.md`
- **THEN** the log has `vault-tools` info lines naming `Projects/Plan.md`, `button` and 2, and no text of the note

#### Scenario: A refused trash
- **WHEN** the decline of a created note is refused because the user edited it and chose "Keep my edits"
- **THEN** the log has a `vault-tools` warn line naming the path and the reason

### Requirement: Review notices name the note by its label
Every review notice that names a note SHALL name it by its label as a link: while the note exists, a click opens it; once it no longer exists, the link SHALL show as unresolved, and a click SHALL NOT create the note but SHALL say that the note was not found. Whether the note exists SHALL be checked when the link is clicked.

#### Scenario: Decline an edit
- **WHEN** the user declines the review of `Projects/Plan.md`
- **THEN** a notice says the agent's changes in "Plan" were declined, with "Plan" as a link that opens the note

#### Scenario: Decline a created note
- **WHEN** the user declines the review of the created `Projects/Ideas.md`
- **THEN** a notice says "Ideas" was moved to the trash, with "Ideas" as a link in the unresolved look, and clicking it creates no note

### Requirement: The agent creates a note while note changes are on
While "Agents can change notes" is on, a chat agent SHALL be able to create a Markdown note inside the scope with a given text, given the new note's link or its vault path, without an approval card. Missing folders on the note's path SHALL be created with it. A path where a note already exists, also one that appears just before the write, or where a note or folder exists with a different case, SHALL be refused. The result SHALL name the created note by its link from the vault root.

#### Scenario: Create a note
- **GIVEN** "Agents can change notes" is on
- **WHEN** the agent creates `Projects/Ideas.md`
- **THEN** no card opens, the note exists with the agent's text, and the agent is told that `[[Projects/Ideas]]` was created, without `Projects/Ideas.md`
- **AND** the Changed notes block lists the note

#### Scenario: The note exists
- **GIVEN** `Projects/Ideas.md` exists
- **WHEN** the agent creates `Projects/Ideas.md`
- **THEN** nothing is written, the block's row reads "refused: note exists", and the agent is told that `[[Projects/Ideas]]` exists and to use the edit tool

#### Scenario: No note given
- **WHEN** the agent calls the create tool without a path
- **THEN** the call is refused with an example link such as `[[Folder/Note]]`
- **AND** creating that example link is accepted by the tool

### Requirement: Several edits to one note in one step all apply
When the agent sends several edits to the same note in one step, each SHALL apply to the note's text as the edits before it left it, so that every edit whose passage occurs exactly once at that moment is written and none undoes another. Each applied edit SHALL join the note's open review in the conversation.

#### Scenario: Three edits in one step
- **GIVEN** "Agents can change notes" is on, and `Test/Edits.md` has the sections "A", "B" and "C", each with one line of text
- **WHEN** the agent rewrites the line under each section with three `vault_edit_note` calls in one step
- **THEN** no card opens, all three calls succeed, and the note holds all three new lines
- **AND** the Changed notes block lists `Test/Edits.md` once, and Decline restores the three original lines

#### Scenario: Two edits of the same passage
- **GIVEN** `Projects/Plan.md` contains "Status: draft" once
- **WHEN** the agent sends two edits in one step, each replacing "Status: draft"
- **THEN** the edit that runs first is written, and the other is refused because the passage no longer occurs, telling the agent to read the note again

### Requirement: A write shows in the chat as its tool block
An agent's write SHALL show in the reply as its tool block, as a read does: the row names the note by its label (the shortest unique name without `.md`), linked to the note once it exists (a moved note: its old place as text), and the block holds the tool's result. No approval card and no "Allowed …" line SHALL show for it.

#### Scenario: An edit's row
- **GIVEN** the vault has `Projects/Plan.md`, the only note named "Plan"
- **WHEN** the agent edits `Projects/Plan.md`
- **THEN** the call's row names "Plan" as a link to `Projects/Plan`, without `.md`, and expanding it shows the result naming `[[Projects/Plan]]`

#### Scenario: A created note's row
- **GIVEN** "Default location for new notes" is the folder `Inbox`, and the vault has no note named "Ideas"
- **WHEN** the agent creates `[[Ideas]]` and the call ends
- **THEN** the call's row names "Ideas" as a link to `Inbox/Ideas`

#### Scenario: A moved note's row
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/Roadmap]]` and the call ends
- **THEN** the call's row names `Inbox/Plan` as text, without brackets, because no note is there any more, and expanding it shows the result naming `[[Projects/Roadmap]]`

### Requirement: The write texts say that changes apply at once
The descriptions of `vault_create_note`, `vault_edit_note`, `vault_append_note` and `vault_move_note`, and the chat's system message while "Agents can change notes" is on, SHALL NOT say that the user approves each change. The system message SHALL say that the user reviews the changes afterwards and may decline them. The edit tool's description SHALL still say that its passage must be copied from the note's current text and occur exactly once, and to call it once per change.

#### Scenario: The tool descriptions
- **WHEN** a chat session with the write tools is created
- **THEN** no write tool's description says that the user approves or must approve the change
- **AND** the edit tool's description says to call it once per change

#### Scenario: The system message
- **GIVEN** "Agents can change notes" is on
- **WHEN** a new conversation starts
- **THEN** its system message does not say that the user approves each change, and says that the user reviews the changes and may decline them

#### Scenario: The system message names the move tool
- **GIVEN** "Agents can change notes" is on
- **WHEN** a new conversation starts
- **THEN** its system message names `vault_move_note` with the other write tools

### Requirement: The editor marks the lines of an open review
While a note has an open review, every editor that shows the note in Live Preview or Source mode SHALL mark each line the agent added or changed with a thin bar in the gutter, in the theme's accent colour. The marks SHALL NOT tint the text, SHALL NOT show deleted text and SHALL NOT shift the note's layout. Reading view SHALL show no marks.

#### Scenario: The agent changes two lines of an open note
- **GIVEN** `Projects/Plan.md` is open in Live Preview
- **WHEN** the agent changes "Status: draft" to "Status: final" and adds a line "Owner: Kim" below it
- **THEN** both lines have a bar in the gutter, no other line has one, and the text has no background tint

#### Scenario: Consecutive lines show one bar
- **GIVEN** `Projects/Plan.md` is open in Live Preview
- **WHEN** the agent adds three consecutive lines to it
- **THEN** the gutter shows one continuous bar beside the three lines

#### Scenario: Source mode
- **GIVEN** the agent changed a line of `Projects/Plan.md`
- **WHEN** the user switches the editor to Source mode
- **THEN** the changed line still has its bar

#### Scenario: Reading view
- **GIVEN** the agent changed a line of `Projects/Plan.md`
- **WHEN** the user switches the note to Reading view
- **THEN** the note shows no mark

#### Scenario: A table the agent changed
- **GIVEN** `Projects/Plan.md` is open in Live Preview
- **WHEN** the agent changes a row of a table in it
- **THEN** a bar shows in the gutter beside the rendered table, and the table is not moved

### Requirement: The editor marks where the agent removed lines
Where the agent removed lines and put nothing in their place, the editor SHALL show a small marker in the gutter at that line boundary. A removal at the end of the note SHALL be marked below the last line.

#### Scenario: Lines removed in the middle
- **GIVEN** `Projects/Plan.md` is open
- **WHEN** the agent removes two lines between "Goals" and "Risks"
- **THEN** a marker shows at the boundary above "Risks", and no line has a bar for the removal

#### Scenario: Lines removed at the end
- **WHEN** the agent removes the last three lines of `Projects/Plan.md`
- **THEN** a marker shows below the note's new last line

### Requirement: A note the agent created gets no marks
A note whose open review started with the agent creating it SHALL show no bars and no removal markers in the editor, also after later agent writes to it.

#### Scenario: A created note
- **GIVEN** the agent created `Projects/Ideas.md`
- **WHEN** the user opens `Projects/Ideas.md`
- **THEN** no line has a bar

### Requirement: The marks follow the user's typing
The marks SHALL stay on the agent's lines while the user types. A line the user adds SHALL never get a bar. A line the agent added or changed SHALL keep its bar when the user edits it, until the review closes. When the agent writes the note again, the marks SHALL be worked out again, still without marking the user's lines.

#### Scenario: The user adds a line next to the agent's line
- **GIVEN** the agent changed "Status: draft" to "Status: final" in the open `Projects/Plan.md`
- **WHEN** the user adds a line "Checked by Kim" directly below it
- **THEN** "Status: final" keeps its bar and "Checked by Kim" has none

#### Scenario: The user edits the agent's line
- **GIVEN** the agent changed "Status: draft" to "Status: final"
- **WHEN** the user changes that line to "Status: final (checked)"
- **THEN** the line keeps its bar

#### Scenario: The agent writes again after the user typed
- **GIVEN** the user added a line "Checked by Kim" to `Projects/Plan.md`, which has an open review
- **WHEN** the agent changes another line of the note
- **THEN** that line gets a bar and "Checked by Kim" still has none

### Requirement: Every editor of the note shows the marks
The marks SHALL show in every open editor of the note, in an editor that opens the note after the agent's write, and in an editor that shows the note after it was renamed or moved.

#### Scenario: Opened later
- **GIVEN** the agent edited `Projects/Plan.md` while it was not open
- **WHEN** the user opens `Projects/Plan.md`
- **THEN** the agent's lines have bars

#### Scenario: Two panes
- **GIVEN** `Projects/Plan.md` is open in two panes
- **WHEN** the agent edits it
- **THEN** both panes show the bars

#### Scenario: A renamed note
- **GIVEN** `Projects/Plan.md` has an open review and is open
- **WHEN** the user renames it to `Projects/Roadmap.md`
- **THEN** the editor still shows the bars

### Requirement: The marks cover every conversation's review of the note
When a note has open reviews in several conversations, the editor SHALL mark the agent's lines of all of them, whichever conversation the chat view shows.

#### Scenario: Two conversations changed one note
- **GIVEN** one conversation's agent changed the first line of `Projects/Plan.md` and another conversation's agent changed its last line
- **WHEN** the user opens `Projects/Plan.md`
- **THEN** both lines have bars

### Requirement: The marks go when the review closes
When a review is accepted, declined or closed because its note was deleted, the editor SHALL remove that review's marks at once. When only one reply's changes in a note are accepted or declined, the marks of the replies still open in it SHALL stay. Marks of another conversation's open review of the same note SHALL stay.

#### Scenario: Accept
- **GIVEN** `Projects/Plan.md` shows bars of an open review
- **WHEN** the user accepts that review
- **THEN** the bars go and the text stays as it is

#### Scenario: Decline keeps the user's line unmarked
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user added a line "Owner: Kim"
- **WHEN** the user declines the review
- **THEN** the note holds "Status: draft" and "Owner: Kim", and no line has a bar

#### Scenario: Another conversation's review stays
- **GIVEN** `Projects/Plan.md` has open reviews in two conversations
- **WHEN** the user accepts one of them
- **THEN** only the other review's lines keep their bars

#### Scenario: One reply accepted
- **GIVEN** one reply changed line 3 of `Projects/Plan.md` and a later reply changed line 10
- **WHEN** the user accepts the first reply's changes
- **THEN** line 3 loses its bar and line 10 keeps it

### Requirement: A mark explains itself on hover
Hovering a bar or a removal marker SHALL show a tooltip saying the agent changed the note there and that the change is reviewed in the chat. A mark SHALL have no click action.

#### Scenario: Hover a bar
- **WHEN** the user hovers a bar
- **THEN** a tooltip says the line was changed by the agent and is reviewed in the chat

#### Scenario: Click a bar
- **WHEN** the user clicks a bar
- **THEN** nothing happens beyond what a click in the gutter does without the bar

### Requirement: A decline first saves text typed in the note
Before a decline reads a note, the text in the note's open editors SHALL be saved to the note, for an edited and a created note alike. If saving fails, nothing SHALL be declined, the review SHALL stay open, and a notice SHALL say the note could not be saved.

#### Scenario: Typed a moment before, created note
- **GIVEN** the agent created `Projects/Ideas.md`, and the user typed a word in it a moment ago
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** the note is not moved to the trash, a notice says it was not moved because the user edited it, and the typed word is in the note

#### Scenario: Saving fails
- **GIVEN** saving the open editor of `Projects/Plan.md` fails
- **WHEN** the user runs "Decline agent changes in this note"
- **THEN** the note is not changed, its review stays open, and a notice says the note could not be saved

### Requirement: Highlights are logged without note content
The highlights SHALL be logged from `vault-tools`: at debug when the marked lines of a note are worked out (path, number of marked lines and removal points, time taken), at error when the editor cannot show them for a note (path, the error), and at error when saving a note before a decline fails (path, the error). No line SHALL contain note text.

#### Scenario: Marks worked out
- **WHEN** the agent edits `Projects/Plan.md` and the editor marks two lines
- **THEN** the log has a `vault-tools` debug line naming `Projects/Plan.md` and 2, and no text of the note

#### Scenario: Save fails before a decline
- **WHEN** saving `Projects/Plan.md` fails before a decline
- **THEN** the log has a `vault-tools` error line naming `Projects/Plan.md`, with the error as a detail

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

### Requirement: The user limits note changes to writable folders
The "Vault tools" section SHALL offer "Writable folders": folders, one per line (default empty: same as "Allowed folders"), each with all below it. It SHALL narrow only where write tools create, edit, append to and move notes, never reads. An entry "Allowed folders" would ignore, or one outside the allowed folders, SHALL be ignored and listed with the reason. If every entry is ignored, nothing SHALL be writable. A change SHALL apply from the next tool call.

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
A write inside the allowed folders but outside the writable folders, for a move at either place, SHALL be refused before anything is written, with the block row "refused: writable". The message SHALL name the note by its link, say that it stays readable, list the writable folders, and tell the agent not to write elsewhere instead but to ask the user. For a create from a link without a folder, it SHALL say where such notes go and suggest a link in a writable folder.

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
When a create, edit, append or move is refused because the note or its new place is outside "Allowed folders" or in the Kinetic folder, the message SHALL also tell the agent not to write elsewhere instead but to ask the user. A read refused for the same reasons SHALL keep its message unchanged.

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

### Requirement: A search with a text runs by meaning when Latent is ready
When the Latent plugin is installed, its index is ready and it can search by meaning, a search with a text SHALL search by meaning through Latent, with the tag and the folder as filters, and its result SHALL begin with a line saying so. A search by tag alone SHALL stay a tag search.

#### Scenario: Search by meaning
- **GIVEN** Latent is ready, and `Projects/Lakehouse.md` is about table formats but does not contain the word "trade-offs"
- **WHEN** the agent searches for "lakehouse trade-offs"
- **THEN** the result begins with a line saying it is a search by meaning, and `[[Projects/Lakehouse]]` (or one of its sections) is among the hits

#### Scenario: Tag and folder narrow a search by meaning
- **GIVEN** Latent is ready
- **WHEN** the agent searches for "budget" with the tag `#finance` inside the folder `Projects`
- **THEN** every hit is a note inside `Projects` with the tag `#finance` or one of its nested tags

#### Scenario: Search by tag alone
- **GIVEN** Latent is ready, one note has the tag `#project/alpha` and another `#project`
- **WHEN** the agent searches for the tag `#project` with no text
- **THEN** both notes are found by the tag search, and the result has no line about Latent

### Requirement: A text search says why it did not run by meaning
While Latent is installed but starting, still indexing, in error, unable to search by meaning or cannot be reached, a search with a text SHALL run as a text search, and its result SHALL begin with a line saying so and why, with the indexing progress when Latent gives it. When Latent is not installed or not enabled, the result SHALL have no line about Latent.

#### Scenario: Latent still indexing
- **GIVEN** Latent is installed and indexing, 1,234 of 5,000 notes done
- **WHEN** the agent searches for "quarterly review"
- **THEN** the result begins with a line saying a text search ran because Latent is still indexing, with 1,234 of 5,000, followed by the text search's results

#### Scenario: Latent installed but cannot be reached
- **GIVEN** Latent is installed, but asking it for its status fails
- **WHEN** the agent searches for "quarterly review"
- **THEN** the result begins with a line saying a text search ran because Latent could not be reached, followed by the text search's results

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed
- **WHEN** the agent searches for "quarterly review"
- **THEN** the result is the text search's results with no line about Latent

### Requirement: A hit by meaning names its section
A hit by meaning that is a section SHALL be named by a heading link to that section (`[[Folder/Note#Heading]]`). A whole-note hit, a hit before the note's first heading, and a section whose heading repeats an earlier heading of the same name in the note SHALL be named by the note's link.

#### Scenario: A section hit
- **GIVEN** Latent is ready and finds the section "Goals" of `Projects/Plan.md`
- **WHEN** the agent searches by meaning
- **THEN** the hit is `[[Projects/Plan#Goals]]`

#### Scenario: A repeated heading
- **GIVEN** Latent finds the second section titled "Notes" in `Projects/Plan.md`
- **WHEN** the agent searches by meaning
- **THEN** the hit is `[[Projects/Plan]]`, not a heading link

### Requirement: A partial index is named in the result
A search by meaning over an index that does not yet hold every note SHALL say so in one line of its result.

#### Scenario: A partial index
- **GIVEN** Latent is ready but answers that its index does not hold every note yet
- **WHEN** the agent searches by meaning
- **THEN** the result has a line saying the index does not hold every note yet

### Requirement: Hits by meaning are candidates
The search tool's description and every result of a search by meaning SHALL tell the agent to treat the hits as candidates, to read a note before relying on it, and to tell the user the answer is not in their notes when none answers the question. A search by meaning that ends with no hits SHALL tell the agent to say the answer is not in the user's notes.

#### Scenario: Hits with the candidates line
- **GIVEN** Latent is ready and finds hits
- **WHEN** the agent searches by meaning
- **THEN** the result's first line says the hits are candidates to read before relying on them, and to tell the user when none answers the question

#### Scenario: No hits
- **GIVEN** Latent is ready, answers no hits and reports no candidates dropped by its cutoff
- **WHEN** the agent searches by meaning
- **THEN** Latent is asked once, and the result says no notes were found and tells the agent to say the answer is not in the user's notes

### Requirement: A search by meaning retries once without the cutoff
When Latent answers a search by meaning with no hits but says its cutoff dropped candidates, the tool SHALL search once more without the cutoff and, if that finds hits, SHALL say they are weaker matches. It SHALL NOT search a third time.

#### Scenario: Weaker matches found
- **GIVEN** Latent answers no hits with candidates dropped by its cutoff, and has hits without the cutoff
- **WHEN** the agent searches by meaning
- **THEN** the tool searches once more without the cutoff, shows those hits, and says they are weaker matches

#### Scenario: Nothing at all
- **GIVEN** Latent answers no hits with candidates dropped, and no hits without the cutoff either
- **WHEN** the agent searches by meaning
- **THEN** Latent is asked exactly twice, and the result says no notes were found

### Requirement: A search by meaning first waits briefly for notes agents just wrote
Before each search by meaning, the tool SHALL ask Latent to index the notes the plugin's agents wrote in the last minutes, waiting at most about two seconds, and SHALL NOT wait when no agent wrote a note in that time. When the wait times out or fails, the search SHALL still run and its result SHALL say that notes changed in the last minutes may not be found yet.

#### Scenario: A note written in this turn
- **GIVEN** Latent is ready and the agent created `Wiki/Delta Lake.md` a moment ago
- **WHEN** the agent searches by meaning for "delta lake"
- **THEN** Latent is asked to index `Wiki/Delta Lake.md` before the search, and the note can be among the hits

#### Scenario: The wait times out
- **GIVEN** Latent is ready, an agent wrote a note a minute ago, and Latent has not indexed it within the wait
- **WHEN** the agent searches by meaning
- **THEN** the search runs after at most about two seconds, and the result says notes changed in the last minutes may not be found yet

#### Scenario: Nothing written
- **GIVEN** Latent is ready and no agent wrote a note in the last minutes
- **WHEN** the agent searches by meaning
- **THEN** the search runs without asking Latent to wait

### Requirement: A search logs which search ran
Each search SHALL be logged from `vault-tools` at debug with which search ran and any reason shown; a search by meaning also with Latent's hit count, how many were outside the scope, whether it retried, and the wait for written notes. A failed Latent search replaced by the text search SHALL be logged at warn with the kind of failure. No such line SHALL contain the query, an excerpt or a note path.

#### Scenario: A search by meaning at debug
- **GIVEN** "Log level" is debug, Latent is ready and returns 5 hits, 2 of them outside the allowed folders
- **WHEN** the agent searches for "salary review"
- **THEN** the log has a `vault-tools` line saying the search ran by meaning, with 3 results of 5 hits, 2 outside the scope, whether it retried and the wait for written notes, and neither the query nor any excerpt appears in a log line

#### Scenario: A failed Latent search at warn
- **GIVEN** Latent is ready but its search fails inside Latent
- **WHEN** the agent searches for "salary review"
- **THEN** the log has a `vault-tools` warn line saying the Latent search failed and the text search ran

### Requirement: A conversation's changes are grouped by the reply that made them
The review set SHALL list a conversation's open changes per agent reply, oldest reply first: for each reply the notes it changed with open changes, each with the number of that reply's changes in it and marked created when that reply created the note. A note changed by several replies SHALL be listed under each of them. A reply SHALL leave the list once none of its changes is open.

#### Scenario: Two replies, one shared note
- **GIVEN** the first reply changed `Projects/Plan.md` and created `Projects/Ideas.md`, and the second reply changed `Projects/Plan.md` and `Projects/Log.md`
- **THEN** the first reply lists `Projects/Plan.md` and `Projects/Ideas.md` (created), the second lists `Projects/Plan.md` and `Projects/Log.md`, in that order

#### Scenario: A reply whose changes were all accepted
- **GIVEN** a reply changed only `Projects/Plan.md`
- **WHEN** the user accepts that reply's changes in `Projects/Plan.md`
- **THEN** that reply is no longer listed

### Requirement: Accept and Decline act on one reply's changes
Accepting a reply SHALL close its changes in every note it changed, without changing a note. Declining a reply SHALL revert its changes in every note it changed, as a decline of a review does, and SHALL move the notes it created to the trash, as the decline of a created note does. Accepting or declining one reply's changes in one note SHALL do the same for that note only. Other replies' changes SHALL stay as they are and stay open.

#### Scenario: Decline a reply
- **GIVEN** one reply changed "Status: draft" to "Status: final" in `Projects/Plan.md` and created `Projects/Ideas.md`
- **WHEN** the user declines that reply
- **THEN** `Projects/Plan.md` holds "Status: draft", `Projects/Ideas.md` is in the trash, and no change of that reply is open

#### Scenario: Decline one reply's changes in one note
- **GIVEN** one reply changed `Projects/Plan.md` and `Projects/Log.md`
- **WHEN** the user declines that reply's changes in `Projects/Plan.md`
- **THEN** only `Projects/Plan.md` is reverted, and the reply's change in `Projects/Log.md` stays open

#### Scenario: Accept a reply
- **GIVEN** one reply changed `Projects/Plan.md` and `Projects/Log.md`
- **WHEN** the user accepts that reply
- **THEN** both notes keep their text, and no change of that reply is open

### Requirement: Declining an earlier reply keeps later replies' changes
When a later reply also changed a note, declining an earlier reply's changes in it SHALL revert only the earlier reply's changes and SHALL keep the later reply's text, also on lines both replies changed (except remote content). The later reply's changes SHALL stay open, and declining them afterwards SHALL NOT bring back the earlier reply's declined changes. Declining the reply that created a note SHALL move the note to the trash and close every later reply's changes to it in that conversation.

#### Scenario: Two replies changed different lines
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the second reply added a line "Owner: Kim"
- **WHEN** the user declines the first reply
- **THEN** the note holds "Status: draft" and "Owner: Kim", and the second reply's change is still open

#### Scenario: The later reply is declined after the earlier one
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, the second reply added "Owner: Kim", and the user declined the first reply
- **WHEN** the user declines the second reply
- **THEN** the note holds "Status: draft" and no "Owner: Kim"

#### Scenario: Both replies changed the same line
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the second reply changed it to "Status: done"
- **WHEN** the user declines the first reply
- **THEN** the line stays "Status: done", and the notice says one change stayed because a later reply changed it

#### Scenario: Decline the reply that created a note a later reply changed
- **GIVEN** the first reply created `Projects/Ideas.md`, and the second reply added a line to it
- **WHEN** the user declines the first reply
- **THEN** `Projects/Ideas.md` is in the trash, and the second reply no longer lists it

### Requirement: Decline asks before it overwrites the user's edits
Before a decline reverts anything, it SHALL check each note it would decline: an existing note counts as edited when the user changed a line the declined changes changed, also between replies; a created note, when it no longer holds what the agent last wrote. Later replies' changes and links Obsidian updated for an agent's move SHALL NOT count. If any is edited, it SHALL ask once, listing them, with "Keep my edits", "Overwrite my edits" (warning style) and Cancel, which SHALL change nothing.

#### Scenario: An edit elsewhere does not ask
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then added "Owner: Kim" elsewhere
- **WHEN** the user declines the agent's changes in `Projects/Plan.md`
- **THEN** no dialog asks about edits, the line is "Status: draft", and "Owner: Kim" stays

#### Scenario: An edited line asks
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then changed that line to "Status: final (checked)"
- **WHEN** the user declines the agent's changes in `Projects/Plan.md`
- **THEN** before anything is reverted, the user is asked to keep or overwrite their edits in `Projects/Plan.md`

#### Scenario: Cancel
- **GIVEN** the user edited a line the agent changed in `Projects/Plan.md`
- **WHEN** the user declines its changes and chooses Cancel
- **THEN** the note and its review are unchanged

#### Scenario: A later reply's change is not the user's edit
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the second reply changed it to "Status: done"; the user did not edit the note
- **WHEN** the user declines the first reply
- **THEN** no dialog asks about edits, and the line stays "Status: done"

#### Scenario: An edit between two replies asks
- **GIVEN** the first reply changed "Status: draft" to "Status: final" in `Projects/Plan.md`, the user then changed that line to "Status: final (checked)", and a second reply then added "Owner: Kim"
- **WHEN** the user declines the first reply
- **THEN** before anything is reverted, the user is asked to keep or overwrite their edits in `Projects/Plan.md`; with "Keep my edits" the line stays "Status: final (checked)" and the notice says the user's edit was kept, not a later reply's; with "Overwrite my edits" the line is "Status: draft"; with either choice "Owner: Kim" stays

### Requirement: "Overwrite my edits" takes the declined changes back over the user's lines
With "Overwrite my edits", a decline SHALL put back the text from before the declined changes also on lines the user changed, and SHALL move a note the agent created to the trash even though the user edited it. It SHALL NOT overwrite a later reply's open changes, and the user's edits on lines the declined changes did not touch SHALL stay. "Keep my edits" SHALL decline keeping the user's text, as without the question.

#### Scenario: Overwrite an edited line
- **GIVEN** the agent changed "Status: draft" to "Status: final" in `Projects/Plan.md`, and the user then changed that line to "Status: final (checked)" and added "Owner: Kim" elsewhere
- **WHEN** the user declines the agent's changes in `Projects/Plan.md` and chooses "Overwrite my edits"
- **THEN** the line is "Status: draft", and "Owner: Kim" is still in the note

### Requirement: A reply's accept and decline are logged without note content
The review set SHALL log from `vault-tools`: at info when a reply's changes are accepted or declined as a whole (what did it, number of notes, and for a decline how many notes were reverted, trashed, kept the user's edits, had them overwritten, and were refused), at info when a decline runs with "Overwrite my edits" (number of edited notes), and at debug when the edited-note check ran (notes checked and found edited). No line SHALL contain note text.

#### Scenario: A reply declined with overwrite
- **WHEN** the user declines a reply that changed three notes, one of which the user edited, and chooses "Overwrite my edits"
- **THEN** the log has a `vault-tools` info line that edits in 1 note are overwritten, and one info line for the reply's decline with 3 notes, and no text of any note

### Requirement: A selected agent with search scopes searches inside one of them
While the selected agent has search scopes, the search tool SHALL take an optional scope argument whose description lists them. With one scope, a call with a query and without a scope SHALL use it; with several, such a call SHALL be refused with the list. A search by meaning in a scope SHALL return only notes inside both the scope and the session's read scope, with the folder and tag arguments still applied, and its first line SHALL name the scope.

#### Scenario: One scope is the default
- **GIVEN** Latent is ready, a scope `wiki pages` in Latent's settings covers `Wiki/pages`, and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the search runs by meaning in `wiki pages`, its first line names the scope, and every hit is inside `Wiki/pages`

#### Scenario: Several scopes and none chosen
- **GIVEN** the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the call is refused, the refusal says to choose a scope and lists `wiki pages` and `wiki sources`, and nothing is searched

#### Scenario: Several scopes and Latent not installed
- **GIVEN** Latent is not installed and the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the call is refused and lists both scopes, as when Latent is ready

#### Scenario: A chosen scope
- **GIVEN** Latent is ready, scopes `wiki pages` and `wiki sources` exist in Latent's settings, and the selected agent lists both
- **WHEN** the agent searches for "delta lake" in the scope `wiki sources`
- **THEN** the search runs by meaning in `wiki sources` only

#### Scenario: A scope never widens the read scope
- **GIVEN** Latent is ready, a scope `everything` in Latent's settings covers the whole vault, and the selected agent has `kinetic-read: [Wiki]` and `kinetic-search: [everything]`
- **WHEN** the agent searches for "salary"
- **THEN** every hit is inside `Wiki`

#### Scenario: The tool lists the scopes
- **GIVEN** the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** a session is created for the conversation
- **THEN** the search tool's scope argument offers exactly `wiki pages` and `wiki sources`, and its description says a scope must be chosen

#### Scenario: A scope name in another case
- **GIVEN** Latent is ready, a scope `wiki pages` exists, and the selected agent lists `wiki pages`
- **WHEN** the agent searches for "delta lake" in the scope `Wiki Pages`
- **THEN** the search runs in `wiki pages`

### Requirement: A search scope the agent cannot use is refused with the agent's scopes
A call SHALL be refused, and nothing searched, when it names a scope the agent does not list, or when it has a query and Latent is there but lacks the scope or cannot use it. The refusal SHALL list the agent's scopes (only those Latent can use, when the fault is Latent's) and SHALL NOT name any other of Latent's scopes. For a scope Latent lacks or cannot use, it SHALL tell the agent to have the user check it in Latent's settings.

#### Scenario: A scope the agent does not list
- **GIVEN** the selected agent has `kinetic-search: [wiki pages]`, and Latent also has a scope `private`
- **WHEN** the agent searches for "salary" in the scope `private`
- **THEN** the call is refused, the refusal lists only `wiki pages`, and `private` is searched for nothing

#### Scenario: A listed scope Latent does not have
- **GIVEN** Latent is ready with the scopes `wiki pages` and `private`, and the selected agent has `kinetic-search: [wiki pages, wiki drafts]`
- **WHEN** the agent searches for "delta lake" in the scope `wiki drafts`
- **THEN** the call is refused, the refusal says Latent has no usable scope by that name, lists `wiki pages`, tells the agent to tell the user, and does not name `private`

#### Scenario: A listed scope Latent cannot use
- **GIVEN** Latent is ready and its scope `wiki pages` needs fixing in its settings, and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake"
- **THEN** the call is refused, the refusal says the agent has no usable scope and tells the agent to tell the user to check the scope in Latent's settings

### Requirement: A search scope that cannot be applied falls back to the text search and says so
When a call of an agent with search scopes has no query, or its scope cannot be searched by meaning (Latent absent, off, not ready, unable to search by meaning, without search scopes or failing), the tool SHALL run today's text search inside the session's read scope, and the result's first line SHALL say that the scope could not be applied and why. A call without a query SHALL NOT be refused for naming no scope, also with several; its line then SHALL name no scope.

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed and the selected agent has `kinetic-read: [Wiki]` and `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake"
- **THEN** the text search runs inside `Wiki`, and the first line says the scope `wiki pages` could not be applied because Latent is not installed

#### Scenario: Latent still indexing
- **GIVEN** Latent is installed and indexing, 1,234 of 5,000 notes done, and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake"
- **THEN** the text search runs, and the first line says it is a text search and the scope could not be applied because Latent is still indexing, with 1,234 of 5,000

#### Scenario: Latent's search fails
- **GIVEN** Latent is ready, lists `wiki pages` as usable, the selected agent lists it, and Latent's search fails
- **WHEN** the agent searches for "delta lake"
- **THEN** the text search runs, and the first line says the scope could not be applied because Latent's search failed

#### Scenario: A tag without a query
- **GIVEN** Latent is ready and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for the tag `#topic` with no query
- **THEN** the tag search runs inside the read scope, and the first line says the search scopes could not be applied because a search in a scope needs a query

#### Scenario: A tag without a query and several scopes
- **GIVEN** the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** the agent searches for the tag `#topic` with no query and no scope
- **THEN** the tag search runs inside the read scope, and the first line says the search scopes could not be applied because a search in a scope needs a query

### Requirement: Chat and agents without search scopes keep the search tool as it is
The search tool of "Chat", of a selected agent without search scopes, and of a note agent started by delegation from "Chat" SHALL have no scope argument, and its description, results and log lines SHALL be the same as without this capability.

#### Scenario: "Chat"
- **GIVEN** "Chat" is selected and Latent has the scopes `wiki pages` and `private`
- **WHEN** a session is created
- **THEN** the search tool has no scope argument and its description names no scope

#### Scenario: A scope given to a tool without scopes
- **GIVEN** "Chat" is selected
- **WHEN** the agent calls the search tool with a scope argument anyway
- **THEN** the search runs as it does without that argument, and no scope is passed to Latent

### Requirement: A scoped search logs its scope outcome
A search by a selected agent with search scopes SHALL add to its `vault-tools` debug line the number of the agent's scopes and the scope outcome: used by default, chosen, or not applied and why. A refused scope SHALL be logged at debug with the kind of refusal. No such line SHALL contain a scope name, the query, an excerpt or a note path.

#### Scenario: A scoped search at debug
- **GIVEN** "Log level" is debug, Latent is ready, and the selected agent has the search scopes `wiki pages` and `wiki sources`
- **WHEN** the agent searches for "delta lake" in the scope `wiki pages`
- **THEN** the `vault-tools` line says the search ran by meaning, that the agent has 2 scopes and that the scope was chosen, and neither `wiki pages` nor the query appears in a log line

#### Scenario: A refused scope at debug
- **GIVEN** "Log level" is debug and the selected agent has the search scopes `wiki pages` and `wiki sources`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the log has a `vault-tools` debug line saying the scope was refused because none was chosen, with no scope name

### Requirement: Chat agents find notes related to a note, a section or a text
The related-notes tool SHALL take exactly one target: a note as a link or vault path, one section as a heading link, or a passage of at most 10,000 characters. It SHALL list the notes closest in meaning (or notes and sections, when asked), one per line as a wikilink with a short excerpt, never a path or a score, at most the limit (10 by default, 50 at most). The target note SHALL never be in the result. No target, both targets or a block link SHALL be refused with a reason.

#### Scenario: Related to a note
- **GIVEN** Latent is ready, and `Wiki/Delta Lake.md` and `Wiki/Iceberg.md` are both about table formats
- **WHEN** the agent asks for notes related to `[[Wiki/Delta Lake]]`
- **THEN** `[[Wiki/Iceberg]]` is among the result's lines, with an excerpt, and `[[Wiki/Delta Lake]]` is not

#### Scenario: Related to a section
- **GIVEN** Latent is ready, and the section "History" of `Wiki/Delta Lake.md` is about the project's origins
- **WHEN** the agent asks for notes related to `[[Wiki/Delta Lake#History]]`
- **THEN** the result lists notes close in meaning to that section, and no line names `Wiki/Delta Lake`

#### Scenario: Related to a passage of text
- **GIVEN** Latent is ready
- **WHEN** the agent asks for notes related to a passage it is about to write
- **THEN** the result lists the notes closest in meaning to the passage

#### Scenario: Sections asked for
- **GIVEN** Latent is ready and finds the section "Goals" of `Projects/Plan.md` close to the target
- **WHEN** the agent asks for related sections
- **THEN** the line names it `[[Projects/Plan#Goals]]`, and a section whose heading repeats an earlier heading of the same name is named by the note's link

#### Scenario: Both targets given
- **WHEN** the agent calls the tool with a note and a text
- **THEN** the call is refused with a reason saying to give exactly one of them, and Latent is not asked

#### Scenario: A heading the note does not have
- **WHEN** the agent asks for notes related to `[[Projects/Plan#Nowhere]]`
- **THEN** the call is refused as reading that link is refused, naming the note's headings

### Requirement: The related-notes tool is offered only while Latent is installed
A chat session created while Latent is installed and turned on SHALL offer the related-notes tool, whatever state Latent's index is in, also when asking Latent for its status fails. A chat session created while Latent is not installed or not turned on SHALL NOT offer it, and every other tool SHALL be offered as before. A session SHALL keep the tools it was created with.

#### Scenario: Latent indexing
- **GIVEN** Latent is installed and still indexing
- **WHEN** a chat session is created
- **THEN** the agent is offered the related-notes tool

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed
- **WHEN** a chat session is created
- **THEN** the related-notes tool is not among the tools the agent is offered, and the read, list and search tools are

#### Scenario: An agent note lists the tool without Latent
- **GIVEN** Latent is not installed, and the selected agent's note lists `vault_related_notes`
- **WHEN** a chat session is created for that agent
- **THEN** the agent does not get the related-notes tool

### Requirement: A related-notes call that Latent cannot run says why
While Latent's index is not ready (starting, indexing, in error, unable to search by meaning), when Latent cannot be reached or its answer fails, and when Latent was turned off after the session started, a related-notes call SHALL answer in one line why, with the indexing progress when Latent gives it, and SHALL tell the agent to use the search tool instead. It SHALL NOT fail with an error.

#### Scenario: Still indexing
- **GIVEN** the session offers the related-notes tool and Latent is indexing, 1,234 of 5,000 notes done
- **WHEN** the agent asks for notes related to a note
- **THEN** the answer is one line saying Latent's index is not ready because it is still indexing, with 1,234 of 5,000, and to use the search tool instead

#### Scenario: The index becomes ready during the session
- **GIVEN** the session was created while Latent was indexing, and Latent is ready now
- **WHEN** the agent asks for notes related to a note
- **THEN** the answer lists related notes

#### Scenario: Latent turned off during the session
- **GIVEN** the session offers the related-notes tool, and the user turned Latent off afterwards
- **WHEN** the agent asks for notes related to a note
- **THEN** the answer says Latent is not installed or not turned on now and to use the search tool instead, and nothing throws

### Requirement: Related notes stay inside the read scope
A related-notes call whose target note is outside the session's read scope SHALL be refused as reading that note is refused, before Latent is asked. Every note in a related-notes result SHALL be inside the session's read scope, and a hit outside it SHALL be left out without being named.

#### Scenario: A target outside the allowed folders
- **GIVEN** "Allowed folders" is `Projects`
- **WHEN** the agent asks for notes related to `[[Private/Salary]]`
- **THEN** the call is refused naming the allowed folders, and Latent is not asked

#### Scenario: Hits outside the agent's read folders
- **GIVEN** the selected agent has `kinetic-read: [Wiki]`, and Latent returns a hit in `Sources`
- **WHEN** the agent asks for notes related to a passage of text
- **THEN** every line is inside `Wiki`, and the `Sources` note is named nowhere in the result

### Requirement: Related notes are candidates, handled like a search by meaning
A related-notes result SHALL begin with a line saying the notes were found by meaning through Latent and are candidates to read before relying on them, or that none was found, and SHALL say when the index does not hold every note yet. Like a search by meaning, it SHALL first wait briefly for notes agents just wrote and say when that wait failed, and SHALL ask once more without the cutoff when the cutoff dropped every candidate, calling those weaker matches, never a third time.

#### Scenario: Candidates
- **GIVEN** Latent is ready and finds related notes
- **WHEN** the agent asks for notes related to a note
- **THEN** the result's first line says these are related notes by meaning from Latent, candidates to read before relying on them

#### Scenario: Weaker matches
- **GIVEN** Latent answers no notes with candidates dropped by its cutoff, and has notes without the cutoff
- **WHEN** the agent asks for notes related to a note
- **THEN** Latent is asked exactly twice, and the result shows those notes as weaker matches

#### Scenario: A page written a moment ago
- **GIVEN** Latent is ready and the agent created `Wiki/Hudi.md` in this turn
- **WHEN** the agent asks for notes related to `[[Wiki/Hudi]]`
- **THEN** Latent is asked to index `Wiki/Hudi.md` before the related notes are looked up, and the result lists related notes

#### Scenario: A partial index
- **GIVEN** Latent answers that its index does not hold every note yet
- **WHEN** the agent asks for related notes
- **THEN** the result has a line saying a note may be missing

### Requirement: A selected agent with search scopes finds related notes inside one of them
For a selected agent with search scopes, the related-notes tool SHALL take a `scope` argument with the search tool's choices, default and refusals, never naming Latent's other scopes, and its first line SHALL name the scope. When Latent cannot apply the scope, the call SHALL answer in one line why and point to the search tool, without looking up related notes outside the scope. Chat and agents without search scopes SHALL get no `scope` argument.

#### Scenario: One scope is the default
- **GIVEN** Latent is ready with a usable scope `wiki pages`, and the selected agent lists only `wiki pages`
- **WHEN** the agent asks for notes related to a note without naming a scope
- **THEN** Latent is asked within `wiki pages` and the agent's read scope, and the first line names `wiki pages`

#### Scenario: Several scopes and none chosen
- **GIVEN** the selected agent lists `wiki pages` and `wiki sources`
- **WHEN** the agent asks for related notes without naming a scope
- **THEN** the call is refused, listing `wiki pages` and `wiki sources`, and Latent is not asked for related notes

#### Scenario: A Latent without search scopes
- **GIVEN** Latent is ready but offers no search scopes, and the selected agent lists `wiki pages`
- **WHEN** the agent asks for related notes
- **THEN** the answer says the scope `wiki pages` was not applied and why, and to use the search tool, and Latent is not asked for related notes

#### Scenario: Chat
- **WHEN** a chat session for "Chat" offers the related-notes tool
- **THEN** the tool has no `scope` argument

### Requirement: Related-notes calls are logged without note content
Each related-notes call SHALL be logged from `vault-tools` at debug with the target kind, whether Latent answered or why not, the hit counts (shown, outside the scope, from the target note), the retry, the wait for written notes, the scope outcome and the duration. A Latent failure turned into an answer SHALL be logged at warn with its kind. No line SHALL contain the target's text, an excerpt, a scope name or note text, nor a note path above debug.

#### Scenario: A call at debug
- **GIVEN** "Log level" is debug, Latent is ready and returns 6 hits for a passage of text, 2 outside the allowed folders
- **WHEN** the agent asks for notes related to that passage
- **THEN** the log has one `vault-tools` line saying the target was a text, Latent answered with 4 results of 6 hits, 2 outside the scope, and the passage appears in no log line

#### Scenario: A failed call at warn
- **GIVEN** Latent is ready but its related lookup fails inside Latent
- **WHEN** the agent asks for related notes
- **THEN** the agent gets one line saying Latent's lookup failed and to use the search tool, and the log has a `vault-tools` warn line naming the kind of failure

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
The appended text SHALL start on its own line: one line break SHALL be added before it when the note or section does not end with one. It SHALL end its own line when more of the note follows or the note ended with a line break; a note without one SHALL stay without one. Before an underlined heading, one blank line SHALL follow, so the heading stays one. Nothing else SHALL be added: the text, its blank lines included, SHALL be written as given (except remote content), in the note's line endings.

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

### Requirement: A create with a name Obsidian cannot use is refused with a valid link
The create tool SHALL refuse, before writing, a new note or new folder whose name holds `* " \ / < > : | ? # ^ [ ]`, starts with a dot, ends with a space or dot, is a Windows reserved name, or is over 255 bytes, on every OS alike. Existing folders SHALL be left alone. The plugin's refusal SHALL show "refused: invalid name", name each refused character once or the rule and where it is, and suggest a valid link.

#### Scenario: A note name with refused characters
- **WHEN** the agent creates `[[Projects/Plan: v2?]]`
- **THEN** nothing is written, the block's row reads "refused: invalid name", and the message starts with "Not a user decision: the plugin refused this call because"
- **AND** it names `:` and `?` once each, says the note name holds them, and suggests `[[Projects/Plan v2]]`

#### Scenario: The suggested link is accepted
- **GIVEN** the agent's create of `[[Projects/Plan: v2?]]` was refused
- **WHEN** the agent creates the suggested `[[Projects/Plan v2]]`
- **THEN** the note `Projects/Plan v2.md` exists with the agent's text

#### Scenario: A link-breaking character
- **WHEN** the agent creates `Notes/Topic [draft]^1.md`
- **THEN** nothing is written, the refusal names `[`, `]` and `^`, and suggests `[[Notes/Topic draft 1]]`, without `.md`

#### Scenario: A new folder with a refused name
- **GIVEN** no folder `Q1:Q2` exists
- **WHEN** the agent creates `Q1:Q2/Plan.md`
- **THEN** nothing is written, the refusal names `:`, says the folder `Q1:Q2` holds it, and suggests `[[Q1 Q2/Plan]]`

#### Scenario: An existing folder is not checked
- **GIVEN** the folder `Ideas [old]` was made by the user and exists in the vault
- **WHEN** the agent creates `Ideas [old]/Plan.md`
- **THEN** the folder's name is not refused, and the note is created if the scope allows it

#### Scenario: A leading dot and a trailing dot or space
- **WHEN** the agent creates `[[Projects/.secret]]`, `[[Projects/Plan.]]` or `Drafts /Plan.md` (the folder `Drafts ` does not exist)
- **THEN** nothing is written, and the refusal names the rule (a leading dot, a trailing dot, a trailing space) and where it is, and suggests `[[Projects/secret]]`, `[[Projects/Plan]]` or `[[Drafts/Plan]]`

#### Scenario: A Windows reserved name
- **WHEN** the agent creates `[[Devices/con]]` or `[[Devices/LPT1.backup]]`
- **THEN** nothing is written and the refusal says the name is reserved on Windows, with no suggested link

#### Scenario: A name that is too long
- **WHEN** the agent creates a note whose name with `.md` is over 255 bytes in UTF-8
- **THEN** nothing is written and the refusal says the name is too long and gives the limit, with no suggested link

#### Scenario: Bare link text with a bar
- **WHEN** the agent creates `Plan|v2`, without brackets and without `.md`
- **THEN** nothing is written, the refusal names `|` in the note name and suggests `[[Plan v2]]`, and no note `Plan` is created

#### Scenario: An empty heading in a create link
- **GIVEN** no note resolves from `[[C]]`
- **WHEN** the agent creates `[[C#]]`
- **THEN** nothing is written, the refusal names `#` in the note name and suggests `[[C]]`, and no note `C` is created

#### Scenario: The refusal is logged once at warn
- **WHEN** the agent creates `[[Projects/Plan: v2?]]` with some text
- **THEN** the log has one `vault-tools` warn line naming `invalid name`, `vault_create_note` and the path, no error line, and no line holds the note's text

### Requirement: The agent renames or moves a note
While "Agents can change notes" is on, a chat agent SHALL be able to rename a Markdown note or move it to another folder, as Obsidian's own rename does, without an approval card. A new place given as a link with a folder, or as a vault path, SHALL be taken from the vault root; a link without a folder SHALL rename the note in its current folder. Missing folders SHALL be created. The result SHALL name the old and the new link.

#### Scenario: Rename in place
- **GIVEN** `Projects/Plan.md` exists and "Default location for new notes" is the folder `Inbox`
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap]]`
- **THEN** no card opens, the note is at `Projects/Roadmap.md` with its text unchanged, nothing is at `Projects/Plan.md` or in `Inbox`, and the agent is told that `[[Projects/Plan]]` is now `[[Projects/Roadmap]]`

#### Scenario: Move into a new folder
- **GIVEN** `Inbox/Plan.md` exists and there is no folder `Projects/2027`
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/2027/Plan]]`
- **THEN** the folder is created and the note is at `Projects/2027/Plan.md`

#### Scenario: A vault path without a folder is the vault root
- **GIVEN** `Projects/Plan.md` exists
- **WHEN** the agent moves it to `Plan.md`
- **THEN** the note is at `Plan.md` in the vault root, and the result names `[[Plan]]`

#### Scenario: Only the case changes
- **GIVEN** `Projects/plan.md` exists
- **WHEN** the agent moves `[[Projects/plan]]` to `[[Plan]]`
- **THEN** the note is at `Projects/Plan.md` with its text unchanged, also on a file system that ignores case

#### Scenario: The new name also fits a note elsewhere
- **GIVEN** `Projects/Plan.md` and `Archive/Roadmap.md` exist
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap]]`
- **THEN** the note is at `Projects/Roadmap.md`, `Archive/Roadmap.md` is unchanged, and the result names `[[Projects/Roadmap]]`

#### Scenario: Display text in the new link
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap|Our roadmap]]`
- **THEN** the note is at `Projects/Roadmap.md`, and the result says the display text was dropped

### Requirement: A move that cannot be done is refused and moves nothing
A move SHALL be refused as a plugin refusal, moving nothing and creating no folder, when the note does not exist, the new place is its current one, is taken by another note or folder in any case, names only a folder, has a heading or block, or lies under a folder that exists with a different case. A new name SHALL be refused as for a create; a name the note keeps SHALL NOT be checked.

#### Scenario: The new place is taken
- **GIVEN** `Inbox/Plan.md` and `Projects/Plan.md` exist
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/Plan]]`
- **THEN** both notes are unchanged, the block's row reads "refused: note exists", and the agent is told that `[[Projects/Plan]]` exists and to give another name or folder

#### Scenario: A missing note
- **WHEN** the agent moves `[[Missing]]`, and no note resolves from it
- **THEN** the block's row reads "refused: note missing" and the agent is told to search for the note

#### Scenario: The same place
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Plan]]`, and the note is `Projects/Plan.md`
- **THEN** the block's row reads "refused: nothing to change"

#### Scenario: A folder as the new place
- **GIVEN** the folder `Archive` exists
- **WHEN** the agent moves `[[Projects/Plan]]` to `Archive` or `Archive/`, without brackets
- **THEN** nothing is moved, the block's row reads "refused: is a folder", and the agent is told to give `[[Archive/Plan]]` to move the note there

#### Scenario: A new name Obsidian cannot use
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Plan: v2?]]`
- **THEN** nothing is moved, the block's row reads "refused: invalid name", and the refusal names `:` and `?` and suggests `[[Projects/Plan v2]]`

#### Scenario: A kept name is not checked
- **GIVEN** the user's note `Inbox/Topic [draft].md` exists
- **WHEN** the agent moves `Inbox/Topic [draft].md` to `Projects/Topic [draft].md`
- **THEN** the note is moved

#### Scenario: A heading in the new link
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Roadmap#Goals]]`
- **THEN** nothing is moved and the agent is told that a note's new link takes no heading

### Requirement: A move is checked at both places
A move SHALL be refused while "Agents can change notes" is off. Then the note's current place, and after it the new place, SHALL each be checked against the read scope and then the write scope, with the selected agent's folders, as an edit is, before the plugin says whether anything exists at the new place. A sub-agent's move SHALL be checked the same way.

#### Scenario: Out of the writable folders
- **GIVEN** "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent moves `[[Wiki/test/raw/Source]]` to `[[Wiki/test/pages/Source]]`
- **THEN** nothing is moved, and the call is refused with "refused: writable", naming `[[Wiki/test/raw/Source]]`

#### Scenario: Into a folder that is not writable
- **GIVEN** "Writable folders" holds `Wiki/test/pages`
- **WHEN** the agent moves `[[Wiki/test/pages/Topic]]` to `[[Archive/Topic]]`
- **THEN** nothing is moved, and the call is refused with "refused: writable", naming `[[Archive/Topic]]` and the writable folders, and telling the agent to ask the user

#### Scenario: A taken place outside the read scope is not given away
- **GIVEN** "Allowed folders" holds `Projects`, and `Private/Plan.md` exists
- **WHEN** the agent moves `[[Projects/Plan]]` to `[[Private/Plan]]`
- **THEN** the call is refused with "refused: allowed", and the message does not say that the note exists

#### Scenario: Into the Kinetic folder
- **GIVEN** "Kinetic folder" is `Kinetic` and "Allowed folders" does not open it
- **WHEN** the agent moves `[[Projects/Helper]]` to `[[Kinetic/agents/Helper]]`
- **THEN** the call is refused with "refused: kinetic folder"

#### Scenario: Note changes off
- **GIVEN** a conversation whose session has the write tools, and the user turned "Agents can change notes" off
- **WHEN** the agent moves a note
- **THEN** the call is refused with "refused: note changes off" and nothing is moved

### Requirement: Obsidian updates the links to a moved note
Links to a moved note SHALL be left to Obsidian and its setting "Automatically update internal links", also in notes outside the allowed or writable folders. While the setting is off and links would change, Obsidian's own dialog SHALL ask, and the call SHALL wait for the answer; the note is already moved by then. The result SHALL say whether links in other notes were updated, still work, or still use the old name, with a count of notes but no name; when that is not known, it SHALL say so.

#### Scenario: The setting is on
- **GIVEN** "Automatically update internal links" is on, and 3 notes link to `[[Plan]]`, the note `Projects/Plan.md`
- **WHEN** the agent moves it to `[[Roadmap]]`
- **THEN** no dialog opens, the links in the 3 notes open `Projects/Roadmap.md`, and the agent is told that Obsidian updated the links in 3 notes

#### Scenario: The dialog, links updated
- **GIVEN** the setting is off and a note links to `[[Plan]]`
- **WHEN** the agent renames that note and the user chooses "Just once" in Obsidian's dialog
- **THEN** the call ends after the answer, and the agent is told that Obsidian updated the links in 1 note

#### Scenario: The dialog, links not updated
- **GIVEN** the setting is off and a note links to `[[Plan]]`
- **WHEN** the agent renames that note and the user chooses "Do not update" or closes the dialog
- **THEN** the note keeps its new name, and the agent is told that links in 1 note still use the old name, that Obsidian did not update them, and to change them only if the user asks

#### Scenario: Links that keep working
- **GIVEN** a note links to `[[Plan]]`, and `Inbox/Plan.md` is the only note of that name
- **WHEN** the agent moves it to `[[Projects/Plan]]`
- **THEN** no dialog opens and the agent is told that the links to it still work

#### Scenario: A linking note outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, the setting is on, and `Private/Diary.md` links to `[[Plan]]`
- **WHEN** the agent renames `Projects/Plan.md`
- **THEN** the link in `Private/Diary.md` is updated, and the result counts 1 note and does not contain "Diary" or "Private"

#### Scenario: The turn is stopped while the dialog is open
- **GIVEN** Obsidian's dialog is open after an agent's move
- **WHEN** the user stops the reply
- **THEN** the note stays at its new place, the dialog still decides about the links, and Changed notes lists the move

### Requirement: Moves and other writes to a note run one after another
A move SHALL run after the writes to the note and to its new place that the agents started before it, and writes to either place started after it SHALL wait for it to end. Two moves in opposite directions, or a change of case only, SHALL NOT block each other for good. Writes to other notes SHALL NOT wait.

#### Scenario: An edit and a move in one step
- **WHEN** the agent edits `[[Inbox/Plan]]` and moves it to `[[Projects/Plan]]` in one step, in this order
- **THEN** both calls succeed, and `Projects/Plan.md` holds the edited text

#### Scenario: A move and an edit of the old link in one step
- **WHEN** the agent moves `[[Inbox/Plan]]` to `[[Projects/Plan]]` and, in the same step, then edits `[[Inbox/Plan]]`
- **THEN** the move succeeds, and the edit is refused because no note exists at `[[Inbox/Plan]]`

#### Scenario: Opposite moves
- **GIVEN** `A/Plan.md` exists and `B/Plan.md` does not
- **WHEN** two agents at once move `[[A/Plan]]` to `[[B/Plan]]` and `[[B/Plan]]` to `[[A/Plan]]`
- **THEN** both calls end

### Requirement: A move joins the note's open review
An applied move SHALL join the conversation's open review of the note, or open one, at the note's new place, as soon as the note is moved. The reply that made it SHALL list the note with the place it was moved from. Open reviews other conversations have of the note SHALL follow it. Accept SHALL close the move and leave the note where it is. A move SHALL mark no line in the editor. A search by meaning SHALL wait for a note just moved as for a note just written.

#### Scenario: A move and an edit in one reply
- **GIVEN** one reply edited `Inbox/Plan.md` and then moved it to `Projects/Plan.md`
- **THEN** the conversation has one open review, of `Projects/Plan.md`, and the reply lists it once, moved from `Inbox/Plan`
- **AND** only the edited lines are marked in the editor

#### Scenario: Accept a move
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`
- **WHEN** the user accepts the review
- **THEN** the note stays at `Projects/Plan.md` and no change of it is open

#### Scenario: A sub-agent's move
- **GIVEN** the user allowed a sub-agent start
- **WHEN** the sub-agent moves a note
- **THEN** the move is listed in the conversation that started the sub-agent

### Requirement: Decline moves a moved note back
Declining a move SHALL first take back the declined text changes, then move the note back to where it was before the oldest declined move, as Obsidian's own rename does, creating that folder again if it is gone. A notice SHALL say where the note is back. Declining a note the agent created SHALL move it to the trash from where it is now, instead of moving it back.

#### Scenario: Decline a move
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and Obsidian updated the links
- **WHEN** the user declines the review
- **THEN** the note is at `Inbox/Plan.md`, the links to it open it once Obsidian updated them again, the review is closed, and a notice says "Plan" was moved back to `Inbox`

#### Scenario: Decline an edit and a move
- **GIVEN** one reply changed "Status: draft" to "Status: final" in `Inbox/Plan.md` and moved it to `Projects/Plan.md`, and the user then added "Owner: Kim"
- **WHEN** the user declines that reply
- **THEN** the note is at `Inbox/Plan.md` and holds "Status: draft" and "Owner: Kim"

#### Scenario: Outside the folders since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user then set "Writable folders" to `Projects`
- **WHEN** the user declines the review
- **THEN** the note is moved back to `Inbox/Plan.md`

#### Scenario: A note the agent created and moved
- **GIVEN** the agent created `Inbox/Ideas.md` and moved it to `Projects/Ideas.md`, and the user did not edit it
- **WHEN** the user declines the review
- **THEN** the note is in the trash, and nothing is at `Inbox/Ideas.md`

### Requirement: A move back overwrites nothing and keeps a move made since
When the old place is taken, a declined move SHALL NOT be taken back: the note SHALL stay, a notice SHALL say so, and the move SHALL stay open. When the note was moved again since, by the user or in another conversation, it SHALL stay there, a notice SHALL say that it was moved again, not by whom, and the move SHALL close; a folder the user renamed SHALL NOT count as such a move. Declined text changes SHALL be taken back in either case. "Overwrite my edits" SHALL change none of this.

#### Scenario: The old place is taken
- **GIVEN** the agent edited `Inbox/Plan.md` and moved it to `Projects/Plan.md`, and the user then created a new `Inbox/Plan.md`
- **WHEN** the user declines the review
- **THEN** the edit is taken back, both notes stay where they are, the new `Inbox/Plan.md` is unchanged, and a notice says the note was not moved back because `Inbox/Plan` exists
- **AND** the move stays listed, and declining it again after the user removed the new note moves it back

#### Scenario: The user moved the note since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user then moved it to `Archive/Plan.md`
- **WHEN** the user declines the review
- **THEN** the note stays at `Archive/Plan.md`, a notice says "Plan" was moved again since and stays where it is, and no change of it is open

#### Scenario: Another conversation's agent moved the note since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md` in one conversation, and then to `Archive/Plan.md` in another
- **WHEN** the user declines the review in the first conversation
- **THEN** the note stays at `Archive/Plan.md`, the notice says it was moved again since and does not say that the user moved it, and the other conversation's move is still open

#### Scenario: The user renamed the folder since
- **GIVEN** the agent moved `Inbox/Plan.md` to `Projects/Plan.md`, and the user then renamed the folder `Projects` to `Work`
- **WHEN** the user declines the review
- **THEN** the note is moved back to `Inbox/Plan.md`

### Requirement: Links Obsidian updates do not count as the user's edits
When Obsidian updates links for an agent's move, or for a Decline that moves a note back, those links SHALL NOT count as the user's edits in any note with an open review, in any conversation, nor in the moved note itself. A Decline SHALL keep the updated links. When such a note changed in another way during the update, the links MAY count as the user's edits, so that Decline asks rather than loses text.

#### Scenario: A created note with an updated link
- **GIVEN** one reply created `Projects/Ideas.md` with a link `[[Plan]]` and then renamed `Projects/Plan.md` to `Projects/Roadmap.md`, Obsidian updated the link to `[[Roadmap]]`, and the user edited nothing
- **WHEN** the user declines the reply's changes in `Projects/Ideas.md`
- **THEN** no dialog asks about edits, and `Projects/Ideas.md` is in the trash

#### Scenario: An edited line with an updated link
- **GIVEN** the agent changed "Draft, see [[Plan]]" to "Final, see [[Plan]]" in `Projects/Log.md` and then renamed `Projects/Plan.md` to `Projects/Roadmap.md`, and Obsidian updated the link
- **WHEN** the user declines the agent's changes in `Projects/Log.md` only
- **THEN** no dialog asks about edits, and the line is "Draft, see [[Roadmap]]"

#### Scenario: An updated link and the user's own edit
- **GIVEN** the agent changed "Draft, see [[Plan]]" to "Final, see [[Plan]]" in `Projects/Log.md`, renamed `Projects/Plan.md` to `Projects/Roadmap.md`, Obsidian updated the link, and the user then changed the line to "Final (checked), see [[Roadmap]]"
- **WHEN** the user declines the agent's changes in `Projects/Log.md`
- **THEN** before anything is reverted, the user is asked to keep or overwrite their edits in `Projects/Log.md`

#### Scenario: Another change during the update
- **GIVEN** the agent created `Projects/Ideas.md` with a link `[[Plan]]` and renamed that note, and a sync added a line to `Projects/Ideas.md` while Obsidian's dialog was open
- **WHEN** the user declines the changes in `Projects/Ideas.md`
- **THEN** the user is asked before the note goes to the trash

### Requirement: Declining one reply's move keeps a later reply's move
When a later reply moved the note again, declining an earlier reply's move SHALL leave the note where the later reply put it, and a notice SHALL say so. Declining the later reply afterwards SHALL move the note to where it was before the earlier reply. Declining the later reply first SHALL move the note to where the earlier reply put it.

#### Scenario: The earlier reply first
- **GIVEN** the first reply moved `Inbox/Plan.md` to `Projects/Plan.md`, and the second moved it to `Archive/Plan.md`
- **WHEN** the user declines the first reply, then the second
- **THEN** after the first decline the note is still at `Archive/Plan.md`, and after the second it is at `Inbox/Plan.md`

#### Scenario: The later reply first
- **GIVEN** the first reply moved `Inbox/Plan.md` to `Projects/Plan.md`, and the second moved it to `Archive/Plan.md`
- **WHEN** the user declines the second reply
- **THEN** the note is at `Projects/Plan.md`, and the first reply's move is still open

### Requirement: Declining several notes frees places before notes are moved back
When a decline of a reply or of all changes cannot move a note back because another note it also declines is at the old place, it SHALL try again once that other note is gone or moved, before the one notice sums up.

#### Scenario: A new note at the old place
- **GIVEN** one reply moved `Projects/Plan.md` to `Archive/Plan.md` and then created a new `Projects/Plan.md`
- **WHEN** the user declines that reply
- **THEN** the created note is in the trash, the moved note is back at `Projects/Plan.md`, and no change of that reply is open

### Requirement: The move tool's description says when to use it
The description of `vault_move_note` SHALL say that it renames a note or moves it to another folder, how a link with and without a folder is taken, to use it instead of creating a copy, that Obsidian handles the links to the note, and that it does not move folders. The description of `vault_create_note` SHALL point to it for renaming or moving a note.

#### Scenario: The descriptions
- **WHEN** a chat session with the write tools is created
- **THEN** the description of `vault_move_note` says to use it instead of creating a copy and that Obsidian handles links, and the description of `vault_create_note` names `vault_move_note`

### Requirement: Moves are logged without note content
Moves SHALL be logged from `vault-tools`: at info an applied move (tool, old and new path, what became of the links with a count), and a move taken back by a decline or left because of a later move; at warn a refused move and a move back refused because the old place is taken; at error a move or link update that failed; at debug that the note is moved, and how many reviewed notes got updated links. No line SHALL contain note text or the path of a note that links to the moved one.

#### Scenario: An applied move
- **WHEN** the agent moves `Inbox/Plan.md` to `Projects/Plan.md` and Obsidian updates links in 3 notes
- **THEN** the log has a `vault-tools` info line naming `vault_move_note`, both paths, "updated" and 3, and none of the 3 notes

#### Scenario: A move back that is refused
- **WHEN** a decline cannot move `Projects/Plan.md` back because `Inbox/Plan.md` exists
- **THEN** the log has a `vault-tools` warn line naming both paths

#### Scenario: Obsidian fails after the move
- **WHEN** the note is moved, and Obsidian then fails while it updates links
- **THEN** the log has an error line, the move is listed in Changed notes, and the agent is told that the note was moved and that it is not known whether the links were updated

### Requirement: A note the agent writes gains nothing that loads from outside the vault
After an agent's create, edit or append, Obsidian SHALL load nothing from outside the vault, without a click, that it did not load for the note before. This SHALL hold in both views and for the whole note, also when a write only completes or uncovers something, or several writes make it together. What might load SHALL be treated as if it did. What an embedded note or canvas loads by itself, and what a base view the user set up loads, SHALL NOT count.

#### Scenario: An edit adds an image from the web
- **GIVEN** `Projects/Plan.md` contains "Chart: none" once
- **WHEN** the agent replaces it with `Chart: ![Sales](https://cdn.example.com/sales.png)`
- **THEN** the note holds `Chart: [Sales (cdn.example.com)](https://cdn.example.com/sales.png)`, and showing the note makes no request

#### Scenario: One character turns a link into an image
- **GIVEN** a note holds the link `[Sales](https://cdn.example.com/sales.png)`
- **WHEN** the agent edits it so that an exclamation mark stands before the link
- **THEN** the note holds a link, not an image, and showing it makes no request

#### Scenario: An image made by two writes
- **GIVEN** the agent appended `![Sales][1]` to a note
- **WHEN** it then appends `[1]: https://cdn.example.com/sales.png`
- **THEN** `Sales` shows as a link, and showing the note makes no request

#### Scenario: A write that takes the code around an image away
- **GIVEN** the agent wrote an image from the web inside a fenced code block, as an example
- **WHEN** it removes the line that opens the code block
- **THEN** the image is written as a link

#### Scenario: An embedded note with an image of the user
- **GIVEN** the user's note `Trips/Rome.md` holds an image from the web
- **WHEN** the agent creates a note with `![[Trips/Rome]]`
- **THEN** the note holds the embed as given, and the image shows inside it as in `Trips/Rome.md`

#### Scenario: A sub-agent writes
- **WHEN** a sub-agent creates a note with an image from the web
- **THEN** the note holds a link instead, as for the agent that started it

### Requirement: What loads nothing from outside the vault is written as given
A write SHALL change only content that could load from outside the vault; the rest of the agent's text SHALL be written as given. Addresses on the web, on another computer and outside the vault on this one SHALL count as outside. Vault images, embeds of vault files other than bases, `data:` images, and links, which load only on a click, SHALL stay as the agent wrote them.

#### Scenario: A vault image stays
- **WHEN** the agent creates a note with `![[chart.png]]`, `![Chart](Assets/chart.png)` and an ordinary link to `https://example.com`
- **THEN** the note holds all three exactly as given, and both images show

### Requirement: An image from the web the agent writes becomes a link that names its host
An image with an `http` or `https` address that an agent's write adds SHALL be written as a link to the same address, with the alternative text and the host as its text, e.g. "Sales chart (cdn.example.com)", and "Image (cdn.example.com)" without an alternative text. The size in the alternative text SHALL be left out, and a title SHALL stay. The address SHALL be kept exactly as written.

#### Scenario: Without alternative text and with a size
- **WHEN** the agent writes `![](https://cdn.example.com/a.png)` and `![Map|300](https://cdn.example.com/b.png)`
- **THEN** the note holds `[Image (cdn.example.com)](https://cdn.example.com/a.png)` and `[Map (cdn.example.com)](https://cdn.example.com/b.png)`

#### Scenario: In a table, a callout and a list
- **WHEN** the agent writes an image from the web in a table cell, in a callout and in a list item
- **THEN** each is a link at its place, and the table, the callout and the list keep their form

#### Scenario: A video written as an image
- **WHEN** the agent writes `![Talk](https://video.example.com/talk.mp4)`
- **THEN** the note holds `[Talk (video.example.com)](https://video.example.com/talk.mp4)`

### Requirement: Images in links, by reference or in an unclear form lose their image too
An image from the web inside a link SHALL become the text of that link: its alternative text, or "Image" and the host. An image by reference, one with an address that is not plainly `http` or `https`, and one whose parts cannot be told apart with certainty SHALL become an ordinary link or text, without the host.

#### Scenario: A badge
- **WHEN** the agent writes `[![Build](https://ci.example.com/b.svg)](https://ci.example.com/runs)`
- **THEN** the note holds `[Build](https://ci.example.com/runs)`

#### Scenario: An address in another spelling
- **WHEN** the agent writes an image whose address is a web address only after its escapes or character codes are read
- **THEN** it is written as a link, not as an image

### Requirement: HTML the agent writes loads nothing from outside the vault
In HTML that an agent's write adds, an `img`, `iframe`, `video` or `audio` element whose own address is an `http` or `https` address SHALL be written as a link with the alternative text, or "Image", "Frame", "Video" or "Audio", and the host. Any other HTML element that could load something, or that Obsidian would treat as a formula, a diagram or an embed, SHALL be written so that it shows as text.

#### Scenario: An HTML image in a centred block
- **WHEN** the agent writes `<div align="center"><img src="https://cdn.example.com/a.png" alt="Logo"></div>`
- **THEN** the note shows the link "Logo (cdn.example.com)" in a centred block, and showing it makes no request

#### Scenario: A style with an address
- **WHEN** the agent writes an element whose style names an address on the web
- **THEN** the element shows as text, and showing the note makes no request

### Requirement: Plain HTML the agent writes stays
An HTML element that an agent's write adds SHALL stay as given when it has no attributes, or only attributes that cannot hold an address outside the vault: plain values such as a width or an alignment, a link's address, a style of plain values, a title, or the vault path of an image. An element with any other attribute, a class included, SHALL show as text.

#### Scenario: Plain formatting stays
- **WHEN** the agent writes `H<sub>2</sub>O`, `<br>` and `<span style="color: red">late</span>`
- **THEN** the note holds them exactly as given

#### Scenario: An element with a class
- **WHEN** the agent writes `<div class="note">Hello</div>`
- **THEN** the opening tag shows as text in the note

#### Scenario: A comparison in a formula
- **WHEN** the agent writes `$a<b$` and "if x<y then"
- **THEN** the note holds both exactly as given, and the formula is drawn

### Requirement: A formula the agent writes is drawn only when the plugin knows its commands
A formula that an agent's write adds or changes and that holds a command the chat does not draw either SHALL be written as code, with its dollar signs, so the note shows its source: as inline code, or as a code block when it stands on its own lines. Where the bounds of the formula are not certain, a space SHALL be written after the command's backslash instead, so that the command has no effect. Formulas of known commands SHALL stay as given.

#### Scenario: An ordinary formula
- **WHEN** the agent writes `$\frac{a}{b}$`
- **THEN** the note holds it as given, and it is drawn

#### Scenario: A command the plugin does not know
- **WHEN** the agent writes `The salt $\ce{NaCl}$ dissolves`
- **THEN** the note holds `$\ce{NaCl}$` as inline code, and the result says that one formula was written as code

#### Scenario: A formula of the user
- **GIVEN** a note holds the user's formula `$\ce{H2O}$`
- **WHEN** the agent edits another line of the note
- **THEN** the user's formula is unchanged

#### Scenario: A path with backslashes
- **WHEN** the agent writes "Open C:\Users\Kim" into a paragraph without a dollar sign, in a note without a formula on its own lines
- **THEN** the note holds it as given

### Requirement: A diagram, base block or embedded base the agent writes cannot load from the web
A Mermaid block that an agent's write adds or changes so that it names, or could name, a web address SHALL be written as a plain code block with the same content. Every other Mermaid block SHALL stay and be drawn. A `base` block that an agent's write adds or changes SHALL be written as a plain code block with the same content. An embed of a `.base` file that an agent's write adds SHALL be written as a link to that file, whatever the base shows.

#### Scenario: A diagram without an address
- **WHEN** the agent writes a Mermaid flowchart of three steps
- **THEN** the note draws the diagram

#### Scenario: A diagram with a web address
- **WHEN** the agent writes a Mermaid flowchart that names a web address
- **THEN** the note shows the diagram's source as code, and showing it makes no request

#### Scenario: A base block
- **WHEN** the agent writes a `base` block with a table view
- **THEN** the note shows the block's source as code, and the result says that one block was written as code

#### Scenario: An embedded base
- **GIVEN** the vault has `Reading.base`, whose view "Covers" shows a property of each note as its picture
- **WHEN** the agent creates a note with `![[Reading.base#Covers]]`
- **THEN** the note holds `[[Reading.base#Covers]]`, showing it makes no request, and the result says that one embed of a base was written as a link

#### Scenario: The user's embedded base
- **GIVEN** a note holds the user's `![[Reading.base]]`
- **WHEN** the agent edits another line of the note
- **THEN** the embed is unchanged and still shows the base

#### Scenario: The user's base block
- **GIVEN** a note holds a `base` block of the user
- **WHEN** the agent edits another line of the note
- **THEN** the block is unchanged and still live

### Requirement: Code the agent writes stays as it wrote it
Text inside a fenced code block or an inline code span that Obsidian certainly shows as code, in reading view and in Live Preview, SHALL be written as given, also when it holds an image, HTML or a formula. A code block that starts at the beginning of a line, or at the text of the list item it belongs to, and that is closed the same way SHALL count as certain while nothing before it in the note could change what it is. Text in any other code SHALL be treated like text outside code.

#### Scenario: An example of Markdown
- **WHEN** the agent creates a note with a fenced code block that holds `![Alt](https://example.com/a.png)` and `<img src="https://example.com/a.png">`
- **THEN** the note holds the code block exactly as given

#### Scenario: Code in a list item
- **WHEN** the agent writes a list item with a fenced HTML example, indented to the item's text
- **THEN** the note holds the example exactly as given

#### Scenario: A code block that is never closed
- **WHEN** the agent writes a line that opens a code block, then an image from the web, and no closing line
- **THEN** the image is written as a link

### Requirement: Remote content that was in the note before stays
An image, an HTML element, a formula or a block that loads from outside the vault and was in the same note before the agent's write SHALL stay exactly as it was. A write that adds another one with the same address SHALL have the added one changed. An element that the write turns into one that loads SHALL count as added, also when part of it is the user's text.

#### Scenario: The user's own image
- **GIVEN** a note holds the user's image `![Trip](https://photos.example.com/1.jpg)`
- **WHEN** the agent appends a line to the note
- **THEN** the user's image is unchanged and still shows

#### Scenario: The agent rewrites the paragraph around it
- **GIVEN** a paragraph holds the user's image from the web
- **WHEN** the agent replaces the paragraph by a new text with the same image
- **THEN** the image is still an image

#### Scenario: The user's reference gets an address from the agent
- **GIVEN** a note holds the user's text `![Trip][trip]` and no address for `trip`
- **WHEN** the agent adds `[trip]: https://photos.example.com/1.jpg`
- **THEN** `Trip` shows as a link, and showing the note makes no request

### Requirement: The agent and the user are told what a write changed
When a write changed remote content, its result SHALL say how many images, embedded bases, HTML elements, formulas and blocks were written as links, text or code, and that the note's text differs there from the text the agent sent, without naming an address or host. The result SHALL show in the call's tool block. When nothing was changed, the result SHALL be as before.

#### Scenario: Two images and a formula
- **WHEN** the agent creates a note with two images from the web and one formula with an unknown command
- **THEN** the result says that 2 images were written as links and 1 formula as code, and that the note differs there from the text that was sent

#### Scenario: The agent edits the line again from memory
- **GIVEN** an image the agent sent was written as a link
- **WHEN** the agent edits the note with the image as the passage to replace
- **THEN** nothing is written, and the agent is told to read the note again

### Requirement: The log counts what a write changed, without its content
When a write changed remote content, its info line from `vault-tools` SHALL also hold how many pieces were changed. A write refused because its text could not be made safe SHALL be logged at warn with the tool, the path and "remote content". No log line, at any level, SHALL hold an address, a host, an alternative text, a formula or any other part of the text.

#### Scenario: An edit that changed two pieces
- **WHEN** the agent edits `Projects/Plan.md`, and one image from the web and one formula in its text are changed
- **THEN** the info line of the edit says that 2 pieces were changed, and no log line holds the image's address, its host or its alternative text

### Requirement: The write tools say what becomes of remote content
The descriptions of `vault_create_note`, `vault_edit_note` and `vault_append_note` SHALL say that images from the web and embeds of bases are written as links, and that other content that would load from the web, and formulas with unusual commands, are written as text or code.

#### Scenario: The write tool definitions
- **WHEN** the vault tools are offered to a chat session
- **THEN** the descriptions of the three tools say that images from the web are written as links

### Requirement: A write that cannot be made safe is refused
When the plugin cannot make the text safe, or the note would be too large afterwards, nothing SHALL be written, and the agent SHALL be told why. The block's row SHALL read "refused: remote content" or "refused: too large".

#### Scenario: The check fails
- **WHEN** the check of an agent's text fails for any reason
- **THEN** the note is unchanged, the row reads "refused: remote content", and the agent is told to leave the remote content out

### Requirement: A write that would only add remote content changes nothing
When the note's text after the check is the same as before the write, because all the write would have done is make something load, nothing SHALL be written and nothing SHALL be added to the note's review. The agent SHALL be told that the note is unchanged and why, and the block's row SHALL read "refused: remote content".

#### Scenario: Only an exclamation mark
- **GIVEN** a note holds `[Sales][1]` and `[1]: https://cdn.example.com/sales.png`
- **WHEN** the agent edits it so that an exclamation mark stands before `[Sales][1]`
- **THEN** the note is unchanged, no change is listed for review, and the agent is told that the note is unchanged because the edit would only have made it load content from the web

### Requirement: A decline makes nothing the agent wrote load
Declining one reply's changes SHALL NOT make text that a later reply wrote load something from outside the vault: such a piece SHALL be written as a link, text or code, as in a write. Text the note held before the declined changes SHALL come back exactly. When the check fails, the decline SHALL fail as a whole: the note SHALL stay as it is, and its changes SHALL stay open for review.

#### Scenario: The code block goes, the example stays
- **GIVEN** the first reply put a paragraph of `Projects/Plan.md` into a code block, and the second reply wrote an image from the web into that code
- **WHEN** the user declines the first reply
- **THEN** the image is a link, and showing the note makes no request

#### Scenario: The check fails in a decline
- **GIVEN** two replies changed `Projects/Plan.md`
- **WHEN** the user declines the first reply and the check fails for any reason
- **THEN** the note is unchanged, and both replies' changes are still open

#### Scenario: The user's image comes back
- **GIVEN** the agent removed the user's image from the web from a note
- **WHEN** the user declines that change
- **THEN** the note holds the user's image exactly as before
