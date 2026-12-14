# 0046. A selected agent's folders and tools narrow the session's scope

- Status: Accepted by Christoph on 2026-12-10, gate P of `agent-scopes`: "yes" (18:14:45Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5T5tRS7ZooT6VA9EVt33XFU`) to "Accept ADR 0046 with that change?", the change being his Q4 answer "a'" (follow Copilot: the agent's mapped list is exact). Amended by [0047](0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md). Amendment by `skill-tool`: Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`); see "Amendment (skill-tool)" below.
- Date: 2026-12-10
- Capabilities: custom-agents, vault-tools, tool-permissions; constrains A10 `agent-search-scopes`, A11 `agent-runs` and every later vault tool
- Amends: [ADR 0043](0043-agent-notes-format-validity-and-tool-names.md) (fields of an agent note; the tool map gains `agent` / `custom-agent` and `todo`) and [ADR 0045](0045-writes-have-their-own-folder-scope-inside-the-read-scope.md) Decision 5 (per-agent narrowing); [ADR 0021](0021-tool-permission-policy-filter-and-approval-card.md) ("allow for the todo database (`sql`, `update_todo`)") and [ADR 0041](0041-chat-denies-tools-the-plugin-does-not-know.md) ("the hook's own todo tools (`sql`, `update_todo`)"): the hook's todo tool is `sql` alone, since the CLI offers no `update_todo`. Builds on [ADR 0012](0012-settings-sections-and-change-events.md), [ADR 0041](0041-chat-denies-tools-the-plugin-does-not-know.md), [ADR 0042](0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md), [ADR 0044](0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md). Change: `agent-scopes`.

## Context

Since `writable-folders` the read and write folders are global, and since `agent-picker` a conversation has one selected agent. The wiki setup needs agents with different reach on one vault (a curator that writes only its pages, other agents that must not touch the wiki). Copilot's agent file format has no folder fields, and the SDK names no agent on a tool call, so the plugin can only bind folders to the session of the selected agent. A probe of `agent-picker` also showed that a selected agent ran `sql`, which its own tool list did not name.

## Decision

1. **Kinetic fields take the `kinetic-` prefix.** Fields the plugin adds to Copilot's agent file format are named `kinetic-<name>` (`kinetic-read`, `kinetic-write`; later `kinetic-search`, …). They are known fields, never passed to Copilot. A Kinetic field with a value of the wrong type makes the agent invalid with a reason naming the field: ignoring it would widen the agent.
2. **Only narrowing.** A selected agent's folders are intersected with the global scopes ("Allowed folders", the Kinetic-folder rule, "Writable folders"); a `kinetic-write` entry must also lie in the agent's read folders. A wider entry is ignored with its reason, never clipped; a field whose every entry is ignored allows nothing (fail closed). Nothing an agent note says can open a folder the settings do not.
3. **Bound to the session, checked per call.** The session takes the selected agent's entries when it is created or resumed (a switch restarts it, ADR 0044); the intersection with the live settings is computed on every call (ADR 0012), in the same core scope functions as the global checks. A new vault tool checks the session's scope, never the global settings directly.
4. **The session's sub-agents share it.** The Notes Explorer and note agents reached by delegation run with the selected agent's folders and tools; "Chat" and agents delegated from it keep the global scope. The open note the user adds as context (the open-note chip) stays on the global read scope; a note linked with `[[` in the message is no attachment (ADR 0034, 0038) and follows the selected agent's read folders.
5. **The agent's tool list is a limit too.** While a note agent is selected, the pre-tool hook denies a tool outside its mapped list (after the chat filter and ADR 0041). The list is exact, as in Copilot's agent files: no tool is always on, and the sub-agents the selected agent starts are limited to the same list. The tool map gains Copilot's `agent` / `custom-agent` (the sub-agent tools) and `todo` (the CLI's todo tool). The decision lives in core; the SDK adapter maps it.

## Alternatives considered

- **Bind folders to each agent, also when delegated.** Needs the SDK to name the agent on a tool call; it does not today.
- **Ignore a field of the wrong type with a warning**, as other fields. Fails open to the global folders.
- **Folders that may widen the global lists** (an agent opening a folder "Allowed folders" closes). Makes an agent note a way around the user's settings.
- **Re-read the agent note on every call.** Edits would apply mid-session, unlike the agent's prompt and tools.

## Consequences

- A10 `agent-search-scopes` combines `kinetic-search` with the read folders under the same rules; A11 `agent-runs` uses the same session binding without a chat.
- A selected agent that needs a built-in lists it: one that needs delegation lists `agent` (or `task`), one that should keep the chat's todo list lists `todo`; without `todo` the todo list stays empty in that conversation. It gets no MCP tool, since the tool map drops MCP names (a later change).
- Every later vault tool must use the session's scope functions; one that reads the settings directly is a bug.

## Amendment (skill-tool, Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`))

`skill` is the one tool a selected agent's mapped list does not limit: `AgentToolLimit` allows it for every agent, and the agent's `kinetic-skills` (ADR 0047) limits what it can load instead, through the session's skill list. A `skill` entry in an agent's `tools` maps to `skill` and adds nothing. Every other tool stays exact.
