# Proposal: semantic-tools

## Why

The wiki setup (wiki requirement K-5, phase W2) needs the agent to find notes by meaning, not only by the words they contain: a curator agent asked about "lakehouse trade-offs" must find the page titled "Delta vs Iceberg". Today `vault_search_notes` only matches text (all words must appear), scanned by the plugin with a 3-second limit. `semantic-index-port` (PR 25, `0.9.0`) laid the `SemanticIndex` port and the Latent adapter with no consumer; this change makes the agent's search its first consumer. Users without Latent keep today's search unchanged.

## What Changes

- **`vault_search_notes` searches by meaning through Latent when Latent's index is ready** (Latent present, state `ready`, a search by meaning can run). Otherwise, and for a tag-only search, it runs today's text search. While Latent is still indexing, the text search runs and the result says Latent is still indexing (pick 2 A). Tag and folder become Latent filters.
- **Scope filter (ADR 0048):** every Latent hit passes the same read-scope check the other vault tools use ("Allowed folders", the Kinetic folder, a selected agent's `kinetic-read` folders) before the agent sees it. The scope also goes to Latent as a filter where it can be expressed, so the limit is not used up by hits dropped later. A dropped hit is never named.
- **Result shape:** one hit per line, the note's full-folder link (a section hit as a heading link) and Latent's snippet; never a vault path, never a score; at most the tool's limit. A first line says which search ran; with the text search, why Latent did not run (only when Latent is installed). An index that does not hold every note yet adds a line saying so.
- **Hits are candidates:** the tool's description and the Latent result tell the model to treat hits as candidates and to say the answer is not in the user's notes when none fits. When Latent returns nothing but its cutoff dropped candidates, the tool retries once without the cutoff and says the hits are weaker matches; never a second retry.
- **Recent writes first:** before each Latent search the tool asks Latent to index the notes agents wrote in the last minutes (`settle`), with a short timeout. A timeout or failure does not stop the search; the result says recent changes may not be found yet.
- **Failures:** any Latent outcome that is not a result (not available, not ready, invalid, aborted, failed, a code Kinetic does not know) runs the text search instead, with a line saying why. Nothing throws (ADR 0022).
- **Settings status:** a read-only line under "Vault tools" says whether Latent is there and what it is doing (not installed or off, starting, indexing with progress, ready with its note count, error). No new setting.
- Docs: `docs/architecture.md` (vault-tools uses the `SemanticIndex` port), AGENTS.md pitfall line.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: search by meaning when Latent is ready, with fallback; result lines for hits by meaning; the candidates rule and the one retry; waiting for recent writes; log lines for which search ran.
- `semantic-context`: every hit is filtered by the session's read scope before an agent sees it; a failed or unavailable search falls back to the text search.
- `plugin-settings`: the Latent status line under "Vault tools" (the section order requirement names it).

Settings (`plugin-settings`): none added or changed, no migration, `SETTINGS_VERSION` unchanged; one read-only status line. Log output (`diagnostics-logging`): the `vault-tools` search line gains which search ran and why, hit counts before and after the scope filter, the retry and the `settle` result; one new `vault-tools` warning when a Latent failure is translated to the text search (design.md, Log points). The adapter's `semantic-context` lines are unchanged. No new log source.

## Out of scope

- `vault_related_notes` and `vault_read_section`: L2b `semantic-related-tools` (kinetic-changes #85; pick 1 A).
- `vault_note_links` (after Latent L8); related notes as chips (L3); search scopes for agents (A10, Latent's `scopes()`); `findNote`.
- A setting to turn Latent search off.
- MCP; any change to Latent; any change to the port's surface (design.md shows none is needed).
- A live-updating status line (it is read when the tab opens).
- Searching by meaning while Latent is still indexing (pick 2 B, not taken).

## Known gaps

- **Partly fixes** the vault-tools row "`vault_search_notes` matches with Obsidian's simple search over note paths and text, scanned by the plugin with a 3 s limit … Large vaults may be searched only in part" (planned fix: `semantic-context`). New status: partly fixed (semantic-tools): with Latent ready, the search ranks by meaning and keywords over Latent's index, with no time limit; without Latent, or while it indexes, the text search and its limits stay.
- No other row is fixed or found by the plan. APPLY and VERIFY list any find in `tasks.md`.

## Release

Release-worthy (`main.js` changes: new tool behaviour and a settings line): a feature, next minor, `0.10.0` as of now. Gate V cuts a BRAT beta from the branch; ARCHIVE bumps.
