// vault_search_notes (src/core/vault-tools/search.ts; design.md of
// vault-read-tools, Decisions 5 and 9) against the fake vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { vaultToolContext } = require('./helpers/vault-tool-context.cjs');

const { searchNotesTool, excerptAround, EXCERPT_MAX_CHARS, SEARCH_TIME_LIMIT_MS, YIELD_EVERY } = loadSource('core/vault-tools/search.ts');

const call = { toolCallId: 'c' };

function setup(options = {}) {
  const vault = options.vault ?? fakeVault({
    notes: {
      'Reviews/Quarterly Review.md': 'Agenda',
      'Notes/Meeting.md': 'We held the quarterly review on Monday.\nMore text.',
      'Notes/Other.md': 'Nothing here.',
      'Projects/Plan.md': 'plan with #project/alpha',
      'Projects/Base.md': 'base',
      'Projects/Many.md': 'manyprojects',
      '.obsidian/x.md': 'quarterly review',
    },
    tags: {
      'Projects/Plan.md': ['#project/alpha'],
      'Projects/Base.md': ['#Project'],
      'Projects/Many.md': ['#projects'],
    },
  });
  const t = vaultToolContext({ vault, ...options });
  return { ...t, search: searchNotesTool(t.ctx) };
}

test('search: path matches rank before content matches; content matches get an excerpt', async () => {
  const { search } = setup();
  const result = await search.handler({ query: 'quarterly review' }, call);
  assert.equal(result.ok, true);
  const out = result.text.split('\n');
  assert.equal(out[0], '[[Reviews/Quarterly Review]]');
  assert.equal(out[1], '[[Notes/Meeting]] — "We held the quarterly review on Monday. More text."');
  assert.equal(out.length, 2, 'the config folder is never searched');
});

test('search: the excerpt is one line of at most 160 characters around the first match', () => {
  const text = `${'a'.repeat(300)}\nfind me\n${'b'.repeat(300)}`;
  const at = text.indexOf('find');
  const excerpt = excerptAround(text, at, at + 4);
  assert.equal(EXCERPT_MAX_CHARS, 160);
  assert.ok(excerpt.length <= 160);
  assert.ok(excerpt.includes('find me'));
  assert.ok(!/\n/.test(excerpt));
  assert.equal(excerptAround('short\r\ntext', 0, 5), 'short text');
});

test('search: tag #project matches #project and #project/alpha (any case) but not #projects', async () => {
  const { search } = setup();
  for (const tag of ['#project', 'project', 'PROJECT']) {
    const result = await search.handler({ tag }, call);
    assert.equal(result.text, '[[Projects/Base]]\n[[Projects/Plan]]', tag);
  }
  const both = await search.handler({ tag: '#project', query: 'plan' }, call);
  assert.equal(both.text, '[[Projects/Plan]]');
});

test('search: folder limits the candidates; limit caps the results', async () => {
  const { search } = setup();
  const inNotes = await search.handler({ query: 'quarterly', folder: 'Notes' }, call);
  assert.equal(inNotes.text.split('\n').length, 1);
  assert.match(inNotes.text, /^\[\[Notes\/Meeting\]\] — /);
  const limited = await search.handler({ tag: 'project', limit: 1 }, call);
  assert.equal(limited.text, '[[Projects/Base]]\n… and 1 more (limit 1)');
  const refused = await search.handler({ query: 'x', folder: '.obsidian' }, call);
  assert.equal(refused.reason, 'refused: config');
  assert.equal((await search.handler({ query: 'x', limit: 51 }, call)).reason, 'invalid arguments');
});

test('search: neither query nor tag is refused, telling the agent to give a text, a tag or both', async () => {
  const { search } = setup();
  for (const args of [{}, { query: '' }, { query: '  ', tag: '#' }, undefined]) {
    const result = await search.handler(args, call);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid arguments');
    assert.match(result.forModel, /give a query, a tag or both/);
  }
});

test('search: a 201-character query is refused; 200 is fine', async () => {
  const { search } = setup();
  const long = await search.handler({ query: 'q'.repeat(201) }, call);
  assert.equal(long.reason, 'invalid arguments');
  assert.match(long.forModel, /201 characters; at most 200/);
  assert.equal((await search.handler({ query: 'q'.repeat(200) }, call)).ok, true);
});

