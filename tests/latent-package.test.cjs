// semantic-context: the vendored `obsidian-latent` package (vendor/) loads in
// Node, offers what the Latent adapter uses, and its fake answers through
// getAPI without a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const { getAPI, isLatentError, LATENT_API_READY_EVENT } = require('obsidian-latent');
const { createFakeLatent } = require('obsidian-latent/testing');

test('the package offers getAPI, isLatentError and the ready event', () => {
  assert.equal(typeof getAPI, 'function');
  assert.equal(typeof isLatentError, 'function');
  assert.equal(LATENT_API_READY_EVENT, 'latent:api-ready');
  assert.equal(typeof createFakeLatent, 'function');
});

test('the fake answers a search through getAPI on an app without a window', async () => {
  assert.equal(globalThis.window, undefined);
  const fake = createFakeLatent({ notes: { 'Wiki/Lakehouse.md': '# Lakehouse\n\nA lakehouse joins lake and warehouse.\n' } });
  const app = { plugins: { plugins: { latent: { api: fake.api } } } };
  const api = getAPI(app, 1);
  assert.ok(api);
  const { results } = await api.search('lakehouse');
  assert.equal(results[0].locator.path, 'Wiki/Lakehouse.md');
});
