// Moves in the review set (src/core/vault-tools/review.ts, moves.ts): vault-move-note design.md D1 to D3 and D10.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { ReviewSet } = loadSource('core/vault-tools/review.ts');
const { planMoveBack } = loadSource('core/vault-tools/moves.ts');

const L = (...lines) => lines.join('\n');
const DRAFT = L('# Plan', 'Status: draft', 'Goal', '');
const FINAL = L('# Plan', 'Status: final', 'Goal', '');
const OWNER = L('# Plan', 'Status: final', 'Goal', 'Owner: Kim', '');

function setup({ notes = { 'Projects/Plan.md': FINAL } } = {}) {
  const vault = fakeVault({ notes });
  const { logger, entries } = recordingLogger();
  const declined = [];
  let now = 0;
  const reviews = new ReviewSet({ port: vault, log: logger.forSource('vault-tools'), now: () => ++now, onDeclined: (conversationId, outcome) => declined.push([conversationId, outcome]) });
  vault.onRename = (from, to) => reviews.renamed(from, to);
  let n = 0;
  /** What the move tool does: the note is at `to` already; the review follows, then the move is recorded. */
  const move = (from, to, { conversation = 'c1', turn = 't1' } = {}) => {
    const id = `m${++n}`;
    reviews.bind(id, conversation, turn);
    reviews.renamed(from, to);
    reviews.add({ kind: 'move', id, tool: 'vault_move_note', from, to, at: ++now });
    return id;
  };
  const write = (path, { before = DRAFT, after = FINAL, conversation = 'c1', turn = 't1', tool = 'vault_edit_note' } = {}) => {
    const id = `w${++n}`;
    reviews.bind(id, conversation, turn);
    reviews.add({ kind: 'text', id, tool, path, before, after, at: ++now });
    return id;
  };
  const lines = (level) => entries.filter((e) => !level || e.level === level).map((e) => e.text);
  return { vault, reviews, entries, declined, move, write, lines };
}

// ── planMoveBack ──

const mv = (from, to) => ({ from, to });
const plan = (moves, declinedIdx, path) => {
  const result = planMoveBack(moves, declinedIdx.map((i) => moves[i]), path);
  return { target: result.target, remaining: result.remaining.map((m) => `${m.from}>${m.to}`), keptLater: result.keptLater, keptSince: result.keptSince };
};

test('planMoveBack: one move goes back to where it started', () => {
  assert.deepEqual(plan([mv('A', 'B')], [0], 'B'), { target: 'A', remaining: [], keptLater: 0, keptSince: false });
});

test('planMoveBack: two declined moves are one rename to the first start', () => {
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'C')], [0, 1], 'C'), { target: 'A', remaining: [], keptLater: 0, keptSince: false });
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'C'), mv('C', 'D')], [0, 1, 2], 'D'), { target: 'A', remaining: [], keptLater: 0, keptSince: false });
});

test('planMoveBack: the earlier move declined, the later one open: the note stays and the later move starts where the earlier began', () => {
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'C')], [0], 'C'), { target: null, remaining: ['A>C'], keptLater: 1, keptSince: false });
});

test('planMoveBack: the later move declined, the earlier one open: the note goes to where the earlier put it', () => {
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'C')], [1], 'C'), { target: 'B', remaining: ['A>B'], keptLater: 0, keptSince: false });
});

test('planMoveBack: the first and the last declined, the middle open: back to the middle\'s end, the middle starts at the first start', () => {
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'C'), mv('C', 'D')], [0, 2], 'D'), { target: 'C', remaining: ['A>C'], keptLater: 1, keptSince: false });
});

test('planMoveBack: a move the user made since, or before, keeps the note where it is and closes the move', () => {
  assert.deepEqual(plan([mv('A', 'B')], [0], 'X'), { target: null, remaining: [], keptLater: 0, keptSince: true });
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'C')], [0, 1], 'X'), { target: null, remaining: [], keptLater: 0, keptSince: true });
  // The user moved it between two declined moves: the newest is taken back, the older stops the walk.
  assert.deepEqual(plan([mv('A', 'B'), mv('X', 'C')], [0, 1], 'C'), { target: 'X', remaining: [], keptLater: 0, keptSince: true });
});

