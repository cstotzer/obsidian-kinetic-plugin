# Proposal

## Why

The wiki setup (wiki requirement K-1) keeps raw sources (`Wiki/<name>/raw/`) and the user's reference notes readable but never changed, while agents write the wiki's pages (`Wiki/<name>/pages/`) and navigation (`Wiki/<name>/meta/`). Today one list, "Allowed folders", covers reads and writes, so once "Agents can change notes" is on, the only protection for a raw source is declining the agent's edit in the Changed notes block after it was written. A user with several wikis needs to say, per folder, where agents may write: e.g. `Wiki/data-platform/pages`, `Wiki/data-platform/meta`, `Wiki/ai-dev/pages`, `Wiki/ai-dev/meta`.

Later changes build on this: A9 `agent-scopes` narrows the read and write folders per selected agent (never wider than these), and V13 `vault-append-note` follows the same write scope.

## What Changes

- A new setting **"Writable folders"** in the "Vault tools" section, right under "Allowed folders": vault folders, one per line, plain folders only; a folder counts with all below it. Saved when the field loses focus, like "Allowed folders".
- It narrows where the write tools (`vault_create_note`, `vault_edit_note`) create and edit notes. The read tools keep "Allowed folders". **Empty means the same as "Allowed folders"**, so existing setups behave exactly as before.
- **"Agents can change notes" stays the one on/off switch** for writes (ADR 0037). "Writable folders" only narrows while it is on.
- An entry is checked like an "Allowed folders" entry (absolute, `..`, the config folder, `.trash`: ignored with the reason). An entry **outside the allowed folders** is ignored with the reason "outside the allowed folders". An entry in the Kinetic folder counts only where "Allowed folders" opens that part. The ignored entries are listed under the field, live while the user types in either field. If every entry is ignored, **no note is writable** (fail closed) and a warning shows under the field.
- A create or edit outside the writable folders is **refused** ("Not a user decision", block row "refused: writable"), writes nothing, tells the agent which folders it may write, and tells it not to write the note in another folder instead but to tell the user and ask where it should go. A create from a link without a folder that lands outside them also suggests a link inside the first writable folder, unless the user named another folder. A write refused because the note is outside "Allowed folders" or in the Kinetic folder gets the same instruction; read refusals are unchanged. The refusal is logged at warn with the rule, the tool and the path, never note content.
- **Sub-agents** (note agents reached by delegation; the Notes Explorer only reads) use the session's write scope. A change applies from the next tool call.
- **ADR 0045** (Proposed): writes have their own folder scope inside the read scope. It amends ADR 0037 Decision 2.

**Out of scope:**

- Wildcards such as `Wiki/*/pages` (pick 1; a later change if asked for).
- Per-agent folders (A9 `agent-scopes`).
- A read-only marker in the chat or on note chips.
- Any change to Decline: it stays independent of the scope and the setting.
- New write tools (V13 `vault-append-note`).
- Telling the agent the writable folders up front in tool descriptions or instructions: the refusal names them.

**Settings and logs:** adds one stored setting with a default (plugin-settings; no migration, no `SETTINGS_VERSION` raise). Adds one `vault-tools` warn line for a write refused by the write scope (diagnostics-logging is unchanged as a capability; the line follows the existing vault-tools log rules).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: ADDED "The user limits note changes to writable folders", "A write outside the writable folders is refused and names them" and "A write refused for its folder tells the agent to ask the user"; MODIFIED "Sub-agents use the vault tools like the agent that started them" (same write scope), "Vault writes are logged without note content" (the write-scope refusal), "Decline does not depend on the scope or the note-changes setting" (names "Writable folders").
- `plugin-settings`: MODIFIED "The settings tab has one section per capability, in a fixed order" ("Writable folders" is under "Vault tools").

## Known gaps

- **Fixes:** none open names this; it is new scope from wiki requirement K-1 (issue kinetic-changes #67).
- **Applies, unchanged:** "A write the plugin refuses before asking … reaches the agent as 'The user rejected this tool call …'" (vault-tools, tool-permissions; open, CLI behaviour). The new refusal starts with the same "Not a user decision" words and shares the row; its status stays open.
- **Found:** none so far.

## Impact

- `src/core/vault-tools/`: `settings.ts` (new list `vaultWritableFolders`), `scope.ts` (effective write folders and the write check, rule `writable`), `context.ts` (`scopeOf` carries the write scope; the refusal's warn line), `plan.ts` (`checkEdit`, `checkCreate` call the write check), `results.ts` (refusal text).
- `src/ui/settings/vault-tools-section.ts` (the field and its notes), `src/ui/settings/context.ts` (`checkWritableFolders`), `src/main.ts` (wiring).
- Tests: `tests/vault-scope.test.cjs`, `tests/vault-write-tools.test.cjs`, `tests/vault-write-plan.test.cjs`, `tests/vault-tools-service.test.cjs`, `tests/chat-session-manager.test.cjs`, `tests/settings-tab.test.cjs`, `tests/settings-sections.test.cjs`.
- Docs: `docs/adr/0045-…` (new), ADR 0037 status line, `docs/architecture.md`, `AGENTS.md`.
- No adapter, no SDK or CLI change, no library. Release-worthy (changes `main.js`): a feature, next minor at ARCHIVE.
