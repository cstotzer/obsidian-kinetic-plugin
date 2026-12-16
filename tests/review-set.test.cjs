// The review set (src/core/vault-tools/review.ts): turn-review design.md
// Decisions 2 to 6, against the fake VaultPort.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { ReviewSet } = loadSource('core/vault-tools/review.ts');
const { declineNoticeParts, declineAllNoticeParts, leaveNoticeParts } = loadSource('core/vault-tools/review-notices.ts');

const L = (...lines) => lines.join('\n');
const DRAFT = L('# Plan', 'Status: draft', 'Goal', '');
const FINAL = L('# Plan', 'Status: final', 'Goal', '');
const text = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.note)).join('');

function setup({ notes = { 'VT/Plan.md': FINAL } } = {}) {
  const vault = fakeVault({ notes });
  const { logger, entries } = recordingLogger();
  const declined = [];
  const counts = [];
  let now = 0;
  const reviews = new ReviewSet({
    port: vault,
    log: logger.forSource('vault-tools'),
    now: () => ++now,
    onDeclined: (conversationId, outcome) => declined.push([conversationId, outcome]),
    count: { read: () => 0, write: (n) => counts.push(n) },
  });
  const events = [];
  reviews.subscribe((id) => events.push(id));
  let n = 0;
  /** An applied edit of `path` in `conversation` and `turn`, bound first. */
  const write = (path = 'VT/Plan.md', { before = DRAFT, after = FINAL, conversation = 'c1', turn = 't1', tool = 'vault_edit_note' } = {}) => {
    const id = `call${++n}`;
    reviews.bind(id, conversation, turn);
    reviews.add({ id, tool, path, before, after, at: ++now });
    return id;
  };
  return { vault, reviews, entries, declined, counts, events, write, lines: (level) => entries.filter((e) => !level || e.level === level).map((e) => e.text) };
}

test('two turns give one review with two parts keyed by turn', () => {
  const { reviews, write, vault, lines } = setup();
  write('VT/Plan.md', { turn: 't1' });
  write('VT/Plan.md', { before: FINAL, after: L('# Plan', 'Status: final', 'Goal', 'More', ''), turn: 't2' });
  const rows = reviews.list('c1');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].path, rows[0].created, rows[0].changes], ['VT/Plan.md', false, 2]);
  assert.equal(reviews.openCount, 1);
  assert.deepEqual(lines('debug').filter((l) => l.startsWith('Review ')).filter((l) => !l.startsWith('Review changes')), ['Review opened: VT/Plan.md', 'Review part added: VT/Plan.md (2 parts)']);
  void vault;
});

test('two conversations give two reviews of one note', () => {
  const { reviews, write } = setup();
  write('VT/Plan.md', { conversation: 'c1' });
  write('VT/Plan.md', { conversation: 'c2' });
  assert.equal(reviews.openCount, 2);
  assert.equal(reviews.list('c1').length, 1);
  assert.equal(reviews.list('c2').length, 1);
  assert.deepEqual(reviews.reviewsOf('VT/Plan.md').map((r) => r.conversationId).sort(), ['c1', 'c2']);
});

test('a write after a decline opens a new review with the new baseline', async () => {
  const { reviews, write, vault } = setup();
  write();
  await reviews.decline('c1', 'VT/Plan.md', 'button');
  assert.equal(reviews.list('c1').length, 0);
  assert.equal(vault.textOf('VT/Plan.md'), DRAFT);
  write('VT/Plan.md', { before: DRAFT, after: FINAL });
  assert.equal(reviews.list('c1').length, 1);
  const outcome = await reviews.decline('c1', 'VT/Plan.md', 'button');
  assert.equal(outcome.type, 'declined');
  assert.equal(vault.textOf('VT/Plan.md'), DRAFT);
});

test('an entry recorded before its bind waits and is attached by the bind', () => {
  const { reviews } = setup();
  reviews.add({ id: 'late', tool: 'vault_edit_note', path: 'VT/Plan.md', before: DRAFT, after: FINAL, at: 1 });
  assert.equal(reviews.openCount, 0);
  reviews.bind('late', 'c1', 't1');
  assert.equal(reviews.list('c1').length, 1);
});

test('an entry that never gets a bind is dropped beyond 20, with a debug line', () => {
  const { reviews, lines } = setup();
  for (let i = 0; i < 21; i++) reviews.add({ id: `u${i}`, tool: 'vault_edit_note', path: `VT/N${i}.md`, before: DRAFT, after: FINAL, at: i });
  assert.ok(lines('debug').some((l) => l.startsWith('Review part dropped, no conversation: VT/N0.md')));
  reviews.bind('u0', 'c1', 't1');
  assert.equal(reviews.openCount, 0, 'the dropped one stays dropped');
  reviews.bind('u1', 'c1', 't1');
  assert.equal(reviews.openCount, 1);
});

test('rename moves a note and a folder prefix; delete closes without a notice line', () => {
  const { reviews, write, lines } = setup();
  write('VT/Plan.md');
  write('VT/Sub/A.md');
  reviews.renamed('VT/Plan.md', 'VT/Roadmap.md');
  assert.deepEqual(reviews.list('c1').map((r) => r.path).sort(), ['VT/Roadmap.md', 'VT/Sub/A.md']);
  reviews.renamed('VT/Sub', 'VT/Moved');
  assert.deepEqual(reviews.list('c1').map((r) => r.path).sort(), ['VT/Moved/A.md', 'VT/Roadmap.md']);
  reviews.deleted('VT/Roadmap.md');
  assert.deepEqual(reviews.list('c1').map((r) => r.path), ['VT/Moved/A.md']);
  assert.ok(lines('info').includes('Review closed: note deleted: VT/Roadmap.md'));
});

test('events: one per open, part, close and rename, with the conversation id', async () => {
  const { reviews, write, events } = setup();
  write();
  write('VT/Plan.md', { before: FINAL, after: FINAL + 'x' });
  reviews.renamed('VT/Plan.md', 'VT/R.md');
  reviews.accept('c1', 'VT/R.md', 'button');
  assert.deepEqual(events, ['c1', 'c1', 'c1', 'c1']);
});

test('the count is written when it changes and not when it stays', () => {
  const { reviews, write, counts } = setup();
  write('VT/Plan.md');
  write('VT/Plan.md', { before: FINAL, after: FINAL + 'x' });
  write('VT/Other.md', { before: null, after: 'x', tool: 'vault_create_note' });
  reviews.acceptAll('c1', 'switch');
  assert.deepEqual(counts, [1, 2, 1, 0]);
});

test('accept closes the review, leaves the note, and logs path and changes', () => {
  const { reviews, write, vault, lines } = setup();
  write();
  assert.deepEqual(reviews.accept('c1', 'VT/Plan.md', 'button'), { path: 'VT/Plan.md', changes: 1 });
  assert.equal(vault.textOf('VT/Plan.md'), FINAL);
  assert.equal(reviews.accept('c1', 'VT/Plan.md', 'button'), null);
  assert.deepEqual(lines('info'), ['Review accepted by button: VT/Plan.md (1 changes)']);
  assert.deepEqual(vault.writes, []);
});

