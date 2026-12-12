// The agent registry (vault-agents 3.2; design.md Q2 and the log points) on a fake vault and a fake watcher.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { AgentRegistry, fnv1a } = loadSource('core/custom-agents/registry.ts');
const { CHAT_BUILTIN_TOOL_NAMES } = loadSource('adapters/sdk/permissions.ts');

const note = (front, body = 'Do the work.') => `---\n${front}\n---\n${body}`;
const GOOD = 'description: d\ntools: [read]';

function setup({ notes = {}, models = null, kinetic = 'Kinetic' } = {}) {
  const vault = fakeVault({ notes });
  const failing = new Set();
  const gate = { hold: null, reads: 0 };
  const view = {
    notes: () => vault.notes(),
    readNote: async (path) => {
      gate.reads++;
      if (gate.hold) await gate.hold;
      if (failing.has(path)) throw new Error(`cannot read ${path}`);
      return vault.readNote(path);
    },
    frontmatter: (text) => vault.frontmatter(text),
    withoutFrontmatter: (text) => vault.withoutFrontmatter(text),
  };
  const watch = {
    subscriptions: [],
    watch(filter, listener) {
      const subscription = { filter, listener, stopped: false };
      watch.subscriptions.push(subscription);
      return () => { subscription.stopped = true; };
    },
    deliver(changes) {
      for (const s of watch.subscriptions) {
        if (s.stopped) continue;
        const accepted = changes.filter((c) => s.filter(c.path) || (c.oldPath !== undefined && s.filter(c.oldPath)));
        if (accepted.length > 0) s.listener(accepted);
      }
    },
  };
  const { logger, entries } = recordingLogger();
  const state = { kinetic, models };
  const registry = new AgentRegistry({
    vault: view,
    watch,
    kineticFolder: () => state.kinetic,
    builtinTools: new Set(CHAT_BUILTIN_TOOL_NAMES),
    models: () => state.models,
    log: logger.forSource('custom-agents'),
  });
  const reloads = [];
  registry.onChange(() => reloads.push(registry.snapshot().all.length));
  const lines = (level) => entries.filter((e) => e.source === 'custom-agents' && (!level || e.level === level)).map((e) => e.text);
  return { registry, vault, watch, entries, state, failing, gate, reloads, lines };
}

const load = async (ctx) => { ctx.registry.reload({ kind: 'load' }); await ctx.registry.settled(); };
const names = (registry) => registry.snapshot().valid.map((n) => n.definition.name);

test('a load reads the notes in the agents folder: valid agents and invalid notes with reasons, in path order', async () => {
  const ctx = setup({ notes: {
    'Kinetic/agents/Writer.md': note(GOOD),
    'Kinetic/agents/Draft.md': note('description: d'),
    'Kinetic/agents/a/Reviewer.agent.md': note('tools: [read, search]'),
    'Kinetic/instructions/Rules.md': 'rules',
    'Projects/Agent.agent.md': note(GOOD),
  } });
  assert.deepEqual(ctx.registry.snapshot().all, [], 'empty before the first pass');
  await load(ctx);
  assert.deepEqual(ctx.registry.snapshot().all.map((n) => [n.path, n.status]), [
    ['Kinetic/agents/Draft.md', 'invalid'], ['Kinetic/agents/Writer.md', 'valid'], ['Kinetic/agents/a/Reviewer.agent.md', 'valid'],
  ]);
  assert.deepEqual(ctx.registry.agents().map((a) => a.name), ['writer', 'reviewer']);
  assert.deepEqual(ctx.registry.snapshot().invalid[0].reason, { kind: 'no-tools' });
  assert.deepEqual(ctx.reloads, [3]);
});

