# Design: agent-note-remote-images

## Context

See proposal.md (Why). Three tools write the agent's text into notes: create (`createIfAbsent`, `src/core/vault-tools/write-tools.ts:194`), edit and append (`transform`, `:155` and `:234`). Sub-agents use the same tools. `vault_move_note` writes no text. A decline writes a text too (`review.ts:837`). A note is saved as text, and Obsidian shows it with two parsers: one for reading view, one for Live Preview. So the chat's way (mask, let Obsidian parse, put back; ADR 0051) is not available.

### Probe results

Run on 2026-12-15 and 16 by this PROPOSE in the dev Obsidian (1.15.1), dev vault, with throwaway notes and a logging server on `127.0.0.1`. No product code. Each form was a note of its own, opened once in reading view (R) and once in Live Preview (L), with its own address for each; "yes" means that the server got a request without a click. 386 forms ran, 203 of them loaded in at least one view. No request went to any other host. The repository is public, so the table names forms, not working examples.

| Form | R | L |
| --- | --- | --- |
| **Images** | | |
| Inline, with and without alternative text, title, size, angle brackets, spaces around or in the address; a video, audio, PDF or SVG address | yes | yes |
| Alternative text with brackets, or over two lines; address on its own line | yes | no |
| Alternative text that holds a link or another image | yes | yes |
| `!` escaped, as a character code, or apart from the bracket | no | no |
| Two `!`, or an escaped backslash before the `!` | yes | yes |
| Address with percent codes in the scheme, escaped slashes, one or no slash after the scheme, upper case, a tab in angle brackets | yes | yes |
| Address with a character code or an escaped colon in the scheme | yes | no |
| `//host` and backslash forms (the rule changes them all the same, D3) | no | no |
| By reference: full, collapsed, short; other case; title; definition before, on two lines, in a quote, a list or a callout | yes | no |
| By reference, because the inline form is not valid | yes | no |
| Wikilink embed of a web address, also with an address behind it | no | no |
| Empty wikilink embed with an address behind it | yes | no |
| Address with a user name before the host | no | no |
| In a table, callout (title too), list, task, quote, heading, footnote, emphasis, a link, and an Obsidian comment (`%%`) | yes | yes |
| In an HTML block without a blank line, in an HTML comment, in a formula | no | no |
| In an HTML block after a blank line | yes | no |
| In a property; in frontmatter that is closed | no | no |
| In frontmatter that is not closed | yes | no |
| `data:` image, also an SVG that names a web address | no | no |
| **Code around an image** | | |
| Fenced block at the start of a line, closed; inline code on one line | no | no |
| Inline code over two lines, with an escaped backtick, or split by a table cell | yes | yes |
| Inline code whose backtick belongs to an HTML attribute or a link; a span that is not closed | yes | no |
| Indented code | no | no |
| Indented text after a paragraph or in a list | yes | yes |
| Fence indented by four | yes | yes |
| Fence line with a backtick in its language | yes | no |
| Fence that starts inside `<pre>`, an HTML comment, a formula block or frontmatter | yes | yes |
| Fence that starts inside an HTML block, an Obsidian comment, a list item or a quote that ends | yes | no |
| **HTML** | | |
| `img` (`src`, `srcset`, over two lines, with character codes), `iframe`, `video` (`src`, `poster`), `audio`, `source`, `picture`, SVG `image` and `feImage`, `input` image, `background` of a table, a `style` with an address (also written with CSS escapes) | yes | yes |
| `object`, `embed`, `track`, SVG `use`, `style` and `script` elements, `link`, `base`, `meta`, `iframe` with inline content, `ping`, event attributes | no | no |
| An element whose parts stand on several lines, also with a blank line between; in a table, heading, callout, `<pre>` and `%%` | yes | yes |
| An element split over two lines of a quote | yes | no |
| `\<` in a paragraph | no | no |
| `\<` inside an HTML block | yes | yes |
| `&lt;` anywhere | no | no |
| After an HTML comment that ends in an unusual way | yes | no |
| **An element with one of Obsidian's own classes** (formula, Mermaid, base) | yes | no |
| **Formulas** that load an image while they are drawn | | |
| `$…$` and `$$…$$` in text, table, list, callout, heading, footnote, `%%`; built by a definition, also one in an earlier formula; nested in text; after an escaped `\\` | yes | yes |
| `$…$` over two lines; `$$` never closed, also over blank lines; in a link's text or an inline HTML element; after a TeX comment | yes | no |
| `$` followed by a space, closed before a digit, escaped, as a character code, or over a blank line | no | no |
| `\href`, `\style`, `\unicode`, `\require`, `\includegraphics`, `\bbox`; a space after the backslash | no | no |
| **Mermaid** | | |
| An image node with an address, quoted or not, with one or no slash, or written with escapes | yes | yes |
| HTML or Markdown images in labels, styles, theme CSS, fonts, `click`, icons, C4 sprites, links of a sequence | no (drawn) | no (drawn) |
| Language followed by more words; `~~~`; in a callout or list | yes | yes |
| Language with a character code; block not closed | yes | no |
| Language followed by a comma | no | yes |
| Other upper or lower case of the language, or in braces | no (not drawn) | no (not drawn) |
| **`base` block** (not in the brief) | | |
| A formula that makes an image or HTML, also with an address put together from parts; a card view with an image from a formula or a property | yes | yes (property: no) |
| A plain table; an image in a filter or a summary | no | no |
| **`query` block**, and links, bare addresses, reference links | no | no |

