// ChatContext (chat-view-split, design.md Q1), without the chat view.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { activeNoteStub, noteSnapshot } = require('./helpers/active-note-stub.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { fakeChatInput } = require('./helpers/fake-chat-input.cjs');

const { ChatContext } = loadSource('ui/chat/chat-context.ts');

function setup({ autoIncludeContext = true, note = null, canReadNote = () => true } = {}) {
  const activeNote = activeNoteStub(note);
  const data = { autoIncludeContext };
  const recording = recordingLogger();
  const { logger } = recording;
  const scope = new Set();
  const input = fakeChatInput();
  const chipRow = { renders: [], render(state) { this.renders.push(state); }, get last() { return this.renders.at(-1); } };
  const context = new ChatContext(
    { activeNote: () => activeNote, canReadNote, models: () => [{ id: 'auto', name: 'Auto', maxPromptTokens: 128_000 }], onVaultToolsChange: (listener) => { scope.add(listener); return () => scope.delete(listener); }, log: (source) => logger.forSource(source) },
    { data: () => data, currentModel: () => 'auto', chipRow: () => chipRow, input: () => input },
  );
  return { context, activeNote, data, chipRow, input, scope, recording };
}

test('chat context: with "autoIncludeContext" off a newly active note starts removed, and its restore chip shows', () => {
  const { context, chipRow, activeNote } = setup({ autoIncludeContext: false, note: noteSnapshot() });
  context.refresh();
  assert.equal(context.removedPath, 'Plan.md');
  assert.deepEqual(chipRow.last.items, []);
  assert.deepEqual(chipRow.last.removedActive, { path: 'Plan.md', name: 'Plan' });
  activeNote.note = noteSnapshot({ path: 'Other.md', name: 'Other' });
  context.refresh();
  assert.equal(context.removedPath, 'Other.md', 'every newly active note starts removed');
});

test('chat context: × removes the chip while the note stays active, and another note brings it back', () => {
  const { context, chipRow, activeNote } = setup({ note: noteSnapshot() });
  context.refresh();
  assert.equal(chipRow.last.items.length, 1);
  context.removeActive();
  assert.equal(chipRow.last.items.length, 0);
  assert.deepEqual(chipRow.last.removedActive, { path: 'Plan.md', name: 'Plan' });
  context.refresh();
  assert.deepEqual(chipRow.last.removedActive, { path: 'Plan.md', name: 'Plan' }, 'the removal lasts');
  activeNote.note = noteSnapshot({ path: 'Other.md', name: 'Other' });
  context.refresh();
  assert.equal(chipRow.last.items.length, 1);
  assert.equal(chipRow.last.removedActive, null);
  context.removeActive();
  context.restoreActive();
  assert.equal(chipRow.last.items.length, 1);
});

test('chat context: prepare reports the removal through trackActiveNote', () => {
  const { context, activeNote } = setup({ autoIncludeContext: false, note: noteSnapshot() });
  // Nothing refreshed yet: prepare sees the note, tracks it (removed, as the option is off) and leaves it out.
  const prepared = context.prepare(null, 'auto');
  const built = prepared.build('hi', { id: 's1', sent: { has: () => false, wasSent: () => false, forgetSession() {}, record() {} } });
  assert.equal(context.lastActivePath, 'Plan.md');
  assert.equal(context.removedPath, 'Plan.md');
  assert.deepEqual(built.labels, []);
  assert.equal(activeNote.note.path, 'Plan.md');
});

test('chat context: pin sets the selection, redraws and focuses the input', () => {
  const { context, chipRow, input } = setup();
  const selection = { text: 'picked', sourceFile: 'Plan', path: 'Plan.md', fromLine: 1, toLine: 2 };
  context.pin(selection);
  assert.equal(context.selection, selection);
  assert.equal(input.focused, 1);
  assert.equal(chipRow.last.items.length, 1);
  assert.equal(chipRow.last.items[0].origin, 'pinned');
});

test('chat context: takeSelection returns the selection and clears the chip; restoreSelection brings it back only without one', () => {
  const { context, chipRow } = setup();
  const first = { text: 'one', sourceFile: 'A', path: 'A.md', fromLine: 1, toLine: 1 };
  const second = { text: 'two', sourceFile: 'B', path: 'B.md', fromLine: 1, toLine: 1 };
  context.selection = first;
  assert.equal(context.takeSelection(), first);
  assert.equal(context.selection, null);
  assert.equal(chipRow.last.items.length, 0);
  context.restoreSelection(first);
  assert.equal(context.selection, first);
  context.restoreSelection(second);
  assert.equal(context.selection, first, 'the input keeps its own selection');
});