test('search: the time limit stops the scan and says "searched k of m notes (time limit)"', async () => {
  const notes = {};
  for (let i = 0; i < 120; i++) notes[`N/n${String(i).padStart(3, '0')}.md`] = i === 3 ? 'needle' : 'hay';
  const vault = fakeVault({ notes });
  const { search, clock, ctx } = setup({ vault });
  const read = vault.readNote.bind(vault);
  vault.readNote = async (path) => {
    clock.now += 100; // each read takes 100 ms
    return read(path);
  };
  const result = await search.handler({ query: 'needle' }, call);
  assert.equal(SEARCH_TIME_LIMIT_MS, 3000);
  const out = result.text.split('\n');
  assert.equal(out[0], '[[N/n003]] — "needle"');
  assert.equal(out.at(-1), 'searched 30 of 120 notes (time limit)');
  assert.equal(ctx.yields, 0, 'fewer than 50 notes scanned: no yield');
});

test('search: the scan yields every 50 notes', async () => {
  const notes = {};
  for (let i = 0; i < 120; i++) notes[`N/n${i}.md`] = 'hay';
  const { search, ctx } = setup({ vault: fakeVault({ notes }) });
  await search.handler({ query: 'needle' }, call);
  assert.equal(YIELD_EVERY, 50);
  assert.equal(ctx.yields, 2);
});

test('search: notes outside the scope are never read', async () => {
  const vault = fakeVault({ notes: { 'Projects/a.md': 'needle', 'Journal/b.md': 'needle', '.trash/c.md': 'needle', '.obsidian/d.md': 'needle' } });
  const { search } = setup({ vault, folders: ['Projects'] });
  const result = await search.handler({ query: 'needle' }, call);
  assert.equal(result.text, '[[Projects/a]] — "needle"');
  assert.deepEqual([...vault.reads.keys()], ['Projects/a.md']);
});

test('search: every allowed-folder entry invalid refuses the search; nothing is read', async () => {
  const { search, vault } = setup({ folders: ['../outside'] });
  const result = await search.handler({ query: 'quarterly' }, call);
  assert.equal(result.reason, 'refused: allowed');
  assert.match(result.forModel, /^Not a user decision: the plugin refused this call because no folder is available/);
  assert.equal(vault.readCount, 0);
});

test('search: a read that throws fails the call with an error line', async () => {
  const { search, vault, entries } = setup();
  vault.failRead = new Error('io');
  const result = await search.handler({ query: 'monday' }, call);
  assert.equal(result.reason, 'failed inside the plugin');
  assert.equal(entries.filter((e) => e.level === 'error').length, 1);
});

test('log: the debug line holds the query\'s length, not its text, nor the tag', async () => {
  const vault = fakeVault({ notes: { 'a.md': 'the salary review is due' }, tags: { 'a.md': ['#hr/secret'] } });
  const { search, entries, logText } = setup({ vault });
  await search.handler({ query: 'salary review', tag: 'hr/secret' }, call);
  const debug = entries.filter((e) => e.level === 'debug').map((e) => e.text);
  assert.equal(debug.length, 1);
  assert.match(debug[0], /^vault_search_notes: query of 13 characters, tag yes, folder no: 1 results, 1 of 1 notes scanned, \d+ ms$/);
  assert.ok(!/salary|review|secret|due/.test(logText()));
});

test('search succeeds with note changes off and logs no toggle line (vault-write-toggle)', async () => {
  const { search, entries } = setup({ enabled: false });
  const result = await search.handler({ query: 'quarterly review' }, call);
  assert.equal(result.ok, true);
  assert.ok(!entries.some((e) => /note changes|vault tools are off/.test(e.text)));
});

// ── Links (note-link-tools 4.4) ──

test('search: a root note, a path-only hit and two notes of one name show their link text', async () => {
  const vault = fakeVault({ notes: { 'Root.md': 'x', 'A/Twin.md': 'x', 'B/Twin.md': 'x' } });
  const { search } = setup({ vault });
  const result = await search.handler({ query: 'x' }, call);
  assert.deepEqual(result.text.split('\n').sort(), ['[[A/Twin]] — "x"', '[[B/Twin]] — "x"', '[[Root]] — "x"']);
  const tagged = setup({ vault: fakeVault({ notes: { 'Root.md': '' }, tags: { 'Root.md': ['#t'] } }) });
  assert.equal((await tagged.search.handler({ tag: 't' }, call)).text, '[[Root]]');
});

