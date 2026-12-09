// The conversation and index file formats (conversation-store, design.md
// Decision 3): validation, serialisation, newer versions and skip reasons.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const {
  CONVERSATION_FORMAT, INDEX_FORMAT, parseConversation, serializeConversation, parseIndex, serializeIndex, isFileId, readThread,
} = loadSource('core/conversation-history/format.ts');

const message = (id, role, content, extra = {}) => ({ id, role, content, timestamp: 1, ...extra });
const thread = (id, extra = {}) => ({ id, model: 'auto', created: 1, updated: 2, messages: [message('m1', 'user', 'hi')], ...extra });

test('formats are version 1', () => {
  assert.equal(CONVERSATION_FORMAT, 1);
  assert.equal(INDEX_FORMAT, 1);
});

test('a conversation round-trips with unknown keys at every level', () => {
  const t = thread('1700', {
    contextFile: 'Note', sessionIds: ['s1', 's2'], title: 'Mine',
    messages: [
      message('m1', 'user', 'hi', { extra: { x: 1 } }),
      message('m2', 'assistant', 'yo', { items: [{ kind: 'text', id: 'a', markdown: 'yo', streaming: false, at: 0, future: true }], turn: { status: 'completed', tokens: 3 } }),
    ],
  });
  const text = serializeConversation(t);
  const parsed = JSON.parse(text);
  assert.equal(parsed.formatVersion, 1);
  assert.equal(Object.keys(parsed)[0], 'formatVersion');
  assert.ok(text.includes('\n  "id"'), 'pretty-printed with 2 spaces');
  const result = parseConversation('1700', text);
  assert.deepEqual(result, { thread: t });
  assert.equal('formatVersion' in result.thread, false);
});

test('a file that is not JSON is skipped as not-json, with its size', () => {
  assert.deepEqual(parseConversation('1', '{oops'), { skip: 'not-json', bytes: 5 });
});

test('a file that is not an object, or lacks a required field, is skipped as invalid', () => {
  assert.deepEqual(parseConversation('1', '[1,2]'), { skip: 'invalid' });
  assert.deepEqual(parseConversation('1', '"text"'), { skip: 'invalid' });
  for (const missing of ['messages', 'model', 'created', 'updated']) {
    const t = thread('1');
    delete t[missing];
    assert.deepEqual(parseConversation('1', JSON.stringify(t)), { skip: 'invalid' }, missing);
  }
  assert.deepEqual(parseConversation('1', JSON.stringify(thread('1', { contextFile: 3 }))), { skip: 'invalid' });
});

test('an id that differs from the file name is skipped as id-mismatch; a missing id is invalid', () => {
  assert.deepEqual(parseConversation('1', JSON.stringify(thread('2'))), { skip: 'id-mismatch' });
  const t = thread('1');
  delete t.id;
  assert.deepEqual(parseConversation('1', JSON.stringify(t)), { skip: 'invalid' });
});

test('sessionIds: invalid entries are dropped; a value that is not a list is dropped', () => {
  const kept = parseConversation('1', JSON.stringify(thread('1', { sessionIds: ['a', 3, null, 'b', ''] })));
  assert.deepEqual(kept.thread.sessionIds, ['a', 'b']);
  const dropped = parseConversation('1', JSON.stringify(thread('1', { sessionIds: 'a' })));
  assert.equal('sessionIds' in dropped.thread, false);
});

test('malformed messages are dropped and the others kept in order; a streaming reply loads as interrupted', () => {
  const messages = [message('1', 'user', 'a'), message('2', 'robot', 'x'), message('3', 'assistant', 'b', { streaming: true }), { id: 4 }];
  const { thread: t } = parseConversation('1', JSON.stringify(thread('1', { messages })));
  assert.deepEqual(t.messages.map((m) => m.id), ['1', '3']);
  assert.equal(t.messages[1].turn.status, 'interrupted');
});

test('a newer format version is read with the current rules and marked newer', () => {
  const t = thread('1');
  const parsed = parseConversation('1', JSON.stringify({ formatVersion: 2, ...t, future: 1 }));
  assert.equal(parsed.newer, true);
  assert.deepEqual(parsed.thread, { ...t, future: 1 });
});

test('a newer format version that does not validate is skipped as newer-format', () => {
  assert.deepEqual(parseConversation('1', JSON.stringify({ formatVersion: 3, id: '1' })), { skip: 'newer-format' });
});

test('a missing, non-integer or non-positive formatVersion counts as 1', () => {
  for (const formatVersion of [undefined, '2', 1.5, 0, -1]) {
    const parsed = parseConversation('1', JSON.stringify({ formatVersion, ...thread('1') }));
    assert.equal(parsed.newer, undefined, String(formatVersion));
    assert.ok(parsed.thread);
  }
});