test('planMoveBack: a later open move left with the same start and end is dropped; back to the start', () => {
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'A')], [0], 'A'), { target: null, remaining: [], keptLater: 1, keptSince: false });
  assert.deepEqual(plan([mv('A', 'B'), mv('B', 'A')], [0, 1], 'A'), { target: null, remaining: [], keptLater: 0, keptSince: false }, 'declined both: the note is at A already');
});

test('planMoveBack does not change the moves it is given', () => {
  const moves = [mv('A', 'B'), mv('B', 'C')];
  planMoveBack(moves, [moves[0]], 'C');
  assert.deepEqual(moves, [mv('A', 'B'), mv('B', 'C')]);
});

// ── 3.1: a move joins the note's open review ──

test('a move opens a review at the new place: one row, a change, the reply\'s group says where it was moved from, nothing to mark', () => {
  const { reviews, move, vault } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md');
  assert.deepEqual(reviews.list('c1').map((r) => [r.path, r.created, r.changes]), [['Projects/Plan.md', false, 1]]);
  assert.deepEqual(reviews.groups('c1'), [{ turn: 't1', at: 1, notes: [{ path: 'Projects/Plan.md', created: false, changes: 1, movedFrom: 'Inbox/Plan.md' }] }]);
  assert.deepEqual(reviews.highlightsOf('Projects/Plan.md', vault.textOf('Projects/Plan.md')), { lines: [], removals: [] });
  assert.equal(reviews.openCount, 1);
});

test('a review with only a move opens at the top: no first change, no error, no highlight', async () => {
  const { reviews, move, lines } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md');
  assert.equal(await reviews.firstChange('c1', 'Projects/Plan.md'), null);
  assert.deepEqual(lines('error'), []);
});

test('an edit and a move in one reply: one review of the new place, listed once with moved-from; only the edited lines are marked', () => {
  const { reviews, move, write, vault } = setup();
  write('Inbox/Plan.md');
  move('Inbox/Plan.md', 'Projects/Plan.md');
  assert.deepEqual(reviews.list('c1').map((r) => [r.path, r.changes]), [['Projects/Plan.md', 2]]);
  const [group] = reviews.groups('c1');
  assert.equal(group.notes.length, 1);
  assert.deepEqual([group.notes[0].changes, group.notes[0].movedFrom], [2, 'Inbox/Plan.md']);
  const marks = reviews.highlightsOf('Projects/Plan.md', vault.textOf('Projects/Plan.md'));
  assert.deepEqual(marks.lines, [1]);
});

test('a move before an edit: the edit joins the review at the new place', () => {
  const { reviews, move, write } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md');
  write('Projects/Plan.md');
  assert.deepEqual(reviews.list('c1').map((r) => [r.path, r.changes]), [['Projects/Plan.md', 2]]);
});

test('no "moved from" for a note the reply created, nor for one moved back to where it began in the same reply', () => {
  const { reviews, move, write } = setup({ notes: { 'Projects/Ideas.md': 'x', 'Inbox/Back.md': 'b' } });
  write('Inbox/Ideas.md', { before: null, after: 'x', tool: 'vault_create_note' });
  move('Inbox/Ideas.md', 'Projects/Ideas.md');
  move('Inbox/Back.md', 'Elsewhere/Back.md');
  move('Elsewhere/Back.md', 'Inbox/Back.md');
  const notes = reviews.groups('c1')[0].notes;
  assert.deepEqual(notes.map((n) => [n.path, n.created, n.movedFrom]), [['Projects/Ideas.md', true, undefined], ['Inbox/Back.md', false, undefined]]);
});

