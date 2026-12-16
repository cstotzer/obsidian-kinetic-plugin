# 0052. Agent writes add nothing remote to a note

- Status: Accepted (Christoph, 2026-12-15, `cmsg_01JFeYtwwdns7gBVg3jASaW5WwRPRX8cntWvKN2MHLcHPJ`; change agent-note-remote-images)
- Related: [0022](0022-plugin-tools-and-writes-against-an-approved-plan.md), [0036](0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md), [0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md), [0049](0049-a-replys-note-changes-are-accepted-and-declined-as-one-change-set.md), [0051](0051-text-in-the-chat-is-untrusted-when-it-is-rendered.md)
- Date: 2026-12-16
- Capabilities: vault-tools, editor-actions, chat-controls; constrains every later tool or feature that writes text of the agent into a note

## Context

Agent writes apply without a card (ADR 0037). Obsidian shows a note without the chat's rule (ADR 0051) and requests the address of a remote image as soon as the note is on screen. So text that a hidden instruction steered could send note content to a server through a note, while a `web_fetch` to the same address would ask.

The plugin cannot change how Obsidian shows a note, and the user's own remote images must keep working. What it controls is the text its tools write, and the text it puts into an editor for the user: the result of an editor action or inline edit, and a reply by Insert. A note is saved as text, so the chat's way of marking characters and putting them back after the render is not available here.

## Decision

1. **A write by an agent may not make a note load something from outside the vault** that it did not load before. This covers images, HTML, formulas, Obsidian's own live code blocks (Mermaid, `base`), and embeds of `.base` files.
2. **The note after the write is compared with the note before it.** Checking only the text the agent sent is not enough, because a write can complete or uncover what was there.
3. **One step for every write.** Every tool that writes the agent's text into a note passes the text before and after through one pure core function, inside the same read-and-write step, and writes, records and reports what it returns. A test fails when a write tool does not. Editor actions, inline edit and Insert use the same function with the editor's text before and after, and make one change in the editor with what it returns. Copy does not: the user pastes.
4. **Allow, not block.** What cannot leave the vault stays; everything else is written as a link, as text or as code. An address is judged by whether it could leave the vault at all, not by a list of bad forms.
5. **When in doubt, change it.** A harmless piece changed in an odd place is a small loss; a missed one is a leak. Only code that both of Obsidian's views certainly show as code is left alone.
6. **Fail closed.** A text that cannot be made safe is not written.
7. **Decline follows the same rule** for what a later reply wrote. Text the note held before the declined changes comes back exactly.

## Alternatives considered

- Check the agent's new text only: misses one character before an existing link, and the address of a reference added later.
- A Markdown parser: Obsidian reads a note with two different parsers, and neither is available to the plugin as one that gives positions in the text. A third one differs from both, and each difference is a possible leak.
- Hold such a write for the user's OK, or a setting: Christoph chose links (2026-12-15). Can come later.
- Download the image into the vault: the plugin itself would make the request that must not happen.
- Change how Obsidian shows notes: it would change the user's own images too, and depends on more of Obsidian's internals.

## Consequences

- The text in the note can differ from what the agent sent. The result says so, and an edit that copies the old text from the agent's memory is refused as not found, as for any other change.
- HTML with a class or an unusual attribute, `base` blocks, embeds of bases, and formulas with rare commands that the agent writes do not work in the note until the user changes them. Text the user types is never touched.
- The journal, the review and the highlights hold the text that was written, not the text that was sent.
- A new write tool, or a new way to put a reply into a note, uses the step, or it does not ship.
- The rule rests on what Obsidian loads. After an Obsidian update the probes are repeated (`docs/cli-sdk-update-checklist.md`).
- Stated limits, which no rule about the text can close:
  - **Other plugins.** A plugin can act on any text of a note, inline code included, and it runs code.
  - **A web address in a property.** It must stay an address to work as one. It loads only in a base view the user set up with that property as its image. The agent can neither write such a view into a note nor embed the base.
  - **Embedded notes and canvases.** The embed stays, and what the embedded file loads by itself does not count. This includes a base view of the user inside an embedded note.
  - **Copied text** that the user pastes.
