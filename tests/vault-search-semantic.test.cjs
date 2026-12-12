// The search by meaning of vault_search_notes (vault-tools and semantic-context;
// design.md of semantic-tools) against a fake SemanticIndex (the core port; no
// Obsidian, no obsidian-latent) and the fake vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { vaultToolContext } = require('./helpers/vault-tool-context.cjs');

const { chooseSearch, scopeFilter, searchFilter, searchByMeaning, textReasonLine } = loadSource('core/vault-tools/semantic-search.ts');
const { scopeOf } = loadSource('core/vault-tools/context.ts');
const { effectiveFolders, effectiveAgentFolders } = loadSource('core/vault-tools/scope.ts');

const CANDIDATES = 'Search by meaning (Latent). These are candidates: read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.';
const WEAKER = 'Search by meaning (Latent). No close match; these are weaker matches. Read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.';
const NONE = 'Search by meaning (Latent). No notes found. Tell the user the answer is not in their notes; do not guess.';
const PARTIAL = 'Latent\'s index does not hold every note yet; a note may be missing.';
const UNSETTLED = 'Notes changed in the last minutes may not be found yet.';

const ready = (over = {}) => ({ available: true, apiVersion: '1.0', state: 'ready', semantic: true, partial: false, counts: { notes: 3, sections: 3 }, ...over });
const hit = (path, over = {}) => ({ locator: { path, ...over.locator }, title: 't', link: 'short link', snippet: 'a snippet', score: 0.987654, ...over, ...(over.locator ? { locator: { path, ...over.locator } } : {}) });
const answer = (hits, over = {}) => ({ ok: true, value: { hits, partial: false, mode: 'hybrid', ...over } });

/** A SemanticIndex that answers from queues and records every call in order. */
function fakeIndex({ status = ready(), searches = [], settle = { ok: true, value: { settled: true, pending: [] } } } = {}) {
  const calls = [];
  const queue = [...searches];
  return {
    calls,
    status: () => status,
    search: async (query, options) => {
      calls.push(['search', query, options]);
      return queue.length ? queue.shift() : answer([]);
    },
    settle: async (paths, options) => {
      calls.push(['settle', paths, options]);
      return settle;
    },
  };
}

function setup(options = {}) {
  const vault = options.vault ?? fakeVault({ notes: { 'Projects/Plan.md': 'x' } });
  const t = vaultToolContext({ vault, ...options });
  if (options.recent) t.ctx.recentWrites = () => options.recent;
  const index = options.index ?? fakeIndex(options);
  const run = async (args = {}) => searchByMeaning(t.ctx, scopeOf(t.ctx), { index, query: 'table formats', limit: 20, folder: null, tag: null, started: t.clock.now, ...args });
  const text = async (args) => (await run(args)).lines.join('\n');
  return { ...t, index, run, text };
}

// ── 2.1 which search runs (D1) ───────────────────────────────────────────────

test('chooseSearch: one row of the table each', () => {
  const choose = (status, args = { query: 'q', tag: null }) => chooseSearch(status, args);
  assert.deepEqual(choose(ready(), { query: '', tag: '#t' }), { use: 'text', reason: null }, 'tag only');
  assert.deepEqual(choose(null), { use: 'text', reason: null }, 'no index');
  assert.deepEqual(choose({ available: false, reason: 'absent' }), { use: 'text', reason: null });
  assert.deepEqual(choose({ available: false, reason: 'unloaded' }), { use: 'text', reason: null });
  assert.deepEqual(choose({ available: false, reason: 'failed' }), { use: 'text', reason: 'latent unreachable' });
  assert.deepEqual(choose(ready({ state: 'starting' })), { use: 'text', reason: 'starting' });
  assert.deepEqual(choose(ready({ state: 'indexing', progress: { done: 1234, total: 5000 } })), { use: 'text', reason: 'indexing', progress: { done: 1234, total: 5000 } });
  assert.deepEqual(choose(ready({ state: 'indexing' })), { use: 'text', reason: 'indexing' });
  assert.deepEqual(choose(ready({ state: 'error' })), { use: 'text', reason: 'error' });
  assert.deepEqual(choose(ready({ semantic: false })), { use: 'text', reason: 'no meaning' });
  assert.deepEqual(choose(ready()), { use: 'latent' });
  assert.deepEqual(choose(ready({ state: 'paused' })), { use: 'text', reason: 'no meaning' });
});