test('Accept closes the move and leaves the note; Accept of one reply keeps the other reply\'s move', () => {
  const { reviews, move, vault } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md', { turn: 't1' });
  move('Projects/Plan.md', 'Archive/Plan.md', { turn: 't2' });
  assert.deepEqual(reviews.accept('c1', 'Archive/Plan.md', 'reply', 't1'), { path: 'Archive/Plan.md', changes: 1 });
  assert.equal(reviews.openCount, 1);
  assert.deepEqual(reviews.accept('c1', 'Archive/Plan.md', 'button'), { path: 'Archive/Plan.md', changes: 1 });
  assert.equal(reviews.openCount, 0);
  assert.deepEqual(vault.writes, []);
  assert.deepEqual(reviews.acceptReply('c1', 't1', 'reply'), { notes: 0, changes: 0 });
});

test('a move leaves other conversations\' reviews of the note following it, and Accept per conversation', () => {
  const { reviews, move, write } = setup();
  write('Inbox/Plan.md', { conversation: 'c2', turn: 'u1' });
  move('Inbox/Plan.md', 'Projects/Plan.md', { conversation: 'c1' });
  assert.deepEqual(reviews.list('c2').map((r) => r.path), ['Projects/Plan.md']);
  assert.deepEqual(reviews.list('c1').map((r) => r.path), ['Projects/Plan.md']);
  assert.deepEqual(reviews.reviewsOf('Projects/Plan.md').map((r) => r.conversationId).sort(), ['c1', 'c2']);
  reviews.accept('c1', 'Projects/Plan.md', 'button');
  assert.equal(reviews.list('c2').length, 1);
});

test('a renamed folder moves the places of open moves under it; a renamed note does not touch its earlier moves', () => {
  const { reviews, move } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md');
  reviews.renamed('Projects', 'Work');
  assert.deepEqual(reviews.groups('c1')[0].notes.map((n) => [n.path, n.movedFrom]), [['Work/Plan.md', 'Inbox/Plan.md']]);
  const review = [...reviews.reviews.values()][0];
  assert.deepEqual(review.moves.map((m) => [m.from, m.to]), [['Inbox/Plan.md', 'Work/Plan.md']]);
  reviews.renamed('Work/Plan.md', 'Work/Roadmap.md');
  assert.deepEqual(review.moves.map((m) => [m.from, m.to]), [['Inbox/Plan.md', 'Work/Plan.md']], 'a note moved by hand is moved again since');
  assert.equal(review.path, 'Work/Roadmap.md');
});

test('the same move event arriving again (the vault\'s rename event after the tool\'s call) changes nothing', () => {
  const { reviews, move } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md');
  reviews.renamed('Inbox/Plan.md', 'Projects/Plan.md');
  const review = [...reviews.reviews.values()][0];
  assert.deepEqual(review.moves.map((m) => [m.from, m.to]), [['Inbox/Plan.md', 'Projects/Plan.md']]);
  assert.equal(review.path, 'Projects/Plan.md');
});

test('a move recorded before its bind waits for it', () => {
  const { reviews } = setup();
  reviews.add({ kind: 'move', id: 'late', tool: 'vault_move_note', from: 'A.md', to: 'B.md', at: 1 });
  assert.equal(reviews.openCount, 0);
  reviews.bind('late', 'c1', 't1');
  assert.deepEqual(reviews.list('c1').map((r) => r.path), ['B.md']);
});

test('reviewedPaths lists the notes with a review in any conversation, once', () => {
  const { reviews, move, write } = setup();
  write('Other.md', { conversation: 'c1' });
  write('Other.md', { conversation: 'c2' });
  move('Inbox/Plan.md', 'Projects/Plan.md');
  assert.deepEqual(reviews.reviewedPaths().sort(), ['Other.md', 'Projects/Plan.md']);
});

// ── 3.2: Decline moves a moved note back ──

test('Decline a move: the note is back, the review is closed, the outcome says where, the log has the line', async () => {
  const { reviews, move, vault, declined, lines } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md');
  const outcome = await reviews.decline('c1', 'Projects/Plan.md', 'button');
  assert.deepEqual(vault.moves, [['Projects/Plan.md', 'Inbox/Plan.md']]);
  assert.equal(outcome.type, 'declined');
  assert.deepEqual(outcome.moves, { back: { from: 'Projects/Plan.md', to: 'Inbox/Plan.md' }, since: false, later: false, failed: false });
  assert.equal(reviews.openCount, 0);
  assert.equal(declined.length, 1);
  assert.ok(lines('info').includes('Move declined by button: Projects/Plan.md → Inbox/Plan.md'));
});

