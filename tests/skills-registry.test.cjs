// custom-agents: the skill registry (vault-skills 2.3; design.md D5 and the log points) on a fake vault and watcher.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { SkillRegistry } = loadSource('core/skills/registry.ts');

const note = (front, body = 'Do the work.') => `---\n${front}\n---\n${body}`;
const GOOD = 'description: SECRET description';

function setup({ notes = {}, reserved = ['help'] } = {}) {
  const texts = { ...notes };
  const failing = new Set();
  const reads = [];
  const base = fakeVault();
  const vault = {
    notes: () => Object.keys(texts),
    readNote: async (path) => {
      reads.push(path);
      if (failing.has(path)) throw new Error('cannot read');
      return texts[path];
    },
    frontmatter: (text) => base.frontmatter(text),
    withoutFrontmatter: (text) => base.withoutFrontmatter(text),
  };
  const subscriptions = [];
  const watch = { watch(filter, listener) { subscriptions.push({ filter, listener }); return () => {}; } };
  const deliver = (changes) => {
    for (const s of subscriptions) {
      const accepted = changes.filter((c) => s.filter(c.path) || (c.oldPath !== undefined && s.filter(c.oldPath)));
      if (accepted.length > 0) s.listener(accepted);
    }
  };
  const { logger, entries } = recordingLogger();
  const registry = new SkillRegistry({ vault, watch, kineticFolder: () => 'Kinetic', reservedNames: () => reserved, log: logger.forSource('custom-agents') });
  const lines = (level) => entries.filter((e) => e.source === 'custom-agents' && (!level || e.level === level)).map((e) => e.text);
  return { registry, texts, failing, reads, deliver, lines, entries };
}

const load = async (ctx) => { ctx.registry.reload({ kind: 'load' }); await ctx.registry.settled(); };

test('a load reads the skill notes: valid skills and invalid notes with reasons, in path order', async () => {
  const ctx = setup({ notes: {
    'Kinetic/skills/Wiki ingest.md': note(GOOD),
    'Kinetic/skills/Draft.md': note('name: draft'),
    'Kinetic/skills/lint-links/SKILL.md': note(GOOD),
    'Kinetic/skills/lint-links/reference.md': note(GOOD),
    'Projects/A.md': note(GOOD),
  } });
  assert.deepEqual(ctx.registry.snapshot().all, [], 'empty before the first pass');
  await load(ctx);
  assert.deepEqual(ctx.registry.snapshot().all.map((s) => [s.path, s.status]), [
    ['Kinetic/skills/Draft.md', 'invalid'], ['Kinetic/skills/Wiki ingest.md', 'valid'], ['Kinetic/skills/lint-links/SKILL.md', 'valid'],
  ]);
  assert.deepEqual(ctx.registry.snapshot().valid.map((s) => s.name), ['wiki-ingest', 'lint-links']);
});

test('a change batch on a skill path runs a pass; another note of a skill folder does not; a folder rename does', async () => {
  const ctx = setup({ notes: { 'Kinetic/skills/a/SKILL.md': note(GOOD) } });
  await load(ctx);
  let passes = 0;
  ctx.registry.onChange(() => { passes++; });
  ctx.deliver([{ event: 'modify', path: 'Kinetic/skills/a/reference.md' }]);
  await ctx.registry.settled();
  assert.equal(passes, 0);
  ctx.texts['Kinetic/skills/b/SKILL.md'] = ctx.texts['Kinetic/skills/a/SKILL.md'];
  delete ctx.texts['Kinetic/skills/a/SKILL.md'];
  ctx.deliver([{ event: 'rename', path: 'Kinetic/skills/b/SKILL.md', oldPath: 'Kinetic/skills/a/SKILL.md' }]);
  await ctx.registry.settled();
  assert.equal(passes, 1);
  assert.deepEqual(ctx.registry.snapshot().valid.map((s) => s.name), ['b']);
});

test('read: the body without frontmatter, live after an edit; null for a gone or invalid skill and after a failed read', async () => {
  const ctx = setup({ notes: { 'Kinetic/skills/A.md': note(GOOD, '  SECRET body one\n'), 'Kinetic/skills/B.md': note('name: b') } });
  await load(ctx);
  assert.equal(await ctx.registry.read('a'), 'SECRET body one');
  ctx.texts['Kinetic/skills/A.md'] = note(GOOD, 'SECRET body two');
  assert.equal(await ctx.registry.read('a'), 'SECRET body two', 'read live, without a reload');
  assert.equal(await ctx.registry.read('b'), null);
  assert.equal(await ctx.registry.read('nope'), null);
  ctx.failing.add('Kinetic/skills/A.md');
  assert.equal(await ctx.registry.read('a'), null);
  assert.match(ctx.lines('error')[0], /^Skill note could not be read for Copilot \{"name":"a","path":"Kinetic\/skills\/A\.md"\}/);
  assert.ok(ctx.lines('debug').includes('Skill read {"name":"a","length":15}'));
});

