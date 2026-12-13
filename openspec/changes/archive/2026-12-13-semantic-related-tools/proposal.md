# Proposal: semantic-related-tools

## Why

In the wiki setup (wiki requirement K-5, phase W2) the agent writing a wiki page needs the pages that are close in meaning to it, to link them and to spot duplicates before it writes a second page on the same subject. Today the wiki skills (the curator agent, `wiki-ingest` and `wiki-lint` in the maintainer's wiki setup) stand in a search by meaning inside a scope for this, phrased as a question; that finds pages that answer a question, not pages that are about the same thing as a given page. semantic-tools (`0.10.0`) made `vault_search_notes` Latent's first consumer, and the `SemanticIndex` port already has `related` (semantic-index-port, ADR 0048), so the missing piece is a plugin tool that asks it, with the same scope rules as the search. The wiki skills switch to this tool once it lands.

## What Changes

- **New plugin tool `vault_related_notes`** (read access). Its target is exactly one of: a note, given as a link or a vault path as `vault_read_note` takes it (`[[Wiki/Delta Lake]]`), or one section of it (`[[Wiki/Delta Lake#History]]`); or a passage of text. It returns the notes or sections closest in meaning, one per line as a `[[wikilink]]` with a short excerpt, never a path, never a score. The target note itself is never in the result.
- **Offered only with Latent (pick 2 A, Christoph 2026-12-13).** A chat session created while Latent is installed and turned on gets the tool, also while Latent is still starting or indexing. A session created without Latent does not get it, and nothing else changes for users without Latent. While the index is not ready, and when Latent goes away during the session, a call answers in one line why and tells the agent to use `vault_search_notes` instead; it never throws.
- **Same handling as the search by meaning:** the read scope sent to Latent as its filter plus the per-hit check (ADR 0048); a target note outside the read scope refused before Latent is asked, as `vault_read_note` refuses it; the candidates line, the `partial` line, the short wait for notes agents just wrote (`settle`), and one retry without the cutoff when Latent's cutoff dropped every candidate.
- **Search scopes:** for a selected agent with `kinetic-search`, the tool takes the same `scope` argument as `vault_search_notes`, with the same default, choice and refusal rules (agent-search-scopes). A related call always has a target, so it counts as a call with a query. Chat and agents without search scopes get no `scope` argument.
- **Wiring:** the tool joins the shared and per-agent tool sets, the tool rules, the Notes Explorer's tools and prompt (when the session has the tool), the vault tool names an agent note may list, and so the pre-tool hook's known tools (ADR 0041). The session's tools stay the ceiling: an agent that lists the tool in a session without Latent does not get it.
- **No `vault_read_section` (pick 1 A, Christoph 2026-12-13).** `vault_read_note` already reads one section from `[[Note#Heading]]`, with or without Latent; related notes hand back such links.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: the related-notes tool, when it is offered, its target, result, refusals, search scopes and log line; the Notes Explorer's tools.
- `semantic-context`: related notes come from Latent with the read-scope filter and the per-hit check, like the search.
- `custom-agents`: an agent note may list `vault_related_notes`, and Copilot's `search` alias brings it in (design.md Q3).

## Out of scope

- `vault_read_section` (dropped, pick 1 A): `vault_read_note` reads `[[Note#Heading]]`.
- `vault_note_links` (a note's links and backlinks through Latent): after Latent L8.
- Related notes as context chips or in the chat's context (L3).
- A setting to turn the tool on or off.
- Changes to the `SemanticIndex` port's surface (design.md shows none is needed) and to Latent itself.
- MCP.

## Settings and log output

- **Settings (plugin-settings):** none added or changed; no migration.
- **Log output (diagnostics-logging):** one new `vault-tools` debug line per related call (target kind, outcome, hit counts before and after the scope filter, retry, `settle`, scope outcome, duration) and one warn line where a Latent failure is translated; no target text, snippet, note text, scope name or path above debug (design.md, Log points). The adapter's `semantic-context` lines for `related` exist already.

## Known gaps

- Fixes none and partly fixes none. The vault-tools row "`vault_search_notes` matches with Obsidian's simple search over note paths and text …" stays open (this change adds no text search). Found by the plan: none. APPLY and VERIFY add any find to `tasks.md`; the register is updated after the merge.

## Release

Release-worthy (`main.js` changes, a new tool): a feature, next minor (`0.13.0` as of now). Gate V cuts the BRAT beta; ARCHIVE bumps.

## Impact

- Code: `src/core/vault-tools/` (new `related.ts`, shared code moved out of `semantic-search.ts` and `search.ts`, design.md Q1), `service.ts`, `notes-explorer.ts`, `agent-tool-map.ts`; tests in `tests/`. No change to `src/adapters/latent/` beyond tests, none to the port, none to `src/ui/`.
- Dependencies: none new; `obsidian-latent` stays at the vendored 0.17.1.
- Docs: `docs/architecture.md`, AGENTS.md's Latent pitfall.