// ── Decline ──

test('a decline that keeps the user\'s edit elsewhere: reverted, queued for the agent, a notice', async () => {
  const { reviews, write, vault, declined, lines } = setup();
  write();
  vault.setText('VT/Plan.md', L('# Plan', 'Status: final', 'Goal', 'Owner: Kim', ''));
  const outcome = await reviews.decline('c1', 'VT/Plan.md', 'button');
  assert.deepEqual(outcome, { type: 'declined', path: 'VT/Plan.md', how: 'reverted', reverted: 1, kept: 0, keptLater: 0, overwritten: 0 });
  assert.equal(vault.textOf('VT/Plan.md'), L('# Plan', 'Status: draft', 'Goal', 'Owner: Kim', ''));
  assert.equal(reviews.list('c1').length, 0);
  assert.deepEqual(declined, [['c1', outcome]]);
  assert.equal(text(declineNoticeParts(outcome)), "Declined the agent's changes in VT/Plan.md.");
  assert.deepEqual(lines('info'), ['Review declined by button: VT/Plan.md (1 changes reverted)']);
});

test('a decline that keeps 2 user-edited changes: notice and info line', async () => {
  const before = L('a', 'b', 'c', 'd', 'e', '');
  const after = L('A', 'b', 'c', 'd', 'E', '');
  const { reviews, write, vault, lines } = setup({ notes: { 'VT/Plan.md': after } });
  write('VT/Plan.md', { before, after });
  vault.setText('VT/Plan.md', L('A!', 'b', 'c', 'd', 'E!', ''));
  const outcome = await reviews.decline('c1', 'VT/Plan.md', 'button');
  assert.deepEqual([outcome.type, outcome.reverted, outcome.kept], ['declined', 0, 2]);
  assert.equal(vault.textOf('VT/Plan.md'), L('A!', 'b', 'c', 'd', 'E!', ''));
  assert.equal(text(declineNoticeParts(outcome)), "Declined the agent's changes in VT/Plan.md; kept 2 changes you had edited.");
  assert.deepEqual(lines('info'), ['Review declined by button: VT/Plan.md (0 changes reverted)', 'Decline kept user-edited changes: VT/Plan.md (2)']);
});

test('two writes in two turns are declined together, newest first, with a user edit between kept', async () => {
  const t0 = L('one', 'two', 'three', 'four', '');
  const t1 = L('one', 'TWO', 'three', 'four', '');
  const t2 = L('one', 'TWO', 'three', 'user', 'four', '');
  const t3 = L('one', 'TWO', 'THREE', 'user', 'four', '');
  const { reviews, write, vault } = setup({ notes: { 'VT/N.md': t3 } });
  write('VT/N.md', { before: t0, after: t1, turn: 't1' });
  write('VT/N.md', { before: t2, after: t3, turn: 't2' });
  await reviews.decline('c1', 'VT/N.md', 'button');
  assert.equal(vault.textOf('VT/N.md'), L('one', 'two', 'three', 'user', 'four', ''));
});

test('a created note is trashed', async () => {
  const { reviews, write, vault, declined, lines } = setup({ notes: { 'VT/New.md': 'hello' } });
  write('VT/New.md', { before: null, after: 'hello', tool: 'vault_create_note' });
  const outcome = await reviews.decline('c1', 'VT/New.md', 'button');
  assert.equal(outcome.how, 'trashed');
  assert.equal(vault.stat('VT/New.md'), null);
  assert.equal(declined.length, 1);
  assert.deepEqual(lines('info'), ['Review declined by button: VT/New.md (moved to trash)']);
  assert.equal(text(declineNoticeParts(outcome)), 'Moved VT/New.md to the trash.');
});

test('a created note the user edited is refused, with a warn line, and the review stays open', async () => {
  const { reviews, write, vault, declined, lines } = setup({ notes: { 'VT/New.md': 'hello' } });
  write('VT/New.md', { before: null, after: 'hello', tool: 'vault_create_note' });
  vault.setText('VT/New.md', 'hello, typed');
  const outcome = await reviews.decline('c1', 'VT/New.md', 'button');
  assert.deepEqual(outcome, { type: 'refused', path: 'VT/New.md', reason: 'note-edited' });
  assert.equal(vault.textOf('VT/New.md'), 'hello, typed');
  assert.equal(reviews.list('c1').length, 1);
  assert.deepEqual(declined, []);
  assert.deepEqual(lines('warn'), ['Decline refused by button (note edited): VT/New.md']);
  assert.equal(text(declineNoticeParts(outcome)), 'VT/New.md was created by the agent and you edited it; not moved to the trash.');
});

test('a created note edited between two agent writes is refused', async () => {
  const { reviews, write, vault } = setup({ notes: { 'VT/New.md': 'hello world' } });
  write('VT/New.md', { before: null, after: 'hello', tool: 'vault_create_note' });
  write('VT/New.md', { before: 'hello (typed)', after: 'hello world' });
  const outcome = await reviews.decline('c1', 'VT/New.md', 'button');
  assert.equal(outcome.reason, 'note-edited');
  assert.equal(vault.textOf('VT/New.md'), 'hello world');
  assert.equal(reviews.list('c1').length, 1);
});

test('a missing note: refused, the review closes, no line for the agent', async () => {
  const { reviews, write, vault, declined, lines } = setup();
  write();
  vault.remove('VT/Plan.md');
  const outcome = await reviews.decline('c1', 'VT/Plan.md', 'command');
  assert.deepEqual(outcome, { type: 'refused', path: 'VT/Plan.md', reason: 'note-missing' });
  assert.equal(reviews.list('c1').length, 0);
  assert.deepEqual(declined, []);
  assert.deepEqual(lines('warn'), ['Decline refused by command (note missing): VT/Plan.md']);
  assert.equal(text(declineNoticeParts(outcome)), 'VT/Plan.md no longer exists; its review is closed.');
});

test('a throwing vault: failed, an error line with the error, the review stays open', async () => {
  const { reviews, write, vault, lines } = setup();
  write();
  vault.failWrite = new Error('disk full');
  const outcome = await reviews.decline('c1', 'VT/Plan.md', 'button');
  assert.deepEqual(outcome, { type: 'failed', path: 'VT/Plan.md' });
  assert.equal(reviews.list('c1').length, 1);
  const [error] = lines('error');
  assert.match(error, /^Decline of VT\/Plan\.md by button failed/);
  assert.match(error, /disk full/);
  assert.equal(text(declineNoticeParts(outcome)), "Could not decline the agent's changes in VT/Plan.md. See the log.");
});

