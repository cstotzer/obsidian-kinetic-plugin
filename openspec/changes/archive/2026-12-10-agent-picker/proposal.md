# Proposal

## Why

Since `vault-agents` (0.3.0, PR 18) the user's agents from notes in `<Kinetic folder>/agents/` reach chat sessions only by delegation: the main agent decides by their description, and every start asks through the `task` card. The wiki setup (wiki requirement K-3, "pick it in the chat") needs the user to pick an agent such as `wiki-curator` for a whole conversation, see which agent is active, and switch. Later changes build on that choice: A9 `agent-scopes` binds read and write folders to the selected agent's session, and A11 `agent-runs` runs a selected agent without a chat. Kinetic A4, issue kinetic-changes #13, phase W1.

## What Changes

- **One selected agent per conversation**: "Chat" (Copilot's main agent with the plugin's system message, as today; no note behind it; listed first; cannot be edited or deleted) or one valid note agent from `plugin.agents`, `infer: false` agents included. Stored on the conversation as a new optional field (`agent`); a conversation saved before this change, or without the field, is "Chat". No settings migration.
- **Sessions**: a note agent reaches a new session as `agents.selected`. Because the Copilot CLI (1.0.123) ignores `agents.selected` on resume and keeps the selection the session had (probe, design.md), a resumed session with a note agent is set to it with the SDK's experimental `rpc.agent.select` right after the resume; a session that cannot be set is replaced by a new one, as a failed resume is today (ADR 0026). For "Chat" nothing is selected, and a resume calls `rpc.agent.deselect` only when that session has run with a note agent, which the conversation records in a small stored marker; a plain chat never calls the experimental API.
- **Switching** in a conversation with messages keeps the conversation and its transcript, closes its Copilot session and lets the next message resume it with the new agent, by the same path as a model change; the resumed session also gets the current agent notes. In an empty conversation only the field changes. A switch adds a line to the transcript ("Agent: Researcher") that is saved but never sent to the model.
- **Glyph and menu**: a button left of the model picker shows the active agent (its icon with its display name next to it, on one line, shortened with an ellipsis when long and hidden in a narrow chat view; tooltip and accessible name "Agent: <name>"; added at gate V, UPDATE-2) and opens a menu with "Chat" first, then the valid note agents by display name, the current one checked. Disabled while a turn runs, like the model picker.
- **`/agent <name>`**: a plugin command in the `/` menu that does what the menu does; agent names are offered as completions after `/agent `; `/agent` alone opens the menu; an unknown name is refused with a notice.
- **"Default agent"** in the Chat settings section, under "Default chat model": "Chat" (default) or a valid note agent; a new conversation starts with it. A stored agent that is gone shows as "(missing)" and new conversations use "Chat".
- **An agent with `model`**: while it is selected and the catalog offers its `model`, the conversation runs on that model, and the model picker shows it and is locked (disabled, with a tooltip saying the agent sets the model); the agent reaches its session with its `model`. Switching to an agent without a `model`, or to "Chat", unlocks the picker, and the conversation keeps the model it had last. "Default agent" with an offered `model` starts a new conversation locked on it. Not offered: the picker stays free, the conversation keeps its model, one notice says so, and the agent reaches its session without that `model`.
- **Fallback**: a selected agent that is gone or invalid when the next session is created or resumed makes the conversation "Chat" again, saved, with one notice naming the agent.
- **Tools**: the selected agent's tools stay within the session's tools (`limitAgentTools`, unchanged); "Chat" keeps today's tools.
- **Reserved name**: `chat` can no longer be a note agent's name (it is the "Chat" entry).
- **Logging**: `custom-agents` info when the user selects an agent (conversation, from, to); `chat-session` "Session created" / "Session resumed" carry the selected agent; warn on a fallback to "Chat" (conversation, agent, reason) and on an agent `model` that is not offered (agent, model); error when a resumed session cannot be set to its agent. Names only, never prompts or descriptions.
- **ADR 0044** (Accepted at gate P, 2026-12-09): "A conversation has one selected agent; switching restarts its session". It amends ADR 0043 Decision 5 with the reserved name `chat`.

Settings: **adds** one stored setting, `defaultAgent` (chat-session, default `chat`; no migration, no settings version raise, ADR 0013). Conversations: **adds** two optional stored fields, the selected agent and the marker of the session that ran a note agent (conversation-history format, no format version raise; names in design.md Q5). Log output: **adds** and **changes** lines as listed above; diagnostics-logging is unchanged as a capability.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `custom-agents`: a conversation's selected agent ("Chat" or a note agent), the menu and the transcript line, the fallback, the reserved name `chat` (the invalid-note requirement), and how a selected agent reaches its session (the reaching-sessions requirement).
- `chat-session`: a session opens with the conversation's agent ("Chat" resumes without any agent call unless the session ran a note agent); switching closes the session and the next message resumes with the new agent; the "Default agent" setting, locked on its `model` when offered; the session log lines.
- `chat-commands`: the `/agent` command with name completions; the plugin's command list and `/help` gain `/agent`.
- `conversation-history`: a conversation keeps its selected agent and whether its session ran a note agent; older conversations load as "Chat" with no such session.
- `plugin-settings`: "Default agent" in the "Chat" section of the fixed section order.

