// NoteActions (chat-view-split, design.md Q1), without the chat view.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { FakeElement } = require('./helpers/fake-dom.cjs');
const { fakeEditor } = require('./helpers/fake-editor.cjs');

const notices = [];
class Notice { constructor(message) { notices.push(message); } }
class MarkdownView {}
const { NoteNameIndex } = loadSource('core/notes/note-identity.ts');
const platform = { isWin: false };
const { NoteActions } = loadSource('ui/chat/note-actions.ts', {
  obsidian: {
    Notice,
    MarkdownView,
    Keymap: { isModEvent: (event) => (event.metaKey ? 'tab' : false) },
    getLinkpath: (linktext) => linktext.split('#')[0],
    Platform: platform,
  },
});

function setup(files = [], { inScope = () => true, basePath } = {}) {
  const { logger, entries } = recordingLogger();
  const opened = [];
  const triggered = [];
  const app = {
    metadataCache: { getFirstLinkpathDest: (linkpath) => (files.includes(`${linkpath}.md`) ? { path: `${linkpath}.md` } : null) },
    vault: { adapter: basePath ? { getBasePath: () => basePath } : {}, getFileByPath: (path) => (files.includes(path) ? { path } : null) },
    workspace: {
      openLinkText: async (...args) => { opened.push(args); },
      trigger: (...args) => triggered.push(args),
      getActiveViewOfType: () => null,
      getMostRecentLeaf: () => null,
      getLeavesOfType: () => [],
      rootSplit: {},
    },
  };
  const parent = {};
  const noteNames = new NoteNameIndex(() => files.filter((f) => /\.md$/i.test(f)), logger.forSource('chat-session'));
  const notes = new NoteActions({ log: (source) => logger.forSource(source), noteNames: () => noteNames, noteInScope: inScope }, { app: () => app, hoverParent: parent, hoverSource: 'kinetic-chat' });
  return { notes, app, opened, triggered, entries, parent };
}

const link = (attrs) => new FakeElement('p').createEl('a', { cls: 'internal-link', text: 'x', attr: attrs });
const click = (target, extra = {}) => ({ target, button: 0, preventDefault() {}, ...extra });

test('note actions: a tool path that is gone shows the notice, logs at debug and opens nothing', () => {
  notices.length = 0;
  const { notes, opened, entries } = setup([]);
  notes.open(click(link({ 'data-href': 'Gone.md', 'data-tool-path': '' })));
  assert.deepEqual(notices, ['File not found: Gone.md']);
  assert.deepEqual(opened, []);
  const line = entries.find((e) => e.text.startsWith('Tool path not found'));
  assert.deepEqual([line.level, line.source], ['debug', 'chat-session']);
});

test('note actions: Cmd-click opens a new tab, a plain click the same tab', () => {
  const { notes, opened } = setup(['Plan.md']);
  const el = link({ 'data-href': 'Plan' });
  notes.open(click(el));
  notes.open(click(el, { metaKey: true }));
  assert.deepEqual(opened, [['Plan', '', false], ['Plan', '', 'tab']]);
});

test('note actions: a tool path that exists opens as its vault path', () => {
  const { notes, opened } = setup(['Projects/Plan.md']);
  notes.open(click(link({ 'data-href': 'Projects/Plan.md', 'data-tool-path': '' })));
  assert.deepEqual(opened, [['Projects/Plan.md', '', false]]);
});

test('note actions: a click outside a link does nothing and is not prevented', () => {
  const { notes, opened } = setup();
  let prevented = 0;
  notes.open(click(new FakeElement('div'), { preventDefault() { prevented++; } }));
  assert.equal(prevented, 0);
  assert.deepEqual(opened, []);
});

test('note actions: a hover triggers the page preview with the view as hover parent and the view type as source', () => {
  const { notes, triggered, parent } = setup();
  const el = link({ 'data-href': 'Plan#Agenda' });
  const event = click(el);
  notes.preview(event);
  assert.equal(triggered.length, 1);
  const [name, info] = triggered[0];
  assert.equal(name, 'hover-link');
  assert.deepEqual([info.event, info.source, info.hoverParent, info.targetEl, info.linktext, info.sourcePath], [event, 'kinetic-chat', parent, el, 'Plan#Agenda', '']);
});

