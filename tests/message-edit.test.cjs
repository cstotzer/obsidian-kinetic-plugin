// Core edit logic (message-edit, design.md Decisions 3, 4, 8 and 10): the plan
// (rewind or reset), the mapping of Copilot's answer, the drop and the dialog texts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { planEdit, rewindResult, dropFrom, editDialogText } = loadSource('core/chat-session/message-edit.ts');

const user = (id, extra = {}) => ({ id, role: 'user', content: `text ${id}`, timestamp: 1, ...extra });
const reply = (id) => ({ id, role: 'assistant', content: `reply ${id}`, timestamp: 1 });
const cli = (sessionId, eventId) => ({ cli: { sessionId, eventId } });
/** Three turns in session s2 (after s1), each with its place in the session. */
function threeTurns(extra = {}) {
  return {
    id: 't', model: 'auto', created: 0, updated: 0, sessionIds: ['s1', 's2'],
    messages: [user('u1', cli('s2', 'e1')), reply('a1'), user('u2', cli('s2', 'e2')), reply('a2'), user('u3', cli('s2', 'e3')), reply('a3')],
    ...extra,
  };
}

// ── planEdit ──

test('planEdit: a message with a record in the last session is a rewind to its event; removed counts it and what follows', () => {
  assert.deepEqual(planEdit(threeTurns(), 'u2'), { index: 2, removed: 4, mode: { kind: 'rewind', sessionId: 's2', eventId: 'e2' } });
  assert.deepEqual(planEdit(threeTurns(), 'u1'), { index: 0, removed: 6, mode: { kind: 'rewind', sessionId: 's2', eventId: 'e1' } });
  assert.deepEqual(planEdit(threeTurns(), 'u3'), { index: 4, removed: 2, mode: { kind: 'rewind', sessionId: 's2', eventId: 'e3' } });
});

test('planEdit: an unknown message, a reply and a missing thread plan nothing', () => {
  assert.equal(planEdit(threeTurns(), 'nope'), null);
  assert.equal(planEdit(threeTurns(), 'a2'), null);
  assert.equal(planEdit({ ...threeTurns(), messages: [{ ...reply('s'), role: 'system' }] }, 's'), null);
  assert.equal(planEdit(null, 'u1'), null);
});

test('planEdit: a message without a record is a reset (no-record)', () => {
  const t = threeTurns();
  delete t.messages[2].cli;
  assert.deepEqual(planEdit(t, 'u2'), { index: 2, removed: 4, mode: { kind: 'reset', reason: 'no-record' } });
});

test('planEdit: a record in an earlier session is a reset (older-session)', () => {
  const t = threeTurns();
  t.messages[2].cli = { sessionId: 's1', eventId: 'e2' };
  assert.deepEqual(planEdit(t, 'u2'), { index: 2, removed: 4, mode: { kind: 'reset', reason: 'older-session' } });
});

test('planEdit: a conversation without sessions, or marked newSessionNext, is a reset', () => {
  assert.equal(planEdit(threeTurns({ sessionIds: [] }), 'u2').mode.kind, 'reset');
  assert.equal(planEdit(threeTurns({ sessionIds: undefined }), 'u2').mode.kind, 'reset');
  assert.deepEqual(planEdit(threeTurns({ newSessionNext: true }), 'u2').mode, { kind: 'reset', reason: 'older-session' });
});

// ── rewindResult ──

test('rewindResult: success is ok with the events removed', () => {
  assert.deepEqual(rewindResult({ outcome: 'success', eventsRemoved: 5 }), { ok: true, eventsRemoved: 5 });
  assert.deepEqual(rewindResult({ outcome: 'success' }), { ok: true });
});

test('rewindResult: the two cleanup outcomes are ok with a warning that names the outcome and carries the error', () => {
  for (const outcome of ['checkpoint-cleanup-failed', 'snapshot-prune-failed']) {
    assert.deepEqual(rewindResult({ outcome, eventsRemoved: 2, error: 'disk full' }), { ok: true, eventsRemoved: 2, cleanupWarning: outcome, error: 'disk full' });
  }
});

test('rewindResult: session-busy, other outcomes, a missing answer and a rejection fail with a reason', () => {
  assert.deepEqual(rewindResult({ outcome: 'session-busy' }), { ok: false, reason: 'session-busy' });
  assert.deepEqual(rewindResult({ outcome: 'truncation-failed', error: 'x' }), { ok: false, reason: 'truncation-failed', error: 'x' });
  assert.deepEqual(rewindResult({ outcome: 'files-rolled-back' }), { ok: false, reason: 'files-rolled-back' });
  assert.deepEqual(rewindResult({ outcome: '' }), { ok: false, reason: 'unknown' });
  assert.deepEqual(rewindResult(null), { ok: false, reason: 'unknown' });
  assert.deepEqual(rewindResult(undefined), { ok: false, reason: 'unknown' });
  assert.deepEqual(rewindResult(new Error('Unhandled method session.history.rewind')), { ok: false, reason: 'error', error: 'Unhandled method session.history.rewind' });
});

