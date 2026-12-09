# Proposal

## Why

A vault should carry its own agent setup as notes: a wiki keeper, a reviewer, a researcher with only the read tools (research D4/D5, wiki requirement K-3). Today the only sub-agent a chat session offers is the built-in Notes Explorer, and the user cannot add one. `instruction-notes` (PR 16) brought the Kinetic folder, hidden from the vault tools, and a vault watcher built to be extended for agents. Copilot's own agent files (`*.agent.md` with frontmatter) are the format users already know, so agent notes follow it, with tool names mapped to what an Obsidian chat can run. Kinetic A3, issue kinetic-changes #11.

## What Changes

- **Agent notes** live in `<Kinetic folder>/agents/` and its subfolders: plain `<name>.md` or `*.agent.md` (the name drops `.agent`). No folder setting of their own and no new scope rule: the Kinetic folder is already hidden from the vault tools (ADR 0042), and the plugin reads the notes through the vault port.
- **Format** (Copilot's agent files): frontmatter `name` (default: the note's title), `description`, `tools`, `model`, `infer`; the prompt is the note body without frontmatter. Strict YAML through Obsidian's parser, with a fallback that reads flat top-level lines. `mcp-servers`, `hooks`, `handoffs`, `skills`, `target` and unknown or nested fields are ignored with one warning per note.
- **Tool names map** to what the chat can run: `read`/`view` → `vault_read_note`, `vault_list_folder`; `search` → `vault_search_notes`; `edit` → `vault_create_note`, `vault_edit_note`; `web`/`fetch` → `web_fetch`; `vault_*` names and names the chat filter offers are kept; every other name (`execute`, `shell`, `github/*`, `agent`, …) is dropped with a warning. An agent never gets a tool the chat session does not offer, and never a name the pre-tool hook would deny as unknown (ADR 0041). An agent always has an explicit list (never "all tools", ADR 0024).
- **Validity**: a note whose frontmatter cannot be read, that has no `tools` list, whose tools are all dropped, whose body is empty, or whose name clashes (with another note, `notes-explorer` or a CLI built-in sub-agent) is invalid: listed with its reason in the settings tab and never passed to Copilot. `tools: []` is valid.
- **Reaching sessions**: a registry, rebuilt from the watcher's batches and on a "Kinetic folder" change, gives every new or resumed chat session the Notes Explorer plus the current valid agents. Open sessions are not changed (known gap below). Until the agent picker (A4) the chat reaches them by delegation (by their description), and every start still goes through the `task` card. `infer: false` agents are passed with delegation turned off.
- **Settings section "Agents"** (new, right after "Kinetic folder"): read-only list of valid agents (link, name, tools, model) and invalid ones (link and reason), a line when `<Kinetic folder>/agents/` does not exist yet, and one call-to-action button "New agent". The command "New agent" does the same: it creates `<Kinetic folder>/agents/New agent.md` (unique name, folders created) from a template Obsidian's properties accept, and opens it.
- **`~/.copilot/` probe** (done in this proposal, kept as an integration case): user-level agents and skills of the Copilot CLI do **not** reach plugin chat sessions (CLI 1.0.123; the SDK's `enableConfigDiscovery` defaults to off). The case fails if a later CLI or SDK changes that.
- **Logging**: new source `custom-agents` (reloads at debug; invalid notes, dropped tools or fields, a missing description and a model not in the model list at warn; unreadable notes at error; "New agent" at info, or at error when it fails); the `chat-session` "Session created" line adds the invalid count and the tools a session filter removed. Paths, names and tool names only, never note text, prompts or descriptions.
- **ADR 0043** (Accepted by Christoph at gate P, 2026-12-09): "Agent notes: format, validity and tool names". Extends ADR 0024 and ADR 0042.

Settings: **no stored setting** added or changed (no migration, no settings version raise); one new settings-tab section and one command. Log output: **adds** the `custom-agents` source and lines, and **changes** the `chat-session` "Session created" line (new fields). diagnostics-logging is unchanged as a capability.

## Capabilities

### New Capabilities

- `custom-agents`: sub-agents the user defines as notes in the Kinetic folder: location, format, tool names, validity, reaching chat sessions, the CLI's own user agents and skills staying out, the "Agents" settings section and "New agent", and logging.

### Modified Capabilities

- `chat-session`: the "Session created" debug line also counts invalid agent notes and names the tools a session's filter removed from an agent (requirement "A new chat session's system message is logged by its kind, not its text").
- `plugin-settings`: the new "Agents" section's place in the fixed section order (its content belongs to `custom-agents`).

`vault-tools` needs no delta: no requirement says the Notes Explorer is the only sub-agent, and the existing `kinetic folder` scope rule already refuses `Kinetic/agents/…` (tested). `tool-permissions` needs no delta: every sub-agent start already asks through the `task` card, and the filter and the unknown-tool rule already hold for every agent.

## Out of scope

- The agent picker and a per-conversation agent choice (A4 `agent-picker`).
- Skills as notes (A2 `vault-skills`); the parser and watcher subscriber are built so A2 can add `skills/` the same way.
- Per-agent scopes (A9 `agent-scopes`).
- The `handoffs`, `hooks`, `mcp-servers` and `skills` fields.
- Restarting an open session, or marking it, when an agent note changes.
- A header card editor for agent notes.
- Agents for editor actions and inline edits.

## Known gaps

- Fixes: none. Partly fixes: none (the register has no row on user agents, checked 2026-12-09).
- Finds (new, open):
  - **"User agents are reached only by delegation until the picker (A4)"**: the user cannot pick an agent for a conversation; the main agent decides by the description.
  - **"An open conversation keeps its agents after a note changes, with no marker"**: an edited, added or removed agent note reaches only the next created or resumed session; the settings list is current, the chat shows nothing.
  - **"The CLI's built-in skills reach plugin chat sessions"** (found by the probe): `customize-cloud-agent`, `github-pr-media` and `pr-stack` are listed in a plugin session (CLI 1.0.123), although the user's own skills are not. Not changed here; for A2 to decide.
- Found in passing (docs, fixed in task 6.1): `docs/adr/README.md` lists ADR 0042 as Proposed, the ADR says Accepted.

## Impact

- Core: new `src/core/custom-agents/` (paths and names, parser, validity, registry, template); new `src/core/vault-tools/agent-tool-map.ts` next to the vault tool names; `src/core/ports/copilot-runtime.ts` (`AgentDefinition.model`, `.infer`); `src/core/ports/vault.ts` (`frontmatter(text)`); `src/core/chat-session/session-manager.ts` (agents from the registry, session filter, log fields).
- Adapters: `src/adapters/obsidian/vault.ts` (`frontmatter` on `getFrontMatterInfo` + `parseYaml`); `src/adapters/sdk/copilot-runtime.ts` (`agentsConfig` maps `model`, `infer`); `src/adapters/sdk/permissions.ts` exports the built-in names the tool map keeps.
- UI: new `src/ui/settings/agents-section.ts`; `styles.css` (`kinetic-agent-*` classes).
- Wiring: `src/main.ts` (registry, watcher subscriber, section, command, chat view agents).
- Tests: unit tests per task; `tests-integration/tool-permissions.test.cjs` (note agents and the tool ceiling), a note agent with `model` that starts, `tests-integration/user-config-probe.test.cjs` (added in this proposal).
- Docs: `docs/architecture.md`, `AGENTS.md`, `docs/adr/0043-…` (new), `docs/adr/README.md`.
- Dependencies: none.
- Release: release-worthy (changes `main.js`, `styles.css`); feature → `0.3.0` at ARCHIVE, beta `0.3.0-beta.N` at gate V.