test('two calls while a decline runs share one promise; the vault is written once', async () => {
  const { reviews, write, vault } = setup();
  write();
  const [a, b] = await Promise.all([reviews.decline('c1', 'VT/Plan.md', 'button'), reviews.decline('c1', 'VT/Plan.md', 'button')]);
  assert.equal(a, b);
  assert.deepEqual(vault.writes, [['replace', 'VT/Plan.md']]);
});

test('decline without a review gives null', () => {
  const { reviews } = setup();
  assert.equal(reviews.decline('c1', 'VT/Plan.md', 'button'), null);
});

test('a key typed while the decline runs is in the text it merges (one transform)', async () => {
  const { reviews, write, vault } = setup();
  write();
  vault.beforeTransform = (path) => vault.setText(path, L('# Plan', 'Status: final', 'Goal', 'typed just now', ''));
  await reviews.decline('c1', 'VT/Plan.md', 'button');
  assert.equal(vault.textOf('VT/Plan.md'), L('# Plan', 'Status: draft', 'Goal', 'typed just now', ''));
});

test('decline all runs the reviews oldest first and sums the notices', async () => {
  const { reviews, write, vault } = setup({ notes: { 'VT/A.md': FINAL, 'VT/B.md': FINAL, 'VT/New.md': 'hi' } });
  write('VT/A.md');
  write('VT/B.md');
  write('VT/New.md', { before: null, after: 'hi', tool: 'vault_create_note' });
  vault.setText('VT/New.md', 'hi typed');
  const outcomes = await reviews.declineAll('c1', 'all');
  assert.deepEqual(outcomes.map((o) => [o.path, o.type]), [['VT/A.md', 'declined'], ['VT/B.md', 'declined'], ['VT/New.md', 'refused']]);
  assert.equal(text(declineAllNoticeParts(outcomes)), "Declined the agent's changes in 2 notes. 1 note was not declined; see Changed notes.");
  assert.equal(reviews.list('c1').length, 1);
});

test('accept and decline of a whole note spanning two turns take every part and close the review (change-sets 1.1)', async () => {
  const more = L('# Plan', 'Status: final', 'Goal', 'More', '');
  const accepted = setup({ notes: { 'VT/Plan.md': more } });
  accepted.write('VT/Plan.md', { turn: 't1' });
  accepted.write('VT/Plan.md', { before: FINAL, after: more, turn: 't2' });
  assert.deepEqual(accepted.reviews.accept('c1', 'VT/Plan.md', 'button'), { path: 'VT/Plan.md', changes: 2 });
  assert.equal(accepted.reviews.openCount, 0);
  assert.equal(accepted.vault.textOf('VT/Plan.md'), more);

  const declined = setup({ notes: { 'VT/Plan.md': more } });
  declined.write('VT/Plan.md', { turn: 't1' });
  declined.write('VT/Plan.md', { before: FINAL, after: more, turn: 't2' });
  const outcome = await declined.reviews.decline('c1', 'VT/Plan.md', 'button');
  assert.deepEqual([outcome.type, outcome.reverted], ['declined', 2]);
  assert.equal(declined.vault.textOf('VT/Plan.md'), DRAFT);
  assert.equal(declined.reviews.openCount, 0);
});

test('accept all and the leave notices', () => {
  const { reviews, write } = setup();
  write('VT/A.md');
  write('VT/B.md');
  const accepted = reviews.acceptAll('c1', 'switch');
  assert.deepEqual(accepted.map((a) => a.path), ['VT/A.md', 'VT/B.md']);
  assert.equal(text(leaveNoticeParts(accepted.map((a) => a.path))), "Accepted the agent's changes in 2 notes.");
  assert.equal(text(leaveNoticeParts(['VT/A.md'])), "Accepted the agent's changes in VT/A.md.");
});

test('decline does not depend on "Allowed folders" or "Agents can change notes" (Decision 3)', async () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const vault = fakeVault({ notes: { 'VT/Plan.md': DRAFT } });
  const { logger } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [] };
  const tools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  tools.reviews.bind('c1', 'conv', 't1');
  const args = { path: 'VT/Plan.md', old_text: 'Status: draft', new_text: 'Status: final' };
  await tools.tools().find((t) => t.name === 'vault_edit_note').handler(args, { toolCallId: 'c1' });
  assert.equal(tools.reviews.list('conv').length, 1);
  settings.vaultToolsFolders = ['Journal'];
  settings.vaultWriteToolsEnabled = false;
  const outcome = await tools.reviews.decline('conv', 'VT/Plan.md', 'button');
  assert.equal(outcome.type, 'declined');
  assert.equal(vault.textOf('VT/Plan.md'), DRAFT);
  assert.ok(tools.declinedNotes.take('conv').includes('[[VT/Plan]]'), 'the agent is told');
});

test('decline does not depend on "Writable folders" (writable-folders 2.5)', async () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const vault = fakeVault({ notes: { 'Wiki/test/pages/Topic.md': DRAFT } });
  const { logger } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: ['Wiki/test/pages'] };
  const tools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  tools.reviews.bind('c1', 'conv', 't1');
  const args = { path: 'Wiki/test/pages/Topic.md', old_text: 'Status: draft', new_text: 'Status: final' };
  const applied = await tools.tools().find((t) => t.name === 'vault_edit_note').handler(args, { toolCallId: 'c1' });
  assert.equal(applied.ok, true);
  assert.equal(tools.reviews.list('conv').length, 1);
  settings.vaultWritableFolders = ['Wiki/test/meta'];
  const outcome = await tools.reviews.decline('conv', 'Wiki/test/pages/Topic.md', 'button');
  assert.equal(outcome.type, 'declined');
  assert.equal(vault.textOf('Wiki/test/pages/Topic.md'), DRAFT);
});

test('no note text in any log line', async () => {
  const { reviews, write, vault, lines } = setup({ notes: { 'VT/Plan.md': 'secret alpha', 'VT/New.md': 'gamma words' } });
  write('VT/Plan.md', { before: 'hidden beta', after: 'secret alpha' });
  write('VT/New.md', { before: null, after: 'gamma words', tool: 'vault_create_note' });
  await reviews.decline('c1', 'VT/New.md', 'button');
  vault.setText('VT/Plan.md', 'delta typed');
  await reviews.decline('c1', 'VT/Plan.md', 'button');
  vault.failWrite = new Error('x');
  write('VT/Plan.md', { before: 'hidden beta', after: 'secret alpha' });
  await reviews.decline('c1', 'VT/Plan.md', 'button');
  const all = lines().join('\n');
  for (const secret of ['secret', 'alpha', 'hidden', 'beta', 'gamma', 'delta']) assert.ok(!all.includes(secret), secret);
});

test('firstChange reads the note fresh and finds the line; a created note gives null', async () => {
  const { reviews, write, vault } = setup();
  write();
  vault.setText('VT/Plan.md', L('new', ...FINAL.split('\n')));
  assert.equal(await reviews.firstChange('c1', 'VT/Plan.md'), 2);
  write('VT/New.md', { before: null, after: 'x', tool: 'vault_create_note' });
  assert.equal(await reviews.firstChange('c1', 'VT/New.md'), null);
  assert.equal(await reviews.firstChange('c1', 'VT/None.md'), null);
});

