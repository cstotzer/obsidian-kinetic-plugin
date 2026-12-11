// The scope check of the vault tools (src/core/vault-tools/scope.ts; design.md
// of vault-read-tools, Decision 4): one case per rule, Windows-style paths,
// case, pass-through folders and "every entry invalid".
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { normalizePath } = require('./helpers/fake-vault.cjs');

const { checkPath, effectiveFolders, isOnTheWay, effectiveWritableFolders, checkWritable } = loadSource('core/vault-tools/scope.ts');

const base = { normalize: normalizePath, configDir: '.obsidian', kineticFolder: 'Kinetic' };
const ctx = (entries = []) => ({ ...base, allowed: effectiveFolders(entries, base) });

const CASES = [
  // [raw, kind, allowed entries, expected: path string | rule]
  [42, 'note', [], 'type'],
  [undefined, 'note', [], 'type'],
  ['   ', 'note', [], 'type'],
  [null, 'folder', [], 'type'],
  ['/etc/hosts', 'note', [], 'absolute'],
  ['\\server\\x.md', 'note', [], 'absolute'],
  ['C:\\x.md', 'note', [], 'absolute'],
  ['c:/x.md', 'note', [], 'absolute'],
  ['~/x.md', 'note', [], 'absolute'],
  ['file:///x.md', 'note', [], 'absolute'],
  ['https://example.com/x.md', 'note', [], 'absolute'],
  ['../secrets.md', 'note', [], 'parent'],
  ['a/../b.md', 'note', [], 'parent'],
  ['./a/../b.md', 'note', [], 'parent'],
  ['a\\..\\b.md', 'note', [], 'parent'],
  ['./a.md', 'note', [], 'parent'],
  ['.obsidian/app.json', 'note', [], 'config'],
  ['.obsidian', 'folder', [], 'config'],
  ['.obsidian\\plugins\\x.md', 'note', [], 'config'],
  ['.trash/old.md', 'note', [], 'trash'],
  ['.trash', 'folder', [], 'trash'],
  ['Attachments/photo.png', 'note', [], 'markdown'],
  ['Projects', 'note', [], 'markdown'],
  ['Journal/2026-12-01.md', 'note', ['Projects'], 'allowed'],
  ['Projects2/x.md', 'note', ['Projects'], 'allowed'],
  ['projects/Plan.md', 'note', ['Projects'], 'allowed'],
  ['Projects/Plan.md', 'note', ['Projects'], 'Projects/Plan.md'],
  ['Projects/2026/Q4.md', 'note', ['Projects'], 'Projects/2026/Q4.md'],
  ['Projects\\Plan.md', 'note', [], 'Projects/Plan.md'],
  ['Projects//Plan.md/', 'note', [], 'Projects/Plan.md'],
  ['Notes/A.MD', 'note', [], 'Notes/A.MD'],
  ['a.obsidian/x.md', 'note', [], 'a.obsidian/x.md'],
  ['', 'folder', [], ''],
  ['VT', 'folder', [], 'VT'],
  ['Projects/x.md', 'note', ['../outside'], 'allowed'],
  ['', 'folder', ['../outside', '.obsidian'], 'allowed'],
];

test('checkPath: one case per rule, first failing rule wins', () => {
  for (const [raw, kind, entries, expected] of CASES) {
    const result = checkPath(raw, kind, ctx(entries));
    const label = `${JSON.stringify(raw)} (${kind}, allowed ${JSON.stringify(entries)})`;
    if (['type', 'absolute', 'parent', 'config', 'trash', 'markdown', 'allowed'].includes(expected)) {
      assert.equal(result.ok, false, label);
      assert.equal(result.rule, expected, label);
    } else {
      assert.equal(result.ok, true, `${label}: ${result.message}`);
      assert.equal(result.path, expected, label);
    }
  }
});

