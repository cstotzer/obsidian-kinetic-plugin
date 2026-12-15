# Migration of existing code

History: which change moved which code into the target architecture (ADR 0011). Overview, layers and ports: [architecture.md](../architecture.md).

- Done in `chat-transcript`: `src/turnRunner.ts` → `core/turn/` (its session is the `CopilotSession` port; the SDK's `SessionEvent` is mapped to a core `TurnEvent` in `adapters/sdk`).
- Done in `tool-permissions`: the deny-all policy from `src/sessionPolicy.ts` → `core/permissions/` (the `action` policy) and `adapters/sdk/permissions.ts`. Done in `flat-modules`: `getWorkspaceDirectory` and `PLUGIN_ID` → `adapters/node/workspace-directory.ts`.
- Done in `chat-transcript`: `src/chatSession.ts` → `core/chat-session/session-manager.ts`, on the `CopilotSession` port (`adapters/sdk/session.ts`).
- Done in `runtime-manager`: CLI discovery, the CLI environment and the client lifecycle from `src/main.ts` → `adapters/node/cli-launch.ts`, `adapters/sdk/copilot-runtime.ts` and `core/runtime/`.
- Done in `cli-environment-and-discovery`: the moved discovery and fixed environment inside the launcher are replaced (PowerShell and `where`/`which` removed).
- Done in `flat-modules`: `src/spinnerPlugin.ts`, `src/requestPositionTracker.ts`, `src/inlineDiffView.ts`, `src/inlineEditPopup.ts` → `ui/editor/` (kebab-case names), the editor-action flow and the action modal from `src/main.ts` → `ui/editor/editor-actions.ts` and `action-modal.ts` (its pure parts in `core/actions/run.ts`)
- `src/chatTypes.ts` is gone (`VIEW_TYPE_COPILOT_CHAT` is defined in `ui/chat/chat-view.ts`).
- Done in `chat-view-host`: `src/chatView.ts` → `ui/chat/chat-view.ts` (a `git mv`), behind a narrow `ChatViewHost` instead of `CopilotPlugin`; the chat views' registry and "Send to Copilot Chat" left `main.ts` for `ui/chat/chat-views.ts` and `send-selection.ts`; the lint guard leaves only `main.ts` in `src/`.
- Done in `chat-view-split`: the view split into the controllers in `ui/chat/` (`send-flow.ts`, `conversations.ts`, `chat-context.ts`, `prompt-input.ts`, `message-list.ts`, `note-actions.ts`) and `core/chat/run-state.ts` and `turn-messages.ts`.
- Before that, the view shrank as its logic moved to core.
- chat-transcript moved the reply rendering to `ui/chat/` and its logic to `core/chat/transcript/`; the context chip and send flow stay in the view, and the input is now the CodeMirror `ChatInput` (codemirror-input); conversation-list moved the toolbar to `ui/chat/toolbar.ts`.
- chat-queue moved the queue's rules and the Up decision to `core/chat/` (`queue.ts`, `input-keys.ts`) and the queued blocks to `ui/chat/`.
- prompt-recall added the history and walk (`core/chat/prompt-history.ts`) and Down
- they take strings and caret facts only, so the CodeMirror input keeps them and replaced only the textarea glue (keymap, caret facts from the selection, `setText` for a recall, an update listener that ends the walk; codemirror-input design.md Decisions 8 to 12).
- Done in `plugin-settings-store`: the settings model, validation and write path from `src/main.ts` and `src/chatView.ts` → `core/settings/`, the section modules, and `adapters/obsidian/`. Done in `plugin-settings-tab`: the settings tab from `src/main.ts` → `ui/settings/`, one section per capability.
- Done in `conversation-store`: the conversations from the `chat` settings section and `data.json` → `core/conversation-history/` and `adapters/obsidian/conversation-storage.ts`; the chat view saves by conversation.
