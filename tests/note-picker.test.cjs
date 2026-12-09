// The note picker's core (note-link-input, design.md Decisions 1 to 4, 6, 7).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { linkQueryAt, hashAcceptAt } = loadSource('core/notes/note-picker.ts');

/** `|` marks the caret in `marked`; returns the query for the line without it. */
const at = (marked) => {
  const caret = marked.indexOf('^^');
  const line = marked.replace('^^', '');
  return linkQueryAt(line, caret);
};

// ── 2.1 linkQueryAt ──

test('linkQueryAt: [[pla is a note query; the range ends at the caret', () => {
  assert.deepEqual(at('[[pla^^'), { from: 0, to: 5, note: 'pla', heading: null });
});

test('linkQueryAt: an auto-paired ]] after the caret is swallowed', () => {
  assert.deepEqual(at('[[pla^^]]'), { from: 0, to: 7, note: 'pla', heading: null });
  assert.deepEqual(at('see [[pla^^]] now'), { from: 4, to: 11, note: 'pla', heading: null });
});

test('linkQueryAt: [[ alone is the empty query', () => {
  assert.deepEqual(at('[[^^'), { from: 0, to: 2, note: '', heading: null });
});

test('linkQueryAt: a single [ never opens it', () => {
  assert.equal(at('[pla^^'), null);
  assert.equal(at('text^^'), null);
});

test('linkQueryAt: the last open link wins; a closed one before it does not', () => {
  assert.deepEqual(at('[[a]] [[b^^'), { from: 6, to: 9, note: 'b', heading: null });
  assert.equal(at('[[a]] b^^'), null);
});

test('linkQueryAt: a caret after | is in the display text', () => {
  assert.equal(at('[[Folder/Note|La^^bel]]'), null);
  assert.equal(at('[[Folder/Note|^^'), null);
});

test('linkQueryAt: # starts the heading query', () => {
  assert.deepEqual(at('[[Folder/Note#Ri^^'), { from: 0, to: 16, note: 'Folder/Note', heading: 'Ri' });
  assert.deepEqual(at('[[Note#^^'), { from: 0, to: 7, note: 'Note', heading: '' });
});

test('linkQueryAt: an edited-back link: the range covers |Label]]', () => {
  assert.deepEqual(at('[[Folder/Note#^^|Label]]'), { from: 0, to: 22, note: 'Folder/Note', heading: '' });
});

test('linkQueryAt: a block link is not offered', () => {
  assert.equal(at('[[Note#^b^^'), null);
});

test('linkQueryAt: a ]] after a later [[ is not swallowed', () => {
  assert.deepEqual(at('[[pla^^ and [[Other]]'), { from: 0, to: 5, note: 'pla', heading: null });
});

// ── 2.3 / 2.4 NotePicker ──

const { NoteNameIndex } = loadSource('core/notes/note-identity.ts');
const { NotePicker } = loadSource('core/notes/note-picker.ts');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

/** A picker over a fake vault and the real NoteNameIndex; `scope` decides which notes are in scope (default all). */
function setup({ notes = {}, headings = {}, scope = () => true, files = [], links = {} } = {}) {
  const vault = fakeVault({ notes, headings, files, links });
  const rec = recordingLogger();
  const log = rec.logger.forSource('chat-session');
  const names = new NoteNameIndex(() => vault.notes(), log);
  const calls = { notes: 0 };
  const deps = {
    notes: () => { calls.notes++; return names.notes(); },
    inScope: scope,
    identity: (path, sub) => names.identity(path, sub),
    pathsIgnoringCase: (path) => names.pathsIgnoringCase(path),
    resolveLink: (p) => vault.resolveLink(p),
    headingsOf: (p) => vault.headingsOf(p),
    prepareFuzzy: (q) => vault.prepareFuzzy(q),
    log,
  };
  const picker = new NotePicker(deps);
  return { picker, vault, names, deps, calls, entries: rec.entries };
}
const md = (...names) => Object.fromEntries(names.map((n) => [n, '']));
const paths = (options) => options.map((o) => o.path);