test('log lines: warnings once per version, the error of a failed pass read, and never a body or description', async () => {
  const ctx = setup({ notes: {
    'Kinetic/skills/A.md': note(`${GOOD}\nhooks: x`, 'SECRET body'),
    'Kinetic/skills/help.md': note(GOOD),
    'Kinetic/skills/C.md': note(GOOD),
  } });
  ctx.failing.add('Kinetic/skills/C.md');
  await load(ctx);
  ctx.registry.reload({ kind: 'section' });
  await ctx.registry.settled();
  assert.deepEqual(ctx.lines('warn'), [
    'Skill note field ignored {"path":"Kinetic/skills/A.md","field":"hooks"}',
    'Skill note is invalid {"path":"Kinetic/skills/help.md","reason":"reserved","name":"help"}',
  ]);
  assert.equal(ctx.lines('error').length, 1);
  assert.match(ctx.lines('error')[0], /^Skill note could not be read \{"path":"Kinetic\/skills\/C\.md"\}/);
  assert.ok(ctx.lines('debug').includes('Skill notes reloaded {"trigger":"load","changes":[],"valid":1,"invalid":2,"changed":true}'));
  assert.equal(ctx.entries.some((e) => e.text.includes('SECRET')), false);
});

test('dispose stops passes', async () => {
  const ctx = setup({ notes: { 'Kinetic/skills/A.md': note(GOOD) } });
  ctx.registry.dispose();
  ctx.registry.reload({ kind: 'load' });
  await ctx.registry.settled();
  assert.equal(ctx.reads.length, 0);
});

// ── notify only on a real change (skill-tool 4.1) ──
async function watched(notes, reserved = ['help']) {
  const ctx = setup({ notes, reserved });
  await load(ctx);
  ctx.notified = 0;
  ctx.registry.onChange(() => { ctx.notified++; });
  ctx.pass = async () => {
    const before = ctx.notified;
    ctx.registry.reload({ kind: 'section' });
    await ctx.registry.settled();
    const line = ctx.lines('debug').filter((text) => text.startsWith('Skill notes reloaded')).pop();
    return { notified: ctx.notified - before, changed: /"changed":true/.test(line) };
  };
  return ctx;
}
const SAME = { notified: 0, changed: false };
const CHANGED = { notified: 1, changed: true };
const A = 'Kinetic/skills/A.md';

test('a pass with nothing changed, or a body edit only, notifies nobody; read() gives the new body', async () => {
  const ctx = await watched({ [A]: note(GOOD, 'one') });
  assert.deepEqual(await ctx.pass(), SAME);
  ctx.texts[A] = note(GOOD, 'two');
  assert.deepEqual(await ctx.pass(), SAME);
  assert.equal(await ctx.registry.read('a'), 'two');
});

test('a description, flag or argument hint edit, and a note added, removed or invalid, each notify', async () => {
  const ctx = await watched({ [A]: note(GOOD) });
  for (const front of ['description: other', 'description: other\ndisable-model-invocation: true', 'description: other\nuser-invocable: false', 'description: other\nargument-hint: "[note]"']) {
    ctx.texts[A] = note(front);
    assert.deepEqual(await ctx.pass(), CHANGED, front);
  }
  ctx.texts['Kinetic/skills/B.md'] = note(GOOD);
  assert.deepEqual(await ctx.pass(), CHANGED, 'added');
  delete ctx.texts['Kinetic/skills/B.md'];
  assert.deepEqual(await ctx.pass(), CHANGED, 'removed');
  ctx.texts[A] = note('name: a');
  assert.deepEqual(await ctx.pass(), CHANGED, 'invalid');
  ctx.texts[A] = note('name: a\ndescription: "' + 'x'.repeat(1100) + '"');
  assert.deepEqual(await ctx.pass(), CHANGED, 'another reason');
  assert.deepEqual(await ctx.pass(), SAME);
});

test('an ignored field added or removed notifies; its value or the field order alone does not', async () => {
  const ctx = await watched({ [A]: note(GOOD) });
  ctx.texts[A] = note(`${GOOD}\nhooks: x`);
  assert.deepEqual(await ctx.pass(), CHANGED, 'added');
  ctx.texts[A] = note(`${GOOD}\nhooks: y`);
  assert.deepEqual(await ctx.pass(), SAME, 'value only');
  ctx.texts[A] = note(`${GOOD}\nhooks: y\nmodel: m`);
  assert.deepEqual(await ctx.pass(), CHANGED, 'a second one');
  ctx.texts[A] = note(`model: m\n${GOOD}\nhooks: y`);
  assert.deepEqual(await ctx.pass(), SAME, 'order only');
  ctx.texts[A] = note(GOOD);
  assert.deepEqual(await ctx.pass(), CHANGED, 'removed');
});

test('a changed reserved-name list notifies', async () => {
  const reserved = [];
  const ctx = await watched({ [A]: note(GOOD) }, reserved);
  reserved.push('a');
  assert.deepEqual(await ctx.pass(), CHANGED);
});

test('the first pass of a vault without skill notes notifies nobody', async () => {
  const ctx = setup({ notes: {} });
  let notified = 0;
  ctx.registry.onChange(() => { notified++; });
  await load(ctx);
  assert.equal(notified, 0);
  assert.ok(ctx.lines('debug').some((text) => text.startsWith('Skill notes reloaded') && text.includes('"changed":false')));
});
