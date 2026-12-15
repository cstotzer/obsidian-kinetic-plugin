// The write methods of ObsidianVault (src/adapters/obsidian/vault.ts;
// vault-write-tools design.md, Decision 2) on a stub of Obsidian's vault:
// read, process, create, createFolder and getAllLoadedFiles; and
// trashIfUnchanged (vault-undo design.md, Decision 3) on fileManager.trashFile.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { normalizePath } = require('./helpers/fake-vault.cjs');

class TAbstractFile { constructor(path) { this.path = path; this.name = path.split('/').pop(); } }
class TFile extends TAbstractFile { constructor(path) { super(path); this.extension = path.includes('.') ? path.split('.').pop() : ''; } }
class TFolder extends TAbstractFile { constructor(path) { super(path); this.children = []; } }

const obsidian = { TFile, TFolder, normalizePath, getAllTags: () => [], prepareSimpleSearch: () => () => null };
const { ObsidianVault } = loadSource('adapters/obsidian/vault.ts', { obsidian });

function stubApp({ notes = { 'VT/Plan.md': 'Status: draft\n' }, folders = ['VT'] } = {}) {
  const root = new TFolder('/');
  root.isRoot = () => true;
  const files = new Map();
  const texts = new Map();
  const calls = [];
  const parentOf = (path) => (path.includes('/') ? files.get(path.slice(0, path.lastIndexOf('/'))) : root);
  const addFolder = (path) => { const f = new TFolder(path); f.isRoot = () => false; parentOf(path).children.push(f); files.set(path, f); return f; };
  const addFile = (path, text) => { const f = new TFile(path); parentOf(path).children.push(f); files.set(path, f); texts.set(path, text); return f; };
  for (const folder of folders) addFolder(folder);
  for (const [path, text] of Object.entries(notes)) addFile(path, text);
  const stub = {
    /** Set to make the next process() see another text (an edit that slipped in). */
    processSees: null,
    processError: null,
    createError: null,
    newParent: '',
    newParentError: null,
  };
  const vault = {
    configDir: '.obsidian',
    getRoot: () => root,
    getAbstractFileByPath: (path) => files.get(path) ?? null,
    getAllLoadedFiles: () => [root, ...files.values()],
    cachedRead: async (file) => `cached:${texts.get(file.path)}`,
    read: async (file) => { calls.push(['read', file.path]); return texts.get(file.path); },
    process: async (file, fn) => {
      calls.push(['process', file.path]);
      if (stub.processError) throw stub.processError;
      const seen = stub.processSees ?? texts.get(file.path);
      const next = fn(seen);
      texts.set(file.path, next);
      return next;
    },
    createFolder: async (path) => {
      calls.push(['createFolder', path]);
      if (files.has(path)) throw new Error('Folder already exists.');
      return addFolder(path);
    },
    create: async (path, text) => {
      calls.push(['create', path]);
      if (stub.createError) throw stub.createError;
      if (files.has(path)) throw new Error('File already exists.');
      return addFile(path, text);
    },
    getMarkdownFiles: () => [],
  };
  const fileManager = {
    // fileManager.getNewFileParent: `stub.newParent` is the folder ('' the root) a link without a folder is created in.
    getNewFileParent: (sourcePath) => {
      calls.push(['getNewFileParent', sourcePath]);
      if (stub.newParentError) throw stub.newParentError;
      return stub.newParent === '' ? root : files.get(stub.newParent);
    },
    trashFile: async (file) => {
      calls.push(['trashFile', file.path]);
      if (stub.trashError) throw stub.trashError;
      files.delete(file.path);
      texts.delete(file.path);
    },
  };
  return { app: { vault, metadataCache: { getFileCache: () => null }, fileManager }, texts, calls, stub, files };
}

test('readFresh reads with vault.read, not the cache; a missing note or a folder rejects', async () => {
  const { app, calls } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.readFresh('VT/Plan.md'), 'Status: draft\n');
  assert.deepEqual(calls, [['read', 'VT/Plan.md']]);
  await assert.rejects(vault.readFresh('VT/Missing.md'), /Not a note/);
  await assert.rejects(vault.readFresh('VT'), /Not a note/);
});

