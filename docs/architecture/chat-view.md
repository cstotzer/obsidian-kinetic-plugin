# Chat view

The chat panel, its input and how messages are drawn. Several capabilities share this code: [chat-session](chat-session.md), [chat-controls](chat-controls.md), [chat-commands](chat-commands.md) and others. Overview, layers and ports: [architecture.md](../architecture.md).

## Source files

### `src/ui/chat/chat-view.ts`

- Sidebar chat panel (`ItemView`): lifecycle (`onOpen`, `onClose`, `buildUI`), the model select, the status line, `renderContext()` and `renderRunState()`.
- It reaches the plugin only through a `ChatViewHost` (below) in its field `host`; the view never imports `main.ts`.
- It shares `host.chatData()` with every other chat view and keeps its own current conversation.
- The toolbar is a `ChatToolbar` (`src/ui/chat/toolbar.ts`); the input is a `ChatInput` (`src/ui/chat/chat-input.ts`, a CodeMirror editor; `mountChatInput` returns null and logs when it cannot be created), reached through its small handle (`text`, `setText`, `caret`, `focus`, …).
- The view builds six controllers in its constructor (public fields `notes`, `context`, `prompt`, `messageList`, `conversations`, `sendFlow`, plus the shared `run`, a `ChatRunState`).
- A controller is a plain class: it takes the host slice it needs, the run state and a deps object of callbacks.
- The deps callbacks read the view's fields at call time (never a captured copy), so a test that replaces a field or stubs a method on a controller instance reaches every caller.
- A controller imports no adapter and not `main.ts`.
- The view keeps thin delegates the host and the toolbar call:
  - `heldConversationIds`, `conversationDeleting`, `deleteCurrent`, `messagesRemoved(id, { reset })` (re-renders when the view shows the conversation and, on a reset, drops its open session), `openHistory`, `openRename`, `refreshTitle`, `endRunningTurn` and `setContextAndFocus` (the selection from the context menu: text, path, lines).
