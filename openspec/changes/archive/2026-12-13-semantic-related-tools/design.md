# Design: semantic-related-tools

## Context

`vault_search_notes` searches by meaning through Latent when its index is ready (semantic-tools, `semantic-search.ts`), inside the session's read scope (ADR 0048: Latent's `where` plus the per-hit `checkPath`) and, for an agent with `kinetic-search`, inside one of its search scopes (agent-search-scopes, `search-scopes.ts`). The `SemanticIndex` port (`src/core/ports/semantic-index.ts`) already has `related(target, options)` with `SemanticTarget` = `{ path }`, `{ locator }` or `{ text }` and `SemanticRelatedOptions` (`limit`, `level`, `where`, `relevance`, `scope`); the Latent adapter maps it, behind no feature check (`related` is part of API 1.0), and its tests cover all three target kinds (`tests/latent-semantic-index.test.cjs`, "related: by path, by locator and by text"). No consumer calls `related` yet.

This change adds that consumer: the plugin tool `vault_related_notes`. It reuses the search's line building, wait, retry and scope rules, and adds what is new for a related call: the target, whether a session gets the tool at all, and what a call answers while Latent cannot run it.

## Goals / Non-Goals

**Goals:** a read tool that lists the notes or sections closest in meaning to a note, a section or a text, inside the read scope and the agent's search scope, with results shaped like the search's; offered only to sessions created while Latent is there; never throws.

**Non-Goals:** `vault_read_section` (pick 1 A); `vault_note_links`; related notes as chips or context; a setting; port or Latent changes; MCP.

## Accepted picks (from the runs file, `runs/semantic-related-tools.md`)

- **Pick 1 A, Christoph 2026-12-13:** "drop it; related notes hand back `[[Note#Heading]]` links the read tool reads; fewer tools, skills the same with or without Latent." No `vault_read_section`.
- **Pick 2 A, Christoph 2026-12-13:** "every session started while Latent is installed and on, also while indexing; until ready the tool says why and points to `vault_search_notes`; no tool without Latent."

## Decided by the BRIEF (no user-visible choice)

- The result's line format, candidates advice, cutoff retry, `partial` line and `settle` are the search's (D3, D4).
- The scope rules are shared with the search; a related call counts as one with a query (D5).
- The target note itself never appears in the result (D4).
- A target note outside the read scope is refused before Latent is asked, as `vault_read_note` refuses it (D2).
- Without Latent the tool is absent, not refused (D1, pick 2 A); the tool joins the Notes Explorer, `VAULT_TOOL_NAMES` and the pre-tool hook's known tools, and the session's tools stay the ceiling (D6).

## Decisions

### D0. Placement (ADR 0011)

All in `src/core/vault-tools/` (core, no Obsidian, SDK or Node import): the tool in a new `related.ts`; the code both tools share in the modules of Q1. The port is used as it is. `src/adapters/latent/` and `src/ui/` do not change. `main.ts` does not change: the tool reaches sessions through `VaultTools.tools()` and the pre-tool hook's statics come from the session's tool names (`chatStaticToolNames`, `src/adapters/sdk/permissions.ts`), so ADR 0041 needs no new entry.

### D1. Q4: when a session gets the tool, and where that is read (**Proposed**)

`VaultTools.tools(agent)` and `VaultTools.agents()` read `ctx.semantic()?.status()` once each when they are called, which is when a chat session is created or resumed. The tool is in the set when the status is `available: true` (any state) **or** `available: false` with `reason: 'failed'`; it is left out for `absent` and `unloaded`, and when there is no index at all (`semanticIndex` not built yet).

- **Pick: count `failed` as installed.** `failed` means Latent's plugin is there but `getAPI` or `status()` threw; the user has it installed and on, and the search already treats it as "Latent could not be reached" (`chooseSearch`). A session that gets the tool then answers "Latent could not be reached" per call (D7), and recovers when Latent does. Leaving the tool out would hide it for the whole session over a passing failure.
- **Where:** in `VaultTools`, as one helper `latentInstalled(): boolean` used by `tools()` and `agents()`, not in the session manager: the vault tools already own which tools a session gets (write tools by setting, per-agent sets), and core tests cover it with the fake index. The frozen shared set keeps every tool; `tools()` filters the related tool out like it filters write tools.
- The status is not watched: a session keeps the tool set it started with (pick 2 A; the custom-agents row on open sessions describes the same shape).