test('transform: written, through vault.process, with fn on the text process hands over', async () => {
  const { app, texts, calls, stub } = stubApp();
  stub.processSees = 'Status: final\nuser typing\n';
  const vault = new ObsidianVault(app);
  assert.equal(await vault.transform('VT/Plan.md', (text) => text.replace('final', 'draft')), 'written');
  assert.equal(texts.get('VT/Plan.md'), 'Status: draft\nuser typing\n');
  assert.deepEqual(calls, [['process', 'VT/Plan.md']]);
});

test('transform: unchanged when fn gives null or the same text', async () => {
  const { app, texts } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.transform('VT/Plan.md', () => null), 'unchanged');
  assert.equal(await vault.transform('VT/Plan.md', (text) => text), 'unchanged');
  assert.equal(texts.get('VT/Plan.md'), 'Status: draft\n');
});

test('transform: missing when there is no note, or a folder, at the path; another error is rethrown', async () => {
  const { app, calls, stub } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.transform('VT/Gone.md', () => 'x'), 'missing');
  assert.equal(await vault.transform('VT', () => 'x'), 'missing');
  assert.deepEqual(calls, []);
  stub.processError = new Error('disk full');
  await assert.rejects(vault.transform('VT/Plan.md', () => 'x'), /disk full/);
});

test('createIfAbsent: creates two missing parent folders, in order, then the note', async () => {
  const { app, texts, calls } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.createIfAbsent('VT/A/B/New.md', '- one\n'), 'created');
  assert.deepEqual(calls, [['createFolder', 'VT/A'], ['createFolder', 'VT/A/B'], ['create', 'VT/A/B/New.md']]);
  assert.equal(texts.get('VT/A/B/New.md'), '- one\n');
});

test('createIfAbsent: exists for an existing note, another case, and a race in create', async () => {
  const { app, calls, stub } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.createIfAbsent('VT/Plan.md', 'x'), 'exists');
  assert.equal(await vault.createIfAbsent('vt/plan.md', 'x'), 'exists');
  assert.deepEqual(calls, []);
  stub.createError = new Error('File already exists.');
  assert.equal(await vault.createIfAbsent('VT/Raced.md', 'x'), 'exists');
});

test('createIfAbsent: another error from create is rethrown', async () => {
  const { app, stub } = stubApp();
  stub.createError = new Error('permission denied');
  const vault = new ObsidianVault(app);
  await assert.rejects(vault.createIfAbsent('VT/New.md', 'x'), /permission denied/);
});

test('findIgnoringCase: an existing note or folder whose path equals the given one ignoring case', () => {
  const { app } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(vault.findIgnoringCase('vt/PLAN.md'), 'VT/Plan.md');
  assert.equal(vault.findIgnoringCase('vt'), 'VT');
  assert.equal(vault.findIgnoringCase('VT/Plan.md'), 'VT/Plan.md');
  assert.equal(vault.findIgnoringCase('VT/Other.md'), null);
  assert.equal(vault.findIgnoringCase(''), null);
});

// ── vault-undo: trashIfUnchanged (task 2.1) ──

test('trashIfUnchanged: trashed when the text read from disk is as expected; fileManager.trashFile once', async () => {
  const { app, calls, files } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.trashIfUnchanged('VT/Plan.md', 'Status: draft\n'), 'trashed');
  assert.deepEqual(calls, [['read', 'VT/Plan.md'], ['trashFile', 'VT/Plan.md']]);
  assert.equal(files.has('VT/Plan.md'), false);
});

test('trashIfUnchanged: changed when the text differs; trashFile is not called', async () => {
  const { app, calls, texts } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.trashIfUnchanged('VT/Plan.md', 'Status: final\n'), 'changed');
  assert.ok(!calls.some(([name]) => name === 'trashFile'));
  assert.equal(texts.get('VT/Plan.md'), 'Status: draft\n');
});