// ── dropFrom ──

test('dropFrom: removes the message and everything after it, returns the count, sets updated, leaves sessionIds', () => {
  const t = threeTurns();
  const count = dropFrom(t, 2, 99);
  assert.equal(count, 4);
  assert.deepEqual(t.messages.map((m) => m.id), ['u1', 'a1']);
  assert.equal(t.updated, 99);
  assert.deepEqual(t.sessionIds, ['s1', 's2']);
});

test('dropFrom: the first message empties the conversation; an index past the end drops nothing', () => {
  const t = threeTurns();
  assert.equal(dropFrom(t, 0, 5), 6);
  assert.deepEqual(t.messages, []);
  const u = threeTurns();
  assert.equal(dropFrom(u, 6, 5), 0);
  assert.equal(u.messages.length, 6);
});

// ── editDialogText ──

const rewind = (removed) => ({ index: 0, removed, mode: { kind: 'rewind', sessionId: 's', eventId: 'e' } });
const reset = (removed) => ({ index: 0, removed, mode: { kind: 'reset', reason: 'no-record' } });
const NOTES = "The agent's note edits from these turns stay in your notes and in Changed notes.";

test('editDialogText: rewind with later messages says how many go with it; title and confirm are fixed', () => {
  const text = editDialogText(rewind(4), { draft: false });
  assert.equal(text.title, 'Edit message');
  assert.equal(text.confirm, 'Remove and edit');
  assert.equal(text.cancel, 'Cancel');
  assert.equal(text.body, `Edit this message? It and the 3 messages after it are removed from this conversation, and Copilot forgets them. ${NOTES} This cannot be undone.`);
});

test('editDialogText: one later message is singular', () => {
  assert.match(editDialogText(rewind(2), { draft: false }).body, /It and the 1 message after it are removed/);
});

test('editDialogText: the last message alone (N = 0) is removed by itself', () => {
  assert.equal(editDialogText(rewind(1), { draft: false }).body, `Edit this message? It is removed from this conversation, and Copilot forgets it. ${NOTES} This cannot be undone.`);
});

