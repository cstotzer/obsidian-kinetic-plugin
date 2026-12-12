# Proposal: agent-search-scopes

## Why

In the wiki setup (wiki requirement K-6, phase W2) one agent should search only the part of the vault it works on, for example only the wiki pages and not the raw sources, without the user narrowing every question. semantic-tools (`0.10.0`) already passes the selected agent's read folders to Latent as a filter plus a per-hit check (ADR 0048), and Latent's `search-scopes` (API 1.0.0, vendored as `obsidian-latent-0.17.1.tgz`) added named search scopes the user defines once in Latent's settings, a `scope` option on `search` and `related`, and `scopes()`. Nothing connects the two yet: an agent note cannot name a scope and `vault_search_notes` cannot pass one. This change adds the agent field, the tool argument, the rules for the default and for a choice, the refusals, and what happens when Latent cannot apply a scope.

## What Changes

- **Agent field `kinetic-search` (pick 1 A, Christoph 2026-12-12).** An agent note may list Latent search scope names, as a list or as one text, under the same list rules as `kinetic-read`. The names are scopes the user defined in Latent's settings; Kinetic never sees what a scope contains. A value of the wrong type makes the agent invalid with a reason that names the field (ADR 0046). An empty list means the same as no field (design.md Q3, accepted by Christoph on 2026-12-12 (gate P)). Names are checked against Latent when the agent searches, not when the note loads, because Latent may be absent then.
- **A `scope` argument on `vault_search_notes`** for the session of a selected agent with `kinetic-search`. Its description lists the agent's scope names. One listed scope is used when a call names none. With several listed, a call with a query and without `scope` is refused and told the list; a tag-only call never has to choose one. A scope the agent does not list, or one Latent does not have or cannot use, is refused with the agent's usable scopes. A refusal never names Latent's other scopes.
- **Scope AND read scope.** A scoped search by meaning passes the scope together with today's read-scope filter (allowed folders, Kinetic folder, the agent's `kinetic-read`, plus the folder and tag arguments), and every hit still passes the per-hit check (ADR 0048). A scope only narrows a search; it never widens the read scope.
- **Fallback (pick 2 A, Christoph 2026-12-12).** When the scoped search cannot run by meaning (Latent not installed, turned off, starting, indexing, in error, unable to search by meaning, too old to know scopes, or failing during the search) and when the call has no query (a tag search; design.md Q3, accepted by Christoph on 2026-12-12 (gate P)), today's text search runs inside the read scope, and the result's first line says the scope could not be applied and why.
- **Unchanged for everyone else (pick 3 A, Christoph 2026-12-12).** "Chat", agents without `kinetic-search`, and a note agent started by delegation from "Chat" keep `vault_search_notes` exactly as today, with no `scope` argument.
- **Port and adapter.** The `SemanticIndex` port gains a `scope` option on search and related options and a `scopes()` call that resolves an outcome and never throws; the Latent adapter maps `supports('scopes')`, the list and `invalid-argument`.
- Docs: `docs/architecture.md` (the scope rules module, the port call, the agent field's path to the tool).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `custom-agents`: the `kinetic-search` field in an agent note, its validity, and how a selected agent's scopes reach its session.
- `vault-tools`: the `scope` argument of `vault_search_notes`, the default and choice rules, the refusals, the "scope could not be applied" line, and the scope outcome in the search's log line.
- `semantic-context`: a scope passed to Latent with the read-scope filter, and Latent's scopes listed by name and usability.

Settings (`plugin-settings`): none added or changed, no migration, `SETTINGS_VERSION` unchanged. Log output (`diagnostics-logging`): the existing `vault-tools` search line gains the scope outcome and a debug line for a refused scope; `semantic-context` logs the new `scopes` call like every other call; the `chat-session` session line counts the selected agent's scopes (design.md, Log points). No new log source; no scope name, query or note text in any line.

## Out of scope

- A `scope` argument for agents without `kinetic-search` and for "Chat" (pick 3 B, not chosen).
- Kinetic's own folder or tag filters in the agent note instead of Latent's named scopes (pick 1 B, not chosen).
- `vault_related_notes` and `vault_read_section` with scopes: L2b `semantic-related-tools` (#85) takes the port's `scope` option when it lands.
- Several scopes in one call.
- Showing Latent's scopes in Kinetic's settings, in the Agents section or in the agent picker; checking an agent's scope names when the note loads.
- Telling the agent its scopes in its prompt (the tool description lists them).
- MCP, and any change to Latent.

## Known gaps

- **Fixes none.** No row in the search, Latent or custom-agents area is about search scopes.
- **Stays open, applies to the new field too:** the custom-agents / chat-session row "An open conversation keeps the agents it started with: an agent note edited, added or removed afterwards reaches only the next created or resumed session." A changed `kinetic-search` reaches the next created or resumed session, as the folders do.
- **Stays open:** the vault-tools row "`vault_search_notes` matches with Obsidian's simple search over note paths and text …" The fallback of a scoped search is that text search.
- No new row is found by the plan. APPLY and VERIFY list any find in `tasks.md`.

## Release

Release-worthy (`main.js` changes: a new agent field and tool argument): a feature, next minor, `0.12.0` as of now. Gate V cuts a BRAT beta from the branch; ARCHIVE bumps.
