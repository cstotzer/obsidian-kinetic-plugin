# 0048. Semantic context comes from Latent through one adapter

- Status: Proposed
- Date: 2026-12-12
- Capabilities: semantic-context, vault-tools, tool-permissions, diagnostics-logging
- Supersedes: [0005](0005-smart-connections-in-process-adapter.md)

## Context

ADR 0005 planned semantic search on Smart Connections' Smart Environment, called in process through one adapter. Smart Connections has no documented API and changes often; nothing of that plan was built. On 2026-12-05 the maintainer decided that semantic search lives in a separate plugin, Latent, which owns the embedding model and the index and serves a stable, versioned in-process API (`api.v1`, contract `1.0.0`, "version 1 only grows"), with a types package (`obsidian-latent`), a fake and a conformance suite. Latent also has an MCP endpoint for clients outside Obsidian. Kinetic's first need is the wiki setup (search by meaning for the curator agent), through tools that `semantic-tools` adds.

## Decision

- Semantic context reaches Kinetic only from Latent's `api.v1`, **in process**, through the core port `SemanticIndex` (`src/core/ports/semantic-index.ts`) and **one adapter** (`src/adapters/latent/`). Only that adapter imports `obsidian-latent`; lint enforces it. Kinetic never uses Latent's MCP endpoint, and no other plugin's internals.
- The adapter asks `getAPI(app, 1)` on every use and keeps no API object; it checks `supports()` before a feature added after 1.0; it never waits for Latent while Kinetic loads.
- Every port call resolves an outcome: Latent missing, unloaded, not ready, an unsupported feature or a Latent error is a value a consumer maps to its own result (ADR 0022: plugin tools never throw), never an exception.
- The port returns Latent's hits **unfiltered** by Kinetic's rules. Latent applies only the user's index rules. **Every consumer that passes hits, sections or links to an agent filters them first** by the session's read scope, the Kinetic folder (ADR 0042) and a selected agent's folders (ADR 0046), exactly as the vault tools filter their own results.
- The package comes in as a committed packed file under `vendor/` (Latent's install guide; the maintainer's pick over npm publishing and over copied sources), renewed only to use something newer.

## Alternatives considered

- Smart Connections in process (ADR 0005) — no documented API; superseded.
- Latent's MCP endpoint — a second path to the same index, a token to manage, and a server Kinetic would have to reach over HTTP from the CLI; in process is direct and needs no credentials.
- Filtering in the adapter — hides the scope from consumers that need another one (counts in a status line, a different agent's folders) and spreads scope logic outside `vault-tools`.
- Throwing core errors from the port — every consumer is a plugin tool that must turn errors into failure results anyway.

## Consequences

- Kinetic works without Latent; semantic features appear when Latent is installed and ready, and come back after Latent reloads, without restarting Kinetic.
- A Latent update cannot break Kinetic's build or start: the contract only grows, the port's enums are open, unknown fields are ignored.
- Consumers carry the duty to filter; `semantic-tools` adds that requirement to the `semantic-context` spec with its first tool.
- A Smart Connections bridge, if ever wanted, belongs inside Latent as a backend, not in Kinetic.
- New port calls (search scopes, `findNote`, outlines) are added when a consumer needs them, each behind `supports()`.
