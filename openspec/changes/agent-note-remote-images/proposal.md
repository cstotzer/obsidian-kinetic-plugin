# Proposal: agent-note-remote-images

## Why

A note with hidden instructions, or a fetched web page, can make the agent write a remote image into a note, with text from the user's notes in its address. Agent writes apply without a card (ADR 0037), and Obsidian requests the address as soon as it shows the note. The chat no longer loads such images (safe-reply-rendering, ADR 0051); notes still do. The agent should not reach the network through a note when a `web_fetch` to the same address would ask (issue kinetic-changes #91).

The probes of this plan ran in the dev Obsidian, in reading view and Live Preview, against a local server (design.md, Probe results). They confirm it for images, HTML, formulas and Mermaid, and found one more way the brief did not know: Obsidian's own `base` blocks.

## What Changes

- **A note that create, edit or append writes gains nothing that loads from outside the vault.** The rule compares the whole note after the write with the note before it, so a write that only completes something (one `!`, a closing bracket, the address of a reference) is covered too.
- **A remote image becomes a link that names its host**, as in the chat: "Sales chart (cdn.example.com)", or "Image (cdn.example.com)" without alt text. The address stays as written.
- **HTML that could load** something becomes a link (`img`, `iframe`, `video`, `audio` with one web address) or shows as text. HTML without an address, or with plain formatting, stays.
- **A formula with a command the plugin does not know** is written as code, so its source shows (pick 1a). The list is the chat's (ADR 0051).
- **A Mermaid diagram that names a web address** is written as a plain code block (pick 2a). Other diagrams draw as before.
- **A `base` block the agent writes or changes is written as a plain code block** (new; open question 1 in design.md). Such a block can show images from the web and can build their address from the properties of any note.
- **Untouched:** vault images and embeds, `data:` images, ordinary links, code, what was in the note before the write, and everything the user types.
- **Decline of one reply** follows the same rule: taking back an earlier reply's text cannot turn a later reply's code into a live image (open question 3).
- **The agent and the user are told**: the result says how many pieces were changed, so the note's text differs from what the agent sent. The tools' descriptions say it in advance.
- **Fails closed:** a text that cannot be made safe is not written, and the call is refused with a reason.
- README, "Network": what happens to remote images in notes the agent writes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: new requirements for remote content in agent writes, images, HTML, formulas, live blocks, code, what was there before, the report, the log, the tools' descriptions, the refusal and Decline. Changed: "Appended text starts and ends its own line" and "Declining an earlier reply keeps later replies' changes", each with the exception for remote content.

Checked, not changed: "The agent edits a note by replacing one exact passage", "The agent creates a note while note changes are on" and "The agent appends text at the end of a note or a section" (they say where the text goes; none promises remote content), the write log and the Obsidian Flavored Markdown descriptions (the new requirements add to them), "A write shows in the chat as its tool block" (the block already holds the result), "Several edits to one note in one step all apply", "Decline reverts only the agent's changes the user did not touch" (declining everything brings the user's text back), the highlight requirements (they follow the text that was written), and `chat-session`.

Settings (`plugin-settings`): none added or changed. Log output (`diagnostics-logging`): the two "Write applied" info lines gain a count, and one new reason for the refusal line; no rule changed.

## Out of scope

- A setting, holding a write for an OK, and downloading the image into the vault (Christoph's choice of form, 2026-12-15).
- Remote content already in notes: from the user, a clipper or an earlier version of the plugin.
- Editor actions, inline edit and Insert: the user starts or clicks them, and they are not write tools.
- Code blocks of other plugins in notes (`dataviewjs` and the like) and templates another plugin runs: they run code, which is a different problem.
- Properties (frontmatter). Obsidian loads nothing from them when it shows the note (probed).

## Known gaps

- **Fixes:** none in the register. safe-reply-rendering left this to this change instead of filing a row.
- **Found, not fixed** (candidates for the register):
  - Editor actions, inline edit and Insert can put a remote image into a note.
  - Code blocks of other plugins that the agent writes run when the note is shown.
  - A web address the agent writes into a property loads when the user opens a Bases card view that uses this property as its image. The note itself loads nothing.

## Impact

- **Code:** new `src/core/vault-tools/remote-content.ts`, `remote-scan.ts` and `certain-code.ts`; `write-tools.ts`, `plan.ts`, `append.ts`, `results.ts`, `review.ts` in the same folder. `src/core/chat/safe-formula.ts` and the label and address helpers of `safe-markdown.ts` are reused, not changed.
- **Docs:** README, `docs/architecture/vault-tools.md`, `.github/instructions/vault-tools.instructions.md`, `docs/cli-sdk-update-checklist.md`, [ADR 0052](../../../docs/adr/0052-agent-writes-add-nothing-remote-to-a-note.md) (Proposed), one line in ADR 0051's consequences.
- **Dependencies:** none added.
- **Release:** release-worthy, a fix: the next patch version at ARCHIVE.
- **Size:** 14 tasks. If gate P wants it smaller: first images, HTML, wiring and Decline, then formulas and live blocks as `agent-note-formulas`. Not recommended, because the first release would still leave a known way open.
