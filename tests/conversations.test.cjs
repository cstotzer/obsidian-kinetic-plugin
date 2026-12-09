// Conversations (chat-view-split, design.md Q1), without the chat view.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const notices = [];
class Notice { constructor(message) { notices.push(message); } }
const confirmAsked = [];
const confirmAnswer = { value: true };
class Modal { constructor(app) { this.app = app; } open() { this.opened = true; } }

const { ChatRunState } = loadSource('core/chat/run-state.ts');
const { ownMessages } = loadSource('core/chat/types.ts');
const { Conversations } = loadSource('ui/chat/conversations.ts', {
  obsidian: { Notice, Modal, FuzzySuggestModal: class {}, SuggestModal: class {}, Setting: class {} },
  './history-modal': { HistoryModal: class { constructor(app, options) { this.options = options; Conversations.lastHistory = this; } open() {} } },
  './rename-modal': { RenameModal: class { constructor(app, title, onSubmit) { this.title = title; this.onSubmit = onSubmit; Conversations.lastRename = this; } open() {} } },
  '../settings/confirm-modal': { confirmDialog: async (app, options) => { confirmAsked.push(options); return confirmAnswer.value; } },
});

const thread = (id, messages = []) => ({ id, model: 'auto', messages, created: 1, updated: 1 });
const message = (id, content = id) => ({ id, role: 'user', content, timestamp: 1 });

function setup({ threads = [thread('t1')], current = 't1', elsewhere = false, defaults = {} } = {}) {
  const { logger, entries } = recordingLogger();
  const calls = [];
  /** The reviews accepted, as [conversation, trigger] (turn-review). */
  const accepted = [];
  const data = { threads, currentThreadId: current, autoIncludeContext: true };
  const run = new ChatRunState();
  run.setCurrentThread(current);
  const store = {
    save: async (id) => { calls.push(`store.save ${id}`); },
    saveIndex: async () => { calls.push('store.saveIndex'); },
    rename: async (id, name) => { calls.push(`store.rename ${id} ${name}`); return true; },
    summaries: () => threads.filter((t) => ownMessages(t).length > 0).map((t) => ({ id: t.id })),
  };
  const sessions = {
    denyOpenPermissions: (id, reason) => calls.push(`deny ${id} ${reason}`),
    closeSession: async (id, reason) => { calls.push(`close ${id} ${reason}`); },
    whenClosed: async (id) => { calls.push(`closed ${id}`); },
    hasSession: () => true,
    resetSession: (id) => calls.push(`reset ${id}`),
  };
  const host = {
    conversations: () => store,
    chatSession: () => ({ defaultChatModel: 'auto' }),
    deleteConversation: async (id) => { calls.push(`delete ${id}`); return true; },
    refreshChatTitles: () => calls.push('refreshChatTitles'),
    reportConversationSaveFailure: () => calls.push('reportFailure'),
    log: (source) => logger.forSource(source),
  };
  const titles = [];
  const conversations = new Conversations(host, run, {
    data: () => data,
    sessions: () => sessions,
    app: () => ({}),
    defaultModel: () => 'auto',
    newConversation: () => ({ ...defaults }),
    modelName: (id) => id,
    shown: (t) => calls.push(`shown ${t.id}`),
    takeBackQueue: (trigger) => calls.push(`takeBack ${trigger}`),
    endWalk: () => calls.push('endWalk'),
    abort: () => calls.push('abort'),
    turnEnded: () => null,
    renderMessages: () => calls.push('renderMessages'),
    renderTodos: (id) => calls.push(`renderTodos ${id}`),
    setTitle: (text) => { titles.push(text); calls.push(`title ${text}`); },
    acceptReviews: (id, trigger) => accepted.push([id, trigger]),
    shownElsewhere: () => elsewhere,
  });
  return { conversations, run, data, calls, titles, entries, store, accepted };
}

test('conversations: current is the shown conversation, or null', () => {
  const { conversations, run } = setup();
  assert.equal(conversations.current().id, 't1');
  run.setCurrentThread('gone');
  assert.equal(conversations.current(), null);
  run.setCurrentThread(null);
  assert.equal(conversations.current(), null);
});

