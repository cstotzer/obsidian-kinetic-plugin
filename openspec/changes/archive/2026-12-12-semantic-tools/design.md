# Design: semantic-tools

## Context

`vault_search_notes` (`src/core/vault-tools/search.ts`) scans the notes inside the scope with Obsidian's simple search: paths first, then text, all words must appear, 3-second limit, result lines `[[Folder/Note]] — "excerpt"`. `semantic-index-port` (PR 25, `0.9.0`, ADR 0048) added the `SemanticIndex` port (`src/core/ports/semantic-index.ts`) and its Latent adapter (`src/adapters/latent/semantic-index.ts`), built in `main.ts` as `plugin.semanticIndex`, with no consumer. The port resolves every call to an outcome, never throws, and returns hits unfiltered: each consumer filters them by the read scope, the Kinetic folder (ADR 0042) and a selected agent's folders (ADR 0046).

This change makes `vault_search_notes` that first consumer. Latent's `search` is hybrid by default (meaning plus keywords), takes a `where` filter (`folder` matches the folder and below, `tag` matches nested tags, `all`/`any`/`not`, at most 64 filters and 8 deep), an optional `relevance` cutoff (`supports('relevance')`), and answers `results`, `partial`, `mode` and `cut` (candidates the cutoff dropped). `settle(paths, { timeoutMs })` waits until named notes are indexed as they are now (`supports('settle')`).

## Goals / Non-Goals

**Goals:** search by meaning when Latent is ready, the text search otherwise; every hit inside the session's read scope; hits as full-folder links without paths or scores; the candidates rule and one retry without the cutoff; `settle` before each Latent search; failures fall back; a status line in settings; logs without query or note text.

**Non-Goals:** `vault_related_notes`, `vault_read_section` (L2b `semantic-related-tools`); a setting to turn Latent off; Latent's search scopes; any change to the port or to Latent; a live status line.

## Accepted picks (from the runs file, `runs/semantic-tools.md`)

- **Pick 1 A** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW56keSrpWWyaT4QXzVKverxd): "split. This change keeps the name `semantic-tools` and does the search: `vault_search_notes` on Latent with fallback, filtering, `settle`, the cutoff follow-up, and Latent's status in settings (about 12). A new issue L2b `semantic-related-tools` adds `vault_related_notes` and `vault_read_section` (about 8), after this one."
- **Pick 2 A** (Christoph, 2026-12-12, same message): "today's text search, and the result says Latent is still indexing; Latent only when its index is ready (as #32 says)."

Decided without Christoph at BRIEF (runs file): when Latent is ready its hybrid search replaces the text search; a tag-only search keeps today's search; tag and folder become Latent filters, the per-hit scope check stays as the safety net; hits as `[[wikilinks]]` without paths or scores; `settle` with a short timeout before each Latent search.

## Decisions

### D0. Placement (ADR 0011)

All logic in `src/core/vault-tools/`; it imports only core types, among them the `SemanticIndex` port. No new adapter, no change to `src/adapters/latent/`. `main.ts` passes a getter for `plugin.semanticIndex` to `VaultTools`. The status line is rendered in `src/ui/settings/vault-tools-section.ts` from a `SemanticStatus` that the settings context gives. No new folder under `src/`, so no new lint block. Platform: none: Latent runs in process; no paths, transports or CLI involved, so Windows, macOS and Linux behave alike.

### D1. Q1 — where the choice lives and how the tool reaches the port (**Accepted**)

**Accepted** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW58p5FwTN4zGDMtXukSXAvnh): "Accept all".

**Pick:** a new module `src/core/vault-tools/semantic-search.ts` beside `search.ts`. `search.ts` keeps argument checks, the folder scope check and the text search; after the checks it asks `semantic-search.ts` whether Latent runs (`chooseSearch(status, { query, tag })` → `{ use: 'latent' } | { use: 'text'; reason: TextReason | null }`, pure) and, if so, runs `searchByMeaning(ctx, scope, args)`, which returns the result lines or a fallback reason. A fallback reason sends the call to the existing text search, whose lines get the reason line on top.