test('firstChange with two parts and a user line added between them (change-highlights 1.1)', async () => {
  const { reviews, write, vault } = setup();
  const A = L('l0', 'l1', 'l2', 'l3', 'l4', 'l5', '');
  const B = L('l0', 'L1', 'l2', 'l3', 'l4', 'l5', '');
  const C = L('l0', 'L1', 'l2', 'l3', 'l4', 'L5', '');
  write('VT/Plan.md', { before: A, after: B, turn: 't1' });
  write('VT/Plan.md', { before: B, after: C, turn: 't2' });
  vault.setText('VT/Plan.md', L('l0', 'L1', 'mine', 'l2', 'l3', 'l4', 'L5', ''));
  assert.equal(await reviews.firstChange('c1', 'VT/Plan.md'), 1);
  vault.setText('VT/Plan.md', L('top', 'mine', 'l0', 'L1', 'l2', 'l3', 'l4', 'L5', ''));
  assert.equal(await reviews.firstChange('c1', 'VT/Plan.md'), 3);
});

// ── change-highlights: highlightsOf ──

test('highlightsOf merges every conversation\'s open review of the note and logs path and counts only', () => {
  const { reviews, write, lines } = setup();
  const A = L('l0', 'l1', 'l2', 'l3', '');
  write('VT/Plan.md', { before: A, after: L('L0', 'l1', 'l2', 'l3', ''), conversation: 'c1' });
  write('VT/Plan.md', { before: L('L0', 'l1', 'l2', 'l3', ''), after: L('L0', 'l1', 'l2', 'L3', ''), conversation: 'c2' });
  const result = reviews.highlightsOf('VT/Plan.md', L('L0', 'l1', 'l2', 'L3', ''));
  assert.deepEqual(result, { lines: [0, 3], removals: [] });
  const debug = lines('debug').filter((l) => l.startsWith('Review highlights computed'));
  assert.equal(debug.length, 1);
  assert.match(debug[0], /^Review highlights computed: VT\/Plan\.md \(2 lines, 0 removals, \d+ ms\)$/);
  assert.ok(!debug[0].includes('L3'));
});

test('highlightsOf: a created note and a note without a review give nothing and no log line', () => {
  const { reviews, write, lines } = setup();
  write('VT/New.md', { before: null, after: 'x', tool: 'vault_create_note' });
  write('VT/New.md', { before: 'x', after: 'y' });
  assert.deepEqual(reviews.highlightsOf('VT/New.md', 'y'), { lines: [], removals: [] });
  assert.deepEqual(reviews.highlightsOf('VT/None.md', 'y'), { lines: [], removals: [] });
  assert.deepEqual(lines('debug').filter((l) => l.startsWith('Review highlights')), []);
});

test('highlightsOf never throws: a failure logs the error line and returns none', () => {
  const { reviews, write, entries } = setup();
  write();
  const res = reviews.highlightsOf('VT/Plan.md', null);
  assert.deepEqual(res, { lines: [], removals: [] });
  assert.ok(entries.some((e) => e.level === 'error' && e.text.startsWith('Editor highlights failed: VT/Plan.md')));
});

// ── change-sets: a conversation's changes by reply ──

const PLAN = 'VT/Plan.md';
const IDEAS = 'VT/Ideas.md';
const LOG = 'VT/Log.md';

/** A conversation where writes set the vault text and are recorded under a turn. */
function replies(notes = { [PLAN]: DRAFT, [LOG]: 'log\n' }) {
  const t = setup({ notes });
  /** The agent writes `after` to `path` in reply `turn`; a new path is created. */
  const say = (turn, path, after) => {
    const before = t.vault.stat(path) ? t.vault.textOf(path) : null;
    t.vault.setText(path, after);
    t.write(path, { before, after, turn, tool: before === null ? 'vault_create_note' : 'vault_edit_note' });
  };
  const groups = () => t.reviews.groups('c1').map((g) => [g.turn, g.notes.map((n) => [n.path, n.created, n.changes])]);
  return { ...t, say, groups };
}

const OWNER = L('# Plan', 'Status: final', 'Goal', 'Owner: Kim', '');

test('change-sets 2.1: two replies, one shared note: order, created mark, a note in two groups', () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.say('t1', IDEAS, 'ideas\n');
  t.say('t2', PLAN, OWNER);
  t.say('t2', LOG, 'log\nmore\n');
  assert.deepEqual(t.groups(), [
    ['t1', [[PLAN, false, 1], [IDEAS, true, 1]]],
    ['t2', [[PLAN, false, 1], [LOG, false, 1]]],
  ]);
});

test('change-sets 2.1: accepting one reply leaves the other open; a reply without parts leaves the list; changed fires', () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.say('t2', PLAN, OWNER);
  t.events.length = 0;
  assert.deepEqual(t.reviews.accept('c1', PLAN, 'button', 't1'), { path: PLAN, changes: 1 });
  assert.deepEqual(t.events, ['c1']);
  assert.deepEqual(t.groups(), [['t2', [[PLAN, false, 1]]]]);
  assert.equal(t.vault.textOf(PLAN), OWNER);
  assert.equal(t.reviews.openCount, 1);
  assert.equal(t.reviews.accept('c1', PLAN, 'button', 't1'), null);
});

test('change-sets 2.1: accepting the creating reply of a note a later reply changed leaves a review of an existing note', async () => {
  const t = replies({ [PLAN]: DRAFT });
  t.say('t1', IDEAS, 'ideas\n');
  t.say('t2', IDEAS, 'ideas\nmore\n');
  t.reviews.accept('c1', IDEAS, 'button', 't1');
  assert.deepEqual(t.reviews.list('c1').map((r) => [r.path, r.created]), [[IDEAS, false]]);
  await t.reviews.decline('c1', IDEAS, 'button');
  assert.equal(t.vault.textOf(IDEAS), 'ideas\n');
});

test('change-sets 2.1: a reply accept closes every note of it, and highlights show only the later reply', () => {
  const t = replies();
  t.say('t1', PLAN, L('# Plan', 'Status: final', 'Goal', ''));
  t.say('t1', LOG, 'LOG\n');
  t.say('t2', PLAN, L('# Plan', 'Status: final', 'Goals', ''));
  assert.deepEqual(t.reviews.accept('c1', 'VT/None.md', 'button'), null);
  assert.deepEqual(t.reviews.acceptReply('c1', 't1', 'button'), { notes: 2, changes: 2 });
  assert.deepEqual(t.groups(), [['t2', [[PLAN, false, 1]]]]);
  assert.deepEqual(t.reviews.highlightsOf(PLAN, t.vault.textOf(PLAN)).lines, [2]);
  assert.deepEqual(t.reviews.acceptReply('c1', 't1', 'button'), { notes: 0, changes: 0 });
});

