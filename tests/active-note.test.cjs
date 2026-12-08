// The Obsidian active-note adapter: which editor it reads and when it tells its listeners.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

class MarkdownView {
  constructor(path, selected = '', mode = 'source') {
    this.file = { path, basename: path.replace(/\.md$/, ''), extension: 'md' };
    this.editor = {
      selected,
      getValue: () => 'one\ntwo',
      getSelection() { return this.selected; },
      getCursor: (side) => (side === 'from' ? { line: 0, ch: 0 } : { line: 1, ch: 3 }),
    };
    this.mode = mode;
  }
  getMode() { return this.mode; }
}

const { ObsidianActiveNote } = loadSource('adapters/obsidian/active-note.ts', {
  obsidian: { MarkdownView },
  '@codemirror/view': { EditorView: { updateListener: { of: (listener) => ({ listener }) } } },
});

function setup(views, { activeEditor = null, recent = null } = {}) {
  const handlers = {};
  const registered = { extensions: [] };
  const workspace = {
    activeEditor,
    recent,
    getActiveFile: () => views[0]?.file ?? null,
    getLeavesOfType: () => views.map((view) => ({ view })),
    getMostRecentLeaf() { return this.recent ? { view: this.recent } : null; },
    on: (name, callback) => { (handlers[name] ??= []).push(callback); return { name, callback }; },
    offref: ({ name, callback }) => { handlers[name] = handlers[name].filter((h) => h !== callback); },
  };
  const adapter = new ObsidianActiveNote({ workspace });
  adapter.register({ registerEditorExtension: (extension) => registered.extensions.push(extension), registerEvent: () => {} });
  const use = (view) => { for (const handler of handlers['active-leaf-change'] ?? []) handler({ view }); };
  return { adapter, workspace, registered, use };
}

test('active note: with the note in two panes and the chat focused, the pane used last is read', () => {
  const first = new MarkdownView('Plan.md');
  const second = new MarkdownView('Plan.md', 'picked');
  const { adapter, use } = setup([first, second]);
  use(first);
  use(second);
  use({}); // the chat view gets the focus
  assert.equal(adapter.current().selection.text, 'picked');
  use(first);
  assert.equal(adapter.current().selection, null);
});

test('active note: before any leaf change the most recent leaf decides, else the first pane', () => {
  const first = new MarkdownView('Plan.md');
  const second = new MarkdownView('Plan.md', 'picked');
  assert.equal(setup([first, second], { recent: second }).adapter.current().selection.text, 'picked');
  assert.equal(setup([first, second]).adapter.current().selection, null);
});

test('active note: a pane that now shows another note is not read', () => {
  const first = new MarkdownView('Plan.md');
  const second = new MarkdownView('Plan.md', 'picked');
  const { adapter, use } = setup([first, second]);
  use(second);
  second.file = { path: 'Other.md', basename: 'Other', extension: 'md' };
  assert.equal(adapter.current().selection, null);
});

test('active note: a selection change in any Markdown editor tells the listeners, until they stop', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  const { adapter, registered } = setup([new MarkdownView('Plan.md')]);
  assert.equal(registered.extensions.length, 1);
  const { listener } = registered.extensions[0];
  let told = 0;
  const stop = adapter.onChange(() => { told += 1; });
  listener({ selectionSet: false });
  t.mock.timers.tick(200);
  assert.equal(told, 0);
  listener({ selectionSet: true });
  listener({ selectionSet: true });
  t.mock.timers.tick(200);
  assert.equal(told, 1, 'a burst is told once');
  stop();
  listener({ selectionSet: true });
  t.mock.timers.tick(200);
  assert.equal(told, 1);
});

test('active note: the snapshot says where it was read from, for the log', () => {
  const view = new MarkdownView('Plan.md', '', 'preview');
  assert.deepEqual(setup([view, new MarkdownView('Plan.md')]).adapter.current().readFrom, { via: 'pane', mode: 'preview', panes: 2 });
  assert.deepEqual(setup([view], { activeEditor: view }).adapter.current().readFrom, { via: 'active-editor', mode: 'preview', panes: 1 });
});
