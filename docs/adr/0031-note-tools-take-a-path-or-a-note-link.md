# 0031. Note tools take a vault path or a note link, and name notes by both

- Status: Accepted (Christoph, 2026-12-04, "Yes all clear!")
- Amended by [0033](0033-replies-show-vault-paths-as-note-links.md): vault paths of notes in agent text are shown as note links (its rejected alternative "Renderer rewriting of paths into links")
- Amended by [0034](0034-the-agent-sees-notes-only-as-full-folder-links.md): what the agent sees names notes only by their full-folder link (point 3)
- Amended by [0035](0035-the-create-tool-takes-a-note-link-and-places-it-as-obsidian-does.md): the create tool takes a note link too (point 1)
- Amended by [0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md): agent note writes show no approval card, so no write card holds a path (point 4)
- Date: 2026-12-04
- Capabilities: vault-tools, vault-context; constrains semantic-context and future note tools

## Context

The agent writes note paths in backticks where the chat would render `[[Note]]` as a working link, because every tool result and context item names notes by path only. Rewriting paths into links in the renderer was rejected (no home-made link detection). Paths must stay accepted: other plugins, MCP servers, frontmatter, Dataview output, older conversations and sub-agents use them. The change `note-link-tools` makes the read and edit tools accept links and their results show links; later tools (semantic-context results, note mentions, a create by link) face the same choice.

## Decision

1. **A tool argument that names one existing note accepts a vault path or an Obsidian note link** (`[[Note]]`, `[[Folder/Note]]`, `[[Note#Heading]]`, `[[Note|text]]`, or bare link text). Arguments that name a note to create (`vault_create_note`), a folder to list (`vault_list_folder`) or the search folder filter take paths. Core decides path or link and parses the link (`src/core/vault-tools/note-ref.ts`); an argument that ends in `.md`, names an existing entry, or is refused as a location is a path.
2. **A link is resolved as Obsidian resolves it from the vault root** (`VaultPort.resolveLink`, `getFirstLinkpathDest(linkpath, '')`) and then goes through the same scope check as a path. A refused note is refused; there is no fallback to another note of the same name, and the refusal does not name the refused note's path; it names the notes of the same name inside the scope, so the agent can call again with a path.
3. **Every result and context item that names a note gives its path and its link** (`Folder/Note.md · [[Note]]`, context items `[[Note]] (Folder/Note.md)`), with Obsidian's shortest link text from the root (`VaultPort.linkTextOf`).
4. **The resolved path is what the plugin keeps**: approval cards, write cards and the undo journal hold paths, never links. A log line names the resolved path, and may name the link's note part next to it (`[[Plan]] → Projects/Plan.md`, or `[[Missing]]` alone when nothing resolves); never its heading or display text.

## Alternatives considered

- Renderer rewriting of paths into links (amended by [0033](0033-replies-show-vault-paths-as-note-links.md) for vault paths of notes in agent text) — breaks the product rule against home-made link detection, gives false links on note names in prose, and Copy/Insert would keep paths.
- Links only, paths refused — breaks callers that hold paths (other plugins, MCP servers, frontmatter, older conversations).
- Resolution in the adapter alone — the path/link decision and the scope order could not be tested without Obsidian.

## Consequences

- A new note tool reuses `resolveNoteArg()` and the result-line helper instead of its own parsing; its description shows both forms.
- Results grow by the link part on each line (7 characters plus the link text); bounds on counts and excerpts stay as they are.
- A link to a note outside the scope is refused rather than "not found", which tells the model that a note of that name exists somewhere; accepted, since the path is not named.
