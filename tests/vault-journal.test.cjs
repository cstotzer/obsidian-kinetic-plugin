// The journal of applied agent writes (src/core/vault-tools/journal.ts):
// vault-undo design.md Decision 2 as it stays after turn-review (it records;
// the review set builds the reviews from it).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { UndoJournal, UNDO_JOURNAL_CAP } = loadSource('core/vault-tools/journal.ts');

const DRAFT = '# Plan\nStatus: draft\n';
const FINAL = '# Plan\nStatus: final\n';

function setup() {
  const { logger, entries } = recordingLogger();
  let now = 0;
  const recorded = [];
  const journal = new UndoJournal({ log: logger.forSource('vault-tools'), now: () => ++now, onRecorded: (entry) => recorded.push(entry) });
  const events = [];
  journal.subscribe((id) => events.push(id));
  const edit = (id = 'c1', path = 'VT/Plan.md') => journal.record({ id, tool: 'vault_edit_note', path, before: DRAFT, after: FINAL });
  return { journal, entries, events, recorded, edit, lines: (level) => entries.filter((e) => !level || e.level === level).map((e) => e.text) };
}

test('record: an entry with path, before, after, time and id; a debug line; onRecorded once', () => {
  const { journal, edit, lines, recorded } = setup();
  const entry = edit();
  assert.deepEqual(entry, { id: 'c1', tool: 'vault_edit_note', path: 'VT/Plan.md', before: DRAFT, after: FINAL, at: 1 });
  assert.equal(journal.entryFor('c1'), entry);
  assert.equal(journal.entryFor('other'), undefined);
  assert.deepEqual(lines('debug'), ['Journal: recorded vault_edit_note VT/Plan.md; 1 entries']);
  assert.deepEqual(recorded, [entry]);
});

test('record: a created note has before null', () => {
  const { journal } = setup();
  const entry = journal.record({ id: 'c2', tool: 'vault_create_note', path: 'VT/New.md', before: null, after: 'new text' });
  assert.equal(entry.before, null);
});

test('a throwing onRecorded ends in an error line, never in a failed write', () => {
  const { logger, entries } = recordingLogger();
  const journal = new UndoJournal({ log: logger.forSource('vault-tools'), onRecorded: () => { throw new Error('boom'); } });
  assert.doesNotThrow(() => journal.record({ id: 'c1', tool: 'vault_edit_note', path: 'VT/Plan.md', before: DRAFT, after: FINAL }));
  assert.equal(entries.filter((e) => e.level === 'error').length, 1);
});

test(`the cap: the ${UNDO_JOURNAL_CAP + 1}st write drops the oldest entry`, () => {
  const { journal, edit, events, lines } = setup();
  for (let i = 0; i < UNDO_JOURNAL_CAP; i++) edit(`c${i}`);
  assert.equal(journal.size, UNDO_JOURNAL_CAP);
  events.length = 0;
  edit('newest');
  assert.equal(journal.size, UNDO_JOURNAL_CAP);
  assert.equal(journal.entryFor('c0'), undefined);
  assert.ok(journal.entryFor('c1'));
  assert.deepEqual(events, ['c0', 'newest']);
  assert.equal(lines('debug').at(-1), `Journal: recorded vault_edit_note VT/Plan.md; ${UNDO_JOURNAL_CAP} entries, dropped oldest`);
});

test('changed events after record, with the entry id; unsubscribe stops them', () => {
  const { journal, edit, events } = setup();
  edit();
  assert.deepEqual(events, ['c1']);
  const later = [];
  const off = journal.subscribe((id) => later.push(id));
  off();
  edit('c3');
  assert.deepEqual(later, []);
});

// ── semantic-tools 1.2: the notes a search by meaning waits for ──────────────

test('recentPaths: distinct paths written within the window, newest first, at most the cap', () => {
  const { logger } = recordingLogger();
  let now = 0;
  const journal = new UndoJournal({ log: logger.forSource('vault-tools'), now: () => now });
  const write = (id, path, at) => {
    now = at;
    journal.record({ id, tool: 'vault_edit_note', path, before: DRAFT, after: FINAL });
  };
  const minute = 60_000;
  write('a', 'Old.md', 0);
  write('b', 'Twice.md', 25 * minute);
  write('c', 'Edge.md', 20 * minute);
  write('d', 'New.md', 29 * minute);
  write('e', 'Twice.md', 30 * minute);
  now = 30 * minute;
  assert.deepEqual(journal.recentPaths(10 * minute), ['Twice.md', 'New.md', 'Edge.md'], 'an entry exactly at the edge counts, an older one does not');
  assert.deepEqual(journal.recentPaths(10 * minute, 2), ['Twice.md', 'New.md']);
  for (let i = 0; i < 60; i++) write(`m${i}`, `Many/${i}.md`, 30 * minute);
  const capped = journal.recentPaths(10 * minute);
  assert.equal(capped.length, 50);
  assert.equal(capped[0], 'Many/59.md');
});
