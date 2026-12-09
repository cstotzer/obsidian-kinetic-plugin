// The `/` menu and the one input completion (chat-commands, slash-menu design.md
// Decisions 2 and 6) on the real @codemirror libraries, with the completion
// state replaced where a test needs an open list.
const test = require('node:test');
const assert = require('node:assert/strict');
const autocomplete = require('@codemirror/autocomplete');
const { EditorState } = require('@codemirror/state');
const { CompletionContext } = autocomplete;
const view = require('@codemirror/view');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { CommandRegistry } = loadSource('core/commands/registry.ts');
const { pluginCommandSource } = loadSource('core/commands/plugin-commands.ts');
const { noteLinkSource } = loadSource('ui/chat/note-link-completion.ts');

const live = { selected: null };
const mocked = { ...autocomplete, selectedCompletion: () => live.selected };
const accepted = [];
mocked.acceptCompletion = () => { accepted.push(1); return live.acceptResult ?? true; };
const withMock = { '@codemirror/autocomplete': mocked };
const menu = loadSource('ui/chat/command-menu.ts');
const input = loadSource('ui/chat/input-completion.ts', { ...withMock, './command-menu': menu });
const realInput = loadSource('ui/chat/input-completion.ts');

function setup({ extra = [], state = { busy: false, hasConversation: true } } = {}) {
  const rec = recordingLogger();
  const registry = new CommandRegistry(rec.logger.forSource('chat-commands'));
  registry.register(pluginCommandSource({ newConversation() {}, openHistory() {}, renameTo() {}, openRename() {}, selectAgent: () => true, openAgentMenu() {}, agentChoices: () => [{ name: 'chat', displayName: 'Chat' }, { name: 'researcher', displayName: 'Researcher' }, { name: 'reviewer', displayName: 'Reviewer' }] }, () => registry));
  for (const source of extra) registry.register(source);
  let submitted = 0;
  const deps = { registry, state: () => state, submit: () => { submitted++; } };
  return { deps, source: menu.commandSource(deps), rec, submitted: () => submitted };
}

function at(marked) {
  const caret = marked.indexOf('^^');
  const doc = marked.replace('^^', '');
  const t = { state: EditorState.create({ doc, selection: { anchor: caret } }), composing: false };
  t.dispatch = (spec) => { t.state = spec.state ?? t.state.update(spec).state; };
  return t;
}
const run = (source, t) => source(new CompletionContext(t.state, t.state.selection.main.head, false));
const labels = (result) => result.options.map((o) => o.label);
const docOf = (t) => t.state.doc.toString();

test('menu: "/" in an empty input lists the five built-ins', () => {
  const { source } = setup();
  const result = run(source, at('/^^'));
  assert.deepEqual(labels(result).sort(), ['/agent', '/help', '/history', '/new', '/rename']);
  assert.equal(result.filter, false);
  assert.equal(result.from, 0);
});

test('menu: "/re" lists rename first; blank lines before the slash still open it', () => {
  const { source } = setup();
  assert.equal(labels(run(source, at('/re^^')))[0], '/rename');
  assert.ok(run(source, at('\n\n/^^')));
});

test('menu: no result for text, a path, a space after the name or the caret outside the word', () => {
  const { source } = setup();
  for (const marked of ['see a/b^^', 'Notes/2026^^', '/rename ^^', '/rename x^^', 'plain^^', '^^', '/zzzz^^']) {
    assert.equal(run(source, at(marked)), null, marked);
  }
});

test('menu: the note picker works next to a command', () => {
  const { source } = setup();
  const rec = recordingLogger();
  const NOTE = { path: 'Plan.md', link: 'Plan', label: 'Plan', folder: '' };
  const notes = noteLinkSource({ picker: { notes: () => [NOTE], headings: () => null, insertText: () => '[[Plan]]' }, log: rec.logger.forSource('chat-session') });
  const t = at('/rename [[pla^^');
  assert.equal(run(source, t), null);
  assert.equal(run(notes, t).options.length, 1);
});

