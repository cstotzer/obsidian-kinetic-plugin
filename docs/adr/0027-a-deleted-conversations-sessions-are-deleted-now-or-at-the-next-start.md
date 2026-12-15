# 0027. A deleted conversation's Copilot sessions are deleted, now or at the next start

- Status: Accepted
- Date: 2026-12-02
- Capabilities: conversation-history, chat-session, runtime-connection

## Context

ADR 0026 keeps every Copilot session a conversation started, so the conversation can be resumed, and leaves deleting them to the change that deletes conversations (`conversation-delete`). The sessions live in the Copilot CLI's store (`~/.copilot/session-state`), with the prompt text; only the CLI can delete them (`client.deleteSession`). A conversation can be deleted while Copilot is stopped, starting, signed out or crashed, and Obsidian can quit before the CLI answers. The user expects a deleted conversation to be gone, including what Copilot keeps of it.

## Decision

- Deleting a conversation removes it from the conversation store at once and moves its recorded session ids into a list of sessions to delete, saved in the conversation list (`index.json`, field `sessionsToDelete`, each with the number of attempts).
- A core `SessionCleanup` deletes the listed sessions through the runtime manager whenever Copilot is ready: right after a delete, and after each start. One run at a time.
- A session the CLI no longer has ("Session file not found", CLI 1.0.117) counts as deleted. Any other failure counts one attempt; after the third, the id is dropped with a warning. "Copilot is not running" counts no attempt.
- An open session of the conversation is closed in every chat view before its id is listed, so the CLI never deletes a session a view still uses.
- Only sessions the plugin recorded are ever deleted; the CLI's other sessions (the terminal's) are never touched.

## Alternatives considered

- Delete the conversation only when its sessions are deleted — a stopped or signed-out Copilot would block deleting, and the user could not tell why.
- Keep the pending ids in `data.json` — the conversation list already holds what belongs to the conversations, and keeps `data.json` free of history (ADR 0025).
- Retry forever — a session the CLI keeps rejecting would be retried at every start, with a warning each time.
- Delete the session files in `~/.copilot/session-state` directly — the store's layout is the CLI's business; the SDK call is the documented way.

## Consequences

- A deleted conversation's sessions are gone within one Copilot start, also across restarts.
- An older plugin version that rewrites `index.json` drops the pending list; those sessions then stay in the CLI's store (accepted: downgrades are rare).
- A later retention limit (`conversation-retention`) deletes conversations through the same path.