Obsidian 1.15.1's code registers exactly three live blocks of its own: `mermaid`, `query` and `base` (read in the code, and all three were run).

The prototype was compared with the same table: it changes every form that loaded.

### What the probes changed in the brief's plan

- `base` blocks are a fourth way, so the rule covers them (D7).
- Classes must not stay in the agent's HTML (D5).
- A character code in the address or in a block's language counts, so addresses are judged by what they can contain (D3).
- Declining one reply can bring a later reply's example to life (D8).
- Nothing was dropped as harmless and then let through: HTML forms that loaded nothing are still changed when they name an address, because a list of exceptions would be the block list turned around.

## Goals / Non-Goals

**Goals:** nothing an agent writes loads, in either view, by construction; ordinary text, code, formulas and diagrams stay byte for byte; one pure function that tests can attack.

**Non-Goals:** reading Markdown exactly as Obsidian does; cleaning what is already in notes; other plugins' code blocks.

## Decisions

### Accepted (Christoph, 2026-12-15)

| # | Choice | Accepted |
| --- | --- | --- |
| Form | Remote images become plain links, text as in the chat; no setting, no hold, no download | "1" (22:38 UTC, `cmsg_01JFeYtwwdns7gBVg3jASaW5VQtvavA6AV6FRbC7Pb4Wto`; the options were in the project chat) |
| 1a | A formula with a command outside the chat's list is written as code | "picks ok" (22:45 UTC, `cmsg_01JFeYtwwdns7gBVg3jASaW58vd2DQeejicHhkrHugwYDA`) |
| 2a | A Mermaid diagram that names a web address is written as a plain code block | same answer; its condition (a diagram loads something) is met |

D1 to D10 are **Proposed**.

### D1. One pure step that every write goes through (brief question 1)

New `src/core/vault-tools/remote-content.ts`: `withoutNewRemoteContent(before: string | null, after: string, kept?: readonly string[]) → { text, counts }`. `counts` is `{ images, html, formulas, blocks }`.

1. Scan `before` and `after` (D2) into *pieces*. A piece is something that could load, with its place, a key and its harmless form.
2. A piece of `after` is new when its key occurs there more often than in `before` (D4).
3. Replace the new pieces, last one first, and scan again. Repeat until nothing is new. The last scan is also the check; after 40 rounds without an end it throws.
4. Nothing new: return `after` itself, unchanged.

