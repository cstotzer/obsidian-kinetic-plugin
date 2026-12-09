# Design

## Context

`vault-agents` (0.3.0, PR 18, ADR 0043) brought agent notes: `plugin.agents` (`AgentRegistry`, `src/core/custom-agents/registry.ts`) reads `<Kinetic folder>/agents/`, every new or resumed chat session gets the Notes Explorer plus the valid agents as `agents.definitions` (`agentsConfig`, `src/adapters/sdk/copilot-runtime.ts:570`), each limited to the session's tools (`limitAgentTools`, `src/core/chat-session/session-manager.ts:323`). They run only by delegation through the `task` card. This change lets the user pick one agent per conversation (wiki requirement K-3), Kinetic A4, issue kinetic-changes #13.

What exists to build on:

- **Model per conversation**: `ChatThread.model` (`src/core/chat/types.ts`), the model select in the input's model row (`src/ui/chat/chat-view.ts:607`–`:619`): a change sets `thread.model`, calls `sessionManager.closeSession(id)` and saves; the next message resumes the session with the new model (`session-manager.ts:225`–`:275`). The catalog fallback with one notice (`chat-view.ts:639`–`:662`).
- **Session options** are built per open in `sessionOptions()` (`session-manager.ts:307`) and the rewind resume (`:499`–`:527`); "Session created" (debug, `:344`) and "Session resumed" (info, `:257`, `:519`).
- **Commands**: `CommandRegistry` (`src/core/commands/registry.ts`, ADR 0039), the plugin's four commands (`plugin-commands.ts`), the `/` menu as one source of the single `autocompletion()` (`src/ui/chat/command-menu.ts`, `input-completion.ts`). Commands have no argument completion today.
- **Command blocks**: a `system` message with one `command` item (`src/ui/chat/command-runner.ts:94`–`:110`), saved, not sent, not activity (`ownMessages`).
- **Settings**: `defaultChatModel` (`src/core/chat-session/settings.ts`), its dropdown in `src/ui/settings/chat-section.ts`.
- **SDK 2.0.6**: `SessionAgentOptions.selected` ("equivalent to calling `session.rpc.agent.select({ name })` after creation"), experimental `rpc.agent.select`, `deselect`, `getCurrent`; events `subagent.selected` / `subagent.deselected`.

### Evidence: baseline requirements touched (tests first)

| Requirement | Today | Planned | Test |
| --- | --- | --- | --- |
| chat-session: "The user picks the model per conversation" (a model change closes the session; the next message resumes with the new model) | `chat-view.ts:610`–`:619`, `session-manager.ts:627` (`closeSession`) | the agent switch reuses `closeSession`; the model row gains the agent button | `tests/chat-session-manager.test.cjs:879`, `tests/chat-turns.test.cjs:3220` (exist); task 1.1 adds one that the agent field is left alone by a model change once it exists |
| custom-agents: "Each new or resumed chat session gets the current valid agents" (MODIFIED) | `session-manager.ts:307`–`:315` | adds `selectedAgent` to the options; definitions unchanged | `tests/chat-session-manager.test.cjs:758`, `:773` (exist) |
| custom-agents / ADR 0024: an agent's tools never widen the filter | `session-manager.ts:323`–`:335`; `tests-integration/tool-permissions.test.cjs` ("a note agent's tool list does not widen the chat filter") | unchanged for the selected agent | `tests-integration/agent-picker.test.cjs` "a selected agent's tool list does not widen the chat filter" (added in PROPOSE, passes) |
| chat-commands: the menu lists commands by source; the plugin's commands | `registry.ts:83`–`:125`, `plugin-commands.ts:26`–`:50` | `/agent` joins the plugin source; argument completions | `tests/command-registry.test.cjs:20`, `tests/plugin-commands.test.cjs:25`, `:51` (exist; 25 and 51 name "the four", updated in task 6.1) |
| conversation-history: unknown and malformed fields on load | `format.ts:156`–`:166` | `agent` read like `title` | `tests/conversation-format.test.cjs:19`, `:134` (exist) |
| custom-agents: "An invalid agent note is never passed to Copilot" (MODIFIED) | `validity.ts:13`–`:16`, `:127` | `chat` reserved | `tests/custom-agents-validity.test.cjs` (exists; task 2.1 adds `chat`) |

