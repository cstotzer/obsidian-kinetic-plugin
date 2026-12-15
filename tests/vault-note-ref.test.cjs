// Parsing and resolving a note argument (src/core/vault-tools/note-ref.ts;
// note-link-tools design.md Decisions 3, 4 and 8) on the fake vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { vaultToolContext } = require('./helpers/vault-tool-context.cjs');

const { parseNoteArg, resolveNoteArg, ambiguityClause } = loadSource('core/vault-tools/note-ref.ts');
const { scopeOf } = loadSource('core/vault-tools/context.ts');

const REFUSAL = 'Not a user decision: the plugin refused this call because';
const TOOL = 'vault_read_note';

const NOTES = {
  'Projects/Plan.md': '# Plan',
  'Code/C#.md': 'c sharp',
  'Notes/[[draft]].md': 'draft',
  'Journal/Diary.md': 'private',
  'Top.md': 'top',
};

function setup(options = {}) {
  const vault = options.vault ?? fakeVault({ notes: NOTES, files: ['Attachments/photo.png'], ...options.fake });
  const t = vaultToolContext({ vault, folders: options.folders ?? [] });
  const scope = scopeOf(t.ctx);
  return { ...t, scope, resolve: (raw) => resolveNoteArg(t.ctx, scope, TOOL, raw) };
}

// ── parseNoteArg (3.1) ───────────────────────────────────────────────────────

function parse(raw, fake) {
  const { vault, scope } = setup({ fake });
  const { checkPath } = loadSource('core/vault-tools/scope.ts');
  const isPath = (text) => {
    if (vault.stat(vault.normalize(text)) !== null) return true;
    const checked = checkPath(text, 'note', scope);
    return !checked.ok && ['absolute', 'parent', 'config', 'trash'].includes(checked.rule);
  };
  return parseNoteArg(raw, isPath);
}

test('parse: a path with a hash or brackets that ends in .md stays a path', () => {
  assert.deepEqual(parse('Code/C#.md'), { kind: 'path', raw: 'Code/C#.md' });
  assert.deepEqual(parse('Notes/[[draft]].md'), { kind: 'path', raw: 'Notes/[[draft]].md' });
  assert.deepEqual(parse('Projects/Plan.MD'), { kind: 'path', raw: 'Projects/Plan.MD' });
});

test('parse: a location the scope refuses stays a path, so today\'s refusals stay word for word', () => {
  for (const raw of ['/etc/hosts', '../x', '.obsidian/app', '.trash/x', 'C:\\x']) {
    assert.deepEqual(parse(raw), { kind: 'path', raw }, raw);
  }
});

test('parse: an existing entry without .md is a path; a name with a heading is a link', () => {
  assert.deepEqual(parse('Attachments/photo.png'), { kind: 'path', raw: 'Attachments/photo.png' });
  assert.deepEqual(parse('Projects'), { kind: 'path', raw: 'Projects' });
  assert.deepEqual(parse('Plan#Goals'), { kind: 'link', linkpath: 'Plan', subpath: { type: 'heading', text: 'Goals' }, written: '[[Plan#Goals]]' });
  assert.deepEqual(parse('Plan'), { kind: 'link', linkpath: 'Plan', subpath: null, written: '[[Plan]]' });
});

test('parse: [[…]] and ![[…]] are links; the display text after | (or \\|) is dropped', () => {
  assert.deepEqual(parse('[[Plan]]'), { kind: 'link', linkpath: 'Plan', subpath: null, written: '[[Plan]]' });
  assert.deepEqual(parse('![[Plan]]'), { kind: 'link', linkpath: 'Plan', subpath: null, written: '[[Plan]]' });
  assert.deepEqual(parse('[[Plan|the plan]]'), { kind: 'link', linkpath: 'Plan', subpath: null, written: '[[Plan]]' });
  assert.deepEqual(parse('[[Plan\\|the plan]]'), { kind: 'link', linkpath: 'Plan', subpath: null, written: '[[Plan]]' });
  assert.deepEqual(parse('[[Plan#Goals|goals]]'), { kind: 'link', linkpath: 'Plan', subpath: { type: 'heading', text: 'Goals' }, written: '[[Plan#Goals]]' });
  assert.deepEqual(parse('[[Folder/Plan#A]]'), { kind: 'link', linkpath: 'Folder/Plan', subpath: { type: 'heading', text: 'A' }, written: '[[Folder/Plan#A]]' });
  assert.deepEqual(parse('  [[ Plan ]]  '), { kind: 'link', linkpath: 'Plan', subpath: null, written: '[[Plan]]' });
});

