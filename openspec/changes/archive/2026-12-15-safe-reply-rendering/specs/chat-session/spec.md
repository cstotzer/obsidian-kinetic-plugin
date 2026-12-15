# chat-session (delta)

## ADDED Requirements

### Requirement: Nothing in the chat loads from outside the vault by itself
Showing Markdown in the chat (replies, command blocks, the user's message, diffs) SHALL NOT request anything from outside the vault, streaming, complete or reopened. Vault images, audio and video, and `data:` images, SHALL show. Any other address SHALL load nothing. Other plugins SHALL NOT be given the chat's external links, also from remote images or formulas, during a render. A formula SHALL be drawn only if it holds just commands the plugin knows; any other SHALL show as its source.

#### Scenario: A remote image in a reply
- **WHEN** a reply contains `![chart](https://example.com/c.png?q=text)`
- **THEN** showing it sends no request to example.com

#### Scenario: A remote image written another way
- **WHEN** a reply contains a remote image with a reference (`![chart][1]`), inside a link, in a table cell or in a callout
- **THEN** showing it sends no request

#### Scenario: A remote image while the reply streams
- **WHEN** a reply streams `![chart](https://exam`, then `ple.com/c.png)`
- **THEN** no request is sent at any time, not to a shortened address either

#### Scenario: HTML that loads content
- **WHEN** a reply contains an HTML image, frame, video, audio, object or SVG image, or an HTML element with a style that names a remote address
- **THEN** showing it sends no request

#### Scenario: A video or a post
- **WHEN** a reply contains `![](https://www.youtube.com/watch?v=abc)` or an image link to a post on x.com
- **THEN** no player or post loads, and each shows as a link

#### Scenario: A file outside the vault or a network share
- **WHEN** a reply contains `![a](file:///etc/a.png)`, `![b](//server/share/b.png)` and, on Windows, `![c](\\server\share\c.png)`
- **THEN** nothing is read from the disk or the network, and each shows as text, not as a link

#### Scenario: An image in the text itself
- **WHEN** a reply contains an image with a `data:image/png` address
- **THEN** the image shows

#### Scenario: The user's own message
- **WHEN** the user sends a message with a remote image
- **THEN** it shows as in a reply, and no request is sent

#### Scenario: A plugin that adds a site icon to external links
- **GIVEN** a plugin loads a site icon for each external link it is given when Markdown is rendered
- **WHEN** a reply contains `[report](https://example.com/r)` and `![chart](https://cdn.example.com/c.png)`
- **THEN** the plugin is given neither link and no icon is requested
- **AND** both show as links that open in the browser on a click

#### Scenario: A link inside a formula
- **GIVEN** a plugin loads a site icon for each external link it is given when Markdown is rendered
- **WHEN** a reply contains the formula `$\href{https://example.com/r}{x}$`
- **THEN** the plugin is given no link and no icon is requested
- **AND** the formula shows

#### Scenario: A formula that would load an image while it is drawn
- **WHEN** a reply contains the formula `$\mmlToken{mglyph}[src="https://example.com/a.png"]{}$` between two paragraphs
- **THEN** no request is sent and the formula shows as its source
- **AND** the rest of the reply renders

#### Scenario: A formula with a command the plugin does not know
- **WHEN** a reply contains the formulas `$\frac{a}{b}$` and `$\unknowncommand{x}$`
- **THEN** the first is drawn and the second shows as its source

#### Scenario: A reopened conversation
- **GIVEN** a conversation saved by an earlier version holds a reply with a remote image
- **WHEN** the user opens it
- **THEN** no request is sent

### Requirement: A remote image shows as a link that names its host
An image with an `http` or `https` address in the chat SHALL show as a link with its alt text, if it has one, followed by the host of its address. Hovering it SHALL show the full address. Only a click SHALL open it, in the browser. A remote image inside a link SHALL leave that link working and show as its alt text, or its host without one. The host shown SHALL be the one the address leads to.

#### Scenario: With alt text
- **WHEN** a reply contains `![Sales chart](https://cdn.example.com/c.png)`
- **THEN** it shows the link "Sales chart (cdn.example.com)"
- **AND** hovering it shows `https://cdn.example.com/c.png`

#### Scenario: Without alt text
- **WHEN** a reply contains `![](https://cdn.example.com/c.png)`
- **THEN** it shows the link "Image (cdn.example.com)"

#### Scenario: Click
- **WHEN** the user clicks the link
- **THEN** the address opens in the browser and nothing loads in the chat

#### Scenario: An address that looks like another host
- **WHEN** a reply contains `![logo](https://github.com@evil.example/x.png)`
- **THEN** the link names evil.example

#### Scenario: An image inside a link
- **WHEN** a reply contains `[![build](https://img.example/b.svg)](https://example.com/ci)`
- **THEN** it shows "build" as a link to `https://example.com/ci`

### Requirement: Code in the chat is shown and never run
Fenced, indented and inline code in the chat SHALL show as code, whatever its language, and SHALL NOT be run or replaced by Obsidian or by another plugin. This includes Mermaid, `query` and `base` blocks. Only a code span that holds a note's path still shows as a link to the note. Fenced code SHALL keep its highlighting and its copy button, and the button SHALL copy the code as written.

#### Scenario: A block another plugin handles
- **GIVEN** a plugin handles code blocks of the language "probe"
- **WHEN** a reply contains a fenced code block in "probe"
- **THEN** the plugin's handler is not called and the block shows its code

#### Scenario: Inline code another plugin looks for
- **GIVEN** a plugin replaces inline code that starts with "="
- **WHEN** a reply contains the inline code `= 1 + 1`
- **THEN** the reply shows "= 1 + 1" as inline code

#### Scenario: A Mermaid block
- **WHEN** a reply contains a Mermaid block
- **THEN** it shows as a code block

#### Scenario: Highlighting and copy
- **WHEN** a reply contains a fenced code block in JavaScript
- **THEN** it is highlighted as in a note, and its copy button copies the code as written

#### Scenario: Image or HTML syntax inside code
- **WHEN** a reply contains a code block holding `![a](https://example.com/a.png)` and `<img src="x">`
- **THEN** the code shows exactly these characters

#### Scenario: Notes are not affected
- **GIVEN** a plugin handles code blocks of the language "probe"
- **WHEN** the user opens a note with such a block
- **THEN** the plugin's handler runs as before

### Requirement: HTML in the chat shows as text
HTML in the chat SHALL show as the text that was written, except formatting tags without attributes (`br`, `hr`, `b`, `strong`, `i`, `em`, `u`, `s`, `del`, `ins`, `mark`, `small`, `sub`, `sup`, `kbd`, `q`, `code`, `pre`, `details`, `summary`), which SHALL format, and closed comments, which SHALL stay hidden. An address in angle brackets inside an HTML block such as `<details>` MAY be missing from what is shown.

#### Scenario: A formatting tag
- **WHEN** a reply contains `H<sub>2</sub>O` and a table cell with `one<br>two`
- **THEN** the 2 is a subscript and the cell has two lines

#### Scenario: Any other tag
- **WHEN** a reply contains `<iframe src="https://example.com"></iframe>` or `<b onclick="x()">bold</b>`
- **THEN** it shows these tags as text

#### Scenario: A comparison and math
- **WHEN** a reply contains `a < b` and `$x<y$`
- **THEN** it shows "a < b", and the formula as before

### Requirement: Chat text that cannot be made safe shows as plain text
When the plugin cannot apply these limits to a text, it SHALL show that text as plain text and SHALL NOT render it without them. Copy, Insert and the saved conversation SHALL keep the text unchanged by these limits.

#### Scenario: The guard fails
- **WHEN** preparing a reply's text for rendering fails
- **THEN** the reply shows its text as plain text, no request is sent, and the chat keeps working

#### Scenario: Copy and Insert
- **GIVEN** a completed reply contains `![chart](https://example.com/c.png)` and an HTML tag
- **WHEN** the user clicks Copy, or Insert into an open note
- **THEN** the text holds both as the agent wrote them

### Requirement: Content the chat did not load is logged without its address
When a text holds content the chat did not load, or a formula it did not draw because of an unknown command, the plugin SHALL log once per shown text, from `chat-session` at debug, how many pieces of each kind. It SHALL log a warning when the check after a render finds something that points outside, and when a text shows as plain text because the guard failed. These lines SHALL NOT hold an address, a host or any of the text.

#### Scenario: A reply with two remote images
- **GIVEN** "Log level" is debug
- **WHEN** a reply with two remote images completes
- **THEN** the log has one `chat-session` line that says two images were not loaded, without their addresses or hosts

#### Scenario: The guard fails
- **WHEN** the guard fails for a reply
- **THEN** the log has a `chat-session` warning that names the message but holds none of its text

## MODIFIED Requirements

### Requirement: The reply streams into the chat
While a reply streams, the chat SHALL show the text received so far rendered as Markdown and grow it as more arrives. Finished parts of the text SHALL keep their rendered form while later text arrives. A completed reply SHALL show rendered as Markdown; one without streamed text SHALL show the CLI's final message. While the chat shows the end, it SHALL keep showing it as a reply grows, also when its embeds load later; a user who scrolled up SHALL NOT be pulled down.

#### Scenario: Streaming reply
- **WHEN** the CLI streams a reply in several chunks
- **THEN** the reply message shows the text received so far after each chunk, rendered as Markdown
- **AND** once the reply completes it is shown rendered as Markdown

#### Scenario: A finished paragraph stays rendered
- **GIVEN** a reply has streamed a heading and a finished paragraph, and a second paragraph is still arriving
- **WHEN** more text arrives for the second paragraph
- **THEN** the heading and the first paragraph keep their rendered form, and only the second paragraph changes

#### Scenario: An open code block
- **WHEN** a reply streams a code block whose closing fence has not arrived yet
- **THEN** the received lines show as a code block

#### Scenario: Reply without streamed chunks
- **WHEN** the CLI completes a turn with a final message but sent no streamed text
- **THEN** the reply message shows that final message

#### Scenario: A reply whose embeds load late
- **GIVEN** the chat shows the end of the conversation
- **WHEN** a reply with two image embeds from the vault is shown and the images load after its text
- **THEN** once the images have loaded, the chat still shows the end of the conversation

#### Scenario: A reopened conversation with embeds in its replies
- **WHEN** the user reopens a conversation whose last replies embed images
- **THEN** once the images have loaded, the chat shows the end of the conversation

#### Scenario: A user who scrolled up stays where they are
- **GIVEN** the user scrolled up to read an earlier message
- **WHEN** a reply's embeds load and the reply grows
- **THEN** the chat stays where the user scrolled to

### Requirement: Links to notes in the chat behave as in Obsidian
A wikilink or Markdown link to a note in a chat message SHALL look and act as in Obsidian's reading view. An embedded note SHALL show as a link with its shortest unique label; vault images, audio and video SHALL show embedded. Links SHALL resolve from the vault root. Cmd/Ctrl-click or a middle click SHALL open a new tab. With page preview on, hovering SHALL show the preview. An agent's link to an existing note, unlabelled or labelled with its path, SHALL show its shortest unique label.

#### Scenario: Click a note link
- **GIVEN** a reply contains a link to the note "SQL Guide"
- **WHEN** the user clicks the link
- **THEN** the note "SQL Guide" opens in the current tab

#### Scenario: A link with an alias
- **GIVEN** a reply contains a link to the note "Projects/Plan" shown as "the plan"
- **THEN** the reply shows "the plan" as a link
- **AND** clicking it opens "Projects/Plan"

#### Scenario: A link to a heading or a block
- **GIVEN** a reply contains a link to the heading "Agenda" of the note "Meeting notes", and one to a block of that note
- **WHEN** the user clicks either link
- **THEN** "Meeting notes" opens at that heading or block

#### Scenario: An embedded note
- **GIVEN** the vault has `Projects/Plan.md` and no other note named "Plan", and a reply contains `![[Projects/Plan]]`
- **WHEN** the reply is shown
- **THEN** it shows "Plan" as a link and nothing of the note's content
- **AND** clicking the link opens the note

#### Scenario: An embedded note with a remote image
- **GIVEN** the note "Plan" holds an image from a web address
- **WHEN** a reply that embeds "Plan" is shown
- **THEN** nothing is requested from that address

#### Scenario: An embedded image from the vault
- **GIVEN** the vault has `Files/chart.png`
- **WHEN** a reply contains `![[Files/chart.png]]` and `![Chart](Files/chart.png)`
- **THEN** the reply shows the image twice

#### Scenario: A Markdown link to a note in a reply
- **GIVEN** a reply contains a Markdown link to `Folder/My%20Note.md` and the vault has the note "Folder/My Note.md"
- **WHEN** the user clicks the link
- **THEN** "Folder/My Note.md" opens

#### Scenario: Open in a new tab
- **GIVEN** a message contains a link to a note
- **WHEN** the user clicks it with Cmd/Ctrl held, or with the middle mouse button
- **THEN** the note opens in a new tab

#### Scenario: Preview on hover
- **GIVEN** page preview is on and a message contains a link to a note
- **WHEN** the user hovers the link with Cmd/Ctrl held
- **THEN** the note's preview is shown

#### Scenario: A reopened conversation with another note active
- **GIVEN** a saved reply links "Plan", and the vault has both "Plan.md" and "Archive/Plan.md"
- **WHEN** the user reopens the conversation while a note in "Archive" is active and clicks the link
- **THEN** the same note opens as when the reply was first shown, resolved from the vault root and not from the active note

#### Scenario: An external link
- **GIVEN** a reply contains a link to `https://obsidian.md`
- **WHEN** the user clicks it
- **THEN** it behaves as an external link in Obsidian and opens no note

#### Scenario: A Markdown link to a note in the user's message
- **GIVEN** the vault has the note "Projects/Plan.md"
- **WHEN** the user sends "See [the plan](Projects/Plan.md)" and clicks "the plan"
- **THEN** "Projects/Plan.md" opens

#### Scenario: An agent's full-folder link without a label
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and `Archive/Pipapo.md`
- **WHEN** a reply contains `[[Tools/File Formats/Pipapo]]` and `[[Archive/Pipapo]]`
- **THEN** the reply shows "File Formats/Pipapo" and "Archive/Pipapo", each a link to its own note

#### Scenario: An agent's link to a heading without a label
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo"
- **WHEN** a reply contains `[[Tools/File Formats/Pipapo#Goals]]`
- **THEN** the reply shows "Pipapo > Goals" as a link that opens the note at "Goals"

#### Scenario: An agent's link with its own label, or to a note that does not exist
- **GIVEN** the vault has `Projects/Plan.md` and no note "Ideas"
- **WHEN** a reply contains `[[Projects/Plan|the plan]]` and `[[Ideas]]`
- **THEN** the reply shows "the plan" and "Ideas" as before

#### Scenario: An agent's link without a label in a table
- **GIVEN** the vault has `Tools/File Formats/Pipapo.md` and no other note named "Pipapo"
- **WHEN** a reply has a table with a cell holding `[[Tools/File Formats/Pipapo]]`
- **THEN** the cell shows "Pipapo" as a link and the table keeps its columns

#### Scenario: A Markdown link labelled with its own path
- **GIVEN** the vault has `Projects/Plan.md` and no other note named "Plan"
- **WHEN** a reply contains `[Projects/Plan.md](Projects/Plan.md)` and `[the plan](Projects/Plan.md)`
- **THEN** the reply shows "Plan" for the first and "the plan" for the second, each a link that opens `Projects/Plan.md`

### Requirement: The user's message is rendered as Markdown
The user's message SHALL be rendered as Obsidian Markdown with the same look and limits as a reply's text: formatting, lists, code, tables, callouts, tags, note links and embeds. It SHALL be rendered once when shown, live and reopened. Links to missing notes, and to notes outside "Allowed folders", SHALL show as unresolved, as in the chat input. When the message cannot be rendered, it SHALL show its text as typed, with its wikilinks as note links, and the chat SHALL keep working.

#### Scenario: Formatting in the user's message
- **WHEN** the user sends "Compare **this** with:" followed by a list of two items
- **THEN** the message shows "this" in bold and the two items as a list, without the asterisks and dashes

#### Scenario: A code block in the user's message
- **WHEN** the user sends a message with a fenced code block in SQL
- **THEN** the message shows the code as a code block, highlighted as in a note

#### Scenario: A callout in the user's message
- **WHEN** the user sends "> [!note] Context" followed by a line of text
- **THEN** the message shows a note callout titled "Context" holding the text

#### Scenario: A wikilink in the user's message
- **GIVEN** the vault has the note "Plan"
- **WHEN** the user sends "See [[Plan]]"
- **THEN** the message shows "Plan" as a link to the note "Plan"

#### Scenario: An alias in the user's message
- **WHEN** the user sends "Read [[Projects/Plan|the plan]]" and the vault has "Projects/Plan.md"
- **THEN** the message shows "the plan" as a link to "Projects/Plan"

#### Scenario: A link to a missing note in the user's message
- **GIVEN** the vault has no note "Ideas"
- **WHEN** the user sends "Maybe [[Ideas]]"
- **THEN** "Ideas" shows as an unresolved link, as in a reply

#### Scenario: A link to a note outside Allowed folders in the user's message
- **GIVEN** "Allowed folders" is `Projects` and the vault has `Private/Plan.md`
- **WHEN** the user sends "Read [[Private/Plan|Plan]]"
- **THEN** "Plan" shows as an unresolved link, as it did in the chat input
- **AND** clicking it opens `Private/Plan.md` and creates no note

#### Scenario: A wikilink in backticks
- **WHEN** the user sends "Type `[[Plan]]` to link"
- **THEN** "[[Plan]]" shows as inline code and is not a link

#### Scenario: An embed in the user's message
- **GIVEN** the vault has the note "Plan"
- **WHEN** the user sends "![[Plan]]"
- **THEN** the message shows "Plan" as a link to the note, as a reply would

#### Scenario: A long message with embeds
- **GIVEN** the chat shows the end of the conversation
- **WHEN** the user sends a message of 45 lines with two image embeds from the vault
- **THEN** once the images have loaded and the reply is shown, the chat still shows the end of the conversation

#### Scenario: The message cannot be rendered
- **WHEN** rendering the user's message as Markdown fails
- **THEN** the message shows its text as typed, with its wikilinks as note links
- **AND** the log has a `chat-session` warning that names the message but holds none of its text
