// vault_create_note and vault_edit_note (src/core/vault-tools/write-tools.ts):
// write-without-card design.md, Decision 3 (ADR 0037). A write runs without an
// approval card: the handler checks the setting, the scope and the arguments,
// then writes inside the note's write queue, an edit against the note's current
// text. The rules only describe a call for a card (design.md, Decision 8).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { VaultTools } = loadSource('core/vault-tools/service.ts');
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');
const { NoteWriteQueue } = loadSource('core/vault-tools/note-queue.ts');

const PREFIX = 'Not a user decision: the plugin refused this call because ';
const PLAN = '# Plan\nStatus: draft\n';

function setup({ notes = { 'VT/Plan.md': PLAN }, enabled = true, folders = [], writable = [], newFolder = '' } = {}) {
  const vault = fakeVault({ notes, newNoteFolder: newFolder });
  const { logger, entries } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: enabled, vaultToolsFolders: folders, vaultWritableFolders: writable };
  const tools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  const rules = new ToolRuleRegistry();
  tools.registerRules(rules);
  const tool = (name) => tools.tools().find((t) => t.name === name);
  return { vault, entries, settings, tools, rules, tool, logText: () => entries.map((e) => `${e.level} ${e.text}`).join('\n') };
}

const editArgs = { path: 'VT/Plan.md', old_text: 'Status: draft', new_text: 'Status: final' };
const edit = (t, args = editArgs, id = 'c1') => t.tool('vault_edit_note').handler(args, { toolCallId: id });
const create = (t, args, id = 'c1') => t.tool('vault_create_note').handler(args, { toolCallId: id });