test('parse: a nested heading keeps everything after the first #; a block link is a block', () => {
  assert.deepEqual(parse('[[Plan#A#B]]').subpath, { type: 'heading', text: 'A#B' });
  assert.deepEqual(parse('[[Plan#^abc]]'), { kind: 'link', linkpath: 'Plan', subpath: { type: 'block' }, written: '[[Plan#^abc]]' });
  assert.equal(parse('[[Plan#]]').subpath, null, 'an empty heading is no heading');
});

test('parse: a link without a note name is invalid', () => {
  for (const raw of ['[[#Goals]]', '[[]]', '[[|text]]', '[[ ]]']) assert.deepEqual(parse(raw), { kind: 'invalid' }, raw);
});

// ── resolveNoteArg (3.2) ─────────────────────────────────────────────────────

test('resolve: a path goes through the scope as before, with its warn line', () => {
  const { resolve, entries } = setup();
  assert.deepEqual(resolve('Projects/Plan.md'), { ok: true, path: 'Projects/Plan.md' });
  const refused = resolve('.obsidian/app.json');
  assert.equal(refused.ok, false);
  assert.equal(refused.result.reason, 'refused: config');
  assert.deepEqual(entries.filter((e) => e.level === 'warn').map((e) => e.text), ['Path refused (config): vault_read_note .obsidian/app.json']);
});

test('resolve: a link to a unique note resolves, with a debug line naming the note part only', () => {
  const { resolve, entries } = setup();
  const result = resolve('[[Plan#Salary review|my text]]');
  assert.equal(result.ok, true);
  assert.equal(result.path, 'Projects/Plan.md');
  assert.deepEqual(result.link, { written: '[[Plan#Salary review]]', name: '[[Plan]]', subpath: { type: 'heading', text: 'Salary review' }, others: [], fits: 1 });
  assert.deepEqual(entries.map((e) => [e.level, e.source, e.text]), [['debug', 'vault-tools', 'Link resolved: vault_read_note [[Plan#…]] → Projects/Plan.md']]);
  const plain = resolve('Plan');
  assert.equal(plain.path, 'Projects/Plan.md');
  assert.equal(entries.at(-1).text, 'Link resolved: vault_read_note [[Plan]] → Projects/Plan.md');
});

test('resolve: no log line holds the heading or the display text', () => {
  const { resolve, logText } = setup();
  resolve('[[Plan#Salary review|my text]]');
  resolve('[[Missing#Salary review|my text]]');
  assert.ok(!/Salary review|my text/.test(logText()), logText());
});

test('resolve: a link to nothing fails "No note found for [[X]]", with the debug lines', () => {
  const { resolve, entries } = setup();
  const result = resolve('[[Missing]]');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'not-found');
  assert.equal(result.result.forModel, 'No note found for [[Missing]]. Use vault_search_notes or vault_list_folder to find it.');
  assert.equal(result.result.reason, 'not found');
  assert.ok(!result.result.forModel.startsWith('Not a user decision'));
  assert.deepEqual(entries.map((e) => [e.level, e.text]), [['debug', 'Link not resolved: vault_read_note [[Missing]]'], ['debug', 'vault_read_note: not found']]);
});