test('textReasonLine: the wording of each reason (D4)', () => {
  const head = 'Text search (all words must appear): ';
  assert.equal(textReasonLine('starting'), `${head}Latent is still starting.`);
  assert.equal(textReasonLine('indexing', { done: 1234, total: 5000 }, 'en-US'), `${head}Latent is still indexing (1,234 of 5,000 notes).`);
  assert.equal(textReasonLine('indexing'), `${head}Latent is still indexing.`);
  assert.equal(textReasonLine('error'), `${head}Latent reports an error.`);
  assert.equal(textReasonLine('no meaning'), `${head}Latent cannot search by meaning right now.`);
  assert.equal(textReasonLine('latent failed'), `${head}Latent's search failed.`);
  assert.equal(textReasonLine('latent unreachable'), `${head}Latent could not be reached.`);
});

// ── 2.2 the scope as a Latent filter (D2) ────────────────────────────────────

const base = { normalize: (p) => p.replace(/^\/+|\/+$/g, ''), configDir: '.obsidian', kineticFolder: 'Kinetic' };
const scoped = (entries = [], agentRead = null) => {
  const scope = { ...base, allowed: effectiveFolders(entries, base) };
  if (!agentRead) return scope;
  return { ...scope, agent: effectiveAgentFolders({ name: 'curator', read: agentRead, write: null }, scope, { folders: null, ignored: [], hadEntries: false }) };
};

/** Nodes and depth of a filter, as Latent counts them (at most 64 and 8). */
function measure(filter, depth = 1) {
  const children = filter.all ?? filter.any ?? (filter.not ? [filter.not] : []);
  return children.map((c) => measure(c, depth + 1)).reduce(
    (a, m) => ({ count: a.count + m.count, depth: Math.max(a.depth, m.depth) }), { count: 1, depth });
}
const notKinetic = { not: { folder: 'Kinetic' } };

test('searchFilter: the scope, the folder argument and the tag', () => {
  const where = (entries, agentRead, folder = null, tag = null) => searchFilter(scoped(entries, agentRead), folder, tag).where;
  assert.deepEqual(where([], null), notKinetic, 'empty "Allowed folders": only the Kinetic folder is left out');
  assert.deepEqual(where(['Projects', 'Areas'], null), { all: [{ any: [{ folder: 'Projects' }, { folder: 'Areas' }] }, notKinetic] });
  assert.deepEqual(where(['Kinetic/instructions'], null), { any: [notKinetic, { folder: 'Kinetic/instructions' }] }, 'an opened part of the Kinetic folder');
  assert.deepEqual(where(['Projects', 'Kinetic/instructions'], null), {
    any: [{ all: [{ any: [{ folder: 'Projects' }] }, notKinetic] }, { folder: 'Kinetic/instructions' }],
  });
  assert.deepEqual(where([], ['Wiki']), { all: [notKinetic, { any: [{ folder: 'Wiki' }] }] }, 'the agent\'s read folders');
  assert.deepEqual(where([], null, 'Projects', '#finance'), { all: [notKinetic, { folder: 'Projects' }, { tag: '#finance' }] });
  assert.deepEqual(where(['../x', 'Kinetic/instructions'], null), { any: [{ folder: 'Kinetic/instructions' }] }, 'every other entry ignored: only the opened part');
  assert.deepEqual(scopeFilter(scoped([], null)), notKinetic);
});

test('searchFilter: a root entry is no narrowing', () => {
  const scope = scoped([]);
  scope.allowed = { ...scope.allowed, folders: ['', 'Projects'], hadOthers: true };
  assert.deepEqual(searchFilter(scope, null, null).where, notKinetic);
});

test('searchFilter: more than 60 filters leaves the scope part out; folder and tag stay', () => {
  const folders = Array.from({ length: 70 }, (_, i) => `F${i}`);
  const big = searchFilter(scoped(folders), 'F1', '#t');
  assert.deepEqual(big.where, { all: [{ folder: 'F1' }, { tag: '#t' }] });
  assert.equal(big.leftOut, measure({ all: [{ any: folders.map((folder) => ({ folder })) }, notKinetic, { folder: 'F1' }, { tag: '#t' }] }).count);
  assert.equal(searchFilter(scoped(folders), null, null).where, undefined);
});