test('a batch adds, edits and deletes notes: the next snapshot follows', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Writer.md': note(GOOD), 'Kinetic/agents/Old.md': note(GOOD) } });
  await load(ctx);
  assert.deepEqual(names(ctx.registry), ['old', 'writer']);
  ctx.vault.setText('Kinetic/agents/New.md', note(GOOD));
  ctx.vault.setText('Kinetic/agents/Writer.md', note('description: d\ntools: [read]\nmodel: gpt-5'));
  ctx.vault.remove('Kinetic/agents/Old.md');
  ctx.watch.deliver([
    { event: 'create', path: 'Kinetic/agents/New.md' },
    { event: 'modify', path: 'Kinetic/agents/Writer.md' },
    { event: 'delete', path: 'Kinetic/agents/Old.md' },
  ]);
  await ctx.registry.settled();
  assert.deepEqual(names(ctx.registry), ['new', 'writer']);
  assert.equal(ctx.registry.snapshot().valid[1].definition.model, 'gpt-5');
});

test('the watcher subscription accepts agent paths and reads the folder live; a rename passes on either path', async () => {
  const ctx = setup();
  assert.equal(ctx.watch.subscriptions.length, 1);
  const { filter } = ctx.watch.subscriptions[0];
  assert.equal(filter('Kinetic/agents/A.md'), true);
  assert.equal(filter('Kinetic/instructions/A.md'), false);
  ctx.state.kinetic = 'Config/Agent';
  assert.equal(filter('Kinetic/agents/A.md'), false);
  assert.equal(filter('Config/Agent/agents/A.md'), true);
});

test('an unchanged note on a second pass logs nothing at warn', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Draft.md': note('description: d\ncolor: red'), 'Kinetic/agents/Writer.md': note('tools: [read, execute]') } });
  await load(ctx);
  const first = ctx.lines('warn');
  assert.equal(first.length, 4, first.join('\n'));
  await load(ctx);
  assert.deepEqual(ctx.lines('warn'), first, 'no new warning');
});

test('the warning lines: invalid note, dropped tool, ignored field, missing description; paths and names only', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Draft.md': note('description: d\ncolor: red'), 'Kinetic/agents/Writer.md': note('tools: [read, execute]') } });
  await load(ctx);
  assert.deepEqual(ctx.lines('warn').sort(), [
    'Agent note field ignored {"path":"Kinetic/agents/Draft.md","field":"color"}',
    'Agent note has no description {"path":"Kinetic/agents/Writer.md"}',
    'Agent note is invalid {"path":"Kinetic/agents/Draft.md","reason":"no-tools"}',
    'Agent note tool dropped {"path":"Kinetic/agents/Writer.md","tool":"execute"}',
  ]);
});

test('an edited note that is still invalid warns again; a deleted and re-created one too', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Draft.md': note('description: d') } });
  await load(ctx);
  const invalid = () => ctx.lines('warn').filter((l) => l.startsWith('Agent note is invalid')).length;
  assert.equal(invalid(), 1);
  ctx.vault.setText('Kinetic/agents/Draft.md', note('description: edited'));
  ctx.watch.deliver([{ event: 'modify', path: 'Kinetic/agents/Draft.md' }]);
  await ctx.registry.settled();
  assert.equal(invalid(), 2, 'edited, still invalid');
  ctx.watch.deliver([{ event: 'modify', path: 'Kinetic/agents/Draft.md' }]);
  await ctx.registry.settled();
  assert.equal(invalid(), 2, 'saved without a change: no repeat');
  ctx.vault.remove('Kinetic/agents/Draft.md');
  ctx.watch.deliver([{ event: 'delete', path: 'Kinetic/agents/Draft.md' }]);
  await ctx.registry.settled();
  ctx.vault.setText('Kinetic/agents/Draft.md', note('description: edited'));
  ctx.watch.deliver([{ event: 'create', path: 'Kinetic/agents/Draft.md' }]);
  await ctx.registry.settled();
  assert.equal(invalid(), 3, 'deleted and re-created with the same text');
});

test('a note that becomes valid and then invalid again warns again', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Draft.md': note('description: d') } });
  await load(ctx);
  ctx.vault.setText('Kinetic/agents/Draft.md', note(GOOD));
  ctx.watch.deliver([{ event: 'modify', path: 'Kinetic/agents/Draft.md' }]);
  await ctx.registry.settled();
  assert.deepEqual(names(ctx.registry), ['draft']);
  ctx.vault.setText('Kinetic/agents/Draft.md', note('description: d'));
  ctx.watch.deliver([{ event: 'modify', path: 'Kinetic/agents/Draft.md' }]);
  await ctx.registry.settled();
  assert.equal(ctx.lines('warn').filter((l) => l.startsWith('Agent note is invalid')).length, 2);
});