test('notes: only in-scope notes; scope false and null are excluded', () => {
  const { picker } = setup({ notes: md('A/One.md', 'B/Two.md', 'C/Three.md'), scope: (p) => (p.startsWith('A') ? true : p.startsWith('B') ? false : null) });
  assert.deepEqual(paths(picker.notes('')), ['A/One.md']);
});

test('notes: a path a link cannot carry is not offered', () => {
  const { picker } = setup({ notes: md('Code/C#.md', 'Odd[1].md', 'Bar|x.md', 'Hat^.md', 'Ok.md') });
  assert.deepEqual(paths(picker.notes('')), ['Ok.md']);
});

test('notes: fuzzy on the path, best score first, ties by shorter path then path', () => {
  const { picker } = setup({ notes: md('Ab/Plan2.md', 'Ab/Plan.md', 'Aa/Plan.md', 'Plan.md', 'Unrelated.md', 'Old/P-l-a-n.md') });
  const got = paths(picker.notes('plan'));
  assert.equal(got.includes('Unrelated.md'), false);
  // Equal scores (same start, no gaps): Aa/Plan, Ab/Plan have the same length, so by path; Ab/Plan2 is longer.
  assert.deepEqual(got, ['Plan.md', 'Aa/Plan.md', 'Ab/Plan.md', 'Ab/Plan2.md', 'Old/P-l-a-n.md']);
});

test('notes: names that match come before notes that match only through their folder', () => {
  const { picker } = setup({ notes: md('Tools/Databases/MySQL.md', 'Tools/Databases/Redis.md', 'Concepts/Data Governance.md', 'Data.md') });
  assert.deepEqual(paths(picker.notes('dat')), ['Data.md', 'Concepts/Data Governance.md', 'Tools/Databases/MySQL.md', 'Tools/Databases/Redis.md']);
});

test('notes: a name that starts with the query comes first, in dictionary order; a prefix name before its longer sibling', () => {
  const { picker } = setup({
    notes: md('Concepts/Data Management/Data Governance.md', 'Guides/Data Governance Guide.md', 'Concepts/Data Governance/Google BigQuery.md'),
  });
  assert.deepEqual(paths(picker.notes('data gov')), [
    'Concepts/Data Management/Data Governance.md',
    'Guides/Data Governance Guide.md',
    'Concepts/Data Governance/Google BigQuery.md',
  ]);
});

test('notes: dictionary order ignores case and the path; a prefix name beats a better-scoring non-prefix name match', () => {
  const { picker } = setup({ notes: md('Z/planet.md', 'A/Plan b.md', 'M/Plan A.md', 'X/a-plan.md', 'Plan.md') });
  // Prefix names: plan, plan a, plan b, planet (case-insensitive); then the non-prefix name match a-plan.
  assert.deepEqual(paths(picker.notes('plan')), ['Plan.md', 'M/Plan A.md', 'A/Plan b.md', 'Z/planet.md', 'X/a-plan.md']);
});

test('notes: other name matches by score of the name, then the folder tier by score of the path', () => {
  const { picker } = setup({ notes: md('Misc/x-p-l-a-n.md', 'Misc/xplan.md', 'P/L/A/n-other.md') });
  // Name tier (no prefix): xplan (no gap) before x-p-l-a-n; the folder-only note comes last.
  assert.deepEqual(paths(picker.notes('plan')), ['Misc/xplan.md', 'Misc/x-p-l-a-n.md', 'P/L/A/n-other.md']);
});

test('notes: the query matches the folder too', () => {
  const { picker } = setup({ notes: md('Work/Alpha.md', 'Home/Beta.md') });
  assert.deepEqual(paths(picker.notes('work')), ['Work/Alpha.md']);
});