test('chat context: start listens to the active note and to the folder scope, stop ends both', () => {
  const { context, chipRow, activeNote, scope } = setup({ note: noteSnapshot() });
  context.start();
  assert.equal(activeNote.listeners, 1);
  assert.equal(scope.size, 1);
  const drawn = chipRow.renders.length;
  assert.ok(drawn >= 1, 'start draws the chips');
  activeNote.fire();
  assert.equal(chipRow.renders.length, drawn + 1);
  context.stop();
  assert.equal(activeNote.listeners, 0);
  assert.equal(scope.size, 0);
  context.stop();
});

test('chat context: without a chip row refresh does nothing, and without an input pin sets nothing', () => {
  const context = new ChatContext(
    { activeNote: () => { throw new Error('not read'); }, canReadNote: () => true, models: () => [], onVaultToolsChange: () => () => {}, log: () => ({}) },
    { data: () => ({ autoIncludeContext: true }), currentModel: () => undefined, chipRow: () => null, input: () => null },
  );
  context.refresh();
  context.pin({ text: 'x', sourceFile: 'A', path: 'A.md', fromLine: 1, toLine: 1 });
  assert.equal(context.selection, null);
});

test('chat context: the prompt of a send names the note by its full-folder link (note-link-guidance)', () => {
  const { context } = setup({ note: noteSnapshot() });
  const { SentNotes } = loadSource('core/vault-context/sent-notes.ts');
  const built = context.prepare(null, 'auto').build('hi', { id: 's1', sent: new SentNotes() });
  assert.ok(built.text.includes('[Note 1] [[Plan]]'), built.text);
});

test('chat context: a redraw logs where the selection was read from, once per change, without names or text', () => {
  const readFrom = { via: 'pane', mode: 'preview', panes: 2 };
  const { context, activeNote, recording } = setup({ note: noteSnapshot({ readFrom }) });
  context.refresh();
  context.refresh();
  activeNote.note = noteSnapshot({ readFrom, selection: { text: 'secret words', fromLine: 1, toLine: 1 } });
  context.refresh();
  const lines = recording.entries.filter((e) => e.text.startsWith('Context chips redrawn'));
  assert.equal(lines.length, 2);
  assert.equal(lines[1].level, 'debug');
  assert.equal(lines[1].source, 'vault-context');
  assert.match(lines[1].text, /selectionChars.*12/);
  assert.match(lines[1].text, /preview/);
  assert.doesNotMatch(lines.map((e) => e.text).join(), /Plan|secret/);
});

test('baseline: with the real VaultTools.canRead the active note outside "Allowed folders" is shown as unreadable, not as a readable chip (instruction-notes 1.1)', () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const tools = new VaultTools({ port: fakeVault({ notes: { 'Projects/Plan.md': '', 'Journal/Day.md': '' } }), log: recordingLogger().logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: false, vaultToolsFolders: ['Projects'] }) });
  const { noteSnapshot: snap } = require('./helpers/active-note-stub.cjs');
  const run = (path) => {
    const { context, chipRow } = setup({ note: snap({ path, name: path.split('/').pop().replace('.md', '') }), canReadNote: (p) => tools.canReadNote(p) });
    context.refresh();
    return chipRow.last.items.map((item) => item.readable);
  };
  assert.deepEqual(run('Projects/Plan.md'), [true]);
  assert.deepEqual(run('Journal/Day.md'), [false]);
});

test('instruction-notes 2.3: with the real VaultTools.canRead an active note in the Kinetic folder is not readable by the agent: a small one goes inline, a large one is left out, and a note outside the folder is a reference', () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { noteSnapshot: snap } = require('./helpers/active-note-stub.cjs');
  const tools = new VaultTools({
    port: fakeVault({ notes: { 'Kinetic/instructions/House rules.md': '', 'Projects/Big.md': '' } }),
    log: recordingLogger().logger.forSource('vault-tools'),
    settings: () => ({ vaultWriteToolsEnabled: false, vaultToolsFolders: [] }),
  });
  const run = (path, text) => {
    const { context, chipRow } = setup({ note: snap({ path, name: path.split('/').pop().replace('.md', ''), text }), canReadNote: (p) => tools.canReadNote(p) });
    context.refresh();
    return chipRow.last.items.map((item) => [item.delivery, item.readable]);
  };
  assert.deepEqual(run('Kinetic/instructions/House rules.md', 'small'), [['inline', false]]);
  assert.deepEqual(run('Kinetic/instructions/House rules.md', 'x'.repeat(100_000)), [['left-out', false]]);
  assert.deepEqual(run('Projects/Big.md', 'x'.repeat(100_000)), [['reference', true]]);
});