test('row: the text reads name, description and hint; no tag for the plugin; typing logs nothing', () => {
  const { source, rec } = setup();
  const before = rec.entries.length;
  const rename = run(source, at('/ren^^')).options[0];
  const el = (cls) => ({ className: cls, textContent: '' });
  const fake = { dom: { ownerDocument: { createElement: () => el('') } } };
  const parts = [menu.renderCommandDescription(rename, null, fake), menu.renderCommandHint(rename, null, fake), menu.renderCommandTag(rename, null, fake)];
  assert.equal(`${rename.label}${parts[0].textContent}${parts[1].textContent}`, '/rename Rename this conversation [title]');
  assert.equal(parts[2], null);
  run(source, at('/his^^'));
  assert.equal(rec.entries.length, before, 'filtering is not logged');
});

test('row: a dimmed row carries the class and its reason in place of the description; a skill row has its tag', () => {
  const later = { id: 'skills', commands: () => [{ name: 'later', aliases: [], description: 'Run later', input: 'none', source: 'skills', whileBusy: 'queue', available: () => ({ ok: false, reason: 'after the reply' }), run: async () => ({ kind: 'none' }) }] };
  const { source } = setup({ extra: [later] });
  const row = run(source, at('/lat^^')).options[0];
  assert.equal(menu.commandRowClass(row), 'kinetic-command-row is-unavailable');
  const fake = { dom: { ownerDocument: { createElement: () => ({ className: '', textContent: '' }) } } };
  assert.equal(menu.renderCommandDescription(row, null, fake).textContent.trim(), 'after the reply');
  assert.equal(menu.renderCommandTag(row, null, fake).textContent.trim(), 'Skill');
  const plain = run(source, at('/ne^^')).options[0];
  assert.equal(menu.commandRowClass(plain), 'kinetic-command-row');
  assert.equal(menu.commandRowClass({ label: 'x' }), '');
});

test('accept: the first word becomes "/name " with the caret after it; a following space is not doubled; insert only', () => {
  const { source } = setup();
  let t = at('/ren^^');
  let result = run(source, t);
  result.options[0].apply(t, result.options[0], result.from, result.to);
  assert.equal(docOf(t), '/rename ');
  assert.equal(t.state.selection.main.head, 8);
  t = at('/re^^name later');
  result = run(source, t);
  result.options[0].apply(t, result.options[0], result.from, result.to);
  assert.equal(docOf(t), '/rename later', 'the whole word is replaced');
  t = at('/ne^^ x');
  result = run(source, t);
  result.options[0].apply(t, result.options[0], result.from, result.to);
  assert.equal(docOf(t), '/new x');
  assert.equal(t.state.selection.main.head, 5);
});

test('keys: Enter on /new accepts and submits once; on /rename (input) and a dimmed row it only accepts; Tab never submits', () => {
  const later = { id: 'skills', commands: () => [{ name: 'later', aliases: [], description: 'x', input: 'none', source: 'skills', whileBusy: 'queue', available: () => ({ ok: false, reason: 'after the reply' }), run: async () => ({ kind: 'none' }) }] };
  const { deps, source, submitted } = setup({ extra: [later] });
  const bindings = input.inputCompletionBindings(deps);
  const key = (name) => bindings.find((b) => b.key === name);
  const row = (marked) => run(source, at(marked)).options[0];
  const press = (name, completion, v = { composing: false }) => { live.selected = completion; accepted.length = 0; return [key(name).run(v), accepted.length]; };

  assert.deepEqual(press('Enter', row('/new^^')), [true, 1]);
  assert.equal(submitted(), 1);
  assert.deepEqual(press('Enter', row('/ren^^')), [true, 1]);
  assert.equal(submitted(), 1, 'a command that takes input only inserts');
  assert.deepEqual(press('Enter', row('/lat^^')), [true, 1]);
  assert.equal(submitted(), 1, 'a dimmed row only inserts');
  assert.deepEqual(press('Tab', row('/new^^')), [true, 1]);
  assert.equal(submitted(), 1, 'Tab inserts only');
  live.acceptResult = false;
  assert.deepEqual(press('Enter', row('/new^^')), [false, 1]);
  assert.equal(submitted(), 1, 'a declined accept (the first 75 ms) submits nothing');
  live.acceptResult = undefined;
});