test('notes: at most 20 rows; the empty query lists by path', () => {
  const all = {};
  for (let i = 0; i < 30; i++) all[`N${String(29 - i).padStart(2, '0')}.md`] = '';
  const { picker } = setup({ notes: all });
  const got = paths(picker.notes(''));
  assert.equal(got.length, 20);
  assert.deepEqual(got, [...got].sort());
  assert.equal(got[0], 'N00.md');
  assert.equal(picker.notes('N').length, 20);
});

test('notes: labels and folders come from the shared index', () => {
  const { picker } = setup({ notes: md('Work/Plan.md', 'Home/Plan.md', 'Inbox.md', 'Projects/Alpha/Idea.md') });
  const byPath = Object.fromEntries(picker.notes('').map((o) => [o.path, o]));
  assert.deepEqual(byPath['Work/Plan.md'], { path: 'Work/Plan.md', link: 'Work/Plan', label: 'Work/Plan', folder: 'Work' });
  assert.deepEqual(byPath['Home/Plan.md'], { path: 'Home/Plan.md', link: 'Home/Plan', label: 'Home/Plan', folder: 'Home' });
  assert.deepEqual(byPath['Inbox.md'], { path: 'Inbox.md', link: 'Inbox', label: 'Inbox', folder: '' });
  assert.deepEqual(byPath['Projects/Alpha/Idea.md'], { path: 'Projects/Alpha/Idea.md', link: 'Projects/Alpha/Idea', label: 'Idea', folder: 'Projects/Alpha' });
});

test('notes: the list is built once and again only after invalidate()', () => {
  const { picker, calls } = setup({ notes: md('A.md') });
  picker.notes('a');
  picker.notes('');
  picker.notes('x');
  assert.equal(calls.notes, 1);
  picker.invalidate();
  picker.notes('a');
  assert.equal(calls.notes, 2);
});

test('notes: a throwing notes() or inScope gives [] and one warn until the next invalidate()', () => {
  const { picker, deps, entries } = setup({ notes: md('A.md') });
  let fail = true;
  const failing = new NotePicker({ ...deps, inScope: () => { if (fail) throw new Error('boom'); return true; } });
  assert.deepEqual(failing.notes('a'), []);
  assert.deepEqual(failing.notes('b'), []);
  const warns = () => entries.filter((e) => e.level === 'warn' && /Could not list notes for the note picker/.test(e.text));
  assert.equal(warns().length, 1);
  assert.equal(entries.every((e) => e.source === 'chat-session'), true);
  assert.equal(/A\.md/.test(warns()[0].text), false, 'no note path in the line');
  failing.invalidate();
  assert.deepEqual(failing.notes('a'), []);
  assert.equal(warns().length, 2, 'a new failure after invalidate() warns again');
  fail = false;
  failing.invalidate();
  assert.deepEqual(paths(failing.notes('a')), ['A.md']);
  const throwingNotes = new NotePicker({ ...deps, notes: () => { throw new Error('nope'); } });
  assert.deepEqual(throwingNotes.notes(''), []);
  assert.equal(warns().length, 3);
  void picker;
});

const H = (...items) => items.map(([text, level = 1]) => ({ text, level, line: 1 }));

test('headings: an exact path (any case) before resolveLink; document order', () => {
  const { picker } = setup({
    notes: md('Projects/Plan.md', 'Other/Plan.md'),
    headings: { 'Projects/Plan.md': H(['Goals'], ['Risks', 2], ['Budget', 2]), 'Other/Plan.md': H(['Other']) },
  });
  assert.deepEqual(picker.headings('projects/PLAN', '').map((h) => h.heading), ['Goals', 'Risks', 'Budget']);
  assert.deepEqual(picker.headings('Projects/Plan.md', '').map((h) => h.heading), ['Goals', 'Risks', 'Budget']);
});

test('headings: a name that is not an exact path resolves as the tools do; not found gives null', () => {
  const { picker } = setup({ notes: md('Projects/Alpha/Idea.md'), headings: { 'Projects/Alpha/Idea.md': H(['One']) } });
  assert.deepEqual(picker.headings('Idea', '').map((h) => h.heading), ['One']);
  assert.equal(picker.headings('Ide', ''), null, 'a partial name is not guessed');
  assert.equal(picker.headings('', ''), null);
});