test('note actions: Insert without a note shows its notice', () => {
  notices.length = 0;
  const { notes } = setup();
  notes.insert('text');
  assert.deepEqual(notices, ['No document open. Please open a markdown file.']);
});

test('note actions: Insert writes at the cursor of the active note', () => {
  notices.length = 0;
  const { notes, app } = setup();
  const written = [];
  const view = Object.assign(new MarkdownView(), { editor: { getValue: () => '', getCursor: () => ({ line: 2, ch: 1 }), posToOffset: () => 0, replaceRange: (text, at) => written.push([text, at]) } });
  app.workspace.getActiveViewOfType = () => view;
  notes.insert('hello');
  assert.deepEqual(written, [['\nhello\n', { line: 2, ch: 1 }]]);
  assert.deepEqual(notices, ['Content inserted into document']);
});

test('note actions: the resolver finds a link text through the metadata cache and a tool path through the vault files', () => {
  const { notes } = setup(['Plan.md', 'Projects/A.md']);
  const resolver = notes.resolver();
  assert.equal(resolver.resolveNote('Plan#Heading'), 'Plan.md');
  assert.equal(resolver.resolveNote('Missing'), null);
  assert.equal(resolver.vaultPathOf('Projects/A.md'), 'Projects/A.md');
  assert.equal(resolver.vaultPathOf('Nope.md'), null);
});

// ── Links of the plugin's own (data-note-path; note-link-display, Decision 5) ─

const noteLink = (path, hrefText = path.replace(/\.md$/, '')) => link({ 'data-href': hrefText, 'data-note-path': path });

test('note-path link: an existing note opens by its vault path; Cmd/Ctrl opens a new tab', () => {
  const { notes, opened } = setup(['Projects/Plan.md']);
  const el = noteLink('Projects/Plan.md');
  notes.open(click(el));
  notes.open(click(el, { metaKey: true }));
  assert.deepEqual(opened, [['Projects/Plan.md', '', false], ['Projects/Plan.md', '', 'tab']]);
});

test('note-path link: a #Heading of data-href is kept: the note opens at its heading (note-link-input-pills 4.2)', () => {
  const { notes, opened } = setup(['Projects/Alpha/Plan.md']);
  notes.open(click(noteLink('Projects/Alpha/Plan.md', 'Projects/Alpha/Plan#Goals')));
  assert.deepEqual(opened, [['Projects/Alpha/Plan.md#Goals', '', false]]);
});

test('note-path link: a missing note never reaches openLinkText; the notice names its label; the debug line is the same', () => {
  notices.length = 0;
  const { notes, opened, entries } = setup(['A/Twin.md', 'B/Twin.md']);
  notes.open(click(noteLink('B/Gone.md')));
  notes.open(click(noteLink('A/Twin.md.bak')));
  assert.deepEqual(opened, []);
  assert.deepEqual(notices, ['Note not found: Gone', 'Note not found: Twin.md.bak']);
  assert.equal(entries.filter((e) => e.text.startsWith('Tool path not found')).length, 2);
});

test('note-path link: drawn unresolved, then the note appears: the click opens it (checked at click time)', () => {
  notices.length = 0;
  const files = [];
  const { notes, opened } = setup(files);
  const el = noteLink('NLD/New.md');
  el.addClass('is-unresolved');
  notes.open(click(el));
  assert.deepEqual(opened, []);
  files.push('NLD/New.md');
  notes.open(click(el));
  assert.deepEqual(opened, [['NLD/New.md', '', false]]);
});

test('note-path link: a note whose name has dots opens by its vault path, or says "Note not found: 2026.12.04"', () => {
  notices.length = 0;
  const files = ['Journal/2026.12.04.md'];
  const { notes, opened } = setup(files);
  notes.open(click(noteLink('Journal/2026.12.04.md')));
  assert.deepEqual(opened, [['Journal/2026.12.04.md', '', false]]);
  files.length = 0;
  notes.open(click(noteLink('Journal/2026.12.04.md')));
  assert.equal(opened.length, 1);
  assert.deepEqual(notices, ['Note not found: 2026.12.04']);
});

