# Design: agent-search-scopes

## Context

See proposal.md, Why. Today:

- **Agent note fields.** `parseAgentNote` (`src/core/custom-agents/agent-note.ts`) reads `kinetic-read`, `kinetic-write` and `kinetic-skills` with `nameListField` (`src/core/kinetic-folder/note-fields.ts`: a list of names, or one text as one name; `[]` for an empty list; `'wrong'` for any other value). The first wrong one becomes `badKineticField`, which `evaluateAgentNote` (`validity.ts`) turns into the invalid reason `bad-kinetic-field`; its text comes from `settings.ts` and its log details from `registry.ts` (`reasonDetails`). The flat fallback returns null for any `kinetic-` key (agent-scopes D2), so a `kinetic-search` line in a broken frontmatter already makes the note unreadable. `KNOWN_FIELDS` lists the Kinetic fields so they give no "field ignored" warning. ADR 0046 already reserves `kinetic-search`.
- **Path to the tools.** A valid agent's `folders` and `skills` travel through `AgentSnapshot.valid` → `PickableAgent` (`selection.ts`) → `ChatSessionManager.resolveAgent` (`session-manager.ts`, `result.folders = { name, ...folders }`) → `options.tools(agent.folders)` → `VaultTools.tools(agent?: AgentFolderEntries)` (`src/core/vault-tools/service.ts`), which builds an own tool set (with `ctx.agent`) only when the agent narrows read or write folders; otherwise the shared set. The Notes Explorer of a session uses the session's tools (ADR 0024). A note agent started by delegation from "Chat" runs in Chat's session, with Chat's tools.
- **The search tool.** `searchNotes` (`src/core/vault-tools/search.ts`) checks the arguments, the folder and the read scope, then `chooseSearch` (`semantic-search.ts`) picks Latent or the text search; `searchByMeaning` builds `where` from the read scope, the folder and the tag (`searchFilter`), searches, retries once without the cutoff, and keeps only hits that pass `checkPath`. A failed Latent search falls back to the text search with `textReasonLine('latent failed')`. The handler ignores unknown arguments (`argsObject`); the schema says `additionalProperties: false`. A query-less call (tag only) never reaches Latent.
- **The port and the adapter.** `SemanticIndex` (`src/core/ports/semantic-index.ts`) has no `scope` option and no `scopes()`. `LatentSemanticIndex` (`src/adapters/latent/semantic-index.ts`) asks `getAPI` on each call, checks `supports(feature)` for `links` and `settle`, maps Latent's `invalid-argument` to `invalid` (logged at warn) and logs each call at debug with counts.
- **Latent 0.17.1** (vendored, `node_modules/obsidian-latent/dist/index.d.ts`): `supports('scopes')`; `scopes(): Promise<readonly SearchScope[]>` with `{ name, usable }`, in the settings' order, no change event ("ask again when you need the list"); `scope?: string` on `SearchOptions` and `RelatedOptions`, matched ignoring case and surrounding spaces, rejected with `invalid-argument` when unknown, unusable or not a non-empty string; a scope "only narrows … it is not access control". `search` takes a query of 1 to 1,000 characters.

## Goals / Non-Goals

**Goals:** an agent note names its scopes; its session's search tool offers exactly those; the rules (default, choice, refusals, fallback) live in one pure core module that L2b `semantic-related-tools` (#85) can reuse; Chat and agents without scopes keep today's tool byte for byte; nothing in the log names a scope.

**Non-Goals:** checking scope names at load time; showing scopes anywhere in Kinetic's UI; several scopes per call; scopes on `related` callers (the port option is added, unused); a change to Latent or to the vendored version.

## Accepted picks (from the runs file, `runs/agent-search-scopes.md`)

