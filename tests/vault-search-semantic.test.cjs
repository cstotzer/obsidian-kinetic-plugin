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
function fakeIndex({ status = ready(), searches = [], settle = { ok: true, value: { settled: true, pending: [] } }, scopes = { ok: true, value: [] } } = {}) {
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
    scopes: async () => {
      calls.push(['scopes']);
      return scopes;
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

// ── 3.1 the tool (D1, D4, D6) ────────────────────────────────────────────────

const { searchNotesTool } = loadSource('core/vault-tools/search.ts');
const call = { toolCallId: 'c' };

const NOTES = { 'Projects/Plan.md': 'quarterly review of the plan', 'Notes/Review.md': 'a quarterly review' };
const BASELINE = '[[Projects/Plan]] — "quarterly review of the plan"\n[[Notes/Review]] — "a quarterly review"';

function tool(options = {}) {
  const vault = options.vault ?? fakeVault({ notes: NOTES, tags: { 'Projects/Plan.md': ['#project'] } });
  const t = vaultToolContext({ vault, ...options });
  const index = options.index === undefined ? fakeIndex(options) : options.index;
  if (index) t.ctx.semantic = () => index;
  if (options.recent) t.ctx.recentWrites = () => options.recent;
  const search = searchNotesTool(t.ctx);
  return { ...t, index, search, run: (args = { query: 'quarterly review' }) => search.handler(args, call) };
}

test('tool: with Latent ready the result is Latent\'s lines and no note is read', async () => {
  const { run, vault, index } = tool({ searches: [answer([hit('Projects/Plan.md')])] });
  assert.deepEqual(await run(), { ok: true, text: `${CANDIDATES}\n[[Projects/Plan]] — "a snippet"` });
  assert.equal(vault.readCount, 0);
  assert.equal(index.calls[0][1], 'quarterly review');
  assert.equal(index.calls[0][2].limit, 20);
});

test('tool: tag and folder reach Latent as filters', async () => {
  const { run, index } = tool();
  await run({ query: 'budget', tag: 'Finance', folder: 'Projects', limit: 7 });
  assert.deepEqual(index.calls[0][2], { limit: 7, level: 'section', where: { all: [notKinetic, { folder: 'Projects' }, { tag: '#finance' }] } });
});

test('tool: while Latent indexes, the indexing line comes first and the rest is the text search\'s result', async () => {
  const { run, index } = tool({ status: ready({ state: 'indexing', progress: { done: 1234, total: 5000 } }) });
  const n = (value) => value.toLocaleString();
  assert.equal((await run()).text, `Text search (all words must appear): Latent is still indexing (${n(1234)} of ${n(5000)} notes).\n${BASELINE}`);
  assert.equal(index.calls.length, 0);
});

test('tool: each failed first search gives the "search failed" line and the text results', async () => {
  for (const reason of ['unavailable', 'not-ready', 'aborted', 'invalid', 'failed', 'weird']) {
    const { run } = tool({ searches: [{ ok: false, reason }] });
    assert.deepEqual(await run(), { ok: true, text: `Text search (all words must appear): Latent's search failed.\n${BASELINE}` }, reason);
  }
});

test('tool: no index, absent or unloaded give exactly the text search\'s result', async () => {
  for (const index of [null, fakeIndex({ status: { available: false, reason: 'absent' } }), fakeIndex({ status: { available: false, reason: 'unloaded' } })]) {
    const { run } = tool({ index });
    assert.deepEqual(await run(), { ok: true, text: BASELINE });
  }
});

test('tool: a Latent that cannot be reached says so on top of the text result; no notes found stays under its line', async () => {
  const status = { available: false, reason: 'failed' };
  const head = 'Text search (all words must appear): Latent could not be reached.';
  assert.equal((await tool({ status }).run()).text, `${head}\n${BASELINE}`);
  assert.equal((await tool({ status }).run({ query: 'nothing here' })).text, `${head}\nNo notes found.`);
});

test('tool: a tag-only search stays the tag search, with no line about Latent', async () => {
  const { run, index } = tool();
  assert.deepEqual(await run({ tag: 'project' }), { ok: true, text: '[[Projects/Plan]]' });
  assert.equal(index.calls.length, 0);
});

test('tool: a folder outside the scope is refused before Latent is asked', async () => {
  const { run, index } = tool({ folders: ['Projects'] });
  assert.equal((await run({ query: 'x', folder: 'Private' })).reason, 'refused: allowed');
  assert.equal(index.calls.length, 0);
});

test('tool: the text scan\'s time limit does not count the wait for Latent', async () => {
  const t = tool({ searches: [{ ok: false, reason: 'failed' }] });
  const search = t.index.search;
  t.index.search = async (...args) => {
    t.clock.now += 5_000;
    return search(...args);
  };
  assert.equal((await t.run()).text, `Text search (all words must appear): Latent's search failed.\n${BASELINE}`);
});

test('tool: the description calls the hits candidates and has no .md', () => {
  const { search } = tool();
  assert.match(search.description, /by meaning when semantic search is available, otherwise by text/);
  assert.match(search.description, /candidates/);
  assert.match(search.description, /\[\[Projects\/Plan#Goals\]\]/);
  assert.ok(!/\.md/.test(search.description), search.description);
  assert.match(search.parameters.properties.query.description, /Matched by meaning/);
});

// ── 3.2 log points (design.md, Log points) ───────────────────────────────────

const lines = (entries) => entries.map((e) => `${e.level} ${e.source} ${e.text}`);
const SECRETS = /salary|zebra|Secret|Wage/i;

test('log: a search by meaning writes one debug line with counts only', async () => {
  const hits = [hit('Projects/SecretA.md', { snippet: 'zebra' }), hit('Private/Wage.md'), hit('Projects/SecretB.md'), hit('Private/Wage2.md'), hit('Projects/SecretC.md')];
  const t = tool({ folders: ['Projects'], recent: ['Projects/SecretA.md'], searches: [answer(hits)] });
  const settle = t.index.settle;
  t.index.settle = async (...args) => {
    t.clock.now += 40;
    return settle(...args);
  };
  await t.run({ query: 'salary review' });
  assert.deepEqual(lines(t.entries), [
    'debug vault-tools vault_search_notes: query of 13 characters, tag no, folder no: latent, 3 results of 5 hits (2 outside the scope), retry no, settle settled in 40 ms, 40 ms',
  ]);
  assert.doesNotMatch(t.logText(), SECRETS);
});

test('log: the settle field names pending, failed, unsupported and skipped; retry yes', async () => {
  const cases = [
    [{ ok: true, value: { settled: false, pending: ['a.md', 'b.md'] } }, 'pending 2'],
    [{ ok: false, reason: 'failed' }, 'failed'],
    [{ ok: false, reason: 'unsupported' }, 'unsupported'],
    [undefined, 'skipped'],
  ];
  for (const [settle, field] of cases) {
    const t = tool({ ...(settle ? { settle, recent: ['a.md'] } : {}), searches: [answer([], { cut: 1 }), answer([])] });
    await t.run({ query: 'salary review', tag: 'project', folder: 'Projects' });
    assert.deepEqual(lines(t.entries), [
      `debug vault-tools vault_search_notes: query of 13 characters, tag yes, folder yes: latent, 0 results of 0 hits (0 outside the scope), retry yes, settle ${field} in 0 ms, 0 ms`,
    ]);
  }
});

test('log: the text search names its reason; without one the line is the baseline\'s', async () => {
  const cases = [
    [{ status: ready({ state: 'starting' }) }, 'starting'],
    [{ status: ready({ state: 'indexing' }) }, 'indexing'],
    [{ status: ready({ state: 'error' }) }, 'error'],
    [{ status: ready({ semantic: false }) }, 'no meaning'],
    [{ status: { available: false, reason: 'failed' } }, 'latent unreachable'],
    [{ searches: [{ ok: false, reason: 'not-ready' }] }, 'latent failed'],
    [{ status: { available: false, reason: 'absent' } }, null],
  ];
  for (const [options, reason] of cases) {
    const t = tool(options);
    await t.run({ query: 'salary review' });
    const prefix = reason ? `text (${reason}): ` : '';
    assert.deepEqual(lines(t.entries), [
      `debug vault-tools vault_search_notes: query of 13 characters, tag no, folder no: ${prefix}0 results, 2 of 2 notes scanned, 0 ms`,
    ]);
    assert.doesNotMatch(t.logText(), SECRETS);
  }
});

test('log: a failed Latent search warns for invalid, failed and unknown reasons, not for the ones of normal use', async () => {
  for (const [reason, warns] of [['invalid', true], ['failed', true], ['weird', true], ['unavailable', false], ['not-ready', false], ['aborted', false]]) {
    const t = tool({ searches: [{ ok: false, reason }] });
    await t.run({ query: 'salary review' });
    assert.deepEqual(lines(t.entries).filter((line) => line.startsWith('warn')),
      warns ? [`warn vault-tools vault_search_notes: Latent search failed (${reason}), text search ran`] : [], reason);
    assert.doesNotMatch(t.logText(), SECRETS);
  }
});

test('log: a scope filter too large for Latent is noted at debug, without the folders', async () => {
  const t = tool({ folders: Array.from({ length: 70 }, (_, i) => `Secret${i}`) });
  await t.run({ query: 'salary review' });
  assert.equal(lines(t.entries)[0], 'debug vault-tools vault_search_notes: scope filter left out (74 filters)');
  assert.doesNotMatch(t.logText(), SECRETS);
  assert.equal(t.index.calls[0][2].where, undefined);
});

// ── agent-search-scopes 1.1: a scope argument without search scopes ──────────

test('tool: without search scopes a scope argument is ignored and none reaches Latent', async () => {
  const plain = tool({ searches: [answer([hit('Projects/Plan.md')])] });
  const extra = tool({ searches: [answer([hit('Projects/Plan.md')])] });
  assert.deepEqual(await extra.run({ query: 'q', scope: 'private' }), await plain.run({ query: 'q' }));
  assert.deepEqual(extra.index.calls, plain.index.calls);
});

// ── agent-search-scopes 3.3: the scoped search and the fallback ──────────────

const SCOPES_LISTED = { ok: true, value: [{ name: 'wiki pages', usable: true }, { name: 'wiki sources', usable: true }] };
const HEAD = (scope) => CANDIDATES.replace('(Latent)', `(Latent) in the search scope \`${scope}\``);

/** The tool of a selected agent with search scopes, over Wiki notes and a fake index. */
function scoped3({ search = ['wiki pages'], read = null, scopes = SCOPES_LISTED, noIndex = false, ...options } = {}) {
  const vault = fakeVault({ notes: { 'Wiki/pages/A.md': 'delta lake here', 'Wiki/sources/B.md': 'delta lake source', 'Salary.md': 'delta lake salary' }, tags: { 'Wiki/pages/A.md': ['#topic'], 'Salary.md': ['#topic'] } });
  const index = noIndex ? null : fakeIndex({ scopes, ...options });
  const t = tool({ vault, index });
  t.ctx.agent = { name: 'curator', read, write: null, search };
  const scopedSearch = searchNotesTool(t.ctx);
  return { ...t, index, run: (args = { query: 'delta lake' }) => scopedSearch.handler(args, call) };
}

test('scope: one scope is the default; the scope and the read-scope filter both reach Latent, and the head line names it', async () => {
  const t = scoped3({ read: ['Wiki'], searches: [answer([hit('Wiki/pages/A.md')])] });
  assert.deepEqual(await t.run(), { ok: true, text: `${HEAD('wiki pages')}\n[[Wiki/pages/A]] — "a snippet"` });
  assert.deepEqual(t.index.calls.map((c) => c[0]), ['scopes', 'search']);
  assert.deepEqual(t.index.calls[1][2], { limit: 20, level: 'section', where: { all: [notKinetic, { any: [{ folder: 'Wiki' }] }] }, scope: 'wiki pages' });
});

test('scope: a chosen scope, in any case, searches in that scope only; weaker and empty answers name it too', async () => {
  const t = scoped3({ search: ['wiki pages', 'wiki sources'], searches: [answer([], { cut: 1 }), answer([hit('Wiki/sources/B.md')])] });
  const result = await t.run({ query: 'delta lake', scope: 'Wiki Sources' });
  assert.equal(result.text.split('\n')[0], WEAKER.replace('(Latent)', '(Latent) in the search scope `wiki sources`'));
  assert.deepEqual(t.index.calls.filter((c) => c[0] === 'search').map((c) => c[2].scope), ['wiki sources', 'wiki sources']);
  const none = scoped3();
  assert.equal((await none.run()).text, NONE.replace('(Latent)', '(Latent) in the search scope `wiki pages`'));
});

test('scope: it never widens the read scope; a hit outside kinetic-read is left out without being named', async () => {
  const t = scoped3({ read: ['Wiki'], searches: [answer([hit('Salary.md'), hit('Wiki/pages/A.md'), hit('Kinetic/agents/X.md')])] });
  const result = (await t.run({ query: 'salary' })).text;
  assert.equal(result, `${HEAD('wiki pages')}\n[[Wiki/pages/A]] — "a snippet"`);
  assert.doesNotMatch(result, /Salary|Kinetic/);
});

test('scope: "Chat" sends none', async () => {
  const t = tool({ searches: [answer([])] });
  await t.run({ query: 'q' });
  assert.equal('scope' in t.index.calls[0][2], false);
  assert.equal(t.index.calls.some((c) => c[0] === 'scopes'), false);
});

const TEXT = '(all words must appear)';
const fallback = (why, scope = 'wiki pages') => `Search scope \`${scope}\` not applied: ${why} Text search ${TEXT} over every note you may read, not only the scope.`;
const INSIDE_WIKI = '[[Wiki/pages/A]] — "delta lake here"\n[[Wiki/sources/B]] — "delta lake source"';

test('fallback: each reason says why, searches the read scope only, and never asks Latent to search', async () => {
  const n = (value) => value.toLocaleString();
  const cases = [
    [{ noIndex: true }, 'Latent is not installed or not turned on.'],
    [{ status: { available: false, reason: 'absent' } }, 'Latent is not installed or not turned on.'],
    [{ status: { available: false, reason: 'unloaded' } }, 'Latent is not installed or not turned on.'],
    [{ status: { available: false, reason: 'failed' } }, 'Latent could not be reached.'],
    [{ status: ready({ state: 'starting' }) }, 'Latent is still starting.'],
    [{ status: ready({ state: 'indexing', progress: { done: 1234, total: 5000 } }) }, `Latent is still indexing (${n(1234)} of ${n(5000)} notes).`],
    [{ status: ready({ state: 'error' }) }, 'Latent reports an error.'],
    [{ status: ready({ semantic: false }) }, 'Latent cannot search by meaning right now.'],
    [{ scopes: { ok: false, reason: 'unsupported' } }, 'this version of Latent has no search scopes.'],
    [{ scopes: { ok: false, reason: 'failed' } }, 'Latent could not list its search scopes.'],
    [{ searches: [{ ok: false, reason: 'failed' }] }, 'Latent\'s search failed.'],
    [{ searches: [{ ok: false, reason: 'invalid' }] }, 'Latent\'s search failed.'],
  ];
  for (const [options, why] of cases) {
    const t = scoped3({ read: ['Wiki'], ...options });
    assert.deepEqual(await t.run(), { ok: true, text: `${fallback(why)}\n${INSIDE_WIKI}` }, why);
    if (t.index && !options.searches) assert.equal(t.index.calls.some((c) => c[0] === 'search'), false, why);
  }
});

test('fallback: a tag without a query runs the tag search, names no scope and asks Latent nothing', async () => {
  const line = 'Search scopes not applied: a search in a scope needs a query. Tag search over every note you may read.';
  for (const search of [['wiki pages'], ['wiki pages', 'wiki sources']]) {
    const t = scoped3({ search, read: ['Wiki'] });
    assert.deepEqual(await t.run({ tag: 'topic' }), { ok: true, text: `${line}\n[[Wiki/pages/A]]` });
    assert.deepEqual(t.index.calls, []);
  }
  const named = scoped3({ read: ['Wiki'] });
  assert.equal((await named.run({ tag: 'topic', scope: 'WIKI PAGES' })).text,
    'Search scope `wiki pages` not applied: a search in a scope needs a query. Tag search over every note you may read, not only the scope.\n[[Wiki/pages/A]]');
  assert.deepEqual(named.index.calls, []);
});

test('log: a scoped search says how the scope was taken and how many there are, never which', async () => {
  const chosen = scoped3({ search: ['wiki pages', 'wiki sources'] });
  await chosen.run({ query: 'delta lake', scope: 'wiki pages' });
  assert.deepEqual(lines(chosen.entries), ['debug vault-tools vault_search_notes: query of 10 characters, tag no, folder no: latent, 0 results of 0 hits (0 outside the scope), retry no, settle skipped in 0 ms, scope chosen of 2 scopes, 0 ms']);
  const byDefault = scoped3();
  await byDefault.run();
  assert.match(lines(byDefault.entries)[0], /, scope default of 1 scopes, 0 ms$/);
  const cases = [
    [{ noIndex: true }, 'scope not applied (not installed) of 2 scopes'],
    [{ status: { available: false, reason: 'failed' } }, 'scope not applied (unreachable) of 2 scopes'],
    [{ scopes: { ok: false, reason: 'unsupported' } }, 'scope not applied (no scopes) of 2 scopes'],
    [{ status: ready({ state: 'indexing' }) }, 'scope not applied (indexing) of 2 scopes'],
    [{ searches: [{ ok: false, reason: 'not-ready' }] }, 'scope not applied (latent failed) of 2 scopes'],
  ];
  for (const [options, outcome] of cases) {
    const t = scoped3({ search: ['wiki pages', 'wiki sources'], ...options });
    await t.run({ query: 'delta lake', scope: 'wiki pages' });
    const line = lines(t.entries).find((l) => l.includes('notes scanned'));
    assert.ok(line.endsWith(`, ${outcome}, 0 ms`), line);
    assert.doesNotMatch(t.logText(), /wiki|delta/i);
  }
  const tag = scoped3();
  await tag.run({ tag: 'topic' });
  assert.match(lines(tag.entries)[0], /, scope not applied \(no query\) of 1 scopes, 0 ms$/);
  assert.doesNotMatch(tag.logText(), /wiki/i);
});

// ── semantic-related-tools 1.1: pinned before the shared code moves ──────────

test('pin: a scoped result with a partial, unsettled index is exactly these lines, in this order', async () => {
  const t = scoped3({ settle: { ok: false, reason: 'failed' }, searches: [answer([hit('Wiki/pages/A.md')], { partial: true })] });
  t.ctx.recentWrites = () => ['Wiki/pages/A.md'];
  assert.equal((await t.run()).text, [HEAD('wiki pages'), PARTIAL, UNSETTLED, '[[Wiki/pages/A]] — "a snippet"'].join('\n'));
});
