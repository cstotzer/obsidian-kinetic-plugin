// The rules of an agent's search scopes (src/core/vault-tools/search-scopes.ts;
// design.md of agent-search-scopes, D2, D3, D5). Pure.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { pickScope, checkScope } = loadSource('core/vault-tools/search-scopes.ts');

const TWO = ['wiki pages', 'wiki sources'];
const refused = (refusal) => ({ ok: false, refusal });

test('pickScope: the only scope is the default of a call with a query', () => {
  assert.deepEqual(pickScope(['wiki pages'], undefined, true), { ok: true, name: 'wiki pages', how: 'default' });
  assert.deepEqual(pickScope(['wiki pages'], '  ', true), { ok: true, name: 'wiki pages', how: 'default' }, 'a blank text names none');
});

test('pickScope: a named scope is matched trimmed and ignoring case, in the list\'s spelling', () => {
  for (const arg of ['wiki sources', ' WIKI Sources ', 'Wiki Sources']) {
    assert.deepEqual(pickScope(TWO, arg, true), { ok: true, name: 'wiki sources', how: 'chosen' }, arg);
  }
});

test('pickScope: several and none named is missing; unlisted is not listed; not a text is invalid', () => {
  assert.deepEqual(pickScope(TWO, undefined, true), refused('missing'));
  assert.deepEqual(pickScope(TWO, 'private', true), refused('not listed'));
  for (const arg of [3, null, ['wiki pages'], {}]) assert.deepEqual(pickScope(TWO, arg, true), refused('invalid'), JSON.stringify(arg));
});

test('pickScope: without a query no scope is ever missing; a named one is still checked against the list', () => {
  const none = { ok: true, name: null, how: 'none' };
  assert.deepEqual(pickScope(TWO, undefined, false), none);
  assert.deepEqual(pickScope(['wiki pages'], undefined, false), none);
  assert.deepEqual(pickScope(TWO, 'wiki pages', false), { ok: true, name: 'wiki pages', how: 'chosen' });
  assert.deepEqual(pickScope(TWO, 'private', false), refused('not listed'));
  assert.deepEqual(pickScope(TWO, 7, false), refused('invalid'));
});

test('checkScope: a usable scope passes, whatever the case Latent stores', () => {
  assert.deepEqual(checkScope('wiki pages', TWO, [{ name: 'Wiki Pages', usable: true }]), { ok: true });
});

test('checkScope: unknown and unusable list the agent\'s usable scopes in the agent\'s order, never another of Latent\'s', () => {
  const latent = [{ name: 'private', usable: true }, { name: 'wiki sources', usable: true }, { name: 'wiki pages', usable: true }, { name: 'drafts', usable: false }];
  const list = ['wiki pages', 'gone', 'drafts', 'wiki sources'];
  assert.deepEqual(checkScope('gone', list, latent), { ok: false, refusal: 'unknown', usable: ['wiki pages', 'wiki sources'] });
  assert.deepEqual(checkScope('drafts', list, latent), { ok: false, refusal: 'unusable', usable: ['wiki pages', 'wiki sources'] });
  assert.deepEqual(checkScope('wiki pages', ['wiki pages'], [{ name: 'private', usable: true }]), { ok: false, refusal: 'unknown', usable: [] });
});
