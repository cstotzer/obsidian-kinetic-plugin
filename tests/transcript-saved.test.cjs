// The saved form of a reply's timeline (chat-transcript design.md Decision 7):
// one test per limit and per dropped field, and the validation on load.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const S = loadSource('core/chat/transcript/saved.ts');

const tool = (id, extra = {}) => ({ kind: 'tool', id, name: 'view', status: 'succeeded', summary: 'x', startedAt: 0, ...extra });
const text = (id, markdown = 'hi') => ({ kind: 'text', id, markdown, streaming: false, at: 0 });

test('the limits are 2,000 characters of output, 1,000 of arguments, 200 items and 3 levels', () => {
  assert.equal(S.SAVED_OUTPUT_MAX, 2000);
  assert.equal(S.SAVED_ARGS_MAX, 1000);
  assert.equal(S.SAVED_MAX_ITEMS, 200);
  assert.equal(S.SAVED_MAX_DEPTH, 3);
});

test('output longer than 2,000 characters is cut, and the block records how much was not saved', () => {
  const [saved] = S.toSavedItems([tool('t', { output: 'a'.repeat(2500) })]);
  assert.equal(saved.output.length, 2000);
  assert.deepEqual(saved.truncated, { output: 500 });
});

test('arguments longer than 1,000 characters are cut, and counted', () => {
  const [saved] = S.toSavedItems([tool('t', { argsText: 'b'.repeat(1001) })]);
  assert.equal(saved.argsText.length, 1000);
  assert.deepEqual(saved.truncated, { args: 1 });
});

test('the detailed result takes the place of the output when it differs; progress is not saved', () => {
  const [a] = S.toSavedItems([tool('a', { output: 'short', detail: 'the full diff', progress: '50%' })]);
  assert.equal(a.output, 'the full diff');
  assert.equal('detail' in a, false);
  assert.equal('progress' in a, false);
  const [b] = S.toSavedItems([tool('b', { output: 'same', detail: 'same' })]);
  assert.equal(b.output, 'same');
});

test('reasoning is not saved', () => {
  const saved = S.toSavedItems([{ kind: 'reasoning', id: 'r', text: 'secret thoughts', firstAt: 0, lastAt: 1, done: true }, text('a')]);
  assert.deepEqual(saved.map((i) => i.kind), ['text']);
});

test('at most 200 items, nested ones included; the rest is one note', () => {
  const items = [
    { kind: 'subagent', id: 's', agentId: 'c', name: 'helper', status: 'succeeded', startedAt: 0, items: Array.from({ length: 50 }, (_, i) => tool(`n${i}`)) },
    ...Array.from({ length: 200 }, (_, i) => tool(`t${i}`)),
  ];
  const saved = S.toSavedItems(items);
  const count = (list) => list.reduce((n, i) => n + 1 + (i.kind === 'subagent' ? count(i.items) : 0), 0);
  const note = saved[saved.length - 1];
  assert.equal(note.kind, 'notice');
  assert.equal(note.notice, 'not-saved');
  assert.equal(note.text, '51 more steps not saved');
  assert.equal(count(saved.slice(0, -1)), 200);
});

test('sub-agents nest at most 3 levels; deeper items are counted on the third level', () => {
  const level = (depth) => ({
    kind: 'subagent', id: `s${depth}`, agentId: `a${depth}`, name: 'x', status: 'succeeded', startedAt: 0,
    items: depth < 5 ? [level(depth + 1), tool(`t${depth}`)] : [tool(`t${depth}`)],
  });
  const [l1] = S.toSavedItems([level(1)]);
  const l3 = l1.items[0].items[0];
  assert.equal(l3.id, 's3');
  assert.deepEqual(l3.items, []);
  assert.equal(l3.droppedItems, 5, 's4, t4, s5, t5 and t3');
});

test('validation: malformed items are dropped one by one; unknown kinds are kept; reasoning is never read', () => {
  const read = S.readSavedItems([
    text('ok'),
    { kind: 'text', id: 'no-markdown' },
    { kind: 'tool', id: 't', name: 'view', status: 'denied', summary: 'x' },
    { kind: 'tool', id: 'bad' },
    { kind: 'subagent', id: 's', agentId: 'c', name: 'n', status: 'stopped', items: [text('in'), { kind: 'notice' }] },
    { kind: 'chart', id: 'future', data: [1, 2] },
    { kind: 'reasoning', id: 'r', text: 'x' },
    'not an item',
  ]);
  assert.deepEqual(read.map((i) => i.id), ['ok', 't', 's', 'future']);
  assert.deepEqual(read[2].items.map((i) => i.id), ['in']);
  assert.deepEqual(read[3], { kind: 'chart', id: 'future', data: [1, 2] });
  assert.deepEqual(S.readSavedItems('nope'), []);
});