### D2. The target

Arguments: `note` (string: a link, with an optional `#Heading`, or a vault path) **or** `text` (string, 1 to 10,000 characters after trimming, Latent's limit), never both, never neither; refused otherwise with `invalid arguments` and a clause naming the rule. A block link (`[[Note#^id]]`) is refused as `vault_read_note` refuses it.

- **A note:** resolved and scope-checked with `resolveNoteArg` (`note-ref.ts`), exactly as `vault_read_note` resolves `path`: the same link resolution, ambiguity clause, refusals (scope rule, Kinetic folder, agent read folders) and their log lines. A folder or a missing note is refused as the read tool refuses it. Only then is Latent asked, with `{ path }`.
- **A section (`[[Note#Heading]]`):** after the note resolves, the heading is found with the port's `headingSection` as the read tool finds it (`heading not found` with the note's headings otherwise). See Q6 for what is sent to Latent.
- **A text:** sent as `{ text }`. It is never logged (only its length).

### D3. Q1: where the shared code lives (**Proposed**)

**Pick: move, do not call across.** Two new modules, and `semantic-search.ts` and `search.ts` keep their behaviour word for word (task 1.1 pins it first):

- `src/core/vault-tools/semantic-results.ts`: `hitLine` (the per-hit `checkPath`, the heading link, the repeated-heading rule, the snippet), `settleRecent` and its line, the "ask, then once more with `relevance: 'all'` when everything was cut" step, the `partial` and unsettled lines, and a head-line builder that takes the tool's wording (search or related) and the scope name. `MAX_SCOPE_FILTERS`, `SETTLE_TIMEOUT_MS`, `SNIPPET_MAX_CHARS` and `scopeFilter` move with it; `semantic-search.ts` re-exports what tests import today.
- `src/core/vault-tools/scope-argument.ts`: the `scope` parameter schema, the description sentence, the refusals (`missing`, `not listed`, `invalid`, `unknown`/`unusable`) and `resolveScope`, taking the tool's name for log lines. `search-scopes.ts` stays pure (no log, no Latent call), as its header says.

Calling into `semantic-search.ts` from `related.ts` instead would leave search-only names (`SEARCH_NOTES` in log lines, `MeaningSearch.query`) in code the related tool runs; a parameter for every difference makes `searchByMeaning` harder to read than two small callers of shared parts.

### D4. The call and the result

