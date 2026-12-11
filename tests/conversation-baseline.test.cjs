// Baseline for the conversation-history requirements that conversation-store
// touches, written against the code before the conversations left data.json
// (conversation-store, tasks.md 1.1). The assertions go only through what the
// chat shows after a "restart" (a fresh plugin on the same saved state); only
// the harness at the top changes with the move.
//
// Already covered in settings-baseline.test.cjs and not repeated here:
// - "conversation-history: a completed reply is saved with the conversation"
// - "conversation-history: the chat reopens the current conversation with its messages in order"
// - "conversation-history: a new conversation keeps the previous one in the saved data"
// - "chat-session: on a fresh install the first conversation uses auto"
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks } = require('./helpers/active-note-stub.cjs');
const { pluginDisk } = require('./helpers/plugin-disk.cjs');

class Notice { constructor() {} }

const diag = diagnosticsStubs();
const { fakeChatInput, chatInputMock, noteLinkCompletionMock } = require('./helpers/fake-chat-input.cjs');
const mocks = {
  './note-link-completion': noteLinkCompletionMock,
  './chat-input': chatInputMock(),
  ...diag.mocks,
  ...activeNoteMocks,
  obsidian: {
    Plugin: class {}, Modal: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {}, SuggestModal: class {}, ItemView: class {}, Notice, Setting: class {},
  },
  '@microsoft/copilot-sdk': { CopilotClient: class {}, RuntimeConnection: { forSpawnedStdio: (o) => o, forSpawnedTcp: (o) => o } },
  './ui/editor/spinner-plugin': {},
  './ui/editor/change-highlights': { changeHighlights: () => ({ extension: {}, refresh() {} }) },
  './ui/editor/request-position-tracker': { trackSelectionRange: () => null, getTrackedRange: () => null, releaseTrackedRange: () => {} },
  './inline-edit-popup': {},
  './ui/editor/inline-diff-view': {},
  fs: { existsSync: () => false, mkdirSync: () => {} },
};
// editor-actions.ts imports the editor modules by their own paths and main.ts by ui/editor/...; loadSource matches the specifier as written, so one stub sits under each.
mocks['./spinner-plugin'] = mocks['./ui/editor/spinner-plugin'];
mocks['./change-highlights'] = mocks['./ui/editor/change-highlights'];
mocks['./request-position-tracker'] = mocks['./ui/editor/request-position-tracker'];
mocks['./inline-diff-view'] = mocks['./ui/editor/inline-diff-view'];
mocks['./core/turn/run-turn'] = loadSource('core/turn/run-turn.ts', mocks);
mocks['../../core/turn/run-turn'] = mocks['./core/turn/run-turn'];
mocks['../../core/turn/run-turn'] = mocks['./core/turn/run-turn'];
mocks['../../core/chat-session/session-manager'] = loadSource('core/chat-session/session-manager.ts', mocks);
const { CopilotChatView } = loadSource('ui/chat/chat-view.ts', mocks);
mocks['./ui/chat/chat-view'] = { CopilotChatView, VIEW_TYPE_COPILOT_CHAT: 'kinetic-chat' };
mocks['./chat-view'] = mocks['./ui/chat/chat-view'];
const Plugin = loadSource('main.ts', mocks).default;

const tick = () => new Promise((resolve) => setImmediate(resolve));
/** Lets fire-and-forget saves finish. */
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

// ── Harness (the only part the move changes) ──────────────────────────────────

/** What survives a restart: data.json and, since the move, the conversation folder (tests/helpers/plugin-disk.cjs). */
function createDisk(initial = null) {
  return pluginDisk(initial);
}

/** A fresh plugin on `disk`, with its settings and conversations loaded (one "start" of Obsidian). */
async function startPlugin(disk) {
  const plugin = Object.create(Plugin.prototype);
  plugin.app = { workspace: { getLeavesOfType: () => [], updateOptions: () => {}, on: () => ({}), getActiveFile: () => null } };
  plugin.availableModels = [];
  plugin.runtime = null;
  await plugin.loadSettings(disk.ports);
  await plugin.conversations.whenIdle();
  return plugin;
}

// ── Helpers that only use the plugin and the chat view ────────────────────────

