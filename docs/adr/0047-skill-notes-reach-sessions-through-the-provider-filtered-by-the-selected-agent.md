# 0047. Skill notes reach sessions through the provider, filtered by the selected agent

- Status: Accepted (Christoph "yes" at gate P, 2026-12-10 23:49:14Z, `cmsg_01JFeYtwwdns7gBVg3jASaW58hgLpSMam3sKPbcqbiLJbb`, with the run path Q1 (a) folded in). Amendment by `skill-tool`: Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`); see "Amendment (skill-tool)" below.
- Date: 2026-12-11
- Capabilities: custom-agents, chat-commands, chat-session, plugin-settings, vault-context; later `skill-tool`, A5 (header card), A6 (import)
- Extends: [ADR 0024](0024-agents-skills-and-instructions-reach-the-cli-as-data.md) (config reaches the CLI as data). Amends [ADR 0043](0043-agent-notes-format-validity-and-tool-names.md) (skill notes follow the same format rules) and [ADR 0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md) (`kinetic-skills`). Change: `vault-skills`.

## Context

Users want reusable instructions (the wiki's `wiki-ingest`, a link lint) without pasting them into each chat. Copilot's format for that is skills (`SKILL.md` folders, or provider skills). People download skill folders and do not want to edit them; some have YAML Obsidian rejects. The SDK can take skills as files (`skills.directories`, a descriptor's `directory`) or from the host (`skills.provider`, experimental: `listSkills` for the catalog, `readSkill` for the text, called lazily). The CLI also comes with its own built-in skills, which plugin chat sessions list today. Agents with different jobs share one vault, so a general chat should not get the wiki curator's internal skills.

## Decision

1. **Provider only.** Skills reach the CLI only through `skills.provider`, on every create and resume of a chat session. The catalog is data the plugin read from skill notes through the vault port; the text is read from the note on every `readSkill`, without frontmatter. The plugin never passes `skills.directories` or a descriptor `directory`, so the CLI gets no path into the vault.
2. **Skill notes** live in `<Kinetic folder>/skills/` as `<name>.md` or `<name>/SKILL.md` (a folder dropped in unchanged; Kinetic never writes into it). They follow ADR 0043's rules: name from the title or folder with a `name` override, kebab-cased; strict YAML with a fallback (for skills: the top-level `name` and `description` lines, folded lines included); known fields only, others ignored with a warning and never widening anything; an invalid note (no description, a name that cannot be a `/` command, a reserved or taken name, limits the runtime checks) is never passed and keeps its reason.
3. **A session's skills are the selected agent's.** An agent note's Kinetic field `kinetic-skills` (ADR 0046's prefix rule) lists the skills its conversation gets; no field and "Chat" get all valid skills, `[]` none. It narrows, never widens: a name that matches no valid skill is a warning; a value of the wrong type makes the agent invalid. Sub-agents run in the session and see its list. Copilot's own `skills` field (preload) stays ignored. The `/` menu shows the same list.
4. **The CLI's built-in skills are hidden** in chat sessions. A later change may turn single ones on by name.
5. **Skill notes are live**: a change in the skills folder reloads the catalog of open chat sessions; a session whose turn runs reloads when the turn ends, before its next message; the agent's filter is fixed per session (a switch restarts it, ADR 0044).
6. **A skill run is a message.** `/name input` of a listed skill is sent as an ordinary message whose first line is `/name input`; the context blocks follow it (an exception to vault-context's order, where context comes ahead of the user's text), so the CLI resolves the command against the provider's catalog. `rpc.commands.invoke` is used only as the fallback, if the probe shows a plain send does not run the skill. *Note (vault-skills UPDATE-2, 2026-12-11):* the fallback is in use. On CLI 1.0.124 a plain send runs no skill; the plugin still builds the message command first and shows it as typed, the adapter runs `/name input` through `commands.invoke`, and Copilot receives the CLI's expanded skill prompt first and the context blocks after it.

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
- A skill run goes through the queue, chips, Edit and Regenerate like any message; only its prompt's order differs. A later capability that adds context to a prompt keeps the command line first for skill messages.
- A skill named like a plugin `/` command (name or alias) is invalid; if the CLI's own commands become a menu source, their names join the reserved list.

## Amendment (skill-tool, Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`))

7. **The model may load a listed skill.** Chat sessions offer the CLI's `skill` built-in (ADR 0021 amendment). The model may load a skill the session lists whose note does not set `disable-model-invocation: true`; the pre-tool hook allows that load without a card and denies, with a reason the model sees, a load when the session has no skill for the model, a name the session does not list, and a skill not for the model (which still runs by `/name` and stays in the `/` menu). The decision reads the session's list at each call, so a reload applies at once. A skill's `allowed-tools` (`allowedTools`) is never read: every tool the skill uses asks or runs as without it. A selected agent need not list `skill` in its `tools` (ADR 0046 amendment). The chat shows one compact row "Loaded skill <name>" per load by the model, built from the `skill` tool call, never with the skill's text; a `/name` run shows none.
8. **Skill notes notify on a real change only.** The registry tells sessions, the settings sections and the `/` menu only when a skill's name, note, description, argument hint, flags or validity changed; a body edit needs no notify because the text is read on every load.

Consequence: every CLI or SDK update also re-runs the `skill` cases of the skills and tool-permissions integration tests (the argument that names the skill, no card, `disableModelInvocation` kept out, the event order). Probed on CLI 1.0.124: the argument is `skill`, no permission request, and the events of one load are `tool.execution_start`, `tool.execution_complete`, `skill.invoked` (`agent-invoked`), with the sub-agent's `agentId` inside one.