test('headings: a non-Markdown or out-of-scope resolution gives null', () => {
  const { picker } = setup({ notes: md('A/Plan.md', 'B/Other.md'), files: ['pics/photo.png'], headings: { 'A/Plan.md': H(['X']), 'B/Other.md': H(['Y']) }, scope: (p) => p.startsWith('A') });
  assert.equal(picker.headings('photo.png', ''), null);
  assert.equal(picker.headings('B/Other', ''), null);
  assert.notEqual(picker.headings('A/Plan', ''), null);
});

test('headings: a query is fuzzy; at most 50; the unlinkable ones are not offered', () => {
  const many = Array.from({ length: 60 }, (_, i) => [`Section ${i}`]);
  const { picker } = setup({ notes: md('N.md', 'M.md'), headings: { 'N.md': H(...many), 'M.md': H(['Risks'], ['Budget'], ['a [x]'], ['a|b'], ['C#'], ['x^y'], ['Rollout risks']) } });
  assert.equal(picker.headings('N', '').length, 50);
  assert.deepEqual(picker.headings('M', '').map((h) => h.heading), ['Risks', 'Budget', 'Rollout risks']);
  assert.deepEqual(picker.headings('M', 'risk').map((h) => h.heading), ['Risks', 'Rollout risks']);
});

test('headings: a note without headings gives []', () => {
  const { picker } = setup({ notes: md('N.md') });
  assert.deepEqual(picker.headings('N', ''), []);
});

test('insertText: the canonical labeled link of a note and of a heading', () => {
  const { picker } = setup({ notes: md('Projects/Alpha/Plan.md'), headings: { 'Projects/Alpha/Plan.md': H(['Risks']) } });
  const [note] = picker.notes('plan');
  assert.equal(picker.insertText(note), '[[Projects/Alpha/Plan|Plan]]');
  const [heading] = picker.headings('Projects/Alpha/Plan', '');
  assert.equal(picker.insertText(heading), '[[Projects/Alpha/Plan#Risks|Plan > Risks]]');
});

// ── note-link-hash-accept 1.1: baseline for the `#` accept (design.md evidence table, Decision 6) ──

test('baseline: the exact full path ranks first, also with a longer sibling (Decision 6)', () => {
  const { picker } = setup({ notes: md('Projects/Alpha/Plan B.md', 'Projects/Alpha/Plan.md') });
  assert.equal(picker.notes('Projects/Alpha/Plan')[0].path, 'Projects/Alpha/Plan.md');
});

test('baseline: [[Projects/Alpha/Plan#ri]] gives the heading rows through the source query', () => {
  const { picker } = setup({ notes: md('Projects/Alpha/Plan.md'), headings: { 'Projects/Alpha/Plan.md': H(['Goals'], ['Risks', 2]) } });
  const query = linkQueryAt('[[Projects/Alpha/Plan#ri]]', 24);
  assert.deepEqual({ note: query.note, heading: query.heading }, { note: 'Projects/Alpha/Plan', heading: 'ri' });
  assert.deepEqual(picker.headings(query.note, query.heading).map((h) => h.heading), ['Risks']);
});

// ── note-link-hash-accept 2.1 / 2.2 ──

const hashAt = (marked) => {
  const caret = marked.indexOf('^^');
  return hashAcceptAt(marked.replace('^^', ''), caret);
};

test('hashAcceptAt: the end of the typed name accepts; ]] or |Label after the caret stays', () => {
  assert.deepEqual(hashAt('[[pla^^'), { from: 0, to: 5, note: 'pla' });
  assert.deepEqual(hashAt('[[pla^^]]'), { from: 0, to: 5, note: 'pla' });
  assert.deepEqual(hashAt('[[Projects/Alpha/Plan^^|Plan]]'), { from: 0, to: 21, note: 'Projects/Alpha/Plan' });
  assert.deepEqual(hashAt('see [[a]] [[pl^^'), { from: 10, to: 14, note: 'pl' });
});