test('readThread validates a legacy conversation from data.json, as parseConversation does', () => {
  assert.equal(readThread({ id: '1' }), null);
  assert.deepEqual(readThread(thread('1')), thread('1'));
});

test('file ids: digits, letters, _ and - up to 100 characters; not "index", the list\'s file name', () => {
  assert.equal(isFileId('1764670000000'), true);
  assert.equal(isFileId('a-B_9'), true);
  for (const bad of ['', '../x', 'a/b', 'a.b', 'a b', 'x'.repeat(101), 'index', 'ü']) {
    assert.equal(isFileId(bad), false, bad);
  }
});

test('the index lists each conversation with its metadata and the current id', () => {
  const threads = [thread('1', { messages: [message('a', 'user', 'first line\nsecond line'), message('b', 'assistant', 'the reply')] }), thread('2', { messages: [] })];
  const text = serializeIndex({ threads, currentThreadId: '2' });
  assert.deepEqual(JSON.parse(text), {
    formatVersion: 1,
    currentId: '2',
    conversations: [
      { id: '1', title: 'first line', model: 'auto', created: 1, updated: 2, messageCount: 2 },
      { id: '2', title: 'New conversation', model: 'auto', created: 1, updated: 2, messageCount: 0 },
    ],
  });
  // conversation-list: the title may be the start of the first prompt; no other message text.
  assert.ok(!text.includes('second line') && !text.includes('the reply'), 'no message text beyond the title');
  assert.deepEqual(parseIndex(text), { index: { currentId: '2', ids: ['1', '2'] }, newer: false });
});

test('a bad index is reported by kind; malformed entries are dropped', () => {
  assert.deepEqual(parseIndex('{nope'), { invalid: 'not-json' });
  assert.deepEqual(parseIndex('[]'), { invalid: 'invalid' });
  assert.deepEqual(parseIndex('{"formatVersion":1,"currentId":"1"}'), { invalid: 'invalid' });
  assert.deepEqual(parseIndex('{"formatVersion":1,"currentId":5,"conversations":[{"id":"1"},{"x":1},"y"]}'), { index: { currentId: null, ids: ['1'] }, newer: false });
});

test('a newer index gives only its current id, and is marked newer', () => {
  assert.deepEqual(parseIndex('{"formatVersion":2,"currentId":"7","list":{}}'), { index: { currentId: '7', ids: [] }, newer: true });
  assert.deepEqual(parseIndex('{"formatVersion":2,"currentId":7}'), { index: { currentId: null, ids: [] }, newer: true });
});

// conversation-list task 2.3: the optional title (design.md Decision 3).
test('title: a string title is kept through a save and a load', () => {
  const t = thread('1800', { title: 'Meeting notes' });
  assert.deepEqual(parseConversation('1800', serializeConversation(t)), { thread: t });
});

test('title: a title that is not a string is dropped and the conversation still loads', () => {
  const text = JSON.stringify({ formatVersion: 1, ...thread('1801'), title: 42 });
  const result = parseConversation('1801', text);
  assert.ok(result.thread, 'loaded');
  assert.equal('title' in result.thread, false);
});

test('title: a conversation without a title loads unchanged', () => {
  const t = thread('1802');
  const result = parseConversation('1802', serializeConversation(t));
  assert.deepEqual(result, { thread: t });
  assert.equal('title' in result.thread, false);
});

test('title: the index writes each conversation\'s display title, and reads back the same ids', () => {
  const named = thread('1', { title: 'Mine' });
  const derived = thread('2', { messages: [message('m1', 'user', 'Plan the garden\nnow')] });
  const empty = thread('3', { messages: [] });
  const text = serializeIndex({ threads: [named, derived, empty], currentThreadId: '2' });
  const entries = JSON.parse(text).conversations;
  assert.deepEqual(entries.map((e) => e.title), ['Mine', 'Plan the garden', 'New conversation']);
  assert.deepEqual(parseIndex(text), { index: { currentId: '2', ids: ['1', '2', '3'] }, newer: false });
});

// ── Sessions still to delete (conversation-delete, design.md Decision 2) ─────

test('conversation-delete: the index writes sessionsToDelete only when some wait, and reads it back', () => {
  const threads = [thread('1')];
  assert.equal('sessionsToDelete' in JSON.parse(serializeIndex({ threads, currentThreadId: '1' })), false, 'none waiting: no field');
  const text = serializeIndex({ threads, currentThreadId: '1' }, [{ id: 's-1', attempts: 0 }, { id: 's-2', attempts: 2 }]);
  assert.deepEqual(JSON.parse(text).sessionsToDelete, [{ id: 's-1', attempts: 0 }, { id: 's-2', attempts: 2 }]);
  assert.deepEqual(parseIndex(text), { index: { currentId: '1', ids: ['1'], sessionsToDelete: [{ id: 's-1', attempts: 0 }, { id: 's-2', attempts: 2 }] }, newer: false });
});