test('note-path link: the hover preview still gets the canonical link', () => {
  const { notes, triggered } = setup(['Projects/Plan.md']);
  notes.preview(click(noteLink('Projects/Plan.md')));
  assert.equal(triggered[0][1].linktext, 'Projects/Plan');
});

test('the resolver: noteInScope asks the host; no vault tools service gives null', () => {
  assert.equal(setup(['Plan.md'], { inScope: (p) => p === 'Plan.md' }).notes.resolver().noteInScope('Plan.md'), true);
  assert.equal(setup(['Plan.md'], { inScope: () => false }).notes.resolver().noteInScope('Plan.md'), false);
  assert.equal(setup(['Plan.md'], { inScope: () => null }).notes.resolver().noteInScope('Plan.md'), null);
});

test('the resolver: noteIdentity and noteExists follow the vault\'s note names', () => {
  const { notes } = setup(['A/Twin.md', 'B/Twin.md', 'Plan.md']);
  const resolver = notes.resolver();
  assert.deepEqual(resolver.noteIdentity('A/Twin.md'), { link: 'A/Twin', label: 'A/Twin' });
  assert.deepEqual(resolver.noteIdentity('Plan.md', '#Goals'), { link: 'Plan#Goals', label: 'Plan > Goals' });
  assert.equal(resolver.noteExists('Plan.md'), true);
  assert.equal(resolver.noteExists('Nope.md'), false);
});

test('"File not found: <path>" stays for a removed non-note file; "Note not found: <label>" is for a removed note (note-link-display 5.3)', () => {
  notices.length = 0;
  const { notes, opened, entries } = setup([]);
  notes.open(click(link({ 'data-href': 'assets/photo.png', 'data-tool-path': '' })));
  notes.open(click(link({ 'data-href': 'Journal/today', 'data-note-path': 'Journal/today.md' })));
  assert.deepEqual(notices, ['File not found: assets/photo.png', 'Note not found: today']);
  assert.deepEqual(opened, []);
  assert.equal(entries.filter((e) => e.level === 'debug' && e.text.startsWith('Tool path not found')).length, 2, 'the debug line is the same for both');
});

test('the resolver: missingNote gives the .md vault path and the scope; null for a non-note, outside the vault, or without the service', () => {
  const { notes } = setup(['Plan.md'], { inScope: (path) => !path.startsWith('.trash/') });
  const resolver = notes.resolver();
  assert.deepEqual(resolver.missingNote('Ideas/New.md'), { path: 'Ideas/New.md', inScope: true });
  assert.deepEqual(resolver.missingNote('Ideas/New'), { path: 'Ideas/New.md', inScope: true });
  assert.deepEqual(resolver.missingNote('Journal/2026.12.04.md'), { path: 'Journal/2026.12.04.md', inScope: true });
  assert.deepEqual(resolver.missingNote('.trash/Old.md'), { path: '.trash/Old.md', inScope: false });
  assert.equal(resolver.missingNote('assets/photo.png'), null);
  assert.equal(resolver.missingNote('/Elsewhere/New.md'), null, 'absolute without a base path');
  assert.equal(resolver.missingNote('../Out.md'), null);
  assert.equal(setup([], { inScope: () => null }).notes.resolver().missingNote('Ideas/New.md'), null, 'no vault tools service');
});

test('note actions: a click on the unresolved link of a missing note says "Note not found: <label>" and creates nothing', () => {
  notices.length = 0;
  const { notes, opened } = setup([]);
  notes.open(click(link({ 'data-href': 'Ideas/New', 'data-note-path': 'Ideas/New.md' })));
  assert.deepEqual(notices, ['Note not found: New']);
  assert.deepEqual(opened, []);
});

// ── notePathOf (note-link-replies, Decision 2) ────────────────────────────────

test('the resolver: notePathOf gives the exact note, with or without .md', () => {
  const { notes } = setup(['Projects/Plan.md', 'Root.md']);
  const resolver = notes.resolver();
  assert.deepEqual(resolver.notePathOf('Projects/Plan.md'), { path: 'Projects/Plan.md', exists: true });
  assert.deepEqual(resolver.notePathOf('Projects/Plan'), { path: 'Projects/Plan.md', exists: true });
  assert.deepEqual(resolver.notePathOf('Root.md'), { path: 'Root.md', exists: true });
});

