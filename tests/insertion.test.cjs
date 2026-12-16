// planInsertion (src/core/vault-tools/insertion.ts): agent-note-remote-images, design.md D11, attacks 59 to 61.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { planInsertion, INSERTION_UNSAFE_NOTICE } = loadSource('core/vault-tools/insertion.ts');
const apply = (before, plan) => before.slice(0, plan.from) + plan.text + before.slice(plan.to);

test('a reply with an image gets a link, and the notice is the first sentence', () => {
  const plan = planInsertion('A\nB', 1, 1, '\n![S](https://cdn.example.com/s.png)\n');
  assert.equal(plan.type, 'change');
  assert.equal(apply('A\nB', plan), 'A\n[S (cdn.example.com)](https://cdn.example.com/s.png)\n\nB');
  assert.equal(plan.notice, 'Changed so that the note loads nothing from the web: 1 image was written as a link.');
});

test('a plain reply is the call of today, with no notice', () => {
  assert.deepEqual(planInsertion('A\nB', 1, 1, 'x'), { type: 'change', from: 1, to: 1, text: 'x', notice: '' });
});

test('a reply that gives the user\'s reference an address changes that place too (attack 59)', () => {
  const before = '![Trip][trip]\n\nEnd';
  const plan = planInsertion(before, before.length, before.length, '\n[trip]: https://photos.example.com/1.jpg');
  assert.equal(plan.type, 'change');
  assert.ok(plan.from < before.length, 'the range reaches the reference');
  assert.ok(!/!\[Trip\]\[trip\]/.test(apply(before, plan)));
});

test('the user\'s own image in the replaced selection stays when the reply keeps it', () => {
  const mine = '![Trip](https://photos.example.com/1.jpg)';
  const before = 'X ' + mine + ' Y';
  const plan = planInsertion(before, 0, before.length, 'Z ' + mine);
  assert.deepEqual([plan.type, plan.notice], ['change', '']);
  assert.equal(apply(before, plan), 'Z ' + mine);
});

test('a result that only adds an exclamation mark is nothing (attack 61)', () => {
  const before = '[Sales][1]\n\n[1]: https://cdn.example.com/s.png\n';
  assert.deepEqual(planInsertion(before, 0, 10, '![Sales][1]'), { type: 'nothing' });
});

test('a step that throws is unsafe and the notice names no text', () => {
  const real = loadSource('core/vault-tools/remote-content.ts');
  const broken = loadSource('core/vault-tools/insertion.ts', { './remote-content': { ...real, safeInsertion: () => { throw new Error('x'); } } });
  assert.deepEqual(broken.planInsertion('A', 0, 0, 'b'), { type: 'unsafe' });
  assert.ok(!/example|http/.test(INSERTION_UNSAFE_NOTICE));
});
