# Spec Delta

## MODIFIED Requirements

### Requirement: Insert puts the reply into an open note
Clicking Insert SHALL insert the reply's Markdown source into an open note at that note's cursor, on lines of its own. When no note is open, it SHALL insert nothing and show a notice reporting that no note is open. Remote content SHALL follow the rules for a note the agent writes (`vault-tools`), for the whole note and as one undo step, and the notice SHALL say what was changed.

#### Scenario: Insert into the open note
- **GIVEN** exactly one note is open and its cursor is at the end of a paragraph
- **WHEN** the user clicks Insert on a completed reply
- **THEN** the reply's Markdown source is inserted at the cursor, starting on a new line and followed by a line break

#### Scenario: No note open
- **GIVEN** no note is open
- **WHEN** the user clicks Insert
- **THEN** nothing is inserted and a notice reports that no note is open

#### Scenario: Insert a reply with an image from the web
- **GIVEN** a note is open that holds the user's image `![Trip](https://photos.example.com/1.jpg)`
- **WHEN** the user clicks Insert on a reply that holds `![Sales](https://cdn.example.com/sales.png)`
- **THEN** `[Sales (cdn.example.com)](https://cdn.example.com/sales.png)` is inserted, the user's image is unchanged, and the notice says that 1 image was written as a link

#### Scenario: Insert over a selection with the user's image
- **GIVEN** the selected text in the open note holds the user's image from the web
- **WHEN** the user clicks Insert on a reply
- **THEN** the selected text and its image are unchanged, and the reply is inserted at the cursor

### Requirement: Copy and Insert use only the reply's own text
Copy and Insert SHALL use the reply's text as Markdown source: the text the agent wrote, with separate parts joined by a blank line, and with vault paths and links to notes as the reply shows them, each as a link to the note's full path with its label. Only Insert SHALL change remote content. They SHALL NOT include tool or sub-agent blocks, reasoning, or the reply's cancel, error or interrupted note. A reply that has no text of its own SHALL NOT show Copy or Insert.

#### Scenario: Reply with a tool call
- **GIVEN** a completed reply shows text, a tool block, then more text
- **WHEN** the user clicks Copy
- **THEN** the clipboard holds the two texts separated by a blank line, and nothing of the tool block

#### Scenario: Cancelled reply with text
- **GIVEN** a reply was cancelled after a paragraph streamed
- **WHEN** the user clicks Insert
- **THEN** only the paragraph is inserted, without the cancel note

#### Scenario: Reply with only a note
- **GIVEN** a reply was cancelled before any text arrived
- **THEN** it shows no Copy or Insert button

#### Scenario: Reply with a vault path
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo", and a completed reply says "see `Tools/File Formats/Pipapo.md`" and "[[Tools/File Formats/Pipapo]]"
- **WHEN** the user clicks Copy, or Insert into an open note
- **THEN** the text holds "see [[Tools/File Formats/Pipapo|Pipapo]]" and "[[Tools/File Formats/Pipapo|Pipapo]]"
- **AND** the saved reply still holds the agent's text

#### Scenario: Reply with a Markdown link labelled with its own path
- **GIVEN** the vault has `Projects/Plan.md` and no other note named "Plan", and a completed reply says "[Projects/Plan.md](Projects/Plan.md)" and "[the plan](Projects/Plan.md)"
- **WHEN** the user clicks Copy
- **THEN** the text holds "[[Projects/Plan|Plan]]" and "[the plan](Projects/Plan.md)"

#### Scenario: Reply with a code block
- **GIVEN** a completed reply has a fenced code block holding `Projects/Plan.md`
- **WHEN** the user clicks Copy
- **THEN** the code block is copied unchanged

#### Scenario: Copy a reply with an image from the web
- **GIVEN** a completed reply holds `![Sales](https://cdn.example.com/sales.png)`
- **WHEN** the user clicks Copy
- **THEN** the clipboard holds the image exactly as the agent wrote it

## ADDED Requirements

### Requirement: A reply that cannot be made safe is not inserted
When the plugin cannot make a reply safe for the note, or inserting it would change nothing but make something load, Insert SHALL leave the note unchanged and show a notice that says why. A reply that could not be made safe SHALL be logged at warn from `chat-controls`, without any of the text, an address or a host.

#### Scenario: The check fails
- **WHEN** the user clicks Insert and the check of the reply fails for any reason
- **THEN** the note is unchanged, a notice says that nothing was inserted and why, and the log has one warn line from `chat-controls` without any of the text