test('the resolver: notePathOf in another case finds the one note; two notes that differ by case give null', () => {
  const one = setup(['Projects/Plan.md']).notes.resolver();
  assert.deepEqual(one.notePathOf('projects/plan.md'), { path: 'Projects/Plan.md', exists: true });
  assert.deepEqual(one.notePathOf('PROJECTS/PLAN'), { path: 'Projects/Plan.md', exists: true });
  const two = setup(['Notes/plan.md', 'notes/Plan.md']).notes.resolver();
  assert.equal(two.notePathOf('NOTES/PLAN.md'), null);
  assert.deepEqual(two.notePathOf('Notes/plan.md'), { path: 'Notes/plan.md', exists: true }, 'the exact note still wins');
});

test('the resolver: notePathOf for a missing note gives its .md path with exists false; null outside the vault or for a non-note', () => {
  const resolver = setup(['Plan.md']).notes.resolver();
  assert.deepEqual(resolver.notePathOf('Ideas/New.md'), { path: 'Ideas/New.md', exists: false });
  assert.deepEqual(resolver.notePathOf('README.md'), { path: 'README.md', exists: false });
  assert.equal(resolver.notePathOf('assets/photo.png'), null);
  assert.equal(resolver.notePathOf('Plan.md.bak'), null);
  assert.equal(resolver.notePathOf('../Out.md'), null);
  assert.equal(resolver.notePathOf('/etc/hosts.md'), null, 'absolute without a base path');
});

test('the resolver: notePathOf with a POSIX and a Windows vault folder', () => {
  const posix = setup(['Projects/Plan.md'], { basePath: '/Users/me/Vault' }).notes.resolver();
  assert.deepEqual(posix.notePathOf('/Users/me/Vault/Projects/Plan.md'), { path: 'Projects/Plan.md', exists: true });
  assert.deepEqual(posix.notePathOf('/Users/me/Vault/Projects/New.md'), { path: 'Projects/New.md', exists: false });
  assert.equal(posix.notePathOf('/Users/me/Other/Projects/Plan.md'), null);
  assert.equal(posix.notePathOf('/users/me/vault/Projects/Plan.md'), null, 'POSIX compares exactly');
  platform.isWin = true;
  try {
    const win = setup(['Projects/Plan.md'], { basePath: 'C:\\Users\\me\\Vault' }).notes.resolver();
    assert.deepEqual(win.notePathOf('c:\\users\\me\\vault\\Projects\\Plan.md'), { path: 'Projects/Plan.md', exists: true });
    assert.equal(win.notePathOf('D:\\Other\\Plan.md'), null);
  } finally {
    platform.isWin = false;
  }
});

test('note actions: a click on a missing note\'s link made for reasoning text creates it like a reply\'s link; an existing one opens (note-link-create 1.2, Decision 7)', () => {
  const { createEl, createSpan } = require('./helpers/fake-dom.cjs');
  const { fakeNotes } = require('./helpers/fake-notes.cjs');
  globalThis.createEl = createEl;
  globalThis.createSpan = createSpan;
  const { appendPlainWithNoteLinks } = loadSource('ui/chat/note-links.ts');
  notices.length = 0;
  const { notes, opened } = setup(['Plan.md']);
  const el = new FakeElement('div');
  appendPlainWithNoteLinks(el, 'Write `Ideas/New.md` and Plan.md', { notes: fakeNotes(['Plan.md']), log: { warn() {}, error() {}, info() {}, debug() {} } }, 'r1');
  const [missing, existing] = el.querySelectorAll('a.internal-link');
  notes.open(click(missing));
  assert.deepEqual(notices, []);
  assert.deepEqual(opened, [['Ideas/New', '', false]], 'the link target without .md, from no note');
  notes.open(click(existing));
  assert.deepEqual(opened.map((o) => o[0]), ['Ideas/New', 'Plan.md']);
});

