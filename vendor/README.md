# Vendored packages

## obsidian-latent-0.17.1.tgz

The API package of the [Latent](https://github.com/cstotzer/obsidian-latent-plugin) plugin (MIT): the `api.v1` types, `getAPI`, `isLatentError`, `LATENT_API_READY_EVENT` and, under `obsidian-latent/testing`, a fake for tests. It holds no part of Latent itself. Only `src/adapters/latent/` imports it ([ADR 0048](../docs/adr/0048-semantic-context-comes-from-latent-through-one-adapter.md)).

Made from Latent `main` at `a30c27a` with `npm run api:pack`. `package.json` installs it with `file:vendor/obsidian-latent-0.17.1.tgz`.

## Renewing it

Renew it only to use something newer (`api.v1` only grows, so an older file keeps working).

1. In a new, empty temporary folder outside this repository: `git clone https://github.com/cstotzer/obsidian-latent-plugin`, `git checkout <commit>`, `npm ci`, `npm run api:pack`.
2. Copy `packages/obsidian-latent/packed/obsidian-latent-<version>.tgz` here.
3. `npm install ./vendor/obsidian-latent-<version>.tgz`, delete the old file, and update this note with the new commit and version.
4. Run `npm test`, `npm run typecheck` and `npm run build:release`.