- It builds the Changed notes block (`ChangedNotesView`, `src/ui/chat/changed-notes.ts`; what Accept and Decline do: [ADR 0036](../adr/0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md), [ADR 0049](../adr/0049-a-replys-note-changes-are-accepted-and-declined-as-one-change-set.md)), between the status line and the input:
  - one group per agent reply, oldest first, headed by the start of the reply's user message (found by its `cli.eventId`; a click scrolls to it through `MessageList.scrollTo`)
  - under it a row per note the reply changed (created ones marked)
  - Accept and Decline on each group and each row, then Accept all and Decline all
  - on a `ReviewHost` (`src/ui/chat/review-host.ts`, `reviewHostFor`: the review set's methods with the notices, the confirm dialogs, the dialog for notes the user edited after the agent (`decline-dialog.ts`, `askAboutEdits`; each note is saved before the check), and the open-at-first-change call, which replaced `undo-host.ts`)
  - redrawn on review events of its conversation and on `shown`.
- It reacts to `run.onChange` in `renderRunState()` (Send/Stop, `kinetic-turn-running`, regenerate buttons).
- Its `ChatSessionManager` gets `onSessionCreated`, which records each new session's id with the conversation.
- The status line and the todo list sit between the messages and the input; it passes `host.vaultTools()`'s review set (`bind`) and declined notes (`take`, `putBack`) to its `ChatSessionManager` as `turnNotes`.
- `onClose` and `resetSessions(cause)` (before an unload or a restart) share `endSessions(by)` (gap-cleanup-2, Decisions 3 and 11):
  - deny the open cards as closed, abort the running turn (a close and an unload with a `ChatClosed` reason, a restart as Stop does), save the held conversations, wait for the turn to end for at most `CLOSE_WAIT_MS` (2 s) so the CLI confirms the cancel, then close the sessions
  - a second call while it runs returns the same promise, and a close or unload during a turn logs `Chat closed during a turn`.

### `src/core/chat/run-state.ts`

- `ChatRunState`: the view's turn state for all controllers: the running turn (`startTurn()` returns the `AbortSignal`, `endTurn(signal)`), a requested stop, the regenerate-busy flag, the current conversation id and `heldThreadIds`.
- `onChange` emits `RunChange` events (`turn-started`, `turn-ended`, `stop-requested`, `regenerate-busy`, `current-thread`) that the view renders.
- `src/core/chat/turn-messages.ts` holds the pure turn pieces (`newTurnMessages`, `turnErrorResult`, `replyOutcome`, `finishReply`).

### `src/ui/chat/chat-view-host.ts`

- `ChatViewHost`: what the chat view needs from the plugin and no more, with core types only.
- Closures read per call (`chatData()`, `conversations()`, `runtime()`, `activeNote()`, `models()`, `vaultTools()`, `log(source)`, `chatSession()`, `onVaultToolsChange(listener)`, `canReadNote(path)`, `deleteConversation(id)`, `messagesRemoved(id, options)`, `refreshChatTitles()`, `reportConversationSaveFailure()`), so the view sees a later catalog, runtime or vault tools.
- `CopilotPlugin.chatViewHost()` builds it; tests use `tests/helpers/fake-chat-host.cjs` (`fakeChatHost(values)`, mutable `host.values`) or `plugin.chatViewHost()`.

### `src/ui/chat/chat-views.ts`

- `ChatViews` on a small `ChatViewsHost` (workspace, stored delete, session cleanup, conversation log):
  - `list()` (the leaves' `CopilotChatView`s)
  - `shownConversationId()` (the active view's, for the command)
  - `shownElsewhere(id, view)` (whether another view shows a conversation, for the leave rule)
  - `firstLeafView()` (unfiltered, for "Send to Copilot Chat")
  - `activate()`, `toggle()`, `withView()`, `toggleVerbose()`
  - the fan-outs `deleteConversation()` (logs "Could not delete the conversation", `conversation-history`), `messagesRemoved()`, `refreshTitles()`, `endRunningTurns()`, `resetSessions()`, `populateModelSelects()`, `leaveConversations()` and `heldConversationIds()` (retention).
- `main.ts` holds one instance.

### `src/ui/chat/`

- Transcript layout ([ADR 0020](../adr/0020-the-chat-transcript-is-one-column-on-a-line-of-markers.md)): each row draws its marker (`kinetic-transcript-dot`), and `styles.css` draws the line.
- CSS names start with `kinetic-` ([ADR 0040](../adr/0040-the-plugins-css-names-start-with-kinetic.md)); `tests/css-prefix.test.cjs` checks it.
- The chat's messages and transcript UI:
  - `chat-input.ts`:
    - codemirror-input, ADR 0030: the message input, a CodeMirror 6 editor on Obsidian's shared `@codemirror/state`, `view` and `commands`
    - `chatInputState`, `chatInputExtensions` and `chatInputBindings` are pure, `mountChatInput(parent, options)` returns the `ChatInput` handle
    - the extensions run in this order:
      - `history()`
      - the one input completion and its keymap (`Prec.highest`, from `input-completion.ts`)
      - the chat's keymap at `Prec.highest` that hands Enter, Escape, Up and Down to `ChatInputKeys` (inert while `completionStatus` is `active`)
      - the links' own Backspace/Delete keymap and selection filter at `Prec.high` (when `options.links` is set)
      - the bracket pairing
      - then `historyKeymap` and `standardKeymap`
  - `note-link-completion.ts`:
    - note-link-input: `noteLinkSource` turns `NotePicker` rows into CodeMirror completions (two lines per note row: the label, then its full folder dimmed in a block span from `renderFolder`, none for a root note or a heading) and a pick into one `input.complete` transaction with a debug line `{ kind }`
    - `hashAccept` is an `EditorView.inputHandler` at `Prec.highest` (note-link-hash-accept):
      - a `#` typed while the picker is active or pending accepts the highlighted note row (kept per row in a `WeakMap`; a stale or missing row falls back to the first ranked note) in one `input.complete` transaction with `isolateHistory` (one undo step, no log line), then `startCompletion` reopens the list for the note's headings
    - it never accepts while composing
    - `readAutoPairBrackets(app, log)` reads Obsidian's "Auto pair brackets" (on when unreadable, one warn per view), `autoPairing` and `syncAutoPair` keep `closeBrackets()` in a `Compartment`, reconfigured on focus when the value changed
  - `input-completion.ts`:
    - chat-commands, slash-menu Decision 2:
      - `inputCompletion({ notes, commands })` is the chat input's one `autocompletion()` (`override` holds the `/` source and the `[[` source, `filter: false`, no icons, `defaultKeymap: false`, the row renderers of both):
        - with its keymap at `Prec.highest` (`inputCompletionBindings`: Enter, Tab, Up, Down, PageUp, PageDown, Escape, Ctrl-Space; Enter and Tab never accept while composing; Enter on an available command row that takes no input accepts it and calls `commands.submit()`) and
        - with `notes`, the `#` accept
    - a second `autocompletion({ override })` would throw "Config merge conflict for field override"
  - `command-menu.ts` (the `/` completion source over `commandQueryAt` and `matchCommands`, the row renderers (description, hint, source tag) and `kinetic-command-row`/`is-unavailable`; accepting a row puts `/name ` at the start and runs nothing)
  - `command-runner.ts`:
    - `CommandRunner.run(parsed, raw)`: unknown and "can't run now" give a notice and keep the text
    - otherwise the input is cleared, the walk ended, the text recorded for recall, the command run with the `chat-commands` log lines, and a `block` result becomes a `system` message with a `command` item that is shown and saved
    - `SendFlow.sendInput` parses before the trim, the conversation check and the queue
  - `renderers/command-block.ts` (the block: a header button with the command as typed, `aria-expanded` and a chevron, the result as Markdown below; no actions)
  - `input-note-links.ts`:
    - note-link-input-pills, [ADR 0038](../adr/0038-the-chat-input-holds-only-its-text.md): the links drawn in the input from its text alone
    - `inputNoteLinkExtensions({ notes })` is a `StateField` that recomputes from the document and the selection ends with core's `inputNoteLinks`, draws each link as a `Decoration.replace` of a `NoteLinkWidget` (`a.internal-link.kinetic-input-note-link`, the label as text, `data-href`/`href` without the alias, `data-note-path`, `is-unresolved` from `linkLooksUnresolved`) and provides `EditorView.decorations` and `atomicRanges`
    - a transaction filter moves a selection end inside a drawn link to its edge
    - Backspace and Delete next to a link remove it whole (one undo step; not while composing)
    - `refreshInputLinks` looks the notes up again when the input gains the focus
    - the chat view registers click, auxclick, mouseover and a preventing mousedown on the input row
  - `message-edit.ts` (message-edit: `editMessage(deps, thread, messageId)`, the flow of an edit: dialog, rewind or reset, drop, save at once, tell the other views, text back into the input; the Obsidian side comes in through `MessageEditDeps`)
  - `message-regenerate.ts`:
    - message-regenerate: `regenerateReply(deps, thread, replyId)`, the flow of a regenerate: the reset dialog only when earlier turns would be lost, `forgetFrom`, a log line, tell the other views, then send the message again
    - `RegenerateDeps` is `MessageEditDeps` without the input plus `send` and `busy`
    - `message-edit.ts` also exports `forgetFrom(deps, thread, plan, failedNotice)`, the step Edit and Regenerate share: rewind or reset (`not-resumable` continues as a reset), drop, save at once
  - `message-view.ts`:
    - one message: the user's prompt, rendered as Markdown, with Copy of the typed text and Edit, which `kinetic-turn-running` on the messages container hides while a turn runs
    - or a reply with its `TranscriptView`, footer and Copy and Insert, and `setRegenerate` for the Regenerate icon the chat view puts on the last ended reply only
  - `user-markdown.ts` (user-message-markdown: `renderUserMessage` renders the user's text once through `renderMarkdown` and marks unresolved links; when the render fails, the plain text with wikilinks as links and one `chat-session` warn)
  - `transcript-view.ts` (items by id, rendered by kind, folding)
  - `keyed-list.ts` (keyed DOM list with an error line per failing item)
  - `markdown-stream.ts` (closed blocks once, the open block every 100 ms; an optional `prepare(markdown, open)` rewrites each piece before it renders, one warn per item when it throws)
  - `renderers/`:
    - text, reasoning, notice, tool, sub-agent, fold, and `permission.ts`:
      - the approval card with its keyboard rules, the one-line outcome, the sub-agent's name for a sub-agent's card, the one-line outcome of a write card in a conversation saved before write-without-card as text only (no Undo, no diff: new writes show no card, and their changes are accepted or declined per note in the Changed notes block), and a render failure that denies with `render-failed`
  - `status-line.ts`
  - `todo-list.ts` (a title shows the vault paths of notes as links; the chat view registers `NoteActions` `click`, `auxclick` and `mouseover` on the list, which sits outside the messages container)
  - `toolbar.ts` (conversation-list: `ChatToolbar`, New conversation, History, the title button that renames, the verbose toggle)
  - `history-modal.ts`:
    - conversation-list:
      - `HistoryModal`, a `SuggestModal` over the conversation summaries filtered by title, with a delete button per row (conversation-delete; the dialog is the settings tab's `confirmDialog`, and `plugin.deleteConversation()` makes every chat view leave the conversation and close its session before the store deletes it)
    - `lastActivity()` with `Intl`
  - `rename-modal.ts` (conversation-list: `RenameModal`)
  - `queued-messages.ts` (chat-queue: `QueuedMessagesView`, the queued and held blocks with Play and Edit)
  - `selection-label.ts` (the selection chip's label, also on a queued block)
  - `format.ts` (including `formatReplyMeta`)
  - `context.ts` (`RenderContext`, with the `PermissionHost` through which the chat view sends a card's answer to the running turn's session, `notes`, the optional `NoteResolver`)
  - `note-links.ts`:
    - note-links: `noteLinkEl` builds the `a.internal-link` Obsidian's `MarkdownRenderer` draws
    - `appendPlainWithLinks` shows plain text with its wikilinks as such links (the fallback of a user message that cannot be rendered), `is-unresolved` for a missing note
    - `linkLooksUnresolved(notes, linktext)` is true for a missing note or a Markdown note outside the vault tools' scope (`NoteResolver.noteInScope`, null without the service: not checked), and is shared by the input's widget and the sent user message (`renderUserMessage` passes `markUnresolved(el, ctx, id, { scope: true })`; the plain fallback always uses it)
    - `markUnresolved` runs after each successful Markdown render in `markdown-stream.ts` and the tool diff preview and sets `is-unresolved` on links whose note does not exist (replies and the diff keep that rule)
    - `toolPathLinkEl` for a tool row's path
- A tool row (`renderers/blocks.ts`) links its path argument, in the row and in IN, when `mainArgIsPath` is set and the argument names an existing vault file (an argument in `[[…]]` resolves through `NoteResolver.resolveNote()`, its display text dropped)
- a note shows as its name without `.md`, another file as its shortened path, and IN keeps the argument as written
- a path to a note that does not exist (`NoteResolver.missingNote`) shows the unresolved identity link when the tool scope allows it, else its text without `.md`
- a click on a link in a row does not toggle it.
- Without `notes` (e.g. previews) messages render as before.

### `src/core/chat/safe-markdown.ts`, `src/core/chat/safe-formula.ts`, `src/ui/chat/safe-render.ts`

- safe-reply-rendering ([ADR 0051](../adr/0051-text-in-the-chat-is-untrusted-when-it-is-rendered.md)): text in the chat is untrusted when it is rendered.
- `core/chat/safe-markdown.ts` (pure):
  - `maskMarkdown(text)` swaps the `!` of every `![`, every `<` that is not an allowed form (formatting tags without attributes, closed comments, autolinks), the brackets and spaces of `](<…>)` and the colon of `data:image/` for private-use characters the text does not hold (`MaskMarks`), so Obsidian's parser sees no image and no HTML
  - `unmask(value, marks, { address })` puts them back (in an address also their percent-encoded form, and the brackets are dropped)
  - `findUnmasked` is the guard's last look
  - `classifyAddress` says what an unmasked address is (`remote` with its host, `data-image`, `vault`, else `text`) and `remoteImageLabel` is the link text "alt (host)".
- `core/chat/safe-formula.ts` (pure):
  - `isKnownFormula(source)` scans a formula's source left to right as MathJax reads it (after a backslash a run of ASCII letters, else one character) and says whether every command, single character and `\begin`/`\end` environment is on its lists
  - the lists hold only what defines nothing, loads nothing and takes no attribute (and `\href`), and there is no list of refused names.
- `ui/chat/safe-render.ts` is the only module that imports `MarkdownRenderer`: `SafeMarkdown.render({ app, component, markdown, el, info, log, notes })` is what `RenderContext.renderMarkdown(markdown, el, { id, final })` calls (`ChatViewHost.safeMarkdown()`).
- A render masks, renders, and runs in between the guard's first post processor (`SafeMarkdown.process`, registered by `main.ts` with the lowest `sortOrder`; it acts on its own targets only, found in a `WeakMap`): former images and embeds become Obsidian's embed element for a vault image, audio or video, a note link with its shortest label for a note, an `a.external-link` "alt (host)" for a remote image, an `img` for a `data:` image, else text
- every external link, every `pre` and inline `code`, and every `.math` element is taken out into an empty slot (so Obsidian's math processor and other plugins find no formula and no link made by `\href`), and the `![` and `<` that entities made are masked for the processors that follow.
- After the render it removes anything that would load from outside the vault (`Platform.resourcePathPrefix`, `data:image/`, `#`):
  - unmasks text and addresses
  - puts links and code back (code highlighted with `loadPrism()`, with a copy button)
  - draws the formulas last with Obsidian's `loadMathJax`, `renderMath(source, display)` and `finishRenderMath`, after the source passed `isKnownFormula` (one that did not shows as its source, never reaches MathJax, and does not load it when no formula may be drawn; the outer element keeps its classes and gets `is-loaded`; a formula that cannot be drawn, or all of them when MathJax does not load, show their source; `finishRenderMath` runs once and is not waited for)
- each drawn formula gets the same check, and one warning counts both.
- A failure, or a render in which the processor did not run, empties the target and rejects, so the callers show plain text; after the latter the guard rejects every later render until the plugin reloads.
- `chat-session` logs at debug the counts of what was not loaded (images, embeds, HTML, formulas shown as source), and a warning when the check removed something, never an address, host or text.