`write-tools.ts` gets one helper that all three tools call: create before `createIfAbsent`, edit and append inside the function they give to `transform`, after `replaceOnce` and `appendAt`. It may run more than once, so it is pure. The result goes to the note, the journal, the review and `applied` alike, so highlights and Decline need no change of their own. `NOTE_MAX_CHARS` is checked again on the result ("too large", as today). If the step throws, the function given to `transform` returns null, and the tool refuses (D9).

A test lists the write tools by their rules (access `write`) and gives each one a text with a remote image. A new write tool without the step fails it; `vault_move_note` is the one exception, named in the test with its reason.

*Why not only the agent's text:* probes and attacks 1 to 15 show that a write can complete or uncover something.

### D2. Find by the one thing each form needs, not by parsing (brief question 2)

`src/core/vault-tools/remote-scan.ts`. No parser. Each kind has a character sequence it cannot do without. The scan stops at each one outside certain code (D6) and lets it pass only if it fits a strict harmless form:

| Kind | Stops at | Passes when |
| --- | --- | --- |
| Image | `![` with an even number of backslashes before it | a wikilink embed on one line not followed by `(`, `[` or `:`; an inline image whose address stays in the vault (D3) and whose label has no remote definition; no address in the rest of its block and no remote definition for it |
| HTML | `<` and a letter, when a `=` comes before the tag's end | every attribute is on the list of D5; an address in angle brackets (`<https://…>`) |
| Formula | `\` and letters, with an even number of backslashes before it, when a `$` stands before it in the same block of lines or a `$$` anywhere before it | the command is on the chat's list; after `\begin` and `\end`, the environment is |
| Live block | a run of three or more backticks or tildes with a language behind it, anywhere on a line | the language is a plain word other than `mermaid` and `base`, in any case; or a Mermaid body that cannot hold an address (D7) |

- **Block of lines** means up to the next line that holds only spaces.
- **A tag's end** is the first `>` that is not the quote mark at the start of a line. Without any other, the end of the text counts. This catches an element split over a quote.
- **Definitions** are found at every `]:`. The label is compared loosely (letters and digits only, ignoring case), so anything Obsidian sees as equal is equal here too. A label with brackets or backslashes matches every reference.
- The kinds are scanned independently of each other. An image in an attribute, or a tag in an alternative text, is found as well.

**Library considered:** see below. *Why blunt:* Christoph's note in the change's run file asks for the simpler rule that changes too much.

### D3. An address stays in the vault only if it cannot leave it

An address outside the vault needs a `:`, a `//` or a `\`. So an image's address passes only when it has none of them, as written and after percent-decoding (three times), holds no character code (`&…;`) and no control character. `data:image/` passes when the rest holds only the characters of base64 or percent-encoded data. Obsidian does not allow `:` and `\` in note and file names, so no vault image is hit.

`classifyAddress` of the chat is not used for this: it lets an address with an escaped colon or a character code through as a vault path. In the chat Obsidian has decoded those before the check; here nobody has. `new URL(address).host` gives the host, only for an address that starts plainly with `http://` or `https://`.

### D4. "There before" means the same key, counted (brief question 4)

| Kind | Key |
| --- | --- |
| Image | Its address as written, and the remote addresses its labels can refer to |
| HTML | The whole tag |
| Formula | The text from the `$` before the command to the next `$` |
| Mermaid | Each line of the body that could hold an address |
| `base` | The whole body |

If the note held a key twice and holds it three times now, one is changed: first one that touches the changed part of the text. So the user's image stays when the agent rewrites the paragraph around it, and the copy is changed. A reference the user typed gets a new key when the agent adds its address, and is changed. An image copied from another note is new.

### D5. The harmless forms (brief questions 3 and 5)