test('trashIfUnchanged: missing for no note, or a folder, at the path; trashFile is not called', async () => {
  const { app, calls } = stubApp();
  const vault = new ObsidianVault(app);
  assert.equal(await vault.trashIfUnchanged('VT/Missing.md', 'x'), 'missing');
  assert.equal(await vault.trashIfUnchanged('VT', 'x'), 'missing');
  assert.deepEqual(calls, []);
});

test('trashIfUnchanged: an error from trashFile is rethrown', async () => {
  const { app, stub } = stubApp();
  stub.trashError = new Error('EPERM');
  const vault = new ObsidianVault(app);
  await assert.rejects(vault.trashIfUnchanged('VT/Plan.md', 'Status: draft\n'), /EPERM/);
});

// ── newNoteFolder (note-link-create 2.1, Decision 2) ──

test('newNoteFolder: asks fileManager.getNewFileParent from no note; the root is \'\', a folder its path; read on each call', () => {
  const { app, calls, stub } = stubApp({ folders: ['VT', 'Inbox'] });
  const vault = new ObsidianVault(app);
  assert.equal(vault.newNoteFolder(), '');
  stub.newParent = 'Inbox';
  assert.equal(vault.newNoteFolder(), 'Inbox');
  assert.deepEqual(calls, [['getNewFileParent', ''], ['getNewFileParent', '']]);
});

test('newNoteFolder: an error from getNewFileParent is rethrown (the plan reports it)', () => {
  const { app, stub } = stubApp();
  stub.newParentError = new Error('no parent');
  assert.throws(() => new ObsidianVault(app).newNoteFolder(), /no parent/);
});

// ── moveNote (vault-move-note 2.1, design.md D4 to D6) ──

/** The stub with Obsidian's rename: the vault's event first, then `stub.afterRename` (the link rewrite) and `stub.hold` (the dialog). */
function moveApp({ notes = {}, cacheLinks = {}, folders = ['VT'] } = {}) {
  const t = stubApp({ notes: { 'VT/Plan.md': 'Plan text\n', ...notes }, folders });
  const { app, files, texts, calls, stub } = t;
  const listeners = [];
  stub.afterRename = null;
  stub.hold = null;
  stub.renameError = null;
  stub.silent = false;
  stub.unreadable = new Set();
  app.vault.on = (name, fn) => { const ref = { name, fn }; listeners.push(ref); return ref; };
  app.vault.offref = (ref) => { listeners.splice(listeners.indexOf(ref), 1); };
  const read = app.vault.read;
  app.vault.read = async (file) => { if (stub.unreadable.has(file.path)) throw new Error('unreadable'); return read(file); };
  const dest = (linkpath) => {
    for (const [path, file] of files) {
      if (!(file instanceof TFile)) continue;
      const name = path.replace(/\.md$/i, '');
      if (name === linkpath || name.endsWith(`/${linkpath}`) || path === linkpath || path.endsWith(`/${linkpath}`)) return file;
    }
    return null;
  };
  app.metadataCache.getFirstLinkpathDest = dest;
  app.metadataCache.getFileCache = (file) => (cacheLinks[file.path] ? { links: cacheLinks[file.path] } : null);
  Object.defineProperty(app.metadataCache, 'resolvedLinks', {
    get() {
      const out = {};
      for (const [source, links] of Object.entries(cacheLinks)) {
        out[source] = {};
        for (const link of links) { const d = dest(link.link, source); if (d) out[source][d.path] = (out[source][d.path] ?? 0) + 1; }
      }
      return out;
    },
  });
  app.fileManager.renameFile = async (file, to) => {
    calls.push(['renameFile', file.path, to]);
    if (stub.renameError && !stub.renameError.after) throw stub.renameError;
    const from = file.path;
    if (files.has(to)) throw new Error('Destination file already exists!');
    const parent = (p) => (p.includes('/') ? files.get(p.slice(0, p.lastIndexOf('/'))) : app.vault.getRoot());
    if (!parent(to)) throw new Error('ENOENT');
    const move = () => {
      parent(from).children.splice(parent(from).children.indexOf(file), 1);
      files.delete(from);
      file.path = to;
      file.name = to.split('/').pop();
      files.set(to, file);
      parent(to).children.push(file);
      texts.set(to, texts.get(from));
      texts.delete(from);
    };
    if (stub.early) { stub.early(move, listeners); return; }
    move();
    if (!stub.silent) for (const l of [...listeners]) l.fn(file, from);
    stub.afterRename?.();
    if (stub.hold) await stub.hold;
    if (stub.renameError?.after) throw stub.renameError;
  };
  return t;
}
const noop = { onMoved: () => {}, reviewed: () => [] };