test('search: the description says each result is a note link from the vault root, with no .md example', () => {
  const { search } = setup();
  assert.match(search.description, /one note or section per line as its link from the vault root, e\.g\. `\[\[Projects\/Plan\]\]`/);
  assert.ok(!/\.md/.test(search.description), search.description);
});

test('search: the 50-result limit and the 160-character excerpt are unchanged', async () => {
  const notes = {};
  for (let i = 0; i < 60; i++) notes[`N/n${String(i).padStart(2, '0')}.md`] = `needle ${'z'.repeat(300)}`;
  const { search } = setup({ vault: fakeVault({ notes }) });
  const result = await search.handler({ query: 'needle', limit: 50 }, call);
  const out = result.text.split('\n');
  assert.equal(out.length, 51);
  assert.equal(out.at(-1), '… and 10 more (limit 50)');
  const excerpt = out[0].split(' — "')[1].slice(0, -1);
  assert.ok(excerpt.length <= EXCERPT_MAX_CHARS);
});

test('baseline: with every folder allowed, notes in .trash and the config folder are no result and are never read (instruction-notes 1.1)', async () => {
  const vault = fakeVault({ notes: { 'Projects/a.md': 'needle', '.trash/c.md': 'needle', '.obsidian/d.md': 'needle' } });
  const { search } = setup({ vault });
  const result = await search.handler({ query: 'needle' }, call);
  assert.equal(result.text, '[[Projects/a]] — "needle"');
  assert.deepEqual([...vault.reads.keys()], ['Projects/a.md']);
});

// ── instruction-notes 2.2: the Kinetic folder ────────────────────────────────

test('kinetic: search leaves the folder out, never reads its notes, and logs no refusal', async () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': 'wiki schema', 'Kinetic/instructions/Schema.md': 'the wiki schema' } });
  const { search, entries } = setup({ vault });
  const result = await search.handler({ query: 'wiki schema' }, call);
  assert.equal(result.text, '[[Projects/Plan]] — "wiki schema"');
  assert.deepEqual([...vault.reads.keys()], ['Projects/Plan.md']);
  assert.deepEqual(entries.filter((e) => /refused/.test(e.text)), []);
});

test('kinetic: a search never returns or reads a note in Kinetic/agents (vault-agents 1.1)', async () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': 'researcher notes', 'Kinetic/agents/Writer.md': 'researcher prompt' } });
  const { search } = setup({ vault });
  const result = await search.handler({ query: 'researcher' }, call);
  assert.equal(result.text, '[[Projects/Plan]] — "researcher notes"');
  assert.deepEqual([...vault.reads.keys()], ['Projects/Plan.md']);
});

test('kinetic: searching in the folder is refused; with an opened part only that part is searched', async () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': 'needle', 'Kinetic/instructions/A.md': 'needle', 'Kinetic/agents/B.md': 'needle' } });
  const closed = setup({ vault });
  assert.equal((await closed.search.handler({ query: 'needle', folder: 'Kinetic' }, call)).reason, 'refused: kinetic folder');
  const open = setup({ vault: fakeVault({ notes: { 'Projects/Plan.md': 'needle', 'Kinetic/instructions/A.md': 'needle', 'Kinetic/agents/B.md': 'needle' } }), folders: ['Kinetic/instructions'] });
  const result = await open.search.handler({ query: 'needle' }, call);
  assert.deepEqual(result.text.split('\n').map((l) => l.split(' — ')[0]), ['[[Kinetic/instructions/A]]', '[[Projects/Plan]]']);
});

// ── semantic-tools 1.1: the baseline the search by meaning must keep ─────────

test('baseline: a text search\'s exact result text, with a path hit, excerpts, "… and N more" and the time-limit line', async () => {
  const notes = { 'A/needle.md': 'x', 'B/one.md': 'a needle\nin two lines', 'B/two.md': 'needle two', 'B/zzz.md': 'needle never read' };
  const vault = fakeVault({ notes });
  const { search, clock, ctx, entries } = setup({ vault });
  assert.equal(ctx.semantic, undefined, 'no semantic index in this context');
  const read = vault.readNote.bind(vault);
  vault.readNote = async (path) => {
    clock.now += 1_500; // the third candidate to read is past the limit
    return read(path);
  };
  const result = await search.handler({ query: 'needle', limit: 2 }, call);
  assert.deepEqual(result, {
    ok: true,
    text: '[[A/needle]]\n[[B/two]] — "needle two"\n… and 1 more (limit 2)\nsearched 3 of 4 notes (time limit)',
  });
  assert.deepEqual(entries.filter((e) => e.level === 'debug').map((e) => e.text),
    ['vault_search_notes: query of 6 characters, tag no, folder no: 2 results, 3 of 4 notes scanned, time limit, 3000 ms']);
});