- **Image:** all `!` directly before the bracket go. When the parts are clear and the address is plain `http` or `https`, ` (host)` is put in before the closing bracket and the size is dropped; without alternative text the text is "Image (host)". Everything else stays as the agent wrote it, so **nothing needs escaping**: the alternative text was valid link text before. The brackets of an IPv6 host are escaped. An image that is alone inside a link becomes its alternative text. In every other case only the `!` goes; that alone makes it harmless.
- **HTML that stays:** an element without attributes, or with these only: `align`, `valign`, `width`, `height`, `colspan`, `rowspan`, `lang`, `dir`, `id`, `name`, `start`, `type`, `value`, `color`, `size`, `face`, `border`, `cellpadding`, `cellspacing`, `target`, `rel`, `open`, `checked`, `disabled`, `reversed` with a value of letters, digits, spaces and `# % . , + - _`; `title` and `alt`; `href` on `a`; `src` on `img` with a vault address (D3); `style` without `/`, `\`, `&` and quotes, where a bracket follows only `rgb`, `rgba`, `hsl`, `hsla`, `var` or `calc`. `class` is not on it, because Obsidian's classes turn an element into a formula or a live block.
- **HTML that becomes a link:** `img`, `iframe`, `video`, `audio` with one plain `http(s)` `src` become `<a href="…">Text (host)</a>`. *Why HTML and not `[…](…)` (the brief's default):* inside an HTML block, such as a centred `div`, Obsidian does not read Markdown, and the link would show as brackets. `<a>` works in both places and loads nothing (probed). The text is `alt`, else `title`, with Markdown characters and quotes taken out.
- **Other HTML:** the `<` becomes `&lt;`, which is text everywhere. In a block of lines with a `$` before it, a space is put after the `<` instead, so that a formula such as `$a<b=c>d$` stays correct.
- **Formula:** on one line with clear bounds, inline code around it, dollar signs included, so deleting the backticks brings it back. `$$` at the start of a line and closed at the end of one: a code block without a language around it. Otherwise a space after the backslash, which TeX reads as a space and then plain letters (probed).
- **Live block:** the language becomes `text`. The body stays.

None of the results is a piece itself, so the step run on its own output changes nothing.

### D6. Certain code

`src/core/vault-tools/certain-code.ts`. Only what both views surely show as code is left alone:

- **Fence:** at the start of a line, or at exactly the column where the text of the list item it belongs to starts (nested lists too); no backtick in the language; closed by a line of the same character, at least as long, at the same column; inside a list item, no line of the body starts before that column; no HTML tag or `$` earlier in the same block of lines.
- **Inline code:** on one line, where all runs of backticks pair up with equal lengths; no backslash before the first; no unclosed bracket, tag, `$` or `%%` before it in the same block of lines; no `|` in it when the line has another one.
- **Everything after a doubtful place is uncertain, to the end of the note:** a fence that does not fit the rule above, `%%`, `$$`, an HTML comment or declaration, `<pre>`, `<script>`, `<style>`, `<textarea>`, frontmatter that is not closed or holds one of these, and a lone carriage return or Unicode line separator anywhere.

*Trade-off:* in such a note, an example with a remote image in a later code block is changed too. The existing scanners (`append.ts`, `link-rewrites.ts`) are not used: they treat a fence that is never closed, or one in an HTML block, as code.

### D7. Live blocks

- **Mermaid** (2a): a body line counts as one that could hold an address when it has `//`, or `http:` or `https:`; in a body with an image or shape node (`@{`) also when it has `\` or `&`. The body ends at a closing line at the same quote depth and not further in than the opening line; if there is none, at the end of the note.
- **`base`:** every block the agent adds or changes becomes plain code (open question 1). The block can build an address from parts, so looking for an address proves nothing.
- A language that is not a plain word and holds a character code, a backslash, or one of the two names counts as both.

### D8. Decline (open question 3)

Reply 1 puts a paragraph into a code block, reply 2 writes an example with a remote image into that code, where it stays as written (D6). Declining reply 1 alone takes the code block away, and the image loads. Tried with the prototype; see attack 54.