test('resolve: an empty link name is invalid arguments', () => {
  const { resolve } = setup();
  const result = resolve('[[#Goals]]');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'invalid');
  assert.equal(result.result.reason, 'invalid arguments');
  assert.match(result.result.forModel, /a link needs a note name, e\.g\. `\[\[Plan\]\]`/);
});

test('resolve: a link to a note outside "Allowed folders" is refused without naming the path, with the warn line naming both', () => {
  const { resolve, entries } = setup({ folders: ['Projects'] });
  const result = resolve('[[Diary]]');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'refused');
  assert.equal(result.result.reason, 'refused: allowed');
  assert.equal(result.result.forModel, `${REFUSAL} [[Diary]] names a note outside the folders the user allows: \`Projects\`.`);
  assert.ok(!result.result.forModel.includes('Journal/Diary.md'));
  assert.deepEqual(entries.filter((e) => e.level === 'warn').map((e) => e.text), ['Path refused (allowed): vault_read_note [[Diary]] → Journal/Diary.md']);
});

test('resolve: a note of the same name inside the scope is named, not used (no fallback)', () => {
  const vault = fakeVault({ notes: { 'Journal/Diary.md': 'a', 'Projects/Diary.md': 'b' }, links: { Diary: 'Journal/Diary.md' } });
  const { resolve } = setup({ vault, folders: ['Projects'] });
  const result = resolve('[[Diary]]');
  assert.equal(result.ok, false);
  assert.equal(result.result.forModel, `${REFUSAL} [[Diary]] names a note outside the folders the user allows: \`Projects\`. Notes of that name inside them: [[Projects/Diary]]. Call again with one of these links.`);
  assert.ok(!result.result.forModel.includes('Journal/Diary.md'));
  assert.equal(vault.readCount, 0, 'nothing is read');
});

test('resolve: at most 5 in-scope notes of the same name are named, then "and N more"', () => {
  const notes = { 'Out/Diary.md': '' };
  for (let i = 1; i <= 7; i++) notes[`Projects/D${i}/Diary.md`] = '';
  const vault = fakeVault({ notes, links: { Diary: 'Out/Diary.md' } });
  const { resolve } = setup({ vault, folders: ['Projects'] });
  const message = resolve('[[Diary]]').result.forModel;
  assert.match(message, /Notes of that name inside them: (\[\[Projects\/D\d\/Diary\]\], ){4}\[\[Projects\/D\d\/Diary\]\] and 2 more\. Call again/);
});

test('resolve: a link to a file that is not a note is refused as not Markdown', () => {
  const { resolve } = setup();
  const result = resolve('[[photo.png]]');
  assert.equal(result.ok, false);
  assert.equal(result.result.reason, 'refused: markdown');
  assert.match(result.result.forModel, /vault tools read and write Markdown notes/);
  assert.ok(result.result.forModel.startsWith(REFUSAL));
});

test('resolve: an ambiguous name counts only notes inside the scope', () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': '', 'Archive/Plan.md': '', 'Projects/Sub/Plan.md': '' }, links: { Plan: 'Projects/Plan.md' } });
  const open = setup({ vault });
  const all = open.resolve('[[Plan]]');
  assert.equal(all.link.fits, 3);
  assert.deepEqual(all.link.others, ['Archive/Plan.md', 'Projects/Sub/Plan.md']);
  assert.equal(open.entries.at(-1).text, 'Link resolved: vault_read_note [[Plan]] → Projects/Plan.md (3 notes fit)');
  const scoped = setup({ vault, folders: ['Projects'] });
  const inScope = scoped.resolve('[[Plan]]');
  assert.equal(inScope.link.fits, 2);
  assert.deepEqual(inScope.link.others, ['Projects/Sub/Plan.md']);
  assert.ok(!JSON.stringify(inScope).includes('Archive'));
  assert.equal(scoped.entries.at(-1).text, 'Link resolved: vault_read_note [[Plan]] → Projects/Plan.md (2 notes fit)');
  const only = setup({ vault: fakeVault({ notes: { 'Projects/Plan.md': '', 'Archive/Plan.md': '' }, links: { Plan: 'Projects/Plan.md' } }), folders: ['Projects'] }).resolve('[[Plan]]');
  assert.equal(only.link.fits, 1);
  assert.equal(ambiguityClause(only.link), '');
});

