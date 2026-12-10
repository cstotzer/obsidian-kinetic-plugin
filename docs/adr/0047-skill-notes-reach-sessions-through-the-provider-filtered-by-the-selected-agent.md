# 0047. Skill notes reach sessions through the provider, filtered by the selected agent

- Status: Proposed
- Date: 2026-12-11
- Capabilities: custom-agents, chat-commands, chat-session, plugin-settings; later `skill-tool`, A5 (header card), A6 (import)
- Extends: [ADR 0024](0024-agents-skills-and-instructions-reach-the-cli-as-data.md) (config reaches the CLI as data). Amends [ADR 0043](0043-agent-notes-format-validity-and-tool-names.md) (skill notes follow the same format rules) and [ADR 0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md) (`kinetic-skills`). Change: `vault-skills`.

## Context

Users want reusable instructions (the wiki's `wiki-ingest`, a link lint) without pasting them into each chat. Copilot's format for that is skills (`SKILL.md` folders, or provider skills). People download skill folders and do not want to edit them; some have YAML Obsidian rejects. The SDK can take skills as files (`skills.directories`, a descriptor's `directory`) or from the host (`skills.provider`, experimental: `listSkills` for the catalog, `readSkill` for the text, called lazily). The CLI also comes with its own built-in skills, which plugin chat sessions list today. Agents with different jobs share one vault, so a general chat should not get the wiki curator's internal skills.

## Decision

1. **Provider only.** Skills reach the CLI only through `skills.provider`, on every create and resume of a chat session. The catalog is data the plugin read from skill notes through the vault port; the text is read from the note on every `readSkill`, without frontmatter. The plugin never passes `skills.directories` or a descriptor `directory`, so the CLI gets no path into the vault.
2. **Skill notes** live in `<Kinetic folder>/skills/` as `<name>.md` or `<name>/SKILL.md` (a folder dropped in unchanged; Kinetic never writes into it). They follow ADR 0043's rules: name from the title or folder with a `name` override, kebab-cased; strict YAML with a fallback (for skills: the top-level `name` and `description` lines, folded lines included); known fields only, others ignored with a warning and never widening anything; an invalid note (no description, a name that cannot be a `/` command, a reserved or taken name, limits the runtime checks) is never passed and keeps its reason.
3. **A session's skills are the selected agent's.** An agent note's Kinetic field `kinetic-skills` (ADR 0046's prefix rule) lists the skills its conversation gets; no field and "Chat" get all valid skills, `[]` none. It narrows, never widens: a name that matches no valid skill is a warning; a value of the wrong type makes the agent invalid. Sub-agents run in the session and see its list. Copilot's own `skills` field (preload) stays ignored. The `/` menu shows the same list.
4. **The CLI's built-in skills are hidden** in chat sessions. A later change may turn single ones on by name.
5. **Skill notes are live**: a change in the skills folder reloads the catalog of open chat sessions; the agent's filter is fixed per session (a switch restarts it, ADR 0044).

## Alternatives considered

- `skills.directories` pointing into the vault: the CLI would read files the vault tools may not, outside the broker and the Kinetic folder rule (ADR 0042), and Obsidian-only notes (`<name>.md`) would not be found.
- A descriptor `directory` for bundled files: the CLI lists the folder's files for the model as a read-only skill root, a path into the vault that bypasses the vault tools. Bundled files are A6's question.
- Copilot's `skills` field as the filter: it means "preload into context" in Copilot; reusing it with another meaning would surprise users who copy agent files (pick 3).
- Keep the CLI's built-in skills: they are about cloud agents and pull requests, which an Obsidian chat cannot use, and they would fill the `/` menu.
- Every skill for every agent: a general chat would get the curator's internal steps, and the model would pick from skills not meant for it once `skill-tool` lets it.

## Consequences

- `skill-tool` adds the model's `skill` built-in on top of the same catalog; it cannot widen what a session's list holds.
- A5's header card and A6's import read and write skill notes under these rules; A6 decides bundled files and trust without passing a directory.
- Every CLI or SDK update re-runs the skills integration test (provider, reload, built-ins hidden, the run path of `/name`).
- A skill named like a plugin `/` command is invalid; if the CLI's own commands become a menu source, their names join the reserved list.
