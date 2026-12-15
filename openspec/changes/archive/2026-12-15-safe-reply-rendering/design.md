# Design: safe-reply-rendering

## Context

See proposal.md (Why). All Markdown in the chat goes through one port, `RenderContext.renderMarkdown` (`src/ui/chat/context.ts:53`), which the chat view fills with `MarkdownRenderer.render(app, markdown, el, '', view)` (`src/ui/chat/chat-view.ts:324`). It has three callers: `MarkdownStream.render` (`markdown-stream.ts:140`, replies and command blocks), `renderUserMessage` (`user-markdown.ts:12`) and the diff of a tool's output (`renderers/blocks.ts:330`). Each already shows plain text when the port rejects. Reasoning and todo items are built from text nodes (`appendPlainWithNoteLinks`) and never reach the renderer.

### Evidence read in Obsidian's code

Read on 2026-12-15 in Obsidian 1.15.1's `app.js` and `lib/pele.min.js`, not run. Task 1 confirms what matters.

| Fact | Consequence |
| --- | --- |
| `render` turns the Markdown into an HTML string, sanitizes it, imports it into the live document, appends it to the target, runs the post processors in order, then loads `.internal-embed` elements | Images must be gone **before** the render; code, external links and embeds can be taken out by the **first** post processor |
| Post processors are kept sorted by `sortOrder` (a public argument of `registerMarkdownPostProcessor`); Obsidian's own and most plugins' have none, which counts as 0 | A processor with a very low `sortOrder` runs before all others |
| A plugin's code block processor looks for `code.language-<name>` in the rendered element | No `code` element there, no call |
| The sanitizer allows `iframe` and unknown schemes; it forbids the `style` element, not the attribute | HTML must not reach it |
| `![[x]]` and `![](x)` without a scheme become `span.internal-embed`; other images become `img`, and YouTube and tweet addresses an `iframe` afterwards | Without an `img` there is no player |
| Its math processor draws every `.math:not(.is-loaded)` with the same call as the public `renderMath`, and adds `is-loaded`. MathJax's `\href` makes an `a`; Obsidian lets `http`, `https` and `file` addresses through | Processors that run later are given that link (seen live by VERIFY-1), so formulas are taken out too (D4) and look the same when the guard draws them (D7) |
| MathJax (4.1.3) creates the `img` of `\mmlToken{mglyph}[src="…"]` while `renderMath` runs (seen live by VERIFY-2) | The request leaves before anything can check the drawing, so the source is checked first (D7) |
| After a backslash MathJax takes a run of ASCII letters, any case, else one character. `\verb` reads its argument by rules of its own | A left-to-right scan by the same rule finds every command, as long as no listed command reads like `\verb` (D7) |
| `finishRenderMath` writes MathJax's styles 100 ms after its last call | Not waited for (D7) |
| Mermaid is drawn by Obsidian's own library. Its image nodes accept `http` and `https` unless images are turned off, and Obsidian does not turn them off | A diagram can load a remote image: pick 2a's condition is not met |

## Goals / Non-Goals

**Goals:** nothing remote loads and no code in the text runs, for every caller, by construction; the look of ordinary replies stays; small pure core functions with properties that tests can check.

**Non-Goals:** a Markdown parser; a sanitizer; limits on notes shown by Obsidian; new settings.

## Decisions

### Accepted picks (Christoph, 2026-12-15)

Christoph answered "picks ok" (2026-12-15 19:12 UTC, `cmsg_01JFeYtwwdns7gBVg3jASaW5NpWPQxKjzxjtP9aSD7BQ3F`): every pick as recommended in the change's `run.md` (PM repo).

| # | Pick | Accepted |
| --- | --- | --- |
| 1a | A remote image or frame is a link that names the host; a click opens the browser | Accepted. An HTML frame shows as text (D3), since all HTML does |
| 2a | Other plugins' code blocks show as plain, highlighted code; Mermaid draws only if the probe shows it loads nothing remote | Accepted. The code read says it can load, so Mermaid is code (D5) |
| 3a | A note embed is a link to the note; vault images still show | Accepted |
| 4a | The user's own messages follow the same rule | Accepted |

