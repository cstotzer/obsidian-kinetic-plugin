---
applyTo: "src/core/permissions/**,src/core/vault-tools/**,src/adapters/sdk/permissions.ts,src/adapters/sdk/plugin-tools.ts,src/adapters/sdk/offered-tools.ts,src/adapters/obsidian/vault.ts,src/core/ports/vault.ts"
paths:
  - "src/core/permissions/**"
  - "src/core/vault-tools/**"
  - "src/adapters/sdk/permissions.ts"
  - "src/adapters/sdk/plugin-tools.ts"
  - "src/adapters/sdk/offered-tools.ts"
  - "src/adapters/obsidian/vault.ts"
  - "src/core/ports/vault.ts"
---

# Tool permissions and vault tools

- **Tool permissions:** every request is decided in core (`src/core/permissions/`, one `PermissionBroker` per session); the SDK adapter only maps. The pre-tool hook denies every tool the plugin does not know, decided in core too (`KnownTools`, [ADR 0041](../../docs/adr/0041-chat-denies-tools-the-plugin-does-not-know.md)): a new built-in the chat should run goes on `CHAT_AVAILABLE_TOOLS`. Session approvals live in core: the plugin answers covered calls with `approve-once` and never sends `approve-for-session`, `approve-for-location` or `approve-permanently`, so every call reaches the handler and is logged. Never set the CLI's permission mode to allow-all. Plugin tools (`PluginTool`, ADR 0022) return failure results and never throw: a thrown message never reaches the model. Their names keep the `vault_` prefix (no clash with CLI built-ins; never set `overridesBuiltInTool`). `skill` is the one built-in a selected agent's list does not limit; `SkillCalls` decides it from the session's skills (ADR 0047). Write tools check the write scope ("Writable folders", `checkWritableScoped`) after the read scope, and a new write tool does too ([ADR 0045](../../docs/adr/0045-writes-have-their-own-folder-scope-inside-the-read-scope.md)).
- **Text of the agent in a note:** every write of the agent's text into a note goes through `withoutNewRemoteContent` (`src/core/vault-tools/remote-content.ts`) inside the function given to `transform`, and into an editor through `planInsertion` ([ADR 0052](../../docs/adr/0052-agent-writes-add-nothing-remote-to-a-note.md)). A new write tool uses the shared helper in `write-tools.ts`; `tests/vault-write-remote.test.cjs` lists the write tools and fails for one that does not. Logs never hold an address, host, alternative text or formula.
- **Moving notes:** a note is moved only through `VaultPort.moveNote` (`vault_move_note`, the move back of a decline), never `fileManager.renameFile` elsewhere: `renameFile` waits for Obsidian's "update links" dialog and may resolve before the note has moved, so the adapter takes the move from the vault's `rename` event and `ReviewSet.relink` follows the links Obsidian rewrites. After an Obsidian update: `docs/cli-sdk-update-checklist.md`.
