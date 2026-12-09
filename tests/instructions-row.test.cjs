// The "Instructions:" row (instruction-notes 5.1, design.md Q4 and Q6): the view value from core and the row on the fake DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { createDiv } = require('./helpers/fake-dom.cjs');
const { fakeNotes } = require('./helpers/fake-notes.cjs');

globalThis.createEl = require('./helpers/fake-dom.cjs').createEl;
const { instructionsView } = loadSource('core/chat-session/instructions-view.ts');
const { InstructionsRow, INSTRUCTIONS_LABEL, CHANGED_TOOLTIP, UNREADABLE_TOOLTIP, leftOutTooltip } = loadSource('ui/chat/instructions-row.ts');

const entry = (path, size, status = 'used') => ({ path, size, status });
const paths = ['AGENTS.md', 'Kinetic/instructions/House rules.md', 'Kinetic/instructions/Draft.md', 'Kinetic/instructions/Big.md', 'Kinetic/instructions/New.md'];

function rowFor(view) {
  const el = createDiv();
  const row = new InstructionsRow(el, { notes: fakeNotes(paths) });
  row.render(view);
  return { el, row };
}
const noteEls = (el) => el.findAll('kinetic-instructions-note');

test('view: empty notes are not listed, markers are attached, added notes follow in path order, a removed note stays', () => {
  const changes = new Map([['Kinetic/instructions/B.md', 'added'], ['Kinetic/instructions/A.md', 'added'], ['AGENTS.md', 'removed']]);
  const view = instructionsView('session', [entry('AGENTS.md', 5), entry('Kinetic/instructions/E.md', 0, 'empty'), entry('Kinetic/instructions/X.md', 9)], changes);
  assert.equal(view.source, 'session');
  assert.deepEqual(view.notes.map((n) => [n.path, n.changed ?? null]), [
    ['AGENTS.md', 'removed'], ['Kinetic/instructions/X.md', null], ['Kinetic/instructions/A.md', 'added'], ['Kinetic/instructions/B.md', 'added'],
  ]);
});

test('view: an empty note that changed since the session started is listed with its marker (instruction-notes verify 6.4)', () => {
  const view = instructionsView('session', [entry('AGENTS.md', 5), entry('Kinetic/instructions/Draft.md', 0, 'empty')], new Map([['Kinetic/instructions/Draft.md', 'changed']]));
  assert.deepEqual(view.notes.map((n) => [n.path, n.status, n.changed ?? null]), [['AGENTS.md', 'used', null], ['Kinetic/instructions/Draft.md', 'used', 'changed']]);
});

test('row: "Instructions:" then each note as a link with its shortest label, never .md or a path', () => {
  const { el } = rowFor(instructionsView('preview', [entry('AGENTS.md', 5), entry('Kinetic/instructions/House rules.md', 9)], new Map()));
  assert.ok(el.classes.has('kinetic-instructions-row'));
  assert.ok(!el.classes.has('is-hidden'));
  assert.equal(el.find('kinetic-instructions-label').textContent, INSTRUCTIONS_LABEL);
  const links = noteEls(el).map((n) => n.querySelector('a'));
  assert.deepEqual(links.map((a) => a.textContent), ['AGENTS', 'House rules']);
  assert.deepEqual(links.map((a) => a.getAttribute('data-note-path')), ['AGENTS.md', 'Kinetic/instructions/House rules.md']);
  assert.ok(links.every((a) => !/\.md|\//.test(a.textContent)));
});

test('row: a left-out and an unreadable note are marked with their reason as a tooltip; a used note has none', () => {
  const { el } = rowFor(instructionsView('session', [entry('AGENTS.md', 5), entry('Kinetic/instructions/Big.md', 30000, 'left-out'), entry('Kinetic/instructions/Draft.md', 0, 'unreadable')], new Map()));
  const [used, big, draft] = noteEls(el);
  assert.equal(used.getAttribute('aria-label') ?? null, null);
  assert.ok(big.classes.has('kinetic-instructions-note-left-out'));
  assert.equal(big.getAttribute('aria-label'), 'Left out: 30,000 characters, over the budget of 24,000');
  assert.equal(big.getAttribute('aria-label'), leftOutTooltip(30000));
  assert.ok(draft.classes.has('kinetic-instructions-note-unreadable'));
  assert.equal(draft.getAttribute('aria-label'), UNREADABLE_TOOLTIP);
  assert.equal(UNREADABLE_TOOLTIP, 'Could not be read');
});

test('row: a changed note gets the marker with its tooltip; others get none', () => {
  const { el } = rowFor(instructionsView('session', [entry('AGENTS.md', 5), entry('Kinetic/instructions/House rules.md', 9)], new Map([['Kinetic/instructions/House rules.md', 'changed']])));
  const markers = el.findAll('kinetic-instructions-changed');
  assert.equal(markers.length, 1);
  assert.equal(markers[0].getAttribute('aria-label'), CHANGED_TOOLTIP);
  assert.equal(CHANGED_TOOLTIP, "Changed since this conversation's session started; applies in a new conversation.");
  assert.ok(noteEls(el)[1].find('kinetic-instructions-changed'));
});

test('row: it is hidden without a note, and shows again when notes come back', () => {
  const { el, row } = rowFor(null);
  assert.ok(el.classes.has('is-hidden'));
  assert.equal(noteEls(el).length, 0);
  row.render(instructionsView('preview', [entry('Kinetic/instructions/E.md', 0, 'empty')], new Map()));
  assert.ok(el.classes.has('is-hidden'));
  row.render(instructionsView('preview', [entry('AGENTS.md', 5)], new Map()));
  assert.ok(!el.classes.has('is-hidden'));
  assert.equal(noteEls(el).length, 1);
});