`VaultToolContext` gets two optional members: `semantic?(): SemanticIndex | null` (absent or null: today's behaviour) and `recentWrites?(): readonly string[]` (D3). `VaultToolsOptions` gets `semanticIndex?: () => SemanticIndex | null`; `VaultTools` passes it and `() => this.journal.recentPaths(...)` into the context, so the shared set and every agent's narrowed set (`build({ ...ctx, agent })`) get them alike. A getter, because `main.ts` builds the index after `startVaultTools()` and the adapter asks Latent on every use anyway.

**Why:** `search.ts` stays about the text search and keeps its tests; the new module is pure enough to test with a fake `SemanticIndex` and no Obsidian. Inside `search.ts` would double its size and mix two searches. A separate tool would change the tool list and ADR 0041's known tools for no gain.

`chooseSearch`:

| Situation | Search | Reason line |
|---|---|---|
| no query (tag only) | text | none |
| no index (`semantic` absent or null), or `status()` `available: false` (`absent`, `unloaded`) | text | none (D4) |
| `status()` `available: false` (`failed`: Latent is installed, its status call threw) | text | could not be reached |
| `available`, `state` `starting` | text | still starting |
| `available`, `state` `indexing` | text | still indexing, with `progress` when there |
| `available`, `state` `error` | text | reports an error |
| `available`, `state` `ready`, `semantic` false | text | cannot search by meaning now |
| `available`, `state` `ready`, `semantic` true | Latent | — |
| any other state (open enum) | text | not ready |

The Latent call: `search(query, { limit, level: 'section', where, relevance: undefined })`; `limit` is the tool's limit (default 20, at most 50, inside Latent's 1–100); the query is at most 200 characters (inside Latent's 1–1,000). `mode` is left to Latent (hybrid). Any outcome `ok: false` falls back (D6).

### D2. Q2 — the scope as a Latent filter, and what the per-hit check keeps (**Accepted**)

**Accepted, A as written** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW58K7P3SaxthoDjonHXv559v): "I tink that's exactly why we built those filters into latent. Didn't we?" (read as A: the scope as Latent `where` filter plus the per-hit check; the scope part left out above 60 filters).

**Pick:** `scopeFilter(scope)` in `semantic-search.ts` builds the read scope from the `ScopeContext` the tool already computes (`scopeOf(ctx)`):

```
base     = allowed.folders not empty ? { any: [{ folder: f } …] } : (whole vault)
outside  = { all: [base?, { not: { folder: kineticFolder } }] }
opened   = allowed.kinetic not empty ? { any: [outside, { folder: k } …] } : outside
agent    = agent.read not null ? { all: [opened, { any: [{ folder: r } …] }] } : opened
where    = { all: [agent, { folder: <folder argument> }?, { tag: <tag> }?] }
```

An entry that is the vault root counts as no narrowing (Latent refuses an empty `folder`). The search is refused before this point when every "Allowed folders" entry is ignored or every agent read folder is ignored, as today. Depth stays at 5 or less. When the filter would hold more than 60 filters (many folders), the scope part is left out (only folder and tag stay), logged at debug, and the per-hit check alone keeps the scope.

**Every hit** still goes through `checkPath(hit.locator.path, 'note', scope)`, the same check the read tool makes, before it becomes a line; a dropped hit is counted (log) and never named. That check also covers what the filter leaves to it: the config folder and `.trash` (Latent indexes neither in practice), a non-Markdown path, a scope that changed between filter and answer, and the oversized case.

**Why:** with the scope in `where`, Latent's `limit` counts only hits the agent may see, so a narrow agent does not get an empty page because its top hits lay elsewhere. The per-hit check is ADR 0048's rule and the safety net. Alternative: per-hit check only and ask Latent for more (e.g. 3 × limit): simpler, but a narrow scope in a big vault still loses its hits.

### D3. Q3 — which notes `settle` waits for, and the timeout (**Accepted**)

**Accepted, A as written** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW5B4nEzPzDqQwGZEYiM6hZaK): "A" (the notes any agent wrote in the last 10 minutes, at most 50, `settle` timeout 2 s).

