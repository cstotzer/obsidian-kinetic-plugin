# 0044. A conversation has one selected agent; switching restarts its session

- Status: Proposed
- Date: 2026-12-09
- Capabilities: custom-agents, chat-session, chat-commands, conversation-history, plugin-settings; later A9 `agent-scopes`, A11 `agent-runs`
- Extends: [ADR 0024](0024-agents-skills-and-instructions-reach-the-cli-as-data.md) (agents reach the CLI as data), [ADR 0026](0026-a-conversation-resumes-its-last-copilot-session.md) (a conversation resumes its last session), [ADR 0043](0043-agent-notes-format-validity-and-tool-names.md) (agent notes; this ADR amends its Decision 5 with the reserved name `chat`). Change: `agent-picker`.

## Context

Since ADR 0043 the user's agents from notes reach every chat session, but only as sub-agents the main agent may delegate to. The wiki setup needs the user to pick one agent for a whole conversation, see it, and switch. The SDK offers `agents.selected` on create and resume and an experimental `rpc.agent.select` / `deselect` / `getCurrent`. A probe on Copilot CLI 1.0.123 (agent-picker design.md) showed: `selected` works on create; **on resume it is ignored** (the session keeps the agent it had, while a `subagent.selected` event names the requested one); an explicit `select` or `deselect` after the resume works and persists; selecting an agent with its own `model` switches the session to that model, and a later model switch wins. A9 will bind folders to "the agent of a session", and A11 runs an agent without a chat; both need one answer to "which agent runs this conversation".

## Decision

1. **One selected agent per conversation**, stored on the conversation (ADR 0025's files) by name: "Chat" (the main agent with the plugin's system message; name `chat`, never stored as a note) or one valid note agent. No stored value means "Chat". The selection is the conversation's, not the view's or the settings'.
2. **"Chat" is the main agent.** It is not a note and selects nothing in the CLI; it can still delegate to note agents through the `task` card. The name `chat` is reserved for note agents (amends ADR 0043, Decision 5).
3. **The session follows the conversation.** A new session passes `agents.selected` (none for "Chat"). A resumed session is set to the conversation's agent right after the resume with `rpc.agent.select` or `deselect`, every time, because the CLI does not apply `selected` on resume. If that call fails, the session is replaced by a new one, as a failed resume is (ADR 0026).
4. **Switching restarts the session.** A switch closes the conversation's session (open cards denied, as a model change); the next message resumes it with the new agent and the agent notes as they are then. No live `select` on an open session.
5. **The conversation's model is the one authority.** Picking an agent with an offered `model` copies it into the conversation's model once; the selected agent is passed to its session without its `model`, so the CLI never switches the model behind the picker.
6. **A selection that no longer resolves falls back to "Chat"** at the next session create or resume, saved, with one notice.
7. **One selector, two entry points.** The chat's agent button and `/agent` call the same core selection; agent names never become commands of their own.

## Alternatives considered

- Live `rpc.agent.select` on the open session: keeps the session but keeps the agent notes it opened with, and still relies on the same experimental call; the restart matches a model change and brings the current notes.
- A new session on every switch: no experimental call, but the agent loses the earlier turns (the "earlier turns" fallback every time).
- Trust `agents.selected` on resume: the probe shows the CLI ignores it; the conversation would silently keep its old agent.
- Keep the agent's `model` and switch the model back with `rpc.model.switchTo` after each select: two calls per open and a model change event the user did not make.
- One `/<agent-name>` command per agent: names would clash with skill commands (A2).

## Consequences

- The plugin depends on the experimental `rpc.agent.select` / `deselect` for every resume of a conversation with a note agent, and on `deselect` for "Chat" after a note agent. Every CLI or SDK update re-runs `tests-integration/agent-picker.test.cjs` (AGENTS.md); a CLI that honours `selected` on resume makes the call redundant, not wrong.
- A9 binds scopes to the selected agent's session; A11 reuses the selection and the session options.
- A selected agent's display in the transcript is a plugin line, not the CLI's `subagent.selected` event (which is not reliable on resume).
- A selected agent runs with the conversation's model even when its note names another; the agent's `model` only sets the model at the moment it is picked.