test('Decline an edit and a move: the text is taken back at the note\'s place, then it moves; the user\'s other edit stays', async () => {
  const { reviews, move, write, vault } = setup({ notes: { 'Projects/Plan.md': OWNER } });
  write('Inbox/Plan.md', { before: DRAFT, after: FINAL });
  move('Inbox/Plan.md', 'Projects/Plan.md');
  await reviews.decline('c1', 'Projects/Plan.md', 'button');
  assert.equal(vault.stat('Projects/Plan.md'), null);
  assert.equal(vault.textOf('Inbox/Plan.md'), L('# Plan', 'Status: draft', 'Goal', 'Owner: Kim', ''));
  assert.equal(reviews.openCount, 0);
});

test('a created and moved note is trashed from where it is, not moved back', async () => {
  const { reviews, move, write, vault } = setup({ notes: { 'Projects/Ideas.md': 'ideas' } });
  write('Inbox/Ideas.md', { before: null, after: 'ideas', tool: 'vault_create_note' });
  move('Inbox/Ideas.md', 'Projects/Ideas.md');
  const outcome = await reviews.decline('c1', 'Projects/Ideas.md', 'button');
  assert.equal(outcome.how, 'trashed');
  assert.deepEqual(vault.moves, []);
  assert.equal(vault.stat('Projects/Ideas.md'), null);
  assert.equal(vault.stat('Inbox/Ideas.md'), null);
  assert.equal(reviews.openCount, 0);
});

test('Decline does not depend on the settings: the review set has no scope, so a note in a folder the user closed is moved back', async () => {
  const { reviews, move, vault } = setup({ notes: { 'Closed/Plan.md': 'p' } });
  move('Inbox/Plan.md', 'Closed/Plan.md');
  await reviews.decline('c1', 'Closed/Plan.md', 'command');
  assert.deepEqual(vault.moves, [['Closed/Plan.md', 'Inbox/Plan.md']]);
});

test('the old place is taken: the text comes back, the note stays, the move stays open with a warn line; declining again after the place is free moves it', async () => {
  const { reviews, move, write, vault, lines } = setup({ notes: { 'Projects/Plan.md': FINAL, 'Inbox/Plan.md': 'a new note' } });
  write('Projects/Plan.md');
  move('Inbox/Plan.md', 'Projects/Plan.md');
  const first = await reviews.decline('c1', 'Projects/Plan.md', 'button');
  assert.equal(first.moves.taken, 'Inbox/Plan.md');
  assert.equal(vault.textOf('Projects/Plan.md'), DRAFT);
  assert.equal(vault.textOf('Inbox/Plan.md'), 'a new note');
  assert.deepEqual(vault.moves, []);
  assert.deepEqual(reviews.list('c1').map((r) => [r.path, r.changes]), [['Projects/Plan.md', 1]]);
  assert.ok(lines('warn').includes('Move back refused by button (place taken): Projects/Plan.md → Inbox/Plan.md'));
  vault.remove('Inbox/Plan.md');
  const second = await reviews.decline('c1', 'Projects/Plan.md', 'button');
  assert.deepEqual(second.moves.back, { from: 'Projects/Plan.md', to: 'Inbox/Plan.md' });
  assert.equal(reviews.openCount, 0);
  assert.equal(vault.textOf('Inbox/Plan.md'), DRAFT);
});

test('the user moved the note since: it stays, the move closes, with an info line', async () => {
  const { reviews, move, vault, lines } = setup({ notes: { 'Archive/Plan.md': FINAL } });
  move('Inbox/Plan.md', 'Projects/Plan.md');
  reviews.renamed('Projects/Plan.md', 'Archive/Plan.md');
  const outcome = await reviews.decline('c1', 'Archive/Plan.md', 'button');
  assert.deepEqual([outcome.moves.since, outcome.moves.back], [true, undefined]);
  assert.deepEqual(vault.moves, []);
  assert.equal(reviews.openCount, 0);
  assert.ok(lines('info').includes('Move kept by button (moved again since): Archive/Plan.md'));
});

