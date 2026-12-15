# Chat session

Turns, Copilot sessions per conversation, and the reply transcript. The view that shows them is in [chat-view.md](chat-view.md). What it does: [spec](../../openspec/specs/chat-session/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Key patterns

- **Turns:**
  - `src/core/turn/run-turn.ts` runs every turn (chat and editor actions) on the `CopilotSession` port.
  - A turn has no total time limit; it ends on `session.idle` (completed), `session.error` (failed), cancel, or 5 minutes without any event from the CLI (inactive).
  - Every CLI event counts as activity, also those the adapter does not map.
- **Chat transcript** (chat-transcript, ADR 0019):
  - a reply is a timeline of typed items built by a pure reducer from `TurnEvent`s, rendered by kind and keyed by id.
  - Its `content` is the reply's own text (what Copy and Insert use); `items` hold the timeline in compact form; `turn` holds how it ended, its duration and tokens.
  - Reasoning is shown but not saved.
- **Abort handling:**
  - an AbortController per turn (in chat the Stop button or Escape in the chat input; a global Escape listener for editor actions, tracked for cleanup on unload).
  - Aborting calls `session.abort()` and waits up to 10 s for `session.idle`; if the CLI does not confirm, the chat drops that thread's session and the next message creates a new one.
  - In chat, the Send button reads Stop while a turn runs; after a cancel it is disabled until the turn has ended, then reads Send again.
  - Enter while a turn runs queues the message ([chat-controls.md](chat-controls.md)) or runs a slash command ([chat-commands.md](chat-commands.md)).
  - The model select is disabled for the whole turn.
  - Sessions are disconnected in the background, so a CLI that does not answer cannot block the end of a turn.
- **Per-turn subscriptions:** each turn subscribes to its session's events for exactly as long as it runs, so output of one turn never reaches another.

## Source files

### `src/core/turn/`

- `run-turn.ts`: `runTurn()` sends one prompt on the `CopilotSession` port and waits for the turn to end (completed, cancelled, failed or inactive), with a per-turn event subscription.
- It passes every `TurnEvent` to `onEvent` and the main agent's text to `onDelta` while the turn runs, without the text of a message that starts as `commentary` (so an editor action's preview shows only the answer).
- Injectable timers keep it testable without the SDK.
- An abort with a `RuntimeLost` reason ends the turn at once as failed (`runtimeLost`), without asking the CLI.
- `events.ts`: the core `TurnEvent` union (chat-transcript, [ADR 0019](../adr/0019-chat-transcript-as-a-timeline-of-typed-items.md)); `user-turn` carries the CLI's id of the turn's `user.message` event, where an edit rewinds to (message-edit).
- A `failed` result carries the CLI's `errorType` and `errorCode` from the `session.error` that failed it, and `replyEmpty: true` when the main agent sent only empty messages and no text streamed (gap-cleanup-2, Decision 7); `isNoResponse()` in `src/core/actions/run.ts` reads them, and only the editor actions act on it.
- A `completed` result in which the main agent marked a message as `commentary` (the `phase` of phased-output models) also carries `answer`, the text without those messages; the editor actions insert it, and the chat keeps `text`.

### `src/core/chat-session/session-manager.ts`

- `ChatSessionManager`: one `CopilotSession` per chat thread, each message run as a turn through `runTurn()`; drops a session whose cancel the CLI did not confirm.
- A conversation with recorded `sessionIds` and no open session resumes its last one on its next message (conversation-resume, ADR 0026), with the options a new session would get now; a dropped session is not resumed in that view, and a resume waits for that conversation's running disconnect.
- A resume the CLI rejects falls back to a new session and the turn starts with a `session-not-resumed` event (a saved `not-resumed` notice); a turn that resumed starts with a `session-resumed` event (a saved `resumed` notice, resume-dividers).
- Its `onSessionCreated` option reports each new session's id (conversation-store), not a resumed one.
- It opens sessions through the runtime (`ChatRuntime`: `createSession`, `resumeSession`, `beginActivity`), so a message waits while Copilot starts and counts as running for a settings restart.
- It logs each turn's start and end at info without content, and tool calls at debug (redacted; a plugin tool's arguments and output are not logged, and the output of `task`, `read_agent` and `write_agent`, a sub-agent's reply, only as its length, as well as the prompt and description in the arguments of `task` and `write_agent`).
- For each new session it reads its `tools` and `systemMessage` providers (vault-tools; `chatSystemMessage(vaultToolsOn)`), so a settings change applies to the next conversation.
- With its `turnNotes` option (`TurnNotes`, turn-review) it binds each `tool-start` and `permission-request`'s tool call to the conversation and the turn (the `user-turn` event id, else `local-<n>`), stages the conversation's declined notes before `runTurn`, and hands them to the prompt hook once through `SessionOptions.promptContext`
- the prompt is the user's text alone, and a block the hook never took goes back to the queue with a warn line.
- message-edit ([ADR 0028](../adr/0028-editing-a-message-rewinds-the-conversations-copilot-session-in-place.md)):
  - it passes the `user-turn` event on with the session's id and logs it at debug (event id only)
  - `rewind(thread, eventId)` has the open session, or the last recorded one resumed without ever creating one, rewind in place (counted as activity, refused while a turn of the thread runs, `RewindOutcome`: `rewound`, `failed`, `not-resumable`; the warn lines "Rewind failed", "Rewind cleanup failed" and "Session could not be resumed for a rewind")
  - `resetSession(id)` drops the open session so the next one is new, and a conversation marked `newSessionNext` (saved with it; `ConversationStore.recordSession` clears it) creates a new session instead of resuming, with the `session-not-resumed` divider when earlier messages remain.
