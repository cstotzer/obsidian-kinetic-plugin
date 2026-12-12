// The three-way revert (turn-review, Decision 1 and F1): an agent write goes
// back, the user's own edits stay.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { revertWrite, changeCount, firstChangeLine } = loadSource('core/vault-tools/three-way.ts');

const L = (...lines) => lines.join('\n');
const before = L('# Plan', 'Status: draft', 'Goal', 'Notes', '');
const after = L('# Plan', 'Status: final', 'Goal', 'Notes', '');

test('an agent line is reverted while a user line elsewhere stays', () => {
  const current = L('# Plan', 'Status: final', 'Goal', 'Notes', 'Owner: Kim', '');
  const r = revertWrite(current, { before, after });
  assert.equal(r.text, L('# Plan', 'Status: draft', 'Goal', 'Notes', 'Owner: Kim', ''));
  assert.deepEqual([r.reverted, r.kept], [1, 0]);
});

test('a user edit on the agent line stays and counts as kept', () => {
  const current = L('# Plan', 'Status: final (checked)', 'Goal', 'Notes', '');
  const r = revertWrite(current, { before, after });
  assert.equal(r.text, current);
  assert.deepEqual([r.reverted, r.kept], [0, 1]);
});

test('F1: a user line directly above the agent line stays, the agent line is reverted', () => {
  const r = revertWrite(L('# Plan', 'Owner: Kim', 'Status: final', 'Goal', 'Notes', ''), { before, after });
  assert.equal(r.text, L('# Plan', 'Owner: Kim', 'Status: draft', 'Goal', 'Notes', ''));
  assert.deepEqual([r.reverted, r.kept], [1, 0]);
});

test('F1: a user line directly below the agent line stays, the agent line is reverted', () => {
  const r = revertWrite(L('# Plan', 'Status: final', 'Owner: Kim', 'Goal', 'Notes', ''), { before, after });
  assert.equal(r.text, L('# Plan', 'Status: draft', 'Owner: Kim', 'Goal', 'Notes', ''));
  assert.deepEqual([r.reverted, r.kept], [1, 0]);
});

test('F1: a user line deleted directly next to the agent line stays deleted, the agent line is reverted', () => {
  const r = revertWrite(L('# Plan', 'Status: final', 'Notes', ''), { before, after });
  assert.equal(r.text, L('# Plan', 'Status: draft', 'Notes', ''));
  assert.deepEqual([r.reverted, r.kept], [1, 0]);
  const above = revertWrite(L('Status: final', 'Goal', 'Notes', ''), { before, after });
  assert.equal(above.text, L('Status: draft', 'Goal', 'Notes', ''));
  assert.deepEqual([above.reverted, above.kept], [1, 0]);
});

test('F1: an agent deletion at the same place as a user insertion counts as kept', () => {
  const b = L('A', 'B', 'C', '');
  const a = L('A', 'C', '');
  const r = revertWrite(L('A', 'Mine', 'C', ''), { before: b, after: a });
  assert.equal(r.text, L('A', 'Mine', 'C', ''));
  assert.deepEqual([r.reverted, r.kept], [0, 1]);
});

test('an agent deletion is restored when the user edited elsewhere', () => {
  const b = L('A', 'B', 'C', 'D', '');
  const a = L('A', 'C', 'D', '');
  const r = revertWrite(L('A', 'C', 'D', 'Mine', ''), { before: b, after: a });
  assert.equal(r.text, L('A', 'B', 'C', 'D', 'Mine', ''));
  assert.deepEqual([r.reverted, r.kept], [1, 0]);
});

test('a line the user already put back counts as reverted and changes nothing', () => {
  const r = revertWrite(before, { before, after });
  assert.equal(r.text, before);
  assert.deepEqual([r.reverted, r.kept], [1, 0]);
});

test('two writes are reverted newest first, with a user edit between them kept (Decision 6)', () => {
  const t0 = L('one', 'two', 'three', 'four', '');
  const t1 = L('one', 'TWO', 'three', 'four', ''); // agent write 1
  const t2 = L('one', 'TWO', 'three', 'user', 'four', ''); // the user added a line
  const t3 = L('one', 'TWO', 'THREE', 'user', 'four', ''); // agent write 2
  let text = revertWrite(t3, { before: t2, after: t3 }).text;
  assert.equal(text, t2);
  text = revertWrite(text, { before: t0, after: t1 }).text;
  assert.equal(text, L('one', 'two', 'three', 'user', 'four', ''));
});