test('conversations: show makes the conversation this view\'s and the saved current, calls shown, then sets the title', () => {
  const { conversations, run, data, calls } = setup({ threads: [thread('t1'), thread('t2', [message('m1', 'Hello there')])] });
  conversations.show(data.threads[1]);
  assert.equal(run.currentThreadId, 't2');
  assert.equal(data.currentThreadId, 't2');
  assert.deepEqual(calls, ['shown t2', 'title Hello there']);
});

test('conversations: a new conversation over an empty one only shows it', () => {
  notices.length = 0;
  const { conversations, data, calls } = setup();
  conversations.createNew();
  assert.equal(data.threads.length, 1);
  assert.deepEqual(calls, ['shown t1', 'title New conversation']);
  assert.deepEqual(notices, ['New conversation started']);
});

test('conversations: a new conversation over one with messages leaves it, adds an empty one, shows and saves it', async () => {
  notices.length = 0;
  const { conversations, data, calls, run } = setup({ threads: [thread('t1', [message('m1')])] });
  conversations.createNew();
  assert.equal(data.threads.length, 2);
  const added = data.threads[1];
  assert.equal(run.currentThreadId, added.id);
  assert.equal(added.model, 'auto');
  assert.deepEqual(added.messages, []);
  assert.deepEqual(calls.slice(0, 7), ['takeBack new-conversation', 'endWalk', 'deny t1 left', 'abort', 'close t1 left', `shown ${added.id}`, 'title New conversation']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(calls.includes(`store.save ${added.id}`));
});

test('conversations: leaving takes back the queue, ends the walk, denies, aborts and closes, in that order', () => {
  const { conversations, calls } = setup();
  conversations.leave('switch');
  assert.deepEqual(calls, ['takeBack switch', 'endWalk', 'deny t1 left', 'abort', 'close t1 left']);
});

test('conversations: switchTo shows another conversation, saves the index and logs it; the current one changes nothing', async () => {
  const { conversations, run, calls, entries } = setup({ threads: [thread('t1'), thread('t2', [message('m1')])] });
  conversations.switchTo('t1');
  assert.deepEqual(calls, []);
  conversations.switchTo('t2');
  assert.equal(run.currentThreadId, 't2');
  assert.ok(calls.includes('store.saveIndex'));
  const line = entries.find((e) => e.text.startsWith('Switched conversation'));
  assert.deepEqual([line.level, line.source], ['info', 'conversation-history']);
  assert.match(line.text, /"id":"t2","messages":1/);
});

test('conversations: switchTo a conversation that is gone shows a notice', () => {
  notices.length = 0;
  const { conversations, run } = setup();
  conversations.switchTo('nope');
  assert.deepEqual(notices, ['That conversation is no longer available']);
  assert.equal(run.currentThreadId, 't1');
});

test('conversations: deleting the shown conversation leaves it, shows the most recent other one, then closes its session', async () => {
  const { conversations, run, calls } = setup({ threads: [thread('t1', [message('m1')]), thread('t2', [message('m2')])] });
  await conversations.deleting('t1');
  assert.equal(run.currentThreadId, 't2');
  assert.deepEqual(calls.filter((c) => c.startsWith('close') || c.startsWith('shown')), ['close t1 left', 'shown t2', 'close t1 left', 'closed t1']);
});

test('conversations: deleting another conversation only closes its session; with none left a new empty one is shown', async () => {
  const other = setup({ threads: [thread('t1', [message('m1')]), thread('t2')] });
  await other.conversations.deleting('t2');
  assert.equal(other.run.currentThreadId, 't1');
  assert.deepEqual(other.calls, ['close t2 left', 'closed t2']);

  const last = setup({ threads: [thread('t1', [message('m1')])] });
  await last.conversations.deleting('t1');
  assert.equal(last.data.threads.length, 2);
  assert.equal(last.run.currentThreadId, last.data.threads[1].id);
});

test('conversations: confirmDelete asks, then deletes; Cancel deletes nothing; an unknown id is false', async () => {
  const { conversations, calls } = setup({ threads: [thread('t1', [message('m1', 'My chat')])] });
  confirmAsked.length = 0;
  assert.equal(await conversations.confirmDelete('t1'), true);
  assert.equal(confirmAsked[0].title, 'Delete conversation');
  assert.match(confirmAsked[0].message, /Delete "My chat"\?/);
  assert.ok(calls.includes('delete t1'));
  calls.length = 0;
  confirmAnswer.value = false;
  assert.equal(await conversations.confirmDelete('t1'), false);
  assert.deepEqual(calls, []);
  confirmAnswer.value = true;
  assert.equal(await conversations.confirmDelete('nope'), false);
});

test('conversations: deleteCurrent without messages shows its notice and asks nothing', async () => {
  notices.length = 0;
  confirmAsked.length = 0;
  const { conversations } = setup();
  await conversations.deleteCurrent();
  assert.deepEqual(notices, ['This conversation has no messages to delete']);
  assert.deepEqual(confirmAsked, []);
});

test('conversations: rename tells every view; a failure is logged and still refreshes; a newer version\'s conversation says so', async () => {
  notices.length = 0;
  const ok = setup();
  await ok.conversations.rename('t1', 'New name');
  assert.deepEqual(ok.calls, ['store.rename t1 New name', 'refreshChatTitles']);

  const failing = setup();
  failing.store.rename = async () => { throw new Error('disk'); };
  await failing.conversations.rename('t1', 'x');
  assert.deepEqual(failing.calls, ['reportFailure', 'refreshChatTitles']);
  assert.ok(failing.entries.some((e) => e.level === 'error' && e.text.startsWith('Could not save the conversation')));

  const newer = setup();
  newer.store.rename = async () => false;
  await newer.conversations.rename('t1', 'x');
  assert.deepEqual(notices, ['This conversation was saved by a newer version and cannot be renamed']);
  assert.deepEqual(newer.calls, []);
});

test('conversations: messagesRemoved renders the shown conversation, refreshes the title and todos; on a reset it drops the session', () => {
  const { conversations, calls } = setup();
  conversations.messagesRemoved('t1', { reset: true });
  assert.deepEqual(calls, ['reset t1', 'renderMessages', 'title New conversation', 'renderTodos t1']);
  calls.length = 0;
  conversations.messagesRemoved('other', { reset: true });
  assert.deepEqual(calls, ['reset other'], 'another conversation re-renders nothing');
});

test('conversations: save never rejects; a failure is logged at error and reported', async () => {
  const { conversations, store, calls, entries } = setup();
  store.save = async () => { throw new Error('ENOSPC'); };
  await conversations.save('t1');
  assert.deepEqual(calls, ['reportFailure']);
  const line = entries.find((e) => e.text.startsWith('Could not save the conversation'));
  assert.deepEqual([line.level, line.source], ['error', 'conversation-history']);
  assert.match(line.text, /"id":"t1"/);
});

test('conversations: the history list shows the current id at render time and chooses and deletes through the controller', async () => {
  const { conversations, run, data } = setup({ threads: [thread('t1', [message('m1')]), thread('t2', [message('m2')])] });
  conversations.openHistory();
  const options = Conversations.lastHistory.options;
  assert.equal(options.currentId, 't1');
  options.choose('t2');
  assert.equal(options.currentId, 't2');
  assert.equal(run.currentThreadId, 't2');
  assert.equal(await options.delete('t1'), true);
  assert.equal(data.threads.length, 2);
});

test('conversations: openRename opens the dialog with the title and renames the conversation', async () => {
  const { conversations, calls } = setup({ threads: [thread('t1', [message('m1', 'Old title')])] });
  conversations.openRename();
  assert.equal(Conversations.lastRename.title, 'Old title');
  Conversations.lastRename.onSubmit('New');
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(calls.includes('store.rename t1 New'));
});

// ── turn-review: leaving accepts the open reviews (design.md Decision 9, task 4.2) ──

test('reviews: a switch with one view accepts the conversation left; a second view showing it keeps them', () => {
  const alone = setup({ threads: [thread('t1', [message('m1')]), thread('t2', [message('m2')])] });
  alone.conversations.switchTo('t2');
  assert.deepEqual(alone.accepted, [['t1', 'switch']]);
  const shared = setup({ threads: [thread('t1', [message('m1')]), thread('t2', [message('m2')])], elsewhere: true });
  shared.conversations.switchTo('t2');
  assert.deepEqual(shared.accepted, []);
});

test('reviews: a new conversation over one with messages accepts it, unless another view shows it', () => {
  const alone = setup({ threads: [thread('t1', [message('m1')])] });
  alone.conversations.createNew();
  assert.deepEqual(alone.accepted, [['t1', 'new-conversation']]);
  const shared = setup({ threads: [thread('t1', [message('m1')])], elsewhere: true });
  shared.conversations.createNew();
  assert.deepEqual(shared.accepted, []);
});

test('reviews: a delete always accepts, for the shown conversation, another one, and while another view shows it', async () => {
  const shown = setup({ threads: [thread('t1', [message('m1')]), thread('t2', [message('m2')])], elsewhere: true });
  await shown.conversations.deleting('t1');
  assert.deepEqual(shown.accepted[0], ['t1', 'delete'], 'also while another view shows it');
  assert.equal(shown.accepted.length, 1, 'leaving as part of the delete does not accept again');
  const other = setup({ threads: [thread('t1', [message('m1')]), thread('t2', [message('m2')])] });
  await other.conversations.deleting('t2');
  assert.deepEqual(other.accepted, [['t2', 'delete']]);
});

// ── slash-menu 3.2: a command block is not one of the conversation's messages ──

const block = { id: 'b1', role: 'system', content: '- /new', timestamp: 2, items: [{ kind: 'command', id: 'c', name: 'help', source: 'plugin', typed: '/help', markdown: '- /new', at: 2 }] };

test('conversations: a help-only current conversation is kept on New (shown again, none added)', () => {
  notices.length = 0;
  const { conversations, data } = setup({ threads: [thread('t1', [block])] });
  conversations.createNew();
  assert.equal(data.threads.length, 1);
  assert.deepEqual(notices, ['New conversation started']);
});

test('conversations: deleting the shown conversation when the only other one is help-only shows a new empty conversation', async () => {
  const { conversations, data, run } = setup({ threads: [thread('t1', [message('m1')]), thread('t2', [block])] });
  await conversations.deleting('t1');
  assert.equal(data.threads.length, 3);
  assert.notEqual(run.currentThreadId, 't2');
  assert.deepEqual(data.threads.find((t) => t.id === run.currentThreadId).messages, []);
});

// ── agent-picker VERIFY-1 (6.5): an empty conversation reused by New takes "Default agent" ──────────
test('conversations: New over an empty conversation gives it the default agent and that agent\'s model, and saves it', async () => {
  const { conversations, data, calls } = setup({ threads: [{ ...thread('t1'), agent: 'researcher' }], defaults: { agent: 'reviewer', model: 'gpt-5' } });
  conversations.createNew();
  assert.equal(data.threads.length, 1);
  assert.equal(data.threads[0].agent, 'reviewer');
  assert.equal(data.threads[0].model, 'gpt-5');
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(calls.includes('store.save t1'));
});

test('conversations: New over an empty conversation with the default "Chat" removes its agent and keeps its model', async () => {
  const { conversations, data, calls } = setup({ threads: [{ ...thread('t1'), agent: 'reviewer', model: 'gpt-5' }] });
  conversations.createNew();
  assert.equal('agent' in data.threads[0], false);
  assert.equal(data.threads[0].model, 'gpt-5');
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(calls.includes('store.save t1'));
});

test('conversations: New over an empty conversation that already has the defaults saves nothing', async () => {
  const { conversations, calls } = setup({ defaults: {} });
  conversations.createNew();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.some((call) => call.startsWith('store.save')), false);
});