test('ambiguityClause names the link, the count, the note used and the others', () => {
  assert.equal(
    ambiguityClause({ written: '[[Plan]]', name: '[[Plan]]', subpath: null, others: ['Archive/Plan.md'], fits: 2 }),
    '[[Plan]] fits 2 notes; this is the one Obsidian opens; others: [[Archive/Plan]]',
  );
  assert.equal(ambiguityClause(undefined), '');
});

// ── placeNewNote (note-link-create 1.1; design.md Decisions 3 and 4) ─────────

const { placeNewNote } = loadSource('core/vault-tools/note-ref.ts');

function place(raw, { notes = { 'Projects/Plan.md': '# Plan', 'Journal/Diary.md': 'x' }, files = [], folders = [], newFolder = '', allowed = [] } = {}) {
  const vault = fakeVault({ notes, files, folders, newNoteFolder: newFolder });
  const t = vaultToolContext({ vault, folders: allowed });
  return placeNewNote(vault, scopeOf(t.ctx), raw);
}

test('placeNewNote: a link without a folder goes to the new-note folder (root and Inbox)', () => {
  assert.deepEqual(place('[[Ideas]]'), { ok: true, raw: 'Ideas.md', placement: 'new-note location', logName: '[[Ideas]]' });
  assert.deepEqual(place('[[Ideas]]', { newFolder: 'Inbox' }), { ok: true, raw: 'Inbox/Ideas.md', placement: 'new-note location', logName: '[[Ideas]]' });
  assert.equal(place('Ideas', { newFolder: 'Inbox' }).raw, 'Inbox/Ideas.md', 'bare link text is a link');
});

test('placeNewNote: a link with a folder is created at that path from the root, whatever the new-note folder', () => {
  assert.deepEqual(place('[[Some Folder/Scratch]]', { newFolder: 'Inbox' }), { ok: true, raw: 'Some Folder/Scratch.md', placement: 'link folder', logName: '[[Some Folder/Scratch]]' });
  assert.deepEqual(place('Projects/Ideas'), { ok: true, raw: 'Projects/Ideas.md', placement: 'link folder', logName: '[[Projects/Ideas]]' });
});

test('placeNewNote: display text is dropped, a trailing .md is kept once, a leading / names the root', () => {
  assert.equal(place('[[Ideas|my ideas]]', { newFolder: 'Inbox' }).raw, 'Inbox/Ideas.md');
  assert.equal(place('[[Ideas.md]]').raw, 'Ideas.md');
  assert.equal(place('[[Ideas.MD]]').raw, 'Ideas.MD');
  const root = place('[[/Ideas]]', { newFolder: 'Inbox' });
  assert.equal(root.raw, 'Ideas.md');
  assert.equal(root.placement, 'link folder');
});

test('placeNewNote: a path is kept as written (placement path); a folder of that name does not make it a path', () => {
  assert.deepEqual(place('VT/New.md'), { ok: true, raw: 'VT/New.md', placement: 'path' });
  const folder = place('Projects', { folders: ['Projects'], newFolder: 'Inbox' });
  assert.equal(folder.raw, 'Inbox/Projects.md', 'a link names the note Projects.md');
  assert.equal(folder.placement, 'new-note location');
});

test('placeNewNote: a location a rule refuses stays a path, so the refusals stay word for word', () => {
  assert.deepEqual(place('/Ideas'), { ok: true, raw: '/Ideas', placement: 'path' });
  assert.deepEqual(place('../x.md'), { ok: true, raw: '../x.md', placement: 'path' });
  assert.deepEqual(place(undefined), { ok: true, raw: undefined, placement: 'path' });
  assert.deepEqual(place('   '), { ok: true, raw: '   ', placement: 'path' });
});

