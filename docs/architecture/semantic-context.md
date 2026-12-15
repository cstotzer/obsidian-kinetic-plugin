# Semantic context

Search by meaning and related notes, through the Latent plugin. What it does: [spec](../../openspec/specs/semantic-context/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Source files

### `src/core/ports/semantic-index.ts`, `src/adapters/latent/semantic-index.ts`

- semantic-context ([ADR 0048](../adr/0048-semantic-context-comes-from-latent-through-one-adapter.md)):
  - the `SemanticIndex` port (`status`, `search`, `related`, `readSection`, `links`, `settle`, `scopes`; `search` and `related` take an optional `scope`, which only narrows and needs `supports('scopes')`), core's copies of Latent's `api.v1` shapes
  - every call resolves a `SemanticOutcome` and never rejects.
- `LatentSemanticIndex` is the only code that imports `obsidian-latent` (the packed file in `vendor/`): it calls `getAPI(app, 1)` on every use, checks `supports()` for features added after 1.0, never waits for Latent, and logs under `semantic-context` whether Latent is there and each call with counts only.
- `plugin.semanticIndex` in `main.ts` checks once the layout is ready and on `latent:api-ready`.
- Hits come unfiltered: every consumer that shows them to an agent filters them first by the session's read scope, the Kinetic folder and the selected agent's folders ([ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)).
- Consumers: `vault_search_notes` (`core/vault-tools/semantic-search.ts`) and `vault_related_notes` (`core/vault-tools/related.ts`); the "Vault tools" settings section shows `status()`.