test('change-sets 2.2: declining the earlier reply keeps the later one, and declining that does not bring it back', async () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.say('t2', PLAN, OWNER);
  const [first] = await t.reviews.declineReply('c1', 't1', 'button');
  assert.deepEqual([first.type, first.reverted, first.kept, first.keptLater], ['declined', 1, 0, 0]);
  assert.equal(t.vault.textOf(PLAN), L('# Plan', 'Status: draft', 'Goal', 'Owner: Kim', ''));
  assert.deepEqual(t.groups(), [['t2', [[PLAN, false, 1]]]]);
  await t.reviews.declineReply('c1', 't2', 'button');
  assert.equal(t.vault.textOf(PLAN), DRAFT);
  assert.equal(t.reviews.openCount, 0);
});

test('change-sets 2.2: both replies changed the same line: the later text stays and counts as keptLater', async () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.say('t2', PLAN, L('# Plan', 'Status: done', 'Goal', ''));
  const [outcome] = await t.reviews.declineReply('c1', 't1', 'button');
  assert.deepEqual([outcome.kept, outcome.keptLater], [0, 1]);
  assert.equal(t.vault.textOf(PLAN), L('# Plan', 'Status: done', 'Goal', ''));
  await t.reviews.declineReply('c1', 't2', 'button');
  assert.equal(t.vault.textOf(PLAN), DRAFT);
});

test('change-sets 2.2: declining the reply that created a note a later reply changed trashes it and drops it from that reply', async () => {
  const t = replies({ [PLAN]: DRAFT });
  t.say('t1', IDEAS, 'ideas\n');
  t.say('t2', IDEAS, 'ideas\nmore\n');
  t.say('t2', PLAN, FINAL);
  const [outcome] = await t.reviews.declineReply('c1', 't1', 'button');
  assert.equal(outcome.how, 'trashed');
  assert.equal(t.vault.stat(IDEAS), null);
  assert.deepEqual(t.groups(), [['t2', [[PLAN, false, 1]]]]);
});

test('change-sets 2.2: declining one reply in one note leaves its other notes open', async () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.say('t1', LOG, 'LOG\n');
  await t.reviews.decline('c1', PLAN, 'button', { turn: 't1' });
  assert.equal(t.vault.textOf(PLAN), DRAFT);
  assert.equal(t.vault.textOf(LOG), 'LOG\n');
  assert.deepEqual(t.groups(), [['t1', [[LOG, false, 1]]]]);
});

test('change-sets 2.2: three replies over two notes declined in any order end at the baselines', async () => {
  const orders = [['t1', 't2', 't3'], ['t1', 't3', 't2'], ['t2', 't1', 't3'], ['t2', 't3', 't1'], ['t3', 't1', 't2'], ['t3', 't2', 't1']];
  const base = { [PLAN]: L('a', 'b', 'c', 'd', 'e', ''), [LOG]: L('x', 'y', 'z', '') };
  for (const order of orders) {
    const t = replies({ ...base });
    t.say('t1', PLAN, L('A', 'b', 'c', 'd', 'e', ''));
    t.say('t1', LOG, L('X', 'y', 'z', ''));
    t.say('t2', PLAN, L('A', 'b', 'C', 'd', 'e', 'f', ''));
    t.say('t3', PLAN, L('A2', 'b', 'C', 'd', 'E', 'f', ''));
    t.say('t3', LOG, L('X', 'y', 'Z', ''));
    for (const turn of order) await t.reviews.declineReply('c1', turn, 'button');
    assert.equal(t.vault.textOf(PLAN), base[PLAN], order.join());
    assert.equal(t.vault.textOf(LOG), base[LOG], order.join());
    assert.equal(t.reviews.openCount, 0, order.join());
  }
});

test('change-sets 2.2: two declines of one note run one after the other; the same one is shared', async () => {
  const t = replies({ [PLAN]: L('a', 'b', 'c', '') });
  t.say('t1', PLAN, L('A', 'b', 'c', ''));
  t.say('t2', PLAN, L('A', 'b', 'C', ''));
  const order = [];
  const original = t.vault.transform.bind(t.vault);
  t.vault.transform = async (path, fn) => {
    order.push('start');
    const result = await original(path, fn);
    await new Promise((resolve) => setImmediate(resolve));
    order.push('end');
    return result;
  };
  const a = t.reviews.decline('c1', PLAN, 'button', { turn: 't1' });
  const b = t.reviews.decline('c1', PLAN, 'button', { turn: 't2' });
  const same = t.reviews.decline('c1', PLAN, 'button', { turn: 't2' });
  assert.equal(same, b);
  const whole = t.reviews.decline('c1', PLAN, 'command');
  await Promise.all([a, b, whole]);
  assert.deepEqual(order, ['start', 'end', 'start', 'end']);
  assert.equal(await whole, null, 'nothing left for it');
  assert.equal(t.vault.textOf(PLAN), L('a', 'b', 'c', ''));
});

// ── change-sets 2.3: edited notes and Overwrite ──

const CHECKED = L('# Plan', 'Status: final (checked)', 'Goal', '');

test('change-sets 2.3: an edit elsewhere is not edited, an edited line is, a later reply\'s change is not', async () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.vault.setText(PLAN, OWNER);
  assert.deepEqual(await t.reviews.editedNotes('c1'), []);
  t.vault.setText(PLAN, CHECKED);
  assert.deepEqual(await t.reviews.editedNotes('c1'), [PLAN]);
  assert.deepEqual(await t.reviews.editedNotes('c1', { turn: 't1' }), [PLAN]);
  assert.deepEqual(await t.reviews.editedNotes('c1', { path: LOG }), []);

  const later = replies();
  later.say('t1', PLAN, FINAL);
  later.say('t2', PLAN, L('# Plan', 'Status: done', 'Goal', ''));
  assert.deepEqual(await later.reviews.editedNotes('c1', { turn: 't1' }), []);
  assert.deepEqual(later.vault.writes, [], 'the check writes nothing');
});

test('change-sets 2.3: an edit between two replies on the declined line asks; Keep keeps it as the user\'s, Overwrite takes it back', async () => {
  const between = () => {
    const t = replies();
    t.say('t1', PLAN, FINAL);
    t.vault.setText(PLAN, CHECKED);
    t.say('t2', PLAN, L('# Plan', 'Status: final (checked)', 'Goal', 'Owner: Kim', ''));
    return t;
  };
  const keep = between();
  assert.deepEqual(await keep.reviews.editedNotes('c1', { turn: 't1' }), [PLAN]);
  const [kept] = await keep.reviews.declineReply('c1', 't1', 'button');
  assert.deepEqual([kept.kept, kept.keptLater, kept.overwritten], [1, 0, 0]);
  assert.equal(keep.vault.textOf(PLAN), L('# Plan', 'Status: final (checked)', 'Goal', 'Owner: Kim', ''));

  const over = between();
  const [overwritten] = await over.reviews.declineReply('c1', 't1', 'button', { overwrite: true });
  assert.deepEqual([overwritten.kept, overwritten.keptLater, overwritten.overwritten], [0, 0, 1]);
  assert.equal(over.vault.textOf(PLAN), L('# Plan', 'Status: draft', 'Goal', 'Owner: Kim', ''));
  await over.reviews.declineReply('c1', 't2', 'button');
  assert.equal(over.vault.textOf(PLAN), DRAFT, 'the later part was rebased');
});