test('another conversation moved the note since: it stays, that conversation\'s move is still open', async () => {
  const { reviews, move, vault } = setup({ notes: { 'Archive/Plan.md': FINAL } });
  move('Inbox/Plan.md', 'Projects/Plan.md', { conversation: 'c1' });
  move('Projects/Plan.md', 'Archive/Plan.md', { conversation: 'c2' });
  const outcome = await reviews.decline('c1', 'Archive/Plan.md', 'button');
  assert.equal(outcome.moves.since, true);
  assert.deepEqual(vault.moves, []);
  assert.deepEqual(reviews.list('c2').map((r) => [r.path, r.changes]), [['Archive/Plan.md', 1]]);
  assert.equal(reviews.list('c1').length, 0);
});

test('the user renamed the folder since: the note is still moved back', async () => {
  const { reviews, move, vault } = setup({ notes: { 'Work/Plan.md': FINAL } });
  move('Inbox/Plan.md', 'Projects/Plan.md');
  reviews.renamed('Projects', 'Work');
  await reviews.decline('c1', 'Work/Plan.md', 'button');
  assert.deepEqual(vault.moves, [['Work/Plan.md', 'Inbox/Plan.md']]);
});

test('two replies moved the note: the earlier first leaves it, the later after that takes it to the first place', async () => {
  const { reviews, move, vault, lines } = setup({ notes: { 'Archive/Plan.md': FINAL } });
  move('Inbox/Plan.md', 'Projects/Plan.md', { turn: 't1' });
  move('Projects/Plan.md', 'Archive/Plan.md', { turn: 't2' });
  const first = await reviews.decline('c1', 'Archive/Plan.md', 'reply', { turn: 't1' });
  assert.deepEqual([first.moves.later, first.moves.back], [true, undefined]);
  assert.deepEqual(vault.moves, []);
  assert.ok(lines('info').includes('Move kept by reply (moved by a later reply): Archive/Plan.md'));
  const second = await reviews.decline('c1', 'Archive/Plan.md', 'reply', { turn: 't2' });
  assert.deepEqual(second.moves.back, { from: 'Archive/Plan.md', to: 'Inbox/Plan.md' });
  assert.deepEqual(vault.moves, [['Archive/Plan.md', 'Inbox/Plan.md']]);
  assert.equal(reviews.openCount, 0);
});

test('the later reply first: the note goes to where the earlier put it, and the earlier reply\'s move is still open', async () => {
  const { reviews, move, vault } = setup({ notes: { 'Archive/Plan.md': FINAL } });
  move('Inbox/Plan.md', 'Projects/Plan.md', { turn: 't1' });
  move('Projects/Plan.md', 'Archive/Plan.md', { turn: 't2' });
  await reviews.decline('c1', 'Archive/Plan.md', 'reply', { turn: 't2' });
  assert.deepEqual(vault.moves, [['Archive/Plan.md', 'Projects/Plan.md']]);
  assert.deepEqual(reviews.groups('c1').map((g) => [g.turn, g.notes[0].path, g.notes[0].movedFrom]), [['t1', 'Projects/Plan.md', 'Inbox/Plan.md']]);
});

test('a move back that fails keeps the move open, logs the error, and the outcome says failed', async () => {
  const { reviews, move, vault, lines } = setup();
  move('Inbox/Plan.md', 'Projects/Plan.md');
  vault.failMove = new Error('boom');
  const outcome = await reviews.decline('c1', 'Projects/Plan.md', 'button');
  assert.deepEqual([outcome.type, outcome.moves.failed], ['declined', true]);
  assert.equal(reviews.openCount, 1);
  assert.ok(lines('error').some((l) => l.startsWith('Moving Projects/Plan.md back by button failed')));
  vault.failMove = null;
  assert.equal((await reviews.decline('c1', 'Projects/Plan.md', 'button')).moves.back.to, 'Inbox/Plan.md');
});