test('checkPath: the messages name the rule for the model', () => {
  const msg = (raw, kind = 'note', entries = []) => checkPath(raw, kind, ctx(entries)).message;
  assert.equal(msg('../x.md'), 'only paths inside the vault are allowed, relative to the vault root');
  assert.equal(msg('/etc/hosts'), 'only paths inside the vault are allowed, relative to the vault root');
  assert.equal(msg('.obsidian/app.json'), 'the config folder `.obsidian` is not available to vault tools');
  assert.equal(msg('.trash/x.md'), '`.trash` is not available to vault tools');
  assert.equal(msg('a.png'), 'vault tools read and write Markdown notes (`.md`) only');
  assert.equal(msg('Journal/x.md', 'note', ['Projects', 'Work/']), '[[Journal/x]] is outside the folders the user allows: `Projects`, `Work`');
  assert.equal(msg('Journal', 'folder', ['Projects']), '`Journal` is outside the folders the user allows: `Projects`', 'a folder stays a path');
  assert.equal(msg('x.md', 'note', ['../outside']), 'no folder is available: every entry in "Allowed folders" is invalid');
  assert.equal(msg(''), 'no vault path was given; give one such as [[Folder/Note]]');
  assert.equal(checkPath(5, 'folder', ctx([])).message, 'no vault path was given; give one such as `Folder/Note.md`', 'a folder: unchanged');
});

test('checkPath: a configurable config folder', () => {
  const custom = { normalize: normalizePath, configDir: '.config-x', allowed: effectiveFolders([], base) };
  assert.equal(checkPath('.config-x/a.md', 'note', custom).rule, 'config');
  assert.equal(checkPath('.obsidian/a.md', 'note', custom).ok, true);
});

test('effectiveFolders: entries normalized; absolute, .., config folder and .trash ignored with a reason', () => {
  const result = effectiveFolders(['Projects/', ' Work\\Notes ', '', '../outside', '/abs', '.obsidian', '.trash/x', 'Projects', 'C:\\x'], base);
  assert.deepEqual(result.folders, ['Projects', 'Work/Notes']);
  assert.deepEqual(result.ignored, [
    { entry: '../outside', reason: 'outside the vault' },
    { entry: '/abs', reason: 'outside the vault' },
    { entry: '.obsidian', reason: 'config folder' },
    { entry: '.trash/x', reason: '.trash' },
    { entry: 'C:\\x', reason: 'outside the vault' },
  ]);
  assert.equal(result.hadEntries, true);
  assert.deepEqual(effectiveFolders(['', '  '], base), { folders: [], kinetic: [], ignored: [], hadEntries: false, hadOthers: false }, 'blank lines are no entries');
});

test('rule 9: every entry invalid means nothing is in scope, not the whole vault', () => {
  const c = ctx(['../outside', '.obsidian']);
  assert.deepEqual(c.allowed.folders, []);
  for (const [raw, kind] of [['Projects/Plan.md', 'note'], ['', 'folder'], ['Projects', 'folder']]) {
    const result = checkPath(raw, kind, c);
    assert.equal(result.ok, false);
    assert.equal(result.rule, 'allowed');
    assert.match(result.message, /every entry in "Allowed folders" is invalid/);
  }
});

test('pass-through: with Projects/Work allowed, the root and Projects are pass-through folders', () => {
  const c = ctx(['Projects/Work']);
  assert.deepEqual(checkPath('', 'folder', c), { ok: true, path: '', access: 'pass-through' });
  assert.deepEqual(checkPath('Projects', 'folder', c), { ok: true, path: 'Projects', access: 'pass-through' });
  assert.deepEqual(checkPath('Projects/Work', 'folder', c), { ok: true, path: 'Projects/Work', access: 'full' });
  assert.deepEqual(checkPath('Projects/Work/Deep', 'folder', c), { ok: true, path: 'Projects/Work/Deep', access: 'full' });
  assert.equal(checkPath('Projects/Other', 'folder', c).rule, 'allowed');
  assert.equal(checkPath('Projects/Plan.md', 'note', c).rule, 'allowed', 'notes in a pass-through folder are outside');
  assert.equal(checkPath('Proj', 'folder', c).rule, 'allowed', 'segment-wise, not a string prefix');
  assert.equal(isOnTheWay('Projects', c.allowed), true);
  assert.equal(isOnTheWay('Projects/Work', c.allowed), true);
  assert.equal(isOnTheWay('Projects/Other', c.allowed), false);
  assert.equal(isOnTheWay('Journal', c.allowed), false);
});