test('the tool path flag survives save and read; a saved tool item without it still reads (note-links)', () => {
  const [saved] = S.toSavedItems([tool('t', { mainArg: 'notes/today.md', mainArgIsPath: true })]);
  assert.equal(saved.mainArgIsPath, true);
  const [read] = S.readSavedItems(JSON.parse(JSON.stringify([saved])));
  assert.equal(read.mainArgIsPath, true);
  assert.equal(read.mainArg, 'notes/today.md');
  const [old] = S.readSavedItems([tool('o', { mainArg: 'notes/today.md' })]);
  assert.equal(old.mainArg, 'notes/today.md');
  assert.equal('mainArgIsPath' in old, false);
});

test('a conversation saved before gap-cleanup-1 loads: mainArgNote is dropped from a tool item and a permission item, the rest stays', () => {
  const stale = JSON.parse(JSON.stringify([
    tool('t', { name: 'vault_create_note', mainArg: '[[Ideas]]', mainArgIsPath: true, mainArgNote: 'Inbox/Ideas.md', status: 'denied' }),
    { kind: 'permission', id: 'p', state: 'allowed-once', requestKind: 'custom-tool', toolName: 'vault_create_note', mainArgNote: 'Inbox/Ideas.md', openedAt: 0 },
    text('reply', 'Created.'),
  ]));
  const [t, p, reply] = S.readSavedItems(stale);
  assert.equal('mainArgNote' in t, false);
  assert.equal(t.mainArg, '[[Ideas]]');
  assert.equal(t.status, 'denied');
  assert.equal('mainArgNote' in p, false);
  assert.equal(p.state, 'allowed-once');
  assert.equal(reply.markdown, 'Created.', 'the reply still shows');
});

// Baseline (tool-block-outcomes 1.1): a denied and a failed call keep their status and reason.
test('baseline: a denied and a failed tool call keep status and error through save and read', () => {
  const items = [
    tool('d', { status: 'denied', error: 'The user rejected this tool call. User feedback: keep it' }),
    tool('f', { status: 'failed', error: 'refused: config', output: 'Not a user decision: …' }),
  ];
  const [d, f] = S.readSavedItems(JSON.parse(JSON.stringify(S.toSavedItems(items))));
  assert.equal(d.status, 'denied');
  assert.equal(d.error, 'The user rejected this tool call. User feedback: keep it');
  assert.equal(f.status, 'failed');
  assert.equal(f.error, 'refused: config');
});

// ── Endings (tool-block-outcomes design.md, Decision 6) ──

const roundTrip = (items) => S.readSavedItems(JSON.parse(JSON.stringify(S.toSavedItems(items))));

test('each ending survives save and read with its reason and detail; the detail is cut at 500 characters', () => {
  assert.equal(S.SAVED_ENDING_DETAIL_MAX, 500);
  const endings = [
    ['succeeded', 'succeeded', ''],
    ['failed', 'failed', 'not found'],
    ['refused', 'failed', 'refused: config'],
    ['denied-user', 'denied', 'denied by you'],
    ['denied-policy', 'denied', 'not allowed: excluded tool'],
    ['cancelled', 'stopped', 'cancelled: turn stopped'],
  ];
  const items = endings.map(([ending, status, reason], i) => tool(`t${i}`, { status, ending, endingReason: reason, endingDetail: `detail ${ending}` }));
  const back = roundTrip(items);
  for (const [i, [ending, status, reason]] of endings.entries()) {
    assert.equal(back[i].ending, ending);
    assert.equal(back[i].status, status);
    assert.equal(back[i].endingReason, reason);
    assert.equal(back[i].endingDetail, `detail ${ending}`);
  }
  const [long] = roundTrip([tool('l', { status: 'failed', ending: 'failed', endingReason: 'x', endingDetail: 'd'.repeat(600) })]);
  assert.equal(long.endingDetail.length, 500);
});