test('hashAcceptAt: null for an empty or blank name, heading mode, the label and mid-query', () => {
  assert.equal(hashAt('[[^^'), null);
  assert.equal(hashAt('[[ ^^'), null);
  assert.equal(hashAt('[[Note#^^'), null);
  assert.equal(hashAt('[[Note|La^^bel]]'), null);
  assert.equal(hashAt('[[pl^^an]]'), null);
  assert.equal(hashAt('plain^^'), null);
});

test('hashText and hashChoice: the shown row for the same text, else the first ranked note, else null', () => {
  const { picker } = setup({ notes: md('Work/Plan.md', 'Home/Plan.md', 'Inbox.md') });
  const [first, second] = picker.notes('plan');
  assert.equal(picker.hashText(first), `[[${first.link}#`);
  assert.equal(picker.hashChoice('plan', { query: 'plan', option: second }), second, 'a moved highlight wins');
  assert.deepEqual(picker.hashChoice('plan', { query: 'pla', option: second }), first, 'a stale row falls back to the first ranked');
  assert.deepEqual(picker.hashChoice('plan', null), first);
  assert.equal(picker.hashChoice('zzq', null), null);
});

test('headings of an accepted note list its own headings with a same-named note elsewhere', () => {
  const { picker } = setup({
    notes: md('Work/Plan.md', 'Home/Plan.md'),
    headings: { 'Work/Plan.md': H(['Work goals']), 'Home/Plan.md': H(['Home goals']) },
  });
  for (const option of picker.notes('plan')) {
    const expected = option.path.startsWith('Work') ? 'Work goals' : 'Home goals';
    assert.deepEqual(picker.headings(option.link, '').map((h) => h.heading), [expected]);
  }
});

test('baseline: with the real VaultTools.canRead a note outside "Allowed folders" is not offered (instruction-notes 1.1)', () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const vault = fakeVault({ notes: md('Projects/Plan.md', 'Journal/Day.md') });
  const rec = recordingLogger();
  const tools = new VaultTools({ port: vault, log: rec.logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: false, vaultToolsFolders: ['Projects'] }) });
  const { picker } = setup({ notes: md('Projects/Plan.md', 'Journal/Day.md'), scope: (p) => tools.canReadNote(p) });
  assert.deepEqual(paths(picker.notes('')), ['Projects/Plan.md']);
});

test('instruction-notes 2.3: with the real VaultTools.canRead the picker offers no note in the Kinetic folder, and AGENTS stays', () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const files = md('Projects/Plan.md', 'Kinetic/instructions/House rules.md', 'Kinetic/agents/Writer.md', 'AGENTS.md');
  const vault = fakeVault({ notes: files });
  const state = { kinetic: 'Kinetic', folders: [] };
  const tools = new VaultTools({
    port: vault,
    log: recordingLogger().logger.forSource('vault-tools'),
    settings: () => ({ vaultWriteToolsEnabled: false, vaultToolsFolders: state.folders }),
    kineticFolder: () => state.kinetic,
  });
  const { picker } = setup({ notes: files, scope: (p) => tools.canReadNote(p) });
  assert.deepEqual(paths(picker.notes('')), ['AGENTS.md', 'Projects/Plan.md']);
  state.folders = ['Kinetic/instructions'];
  picker.invalidate();
  assert.deepEqual(paths(picker.notes('')), ['AGENTS.md', 'Kinetic/instructions/House rules.md', 'Projects/Plan.md']);
  state.folders = [];
  state.kinetic = 'Projects';
  picker.invalidate();
  assert.deepEqual(paths(picker.notes('')), ['AGENTS.md', 'Kinetic/agents/Writer.md', 'Kinetic/instructions/House rules.md']);
});
