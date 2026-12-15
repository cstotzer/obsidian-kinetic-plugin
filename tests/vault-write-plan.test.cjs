// The checks of a vault write and `replaceOnce` (src/core/vault-tools/plan.ts):
// vault-write-tools design.md, Decision 5; write-without-card design.md, Decision 3, task 3.3.
// The passage is looked for in the handler, on the note's current text (vault-write-tools.test.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { vaultToolContext } = require('./helpers/vault-tool-context.cjs');

const P = loadSource('core/vault-tools/plan.ts');
const { REFUSAL_PREFIX } = loadSource('core/permissions/feedback.ts');
const { refusal } = loadSource('core/vault-tools/results.ts');

const PREFIX = 'Not a user decision: the plugin refused this call because ';

function setup(notes = { 'VT/Plan.md': '# Plan\nStatus: draft\nTODO one\nTODO two\n' }, opts = {}) {
  return vaultToolContext({ vault: fakeVault({ notes, ...opts.vault }), ...opts });
}

function refused(result, pattern) {
  assert.equal(result.ok, false, 'refused');
  assert.ok(result.feedback.startsWith(PREFIX), result.feedback);
  assert.ok(result.feedback.endsWith('.'), 'reads as one sentence');
  if (pattern) assert.match(result.feedback, pattern);
}

test('the refusal wording lives in one place: REFUSAL_PREFIX builds refusal()', () => {
  assert.equal(REFUSAL_PREFIX, PREFIX);
  assert.equal(refusal('x'), `${PREFIX}x.`);
});

// ── vault_edit_note: the checks ──

test('edit: the checks give the note, the passage and the new text; nothing is read', () => {
  const { ctx, vault } = setup();
  const result = P.checkEdit(ctx, { path: 'VT/Plan.md', old_text: 'Status: draft', new_text: 'Status: final' });
  assert.deepEqual(result, { ok: true, check: { tool: 'vault_edit_note', path: 'VT/Plan.md', oldText: 'Status: draft', newText: 'Status: final' } });
  assert.equal(vault.freshReads, 0);
  assert.equal(vault.readCount, 0);
});

// ── replaceOnce (pure) ──

const DOC = '# Plan\nStatus: draft\nTODO one\nTODO two\n';

test('replaceOnce: a passage found once is replaced; the rest of the note is kept', () => {
  assert.deepEqual(P.replaceOnce(DOC, 'Status: draft', 'Status: final'), { type: 'replaced', after: '# Plan\nStatus: final\nTODO one\nTODO two\n' });
});

test('replaceOnce: a passage found 0 times is not-found; 2 times is many, with the count', () => {
  assert.deepEqual(P.replaceOnce(DOC, 'Status: done', 'x'), { type: 'not-found' });
  assert.deepEqual(P.replaceOnce(DOC, 'TODO', 'DONE'), { type: 'many', count: 2 });
});

test('replaceOnce: overlapping occurrences count (`aa` in `aaa` is 2)', () => {
  assert.deepEqual(P.replaceOnce('aaa', 'aa', 'b'), { type: 'many', count: 2 });
});

test('replaceOnce: CRLF note, LF passage: found on retry; the note keeps its CRLF endings', () => {
  assert.deepEqual(P.replaceOnce('one\r\ntwo\r\nthree\r\n', 'one\ntwo', 'uno\ndos'), { type: 'replaced', after: 'uno\r\ndos\r\nthree\r\n' });
});

test('replaceOnce: a CRLF retry that still finds nothing is not-found', () => {
  assert.deepEqual(P.replaceOnce('one\r\ntwo\r\n', 'one\nthree', 'x'), { type: 'not-found' });
});

test('replaceOnce: a note that would grow beyond 1,000,000 characters is too-large', () => {
  assert.deepEqual(P.replaceOnce('x'.repeat(999_990) + 'MARK', 'MARK', 'n'.repeat(20)), { type: 'too-large' });
  assert.equal(P.replaceOnce('x'.repeat(999_990) + 'MARK', 'MARK', 'n'.repeat(10)).type, 'replaced');
});

test('edit: old_text equal to new_text is refused as nothing to change', async () => {
  const { ctx } = setup();
  const result = await P.checkEdit(ctx, { path: 'VT/Plan.md', old_text: 'Status: draft', new_text: 'Status: draft' });
  refused(result, /nothing to change/);
  assert.equal(result.reason, 'nothing to change');
});

test('edit: each cap and argument type is refused as invalid arguments', async () => {
  const { ctx } = setup({ 'Big.md': 'x'.repeat(999_990) + 'MARK' });
  const cases = [
    [{ path: 'Big.md', old_text: '', new_text: 'x' }, /old_text/],
    [{ path: 'Big.md', old_text: 'a'.repeat(50_001), new_text: 'x' }, /50,000/],
    [{ path: 'Big.md', old_text: 'MARK', new_text: 'n'.repeat(200_001) }, /200,000/],
    [{ path: 'Big.md', old_text: 3, new_text: 'x' }, /old_text/],
    [{ path: 'Big.md', old_text: 'MARK' }, /new_text/],
  ];
  for (const [args, pattern] of cases) {
    const result = await P.checkEdit(ctx, args);
    refused(result, pattern);
    assert.match(result.feedback, /the arguments are invalid/);
    assert.equal(result.reason, 'invalid arguments');
  }
  assert.equal((await P.checkEdit(ctx, { path: 'Big.md', old_text: 'a'.repeat(50_000), new_text: 'x' })).ok, true, '50,000 is allowed');
});

test('edit: a missing note and a folder are refused', async () => {
  const { ctx } = setup();
  const missing = await P.checkEdit(ctx, { path: 'VT/Gone.md', old_text: 'a', new_text: 'b' });
  refused(missing, /no note exists at \[\[VT\/Gone\]\]\. Use vault_create_note for a new note, or vault_search_notes to find it\.$/);
  assert.equal(missing.reason, 'note missing');
  const { ctx: ctx2 } = setup({ 'Dir.md/x.md': 'x' });
  const folder = await P.checkEdit(ctx2, { path: 'Dir.md', old_text: 'a', new_text: 'b' });
  refused(folder, /`Dir\.md` is a folder/);
  assert.equal(folder.reason, 'is a folder');
});

test('edit: outside the allowed folders is refused by the scope, with its warn line', async () => {
  const { ctx, logText } = setup(undefined, { folders: ['Projects'] });
  const result = await P.checkEdit(ctx, { path: 'VT/Plan.md', old_text: 'Status: draft', new_text: 'x' });
  refused(result, /outside the folders the user allows/);
  assert.equal(result.reason, 'refused: allowed');
  assert.match(logText(), /Path refused \(allowed\): vault_edit_note VT\/Plan\.md/);
});

test('edit: the config folder is refused by the scope', async () => {
  const { ctx } = setup();
  refused(await P.checkEdit(ctx, { path: '.obsidian/app.md', old_text: 'a', new_text: 'b' }), /config folder/);
});

