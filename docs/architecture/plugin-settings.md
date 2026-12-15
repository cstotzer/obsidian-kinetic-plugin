# Plugin settings

The plugin data file, the settings store and the settings tab. What it does: [spec](../../openspec/specs/plugin-settings/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Key patterns

- **Settings and the plugin data file:** `SettingsStore` (`src/core/settings/store.ts`) is the only path to `data.json`, and holds one copy of the data for the plugin, the settings tab and every chat view.
  - **Layout:** the data is split into sections, each owning top-level keys. Plugin options sit at the top level, the chat options under `chatSettings`, and the file holds `settingsVersion`. Conversations are stored outside `data.json` since version 5 ([ADR 0025](../adr/0025-conversations-are-stored-outside-the-plugin-data-file.md), [conversation-history.md](conversation-history.md)).
  - **Saving:** readers change `store.get(section)` in place and call `store.save(section)`. Listeners get a `SettingsChanged` event at once. The write runs after earlier writes: it reads the file again, migrates it, sets that section's keys and the version, and keeps every other key.
  - **Read-only:** with data from a newer version, or data that cannot be read, nothing is written in that session and the plugin shows a notice (ADRs 0012, 0013).
  - **Settings version 2:** `defaultChatModel` moved from the chat data to the plugin options; the `1 → 2` step keeps its value.
  - **Settings version 3** (chat-transcript): each saved reply gets `items` (one text item) and `turn`; its old trailing note (`_Cancelled_`, `_Error: …_`, the crash note) becomes a notice item and leaves `content`. On every load, a reply saved while it streamed is shown as interrupted.
  - **Adding settings:** a capability adds a section in its `src/core/` module and lists it in `SETTINGS_SECTIONS` in `main.ts`.
- **Settings tab:**
  - one section per capability, in a fixed order (Copilot CLI 100, Chat 200, Editor actions 300, Diagnostics 900; later ones fill the gaps).
  - A capability adds `TabSectionInfo` in its core module, a renderer in `src/ui/settings/`, and one entry in `SETTINGS_TAB_SECTIONS` in `main.ts`.
  - A section with `applies()` returning false is hidden.
  - Buttons follow one rule: at most one call-to-action button per section, for applying changes (Reconnect).
  - Deleting or discarding uses the warning style and a confirmation dialog (Delete, Restore default actions).
  - Everything else uses the default style.
  - A running operation shows its state on its button and its result in the setting's description (Retry).
  - See [ADR 0014](../adr/0014-settings-tab-sections-and-button-styles.md).

## Source files

### `src/core/settings/`

- The settings machinery (plugin-settings):
  - `section.ts`: the `SettingsSection<T>` interface and field readers with fallback.
  - `migrations.ts`: `SETTINGS_VERSION` (5), `readVersion`, `migrate(data, from, to?)`, the migration steps (ADR 0013). Step 4 → 5 removes the conversations from `chatSettings`; `openStores()` writes it only after the move.
  - `store.ts`:
    - `SettingsStore`, with one live value per section, typed change events per section (ADR 0012), serialised writes and the read-only rule for newer or unreadable data.
    - The option `writeVersion` holds loading and saving at an older version (4 while the move has not finished); `commitMove()` re-reads the file and writes version 5 when every conversation in it was moved, else holds.

### `src/core/settings/tab-sections.ts`

- `TabSectionInfo` (id, heading, order) and `orderTabSections()`: settings tab sections sorted by order then id, without those that don't apply (ADR 0014).

### `src/core/ports/settings-storage.ts`

- `SettingsStorage` port: `load()` (null when nothing is stored, rejects when unreadable), `save(data)`, `backup(name)` (a copy of the file's exact text beside it; an existing backup is kept) and `removeBackup(name)` (conversation-delete).

### `src/adapters/obsidian/settings-storage.ts`

- `ObsidianSettingsStorage`: the `SettingsStorage` port.
- It reads `<plugin folder>/data.json` itself through `app.vault.adapter`, because `Plugin.loadData()` returns `undefined` instead of failing for invalid JSON.
- Invalid JSON rejects.
- It saves with `Plugin.saveData()`.
- `backup(name)` copies `data.json` beside it through the vault adapter.

### `src/core/chat-session/settings.ts`

- Data section `chatSession` (`defaultChatModel`, "Default chat model") and its tab section info ("Chat", 200).

### `src/core/runtime/settings.ts`, `src/core/actions/settings.ts`, `src/core/chat/settings.ts`

- Settings sections of runtime-connection (`cliPathOverride`, `cliPath`, `useLoginShellEnvironment`, `extraPathEntries`), editor-actions (`actions`, `defaultModel`) and the chat options (`chatSettings`: `autoIncludeContext` and unknown keys; the conversations left it in version 5).
- Each has its defaults and validation.
- `src/core/actions/actions.ts` holds `CopilotAction` and the built-in actions
- `src/core/chat/types.ts` holds the chat data types (`ChatThread` with `sessionIds`, `ConversationData`, `ChatOptions`, `ChatData`, and `ownMessages(thread)`: the user's messages and replies without command blocks (`system`), used where "messages" means the conversation's content: New over an empty conversation, the empty-at-load removal, `summaries()` and the message counts, retention's last activity, and the "earlier turns" count).

### `src/ui/settings/`

- The settings tab (ADR 0014):
  - `settings-tab.ts`: the shell, which renders the sections in order with their headings, holds the model catalog's loading state, and ends the sections' subscriptions on redraw and close (`onCleanup`).
  - `conversations-section.ts` (conversation-retention):
    - "Delete conversations after" in the "Conversations" section
    - a value that would delete conversations asks first (also on a raise, for one that crossed the higher limit while Obsidian ran) through the confirm dialog with the count (`context.conversations.dueCount`), then saves and calls `applyRetention()`
    - while the settings are read-only a change is undone and nothing runs.
  - `kinetic-folder-section.ts` (instruction-notes):
    - the "Kinetic folder" setting (saved when the field loses focus) with the invalid line in its description, the setting "Instruction notes" whose description lists the notes a new session would get with size and status (the preview read), the budget line and the missing-folder line, and the one call-to-action button "New instructions note" (`plugin.createInstructionsNote()`).
    - Lines under a setting go into its description (`descEl`), so they sit inside its card, never in a bare block between cards.
  - `inline-code.ts`: settings texts write inline code between backticks; `appendInlineCode` draws it as `<code>`.
  - `runtime-section.ts`, `chat-section.ts`, `vault-tools-section.ts`, `actions-section.ts`, `diagnostics-section.ts`:
    - one module per capability.
    - The vault tools section starts with the read-only "Semantic search" status (`semanticStatusText`, from the context's `semanticStatus()`, read when the section renders).
    - It shows the ignored "Allowed folders" entries and, when every entry is ignored, a warning under the field (through the context's `checkFolders`).
    - "Writable folders" follows it with the same two lines (through the context's `checkWritableFolders`, checked against the typed "Allowed folders"); both note blocks redraw while either field is typed in.
  - `confirm-modal.ts`: the confirmation dialog for deleting or discarding.
  - `model-dropdown.ts`: the model dropdowns.
  - `context.ts`: `SettingsTabContext`, the only way sections reach plugin services.