### Accepted at gate P (Christoph, 2026-12-15)

Christoph answered "Picks ok" (2026-12-15 19:41 UTC, `cmsg_01JFeYtwwdns7gBVg3jASaW5CJwmrxkqDJ96FHsuQCKNwE`): every recommended pick of gate P, round 1.

| Question | Accepted |
| --- | --- |
| ADR 0051 | Accepted, with the additions of gate P: external links are kept from other plugins (D4), and the limits that remain are named |
| Mermaid | Diagrams show as code in the chat (D5); a "Draw diagram" button is a later idea |
| Text of the link for a remote image | "Sales chart (cdn.example.com)", or "Image (cdn.example.com)" without alt text (D3) |
| Remote images in notes the agent writes | A separate change right after this one, before `editor-action-wrong-note` (#89); not a known gap |

### Accepted after VERIFY-2 (Christoph, 2026-12-15)

Christoph answered "A" (2026-12-15 20:48 UTC, `cmsg_01JFeYtwwdns7gBVg3jASaW5DEYAyrqVvEwCoP3VwURjmH`): the chat draws only formulas made of known commands; a formula with anything else shows as its source. A rare but harmless command may then show as source until it is added (D7). The alternative was to show every formula as its source.

D1 to D4 and D6 to D8 are **Proposed** technical decisions, except the link text in D3 and choice "A" in D7.

### D1. One guard behind `renderMarkdown` (Proposed; brief question 1)

New `src/ui/chat/safe-render.ts`, the only module that imports `MarkdownRenderer`; an ESLint `no-restricted-imports` entry for `src/ui/**` enforces it. `main.ts` builds one `SafeMarkdown` and registers its post processor; the chat view gets it through `ChatViewHost` and puts it behind `renderMarkdown`. A render runs in four steps:

1. **Mask** (core): the text gets no image and no HTML syntax (D2).
2. **Render**: the target element goes into a `WeakSet`, then `MarkdownRenderer.render` runs.
3. **First post processor**: for a target in the set only, it settles former images and embeds, and takes external links, code and formulas out (D3 to D5). For every other element in Obsidian it returns at once, so notes are untouched.
4. **After the render**: check (D6), unmask the text, put the links and the code back, and draw the formulas in their places (D7).

*Why not the brief's default of cutting code out of the text:* a text scanner must agree with Obsidian's parser about what is code, for fences in lists and quotes, indented code and inline code. Where they differ, code would run. Here Obsidian's parser has already decided, and the first processor takes what it calls `code`.

### D2. Mask, do not recognize (Proposed; brief question 2)

New `src/core/chat/safe-markdown.ts`, pure. `maskMarkdown(text)` replaces single characters by private-use characters that do not occur in the text, one for each meaning, and returns the text with the key to undo it:

- the `!` of every `![`, wikilink embeds included. Obsidian then parses the rest as a link, with its own rules for references, titles and nesting;
- every `<`, except: a formatting tag of the spec's list written exactly `<name>`, `<name/>` or `</name>` (a closing tag only when an allowed opening tag of that name is open); `<!--` that has a `-->`; an autolink `<http…>`, `<https…>` or `<mailto:…>` without spaces or brackets;
- in `](<…>)`, the brackets and the spaces, so that a vault path with spaces still parses as an address;
- the `data:` of `data:image/`, because the sanitizer drops such an address from a link.

The `!` of an escaped `\![` and the `<` of an escaped `\<` get a mark each of their own (built by VERIFY-1, task 5.6). In prose the backslash before them goes, as in Obsidian; in code and formulas it stays. So an escaped `![` shows as a `!` and an ordinary link, not as an image.

**The property that makes it safe, tested over generated input:** the masked text holds no `![`, and no `<` that does not start one of the allowed forms. It holds without knowing what is code, so a wrong guess cannot exist. Code shows correctly because the characters are put back afterwards. The same masking runs on whole text, finished blocks and the streaming open block, so a half-written image is never an image.

`unmask(value, key)` puts the characters back, also in their percent-encoded form in an address. The marks are chosen per render from characters the text does not use.

### D3. Former images and embeds (Proposed; link text accepted)

After masking, an image is a link right after the image mark. The first post processor settles each one by its address, with `classifyAddress(address)` from core:

| Address | Shows |
| --- | --- |
| A file Obsidian finds from the vault root (the chat's `NoteResolver`) with an image, audio or video extension | Obsidian's own embed element, with the size from the alt text; Obsidian loads it right after the post processors |
| A note, or any other vault file (PDF, canvas, base) | A link; a note with its shortest unique label (`noteIdentityLinkEl`) |
| A wikilink target that does not exist | A link, unresolved as today |
| `http`, `https` | `a.external-link` "alt (host)" or "Image (host)"; the full address as tooltip; `rel="noopener nofollow"`. Taken out at once like every external link (D4) |
| `data:image/…` | `img` |
| Anything else (`file:`, `//host`, `\\host`, `\host`, unknown schemes) | The text as written; the alt text alone where Obsidian's sanitizer already dropped the address (`javascript:`) |

An address is judged as written and again after percent-decoding, and one backslash at its start is enough (Markdown reads `\\server` as `\server`). So `%2F%2Fhost`, `http%3A//host` and `\server` are text, not vault paths (built by VERIFY-1, task 5.2).

The host comes from `new URL(address).host`, so a user name before `@` does not count and an international name shows in its encoded form. The alt text is cut at 80 characters, so the host stays in view. An image inside a link stays text in Obsidian's parse, which reads no link inside a link (read in the code; task 1.2 (c) confirms it with the mark in place); that text becomes the alt text, or "Image (host)".

Text stays masked while the other post processors run, and any `![` or `<` in it that came from an entity (`&#33;[`) is masked too. So a plugin that renders a piece of the chat's text again finds no image or HTML syntax in it. Formulas are not in the text at that moment (D4).

### D4. Code, external links and formulas come back after all processors (Proposed; brief question 3, gate P finding 1, VERIFY-1 C1)

The first post processor takes each `pre` and each inline `code` out and leaves an empty `span.kinetic-code-slot`. When `MarkdownRenderer.render` has resolved, the original elements go back, unmasked. Fenced code is highlighted with Obsidian's public `loadPrism()` and gets a copy button with Obsidian's class `copy-code-button`, since Obsidian's own button is added by a processor that no longer sees the code. If Prism fails to load, the code shows without colours.

The same processor takes every external link out, after D3 has settled the former images, and leaves an empty `span.kinetic-link-slot`. External is every `a` that is not a note link, a tag or a place in the same text (`#…`): ordinary links, bare addresses Obsidian made into links, links made from remote images, and a note link whose address is outside (`[[https://host/x]]`; built by VERIFY-1, task 5.1). The whole element goes, with its text and any inline code in it, since the text can hold the address too. The links go back with the code, unmasked.

Last it takes every `.math` element out and leaves an empty `span.kinetic-math-slot`, inline, as a block, in a callout, in a table and in the text of a note link alike. Obsidian's math processor then finds no formula, and no other plugin sees one or a link made by its `\href`. The guard draws it after all processors (D7). A formula in the text of an external link is already out with that link; it is not drawn and shows as its source (accepted at gate P, round 2).

*Why:* a plugin that fetches something per link (a site icon, a link preview) would contact a host the model chose, and the host name itself can carry text from the notes. The check in D6 would come too late for that request. Formulas get no filter for `\href` instead: that would be a block list, which ADR 0051 point 6 excludes.

### D5. Mermaid, `query` and `base` are code (Accepted, Christoph, 2026-12-15)

Pick 2a gives the rule; the code read gives the answer (table above). Checking the source for image nodes would be a block list, which ADR 0051 point 6 excludes. Obsidian's `query` and `base` blocks are live views, so they are code as well. A "Draw diagram" button is a feature idea. If task 1.2 shows that a diagram cannot load anything remote, the plan is wrong here: stop and report (runbook), do not change the behaviour in APPLY.

### D6. Check after the render, and failing closed (Proposed; brief question 4)

- **Check:** before the links and the code go back, every element below the target with `src`, `srcset`, `poster`, `data`, an SVG `href` or a `url(` in `style` must point into the vault (`Platform.resourcePathPrefix`), to a `data:image/` address or into the document (`#…`). Anything else is removed and logged. It is a second line: it cannot undo a request.
- **Formulas:** what may be drawn is decided from the source, before the drawing (D7). As the second line, each drawn formula gets the same check before it goes into the chat, since it is drawn after the check above. What it removes counts in the same warning, still once per message. Links in a formula stay: a link is not loaded.
- **Fail closed:** if masking or the first processor throws, or the target is still in the `WeakSet` after the render (the processor did not run), the target is emptied and the port rejects. The callers then show plain text, as they do today. After a render in which the processor did not run, the guard rejects every later render before it starts, until the plugin reloads.

### D7. The guard draws formulas of known commands; callouts stay (Proposed; brief question 5, VERIFY-1 C1, VERIFY-2 C1; choice "A" accepted)

Callouts are drawn by Obsidian as today. Formulas that hold only known commands are drawn by the guard after the render, with Obsidian's public `loadMathJax`, `renderMath(source, display)` and `finishRenderMath`. These are what Obsidian's own processor uses, so a formula looks as before:

- **Check first:** core decides for each unmasked source whether it holds only known commands and environments (below). If not, the guard never gives it to `renderMath` and shows its source, like a formula that cannot be drawn. The exact string that was checked is the one drawn.
- The source is the element's text, unmasked (a backslash stays). `display` is true when the element has the class `math-block`.
- The outer element and its classes stay; the drawn formula becomes its content, and it gets `is-loaded`, as Obsidian does. It then replaces its slot.
- **Loading:** `renderMath` works only after `loadMathJax` has resolved, so the guard waits for it, and only when at least one formula may be drawn. A text without a formula, or with refused ones only, does not load MathJax.
- **Failure:** a formula that `renderMath` cannot draw shows its source, and so does every formula when `loadMathJax` fails. The rest of the text renders; this is not a failure of the guard (D6), since the source is plain text.
- **Styles:** `finishRenderMath` is called once per render, after the last formula, and not waited for. Obsidian delays it by 100 ms on purpose, and a streaming reply renders every 100 ms, so waiting would hold back each step. A rejection of its promise is caught.

**What is known** (new `src/core/chat/safe-formula.ts`, pure). The function scans the source from left to right as MathJax reads it: after a backslash a run of ASCII letters, any case, else one character. Every name must be on the list of commands, and so must every single character (`\,` `\;` `\{` `\|` `\\` and the like). A backslash at the end is refused. Commands in a comment (`%`) count too. `\begin` and `\end` need a literal name in braces that is on the list of environments.

**The rule for the list:** a command goes on it only if it defines nothing, loads nothing, reads its argument as ordinary TeX, and takes no attribute, style, class or id. `\href` is the one exception with an address. APPLY writes the names, from these groups:

| | Commands |
| --- | --- |
| On | Letters and symbols, operators, relations, arrows, delimiters and their sizes, accents, fractions, roots, binomials, sums, integrals and limits, fonts, `\text` and its variants, `\operatorname`, spacing, over- and underbraces, `\tag`, `\boxed`, `\cancel`, the colour commands that take a colour name or code; the usual environments (matrices, `cases`, `aligned`, `array`, `gathered` and the like) |
| On, with an address | `\href`: its link is not loaded, and no plugin is given it (D4) |
| Off, as examples of the rule; the code holds no such list | `\mmlToken`, `\def`, `\let`, `\newcommand` and its relatives, `\require`, `\verb`, `\style`, `\class`, `\cssId`, `\data`, `\bbox`, `\includegraphics`, `\unicode`, `\char` |
| Off for now | `\ce` and `\pu`: their argument has its own parser, so the scan proves nothing about it |

*Why the rule on arguments:* with a backslash as its delimiter, `\verb\alpha\\mmlToken{…}` reads as `\verb`, `\alpha`, `\\` and plain text to the scan, but MathJax would run `\mmlToken` (read in its code, not tried). This string is a test.

*Why a list of what is allowed:* a filter for `\mmlToken` would be a block list (ADR 0051, point 6), and `\let` and `\def` get around it. Drawing into an inert document still made the request, and `MathJax.tex2mml` is not public Obsidian API (4.2 record, VERIFY-2).

Task 1.2 (e) found no request for `\href`, `\style`, `\unicode` and `\require`, and this design concluded that drawing a formula loads nothing. VERIFY-2 showed that this is wrong: `\mmlToken{mglyph}[src="…"]` makes a request while it is drawn. If `renderMath` does not give the look of today, stop and report.

### D8. Port signature (Proposed)

`renderMarkdown(markdown, el, info: { id: string; final: boolean })`. `id` names the item in log lines; `final` is true for a whole text, false for the blocks of a streaming one, so a reply logs once.

### Placement (ADR 0011)

`src/core/chat/safe-markdown.ts` (mask, unmask, classify, label) and `src/core/chat/safe-formula.ts` (the known commands and environments, the scan), both without imports from outside core; `src/ui/chat/safe-render.ts` (Obsidian and DOM). No new port beyond D8, no adapter, no platform difference except that `\\host` is a network share only on Windows; it is text everywhere.

### ADR

[ADR 0051](../../../docs/adr/0051-text-in-the-chat-is-untrusted-when-it-is-rendered.md), **Accepted** (Christoph, 2026-12-15, gate P): text in the chat is untrusted when it is rendered. It constrains every later change that renders agent text.

## Open questions for Christoph

None open. ADR 0051, Mermaid as code and the wording of the link were answered on 2026-12-15 as recommended (Accepted at gate P, above).

## Libraries considered

| Option | Reference images, nested HTML, incomplete text | Bundle | Verdict |
| --- | --- | --- | --- |
| A Markdown parser (`micromark`, `mdast-util-from-markdown`, `markdown-it`) | Handles all three by its own rules, which differ from Obsidian's (wikilinks, `$` math, callouts, `%%`); each difference is a possible leak | Tens of kilobytes or more (estimate, not measured) | Rejected, as in ADR 0033 |
| DOMPurify | Cleans HTML, not Markdown; runs no earlier than Obsidian's own. Obsidian's copy is not a public API | Own copy needed | Rejected |
| Extending the scanners in `note-paths.ts` and `markdown-blocks.ts` | Would need all three added | None | Rejected: must agree with Obsidian's parser (D1) |
| Masking (D2), with Obsidian's parser doing the parsing | All three, by Obsidian's own rules | About 100 lines | **Pick** |
| Prism for highlighting | - | None: Obsidian's public `loadPrism()` | **Pick** |

## Log points

Source `chat-session`. Never an address, a host, alt text, a formula's source or any of the text. The error object of a failure is passed as a detail, as today.

| Level | When | Line |
| --- | --- | --- |
| debug | A final render held something that was not loaded, or a formula not drawn because of the list (also when that is the only count) | "Content not loaded in the chat" with `id` and counts: `images`, `embeds`, `html`, `formulas`. No command name and no source |
| warn | The check after a render removed something, once per message | "Content that points outside was removed after the render" with `id` and the count |
| warn | The guard failed | The callers' existing lines: "Markdown could not be rendered, showing plain text" and "User message could not be rendered as Markdown, showing plain text"; new for a diff: "Diff could not be rendered, showing plain text", with the item's id |

## Evidence table

| Requirement | Code today | Tests |
| --- | --- | --- |
| The reply streams into the chat | `src/ui/chat/markdown-stream.ts:41`, `:80`, `:107` | `tests/transcript-view.test.cjs:260`, `:275`, `:290` |
| A part of the transcript that fails to render… | `src/ui/chat/markdown-stream.ts:138` | `tests/transcript-view.test.cjs:304`; `tests/message-view.test.cjs:494` |
| Links to notes in the chat behave as in Obsidian | `src/ui/chat/note-links.ts:165`, `src/ui/chat/chat-view.ts:582` | `tests/note-links-dom.test.cjs:30` to `:82`; embeds only in the live renderer (task 1.3 adds what is missing) |
| The user's message is rendered as Markdown | `src/ui/chat/user-markdown.ts:10` | `tests/user-markdown.test.cjs:44`, `:62`; `tests/message-view.test.cjs:167`, `:173` |
| Vault paths in a reply show as note links | `src/ui/chat/renderers/simple.ts:24` | `tests/transcript-view.test.cjs:831` to `:887` |
| Copy and Insert use only the reply's own text | `src/core/chat/transcript/reply-text.ts` | `tests/message-view.test.cjs:396`, `:408`, `:424` |
| A command's result shows as a block… | `src/ui/chat/renderers/command-block.ts:29` | `tests/message-view.test.cjs:469`, `:494` |
| A diff in tool output | `src/ui/chat/renderers/blocks.ts:324` | `tests/transcript-view.test.cjs:124` |
| New: nothing loads; images as links; code; HTML; plain text; log | none on `main` | tasks 2.1 to 3.5 and group 5, each with tests; live in 4.2 and 4.3 |
| New: no external link from a formula reaches another plugin | none on `main`; built by 6.1 in `src/ui/chat/safe-render.ts` (`takeOutMath`, `drawFormulas`) | task 6.1; live in 4.2 and 6.3 |
| New: a formula is drawn only when it holds nothing but known commands | `src/ui/chat/safe-render.ts` (`drawFormulas`) gives every formula to `renderMath`; changed by 7.1 | task 7.1; live in 4.2 and 7.3 |

## Risks / Trade-offs

- **Obsidian changes the order or the timing of post processors** → every render checks that the guard ran, and plain text follows if not (D6). AGENTS.md gets the re-check after an Obsidian update; PR 33 (the `obsidian` types, 1.16.0) is open today.
- **Obsidian's parser treats the private-use marks unexpectedly** (as part of a link, or in an address) → task 1.2 checks them before any code is built on them. If they do not survive, stop and report: the brief's placeholder scanner is the alternative and needs an UPDATE.
- **Another plugin's processor also registers a very low order** → it could run first and see the code and the links. Accepted: the order is chosen by the plugin's author, not by the model's text.
- **Accepted limit: other plugins still see the chat's plain words**, and one that watches the page after the render sees the finished message, links included. What it then does, a request included, is the behaviour of a plugin the user installed, as everywhere else in Obsidian. The guard gives their post processors no code, external link, formula, remote image or HTML; D6 removes remote content they add, but cannot undo a request.
- **Plugins that decorate external links do not do so in the chat**, plugins that act on formulas do not see those in the chat, and a formula inside the text of an external link shows as its source, since it goes out with the link and is not drawn. All follow from D4.
- **Accepted limit: an address in angle brackets inside an HTML block disappears.** In a raw block such as `<details>`, `<https://example.com>` is not shown, because Obsidian's sanitizer drops it as an unknown tag. Read in the code at gate P, not seen live, and not a regression: masking leaves such a text as written, so Obsidian gets the same input as on `main`. Nothing loads, and Copy has the address. Masking the bracket instead would break such addresses in ordinary text.
- **A harmless command that is not on the list shows as source.** Accepted with "A" (Christoph, 2026-12-15). This includes macros the user defines in notes or through a plugin, and chemistry formulas (`\ce`, `\pu`).
- **Accepted limit: MathJax keeps macros between formulas** (seen by VERIFY-2). A formula in a note that gives a listed command another meaning would change it in the chat too (not run). The chat itself cannot define anything, and such a note can already load an image itself when it is shown. For notes the agent writes, the separate change after this one covers formulas as well as images (proposal.md, Out of scope).
- **Obsidian updates MathJax and it reads a source differently** → the formula check of 4.2 is repeated after an Obsidian update (AGENTS.md, task 7.2).
- **A browser may look up the host names of links in advance.** From general knowledge Chromium does so only for pages served over `http`, and Obsidian's are not. Not checked here: the local server cannot see it. Ordinary links in replies have the same property today.
- **Less to see:** no Mermaid, Dataview or note content in replies. Accepted with picks 2a and 3a.
- **Cost while streaming:** masking is one pass over the open block, at most every 100 ms. A formula in the open block is drawn again with it, as today.

## Migration Plan

None: no setting or stored data changes. Saved conversations hold the text as written and are guarded when shown. Rollback is the previous version.
