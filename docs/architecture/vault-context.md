# Vault context

What the chat sends along with a message: the active note and selections. What it does: [spec](../../openspec/specs/vault-context/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## How context is injected

- **Chat context injection** (vault-context, ADR 0029):
  - the active note or its selection and a selection sent with "Send to Copilot Chat" (`ChatContext.selection`) are context items shown as chips.
  - On send, `SendFlow.runTurnFor()` hands the session manager a `PromptBuilder` from `ChatContext.prepare()` with the conversation model's `maxPromptTokens` and `canReadNote`; each item is delivered inline, as a reference the agent reads with `vault_read_note`, as unchanged (the session already has it, by fingerprint), or left out.
  - The builder also sets the user message's `context` labels, which are saved without content.

## Source files

### `src/core/vault-context/`

- vault-context, the chat's context items ([ADR 0029](../adr/0029-chat-context-is-a-list-of-items-with-one-delivery-rule.md)):
  - `items.ts` (`ContextItem` with `kind` note or selection, `origin` active or pinned, text, `delivery`; `itemsFrom(source)`: the active note or its live selection, then the pinned selection, the same path and text only once; `ContextLabel`, `labelOf`)
  - `budget.ts` (`contextBudget(maxPromptTokens?)`: 25 % of the model's `max_prompt_tokens` at 4 characters a token, 32,000 characters without a limit, an item at most half; `planDelivery(items, budget, canRead)`: inline, reference (readable) or left out; an unchanged note is decided in `context.ts`)
  - `fingerprint.ts` (length plus a cyrb53 hash)
  - `sent-notes.ts` (`SentNotes`: per Copilot session, the fingerprint of each note last sent; `get`, `record`, `forgetSession`, `forgetAll`)
  - `prompt.ts`:
    - `buildPrompt(items, userText)`: the framing line, one begin/end-marked block per item, each naming its note as `[[Folder/Note]]` and, for a selection, `(lines a-b)` (no path), or the reference, unchanged and left-out lines, then `User question:`
    - `buildCommandPrompt` for a message that runs a skill puts the text as typed first and the same blocks after it
  - `context.ts` (`previewContext()` for the chip row and `prepareContext()` for a send, which returns the `build()` the chat view hands to `sendMessage` as a `PromptBuilder`; logs from `vault-context` with counts only, never names, paths or text).

### `src/core/ports/active-note.ts`

- `ActiveNotePort` (vault-context): `current()` (the active Markdown note's path, name, text and selection with 1-based lines, or null) and `onChange(listener)`.

### `src/adapters/obsidian/active-note.ts`

- `ObsidianActiveNote`, the `ActiveNotePort` on `workspace.activeEditor` (else the leaf of `getActiveFile()`); Markdown files only, so a canvas gives none.
- With the note in several panes it reads the one used last.
- `register(plugin)` (from `main.ts`) tracks that pane and adds an editor extension that reports every selection change, also of an editor without focus or in a popout window.
- It notifies after 150 ms on `file-open`, `active-leaf-change`, `editor-change`, `selectionchange` and that extension; the snapshot's `readFrom` (view mode, pane count) goes into `ChatContext`'s debug line; `selectionLines(editor)` gives the 1-based lines.

### `src/ui/chat/chat-context.ts`

- `ChatContext`: the context chips above the input (vault-context).
- It holds the pinned selection (`selection`, from "Send to Copilot Chat" or the context menu) and the per-view removal state of the active note's chip (`removedPath`, `lastActivePath`; it ends when another note becomes active)
- listens to the active-note port
- refreshes on a saved change of the `vaultTools` settings section, a model change, when the catalog loads and when a conversation is shown
- builds the turn's `PromptBuilder` in `prepare()` (with the conversation model's `maxPromptTokens` and `canReadNote`).
- `takeSelection`/`restoreSelection` and `removeActive`/`restoreActive` let a send put the chips back when it fails.

### `src/ui/chat/context-chips.ts`, `src/ui/chat/context-labels.ts`

- vault-context UI:
  - `ContextChipRow` above the input (active-note chip with the note as a link and "N lines selected", reference and left-out styles with tooltips, × and the restore chip: the note's link plus a separate "+" button; the pinned selection's chip; the chat view registers the `NoteActions` click and hover handlers on the row)
  - `ContextLabelLine`, the one line of labels under a user message (the note as a link with its label, delivery icon, `+N` toggle for what does not fit; `layout()` recounts on resize).

### `src/ui/chat/send-selection.ts`

- vault-context "Selected text can be sent to the chat": `sendSelectionMenu(views, selectionLines)` is the `editor-menu` handler (the item only with a selection), `sendSelectionToChat()` opens the chat and pins the selection; `selectionLines` comes from the Obsidian adapter through `main.ts`, so `ui` imports no adapter.