**Pick:** the notes the plugin's agents wrote in the last 10 minutes, from the write journal (`UndoJournal`, in memory, last 100 writes): a new `recentPaths(sinceMs)` gives the distinct paths of entries with `at` within the window, newest first, at most 50 (renames are not followed; a moved note answers as settled). Empty → no `settle` call. Otherwise `settle(paths, { timeoutMs: 2000 })` before the search; `settled: false`, a failure or `unsupported` (an older Latent) never stops the search. `settled: false` and a failure add the line in D4; `unsupported` adds nothing (logged at debug).

**Why:** the brief asks for "notes this conversation wrote"; the journal records every applied write with its tool call id, but which conversation a call belongs to is known only once the chat binds it (`ReviewSet.bind`, from the tool-start event, which may arrive after the handler runs), and a review closes on Accept while the note may still wait for indexing. A note another conversation's agent wrote a minute ago is just as stale for this search, and `settle` answers at once for notes already indexed, so the wider list costs nothing. Latent waits 2 seconds after a note's last change; a 2-second timeout covers that wait plus a short embedding without holding the turn long. Alternatives: the conversation's own writes through the review bindings (exact, but racy and lost on Accept); every journal entry (up to 100 paths, more waiting); no `settle` (a note written in the same turn is not found).

### D4. Q4 — the wording (**Accepted**)

**Accepted, A** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW5Xe5AdLb3T8AExVZemdFX4g): "With latent installed, use latent. Without, use other means available." (read as A: no Latent line when Latent is absent or unloaded; the wording as written, plus the line for a Latent that cannot be reached, UPDATE-1 F1).

Lines are short English, written for the model; the first line comes before the hits.

| Case | Line |
|---|---|
| Latent ran, hits | `Search by meaning (Latent). These are candidates: read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.` |
| Latent ran, retry without the cutoff had hits | `Search by meaning (Latent). No close match; these are weaker matches. Read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.` |
| Latent ran, nothing after the retry (or no retry) | `Search by meaning (Latent). No notes found. Tell the user the answer is not in their notes; do not guess.` |
| Index partial (`partial: true`) | `Latent's index does not hold every note yet; a note may be missing.` (after the first line) |
| `settle` timed out or failed | `Notes changed in the last minutes may not be found yet.` (after the first line) |
| Text search, Latent starting | `Text search (all words must appear): Latent is still starting.` |
| Text search, Latent indexing | `Text search (all words must appear): Latent is still indexing (1,234 of 5,000 notes).`; without progress: `… still indexing.` |
| Text search, Latent error state | `Text search (all words must appear): Latent reports an error.` |
| Text search, `semantic` false or unknown state | `Text search (all words must appear): Latent cannot search by meaning right now.` |
| Text search after a failed Latent call | `Text search (all words must appear): Latent's search failed.` |
| Text search, Latent installed but its status call failed (`available: false`, `failed`) | `Text search (all words must appear): Latent could not be reached.` |
| Text search, Latent not installed, disabled or unloaded (`absent`, `unloaded`); tag-only search | no line: the result is exactly today's |