/** Opens a chat view of `plugin` as Obsidian does (onOpen), with its DOM replaced by plain objects. */
async function openChat(plugin) {
  const chat = new CopilotChatView({}, plugin.chatViewHost());
  chat.app = plugin.app;
  chat.registerEvent = () => {};
  chat.buildUI = () => {
    chat.messagesContainer = { toggleClass() {}, empty() { chat.rendered = []; }, appendChild(el) { chat.rendered.push(el); } };
  };
  chat.rendered = [];
  chat.modelSelect = null;
  chat.input = fakeChatInput();
  chat.sendButton = { setText() {}, setAttribute() {}, addClass() {}, removeClass() {} };
  chat.messageList.renderMessage = (message) => ({ el: { message }, render() {}, setStarting() {}, finish() {}, setVerbose() {}, destroy() {}, setRegenerate() {}, setContext() {}, layoutContext() {} });
  chat.messageList.renderReply = () => {};
  chat.messageList.scrollToBottom = () => {};
  chat.messageList.updateMessageContent = () => {};
  chat.turns = [];
  chat.sessionManager = {
    dispose: () => {},
    sendMessage(thread, prompt, onEvent) {
      return new Promise((resolve) => chat.turns.push({ prompt, onEvent, finish: resolve }));
    },
    denyOpenPermissions() {},
    closeSession: async () => {},
    closeAll: async () => {},
    todos: () => [],
  };
  await chat.onOpen();
  return chat;
}

/** Restarts: a fresh plugin on the same disk, and its chat opened. */
async function restart(disk) {
  const plugin = await startPlugin(disk);
  return openChat(plugin);
}

/** The messages the chat shows, as [role, text]. */
const shown = (chat) => chat.rendered.map((el) => [el.message.role, el.message.content]);
const shownMessages = (chat) => chat.rendered.map((el) => el.message);

const ev = (type, fields = {}) => ({ type, at: 0, ...fields });

/** Sends `text`; `play` gets the turn's onEvent, then the turn ends with `result`. */
async function send(chat, text, play, result) {
  chat.input.text = text;
  const pending = chat.sendFlow.sendInput();
  await tick();
  const turn = chat.turns[chat.turns.length - 1];
  play(turn.onEvent);
  turn.finish(result);
  await pending;
  await settle();
}

const conversation = (id, messages = [], updated = 1) => ({ id, model: 'auto', messages, created: 1, updated });
const message = (id, role, content) => ({ id, role, content, timestamp: 1 });
const v4 = (threads, currentThreadId) => ({ settingsVersion: 4, chatSettings: { threads, currentThreadId, autoIncludeContext: false } });

// ── conversation-history: "A conversation is saved when a reply ends" ────────

test('conversation-history: a completed reply survives a restart', async () => {
  const disk = createDisk(v4([conversation('t1')], 't1'));
  const chat = await restart(disk);
  await send(chat, 'hello', (on) => {
    on(ev('message-delta', { messageId: 'a', delta: 'Hi there.' }));
  }, { status: 'completed', text: 'Hi there.' });

  const after = await restart(disk);
  assert.deepEqual(shown(after), [['user', 'hello'], ['assistant', 'Hi there.']]);
  assert.equal(shownMessages(after)[1].turn.status, 'completed');
});

test('conversation-history: a failed reply survives a restart with its text and the error', async () => {
  const disk = createDisk(v4([conversation('t1')], 't1'));
  const chat = await restart(disk);
  await send(chat, 'hello', (on) => {
    on(ev('message-delta', { messageId: 'a', delta: 'Partial' }));
  }, { status: 'failed', text: 'Partial', error: 'boom' });

  const after = await restart(disk);
  const [user, reply] = shownMessages(after);
  assert.equal(user.content, 'hello');
  assert.equal(reply.content, 'Partial');
  assert.equal(reply.turn.status, 'failed');
  assert.ok(reply.items.some((i) => i.kind === 'notice' && i.notice === 'error'), 'the error notice is saved');
});

test('conversation-history: a reply with a denied tool call survives a restart with its block', async () => {
  const disk = createDisk(v4([conversation('t1')], 't1'));
  const chat = await restart(disk);
  await send(chat, 'read it', (on) => {
    on(ev('message-delta', { messageId: 'a', delta: 'Trying.' }));
    on(ev('message', { messageId: 'a', content: 'Trying.' }));
    on(ev('tool-start', { toolCallId: 'tc', toolName: 'view', title: 'Viewing file' }));
    on(ev('tool-ending', { toolCallId: 'tc', kind: 'read', ending: 'denied-policy', reason: 'not allowed', reasonCode: 'excluded', detail: 'no tools' }));
    on(ev('tool-complete', { toolCallId: 'tc', success: false, errorCode: 'denied', errorMessage: 'no tools' }));
    on(ev('message-delta', { messageId: 'b', delta: 'Done.' }));
  }, { status: 'completed', text: 'Trying.Done.' });

  const after = await restart(disk);
  const reply = shownMessages(after)[1];
  const tool = reply.items.find((i) => i.kind === 'tool');
  assert.equal(tool.status, 'denied');
  assert.equal(tool.name, 'view');
  assert.equal(tool.title, 'Viewing file');
  assert.equal(reply.content, 'Trying.\n\nDone.');
});

