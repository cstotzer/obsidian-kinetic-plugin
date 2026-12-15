---
applyTo: "src/adapters/latent/**,src/core/ports/semantic-index.ts,src/core/vault-tools/related.ts,src/core/vault-tools/search.ts,src/core/vault-tools/search-scopes.ts,src/core/vault-tools/semantic-results.ts,src/core/vault-tools/semantic-search.ts,src/core/vault-tools/service.ts,vendor/**"
paths:
  - "src/adapters/latent/**"
  - "src/core/ports/semantic-index.ts"
  - "src/core/vault-tools/related.ts"
  - "src/core/vault-tools/search.ts"
  - "src/core/vault-tools/search-scopes.ts"
  - "src/core/vault-tools/semantic-results.ts"
  - "src/core/vault-tools/semantic-search.ts"
  - "src/core/vault-tools/service.ts"
  - "vendor/**"
---

# Latent (semantic search)

- **Latent:** only `src/adapters/latent/` imports `obsidian-latent`; everything else uses the `SemanticIndex` port through `plugin.semanticIndex` and filters its hits by the session's scope before an agent sees them ([ADR 0048](../../docs/adr/0048-semantic-context-comes-from-latent-through-one-adapter.md)). The package is the committed `vendor/obsidian-latent-<version>.tgz`, renewed per `vendor/README.md`. The adapter calls `getAPI` per use and never `whenReady`. The search tool (`core/vault-tools/semantic-search.ts`) checks every hit with `checkPath` and builds its link with `noteLink`, never from Latent's `link`. `vault_related_notes` checks every hit with `checkPath` like the search, and is offered only while Latent is installed (`VaultTools.latentInstalled()`). Scopes reach Latent only through the port's `scope` and `scopes()`; the rules live in `search-scopes.ts`. After a Latent update: `docs/cli-sdk-update-checklist.md`.
