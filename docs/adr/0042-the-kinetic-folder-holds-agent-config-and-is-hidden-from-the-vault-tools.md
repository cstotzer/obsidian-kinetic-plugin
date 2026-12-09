# 0042. The Kinetic folder holds agent config and is hidden from the vault tools

- Status: Accepted (Christoph, 2026-12-09, gate P)
- Date: 2026-12-09
- Capabilities: plugin-settings, vault-tools, chat-session; later custom-agents (A3 `vault-agents`, A2 `vault-skills`, A9 `agent-scopes`)
- Extends: [ADR 0024](0024-agents-skills-and-instructions-reach-the-cli-as-data.md) (agents, skills and instructions reach the CLI as data). Change: `instruction-notes`.

## Context

The product wants a vault to carry its own agent setup as notes: standing instructions (this change), then agents (A3), skills (A2) and per-agent scopes (A9). R1 `vault-instructions-note` reads one root note, `AGENTS`, which stays an ordinary note the agent can read and edit like any other. With several notes that steer the agent, the agent could change its own guidance, or the guidance of agents it starts, through the vault write tools; and it would read its configuration back as if it were the user's content. Research D4 (`research/2026-12-02-agent-config-as-notes.md`, decided with the wiki requirements on 2026-12-09) chose one folder for all of it, hidden from the agent's vault tools unless the user opens it.

ADR 0024 already says the plugin reads such notes through the vault port and passes the CLI their text, never a vault path or the CLI's own file discovery. It does not say where the notes live or who else may read them.

## Decision

1. **One folder** holds the user's agent configuration: a plugin setting "Kinetic folder", default `Kinetic`. Instruction notes live in `<folder>/instructions/`; agents, skills and agent scopes get their own subfolders in later changes. Every capability reads the same setting; none has its own folder setting.
2. **Hidden from the vault tools.** Read, list, search, create and edit refuse paths in the folder, and listings and search results leave it out, also when "Allowed folders" is empty (the whole vault). The note picker and the context chips follow, because they follow the vault tools' scope. The model is told the folder holds the user's agent configuration and how the user opens it.
3. **The user opens it, part by part, in addition.** An "Allowed folders" entry that is the folder or a folder inside it opens that part, and only that part of the folder. It does not narrow the rest of the vault: outside the folder, the scope follows the other entries only (none: the whole vault apart from the config folder, `.trash` and the folder; all ignored: nothing). The "Vault tools" section names such an entry as opening part of the folder, so the different behaviour is visible in the field. An entry that is an ancestor of the folder does not open it.
4. **The plugin reads it regardless.** The plugin's own reads (instructions for every chat session, later agents and skills) go through the vault port and ignore the vault tools' scope, as R1 already does for `AGENTS`.
5. **Valid locations only.** The folder is never the vault root, the config folder, `.trash`, or outside the vault; such a value is shown with its reason and the default applies.
6. **The root `AGENTS` note stays where it is** and stays an ordinary note (R1 unchanged), as the one cross-tool convention a vault may already have.

## Alternatives considered

- Notes anywhere, marked by a tag or a property — the agent could still read and edit them, and the user could not see in one place what steers the agent.
- A folder per kind with its own setting (instructions, agents, skills) — three settings for one idea, and the scope rule would need all of them.
- Reading config from the vault's config folder (`.obsidian/…`) — invisible in Obsidian's file explorer, so the user could not edit the notes as notes.
- Visible to the vault tools, writes reviewed as usual — the write review is after the fact, and the agent would read its own configuration as content.

## Consequences

- A3, A2 and A9 add subfolders and read the same setting; A3 extends the instruction notes' vault watcher instead of building its own.
- The vault tools' scope gains one rule that every tool, listing, search, picker and chip follows.
- Entries inside the folder behave unlike other "Allowed folders" entries (they open, never narrow); the section says so for each, and a later scope change (V11 `writable-folders`, per-agent scopes in A9) keeps that split.
- A later "writable folders" change (V11) must keep the folder out of the writable scope unless the user opens it.
- A user who moved the folder keeps the old one as ordinary notes; nothing is moved for them.
