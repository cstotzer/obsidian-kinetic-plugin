# 0026. A conversation resumes its last Copilot session

- Status: Accepted
- Date: 2026-12-02
- Capabilities: chat-session, conversation-history; later conversation tabs and editor-actions

## Context

Each conversation records the ids of the Copilot sessions it used (`sessionIds`, conversation-store Decision 8; ADR 0025). Until conversation-resume the chat never used them. Every time a conversation lost its open session, its next message started a new session that knew none of the earlier turns. That happened after a switch, an Obsidian restart, a model change, a Reconnect or a crash.

The CLI keeps a session on disk after `disconnect()`. Only `deleteSession()` removes it, and no pruning was seen: 518 sessions going back ten months on the maintainer's machine. SDK v2's `resumeSession(id, options)` takes the same options as a create, so model, system message, tools, sub-agents and permissions can change on resume. Product question 8 asked whether saved conversations resume their sessions or delete them. Christoph decided on 2026-12-02: **resume**.

## Decision

- **Resume the last recorded session, lazily.** When a chat view sends a message in a conversation that has no open session there, it resumes the conversation's last recorded session. It does not do this when the conversation is only shown. The resumed session gets the options a new session would get now. One code path in the chat session manager covers every way a session is lost.
- **Fall back, never block.** A resume the CLI rejects starts a new session, records it, and the reply shows a saved notice that Copilot no longer has the earlier turns. A runtime that is not running, or an aborted wait, fails as before.
- **Keep sessions until the conversation is deleted.** The plugin does not delete a conversation's CLI sessions while the conversation exists. Deleting a conversation (`conversation-delete`) deletes its recorded sessions with it.
- **Approvals and pending work do not carry over.** Session approvals live in the plugin's core, per opened session, so a resumed session starts with none. Work pending when the session was left stays interrupted (`continuePendingWork: false`).

## Alternatives considered

- **Delete a conversation's sessions when it is left or the view closes.** This keeps the CLI store small, but a continued conversation never has its context, which defeats the point of keeping history.
- **Resume when a conversation is shown.** This does CLI work and opens sessions for conversations the user only looks at.
- **Send the saved transcript as context to a new session.** This costs tokens on every continuation and loses tool results and reasoning that the CLI keeps. It also duplicates what the CLI's own session store does.
- **Find sessions through the CLI's `listSessions()`.** The plugin would have to tag its sessions, and the recorded ids are already the truth.

## Consequences

- A continued conversation keeps its context across switches, restarts, model changes, Reconnects and crashes.
- The CLI's session store grows with every conversation until the conversation is deleted. `conversation-delete` must call `deleteSession()` for each recorded id. A retention limit, when added, must delete sessions too.
- Two chat views showing the same conversation can resume the same CLI session at once. Conversation tabs need one owner per conversation's session across views.
- Editor actions still create and close their own sessions. If they ever keep context, this ADR's rules apply to them.
- The opt-in integration test `tests-integration/session-resume.test.cjs` pins the CLI behaviour this relies on, and is re-run after every CLI or SDK update.