test('edit: the warn line of a refused check names the tool, path and reason, never note text', async () => {
  const { ctx, entries } = setup();
  await P.checkEdit(ctx, { path: 'VT/Plan.md', old_text: 'Status: draft', new_text: 'Status: draft' });
  const warn = entries.find((e) => e.level === 'warn');
  assert.equal(warn.text, 'Write refused (nothing to change): vault_edit_note VT/Plan.md');
  assert.ok(!entries.some((e) => e.level === 'debug' && /^Planned/.test(e.text)), 'no "Planned" line any more');
  const all = entries.map((e) => e.text).join('\n');
  for (const secret of ['Status', 'draft']) assert.ok(!all.includes(secret), secret);
});

// ── vault_create_note ──

test('create: a new note passes the checks with its path, text and placement', async () => {
  const { ctx } = setup();
  const result = await P.checkCreate(ctx, { path: 'VT/New.md', content: '- a\n- b\n' });
  assert.deepEqual(result, { ok: true, check: { tool: 'vault_create_note', path: 'VT/New.md', content: '- a\n- b\n', placement: 'path' } });
});

test('create: an existing note is refused with "use vault_edit_note"', async () => {
  const { ctx, logText } = setup();
  const result = await P.checkCreate(ctx, { path: 'VT/Plan.md', content: 'x' });
  refused(result, /^Not a user decision: .*\[\[VT\/Plan\]\] exists, so nothing was written\. Use vault_edit_note to change it\.$/);
  assert.equal(result.reason, 'note exists');
  assert.match(logText(), /Write refused \(note exists\): vault_create_note VT\/Plan\.md/);
});

test('create: a note or a parent folder in another case is refused, naming the existing path', async () => {
  const { ctx } = setup();
  const note = await P.checkCreate(ctx, { path: 'vt/plan.md', content: 'x' });
  refused(note, /\[\[VT\/Plan\]\] exists with a different case\. Use vault_edit_note to change it\.$/);
  assert.ok(!note.feedback.includes('.md'), note.feedback);
  assert.equal(note.reason, 'note exists with other case');
  const folder = await P.checkCreate(ctx, { path: 'vt/Other.md', content: 'x' });
  refused(folder, /`VT\/` exists with a different case; create the note under that folder\.$/);
  assert.ok(!folder.feedback.includes('.md'), folder.feedback);
  assert.equal(folder.reason, 'folder exists with other case');
});

test('create: a parent that is a note is refused', async () => {
  const { ctx } = setup();
  const result = await P.checkCreate(ctx, { path: 'VT/Plan.md/Sub.md', content: 'x' });
  refused(result, /\[\[VT\/Plan\]\] is not a folder/);
});

test('create: content cap and type, a missing path, and the scope', async () => {
  const { ctx } = setup(undefined, { folders: ['Projects'] });
  refused(await P.checkCreate(ctx, { path: 'Projects/A.md', content: 'c'.repeat(200_001) }), /200,000/);
  refused(await P.checkCreate(ctx, { path: 'Projects/A.md' }), /content/);
  refused(await P.checkCreate(ctx, { content: 'x' }), /vault path/);
  refused(await P.checkCreate(ctx, { path: 'VT/A.md', content: 'x' }), /outside the folders/);
  // Not ending in `.md` and no location rule refuses it: a link, as in Obsidian (note-link-create, Decision 3).
  assert.equal((await P.checkCreate(ctx, { path: 'Projects/A.txt', content: 'x' })).check.path, 'Projects/A.txt.md');
  refused(await P.checkCreate(ctx, { path: '.obsidian/A.md', content: 'x' }), /config folder/);
  assert.equal((await P.checkCreate(ctx, { path: 'Projects/A.md', content: '' })).ok, true, 'an empty note is allowed');
});