// ── instruction-notes 2.2: the Kinetic folder rule (ADR 0042) ────────────────

const KINETIC_MESSAGE = '`Kinetic` holds the user\'s agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders"';

test('kinetic folder: refused with empty "Allowed folders", read, folder and note alike, with the folder named and the hint', () => {
  for (const [raw, kind] of [['Kinetic/instructions/House rules.md', 'note'], ['Kinetic/Note.md', 'note'], ['Kinetic', 'folder'], ['Kinetic/instructions', 'folder'], ['kinetic\\instructions\\x.md', 'note']]) {
    const result = checkPath(raw, kind, ctx([]));
    if (raw.startsWith('kinetic')) { assert.equal(result.ok, true, 'a different case is another folder, as for every rule'); continue; }
    assert.equal(result.ok, false, raw);
    assert.equal(result.rule, 'kinetic folder', raw);
    assert.equal(result.message, KINETIC_MESSAGE);
  }
});

test('kinetic folder: the root, root AGENTS and an ordinary folder stay ordinary', () => {
  assert.deepEqual(checkPath('AGENTS.md', 'note', ctx([])), { ok: true, path: 'AGENTS.md', access: 'full' });
  assert.deepEqual(checkPath('', 'folder', ctx([])), { ok: true, path: '', access: 'full' });
  assert.deepEqual(checkPath('Kinetic2/x.md', 'note', ctx([])), { ok: true, path: 'Kinetic2/x.md', access: 'full' });
  assert.deepEqual(checkPath('Projects/Plan.md', 'note', ctx([])), { ok: true, path: 'Projects/Plan.md', access: 'full' });
});

test('kinetic folder: other "Allowed folders" entries do not open it, nor does an ancestor', () => {
  assert.equal(checkPath('Kinetic/instructions/x.md', 'note', ctx(['Projects'])).rule, 'kinetic folder');
  const nested = { ...base, kineticFolder: 'Config/Agent' };
  const c = { ...nested, allowed: effectiveFolders(['Config'], nested) };
  assert.equal(checkPath('Config/Agent/instructions/x.md', 'note', c).rule, 'kinetic folder');
  assert.equal(checkPath('Config/Other.md', 'note', c).ok, true);
});

