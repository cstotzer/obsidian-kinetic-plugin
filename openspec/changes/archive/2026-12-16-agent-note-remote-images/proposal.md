# Proposal: agent-note-remote-images

## Why

A note with hidden instructions, or a fetched web page, can make the agent write a remote image into a note, with text from the user's notes in its address. Agent writes apply without a card (ADR 0037), and Obsidian requests the address as soon as it shows the note. The chat no longer loads such images (safe-reply-rendering, ADR 0051); notes still do. The agent should not reach the network through a note when a `web_fetch` to the same address would ask (issue kinetic-changes #91).

The probes of this plan ran in the dev Obsidian, in reading view and Live Preview, against a local server (design.md, Probe results). They confirm it for images, HTML, formulas and Mermaid, and found two more ways: Obsidian's own `base` blocks, and embeds of `.base` files. Editor actions, inline edit and Insert put the agent's text into a note too, so they follow the same rule (Christoph, 2026-12-15).

## What Changes

- **A note that create, edit or append writes gains nothing that loads from outside the vault.** The rule compares the whole note after the write with the note before it, so a write that only completes something (one `!`, a closing bracket, the address of a reference) is covered too.
- **A remote image becomes a link that names its host**, as in the chat: "Sales chart (cdn.example.com)", or "Image (cdn.example.com)" without alt text. The address stays as written.
- **HTML that could load** something becomes a link (`img`, `iframe`, `video`, `audio` with one web address) or shows as text. HTML without an address, or with plain formatting, stays.
- **A formula with a command the plugin does not know** is written as code, so its source shows (pick 1a). The list is the chat's (ADR 0051).
- **A Mermaid diagram that names a web address** is written as a plain code block (pick 2a). Other diagrams draw as before.
- **A `base` block the agent writes or changes is written as a plain code block, and an embed of a `.base` file as a link** (pick 1a of gate P). Both can show images from the web, with an address from the properties of any note.
- **Editor actions, inline edit and Insert** follow the same rule for the whole note, in one undo step. The inline diff shows the text that Keep writes, and the notice says what was changed. Copy stays as it is.
- **Untouched:** vault images, embeds of notes and other files except bases, `data:` images, ordinary links, code, what was in the note before the write, and everything the user types.
- **Decline of one reply** follows the same rule: taking back an earlier reply's text cannot turn a later reply's code into a live image.
- **The agent and the user are told**: the result says how many pieces were changed, so the note's text differs from what the agent sent. The tools' descriptions say it in advance.
- **Fails closed:** a text that cannot be made safe is not written, and the call is refused with a reason. The same answer comes when the rule takes back all that a write would have done.
- README, "Network": what happens to remote content in notes the agent writes and in text an action or Insert puts into a note, and the stated limits.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: new requirements for remote content in agent writes, images, HTML, formulas, live blocks and embedded bases, code, what was there before, the report, the log, the tools' descriptions, the refusals and Decline. Changed: "Appended text starts and ends its own line" and "Declining an earlier reply keeps later replies' changes", each with the exception for remote content.
- `editor-actions`: two new requirements (the result adds nothing that loads; a result that cannot be made safe is not inserted). Changed: "Append mode inserts the result below the selection", "Replace mode asks the user to keep or undo the change" and "Inline edit runs like an action".
- `chat-controls`: one new requirement (a reply that cannot be made safe is not inserted). Changed: "Insert puts the reply into an open note" and "Copy and Insert use only the reply's own text".

Checked, not changed: "The agent edits a note by replacing one exact passage", "The agent creates a note while note changes are on" and "The agent appends text at the end of a note or a section" (they say where the text goes; none promises remote content), the write log and the Obsidian Flavored Markdown descriptions (the new requirements add to them), "A write shows in the chat as its tool block" (the block already holds the result), "Several edits to one note in one step all apply", "Decline reverts only the agent's changes the user did not touch" (declining everything brings the user's text back), the highlight requirements (they follow the text that was written), "The result follows edits made while the action runs" (`editor-actions`; the place is found as today), and `chat-session` (its limits for showing text still do not change what Insert gets; the note's rule comes after).

Settings (`plugin-settings`): none added or changed. Log output (`diagnostics-logging`): the two "Write applied" info lines gain a count, one new reason for the refusal line, and one new warn line each from `editor-actions` and `chat-controls`; no rule changed.

## Out of scope

- A setting, holding a write for an OK, and downloading the image into the vault (Christoph's choice of form, 2026-12-15).
- Remote content already in notes: from the user, a clipper or an earlier version of the plugin.
- Copy: the user pastes the text.
- What other plugins do with the text of a note, `dataviewjs` blocks and templates included. A stated limit (design.md, Risks).
- Web addresses in properties. Obsidian loads nothing from them when it shows the note (probed); a base view of the user can. A stated limit (design.md, Risks).
- What an embedded note or canvas loads by itself. A stated limit; one case is open question 1 in design.md.

## Known gaps

- **Fixes:** none in the register. safe-reply-rendering left this to this change instead of filing a row.
- **Found, not fixed:** none. The three candidates of PROPOSE are settled (picks 5 to 7 of gate P): editor actions, inline edit and Insert are in this change, the other two are stated limits.

## Impact

- **Code:** new `src/core/vault-tools/remote-content.ts`, `remote-scan.ts` and `certain-code.ts`; `write-tools.ts`, `plan.ts`, `append.ts`, `results.ts`, `review.ts` in the same folder; `src/ui/editor/editor-actions.ts` and `src/ui/chat/note-actions.ts`. `src/core/chat/safe-formula.ts` and the label and address helpers of `safe-markdown.ts` are reused, not changed.
- **Docs:** README, `docs/architecture/vault-tools.md`, `editor-actions.md` and `chat-controls.md`, `.github/instructions/vault-tools.instructions.md`, `docs/cli-sdk-update-checklist.md`, [ADR 0052](../../../docs/adr/0052-agent-writes-add-nothing-remote-to-a-note.md) (Accepted), one line in ADR 0051's consequences.
- **Order:** `editor-action-wrong-note` (#89) touches the same code in `editor-actions.ts` after this change; its plan starts when this one is merged.
- **Dependencies:** none added.
- **Release:** release-worthy, a fix: the next patch version at ARCHIVE.
- **Size:** 15 tasks, the most one change may have. If gate P wants it smaller: first images, HTML, wiring and Decline, then formulas and live blocks as `agent-note-formulas`. Not recommended, because the first release would still leave a known way open.
