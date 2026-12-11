# 0043. Agent notes: format, validity and tool names

- Status: Accepted (Christoph, gate P, 2026-12-09). Amended by [0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md). Amended by [0047](0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md)
- Date: 2026-12-09
- Capabilities: custom-agents, chat-session, plugin-settings, tool-permissions; later A2 `vault-skills`, A4 `agent-picker`, A5, A9 `agent-scopes`
- Extends: [ADR 0024](0024-agents-skills-and-instructions-reach-the-cli-as-data.md) (agents reach the CLI as data, tool ceiling, never "all tools") and [ADR 0042](0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md) (the Kinetic folder). Change: `vault-agents`.

## Context

The product wants the user to define sub-agents as notes (research D5, wiki requirement K-3). Copilot already has a file format for custom agents (`*.agent.md`, YAML frontmatter with `name`, `description`, `tools`, `model`, `infer` and more, the body as the prompt) that users of Copilot in VS Code and the CLI know. Its tool names (`read`, `edit`, `search`, `execute`, `web`, `github/*`, …) name tools an Obsidian chat does not have, or must not have: the chat offers no shell or file built-ins (ADR 0021), and the pre-tool hook denies tools the plugin does not know (ADR 0041). A note can also be half-written, clash with another agent's name, or have a field the plugin does not support. Later changes (skills, the picker, per-agent scopes) build on whatever this change decides.

## Decision

1. **Location and file names.** Agent notes are the Markdown notes in `<Kinetic folder>/agents/` and its subfolders, named `<name>.md` or `<name>.agent.md`. The plugin reads them through the vault port; the CLI never gets a path (ADR 0024).
2. **Format.** Copilot's agent file format: `name` (default: the note's title, `.agent` dropped), `description`, `tools`, `model`, `infer`; the prompt is the body without frontmatter, followed by the chat's note-link rule. Obsidian's YAML parser decides; a fallback reads flat top-level lines when it fails. Every other field is ignored with a warning until a change gives it a meaning.
3. **Tool names are mapped, never passed through.** Copilot's aliases map to the plugin's tools (`read`/`view` → read and list, `search` → search, `edit` → create and edit, `web`/`fetch` → `web_fetch`); vault tool names and built-ins the chat filter offers by name are kept; everything else is dropped with a warning. A mapped name is always one the pre-tool hook knows, and per session an agent gets only tools that session offers.
4. **Never "all tools".** Every agent has an explicit list; `tools: []` is an agent without tools; a missing `tools` makes the note invalid.
5. **Invalid notes stay out.** A note that cannot be read, has no `tools` list, has no tool left after the map, has an empty body, has no usable name, or whose name is reserved (the plugin's own agents and the CLI's built-ins) or taken by a note earlier in code-point path order is never passed to the CLI. The user sees each invalid note with its reason; the log names it once per note version. Amended by ADR 0044: the name `chat` is reserved for the built-in "Chat" agent.
6. **Names.** The agent name is kebab-cased ASCII; the title or `name` as typed is the display name.
7. **Sessions.** Each new or resumed chat session gets the valid agents as they are when it opens. This change does not change sessions already open (a known gap, not a rule later changes must keep). Starting any of them asks through the `task` card (ADR 0021, unchanged).

## Alternatives considered

- Pass Copilot's tool names to the CLI as they are and rely on the filter: `edit`, `read` and `search` would name nothing in a chat session (the file built-ins are not offered), so a reviewer agent would silently have no tools, and a future CLI alias could slip past the plugin's known-tools list.
- An own frontmatter schema (`kinetic-tools`, …): users could not reuse their Copilot agent files, and A2 would need its own schema too.
- Treat a missing `tools` as "the chat's tools": the most convenient, but it is the SDK's "all tools" in disguise and makes a half-written note powerful by default.
- Let the CLI decide name clashes: the outcome of duplicate definitions is undocumented, and the user would not see which note lost.

## Consequences

- A2 reads skills the same way (folder, parser, watcher subscriber, validity with reasons); A4's picker lists the same valid agents; A9 adds a scope per agent without changing the format.
- Every CLI update re-checks the reserved built-in names next to `CHAT_HIDDEN_BUILTIN_AGENTS`, the tool map's kept built-ins next to `CHAT_AVAILABLE_TOOLS`, and the probe that the CLI's own user agents and skills stay out of plugin sessions.
- A new Copilot tool alias, or a field users want honoured, needs a change to the map or the field list (and to this ADR if it widens what an agent can do).
- A note that is valid in Copilot may be invalid here (for example only `execute` tools); the settings section says why.
