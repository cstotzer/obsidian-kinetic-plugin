// semantic-context: the Latent adapter (src/adapters/latent/) on the vendored
// package's fake (design.md D1, D2, D5, Log points). The real `obsidian-latent`
// loads; only the app is a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeLatent } = require('obsidian-latent/testing');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { LatentSemanticIndex, LATENT_READY_EVENT } = loadSource('adapters/latent/semantic-index.ts', {});

const QUERY = 'lakehouse advantages';
const NOTES = {
  'Wiki/Lakehouse.md': '# Lakehouse\n\n## Advantages\n\nA lakehouse has the advantages of a lake and a warehouse.\n\n## Drawbacks\n\nIt is young.\n',
  'Wiki/Warehouse.md': '# Warehouse\n\nA warehouse stores modelled data with advantages for reports.\n',
  'Private/Secret.md': '# Secret\n\nlakehouse advantages nobody may see\n',
};
const LINKS = {
  'Wiki/Lakehouse.md': { out: { 'Wiki/Warehouse.md': 2 }, unresolved: { 'Data Mesh': 1 } },
  'Wiki/Warehouse.md': { out: { 'Wiki/Lakehouse.md': 1 } },
};

const fakeLatent = (options = {}) => createFakeLatent({ notes: NOTES, excluded: ['Private/'], links: LINKS, ...options });

/** A fake app with Latent's plugin (or without it) and a workspace that records its events. */
function fakeApp(fake) {
  const handlers = new Map();
  const app = {
    plugins: { plugins: {} },
    workspace: {
      on(name, callback) { handlers.set(name, callback); return { name }; },
      offref(ref) { handlers.delete(ref.name); },
      trigger(name, ...data) { handlers.get(name)?.(...data); },
    },
  };
  app.install = (latent) => { app.plugins.plugins.latent = { api: latent.api }; };
  app.remove = () => { delete app.plugins.plugins.latent; };
  if (fake) app.install(fake);
  return app;
}

/** The adapter over `fake` (none: Latent not there) with a recording log. */
function setup(fake) {
  const app = fakeApp(fake);
  const { logger, entries } = recordingLogger();
  const index = new LatentSemanticIndex({ app, log: logger.forSource('semantic-context') });
  const lines = () => entries.map((e) => `${e.level} ${e.source} ${e.text}`);
  const last = () => entries[entries.length - 1];
  return { app, index, entries, lines, last };
}

/** The message and fields of a recorded line `Message {…}`. */
function parsed(entry) {
  const at = entry.text.indexOf(' {');
  return { level: entry.level, source: entry.source, message: entry.text.slice(0, at), fields: JSON.parse(entry.text.slice(at + 1)) };
}

/** The fake's API with `supports` saying false for the named features; records the calls that reach it. */
function without(fake, ...features) {
  const calls = [];
  const v1 = {
    ...fake.v1,
    supports: (feature) => !features.includes(feature) && fake.v1.supports(feature),
    settle: (...args) => { calls.push('settle'); return fake.v1.settle(...args); },
    links: (...args) => { calls.push('links'); return fake.v1.links(...args); },
    search: (...args) => { calls.push(args); return fake.v1.search(...args); },
    related: (...args) => { calls.push(args); return fake.v1.related(...args); },
  };
  return { api: { versions: [1], v1 }, v1, calls };
}

// ── availability and status (D5) ──

test('the ready event is Latent\'s', () => {
  assert.equal(LATENT_READY_EVENT, 'latent:api-ready');
});

test('without Latent: status says absent, and one "Latent not there" line', () => {
  const { index, entries } = setup();
  index.check();
  assert.deepEqual(index.status(), { available: false, reason: 'absent' });
  index.check();
  assert.equal(entries.length, 1);
  assert.deepEqual(parsed(entries[0]), { level: 'debug', source: 'semantic-context', message: 'Latent not there', fields: { reason: 'absent' } });
});