### Evidence: the probe (run during PROPOSE)

`tests-integration/agent-picker.test.cjs` (committed with this proposal). It builds agents with the plugin's parser and validity, starts `SdkCopilotRuntime` with the plugin's own session config and, until `SessionOptions` carries the field, adds `agents.selected` to the SDK config the adapter built. Canary words in each agent's prompt show which agent answered. Copilot CLI **1.0.123**, protocol 4, SDK 2.0.6, macOS, signed in, 2026-12-09.

| Case | Result |
| --- | --- |
| `selected: alpha` at create | `getCurrent()` = `alpha`; one `subagent.selected:alpha`; the reply has alpha's canary; **no `task` card**, no `subagent.started` |
| resume of that session with `selected: beta` | `subagent.selected:beta` is emitted, but `getCurrent()` = **`alpha`** and the reply has **alpha's** canary; the earlier turn is known ("Heron") |
| resume with no `selected` | `getCurrent()` = `alpha`, alpha answers: **resume neither switches nor deselects** |
| resume, then `rpc.agent.select({ name: 'beta' })` | `getCurrent()` = `beta`, beta answers, "Heron" known |
| resume again with no `selected` | `beta` kept; then `rpc.agent.deselect()` → `getCurrent()` = null, the main agent answers |
| live `select` / `deselect` on an open session | `select` returns `beta` with `tools: []`, one `subagent.selected:beta`, beta answers; after `deselect` `getCurrent()` = null |
| selected agent with `model: claude-sonnet-5.5`, session model `auto` | the session switches to the agent's model (`session.model_change auto→claude-sonnet-5.5`), the turn runs on it |
| same, session model `claude-sonnet-5` | the agent's model wins at create; `rpc.model.switchTo(claude-sonnet-5)` afterwards wins and the agent stays selected |
| after `deselect` of the modeled agent | the session stays on the agent's model |
| selected agent with `model: kinetic-not-a-model` | no error; the session keeps `auto` |
| selected agent from `tools: [view, bash, shell]` (mapped to `vault_read_note`, `vault_list_folder`) asked to run a shell command | no shell or file built-in started, no card; **`sql` ran** (a chat-filter built-in the agent's list does not name) |

Reading: `selected` on create is reliable; on resume the CLI keeps the persisted selection and the `subagent.selected` event is not evidence of the agent in force. The explicit RPC works on a resumed session. An agent's `model` drives the session's model at every select.

## Goals / Non-Goals

**Goals**

- One selected agent per conversation, stored with it, shown in the chat, switched from a glyph menu or `/agent`.
- The selected agent answers the conversation itself (no `task` card), within the session's tools, with the earlier turns known after a switch.
- A "Default agent" for new conversations; a fallback to "Chat" when a selection no longer resolves.
- Names in logs, never prompts.

**Non-Goals**

- The chat-area overhaul, per-agent scopes (A9), skills (A2), agents for editor actions, agent runs without a chat (A11), a per-reply agent label (the name is shown on the agent button only, Q7), a "Changed" marker for agent notes, editing agents from the menu, an `icon` field.

## Decisions

### Accepted picks (BRIEF, 2026-12-09)

Christoph's answers are quoted from `runs/agent-picker.md` in the PM repo. "Recommended" picks were written as the BRIEF recommended them and not objected to.

| # | Pick | Status |
| --- | --- | --- |
| 1 | Switching keeps the conversation and transcript; its session restarts with the new agent like a model change (ADR 0026), and gets the current agent notes | Accepted (👍 20:28:19Z on `cmsg_01JFeYtwwdns7gBVg3jASaW53Mx2mYhdEMiZPeNVYmRZuZ`). The probe changes how the restart reaches the agent (Q1) |
| 2 | A glyph button left of the model picker opening a pop-up menu, plus `/agent <name>` | Accepted, Christoph's words: "let the agent picker be a Glyph represnting an Agent left of the model picker that opens a pop up menu" (20:27:01Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5PS8ZuSLoiLruk6nfGBKanA`) |
| 3 | "Chat" listed as an agent: first, own glyph, no note, not editable; `chat` reserved | Accepted, from "Well isn't chat an agent too?" (20:28:05Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5P3CXzGtTLx34J4bL4Wmj2f`) and 👍 20:28:19Z |
| 4 | Setting "Default agent" next to "Default chat model", default "Chat" | Accepted (👍 20:28:19Z) |
| 5 | Picking an agent with `model` switches the conversation's model when offered; ~~user can change it afterwards~~; not offered: keep it, one notice | Accepted (👍 20:28:19Z); "the user can change it afterwards" replaced at gate P by Q6 (the agent's model wins and locks the picker, accepted by Christoph on 2026-12-09) |
| 6 | Stored as an optional field on the conversation; missing = "Chat" | Recommended, not objected to |
| 7 | Gone or invalid at the next create or resume → "Chat", one notice, saved | Recommended, not objected to |
| 8 | The glyph shows the agent (icon, tooltip, accessible name); the menu checks it; a switch adds a transcript line not sent to the model | Recommended, not objected to; the line's shape is Q2. Extended at gate V: the button also shows the display name next to the icon (Q7, accepted by Christoph on 2026-12-09) |
| 9 | The selected agent's tools stay within the session's (`limitAgentTools`); "Chat" keeps today's | Recommended, not objected to; probe confirms |
| 10 | Logging as in "Log points" | Recommended, not objected to |
| 11 | Integration cases (`tests-integration/agent-picker.test.cjs`) | Recommended, not objected to; written as the probe in PROPOSE |
| 12 | About 12 tasks; split past 15 into `agent-picker` and `agent-command` | Recommended; 13 tasks, no split |
| 13 | ADR 0044, Proposed until gate P; ADR 0043 gets the reserved name `chat` | ADR 0044 accepted by Christoph on 2026-12-09 at gate P ("a", 20:52:39Z, `cmsg_01JFeYtwwdns7gBVg3jASaW52JTE2UbjVkC5FQF7D5mLeG`) |
| 14 | Known gaps: fixes "cannot pick an agent", partly fixes "an open conversation keeps its agents" | Recommended; proposal.md, tasks.md |

Differences from the PROPOSE brief: (a) "Default agent" is specified in `chat-session` (it sits in the Chat section, owned by chat-session like "Default chat model"); `plugin-settings` only gets the section-order line. (b) `conversation-history` gets a delta (the stored field), which the brief did not list. (c) Q6 is new, from the probe.

### Q1. Live select or restart — Accepted

Accepted by Christoph on 2026-12-09 at gate P: rely on the experimental `rpc.agent.select` / `deselect` after resume; switching restarts the session like a model change ("a", 20:52:39Z, `cmsg_01JFeYtwwdns7gBVg3jASaW52JTE2UbjVkC5FQF7D5mLeG`). "Chat" deselects only when needed, also accepted by Christoph on 2026-12-09 ("b", 20:53:15Z, `cmsg_01JFeYtwwdns7gBVg3jASaW54xogDLFvxowoo7e31WQgww`).

**Restart (pick 1); a resume sets a note agent explicitly, and deselects only after a note agent.** The probe shows the restart cannot rely on `agents.selected` at resume: the CLI keeps the agent the session last had. So:

- **Create**: `agents.selected = <name>` for a note agent; nothing for "Chat" (probe: reliable).
- **Resume with a note agent** (the turn's open and the rewind's `resumeForRewind`): after `client.resumeSession(...)` the adapter calls `rpc.agent.select({ name })` **every time** (a session can carry another selection from an earlier run, another view or before a restart). `selected` is also passed, so a CLI that starts honouring it needs no change.
- **Resume with "Chat"**: the adapter calls `rpc.agent.deselect()` **only when the session being resumed has run with a note agent**, as the conversation's marker says (Q5: `ChatThread.agentSession`, the id of the session in which a note agent was last selected). A conversation whose session never ran a note agent (every plain chat, every conversation saved before this change) resumes without any `rpc.agent.*` call, so it does not depend on the experimental API.
- **The marker**: the session manager sets `agentSession` to the session's id when it creates or resumes a session with a note agent (after the create, or after the select succeeded), and saves the conversation. It stays while the conversation keeps that session, also after a successful `deselect`, because an edit can rewind the session to a point before the deselect and whether the CLI's rewind restores an agent selection is not known; a "Chat" resume of that session therefore deselects every time, which is harmless when nothing is selected. It is removed when the conversation moves to another session in which no note agent ran: the fallback to a new session (below), or the new session after an edit reset (`newSessionNext`), each opened with "Chat". A new session opened with a note agent sets it to the new id. Saved with the conversation; absent in older files (= no note agent ran).
- **Edit / rewind** (ADR 0028): the rewind resume follows the same rule (select for a note agent; deselect for "Chat" only when the marker names the session). The rewind itself does not change the marker.
- **If the call fails** the adapter disconnects that session and rejects; the manager's existing path "Session could not be resumed; starting a new one" creates a new session with `selected` (ADR 0026: the reply shows that earlier turns were not resumed), and the marker follows the new session as above. The adapter logs it at error under `chat-session` (where the error is translated).

Live `select` without the restart was considered: it works and keeps the session, but the open session keeps the agent notes and tools it opened with, it needs the same experimental call, and it would make a switch differ from a model change. Rejected for now; recorded in ADR 0044.

Mapping: `subagent.selected` / `subagent.deselected` are **not** mapped to transcript items or used as evidence (unreliable on resume); the adapter ignores them as today (no mapping exists).

### Q2. The transcript line — Accepted

Accepted at gate P on 2026-12-09 as proposed (routine, no decision needed; round input item 5).

**Pick: a new item kind `agent`** (ADR 0019), in a `system` message like a command block: `{ kind: 'agent', id, from: string, to: string, toLabel: string, at }` (`from`/`to` are agent names, `chat` for "Chat"; `toLabel` the display name at the time). Rendered as one muted line "Agent: Researcher" with the agent's glyph (`kinetic-agent-switch`). Saved with the conversation, never sent, not activity (`ownMessages` already excludes `system`), no Edit or Regenerate, no title. Added only when the conversation has own messages; a switch back and forth adds a line each time. A malformed saved item is dropped like a malformed command block.

**Edit / rewind (ADR 0028)**: the line is removed with the messages after the edited one, as a command block is. The selection itself is the conversation field and is not rewound: after an edit the conversation keeps the agent selected now (the button shows it), and the resumed session is set to it by Q1. Regenerate keeps the current agent too.

### Q3. Glyphs — Accepted

Accepted by Christoph on 2026-12-09 at gate P ("a", 20:54:46Z, `cmsg_01JFeYtwwdns7gBVg3jASaW59rYZzxodLZY9GJBvWpDFVJ`): `message-square` for "Chat", `bot` for every note agent, no `icon` field.

**Lucide `message-square` for "Chat", `bot` for every note agent** through Obsidian's `setIcon`. One shared icon for note agents; a per-agent icon (an `icon` frontmatter field) is left for later because Copilot's agent format has no such field (ADR 0043: unknown fields are ignored with a warning). The menu shows the same icons per row (`Menu.addItem(item => item.setIcon(...).setTitle(...).setChecked(...))`).

### Q4. Default agent missing — Accepted

Accepted at gate P on 2026-12-09 as proposed (routine; round input item 5).

The "Default agent" dropdown lists "Chat" then the valid agents by display name (values: `chat` and the agent names); a stored value that is no valid agent is added as a selected option "`<name>` (missing)", as "Default chat model" shows a model not in the catalog. A new conversation then starts with "Chat" silently (the user chose nothing for it). The value is kept until the user picks another, so a note that becomes valid again is the default again.

### Q5. Names — Accepted

Accepted at gate P on 2026-12-09 as proposed (routine; round input item 5), with the marker from Q1 added (Christoph's "b"; the name is this round's pick).

| What | Name |
| --- | --- |
| Conversation field | `ChatThread.agent?: string` (agent name; absent or `chat` = "Chat"; saved absent for "Chat") |
| Marker | `ChatThread.agentSession?: string`: the id of the Copilot session in which a note agent was last selected (Q1). Set by the session manager at a create or resume with a note agent; removed when the conversation moves to a new session opened with "Chat"; kept through deselects and rewinds of that session. Loaded like `title` (not a non-empty string → dropped); absent in older files |
| Setting | `defaultAgent` (string, default `chat`), in `chatSessionSection` |
| Session options | `SessionOptions.selectedAgent?: string` (absent = "Chat"); `SessionOptions.deselectAgent?: true` (resume of "Chat" whose session is the marker's; the adapter calls `deselect` only then) |
| Reserved name | `CHAT_AGENT_NAME = 'chat'` in `src/core/custom-agents/selection.ts`, added to `RESERVED_AGENT_NAMES` |
| Core module | `src/core/custom-agents/selection.ts`: `chatAgentEntry()`, `pickableAgents(snapshot)`, `resolveSelection(name, snapshot)` → `{ agent, fallback?: reason }`, `findAgentByInput(text, pickable)` (name or display name, any case), `agentModel(agent, catalogIds)` → `{ locked: string } \| { notOffered: string } \| {}` (Q6) |
| Switch | core `switchAgent(thread, to, deps)` (`selection.ts`): the field, the model rule (`agentModel`), the transcript line and the info log; the chat view controller `src/ui/chat/agent-picker.ts` calls it, then `sessionManager.closeSession(id)` and the save |
| Locked model picker | the model select is disabled with the tooltip "Model set by the agent <display name>" (`kinetic-model-locked` on the row's select) |
| Command | `/agent`, `inputHint: '[name]'`, `input: 'optional'`, `whileBusy: 'unavailable'`; new optional `Command.argumentCompletions?(partial): readonly { value: string; label: string }[]` |
| Item kind | `agent` (`AgentSwitchItem`) |
| CSS | `kinetic-agent-picker` (the button), `kinetic-agent-picker-label` (the name on the button, Q7), `kinetic-agent-switch` (the line) |
| Log texts | "Agent selected", "Selected agent falls back to Chat", "Agent model not offered", "Selected agent could not be set" |

### Q6. The selected agent's `model` — Accepted

Accepted by Christoph on 2026-12-09 at gate P ("c", 20:54:13Z, `cmsg_01JFeYtwwdns7gBVg3jASaW58u3xxuxZGtjp8rmLtWCTSn`); replaces the PROPOSE pick (strip the model) and the part of pick 5 "the user can change it afterwards".

The CLI switches the session to the selected agent's `model` at every select (probe), and the plugin selects at every resume with a note agent (Q1). **Decision: the agent's model wins while the agent is selected.**

- **Offered `model`** (the catalog lists it): the conversation runs on it. `thread.model` is set to it when the agent is picked (menu, `/agent`, or "Default agent" for a new conversation) and again at each session open if the note's `model` changed meanwhile; the model picker shows it and is **locked** (disabled, tooltip "Model set by the agent <display name>"). The agent is passed to its session **with** its `model`, so the CLI and the conversation agree.
- **Unlocking**: switching to an agent without a `model`, or to "Chat", unlocks the picker. **Pick (Proposed, this round): the conversation keeps the agent's model** (the model it had last), and the user can change it from there. Considered: restore the model from before the agent was picked; it needs one more stored field, and the CLI itself stays on the agent's model after a deselect (probe), so keeping it matches what the session already does.
- **`model` not offered**: the picker stays free, the conversation keeps its model, one notice at the pick ("<model> is not offered; this conversation keeps <model>"), the warn log, and the agent is passed **without** its `model` so the CLI does not try it. At a later open the same rule applies without a notice (warn log only).
- **Catalog not known** (not loaded yet): treated as not offered without notice or log (picker free, agent passed without `model`), as the catalog fallback does today.
- Other note agents keep their `model` in the definitions for delegation, unchanged.

Alternatives: (a) pass the selected agent without `model`, so the picker decides (the PROPOSE pick; replaced: the note would not set the model while selected); (b) keep `model` and call `rpc.model.switchTo(thread.model)` after each select (two calls, a model change event per open the user did not make); (c) this decision.

### Q7. The agent's name on the button — Accepted (gate V)

Accepted by Christoph on 2026-12-09 at gate V, after trying `0.4.0-beta.1`: he asked "small little change can we display the current Agent's next to the glyp or is that a spec change?" (22:21:50Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5NfMFZaS6ohR8ntrq1XTGsG`) and chose to fold it into this change ("route 1", 22:23:31Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5Q2xjKkzMGCthRAwgByW5WM`). The CSS values and the narrow-view rule below are this round's picks (Proposed).

**The agent button shows the selected agent's icon and its display name next to it** ("Chat" for "Chat"). The tooltip (`title`) and `aria-label` stay "Agent: <display name>". The name is a `span.kinetic-agent-picker-label` inside the button, after the icon, set from the same display name as the tooltip and refreshed wherever the button is refreshed today: on a switch (menu or `/agent`), on a fallback to "Chat", on a conversation switch, and on the registry's `onChange` (a note rename or a changed `name` shows the new display name). The per-reply agent label stays out of scope.

**Truncation rule (Proposed):**

| Case | Rule |
| --- | --- |
| Long name | `.kinetic-agent-picker-label`: one line (`white-space: nowrap`), `overflow: hidden`, `text-overflow: ellipsis`, `max-width: 120px` (below the model select's 160px, so the row keeps room for the model); font as the model select (`var(--font-ui-smaller)`, `var(--font-interface)`); a small gap after the icon (`var(--size-2-1)`) |
| Narrow chat view | the label is hidden (`display: none`) and the icon stays when the chat view is narrower than **320px**: the model row (`.kinetic-chat-model-row`, 40px narrower than the chat view; not the view's root, whose layout containment would break the input's fixed-position tooltips) becomes a size container (`container-type: inline-size; container-name: kinetic-chat-view`) and `@container kinetic-chat-view (max-width: 280px)` hides the label (a 320px view). The tooltip and accessible name keep the full name in every case |
| Turn running | the button is disabled as today and keeps the icon and the label (the disabled opacity applies to both) |
| Names | every new class, container name and property starts with `kinetic-` (ADR 0040; `tests/css-prefix.test.cjs`) |

### Placement (ADR 0011)

- `src/core/custom-agents/selection.ts`: the "Chat" entry, pickable agents, resolve with fallback, input matching, the model rule, the switch decision and its info log. Pure.
- `src/core/custom-agents/validity.ts`: `chat` reserved.
- `src/core/chat/types.ts`, `src/core/conversation-history/format.ts`, `src/core/chat/transcript/items.ts`: the field and the item kind.
- `src/core/chat-session/session-manager.ts`: resolves the selection per open (fallback through a callback to the view: notice + save), `selectedAgent` and `deselectAgent` in the options, the `agentSession` marker (Q1), the agent's model rule at open (Q6: `thread.model`, the selected agent's `model` kept when offered, dropped when not), log fields.
- `src/core/commands/`: argument completions on `Command`, `/agent` in `plugin-commands.ts` with an action `selectAgent(input)` / `openAgentMenu()`.
- `src/adapters/sdk/copilot-runtime.ts`: `agents.selected`; select after a resume with a note agent, deselect only when `deselectAgent`; error translation and log.
- `src/ui/chat/agent-picker.ts`: the button, its name label (Q7), `Menu`, `setIcon`; `styles.css` the label's truncation and narrow-view rule; `src/ui/chat/chat-view.ts` wires it into the model row and locks the model select (Q6); a renderer for the `agent` item; `src/ui/chat/command-menu.ts` shows argument completions; `src/ui/settings/chat-section.ts` the dropdown.
- `src/main.ts`: passes the registry's snapshot and change events to the views and settings.

Platform: no OS difference (no new process, path or transport).

### ADR

[ADR 0044](../../../docs/adr/0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md), **Accepted** by Christoph on 2026-12-09 at gate P, with Decisions 3 and 5 as in Q1 and Q6. It amends ADR 0043 Decision 5 (reserved `chat`); the line in ADR 0043 is added in task 6.2.

### Libraries considered

None. Obsidian's `Menu` and `setIcon` (already used in `src/ui/`); CodeMirror's autocompletion is already the one completion of the input.

### Log points (ADR 0015)

| Source | Level | What | Redaction | Where |
| --- | --- | --- | --- | --- |
| `custom-agents` | info | "Agent selected": conversation id, from, to (names, `chat` for "Chat"), via (`menu`, `command`) | names only | `selection.ts` `switchAgent()`, where the switch is decided |
| `custom-agents` | warn | "Selected agent falls back to Chat": conversation id, agent name, reason (`missing` or the invalid reason's kind) | names only | `selection.ts` `resolveSelection()` caller in `session-manager.ts` (where the fallback is decided; logged once per fallback) |
| `custom-agents` | warn | "Agent model not offered": agent name, model id | — | `selection.ts` `agentModel()` callers (`switchAgent()` at a pick, `session-manager.ts` at an open) |
| `chat-session` | debug | "Session created": adds `selectedAgent` | name only | `session-manager.ts` `register()` |
| `chat-session` | info | "Session resumed": adds `selectedAgent` | name only | `session-manager.ts:257`, `:519` |
| `chat-session` | error | "Selected agent could not be set": session id, agent name, the error as details | redaction sees the error's keys | `copilot-runtime.ts` `resumeSession()`, where the RPC error is translated |
| `chat-commands` | info | "Command run" for `/agent` (unchanged line; its input is not logged at info) | — | `command-runner.ts` (existing) |

No line holds a prompt or a description. Each new or changed line gets a recording-Log test (tasks 2.2, 3.1, 3.2).

## Open Questions

Q1–Q6 were accepted at gate P on 2026-12-09. One pick of this round stays **Proposed** for the next gate P: in Q6, the model a conversation keeps when the picker unlocks (pick: the agent's model). The marker's lifetime in Q1 (kept through deselects and rewinds of its session) is this round's reading of Christoph's "b" and is open to the same review.

UPDATE-2 (gate V) adds Q7, accepted by Christoph; its values stay **Proposed** for the next gate P: the label's maximum width (120px) and the narrow-view rule (the label hides below a 320px chat view, the icon stays).

## Risks / Trade-offs

- **Experimental RPC** (`rpc.agent.*`): a CLI that renames or drops it makes every resumed conversation with a note agent, or with "Chat" after a note agent in the same session, start a new session (Q1 fallback), so it loses earlier turns; plain chats are not affected. Caught by `tests-integration/agent-picker.test.cjs` (AGENTS.md re-check list).
- **The model picker is locked while an agent with an offered `model` is selected** (Q6): the user cannot try another model with that agent without editing the note or switching agents. The tooltip names the agent that sets it. A CLI that stops switching to the agent's model would only make the plugin's own `thread.model` the sole source, which already matches.
- **`sql` beyond the agent's list** (probe): within the chat filter, no widening; recorded as a gap for A9.
- **Close on switch denies open cards**: switching is disabled while a turn runs, so only cards left from an earlier turn can be open; same as a model change.
- **Two views on one conversation**: the field is shared (one `ChatThread`); the other view's open session is closed on its next send only if it runs the same conversation through the same manager. Each view has its own session manager, so the other view's session keeps the old agent until it is closed or resumed. Same as a model change today; not changed here.

## Migration Plan

No settings migration (a new setting with a default, ADR 0013). No conversation format version: `agent` and `agentSession` are optional fields; an older plugin keeps it as an unknown key (round-trip test exists). Rollback: an older plugin ignores the field and runs every conversation with "Chat".

## Integration result

PROPOSE probe: see "Evidence: the probe". APPLY switches the probe from patching the SDK config to `SessionOptions.selectedAgent` and the adapter's resume step, turns the recorded cases into assertions where the result is the plugin's own (create, resume switches, a plain "Chat" resume makes no agent call, "Chat" after a note agent deselects, the agent's offered model runs, tools), and keeps the CLI-only observations as diagnostics.