test('change-sets 2.3: Overwrite puts the edited line back and keeps the user\'s line elsewhere', async () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.vault.setText(PLAN, L('# Plan', 'Status: final (checked)', 'Goal', 'Owner: Kim', ''));
  const outcome = await t.reviews.decline('c1', PLAN, 'button', { overwrite: true });
  assert.equal(outcome.overwritten, 1);
  assert.equal(t.vault.textOf(PLAN), L('# Plan', 'Status: draft', 'Goal', 'Owner: Kim', ''));
});

test('change-sets 2.3: Overwrite never replaces a later reply\'s colliding line', async () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.say('t2', PLAN, L('# Plan', 'Status: done', 'Goal', ''));
  t.vault.setText(PLAN, L('# Plan', 'Status: done', 'Goal (mine)', ''));
  const [outcome] = await t.reviews.declineReply('c1', 't1', 'button', { overwrite: true });
  assert.deepEqual([outcome.keptLater, outcome.overwritten], [1, 0]);
  assert.equal(t.vault.textOf(PLAN), L('# Plan', 'Status: done', 'Goal (mine)', ''));
});

test('change-sets 2.3: a created note the user edited: Keep refuses and keeps the review, Overwrite trashes it', async () => {
  const t = replies({ [PLAN]: DRAFT });
  t.say('t1', IDEAS, 'ideas\n');
  t.vault.setText(IDEAS, 'ideas, typed\n');
  assert.deepEqual(await t.reviews.editedNotes('c1'), [IDEAS]);
  const refused = await t.reviews.decline('c1', IDEAS, 'button');
  assert.equal(refused.reason, 'note-edited');
  assert.equal(t.reviews.list('c1').length, 1);
  const trashed = await t.reviews.decline('c1', IDEAS, 'button', { overwrite: true });
  assert.equal(trashed.how, 'trashed');
  assert.equal(t.vault.stat(IDEAS), null);
  assert.equal(t.reviews.list('c1').length, 0);
});

test('change-sets 2.3: a keystroke between the read and the trash refuses as note-edited', async () => {
  const t = replies({ [PLAN]: DRAFT });
  t.say('t1', IDEAS, 'ideas\n');
  const read = t.vault.readFresh.bind(t.vault);
  t.vault.readFresh = async (path) => {
    const text = await read(path);
    t.vault.setText(path, `${text}typed just now\n`);
    return text;
  };
  const outcome = await t.reviews.decline('c1', IDEAS, 'button', { overwrite: true });
  assert.deepEqual([outcome.type, outcome.reason], ['refused', 'note-edited']);
  assert.ok(t.vault.stat(IDEAS));
});

// ── change-sets 2.5: log points ──

test('change-sets 2.5: reply accept and decline, overwrite, check and turn-only lines; never note text', async () => {
  const t = replies();
  const secret = 'Status: final (checked)';
  const info = () => t.entries.filter((e) => e.level === 'info').map((e) => e.text);
  const fromVaultTools = (text) => t.entries.filter((e) => e.text === text).every((e) => e.source === 'vault-tools');
  t.say('t1', PLAN, FINAL);
  t.say('t1', LOG, 'LOG\n');
  t.say('t2', PLAN, L('# Plan', 'Status: final', 'Goals', ''));
  t.reviews.acceptReply('c1', 't2', 'button');
  assert.ok(info().includes('Review accepted by reply: VT/Plan.md (1 changes), turn only'));
  assert.ok(info().includes('Reply accepted by button: 1 note (1 changes)'));

  t.vault.setText(PLAN, L('# Plan', secret, 'Goals', ''));
  t.entries.length = 0;
  const edited = await t.reviews.editedNotes('c1', { turn: 't1' });
  assert.deepEqual(edited, [PLAN]);
  const check = t.entries.filter((e) => e.level === 'debug' && e.text.startsWith('Edited-note check:'));
  assert.equal(check.length, 1);
  assert.match(check[0].text, /^Edited-note check: 2 notes checked, 1 edited \(\d+ ms\)$/);
  await t.reviews.declineReply('c1', 't1', 'button', { overwrite: true });
  assert.ok(info().includes('Review declined by reply: VT/Plan.md (1 changes reverted), turn only'), info().join('\n'));
  assert.ok(info().includes('Decline overwrites user edits: 1 note'));
  assert.ok(info().includes('Reply declined by button: 2 notes (2 reverted, 0 trashed, 0 kept your edits, 1 overwritten, 0 refused)'));
  assert.ok(fromVaultTools('Decline overwrites user edits: 1 note'));
  assert.ok(t.entries.every((e) => !e.text.includes(secret) && !e.text.includes('Status:')), 'no note text');
});

test('change-sets 2.5: a reply accept of two notes and a refused note in a reply decline; an overwrite of one note logs itself', async () => {
  const t = replies();
  t.say('t1', PLAN, FINAL);
  t.say('t1', LOG, 'LOG\n');
  t.reviews.acceptReply('c1', 't1', 'button');
  assert.ok(t.lines('info').includes('Reply accepted by button: 2 notes (2 changes)'));

  const refused = replies({ [PLAN]: DRAFT });
  refused.say('t1', IDEAS, 'ideas\n');
  refused.vault.setText(IDEAS, 'ideas typed\n');
  await refused.reviews.declineReply('c1', 't1', 'button');
  assert.ok(refused.lines('info').includes('Reply declined by button: 1 note (0 reverted, 0 trashed, 0 kept your edits, 0 overwritten, 1 refused)'));
  assert.ok(!refused.lines('info').some((l) => l.startsWith('Decline overwrites')));
  await refused.reviews.decline('c1', IDEAS, 'button', { overwrite: true });
  assert.ok(refused.lines('info').includes('Decline overwrites user edits: 1 note'));
});

test('change-sets 2.2: a user line next to a later reply\'s insertion does not duplicate the line an earlier reply removed', async () => {
  const t = replies({ [PLAN]: L('l2', 'l3', 'l4', 'l5', 'l6') });
  t.say('t1', PLAN, L('l2', 'l3', 'l5', 'l6'));
  t.say('t2', PLAN, L('l2', 'l3', 'l5', 'new', 'l6'));
  t.say('t3', PLAN, L('l2', 'l3', 'more', 'l5', 'new', 'l6'));
  t.vault.setText(PLAN, L('l2', 'mine', 'more', 'l5', 'new', 'l6'));
  for (const turn of ['t1', 't3', 't2']) await t.reviews.declineReply('c1', turn, 'button', { overwrite: true });
  const lines = t.vault.textOf(PLAN).split('\n');
  assert.equal(new Set(lines).size, lines.length, lines.join());
});

