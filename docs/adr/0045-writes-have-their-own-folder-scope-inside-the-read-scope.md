# 0045. Writes have their own folder scope inside the read scope

- Status: Accepted (Christoph, 2026-12-09, gate P of `writable-folders`). Amended by [0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)
- Date: 2026-12-09
- Capabilities: vault-tools, plugin-settings; constrains every later plugin write tool (V13 `vault-append-note`, move, frontmatter) and per-agent scopes (A9 `agent-scopes`)
- Amends: [ADR 0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md) Decision 2. Builds on [ADR 0042](0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md). Change: `writable-folders`.

## Context

ADR 0037 made agent writes apply without a card while "Agents can change notes" is on, and said "'Allowed folders' is checked in the handler on every call". One list therefore decides both what an agent reads and what it may change. The wiki setup (wiki requirement K-1) needs the two apart: raw sources and reference notes must stay readable and unchanged, while agents write wiki pages and navigation, across several wikis. Declining a write after the fact (ADR 0036) is the only protection today.

## Decision

1. **A second list, "Writable folders"**, narrows where the plugin's write tools create and change notes. It never widens anything: an entry outside the read scope ("Allowed folders", with the Kinetic-folder rule of ADR 0042) is ignored and shown with its reason. Empty means the read scope.
2. **"Agents can change notes" stays the one switch** for writes. The list only narrows while it is on; while it is off, every write is refused for the switch, as before.
3. **Every write tool checks the write scope** in its handler, on every call, after the read scope and before anything is written, on the path it would write (for a create, the place it would be put, ADR 0035). The refusal is a plugin refusal with its own rule (`writable`) that names the writable folders and tells the agent not to write the content to another note or folder instead, but to tell the user and ask where it should go: the list is where the user lets agents write, not an alternative place for this note (added 2026-12-10 after Christoph's beta test of `writable-folders`, a wording addition inside this decision, not a new decision). A write tool's refusal by the read scope (outside "Allowed folders", the Kinetic folder) ends with the same instruction; read tools' refusals do not. The check lives in one core function next to the read scope; a later write tool calls it and adds no folder logic of its own.
4. **Fail closed.** When the list has entries and every one is ignored, nothing is writable.
5. **Later scopes only narrow.** Per-agent read and write folders (A9) are intersected with these lists; nothing can make a folder writable that this list does not.
6. **Decline stays independent** of both lists and the switch (ADR 0036).

This amends ADR 0037 Decision 2: "'Allowed folders' is checked in the handler on every call" becomes "'Allowed folders' and then 'Writable folders' are checked in the handler on every call". Everything else in ADR 0037 stands.

## Alternatives considered

- **Replace the switch with the list (empty = no writes).** One setting fewer, but every existing setup with writes on would lose them, and it needs a migration.
- **Read-only folders (a deny list) instead of writable folders.** Shorter for one wiki, but a new raw folder would be writable until the user remembers to list it; an allow list fails safe.
- **Wildcards (`Wiki/*/pages`).** Fewer lines for many wikis, but a second matching rule in both lists; plain folders first, wildcards if asked for.
- **Tell the agent the writable folders up front** in tool descriptions or instructions. Tool descriptions are fixed per session while settings apply per call (ADR 0012); the refusal names them when it matters.

## Consequences

- The "Vault tools" section has a third setting; its notes show ignored entries live, also when "Allowed folders" changes.
- Every later write tool, and A9's per-agent scopes, must call the write check; a new write tool without it is a bug.
- An agent may read a note it cannot change; the refusal says so.