- `message-edit.ts` (pure): `planEdit` (rewind when the message's `cli` record names the last session, else reset), `rewindResult` (Copilot's answer: `success` and the two cleanup outcomes count as success, everything else fails), `dropFrom` and `editDialogText`.
- `message-regenerate.ts` (pure, message-regenerate): `regenerableReplyId` (the last message when it is an ended reply after a user message), `planRegenerate` (reuses `planEdit`: two messages removed, rewind or reset as for an edit, the text to send again, `ask` only for a reset with earlier messages) and `regenerateDialogText`.
- `todos.ts`: `TodoTracker`, the agent's todo list per session (coalesced reads, off for the session after a failure).
- The CLI keeps every row, so a finished list (every shown item done) is hidden at turn start and when a session is resumed (todo-list-scope):
  - the tracker's `sweep()` puts its ids into a hidden set that later reads filter, a hidden item that is no longer done shows again, and the manager keeps that set in memory per conversation and Copilot session, so it outlives a closed session but not a plugin restart.
- `sendMessage` takes a string or a `PromptBuilder` (vault-context):
  - the builder runs once the session is open, and its notes go into the manager's `SentNotes` when the turn's `user-turn` event arrives
  - a rewind, reset, forget, a compaction that ends, a lost runtime and a new session drop the record, so a note is sent in full again.
- With its `instructions` option (instruction-notes) it:
  - reads the instruction notes once for each session it opens (a create, a resume and a rewind's resume; the fallback create after a failed resume reuses the read; an open session is not read for again)
  - stops with an AbortError when the turn was stopped meanwhile
  - passes the text as `SessionOptions.instructions`
  - keeps the session's note list (`instructionNotesOf`)
  - starts and ends the session's `InstructionChanges` record
  - calls `onInstructionsLeftOut` once per opened session with the notes left out over the budget (the chat view shows the notice with each note as a link) and `onInstructionNotes` for the chat's row
  - adds the route and each note's path, size and status, never the text, to the "Session created" line.

### `src/adapters/sdk/session.ts`

- `SdkSession`, the `CopilotSession` port on the SDK session:
  - `mapSessionEvent()` maps SDK events to `TurnEvent`s (the table in chat-transcript's design.md)
  - the broker's events and the endings sink become `permission-*` and `tool-ending` events
  - unmapped ones arrive as `activity` and are logged once per type at debug
  - `readTodos()` on the experimental `session.plan.readSqlTodosWithDependencies` with a shape check.
- The main agent's `user.message` with an id maps to `user-turn` (a sub-agent's stays unmapped); `rewindTo(eventId)` calls the experimental `session.rpc.history.rewind({ eventId, mode: 'conversation' })` and returns the outcome, `eventsRemoved` and `error` (message-edit, ADR 0028).
- A main-agent `session.error` maps with its non-empty `errorType` and `errorCode`.

### `src/core/chat/transcript/`

- The reply timeline (chat-transcript, ADR 0019):
  - `items.ts` (the item kinds, including the approval card's `PermissionItem` and the `CommandItem` of a command block (chat-commands); `saved.ts` cuts its `markdown` at 2,000 with `truncated`, and a `system` message left without items is dropped on load)
  - `reducer.ts`:
    - pure `reduce()` from `TurnEvent`s, `finish()`, the tree
    - `session-not-resumed` adds the `not-resumed` notice "Copilot no longer has the earlier turns of this conversation" as the reply's first item (conversation-resume), and `session-resumed` the `resumed` notice "Resumed"
    - the chat view's `NoticeView` (`src/ui/chat/renderers/simple.ts`) draws these two as a divider with a straight line on both sides and no marker: "Resumed" muted with a resume glyph, the "earlier turns" one with a soft warning accent (resume-dividers, subtle-dividers)
    - a card goes right after its tool call's block, found by `toolCallId` in any list
  - `ending.ts`:
    - how a tool call or sub-agent ended, [ADR 0023](../adr/0023-a-tool-block-ending-is-set-where-it-is-known.md): six endings, `statusFor` keeps `ItemStatus` at its five values, the short reason and detail words, the card line's words
    - the reducer sets an item's `ending`/`endingReason`/`endingDetail` from `tool-ending`, the card's answer and the sub-agent's end, and from the CLI's `tool-complete` or `finish()` only when none is set
    - an unexplained `denied` falls back to *failed* with the `unknown-ending` anomaly, logged at warn
  - `reply-transcript.ts` (one running reply: state, anomalies at warn, the saved form at most once per second)
  - `saved.ts` (limits: output 2,000, arguments 1,000, 200 items, 3 levels, a card's comment 200; a card keeps only its one line, and one saved while open loads as `denied-closed`; a block keeps its ending, the detail cut at 500, a malformed ending field dropped on its own; `readSavedItems`)
  - `fold.ts` (a resolved card joins its call's run, an open card ends it)
  - `summary.ts` (`mainArgIsPath` when the main argument came from a path key; the reducer copies it onto `ToolItem`, the saved form keeps it)
  - `reply-text.ts`
  - `markdown-blocks.ts`
  - `ansi.ts` (inlined ansi-regex 6.6.0 pattern).