test('a clash warns with the winning path; when the winner goes, the other note takes the name and no longer warns', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/a/Writer.md': note(GOOD), 'Kinetic/agents/b/Writer.md': note(GOOD) } });
  await load(ctx);
  assert.deepEqual(ctx.lines('warn'), ['Agent note is invalid {"path":"Kinetic/agents/b/Writer.md","reason":"name-taken","name":"writer","winner":"Kinetic/agents/a/Writer.md"}']);
  ctx.vault.remove('Kinetic/agents/a/Writer.md');
  ctx.watch.deliver([{ event: 'delete', path: 'Kinetic/agents/a/Writer.md' }]);
  await ctx.registry.settled();
  assert.deepEqual(ctx.registry.snapshot().valid.map((n) => n.path), ['Kinetic/agents/b/Writer.md']);
  assert.equal(ctx.lines('warn').length, 1);
});

test('a read error gives one error line with the path and the error as details; the other notes stay valid; no repeat while it keeps failing', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Bad.md': note(GOOD), 'Kinetic/agents/Good.md': note(GOOD) } });
  ctx.failing.add('Kinetic/agents/Bad.md');
  await load(ctx);
  assert.deepEqual(names(ctx.registry), ['good']);
  assert.deepEqual(ctx.registry.snapshot().invalid.map((n) => [n.path, n.reason.kind]), [['Kinetic/agents/Bad.md', 'unreadable-note']]);
  const errors = ctx.lines('error');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^Agent note could not be read \{"path":"Kinetic\/agents\/Bad\.md"\} Error: cannot read Kinetic\/agents\/Bad\.md/);
  assert.equal(ctx.lines('warn').length, 0, 'the unreadable note adds no invalid warning');
  await load(ctx);
  assert.equal(ctx.lines('error').length, 1, 'still failing: not logged again');
  ctx.failing.clear();
  await load(ctx);
  assert.deepEqual(names(ctx.registry), ['bad', 'good']);
});

test('"Kinetic folder" changed: only the notes of the new folder are read', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Old.md': note(GOOD), 'Config/Agent/agents/Writer.md': note(GOOD) } });
  await load(ctx);
  assert.deepEqual(names(ctx.registry), ['old']);
  ctx.state.kinetic = 'Config/Agent';
  ctx.registry.reload({ kind: 'kinetic folder' });
  await ctx.registry.settled();
  assert.deepEqual(names(ctx.registry), ['writer']);
});

test('settled() waits for a queued pass; requests during a pass collapse into exactly one more', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Writer.md': note(GOOD) } });
  let release;
  ctx.gate.hold = new Promise((resolve) => { release = resolve; });
  ctx.registry.reload({ kind: 'load' });
  ctx.registry.reload({ kind: 'batch', changes: [{ event: 'modify', path: 'Kinetic/agents/Writer.md' }] });
  ctx.registry.reload({ kind: 'batch', changes: [{ event: 'create', path: 'Kinetic/agents/Other.md' }] });
  let done = false;
  const settled = ctx.registry.settled().then(() => { done = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false, 'a pass is held');
  ctx.gate.hold = null;
  release();
  await settled;
  assert.equal(ctx.reloads.length, 2, 'the first pass and one queued pass');
  assert.equal(ctx.gate.reads, 2, 'one note read in each pass');
  assert.deepEqual(names(ctx.registry), ['writer']);
  const debug = ctx.lines('debug');
  assert.equal(debug.length, 2);
  assert.equal(debug[1], 'Agent notes reloaded {"trigger":"batch","changes":[{"event":"modify","path":"Kinetic/agents/Writer.md"},{"event":"create","path":"Kinetic/agents/Other.md"}],"valid":1,"invalid":0}');
});

