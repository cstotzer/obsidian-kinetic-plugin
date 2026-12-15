// The notices of declines (src/core/vault-tools/review-notices.ts): change-sets design.md D6.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { declineNoticeParts, declineAllNoticeParts, declineReplyNoticeParts } = loadSource('core/vault-tools/review-notices.ts');
const { ReviewSet } = loadSource('core/vault-tools/review.ts');

const text = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.note)).join('');
const declined = (path, over = {}) => ({ type: 'declined', path, how: 'reverted', reverted: 1, kept: 0, keptLater: 0, overwritten: 0, ...over });
const L = (...lines) => lines.join('\n');

test('a note\'s notice adds the user\'s kept edits, a later reply\'s changes and the overwrite', () => {
  assert.equal(text(declineNoticeParts(declined('A.md'))), "Declined the agent's changes in A.md.");
  assert.equal(text(declineNoticeParts(declined('A.md', { overwritten: 1 }))), "Declined the agent's changes in A.md; overwrote your edits.");
  assert.equal(
    text(declineNoticeParts(declined('A.md', { kept: 1, keptLater: 2 }))),
    "Declined the agent's changes in A.md; kept 1 change you had edited; kept 2 changes a later reply made."
  );
  assert.equal(text(declineNoticeParts(declined('I.md', { how: 'trashed' }))), 'Moved I.md to the trash.');
});

test('a reply\'s notice has its sentences in order, each only when it applies, notes as links', () => {
  const parts = declineReplyNoticeParts([
    declined('A.md', { kept: 1 }),
    declined('B.md', { overwritten: 1, keptLater: 1 }),
    declined('C.md', { how: 'trashed' }),
    { type: 'refused', path: 'D.md', reason: 'note-edited' },
    { type: 'failed', path: 'E.md' },
    { type: 'refused', path: 'F.md', reason: 'note-missing' },
  ]);
  assert.equal(
    text(parts),
    "Declined this reply's changes in 3 notes. Moved C.md to the trash. Kept your edits in A.md. Overwrote your edits in B.md. 1 change stayed because a later reply made it. 2 notes were not declined; see Changed notes."
  );
  assert.deepEqual(parts.filter((p) => typeof p !== 'string'), [{ note: 'C.md' }, { note: 'A.md' }, { note: 'B.md' }]);
  assert.equal(parts.filter((p) => typeof p === 'string').join('').includes('.md'), false, 'no path in the text');
});

test('a reply\'s notice names up to three notes, then how many more', () => {
  const trashed = (n) => text(declineReplyNoticeParts(['a', 'b', 'c', 'd', 'e'].slice(0, n).map((p) => declined(p, { how: 'trashed' }))));
  assert.match(trashed(2), /Moved a and b to the trash\./);
  assert.match(trashed(3), /Moved a, b and c to the trash\./);
  assert.match(trashed(5), /Moved a, b, c and 2 more to the trash\./);
});

test('nothing declined', () => {
  assert.equal(text(declineReplyNoticeParts([])), 'No agent changes to decline.');
  assert.equal(text(declineReplyNoticeParts([{ type: 'refused', path: 'F.md', reason: 'note-missing' }])), 'No agent changes to decline.');
});

test('Decline all adds the overwrite sentence by count', () => {
  assert.equal(
    text(declineAllNoticeParts([declined('A.md', { overwritten: 2 }), declined('B.md')])),
    "Declined the agent's changes in 2 notes. Overwrote your edits in 1 note."
  );
});

