# Editor actions

Actions on the selection in a note. What it does: [spec](../../openspec/specs/editor-actions/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Data flow

1. User triggers an action (command palette or direct command) → `EditorActions.run()` (`plugin.executeAction()` delegates to it)
2. A Copilot session is created through the runtime with system prompt plus selection/context (it waits while Copilot starts; in any other state that isn't ready the action stops with a notice)
3. `runTurn()` sends the prompt and forwards the main agent's text chunks (`message-delta` turn events, mapped from `assistant.message_delta` by the SDK adapter) while the turn runs
4. The spinner plugin's `processText()` updates CM6 decorations for the live preview
5. When the turn completes (`session.idle`), the text goes through `planInsertion` (`core/vault-tools/insertion.ts`, ADR 0052): remote content is written as a link or text, and the result is inserted with one `replaceRange` (one undo step) or reviewed via the inline diff, which shows what Keep writes; Keep checks again on the editor's text of that moment. A result that cannot be made safe, or would only make something load, inserts nothing, with a notice and one warn line. A failed, inactive or cancelled turn inserts nothing
6. Decorations are cleared and the session is disconnected in the background

## Key patterns

- **Streaming preview:** text is shown through CM6 decorations (non-destructive) while streaming, then committed as one editor transaction.
- **Position tracking:** `requestPositionTracker` keeps the insertion target correct while the document changes.
- **Action system:** actions are `{name, icon, system, prompt, replaceSelection}`. Eight defaults; users add custom actions in settings. Each action is both a palette item and a standalone command.

## Source files

### `src/ui/editor/`

- The editor actions' UI (editor-actions), seven modules, no barrel; it imports core, Obsidian and CodeMirror, no adapter:
  - `editor-actions.ts`:
    - `EditorActions`, the flow of an action on the selection, built by the plugin on an `EditorActionsHost` (`runtime()`, `actionSettings()`, `availableModels()`, `refreshEditors()`, `log`).
    - `run(editor, action)` creates a session through the runtime, streams into the spinner, tracks the selection range, inserts below the selection or asks for a diff review, and logs from source `editor-actions`
    - `openPalette()`, `openInlineEdit()`, `onKeydown` (Escape aborts running actions, except while a diff review waits), `abortAll(reason?)` and `running` (the number of running actions).
    - `EditorWithCodeMirror` types the CodeMirror 6 `EditorView` that Obsidian's `Editor` wraps as `cm`.
  - `action-modal.ts`: `CopilotActionModal`, the action palette (a fuzzy suggest modal).
  - `inline-edit-popup.ts`: floating inline edit popup above the selection (`EditorView.coordsAtPos()`): input, submit, append/replace toggle. Enter submits, Escape dismisses.
  - `inline-diff-view.ts`: CM6 state field and widgets that show a proposed edit as an inline diff with keep/undo before it is committed (`showInlineDiff()`).
  - `change-highlights.ts`:
    - (change-highlights) the agent's lines of an open review, drawn in an own CM6 gutter column in every Markdown editor:
      - `agentLinesField` (a `RangeSet` of `GutterMarker`s mapped through typing; `setAgentLines` replaces it)
      - a bar marker per marked line and a removal marker on the line below a removal (`is-end` on the last line)
      - the `ViewPlugin` that works the marks out again from `ReviewSet.highlightsOf`:
        - on `refresh()` (called by `main.ts` from `reviews.subscribe`)
        - when the editor shows another note (`editorInfoField`) after a document change without a `userEvent`
        - once more on the first document change after a `refresh()` (Obsidian puts a vault write into an open editor with `userEvent: 'set'`, after the review event).
    - A block that Live Preview draws over several lines (table, callout, embed) shows one marker when it holds a mark (`lineMarker`, `widgetMarker`, `blockMarker`).
    - Look in `styles.css` (`kinetic-agent-*`); `main.ts` registers it and gives it the `vault-tools` log.
  - `spinner-plugin.ts`: CM6 ViewPlugin rendering the braille spinner (`LoaderWidget`) and streamed text preview (`ContentWidget`) as decorations.
  - `request-position-tracker.ts`: CM6 StateField that maps tracked selection ranges through document changes, so insertions land correctly while the document changes during streaming.

### `src/core/actions/run.ts`

- The pure parts of running an action: `appendedText()` (the reply as inserted below the selection), `actionPrompt()`, `inlineEditAction()` (the inline-edit action with its fixed system prompt), `actionCommandId()` and `InlineEditMode`.
