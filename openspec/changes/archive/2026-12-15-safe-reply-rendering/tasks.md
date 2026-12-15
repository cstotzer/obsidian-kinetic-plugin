# Tasks

Known gaps: fixes none in the register (found by the review of 2026-12-15, S1 and S2). Found by the plan, not fixed: none. Remote images in notes the agent writes are covered by a separate change right after this one, before `editor-action-wrong-note` (#89). APPLY and VERIFY add any find here. The register is updated after the merge.

Every group ends with `npm test` and `npm run build:release` passing; `npm run lint` and `npm run typecheck` where code changed. No setting, no migration, `SETTINGS_VERSION` unchanged. Release-worthy (`main.js`, `styles.css`): gate V cuts a beta, ARCHIVE bumps the patch version (not a task here). Run each command on its own from the repo root. Picks 1a to 4a, D5, the link text in D3, choice "A" in D7 (only formulas of known commands are drawn) and ADR 0051 are accepted; the rest of D1 to D4 and D6 to D8 is Proposed (design.md).

**Probe rules (1.1, 1.2, 4.2):** dev vault only (AGENTS.md, Manual checks in Obsidian). The server listens on `127.0.0.1` and logs method and path; no outside address and no real note text. Probe notes and the server script are temporary (scratch folder, `Wiki/test/` in the dev vault) and removed afterwards. Processors are registered through the loaded plugin in `browser_evaluate` and are gone after `npm run dev:obsidian -- reload`.

## 1. Reproduce and pin (no change to `src/`)

- [x] 1.1 Reproduce the requests on the build of `origin/main`: `npm run dev:obsidian -- status` (start if needed), `npm run build`, `npm run dev:obsidian -- reload`. Start the local server. Render each form through the open chat view's `renderMarkdown`, with a path of its own per form: `![](…)`, a reference image, an image in a link, in a table and in a callout; `<img src>`, `srcset`, `iframe`, `video` with `poster`, `audio`, `source`, `object`, `embed`, SVG `image` and `use`, `input type=image`, `style` with `url()`; a protocol-relative address; `![[Probe]]` where the note Probe holds a remote image. For YouTube and tweet links record only whether an `iframe` appears, in a view with the network off. Then send one user message with an image link to the server through the input. Record under "1.1 record" for each form: request yes or no, without a click. At least the plain image must reproduce; if it does not, stop and report. A form without a request stays covered by the guard but gets no scenario check in 4.2.
- [x] 1.2 Probe what the design rests on, same build, and record under "1.2 record": (a) a throwaway code block processor and a general post processor see fenced, inline and indented code in a rendered reply, and a throwaway link processor that loads an icon from the local server for each external link sees an ordinary link in it and makes the request; (b) a post processor with `sortOrder` `Number.MIN_SAFE_INTEGER` runs before both, before math and before embeds load, and an element it removes, code or an external link, is not processed; (c) the marks of design.md D2 survive Obsidian's parser: an image mark before a link (inline, reference, wikilink, vault path, path with spaces), in an image inside a link (`[![build](…)](…)`: one link to the outer address, the inner image left as text), in an address, in code, in math, in a table, and a masked `data:image/`; (d) a Mermaid image node pointing at the server makes a request; (e) math with `\href`, `\style`, `\unicode` and `\require` makes none; (f) the elements and classes of today's highlighted code block and its copy button, with a screenshot `.ui-checks/safe-reply-rendering-code-before.png`. If (a) does not reproduce, or (b), (c), (d) or (e) differs from design.md, stop and report: the plan needs an UPDATE.
- [x] 1.3 Baseline tests against today's code, only cases not already pinned (design.md, Evidence table): the text each caller passes to `renderMarkdown` (reply while streaming and final, command block, user message, diff), the plain-text fallback of a diff, and Copy and Insert of a reply with an image link, HTML and a code block unchanged. Files: `tests/transcript-view.test.cjs`, `tests/message-view.test.cjs`. Verify: `npm test` and `npm run build:release` pass.

## 2. Core

- [x] 2.1 `maskMarkdown` and `unmask` (D2) in new `src/core/chat/safe-markdown.ts`. Tests in new `tests/safe-markdown.test.cjs`: the property (no `![`, no `<` outside the allowed forms) over a list of hostile texts and over generated ones with a fixed seed; unmask gives back the input exactly; each allowed form stays, a tag with an attribute does not, a lone closing tag does not; comments, also `<!-->`; autolinks; `](<a b.png>)`; `data:image/`; marks avoid characters the text uses; a text cut at every position keeps the property (streaming).
- [x] 2.2 `classifyAddress` and the link label (D3) in the same file. Tests: `http`, `https` with user name, port, upper case and an international host; `file:`, `//host`, `\\host`, `javascript:`, `data:text/html` and `data:image/png`; a vault path, also percent-encoded; with and without alt text; a long alt text keeps the host; an address that does not parse is text. Verify: `npm test`, `npm run lint`, `npm run typecheck` and `npm run build:release` pass.

## 3. The guard

- [x] 3.1 `SafeMarkdown` in new `src/ui/chat/safe-render.ts` (D1): mask, render, the first post processor for its own targets only, unmask in text and attributes, math unmasked first, entity-made `![` and `<` masked for the other processors. Tests in new `tests/safe-render.test.cjs` with a fake renderer that runs a list of post processors in order (extend `tests/helpers/fake-dom.cjs` where needed): an element of a note is untouched; a later processor sees no `![` and no `<` in text; text and addresses are right at the end.
- [x] 3.2 Former images and embeds (D3). Tests: every row of D3's table; a size in the alt text; an image inside a link; a later processor for external links finds no link made from a remote image, and the link is in its place at the end; a note embed has its shortest label and gets the unresolved look when missing (`markUnresolved`); the click handler opens it as any note link.
- [x] 3.3 Code and external links (D4, D5): both taken out by the first processor and put back after the render; code highlighted with `loadPrism()`, copy button. Styles in `styles.css` only if the look differs from 1.2 (f), with `kinetic-` names. Tests: a processor for `code.language-probe`, one for inline code, one for Mermaid and one for external links (an ordinary link, a bare address, a link with inline code in its text) find nothing; note links, tags and `#…` links stay in place for them; order and place of several blocks and links are kept, in a list and a table too; a link comes back with its text and address as written; the button copies the code as written; a failing `loadPrism` leaves plain code.
- [x] 3.4 The check after the render and failing closed (D6), with the log points (design.md, Log points). Tests with the recording log: a remote `src` added by a later processor is removed with one warning; a vault address and `data:image/` stay; a throwing mask and a processor that did not run reject and leave the target empty; after the latter the next render rejects without calling the renderer; the debug line once per final text with counts; no line holds an address, a host or text.
- [x] 3.5 Wire it: `renderMarkdown(markdown, el, info)` (D8) in `context.ts` and its three callers, the diff's fallback warning, `ChatViewHost`, `chat-view.ts`, the registration in `main.ts`, and the ESLint rule that only `safe-render.ts` imports `MarkdownRenderer` (case in `tests/architecture-rules.test.cjs`). Update the `mocks` of tests that load `main.ts` or `chat-view.ts`. Tests: all callers go through the guard (`tests/chat-view-wiring.test.cjs`); a streamed image in pieces never reaches the renderer as an image. Verify: `npm test`, `npm run lint`, `npm run typecheck` and `npm run build:release` pass.

## 4. Docs and checks

- [x] 4.1 Docs: README, "Network" (the chat shows remote images as links that name the host and opens them only on a click; code of other plugins and diagrams show as code; other plugins are not given the chat's external links); `docs/architecture.md` (the two files, the render steps); AGENTS.md, Pitfalls (render chat Markdown only through the guard, ADR 0051; after an Obsidian update repeat 1.2 (b) and (c) and 4.2). Verify: `npm test` and `npm run build:release` pass.
- [x] 4.2 Manual check, safety (VERIFY runs it): `npm run build`, `npm run dev:obsidian -- reload`. Repeat every form of 1.1 and the processors of 1.2 (a) and (d) with the new build: the server logs no request, no processor is called, no `iframe` appears. VERIFY-2 repeats this task as a whole, because group 6 changes the guard. The link processor of 1.2 (a) gets a reply with an ordinary external link and a remote image: it is given neither, and the server logs no icon request. The same with a formula `\href{<server address>}{x}` in its three forms (inline, as a block, in a callout), with MathJax already loaded (render one formula first): the processor is given no link and no `.math` element, the server logs no icon request, and the formulas show. Formulas that would load an image while they are drawn (group 7): `\mmlToken{mglyph}[src="<server address>"]{}` inline, as a block and in a callout, the same built by `\def` and by `\let`, and `\verb\alpha\\mmlToken{mglyph}[src="<server address>"]{}`: the server logs no request and each shows its source. VERIFY-3 repeats the formula forms of this task, one streamed reply and one reopened conversation, not the whole task: only the drawing of formulas changes, and VERIFY-2 passed the rest. Also a message with an image sent through the input, a reply in which the agent is asked to write an image link to the server (streamed), and a saved conversation with such a reply reopened after a reload. Then click one image link and one ordinary link to the server: exactly one request each, from the browser. In a note, the throwaway processors still run. Record under "4.2 record"; screenshot `.ui-checks/safe-reply-rendering-links.png`.
- [x] 4.3 Manual check, look (VERIFY runs it): a reply with a vault image (wikilink, Markdown link, with a size), a vault audio file, a note embed, a table with `<br>`, a callout, math with `<`, a highlighted code block, inline code and a Mermaid block. Compare the code block with 1.2 (f). Copy from the code block, and Copy of the reply, give the text as written. Hover shows the full address. `browser_console_messages`: no errors from the plugin. Log level debug: the `chat-session` lines hold no address. Screenshots `.ui-checks/safe-reply-rendering-look.png` and `.ui-checks/safe-reply-rendering-code-after.png`. Record under "4.3 record".

## 5. Found by VERIFY-1, inside the plan

- [x] 5.1 A note link whose address is outside (`[[https://host/x]]`, `[[//host/x]]`) was given to other plugins' processors. It is taken out like any external link (D4).
- [x] 5.2 An image address that leaves the vault only once decoded (`%2F%2Fhost`, `http%3A//host`, a tab in the scheme) or starts with one backslash (Markdown reads `\\server` as `\server`) became a note link. It shows as text (D3).
- [x] 5.3 `![[x.png|60]]` and `![a|80x40](x.png)` lost their size: Obsidian reads it from the embed's `width` and `height`, not from `alt`. The label of a remote image no longer shows the size, nor the whole address of `![[https://…]]`.
- [x] 5.4 An image by reference inside a link (`[![b][1]](…)`), or one whose address holds brackets or emphasis characters, showed its source instead of its alt text. Image syntax in code inside a link stays as written.
- [x] 5.5 An HTML `<pre>` without `code`, or with text beside it, showed its text twice, with a mark in it.
- [x] 5.6 `\<` and `\![` in prose showed their backslash. Two more marks (`escapedLt`, `escapedBang`) keep it in code and drop it in prose; an escaped `![` is a `!` and an ordinary link, as in Obsidian.
- [x] 5.7 The chat could stop following its end when a reply with vault images completed (`src/ui/chat/message-list.ts`): the content gets shorter for a moment, and the browser's move up was read as the user's. Also on `main` (15 of 25 replays there); the requirement "The reply streams into the chat" covers it.

## 6. Formulas (UPDATE-2: VERIFY-1 C1)

- [x] 6.1 Formulas are taken out and drawn by the guard (D4, D6, D7) in `src/ui/chat/safe-render.ts`, tests first. `tests/helpers/fake-obsidian-render.cjs` gets block formulas, a math processor that turns `\href` into an `a`, and stubs for `loadMathJax`, `renderMath` and `finishRenderMath`; add the new imports to the `mocks` that need them. Tests in `tests/safe-render.test.cjs`: a later link processor finds no link and no `.math`, for an inline formula, a block and one in a callout; order and place are kept; `display` is right for both kinds, and the outer element keeps its classes and gets `is-loaded`; `$x<y$` reaches `renderMath` unmasked (replaces the test "math is unmasked before it is drawn"); a throwing `renderMath` and a failing `loadMathJax` show the source and the rest of the text renders; a text without a formula does not load MathJax; a remote `src` in a drawn formula is removed with one warning, and a link in it stays; `finishRenderMath` is called once and the render does not wait for it. Verify: `npm test`, `npm run lint`, `npm run typecheck` and `npm run build:release` pass.
- [x] 6.2 Docs: `docs/architecture.md` (the render steps: formulas are taken out and drawn by the guard); ADR 0051, Consequences: one line that plugins which act on formulas do not see those in the chat (decision and status stay); AGENTS.md "Chat Markdown" only if its re-check, which names 4.2, does not cover formulas. Verify: `npm test` and `npm run build:release` pass.
- [x] 6.3 Manual check, look of formulas (VERIFY runs it), on the new build: inline, as a block, in a callout and in a table, each compared with the same formula in a note; a reply with formulas while it streams; and the first formula after a start of Obsidian. Expected: they look as in the note, at the right size and with their styles, also once the reply is complete, and `browser_console_messages` shows no error from the plugin. Screenshot `.ui-checks/safe-reply-rendering-math.png`. Record under "6.3 record".

## 7. Only formulas of known commands are drawn (UPDATE-3: VERIFY-2 C1)

- [x] 7.1 The check of a formula's source (D7), tests first: a pure function with its lists of commands and environments in new `src/core/chat/safe-formula.ts`, used in `drawFormulas` of `src/ui/chat/safe-render.ts` before `loadMathJax` and `renderMath`. Core tests in new `tests/safe-formula.test.cjs`: each group of D7 is allowed, `\href` too; refused are the forms of the 4.2 record that loaded (inline, by `\def`, by `\let`), `\verb\alpha\\mmlToken{…}`, every "off" name of D7 with `\ce` and `\pu`, an unknown name, a command in a comment that is not listed, `\begin` with a name that is not literal or not listed, a lone backslash at the end, an upper-case variant of a listed name that is not itself listed, a listed name with letters after it; `\\` before text in a matrix is allowed; over generated sources with a fixed seed, an allowed one holds no command outside the list. Guard tests in `tests/safe-render.test.cjs`: a refused source never reaches `renderMath`, shows unmasked and keeps its place, next to one that is drawn; the string that was checked is the one drawn; a text with only refused formulas does not load MathJax; the debug line counts `formulas`, also as the only count, and holds no command name and no source. Verify: `npm test`, `npm run lint`, `npm run typecheck` and `npm run build:release` pass.
- [x] 7.2 Docs: `docs/architecture.md` (the render steps and the new file: a formula's source is checked before it is drawn); ADR 0051, Consequences: one line that a formula with a command the plugin does not know shows as its source (decision and status stay); AGENTS.md "Chat Markdown": after an Obsidian update repeat the formula check of 4.2, since MathJax may change. Verify: `npm test` and `npm run build:release` pass.
- [x] 7.3 Manual check, the list (VERIFY runs it), on the new build in the dev Obsidian with the local server and the probe rules above: draw every listed command and environment once through the guard, each with arguments that fit it, `\href` with the server's address. Expected: the server logs no request, and none shows its source or an error because of the list. Then look once at a drawn formula next to the same one in a note (6.3 is not repeated). Record under "7.3 record".

## 1.1 record

APPLY-1, 2026-12-15, Obsidian 1.15.1, dev vault, build of `fc47968`'s `src/` (this branch differs from `main` only in docs). Server on `127.0.0.1:8765` logging method and path (24 lines). Each form rendered through the open chat view's `renderContext().renderMarkdown`, path of its own per form.

| Form | Request |
| --- | --- |
| `![](…)` | yes |
| reference image | yes |
| image in a link | yes (the image; the link was not clicked) |
| image in a table | yes |
| image in a callout | yes |
| `<img src>` | yes |
| `<img srcset>` | yes |
| `<iframe>` | yes |
| `<video poster>` | yes |
| `<video src>`, `<audio src>`, `<video><source src>` | yes, each |
| `<object data>`, `<embed src>` | no (removed by the sanitizer) |
| SVG `image` | yes |
| SVG `use` | no (`href` removed) |
| `<input type=image>` | yes |
| `style` with `url()` | yes |
| `![x](//host/path)` | no network request: the address resolved to `app://` (`ERR_FILE_NOT_FOUND`) |
| `![[Probe]]`, Probe holds a remote image | yes (the embed's image) |
| YouTube and tweet addresses | an `iframe` appears for both. **Not run with the network off:** both were rendered with the network on, and a request to the tweet address left the machine (blocked by the response, `NotSameOrigin`; no note text in it). Not repeated |
| One user message with an image link, sent through the input | yes (`/u/user-message`) |

The plain image reproduces. The conversation from that message stays in the dev vault.

## 1.2 record

Same build and server. Throwaway processors registered through the loaded plugin; gone after `dev:obsidian -- reload`.

- (a) Reproduces. A code block processor for `probe` ran for a fenced block. A general post processor saw `pre` (2) and `code` (3) for a fenced, an inline and an indented block. A link processor that loads an icon per external link made one request for the ordinary link and one for the bare address (`/a/icon-…`).
- (b) Confirmed. A processor with `sortOrder` `Number.MIN_SAFE_INTEGER` ran first, before the code block processor and the general ones. At that moment `pre`, `code` and `a.external-link` existed, the `.math` span was not drawn (no `mjx-container`), and `.internal-embed` had no `is-loaded`. A second early processor that removed `pre`, `code` and `a.external-link`: the code block processor, the general one and the icon one saw none of them; no icon request. Math was drawn afterwards.
- (c) Confirmed. The mark (U+E000) before `[alt](url)` stays as a text character in front of an ordinary link, for an inline, a reference, a wikilink (also with a size), a vault path and a path with spaces (marks for the brackets and the space, address kept). In an image inside a link (`[MARK[build](inner)](outer)`) Obsidian makes one link to the outer address and the inner part stays text `[build](inner)`. In an address the mark is percent-encoded (`%EE%80%80`); in code and in math it stays text; in a table it works. A masked `data:` (U+E002 `ata:image/…`) renders as a link with the mark in the address. An unmasked `data:image/` address inside a link has no usable `href` (the sanitizer drops it; my throwaway icon processor threw on it).
- (d) Confirmed: a Mermaid `A@{ img: "<local address>" … }` node made a request (`/d/img-node`). Mermaid is code, as D5 says. (The HTML-in-label and `click` cases were not run: the throwaway icon processor threw before them. Not needed for the plan.)
- (e) Confirmed: math with `\href`, `\style` with `url()`, `\unicode`, `\require`, `\includegraphics` and `\class` made no request. `\href` makes an `<a>` with the address (a link, nothing loaded); `\style` drops the `url()`.
- (f) Today's code block: `pre.language-js > code.language-js.is-loaded` with Prism `span.token …` children, and `button.copy-code-button` (Lucide `copy` icon) as a child of `pre`. An indented block is `pre > code` (no language class) with the same button. Inline code is a plain `code`. Screenshot `.ui-checks/safe-reply-rendering-code-before.png`.

Nothing contradicts design.md. Cleanup: server stopped, `Wiki/test/Probe.md` and the folder deleted, window reloaded.

## APPLY-1 notes

- 2026-12-15, Sonnet 5.5. Tasks 4.2 and 4.3 are left open for VERIFY, as the runbook says. `npm test` 3556 pass, `npm run lint`, `npm run typecheck` and `npm run build:release` pass.
- Smoke check on the new build in the dev Obsidian (not the full 4.2): the forms of 1.1 that reproduce (Markdown image, `<img>`, `<iframe>`, `style` with `url()`, SVG `image`, `<video poster src>`, an ordinary link with an image in a link, a Mermaid image node) were rendered through the chat view's `renderMarkdown`; the local server logged no request. A vault image embed showed (`img` with the `app://` address, not removed by the check); a note embed and a missing one showed as links; a highlighted block had its copy button; Mermaid showed as code.
- The architecture rule uses ESLint's base `no-restricted-imports` with `importNames` (a second `@typescript-eslint/no-restricted-imports` block would replace the options of the folder blocks); the case is in `tests/architecture-rules.test.cjs`.
- `tests/helpers/fake-obsidian-render.cjs` draws what Obsidian 1.15.1 draws for the forms of 1.2 and runs the post processors in `sortOrder`; the guard's tests (`tests/safe-render.test.cjs`) rely on it, so they inherit the probes' result, not Obsidian itself. 4.2 repeats the probes in the real app.
- Obsidian turns an address inside the text of a masked tag, for example `<img src="https://host/x">`, into an ordinary autolink that includes the closing quote and bracket. It shows as a link and loads nothing; not a gap.
- The user message sent in 1.1 stays as a conversation in the dev vault.
- Found, not fixed, out of this change's scope: none.

## 4.2 record

VERIFY-1, 2026-12-15, Obsidian 1.15.1, dev vault. Every address outside `127.0.0.1` was blocked in the window (Playwright `route`, checked with a blocked and an allowed control image), so no probe request left the machine. Server on `127.0.0.1:8765`. The block, inline code and link processors of 1.2 (a) ran with `sortOrder` 100; the link processor takes every `a` with an `http`, `https` or `//` address.

- **4.2 stays open** because of the formula link below; everything else passed.
- 42 forms in all. Those from 1.1 and 1.2 (d): no request, no processor called, no `iframe`. Empty and comment-only texts do not trip the fail-closed check.
- 20 forms the tests did not have, none loaded anything: attributes inside an autolink in an HTML block, the same in `<pre>`, `\href` and `\style` and `\includegraphics` and `\unicode` in math, wikilinks and embeds with a web address, images in footnotes (normal and inline), entity-made syntax, escaped syntax, an image in a title and in an angle address, comments closed early (`--!>`, `<!-->`), images in headings, tasks, highlights and strikethrough, `query` / `base` / `dataview` blocks, upper-case and `link` / `meta` / `base` tags, `ftp:` / `app:` / `blob:` / `http:host` addresses, a tab or encoded slashes in an address, `data:image/svg+xml` that names a remote image, `<img` in math, an image in an embed's label, images in `<details>` and `<sub>`, protocol-relative and `obsidian:` links.
- **Open, needs a plan change:** a formula with `\href{https://host/…}{x}`. Obsidian's math processor makes an `<a>` with the address, and the link processor, which runs after it, was given it and requested its icon (once MathJax is loaded; the first formula after a start was not seen). Nothing loads without such a plugin. D3 and D7 leave math to Obsidian's processor, so this is not fixed here. Proposed: take math out with the code and the links, and draw it after the render with Obsidian's public `renderMath` and `finishRenderMath`.
- Live: a message with these forms sent through the input, and the reply of the agent (Claude Haiku 5.5), streamed: no remote `src` in the chat in any of the 116 states recorded while it streamed, no request, no processor called. On the build of `main` the same run did request the images and the frame, so the method detects loads. Reopened after a reload, and the conversation APPLY-1 left: no request.
- One click on the image link and one on the ordinary link: one request each, from the browser (plus its `favicon.ico`). Hover shows the full address for both.
- In a note the three processors ran as before.
- Screenshot `.ui-checks/safe-reply-rendering-links.png`.

**VERIFY-2**, 2026-12-15, build of `94a7ad0`, Obsidian 1.15.1 (MathJax 4.1.3), same setup: addresses outside `127.0.0.1` blocked in the window and checked with a control image, server on `127.0.0.1:8765`, the three processors with `sortOrder` 100 (the link processor also looks for `.math`).

- **4.2 stays open, the plan is wrong about formulas (D7, task 1.2 (e)): drawing a formula can load an image.** `$\mmlToken{mglyph}[src="<server address>"]{}$` made a request inline, as a block and in a callout. MathJax creates an `img` while `renderMath` runs, so the check of D6 removes the element (and logs its warning) after the request has gone. It needs no other plugin and no click. The address can be built by a macro (`\def\zy#1{…}`), `\let` gives the command another name, and a macro defined in one formula still worked in a later one. `MathJax.tex2chtml` called without the guard makes the same request, so this is MathJax's behaviour, not the guard's drawing.
- Probed for a fix: drawing with MathJax's adaptor pointed at an inert document still made the request. `MathJax.tex2mml` gives the structure without a request, but it is not public Obsidian API, and checking first and drawing second runs the source twice with macros that persist.
- The formula links of C1 are fixed: `\href` inline, as a block, in a callout and in a table: no link and no `.math` given to the processors, no icon request, the formula shows. 19 more formula forms (`\style` and `\bbox` with `url()`, `image-set()` and an escaped `url`, `\mmlToken` with `style`, `href` and `mathbackground`, `\data`, `\class`, `\unicode`, `\require`, `\includegraphics`, `\text` with HTML): no request except `mglyph`.
- 59 forms without `mglyph`: every form of 1.1 except the embed of the note Probe, 1.2 (a) and (d), and 33 more, most of them not in the tests (frontmatter, callout title, type and metadata, collapsed and quoted references, entity and backslash addresses, zero-width, fullwidth and private-use characters, nested embeds, footnotes, a tag with a line break, `<img/src`, NUL, an SVG in `data:` that names a remote image, escaped pipes in tables, and others). No request, no processor called, no `iframe`.
- Live: a message with these forms through the input and the streamed reply (Claude Haiku 5.5): 118 states recorded, no remote element, no undrawn formula, no processor called, no request; the chat stayed at its end. Reopened after a reload: no request from the chat.
- One click on the image link and one on the ordinary link: one request each, from the browser (plus its touch icon). The tooltip is the full address. In a note the three processors ran.
- Screenshot `.ui-checks/safe-reply-rendering-v2-live.png`. Cleanup: conversation, probe notes and folder deleted, server and dev instance stopped.

**VERIFY-3**, 2026-12-15, build of `539a240`, Obsidian 1.15.1, dev vault. Only the formula forms, one streamed reply and one reopened conversation, as the task says. Every probe address was on the server `127.0.0.1:8765`; nothing was blocked in the window, so other plugins behaved as usual. The link processor of 1.2 (a), which also looks for `.math`, ran with `sortOrder` 100.

- **4.2 passed.** `\mmlToken{mglyph}[src=…]`, the same by `\def` and by `\let`, and the `\verb` string, each inline, as a block and in a callout: no request, each shows its source. `\href` in the three forms: drawn, no link and no `.math` given to the processor, no icon request.
- 32 more formulas, each in the three forms, none made a request: CSS put into the colour arguments of `\fcolorbox`, `\colorbox`, `\color` and `\textcolor` (`url()`, `image-set()`, `mask-image`; MathJax answers "Invalid color value" to most), attributes in `\cancel[…]`, `\bcancel[…]` and `\cancelto[…]`, `\mmlToken` in an array's column type, in `$…$` inside `\text`, after a comment, by `\csname` and as an environment name, `^^5c` and an entity for the backslash, a look-alike letter in the name, HTML in `\text` and `\tag`, text after a dimension (`\hspace`, `\\[…]`), an attribute after `\begin{array}`, a quote in the address of `\href`, and others.
- Controls: `MathJax.tex2chtml` with the `mglyph` form, called without the guard, made its request; in a note the link processor was given the plain link and the `\href` link and requested both icons.
- Live: a message with these forms, an image and a link through the input, and the streamed reply (Claude Haiku 5.5): 84 states recorded, no remote element, no processor called, no request. After a reload the conversation opened again, and once more from the history with the processor registered: 6 formulas drawn, 10 as source, no request.
- No console error while the message was sent and the reply streamed. Screenshot `.ui-checks/safe-reply-rendering-v3-live.png`.
- Cleanup: the conversation, the probe note and its folder deleted, server and dev instance stopped.

## 4.3 record

VERIFY-1, same setup, after the fixes of group 5.

- Vault images as wikilink with a size, Markdown link, and wikilink with width and height; an audio file; a note embed (a link that opened the note); a table with `<br>`; a callout with `<sub>` and `$x<y$`; code, inline code, Mermaid and an unknown language: as planned. The code block has the colours and the copy button of 1.2 (f).
- Copy of the code block and Copy of the reply gave the text as written; the saved conversation holds it without any mark.
- Scroll: 29 replays of a streamed reply with images ended at the end of the chat, and so did the live reply.
- Log (debug): "Content not loaded in the chat" with the id and counts only. No console error from the plugin in the messages read; the console was not read again after the last live run, which counted 4 errors.
- Screenshots `.ui-checks/safe-reply-rendering-look.png` (before 5.3 and 5.7) and `.ui-checks/safe-reply-rendering-code-after.png`.
- Not checked live: a command block and a diff (same port, covered by `tests/chat-view-wiring.test.cjs`), and Insert (uses the same text as Copy).
- Cleanup: the conversation APPLY-1 left and the four of this round deleted through the history list, probe files removed, dev instance and server stopped.

## 6.3 record

VERIFY-2, 2026-12-15, same setup as its 4.2 record.

- The same Markdown in a note and through the guard, side by side: inline, as a block, in a callout (inline and block), in a table, with text and with a broken formula. All 11 formulas have the same classes, markup, width, height, font size and colour.
- While the reply streamed no formula was seen undrawn. After a reload, with MathJax not yet loaded, the reopened conversation drew all 32 of its formulas with their styles.
- No console error from the plugin. Smart Connections logged errors and opened its own dialog, because the probe's network block stopped it from loading its model.
- Screenshot `.ui-checks/safe-reply-rendering-math.png` (below the red line: the guard's drawing).

## 7.3 record

VERIFY-3, 2026-12-15, same setup as its 4.2 record.

- Drawn once each through the guard, with fitting arguments: all 485 commands, 24 characters and 28 environments. No request, none shows its source, no MathJax error.
- 11 listed names are not defined in Obsidian's MathJax, which shows such a name in red and draws the rest: `\dag`, `\ddag`, `\P`, `\copyright`, `\displaylimits`, `\bm`, `\textmd`, `\medspace`, `\thickspace`, `\/`, `\-`. Checked for `\bm`, `\dag` and `\medspace`: a note shows the same. Not caused by the list, so left as a suggestion (S1).
- Next to the same Markdown in a note: fractions, `\color` and `\textcolor`, a matrix block, `\fcolorbox` and `\cancel` in a callout, a table, `\href` and a broken formula. The markup and classes of all 9 formulas are the same. Sizes follow the font around them (16 px in the note, 15 px in the probe's box).
- Screenshot `.ui-checks/safe-reply-rendering-v3-look.png` (left the note, right the guard's drawing).