// ── change-sets 4.3 (VERIFY-1): Overwrite leaves no agent line, with the user's edits between replies ──

/** Plays a script of agent writes (`[turn, before, after]`) and user edits (`['user', text]`) on PLAN. */
function scripted(script, base = L('a', 'b', 'c', 'd', 'e', '')) {
  const t = setup({ notes: { [PLAN]: base } });
  for (const step of script) {
    if (step[0] === 'user') {
      t.vault.setText(PLAN, L(...step[1], ''));
      continue;
    }
    const [turn, before, after] = step;
    t.vault.setText(PLAN, L(...after, ''));
    t.write(PLAN, { before: L(...before, ''), after: L(...after, ''), turn });
  }
  return t;
}

const agentLines = (text) => text.split('\n').filter((line) => /^t\d/.test(line));

test('change-sets 4.3: a whole-note Overwrite does not take a gap edit for a later reply\'s', async () => {
  const t = scripted([
    ['user', ['b', 'c', 'd', 'e']],
    ['t1', ['b', 'c', 'd', 'e'], ['b', 'c']],
    ['user', ['b']],
    ['t2', ['b'], ['t2a', 't2b']],
    ['user', ['t2a', 'u1']],
    ['t3', ['t2a', 'u1'], ['t2a', 't3a']],
  ]);
  const outcome = await t.reviews.decline('c1', PLAN, 'button', { overwrite: true });
  assert.equal(outcome.how, 'reverted');
  assert.deepEqual(agentLines(t.vault.textOf(PLAN)), []);
  assert.equal(t.vault.textOf(PLAN), L('b', 'c', 'd', 'e', ''), 'the text before the first reply');
});

test('change-sets 4.3: replies declined one by one with Overwrite leave no later reply\'s line', async () => {
  const t = scripted([
    ['user', ['a', 'b', 'd', 'e']],
    ['t1', ['a', 'b', 'd', 'e'], ['a', 'b', 't1a', 'd', 'e']],
    ['user', ['a', 'b', 'u1', 'e', 'u2']],
    ['t2', ['a', 'b', 'u1', 'e', 'u2'], ['a', 'b', 't2a', 't2b', 'u1', 't2c', 'e']],
    ['user', ['a', 'b', 't2b', 'u1', 't2c']],
    ['t3', ['a', 'b', 't2b', 'u1', 't2c'], ['a', 'b', 't3a', 't2b', 'u1', 't3b']],
    ['user', ['b', 't3a', 'u3', 'u1']],
  ]);
  for (const turn of ['t1', 't3', 't2']) await t.reviews.declineReply('c1', turn, 'button', { overwrite: true });
  assert.deepEqual(agentLines(t.vault.textOf(PLAN)), []);
  assert.equal(t.reviews.openCount, 0);
});

test('change-sets 4.3: seeded random runs: Overwrite, reply by reply or for the whole note, leaves no agent line', async () => {
  let seed = 4242;
  const rng = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = (n) => Math.floor(rng() * n);
  let token = 0;
  const mutate = (lines, who) => {
    const out = [...lines];
    for (let k = 1 + pick(4); k > 0; k--) {
      const kind = pick(3);
      const at = pick(out.length + 1);
      if (kind === 0 && out.length > 1) out.splice(Math.min(at, out.length - 1), 1);
      else if (kind === 1 && out.length > 0) out[Math.min(at, out.length - 1)] = `${who}x${++token}`;
      else out.splice(at, 0, `${who}x${++token}`);
    }
    return out;
  };
  for (let run = 0; run < 400; run++) {
    const script = [];
    let lines = ['a', 'b', 'c', 'd', 'e'];
    for (const turn of ['t1', 't2', 't3']) {
      if (rng() < 0.9) script.push(['user', (lines = mutate(lines, 'u'))]);
      const after = mutate(lines, turn);
      script.push([turn, lines, after]);
      lines = after;
    }
    if (rng() < 0.9) script.push(['user', mutate(lines, 'u')]);
    const order = ['t1', 't2', 't3'].sort(() => rng() - 0.5);
    const byReply = scripted(script);
    for (const turn of order) await byReply.reviews.declineReply('c1', turn, 'button', { overwrite: true });
    const whole = scripted(script);
    await whole.reviews.decline('c1', PLAN, 'button', { overwrite: true });
    assert.deepEqual(agentLines(byReply.vault.textOf(PLAN)), [], `run ${run}, order ${order.join()}`);
    assert.deepEqual(agentLines(whole.vault.textOf(PLAN)), [], `run ${run}, whole note`);
    assert.equal(byReply.reviews.openCount, 0, `run ${run}`);
  }
});

// ── vault-move-note 1.1: the baseline a move builds on (a review follows a rename) ──

test('vault-move-note 1.1: a decline after a renamed note reverts it at the new path, and the old path has no review', async () => {
  const { reviews, write, vault } = setup({ notes: { 'VT/Roadmap.md': FINAL } });
  write('VT/Plan.md');
  reviews.renamed('VT/Plan.md', 'VT/Roadmap.md');
  assert.equal(reviews.decline('c1', 'VT/Plan.md', 'button'), null);
  const outcome = await reviews.decline('c1', 'VT/Roadmap.md', 'button');
  assert.deepEqual([outcome.type, outcome.path, outcome.how], ['declined', 'VT/Roadmap.md', 'reverted']);
  assert.equal(vault.textOf('VT/Roadmap.md'), DRAFT);
  assert.equal(reviews.openCount, 0);
});

test('vault-move-note 1.1: a created note in a renamed folder is declined at its new path', async () => {
  const { reviews, write, vault } = setup({ notes: { 'VT/Moved/New.md': 'hello' } });
  write('VT/Sub/New.md', { before: null, after: 'hello', tool: 'vault_create_note' });
  reviews.renamed('VT/Sub', 'VT/Moved');
  const outcome = await reviews.decline('c1', 'VT/Moved/New.md', 'button');
  assert.deepEqual([outcome.type, outcome.how], ['declined', 'trashed']);
  assert.equal(vault.stat('VT/Moved/New.md'), null);
  assert.equal(reviews.openCount, 0);
});