test('placeNewNote: a heading or block part is refused, before anything is placed', () => {
  for (const raw of ['[[Ideas#Goals]]', '[[Ideas#^b1]]']) {
    const r = place(raw);
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'heading');
    assert.equal(r.reason, 'link with heading');
    const advice = raw === '[[Ideas#Goals]]' ? '. `#` cannot be part of a note name; if it was meant as part of the name, give [[Ideas Goals]]' : '';
    assert.equal(r.message, `a new note's link takes no heading or block; give [[Ideas]] and write the heading into the content${advice}`);
    assert.equal(r.logName, '[[Ideas#…]]');
  }
});

test('placeNewNote: a link without a note name is invalid', () => {
  for (const raw of ['[[]]', '[[#Goals]]']) {
    const r = place(raw);
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'invalid');
  }
});

test('placeNewNote: a link that names a note in the scope is refused with its full-folder link', () => {
  const r = place('[[Plan]]');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'names a note');
  assert.equal(r.reason, 'link names a note');
  assert.equal(r.message, '[[Plan]] already names [[Projects/Plan]]. Use vault_edit_note to change it, or give a link with another folder for a new note');
  assert.equal(r.logName, '[[Plan]] → Projects/Plan.md');
});

test('placeNewNote: a link that names a note outside the scope never names it', () => {
  const r = place('[[Diary]]', { allowed: ['Projects'] });
  assert.equal(r.kind, 'names a note');
  assert.equal(r.message, '[[Diary]] already names a note outside the folders the user allows: `Projects`');
  assert.ok(!r.message.includes('Journal'));
  assert.equal(r.logName, '[[Diary]] → Journal/Diary.md', 'logs keep paths');
  assert.equal(r.rule, 'allowed', 'the rule that refuses the named note (writable-folders verify 5.4)');
  assert.equal(place('[[Plan]]').rule, undefined, 'a note inside the scope has no rule');
});

test('placeNewNote: a link that names a file that is not a note is refused by the Markdown rule', () => {
  const r = place('[[photo.png]]', { files: ['Attachments/photo.png'] });
  assert.equal(r.kind, 'names a note');
  assert.match(r.message, /Markdown notes \(`\.md`\) only/);
});

test('placeNewNote: a throwing newNoteFolder is a failure, not a refusal', () => {
  const vault = fakeVault({ notes: {} });
  vault.failNewNoteFolder = new Error('boom');
  const t = vaultToolContext({ vault });
  const r = placeNewNote(vault, scopeOf(t.ctx), '[[Ideas]]');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'folder failed');
  assert.equal(r.error.message, 'boom');
});

// ── Baseline before note-name-check (1.2): what a create keeps ───────────────

test('placeNewNote: display text in a bracketed link creates the note without it', () => {
  assert.equal(place('[[Plan|v2]]', { notes: {} }).raw, 'Plan.md');
});

// ── note-name-check 2.2 ──────────────────────────────────────────────────────

test('placeNewNote: bare text reaches resolveLink whole', () => {
  for (const raw of ['Plan|v2', 'C# notes']) {
    const vault = fakeVault({ notes: {} });
    const seen = [];
    const real = vault.resolveLink;
    vault.resolveLink = (linkpath) => { seen.push(linkpath); return real(linkpath); };
    const t = vaultToolContext({ vault });
    const placed = placeNewNote(vault, scopeOf(t.ctx), raw);
    assert.deepEqual(seen, [raw], raw);
    assert.equal(placed.raw, `${raw}.md`);
  }
});

test('placeNewNote: a bracketed link carries the dropped display text', () => {
  assert.equal(place('[[Plan|v2]]', { notes: {} }).droppedDisplay, 'v2');
  assert.equal(place('[[Plan]]', { notes: {} }).droppedDisplay, undefined);
  assert.equal(place('[[Plan|]]', { notes: {} }).droppedDisplay, undefined);
});

test('resolve: reading `Plan|v2` still reads Plan', () => {
  assert.equal(setup().resolve('Plan|v2').path, 'Projects/Plan.md');
});