test('every refusal reads correctly after "because" (no capital, one closing full stop)', async () => {
  const { ctx } = setup();
  const results = [
    P.editRefusal(ctx, 'VT/Plan.md', { type: 'not-found' }),
    P.editRefusal(ctx, 'VT/Plan.md', { type: 'many', count: 2 }),
    P.editRefusal(ctx, 'VT/Plan.md', { type: 'too-large' }),
    P.noteMissing(ctx, 'VT/Plan.md'),
    P.noteExists(ctx, 'VT/Plan.md'),
    await P.checkEdit(ctx, { path: 'VT/Gone.md', old_text: 'a', new_text: 'b' }),
    await P.checkEdit(ctx, { path: 'VT/Plan.md', old_text: 'a', new_text: 'a' }),
    await P.checkEdit(ctx, { path: 'VT/Plan.md', old_text: '', new_text: 'a' }),
    await P.checkCreate(ctx, { path: 'VT/Plan.md', content: 'x' }),
  ];
  for (const r of results) {
    const rest = (r.feedback ?? r.forModel).slice(PREFIX.length);
    assert.ok(/^[a-z`[]/.test(rest), rest);
    assert.ok(!rest.endsWith('..'), rest);
  }
});

// ── Edit by a link (note-link-tools 4.3) ──

test('edit by link: [[Plan]] plans against the resolved path; a heading in the link is ignored', async () => {
  const { ctx, vault } = setup();
  for (const path of ['[[Plan]]', 'Plan', '[[Plan|the plan]]', '[[Plan#Nope]]', '[[Plan#^blk]]']) {
    const result = await P.checkEdit(ctx, { path, old_text: 'Status: draft', new_text: 'Status: final' });
    assert.equal(result.ok, true, path);
    assert.equal(result.check.path, 'VT/Plan.md');
  }
  assert.equal(vault.readCount, 0);
});

test('edit by link: [[Folder/Note]] plans against that note, also when the name fits two notes', async () => {
  const vault = fakeVault({ notes: { 'A/Twin.md': 'a draft', 'B/Twin.md': 'b draft' } });
  const { ctx } = vaultToolContext({ vault });
  for (const [path, expected] of [['[[A/Twin]]', 'A/Twin.md'], ['[[B/Twin]]', 'B/Twin.md'], ['B/Twin', 'B/Twin.md'], ['[[B/Twin|the other]]', 'B/Twin.md']]) {
    const result = await P.checkEdit(ctx, { path, old_text: 'draft', new_text: 'final' });
    assert.equal(result.ok, true, path);
    assert.equal(result.check.path, expected, path);
    assert.equal(result.check.link.fits, 1, `${path}: a folder-qualified link fits one note`);
  }
});

test('edit by link: a heading link finds a passage outside the section (the whole note is searched)', async () => {
  const vault = fakeVault({ notes: { 'VT/Plan.md': 'Status: draft\n## Goals\ngoal\n' }, headings: { 'VT/Plan.md': [{ text: 'Goals', level: 2, line: 2 }] } });
  const t = vaultToolContext({ vault });
  const result = await P.checkEdit(t.ctx, { path: '[[Plan#Goals]]', old_text: 'Status: draft', new_text: 'Status: final' });
  assert.equal(result.ok, true);
  assert.equal(result.check.path, 'VT/Plan.md');
  assert.equal(P.replaceOnce('Status: draft\n## Goals\ngoal\n', result.check.oldText, result.check.newText).after, 'Status: final\n## Goals\ngoal\n');
});

test('edit by link: a link that fits two notes carries the link and the other note on the plan', async () => {
  const vault = fakeVault({ notes: { 'VT/Plan.md': 'a draft', 'Old/Plan.md': 'b' }, links: { Plan: 'VT/Plan.md' } });
  const { ctx } = vaultToolContext({ vault });
  const result = await P.checkEdit(ctx, { path: '[[Plan]]', old_text: 'draft', new_text: 'final' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.check.link, { written: '[[Plan]]', name: '[[Plan]]', subpath: null, others: ['Old/Plan.md'], fits: 2 });
});

test('edit by link: a link to nothing is refused as a missing note, naming the link and no path', async () => {
  const { ctx, entries } = setup();
  const result = await P.checkEdit(ctx, { path: '[[Missing#Heading|text]]', old_text: 'a', new_text: 'b' });
  refused(result, /no note found for \[\[Missing#Heading\]\]\. Use vault_search_notes to find it, or vault_create_note for a new note/);
  assert.equal(result.reason, 'note missing');
  assert.ok(!entries.some((e) => /Heading|text/.test(e.text)), 'no heading or display text in a log line');
});

test('edit by link: outside "Allowed folders" is refused before any read, without the path, with the warn line', async () => {
  const { ctx, vault, entries } = setup({ 'Journal/Diary.md': 'private', 'Projects/Plan.md': 'x' }, { folders: ['Projects'] });
  const result = await P.checkEdit(ctx, { path: '[[Diary]]', old_text: 'private', new_text: 'public' });
  refused(result, /\[\[Diary\]\] names a note outside the folders the user allows: `Projects`/);
  assert.ok(!result.feedback.includes('Journal/Diary.md'));
  assert.equal(result.reason, 'refused: allowed');
  assert.equal(vault.freshReads, 0);
  assert.deepEqual(entries.filter((e) => e.level === 'warn').map((e) => e.text), ['Path refused (allowed): vault_edit_note [[Diary]] → Journal/Diary.md']);
});

test('edit by link: an empty link name is refused as invalid arguments', async () => {
  const { ctx } = setup();
  const result = await P.checkEdit(ctx, { path: '[[#Goals]]', old_text: 'a', new_text: 'b' });
  refused(result, /the arguments are invalid: a link needs a note name/);
  assert.equal(result.reason, 'invalid arguments');
});

// ── vault_create_note given a link (note-link-create 1.1; design.md Decisions 3, 4, 8) ──

function createSetup({ newFolder = '', folders = [], notes, files } = {}) {
  const base = notes ?? { 'VT/Plan.md': '# Plan', 'Journal/Diary.md': 'x' };
  return vaultToolContext({ vault: fakeVault({ notes: base, newNoteFolder: newFolder, ...(files ? { files } : {}) }), folders });
}

test('create by link: a link without a folder is planned in the new-note folder; the debug line names the placement', async () => {
  const root = createSetup();
  const atRoot = await P.checkCreate(root.ctx, { path: '[[Ideas]]', content: 'x' });
  assert.deepEqual(atRoot, { ok: true, check: { tool: 'vault_create_note', path: 'Ideas.md', content: 'x', placement: 'new-note location' } });
  const inbox = createSetup({ newFolder: 'Inbox' });
  const result = await P.checkCreate(inbox.ctx, { path: '[[Ideas]]', content: 'x' });
  assert.equal(result.check.path, 'Inbox/Ideas.md');
  assert.ok(inbox.entries.some((e) => e.level === 'debug' && e.source === 'vault-tools' && e.text === 'Placed new note: vault_create_note [[Ideas]] → Inbox/Ideas.md (new-note location)'), inbox.logText());
});

test('create by link: a link with a folder is planned at that path, missing folders included; a path says "path"', async () => {
  const { ctx } = createSetup({ newFolder: 'Inbox' });
  const link = await P.checkCreate(ctx, { path: '[[Some Folder/Scratch]]', content: 'x' });
  assert.equal(link.check.path, 'Some Folder/Scratch.md');
  assert.equal(link.check.placement, 'link folder');
  const path = await P.checkCreate(ctx, { path: 'VT/New.md', content: 'x' });
  assert.equal(path.check.placement, 'path');
});

test('create by link: outside "Allowed folders" is refused with the hint for the folder and for the root', async () => {
  const inbox = createSetup({ newFolder: 'Inbox', folders: ['Projects'] });
  const a = await P.checkCreate(inbox.ctx, { path: '[[Ideas]]', content: 'x' });
  refused(a, /^Not a user decision: .*\[\[Ideas\]\] is outside the folders the user allows: `Projects`\. New notes without a folder go to `Inbox\/`; give a link with a folder inside them, e\.g\. \[\[Projects\/Ideas\]\]\. If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go\.$/);
  assert.ok(!a.feedback.includes('.md'), a.feedback);
  assert.match(inbox.logText(), /Path refused \(allowed\): vault_create_note \[\[Ideas\]\] → Inbox\/Ideas\.md/);
  const root = createSetup({ folders: ['Projects'] });
  refused(await P.checkCreate(root.ctx, { path: '[[Ideas]]', content: 'x' }), /New notes without a folder go to the vault root; give a link with a folder inside them, e\.g\. \[\[Projects\/Ideas\]\]\. If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go\.$/);
  const folder = createSetup({ newFolder: 'Inbox', folders: ['Projects'] });
  const withFolder = await P.checkCreate(folder.ctx, { path: '[[Other/Ideas]]', content: 'x' });
  refused(withFolder, /outside the folders the user allows/);
  assert.ok(!/New notes without a folder/.test(withFolder.feedback), 'no hint for a link with a folder');
});

test('create by link: inside "Allowed folders" is planned', async () => {
  const { ctx } = createSetup({ newFolder: 'Projects', folders: ['Projects'] });
  assert.equal((await P.checkCreate(ctx, { path: '[[Ideas]]', content: 'x' })).check.path, 'Projects/Ideas.md');
});

test('create by link: a link that names a note is refused with the warn line; in scope, out of scope', async () => {
  const { ctx, logText } = createSetup({ notes: { 'Projects/Ideas.md': 'x', 'Journal/Diary.md': 'x' }, folders: ['Projects'] });
  const inside = await P.checkCreate(ctx, { path: '[[Ideas]]', content: 'x' });
  refused(inside, /\[\[Ideas\]\] already names \[\[Projects\/Ideas\]\]\. Use vault_edit_note to change it, or give a link with another folder for a new note\.$/);
  assert.equal(inside.reason, 'link names a note');
  assert.match(logText(), /Write refused \(link names a note\): vault_create_note \[\[Ideas\]\] → Projects\/Ideas\.md/);
  const outside = await P.checkCreate(ctx, { path: '[[Diary]]', content: 'x' });
  refused(outside, /\[\[Diary\]\] already names a note outside the folders the user allows: `Projects`\. Do not create or change another note instead; tell the user and ask where it should go\.$/); // writable-folders verify 5.4
  assert.ok(!outside.feedback.includes('Journal'), outside.feedback);
});

test('create by link: a link that names a file that is not a note is refused by the Markdown rule', async () => {
  const { ctx } = createSetup({ files: ['Attachments/photo.png'] });
  refused(await P.checkCreate(ctx, { path: '[[photo.png]]', content: 'x' }), /Markdown notes \(`\.md`\) only/);
});

test('create by link: a heading or block part is refused with the warn line, no note text or heading in any line', async () => {
  const { ctx, entries, logText } = createSetup();
  const result = await P.checkCreate(ctx, { path: '[[Ideas#Secret goals]]', content: 'secret text' });
  refused(result, /a new note's link takes no heading or block; give \[\[Ideas\]\] and write the heading into the content\. `#` cannot be part of a note name; if it was meant as part of the name, give \[\[Ideas Secret goals\]\]\.$/);
  assert.equal(result.reason, 'link with heading');
  assert.match(logText(), /Write refused \(link with heading\): vault_create_note \[\[Ideas#…\]\]/);
  const display = await P.checkCreate(ctx, { path: '[[Ideas|Display name]]', content: 'secret text' });
  assert.equal(display.ok, true);
  const all = entries.map((e) => e.text).join('\n');
  for (const secret of ['Secret goals', 'secret text', 'Display name']) assert.ok(!all.includes(secret), secret);
});

test('create by link: no path, then the example link is accepted', async () => {
  const { ctx } = createSetup();
  const none = await P.checkCreate(ctx, { content: 'x' });
  refused(none, /no vault path was given; give one such as \[\[Folder\/Note\]\]/);
  assert.equal((await P.checkCreate(ctx, { path: '[[Folder/Note]]', content: 'x' })).ok, true);
});

test('create by link: a link that already exists as a path is still refused as existing; case of a folder is refused', async () => {
  const { ctx } = createSetup({ notes: { 'VT/Plan.md': '# Plan' } });
  refused(await P.checkCreate(ctx, { path: '[[vt/Other]]', content: 'x' }), /`VT\/` exists with a different case/);
});

test('create by link: a throwing newNoteFolder fails with the Decision 8 text, an error line and no plan', async () => {
  const { ctx, vault, entries } = createSetup();
  vault.failNewNoteFolder = new Error('no folder');
  const result = await P.checkCreate(ctx, { path: '[[Ideas]]', content: 'x' });
  assert.equal(result.ok, false);
  assert.equal(result.feedback, 'Finding the folder for new notes failed inside the plugin. Tell the user; do not retry.');
  const error = entries.find((e) => e.level === 'error');
  assert.equal(error.source, 'vault-tools');
  assert.match(error.text, /^Finding the folder for new notes failed/);
  assert.equal((await P.checkCreate(ctx, { path: 'VT/New.md', content: 'x' })).ok, true, 'a path never asks for the folder');
});

test('edit refusals no longer say "with a path"', async () => {
  const { ctx } = setup();
  const missing = await P.checkEdit(ctx, { path: 'VT/Gone.md', old_text: 'a', new_text: 'b' });
  assert.match(missing.feedback, /Use vault_create_note for a new note, or vault_search_notes to find it\.$/);
  const link = await P.checkEdit(ctx, { path: '[[Missing]]', old_text: 'a', new_text: 'b' });
  assert.match(link.feedback, /or vault_create_note for a new note$|or vault_create_note for a new note\.$/);
});

// ── writable-folders 2.3: checkWritableScoped (src/core/vault-tools/context.ts) ──

const C = loadSource('core/vault-tools/context.ts');

test('checkWritableScoped: a path inside a writable folder passes with no log line; no entries pass every path', () => {
  const t = setup({}, { writable: ['Wiki/test/pages'] });
  assert.deepEqual(C.checkWritableScoped(t.ctx, C.scopeOf(t.ctx), 'vault_edit_note', 'Wiki/test/pages/Topic.md'), { ok: true });
  const open = setup({}, {});
  assert.deepEqual(C.checkWritableScoped(open.ctx, C.scopeOf(open.ctx), 'vault_edit_note', 'Anywhere/x.md'), { ok: true });
  assert.deepEqual([...t.entries, ...open.entries], []);
});

test('checkWritableScoped: a refusal is a plugin refusal "refused: writable" with one vault-tools warn line, no note text', () => {
  const t = setup({}, { writable: ['Wiki/test/pages', 'Wiki/test/meta'] });
  const result = C.checkWritableScoped(t.ctx, C.scopeOf(t.ctx), 'vault_edit_note', 'Wiki/test/raw/Source.md');
  assert.equal(result.ok, false);
  assert.equal(result.result.refused, true);
  assert.equal(result.result.reason, 'refused: writable');
  assert.equal(result.result.forModel, `${PREFIX}[[Wiki/test/raw/Source]] is outside the folders the user lets agents change, so nothing was written; you can still read it. Writable folders: \`Wiki/test/pages\`, \`Wiki/test/meta\`. Do not create or change another note instead; tell the user and ask where it should go.`);
  assert.deepEqual(t.entries.map((e) => [e.source, e.level, e.text]), [['vault-tools', 'warn', 'Path refused (writable): vault_edit_note Wiki/test/raw/Source.md']]);
});

test('checkWritableScoped: a link is logged as "<link> → <path>"', () => {
  const t = setup({}, { writable: ['Wiki/test/pages'] });
  C.checkWritableScoped(t.ctx, C.scopeOf(t.ctx), 'vault_create_note', 'Wiki/test/raw/Source.md', { link: '[[Source]]', placement: 'link folder' });
  assert.deepEqual(t.entries.map((e) => e.text), ['Path refused (writable): vault_create_note [[Source]] → Wiki/test/raw/Source.md']);
});

test('checkWritableScoped: a link without a folder placed outside gets where such notes go and a link in the first writable folder', () => {
  const t = setup({}, { writable: ['Wiki/test/pages', 'Wiki/test/meta'] });
  const result = C.checkWritableScoped(t.ctx, C.scopeOf(t.ctx), 'vault_create_note', 'Ideas.md', { link: '[[Ideas]]', placement: 'new-note location' });
  assert.equal(result.result.reason, 'refused: writable');
  assert.equal(result.result.forModel, `${PREFIX}[[Ideas]] is outside the folders the user lets agents change: \`Wiki/test/pages\`, \`Wiki/test/meta\`. New notes without a folder go to the vault root; give a link with a folder inside them, e.g. [[Wiki/test/pages/Ideas]]. If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go.`);
  const inbox = C.checkWritableScoped(t.ctx, C.scopeOf(t.ctx), 'vault_create_note', 'Inbox/Ideas.md', { link: '[[Ideas]]', placement: 'new-note location' });
  assert.match(inbox.result.forModel, /New notes without a folder go to `Inbox\/`; give a link/);
});

test('checkWritableScoped: nothing writable gives the plain message, also for a new-note location', () => {
  const t = setup({}, { writable: ['Archive'], folders: ['Wiki'] });
  const result = C.checkWritableScoped(t.ctx, C.scopeOf(t.ctx), 'vault_create_note', 'Wiki/x.md', { link: '[[x]]', placement: 'new-note location' });
  assert.equal(result.result.forModel, `${PREFIX}no folder is writable: every entry in "Writable folders" is ignored, so nothing was written. Do not create or change another note instead; tell the user and ask where it should go.`);
});

test('checkWritableScoped: the setting is read on each call (ADR 0012)', () => {
  const t = setup({}, { writable: [] });
  const scope = C.scopeOf(t.ctx);
  assert.equal(C.checkWritableScoped(t.ctx, scope, 'vault_edit_note', 'Wiki/raw/x.md').ok, true);
  t.settings.vaultWritableFolders = ['Wiki/pages'];
  assert.equal(C.checkWritableScoped(t.ctx, scope, 'vault_edit_note', 'Wiki/raw/x.md').ok, false);
});

// ── writable-folders 2.4: the checks call the write scope ──

test('checkEdit: a note outside the writable folders is refused "writable" before it is looked at; one inside passes', () => {
  const t = setup({ 'Wiki/raw/Src.md': 'a', 'Wiki/pages/Top.md': 'a' }, { writable: ['Wiki/pages'] });
  const refusedResult = P.checkEdit(t.ctx, { path: 'Wiki/raw/Src.md', old_text: 'a', new_text: 'b' });
  refused(refusedResult, /\[\[Wiki\/raw\/Src\]\] is outside the folders the user lets agents change/);
  assert.equal(refusedResult.reason, 'refused: writable');
  assert.equal(t.vault.readCount, 0);
  assert.equal(P.checkEdit(t.ctx, { path: 'Wiki/pages/Top.md', old_text: 'a', new_text: 'b' }).ok, true);
});

test('checkEdit: a link to a note outside the writable folders is refused "writable", not "note missing"', () => {
  const t = setup({ 'Wiki/raw/Src.md': 'a' }, { writable: ['Wiki/pages'] });
  const result = P.checkEdit(t.ctx, { path: '[[Src]]', old_text: 'a', new_text: 'b' });
  assert.equal(result.reason, 'refused: writable');
});

test('checkCreate: the write scope is checked on the final path of a path and of a link, before the exists check', () => {
  const t = setup({ 'Wiki/raw/Src.md': 'a' }, { writable: ['Wiki/pages'] });
  assert.equal(P.checkCreate(t.ctx, { path: 'Wiki/raw/Src.md', content: 'x' }).reason, 'refused: writable');
  assert.equal(P.checkCreate(t.ctx, { path: '[[Wiki/raw/New]]', content: 'x' }).reason, 'refused: writable');
  assert.equal(P.checkCreate(t.ctx, { path: '[[Wiki/pages/New]]', content: 'x' }).ok, true);
  assert.equal(P.checkCreate(t.ctx, { path: 'Wiki/pages/New.md', content: 'x' }).ok, true);
});

// ── The selected agent's folders (agent-scopes 2.2) ──────────────────────────

test('agent write: checkEdit and checkCreate refuse outside the write folders before anything is read', () => {
  const { ctx, vault } = setup({ 'Wiki/test/raw/Source.md': 'x' });
  ctx.agent = { name: 'wiki-curator', read: ['Wiki/test'], write: ['Wiki/test/pages'] };
  const edit = P.checkEdit(ctx, { path: 'Wiki/test/raw/Source.md', old_text: 'x', new_text: 'y' });
  assert.equal(edit.reason, 'refused: agent write');
  const create = P.checkCreate(ctx, { path: 'Wiki/test/raw/New.md', content: 'y' });
  assert.equal(create.reason, 'refused: agent write');
  assert.equal(vault.readCount, 0);
});

// ── Append (vault-append-note 2.3) ──

const appendNotes = { 'VT/Plan.md': '## Goals\n## Risks\n', 'VT/Folder/Sub.md': 'x' };
const appendSetup = (opts) => setup(appendNotes, opts);
const lines = (t, level) => t.entries.filter((e) => e.level === level).map((e) => e.text);
const check = (t, path, content = '- new') => P.checkAppend(t.ctx, { path, content });

test('append: the checks give the note, the heading of the link and the text; nothing is read', () => {
  const ctx = appendSetup();
  assert.deepEqual(check(ctx, 'VT/Plan.md').check, { tool: 'vault_append_note', path: 'VT/Plan.md', content: '- new', heading: null });
  const linked = check(ctx, '[[VT/Plan#Goals|the goals]]').check;
  assert.deepEqual([linked.path, linked.heading, linked.link.written], ['VT/Plan.md', 'Goals', '[[VT/Plan#Goals]]']);
  assert.equal(ctx.vault.freshReads, 0);
});

test('append: empty text, a wrong type and a too long text are refused, the log naming no heading', () => {
  const ctx = appendSetup();
  const empty = check(ctx, '[[VT/Plan#Budget]]', '');
  refused(empty, /content is empty, so there is nothing to append/);
  assert.equal(empty.reason, 'nothing to append');
  assert.equal(check(ctx, '[[VT/Plan#Budget]]', 5).reason, 'invalid arguments');
  refused(check(ctx, '[[VT/Plan#Budget]]', 'x'.repeat(200_001)), /content has 200,001 characters; at most 200,000/);
  assert.equal(check(ctx, '[[]]').reason, 'invalid arguments');
  assert.equal(lines(ctx, 'warn')[0], 'Write refused (nothing to append): vault_append_note [[VT/Plan#…]]');
  assert.ok(!ctx.entries.some((e) => e.text.includes('Budget')), 'no heading in any line');
});

test('append: a link to nothing and a missing path are "note missing", naming the link and no .md; append never creates', () => {
  const ctx = appendSetup();
  const link = check(ctx, '[[VT/New log#Budget]]');
  assert.equal(link.reason, 'note missing');
  assert.equal(link.feedback, `${PREFIX}no note found for [[VT/New log#Budget]]. An append never creates a note: use vault_create_note for a new note, or vault_search_notes to find it.`);
  const path = check(ctx, 'VT/Nope.md');
  assert.equal(path.reason, 'note missing');
  refused(path, /no note found for \[\[VT\/Nope\]\]\. An append never creates/);
  assert.ok(!path.feedback.includes('.md'));
  assert.ok(!ctx.entries.some((e) => e.text.includes('Budget')));
});

test('append: a folder is refused; a block link is refused after the scope checks', () => {
  const dir = setup({ 'Dir.md/x.md': 'x' });
  assert.equal(check(dir, 'Dir.md').reason, 'is a folder');
  const ctx = appendSetup();
  const block = check(ctx, '[[VT/Plan#^abc123]]');
  assert.equal(block.reason, 'block link');
  refused(block, /cannot be appended to; give a heading link or the note's link/);
  assert.deepEqual(lines(ctx, 'warn').at(-1), 'Write refused (block link): vault_append_note VT/Plan.md');
  const outside = appendSetup({ folders: ['Projects'] });
  assert.equal(check(outside, '[[VT/Plan#^abc123]]').reason, 'refused: allowed', 'a refused folder is never hinted at');
});

test('append: note changes off is the handler\'s; the read scope then the write scope refuse, with the ask for a folder', () => {
  const outside = appendSetup({ folders: ['Projects'], writable: ['Projects/x'] });
  const read = check(outside, '[[VT/Plan#Goals]]');
  assert.equal(read.reason, 'refused: allowed');
  assert.match(read.feedback, /ask (the user )?where/i);
  const raw = appendSetup({ writable: ['VT/Folder'] });
  const write = check(raw, '[[VT/Plan#Goals]]');
  assert.equal(write.reason, 'refused: writable');
  refused(write, /\[\[VT\/Plan\]\]/);
  assert.equal(lines(raw, 'warn').at(-1), 'Path refused (writable): vault_append_note [[VT/Plan]] → VT/Plan.md');
  assert.ok(!raw.entries.some((e) => e.text.includes('Goals')));
});

test('append: the refusals of the write step: a missing heading lists the headings, none says so, too large, vanished', () => {
  const ctx = appendSetup();
  const link = { written: '[[VT/Plan#Budget]]' };
  const headings = [{ level: 2, text: 'Goals' }, { level: 2, text: 'Risks' }];
  const missing = P.appendRefusal(ctx.ctx, 'VT/Plan.md', link, { type: 'heading not found', headings });
  assert.equal(missing.reason, 'refused: heading not found');
  assert.equal(missing.forModel, `${PREFIX}\`[[VT/Plan#Budget]]\` is not a heading in [[VT/Plan]] as it is now, so nothing was written. Its headings: ## Goals, ## Risks.`);
  assert.match(P.appendRefusal(ctx.ctx, 'VT/Plan.md', link, { type: 'heading not found', headings: [] }).forModel, /so nothing was written\. It has no headings\.$/);
  const many = Array.from({ length: 60 }, (_, i) => ({ level: 1, text: `H${i}` }));
  assert.match(P.appendRefusal(ctx.ctx, 'VT/Plan.md', link, { type: 'heading not found', headings: many }).forModel, / and 10 more\.$/);
  assert.equal(P.appendRefusal(ctx.ctx, 'VT/Plan.md', link, { type: 'too-large' }).reason, 'refused: too large');
  assert.equal(P.appendRefusal(ctx.ctx, 'VT/Plan.md', undefined, { type: 'missing' }).reason, 'refused: note missing');
  assert.ok(!ctx.entries.some((e) => /Budget|Goals|Risks/.test(e.text)), 'no heading in the log');
  assert.equal(lines(ctx, 'warn')[0], 'Write refused (heading not found): vault_append_note VT/Plan.md');
});

// ── Baseline before note-name-check (1.2): what a create keeps ───────────────

test('create: a path with a backslash is a path with a folder', () => {
  const { ctx } = setup();
  assert.equal(P.checkCreate(ctx, { path: 'VT\\New.md', content: 'x' }).check.path, 'VT/New.md');
});

test('create: the scope refusals keep their text', () => {
  const { ctx } = setup(undefined, { folders: ['Projects'] });
  assert.equal(
    P.checkCreate(ctx, { path: 'VT/A.md', content: 'x' }).feedback,
    `${PREFIX}[[VT/A]] is outside the folders the user allows: \`Projects\`. Do not create or change another note instead; tell the user and ask where it should go.`,
  );
  assert.equal(
    P.checkCreate(ctx, { path: '.obsidian/A.md', content: 'x' }).reason,
    'refused: config',
  );
});

// ── Name check of a create (note-name-check 2.1, 2.2; spec scenarios) ────────

const START = /^Not a user decision: the plugin refused this call because /;

function refusedName(result, pattern) {
  refused(result, pattern);
  assert.match(result.feedback, START);
  assert.equal(result.reason, 'invalid name');
}

test('name: refused characters are named once each and a link is suggested; the suggestion is accepted', () => {
  const { ctx, vault } = setup();
  const result = P.checkCreate(ctx, { path: '[[Projects/Plan: v2?]]', content: 'x' });
  refusedName(result, /because the note name `Plan: v2\?` holds `:` and `\?`, which a note name cannot contain\. Use \[\[Projects\/Plan v2\]\] instead\.$/);
  assert.equal(vault.writes.length, 0);
  assert.equal(P.checkCreate(ctx, { path: '[[Projects/Plan v2]]', content: 'x' }).check.path, 'Projects/Plan v2.md');
});

test('name: a link-breaking character in a path', () => {
  const { ctx } = setup();
  refusedName(P.checkCreate(ctx, { path: 'Notes/Topic [draft]^1.md', content: 'x' }), /holds `\[`, `\]` and `\^`.*Use \[\[Notes\/Topic draft 1\]\] instead\.$/);
});

test('name: a new folder with a refused name', () => {
  const { ctx } = setup();
  refusedName(P.checkCreate(ctx, { path: 'Q1:Q2/Plan.md', content: 'x' }), /because the folder `Q1:Q2` holds `:`, which a folder name cannot contain\. Use \[\[Q1 Q2\/Plan\]\] instead\.$/);
});

test('name: an existing folder is not checked', () => {
  const { ctx } = setup({ 'Ideas [old]/Other.md': 'x' });
  assert.equal(P.checkCreate(ctx, { path: 'Ideas [old]/Plan.md', content: 'x' }).ok, true);
});

test('name: a leading dot, a trailing dot and a trailing space', () => {
  const { ctx } = setup();
  refusedName(P.checkCreate(ctx, { path: '[[Projects/.secret]]', content: 'x' }), /`\.secret` starts with a dot\. Use \[\[Projects\/secret\]\] instead/);
  refusedName(P.checkCreate(ctx, { path: '[[Projects/Plan.]]', content: 'x' }), /`Plan\.` ends with a dot\. Use \[\[Projects\/Plan\]\] instead/);
  refusedName(P.checkCreate(ctx, { path: 'Drafts /Plan.md', content: 'x' }), /the folder `Drafts ` ends with a space\. Use \[\[Drafts\/Plan\]\] instead/);
});

test('name: a Windows reserved name has no suggestion', () => {
  const { ctx } = setup();
  for (const path of ['[[Devices/con]]', '[[Devices/LPT1.backup]]']) {
    const result = P.checkCreate(ctx, { path, content: 'x' });
    refusedName(result, /is a name Windows reserves\.$/);
    assert.ok(!result.feedback.includes('Use '), result.feedback);
  }
});

test('name: a name over 255 bytes gives the limit and no suggestion', () => {
  const { ctx } = setup();
  const result = P.checkCreate(ctx, { path: `Projects/${'x'.repeat(253)}.md`, content: 'x' });
  refusedName(result, /the note name is longer than 255 bytes; use a shorter name\.$/);
});

test('name: a scope refusal and an existing note come before the name check', () => {
  const scoped = setup(undefined, { folders: ['Projects'] });
  assert.equal(P.checkCreate(scoped.ctx, { path: 'Other/a?.md', content: 'x' }).reason, 'refused: allowed');
  const existing = setup({ 'Code/C#.md': 'x' });
  assert.equal(P.checkCreate(existing.ctx, { path: 'Code/C#.md', content: 'x' }).reason, 'note exists');
});

test('name: a create under a dot folder, which the vault does not index, is refused for the dot', () => {
  const { ctx } = setup();
  refusedName(P.checkCreate(ctx, { path: '.hidden/Plan.md', content: 'x' }), /the folder `\.hidden` starts with a dot/);
});

test('name: bare link text with a bar is the whole name', () => {
  const { ctx } = setup();
  refusedName(P.checkCreate(ctx, { path: 'Plan2|v2', content: 'x' }), /`Plan2\|v2` holds `\|`.*Use \[\[Plan2 v2\]\] instead/);
});

test('name: an empty heading is refused for the hash, unless the link names a note', () => {
  const { ctx } = setup();
  refusedName(P.checkCreate(ctx, { path: '[[C#]]', content: 'x' }), /the note name `C#` holds `#`, which a note name cannot contain\. Use \[\[C\]\] instead\.$/);
  const named = setup({ 'Projects/C.md': 'x' });
  const result = P.checkCreate(named.ctx, { path: '[[C#]]', content: 'x' });
  assert.equal(result.reason, 'link names a note');
  assert.match(result.feedback, /\[\[C\]\] already names \[\[Projects\/C\]\]\. Use vault_edit_note/);
  assert.ok(!result.feedback.includes('holds'), result.feedback);
});

test('name: a heading link also says `#` cannot be in a name, and offers the link without it', () => {
  const { ctx } = setup();
  const result = P.checkCreate(ctx, { path: '[[C# notes]]', content: 'x' });
  assert.equal(result.reason, 'link with heading');
  assert.match(result.feedback, /takes no heading or block;.*`#` cannot be part of a note name; if it was meant as part of the name, give \[\[C notes\]\]\.$/);
  const bare = setup();
  refusedName(P.checkCreate(bare.ctx, { path: 'C# notes', content: 'x' }), /holds `#`.*Use \[\[C notes\]\] instead/);
});

test('name: a backslash in a bracketed link is refused, in a path it is a separator', () => {
  const { ctx } = setup();
  refusedName(P.checkCreate(ctx, { path: '[[A\\B]]', content: 'x' }), /holds `\\`.*Use \[\[A B\]\] instead/);
  assert.equal(P.checkCreate(ctx, { path: 'A\\B.md', content: 'x' }).check.path, 'A/B.md');
});

test('name: a backslash in bare link text is refused, not turned into a folder (VERIFY-1)', () => {
  const { ctx, entries } = setup();
  refusedName(P.checkCreate(ctx, { path: 'Projects\\Plan', content: 'x' }), /the note name `Projects\\Plan` holds `\\`.*Use \[\[Projects Plan\]\] instead/);
  assert.deepEqual(entries.filter((e) => e.level === 'warn' || e.level === 'error').map((e) => [e.level, e.text]), [['warn', 'Write refused (invalid name): vault_create_note [[Projects\\Plan]]']]);
});

test('name: the refusal logs one warn line, no error and no note text', () => {
  const { ctx, entries, logText } = setup();
  P.checkCreate(ctx, { path: '[[Projects/Plan: v2?]]', content: 'secret text' });
  assert.deepEqual(entries.filter((e) => e.level === 'warn').map((e) => [e.source, e.text]), [['vault-tools', 'Write refused (invalid name): vault_create_note Projects/Plan: v2?.md']]);
  assert.equal(entries.filter((e) => e.level === 'error').length, 0);
  assert.ok(!logText().includes('secret'), logText());
});

test('name: a refusal in placement logs the link, once, at warn', () => {
  const { ctx, entries } = setup();
  P.checkCreate(ctx, { path: '[[C#]]', content: 'secret text' });
  assert.deepEqual(entries.filter((e) => e.level === 'warn' || e.level === 'error').map((e) => [e.level, e.text]), [['warn', 'Write refused (invalid name): vault_create_note [[C]]']]);
});

// ── Move (vault-move-note 2.3) ──

const moveNotes = { 'Inbox/Plan.md': '# Plan', 'Projects/Plan.md': 'taken', 'Projects/Topic [draft].md': 'user note', 'Archive/Roadmap.md': 'r' };
const moveSetup = (opts) => setup(moveNotes, opts);
const move = (t, path, new_path) => P.checkMove(t.ctx, { path, new_path });

test('move: the checks give both places, the link, the placement; nothing is read', () => {
  const t = moveSetup();
  const result = move(t, '[[Inbox/Plan]]', '[[Projects/Roadmap]]');
  assert.equal(result.ok, true);
  assert.deepEqual([result.check.tool, result.check.from, result.check.to, result.check.placement, result.check.link.written], ['vault_move_note', 'Inbox/Plan.md', 'Projects/Roadmap.md', 'link folder', '[[Inbox/Plan]]']);
  assert.equal(t.vault.readCount + t.vault.freshReads, 0);
  assert.equal(move(t, 'Inbox/Plan.md', 'Plan Two.md').check.to, 'Plan Two.md');
});

test('move: a link without a folder renames in the note\'s folder, not where new notes go', () => {
  const t = moveSetup();
  assert.equal(move(t, '[[Projects/Plan]]', '[[Roadmap]]').check.to, 'Projects/Roadmap.md');
  assert.equal(move(t, '[[Archive/Roadmap]]', '[[Roadmap2|Two]]').check.droppedDisplay, 'Two');
});

test('move: the new place is taken by a note, a folder, or another case: "note exists", the existing spelling, nothing read', () => {
  const t = moveSetup();
  const taken = move(t, '[[Inbox/Plan]]', '[[Projects/Plan]]');
  assert.equal(taken.reason, 'note exists');
  assert.equal(taken.feedback, `${PREFIX}[[Projects/Plan]] exists, so nothing was moved. Give another name or folder.`);
  assert.match(move(t, '[[Inbox/Plan]]', 'projects/plan.md').feedback, /\[\[Projects\/Plan\]\] exists/);
  assert.equal(move(t, '[[Inbox/Plan]]', 'Archive.md').ok, true);
  const folder = vaultToolContext({ vault: fakeVault({ notes: moveNotes, folders: ['Inbox/Plan2.md'] }) });
  assert.equal(move(folder, '[[Inbox/Plan]]', 'Inbox/Plan2.md').reason, 'note exists');
  assert.equal(lines(t, 'warn')[0], 'Write refused (note exists): vault_move_note Inbox/Plan.md → Projects/Plan.md');
});

test('move: a missing note, a folder, the same place, a block or heading, a bad name, wrong types', () => {
  const t = moveSetup();
  const missing = move(t, '[[Missing]]', '[[X]]');
  assert.deepEqual([missing.reason, missing.feedback], ['note missing', `${PREFIX}no note found for [[Missing]]. Use vault_search_notes to find it.`]);
  assert.equal(move(t, 'Inbox/Nope.md', 'X.md').reason, 'note missing');
  assert.equal(move(t, 'Inbox', 'X.md').reason, 'refused: markdown', 'a folder given as a note path is not a note');
  assert.equal(move(t, '[[Projects/Plan]]', '[[Plan]]').reason, 'nothing to change');
  assert.equal(move(t, '[[Inbox/Plan]]', 'Inbox/Plan.md').reason, 'nothing to change');
  assert.equal(move(t, '[[Inbox/Plan]]', '[[Roadmap#Goals]]').reason, 'link with heading');
  assert.equal(move(t, '[[Inbox/Plan]]', '[[Plan: v2?]]').reason, 'invalid name');
  assert.equal(P.checkMove(t.ctx, { path: '[[Inbox/Plan]]', new_path: 5 }).reason, 'invalid arguments');
  assert.equal(P.checkMove(t.ctx, { path: 5, new_path: 'X.md' }).reason, 'invalid arguments');
  assert.equal(move(t, '[[Inbox/Plan]]', 'Projects').reason, 'is a folder');
});

test('move: a bad name names the characters and suggests the link; a kept name is not checked', () => {
  const t = moveSetup();
  const bad = move(t, '[[Inbox/Plan]]', '[[Projects/Plan: v2?]]');
  assert.equal(bad.feedback, `${PREFIX}the note name \`Plan: v2?\` holds \`:\` and \`?\`, which a note name cannot contain. Use [[Projects/Plan v2]] instead.`);
  assert.equal(move(t, 'Projects/Topic [draft].md', 'Archive/Topic [draft].md').ok, true);
  assert.equal(move(t, 'Projects/Topic [draft].md', 'Archive/Other [x].md').reason, 'invalid name');
});

test('move: a case-only change is allowed, another folder\'s case or a note as a folder is refused as for a create', () => {
  const t = moveSetup();
  assert.equal(move(t, 'Projects/Plan.md', 'Projects/plan.md').ok, true);
  assert.equal(move(t, '[[Inbox/Plan]]', 'archive/New.md').reason, 'folder exists with other case');
  assert.equal(move(t, '[[Inbox/Plan]]', 'Projects/Plan.md/Deep.md').reason, 'parent is not a folder');
});

test('move: checked at both places, read scope then write scope; the taken place is not given away outside the read scope', () => {
  const t = moveSetup({ folders: ['Inbox', 'Projects'], writable: ['Inbox'] });
  assert.equal(move(t, '[[Projects/Plan]]', '[[Inbox/X]]').reason, 'refused: writable', 'the note\'s own place');
  assert.match(move(t, '[[Projects/Plan]]', '[[Inbox/X]]').feedback, /\[\[Projects\/Plan\]\]/);
  const into = move(t, '[[Inbox/Plan]]', '[[Projects/X]]');
  assert.equal(into.reason, 'refused: writable');
  assert.match(into.feedback, /\[\[Projects\/X\]\].*`Inbox`.*ask/s);
  const out = move(t, '[[Inbox/Plan]]', '[[Archive/Roadmap]]');
  assert.equal(out.reason, 'refused: allowed');
  assert.ok(!/exists/.test(out.feedback), out.feedback);
  assert.match(out.feedback, /ask/i);
  assert.equal(lines(t, 'warn').at(-1), 'Path refused (allowed): vault_move_note Archive/Roadmap.md');
});

test('move: the Kinetic folder as the new place is refused', () => {
  const t = moveSetup();
  assert.equal(move(t, '[[Inbox/Plan]]', '[[Kinetic/agents/Helper]]').reason, 'refused: kinetic folder');
  assert.equal(move(t, 'Kinetic/agents/H.md', 'X.md').reason, 'refused: kinetic folder');
});

test('move: the selected agent\'s folders at both places', () => {
  const t = moveSetup();
  t.ctx.agent = { name: 'curator', read: ['Inbox', 'Projects'], write: ['Inbox'] };
  assert.equal(move(t, '[[Inbox/Plan]]', '[[Projects/Z]]').reason, 'refused: agent write');
  assert.equal(move(t, '[[Projects/Plan]]', '[[Inbox/Z]]').reason, 'refused: agent write');
  assert.equal(move(t, '[[Inbox/Plan]]', '[[Archive/Z]]').reason, 'refused: agent read');
  assert.equal(move(t, '[[Inbox/Plan]]', '[[Inbox/Z]]').ok, true);
});

test('move: every refusal logs a warn line with the tool and the places, never a heading or note text', () => {
  const t = moveSetup();
  move(t, '[[Inbox/Plan]]', '[[Roadmap#Goals]]');
  move(t, '[[Missing#Heading]]', 'X.md');
  assert.deepEqual(lines(t, 'warn'), ['Write refused (link with heading): vault_move_note Inbox/Plan.md → [[Roadmap#…]]', 'Write refused (note missing): vault_move_note [[Missing#…]]']);
});

test('move: a folder as the new place outside the read or write scope is refused for the scope, not said to be there (vault-move-note 6.2)', () => {
  const t = moveSetup({ folders: ['Inbox', 'Projects'], writable: ['Inbox'] });
  const out = move(t, '[[Inbox/Plan]]', 'Archive');
  assert.equal(out.reason, 'refused: allowed');
  assert.ok(!/is a folder/.test(out.feedback), out.feedback);
  assert.match(out.feedback, /ask/i);
  assert.equal(move(t, '[[Inbox/Plan]]', 'Projects/').reason, 'refused: writable');
  assert.equal(move(t, '[[Inbox/Plan]]', 'Inbox').reason, 'is a folder');
  assert.equal(move(moveSetup(), '[[Inbox/Plan]]', 'Kinetic/').reason, 'refused: kinetic folder');
});
