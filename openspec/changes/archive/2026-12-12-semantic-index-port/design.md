# Design: semantic-index-port

## Context

Kinetic has no semantic search today. `docs/architecture.md` plans a `SemanticIndex` port with an `adapters/smart-connections` adapter (ADR 0005), never built. Since 2026-12-05 semantic search comes from the separate Latent plugin, which serves a versioned in-process API: `app.plugins.plugins.latent.api.v1`, reached with `getAPI(app, 1)` from the `obsidian-latent` package (Latent `docs/api.md` at `a30c27a`). The package also has a fake (`createFakeLatent`) and a conformance suite in `obsidian-latent/testing`.

Facts read for this design (Latent `a30c27a`, `packages/obsidian-latent/`):

- `getAPI(app, 1)` returns the API or `undefined` (not installed, disabled, loading, or no version 1); it never throws and reads `app.plugins.plugins.latent.api` only. `whenReady` uses `window.setTimeout`; `getAPI` and the fake use no `window`.
- `LATENT_API_READY_EVENT` is `latent:api-ready`, a workspace event Latent fires when its API is there, also after a reload.
- A kept API object rejects every call with `not-ready`, reason `unloaded`, once Latent is disabled or updated. Latent's guide: call `getAPI` when needed instead of keeping the object.
- `supports(feature)`: `search`, `related`, `read-section`, `events`, `link` in 1.0; `settle`, `scopes`, `links`, `find-note`, `outline`, `relevance` added later.
- Errors: a `LatentError` with `code` (`invalid-argument`, `not-found`, `excluded`, `not-ready` with `reason`, `aborted`, `backend-failed`, `internal`, open enum); recognise with `isLatentError`, never `instanceof`. Messages are fixed texts.
- The package is ES modules only, `private`, version `0.17.1`; `main`/`types` at the top level plus `exports` for `.` and `./testing`.

## Goals / Non-Goals

**Goals:** a core port shaped like `api.v1`; one adapter on Latent; absent or not-ready Latent is a normal outcome; nothing waits on Latent at load; a log line says whether Latent is there; tests against the package's fake.

**Non-Goals:** tools, settings, UI, filtering by scope (consumers do it), search scopes, `findNote`, MCP, Smart Connections (proposal, Out of scope).

## Accepted picks (from the runs file)

| # | Pick | Status |
|---|---|---|
| 1 | How Kinetic gets `obsidian-latent`: "A (recommended): small Latent change makes the package packable (build, exports), Kinetic commits the `.tgz` under `vendor/`." | **Accepted**: "**A**, Christoph 2026-12-11 (cmsg_01JFeYtwwdns7gBVg3jASaW5RvcrtfUUSXyrC9sB6ndNDZ). Delivered by Latent api-package (PR 31, `a30c27a`)" |

## Decisions

### D0. Placement (ADR 0011)

| Piece | Where |
|---|---|
| Port and its types | `src/core/ports/semantic-index.ts` (new) |
| Adapter | `src/adapters/latent/semantic-index.ts` (new folder; ADR 0048) |
| Wiring | `src/main.ts`: `plugin.semanticIndex` |
| Vendored package | `vendor/obsidian-latent-0.17.1.tgz`, `vendor/README.md`; `package.json` `"obsidian-latent": "file:vendor/obsidian-latent-0.17.1.tgz"` |
| Lint | `eslint.config.mjs`, cases in `tests/architecture-rules.test.cjs` |

`src/adapters/latent/` is a new folder under `src/adapters/`; the existing `src/adapters/**` block and the `folder-boundaries` rule cover it without a new block (it maps any `adapters/<system>`).

### D1. Q1 — the port's surface (**Accepted**, Christoph 2026-12-12)

Pick: the default from the brief, without a status subscription.

```ts
export interface SemanticIndex {
  /** Whether Latent is there now, and its status. Synchronous, never throws. */
  status(): SemanticStatus;
  search(query: string, options?: SemanticSearchOptions): Promise<SemanticOutcome<SemanticSearchResult>>;
  related(target: SemanticTarget, options?: SemanticRelatedOptions): Promise<SemanticOutcome<SemanticSearchResult>>;
  readSection(locator: SemanticLocator, options?: { maxChars?: number; signal?: AbortSignalLike }): Promise<SemanticOutcome<SemanticSection>>;
  links(path: string, options?: SemanticLinksOptions): Promise<SemanticOutcome<SemanticLinks>>;
  settle(paths: readonly string[], options?: { timeoutMs?: number; signal?: AbortSignalLike }): Promise<SemanticOutcome<SemanticSettle>>;
}
```

