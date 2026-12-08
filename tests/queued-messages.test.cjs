// The queued blocks below the conversation (chat-queue, design.md Decision 5)
// on a fake DOM: waiting and held blocks, the selection, Play and Edit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { createDiv, setIcon } = require('./helpers/fake-dom.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { QueuedMessagesView } = loadSource('ui/chat/queued-messages.ts');
const { selectionLabel } = loadSource('ui/chat/selection-label.ts');
const { fakeNotes } = require('./helpers/fake-notes.cjs');

function context() {
  const { logger } = recordingLogger();
  return { renderMarkdown: async (md, el) => { el.setText(md); }, setIcon, log: logger.forSource('chat-session'), timers: fakeTimers(), now: () => 0, verbose: false };
}

function view() {
  const el = createDiv();
  const calls = { edit: [], play: [] };
  const v = new QueuedMessagesView(el, context(), { edit: (id) => calls.edit.push(id), play: (id) => calls.play.push(id) });
  return { v, el, calls };
}

const items = [
  { id: 'q1', text: 'First\nline two', selection: null },
  { id: 'q2', text: 'Second', selection: { text: 'x'.repeat(70), sourceFile: 'Plan', path: 'Projects/Plan.md', fromLine: 1, toLine: 2 } },
];

test('queued blocks: the container is a list, hidden when empty', () => {
  const { v, el } = view();
  assert.ok(el.classes.has('kinetic-queue'));
  assert.equal(el.attributes.role, 'list');
  assert.equal(el.attributes['aria-label'], 'Queued messages');
  v.render([], { held: false, turnRunning: true });
  assert.ok(el.classes.has('is-hidden'));
  v.render(items, { held: false, turnRunning: true });
  assert.equal(el.classes.has('is-hidden'), false);
  v.render([], { held: true, turnRunning: false });
  assert.ok(el.classes.has('is-hidden'));
  assert.equal(el.findAll('kinetic-queued-message').length, 0);
});

test('queued blocks: a waiting block shows the text, "Queued" and Edit, and no Play', () => {
  const { v, el } = view();
  v.render(items, { held: false, turnRunning: true });
  const blocks = el.findAll('kinetic-queued-message');
  assert.equal(blocks.length, 2);
  const [first] = blocks;
  assert.equal(first.attributes.role, 'listitem');
  assert.equal(first.classes.has('is-held'), false);
  assert.equal(first.find('kinetic-queued-text').textContent, 'First\nline two');
  const label = first.find('kinetic-queued-label');
  assert.equal(label.textContent, 'Queued');
  assert.equal(label.getAttribute('aria-label'), null);
  const edit = first.find('kinetic-queued-edit');
  assert.equal(edit.tagName, 'BUTTON');
  assert.ok(edit.classes.has('clickable-icon') && edit.classes.has('kinetic-queued-action'));
  assert.equal(edit.icon, 'pencil');
  assert.equal(edit.attributes['aria-label'], 'Move to input');
  assert.equal(first.find('kinetic-queued-play'), null);
  assert.equal(first.find('kinetic-queued-footer').children[0], label, 'the label comes first in the footer');
});

test('queued blocks: a held block shows "Held" with its tooltip, Edit, and Play only while no turn runs', () => {
  const { v, el } = view();
  v.render(items, { held: true, turnRunning: false });
  for (const block of el.findAll('kinetic-queued-message')) {
    assert.ok(block.classes.has('is-held'));
    const label = block.find('kinetic-queued-label');
    assert.equal(label.textContent, 'Held');
    assert.equal(label.getAttribute('aria-label'), 'Not sent: the last reply did not complete');
    assert.ok(block.find('kinetic-queued-edit'));
    const play = block.find('kinetic-queued-play');
    assert.equal(play.tagName, 'BUTTON');
    assert.equal(play.icon, 'play');
    assert.equal(play.attributes['aria-label'], 'Send now');
    assert.ok(play.classes.has('clickable-icon') && play.classes.has('kinetic-queued-action'));
    assert.equal(play.classes.has('mod-cta'), false);
  }
  v.render(items, { held: true, turnRunning: true });
  assert.equal(el.findAll('kinetic-queued-play').length, 0, 'no Play while a turn runs');
  assert.equal(el.findAll('kinetic-queued-edit').length, 2);
});

test('queued blocks: a selection shows the chip\'s label', () => {
  const { v, el } = view();
  v.render(items, { held: false, turnRunning: true });
  const [first, second] = el.findAll('kinetic-queued-message');
  assert.equal(first.find('kinetic-queued-selection'), null);
  const label = second.find('kinetic-queued-selection');
  assert.equal(label.textContent, `\u{1F4CE} Plan \u2014 ${'x'.repeat(60)}...`);
  assert.equal(selectionLabel({ text: 'short', sourceFile: 'Plan' }), '\u{1F4CE} Plan \u2014 short');
  assert.equal(selectionLabel(items[1].selection), `\u{1F4CE} Plan \u2014 ${'x'.repeat(60)}...`);
  assert.equal(selectionLabel({ text: `${'\n'.repeat(80)}  first\n\n words `, sourceFile: 'Plan' }), '\u{1F4CE} Plan \u2014 first words', 'leading blank lines never make an empty preview');
  const a = label.querySelector('a.internal-link');
  assert.deepEqual([a.textContent, a.getAttribute('data-href'), a.getAttribute('data-note-path')], ['Plan', 'Projects/Plan', 'Projects/Plan.md']);
});

test('queued blocks: with a resolver the selection\'s note is its shortest unique name, unresolved when gone', () => {
  const el = createDiv();
  const v = new QueuedMessagesView(el, { ...context(), notes: fakeNotes(['A/Plan.md', 'B/Plan.md']) }, { edit() {}, play() {} });
  v.render([{ id: 'q', text: 't', selection: { text: 'abc', sourceFile: 'Plan', path: 'A/Plan.md', fromLine: 1, toLine: 1 } }, { id: 'r', text: 't', selection: { text: 'abc', sourceFile: 'Gone', path: 'Gone.md', fromLine: 1, toLine: 1 } }], { held: false, turnRunning: true });
  const [a, b] = el.findAll('kinetic-queued-selection').map((s) => s.querySelector('a'));
  assert.deepEqual([a.textContent, a.hasClass('is-unresolved')], ['A/Plan', false]);
  assert.deepEqual([b.textContent, b.hasClass('is-unresolved')], ['Gone', true]);
});

test('queued blocks: the buttons call edit(id) and play(id)', () => {
  const { v, el, calls } = view();
  v.render(items, { held: true, turnRunning: false });
  const [first, second] = el.findAll('kinetic-queued-message');
  second.find('kinetic-queued-edit').click();
  first.find('kinetic-queued-play').click();
  assert.deepEqual(calls, { edit: ['q2'], play: ['q1'] });
});

test('queued blocks: Markdown in a queued message shows as typed (user-message-markdown)', () => {
  const { v, el } = view();
  v.render([{ id: 'q1', text: 'Then **this**', selection: null }], { held: false, turnRunning: true });
  assert.equal(el.find('kinetic-queued-text').textContent, 'Then **this**');
});