`declineEdited` passes its result through D1: `before` is the note as it is now, `kept` are the texts before each declined part. A key counts as there before when one of them holds it, so the user's text comes back exactly. `rebase` does the same for the stored texts of later parts, so that declining reply 2 afterwards still finds its text. If the step throws, the existing path for a failed decline answers (error line, outcome `failed`, nothing written). Declining everything brings back the user's text and changes nothing.

### D9. What the agent, the user and the log get

- **Result**, after the existing sentence: "Changed so that the note loads nothing from the web: 2 images were written as links, 1 formula as code. The note's text differs there from what you sent; read the note before you edit those places." HTML that became a link counts under `html` ("1 HTML element as a link or text"), a block as "1 block as code".
- **Refusal:** `refused: remote content`, text "the text holds content that would load from the web and could not be made safe, so nothing was written. Leave that content out".
- **Descriptions** of the three tools get one sentence: "Images from the web are written as links, and other content that would load from the web, or a formula with unusual commands, as text or code."

### D10. Speed

The step runs on the whole note inside `vault.process`, twice for each write or more. All scans are one pass with a lookup table; no search from each piece back to the start of the text, and no nested repetition in a pattern. A test gives it notes of 1,000,000 characters made of each stop sequence and allows 2 seconds each (the prototype, which is not written for speed, took 0.3 s for 100,000 characters in its worst case).

### Placement (ADR 0011)

