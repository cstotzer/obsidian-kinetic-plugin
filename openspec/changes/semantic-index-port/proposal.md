# Proposal: semantic-index-port

## Why

The wiki setup (wiki requirement K-5, phase W2) needs search by meaning: an agent that curates a wiki has to find the pages that are about a topic, not only those that contain its words. Kinetic's plan used to get that from Smart Connections' internals (ADR 0005), which have no documented API and change often. On 2026-12-05 the maintainer decided instead that semantic search lives in a separate plugin, Latent, which owns the embedding model and the index and offers a stable, versioned API (`api.v1`, contract `1.0.0`) with a types package, a fake and a conformance suite.

This change lays the ground for that: a core port for the semantic index and a Latent adapter that reaches Latent in process. It has no visible effect. The next change, `semantic-tools` (kinetic-changes #32), is the first consumer: it gives the agent tools that use the index when Latent is ready, and only adds tools on top of this port.

## What Changes

- **`obsidian-latent` as a production dependency**, installed from a committed packed file `vendor/obsidian-latent-0.17.1.tgz` made from Latent `main` at `a30c27a` (Latent's `npm run api:pack`), as Latent's own install guide says. A short `vendor/README.md` says where the file came from and how to renew it.
- **A `SemanticIndex` port in core** with core's own plain types (ADR 0011: core imports nothing from `obsidian-latent`): availability and status, search, related notes, reading a section, a note's links, and waiting for notes the agent wrote ("settle"). Every call returns an outcome; "Latent is not there", "not ready" and Latent's error codes are outcomes, never a throw.
- **A Latent adapter** that implements the port on `api.v1`: it asks `getAPI(app, 1)` on every use instead of keeping the object, checks `supports()` before calls added after 1.0, and maps Latent's errors to the port's outcomes. Nothing waits on Latent while the plugin loads.
- **Wiring:** the plugin builds the adapter at load, checks once when the workspace layout is ready and again when Latent announces its API (`latent:api-ready`), and logs whether Latent is there. No caller uses the port yet.
- **Lint:** only the Latent adapter may import `obsidian-latent`.
- **ADR 0048 (Proposed):** semantic context comes from Latent through this port and one adapter, in process only; it supersedes ADR 0005 (Smart Connections). The port returns Latent's hits unfiltered, and every consumer filters them by the read scope and the Kinetic folder before an agent sees them.
- Docs: `docs/architecture.md` (ports table, modules per capability, target diagram), AGENTS.md (pitfall: the vendored package and its renewal; only the adapter imports it), and the Smart Connections constraint in `openspec/config.yaml`.

No setting, no migration, no UI, no tool.

## Capabilities

### New Capabilities

- `semantic-context`: the plugin reaches Latent's semantic index when Latent is installed and ready, works unchanged without it, and logs which it is. (The name is already in `openspec/config.yaml`; this change writes its first spec.)

### Modified Capabilities

None.

Settings (`plugin-settings`): none added or changed. Log output (`diagnostics-logging`): new lines from source `semantic-context` (Latent found or not there, one debug line per call, a warning for a failed call; design.md, Log points). No new log source beyond `semantic-context`.

## Out of scope

- Semantic tools for the agent and any change to `vault_search_notes` (`semantic-tools`, #32).
- Settings and status UI for Latent (installed, indexing, ready).
- Filtering hits by the read scope, the agent's folders and the Kinetic folder: the port returns Latent's hits as they are; each consumer filters (ADR 0048).
- Latent's search scopes (`scopes()`, the `scope` option) and `findNote`; `semantic-tools` adds them to the port if it needs them (design.md D1).
- `setExclusions` (Latent has no such call; its design is undecided).
- MCP: Kinetic never reaches Latent through its MCP endpoint.
- A Smart Connections backend (ADR 0005 is superseded; a Smart Connections bridge, if ever, belongs inside Latent).
- Status change subscriptions (no consumer needs one yet).

## Known gaps

None fixed, partly fixed or found. This change adds no known-gap row; APPLY and VERIFY list any find in `tasks.md`.

## Release

Release-worthy (a new production dependency, and `main.js` changes): a feature, so the next minor. `0.8.0` was the next minor when the change was briefed, but the open draft PR 24 (`agent-folders-hint`) already bumps to `0.8.0`; ARCHIVE takes whatever minor follows `main` then (likely `0.9.0`).
