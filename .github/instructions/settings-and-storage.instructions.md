---
applyTo: "src/ui/settings/**,src/core/settings/**,src/core/*/settings.ts,src/core/conversation-history/**,src/core/ports/*-storage.ts,src/adapters/obsidian/*-storage.ts,src/main.ts"
paths:
  - "src/ui/settings/**"
  - "src/core/settings/**"
  - "src/core/*/settings.ts"
  - "src/core/conversation-history/**"
  - "src/core/ports/*-storage.ts"
  - "src/adapters/obsidian/*-storage.ts"
  - "src/main.ts"
---

# Settings and conversation storage

- **Settings in the tab:** a capability with settings adds a data section (core) and a tab section (`TabSectionInfo` in core plus a renderer in `src/ui/settings/`), both registered in `main.ts`, and follows the button-style rule. One call-to-action button per section at most; deleting or discarding uses the warning style and a confirmation dialog ([ADR 0014](../../docs/adr/0014-settings-tab-sections-and-button-styles.md)).
- **Settings versions:** renaming, moving or removing a stored setting needs a migration step in `src/core/settings/migrations.ts`, a raised `SETTINGS_VERSION` and a test (ADR 0013). A new setting with a default needs neither.
- **Conversations:** they live in `<plugin folder>/conversations/` (one `<id>.json` each, plus `index.json`) behind the `ConversationStorage` port and `plugin.conversations` (`ConversationStore`), never in `data.json` ([ADR 0025](../../docs/adr/0025-conversations-are-stored-outside-the-plugin-data-file.md)). Save one with `conversations.save(id)`; the chat views read `plugin.chatData`. Tests that load the plugin pass `tests/helpers/plugin-disk.cjs`'s `ports` to `loadSettings()`; store tests use `tests/helpers/memory-conversation-storage.cjs`.