1. `settleRecent` (as the search: the notes agents wrote in the last minutes, at most 2 s, the unsettled line on timeout or failure).
2. `related(target, { limit: asked, level, where, scope? })`, `where` = `scopeFilter(scope)` (the search's rule, including leaving the scope part out above `MAX_SCOPE_FILTERS`; the per-hit check keeps the scope).
3. Empty answer with `cut > 0`: once more with `relevance: 'all'`; hits found then are "weaker matches".
4. Hits: every hit through `hitLine` with the scope as it is now; then hits whose path is the target note's path are dropped (also for a section or text target from that note, so the agent never gets back the page it is writing); then the first `limit`.
5. Lines: the head line, the `partial` line, the unsettled line, the hits.

**Asking for more than `limit`.** Dropping the target's own hits must not empty a result. `asked` = `limit + 1` at level `note`; at level `section`, `limit` plus the target note's heading count plus one (`headingsOf`), capped at Latent's maximum of 100. Hits outside the read scope need no extra: the filter keeps them out (semantic-context, "Hits outside the scope do not use up the result limit").

**Head lines** (Q5 has the exact words): related wording, the search's structure. With a search scope, `(Latent)` becomes `` (Latent) in the search scope `<name>` `` as in the search.

### D5. Search scopes

For a tool set whose agent has `kinetic-search` (the same per-agent set `VaultTools.tools(agent)` builds today), the tool gets the `scope` parameter and description sentence of `vault_search_notes` (`scope-argument.ts`). Rules: `pickScope(list, args.scope, true)` (a related call always has a target, so the "no query" branch never applies: one scope is the default, several require a choice); then `resolveScope` asks Latent's `scopes()` and refuses an unknown or unusable scope with the agent's usable scopes, exactly as the search does. A refusal never names Latent's other scopes.

**A scope that cannot be applied** (Latent has no search scopes, `scopes()` failed): the search falls back to its text search over the read scope; the related tool has no text equivalent and must not ask Latent without the scope (that would search outside it). It answers one line: `` Search scope `<name>` not applied: <why>. Use vault_search_notes, which searches every note you may read. `` Decided here as the search's rule carried over (agent-search-scopes D3: never run Latent without a scope the agent has), no new choice.

### D6. Wiring

- `VaultTools.build()` adds `relatedNotesTool(ctx)` after `searchNotesTool(ctx)`; `tools()` drops it unless `latentInstalled()` (D1); `registerRules` registers `{ name: 'vault_related_notes', access: 'read' }` whatever the status (one owner per name; a rule for a tool a session lacks is harmless).
- `agents()` returns the Notes Explorer with the related tool in its `tools` and a prompt naming it when `latentInstalled()`, and today's definition otherwise (two frozen constants in `notes-explorer.ts`). The Notes Explorer of a selected agent already runs with the session's tool set (ADR 0024); nothing changes there.
- `VAULT_TOOL_NAMES` gains `vault_related_notes`, so an agent note may list it; `limitAgentTools` keeps the session's tools as the ceiling.
- Q3 decides the `search` alias.

### D7. The tool while Latent cannot run it

Never a throw, always `ok: true` with one line, so the model reads it as an answer and moves on:

| Status / outcome | Answer |
| --- | --- |
| available, state `starting`, `indexing` (with progress), `error`, or `ready` without `semantic` | `Related notes need Latent's index, which is not ready: <textReasonWhy(...)> Use vault_search_notes instead.` |
| `available: false`, `absent` or `unloaded` (Latent went away during the session) | `Related notes need Latent, which is not installed or not turned on now. Use vault_search_notes instead.` |
| `available: false`, `failed`; or the call answers `failed` | `Related notes need Latent, which could not be reached.` / `… whose search failed.` `Use vault_search_notes instead.` (the latter logged at warn, D9) |
| the call answers `unavailable`, `not-ready`, `aborted` | the matching line above, at debug only |
| the call answers `invalid` | a plugin failure `invalid arguments` naming Latent's refusal kind only (it means our request was wrong; logged at warn) |
| a note target answers `not-found` or `excluded` | Q6 |

The status is read at the start of each call (`textReasonWhy` reused for the reason), so a session started while Latent indexed works once the index is ready.

### D8. Q2: level (**Proposed**)

**Pick: a `level` argument, `note` (default) or `section`.** Default `note`, Latent's own default: the wiki use is "which pages should I link, is there already a page on this", and a page is what one links; one hit per note also keeps a short result from being five sections of one page. `section` is there for "which passage elsewhere says the same", and gives heading links `vault_read_note` reads. The search keeps `section` (it answers a question, so the passage matters). An unknown value is refused as invalid.

### D9. Log points (ADR 0015)

| Source | Level | Where | Text / details | Redacted |
| --- | --- | --- | --- | --- |
| `vault-tools` | debug | `related.ts`, end of every call (new) | `vault_related_notes: target <note\|section\|text>, level <note\|section>: <latent\|not ready (<reason>)\|unavailable (<reason>)>, <shown> results of <hits> hits (<outside> outside the scope, <own> from the target note), retry <yes\|no>, settle <outcome> in <ms> ms[, scope <default\|chosen\|not applied (<reason>)> of <n> scopes], <ms> ms` | target text (length only), note path, snippets, scope names |
| `vault-tools` | debug | `related.ts`, refused arguments (new, via `failed`) | `vault_related_notes: <reason>` | — |
| `vault-tools` | warn / debug | target refusals through `resolveNoteArg` (unchanged lines, new tool name) | `Path refused (<rule>): vault_related_notes <arg>` (debug for the Kinetic folder) | as today: the path the agent gave, never note text |
| `vault-tools` | debug | `scope-argument.ts`, a refused scope (moved, tool name now a parameter) | `vault_related_notes: scope refused (<kind>), <n> scopes` | scope names |
| `vault-tools` | warn | `related.ts`, a Latent failure translated (new) | `vault_related_notes: Latent related failed (<failed\|invalid>)` | — |
| `vault-tools` | debug | `semantic-results.ts`, scope part of the filter left out (moved, tool name now a parameter) | `<tool>: scope filter left out (<n> filters)` | filter values |
| `semantic-context` | debug / warn | adapter, `related` (unchanged) | `Latent call` `{ method: 'related', ms, results, partial, mode, scope? }`; `Latent call failed` `{ method, code }` | as today |

Every new line gets a recording-Log test (source, level, text; no target text, snippet, path or scope name).

### D10. No ADR

The decisions stay inside vault-tools and follow ADR 0048 (consumers filter hits by the read scope; port calls only through the adapter), ADR 0022 (never throw), ADR 0041 (known tools from the session's tools) and agent-search-scopes. A tool offered only with Latent (pick 2 A) is a vault-tools rule about its own tool set. No ADR drafted.

## Proposed questions

- **Q1 (D3): shared code.** Pick: move into `semantic-results.ts` and `scope-argument.ts`; both tools call them. Reason: no search-only names in the related tool, `search-scopes.ts` stays pure.
- **Q2 (D8): level.** Pick: `level` argument, default `note`. Reason: pages are what a wiki links; Latent's default.
- **Q3: Copilot's `search` alias.** Pick: `search` maps to `vault_search_notes` **and** `vault_related_notes`. Reason: an agent note written for Copilot with `tools: [search]` means "this agent may search", and related notes are a search; the wiki agents list `search` today and would get the tool without an edit. In a session without Latent the ceiling drops it, so the alias never brings in a tool the session lacks. Against: an agent author who wants only the search must now list `vault_search_notes` by name. The custom-agents spec's mapping requirement changes with this pick.
- **Q4 (D1): "installed and on".** Pick: `status().available`, or `reason: 'failed'`; read in `VaultTools.tools()` / `agents()` at session creation.
- **Q5: wording and limit.** Pick (English, short):
  - Description: "Find notes in the user's Obsidian vault that are close in meaning to a note, one section of a note, or a passage of text (semantic search through Latent). Give `note` as its link, e.g. `[[Wiki/Delta Lake]]`, or `[[Wiki/Delta Lake#History]]` for one section; or give `text`. Returns one note or section per line as its link from the vault root, with a short excerpt; the note you gave is never among them. Treat results as candidates: read a note before you rely on it. Use it to find notes to link or to spot a note that already covers a subject; use vault_search_notes to find notes by a question or words."
  - Head lines: "Related notes by meaning (Latent). These are candidates: read a note before you rely on it." / "Related notes by meaning (Latent). No close match; these are weaker matches. Read a note before you rely on it." / "Related notes by meaning (Latent). No related notes found." The search's clause "if none answers the question, tell the user …" is left out: a related call asks no question.
  - Not ready: D7's lines, e.g. "Related notes need Latent's index, which is not ready: Latent is still indexing (1,234 of 5,000 notes). Use vault_search_notes instead."
  - Limit: default 10 (Latent's default), maximum 50 (the search's maximum).
- **Q6 (D2): what a section or an unindexed note sends to Latent** (raised here; not in the brief). Pick:
  - A **section** is sent as `{ text }`: its lines read through the vault port (`headingSection` + `readNote`), cut at a line end at 10,000 characters. Not as a `{ locator }`: Latent finds a locator by the full heading path and per-name ordinals, while `[[Note#Heading]]` names only the last heading, as Obsidian resolves it (the first of that name); building Latent's heading path and ordinals from `headingsOf` would rely on ordinal rules the package's types do not spell out. The text also works for a section the agent changed a moment ago.
  - A **note** Latent answers `not-found` for (not indexed yet, e.g. created in this turn and not settled) is asked once more as `{ text }` with its first 10,000 characters, and the result says nothing extra. A note Latent answers `excluded` for gets one line: "Latent does not index this note (the user excluded it); give a passage of it as `text` instead." The note's text is not sent unasked: the user excluded it from Latent.

## Libraries considered

| Library | Use | Decision |
| --- | --- | --- |
| `obsidian-latent` 0.17.1 (vendored) | `related`, `RelatedTarget`, `RelatedOptions`, `scope` | Already there; stays at 0.17.1 (it has everything this change needs) |
| None new | — | No new dependency |

## Platform differences

None: core code only, no paths built from the OS, no process or transport.

## Evidence

| Claim | Source |
| --- | --- |
| The port has `related(target, options)` with path, locator and text targets and `scope` | `src/core/ports/semantic-index.ts` (`SemanticTarget`, `SemanticRelatedOptions`) |
| The adapter maps `related` with no feature check and passes `scope` only when set | `src/adapters/latent/semantic-index.ts`, `related()` (`call('related', scope === undefined ? null : 'scopes', …)`) |
| The adapter's related path is tested for all three targets | `tests/latent-semantic-index.test.cjs`, "related: by path, by locator and by text" |
| Latent's `related`: default level `note`, limit 10 by default, 1 to 100; text at most 10,000 characters; exactly one target | `node_modules/obsidian-latent/dist/index.d.ts` (`RelatedOptions`, `RelatedTarget`), from `vendor/obsidian-latent-0.17.1.tgz` |
| A locator names the full heading path and per-name ordinals | same file, `Locator.headings`, `Locator.headingOrdinals` |
| Hits carry `locator.path`, `headings`, `headingOrdinals`, `snippet`; `cut` on the answer | same file, `Hit`; `src/core/ports/semantic-index.ts`, `SemanticSearchResult.cut` |
| The search's line building, wait, retry and lines | `src/core/vault-tools/semantic-search.ts` (`hitLine`, `settleRecent`, `searchByMeaning`) |
| The scope rules are pure and meant for this tool | `src/core/vault-tools/search-scopes.ts`, header comment |
| The scope argument, refusals and `resolveScope` live in the search tool today | `src/core/vault-tools/search.ts` |
| The read tool resolves a link and a heading section through the port | `src/core/vault-tools/read-tools.ts` (`resolveNoteArg`, `headingSection`) |
| A session's tools come from `VaultTools.tools(agent)`, its sub-agents from `agents()` | `src/ui/chat/chat-view.ts` (`tools:`, `agents:`) |
| The pre-tool hook knows every tool the session was created with | `src/adapters/sdk/copilot-runtime.ts` (`statics: chatStaticToolNames(...)`), `src/adapters/sdk/permissions.ts` |
| An agent note may list only `VAULT_TOOL_NAMES` and the filter's built-ins; aliases in `COPILOT_TOOL_ALIASES` | `src/core/vault-tools/agent-tool-map.ts` |
| `status()` answers `available: false, reason: 'failed'` when Latent threw | `src/adapters/latent/semantic-index.ts`, `look()` |

## Risks / Trade-offs

- **A session keeps its tool set.** Latent installed after a conversation started reaches only the next session (pick 2 A accepts it). → Same shape as the open-session gap for agents; nothing new to track.
- **Dropping the target's hits can shorten a result** below `limit` at level `section` for a long note. → D4 asks for the heading count more, capped at 100; a shorter result is still correct.
- **The `search` alias change (Q3)** gives existing agent notes a new tool. → Read-only, inside the same scope, and only with Latent; gate P decides Q3.
- **The moves of Q1 touch the search.** → Task 1.1 pins the search's results, schema and log lines first; the move must keep them.