test('CRLF text round-trips byte for byte', () => {
  const crlf = (s) => s.split('\n').join('\r\n');
  const r = revertWrite(crlf(L('# Plan', 'Status: final', 'Goal', 'Notes', 'Owner: Kim', '')), { before: crlf(before), after: crlf(after) });
  assert.equal(r.text, crlf(L('# Plan', 'Status: draft', 'Goal', 'Notes', 'Owner: Kim', '')));
});

test('a missing final newline is kept', () => {
  const r = revertWrite('# Plan\nStatus: final\nGoal', { before: '# Plan\nStatus: draft\nGoal', after: '# Plan\nStatus: final\nGoal' });
  assert.equal(r.text, '# Plan\nStatus: draft\nGoal');
});

test('changeCount counts hunks', () => {
  assert.equal(changeCount(before, after), 1);
  assert.equal(changeCount(L('a', 'b', 'c', 'd', 'e'), L('A', 'b', 'c', 'd', 'E')), 2);
  assert.equal(changeCount(null, 'x'), 1);
});

test('the first change line is found in the current text after the user inserted lines above it', () => {
  assert.equal(firstChangeLine(before, after, after), 1);
  assert.equal(firstChangeLine(before, after, L('new 1', 'new 2', ...after.split('\n'))), 3);
  assert.equal(firstChangeLine(before, before, before), null);
});

// ── change-sets: a later write's change and Overwrite ──

test('with agentText, a collision the agent text also has is a later write\'s, never overwritten', () => {
  const current = L('# Plan', 'Status: done', 'Goal', 'Notes', '');
  for (const overwrite of [false, true]) {
    const r = revertWrite(current, { before, after }, { agentText: current, overwrite });
    assert.equal(r.text, current);
    assert.deepEqual([r.kept, r.keptLater, r.overwritten], [0, 1, 0]);
  }
});

test('overwrite replaces the colliding user line and keeps lines outside the span', () => {
  const current = L('Owner: Kim', '# Plan', 'Status: final (checked)', 'Goal', 'Notes', 'Later', '');
  const r = revertWrite(current, { before, after }, { agentText: after, overwrite: true });
  assert.equal(r.text, L('Owner: Kim', '# Plan', 'Status: draft', 'Goal', 'Notes', 'Later', ''));
  assert.deepEqual([r.kept, r.overwritten], [0, 1]);
});

test('overwrite takes two agent changes under one user rewrite back once', () => {
  const b = L('a', 'b', 'c', 'd', '');
  const a = L('A', 'b', 'C', 'd', '');
  const r = revertWrite(L('one', 'two', 'three', 'd', ''), { before: b, after: a }, { agentText: a, overwrite: true });
  assert.equal(r.text, b);
});

test('overwrite restores a deletion where the user inserted a line', () => {
  const b = L('A', 'B', 'C', '');
  const a = L('A', 'C', '');
  const r = revertWrite(L('A', 'mine', 'C', ''), { before: b, after: a }, { agentText: a, overwrite: true });
  assert.equal(r.text, b);
});

// change-sets 4.3 (VERIFY-1): edits that land on the same line of the current text go in the origin's order.
test('overwrite: a span and a plain revert on the same current line keep the origin order', () => {
  const write = { before: L('b', 'x', 'draft', ''), after: L('new', 'b', 'x', 'final', '') };
  // The user deleted every line but the agent's last one: the span of the first change and the revert of the last
  // change both land on line 0 of the current text.
  const r = revertWrite(L('final', ''), write, { overwrite: true });
  assert.equal(r.text, L('b', 'x', 'draft', ''));
});

test('overwrite with the agent\'s text takes the write back over the user\'s lines and keeps a later write\'s line', () => {
  const write = { before: L('a', 'b', 'c', 'd', ''), after: L('a', 'B', 'c', 'd', '') };
  // A later write added "Later" at the end; the user then rewrote "B" and removed "d".
  const agentText = L('a', 'B', 'c', 'd', 'Later', '');
  const r = revertWrite(L('a', 'B!', 'c', 'Later', ''), write, { agentText, overwrite: true });
  assert.equal(r.text, L('a', 'b', 'c', 'Later', ''));
  assert.deepEqual([r.overwritten, r.keptLater], [1, 0]);
});
