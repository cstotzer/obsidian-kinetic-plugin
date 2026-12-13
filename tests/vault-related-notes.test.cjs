// vault_related_notes (src/core/vault-tools/related.ts; design.md of
// semantic-related-tools) against a fake SemanticIndex (the core port; no
// Obsidian, no obsidian-latent) and the fake vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { vaultToolContext } = require('./helpers/vault-tool-context.cjs');

const { relatedNotesTool } = loadSource('core/vault-tools/related.ts');

const CANDIDATES = 'Related notes by meaning (Latent). These are candidates: read a note before you rely on it.';
const WEAKER = 'Related notes by meaning (Latent). No close match; these are weaker matches. Read a note before you rely on it.';
const NONE = 'Related notes by meaning (Latent). No related notes found.';
const PARTIAL = 'Latent\'s index does not hold every note yet; a note may be missing.';
const UNSETTLED = 'Notes changed in the last minutes may not be found yet.';
const EXCLUDED = 'Latent does not index this note (the user excluded it); give a passage of it as `text` instead.';
const NOT_INSTALLED = 'Related notes need Latent, which is not installed or not turned on now. Use vault_search_notes instead.';
const UNREACHABLE = 'Related notes need Latent, which could not be reached. Use vault_search_notes instead.';
const FAILED = 'Related notes need Latent, whose search failed. Use vault_search_notes instead.';
const notReady = (why) => `Related notes need Latent's index, which is not ready: ${why} Use vault_search_notes instead.`;
const notKinetic = { not: { folder: 'Kinetic' } };
const call = { toolCallId: 'c' };

const ready = (over = {}) => ({ available: true, apiVersion: '1.0', state: 'ready', semantic: true, partial: false, counts: { notes: 3, sections: 3 }, ...over });
const hit = (path, over = {}) => ({ title: 't', link: 'short link', snippet: 'a snippet', score: 0.987654, ...over, locator: { path, ...over.locator } });
const answer = (hits, over = {}) => ({ ok: true, value: { hits, partial: false, mode: 'semantic', ...over } });

const NOTES = {
  'Wiki/Delta Lake.md': '# Delta Lake\nintro\n## History\nits origins\n## Format\nparquet',
  'Wiki/Iceberg.md': 'iceberg',
  'Projects/Plan.md': 'plan',
  'Sources/Paper.md': 'paper',
  'Private/Salary.md': 'salary',
  'Kinetic/agents/Curator.md': 'agent',
};
const HEADINGS = {
  'Wiki/Delta Lake.md': [{ text: 'Delta Lake', level: 1, line: 1 }, { text: 'History', level: 2, line: 3 }, { text: 'Format', level: 2, line: 5 }],
};