test('placeNewNote: a backslash in a link folder is refused even when a folder has that name', () => {
  const r = place('[[A\\B/Note]]', { notes: {}, folders: ['A\\B'] });
  assert.equal(r.kind, 'name');
  assert.match(r.message, /^the folder `A\\B` holds `\\`, which a folder name cannot contain\. Use \[\[A B\/Note\]\] instead$/);
});

// ── vault-move-note 2.3: placeMovedNote (design.md D8, D9, D12) ──

const { placeMovedNote } = loadSource('core/vault-tools/note-ref.ts');

const movedSetup = (fake = {}) => fakeVault({ notes: { 'Projects/Plan.md': 'p', 'Archive/Roadmap.md': 'r', 'Inbox/x.md': 'x' }, folders: ['Archive/Old'], ...fake });
const placeMoved = (raw, from = 'Projects/Plan.md', vault = movedSetup()) => placeMovedNote(vault, from, raw);

test('placeMovedNote: a link with a folder is taken from the vault root, one without keeps the note\'s folder', () => {
  assert.deepEqual(placeMoved('[[Archive/Plan]]'), { ok: true, raw: 'Archive/Plan.md', placement: 'link folder', logName: '[[Archive/Plan]]' });
  assert.deepEqual(placeMoved('[[Roadmap]]'), { ok: true, raw: 'Projects/Roadmap.md', placement: 'note folder', logName: '[[Roadmap]]' });
  assert.equal(placeMoved('[[Roadmap]]', 'Top.md').raw, 'Roadmap.md');
  assert.equal(placeMoved('Archive/Plan').raw, 'Archive/Plan.md');
});

test('placeMovedNote: a path ending in .md is taken as it is, without folder: the vault root', () => {
  assert.deepEqual(placeMoved('Plan.md'), { ok: true, raw: 'Plan.md', placement: 'path' });
  assert.equal(placeMoved('Archive/Old/Plan.md').raw, 'Archive/Old/Plan.md');
});

test('placeMovedNote: a link that fits another note elsewhere is fine, and the display text is dropped, reported', () => {
  const out = placeMoved('[[Roadmap|Our roadmap]]');
  assert.deepEqual([out.ok, out.raw, out.droppedDisplay], [true, 'Projects/Roadmap.md', 'Our roadmap']);
});

test('placeMovedNote: a folder, with or without a trailing slash, brackets or not, is refused with the link that moves the note there', () => {
  for (const raw of ['Archive', 'Archive/', 'Archive/Old']) {
    const out = placeMoved(raw);
    assert.deepEqual([out.ok, out.kind, out.reason], [false, 'folder', 'is a folder'], raw);
    assert.ok(out.message.endsWith(`to move the note there, give [[${raw.replace(/\/$/, '')}/Plan]]`), out.message);
  }
});

test('placeMovedNote: a heading or block, an empty link, a wrong type', () => {
  assert.deepEqual([placeMoved('[[Roadmap#Goals]]').kind, placeMoved('[[Roadmap#Goals]]').reason], ['heading', 'link with heading']);
  assert.equal(placeMoved('[[Roadmap#Goals]]').message, 'a note\'s new link takes no heading or block; give [[Roadmap]]');
  assert.equal(placeMoved('[[Roadmap#^id]]').reason, 'link with heading');
  assert.equal(placeMoved('[[#Goals]]').reason, 'invalid arguments');
  assert.equal(placeMoved(5).reason, 'invalid arguments');
  assert.equal(placeMoved('  ').reason, 'invalid arguments');
});

test('placeMovedNote: a backslash or an empty heading in a link is an invalid name, not a folder', () => {
  const back = placeMoved('[[A\\B]]');
  assert.deepEqual([back.ok, back.reason], [false, 'invalid name']);
  assert.match(back.message, /`\\`/);
  assert.equal(placeMoved('[[C#]]').reason, 'invalid name');
});