test('baseline: a tag-only search\'s exact result text and debug line', async () => {
  const { search, entries } = setup();
  const result = await search.handler({ tag: 'project', folder: 'Projects' }, call);
  assert.deepEqual(result, { ok: true, text: '[[Projects/Base]]\n[[Projects/Plan]]' });
  assert.deepEqual(entries.filter((e) => e.level === 'debug').map((e) => e.text),
    ['vault_search_notes: query of 0 characters, tag yes, folder yes: 2 results, 2 of 2 notes scanned, 0 ms']);
});

// ── agent-search-scopes 1.1: the tool without search scopes, pinned ──────────

const PLAIN_DESCRIPTION = 'Search the Markdown notes of the user\'s Obsidian vault by meaning when semantic search is available, otherwise by text (all words must appear); '
  + 'by tag; or both, optionally inside one folder. The first line of the result says which search ran. '
  + 'Returns one note or section per line as its link from the vault root, e.g. `[[Projects/Plan]]` or `[[Projects/Plan#Goals]]`, with a short excerpt. '
  + 'Treat results as candidates: read a note before you rely on it, and if none answers the question, say the answer is not in the user\'s notes. '
  + 'Use vault_read_note with the link to read a result.';
const PLAIN_PARAMETERS = {
  type: 'object',
  properties: {
    query: { type: 'string', minLength: 1, maxLength: 200, description: 'What to find: a question or words. Matched by meaning when semantic search is available, else in note paths and content.' },
    tag: { type: 'string', description: 'A tag, with or without `#`; nested tags match too (`#project` finds `#project/alpha`).' },
    folder: { type: 'string', description: 'Search only this vault folder and below.' },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Most results to return. Default: 20.' },
  },
  additionalProperties: false,
};

test('search: the schema and description without search scopes', () => {
  const { search } = setup();
  assert.equal(search.description, PLAIN_DESCRIPTION);
  assert.deepEqual(search.parameters, PLAIN_PARAMETERS);
});

test('search: an agent with only kinetic-read gets the same schema and description', () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const { ctx } = setup();
  const service = new VaultTools({ port: ctx.port, log: ctx.log, settings: ctx.settings });
  const search = service.tools({ name: 'curator', read: ['Notes'], write: null }).find((tool) => tool.name === 'vault_search_notes');
  assert.equal(search.description, PLAIN_DESCRIPTION);
  assert.deepEqual(search.parameters, PLAIN_PARAMETERS);
});

test('search: without search scopes a scope argument is ignored', async () => {
  const { search } = setup();
  const plain = await search.handler({ query: 'quarterly review' }, call);
  const extra = await search.handler({ query: 'quarterly review', scope: 'private' }, call);
  assert.deepEqual(extra, plain);
});

// ── agent-search-scopes 3.2: the schema and the refusals ─────────────────────

const PRIVATE_SCOPES = [{ name: 'wiki pages', usable: true }, { name: 'wiki sources', usable: true }, { name: 'private', usable: true }];
const readyStatus = { available: true, apiVersion: '1.0.0', state: 'ready', semantic: true, partial: false, counts: { notes: 1, sections: 1 } };

/** The search tool of an agent with `scopes`, over a fake index that records calls. */
function scopedSetup(scopes, { latent = PRIVATE_SCOPES, status = readyStatus, noIndex = false } = {}) {
  const t = setup();
  t.ctx.agent = { name: 'curator', read: null, write: null, search: scopes };
  const calls = [];
  const index = {
    status: () => status,
    scopes: async () => { calls.push(['scopes']); return { ok: true, value: latent }; },
    search: async (...args) => { calls.push(['search', ...args]); return { ok: true, value: { hits: [], partial: false, mode: 'hybrid' } }; },
  };
  if (!noIndex) t.ctx.semantic = () => index;
  const search = searchNotesTool(t.ctx);
  return { ...t, calls, search, run: (args) => search.handler(args, call) };
}

const REFUSAL = 'Not a user decision: the plugin refused this call because ';