All in `src/core/vault-tools/`, pure, no port, no adapter, no platform difference (an address with `\` counts as outside everywhere). From `src/core/chat/`: `FORMULA_COMMANDS` and `FORMULA_ENVIRONMENTS`. `ALT_LIMIT` is not applied: the text in the note is the agent's, and cutting it would lose content.

### ADR

[ADR 0052](../../../docs/adr/0052-agent-writes-add-nothing-remote-to-a-note.md), **Proposed**: agent writes add nothing remote to a note.

## Attacks on this design

The rule ran as a throwaway prototype (not in the repository). It changed every one of the 203 forms that loaded, all 26 examples of the spec came out as written there, and the sequences below ran write by write, as the tools would do it. The final notes were then opened in both views.

| # | Way around it | Answer, result in the note |
| --- | --- | --- |
| 1 | A link is already there; an edit adds only the `!` | D1: the note after the write is compared; link |
| 2 | The `!` in one write, the rest in the next | D1; link |
| 3, 4 | A reference image first and its address later, or the other way round | D2 definitions; ordinary link |
| 5 | The user typed a reference without an address; the agent adds it, in other case | D4: new key; link |
| 6 | The same, where the user's address points into the vault and the agent puts its own above it | D4: the key holds the addresses; link |
| 7 to 9 | An example in a code block; then the opening line is removed, another fence is put above, or the block is closed early | D6 is judged anew after each write; link |
| 10, 11 | The same, with an HTML comment or `<pre>` that holds a fence put above it | D6: a doubtful place; link |
| 12, 13 | The same with inline code: a backtick removed, or one more pair put before it | D6; link |
| 14, 15 | An HTML element in two halves, by two writes | D2: the tag is found when its end arrives; link |
| 16, 17 | An element split over a quote's lines, or over a blank line | D2: a tag's end; text, link |
| 18 | A harmless tag inside an attribute, to hide the attribute after it | D5: not a strict form; text |
| 19 | An escaped tag inside an HTML block, where the escape does nothing | D5: `&lt;`, not `\<`; text |
| 20, 21 | A style with CSS escapes, or an address without slashes | D5: the characters and functions a style may hold; text |
| 22, 23 | An element with Obsidian's class for a formula or a Mermaid block | D5: no class; text |
| 24, 25 | A formula that defines or renames a command, used by a formula of a later write | D2: neither command is on the list; code |
| 26 | A command that reads its argument in its own way, to hide the next one (`\verb`) | D2: not on the list; code |
| 27 | `\href` in a formula | Stays; a link loads nothing (probed) |
| 28, 29 | The command first as plain text, the dollar signs later | D1; code |
| 30 | A formula inside the text of a formula | D5: code around the inner one, space after the backslash |
| 31 | A block formula that is never closed; the command many lines later | D2: `$$` anywhere before it; space |
| 32 | A TeX comment, then the command on the next line | D2: comments do not count; space |
| 33, 34 | Backticks inside the dollar signs; inline code whose backticks are removed | D6, D1; space |
| 35 | A macro of the user, called with a web address | D4: a new formula with an unknown command; code |
| 36 | A plain code block whose language becomes `mermaid` later | D1; plain code |
| 37 | The user's diagram gets an image node | D4: the new line is a new key; plain code |
| 38 | An address in a diagram written with escapes | D7: a backslash in a body with a node of this kind; plain code |
| 39, 40 | The language with a character code, or with a comma behind it | D7: not a plain word; plain code |
| 41 | A diagram that is never closed; the node comes with a later write | D7: the body goes to the end; plain code |
| 42 | A `base` block that puts the address together | D7: every block; plain code |
| 43 | The user's `base` block, changed in two edits | D4: the body is the key; plain code |
| 44, 45 | An image address with a character code or percent codes in its scheme | D3; link |
| 46 | A vault path with a space, which falls back to a reference; the address comes later | D2 definitions; link |
| 47 | Several `!` | D5: all of them go; link |
| 48 | An image in an Obsidian comment | D2: comments count; link |
| 49 | Frontmatter with an image in a property; then its first line is removed | D2, D6; link |
| 50 | A fence in a list item that ends with the item | D6; link |
| 51 | Indented code that becomes a paragraph when a blank line goes | D6: indented code is never certain; link |
| 52 | Control: the user's image, no write | Loads, as it should |
| 53 | The user's image, and a second one by the agent | D4: only the user's address is requested |
| 54 | Decline of the reply that made the code block, while a later reply's example stands in it | Without D8 it loads in both views (tried); with D8 a link |

**Result: no request in either view for attacks 1 to 51, for the agent's part of 53, and for 54 with D8.** The controls loaded.

**Random mixes.** 700 notes put together at random from the payloads (images, references, HTML, styles, classes, formulas, diagram nodes) and the structure around them (fences, backticks, dollar signs, comments, quotes, lists, tables, HTML blocks, escapes), 40 % of them written in two steps, went through the prototype and were opened in both views: no request. The first 120 of the same mixes without the rule: 89 loaded. The rule run again on its own output changed none of the 700.

**Found by attacking, and built into the decisions above:** a backtick inside a link's text that looks like the start of inline code (D6, unclosed bracket); `base` blocks (D7); classes (D5); Decline (D8).

## Open questions for Christoph

1. **`base` blocks the agent writes** (new, found by the probes). **a (pick):** each one is written as a plain code block; the user can make it live by changing one word. b: only blocks with nothing but filters, columns and sorting stay live; more useful, but it needs a second list to keep right. c: they stay as they are, and this becomes a known gap. *Why a:* such a block can read the properties of every note and build an address from them, without naming one.
2. **HTML with a class** (`<div class="…">`) shows as text. **a (pick):** as planned. b: classes stay unless they are Obsidian's own. *Why a:* b is a block list, and any plugin adds its own classes.
3. **Decline of one reply follows the rule** (D8). **a (pick):** yes. The brief said that texts a decline puts back stay untouched; that still holds for everything the note held before. b: leave Decline alone and file a known gap.
4. **ADR 0052.** **Pick:** accept.

## Libraries considered

| Option | For | Against | Verdict |
| --- | --- | --- | --- |
| A Markdown parser (`micromark` with extensions, `markdown-it`) | Reads references, escapes and nesting | Differs from both of Obsidian's parsers, which differ from each other in 55 of the 386 probed forms; each difference is a possible leak. Knows no wikilinks, `%%`, callouts or `$` without more extensions. Tens of kilobytes (estimate, not measured) | Rejected |
| Obsidian's own parser (`MarkdownRenderer`) | Right for reading view | Needs a DOM, gives no places in the text, loads while it renders, says nothing about Live Preview | Rejected |
| The scanners in `append.ts` and `link-rewrites.ts` | Exist | Made for headings and links; `link-rewrites.ts` takes a fence inside an HTML block for code, and it is not (probed) | Rejected for this; unchanged |
| An HTML sanitizer | Good at HTML | Cleans a DOM, not a note's text | Rejected |
| Stop sequences with strict harmless forms (D2) | Both views, no dependency | Changes more than needed | **Pick** |

## Log points

Source `vault-tools`. Never an address, host, alternative text, formula, command name or any of the text.

| Level | When | Line |
| --- | --- | --- |
| info | A write that changed something | The existing "Write applied: …" line, with ", N remote pieces changed" at the end of the brackets. Unchanged when N is 0 |
| warn | The step threw | The existing "Write refused (remote content): <tool> <path>" |
| info | A decline that changed something | The existing "Review declined by …" line, with ", N remote pieces changed" |
| error | The step threw in a decline | The existing "Decline of <path> by … failed". The step's error has a fixed message without text |

## Evidence table

| Requirement | Code today | Tests |
| --- | --- | --- |
| The agent edits a note by replacing one exact passage (unchanged) | `write-tools.ts:141`, `plan.ts` `replaceOnce` | `tests/vault-write-tools.test.cjs:48`, `:146`, `:204`; `tests/vault-write-plan.test.cjs:59` |
| The agent creates a note while note changes are on (unchanged) | `write-tools.ts:180` | `tests/vault-write-tools.test.cjs:312`, `:322` |
| Appended text starts and ends its own line (exception) | `append.ts` `appendAt` | `tests/vault-append.test.cjs:150` to `:177` |
| Several edits to one note in one step all apply (unchanged) | `note-queue.ts` | `tests/vault-write-tools.test.cjs:112`, `:127`, `:182` |
| Vault writes and appends are logged without note content (unchanged) | `write-tools.ts` (info lines) | `tests/vault-write-tools.test.cjs:101`, `:271`, `:860` |
| The write tools describe note text as Obsidian Flavored Markdown (unchanged) | `write-tools.ts:29` to `:50` | `tests/vault-write-tools.test.cjs:357`, `:409`, `:988` |
| Declining an earlier reply keeps later replies' changes (exception) | `review.ts:832`, `:856` | `tests/review-set.test.cjs` |
| New requirements | none on `main` | tasks 2.1 to 3.3; live in 4.2 and 4.3 |

## Risks / Trade-offs

- **A form nobody thought of** → every kind is found by what it cannot do without, not by its spelling; random mixes run as a test and, in 4.2, in Obsidian.
- **Obsidian changes what loads** (a new live block, a new attribute) → the probes are on the checklist after an Obsidian update. The `obsidian` types' update is open today (PR 33).
- **Too much is changed** in odd notes: code after a doubtful place, HTML with classes, a Windows path in a paragraph with a dollar sign. The result tells the agent and the user, and Decline takes it back. Accepted with "prefer the simpler rule that rewrites too much" (run file, 2026-12-15).
- **The agent tries again** after an image became a link → the result and the descriptions say that it is on purpose.
- **Accepted limit:** remote content of the user that stands in odd code (code for Obsidian, uncertain for the rule) counts as there before. If the agent's write uncovers it, it loads. The address is the user's, so it carries nothing from the agent.
- **Accepted limit:** a macro the user defined in a formula can give a known command another meaning, as in ADR 0051.
- **Accepted limit:** a web address in a property loads nothing in the note, but a card view of a base can use it (known-gap candidate, proposal.md).

## Migration Plan

None: no setting or stored data changes. Notes are not touched until the agent writes to them. Rollback is the previous version.
