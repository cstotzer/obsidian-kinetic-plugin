# Proposal: vault-append-note

## Why

In an LLM wiki kept in the vault, `log.md` is append-only and `index.md` grows by category. Today the agent can add to such a note only with `vault_edit_note`, by quoting the last line of the note or the section as an exact passage: that costs a read first and fails when two entries end alike ("occurs 2 times"). An append tool names the place, not the text (wiki requirement K-8, Kinetic V13, issue kinetic-changes #72).

## What Changes

- A new write tool **`vault_append_note`** adds text at the end of a note, or at the end of a section named by a heading link (`[[Wiki/x/meta/index#Concepts]]`); the section includes its subsections and ends before the next heading of the same or a higher level. The section's trailing blank lines stay after the appended text.
- The section is found in the note's text as it is when the write runs, inside the per-note write queue, so two appends in one step both land where they should; the heading match follows Obsidian's own link resolution (first heading of that text). `vault_read_note` keeps reading sections from Obsidian's metadata cache.
- The appended text always starts on its own line; it ends its own line when more of the note follows it or the note ended with a line break, and one blank line follows it when the next line is an underlined (setext) heading, so that heading stays a heading. Nothing else is added.
- Refusals, each a plugin refusal ("Not a user decision: …") with its own reason: a missing section (writes nothing, lists the note's headings), a missing note (points to `vault_create_note`; append never creates), a block link (`#^id`), empty text, a note that would grow past the size limit.
- An append is an edit like any other: same write queue and undo journal, the Changed notes entry, the added lines highlighted, Decline reverts it (three-way); it checks "Agents can change notes", then the read scope, then the write scope (ADR 0045); it logs path and line count, never content or the heading.
- It is offered wherever `vault_edit_note` is: chat sessions while note changes are on, sub-agents, the pre-tool hook's known tools (plugin tools pass `CHAT_AVAILABLE_TOOLS` as `custom:*`), and the agent tool map's `edit` alias (an agent note with `edit` gets create, edit and append).
- `vault_append_note`'s description says to use it for logs and lists that grow at the end; `vault_edit_note`'s description gets one line pointing to it. The chat's system message with note changes on names the three write tools.

Out of scope: prepending or inserting at the start of a section; several appends in one call; creating the note or the section when missing; frontmatter writes (V2 `vault-note-properties`); changing `vault_read_note` to the new heading parser; block-link targets.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: ADDED the append tool, where it appends, its line breaks, its refusals, that it is reviewed and scoped like an edit, and its description; MODIFIED the requirements that list the write tools: the note-changes setting, the Obsidian Flavored Markdown descriptions, the "changes apply at once" texts, writable folders, the refusal of a write outside the writable folders, and the folder refusal's ask to the user.
- `custom-agents`: MODIFIED "Copilot tool names map to tools the chat can run": `edit` maps to the create, edit and append tools.
- `chat-session`: MODIFIED "A new chat session's system message is logged by its kind, not its text": the tool count with note changes on and the tools removed from an agent with `edit` include the append tool.

`tool-permissions` names no plugin tool one by one; its requirements ("Plugin write tools run without a card", "Tools the plugin does not know are denied") cover the new tool unchanged, and tests show both.

Settings (`plugin-settings`): none added or changed. Log output (`diagnostics-logging`): no new source; the `vault-tools` source gets an info line per applied append and warn lines for its refusals, in the existing formats (design.md, Log points).

## Known gaps

- Fixed: none (new scope from K-8).
- Related, not fixed: "One passage per `vault_edit_note` call" stays partly fixed; append adds a way that needs no passage but does not change edit.
- Checked, does not apply: "A write the plugin refuses before asking … reaches the agent as 'The user rejected this tool call …'" (open). Since write-without-card the write tools' refusals are failure results of the tool, not permission rejections, so the CLI's prefix is not put before them; the append's refusals take the same path. The row itself stays as it is.
- Found: none so far.

## Impact

- Code: `src/core/vault-tools/` (new `append.ts` with the heading parser and the append's pure part, `write-tools.ts`, `plan.ts`, `agent-tool-map.ts`, `service.ts`, `journal.ts`/`review.ts` types), `src/core/chat-session/session-manager.ts` (system message). No new port method, no adapter or UI change expected.
- Tests: new parser and append tests; `tests/vault-write-tools.test.cjs`, `tests/vault-write-plan.test.cjs`, `tests/agent-tool-map.test.cjs`, `tests/chat-session-manager.test.cjs`, `tests/sdk-permissions.test.cjs` or the known-tools tests.
- Docs: `docs/architecture.md`.
- Overlap: draft PR 31 `fix/note-name-check` touches `write-tools.ts`, `plan.ts`, `note-ref.ts`, `tests/vault-write-tools.test.cjs`, `tests/vault-write-plan.test.cjs`; whichever merges second rebases on `main`.
- Release-worthy (changes `main.js`): a feature, `0.15.0` at ARCHIVE; gate V cuts `0.15.0-beta.N`.