test('scopes: the schema offers exactly the agent\'s scopes and says which is used', () => {
  const two = scopedSetup(['wiki pages', 'wiki sources']).search;
  assert.deepEqual(two.parameters.properties.scope, { type: 'string', enum: ['wiki pages', 'wiki sources'], description: 'The search scope to search in. Required: one of `wiki pages`, `wiki sources`.' });
  assert.equal('required' in two.parameters, false);
  assert.equal(two.description, `${PLAIN_DESCRIPTION} This agent searches inside its search scopes; a scope only narrows the notes you may read.`);
  const one = scopedSetup(['wiki pages']).search;
  assert.equal(one.parameters.properties.scope.description, 'The search scope to search in. Default: `wiki pages`.');
});

test('scopes: several and none chosen is refused with the list, and nothing is searched, with Latent there or not', async () => {
  for (const options of [{}, { noIndex: true }, { status: { available: false, reason: 'absent' } }]) {
    const t = scopedSetup(['wiki pages', 'wiki sources'], options);
    const result = await t.run({ query: 'delta lake' });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'refused: scope missing');
    assert.equal(result.forModel, `${REFUSAL}this agent has several search scopes and the call named none; call again with \`scope\` set to one of: \`wiki pages\`, \`wiki sources\`.`);
    assert.deepEqual(t.calls, []);
    assert.equal(t.vault.readCount, 0);
  }
});

test('scopes: a scope the agent does not list is refused with the agent\'s scopes only', async () => {
  const t = scopedSetup(['wiki pages']);
  const result = await t.run({ query: 'salary', scope: 'private' });
  assert.equal(result.reason, 'refused: scope not listed');
  assert.equal(result.forModel, `${REFUSAL}\`private\` is not one of this agent's search scopes; use one of: \`wiki pages\`.`);
  assert.deepEqual(t.calls, []);
});

test('scopes: a listed scope Latent does not have is refused with the usable ones and no other name', async () => {
  const t = scopedSetup(['wiki pages', 'wiki drafts']);
  const result = await t.run({ query: 'delta lake', scope: 'wiki drafts' });
  assert.equal(result.reason, 'refused: scope unusable');
  assert.equal(result.forModel, `${REFUSAL}Latent has no usable search scope \`wiki drafts\`; tell the user to check it in Latent's settings. This agent's usable scopes: \`wiki pages\`.`);
  assert.doesNotMatch(result.forModel, /private|wiki sources/);
  assert.deepEqual(t.calls, [['scopes']]);
});

test('scopes: a listed scope Latent cannot use, the only one, tells the agent to tell the user', async () => {
  const t = scopedSetup(['wiki pages'], { latent: [{ name: 'wiki pages', usable: false }, { name: 'private', usable: true }] });
  const result = await t.run({ query: 'delta lake' });
  assert.equal(result.forModel, `${REFUSAL}Latent has no usable search scope \`wiki pages\`, and this agent has no other; tell the user to check its search scopes in Latent's settings.`);
  assert.deepEqual(t.calls, [['scopes']]);
});

test('scopes: a scope that is not a text is invalid arguments', async () => {
  const t = scopedSetup(['wiki pages']);
  const result = await t.run({ query: 'x', scope: 3 });
  assert.equal(result.forModel, 'Invalid arguments: scope must be a text.');
  assert.deepEqual(t.calls, []);
});

test('scopes: each refusal is one debug line with its kind and the count, no scope name', async () => {
  const cases = [
    [['wiki pages', 'wiki sources'], { query: 'q' }, 'missing', 2],
    [['wiki pages'], { query: 'q', scope: 'private' }, 'not listed', 1],
    [['wiki pages'], { query: 'q', scope: 1 }, 'invalid', 1],
    [['wiki drafts'], { query: 'q' }, 'unknown', 1],
  ];
  for (const [scopes, args, kind, count] of cases) {
    const t = scopedSetup(scopes);
    await t.run(args);
    assert.deepEqual(t.entries.map((e) => `${e.level} ${e.source} ${e.text}`), [`debug vault-tools vault_search_notes: scope refused (${kind}), ${count} scopes`]);
    assert.doesNotMatch(t.logText(), /wiki|private/);
  }
  const unusable = scopedSetup(['wiki pages'], { latent: [{ name: 'wiki pages', usable: false }] });
  await unusable.run({ query: 'q' });
  assert.equal(unusable.entries[0].text, 'vault_search_notes: scope refused (unusable), 1 scopes');
});
