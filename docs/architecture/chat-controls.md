# Chat controls

Sending, the queue, Stop, Edit, Regenerate and prompt recall. What it does: [spec](../../openspec/specs/chat-controls/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Source files

Insert (`NoteActions.insert`, `src/ui/chat/note-actions.ts`) goes through `planInsertion` (`src/core/vault-tools/insertion.ts`, [ADR 0052](../adr/0052-agent-writes-add-nothing-remote-to-a-note.md)) and makes one `replaceRange`; Copy gives the reply as written.

### `src/ui/chat/send-flow.ts`

- `SendFlow(host, run, deps)`: sending, the queue, Stop, Edit and Regenerate.
- It owns the `ChatQueue` (`queue`).
- `sendInput()` reads the input and calls `sendOrQueue()` (queues while a turn runs or a regenerate is busy, else `sendText()`)
- a typed, a queued and a played message share one send path: `sendText()` loops over `runTurnFor()` (one turn: the user message and reply, the prompt built by `context.prepare()` from the active note read at send time, the send, the save), and after a completed turn sends the next queued message
- any other ending holds the queue (`ChatQueue.hold(...)`).
- `play(id)` sends one held message while no turn runs.
- `busy` is `queue.turnRunning || run.regenerateBusy`.
- Edit (`edit`) runs `editMessage()` with the confirm dialog, the session manager and `Conversations.save`.
- Regenerate (message-regenerate, `regenerate`) runs `regenerateReply()`; a regenerate is busy from the click until its resend has started, and typed text is queued meanwhile; the resend calls `sendText()` directly so it is not queued behind its own busy state.
- The first `user-turn` event of a turn sets the user message's `cli` (session id and event id).
- Each reply is a `ReplyTranscript` (core).
- It builds the turn's messages with `newTurnMessages` and ends it with `finishReply` (`src/core/chat/turn-messages.ts`).

### `src/ui/chat/prompt-input.ts`

- `PromptInput`: the input's keys, the take-back and the prompt history.
- The keymap calls `onKey` (Enter, Escape, Up, Down; modifiers and composition are decided in `chat-input.ts`), which asks `upAction(input.caret())` whether Up takes back the queue; Up, Edit (`editQueued`) and a new conversation put messages back into the input through `takeBack()`.
- Prompt recall (prompt-recall): `loadHistory()` builds a `PromptHistory` (core) from every saved conversation and logs "Prompt history built" (`{ entries }`); `record()` stores each sent prompt where the user message is pushed.
- Up (`recall-older`) and Down (`downAction()`, `recall-newer`) step the `PromptWalk`; `onEdit`, send, queue, `takeBack()` and a new conversation end the walk (`endWalk`).

### `src/ui/chat/message-list.ts`

- `MessageList`: the shown messages and their scroll (`scrollTo(messageId)` brings a shown message's top into view, used by a change set's header).
- It keeps one `MessageView` (`src/ui/chat/`) per shown message and passes it the Copy and Insert callbacks; it does not render messages itself.
- It follows new content only within `FOLLOW_BOTTOM_PX` (40 px) of the bottom:
  - a `pinned` flag (`nextPinned()`: set at the end, cleared only by a move up away from it; the list's own scrolls record their position, so its scroll to the end of a shorter conversation is not read as one) and one `ResizeObserver` on every shown message (reply or user message) keep a view at the end while a message's embeds load (user-message-markdown, Decision 7; gap-cleanup-2, Decision 1)
  - only resized user messages lay out their context labels again.
- It shows the queued messages through a `QueuedMessagesView` (`src/ui/chat/`) as the last child, and decides which reply offers Regenerate (only the reply `regenerableReplyId` names; `refreshRegenerate()` after a render and at a turn's start and end).

### `src/core/chat/queue.ts`

- The chat queue (chat-queue), pure:
  - `ChatQueue` (add, take back, `turnStarted`/`turnEnded`, Play; `hold(reason)` holds a non-empty queue when no turn runs (message-regenerate: text queued while a regenerate waited for Copilot that then sent nothing); held after any ending other than completed until it is empty; logs from `chat-session` without message text), `turnEnding()` (a `TurnResult` and the not-running flag to `TurnEnding`), `takeBackText()`, and the `SelectionContext` and `QueuedMessage` types.

### `src/core/chat/input-keys.ts`

- What a key in the chat input does (chat-queue, prompt-recall), pure: `caretOf()` (first/last text line, selection), `upAction()` (on the first line with no selection: `take-back-queue` with a queue, else `recall-older`; otherwise `default`) and `downAction()` (`recall-newer` on the last line with no selection, else `default`).

### `src/core/chat/prompt-history.ts`

- The prompts Up and Down recall (prompt-recall), pure:
  - `PromptHistory` (`fromThreads()`: the user prompts of all saved conversations, newest first, trimmed, consecutive duplicates dropped, at most `PROMPT_HISTORY_MAX` = 100; `record()` for a sent prompt) and `PromptWalk` (`older()`/`newer()`/`end()`; keeps the draft; returns a `WalkResult`: `{ text }`, `'unchanged'` or `'default'`).
- Strings and booleans only, so the CodeMirror input can reuse it.