test('searchFilter: every result is at most 8 deep and 64 filters', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `F${i}`);
  for (const n of [1, 20, 40, 53, 54, 55, 56, 57, 58, 70]) {
    const { where } = searchFilter(scoped([...many(n), 'Kinetic/instructions'], ['F0']), 'F0', '#t');
    const { count, depth } = measure(where);
    assert.ok(count <= 60 && depth <= 5, `${n}: ${count} filters, ${depth} deep`);
  }
});

// ── 2.3 hits to lines (D2, D4) ───────────────────────────────────────────────

test('hits: a section is a full-folder heading link; a note, a preamble and a repeated heading link the note', async () => {
  const section = (headings, headingOrdinals) => ({ locator: { headings, ...(headingOrdinals ? { headingOrdinals } : {}) } });
  const { text, index } = setup({
    searches: [answer([
      hit('Projects/Plan.md', section(['Plan', 'Goals'])),
      hit('Projects/Plan.md', section(['Notes'], [2])),
      hit('Projects/Plan.md', section([])),
      hit('Projects/Plan.md'),
      hit('Code/C#.md', section(['Intro'])),
    ])],
  });
  assert.equal(await text(), [
    CANDIDATES,
    '[[Projects/Plan#Goals]] — "a snippet"',
    '[[Projects/Plan]] — "a snippet"',
    '[[Projects/Plan]] — "a snippet"',
    '[[Projects/Plan]] — "a snippet"',
    '`Code/C#.md` — "a snippet"',
  ].join('\n'));
  assert.deepEqual(index.calls, [['search', 'table formats', { limit: 20, level: 'section', where: notKinetic }]]);
});

test('hits: outside the scope, in the Kinetic folder, in .trash and non-Markdown ones are dropped and never named', async () => {
  const { text } = setup({
    folders: ['Projects', '.'],
    searches: [answer([
      hit('Private/Salary.md'), hit('Kinetic/agents/Curator.md'), hit('.trash/Gone.md'), hit('Projects/image.png'), hit('.obsidian/x.md'), hit('Projects/Plan.md'),
    ])],
  });
  const result = await text();
  assert.equal(result, `${CANDIDATES}\n[[Projects/Plan]] — "a snippet"`);
  assert.doesNotMatch(result, /Salary|Curator|Gone|image|obsidian/);
});

test('hits: a selected agent\'s read folders drop the rest, checked against the scope as it is after the answer', async () => {
  const t = setup({ searches: [answer([hit('Wiki/a.md'), hit('Projects/b.md')])] });
  t.ctx.agent = { name: 'curator', read: ['Wiki'], write: null };
  assert.equal(await t.text(), `${CANDIDATES}\n[[Wiki/a]] — "a snippet"`);
  const changed = setup({ searches: [answer([hit('Projects/Plan.md'), hit('Areas/b.md')])] });
  const search = changed.index.search;
  changed.index.search = async (...args) => {
    const result = await search(...args);
    changed.settings.vaultToolsFolders = ['Areas'];
    return result;
  };
  assert.equal(await changed.text(), `${CANDIDATES}\n[[Areas/b]] — "a snippet"`);
});

test('hits: the snippet is one line of at most 160 characters, an empty one gives the link alone, no score and no path', async () => {
  const long = `first\nsecond\r\n\tthird ${'z'.repeat(400)}`;
  const { text } = setup({ searches: [answer([hit('Projects/Plan.md', { snippet: long }), hit('Projects/Other.md', { snippet: ' \n ' })])] });
  const [, first, second] = (await text()).split('\n');
  const excerpt = first.split(' — "')[1].slice(0, -1);
  assert.equal(excerpt.length, 160);
  assert.ok(excerpt.startsWith('first second third zz'));
  assert.equal(second, '[[Projects/Other]]');
  assert.doesNotMatch(`${first}\n${second}`, /\.md|987654/);
});