test('conversation-delete: malformed or repeated sessionsToDelete entries are dropped; a bad attempt count reads as 0', () => {
  const text = JSON.stringify({ formatVersion: 1, currentId: null, conversations: [], sessionsToDelete: [{ id: 'a', attempts: 1 }, { id: 'a', attempts: 2 }, { id: '' }, { x: 1 }, 'b', { id: 'c', attempts: -1 }, { id: 'd', attempts: 1.5 }] });
  assert.deepEqual(parseIndex(text).index.sessionsToDelete, [{ id: 'a', attempts: 1 }, { id: 'c', attempts: 0 }, { id: 'd', attempts: 0 }]);
  assert.equal('sessionsToDelete' in parseIndex(JSON.stringify({ formatVersion: 1, currentId: null, conversations: [], sessionsToDelete: 'x' })).index, false);
});

// message-edit (task 2.2, design.md Decision 2): the record of a message's place in Copilot's session.
test('message-edit: a message\'s cli record and a conversation\'s newSessionNext round-trip; the format stays 1', () => {
  const t = thread('1', {
    sessionIds: ['s1'], newSessionNext: true,
    messages: [message('m1', 'user', 'hi', { cli: { sessionId: 's1', eventId: 'e1' } })],
  });
  const text = serializeConversation(t);
  assert.equal(JSON.parse(text).formatVersion, 1);
  assert.deepEqual(parseConversation('1', text), { thread: t });
});

test('message-edit: a malformed cli record is dropped and the message still shows', () => {
  for (const cli of [null, 'x', 3, {}, { sessionId: 's1' }, { eventId: 'e1' }, { sessionId: '', eventId: 'e1' }, { sessionId: 's1', eventId: '' }, { sessionId: 1, eventId: 'e1' }]) {
    const read = readThread(thread('1', { messages: [message('m1', 'user', 'hi', { cli })] }));
    assert.equal(read.messages.length, 1);
    assert.equal('cli' in read.messages[0], false, JSON.stringify(cli));
    assert.equal(read.messages[0].content, 'hi');
  }
});

test('message-edit: a cli record with two non-empty strings is kept; unknown keys in it too', () => {
  const read = readThread(thread('1', { messages: [message('m1', 'user', 'hi', { cli: { sessionId: 's1', eventId: 'e1', more: 1 } })] }));
  assert.deepEqual(read.messages[0].cli, { sessionId: 's1', eventId: 'e1', more: 1 });
});

test('message-edit: newSessionNext is kept only as true', () => {
  assert.equal(readThread(thread('1', { newSessionNext: true })).newSessionNext, true);
  for (const value of [false, 'true', 1, null, {}]) {
    assert.equal('newSessionNext' in readThread(thread('1', { newSessionNext: value })), false, String(value));
  }
});

// ── context-items (task 4.4): the labels of a user message's context (vault-context, Decision 9) ──

const label = (extra = {}) => ({ kind: 'note', name: 'Plan', path: 'Projects/Plan.md', delivery: 'inline', ...extra });
const readLabels = (context) => readThread(thread('1', { messages: [message('m1', 'user', 'hi', { context })] })).messages[0];

test('context labels: valid labels round-trip through a saved conversation; the format stays 1', () => {
  const labels = [label(), label({ kind: 'selection', name: 'Ideas', path: 'Ideas.md', lines: [10, 14], delivery: 'reference' })];
  const t = thread('1', { messages: [message('m1', 'user', 'Explain', { context: labels })] });
  const written = JSON.parse(serializeConversation(t));
  assert.equal(written.formatVersion, CONVERSATION_FORMAT);
  assert.equal(CONVERSATION_FORMAT, 1);
  const parsed = parseConversation('1', JSON.stringify(written));
  assert.deepEqual(parsed.thread.messages[0].context, labels);
});

test('context labels: every delivery and both kinds are accepted', () => {
  for (const delivery of ['inline', 'reference', 'unchanged', 'left-out']) {
    assert.equal(readLabels([label({ delivery })]).context[0].delivery, delivery);
  }
  assert.equal(readLabels([label({ kind: 'selection' })]).context[0].kind, 'selection');
});

test('context labels: a malformed label is dropped and the others stay', () => {
  const bad = [null, 'x', 3, {}, label({ kind: 'canvas' }), label({ delivery: 'sometimes' }), label({ name: 5 }), label({ path: null })];
  const read = readLabels([...bad, label()]);
  assert.deepEqual(read.context, [label()]);
});

test('context labels: a bad line range is dropped, the label stays', () => {
  for (const lines of [[1], [1, 2, 3], ['a', 'b'], [0, 4], [1.5, 2], 'x', null]) {
    const read = readLabels([label({ kind: 'selection', lines })]);
    assert.deepEqual(read.context, [label({ kind: 'selection' })], JSON.stringify(lines));
  }
});