test('Latent appearing is logged once, and again when it announces itself', () => {
  const { app, index, entries } = setup();
  index.check();
  app.install(fakeLatent());
  index.check();
  index.check();
  assert.equal(entries.length, 2);
  assert.deepEqual(parsed(entries[1]), { level: 'debug', source: 'semantic-context', message: 'Latent found', fields: { apiVersion: '1.0.0', state: 'ready', semantic: true } });
  index.check({ announced: true });
  assert.equal(entries.length, 3);
  assert.equal(parsed(entries[2]).message, 'Latent found');
});

test('Latent going away is logged once, at the next check', () => {
  const fake = fakeLatent();
  const { app, index, entries } = setup(fake);
  index.check();
  fake.control.unload();
  app.remove();
  index.check();
  index.check();
  assert.deepEqual(entries.map((e) => parsed(e).message), ['Latent found', 'Latent not there']);
});

test('status maps Latent\'s status, without asking a kept object', () => {
  const fake = fakeLatent({ status: { state: 'indexing', progress: { done: 1, total: 2 } }, semantic: false });
  const { app, index } = setup(fake);
  const status = index.status();
  assert.deepEqual(
    { ...status, counts: status.counts.notes },
    { available: true, apiVersion: '1.0.0', state: 'indexing', semantic: false, partial: true, progress: { done: 1, total: 2 }, counts: 2 },
  );
  app.remove();
  assert.deepEqual(index.status(), { available: false, reason: 'absent' });
  app.install(fakeLatent());
  assert.equal(index.status().partial, false);
});

test('a status that throws is answered, not thrown', () => {
  const fake = fakeLatent();
  const broken = { api: { versions: [1], v1: { ...fake.v1, status: () => { throw new TypeError(QUERY); } } } };
  const { index, lines } = setup(broken);
  assert.deepEqual(index.status(), { available: false, reason: 'failed' });
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /^warn semantic-context Latent call failed .*"code":"thrown".*"name":"TypeError"/);
  assert.ok(!lines()[0].includes(QUERY));
});

// ── search and related (D1, D2) ──