test('hits: at most the limit; a partial index adds its line after the first one', async () => {
  const hits = [hit('a.md'), hit('b.md'), hit('c.md')];
  const { text } = setup({ searches: [answer(hits, { partial: true })] });
  assert.equal(await text({ limit: 2 }), `${CANDIDATES}\n${PARTIAL}\n[[a]] — "a snippet"\n[[b]] — "a snippet"`);
});

test('hits: none left after the scope check says no notes were found', async () => {
  const { text, index } = setup({ folders: ['Projects'], searches: [answer([hit('Private/a.md')], { cut: 3 })] });
  assert.equal(await text(), NONE);
  assert.equal(index.calls.length, 1, 'no retry: Latent did return hits');
});

// ── 2.4 the cutoff retry (D5) ────────────────────────────────────────────────

test('retry: no hits with candidates cut searches once more without the cutoff', async () => {
  const { text, index } = setup({ searches: [answer([], { cut: 2 }), answer([hit('Projects/Plan.md')], { cut: 0 })] });
  assert.equal(await text({ limit: 5, folder: 'Projects' }), `${WEAKER}\n[[Projects/Plan]] — "a snippet"`);
  const where = { all: [notKinetic, { folder: 'Projects' }] };
  assert.deepEqual(index.calls, [
    ['search', 'table formats', { limit: 5, level: 'section', where }],
    ['search', 'table formats', { limit: 5, level: 'section', where, relevance: 'all' }],
  ]);
});

test('retry: still empty says no notes were found, asking exactly twice', async () => {
  const { text, index } = setup({ searches: [answer([], { cut: 2 }), answer([], { cut: 4 }), answer([hit('a.md')])] });
  assert.equal(await text(), NONE);
  assert.equal(index.calls.length, 2);
});

test('retry: a retry that fails keeps the first answer\'s "No notes found", not the text search', async () => {
  const { run, index } = setup({ searches: [answer([], { cut: 2, partial: true }), { ok: false, reason: 'failed' }] });
  assert.deepEqual(await run(), { lines: [NONE, PARTIAL] });
  assert.equal(index.calls.length, 2);
});

test('retry: none when cut is absent or 0', async () => {
  for (const over of [{}, { cut: 0 }]) {
    const { text, index } = setup({ searches: [answer([], over)] });
    assert.equal(await text(), NONE);
    assert.equal(index.calls.length, 1);
  }
});

test('a failed first search is a fallback with its reason', async () => {
  for (const reason of ['unavailable', 'not-ready', 'aborted', 'invalid', 'failed', 'weird']) {
    const { run } = setup({ searches: [{ ok: false, reason }] });
    assert.deepEqual(await run(), { fallback: reason });
  }
});

// ── 2.5 settle before the search (D3) ────────────────────────────────────────

test('settle: no call without recent writes', async () => {
  for (const recent of [undefined, []]) {
    const { run, index } = setup({ recent });
    await run();
    assert.deepEqual(index.calls.map((c) => c[0]), ['search']);
  }
});

test('settle: the recent writes, with a 2 s timeout, before the search', async () => {
  const { run, index } = setup({ recent: ['Wiki/Delta Lake.md', 'b.md'], searches: [answer([hit('a.md')])] });
  assert.equal((await run()).lines[0], CANDIDATES);
  assert.equal((await run()).lines.length, 1);
  assert.deepEqual(index.calls[0], ['settle', ['Wiki/Delta Lake.md', 'b.md'], { timeoutMs: 2000 }]);
  assert.equal(index.calls[1][0], 'search');
});

test('settle: a timeout or a failure adds its line and the search still runs; unsupported adds none', async () => {
  const cases = [
    [{ ok: true, value: { settled: false, pending: ['b.md'] } }, true],
    [{ ok: false, reason: 'failed' }, true],
    [{ ok: false, reason: 'unavailable' }, true],
    [{ ok: false, reason: 'unsupported' }, false],
    [{ ok: true, value: { settled: true, pending: [] } }, false],
  ];
  for (const [settle, line] of cases) {
    const { text, index } = setup({ recent: ['b.md'], settle, searches: [answer([hit('a.md')], { partial: true })] });
    assert.equal(await text(), [CANDIDATES, PARTIAL, ...(line ? [UNSETTLED] : []), '[[a]] — "a snippet"'].join('\n'), JSON.stringify(settle));
    assert.equal(index.calls.length, 2);
  }
});