test('a sub-agent keeps its ending; its detail is cut too', () => {
  const sub = { kind: 'subagent', id: 's', agentId: 'c', name: 'general', status: 'failed', items: [], startedAt: 0, ending: 'failed', endingReason: 'boom', endingDetail: 'e'.repeat(700) };
  const [back] = roundTrip([sub]);
  assert.equal(back.ending, 'failed');
  assert.equal(back.endingReason, 'boom');
  assert.equal(back.endingDetail.length, 500);
});

test('an item saved without endings keeps its status and has no ending fields', () => {
  const [back] = roundTrip([tool('old', { status: 'denied', error: 'The user rejected this tool call.' })]);
  assert.equal(back.status, 'denied');
  assert.equal('ending' in back, false);
  assert.equal('endingReason' in back, false);
});

test('a malformed ending, reason or detail is dropped on its own; the item is kept', () => {
  const [a, b] = S.readSavedItems([
    tool('a', { status: 'failed', ending: 'exploded', endingReason: 'refused: config', endingDetail: 'd' }),
    tool('b', { status: 'denied', ending: 'denied-user', endingReason: 42, endingDetail: { x: 1 } }),
  ]);
  assert.equal(a.status, 'failed');
  assert.equal('ending' in a, false);
  assert.equal(a.endingReason, 'refused: config');
  assert.equal(b.ending, 'denied-user');
  assert.equal('endingReason' in b, false);
  assert.equal('endingDetail' in b, false);
  const [sub] = S.readSavedItems([{ kind: 'subagent', id: 's', agentId: 'c', name: 'g', status: 'failed', items: [], startedAt: 0, ending: 7 }]);
  assert.equal('ending' in sub, false);
});

test('a resumed notice (resume-dividers) is saved and read back as it is', () => {
  const notice = { kind: 'notice', id: 'notice-1', notice: 'resumed', text: 'Resumed', at: 5 };
  const saved = S.toSavedItems([notice, text('t')]);
  assert.deepEqual(S.readSavedItems(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(saved[0].notice, 'resumed');
});

test('a not-resumed notice (conversation-resume) is saved and read back as it is', () => {
  const notice = { kind: 'notice', id: 'notice-1', notice: 'not-resumed', text: 'Copilot no longer has the earlier turns of this conversation', at: 5 };
  const saved = S.toSavedItems([notice, text('t')]);
  assert.deepEqual(S.readSavedItems(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(saved[0].notice, 'not-resumed');
});

test('baseline (note-link-replies): a reply holding a vault path is saved as the agent wrote it', () => {
  const md = 'see `Projects/Plan.md` and Projects/Plan.md#Goals';
  const saved = S.toSavedItems([text('t', md)]);
  assert.equal(saved[0].markdown, md);
  assert.equal(S.readSavedItems(JSON.parse(JSON.stringify(saved)))[0].markdown, md);
});

// ── slash-menu 3.1: the command item ──

const commandItem = (extra = {}) => ({ kind: 'command', id: 'c1', name: 'help', source: 'plugin', typed: '/help', markdown: '### Plugin', at: 5, ...extra });

test('saved: a command block keeps its fields; a long result is cut with the dropped count', () => {
  const [short] = S.toSavedItems([commandItem()]);
  assert.deepEqual(short, commandItem());
  const [long] = S.toSavedItems([commandItem({ markdown: 'x'.repeat(S.SAVED_OUTPUT_MAX + 30) })]);
  assert.equal(long.markdown.length, S.SAVED_OUTPUT_MAX);
  assert.equal(long.truncated, 30);
});

test('saved: readSavedItems keeps a well-formed command block and drops one whose markdown is not text', () => {
  const items = S.readSavedItems([commandItem(), commandItem({ id: 'c2', markdown: 7 })]);
  assert.deepEqual(items.map((i) => i.id), ['c1']);
});

test('a skill load is saved as its name, status, ending and times, and read back (skill-tool)', () => {
  const item = { kind: 'tool', id: 'c1', name: 'skill', status: 'succeeded', summary: 'wiki-ingest', mainArg: 'wiki-ingest', startedAt: 1, endedAt: 3, ending: 'succeeded', endingReason: '' };
  const saved = S.toSavedItems([item]);
  assert.deepEqual(saved, [item]);
  assert.deepEqual(S.readSavedItems(JSON.parse(JSON.stringify(saved))), [item]);
});