test('search: Latent\'s hits with their links, partial and mode', async () => {
  const { index } = setup(fakeLatent());
  const outcome = await index.search(QUERY);
  assert.equal(outcome.ok, true);
  const { hits, partial, mode } = outcome.value;
  assert.equal(partial, false);
  assert.equal(mode, 'hybrid');
  const hit = hits[0];
  assert.equal(hit.locator.path, 'Wiki/Lakehouse.md');
  assert.equal(hit.title, 'Lakehouse');
  assert.match(hit.link, /^Wiki\/Lakehouse#/);
  assert.equal(typeof hit.snippet, 'string');
  assert.ok(hit.score > 0);
  assert.equal('match' in hit, false);
  assert.equal('cut' in outcome.value, false);
});

test('search and related pass the options through, without the ones not set', async () => {
  const spy = without(fakeLatent());
  const { index } = setup(spy);
  const signal = new AbortController().signal;
  const where = { folder: 'Wiki' };
  await index.search(QUERY, { limit: 3, level: 'note', mode: 'keyword', where, signal });
  await index.related({ path: 'Wiki/Lakehouse.md' }, { limit: 2, level: 'section', where });
  await index.search(QUERY);
  assert.deepEqual(spy.calls[0], [QUERY, { limit: 3, level: 'note', mode: 'keyword', where, signal }]);
  assert.deepEqual(spy.calls[1], [{ path: 'Wiki/Lakehouse.md' }, { limit: 2, level: 'section', where }]);
  assert.deepEqual(spy.calls[2], [QUERY, {}]);
});

test('related: by path, by locator and by text', async () => {
  const { index } = setup(fakeLatent());
  for (const target of [
    { path: 'Wiki/Lakehouse.md' },
    { locator: { path: 'Wiki/Lakehouse.md', headings: ['Lakehouse', 'Advantages'] } },
    { text: 'warehouse advantages' },
  ]) {
    const outcome = await index.related(target);
    assert.equal(outcome.ok, true, JSON.stringify(target));
    assert.ok(outcome.value.hits.some((hit) => hit.locator.path === 'Wiki/Warehouse.md'), JSON.stringify(target));
  }
});

test('relevance gives match and cut where Latent offers it, and is dropped where it does not', async () => {
  const offered = await setup(fakeLatent()).index.search(QUERY, { relevance: 'normal' });
  assert.equal(offered.ok, true);
  assert.equal(typeof offered.value.cut, 'number');
  assert.ok(offered.value.hits[0].match);

  const spy = without(fakeLatent(), 'relevance');
  const { index } = setup(spy);
  const outcome = await index.search(QUERY, { relevance: 'normal' });
  assert.equal(outcome.ok, true);
  assert.equal('cut' in outcome.value, false);
  assert.equal('match' in outcome.value.hits[0], false);
  await index.related({ text: QUERY }, { relevance: 'strict' });
  assert.deepEqual(spy.calls.map((args) => args[1]), [{}, {}]);
});

test('every Latent error is an outcome', async () => {
  const cases = [
    [['not-ready', 'starting'], { ok: false, reason: 'not-ready', detail: 'starting' }],
    [['not-ready', 'model-missing'], { ok: false, reason: 'not-ready', detail: 'model-missing' }],
    [['not-ready', 'unloaded'], { ok: false, reason: 'unavailable' }],
    [['invalid-argument'], { ok: false, reason: 'invalid', detail: 'invalid-argument' }],
    [['not-found'], { ok: false, reason: 'not-found', detail: 'not-found' }],
    [['excluded'], { ok: false, reason: 'excluded', detail: 'excluded' }],
    [['aborted'], { ok: false, reason: 'aborted', detail: 'aborted' }],
    [['backend-failed'], { ok: false, reason: 'failed', detail: 'backend-failed' }],
    [['internal'], { ok: false, reason: 'failed', detail: 'internal' }],
    [['weird'], { ok: false, reason: 'failed', detail: 'weird' }],
  ];
  for (const [failure, expected] of cases) {
    const fake = fakeLatent();
    const { index } = setup(fake);
    fake.control.failNext(...failure);
    assert.deepEqual(await index.search(QUERY), expected, failure.join('/'));
  }
});

test('a Latent that is still starting answers not-ready with the reason', async () => {
  const fake = fakeLatent({ status: { state: 'starting' } });
  const { index } = setup(fake);
  fake.control.failNext('not-ready', 'starting');
  assert.deepEqual(await index.search(QUERY), { ok: false, reason: 'not-ready', detail: 'starting' });
});

test('something thrown that is no LatentError is "failed"', async () => {
  const fake = fakeLatent();
  const broken = { api: { versions: [1], v1: { ...fake.v1, search: () => { throw new RangeError(QUERY); } } } };
  const { index, last, lines } = setup(broken);
  assert.deepEqual(await index.search(QUERY), { ok: false, reason: 'failed' });
  const line = parsed(last());
  assert.equal(line.level, 'warn');
  assert.equal(line.message, 'Latent call failed');
  assert.deepEqual([line.fields.method, line.fields.code, line.fields.name], ['search', 'thrown', 'RangeError']);
  assert.ok(lines().every((l) => !l.includes(QUERY)));
});

test('without Latent a call is unavailable, and logs only that Latent is not there', async () => {
  const { index, entries } = setup();
  assert.deepEqual(await index.search(QUERY), { ok: false, reason: 'unavailable' });
  assert.deepEqual(await index.related({ text: QUERY }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(entries.map((e) => parsed(e).message), ['Latent not there']);
});

test('a reloaded Latent answers the next call', async () => {
  const first = fakeLatent();
  const { app, index, entries } = setup(first);
  assert.equal((await index.search(QUERY)).ok, true);
  first.control.unload();
  assert.deepEqual(await index.search(QUERY), { ok: false, reason: 'unavailable' });
  assert.deepEqual(parsed(entries[entries.length - 1]).fields, { reason: 'unloaded' });
  app.install(fakeLatent());
  assert.equal((await index.search(QUERY)).ok, true);
});

test('search logs: the call, a refusal and a failure, never the query', async () => {
  const fake = fakeLatent();
  const { index, last, lines } = setup(fake);
  const found = await index.search(QUERY);
  const call = parsed(last());
  assert.equal(call.level, 'debug');
  assert.equal(call.source, 'semantic-context');
  assert.equal(call.message, 'Latent call');
  const { ms, ...fields } = call.fields;
  assert.equal(typeof ms, 'number');
  assert.deepEqual(fields, { method: 'search', results: found.value.hits.length, partial: false, mode: 'hybrid' });

  await index.search(QUERY, { relevance: 'normal' });
  assert.equal(typeof parsed(last()).fields.cut, 'number');

  fake.control.failNext('not-found');
  await index.related({ path: 'Wiki/Lakehouse.md' });
  assert.deepEqual(parsed(last()), { level: 'debug', source: 'semantic-context', message: 'Latent call refused', fields: { method: 'related', reason: 'not-found' , detail: 'not-found' } });

  fake.control.failNext('backend-failed');
  await index.search(QUERY);
  const failed = parsed(last());
  assert.equal(failed.level, 'warn');
  assert.equal(failed.message, 'Latent call failed');
  assert.deepEqual([failed.fields.method, failed.fields.code, typeof failed.fields.ms], ['search', 'backend-failed', 'number']);

  assert.ok(lines().every((l) => !l.includes(QUERY) && !l.includes('Lakehouse')), lines().join('\n'));
});

// ── readSection, links and settle ──

test('readSection returns the section of a hit, cut at maxChars', async () => {
  const { index } = setup(fakeLatent());
  const { value } = await index.search(QUERY);
  const whole = await index.readSection(value.hits[0].locator);
  assert.equal(whole.ok, true);
  assert.match(whole.value.text, /lakehouse/i);
  assert.equal(whole.value.stale, false);
  assert.equal(whole.value.locator.path, 'Wiki/Lakehouse.md');
  assert.equal(typeof whole.value.link, 'string');
  assert.equal('truncated' in whole.value, false);

  const short = await index.readSection(value.hits[0].locator, { maxChars: 5 });
  assert.equal(short.value.truncated, true);
  assert.ok(short.value.text.length <= 5);
});

test('readSection of an excluded note is "excluded"', async () => {
  const { index } = setup(fakeLatent());
  const outcome = await index.readSection({ path: 'Private/Secret.md' });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, 'excluded');
});

test('links: outgoing, backlinks, unresolved and totals', async () => {
  const { index } = setup(fakeLatent());
  const outcome = await index.links('Wiki/Lakehouse.md', { direction: 'both', limit: 5 });
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.value.outgoing.map((l) => [l.path, l.mentions]), [['Wiki/Warehouse.md', 2]]);
  assert.deepEqual(outcome.value.backlinks.map((l) => l.path), ['Wiki/Warehouse.md']);
  assert.deepEqual(outcome.value.unresolved, [{ text: 'Data Mesh', mentions: 1 }]);
  assert.deepEqual(outcome.value.totals, { outgoing: 1, backlinks: 1, unresolved: 1 });
  assert.equal(outcome.value.partial, false);
});

test('settle: settled at once, or the held paths as pending', async () => {
  const fake = fakeLatent();
  const { index } = setup(fake);
  assert.deepEqual(await index.settle(['Wiki/Lakehouse.md']), { ok: true, value: { settled: true, pending: [] } });
  fake.control.holdSettle(['Wiki/Lakehouse.md']);
  assert.deepEqual(await index.settle(['Wiki/Lakehouse.md'], { timeoutMs: 0 }), { ok: true, value: { settled: false, pending: ['Wiki/Lakehouse.md'] } });
});

test('a Latent without links or settle: "unsupported", and nothing is sent', async () => {
  const spy = without(fakeLatent(), 'links', 'settle');
  const { index, last } = setup(spy);
  assert.deepEqual(await index.links('Wiki/Lakehouse.md'), { ok: false, reason: 'unsupported' });
  assert.deepEqual(parsed(last()).fields, { method: 'links', reason: 'unsupported' });
  assert.deepEqual(await index.settle(['Wiki/Lakehouse.md']), { ok: false, reason: 'unsupported' });
  assert.deepEqual(parsed(last()), { level: 'debug', source: 'semantic-context', message: 'Latent call refused', fields: { method: 'settle', reason: 'unsupported' } });
  assert.deepEqual(spy.calls, []);
});

test('readSection, links and settle log counts, never a path', async () => {
  const fake = fakeLatent();
  const { index, last, lines } = setup(fake);
  const counts = () => { const { ms, ...fields } = parsed(last()).fields; assert.equal(typeof ms, 'number'); return fields; };
  const section = await index.readSection({ path: 'Wiki/Lakehouse.md' });
  assert.deepEqual(counts(), { method: 'readSection', length: section.value.text.length, truncated: false });
  await index.links('Wiki/Lakehouse.md');
  assert.deepEqual(counts(), { method: 'links', outgoing: 1, backlinks: 1, unresolved: 1 });
  fake.control.holdSettle(['Wiki/Warehouse.md']);
  await index.settle(['Wiki/Lakehouse.md', 'Wiki/Warehouse.md'], { timeoutMs: 0 });
  assert.deepEqual(counts(), { method: 'settle', paths: 2, pending: 1 });
  assert.ok(lines().every((l) => !l.includes('Wiki') && !l.includes('Lakehouse') && !l.includes('Data Mesh')), lines().join('\n'));
});

// ── search scopes (agent-search-scopes 2.2) ──

const SCOPES = [
  { name: 'wiki pages', where: { folder: 'Wiki' } },
  { name: 'drafts', where: { folder: '' } },
];

test('scopes: the user\'s scopes by name and usability, in Latent\'s order', async () => {
  const { index } = setup(fakeLatent({ scopes: SCOPES }));
  assert.deepEqual(await index.scopes(), { ok: true, value: [{ name: 'wiki pages', usable: true }, { name: 'drafts', usable: false }] });
});

test('scope: a search and related pass it to Latent, which narrows to it', async () => {
  const spy = without(fakeLatent({ scopes: [{ name: 'warehouse only', where: { folder: 'Wiki' } }] }));
  const { index } = setup({ api: spy.api });
  const found = await index.search(QUERY, { scope: 'warehouse only' });
  assert.equal(found.ok, true);
  assert.equal(spy.calls[0][1].scope, 'warehouse only');
  await index.related({ path: 'Wiki/Lakehouse.md' }, { scope: 'warehouse only' });
  assert.equal(spy.calls[1][1].scope, 'warehouse only');
  await index.search(QUERY);
  assert.equal('scope' in spy.calls[2][1], false);
});

test('a Latent without search scopes: "unsupported" for scopes and a scoped search or related, and nothing is sent', async () => {
  const spy = without(fakeLatent({ scopes: SCOPES }), 'scopes');
  const { index, last } = setup({ api: spy.api });
  const no = { ok: false, reason: 'unsupported' };
  assert.deepEqual(await index.scopes(), no);
  assert.deepEqual(parsed(last()).fields, { method: 'scopes', reason: 'unsupported' });
  assert.deepEqual(await index.search(QUERY, { scope: 'wiki pages' }), no);
  assert.deepEqual(await index.related({ path: 'Wiki/Lakehouse.md' }, { scope: 'wiki pages' }), no);
  assert.equal(spy.calls.length, 0);
});

test('scopes: without Latent the answer says unavailable and nothing throws', async () => {
  const { index } = setup();
  assert.deepEqual(await index.scopes(), { ok: false, reason: 'unavailable' });
});

test('scope: one Latent does not have is rejected as an invalid argument', async () => {
  const { index } = setup(fakeLatent({ scopes: SCOPES }));
  const result = await index.search(QUERY, { scope: 'nope' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid');
});

test('log: scopes and a scoped search give counts only, never a scope\'s name', async () => {
  const { index, lines, entries } = setup(fakeLatent({ scopes: SCOPES }));
  await index.scopes();
  await index.search(QUERY, { scope: 'wiki pages' });
  const calls = entries.map(parsed).filter((e) => e.message === 'Latent call');
  assert.deepEqual([calls[0].fields.method, calls[0].fields.scopes, calls[0].fields.usable, typeof calls[0].fields.ms], ['scopes', 2, 1, 'number']);
  assert.deepEqual([calls[1].fields.method, calls[1].fields.scope], ['search', true]);
  assert.doesNotMatch(lines().join('\n'), /wiki pages|drafts/);
});