test('conversation-history: the chat reopens the current conversation, not another one', async () => {
  const messages = [message('1', 'user', 'a'), message('2', 'assistant', 'b'), message('3', 'user', 'c')];
  const disk = createDisk(v4([conversation('t0', [message('x', 'user', 'other')]), conversation('t1', messages), conversation('t2')], 't1'));
  const chat = await restart(disk);
  assert.deepEqual(shown(chat), [['user', 'a'], ['assistant', 'b'], ['user', 'c']]);
});

test('conversation-history: the first open with nothing saved creates a current conversation and saves it', async () => {
  const disk = createDisk(null);
  const chat = await restart(disk);
  await settle();
  assert.deepEqual(shown(chat), []);
  await send(chat, 'first', (on) => on(ev('message-delta', { messageId: 'a', delta: 'ok' })), { status: 'completed', text: 'ok' });

  const after = await restart(disk);
  assert.deepEqual(shown(after), [['user', 'first'], ['assistant', 'ok']]);
});

test('conversation-history: the first open saves the new conversation before any message', async () => {
  const disk = createDisk(null);
  const first = await restart(disk);
  await settle();
  const created = first.run.currentThreadId;
  assert.ok(created);
  // A second start shows the same (empty) conversation instead of creating another.
  const after = await restart(disk);
  assert.equal(after.run.currentThreadId, created);
  assert.equal(after.settings.threads.length, 1);
});

test('conversation-history: "New conversation" keeps the previous one, and a restart shows the new one', async () => {
  const disk = createDisk(v4([conversation('t1', [message('1', 'user', 'old')])], 't1'));
  const chat = await restart(disk);
  chat.conversations.createNew();
  await settle();
  await send(chat, 'new', (on) => on(ev('message-delta', { messageId: 'a', delta: 'reply' })), { status: 'completed', text: 'reply' });

  const after = await restart(disk);
  assert.deepEqual(shown(after), [['user', 'new'], ['assistant', 'reply']]);
  const old = after.settings.threads.find((t) => t.id === 't1');
  assert.deepEqual(old.messages.map((m) => m.content), ['old'], 'the previous conversation is still saved');
  assert.equal(after.settings.threads.length, 2);
});

// ── conversation-history: "A missing current conversation is replaced" (conversation-store, S3) ──

const fileOf = (thread) => JSON.stringify({ formatVersion: 1, ...thread }, null, 2);

test('conversation-history: the current conversation is gone: the chat shows the other one, and a message sent next goes to it and is saved', async () => {
  const disk = createDisk({ settingsVersion: 5, chatSettings: { autoIncludeContext: false } });
  disk.conversations.files.set('t1', fileOf(conversation('t1', [message('1', 'user', 'kept')], 5)));
  disk.conversations.index = JSON.stringify({ formatVersion: 1, currentId: 'gone', conversations: [{ id: 'gone' }, { id: 't1' }] });
  const chat = await restart(disk);
  assert.equal(chat.run.currentThreadId, 't1');
  assert.deepEqual(shown(chat), [['user', 'kept']]);
  await send(chat, 'next', (on) => on(ev('message-delta', { messageId: 'a', delta: 'ok' })), { status: 'completed', text: 'ok' });
  const saved = JSON.parse(disk.conversations.files.get('t1'));
  assert.deepEqual(saved.messages.map((m) => m.content), ['kept', 'next', 'ok']);
  assert.equal(JSON.parse(disk.conversations.index).currentId, 't1');
});

test('conversation-history: no conversation can be read: the chat starts a new, empty one, and a message sent next goes to it and is saved', async () => {
  const disk = createDisk({ settingsVersion: 5, chatSettings: { autoIncludeContext: false } });
  disk.conversations.files.set('t1', '{oops');
  disk.conversations.index = JSON.stringify({ formatVersion: 1, currentId: 't1', conversations: [{ id: 't1' }] });
  const chat = await restart(disk);
  await settle();
  const created = chat.run.currentThreadId;
  assert.ok(created && created !== 't1');
  assert.deepEqual(shown(chat), []);
  await send(chat, 'hello', (on) => on(ev('message-delta', { messageId: 'a', delta: 'hi' })), { status: 'completed', text: 'hi' });
  const saved = JSON.parse(disk.conversations.files.get(created));
  assert.deepEqual(saved.messages.map((m) => m.content), ['hello', 'hi']);
  assert.equal(JSON.parse(disk.conversations.index).currentId, created);
  assert.equal(disk.conversations.files.get('t1'), '{oops', 'the broken file is kept');
});
