# Proposal: agent-scopes

## Why

The wiki setup has agents with different jobs on one vault: a `wiki-curator` that reads `Wiki/` and writes only `Wiki/<name>/pages` and `Wiki/<name>/meta`, and other agents that must not touch the wiki at all. Since `writable-folders` (0.5.0) the read and write folders are global: every agent in every conversation gets the same scope. Since `agent-picker` (0.4.0) a conversation has one selected agent, so picking an agent can now bring its own, narrower folders: a conversation with the curator then cannot write outside its pages, even when the global settings allow more. This is the last change of the wiki's first phase ("wiki safe"). Later changes build on it: `agent-search-scopes` adds a search field combined with the read folders, and `agent-runs` runs a selected agent without a chat, with the same folders.

## What Changes

- Two Kinetic fields in agent notes, `kinetic-read` and `kinetic-write`: a YAML list of folders, or one string as one folder (no comma split). Absent, null or an empty list means no narrowing (the global folders apply).
- A field with a value of the wrong type (number, boolean, map, a list with a non-text item) makes the agent **invalid** with its own reason, shown in the Agents section and the log; it is never passed to Copilot (ignoring it would widen the agent to the global folders).
- While a note agent is the conversation's selected agent, its folders **narrow the session's read and write scope**: a `kinetic-read` entry counts only inside the global read scope ("Allowed folders", the Kinetic folder only where "Allowed folders" opens it); a `kinetic-write` entry only inside the global write scope ("Writable folders") and inside the agent's own read folders. A wider entry is ignored with its reason, checked against the live settings on every call. Every entry of a present field ignored → the agent can read (or change) nothing (fail closed).
- The session takes the selected agent's entries when it is created or resumed; a switch restarts it (ADR 0044). "Chat" keeps the global folders. Sub-agents of the session (the Notes Explorer, note agents reached by delegation) run with the selected agent's folders; a note agent reached by delegation from "Chat" runs with the global folders.
- A read, listing, search hit or write outside the agent's folders is refused like today's scope refusals (search leaves such notes out), writes nothing, names the agent and its folders, says the folders can be changed in the agent note, and for a write ends with "do not write elsewhere, ask the user" (ADR 0045).
- The open note the user adds as context (the open-note chip) keeps the global read scope: the user's own pick is the user's decision. A note linked with `[[` in the message is no attachment (ADR 0034, 0038): the agent reads it with a tool, inside its own folders.
- The Agents settings section lists each valid agent's read and write folders (or "all allowed folders" / "all writable folders"), ignored entries with their reasons, a warning when every entry of a field is ignored, and a line that the folders apply while the agent is selected.
- The pre-tool hook denies a selected agent's call to a tool outside its own mapped tool list, with a denial naming the agent (fixes the `sql` known gap). The list is exact, as in Copilot: no tool is always on, and the sub-agents a selected agent starts are limited to the same list. The tool map gains Copilot's `agent` / `custom-agent` (the sub-agent tools) and `todo` (the CLI's todo tool), so an agent can list delegation and the todo list. The hook's stale `update_todo` allowance goes (the CLI offers no such tool); its todo tool is `sql` alone.
- Log lines name agents, rules, tools and paths, never note text.
- ADR 0046 (Accepted by Christoph at gate P, 2026-12-10): a selected agent's folders and tools narrow the session's scope, never widen it; Kinetic fields in agent notes take the `kinetic-` prefix. Amends ADR 0043 and ADR 0045.

No new setting, no migration, no new library.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `custom-agents`: the Kinetic fields `kinetic-read` and `kinetic-write` in agent notes; a new invalid reason for a field with the wrong type; the tool-map aliases `agent`, `custom-agent` and `todo`; a selected agent's folders narrow the session's scope; the Agents section shows each agent's folders and ignored entries; logging of the new reason and the session's folder counts.
- `vault-tools`: reads, listings, searches and writes check the selected agent's folders after the global ones and are refused naming the agent; sub-agents run with the selected agent's folders.
- `tool-permissions`: a selected note agent cannot call a tool outside its own tool list.

Settings (`plugin-settings`): no setting is added or changed. Log output (`diagnostics-logging`): new and extended lines in `vault-tools`, `custom-agents`, `chat-session` and `tool-permissions` (design.md, Log points); no new log source.

## Out of scope

- `kinetic-search` and search scopes (A10 `agent-search-scopes`).
- `kinetic-instructions` and per-agent skills (A2).
- Per-agent folders for a sub-agent reached by delegation: the SDK names no agent on a tool call, so a delegated note agent runs with the session's folders (a probe of `parentToolCallId` is a later change).
- Narrowing the open-note chip to the agent's folders (pick 7, Christoph: (a); the chip is the only context the user attaches, a `[[` link follows the agent's folders).
- Restarting an open session when its agent note changes (the known gap stays as it is).
- A tooltip or folders in the agent button or menu.
- Wildcards in folder entries; new settings.

## Known gaps

- **Fixes:** "A selected agent can use `sql` beyond its own tool list" (custom-agents, tool-permissions; assigned to A9): the pre-tool hook denies a selected agent's call to a tool outside its mapped list → fixed (agent-scopes).
- **Unchanged, open:** "An open conversation keeps the agents it started with" (custom-agents, chat-session): an edited agent note, its folders included, reaches the next created or resumed session.
- **Applies, unchanged, open:** "A write the plugin refuses before asking … reaches the agent as 'The user rejected this tool call …'" (vault-tools, tool-permissions; CLI behaviour): the new agent-folder refusals share the CLI's prefix.
- **Finds:** none so far; APPLY and VERIFY add any to tasks.md.

## Impact

- `src/core/custom-agents/` (`agent-note.ts`, `validity.ts`, `registry.ts`, `settings.ts`): the fields, the reason, the entries on a valid agent, the texts.
- `src/core/vault-tools/` (`scope.ts`, `context.ts`, `service.ts`, `read-tools.ts`, `search.ts`, `plan.ts`, `agent-tool-map.ts`): the agent scope, its check and refusals, tools built per session, the new tool-map aliases.
- `src/core/chat-session/session-manager.ts`: the session's tools take the selected agent's entries; the session lines add folder counts.
- `src/core/permissions/` (new `agent-tools.ts`) and `src/adapters/sdk/permissions.ts`, `copilot-runtime.ts`: the tool-list check and its mapping in the hook; `src/core/ports/copilot-runtime.ts` (`SessionOptions`).
- `src/ui/settings/agents-section.ts`, `src/ui/settings/context.ts`, `src/main.ts`, `styles.css` (one `kinetic-` class).
- Tests in `tests/`; one case in `tests-integration/tool-permissions.test.cjs`.
- Docs: ADR 0046 (new), ADR 0043 and 0045 (amended-by notes), `docs/architecture.md`, `AGENTS.md`.
- Release-worthy (changes `main.js`): feature → 0.6.0 at ARCHIVE.