function fakeIndex({ status = ready(), related = [], settle = { ok: true, value: { settled: true, pending: [] } }, scopes = { ok: true, value: [] } } = {}) {
  const calls = [];
  const queue = [...related];
  const index = {
    calls,
    current: status,
    status: () => index.current,
    related: async (target, options) => {
      calls.push(['related', target, options]);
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
  return index;
}

function setup(options = {}) {
  const vault = options.vault ?? fakeVault({ notes: NOTES, headings: HEADINGS });
  const t = vaultToolContext({ vault, ...options });
  if (options.agent) t.ctx.agent = options.agent;
  if (options.recent) t.ctx.recentWrites = () => options.recent;
  const index = options.index === undefined ? fakeIndex(options) : options.index;
  if (index) t.ctx.semantic = () => index;
  const tool = relatedNotesTool(t.ctx);
  const run = (args = { note: '[[Wiki/Delta Lake]]' }) => tool.handler(args, call);
  const relatedCalls = () => index.calls.filter((c) => c[0] === 'related');
  return { ...t, index, tool, run, text: async (args) => (await run(args)).text, relatedCalls };
}

const lines = (entries) => entries.map((e) => `${e.level} ${e.source} ${e.text}`);
const agentWith = (over) => ({ name: 'curator', read: null, write: null, search: null, ...over });

// ── 2.1 arguments and target ─────────────────────────────────────────────────

const DESCRIPTION = 'Find notes in the user\'s Obsidian vault that are close in meaning to a note, one section of a note, or a passage of text (semantic search through Latent). '
  + 'Give `note` as its link, e.g. `[[Wiki/Delta Lake]]`, or `[[Wiki/Delta Lake#History]]` for one section; or give `text`. '
  + 'Returns one note or section per line as its link from the vault root, with a short excerpt; the note you gave is never among them. '
  + 'Treat results as candidates: read a note before you rely on it. '
  + 'Use it to find notes to link or to spot a note that already covers a subject; use vault_search_notes to find notes by a question or words.';
const PARAMETERS = {
  type: 'object',
  properties: {
    note: { type: 'string', description: 'The note: its link, e.g. `[[Wiki/Delta Lake]]` or `[[Wiki/Delta Lake#History]]` for one section, or its vault path. Give this or `text`.' },
    text: { type: 'string', minLength: 1, maxLength: 10000, description: 'A passage of text to find related notes for. Give this or `note`.' },
    level: { type: 'string', enum: ['note', 'section'], description: '`note` (default): one result per note. `section`: the closest sections.' },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Most results to return. Default: 10.' },
  },
  additionalProperties: false,
};

test('the tool: name, read access, description and schema', () => {
  const { tool } = setup();
  assert.deepEqual([tool.name, tool.access], ['vault_related_notes', 'read']);
  assert.equal(tool.description, DESCRIPTION);
  assert.deepEqual(tool.parameters, PARAMETERS);
});

test('arguments: neither or both targets, a long text, a bad level or limit are refused and Latent is not asked', async () => {
  const cases = [
    [{}, 'give exactly one of `note` or `text`.'],
    [{ note: ' ', text: '' }, 'give exactly one of `note` or `text`.'],
    [{ note: '[[Wiki/Delta Lake]]', text: 'x' }, 'give exactly one of `note` or `text`.'],
    [{ note: 3 }, 'note must be a text.'],
    [{ text: 3 }, 'text must be a text.'],
    [{ text: 'x'.repeat(10001) }, 'the text has 10001 characters; at most 10000 are allowed.'],
    [{ text: 'x', level: 'note ' }, 'level must be `note` or `section`.'],
    [{ text: 'x', limit: 0 }, 'limit must be a whole number from 1 to 50.'],
    [{ text: 'x', limit: 51 }, 'limit must be a whole number from 1 to 50.'],
  ];
  for (const [args, problem] of cases) {
    const t = setup();
    assert.equal((await t.run(args)).forModel, `Invalid arguments: ${problem}`, problem);
    assert.deepEqual(t.index.calls, []);
    assert.deepEqual(lines(t.entries), ['debug vault-tools vault_related_notes: invalid arguments']);
  }
  assert.equal((await setup().run({ text: ` ${'x'.repeat(10000)} ` })).ok, true, 'the trimmed length counts');
});

test('target: a heading the note does not have is refused as reading it is, with the headings', async () => {
  const t = setup();
  const result = await t.run({ note: '[[Wiki/Delta Lake#Nowhere]]' });
  assert.equal(result.reason, 'heading not found');
  assert.match(result.forModel, /Heading not found in \[\[Wiki\/Delta Lake\]\].*# Delta Lake, ## History, ## Format/);
  assert.deepEqual(t.index.calls, []);
});

test('target: a block link, a folder and a missing note are refused', async () => {
  const t = setup();
  assert.equal((await t.run({ note: '[[Wiki/Delta Lake#^abc]]' })).reason, 'block link');
  assert.equal((await t.run({ note: 'Wiki' })).ok, false);
  assert.equal((await t.run({ note: '[[Nowhere]]' })).reason, 'not found');
  assert.equal((await t.run({ note: 'Wiki/Nowhere.md' })).reason, 'not found');
  assert.deepEqual(t.index.calls, []);
});

test('target: outside the allowed folders is refused naming them, before Latent is asked', async () => {
  const t = setup({ folders: ['Projects'] });
  const result = await t.run({ note: '[[Private/Salary]]' });
  assert.equal(result.reason, 'refused: allowed');
  assert.match(result.forModel, /`Projects`/);
  assert.deepEqual(t.index.calls, []);
  assert.deepEqual(lines(t.entries), ['warn vault-tools Path refused (allowed): vault_related_notes [[Private/Salary]] → Private/Salary.md']);
});

test('target: a note in the Kinetic folder is refused, logged at debug', async () => {
  const t = setup();
  const result = await t.run({ note: 'Kinetic/agents/Curator.md' });
  assert.equal(result.reason, 'refused: kinetic folder');
  assert.deepEqual(t.index.calls, []);
  assert.deepEqual(lines(t.entries), ['debug vault-tools Path refused (kinetic folder): vault_related_notes Kinetic/agents/Curator.md']);
});

// ── 2.2 Latent not ready ─────────────────────────────────────────────────────

test('not ready: one line per state, Latent is not asked, and nothing throws', async () => {
  const n = (value) => value.toLocaleString();
  const cases = [
    [ready({ state: 'starting' }), notReady('Latent is still starting.'), 'not ready (starting)'],
    [ready({ state: 'indexing', progress: { done: 1234, total: 5000 } }), notReady(`Latent is still indexing (${n(1234)} of ${n(5000)} notes).`), 'not ready (indexing)'],
    [ready({ state: 'error' }), notReady('Latent reports an error.'), 'not ready (error)'],
    [ready({ semantic: false }), notReady('Latent cannot search by meaning right now.'), 'not ready (no meaning)'],
    [{ available: false, reason: 'absent' }, NOT_INSTALLED, 'unavailable (not installed)'],
    [{ available: false, reason: 'unloaded' }, NOT_INSTALLED, 'unavailable (not installed)'],
    [{ available: false, reason: 'failed' }, UNREACHABLE, 'unavailable (latent unreachable)'],
  ];
  for (const [status, line, outcome] of cases) {
    const t = setup({ status });
    assert.deepEqual(await t.run(), { ok: true, text: line });
    assert.deepEqual(t.index.calls, []);
    assert.deepEqual(lines(t.entries).filter((l) => l.includes('target')), [
      `debug vault-tools vault_related_notes: target note, level note: ${outcome}, 0 results of 0 hits (0 outside the scope, 0 from the target note), retry no, settle skipped in 0 ms, 0 ms`,
    ]);
  }
  assert.deepEqual(await setup({ index: null }).run(), { ok: true, text: NOT_INSTALLED });
});

test('not ready: the index that becomes ready during the session answers', async () => {
  const t = setup({ status: ready({ state: 'indexing' }), related: [answer([hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text(), notReady('Latent is still indexing.'));
  t.index.current = ready();
  assert.equal(await t.text(), `${CANDIDATES}\n[[Wiki/Iceberg]] — "a snippet"`);
});

test('not ready: Latent turned off after the session started', async () => {
  const t = setup();
  t.index.current = { available: false, reason: 'unloaded' };
  assert.deepEqual(await t.run(), { ok: true, text: NOT_INSTALLED });
});

test('failures: unavailable, not-ready and aborted say why at debug; other reasons warn', async () => {
  const cases = [
    ['unavailable', NOT_INSTALLED, false],
    ['not-ready', notReady('Latent cannot search by meaning right now.'), false],
    ['aborted', notReady('Latent cannot search by meaning right now.'), false],
    ['failed', FAILED, true],
    ['unsupported', FAILED, true],
    ['not-found', FAILED, true],
  ];
  for (const [reason, line, warns] of cases) {
    const t = setup({ related: [{ ok: false, reason }] });
    assert.deepEqual(await t.run({ text: 'zebra passage' }), { ok: true, text: line }, reason);
    assert.deepEqual(lines(t.entries).filter((l) => l.startsWith('warn')), warns ? [`warn vault-tools vault_related_notes: Latent related failed (${reason})`] : [], reason);
    assert.doesNotMatch(t.logText(), /zebra/);
  }
});

test('failures: a failure after the status changed says what the status says now', async () => {
  const t = setup();
  t.index.related = async () => {
    t.index.current = ready({ state: 'indexing' });
    return { ok: false, reason: 'not-ready' };
  };
  assert.equal(await t.text(), notReady('Latent is still indexing.'));
});

test('failures: a refused request is a plugin failure naming only Latent\'s kind, warned', async () => {
  const t = setup({ related: [{ ok: false, reason: 'invalid', detail: 'invalid-argument' }] });
  const result = await t.run({ text: 'zebra' });
  assert.deepEqual([result.ok, result.reason, result.forModel], [false, 'invalid arguments', 'Invalid arguments: Latent refused the request (invalid-argument).']);
  assert.deepEqual(lines(t.entries).filter((l) => l.startsWith('warn')), ['warn vault-tools vault_related_notes: Latent related failed (invalid)']);
});

// ── 2.3 the call and the result ──────────────────────────────────────────────

test('a note target is sent as its path; the note itself is never listed', async () => {
  const t = setup({ related: [answer([hit('Wiki/Delta Lake.md'), hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text(), `${CANDIDATES}\n[[Wiki/Iceberg]] — "a snippet"`);
  assert.deepEqual(t.index.calls, [['related', { path: 'Wiki/Delta Lake.md' }, { limit: 11, level: 'note', where: notKinetic }]]);
});

test('a section target is sent as its text; no line names the note', async () => {
  const section = { locator: { headings: ['Delta Lake', 'Format'], headingOrdinals: [1, 1] } };
  const t = setup({ related: [answer([hit('Wiki/Delta Lake.md', section), hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text({ note: '[[Wiki/Delta Lake#History]]' }), `${CANDIDATES}\n[[Wiki/Iceberg]] — "a snippet"`);
  assert.deepEqual(t.relatedCalls()[0][1], { text: '## History\nits origins' });
});

test('a long section is cut at a line end at 10,000 characters', async () => {
  const body = `## S\n${'a'.repeat(6000)}\n${'b'.repeat(6000)}`;
  const vault = fakeVault({ notes: { 'Long.md': body }, headings: { 'Long.md': [{ text: 'S', level: 2, line: 1 }] } });
  const t = setup({ vault });
  await t.run({ note: '[[Long#S]]' });
  assert.equal(t.relatedCalls()[0][1].text, `## S\n${'a'.repeat(6000)}`);
});

test('a passage is sent as text', async () => {
  const t = setup({ related: [answer([hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text({ text: '  table formats  ' }), `${CANDIDATES}\n[[Wiki/Iceberg]] — "a snippet"`);
  assert.deepEqual(t.relatedCalls()[0][1], { text: 'table formats' });
});

test('sections asked for: a heading link, a repeated heading by the note\'s link, and more asked for the target\'s own', async () => {
  const goals = { locator: { headings: ['Plan', 'Goals'], headingOrdinals: [1, 1] } };
  const repeated = { locator: { headings: ['Plan', 'Notes'], headingOrdinals: [1, 2] } };
  const t = setup({ related: [answer([hit('Projects/Plan.md', goals), hit('Projects/Plan.md', repeated)])] });
  assert.equal(await t.text({ note: '[[Wiki/Delta Lake]]', level: 'section' }), `${CANDIDATES}\n[[Projects/Plan#Goals]] — "a snippet"\n[[Projects/Plan]] — "a snippet"`);
  assert.equal(t.relatedCalls()[0][2].level, 'section');
  assert.equal(t.relatedCalls()[0][2].limit, 14, '10, one more, and three headings');
  const many = fakeVault({ notes: { 'Long.md': 'x' }, headings: { 'Long.md': Array.from({ length: 80 }, (_, i) => ({ text: `H${i}`, level: 2, line: 1 })) } });
  const big = setup({ vault: many });
  await big.run({ note: '[[Long]]', level: 'section', limit: 50 });
  assert.equal(big.relatedCalls()[0][2].limit, 100);
});

test('at most the limit after the target\'s own hits are dropped', async () => {
  const t = setup({ related: [answer([hit('Wiki/Delta Lake.md'), hit('a.md'), hit('b.md'), hit('c.md')])] });
  assert.equal(await t.text({ note: '[[Wiki/Delta Lake]]', limit: 2 }), `${CANDIDATES}\n[[a]] — "a snippet"\n[[b]] — "a snippet"`);
});

test('weaker matches: an empty answer with cut candidates asks exactly once more without the cutoff', async () => {
  const t = setup({ related: [answer([], { cut: 2 }), answer([hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text(), `${WEAKER}\n[[Wiki/Iceberg]] — "a snippet"`);
  assert.equal(t.relatedCalls().length, 2);
  assert.equal(t.relatedCalls()[1][2].relevance, 'all');
  const none = setup({ related: [answer([], { cut: 2 }), answer([], { cut: 3 }), answer([hit('a.md')])] });
  assert.equal(await none.text(), NONE);
  assert.equal(none.relatedCalls().length, 2);
});

test('a page written a moment ago: settle before related; an unsettled or partial index says so', async () => {
  const t = setup({ recent: ['Wiki/Delta Lake.md'], related: [answer([hit('Wiki/Iceberg.md')])] });
  await t.run();
  assert.deepEqual(t.index.calls.map((c) => c[0]), ['settle', 'related']);
  assert.deepEqual(t.index.calls[0], ['settle', ['Wiki/Delta Lake.md'], { timeoutMs: 2000 }]);
  const late = setup({ recent: ['a.md'], settle: { ok: false, reason: 'failed' }, related: [answer([hit('a.md')], { partial: true })] });
  assert.equal(await late.text({ text: 'x' }), `${CANDIDATES}\n${PARTIAL}\n${UNSETTLED}\n[[a]] — "a snippet"`);
});

test('hits outside the agent\'s read folders or in the Kinetic folder are dropped and never named', async () => {
  const t = setup({ agent: agentWith({ read: ['Wiki'] }), related: [answer([hit('Sources/Paper.md'), hit('Kinetic/agents/Curator.md'), hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text({ text: 'x' }), `${CANDIDATES}\n[[Wiki/Iceberg]] — "a snippet"`);
});

test('a narrow agent: the read folders reach Latent as its filter, so they do not use up the limit', async () => {
  const t = setup({ agent: agentWith({ read: ['Wiki'] }), related: [answer([])] });
  await t.run({ note: '[[Wiki/Delta Lake]]' });
  assert.deepEqual(t.relatedCalls()[0][2].where, { all: [notKinetic, { any: [{ folder: 'Wiki' }] }] });
});

test('a note Latent has not indexed yet is asked once more as its text', async () => {
  const t = setup({ related: [{ ok: false, reason: 'not-found' }, answer([hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text(), `${CANDIDATES}\n[[Wiki/Iceberg]] — "a snippet"`);
  assert.deepEqual(t.relatedCalls().map((c) => c[1]), [{ path: 'Wiki/Delta Lake.md' }, { text: NOTES['Wiki/Delta Lake.md'] }]);
  const empty = setup({ vault: fakeVault({ notes: { 'E.md': '' } }), related: [{ ok: false, reason: 'not-found' }] });
  assert.equal(await empty.text({ note: '[[E]]' }), NONE);
  assert.equal(empty.relatedCalls().length, 1);
});

test('a note the user excluded from Latent: one line, and its text is not sent', async () => {
  const t = setup({ related: [{ ok: false, reason: 'excluded' }] });
  assert.deepEqual(await t.run(), { ok: true, text: EXCLUDED });
  assert.equal(t.relatedCalls().length, 1);
  assert.equal(t.vault.readCount, 0);
});

test('a target that cannot be read is a plugin failure, and no path is logged above debug', async () => {
  const t = setup();
  t.vault.failRead = true;
  const result = await t.run({ note: '[[Wiki/Delta Lake#History]]' });
  assert.equal(result.reason, 'failed inside the plugin');
  assert.deepEqual(t.index.calls, []);
  const above = t.entries.filter((e) => e.level !== 'debug');
  assert.deepEqual(above.map((e) => e.text), ['vault_related_notes: reading the target note failed']);
});

test('log: a call at debug counts the hits and holds no passage, snippet or path', async () => {
  const hits = [hit('Projects/SecretA.md', { snippet: 'zebra' }), hit('Private/Wage.md'), hit('Projects/SecretB.md'), hit('Private/Wage2.md'), hit('Projects/SecretC.md'), hit('Projects/SecretD.md')];
  const t = setup({ folders: ['Projects'], related: [answer(hits)] });
  await t.run({ text: 'salary passage' });
  assert.deepEqual(lines(t.entries), [
    'debug vault-tools vault_related_notes: target text, level note: latent, 4 results of 6 hits (2 outside the scope, 0 from the target note), retry no, settle skipped in 0 ms, 0 ms',
  ]);
  assert.doesNotMatch(t.logText(), /salary|zebra|Secret|Wage/i);
});

test('log: a section call counts the target\'s own hits and the retry', async () => {
  const t = setup({ related: [answer([], { cut: 1 }), answer([hit('Wiki/Delta Lake.md'), hit('a.md')])] });
  await t.run({ note: '[[Wiki/Delta Lake#History]]', level: 'section' });
  assert.equal(lines(t.entries).at(-1), 'debug vault-tools vault_related_notes: target section, level section: latent, 1 results of 2 hits (0 outside the scope, 1 from the target note), retry yes, settle skipped in 0 ms, 0 ms');
});

test('log: a scope filter too large for Latent is noted with this tool\'s name', async () => {
  const t = setup({ folders: Array.from({ length: 70 }, (_, i) => `Secret${i}`) });
  await t.run({ text: 'x' });
  assert.equal(lines(t.entries)[0], 'debug vault-tools vault_related_notes: scope filter left out (74 filters)');
  assert.equal(t.relatedCalls()[0][2].where, undefined);
});

// ── 2.4 search scopes ────────────────────────────────────────────────────────

const LISTED = { ok: true, value: [{ name: 'wiki pages', usable: true }, { name: 'wiki sources', usable: true }, { name: 'private', usable: true }] };
const REFUSAL = 'Not a user decision: the plugin refused this call because ';
const scopedSetup = ({ search = ['wiki pages'], read = null, scopes = LISTED, ...options } = {}) =>
  setup({ agent: agentWith({ search, read }), scopes, ...options });
const named = (head, scope) => head.replace('(Latent)', `(Latent) in the search scope \`${scope}\``);

test('scope: the schema offers the agent\'s scopes and the description says so', () => {
  const { tool } = scopedSetup({ search: ['wiki pages', 'wiki sources'] });
  assert.deepEqual(tool.parameters.properties.scope, { type: 'string', enum: ['wiki pages', 'wiki sources'], description: 'The search scope to search in. Required: one of `wiki pages`, `wiki sources`.' });
  assert.equal(tool.description, `${DESCRIPTION} This agent searches inside its search scopes; a scope only narrows the notes you may read.`);
});

test('scope: one scope is the default; scope and read-scope filter both reach Latent and the head line names it', async () => {
  const t = scopedSetup({ read: ['Wiki'], related: [answer([hit('Wiki/Iceberg.md')])] });
  assert.equal(await t.text(), `${named(CANDIDATES, 'wiki pages')}\n[[Wiki/Iceberg]] — "a snippet"`);
  assert.deepEqual(t.index.calls.map((c) => c[0]), ['scopes', 'related']);
  assert.deepEqual(t.relatedCalls()[0][2], { limit: 11, level: 'note', where: { all: [notKinetic, { any: [{ folder: 'Wiki' }] }] }, scope: 'wiki pages' });
});

test('scope: several and none chosen is refused with the list; a chosen one is used', async () => {
  const t = scopedSetup({ search: ['wiki pages', 'wiki sources'] });
  const result = await t.run();
  assert.equal(result.forModel, `${REFUSAL}this agent has several search scopes and the call named none; call again with \`scope\` set to one of: \`wiki pages\`, \`wiki sources\`.`);
  assert.deepEqual(t.index.calls, []);
  assert.equal(lines(t.entries).at(-1), 'debug vault-tools vault_related_notes: scope refused (missing), 2 scopes');
  assert.equal(await t.text({ text: 'x', scope: 'Wiki Sources' }), named(NONE, 'wiki sources'));
  assert.equal(t.relatedCalls()[0][2].scope, 'wiki sources');
});

test('scope: not listed, unknown and unusable are refused naming the agent\'s scopes only, and nothing is looked up', async () => {
  const notListed = scopedSetup();
  assert.equal((await notListed.run({ text: 'x', scope: 'private' })).reason, 'refused: scope not listed');
  const unknown = scopedSetup({ search: ['wiki pages', 'wiki drafts'] });
  const result = await unknown.run({ text: 'x', scope: 'wiki drafts' });
  assert.equal(result.reason, 'refused: scope unusable');
  assert.doesNotMatch(result.forModel, /private|wiki sources/);
  const unusable = scopedSetup({ scopes: { ok: true, value: [{ name: 'wiki pages', usable: false }] } });
  assert.equal((await unusable.run({ text: 'x' })).reason, 'refused: scope unusable');
  for (const t of [notListed, unknown, unusable]) assert.deepEqual(t.relatedCalls(), []);
});

test('scope: a Latent without search scopes, or that cannot list them, says so and looks nothing up', async () => {
  for (const [reason, why, field] of [
    ['unsupported', 'this version of Latent has no search scopes.', 'no scopes'],
    ['failed', 'Latent could not list its search scopes.', 'scopes failed'],
  ]) {
    const t = scopedSetup({ scopes: { ok: false, reason } });
    assert.deepEqual(await t.run(), { ok: true, text: `Search scope \`wiki pages\` not applied: ${why} Use vault_search_notes, which searches every note you may read.` });
    assert.deepEqual(t.relatedCalls(), []);
    assert.equal(lines(t.entries).at(-1),
      `debug vault-tools vault_related_notes: target note, level note: unavailable (scope not applied), 0 results of 0 hits (0 outside the scope, 0 from the target note), retry no, settle skipped in 0 ms, scope not applied (${field}) of 1 scopes, 0 ms`);
  }
});

test('scope: "Chat" has no scope argument and an extra one is ignored', async () => {
  const t = setup();
  assert.equal('scope' in t.tool.parameters.properties, false);
  await t.run({ text: 'x', scope: 'private' });
  assert.deepEqual(t.index.calls.map((c) => c[0]), ['related']);
  assert.equal('scope' in t.relatedCalls()[0][2], false);
});

test('scope: the log says how the scope was taken, never which', async () => {
  const chosen = scopedSetup({ search: ['wiki pages', 'wiki sources'] });
  await chosen.run({ text: 'x', scope: 'wiki pages' });
  assert.match(lines(chosen.entries)[0], /, scope chosen of 2 scopes, 0 ms$/);
  const byDefault = scopedSetup();
  await byDefault.run({ text: 'x' });
  assert.match(lines(byDefault.entries)[0], /, scope default of 1 scopes, 0 ms$/);
  const indexing = scopedSetup({ status: ready({ state: 'indexing' }) });
  assert.equal(await indexing.text({ text: 'x' }), notReady('Latent is still indexing.'));
  assert.match(lines(indexing.entries)[0], /, scope not applied \(indexing\) of 1 scopes, 0 ms$/);
  for (const t of [chosen, byDefault, indexing]) assert.doesNotMatch(t.logText(), /wiki/);
});