test('Decline all and a reply: notes with only moves are declined with the others', async () => {
  const { reviews, move, write, vault } = setup({ notes: { 'Projects/Plan.md': FINAL, 'VT/Other.md': FINAL } });
  move('Inbox/Plan.md', 'Projects/Plan.md');
  write('VT/Other.md');
  const outcomes = await reviews.declineReply('c1', 't1', 'reply');
  assert.equal(outcomes.length, 2);
  assert.deepEqual(vault.moves, [['Projects/Plan.md', 'Inbox/Plan.md']]);
  assert.equal(vault.textOf('VT/Other.md'), DRAFT);
  assert.equal(reviews.openCount, 0);
});

test('no log line holds note text', async () => {
  const { reviews, move, write, entries } = setup({ notes: { 'Projects/Plan.md': FINAL } });
  write('Inbox/Plan.md');
  move('Inbox/Plan.md', 'Projects/Plan.md');
  await reviews.decline('c1', 'Projects/Plan.md', 'button');
  assert.ok(!entries.some((e) => e.text.includes('Status')), 'no text');
});

// ── 3.3: Decline all and a reply repeat notes whose old place was taken (D11) ──

test('Decline all: a note created at the freed place is trashed, then the moved note goes back', async () => {
  const { reviews, move, write, vault } = setup({ notes: { 'Projects/Plan.md': FINAL, 'Inbox/Plan.md': 'new' } });
  move('Inbox/Plan.md', 'Projects/Plan.md');
  write('Inbox/Plan.md', { before: null, after: 'new', tool: 'vault_create_note' });
  const outcomes = await reviews.declineAll('c1', 'button');
  assert.equal(outcomes.length, 2);
  assert.equal(vault.textOf('Inbox/Plan.md'), FINAL);
  assert.equal(vault.stat('Projects/Plan.md'), null);
  assert.equal(reviews.openCount, 0);
  assert.ok(outcomes.some((o) => o.moves?.back), 'the outcome says it was moved back');
  assert.ok(!outcomes.some((o) => o.moves?.taken !== undefined), 'no outcome is left as taken');
});

test('Decline all: a chain, each note moved into the place the next one left, all go back', async () => {
  // X: A>B, Y: B>C (Y was at B before X arrived? no: Y moved away first), modelled as separate reviews.
  const { reviews, vault } = setup({ notes: { 'B.md': 'x', 'C.md': 'y' } });
  const add = (id, from, to, at) => {
    reviews.bind(id, 'c1', 't1');
    reviews.add({ kind: 'move', id, tool: 'vault_move_note', from, to, at });
  };
  add('m1', 'B.md', 'C.md', 1); // y: B -> C
  add('m2', 'A.md', 'B.md', 2); // x: A -> B
  const outcomes = await reviews.declineAll('c1', 'button');
  assert.equal(outcomes.length, 2);
  assert.ok(outcomes.every((o) => o.moves?.back), 'both moved back');
  assert.equal(vault.textOf('A.md'), 'x');
  assert.equal(vault.textOf('B.md'), 'y');
  assert.equal(reviews.openCount, 0);
});

test('Decline all: a swap whose places stay taken ends the loop, both moves stay open, with warn lines', async () => {
  const { reviews, vault, lines } = setup({ notes: { 'B.md': 'x', 'A.md': 'y' } });
  const add = (id, from, to, at) => {
    reviews.bind(id, 'c1', 't1');
    reviews.add({ kind: 'move', id, tool: 'vault_move_note', from, to, at });
  };
  add('m1', 'A.md', 'B.md', 1);
  add('m2', 'B.md', 'A.md', 2);
  const outcomes = await reviews.declineAll('c1', 'button');
  assert.equal(outcomes.length, 2);
  assert.deepEqual(vault.moves, []);
  assert.ok(outcomes.every((o) => o.moves?.taken !== undefined));
  assert.equal(reviews.openCount, 2);
  assert.ok(lines('warn').some((l) => l.startsWith('Move back refused by button')));
});