test('kinetic folder: a different Kinetic folder moves the rule', () => {
  const other = { ...base, kineticFolder: 'Config/Agent' };
  const c = { ...other, allowed: effectiveFolders([], other) };
  assert.equal(checkPath('Kinetic/Notes.md', 'note', c).ok, true);
  assert.equal(checkPath('Config/Agent/instructions/Rules.md', 'note', c).rule, 'kinetic folder');
  assert.match(checkPath('Config/Agent/x.md', 'note', c).message, /^`Config\/Agent` holds the user's agent configuration/);
});

test('kinetic entries: Kinetic/instructions alone opens that part and keeps the rest of the vault readable', () => {
  const c = ctx(['Kinetic/instructions']);
  assert.deepEqual(c.allowed.kinetic, ['Kinetic/instructions']);
  assert.deepEqual(c.allowed.folders, []);
  assert.equal(c.allowed.hadOthers, false);
  assert.equal(checkPath('Kinetic/instructions/House rules.md', 'note', c).ok, true);
  assert.equal(checkPath('Kinetic/instructions/a/b.md', 'note', c).ok, true);
  assert.equal(checkPath('Projects/Plan.md', 'note', c).ok, true);
  assert.deepEqual(checkPath('Kinetic', 'folder', c), { ok: true, path: 'Kinetic', access: 'pass-through' });
  assert.deepEqual(checkPath('Kinetic/instructions', 'folder', c), { ok: true, path: 'Kinetic/instructions', access: 'full' });
  const agents = checkPath('Kinetic/agents/Writer.md', 'note', c);
  assert.equal(agents.rule, 'allowed');
  assert.match(agents.message, /is outside the folders the user allows: `Kinetic\/instructions`/);
  assert.equal(checkPath('Kinetic/agents', 'folder', c).rule, 'allowed');
  assert.equal(checkPath('Kinetic/Top.md', 'note', c).rule, 'allowed', 'a note directly in Kinetic is not in the opened part');
});

test('kinetic entries: the Kinetic folder itself opens all of it', () => {
  const c = ctx(['Kinetic']);
  assert.equal(checkPath('Kinetic/agents/Writer.md', 'note', c).ok, true);
  assert.equal(checkPath('Projects/Plan.md', 'note', c).ok, true);
});

test('kinetic entries: Projects plus Kinetic/instructions reads both and refuses the rest', () => {
  const c = ctx(['Projects', 'Kinetic/instructions']);
  assert.equal(checkPath('Kinetic/instructions/House rules.md', 'note', c).ok, true);
  assert.equal(checkPath('Projects/Plan.md', 'note', c).ok, true);
  const old = checkPath('Archive/Old.md', 'note', c);
  assert.equal(old.rule, 'allowed');
  assert.match(old.message, /`Projects`, `Kinetic\/instructions`/);
  assert.deepEqual(checkPath('', 'folder', c), { ok: true, path: '', access: 'pass-through' });
  assert.deepEqual(checkPath('Kinetic', 'folder', c), { ok: true, path: 'Kinetic', access: 'pass-through' });
});

test('kinetic entries: every other entry ignored next to a Kinetic entry leaves nothing outside the Kinetic folder', () => {
  const c = ctx(['../outside', 'Kinetic/instructions']);
  assert.equal(c.allowed.hadOthers, true);
  assert.equal(checkPath('Kinetic/instructions/x.md', 'note', c).ok, true);
  const plan = checkPath('Projects/Plan.md', 'note', c);
  assert.equal(plan.rule, 'allowed');
  assert.match(plan.message, /no folder outside `Kinetic` is available/);
  assert.deepEqual(checkPath('', 'folder', c), { ok: true, path: '', access: 'pass-through' }, 'the way to the opened part');
  assert.equal(checkPath('Projects', 'folder', c).rule, 'allowed');
});

test('kinetic entries: an entry outside the vault, the config folder or .trash is still ignored; one in the Kinetic folder is kept', () => {
  const result = effectiveFolders(['Kinetic/instructions/', 'Kinetic/instructions', '.obsidian', 'Kinetic', 'Projects'], base);
  assert.deepEqual(result.kinetic, ['Kinetic/instructions', 'Kinetic']);
  assert.deepEqual(result.folders, ['Projects']);
  assert.deepEqual(result.ignored, [{ entry: '.obsidian', reason: 'config folder' }]);
});

test('isOnTheWay counts the Kinetic entries', () => {
  const c = ctx(['Kinetic/instructions']);
  assert.equal(isOnTheWay('Kinetic', c.allowed), true);
  assert.equal(isOnTheWay('Kinetic/agents', c.allowed), false);
});

test('the existing config-folder refusal is unchanged next to the Kinetic rule', () => {
  assert.equal(checkPath('.obsidian/app.json', 'note', ctx(['Kinetic/instructions'])).rule, 'config');
});

// ── writable-folders 2.2: the write scope (ADR 0045) ─────────────────────────

const writableOf = (writable, allowed = []) => effectiveWritableFolders(writable, ctx(allowed));
const ignoredOf = (writable, allowed = []) => writableOf(writable, allowed).ignored.map((i) => [i.entry, i.reason]);

test('writable: no entries means the write scope is the read scope; every path passes', () => {
  const w = writableOf([], ['Wiki']);
  assert.deepEqual(w, { folders: null, ignored: [], hadEntries: false });
  for (const path of ['Wiki/a.md', 'Wiki/raw/x.md']) assert.deepEqual(checkWritable(path, w), { ok: true });
  assert.equal(writableOf(['', '   ']).folders, null, 'empty lines are no entries');
});

test('writable: a folder with all below it is writable; its siblings are not', () => {
  const w = writableOf(['Wiki/test/pages'], ['Wiki/test']);
  assert.deepEqual(w.folders, ['Wiki/test/pages']);
  assert.deepEqual(checkWritable('Wiki/test/pages/Topic.md', w), { ok: true });
  assert.deepEqual(checkWritable('Wiki/test/pages/sub/x.md', w), { ok: true });
  const refused = checkWritable('Wiki/test/raw/x.md', w);
  assert.equal(refused.ok, false);
  assert.equal(refused.rule, 'writable');
  assert.equal(checkWritable('Wiki/test/pages2/x.md', w).ok, false, 'segment-wise, not a prefix');
});

test('writable: entries are checked like allowed entries and ignored with the same reasons', () => {
  assert.deepEqual(ignoredOf(['../outside', '/abs', '.obsidian', '.trash/old', '.']), [
    ['../outside', 'outside the vault'], ['/abs', 'outside the vault'], ['.obsidian', 'config folder'], ['.trash/old', '.trash'], ['.', 'outside the vault'],
  ]);
  assert.equal(writableOf(['../outside']).hadEntries, true);
});

test('writable: an entry outside the allowed folders is ignored ("outside the allowed folders")', () => {
  const w = writableOf(['Wiki/test/pages', 'Archive'], ['Wiki']);
  assert.deepEqual(w.folders, ['Wiki/test/pages']);
  assert.deepEqual(w.ignored, [{ entry: 'Archive', reason: 'outside the allowed folders' }]);
});

test('writable: an entry wider than the allowed folders is ignored, not clipped (Q4)', () => {
  const w = writableOf(['Wiki'], ['Wiki/a/pages']);
  assert.deepEqual(w.ignored, [{ entry: 'Wiki', reason: 'outside the allowed folders' }]);
  assert.deepEqual(w.folders, []);
});

test('writable: with empty "Allowed folders" any ordinary folder is kept', () => {
  assert.deepEqual(writableOf(['Wiki/a/pages', 'Wiki/a/meta']).folders, ['Wiki/a/pages', 'Wiki/a/meta']);
});

test('writable: a Kinetic-folder entry counts only where "Allowed folders" opens that part (ADR 0042)', () => {
  const opened = writableOf(['Kinetic/instructions', 'Kinetic/agents'], ['Projects', 'Kinetic/instructions']);
  assert.deepEqual(opened.folders, ['Kinetic/instructions']);
  assert.deepEqual(opened.ignored, [{ entry: 'Kinetic/agents', reason: 'outside the allowed folders' }]);
  const closed = writableOf(['Kinetic/instructions']);
  assert.deepEqual(closed.folders, []);
  assert.deepEqual(closed.ignored, [{ entry: 'Kinetic/instructions', reason: 'outside the allowed folders' }]);
  assert.deepEqual(writableOf(['Kinetic'], ['Kinetic/instructions']).ignored.map((i) => i.reason), ['outside the allowed folders'], 'the folder itself is only on the way');
  assert.deepEqual(writableOf(['Kinetic/instructions/deep'], ['Kinetic/instructions']).folders, ['Kinetic/instructions/deep']);
});

test('writable: a trailing slash and Windows separators are normalized and duplicates kept once', () => {
  assert.deepEqual(writableOf(['Wiki/pages/', 'Wiki\\pages', 'Wiki//pages']).folders, ['Wiki/pages']);
});

test('writable: every entry ignored means nothing is writable, with its own message', () => {
  const w = writableOf(['Archive'], ['Wiki']);
  assert.deepEqual(w.folders, []);
  const refused = checkWritable('Wiki/test/pages/Topic.md', w);
  assert.equal(refused.ok, false);
  assert.equal(refused.rule, 'writable');
  assert.equal(refused.message, 'no folder is writable: every entry in "Writable folders" is ignored, so nothing was written. Do not create or change another note instead; tell the user and ask where it should go');
});

test('writable: the refusal names the note as a link, says it stays readable, lists the folders in inline code and holds no .md', () => {
  const w = writableOf(['Wiki/test/pages', 'Wiki/test/meta'], ['Wiki/test']);
  const refused = checkWritable('Wiki/test/raw/Source.md', w);
  assert.equal(refused.message,
    '[[Wiki/test/raw/Source]] is outside the folders the user lets agents change, so nothing was written; you can still read it. Writable folders: `Wiki/test/pages`, `Wiki/test/meta`. Do not create or change another note instead; tell the user and ask where it should go');
  assert.ok(!refused.message.includes('.md'), refused.message);
});

test('writable: the read scope is unchanged by the write scope (reads never compute it)', () => {
  const scope = ctx(['Wiki']);
  assert.equal(checkPath('Wiki/test/raw/x.md', 'note', scope).ok, true);
  assert.deepEqual(Object.keys(scope).sort(), ['allowed', 'configDir', 'kineticFolder', 'normalize']);
});

// ── The selected agent's folders (agent-scopes 2.1, 2.2; ADR 0046) ───────────

const { effectiveAgentFolders } = loadSource('core/vault-tools/scope.ts');
const foldersOf = (agent, { allowed = [], writable = [] } = {}) => {
  const scope = ctx(allowed);
  return effectiveAgentFolders({ name: 'curator', read: null, write: null, ...agent }, scope, effectiveWritableFolders(writable, scope));
};
const reasons = (result) => result.ignored.map((i) => `${i.field} ${i.entry}: ${i.reason}`);

test('agent folders: no field and an empty list do not narrow; entries are normalized and kept once', () => {
  assert.deepEqual(foldersOf({}), { name: 'curator', read: null, write: null, ignored: [] });
  assert.deepEqual(foldersOf({ read: [], write: ['  '] }), { name: 'curator', read: null, write: null, ignored: [] });
  assert.deepEqual(foldersOf({ read: ['Wiki/test/', 'Wiki\\test'] }).read, ['Wiki/test']);
});

test('agent folders: a read entry wider than "Allowed folders" is ignored, not clipped', () => {
  const result = foldersOf({ read: ['Wiki', 'Wiki/test/pages'] }, { allowed: ['Wiki/test'] });
  assert.deepEqual(result.read, ['Wiki/test/pages']);
  assert.deepEqual(reasons(result), ['kinetic-read Wiki: outside the allowed folders']);
});

test('agent folders: the Kinetic folder counts only where "Allowed folders" opens it', () => {
  assert.deepEqual(reasons(foldersOf({ read: ['Kinetic/instructions'] }, { allowed: ['Projects'] })), ['kinetic-read Kinetic/instructions: outside the allowed folders']);
  assert.deepEqual(foldersOf({ read: ['Kinetic/instructions'] }).read, []);
  assert.deepEqual(foldersOf({ read: ['Kinetic/instructions'] }, { allowed: ['Projects', 'Kinetic/instructions'] }).read, ['Kinetic/instructions']);
});

test('agent folders: entries outside the vault, in the config folder or .trash are ignored with the allowed reasons', () => {
  const result = foldersOf({ read: ['../x', '/abs', '.obsidian', '.trash/x', '.'] });
  assert.deepEqual(result.read, []);
  assert.deepEqual(result.ignored.map((i) => i.reason), ['outside the vault', 'outside the vault', 'config folder', '.trash', 'outside the vault']);
});

test('agent folders: a write entry must be writable and inside the agent\'s read folders', () => {
  const outsideWritable = foldersOf({ write: ['Wiki/test/pages'] }, { writable: ['Wiki/test/meta'] });
  assert.deepEqual(outsideWritable.write, []);
  assert.deepEqual(reasons(outsideWritable), ['kinetic-write Wiki/test/pages: outside the writable folders']);
  const outsideRead = foldersOf({ read: ['Wiki/test'], write: ['Archive', 'Wiki/test/pages'] });
  assert.deepEqual(outsideRead.write, ['Wiki/test/pages']);
  assert.deepEqual(reasons(outsideRead), ["kinetic-write Archive: outside the agent's read folders"]);
  assert.deepEqual(foldersOf({ write: ['Archive'] }).write, ['Archive'], 'without kinetic-read only the global read scope');
  assert.deepEqual(reasons(foldersOf({ write: ['Archive'] }, { allowed: ['Wiki'] })), ['kinetic-write Archive: outside the writable folders']);
});

const narrowed = (agent, options = {}) => {
  const scope = ctx(options.allowed ?? []);
  return { ...scope, agent: effectiveAgentFolders({ name: 'wiki-curator', read: null, write: null, ...agent }, scope, effectiveWritableFolders(options.writable ?? [], scope)) };
};

test('checkPath: "agent read" is the last rule, with the agent and its folders; folders on the way pass through', () => {
  const scope = narrowed({ read: ['Wiki/test'] });
  const refused = checkPath('Projects/Plan.md', 'note', scope);
  assert.equal(refused.rule, 'agent read');
  assert.equal(refused.message, '[[Projects/Plan]] is outside the folders the agent `wiki-curator` reads: `Wiki/test`. The user can change them in the agent note\'s `kinetic-read`');
  assert.equal(checkPath('Wiki/test/a.md', 'note', scope).ok, true);
  assert.equal(checkPath('', 'folder', scope).access, 'pass-through');
  assert.equal(checkPath('Wiki', 'folder', scope).access, 'pass-through');
  assert.equal(checkPath('Wiki/test', 'folder', scope).access, 'full');
  assert.equal(checkPath('Projects', 'folder', scope).message, '`Projects` is outside the folders the agent `wiki-curator` reads: `Wiki/test`. The user can change them in the agent note\'s `kinetic-read`');
  assert.equal(checkPath('Projects/Plan.md', 'note', narrowed({ read: ['Wiki/test'] }, { allowed: ['Wiki'] })).rule, 'allowed', 'the global rules come first');
});

test('checkPath: every read entry ignored refuses everything', () => {
  const scope = narrowed({ read: ['Wiki'] }, { allowed: ['Projects'] });
  const result = checkPath('Projects/Plan.md', 'note', scope);
  assert.equal(result.rule, 'agent read');
  assert.equal(result.message, 'every folder in the agent `wiki-curator`\'s `kinetic-read` is ignored, so it can read no note');
});

test('checkWritable: "writable" comes before "agent write"; the texts', () => {
  const scope = narrowed({ read: ['Wiki/test'], write: ['Wiki/test/pages'] });
  const writable = effectiveWritableFolders([], scope);
  const refused = checkWritable('Wiki/test/raw/Source.md', writable, scope.agent);
  assert.equal(refused.rule, 'agent write');
  assert.equal(refused.message, '[[Wiki/test/raw/Source]] is outside the folders the agent `wiki-curator` changes, so nothing was written; you can still read it. Its write folders: `Wiki/test/pages`. The user can change them in the agent note\'s `kinetic-write`. Do not create or change another note instead; tell the user and ask where it should go');
  assert.equal(checkWritable('Wiki/test/pages/A.md', writable, scope.agent).ok, true);
  const globalFirst = effectiveWritableFolders(['Wiki/test/meta'], scope);
  assert.equal(checkWritable('Wiki/test/raw/Source.md', globalFirst, scope.agent).rule, 'writable');
  const none = checkWritable('Wiki/test/pages/A.md', writable, narrowed({ write: ['Kinetic/x'] }).agent);
  assert.equal(none.rule, 'agent write');
  assert.equal(none.message, 'every folder in the agent `wiki-curator`\'s `kinetic-write` is ignored, so it can change no note, nothing was written. Do not create or change another note instead; tell the user and ask where it should go');
});

test('effectiveWritableFolders ignores the agent: the global write scope is the same for every session', () => {
  const scope = narrowed({ read: ['Wiki/test'] });
  assert.deepEqual(effectiveWritableFolders(['Archive'], scope).folders, ['Archive']);
});

test('isOnTheWay with a selected agent\'s read folders', () => {
  const scope = narrowed({ read: ['Wiki/test'] });
  assert.equal(isOnTheWay('Wiki', scope.allowed), false, 'empty "Allowed folders" list nothing');
  const allowed = effectiveFolders(['Wiki', 'Projects'], base);
  assert.equal(isOnTheWay('Projects', allowed, scope.agent), false);
  assert.equal(isOnTheWay('Wiki', allowed, scope.agent), true);
});

// ── baseline before vault-skills (1.2) ───────────────────────────────────────
test('baseline: a skill note in the Kinetic folder is refused by the kinetic folder rule', () => {
  assert.equal(checkPath('Kinetic/skills/A.md', 'note', ctx([])).rule, 'kinetic folder');
});