test('note actions: a missing note with the create mark opens through openLinkText with Cmd/Ctrl in a new tab, and logs "Note link opened"', () => {
  notices.length = 0;
  const { notes, opened, entries } = setup([]);
  const el = link({ 'data-href': 'Ideas/New', 'data-note-path': 'Ideas/New.md', 'data-note-create': '' });
  notes.open(click(el, { metaKey: true }));
  assert.deepEqual(opened, [['Ideas/New', '', 'tab']]);
  assert.deepEqual(notices, []);
  const line = entries.find((e) => e.text.startsWith('Note link opened'));
  assert.equal(line.level, 'debug');
});

test('note actions: the mark never makes an existing note open differently, and without it the notice stays', () => {
  notices.length = 0;
  const { notes, opened } = setup(['Ideas/New.md']);
  notes.open(click(link({ 'data-href': 'Ideas/New', 'data-note-path': 'Ideas/New.md', 'data-note-create': '' })));
  assert.deepEqual(opened, [['Ideas/New.md', '', false]]);
  const gone = setup([]);
  gone.notes.open(click(link({ 'data-href': 'Ideas/New', 'data-note-path': 'Ideas/New.md' })));
  assert.deepEqual(gone.opened, []);
  assert.deepEqual(notices, ['Note not found: New']);
});

// Insert and remote content (agent-note-remote-images, design.md D11).
const IMG = '![Sales](https://cdn.example.com/sales.png)';
const withEditor = (editor) => {
  const ctx = setup();
  ctx.app.workspace.getActiveViewOfType = () => Object.assign(new MarkdownView(), { editor });
  return ctx;
};

test('note actions: Insert writes a remote image as a link, leaves the user\'s own image, in one replaceRange, and the notice names it', () => {
  notices.length = 0;
  const mine = '![Trip](https://photos.example.com/1.jpg)\n';
  const editor = fakeEditor(mine + 'End', mine.length);
  const { notes, entries } = withEditor(editor);
  notes.insert(IMG);
  assert.equal(editor.edits.length, 1);
  assert.equal(editor.text, mine + '\n[Sales (cdn.example.com)](https://cdn.example.com/sales.png)\nEnd');
  assert.deepEqual(notices, ['Content inserted into document Changed so that the note loads nothing from the web: 1 image was written as a link.']);
  assert.ok(!entries.some((e) => e.text.includes('example.com')));
});

test('note actions: Insert changes the user\'s reference outside the inserted text, still in one replaceRange (attack 59)', () => {
  notices.length = 0;
  const before = '![Trip][trip]\n\nEnd';
  const editor = fakeEditor(before, before.length);
  const { notes } = withEditor(editor);
  notes.insert('[trip]: https://photos.example.com/1.jpg');
  assert.equal(editor.edits.length, 1);
  assert.ok(!/!\[Trip\]\[trip\]/.test(editor.text), editor.text);
});

test('note actions: Insert whose check throws inserts nothing, shows the notice and logs one warn line without the text', () => {
  notices.length = 0;
  const real = loadSource('core/vault-tools/remote-content.ts');
  const { NoteActions: Broken } = loadSource('ui/chat/note-actions.ts', {
    obsidian: { Notice, MarkdownView, Keymap: {}, getLinkpath: (x) => x, Platform: platform },
    './remote-content': { ...real, safeInsertion: () => { throw new Error('secret https://cdn.example.com'); } },
  });
  const { logger, entries } = recordingLogger();
  const editor = fakeEditor('Note', 4);
  const view = Object.assign(new MarkdownView(), { editor });
  const app = { workspace: { getActiveViewOfType: () => view } };
  const notes = new Broken({ log: (source) => logger.forSource(source), noteNames: () => null, noteInScope: () => true }, { app: () => app, hoverParent: {}, hoverSource: 'x' });
  notes.insert(IMG);
  assert.equal(editor.edits.length, 0);
  assert.deepEqual(notices, ['Nothing was inserted: the text holds content that would load from the web and could not be made safe.']);
  const warns = entries.filter((e) => e.level === 'warn');
  assert.equal(warns.length, 1);
  assert.equal(warns[0].source, 'chat-controls');
  assert.ok(!entries.some((e) => /example\.com|secret/.test(e.text)));
});