`tool-permissions` and `vault-tools` need no delta: the tool ceiling and the unknown-tool rule hold for a selected agent as for any agent (probe), and starting the selected agent asks no `task` card because it is not delegated.

## Out of scope

- The overhaul of the chat area (Christoph, 2026-12-09 20:25Z: its own change and catalogue row).
- Per-agent folders and scopes (A9 `agent-scopes`).
- Skills (A2 `vault-skills`).
- Agents for editor actions and inline edits.
- Agent runs without a chat (A11 `agent-runs`).
- A per-reply agent label (the agent's name is shown only on the agent button).
- A marker for agent notes changed while a conversation is open, beyond what a switch brings.
- Editing or creating agents from the menu.
- An `icon` field for agent notes (one shared glyph for note agents; design.md Q3).
- Live switching without a restart (`rpc.agent.select` on the open session; design.md Q1).

## Known gaps

- **Fixes**: "The user cannot pick an agent for a conversation …" (custom-agents, A4) → fixed.
- **Partly fixes**: "An open conversation keeps the agents it started with …" (custom-agents, chat-session) → stays open, partly fixed: switching the agent (to another one or back) restarts the session, so it gets the agent notes as they are then; without a switch an open conversation still keeps its agents and the chat still shows no "Changed" marker.
- **Finds** (new, open; from the PROPOSE probe on CLI 1.0.123):
  - "The CLI ignores `agents.selected` on resume": a resumed session keeps the agent it had, and still emits `subagent.selected` for the requested name. Worked around here with the experimental `rpc.agent.select` / `deselect` (design.md Q1; `deselect` only after a note agent); a CLI that honours `selected` on resume lets the workaround go.
  - "A selected agent's own `model` overrides the session's model at every select": the CLI switches the session to the agent's model; a later `rpc.model.switchTo` wins. Now relied on, not worked around: the agent's offered `model` is the conversation's model while it is selected, and the picker is locked (design.md Q6).
  - "A selected agent can use `sql` beyond its own tool list": a selected agent whose list does not name `sql` still ran it (within the chat filter, so no widening). Not changed here; recorded for A9.

## Impact

- Core: new `src/core/custom-agents/selection.ts` (the "Chat" entry, pickable agents, resolving a conversation's agent with its fallback, the model and lock rule); `src/core/custom-agents/validity.ts` (reserved `chat`); `src/core/chat/types.ts` (`ChatThread.agent`, `ChatThread.agentSession`); `src/core/conversation-history/format.ts` (load and save the fields); `src/core/ports/copilot-runtime.ts` (`SessionOptions.selectedAgent`, `deselectAgent`); `src/core/chat-session/session-manager.ts` (selected agent per open, fallback, the marker, the agent's model at open, log fields); `src/core/chat-session/settings.ts` (`defaultAgent`); `src/core/chat/transcript/items.ts` (item kind `agent`); `src/core/commands/registry.ts` (argument completions) and `plugin-commands.ts` (`/agent`).
- Adapters: `src/adapters/sdk/copilot-runtime.ts` (`agents.selected` on create; select after a resume with a note agent; deselect only when asked).
- UI: new `src/ui/chat/agent-picker.ts` (glyph button and menu); `src/ui/chat/chat-view.ts` (model row, the locked model select, switch, transcript line); `src/ui/chat/command-menu.ts` (argument completions); a renderer for the `agent` item in `src/ui/chat/renderers/`; `src/ui/settings/chat-section.ts` ("Default agent"); `styles.css` (`kinetic-agent-picker`, `kinetic-agent-switch`).
- Wiring: `src/main.ts` (selection helpers to the chat view, `/agent` actions, the settings dropdown).
- Tests: unit tests per task; `tests-integration/agent-picker.test.cjs` (added in PROPOSE as the probe; switched to the plugin's own option in APPLY).
- Docs: `docs/architecture.md`, `AGENTS.md` (re-check list), `docs/adr/0044-…` (new), `docs/adr/0043-…` (one amendment line), `docs/adr/README.md`.
- Dependencies: none.
- Release: release-worthy (changes `main.js`, `styles.css`); feature → `0.4.0` at ARCHIVE (recheck at gate V if `writable-folders` merges first), beta `0.4.0-beta.N` at gate V.
