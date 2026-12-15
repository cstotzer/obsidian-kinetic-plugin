# Conversation history

How conversations are stored, listed, deleted and kept. What it does: [spec](../../openspec/specs/conversation-history/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Source files

### `src/ui/chat/conversations.ts`

- `Conversations(host, run, deps)`: the shown conversation, new, switch, delete, rename and save.
- `createNew()` and `switchTo(id)` share:
  - `leave(trigger)` (take back the queue, end the prompt walk, deny open cards, cancel the turn, and close the session once the turn has ended: closing it right after the abort stops the CLI from confirming the cancel; gap-cleanup-2, Decision 6; only a turn of the conversation being left holds the close, so a second switch closes the idle conversation at once)
  - `show(thread)` (current id, messages, model, todos, status, context, title)
- `leave` accepts the conversation's open reviews through `deps.acceptReviews` unless `deps.shownElsewhere(id)` says another chat view shows it, and `deleting(id)` always accepts them (turn-review, Decision 9)
- closing the chat view does not.
- `switchTo` saves the list and logs "Switched conversation" (`conversation-history`).
- It saves by conversation (`save(threadId)`: that conversation and the list, through `host.conversations()`); a failed save is logged ("Could not save the conversation", `conversation-history`) and reported to the host (`reportConversationSaveFailure()`).
- `rename()` goes through `host.conversations().rename()`, and `host.refreshChatTitles()` updates every view's title.
- `onClose` saves the current conversation and a running turn's.

### `src/core/conversation-history/`

- conversation-history ([ADR 0025](../adr/0025-conversations-are-stored-outside-the-plugin-data-file.md)):
  - `format.ts`:
    - the file formats (`CONVERSATION_FORMAT`, `INDEX_FORMAT` = 1; the index's optional `sessionsToDelete` (`PendingSession`, conversation-delete); `parseConversation`, `serializeConversation`, `parseIndex`, `serializeIndex`, `isFileId`)
    - validation (`isChatThread`, `isChatMessage`, `readMessage`, `readThread`: malformed messages dropped, unknown keys kept, a reply saved while it ran shown as interrupted; message-edit: a message's `cli` record kept only with two non-empty strings, a conversation's `newSessionNext` only as `true`; both optional, so the format stays 1).
    - A file is skipped as `not-json`, `invalid`, `id-mismatch` or `newer-format`; a newer format that validates is shown and never written.
  - `titles.ts` (conversation-list):
    - `conversationTitle()` (the given name, else the first line of the first prompt cut to 60 characters, else "New conversation"), `ConversationSummary` (the index entry's fields), `summarize`, `byRecency`, `filterSummaries` (every word, ignoring case).
    - The index writes each conversation's display title.
  - `store.ts`:
    - `ConversationStore`, the one in-memory copy (`data: ConversationData`).
    - `open()` reads every file in parallel, skips and keeps the ones it cannot read, rebuilds and writes a missing or bad list, and replaces a missing current conversation by the most recently updated one.
    - `save(id)` writes that conversation (text taken when asked for) and the list (taken when its write starts) through one serialised queue that coalesces a waiting write of the same file
    - `saveIndex()`, `recordSession()`, `whenIdle()`
    - `summaries()` (conversations with messages, most recent activity first) and `rename(id, name)` (conversation-list: saves, keeps `updated`, refuses a read-only conversation, logs "Renamed conversation" without the name).
    - conversation-delete:
      - `delete(id)` (the file's removal is a queue job that replaces a waiting write of it; the conversation's `sessionIds` join the sessions still to delete, saved in `index.json`), `pendingSessions()`, `sessionDeleted()`, `sessionDeleteFailed()`
      - `open()` removes empty conversations other than the current one (not while the move runs).
    - conversation-retention: `deleteMany(ids)` (every conversation leaves the list at once, their sessions join the pending list once each, one file removal per conversation, then one list write; debug "Conversation deleted" with `reason: 'retention'` per id) and `isWritable(id)`.
  - `retention.ts` (conversation-retention):
    - the `conversationHistory` settings section (`conversationRetentionDays`; 0 = Never, 30, 90, 180, 365; default 90) and its tab section info (`Conversations`, order 225)
    - the pure `lastActivity()` (the later of `updated` and the newest message) and `dueConversations()` (strictly older than the limit; protected, read-only and future-dated conversations are never due)
    - `ConversationRetention` (`dueCount(days)` for the dialog, `run('load' | 'setting')`: `beforeDelete` lets the views close their sessions, `store.deleteMany()`, `afterDelete`, and one info line "Old conversations deleted" (with the newly queued sessions) once the writes have settled; `afterDelete` runs `SessionCleanup`; never rejects, errors log "Could not delete old conversations").
    - `main.ts` builds it in `loadSettings()` and runs it at load right after the stores open and the log level applies (`startDiagnostics()`; before any chat view exists; the saved current conversation is protected), skipped with debug "Old conversations not checked" when the move held or failed or the settings have an issue
    - `applyRetention()` runs it after the setting changes, with the saved current conversation and every view's `heldConversationIds()` (shown and running conversations) protected.
    - No timer.
  - `session-cleanup.ts` (conversation-delete, [ADR 0027](../adr/0027-a-deleted-conversations-sessions-are-deleted-now-or-at-the-next-start.md)):
    - `SessionCleanup.run()` deletes the sessions still to delete through `RuntimeManager.deleteSession()` (port `CopilotRuntime.deleteSession`, `'deleted'` or `'gone'` for the CLI's "Session file not found"), one run at a time; at most three failed attempts per session; "not running" waits for the next start.
    - main.ts runs it after each delete and whenever Copilot becomes ready.
    - Logs ids, counts, sizes and durations, never content.
  - `move.ts` and `open.ts`:
    - `openStores()` reads `data.json` once; version 4 data with conversations is moved (backup `data.json.bak-v4`, write, read back and compare, then `SettingsStore.commitMove()`).
    - On any failure the settings hold at version 4 (`writeVersion`), the chat shows the folder's and the data file's conversations (the newer copy of an id wins), and the next load tries again.
    - A load that finds `data.json` at version 5 or later removes `data.json.bak-v4` (conversation-delete).

### `src/core/ports/conversation-storage.ts`

- `ConversationStorage` port (conversation-history): `readIndex`, `listConversations`, `readConversation`, `writeConversation`, `writeIndex` (each file replaced whole, never left half-written), `removeConversation` (the move's cleanup, a deleted conversation, an empty one at load).
- It moves text; core owns the formats.

### `src/adapters/obsidian/conversation-storage.ts`

- `ObsidianConversationStorage`: the `ConversationStorage` port in `<plugin folder>/conversations/` (one `<id>.json` per conversation and `index.json`) on `app.vault.adapter`.
- Obsidian Sync does not copy the folder, so conversations stay on the device.
- Each file is replaced through `<file>.tmp` (write, remove, rename; remove and rename retried once after 50 ms), and reading settles a cut-off replace first (warn "Interrupted conversation write resolved").
- `InMemoryConversationStorage` is the fallback without a plugin folder.
