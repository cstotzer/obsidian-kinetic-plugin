# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