test('editDialogText: a reset says that Copilot\'s memory of the conversation is reset', () => {
  const body = editDialogText(reset(4), { draft: false }).body;
  assert.equal(body, `Edit this message? It and the 3 messages after it are removed from this conversation, and Copilot forgets them. Copilot's memory of this conversation is reset. ${NOTES} This cannot be undone.`);
  assert.match(editDialogText(reset(1), { draft: false }).body, /^Edit this message\? It is removed from this conversation, and Copilot forgets it\. Copilot's memory of this conversation is reset\./);
  assert.doesNotMatch(editDialogText(rewind(4), { draft: false }).body, /memory/);
});

test('editDialogText: a draft in the input adds that it is replaced', () => {
  assert.match(editDialogText(rewind(4), { draft: true }).body, /The text in the input is replaced\. The agent's note edits/);
  assert.doesNotMatch(editDialogText(rewind(4), { draft: false }).body, /input/);
  assert.match(editDialogText(reset(1), { draft: true }).body, /reset\. The text in the input is replaced\./);
});

// ── forgetFrom (message-regenerate, design.md Decision 5): the step Edit and Regenerate share ──

const { forgetFrom } = loadSource('ui/chat/message-edit.ts');
const { RuntimeNotRunning } = loadSource('core/runtime/state.ts');
const { recordingLogger } = require('./helpers/recording-log.cjs');

function forgetDeps(rewind) {
  const { logger, entries } = recordingLogger();
  const calls = [];
  const deps = {
    rewind: async (t, eventId) => {
      calls.push(['rewind', eventId, t.messages.length]);
      const outcome = typeof rewind === 'function' ? rewind() : rewind ?? { kind: 'rewound', eventsRemoved: 7 };
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    resetSession: (id) => calls.push(['reset', id]),
    save: async (id) => { calls.push(['save', id]); },
    notice: (text) => calls.push(['notice', text]),
    log: logger.forSource('chat-session'),
    now: () => 77,
  };
  return { deps, calls, entries };
}

test('forgetFrom: a rewind drops the messages from the plan on, saves, and reports session and events', async () => {
  const t = threeTurns();
  const { deps, calls } = forgetDeps();
  const done = await forgetFrom(deps, t, planEdit(t, 'u2'), 'FAILED');
  assert.deepEqual(done, { reset: null, sessionId: 's2', eventsRemoved: 7, dropped: 4 });
  assert.deepEqual(calls, [['rewind', 'e2', 6], ['save', 't']]);
  assert.deepEqual(t.messages.map((m) => m.id), ['u1', 'a1']);
  assert.equal(t.updated, 77);
  assert.equal('newSessionNext' in t, false);
});

test('forgetFrom: a failed rewind changes nothing and shows the given notice', async () => {
  const t = threeTurns();
  const { deps, calls } = forgetDeps({ kind: 'failed', reason: 'session-busy' });
  assert.equal(await forgetFrom(deps, t, planEdit(t, 'u2'), 'FAILED'), null);
  assert.deepEqual(calls, [['rewind', 'e2', 6], ['notice', 'FAILED']]);
  assert.equal(t.messages.length, 6);
});

test('forgetFrom: Copilot not running shows the error\'s own message and changes nothing', async () => {
  const t = threeTurns();
  const error = new RuntimeNotRunning({ status: 'stopped' });
  const { deps, calls } = forgetDeps(error);
  assert.equal(await forgetFrom(deps, t, planEdit(t, 'u2'), 'FAILED'), null);
  assert.deepEqual(calls.filter((c) => c[0] === 'notice'), [['notice', error.message]]);
  assert.equal(t.messages.length, 6);
});

test('forgetFrom: any other rejection warns "Rewind failed" and shows the given notice', async () => {
  const t = threeTurns();
  const { deps, calls, entries } = forgetDeps(new Error('boom'));
  assert.equal(await forgetFrom(deps, t, planEdit(t, 'u2'), 'FAILED'), null);
  assert.deepEqual(calls.filter((c) => c[0] === 'notice'), [['notice', 'FAILED']]);
  assert.equal(entries.filter((e) => e.level === 'warn' && e.text.startsWith('Rewind failed')).length, 1);
  assert.equal(t.messages.length, 6);
});

test('forgetFrom: a reset plan makes no rewind, drops the session, marks the conversation and drops the messages', async () => {
  const t = threeTurns();
  delete t.messages[2].cli;
  const { deps, calls } = forgetDeps();
  const done = await forgetFrom(deps, t, planEdit(t, 'u2'), 'FAILED');
  assert.deepEqual(done, { reset: { reason: 'no-record' }, sessionId: '', dropped: 4 });
  assert.deepEqual(calls, [['reset', 't'], ['save', 't']]);
  assert.equal(t.newSessionNext, true);
  assert.deepEqual(t.messages.map((m) => m.id), ['u1', 'a1']);
});

test('forgetFrom: not-resumable continues as a reset with that reason', async () => {
  const t = threeTurns();
  const { deps, calls } = forgetDeps({ kind: 'not-resumable' });
  const done = await forgetFrom(deps, t, planEdit(t, 'u3'), 'FAILED');
  assert.deepEqual(done, { reset: { reason: 'not-resumable' }, sessionId: 's2', dropped: 2 });
  assert.deepEqual(calls, [['rewind', 'e3', 6], ['reset', 't'], ['save', 't']]);
  assert.equal(t.newSessionNext, true);
});

// ── slash-menu 3.3: command blocks ──

test('planEdit and dropFrom: a command block after the edited message goes with the messages after it and is not counted', () => {
  const t = threeTurns();
  t.messages.splice(2, 0, { id: 'sys', role: 'system', content: 'block', timestamp: 1 });
  const plan = planEdit(t, 'u1');
  assert.equal(plan.removed, 6);
  assert.equal(dropFrom(t, plan.index), 7);
  assert.deepEqual(t.messages, []);
  const t2 = threeTurns();
  t2.messages.splice(2, 0, { id: 'sys', role: 'system', content: 'block', timestamp: 1 });
  assert.equal(planEdit(t2, 'u2').removed, 4);
});

test('editDialogText: a command block after the edited message is not counted in "N messages after it" (slash-menu verify 6.3)', () => {
  const t = threeTurns();
  t.messages.splice(4, 0, { id: 'sys', role: 'system', content: 'block', timestamp: 1 });
  const text = editDialogText(planEdit(t, 'u2'), { draft: false });
  assert.match(text.body, /^Edit this message\? It and the 3 messages after it are removed/);
});

test('dropFrom: a skill row goes with its turn (skill-tool)', () => {
  const row = { kind: 'tool', id: 'c1', name: 'skill', status: 'succeeded', summary: 'wiki-ingest', mainArg: 'wiki-ingest', startedAt: 1 };
  const t = threeTurns();
  t.messages[3] = { ...reply('a2'), items: [row] };
  dropFrom(t, 2, 99);
  assert.ok(!JSON.stringify(t.messages).includes('wiki-ingest'));
});