test('moveNote: renames through fileManager.renameFile, calls onMoved once on the vault\'s rename event, before the promise resolves', async () => {
  const { app, calls, stub, files } = moveApp();
  const seen = [];
  let release;
  stub.hold = new Promise((resolve) => { release = resolve; });
  const vault = new ObsidianVault(app);
  const done = vault.moveNote('VT/Plan.md', 'VT/Roadmap.md', { onMoved: () => seen.push(`moved path=${files.has('VT/Roadmap.md')}`), reviewed: () => [] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(seen, ['moved path=true'], 'recorded while the dialog is still open');
  release();
  assert.equal((await done).type, 'moved');
  assert.deepEqual(seen.length, 1);
  assert.deepEqual(calls.filter((c) => c[0] === 'renameFile'), [['renameFile', 'VT/Plan.md', 'VT/Roadmap.md']]);
});

test('moveNote: missing without a note, exists for a note, a folder, another case, and nothing is renamed', async () => {
  const { app, calls } = moveApp({ notes: { 'VT/Taken.md': 'x' }, folders: ['VT', 'Arch'] });
  const vault = new ObsidianVault(app);
  assert.deepEqual(await vault.moveNote('VT/Gone.md', 'VT/X.md', noop), { type: 'missing' });
  assert.deepEqual(await vault.moveNote('VT', 'VT2', noop), { type: 'missing' });
  assert.deepEqual(await vault.moveNote('VT/Plan.md', 'VT/Taken.md', noop), { type: 'exists' });
  assert.deepEqual(await vault.moveNote('VT/Plan.md', 'vt/taken.md', noop), { type: 'exists' });
  assert.deepEqual(await vault.moveNote('VT/Plan.md', 'Arch', noop), { type: 'exists' });
  assert.deepEqual(calls.filter((c) => c[0] === 'renameFile'), []);
});

test('moveNote: a case-only rename is allowed; missing folders are created, in order, before the rename', async () => {
  const { app, calls, files } = moveApp();
  const vault = new ObsidianVault(app);
  assert.equal((await vault.moveNote('VT/Plan.md', 'VT/plan.md', noop)).type, 'moved');
  assert.ok(files.has('VT/plan.md'));
  assert.equal((await vault.moveNote('VT/plan.md', 'A/B/Plan.md', noop)).type, 'moved');
  assert.deepEqual(calls.filter((c) => c[0] === 'createFolder' || (c[0] === 'renameFile' && c[2] === 'A/B/Plan.md')).map((c) => c.slice(0, 2).join(' ')), ['createFolder A', 'createFolder A/B', 'renameFile VT/plan.md']);
});

test('moveNote: a folder that appears meanwhile is not an error', async () => {
  const { app, files } = moveApp();
  const vault = new ObsidianVault(app);
  const create = app.vault.createFolder;
  app.vault.createFolder = async (path) => { await create(path); throw new Error('Folder already exists.'); };
  assert.equal((await vault.moveNote('VT/Plan.md', 'N/Plan.md', noop)).type, 'moved');
  assert.ok(files.has('N/Plan.md'));
});

const refs = (extra = {}) => ({
  notes: { 'VT/A.md': 'see [[Plan]]\n', 'VT/B.md': 'and [p](Plan.md)\n', ...extra },
  cacheLinks: { 'VT/A.md': [{ link: 'Plan', original: '[[Plan]]' }], 'VT/B.md': [{ link: 'Plan.md', original: '[p](Plan.md)' }] },
});

test('moveNote links: none when no note links to it', async () => {
  const { app } = moveApp();
  assert.deepEqual((await new ObsidianVault(app).moveNote('VT/Plan.md', 'VT/R.md', noop)).links, { state: 'none' });
});

test('moveNote links: intact when every reference still opens it, counting the linking notes', async () => {
  const { app } = moveApp(refs());
  const out = await new ObsidianVault(app).moveNote('VT/Plan.md', 'Other/Plan.md', noop);
  assert.deepEqual(out.links, { state: 'intact', notes: 2 });
});

test('moveNote links: updated when references broke and their old text is gone', async () => {
  const t = moveApp(refs());
  t.stub.afterRename = () => { t.texts.set('VT/A.md', 'see [[Roadmap]]\n'); t.texts.set('VT/B.md', 'and [p](Roadmap.md)\n'); };
  const out = await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', noop);
  assert.deepEqual(out.links, { state: 'updated', notes: 2 });
});

test('moveNote links: kept when the old text is still there; unknown when notes disagree or one cannot be read', async () => {
  let t = moveApp(refs());
  assert.deepEqual((await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', noop)).links, { state: 'kept', notes: 2 });
  t = moveApp(refs());
  t.stub.afterRename = () => t.texts.set('VT/A.md', 'see [[Roadmap]]\n');
  assert.deepEqual((await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', noop)).links, { state: 'unknown' });
  t = moveApp(refs());
  t.stub.afterRename = () => t.stub.unreadable.add('VT/B.md');
  assert.deepEqual((await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', noop)).links, { state: 'unknown' });
});

test('moveNote links: at most 20 broken notes are read', async () => {
  const notes = {};
  const cacheLinks = {};
  for (let i = 0; i < 25; i++) { notes[`L/N${i}.md`] = '[[Plan]]\n'; cacheLinks[`L/N${i}.md`] = [{ link: 'Plan', original: '[[Plan]]' }]; }
  const t = moveApp({ notes, cacheLinks, folders: ['VT', 'L'] });
  const out = await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', noop);
  assert.deepEqual(out.links, { state: 'kept', notes: 25 });
  assert.equal(t.calls.filter((c) => c[0] === 'read' && c[1].startsWith('L/')).length, 20 + 0);
});

test('moveNote rewritten: links of a reviewed note and of the moved note, changed only in links', async () => {
  const t = moveApp({ notes: { 'VT/Plan.md': '[r](Other.md) text\n', 'VT/Other.md': 'o', 'VT/A.md': 'see [[Plan]] and more\n' } });
  t.stub.afterRename = () => { t.texts.set('VT/A.md', 'see [[Roadmap]] and more\n'); t.texts.set('VT/Roadmap.md', '[r](VT/Other.md) text\n'); };
  const asked = [];
  const out = await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', { onMoved: () => {}, reviewed: () => (asked.push(1), ['VT/A.md', 'VT/Gone.md']) });
  assert.equal(asked.length, 1);
  assert.deepEqual(out.rewritten, [
    { path: 'VT/Roadmap.md', changes: [{ from: '[r](Other.md)', to: '[r](VT/Other.md)' }] },
    { path: 'VT/A.md', changes: [{ from: '[[Plan]]', to: '[[Roadmap]]' }] },
  ]);
  assert.equal(out.unclear, 0);
});

test('moveNote rewritten: a note changed in another way, a link to another file, or an unreadable note is unclear, not rewritten', async () => {
  const t = moveApp({ notes: { 'VT/A.md': 'see [[Plan]]\n', 'VT/B.md': 'see [[Plan]]\n', 'VT/C.md': 'see [[Plan]]\n', 'VT/Z.md': 'z' } });
  t.stub.afterRename = () => {
    t.texts.set('VT/A.md', 'see [[Roadmap]]\nsync line\n');
    t.texts.set('VT/B.md', 'see [[Z]]\n');
    t.stub.unreadable.add('VT/C.md');
  };
  const out = await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', { onMoved: () => {}, reviewed: () => ['VT/A.md', 'VT/B.md', 'VT/C.md'] });
  assert.deepEqual(out.rewritten, []);
  assert.equal(out.unclear, 3);
});

test('moveNote rewritten: a reviewed note that cannot be read before the rename is unclear', async () => {
  const t = moveApp({ notes: { 'VT/A.md': 'see [[Plan]]\n' } });
  t.stub.unreadable.add('VT/A.md');
  const out = await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', { onMoved: () => {}, reviewed: () => ['VT/A.md'] });
  assert.equal(out.unclear, 1);
});

test('moveNote: an early return (the rename resolved before the note moved) waits for the event; with it the move counts, links unknown', async () => {
  const t = moveApp();
  let fire;
  t.stub.early = (move, listeners) => { fire = () => { move(); for (const l of [...listeners]) l.fn(t.files.get('VT/R.md'), 'VT/Plan.md'); }; setTimeout(fire, 20); };
  let moved = 0;
  const out = await new ObsidianVault(t.app, 500).moveNote('VT/Plan.md', 'VT/R.md', { onMoved: () => moved++, reviewed: () => [] });
  assert.equal(out.type, 'moved');
  assert.equal(moved, 1);
});

test('moveNote: an early return without a later event rejects after the wait, and the listener is gone', async () => {
  const t = moveApp();
  t.stub.early = () => {};
  await assert.rejects(new ObsidianVault(t.app, 30).moveNote('VT/Plan.md', 'VT/R.md', noop), /did not move/);
  assert.equal(t.files.has('VT/R.md'), false);
});

test('moveNote: a failure before the move rejects; one after it is returned as the outcome\'s error with the move counted', async () => {
  let t = moveApp();
  t.stub.renameError = new Error('Destination file already exists!');
  let moved = 0;
  await assert.rejects(new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/R.md', { onMoved: () => moved++, reviewed: () => [] }), /already exists/);
  assert.equal(moved, 0);
  t = moveApp();
  const error = Object.assign(new Error('links failed'), { after: true });
  t.stub.renameError = error;
  const out = await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/R.md', { onMoved: () => moved++, reviewed: () => [] });
  assert.deepEqual([out.type, out.error === error, out.links], ['moved', true, { state: 'unknown' }]);
  assert.equal(moved, 1);
});

test('moveNote: the port\'s moves run one after another, and a failing one does not stop the next', async () => {
  const t = moveApp({ notes: { 'VT/B.md': 'b' } });
  const order = [];
  let release;
  t.stub.hold = new Promise((resolve) => { release = resolve; });
  const vault = new ObsidianVault(t.app);
  const first = vault.moveNote('VT/Plan.md', 'VT/P2.md', { onMoved: () => order.push('first moved'), reviewed: () => [] });
  const second = vault.moveNote('VT/B.md', 'VT/B2.md', { onMoved: () => order.push('second moved'), reviewed: () => [] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(order, ['first moved']);
  t.stub.hold = null;
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['first moved', 'second moved']);
});

test('moveNote rewritten: a changed link that opened no file is someone\'s edit, not Obsidian\'s (vault-move-note 6.1)', async () => {
  const t = moveApp({ notes: { 'VT/A.md': 'see [[Plan]] and [[Nowhere]]\n' } });
  t.stub.afterRename = () => t.texts.set('VT/A.md', 'see [[Roadmap]] and [[Nothing]]\n');
  const out = await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', { onMoved: () => {}, reviewed: () => ['VT/A.md'] });
  assert.deepEqual([out.rewritten, out.unclear], [[], 1]);
});

test('moveNote links: unknown when the cache cannot name a linking note\'s references (vault-move-note 6.4)', async () => {
  const t = moveApp(refs());
  t.app.metadataCache.getFileCache = () => null;
  assert.deepEqual((await new ObsidianVault(t.app).moveNote('VT/Plan.md', 'VT/Roadmap.md', noop)).links, { state: 'unknown' });
});