Hit lines: `[[Folder/Note]] — "snippet"` (the text search's own form), the link built by `noteLink(path, heading)` from the hit's locator, never from Latent's `link` (which is the shortest link, ADR 0034 wants the full-folder link). A section hit links its last heading (`[[Folder/Note#Heading]]`); a hit before the first heading, a whole-note hit, or a section whose heading path has an ordinal above 1 (a repeated heading `[[Note#Heading]]` would open the first one) links the note. The snippet is collapsed to one line and cut to 160 characters (`EXCERPT_MAX_CHARS`); an empty snippet gives the link alone. No score, no `match`, no path.

The tool's description (static: it is built when the tool set is built, not per call) becomes: `Search the Markdown notes of the user's Obsidian vault by meaning when semantic search is available, otherwise by text (all words must appear); by tag; or both, optionally inside one folder. The first line of the result says which search ran. Returns one note or section per line as its link from the vault root, e.g. [[Projects/Plan]] or [[Projects/Plan#Goals]], with a short excerpt. Treat results as candidates: read a note before you rely on it, and if none answers the question, say the answer is not in the user's notes. Use vault_read_note with the link to read a result.` The `query` parameter's description: `What to find: a question or words. Matched by meaning when semantic search is available, else in note paths and content.`

**Why no line without Latent:** the brief requires that users without Latent keep today's search; a line naming a plugin they never installed would change every result and tell the model about a tool the user does not have. Only `absent` and `unloaded` stay silent: `failed` means Latent is installed but its status call threw, so the user has the plugin and the model learns why the search did not run by meaning (as the settings line says, D7).

### D5. The cutoff retry

When Latent answers `ok` with no hits and `cut` above 0, the tool searches once more with `relevance: 'all'` (same query, filter and limit) and uses that answer, with the weaker-matches line; the retry's own `cut` is ignored. No retry when `cut` is absent (an older Latent without `relevance`, or the user's cutoff off) or 0, and never a second one. When the retry fails (`ok: false`), the result is the first answer's "No notes found" lines, not the text search: Latent did answer. The empty check counts Latent's hits, before the per-hit scope check: hits that Latent returned but the scope drops do not trigger a retry (with the scope in `where`, that happens only in the oversized case).

### D6. Failures

Every `ok: false` of the first `search` call falls back to the text search with the "Latent's search failed" line, whatever the reason: `unavailable` and `not-ready` (Latent went away or stopped being ready between `status()` and the call), `aborted` (no signal is passed, so it should not happen), `invalid` (the plugin's own filter or option was refused: a bug), `failed`, and any reason the port adds later. `not-found` and `excluded` do not apply to `search`. The text search is always possible, so no Latent outcome becomes a failure result for the agent. The adapter already logs each refusal or failure under `semantic-context`; the tool logs the translation (Log points).

### D7. Q5 — the status line in settings (**Accepted**)

**Accepted** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW58p5FwTN4zGDMtXukSXAvnh): "Accept all".

**Pick:** the first row of the "Vault tools" section, a `Setting` named "Semantic search" with a description and no control, above "Agents can change notes". Its text comes from a pure `semanticStatusText(status)` in `vault-tools-section.ts` (as `ignoredText` is), from `context.semanticStatus()`, a new `SettingsTabContext` member wired in `main.ts` to `plugin.semanticIndex?.status()` (no index: `{ available: false, reason: 'absent' }`). Read when the section renders (the tab opens or re-renders); no refresh on `latent:api-ready` or while indexing.

| Status | Text |
|---|---|
| `available: false` (`absent`, `unloaded`) | `Latent is not installed or not enabled. Agents search your notes by text.` |
| `available: false` (`failed`) | `Latent could not be reached. Agents search your notes by text.` |
| `starting` | `Latent is starting. Agents search your notes by text until it is ready.` |
| `indexing` | `Latent is indexing (1,234 of 5,000 notes). Agents search your notes by text until it is ready.` (no progress: without the numbers) |
| `ready`, `semantic` true | `Latent is ready (5,000 notes). Agents search your notes by meaning.` |
| `ready`, `semantic` false; `error`; other | `Latent can't search by meaning right now. Agents search your notes by text.` |

Numbers use the locale's grouping (`toLocaleString()`).

**Why:** the status explains what the agent's search does, and the search is a vault tool; a section of its own for one read-only line of a capability without settings (`semantic-context`) would break ADR 0014's one-section-per-capability-with-settings rule and add a heading. Reading on render is enough: the state changes over minutes and reopening the tab refreshes it; a live line needs a subscription the port does not offer (non-goal of `semantic-index-port`). ADR 0014: no button, so the button-style rule is untouched.

## Libraries considered

| Library | Use | Decision |
|---|---|---|
| none new | — | Everything uses the vendored `obsidian-latent` through the existing port and core code; no new dependency |

## Log points

Source `vault-tools` (ADR 0015), through the tool context's existing `ctx.log`; never `console.*`. The adapter's `semantic-context` lines (`Latent call`, `Latent call refused`, `Latent call failed`) stay as they are; the settings renderer logs nothing.

| Level | Text | When |
|---|---|---|
| debug | `vault_search_notes: query of <n> characters, tag yes/no, folder yes/no: latent, <k> results of <h> hits (<d> outside the scope), retry yes/no, settle <settled|pending <p>|failed|unsupported|skipped> in <s> ms, <t> ms` | every search that Latent answered |
| debug | today's text-search line, with `: text (<reason>)` after the folder part when a reason line was shown (`starting`, `indexing`, `error`, `no meaning`, `latent unreachable`, `latent failed`) | every text search; unchanged without a reason |
| debug | `vault_search_notes: scope filter left out (<n> filters)` | D2's oversized case |
| warn | `vault_search_notes: Latent search failed (<reason>), text search ran` | a Latent search outcome `invalid`, `failed` or a reason the tool does not know, translated to the text search |

`unavailable`, `not-ready` and `aborted` translate at debug (the main line's `latent failed` reason; the adapter logs the refusal). Never logged: the query, snippets, headings, links, note text, filter values, paths (counts are enough for a check). Each line gets a recording-Log test (source, level, text), with a query text that appears in no recorded line.

## Evidence

| Claim | Source |
|---|---|
| `search` options: `limit` 1–100 (default 10), `level` `section` by default, `mode` hybrid by default, `where`, `relevance`, `signal` | `node_modules/obsidian-latent/dist/index.d.ts`, `SearchOptions` |
| `folder` filter matches the folder and below; empty folder refused; `tag` matches nested tags | `dist/testing/index.js` (`normalizeFolder`, `prefix`, tag `startsWith`) |
| Filter limits: at most 8 deep and 64 filters | `index.d.ts`, `Filter` |
| `cut`: dropped candidates, absent when no cutoff ran; empty `results` with `cut` above 0 means nothing close enough | `index.d.ts`, `SearchResponse.cut` |
| `relevance: 'all'` runs no cutoff; ignored without `supports('relevance')` | `index.d.ts`, `SearchOptions.relevance`; adapter `relevanceFor` |
| `Hit.link` is a link for any note of the vault (not the full-folder link) | `index.d.ts`, `Hit.link`; ADR 0034 |
| `Locator.headings` absent for a whole note, empty before the first heading; `headingOrdinals` for repeated headings | `index.d.ts`, `Locator` |
| `settle`: `timeoutMs` 0–60,000 (default 10,000), never rejects on timeout, `settled: false` with `pending`; Latent waits 2 s after a change | `index.d.ts`, `settle`, `SettleOptions` |
| Port outcomes and adapter refusals/failures | `src/core/ports/semantic-index.ts`; `src/adapters/latent/semantic-index.ts` (`REFUSALS`, `failed`) |
| Adapter `partial` is `state !== 'ready'` in `status()`; a search answer carries Latent's own `partial` | adapter `status()`, `searchAnswer` |
| `main.ts` builds the index after `startVaultTools()` | `src/main.ts` lines 471 and 486 |
| Tool handler gets only `toolCallId`; conversation binding comes from the chat view | `src/core/ports/copilot-runtime.ts` `PluginToolCall`; `src/ui/chat/chat-view.ts` `bind` |
| Journal: in memory, last 100 writes, each with `path` and `at` | `src/core/vault-tools/journal.ts` |
| Heading links read one section; `noteLink(path, subpath)` builds full-folder links | vault-tools spec, "A heading link reads only that section"; `src/core/notes/note-identity.ts` |
| Scope rules and the refusal of a search when every entry is ignored | `src/core/vault-tools/scope.ts`; `search.ts` |
| Known gap: simple search with a 3 s limit | PM `known-gaps.md`, vault-tools row (vault-read-tools Decision 5) |

## Risks / Trade-offs

- **Hybrid differs from text search:** a note that contains every word may rank below a note about the topic; Latent's hybrid includes keyword matching, and the agent can still search by tag or list a folder. Accepted (decided at BRIEF).
- **Repeated headings** link the note, not the section: the agent reads more than needed, never the wrong section.
- **Status line goes stale** while the tab stays open during indexing; reopening refreshes.
- **`settle` adds up to 2 s** to a search right after a write; only when the journal holds recent writes.
- **Scope drift between filter and answer** is caught by the per-hit check; at worst a page has fewer hits than the limit.

## ADR

None. Filtering by the read scope is ADR 0048; the choice between Latent and the text search is local to `vault_search_notes` and constrains nothing beyond it.