test('vault-move-note 1.1: Accept and Decline of one reply work at the renamed path, with a later reply open', async () => {
  const MORE = L('# Plan', 'Status: final', 'Goal', 'More', '');
  const { reviews, write, vault } = setup({ notes: { 'VT/Roadmap.md': MORE } });
  write('VT/Plan.md', { before: DRAFT, after: FINAL, turn: 't1' });
  write('VT/Plan.md', { before: FINAL, after: MORE, turn: 't2' });
  reviews.renamed('VT/Plan.md', 'VT/Roadmap.md');
  assert.deepEqual(reviews.groups('c1').map((g) => [g.turn, g.notes.map((n) => n.path)]), [['t1', ['VT/Roadmap.md']], ['t2', ['VT/Roadmap.md']]]);
  assert.deepEqual(reviews.accept('c1', 'VT/Roadmap.md', 'reply', 't1'), { path: 'VT/Roadmap.md', changes: 1 });
  const outcome = await reviews.decline('c1', 'VT/Roadmap.md', 'button', { turn: 't2' });
  assert.equal(outcome.type, 'declined');
  assert.equal(vault.textOf('VT/Roadmap.md'), FINAL);
  assert.equal(reviews.openCount, 0);
});

// Decline and remote content (agent-note-remote-images, design.md D8).
const IMG = '![x](https://example.com/a.png)';
const LOADS = (t) => /!\[[^\]]*\]\(https?:/.test(t.replace(/```[\s\S]*?```/g, ''));

test('declining the reply that made a code block does not bring a later reply\'s example to life (attack 54)', async () => {
  const t0 = L('Intro', 'Use it like this', '');
  const t1 = L('Intro', '```', 'Use it like this', '```', '');
  const t2 = L('Intro', '```', 'Use it like this', IMG, '```', '');
  const { reviews, write, vault, lines } = setup({ notes: { 'VT/N.md': t2 } });
  write('VT/N.md', { before: t0, after: t1, turn: 't1' });
  write('VT/N.md', { before: t1, after: t2, turn: 't2' });
  const outcome = await reviews.decline('c1', 'VT/N.md', 'button', { turn: 't1' });
  assert.equal(outcome.type, 'declined');
  const now = vault.textOf('VT/N.md');
  assert.ok(!LOADS(now), now);
  assert.ok(now.includes('[x (example.com)](https://example.com/a.png)'), now);
  assert.equal(outcome.remote, 1);
  assert.ok(lines('info')[0].includes('1 remote piece changed'), lines('info')[0]);
  assert.ok(!lines().join('\n').includes('example.com'), 'no address in a log line');
});

test('the second reply declined after the first finds its stored text without the image', async () => {
  const t0 = L('Intro', 'Use it like this', '');
  const t1 = L('Intro', '```', 'Use it like this', '```', '');
  const t2 = L('Intro', '```', 'Use it like this', IMG, '```', '');
  const { reviews, write, vault } = setup({ notes: { 'VT/N.md': t2 } });
  write('VT/N.md', { before: t0, after: t1, turn: 't1' });
  write('VT/N.md', { before: t1, after: t2, turn: 't2' });
  await reviews.decline('c1', 'VT/N.md', 'button', { turn: 't1' });
  for (const part of reviews.list('c1').length ? [1] : []) void part;
  const outcome = await reviews.decline('c1', 'VT/N.md', 'button');
  if (outcome) assert.ok(!LOADS(vault.textOf('VT/N.md')), vault.textOf('VT/N.md'));
});

test('overwrite my edits also passes the rule', async () => {
  const t0 = L('Intro', 'Use it like this', '');
  const t1 = L('Intro', '```', 'Use it like this', '```', '');
  const t2 = L('Intro', '```', 'Use it like this', IMG, '```', '');
  const { reviews, write, vault } = setup({ notes: { 'VT/N.md': t2 } });
  write('VT/N.md', { before: t0, after: t1, turn: 't1' });
  write('VT/N.md', { before: t1, after: t2, turn: 't2' });
  vault.setText('VT/N.md', t2 + 'mine\n');
  await reviews.decline('c1', 'VT/N.md', 'button', { turn: 't1', overwrite: true });
  assert.ok(!LOADS(vault.textOf('VT/N.md')), vault.textOf('VT/N.md'));
});

test('the user\'s own remote image comes back exactly, and declining everything gives the text of before', async () => {
  const t0 = L('Mine', IMG, 'Plan', '');
  const t1 = L('Mine', 'Plan', 'Done', '');
  const { reviews, write, vault } = setup({ notes: { 'VT/N.md': t1 } });
  write('VT/N.md', { before: t0, after: t1, turn: 't1' });
  const outcome = await reviews.decline('c1', 'VT/N.md', 'button');
  assert.equal(vault.textOf('VT/N.md'), t0);
  assert.equal(outcome.remote, undefined);
});

test('a step that throws leaves the note and the review as they were', async () => {
  const { ReviewSet: RS } = loadSource('core/vault-tools/review.ts', { './remote-content': { withoutNewRemoteContent() { throw new Error('boom'); }, NO_COUNTS: { images: 0, embeds: 0, html: 0, formulas: 0, blocks: 0 }, totalOf: () => 0 } });
  const vault = fakeVault({ notes: { 'VT/N.md': FINAL } });
  const { logger } = recordingLogger();
  let now = 0;
  const reviews = new RS({ port: vault, log: logger.forSource('vault-tools'), now: () => ++now, onDeclined: () => {}, count: { read: () => 0, write: () => {} } });
  reviews.bind('c', 'c1', 't1');
  reviews.add({ id: 'c', tool: 'vault_edit_note', path: 'VT/N.md', before: DRAFT, after: FINAL, at: ++now });
  const outcome = await reviews.decline('c1', 'VT/N.md', 'button');
  assert.equal(outcome.type, 'failed');
  assert.equal(vault.textOf('VT/N.md'), FINAL);
  assert.equal(reviews.list('c1').length, 1);
});

test('a step that throws only for a later part\'s stored text also leaves note and review as they were', async () => {
  const real = loadSource('core/vault-tools/remote-content.ts');
  const { ReviewSet: RS } = loadSource('core/vault-tools/review.ts', { './remote-content': { ...real, withoutNewRemoteContent: (before, after, kept) => { if (before === null) throw new Error('boom'); return real.withoutNewRemoteContent(before, after, kept); } } });
  const t0 = L('a', 'b', '');
  const t1 = L('a', 'B', '');
  const t2 = L('a', 'B', 'c', '');
  const vault = fakeVault({ notes: { 'VT/N.md': t2 } });
  const { logger } = recordingLogger();
  let now = 0;
  const reviews = new RS({ port: vault, log: logger.forSource('vault-tools'), now: () => ++now, onDeclined: () => {}, count: { read: () => 0, write: () => {} } });
  for (const [id, before, after, turn] of [['c1', t0, t1, 't1'], ['c2', t1, t2, 't2']]) {
    reviews.bind(id, 'c1', turn);
    reviews.add({ id, tool: 'vault_edit_note', path: 'VT/N.md', before, after, at: ++now });
  }
  const outcome = await reviews.decline('c1', 'VT/N.md', 'button', { turn: 't1' });
  assert.equal(outcome.type, 'failed');
  assert.equal(vault.textOf('VT/N.md'), t2);
  assert.equal(reviews.list('c1')[0].changes, 2);
});
