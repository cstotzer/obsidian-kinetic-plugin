# 0044. A conversation has one selected agent; switching restarts its session

- Status: Accepted (Christoph, gate P of `agent-picker`)
- Date: 2026-12-09
- Capabilities: custom-agents, chat-session, chat-commands, conversation-history, plugin-settings; later A9 `agent-scopes`, A11 `agent-runs`
- Extends: [ADR 0024](0024-agents-skills-and-instructions-reach-the-cli-as-data.md) (agents reach the CLI as data), [ADR 0026](0026-a-conversation-resumes-its-last-copilot-session.md) (a conversation resumes its last session), [ADR 0043](0043-agent-notes-format-validity-and-tool-names.md) (agent notes; this ADR amends its Decision 5 with the reserved name `chat`). Change: `agent-picker`.

## Context

Since ADR 0043 the user's agents from notes reach every chat session, but only as sub-agents the main agent may delegate to. The wiki setup needs the user to pick one agent for a whole conversation, see it, and switch. The SDK offers `agents.selected` on create and resume and an experimental `rpc.agent.select` / `deselect` / `getCurrent`. A probe on Copilot CLI 1.0.123 (agent-picker design.md) showed: `selected` works on create; **on resume it is ignored** (the session keeps the agent it had, while a `subagent.selected` event names the requested one); an explicit `select` or `deselect` after the resume works and persists; selecting an agent with its own `model` switches the session to that model, and a later model switch wins. A9 will bind folders to "the agent of a session", and A11 runs an agent without a chat; both need one answer to "which agent runs this conversation".

## Decision

1. **One selected agent per conversation**, stored on the conversation (ADR 0025's files) by name: "Chat" (the main agent with the plugin's system message; name `chat`, never stored as a note) or one valid note agent. No stored value means "Chat". The selection is the conversation's, not the view's or the settings'.
2. **"Chat" is the main agent.** It is not a note and selects nothing in the CLI; it can still delegate to note agents through the `task` card. The name `chat` is reserved for note agents (amends ADR 0043, Decision 5).
3. **The session follows the conversation.** A new session passes `agents.selected` (none for "Chat"). A resumed session with a note agent is set to it right after the resume with `rpc.agent.select`, every time, because the CLI does not apply `selected` on resume. A resumed session with "Chat" calls `rpc.agent.deselect` only when that session has run with a note agent; the conversation stores a marker naming such a session, kept while it keeps that session (also through deselects and rewinds) and gone when it moves to a new session opened with "Chat". A conversation that never ran a note agent makes no `rpc.agent.*` call. If a call fails, the session is replaced by a new one, as a failed resume is (ADR 0026).
4. **Switching restarts the session.** A switch closes the conversation's session (open cards denied, as a model change); the next message resumes it with the new agent and the agent notes as they are then. No live `select` on an open session.
5. **A selected agent's offered `model` wins.** While the selected agent has a `model` the catalog offers, the conversation runs on it, the model picker shows it and is locked, and the agent is passed to its session with its `model`, so the plugin and the CLI agree. Switching to an agent without a `model`, or to "Chat", unlocks the picker; the conversation keeps the model it had last. A `model` the catalog does not offer leaves the picker free and the conversation's model unchanged, gives one notice, and the agent is passed without it.
6. **A selection that no longer resolves falls back to "Chat"** at the next session create or resume, saved, with one notice.
7. **One selector, two entry points.** The chat's agent button and `/agent` call the same core selection; agent names never become commands of their own.

## Alternatives considered

- Live `rpc.agent.select` on the open session: keeps the session but keeps the agent notes it opened with, and still relies on the same experimental call; the restart matches a model change and brings the current notes.
- A new session on every switch: no experimental call, but the agent loses the earlier turns (the "earlier turns" fallback every time).
- Trust `agents.selected` on resume: the probe shows the CLI ignores it; the conversation would silently keep its old agent.
- Pass the selected agent without its `model`, so the model picker alone decides (the first draft of this ADR): the note could not set the model while its agent is selected.
- Keep the agent's `model` and switch the model back with `rpc.model.switchTo` after each select: two calls per open and a model change event the user did not make.
- Deselect at every "Chat" resume: simpler, but every plain conversation would depend on the experimental call and lose its earlier turns if it breaks.
- One `/<agent-name>` command per agent: names would clash with skill commands (A2).

## Consequences

- The plugin depends on the experimental `rpc.agent.select` / `deselect` for every resume of a conversation with a note agent, and on `deselect` for a "Chat" resume of a session that ran a note agent. Plain chats never call it, so a CLI that breaks it affects only conversations that used a note agent. Every CLI or SDK update re-runs `tests-integration/agent-picker.test.cjs` (AGENTS.md); a CLI that honours `selected` on resume makes the call redundant, not wrong.
- A9 binds scopes to the selected agent's session; A11 reuses the selection and the session options.
- A selected agent's display in the transcript is a plugin line, not the CLI's `subagent.selected` event (which is not reliable on resume).
- A note can pin the model of conversations that select its agent; the user changes it by editing the note or switching agents. The CLI's own switch to the agent's model at every select is relied on, and matches the plugin's state.