- **Pick 1 A** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW5HrSAuZ5ps9vrrGadiTJZfY): "names of scopes the user defines once in Latent's settings."
- **Pick 2 A** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW53i5ok5pJepLcVhYyGS7WV9): "today's text search inside the read scope, and the result says the scope could not be applied and why (a scope only narrows, never grants access)."
- **Pick 3 A** (Christoph, 2026-12-12, cmsg_01JFeYtwwdns7gBVg3jASaW52wrxecwVWZkGDzm8zxbvsJ): "the tool as today, no `scope` argument."

Decided without Christoph (runs file, from the issue): one listed scope is the default; several listed and none named is refused with the list; an unlisted, unknown or unusable scope is refused with the agent's list, never naming Latent's other scopes; the effective search is always `scope` AND the read-scope `where`, with the per-hit check kept; scope names are checked at call time; a wrong-typed field makes the agent invalid (ADR 0046).

## Decisions

### D0. Placement (ADR 0011)

- `src/core/custom-agents/agent-note.ts`: `kinetic-search` in `KNOWN_FIELDS`, `KineticField`, the parsed `search` list (D1). `validity.ts`, `registry.ts` (snapshot entry), `selection.ts` (`PickableAgent.search`), `settings.ts` (reason text): carry it.
- `src/core/chat-session/session-manager.ts`: `AgentAtOpen.folders` gets the agent's `search`; the session line counts it.
- `src/core/vault-tools/scope.ts`: `AgentFolderEntries` gains `search?: readonly string[] | null` (Q1).
- New `src/core/vault-tools/search-scopes.ts`: the rules (Q1, D2, D3), pure.
- `src/core/vault-tools/search.ts`: the `scope` parameter for a scoped tool set, the flow (D3), the lines (Q4). `semantic-search.ts`: `MeaningSearch.scope`, passed as the `scope` option; the head lines name it. `service.ts`: an own tool set also for an agent with scopes.
- `src/core/ports/semantic-index.ts`: `scope` on `SemanticSearchOptions` (so on `SemanticRelatedOptions`), `SemanticScope`, `scopes()`. `src/adapters/latent/semantic-index.ts`: maps them (D4).
- No new folder, port file or ESLint block. `docs/architecture.md` is updated (task 4.1).

### D1. The field

`kinetic-search` is read with `nameListField`, so it takes the same values as `kinetic-read` (a list of texts or one text, never split at commas). `'wrong'` makes it `badKineticField` (checked after `kinetic-skills`), so the note is invalid with the reason text "`kinetic-search` is not a list of search scope names" (`settings.ts`) and the existing warn line `Agent note is invalid` with `{ reason: 'bad-kinetic-field', field: 'kinetic-search' }`. The parsed value is `search: string[] | null`: trimmed, blanks dropped, deduplicated ignoring case (first spelling kept, because Latent matches ignoring case), and `null` when absent **or empty** (Q3). The list is never passed to Copilot (ADR 0046 rule 1).

An agent with `kinetic-search` but no search tool in its mapped tool list gets no search tool, so the field has no effect; no warning (the Agents section shows the tools already).

### D2. Q1: where the rules live and how the agent's list reaches the tool (accepted by Christoph on 2026-12-12 (gate P))

- **Rules:** a new pure module `src/core/vault-tools/search-scopes.ts` beside `semantic-search.ts`, not inside it. It holds no Latent call and no log; it answers from its inputs:

```ts
export type ScopeNotApplied = 'not installed' | 'unreachable' | 'no scopes' | 'scopes failed' | 'no query' | TextReason;
/** Step 1: the agent's list and the argument. A call without a query is never `missing`. */
export function pickScope(list: readonly string[], arg: unknown, hasQuery: boolean):
  | { ok: true; name: string; how: 'default' | 'chosen' }
  | { ok: true; name: null; how: 'none' } // no query and no scope named
  | { ok: false; refusal: 'missing' | 'not listed' | 'invalid' };
/** Step 2: Latent's scopes against the agent's list. */
export function checkScope(name: string, list: readonly string[], latent: readonly SemanticScope[]):
  | { ok: true }
  | { ok: false; refusal: 'unknown' | 'unusable'; usable: string[] };
```

  `semantic-search.ts` already has a clear job (the meaning search and its filter); the scope rules are the same for the future `vault_related_notes` (#85), which can import them without the text-search fallback.
- **The agent's list:** on `AgentFolderEntries` (`VaultToolContext.agent`), not on `ScopeContext`. `ScopeContext` is the read scope that `checkPath` decides; a search scope is not access (Latent says so), so it must not be mixed into the type every scope check reads. `AgentFolderEntries` already is "what the selected agent's note says" and already reaches the tool set; the field name `search` follows the note field. `VaultTools.tools(agent)` builds an own set when the agent narrows folders **or** has `search`; the tool's schema is built once per set from the list.

Alternatives: inside `semantic-search.ts` (one file fewer, but mixes rules that do not depend on Latent's status with the meaning search); the list on `SessionOptions` (the tools are built before the session options and do not see them).

### D3. The flow in `searchNotes`

After today's argument, folder and read-scope checks, for a tool set whose agent has `search`:

1. `pickScope(list, args.scope, hasQuery)`: a non-string `scope` is "Invalid arguments: scope must be a text."; a given name is matched trimmed and ignoring case against the list and becomes the list's spelling (`chosen`); a name not in the list is refused (`not listed`). With a query, no name with one entry is that entry (`default`) and no name with several is refused (`missing`). Without a query, no name is no scope (`none`), however many the agent has: the call cannot run in a scope, so it never has to choose one. Refusals happen before Latent is asked, so they hold with Latent absent (spec "Several scopes and Latent not installed").
2. Query empty (a tag search): not applied, `no query` (Q3); the text search runs, and its line names the scope only when the call named one.
3. `ctx.semantic()` null, or `status().available` false: not applied, `not installed` (`absent`, `unloaded`, no index) or `unreachable` (`failed`).
4. Latent available: `index.scopes()`. `unsupported` → not applied, `no scopes`; any other failure → not applied, `scopes failed`. A list → `checkScope`: a name Latent does not list is refused `unknown`, one it lists as not usable is refused `unusable`; both refusals list `usable`, the agent's names that Latent lists as usable, in the agent's order (never another Latent scope).
5. `chooseSearch` as today. `text` → not applied with its `TextReason` (and progress). `latent` → `searchByMeaning` with `scope`; a fallback (any failure, including `invalid` when the scope became unusable between step 4 and the search) → not applied, `latent failed`.

A tool set without `search` skips all of this and ignores a `scope` argument, as today's handler ignores unknown arguments (pick 3 A).

### D4. Q2: when `scopes()` is called (accepted by Christoph on 2026-12-12 (gate P))

Once per scoped call, in step 4, whenever Latent is available (also while it starts or indexes, so a typo is refused the same way in every state), and never cached. Latent has no change event and says to ask again when the list is needed; the user can rename a scope in Latent's settings at any moment; the call is in-process and reads settings, so its cost is small next to a search. A call that is refused in step 1 or that has no query never asks.

Port: `scopes(): Promise<SemanticOutcome<SemanticScope[]>>`, `SemanticScope = { name: string; usable: boolean }`. Adapter: `call('scopes', 'scopes', …)` (refused `unsupported` without `supports('scopes')`), log fields `{ scopes, usable }`. `search` and `related` pass `scope` only when it is set; when it is set and `supports('scopes')` is false they answer `unsupported` without calling Latent (the tool never gets there, because step 4 answers `no scopes` first). Their log fields gain `scope: true` when a scope was passed.

Alternatives: once per session with a refresh on `invalid` (stale after a settings change, and `invalid` does not say which argument was wrong); only Latent's `invalid-argument` on the search, without `scopes()` (cannot tell unknown from unusable, cannot list the usable ones, and refuses only while Latent is ready).

### D5. Q3: the empty list and the tag-only call (accepted by Christoph on 2026-12-12 (gate P))

- **Empty list = no field.** `kinetic-search: []` gives the agent no scopes and today's tool, like an empty `kinetic-read` gives no narrowing (custom-agents, "No field or an empty list"). Refusing every search for an empty list would make a typo-free but empty field silently break the agent.
- **Tag only = not applied.** Latent's `search` needs a query of at least one character, so a tag-only call cannot run in a scope. It runs today's tag search inside the read scope with the "not applied" line, reason `no query`. It is never refused for naming no scope, also with several (gate P finding F1); a scope it does name must still be a text on the agent's list, and is not checked against Latent (D4). Alternatives: refuse it (the agent would lose tag search entirely); send the tag as the query in keyword mode (searches the tag as words, not the tag, and differs from the tag search agents know).

### D6. Q4: the wording (accepted by Christoph on 2026-12-12 (gate P))

Refusals use `refused(reason, clause)` (`results.ts`), so they read "Not a user decision: the plugin refused this call because …". Names in backticks, joined by ", ".

| Case | `reason` | Clause for the model |
| --- | --- | --- |
| `missing` | `scope missing` | `this agent has several search scopes and the call named none; call again with \`scope\` set to one of: \`wiki pages\`, \`wiki sources\`` |
| `not listed` | `scope not listed` | `` `drafts` is not one of this agent's search scopes; use one of: `wiki pages`, `wiki sources` `` |
| `unknown` / `unusable`, some usable | `scope unusable` | `` Latent has no usable search scope `wiki drafts`; tell the user to check it in Latent's settings. This agent's usable scopes: `wiki pages` `` |
| `unknown` / `unusable`, none usable | `scope unusable` | `` Latent has no usable search scope `wiki pages`, and this agent has no other; tell the user to check its search scopes in Latent's settings `` |

The "not applied" line is the result's first line and replaces today's `textReasonLine`:

`Search scope \`wiki pages\` not applied: <why> <kind> over every note you may read, not only the scope.`

A call without a query that named no scope has a line that names none: `Search scopes not applied: a search in a scope needs a query. Tag search over every note you may read.`

`<kind>` is `Text search (all words must appear)` or, without a query, `Tag search`. `<why>` reuses `textReasonLine`'s texts for the `TextReason`s ("Latent is still indexing (1,234 of 5,000 notes).", "Latent is still starting.", "Latent reports an error.", "Latent cannot search by meaning right now.", "Latent's search failed.", "Latent could not be reached.") and adds: `not installed` "Latent is not installed or not turned on.", `no scopes` "this version of Latent has no search scopes.", `scopes failed` "Latent could not list its search scopes.", `no query` "a search in a scope needs a query."

A search by meaning in a scope names it in its head line: `Search by meaning (Latent) in the search scope \`wiki pages\`. These are candidates: …` (and the same insert in the weaker-matches and no-notes lines).

The tool's `scope` parameter: `{ type: 'string', enum: [<list>], description }` with the description "The search scope to search in." plus "Default: \`wiki pages\`." (one) or "Required: one of \`wiki pages\`, \`wiki sources\`." (several). The tool description gains one sentence: "This agent searches inside its search scopes; a scope only narrows the notes you may read." No `required` in the schema: a schema rejection by the CLI would not list the scopes, the plugin's refusal does.

### D7. Logging (ADR 0015)

No new source. Counts and outcomes only; never a scope name, the query, an excerpt or a path above debug (and no scope name at any level).

| Source | Level | Where | Text / details | Redacted |
| --- | --- | --- | --- | --- |
| `vault-tools` | debug | `search.ts`, end of a scoped search (changed line) | today's line plus `, scope <default\|chosen\|not applied (<reason>)> of <n> scopes` before the duration (a tag-only call: `not applied (no query)`, with or without a scope named) | scope names, query |
| `vault-tools` | debug | `search.ts`, a refused scope (new) | `vault_search_notes: scope refused (<missing\|not listed\|invalid\|unknown\|unusable>), <n> scopes` | scope names |
| `vault-tools` | warn | `semantic-search.ts`, failed Latent search (unchanged) | `vault_search_notes: Latent search failed (<reason>), text search ran` | — |
| `semantic-context` | debug | adapter, `scopes()` (new) | `Latent call` `{ method: 'scopes', ms, scopes, usable }`; `Latent call refused` `{ method: 'scopes', reason: 'unsupported' }` | scope names |
| `semantic-context` | debug | adapter, `search`/`related` with a scope (changed fields) | `Latent call` `{ method, ms, results, partial, mode, scope: true }` | scope name |
| `semantic-context` | warn | adapter, failure (unchanged) | `Latent call failed` `{ method, code }` | — |
| `chat-session` | info | `session-manager.ts`, session created / resumed (changed details) | `agentSearchScopes: <n>` when the selected agent has scopes | scope names |
| `custom-agents` | warn | `registry.ts`, invalid note (unchanged line, new field value) | `Agent note is invalid` `{ path, reason: 'bad-kinetic-field', field: 'kinetic-search' }` | — |

Each new or changed line gets a recording-Log test (source, level, text, no scope name).

### D8. No ADR (accepted by Christoph on 2026-12-12 (gate P))

ADR 0046 already names `kinetic-search` as a Kinetic field under its rules (wrong type invalid, never passed to Copilot, combined with the read folders), and ADR 0048 already says new port calls such as search scopes are added "when a consumer needs them, each behind `supports()`" and that every hit is filtered by the read scope. Nothing here contradicts or extends them across another capability. If gate P wants the rule "a scope only narrows; a scope that cannot be applied falls back inside the read scope" bound for #85 and later tools, it can become ADR 0050. #85 `semantic-related-tools`, the second consumer of the rules, may raise it.

### Libraries considered

| Library | Use | Decision |
| --- | --- | --- |
| `obsidian-latent` 0.17.1 (vendored) | `scopes()`, `scope`, `supports('scopes')` | Already there; stays at 0.17.1 (it has everything this change needs) |
| None new | — | No new dependency |

### Platform differences

None: no file paths, processes or transports are touched.

### Evidence

| Claim | Source |
| --- | --- |
| Latent lists scopes with `name` and `usable`, in settings order, no change event | `node_modules/obsidian-latent/dist/index.d.ts` (`scopes()`, `SearchScope`), from `vendor/obsidian-latent-0.17.1.tgz` |
| `scope` on `search` and `related`, matched ignoring case and spaces, `invalid-argument` for unknown or unusable; only narrows | same file, `SearchOptions.scope`, `RelatedOptions.scope` |
| `search` needs a query of 1 to 1,000 characters | same file, `search` `@param query` |
| Feature name `scopes` | same file, `Feature` |
| `kinetic-search` reserved, wrong type invalid | ADR 0046, rule 1 and Consequences |
| Port calls behind `supports()`, consumers filter hits | ADR 0048, Consequences |
| A per-agent tool set is built only for folders today | `src/core/vault-tools/service.ts`, `tools()` |
| The handler ignores unknown arguments | `src/core/vault-tools/context.ts`, `argsObject`; `search.ts` reads only named keys |
| A tag-only call never reaches Latent | `src/core/vault-tools/semantic-search.ts`, `chooseSearch` (`query === ''`) |
| The flat fallback refuses any `kinetic-` key | `src/core/custom-agents/agent-note.ts`, `flatLines` |

## Risks / Trade-offs

- **The fallback searches more than the scope** (pick 2 A, accepted): with Latent absent or not ready, a scoped agent searches its whole read scope. The first line tells it so; `kinetic-read` is the tool for a hard limit.
- **One extra Latent call per scoped search** (Q2): in-process and small; measured in the debug line's duration.
- **A Latent that changes `SearchScope`** (a renamed field) would make every name unknown and refuse every scoped search. `tests/latent-semantic-index.test.cjs` pins the mapping; AGENTS.md's Latent line already asks for a re-run after a Latent update.
- **The model may ignore the enum or the description** and send another name: the refusal lists the agent's scopes, so the next call can correct itself.
- **An open session keeps its scopes** until it is created or resumed again (known gap, stays open), as with folders.