test('settled() resolves at once when nothing runs', async () => {
  const ctx = setup();
  await ctx.registry.settled();
  assert.deepEqual(ctx.reloads, []);
});

test('the debug reload line names the trigger and the counts', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Writer.md': note(GOOD), 'Kinetic/agents/Draft.md': note('description: d') } });
  await load(ctx);
  assert.deepEqual(ctx.lines('debug'), ['Agent notes reloaded {"trigger":"load","changes":[],"valid":1,"invalid":1}']);
});

test('a model not in the known list warns once per version; an unknown list (null) does not; a list that arrives later checks it once', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Writer.md': note('description: d\ntools: []\nmodel: not-a-model') } });
  await load(ctx);
  assert.equal(ctx.lines('warn').length, 0, 'catalog unknown');
  ctx.state.models = ['gpt-5', 'auto'];
  await load(ctx);
  assert.deepEqual(ctx.lines('warn'), ['Agent note model not offered {"path":"Kinetic/agents/Writer.md","model":"not-a-model"}']);
  await load(ctx);
  assert.equal(ctx.lines('warn').length, 1, 'once');
  assert.equal(ctx.registry.snapshot().valid.length, 1, 'still valid, passed as a preference');
});

test('a listed model does not warn', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Writer.md': note('description: d\ntools: []\nmodel: gpt-5') }, models: ['gpt-5'] });
  await load(ctx);
  assert.equal(ctx.lines('warn').length, 0);
});

test('no log line holds a note\'s body, prompt or description', async () => {
  const ctx = setup({ notes: {
    'Kinetic/agents/Writer.md': note('description: SECRET DESCRIPTION\ntools: [read, execute]\nmodel: nope\ncolor: red', 'SECRET BODY TEXT'),
    'Kinetic/agents/Draft.md': note('description: ANOTHER SECRET', 'MORE SECRET BODY'),
  }, models: ['gpt-5'] });
  ctx.failing.add('Kinetic/agents/Writer.md');
  await load(ctx);
  ctx.failing.clear();
  await load(ctx);
  assert.ok(ctx.entries.length > 3);
  for (const entry of ctx.entries) assert.ok(!/SECRET/.test(entry.text), entry.text);
});

test('dispose stops watching; later requests do nothing', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/Writer.md': note(GOOD) } });
  await load(ctx);
  ctx.registry.dispose();
  assert.equal(ctx.watch.subscriptions[0].stopped, true);
  ctx.registry.reload({ kind: 'load' });
  await ctx.registry.settled();
  assert.equal(ctx.reloads.length, 1);
});

test('fnv1a: the same text the same hash, a changed text another', () => {
  assert.equal(fnv1a('abc'), fnv1a('abc'));
  assert.notEqual(fnv1a('abc'), fnv1a('abd'));
  assert.equal(fnv1a(''), 0x811c9dc5);
});

test('a wrong Kinetic field: one warn line per version with path, reason and field, no value; not in agents() (agent-scopes 1.3)', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/W.md': note(`${GOOD}\nkinetic-write: 3`) } });
  await load(ctx);
  ctx.watch.deliver([{ event: 'modify', path: 'Kinetic/agents/W.md' }]);
  await ctx.registry.settled();
  assert.deepEqual(ctx.registry.agents(), []);
  assert.deepEqual(ctx.lines('warn'), ['Agent note is invalid {"path":"Kinetic/agents/W.md","reason":"bad-kinetic-field","field":"kinetic-write"}']);
  assert.ok(ctx.entries.filter((e) => e.level === 'warn').every((e) => e.source === 'custom-agents'));
});

test('kinetic-search of the wrong type warns with the field and no value', async () => {
  const ctx = setup({ notes: { 'Kinetic/agents/W.md': note(`${GOOD}\nkinetic-search: [secret-scope, 2]`) } });
  await load(ctx);
  assert.deepEqual(ctx.lines('warn'), ['Agent note is invalid {"path":"Kinetic/agents/W.md","reason":"bad-kinetic-field","field":"kinetic-search"}']);
  assert.doesNotMatch(ctx.entries.map((e) => e.text).join('\n'), /secret-scope/);
});