test('the write tools are offered with the read tools; their rules are write rules that carry no card details', () => {
  const { tools, rules } = setup();
  const names = tools.tools().map((t) => t.name);
  assert.deepEqual(names.slice(-4), ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note']);
  for (const name of ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note']) {
    const rule = rules.lookup(name);
    assert.equal(rule.access, 'write');
    assert.equal('prepare' in rule, false);
    assert.equal('release' in rule, false);
    assert.equal('describe' in rule, false, 'no card shows for a write, so nothing describes it');
    assert.equal(tools.tools().find((t) => t.name === name).access, 'write');
  }
});

test('edit: the handler writes at once, with the info line and applied', async () => {
  const t = setup();
  const result = await edit(t);
  assert.deepEqual(result, {
    ok: true,
    text: 'Edited [[VT/Plan]]: replaced 1 passage (21 → 21 characters).',
    applied: { path: 'VT/Plan.md', before: PLAN, after: '# Plan\nStatus: final\n' },
  });
  assert.equal(t.vault.textOf('VT/Plan.md'), '# Plan\nStatus: final\n');
  const info = t.entries.find((e) => e.level === 'info');
  assert.deepEqual([info.source, info.text], ['vault-tools', 'Write applied: vault_edit_note VT/Plan.md (21 → 21 characters)']);
  assert.deepEqual(t.entries.filter((e) => e.level === 'warn'), []);
});

test('edit: a write is journaled with the text before and after, and opens the note\'s review once bound to a conversation', async () => {
  const t = setup();
  t.tools.reviews.bind('c1', 'conv', 't1');
  await edit(t);
  const entry = t.tools.journal.entryFor('c1');
  assert.deepEqual([entry.tool, entry.path, entry.before, entry.after], ['vault_edit_note', 'VT/Plan.md', PLAN, '# Plan\nStatus: final\n']);
  assert.deepEqual(t.tools.reviews.list('conv').map((r) => r.path), ['VT/Plan.md']);
  assert.equal(t.tools.reviews.openCount, 1);
});

test('edit: outside "Allowed folders" is refused ("refused: allowed"), nothing is written, nothing is journaled', async () => {
  const t = setup({ folders: ['Projects'] });
  const result = await edit(t);
  assert.equal(result.ok, false);
  assert.equal(result.refused, true);
  assert.equal(result.reason, 'refused: allowed');
  assert.ok(result.forModel.startsWith(PREFIX));
  assert.deepEqual(t.vault.writes, []);
  assert.equal(t.tools.journal.size, 0);
  assert.match(t.logText(), /warn Path refused \(allowed\): vault_edit_note VT\/Plan\.md/);
});

test('a write with note changes off is refused ("refused: note changes off"), one warn line each, nothing written', async () => {
  const t = setup();
  const handlers = [['vault_edit_note', editArgs], ['vault_create_note', { path: 'VT/New.md', content: 'x' }]].map(([name, args]) => [name, args, t.tool(name)]);
  t.settings.vaultWriteToolsEnabled = false; // an open session keeps its tools
  for (const [name, args, handler] of handlers) {
    const result = await handler.handler(args, { toolCallId: `off-${name}` });
    assert.equal(result.ok, false, name);
    assert.equal(result.refused, true, name);
    assert.equal(result.reason, 'refused: note changes off', name);
    assert.equal(result.forModel, 'Not a user decision: the plugin refused this call because changing notes is turned off in the plugin settings.');
  }
  assert.deepEqual(t.vault.writes, []);
  assert.deepEqual(t.entries.filter((e) => e.level === 'warn').map((e) => e.text), [
    'Write called while note changes are off: vault_edit_note', 'Write called while note changes are off: vault_create_note',
  ]);
});

test('edit: the applied info line names tool, path and sizes, no note text', async () => {
  const t = setup({ notes: { 'VT/Plan.md': 'secret alpha\n' } });
  await edit(t, { path: 'VT/Plan.md', old_text: 'secret alpha', new_text: 'hidden beta' });
  const info = t.entries.filter((e) => e.level === 'info');
  assert.deepEqual(info.map((e) => [e.source, e.text]), [['vault-tools', 'Write applied: vault_edit_note VT/Plan.md (13 → 12 characters)']]);
});

// ── Several edits to one note (the bug of 2026-12-04) ──

const SECTIONS = 'A: one\nB: one\nC: one\n';

test('three edits of one note, one after another: all apply; the journal holds three entries, each before is the previous after', async () => {
  const t = setup({ notes: { 'VT/Plan.md': SECTIONS } });
  for (const [id, section] of [['e1', 'A'], ['e2', 'B'], ['e3', 'C']]) {
    const result = await edit(t, { path: 'VT/Plan.md', old_text: `${section}: one`, new_text: `${section}: two` }, id);
    assert.equal(result.ok, true, id);
  }
  assert.equal(t.vault.textOf('VT/Plan.md'), 'A: two\nB: two\nC: two\n');
  assert.equal(t.tools.journal.size, 3);
  const [a, b, c] = ['e1', 'e2', 'e3'].map((id) => t.tools.journal.entryFor(id));
  assert.equal(a.before, SECTIONS);
  assert.equal(b.before, a.after);
  assert.equal(c.before, b.after);
  assert.equal(c.after, 'A: two\nB: two\nC: two\n');
});

test('three edits of one note started without awaiting: with a vault that awaits between read and write, all three apply', async () => {
  const t = setup({ notes: { 'VT/Plan.md': SECTIONS } });
  // A transform that reads, yields, then writes (a vault that interleaves simultaneous writes): without the queue the three would all read the original text.
  t.vault.transform = async (path, fn) => {
    const text = t.vault.textOf(path);
    await new Promise((resolve) => setImmediate(resolve));
    const next = fn(text);
    if (next === null || next === text) return 'unchanged';
    t.vault.setText(path, next);
    return 'written';
  };
  const results = await Promise.all([['e1', 'A'], ['e2', 'B'], ['e3', 'C']].map(([id, section]) =>
    edit(t, { path: 'VT/Plan.md', old_text: `${section}: one`, new_text: `${section}: two` }, id)));
  assert.deepEqual(results.map((r) => r.ok), [true, true, true]);
  assert.equal(t.vault.textOf('VT/Plan.md'), 'A: two\nB: two\nC: two\n');
  assert.equal(t.tools.journal.entryFor('e2').before, t.tools.journal.entryFor('e1').after);
  assert.equal(t.tools.journal.entryFor('e3').before, t.tools.journal.entryFor('e2').after);
});

test('an edit after the user changed another line keeps the user\'s line', async () => {
  const t = setup({ notes: { 'VT/Plan.md': SECTIONS } });
  t.vault.setText('VT/Plan.md', 'A: one\nB: typed by the user\nC: one\n');
  const result = await edit(t, { path: 'VT/Plan.md', old_text: 'A: one', new_text: 'A: two' });
  assert.equal(result.ok, true);
  assert.equal(t.vault.textOf('VT/Plan.md'), 'A: two\nB: typed by the user\nC: one\n');
});

test('an edit after the user changed the passage is refused "old text not found", with the warn line; nothing is written', async () => {
  const t = setup();
  t.vault.setText('VT/Plan.md', '# Plan\nStatus: typed by the user\n');
  const result = await edit(t);
  assert.equal(result.ok, false);
  assert.equal(result.refused, true);
  assert.equal(result.reason, 'refused: old text not found');
  assert.equal(result.forModel, `${PREFIX}old_text was not found in [[VT/Plan]] as it is now, so nothing was written. Read the note again and copy the passage exactly, including spaces and line breaks.`);
  assert.deepEqual(t.vault.writes, []);
  assert.equal(t.tools.journal.size, 0);
  assert.match(t.logText(), /warn Write refused \(old text not found\): vault_edit_note VT\/Plan\.md/);
});

test('an edit whose passage occurs twice is refused "found 2 times", with the warn line', async () => {
  const t = setup({ notes: { 'VT/Plan.md': 'TODO a\nTODO b\n' } });
  const result = await edit(t, { path: 'VT/Plan.md', old_text: 'TODO', new_text: 'DONE' });
  assert.equal(result.reason, 'refused: old text found 2 times');
  assert.equal(result.forModel, `${PREFIX}old_text occurs 2 times in [[VT/Plan]] as it is now, so nothing was written. Read the note again and include more of the surrounding text so it occurs once.`);
  assert.match(t.logText(), /warn Write refused \(old text found 2 times\): vault_edit_note VT\/Plan\.md/);
});

test('an edit that would make the note larger than 1,000,000 characters is refused "too large"', async () => {
  const t = setup({ notes: { 'VT/Big.md': 'x'.repeat(999_990) + 'MARK' } });
  const result = await edit(t, { path: 'VT/Big.md', old_text: 'MARK', new_text: 'n'.repeat(20) });
  assert.equal(result.reason, 'refused: too large');
  assert.equal(t.vault.textOf('VT/Big.md').endsWith('MARK'), true);
});

test('transform running fn twice: the record of the second run is the one that wrote', async () => {
  const t = setup();
  const real = t.vault.transform;
  t.vault.transform = (path, fn) => {
    fn('# Plan\nStatus: draft\nextra line added meanwhile\n'); // a first run on an older text
    return real(path, fn);
  };
  const result = await edit(t);
  assert.equal(result.ok, true);
  assert.deepEqual(result.applied, { path: 'VT/Plan.md', before: PLAN, after: '# Plan\nStatus: final\n' });
  assert.equal(t.tools.journal.entryFor('c1').before, PLAN);
});

test('transform answering "missing" after the check: refused "note missing", nothing journaled', async () => {
  const t = setup();
  t.vault.transform = async () => 'missing';
  const result = await edit(t);
  assert.equal(result.reason, 'refused: note missing');
  assert.equal(t.tools.journal.size, 0);
  assert.match(t.logText(), /warn Write refused \(note missing\): vault_edit_note VT\/Plan\.md/);
});

test('edit: Windows line endings are kept', async () => {
  const t = setup({ notes: { 'VT/Plan.md': 'one\r\ntwo\r\nthree\r\n' } });
  const result = await edit(t, { path: 'VT/Plan.md', old_text: 'one\ntwo', new_text: 'uno\ndos' });
  assert.equal(result.ok, true);
  assert.equal(t.vault.textOf('VT/Plan.md'), 'uno\r\ndos\r\nthree\r\n');
});

test('edits on two different notes do not wait on each other', async () => {
  const t = setup({ notes: { 'VT/A.md': 'a', 'VT/B.md': 'b' } });
  let releaseA;
  const gate = new Promise((resolve) => { releaseA = resolve; });
  const real = t.vault.transform;
  t.vault.transform = async (path, fn) => {
    if (path === 'VT/A.md') await gate;
    return real(path, fn);
  };
  const a = edit(t, { path: 'VT/A.md', old_text: 'a', new_text: 'A' }, 'a1');
  const b = await edit(t, { path: 'VT/B.md', old_text: 'b', new_text: 'B' }, 'b1');
  assert.equal(b.ok, true);
  assert.equal(t.vault.textOf('VT/B.md'), 'B');
  assert.equal(t.vault.textOf('VT/A.md'), 'a', 'the first note still waits');
  releaseA();
  assert.equal((await a).ok, true);
  assert.equal(t.vault.textOf('VT/A.md'), 'A');
});

test('a failing edit does not block the next one in the queue', async () => {
  const t = setup({ notes: { 'VT/Plan.md': SECTIONS } });
  const real = t.vault.transform;
  let first = true;
  t.vault.transform = async (path, fn) => {
    if (first) { first = false; throw new Error('disk full'); }
    return real(path, fn);
  };
  const [one, two] = await Promise.all([
    edit(t, { path: 'VT/Plan.md', old_text: 'A: one', new_text: 'A: two' }, 'f1'),
    edit(t, { path: 'VT/Plan.md', old_text: 'B: one', new_text: 'B: two' }, 'f2'),
  ]);
  assert.equal(one.reason, 'write failed');
  assert.equal(two.ok, true);
  assert.equal(t.vault.textOf('VT/Plan.md'), 'A: one\nB: two\nC: one\n');
});

test('a throwing write: failure for the model, the error line, nothing claimed or journaled', async () => {
  const t = setup();
  t.vault.failWrite = new Error('disk full');
  const result = await edit(t);
  assert.equal(result.ok, false);
  assert.match(result.forModel, /^Writing \[\[VT\/Plan\]\] failed inside the plugin; nothing may have been written\. Tell the user; do not retry\.$/);
  assert.equal(result.reason, 'write failed');
  assert.equal('applied' in result, false);
  const error = t.entries.find((e) => e.level === 'error');
  assert.match(error.text, /^Writing VT\/Plan\.md failed/);
  assert.match(error.text, /disk full/);
  assert.equal(t.tools.journal.size, 0);
});

test('a refused write carries no applied; neither does a refusal by the scope or a check', async () => {
  const notFound = setup();
  notFound.vault.setText('VT/Plan.md', 'typed\n');
  assert.equal('applied' in await edit(notFound), false, 'old text not found');
  const same = setup();
  assert.equal('applied' in await edit(same, { ...editArgs, new_text: editArgs.old_text }), false, 'nothing to change');
  const scoped = setup({ folders: ['Projects'] });
  assert.equal('applied' in await edit(scoped), false, 'scope');
});

test('no log line holds note text, old_text, new_text or content', async () => {
  const t = setup({ notes: { 'VT/Plan.md': 'secret alpha\n' } });
  const args = { path: 'VT/Plan.md', old_text: 'secret alpha', new_text: 'hidden beta' };
  await edit(t, args, 'c1');
  await create(t, { path: 'VT/N.md', content: 'gamma words' }, 'c2');
  await edit(t, { ...args, old_text: 'delta' }, 'c3');
  await create(t, { path: 'VT/N.md', content: 'gamma words' }, 'c4');
  t.vault.failWrite = new Error('x');
  await edit(t, { ...args, old_text: 'hidden beta', new_text: 'epsilon' }, 'c5');
  const text = t.logText().replace(/Error: x/g, '');
  for (const secret of ['secret', 'alpha', 'hidden', 'beta', 'gamma', 'delta', 'epsilon']) assert.ok(!text.includes(secret), secret);
});

// ── journal ──

test('journal: an applied edit and create each add one entry with path, before (or null) and after', async () => {
  const t = setup();
  await edit(t);
  await create(t, { path: 'VT/New.md', content: 'hello\n' }, 'c2');
  assert.equal(t.tools.journal.size, 2);
  const e = t.tools.journal.entryFor('c1');
  assert.deepEqual([e.tool, e.path, e.before, e.after], ['vault_edit_note', 'VT/Plan.md', PLAN, '# Plan\nStatus: final\n']);
  const c = t.tools.journal.entryFor('c2');
  assert.deepEqual([c.tool, c.path, c.before, c.after], ['vault_create_note', 'VT/New.md', null, 'hello\n']);
});

test('journal: a refusal, a failed write and a check that failed add none', async () => {
  const t = setup();
  t.vault.setText('VT/Plan.md', 'typed\n');
  await edit(t, editArgs, 'c1');
  t.vault.setText('VT/Plan.md', PLAN);
  t.vault.failWrite = new Error('disk full');
  await edit(t, editArgs, 'c2');
  t.vault.failWrite = null;
  t.settings.vaultToolsFolders = ['Projects'];
  await edit(t, editArgs, 'c3');
  assert.equal(t.tools.journal.size, 0);
});

// ── create ──

test('create: the handler creates the note with its folders', async () => {
  const t = setup();
  const result = await create(t, { path: 'VT/New/List.md', content: '- a\n- b\n' });
  assert.equal(result.ok, true);
  assert.equal(result.text, 'Created [[VT/New/List]] (8 characters).');
  assert.deepEqual(result.applied, { path: 'VT/New/List.md', before: null, after: '- a\n- b\n' });
  assert.equal(t.vault.textOf('VT/New/List.md'), '- a\n- b\n');
  assert.ok(t.entries.some((e) => e.level === 'info' && e.text === 'Write applied: vault_create_note VT/New/List.md (new, 8 characters, placed by path)'));
});

test('create: an existing note is refused "note exists" with the warn line; one that appears between the check and the write too', async () => {
  const t = setup();
  const exists = await create(t, { path: 'VT/Plan.md', content: 'x' });
  assert.equal(exists.reason, 'refused: note exists');
  assert.equal(exists.forModel, `${PREFIX}[[VT/Plan]] exists, so nothing was written. Use vault_edit_note to change it.`);
  assert.match(t.logText(), /warn Write refused \(note exists\): vault_create_note VT\/Plan\.md/);
  assert.equal(t.vault.textOf('VT/Plan.md'), PLAN);

  const late = setup();
  late.vault.createIfAbsent = async () => 'exists'; // a note appeared after the check
  const result = await create(late, { path: 'VT/New.md', content: 'mine' });
  assert.equal(result.reason, 'refused: note exists');
  assert.equal(late.tools.journal.size, 0);
  assert.match(late.logText(), /warn Write refused \(note exists\): vault_create_note VT\/New\.md/);
});

test('create with note changes off: refused, nothing written', async () => {
  const t = setup();
  const handler = t.tool('vault_create_note');
  t.settings.vaultWriteToolsEnabled = false;
  const result = await handler.handler({ path: 'VT/New.md', content: 'x' }, { toolCallId: 'c2' });
  assert.equal(result.reason, 'refused: note changes off');
  assert.equal(t.vault.textOf('VT/New.md'), undefined);
});

test('create: two creates of one note started together: one wins, the other is refused "note exists"', async () => {
  const t = setup();
  const [a, b] = await Promise.all([
    create(t, { path: 'VT/Twin.md', content: 'a' }, 'k1'),
    create(t, { path: 'vt/twin.md', content: 'b' }, 'k2'),
  ]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  assert.equal(t.tools.journal.size, 1);
});

test('the write tools describe note text as Obsidian Flavored Markdown, not in a code fence (obsidian-markdown-guidance)', () => {
  const { tool } = setup();
  for (const name of ['vault_create_note', 'vault_edit_note']) {
    assert.match(tool(name).description, /Obsidian Flavored Markdown/, name);
  }
  const fenceRule = /Obsidian Flavored Markdown[^]*not wrapped in a code fence/;
  assert.match(tool('vault_create_note').parameters.properties.content.description, fenceRule);
  assert.match(tool('vault_edit_note').parameters.properties.new_text.description, fenceRule);
});


// ── Edit by a link (note-link-tools 4.3) ──

test('edit by link: the write and the journal hold the resolved path; a Decline restores it', async () => {
  const t = setup();
  const args = { path: '[[Plan]]', old_text: 'Status: draft', new_text: 'Status: final' };
  const result = await edit(t, args, 'l1');
  assert.equal(result.ok, true);
  assert.equal(result.text, 'Edited [[VT/Plan]]: replaced 1 passage (21 → 21 characters).');
  assert.deepEqual(result.applied, { path: 'VT/Plan.md', before: PLAN, after: '# Plan\nStatus: final\n' });
  assert.equal(t.tools.journal.entryFor('l1').path, 'VT/Plan.md');
  assert.equal(t.vault.textOf('VT/Plan.md'), '# Plan\nStatus: final\n');
  t.tools.reviews.bind('l1', 'conv', 't1');
  const outcome = await t.tools.reviews.decline('conv', 'VT/Plan.md', 'button');
  assert.equal(outcome.type, 'declined');
  assert.equal(t.vault.textOf('VT/Plan.md'), PLAN);
});

test('edit by link: a link that fits two notes adds the ambiguity clause to the result', async () => {
  const t = setup({ notes: { 'VT/Plan.md': PLAN, 'Old/Plan.md': 'old' } });
  const result = await edit(t, { path: '[[Plan]]', old_text: 'Status: draft', new_text: 'Status: final' }, 'l2');
  assert.equal(result.text, 'Edited [[VT/Plan]]: replaced 1 passage (21 → 21 characters). [[Plan]] fits 2 notes; this is the one Obsidian opens; others: [[Old/Plan]]');
});

test('edit by link: the other note is left out of the clause when it is outside the allowed folders', async () => {
  const t = setup({ notes: { 'VT/Plan.md': PLAN, 'Old/Plan.md': 'old' }, folders: ['VT'] });
  const result = await edit(t, { path: '[[Plan]]', old_text: 'Status: draft', new_text: 'Status: final' }, 'l4');
  assert.equal(result.text, 'Edited [[VT/Plan]]: replaced 1 passage (21 → 21 characters).');
});

test('the edit tool description and path parameter give the note as a full-folder link, with no .md example', () => {
  const { tool } = setup();
  const edit = tool('vault_edit_note');
  assert.match(edit.description, /`\[\[Projects\/Plan\]\]`/);
  assert.match(edit.parameters.properties.path.description, /`\[\[Projects\/Plan\]\]`/);
  assert.ok(!/\.md/.test(edit.description), edit.description);
  assert.ok(!/\.md/.test(edit.parameters.properties.path.description));
});


// ── create given a link (note-link-create 1.1; design.md Decisions 5, 8, 10) ──

test('the create description and path parameter give a full-folder link, say where a link without a folder goes, and show no .md example', () => {
  const { tool } = setup();
  const create = tool('vault_create_note');
  assert.equal(create.description, 'Create a new note in the user\'s Obsidian vault, written in Obsidian Flavored Markdown. '
    + 'Give the new note as its link, e.g. `[[Projects/Ideas]]`: a link with folders creates the note there, with missing folders; '
    + 'a link without a folder, e.g. `[[Ideas]]`, puts it where the user\'s Obsidian creates new notes. A vault path works too. '
    + 'The note is created at once; the user reviews the agent\'s changes afterwards. Fails if the link already names a note; use vault_edit_note to change one. '
    + 'To rename or move a note, use vault_move_note. '
    + 'Images from the web and embeds of bases are written as links, and other content that would load from the web, or a formula with unusual commands, as text or code.');
  const path = create.parameters.properties.path;
  assert.equal('pattern' in path, false, 'no pattern');
  assert.equal(path.description, 'The new note: its link, e.g. `[[Projects/Ideas]]`, or its vault path.');
  assert.ok(!/\.md/.test(create.description), create.description);
  assert.ok(!/\.md/.test(path.description));
});

test('create by link: the handler creates the note in the new-note folder; the result and the info line name where', async () => {
  const t = setup({ newFolder: 'Inbox' });
  const result = await create(t, { path: '[[Ideas]]', content: 'a\nb' }, 'k1');
  assert.equal(result.text, 'Created [[Inbox/Ideas]] (3 characters).');
  assert.equal(t.vault.textOf('Inbox/Ideas.md'), 'a\nb');
  const info = t.entries.find((e) => e.level === 'info');
  assert.equal(info.text, 'Write applied: vault_create_note Inbox/Ideas.md (new, 3 characters, placed by new-note location)');
});

test('create: the info line says "placed by link folder" and "placed by path"', async () => {
  const t = setup();
  for (const [id, path, by] of [['k2', '[[Some/Folder/Note]]', 'link folder'], ['k3', 'VT/Other.md', 'path']]) {
    await create(t, { path, content: 'x' }, id);
    assert.match(t.entries.filter((e) => e.level === 'info').pop().text, new RegExp(`\\(new, 1 characters, placed by ${by}\\)$`));
  }
});

test('create by link: the placement debug line names the link and where it went', async () => {
  const t = setup({ newFolder: 'Inbox' });
  await create(t, { path: '[[Ideas]]', content: 'x' }, 'k4');
  assert.ok(t.entries.some((e) => e.level === 'debug' && e.text === 'Placed new note: vault_create_note [[Ideas]] → Inbox/Ideas.md (new-note location)'));
});

test('create by link: no log line holds the content, a heading or the display text', async () => {
  const t = setup({ newFolder: 'Inbox' });
  await create(t, { path: '[[Ideas|Display name]]', content: 'secret content' }, 'k5');
  await create(t, { path: '[[Ideas#Secret heading]]', content: 'secret content' }, 'k6');
  for (const secret of ['secret content', 'Display name', 'Secret heading']) assert.ok(!t.logText().includes(secret), secret);
});

// ── Texts (write-without-card, Decision 7) ──

test('neither write tool\'s description says the user approves; the edit tool still says "call it once per change"', () => {
  const { tool } = setup();
  for (const name of ['vault_create_note', 'vault_edit_note']) {
    assert.ok(!/approve/i.test(tool(name).description), name);
    assert.match(tool(name).description, /applies? at once|created at once/, name);
    assert.match(tool(name).description, /reviews the agent's changes afterwards/, name);
  }
  assert.match(tool('vault_edit_note').description, /call it once per change; each applies to the note as the calls before it left it\./);
});

test('NoteWriteQueue: runs steps of one key in order, keys are case-insensitive, and drops a drained key', async () => {
  const queue = new NoteWriteQueue();
  const order = [];
  const step = (name, ms) => () => new Promise((resolve) => setTimeout(() => { order.push(name); resolve(name); }, ms));
  const results = await Promise.all([queue.run('A.md', step('a1', 15)), queue.run('a.md', step('a2', 1)), queue.run('B.md', step('b1', 1))]);
  assert.deepEqual(results, ['a1', 'a2', 'b1']);
  assert.deepEqual(order, ['b1', 'a1', 'a2']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queue.size, 0);
  await assert.rejects(queue.run('A.md', async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await queue.run('A.md', async () => 'next'), 'next');
});

// ── instruction-notes 2.2: the Kinetic folder ────────────────────────────────

test('kinetic: edit and create in the Kinetic folder are refused, naming the folder, with nothing written and no journal entry', async () => {
  const t = setup({ notes: { 'VT/Plan.md': PLAN, 'Kinetic/instructions/House rules.md': 'rules' } });
  const edited = await edit(t, { path: 'Kinetic/instructions/House rules.md', old_text: 'rules', new_text: 'other' });
  assert.equal(edited.ok, false);
  assert.equal(edited.reason, 'refused: kinetic folder');
  assert.ok(edited.forModel.startsWith(PREFIX), edited.forModel);
  assert.match(edited.forModel, /`Kinetic` holds the user's agent configuration/);
  assert.match(edited.forModel, /"Allowed folders"/);
  assert.equal(t.vault.reads.has('Kinetic/instructions/House rules.md'), false);
  const created = await create(t, { path: 'Kinetic/instructions/New.md', content: 'x' });
  assert.equal(created.ok, false);
  assert.equal(created.reason, 'refused: kinetic folder');
  assert.equal(t.vault.stat('Kinetic/instructions/New.md'), null);
  assert.equal(t.tools.journal.entries?.length ?? 0, 0);
  assert.ok(!t.logText().includes('warn Path refused (kinetic folder)'), t.logText());
});

test('kinetic: a link into the folder is refused by the Kinetic-folder rule, naming the folder, and logged at debug (instruction-notes verify 6.5)', async () => {
  const t = setup({ notes: { 'VT/Plan.md': PLAN, 'Kinetic/instructions/House rules.md': 'rules' } });
  const created = await create(t, { path: '[[Kinetic/instructions/New]]', content: 'x' });
  assert.equal(created.ok, false);
  assert.equal(created.reason, 'refused: kinetic folder');
  assert.match(created.forModel, /`Kinetic` holds the user's agent configuration/);
  assert.equal(t.vault.stat('Kinetic/instructions/New.md'), null);
  const edited = await edit(t, { path: '[[House rules]]', old_text: 'rules', new_text: 'other' });
  assert.equal(edited.reason, 'refused: kinetic folder');
  assert.match(edited.forModel, /`Kinetic` holds the user's agent configuration/);
  assert.ok(!edited.forModel.includes('Kinetic/instructions/House rules'), edited.forModel);
  const named = await create(t, { path: '[[House rules]]', content: 'x' });
  assert.equal(named.ok, false);
  assert.match(named.forModel, /`Kinetic` holds the user's agent configuration/);
  assert.ok(!/may not reach/.test(named.forModel), named.forModel);
  assert.ok(!t.logText().includes('warn Path refused (kinetic folder)'), t.logText());
  assert.match(t.logText(), /debug Path refused \(kinetic folder\): vault_create_note \[\[Kinetic\/instructions\/New\]\] → Kinetic\/instructions\/New\.md/);
});

test('kinetic: an opened part can be edited, the rest of the folder cannot', async () => {
  const t = setup({ notes: { 'Kinetic/instructions/House rules.md': 'rules', 'Kinetic/agents/W.md': 'w' }, folders: ['Kinetic/instructions'] });
  assert.equal((await edit(t, { path: 'Kinetic/instructions/House rules.md', old_text: 'rules', new_text: 'other' })).ok, true);
  const refused = await edit(t, { path: 'Kinetic/agents/W.md', old_text: 'w', new_text: 'x' });
  assert.equal(refused.reason, 'refused: allowed');
});

// ── writable-folders 1.1: the read scope narrows writes today (baseline) ─────

test('allowed folders: an edit inside an allowed folder applies, one in another folder is refused "allowed", nothing written there', async () => {
  const t = setup({ notes: { 'Projects/Plan.md': PLAN, 'Archive/Old.md': PLAN }, folders: ['Projects'] });
  const inside = await edit(t, { path: 'Projects/Plan.md', old_text: 'Status: draft', new_text: 'Status: final' });
  assert.equal(inside.ok, true);
  assert.equal(t.vault.textOf('Projects/Plan.md'), '# Plan\nStatus: final\n');
  const outside = await edit(t, { path: 'Archive/Old.md', old_text: 'Status: draft', new_text: 'Status: final' }, 'c2');
  assert.equal(outside.ok, false);
  assert.equal(outside.reason, 'refused: allowed');
  assert.equal(t.vault.textOf('Archive/Old.md'), PLAN);
});

test('allowed folders: with every entry ignored, an edit and a create are refused "allowed" and nothing is written', async () => {
  const t = setup({ folders: ['../outside', '.obsidian'] });
  const edited = await edit(t);
  assert.equal(edited.reason, 'refused: allowed');
  assert.match(edited.forModel, /every entry in "Allowed folders" is invalid/);
  const created = await create(t, { path: 'VT/New.md', content: 'x' });
  assert.equal(created.reason, 'refused: allowed');
  assert.deepEqual(t.vault.writes, []);
  assert.equal(t.vault.stat('VT/New.md'), null);
  assert.equal(t.tools.journal.size, 0);
});

// ── writable-folders 2.4: the write scope in both write tools (ADR 0045) ─────

const WIKI = {
  'Wiki/test/pages/Topic.md': PLAN,
  'Wiki/test/raw/Source.md': 'Status: draft\nsecret source text\n',
  'Wiki/test/meta/Index.md': PLAN,
};
const wiki = (extra = {}) => setup({ notes: WIKI, folders: ['Wiki/test'], writable: ['Wiki/test/pages', 'Wiki/test/meta'], ...extra });
const editSource = { path: 'Wiki/test/raw/Source.md', old_text: 'Status: draft', new_text: 'Status: final' };

test('writable: an edit in a writable folder applies and is journaled; one in raw is refused "writable", nothing written, journaled or reviewed', async () => {
  const t = wiki();
  t.tools.reviews.bind('c1', 'conv', 't1');
  const ok = await edit(t, { path: 'Wiki/test/pages/Topic.md', old_text: 'Status: draft', new_text: 'Status: final' });
  assert.equal(ok.ok, true);
  const refused = await edit(t, editSource, 'c2');
  assert.equal(refused.ok, false);
  assert.equal(refused.refused, true);
  assert.equal(refused.reason, 'refused: writable');
  assert.ok(refused.forModel.startsWith(PREFIX), refused.forModel);
  assert.match(refused.forModel, /\[\[Wiki\/test\/raw\/Source\]\] is outside the folders the user lets agents change/);
  assert.match(refused.forModel, /Writable folders: `Wiki\/test\/pages`, `Wiki\/test\/meta`/);
  assert.ok(!refused.forModel.includes('.md'), refused.forModel);
  assert.equal(t.vault.textOf('Wiki/test/raw/Source.md'), WIKI['Wiki/test/raw/Source.md']);
  assert.equal(t.tools.journal.size, 1);
  assert.deepEqual(t.tools.reviews.list('conv').map((r) => r.path), ['Wiki/test/pages/Topic.md']);
  assert.match(t.logText(), /warn Path refused \(writable\): vault_edit_note Wiki\/test\/raw\/Source\.md/);
});

test('writable: an edit by link that resolves to a raw source is refused as "writable", not as not found; the line names the link and the path', async () => {
  const t = wiki();
  const refused = await edit(t, { path: '[[Source]]', old_text: 'Status: draft', new_text: 'x' });
  assert.equal(refused.reason, 'refused: writable');
  assert.match(refused.forModel, /\[\[Wiki\/test\/raw\/Source\]\]/);
  assert.deepEqual(t.vault.writes, []);
  assert.match(t.logText(), /warn Path refused \(writable\): vault_edit_note \[\[Source\]\] → Wiki\/test\/raw\/Source\.md/);
});

test('writable: a create in a writable folder applies and is journaled; by path or link outside it is refused, nothing written', async () => {
  const t = wiki();
  const ok = await create(t, { path: '[[Wiki/test/pages/New topic]]', content: 'x' });
  assert.equal(ok.ok, true);
  assert.equal(t.vault.textOf('Wiki/test/pages/New topic.md'), 'x');
  assert.equal(t.tools.journal.size, 1);
  for (const [id, path] of [['p', 'Wiki/test/raw/New.md'], ['l', '[[Wiki/test/raw/New]]']]) {
    const refused = await create(t, { path, content: 'x' }, id);
    assert.equal(refused.reason, 'refused: writable', path);
    assert.equal(t.vault.stat('Wiki/test/raw/New.md'), null, path);
  }
  assert.equal(t.tools.journal.size, 1);
});

test('writable: a create from a link without a folder, placed at the root, is refused with the hint naming a link in the first writable folder', async () => {
  const t = wiki({ folders: [] });
  const refused = await create(t, { path: '[[Ideas]]', content: 'x' });
  assert.equal(refused.reason, 'refused: writable');
  assert.equal(refused.forModel, `${PREFIX}[[Ideas]] is outside the folders the user lets agents change: \`Wiki/test/pages\`, \`Wiki/test/meta\`. New notes without a folder go to the vault root; give a link with a folder inside them, e.g. [[Wiki/test/pages/Ideas]]. If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go.`);
  assert.equal(t.vault.stat('Ideas.md'), null);
  assert.match(t.logText(), /warn Path refused \(writable\): vault_create_note \[\[Ideas\]\] → Ideas\.md/);
});

test('writable: a create from a link without a folder that the new-note folder puts inside a writable folder applies', async () => {
  const t = wiki({ newFolder: 'Wiki/test/pages' });
  const ok = await create(t, { path: '[[Ideas]]', content: 'x' });
  assert.equal(ok.ok, true);
  assert.equal(t.vault.textOf('Wiki/test/pages/Ideas.md'), 'x');
});

test('writable: an existing note outside the writable folders is refused as "writable" before "note exists"', async () => {
  const t = wiki();
  const refused = await create(t, { path: 'Wiki/test/raw/Source.md', content: 'x' });
  assert.equal(refused.reason, 'refused: writable');
});

test('writable: "Agents can change notes" off still gives "note changes off" first; a path outside "Allowed folders" still gives "allowed"', async () => {
  const off = wiki();
  const [offEdit, offCreate] = [off.tool('vault_edit_note'), off.tool('vault_create_note')];
  off.settings.vaultWriteToolsEnabled = false; // an open session keeps its tools
  assert.equal((await offEdit.handler(editSource, { toolCallId: 'o1' })).reason, 'refused: note changes off');
  assert.equal((await offCreate.handler({ path: 'Wiki/test/raw/N.md', content: 'x' }, { toolCallId: 'o2' })).reason, 'refused: note changes off');
  const t = wiki({ notes: { ...WIKI, 'Projects/Plan.md': PLAN } });
  assert.equal((await edit(t, { path: 'Projects/Plan.md', old_text: 'Status: draft', new_text: 'x' })).reason, 'refused: allowed');
  assert.equal((await create(t, { path: 'Projects/New.md', content: 'x' })).reason, 'refused: allowed');
});

test('writable: an empty list behaves as before: the read scope alone decides', async () => {
  const t = setup({ notes: WIKI, folders: ['Wiki/test'], writable: [] });
  assert.equal((await edit(t, editSource)).ok, true);
  assert.equal((await create(t, { path: 'Wiki/test/raw/New.md', content: 'x' })).ok, true);
  assert.ok(!t.logText().includes('writable'));
});

test('writable: every entry ignored refuses a create and an edit with the "nothing writable" message, and reads are not touched', async () => {
  const t = wiki({ writable: ['Archive'] });
  for (const result of [await edit(t, editSource), await create(t, { path: 'Wiki/test/pages/N.md', content: 'x' }, 'c2')]) {
    assert.equal(result.reason, 'refused: writable');
    assert.equal(result.forModel, `${PREFIX}no folder is writable: every entry in "Writable folders" is ignored, so nothing was written. Do not create or change another note instead; tell the user and ask where it should go.`);
  }
  assert.deepEqual(t.vault.writes, []);
  const read = await t.tool('vault_read_note').handler({ path: 'Wiki/test/raw/Source.md' }, { toolCallId: 'r' });
  assert.equal(read.ok, true, 'the same note is still readable');
});

test('writable: a setting change applies from the next call on the same tool object', async () => {
  const t = setup({ notes: WIKI, folders: ['Wiki/test'], writable: [] });
  const editTool = t.tool('vault_edit_note');
  assert.equal((await editTool.handler(editSource, { toolCallId: 'a' })).ok, true);
  t.settings.vaultWritableFolders = ['Wiki/test/pages'];
  const refused = await editTool.handler({ path: 'Wiki/test/raw/Source.md', old_text: 'Status: final', new_text: 'Status: draft' }, { toolCallId: 'b' });
  assert.equal(refused.reason, 'refused: writable');
  t.settings.vaultWritableFolders = [];
  assert.equal((await editTool.handler({ path: 'Wiki/test/raw/Source.md', old_text: 'Status: final', new_text: 'Status: draft' }, { toolCallId: 'c' })).ok, true);
});

test('writable: several wikis as plain folders', async () => {
  const notes = { 'Wiki/ai-dev/meta/Log.md': PLAN, 'Wiki/ai-dev/raw/Src.md': PLAN, 'Wiki/data-platform/pages/P.md': PLAN };
  const t = setup({ notes, writable: ['Wiki/data-platform/pages', 'Wiki/data-platform/meta', 'Wiki/ai-dev/pages', 'Wiki/ai-dev/meta'] });
  const args = (path) => ({ path, old_text: 'Status: draft', new_text: 'x' });
  assert.equal((await edit(t, args('Wiki/ai-dev/meta/Log.md'), 'a')).ok, true);
  assert.equal((await edit(t, args('Wiki/ai-dev/raw/Src.md'), 'b')).reason, 'refused: writable');
  assert.equal((await edit(t, args('Wiki/data-platform/pages/P.md'), 'c')).ok, true);
});

test('writable: the Kinetic folder only where "Allowed folders" opens it', async () => {
  const notes = { 'Kinetic/instructions/House rules.md': PLAN, 'Kinetic/agents/Writer.md': PLAN };
  const t = setup({ notes, folders: ['Projects', 'Kinetic/instructions'], writable: ['Kinetic/instructions', 'Kinetic/agents'] });
  const args = (path) => ({ path, old_text: 'Status: draft', new_text: 'x' });
  assert.equal((await edit(t, args('Kinetic/instructions/House rules.md'), 'a')).ok, true);
  assert.equal((await edit(t, args('Kinetic/agents/Writer.md'), 'b')).reason, 'refused: allowed');
});

test('writable: no log line holds old_text, new_text or content, and a refused write logs one warn line with the rule, tool and path', async () => {
  const t = wiki();
  await edit(t, { path: 'Wiki/test/raw/Source.md', old_text: 'secret source text', new_text: 'brand new text' });
  await create(t, { path: 'Wiki/test/raw/New.md', content: 'hidden content words' }, 'c2');
  const warns = t.entries.filter((e) => e.level === 'warn');
  assert.deepEqual(warns.map((e) => [e.source, e.text]), [
    ['vault-tools', 'Path refused (writable): vault_edit_note Wiki/test/raw/Source.md'],
    ['vault-tools', 'Path refused (writable): vault_create_note Wiki/test/raw/New.md'],
  ]);
  for (const secret of ['secret source', 'brand new', 'hidden content']) assert.ok(!t.logText().includes(secret), secret);
});

// ── writable-folders UPDATE-1: a write refused for its folder says not to write elsewhere (design.md D4) ──

const ASK = 'Do not create or change another note instead; tell the user and ask where it should go';
const NAMED = 'If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go';

test('writable: an edit and a create by path outside the writable folders reach the agent with the whole text', async () => {
  const t = wiki();
  const text = (link) => `${PREFIX}${link} is outside the folders the user lets agents change, so nothing was written; you can still read it. `
    + `Writable folders: \`Wiki/test/pages\`, \`Wiki/test/meta\`. ${ASK}.`;
  assert.equal((await edit(t, editSource)).forModel, text('[[Wiki/test/raw/Source]]'));
  assert.equal((await create(t, { path: 'Wiki/test/raw/New.md', content: 'x' }, 'c2')).forModel, text('[[Wiki/test/raw/New]]'));
});

test('allowed folders: a write refused "allowed" ends with the ask, by path and by link; a read of the same note does not', async () => {
  const t = setup({ notes: { 'Wiki/A.md': PLAN, 'Archive/Plan.md': PLAN }, folders: ['Wiki'] });
  const outside = `${PREFIX}[[Archive/Plan]] is outside the folders the user allows: \`Wiki\`.`;
  const args = { old_text: 'Status: draft', new_text: 'x' };
  assert.equal((await edit(t, { path: 'Archive/Plan.md', ...args })).forModel, `${outside} ${ASK}.`);
  assert.equal((await create(t, { path: 'Archive/New.md', content: 'x' }, 'c2')).forModel,
    `${PREFIX}[[Archive/New]] is outside the folders the user allows: \`Wiki\`. ${ASK}.`);
  const byLink = await edit(t, { path: '[[Plan]]', ...args }, 'c3');
  assert.equal(byLink.reason, 'refused: allowed');
  assert.equal(byLink.forModel, `${PREFIX}[[Plan]] names a note outside the folders the user allows: \`Wiki\`. ${ASK}.`);
  const read = await t.tool('vault_read_note').handler({ path: 'Archive/Plan.md' }, { toolCallId: 'r' });
  assert.equal(read.forModel, outside);
  const list = await t.tool('vault_list_folder').handler({ path: 'Archive' }, { toolCallId: 'l' });
  assert.equal(list.forModel, `${PREFIX}\`Archive\` is outside the folders the user allows: \`Wiki\`.`);
  assert.deepEqual(t.vault.writes, []);
});

test('allowed folders: the create-from-link hint ends with the narrower ask', async () => {
  const t = setup({ folders: ['Projects'] });
  const result = await create(t, { path: '[[Ideas]]', content: 'x' });
  assert.equal(result.forModel, `${PREFIX}[[Ideas]] is outside the folders the user allows: \`Projects\`. `
    + `New notes without a folder go to the vault root; give a link with a folder inside them, e.g. [[Projects/Ideas]]. ${NAMED}.`);
});

test('a create from a link naming a note outside the read scope ends with the ask; one naming a note inside does not (writable-folders verify 5.4)', async () => {
  const t = setup({ notes: { 'Wiki/A.md': PLAN, 'Archive/Plan.md': PLAN, 'Kinetic/instructions/House rules.md': 'rules' }, folders: ['Wiki'] });
  const outside = await create(t, { path: '[[Plan]]', content: 'x' }, 'n1');
  assert.equal(outside.reason, 'refused: link names a note');
  assert.equal(outside.forModel, `${PREFIX}[[Plan]] already names a note outside the folders the user allows: \`Wiki\`. ${ASK}.`);
  const inside = await create(t, { path: '[[A]]', content: 'x' }, 'n2');
  assert.equal(inside.reason, 'refused: link names a note');
  assert.equal(inside.forModel, `${PREFIX}[[A]] already names [[Wiki/A]]. Use vault_edit_note to change it, or give a link with another folder for a new note.`);
  const k = setup({ notes: { 'VT/Plan.md': PLAN, 'Kinetic/instructions/House rules.md': 'rules' } });
  const kinetic = await create(k, { path: '[[House rules]]', content: 'x' }, 'n3');
  assert.equal(kinetic.reason, 'refused: link names a note');
  assert.equal(kinetic.forModel, `${PREFIX}\`Kinetic\` holds the user's agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders". ${ASK}.`);
  assert.deepEqual(t.vault.writes, []);
  assert.deepEqual(k.vault.writes, []);
});

test('kinetic: a create or edit refused "kinetic folder" ends with the ask; the read refusal is unchanged', async () => {
  const t = setup({ notes: { 'VT/Plan.md': PLAN, 'Kinetic/instructions/House rules.md': 'rules' } });
  const message = `${PREFIX}\`Kinetic\` holds the user's agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders".`;
  const results = [
    await create(t, { path: 'Kinetic/agents/Helper.md', content: 'x' }, 'k1'),
    await create(t, { path: '[[Kinetic/agents/Helper]]', content: 'x' }, 'k2'),
    await edit(t, { path: 'Kinetic/instructions/House rules.md', old_text: 'rules', new_text: 'other' }, 'k3'),
    await edit(t, { path: '[[House rules]]', old_text: 'rules', new_text: 'other' }, 'k4'),
  ];
  for (const result of results) {
    assert.equal(result.reason, 'refused: kinetic folder');
    assert.equal(result.forModel, `${message} ${ASK}.`);
  }
  const read = await t.tool('vault_read_note').handler({ path: 'Kinetic/instructions/House rules.md' }, { toolCallId: 'r' });
  assert.equal(read.forModel, message);
  assert.deepEqual(t.vault.writes, []);
});

test('a write refused for a bad path (config folder, outside the vault) is unchanged: no ask', async () => {
  const t = setup();
  for (const path of ['.obsidian/a.md', '../a.md']) {
    const result = await create(t, { path, content: 'x' }, path);
    assert.ok(!result.forModel.includes(ASK), result.forModel);
  }
});

// ── The selected agent's folders (agent-scopes 2.2) ──────────────────────────

const CURATOR = { name: 'wiki-curator', read: ['Wiki/test'], write: ['Wiki/test/pages'] };
const wikiNotes = () => ({ 'Wiki/test/raw/Source.md': PLAN, 'Wiki/test/pages/Topic.md': PLAN, 'Projects/Plan.md': PLAN });
const asAgent = (t, agent = CURATOR) => ({ ...t, tool: (name) => t.tools.tools(agent).find((x) => x.name === name) });
const ASK_TEXT = 'Do not create or change another note instead; tell the user and ask where it should go';
const WRITE_TEXT = (link) => `${PREFIX}${link} is outside the folders the agent \`wiki-curator\` changes, so nothing was written; you can still read it. Its write folders: \`Wiki/test/pages\`. The user can change them in the agent note's \`kinetic-write\`. ${ASK_TEXT}.`;

test('agent write: an edit and a create outside the write folders are refused; nothing is written, journaled or reviewed', async () => {
  const t = asAgent(setup({ notes: wikiNotes() }));
  const before = t.vault.notes().sort();
  const results = [
    await edit(t, { ...editArgs, path: 'Wiki/test/raw/Source.md' }, 'e1'),
    await create(t, { path: 'Wiki/test/raw/New.md', content: 'x' }, 'c1'),
    await create(t, { path: '[[Wiki/test/raw/Linked]]', content: 'x' }, 'c2'),
  ];
  assert.deepEqual(results.map((r) => r.reason), Array(3).fill('refused: agent write'));
  assert.equal(results[0].forModel, WRITE_TEXT('[[Wiki/test/raw/Source]]'));
  assert.equal(results[1].forModel, WRITE_TEXT('[[Wiki/test/raw/New]]'));
  assert.deepEqual(t.vault.notes().sort(), before);
  assert.equal(t.vault.textOf('Wiki/test/raw/Source.md'), PLAN);
  assert.equal(t.vault.writes.length, 0);
  assert.equal(t.tools.journal.entryFor('e1'), undefined);
  assert.deepEqual(t.tools.reviews.list('conv'), []);
  assert.ok(t.entries.some((e) => e.level === 'warn' && e.text === 'Path refused (agent write): vault_edit_note Wiki/test/raw/Source.md (agent wiki-curator)'), t.logText());
  assert.equal((await edit(t, { ...editArgs, path: 'Wiki/test/pages/Topic.md' }, 'e2')).ok, true);
});

test('agent write: a link without a folder gets the hint with the agent\'s first write folder', async () => {
  const t = asAgent(setup({ notes: wikiNotes(), newFolder: 'Wiki/test' }));
  const result = await create(t, { path: '[[Idea]]', content: 'x' });
  assert.equal(result.reason, 'refused: agent write');
  assert.equal(result.forModel, `${PREFIX}[[Idea]] is outside the folders the agent \`wiki-curator\` changes: \`Wiki/test/pages\`. New notes without a folder go to \`Wiki/test/\`; give a link with a folder inside them, e.g. [[Wiki/test/pages/Idea]]. If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go.`);
});

test('agent read: a link without a folder placed outside the read folders gets the hint with the agent\'s first write folder', async () => {
  const t = asAgent(setup({ notes: wikiNotes() }));
  const result = await create(t, { path: '[[Idea]]', content: 'x' });
  assert.equal(result.reason, 'refused: agent read');
  assert.equal(result.forModel, `${PREFIX}[[Idea]] is outside the folders the agent \`wiki-curator\` reads: \`Wiki/test\`. The user can change them in the agent note's \`kinetic-read\`. New notes without a folder go to the vault root; give a link with a folder inside them, e.g. [[Wiki/test/pages/Idea]]. If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go.`);
  assert.equal(t.vault.writes.length, 0);
  // Without write folders the hint names the first read folder.
  const reader = asAgent(setup({ notes: wikiNotes() }), { name: 'wiki-curator', read: ['Wiki/test'], write: null });
  assert.match((await create(reader, { path: '[[Idea]]', content: 'x' })).forModel, /e\.g\. \[\[Wiki\/test\/Idea\]\]/);
  assert.ok(t.entries.some((e) => e.level === 'warn' && e.text === 'Path refused (agent read): vault_create_note [[Idea]] → Idea.md (agent wiki-curator)'), t.logText());
});

test('agent read: a write outside the read folders says to ask the user', async () => {
  const t = asAgent(setup({ notes: wikiNotes() }));
  for (const result of [
    await edit(t, { ...editArgs, path: 'Projects/Plan.md' }),
    await create(t, { path: 'Projects/New.md', content: 'x' }),
    await create(t, { path: '[[Plan]]', content: 'x' }),
  ]) {
    assert.equal(result.reason.startsWith('refused'), true);
    assert.ok(result.forModel.endsWith(`${ASK_TEXT}.`), result.forModel);
  }
  assert.equal(t.vault.writes.length, 0);
});

test('agent write: "writable" decides before the agent\'s folders', async () => {
  const t = asAgent(setup({ notes: wikiNotes(), writable: ['Wiki/test/pages'] }));
  assert.equal((await edit(t, { ...editArgs, path: 'Wiki/test/raw/Source.md' })).reason, 'refused: writable');
});

test('agent write: every entry ignored refuses every write', async () => {
  const t = asAgent(setup({ notes: wikiNotes(), writable: ['Projects'] }), { name: 'wiki-curator', read: null, write: ['Wiki'] });
  const result = await edit(t, { ...editArgs, path: 'Projects/Plan.md' });
  assert.equal(result.reason, 'refused: agent write');
  assert.match(result.forModel, /every folder in the agent `wiki-curator`'s `kinetic-write` is ignored, so it can change no note, nothing was written\./);
});

test('agent write: Decline still reverts an applied write after the agent\'s folders change', async () => {
  const agent = { ...CURATOR, write: ['Wiki/test/pages'] };
  const t = asAgent(setup({ notes: wikiNotes() }), agent);
  t.tools.reviews.bind('d1', 'conv', 't1');
  assert.equal((await edit(t, { ...editArgs, path: 'Wiki/test/pages/Topic.md' }, 'd1')).ok, true);
  agent.write.length = 0;
  agent.write.push('Wiki/test/raw');
  await t.tools.reviews.decline('conv', 'Wiki/test/pages/Topic.md', 'button');
  assert.equal(t.vault.textOf('Wiki/test/pages/Topic.md'), PLAN);
});

// ── Append (vault-append-note 2.4) ──

const LOG = '# Log\n\n## Concepts\n- a\n\n### Older\n- b\n\n## Sources\n- s\n';
const append = (t, args, id = 'a1') => t.tool('vault_append_note').handler(args, { toolCallId: id });
const logSetup = (opts = {}) => setup({ notes: { 'VT/Log.md': LOG }, ...opts });

test('append: to the end of the note, with the result, the info line, the journal entry and applied', async () => {
  const t = setup({ notes: { 'VT/Log.md': '- 2026-12-13 ingest A\n' } });
  const result = await append(t, { path: '[[VT/Log]]', content: '- 2026-12-14 ingest B' });
  const after = '- 2026-12-13 ingest A\n- 2026-12-14 ingest B\n';
  assert.deepEqual(result, {
    ok: true,
    text: 'Appended 1 line to the end of [[VT/Log]] (22 → 44 characters).',
    applied: { path: 'VT/Log.md', before: '- 2026-12-13 ingest A\n', after },
  });
  assert.equal(t.vault.textOf('VT/Log.md'), after);
  const entry = t.tools.journal.entryFor('a1');
  assert.deepEqual([entry.tool, entry.path, entry.before, entry.after], ['vault_append_note', 'VT/Log.md', '- 2026-12-13 ingest A\n', after]);
  assert.deepEqual(t.entries.filter((e) => e.level === 'info').map((e) => [e.source, e.text]),
    [['vault-tools', 'Write applied: vault_append_note VT/Log.md (end of note, 1 line, 22 → 44 characters)']]);
});

test('append: to a section; the result names it, the log says "section" and never the heading or the text', async () => {
  const t = logSetup();
  const result = await append(t, { path: '[[VT/Log#Concepts]]', content: '- [[VT/New]]\n- second' });
  assert.equal(result.ok, true);
  assert.match(result.text, /^Appended 2 lines to \[\[VT\/Log#Concepts\]\] \(/);
  assert.equal(t.vault.textOf('VT/Log.md'), LOG.replace('- b\n', '- b\n- [[VT/New]]\n- second\n'));
  assert.match(t.logText(), /info Write applied: vault_append_note VT\/Log\.md \(section, 2 lines, /);
  assert.doesNotMatch(t.logText(), /Concepts|second|VT\/New/);
});

test('append: a nested heading link is named as written', async () => {
  const t = logSetup();
  const result = await append(t, { path: '[[VT/Log#Concepts#Older]]', content: '- c' });
  assert.match(result.text, /to \[\[VT\/Log#Concepts#Older\]\] /);
  assert.equal(t.vault.textOf('VT/Log.md'), LOG.replace('- b\n', '- b\n- c\n'));
});

test('append: a link that fits two notes adds the ambiguity clause', async () => {
  const t = setup({ notes: { 'A/Log.md': 'x', 'B/Log.md': 'y' } });
  const result = await append(t, { path: '[[Log]]', content: 'z' });
  assert.match(result.text, /\[\[Log\]\] fits 2 notes/);
});

test('append: two appends started without awaiting both apply in order', async () => {
  const t = setup({ notes: { 'VT/Log.md': '- A\n' } });
  t.vault.transform = async (path, fn) => {
    const text = t.vault.textOf(path);
    await new Promise((resolve) => setImmediate(resolve));
    const next = fn(text);
    if (next === null || next === text) return 'unchanged';
    t.vault.setText(path, next);
    return 'written';
  };
  const results = await Promise.all([append(t, { path: 'VT/Log.md', content: '- B' }, 'a1'), append(t, { path: 'VT/Log.md', content: '- C' }, 'a2')]);
  assert.deepEqual(results.map((r) => r.ok), [true, true]);
  assert.equal(t.vault.textOf('VT/Log.md'), '- A\n- B\n- C\n');
  assert.equal(t.tools.journal.entryFor('a2').before, t.tools.journal.entryFor('a1').after);
});

test('append: a heading the append before wrote is found, although the metadata cache has not caught up', async () => {
  const t = setup({ notes: { 'VT/Log.md': '- A\n' } });
  await append(t, { path: 'VT/Log.md', content: '## Today' }, 'a1');
  const result = await append(t, { path: '[[VT/Log#Today]]', content: '- B' }, 'a2');
  assert.equal(result.ok, true);
  assert.equal(t.vault.textOf('VT/Log.md'), '- A\n## Today\n- B\n');
});

test('append: a missing section writes nothing and lists the note\'s headings', async () => {
  const t = logSetup();
  const result = await append(t, { path: '[[VT/Log#Budget]]', content: 'x' });
  assert.equal(result.reason, 'refused: heading not found');
  assert.equal(result.refused, true);
  assert.equal(result.forModel, `${PREFIX}\`[[VT/Log#Budget]]\` is not a heading in [[VT/Log]] as it is now, so nothing was written. Its headings: # Log, ## Concepts, ### Older, ## Sources.`);
  assert.deepEqual(t.vault.writes, []);
  assert.equal(t.tools.journal.size, 0);
  assert.doesNotMatch(t.logText(), /Budget|Concepts/);
});

test('append: too large is refused; the note is unchanged', async () => {
  const t = setup({ notes: { 'VT/Big.md': 'x'.repeat(999_999) } });
  const result = await append(t, { path: 'VT/Big.md', content: 'yy' });
  assert.equal(result.reason, 'refused: too large');
  assert.equal(t.vault.textOf('VT/Big.md').length, 999_999);
});

test('append: a note that vanished is "note missing"; a throwing write is a failure with the error line, nothing journaled', async () => {
  const gone = logSetup();
  gone.vault.transform = async () => 'missing';
  const missing = await append(gone, { path: 'VT/Log.md', content: 'x' });
  assert.equal(missing.reason, 'refused: note missing');
  assert.match(missing.forModel, /no note found for \[\[VT\/Log\]\]\. An append never creates/);
  const broken = logSetup();
  broken.vault.transform = async () => { throw new Error('disk full'); };
  const failed = await append(broken, { path: 'VT/Log.md', content: 'x' });
  assert.equal(failed.reason, 'write failed');
  assert.match(broken.logText(), /error Writing VT\/Log\.md failed/);
  assert.equal(gone.tools.journal.size + broken.tools.journal.size, 0);
});

test('append: transform running fn twice: the record of the second run is the one that wrote', async () => {
  const t = setup({ notes: { 'VT/Log.md': '- A\n' } });
  const real = t.vault.transform;
  t.vault.transform = (path, fn) => {
    fn('- an older text\n');
    return real(path, fn);
  };
  const result = await append(t, { path: 'VT/Log.md', content: '- B' });
  assert.deepEqual(result.applied, { path: 'VT/Log.md', before: '- A\n', after: '- A\n- B\n' });
});

test('append: off, then the read scope, then the write scope; nothing is written by any of them', async () => {
  const off = logSetup({ enabled: true });
  const handler = off.tool('vault_append_note');
  off.settings.vaultWriteToolsEnabled = false;
  assert.equal((await handler.handler({ path: '[[VT/Log]]', content: 'x' }, { toolCallId: 'o' })).reason, 'refused: note changes off');
  const read = logSetup({ folders: ['Projects'], writable: ['Projects/x'] });
  assert.equal((await append(read, { path: '[[VT/Log]]', content: 'x' })).reason, 'refused: allowed');
  const write = logSetup({ writable: ['Other'] });
  assert.equal((await append(write, { path: '[[VT/Log]]', content: 'x' })).reason, 'refused: writable');
  for (const t of [off, read, write]) assert.deepEqual(t.vault.writes, []);
});

test('append: offered only while note changes are on; its parameters', () => {
  assert.equal(setup({ enabled: false }).tool('vault_append_note'), undefined);
  const { parameters } = setup().tool('vault_append_note');
  assert.deepEqual(parameters.required, ['path', 'content']);
  assert.equal(parameters.additionalProperties, false);
  assert.deepEqual([parameters.properties.content.minLength, parameters.properties.content.maxLength], [1, 200_000]);
});

// ── Descriptions (vault-append-note 3.2) ──

test('append: its description and content say Obsidian Flavored Markdown, not in a code fence, and when to use it', () => {
  const t = setup();
  const { description, parameters } = t.tool('vault_append_note');
  assert.match(description, /Obsidian Flavored Markdown/);
  assert.match(parameters.properties.content.description, /Obsidian Flavored Markdown, not wrapped in a code fence/);
  assert.match(description, /logs and lists/);
  assert.match(description, /\[\[Wiki\/index#Concepts\]\]/);
  assert.match(description, /end of that section/);
  assert.match(description, /\[\[Wiki\/log\]\]` to add at the end of the note/);
  assert.match(description, /never creates a note or a section/);
  assert.doesNotMatch(description, /\.md\b/);
  assert.doesNotMatch(description, /approv/i);
  assert.match(t.tool('vault_edit_note').description, /To add text at the end of a note or a section, use vault_append_note\./);
});

test('append: every refusal has one warn line with the tool, path and reason, and no text of the note or the call', async () => {
  const t = setup({ notes: { 'VT/Log.md': '## Secret heading\n', 'VT/Big.md': 'x'.repeat(999_999) } });
  const calls = [
    { path: 'VT/Log.md', content: 7 },
    { path: 'VT/Gone.md', content: 'hidden words' },
    { path: 'VT/Big.md', content: 'hidden words' },
  ];
  for (const [i, args] of calls.entries()) await append(t, args, `w${i}`);
  const handler = t.tool('vault_append_note');
  t.settings.vaultWriteToolsEnabled = false;
  await handler.handler({ path: 'VT/Log.md', content: 'hidden words' }, { toolCallId: 'off' });
  assert.deepEqual(t.entries.filter((e) => e.level === 'warn').map((e) => [e.source, e.text]), [
    ['vault-tools', 'Write refused (invalid arguments): vault_append_note VT/Log.md'],
    ['vault-tools', 'Write refused (note missing): vault_append_note VT/Gone.md'],
    ['vault-tools', 'Write refused (too large): vault_append_note VT/Big.md'],
    ['vault-tools', 'Write called while note changes are off: vault_append_note'],
  ]);
  assert.doesNotMatch(t.logText(), /hidden words|Secret heading/);
});

// ── note-name-check 2.3, 2.4 ─────────────────────────────────────────────────

test('create: a bracketed link with display text says it was dropped; other creates say nothing', async () => {
  const t = setup();
  const result = await create(t, { path: '[[Plan2|v2]]', content: 'abc' });
  assert.equal(result.text, 'Created [[Plan2]] (3 characters). The display text `v2` was dropped.');
  assert.equal(t.vault.textOf('Plan2.md'), 'abc');
  const plain = await create(t, { path: '[[Plain]]', content: 'abc' }, 'c2');
  assert.equal(plain.text, 'Created [[Plain]] (3 characters).');
});

test('create: a refused name writes nothing, shows "refused: invalid name" and journals nothing', async () => {
  const t = setup();
  const result = await create(t, { path: 'Scratch/Plan: v2?.md', content: 'hello' });
  assert.equal(result.reason, 'refused: invalid name');
  assert.equal(result.refused, true);
  assert.equal(t.vault.writes.length, 0);
  assert.equal(t.tools.journal.size, 0);
});

test('create: a write that throws is still a failure, logged at error', async () => {
  const t = setup();
  t.vault.failWrite = new Error('disk full');
  const result = await create(t, { path: 'VT/Fine.md', content: 'x' });
  assert.equal(result.reason, 'write failed');
  assert.match(t.logText(), /error Writing VT\/Fine\.md failed/);
});

// ── vault-move-note 2.2: the queue for two places (design.md D7) ──

test('NoteWriteQueue with several keys: waits on all of them, order kept on both, other notes do not wait', async () => {
  const queue = new NoteWriteQueue();
  const order = [];
  const step = (name, ms) => () => new Promise((resolve) => setTimeout(() => { order.push(name); resolve(name); }, ms));
  const results = await Promise.all([
    queue.run('A.md', step('a', 20)),
    queue.run('B.md', step('b', 5)),
    queue.run(['A.md', 'C.md'], step('move AC', 1)),
    queue.run('C.md', step('c after move', 1)),
    queue.run('D.md', step('d', 1)),
  ]);
  assert.deepEqual(results, ['a', 'b', 'move AC', 'c after move', 'd']);
  assert.deepEqual(order, ['d', 'b', 'a', 'move AC', 'c after move']);
});

test('NoteWriteQueue: opposite moves started together both end, in the order they started', async () => {
  const queue = new NoteWriteQueue();
  const order = [];
  const run = (keys, name) => queue.run(keys, async () => { order.push(name); });
  await Promise.all([run(['A/Plan.md', 'B/Plan.md'], 'first'), run(['B/Plan.md', 'A/Plan.md'], 'second')]);
  assert.deepEqual(order, ['first', 'second']);
});

test('NoteWriteQueue: two spellings of one key count once (a case-only rename), a failing step does not stop the chain, no key is left behind', async () => {
  const queue = new NoteWriteQueue();
  await assert.rejects(queue.run(['VT/Plan.md', 'vt/plan.md'], async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await queue.run(['VT/Plan.md', 'vt/plan.md'], async () => 'next'), 'next');
  assert.equal(await queue.run(['X.md', 'Y.md'], async () => 'xy'), 'xy');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queue.size, 0);
});

// ── vault_move_note (vault-move-note 2.4) ──

const moveNotes = { 'Inbox/Plan.md': '# Plan\nStatus: draft\n', 'Other/Z.md': 'z' };
const moveSetup = (opts = {}) => setup({ notes: moveNotes, ...opts });
const mv = (t, args, id = 'm1') => t.tool('vault_move_note').handler(args, { toolCallId: id });

test('move: the result names both links and what became of the links; the info line holds the paths and the link state', async () => {
  const t = moveSetup();
  const states = [
    [{ state: 'none' }, 'No other note links to it.', 'none'],
    [{ state: 'intact', notes: 2 }, 'Links to it in 2 notes still work.', 'intact in 2 notes'],
    [{ state: 'updated', notes: 3 }, 'Obsidian updated the links to it in 3 notes.', 'updated in 3 notes'],
    [{ state: 'kept', notes: 1 }, 'Links to it in 1 note still use the old name and no longer open it; Obsidian did not update them. Change them only if the user asks.', 'kept in 1 note'],
    [{ state: 'unknown' }, 'It is not known whether links to it were updated.', 'unknown'],
  ];
  let from = 'Inbox/Plan.md';
  for (const [i, [links, sentence, log]] of states.entries()) {
    const to = `Moved${i}/Plan.md`;
    t.vault.moveResult = { links, rewritten: [], unclear: 0 };
    const result = await mv(t, { path: `[[${from.replace(/\.md$/, '')}]]`, new_path: `[[${to.replace(/\.md$/, '')}]]` }, `m${i}`);
    assert.deepEqual(result, { ok: true, text: `Moved [[${from.replace(/\.md$/, '')}]] to [[${to.replace(/\.md$/, '')}]]. ${sentence}` });
    assert.ok(t.entries.some((e) => e.level === 'info' && e.text === `Write applied: vault_move_note ${from} → ${to} (links: ${log})`), log);
    from = to;
  }
});

test('move: display text and an ambiguous name are said in the result', async () => {
  const t = setup({ notes: { 'Inbox/Plan.md': 'p', 'Archive/Plan.md': 'q' } });
  const result = await mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Roadmap|Our roadmap]]' });
  assert.equal(result.text, 'Moved [[Inbox/Plan]] to [[Inbox/Roadmap]]. No other note links to it. The display text `Our roadmap` was dropped.');
  const u = setup({ notes: { 'Inbox/Plan.md': 'p', 'Archive/Plan.md': 'q' } });
  const ambiguous = await mv(u, { path: '[[Plan]]', new_path: '[[Archive/Plan2]]' }, 'm2');
  assert.match(ambiguous.text, /\[\[Plan\]\] fits 2 notes/);
});

test('move: the note is moved once, the move is in the journal while Obsidian\'s dialog is still open, and the call ends after it', async () => {
  const t = moveSetup();
  let release;
  t.vault.holdMove = new Promise((resolve) => { release = resolve; });
  let ended = false;
  const done = mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' }).then((r) => { ended = true; return r; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ended, false);
  assert.deepEqual(t.vault.moves, [['Inbox/Plan.md', 'Projects/Plan.md']]);
  const entry = t.tools.journal.entryFor('m1');
  assert.deepEqual([entry.kind, entry.tool, entry.from, entry.to], ['move', 'vault_move_note', 'Inbox/Plan.md', 'Projects/Plan.md']);
  assert.ok(t.logText().includes('debug Note moved, Obsidian handles its links: Inbox/Plan.md → Projects/Plan.md'));
  release();
  assert.equal((await done).ok, true);
  assert.equal(t.tools.journal.size, 1);
});

test('move: an edit and a move in one step, in both orders, in the queue of both places', async () => {
  const t = moveSetup();
  const [e, m] = await Promise.all([edit(t, { path: '[[Inbox/Plan]]', old_text: 'draft', new_text: 'final' }, 'e1'), mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' })]);
  assert.deepEqual([e.ok, m.ok], [true, true]);
  assert.equal(t.vault.textOf('Projects/Plan.md'), '# Plan\nStatus: final\n');
  const u = moveSetup();
  const [m2, e2] = await Promise.all([mv(u, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' }), edit(u, { path: '[[Inbox/Plan]]', old_text: 'draft', new_text: 'final' }, 'e1')]);
  assert.equal(m2.ok, true);
  assert.equal(e2.ok, false, 'the old link names no note any more');
  assert.equal(e2.reason, 'refused: note missing');
  const w = moveSetup();
  const [m3, e3] = await Promise.all([mv(w, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' }), edit(w, { path: '[[Projects/Plan]]', old_text: 'draft', new_text: 'final' }, 'e1')]);
  assert.equal(m3.ok, true);
  assert.equal(e3.ok, false, 'checked before the move: nothing is at the new place yet');
});

test('move: a write to the new place waits for the move; a write to another note does not', async () => {
  const t = moveSetup();
  let release;
  t.vault.holdMove = new Promise((resolve) => { release = resolve; });
  const m = mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const other = await edit(t, { path: '[[Other/Z]]', old_text: 'z', new_text: 'y' }, 'e2');
  assert.equal(other.ok, true, 'another note does not wait');
  const sameFolder = create(t, { path: '[[Projects/Plan]]', content: 'x' }, 'c3');
  await new Promise((resolve) => setTimeout(resolve, 5));
  release();
  assert.equal((await m).ok, true);
  const refusedCreate = await sameFolder;
  assert.equal(refusedCreate.ok, false, 'the create waited for the move, and the new place is taken by the moved note');
  assert.equal(refusedCreate.reason, 'refused: link names a note');
});

test('move: opposite moves and a case-only rename both end', async () => {
  const t = setup({ notes: { 'A/Plan.md': 'a' } });
  t.vault.holdMove = null;
  const [first, second] = await Promise.all([mv(t, { path: '[[A/Plan]]', new_path: '[[B/Plan]]' }, 'm1'), mv(t, { path: '[[B/Plan]]', new_path: '[[A/Plan]]' }, 'm2')]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, false, 'checked before the first moved: no note at B/Plan yet');
  const c = setup({ notes: { 'VT/plan.md': 'p' } });
  assert.equal((await mv(c, { path: '[[VT/plan]]', new_path: '[[Plan]]' })).ok, true);
  assert.deepEqual(c.vault.moves, [['VT/plan.md', 'VT/Plan.md']]);
});

test('move: Obsidian says the place is taken or the note gone after the check: refused, nothing recorded', async () => {
  const t = moveSetup();
  t.vault.moveResult = { links: { state: 'none' } };
  const origin = t.vault.moveOne;
  t.vault.moveOne = async () => ({ type: 'exists' });
  const taken = await mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' });
  assert.equal(taken.reason, 'refused: note exists');
  t.vault.moveOne = async () => ({ type: 'missing' });
  const gone = await mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' }, 'm2');
  assert.equal(gone.reason, 'refused: note missing');
  assert.equal(t.tools.journal.size, 0);
  void origin;
});

test('move: a failure before the move is a failure inside the plugin, logged with the error, nothing recorded', async () => {
  const t = moveSetup();
  t.vault.failMove = new Error('ENOENT');
  const result = await mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' });
  assert.deepEqual(result, { ok: false, forModel: 'Moving [[Inbox/Plan]] failed inside the plugin; it may not have been moved. Tell the user; do not retry.', reason: 'write failed' });
  assert.equal(t.tools.journal.size, 0);
  const error = t.entries.find((e) => e.level === 'error');
  assert.ok(error.text.startsWith('Moving Inbox/Plan.md failed'), error.text);
});

test('move: a failure after the move keeps the move, tells the agent the links are unknown, and logs an error', async () => {
  const t = moveSetup();
  const error = new Error('links failed');
  t.vault.moveResult = { links: { state: 'unknown' }, rewritten: [], unclear: 0, error };
  const result = await mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' });
  assert.equal(result.ok, true);
  assert.match(result.text, /^Moved \[\[Inbox\/Plan\]\] to \[\[Projects\/Plan\]\]\. Obsidian failed while it handled the links\. It is not known whether links to it were updated\.$/);
  assert.equal(t.tools.journal.size, 1);
  assert.ok(t.entries.some((e) => e.level === 'error' && e.text.startsWith('Links of Projects/Plan.md failed after the move')));
  // A rejection after onMoved is the same.
  const u = moveSetup();
  u.vault.afterMove = () => { throw new Error('late'); };
  const late = await mv(u, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' });
  assert.equal(late.ok, true);
  assert.match(late.text, /It is not known whether links to it were updated\./);
});

test('move: refused while note changes are off, with the warn line, and the open review follows the rename', async () => {
  const off = moveSetup({ enabled: false });
  assert.equal(off.tool('vault_move_note'), undefined);
  const t = moveSetup();
  t.tools.reviews.bind('e1', 'c1', 't1');
  await edit(t, { path: '[[Inbox/Plan]]', old_text: 'draft', new_text: 'final' }, 'e1');
  const handler = t.tool('vault_move_note');
  await handler.handler({ path: '[[Inbox/Plan]]', new_path: '[[Projects/Plan]]' }, { toolCallId: 'm1' });
  assert.deepEqual(t.tools.reviews.list('c1').map((r) => r.path), ['Projects/Plan.md']);
  t.settings.vaultWriteToolsEnabled = false;
  const refusedOff = await handler.handler({ path: '[[Projects/Plan]]', new_path: '[[X]]' }, { toolCallId: 'm9' });
  assert.equal(refusedOff.reason, 'refused: note changes off');
  assert.ok(t.entries.some((e) => e.level === 'warn' && e.text === 'Write called while note changes are off: vault_move_note'));
});

test('move: asks for the reviewed notes right before the rename; no linking note is named in the result or any line', async () => {
  const t = moveSetup();
  t.tools.reviews.bind('e1', 'c1', 't1');
  await edit(t, { path: '[[Other/Z]]', old_text: 'z', new_text: 'y' }, 'e1');
  t.vault.moveResult = { links: { state: 'updated', notes: 1 }, rewritten: [{ path: 'Other/Z.md', changes: [{ from: '[[Plan]]', to: '[[Roadmap]]' }] }], unclear: 0 };
  const result = await mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Roadmap]]' });
  assert.deepEqual(t.vault.reviewedAsked, [['Other/Z.md']]);
  assert.ok(!result.text.includes('Z'), result.text);
  const moveLines = t.entries.filter((e) => /vault_move_note|Note moved|Updated links/.test(e.text));
  assert.ok(moveLines.length >= 2);
  assert.ok(!moveLines.some((e) => e.text.includes('Other/Z') || e.text.includes('[[Plan]]')), moveLines.map((e) => e.text).join('\n'));
});

test('move: the links Obsidian rewrote are put into the reviewed note\'s stored texts, with a counts-only debug line', async () => {
  const t = moveSetup();
  t.tools.reviews.bind('e1', 'c1', 't1');
  t.vault.setText('Other/Z.md', 'z [[Plan]]');
  await edit(t, { path: '[[Other/Z]]', old_text: 'z', new_text: 'y' }, 'e1');
  t.vault.moveResult = { links: { state: 'updated', notes: 1 }, rewritten: [{ path: 'Other/Z.md', changes: [{ from: '[[Plan]]', to: '[[Roadmap]]' }] }], unclear: 0 };
  await mv(t, { path: '[[Inbox/Plan]]', new_path: '[[Projects/Roadmap]]' });
  const part = t.tools.reviews.reviews.get('c1\u0000Other/Z.md').parts[0];
  assert.ok(part.before.includes('[[Roadmap]]') && part.after.includes('[[Roadmap]]'), [part.before, part.after].join('|'));
  assert.ok(t.entries.some((e) => e.level === 'debug' && e.text === 'Updated links followed in 1 reviewed notes, 0 unclear'));
});