test('context labels: an empty or non-array value drops the field; the message still shows', () => {
  for (const context of [[], 'x', 5, {}, null, [null, 7]]) {
    const read = readLabels(context);
    assert.equal('context' in read, false, JSON.stringify(context));
    assert.equal(read.content, 'hi');
  }
});

test('context labels: a conversation saved before labels existed shows its messages without them', () => {
  const read = readThread(thread('1'));
  assert.equal('context' in read.messages[0], false);
  assert.deepEqual(read, thread('1'));
});

test('context labels: unknown keys inside a label are not kept, the known ones are', () => {
  const read = readLabels([{ ...label(), content: 'SECRET NOTE TEXT', extra: 1 }]);
  assert.deepEqual(read.context, [label()]);
});

// ── slash-menu 1.1: a system message with an item kind this version does not know ──

test('a system message whose item has an unknown kind round-trips unchanged', () => {
  const block = { kind: 'future-kind', id: 'b1', anything: [1, 2], markdown: 7 };
  const t = thread('1800', {
    messages: [
      message('m1', 'user', 'hi'),
      message('s1', 'system', 'text', { items: [block] }),
      message('m2', 'assistant', 'yo'),
    ],
  });
  const result = parseConversation('1800', serializeConversation(t));
  assert.deepEqual(result, { thread: t });
});

// ── slash-menu 3.1: command blocks in a conversation file ──

const block = (id, extra = {}) => ({ kind: 'command', id, name: 'help', source: 'plugin', typed: '/help', markdown: '- /new', at: 1, ...extra });

test('a /help block round-trips', () => {
  const t = thread('1900', {
    messages: [message('m1', 'user', 'hi'), message('m2', 'assistant', 'yo'), message('s1', 'system', '- /new', { items: [block('b1')] })],
  });
  assert.deepEqual(parseConversation('1900', serializeConversation(t)), { thread: t });
});

test('a block whose result is not text is dropped with its message; the other messages stay in order', () => {
  const t = thread('1901', {
    messages: [
      message('m1', 'user', 'hi'),
      message('s1', 'system', 'x', { items: [block('b1', { markdown: 42 })] }),
      message('m2', 'assistant', 'yo'),
    ],
  });
  const result = parseConversation('1901', serializeConversation(t));
  assert.deepEqual(result.thread.messages.map((m) => m.id), ['m1', 'm2']);
});

test('a system message without items is kept as stored', () => {
  const t = thread('1902', { messages: [message('s1', 'system', 'plain'), message('m1', 'user', 'hi')] });
  assert.deepEqual(parseConversation('1902', serializeConversation(t)), { thread: t });
});

// ── agent-picker 2.2: the selected agent and the marker ───────────────────────
test('agent and agentSession round-trip; "Chat" is saved without the field (agent-picker)', () => {
  const t = thread('1700', { agent: 'researcher', agentSession: 's-2', sessionIds: ['s-1', 's-2'] });
  const parsed = parseConversation('1700', serializeConversation(t));
  assert.deepEqual(parsed, { thread: t });
  const plain = parseConversation('1701', serializeConversation(thread('1701')));
  assert.equal('agent' in plain.thread, false);
  assert.equal('agentSession' in plain.thread, false);
});

test('an older conversation loads as "Chat" without a marker; malformed fields are dropped (agent-picker)', () => {
  const older = readThread(thread('1'));
  assert.equal(older.agent, undefined);
  assert.equal(older.agentSession, undefined);
  for (const bad of [3, '', null, {}, ['x']]) {
    const loaded = readThread(thread('1', { agent: bad, agentSession: bad }));
    assert.equal('agent' in loaded, false, JSON.stringify(bad));
    assert.equal('agentSession' in loaded, false, JSON.stringify(bad));
  }
  assert.equal('agent' in readThread(thread('1', { agent: 'chat' })), false, '"chat" is the absence');
});

test('a saved agent line round-trips and a malformed one is dropped (agent-picker)', () => {
  const line = message('a1', 'system', 'Agent: Researcher', { items: [{ kind: 'agent', id: 'a1', from: 'chat', to: 'researcher', toLabel: 'Researcher', at: 1 }] });
  const bad = message('a2', 'system', 'x', { items: [{ kind: 'agent', id: 'a2', from: 3, to: 'x', toLabel: 'X', at: 1 }] });
  const t = thread('9', { messages: [message('m1', 'user', 'hi'), line, bad] });
  const parsed = parseConversation('9', serializeConversation(t));
  assert.deepEqual(parsed.thread.messages.map((m) => m.id), ['m1', 'a1'], 'a block whose items are all malformed is dropped');
  assert.deepEqual(parsed.thread.messages[1].items, line.items);
});