test('keys: nothing is accepted while composing; Up, Down, Escape, Ctrl-Space keep their meaning', () => {
  const { deps, source, submitted } = setup();
  const bindings = input.inputCompletionBindings(deps);
  live.selected = run(source, at('/new^^')).options[0];
  accepted.length = 0;
  for (const name of ['Enter', 'Tab']) assert.equal(bindings.find((b) => b.key === name).run({ composing: true }), false);
  assert.equal(accepted.length, 0);
  assert.equal(submitted(), 0);
  assert.deepEqual(bindings.map((b) => b.key), ['Enter', 'Tab', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Escape', 'Ctrl-Space']);
  assert.equal(bindings.find((b) => b.key === 'Escape').run, autocomplete.closeCompletion);
});

test('one completion: both sources, the keymap first and one # handler; a second autocompletion would conflict', () => {
  const { deps } = setup();
  const rec = recordingLogger();
  const notes = { picker: { notes: () => [], headings: () => null, insertText: () => '', hashText: () => '', hashChoice: () => null }, log: rec.logger.forSource('chat-session') };
  const s = EditorState.create({ doc: '', extensions: [realInput.inputCompletion({ notes, commands: deps })] });
  assert.equal(s.facet(view.EditorView.inputHandler).length, 1);
  const layers = s.facet(view.keymap);
  assert.ok(layers[0].some((b) => b.key === 'Tab') && layers[0].some((b) => b.key === 'Ctrl-Space'));
  // The control: two autocompletion() with different sources do not merge.
  const two = () => EditorState.create({ doc: '', extensions: [autocomplete.autocompletion({ override: [() => null] }), autocomplete.autocompletion({ override: [() => null] })] });
  assert.throws(two, /merge conflict/i);
});


// ── agent-picker 5.1: argument completions in the same single completion ───────────
test('menu: after "/agent re" the agents that match are offered; none for a command without completions (agent-picker 5.1)', () => {
  const { source } = setup();
  const result = run(source, at('/agent re^^'));
  assert.deepEqual(labels(result), ['researcher', 'reviewer']);
  assert.equal(result.from, 7);
  assert.equal(result.filter, false);
  assert.deepEqual(labels(run(source, at('/agent ^^'))), ['chat', 'researcher', 'reviewer']);
  assert.equal(run(source, at('/rename Q^^')), null);
  assert.equal(run(source, at('/agent zzz^^')), null);
  assert.equal(run(source, at('/agent^^')) && labels(run(source, at('/agent^^'))).includes('/agent'), true, 'the word itself still lists the command');
});

test('menu: accepting an argument row puts "/agent <value>" and nothing else (agent-picker 5.1)', () => {
  const { source } = setup();
  const t = at('/agent re^^');
  const result = run(source, t);
  const option = result.options.find((o) => o.label === 'reviewer');
  option.apply(t, option, result.from, result.to);
  assert.equal(docOf(t), '/agent reviewer');
  assert.equal(t.state.selection.main.head, '/agent reviewer'.length);
});

test('menu: the argument rows do not appear in the note picker or past the first line (agent-picker 5.1)', () => {
  const { source } = setup();
  assert.equal(run(source, at('/agent re\nmore^^')), null);
  assert.equal(run(source, at('hello /agent re^^')), null);
});

test('menu: an argument row shows the display name in the description slot, not in the hidden detail (agent-picker VERIFY-1, 6.4)', () => {
  const { source } = setup();
  const row = run(source, at('/agent re^^')).options[0];
  assert.equal(row.detail, undefined, 'Obsidian hides .cm-completionDetail');
  const fake = { dom: { ownerDocument: { createElement: () => ({ className: '', textContent: '' }) } } };
  const label = menu.renderCommandDescription(row, null, fake);
  assert.equal(label.className, menu.COMMAND_DESCRIPTION_CLASS);
  assert.equal(label.textContent.trim(), 'Researcher');
  assert.equal(menu.renderCommandHint(row, null, fake), null);
  assert.equal(menu.renderCommandTag(row, null, fake), null);
});