test('an edit between two replies, kept: the notice says the user\'s edit stayed, not a later reply\'s', async () => {
  const draft = L('Status: draft', '');
  const checked = L('Status: final (checked)', '');
  const vault = fakeVault({ notes: { 'P.md': L('Status: final (checked)', 'Owner: Kim', '') } });
  const { logger } = recordingLogger();
  const reviews = new ReviewSet({ port: vault, log: logger.forSource('vault-tools') });
  const write = (id, turn, before, after) => {
    reviews.bind(id, 'c1', turn);
    reviews.add({ id, tool: 'vault_edit_note', path: 'P.md', before, after, at: Number(id) });
  };
  write('1', 't1', draft, L('Status: final', ''));
  write('2', 't2', checked, L('Status: final (checked)', 'Owner: Kim', ''));
  const outcomes = await reviews.declineReply('c1', 't1', 'button');
  const notice = text(declineReplyNoticeParts(outcomes));
  assert.equal(notice, "Declined this reply's changes in 1 note. Kept your edits in P.md.");
});

// ── moves (vault-move-note design.md D12) ──

const back = { since: false, later: false, failed: false, back: { from: 'Projects/Plan.md', to: 'Inbox/Plan.md' } };
const noMoves = { since: false, later: false, failed: false };

test('a note\'s notice for a move: moved back, with text, taken place, moved again, later reply', () => {
  assert.equal(text(declineNoticeParts(declined('Projects/Plan.md', { reverted: 0, moves: back }))), 'Moved Inbox/Plan.md back to Inbox.');
  assert.equal(
    text(declineNoticeParts(declined('Projects/Plan.md', { moves: back }))),
    "Declined the agent's changes in Inbox/Plan.md and moved it back to Inbox."
  );
  assert.equal(
    text(declineNoticeParts(declined('Plan.md', { reverted: 0, moves: { ...back, back: { from: 'Plan.md', to: 'Notes/Plan.md' } } }))),
    'Moved Notes/Plan.md back to Notes.'
  );
  assert.equal(
    text(declineNoticeParts(declined('Projects/Plan.md', { reverted: 0, moves: { ...noMoves, taken: 'Inbox/Plan.md' } }))),
    'Projects/Plan.md was not moved back: Inbox/Plan.md exists.'
  );
  assert.equal(
    text(declineNoticeParts(declined('Projects/Plan.md', { reverted: 0, moves: { ...noMoves, since: true } }))),
    'Projects/Plan.md was moved again since, so it stays here.'
  );
  assert.equal(
    text(declineNoticeParts(declined('Projects/Plan.md', { reverted: 0, moves: { ...noMoves, later: true } }))),
    'Projects/Plan.md stays here because a later reply moved it.'
  );
  assert.equal(
    text(declineNoticeParts(declined('Projects/Plan.md', { reverted: 0, moves: { ...noMoves, failed: true } }))),
    'Projects/Plan.md could not be moved back. See the log.'
  );
});

test('a reply\'s and the all notice say the moves, notes as links', () => {
  const outcomes = [
    declined('A.md', { reverted: 0, moves: { ...back, back: { from: 'A.md', to: 'In/A.md' } } }),
    declined('B.md', { reverted: 0, moves: { ...noMoves, taken: 'In/B.md' } }),
    declined('C.md', { reverted: 0, moves: { ...noMoves, since: true } }),
    declined('D.md'),
  ];
  const reply = declineReplyNoticeParts(outcomes);
  assert.equal(
    text(reply),
    "Declined this reply's changes in 1 note. Moved In/A.md back. B.md was not moved back: its old place is taken; see Changed notes. 1 note was moved again since, so it stays where it is."
  );
  assert.ok(reply.some((p) => p.note === 'In/A.md'));
  const all = text(declineAllNoticeParts(outcomes));
  assert.match(all, /Moved 1 note back\./);
  assert.match(all, /1 note was not moved back; see Changed notes\./);
  assert.match(all, /1 note was moved again since, so it stays where it is\./);
});

test('a reply\'s notice does not say a place is taken when the move back failed (vault-move-note 6.4)', () => {
  const reply = declineReplyNoticeParts([declined('B.md', { reverted: 0, moves: { ...noMoves, failed: true } })]);
  assert.equal(text(reply), 'B.md could not be moved back. See the log.');
});