- The types are core's own copies of the `api.v1` shapes `semantic-tools` needs: `SemanticHit` (`locator`, `title`, `link`, `snippet`, `score`, `match?`), `SemanticLocator` (`path`, `headings?`, `headingOrdinals?`, `lines?`), `SemanticSearchResult` (`hits`, `partial`, `mode`, `cut?`), `SemanticSection` (`locator`, `link`, `text`, `stale`, `truncated?`), `SemanticLinks` (`outgoing`, `backlinks`, `unresolved`, `totals`, `partial`), `SemanticSettle` (`settled`, `pending`), and a `SemanticFilter` with the same kinds as Latent's `where` (`all`, `any`, `not`, `folder`, `tag`, `property`, `modified`). Enums stay open (`string & {}`), so a newer Latent value passes through, as Latent's "your side of the deal" asks.
- Options: search `limit`, `level`, `mode`, `where`, `relevance`, `signal`; related `limit`, `level`, `where`, `relevance`, `signal`; links `direction`, `limit`, `query`, `where`, `signal`. `where` is in because `semantic-tools` can narrow a search to the agent's readable folders before Latent ranks, so the limit is not spent on hits it would drop.
- `AbortSignalLike` is a small structural type in core (`aborted`, `addEventListener`), since core may not name DOM or Node types beyond what TypeScript's lib gives; the adapter passes the caller's signal through.
- Why these: `search`, `related` and `readSection` are what the K-5 wiki curator does; `links` answers "what is linked" next to "what is related" (Latent's guide says use both); `settle` lets an agent that just wrote a note find it. Left out: `scopes`/`scope` and `findNote` (`semantic-tools` adds them if its design needs them; the vault tools already find notes by name), `onIndexChange`/`onStatusChange` (no consumer; `status()` is cheap and current), and `outline` (an option `semantic-tools` can add to `readSection`).
- `status()` returns `{ available: false, reason }` or `{ available: true, apiVersion, state, semantic, partial, counts }`, `state` as Latent gives it (open enum; a consumer treats an unknown state as not ready).

### D2. Q2 — "not available" and errors in the results (**Accepted**, Christoph 2026-12-12)

Pick: every async call resolves a `SemanticOutcome<T>`, never rejects:

```ts
type SemanticOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: SemanticFailure; detail?: string };
type SemanticFailure =
  | 'unavailable'   // getAPI gave nothing, or the kept object was unloaded (not-ready/unloaded)
  | 'unsupported'   // supports(feature) is false for this call (settle, links on an older Latent)
  | 'not-ready'     // not-ready with any other reason; detail = Latent's reason (starting, loading, no-vectors, model-missing, …)
  | 'invalid'       // invalid-argument
  | 'not-found'
  | 'excluded'
  | 'aborted'
  | 'failed';       // backend-failed, internal, an unknown code, or anything thrown that is not a LatentError; detail = the code
```

- Why outcomes and not thrown core errors: every consumer is a plugin tool, and plugin tools return failure results and never throw (ADR 0022). An outcome the tool maps straight to its result keeps that rule easy; a `switch` on `reason` is exhaustive under `strict`.
- `excluded` stays apart from `not-found` because `semantic-tools` must not say which notes Latent excludes in a way that differs from a missing note; the tool decides the wording, the port only keeps the fact.
- `relevance` on a Latent without `supports('relevance')` is dropped, and the answer has no `match` and no `cut` (Latent's own rule for a caller that sends it anyway is to ignore it; dropping it keeps the call valid). `settle` and `links` without their feature give `unsupported`.
- `detail` never holds a query, note text, snippet or path: only Latent's code or reason.

### D3. Q3 — the adapter folder and the lint rule (**Accepted**, Christoph 2026-12-12)

Pick: `src/adapters/latent/` (named after the outside system, like `sdk`, `obsidian`, `node`, `electron`), and one rule: **only `src/adapters/latent/` imports `obsidian-latent` or `obsidian-latent/*`.** In `eslint.config.mjs`:

- `src/core/**`: add `obsidian-latent` to the restricted paths and `obsidian-latent/*` to the patterns (core's message: define a port).
- `src/ui/**`: the same ban (message: use the `SemanticIndex` port).
- `src/adapters/**` except `src/adapters/latent/**`: a new block with the same ban (message: only the Latent adapter, ADR 0048).
- `src/main.ts` stays unrestricted (it constructs the adapter; it needs no `obsidian-latent` import because the adapter takes the app structurally).

`tests/architecture-rules.test.cjs` gets cases: an import of `obsidian-latent` in core, UI and `adapters/obsidian` is an error; `import type` from `obsidian-latent/testing` in core is an error; the same import in `adapters/latent` passes.

The adapter takes the app as `AppLike` from the package plus the `plugins` field `getAPI` reads; it imports nothing from `obsidian`, so its tests need no Obsidian stub.

### D4. Q4 — loading the package in tests (**Accepted**, Christoph 2026-12-12)

Pick: tests load the real package, no stub. The adapter under test comes through `loadSource('adapters/latent/semantic-index.ts', {})`: `obsidian-latent` is not mocked, so `load-source.cjs` falls through to `require('obsidian-latent')`, which on Node 24 (`.nvmrc`) loads the ES module through `require(esm)` (Latent needs Node 20.19 or newer for this). Test files `require('obsidian-latent/testing')` for `createFakeLatent` the same way; the package's `exports` map serves `./testing` to `require`.

- The fake needs nothing from `window`, and neither does `getAPI`. The adapter never calls `whenReady` (it uses `window.setTimeout`, and waiting is not what the port needs: D5), so no test sets `globalThis.window`.
- The fake `app` is `{ plugins: { plugins: { latent: { api: fake.api } } }, workspace }`, with a small recording `workspace.on`/`offref`/`trigger` so a test can fire `latent:api-ready`. "Absent" is an app without `latent`; "unloaded" is `fake.control.unload()`; "not ready" is `createFakeLatent({ status: { state: 'starting' } })` or `failNext('not-ready', 'starting')`; "unsupported" is the fake's API with `supports` wrapped to say false for `settle`, `links` or `relevance`.
- The conformance suite (`runConformance`) does not run against the port: it checks an `api.v1`-shaped backend that throws `LatentError`s, while the port resolves outcomes with core types (D2). Wrapping the port back into `api.v1` only for the suite would test the wrapper. The adapter's own tests cover each mapping instead.
- TypeScript: `tsconfig.json` (`module: CommonJS`, default resolution) resolves `obsidian-latent` through the package's top-level `types`; the declarations use `AbortSignal`, which `@types/node` provides. esbuild bundles the ES module into the CommonJS `main.js`; the package is not added to `EXTERNALS` (`tests/build-externals.test.cjs` stays green; APPLY checks that the bundle contains no `obsidian-latent/testing` code).

### D5. Availability without waiting

- The adapter keeps no API object. Each call does `getAPI(app, 1)`; `undefined` → `unavailable`. A call that gets `not-ready`/`unloaded` (Latent disabled or updated between `getAPI` and the answer) → `unavailable` as well.
- `onload` constructs the adapter and does nothing else with it. `onLayoutReady` calls `adapter.check()`, which reads `getAPI` once and logs the result. `this.registerEvent(app.workspace.on('latent:api-ready', () => adapter.check()))` logs when Latent arrives later or reloads; the event name comes from the adapter (`LATENT_READY_EVENT`, re-exported from `LATENT_API_READY_EVENT`), so `main.ts` imports no `obsidian-latent`.
- The adapter logs availability when it changes (`unknown` → present, present → absent, …): `check()` and every call compare with the last logged state. `latent:api-ready` always logs `Latent found`, also when the last state was present, because the event means Latent reloaded. Latent going away fires no event, so it is logged at the next check or call. So a log has one "found" or "not there" line at start, one per announce, one when a call finds Latent gone, and no line per call for it. `check({ announced: true })` is what the event handler calls.
- Platform: no difference. Latent is an Obsidian plugin in the same process on Windows, macOS and Linux; the adapter spawns nothing and reads no file.

### D6. No filtering in the port (ADR 0048)

The port returns Latent's hits as Latent gives them. Latent already applies the user's own index rules, but not Kinetic's: the read scope ("Allowed folders" and the rules in `src/core/vault-tools/scope.ts`), the Kinetic folder (ADR 0042) and a selected agent's folders (ADR 0046). Filtering in the adapter would hide the scope from a consumer that needs a different one (a settings status line needs counts, not filtered hits). So the rule is on consumers: anything that shows hits, sections or links to an agent filters them by the session's scope first. ADR 0048 states it; `semantic-tools` implements it and adds the requirement to the `semantic-context` spec (this change has no consumer, so its spec has no requirement it could not test).

## Libraries considered

| Library | License | Use | Decision |
|---|---|---|---|
| `obsidian-latent` 0.17.1 (Latent's API package, our own) | MIT | Types, `getAPI`, `isLatentError`, `LATENT_API_READY_EVENT`; the fake for tests | **Use**, vendored as `vendor/obsidian-latent-0.17.1.tgz` (pick 1). npm publishing (B) and copied sources (C) were rejected by Christoph |
| `smart-connections` internals | — | — | Not used: ADR 0005 superseded |
| Latent's MCP endpoint | — | — | Not used: in process only (ADR 0048) |

No other new library.

## Log points

Source `semantic-context` (ADR 0015), through `logger.forSource('semantic-context')` passed to the adapter by `main.ts`. All in the adapter, where Latent's answers and errors are translated (architecture.md, Events and errors); `main.ts` only wires.

| Level | Text | Fields | When |
|---|---|---|---|
| debug | `Latent found` | `apiVersion`, `state`, `semantic` | availability changes to present (at layout ready or at a call), and on every `latent:api-ready` |
| debug | `Latent not there` | `reason`: `absent` (getAPI gave nothing) or `unloaded` (a call got not-ready/unloaded) | availability changes to absent, including the first check |
| debug | `Latent call` | `method`, `ms`, and per method `results` (hit count), `partial`, `mode`, `cut`; `readSection`: `length`, `truncated`; `links`: the three counts; `settle`: `paths` (count), `pending` (count) | every call that resolves `ok` |
| debug | `Latent call refused` | `method`, `reason` (`unsupported`, `not-ready`, `not-found`, `excluded`, `aborted`), `detail` (Latent's reason) | an outcome a consumer expects in normal use |
| warn | `Latent call failed` | `method`, `code` (Latent's code, or `thrown` with the error's `name` for a non-Latent error), `ms` | `invalid-argument`, `backend-failed`, `internal`, an unknown code, or a non-Latent throw |

Never logged: the query, a `related` text, note text, snippets, headings, links, paths (not even at debug: the counts are enough for a check), filter values, error messages of non-Latent errors. `invalid-argument` is a warning because the port's own arguments caused it (a bug to see); `not-found`/`excluded` come from what an agent asked for and are debug.

Each line gets a recording-Log test (source, level, text, fields, and that a query passed in appears in no line).

## Evidence

| Claim | Source |
|---|---|
| `getAPI` never throws, reads `app.plugins.plugins.latent.api`, needs `versions` to include 1 | Latent `a30c27a` `packages/obsidian-latent/src/access.ts` |
| `whenReady` uses `window.setTimeout`; `getAPI` and the fake use no `window` | same file; `git grep window` in `src/testing/fake.ts` finds nothing |
| A kept object rejects `not-ready`/`unloaded` after a reload; call `getAPI` each time | Latent `docs/api.md`, Reaching the API |
| Features and which came after 1.0 | Latent `docs/api.md`, Reaching the API and Additions after 1.0 |
| Error codes and `isLatentError` (no `instanceof`) | `src/errors.ts`; `docs/api.md`, Errors |
| ESM only; `require()` needs Node ≥ 20.19; declarations use `AbortSignal` | `docs/api.md`, Install; `package.json` (`"type": "module"`) |
| Install from a committed `.tgz` under `vendor/`, made by `npm run api:pack` | `docs/api.md`, Install; runs file pick 1 |
| Node 24 in CI and locally | `.nvmrc` |
| `load-source.cjs` requires unmocked bare imports from `node_modules` | `tests/helpers/load-source.cjs` |
| TypeScript resolves the top-level `types` under `module: CommonJS` | `tsconfig.json`; package `"types": "./dist/index.d.ts"` |
| Plugin tools return failures, never throw | ADR 0022; AGENTS.md, Tool permissions |
| `folder-boundaries` covers any `adapters/<system>` | `docs/architecture.md`, Dependency rules; `eslint.config.mjs` |
| ADR 0005 plans `adapters/smart-connections`; nothing of it is built | `docs/adr/0005-*.md`; `docs/architecture.md` Ports table; no such folder in `src/adapters/` |

## Risks / Trade-offs

- **A newer Latent changes `api.v1`.** Version 1 only grows; the port's open enums, ignored unknown fields and `supports()` checks follow Latent's "your side of the deal". A new package file is needed only to use something new.
- **The vendored file goes stale.** It holds types and three helpers, not Latent itself; Kinetic works with any Latent that serves `api.v1`. `vendor/README.md` says how to renew it.
- **ESM in a CommonJS test harness.** Relies on `require(esm)` (Node ≥ 20.19, Node 24 here); the same holds already for `node-diff3` (AGENTS.md).
- **No consumer yet.** The port's shape is a guess at what `semantic-tools` needs; that change may add to it (scopes, `findNote`, `outline`) without breaking this one.

## ADR

[ADR 0048](../../../docs/adr/0048-semantic-context-comes-from-latent-through-one-adapter.md) (**Accepted**, Christoph 2026-12-12): semantic context comes from the Latent plugin's `api.v1` through the `SemanticIndex` port and one adapter, in process only; hits come unfiltered and every consumer filters them by the session's scope; supersedes ADR 0005.
