// The ADDED plugin-settings requirements of plugin-settings-store, through the
// plugin (main.ts) and the chat view with an in-memory data.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { useRecordingLogger } = require('./helpers/recording-log.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks } = require('./helpers/active-note-stub.cjs');
const { pluginDisk } = require('./helpers/plugin-disk.cjs');

const notices = [];
class Notice {
  constructor(message) { notices.push(message); }
}
class FileSystemAdapter {
  constructor(base) { this.base = base; }
  getBasePath() { return this.base; }
}
const existing = new Set();

const diag = diagnosticsStubs();
const { fakeChatInput, chatInputMock, noteLinkCompletionMock } = require('./helpers/fake-chat-input.cjs');
const mocks = {
  './note-link-completion': noteLinkCompletionMock,
  './chat-input': chatInputMock(),
  ...diag.mocks,
  ...activeNoteMocks,
  obsidian: {
    Plugin: class {}, Modal: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {}, SuggestModal: class {}, ItemView: class {}, Notice, Setting: class {}, FileSystemAdapter,
  },
  '@microsoft/copilot-sdk': { CopilotClient: class {}, RuntimeConnection: {} },
  './ui/editor/spinner-plugin': {},
  './ui/editor/change-highlights': { changeHighlights: () => ({ extension: {}, refresh() {} }) },
  './ui/editor/request-position-tracker': {},
  './inline-edit-popup': {},
  './ui/editor/inline-diff-view': {},
  fs: { existsSync: (p) => existing.has(p), mkdirSync: () => {} },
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
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

/**
 * The plugin on an in-memory data.json and conversation folder (tests/helpers/plugin-disk.cjs);
 * `loadError` makes loading data.json reject. `disk` restarts on what an earlier plugin saved.
 */
async function loadPlugin(initial, { loadError, disk } = {}) {
  const plugin = Object.create(Plugin.prototype);
  plugin.logged = useRecordingLogger(plugin);
  const file = disk ?? pluginDisk(initial);
  if (loadError) file.loadError = loadError;
  plugin.availableModels = [];
  plugin.runtime = null;
  notices.length = 0;
  await plugin.loadSettings(file.ports);
  await plugin.conversations.whenIdle();
  return { plugin, file };
}

/** A chat view of `plugin` with plain objects for its DOM and a controllable session manager. */
async function openChat(plugin) {
  plugin.chatViewsInstance ??= { shownElsewhere: () => false }; // no workspace in this test's app
  const chat = new CopilotChatView({}, plugin.chatViewHost());
  chat.rendered = [];
  chat.messagesContainer = { toggleClass() {}, empty() { chat.rendered = []; }, appendChild(el) { chat.rendered.push(el); } };
  chat.modelSelect = null;
  chat.input = fakeChatInput();
  chat.sendButton = { setText() {}, setAttribute() {}, addClass() {}, removeClass() {} };
  chat.messageList.renderMessage = (message) => ({ el: { message }, render() {}, setStarting() {}, finish() {}, setVerbose() {}, destroy() {}, setRegenerate() {}, setContext() {}, layoutContext() {} });
  chat.messageList.scrollToBottom = () => {};
  chat.messageList.updateMessageContent = () => {};
  chat.turns = [];
  chat.sessionManager = {
    dispose: () => {},
    sendMessage(thread, prompt, onEvent) {
      const onDelta = (delta) => onEvent({ type: 'message-delta', messageId: 'm1', delta, at: 0 });
      return new Promise((resolve) => chat.turns.push({ thread, prompt, onEvent, onDelta, finish: resolve }));
    },
    denyOpenPermissions() {},
    closeSession: async () => {},
    closeAll: async () => {},
    denyAllOpenPermissions: () => {},
    todos: () => [],
  };
  chat.statusLine = null;
  await chat.loadSettings();
  return chat;
}

async function sendAndComplete(chat, text, reply) {
  chat.input.text = text;
  const pending = chat.sendFlow.sendInput();
  await tick();
  const turn = chat.turns[chat.turns.length - 1];
  turn.finish({ status: 'completed', text: reply });
  await pending;
  return turn;
}

async function changeOption(plugin, section, key, value) {
  plugin.settingsStore.get(section)[key] = value;
  await plugin.settingsStore.save(section);
}

const conversation = (id, messages = [], extra = {}) => ({ id, model: 'auto', messages, created: 1, updated: 1, ...extra });
const message = (id, role, content, extra = {}) => ({ id, role, content, timestamp: 1, ...extra });
const chatData = (extra) => ({ threads: [], currentThreadId: null, autoIncludeContext: false, ...extra });

// ── Settings version and migration ────────────────────────────────────────────

test('data without a version loads as it was and is not written on load', async () => {
  const custom = { name: 'Mine', icon: 'M', system: 's', prompt: 'p' };
  const saved = { cliPathOverride: true, actions: [custom], chatSettings: chatData({ threads: [conversation('a'), conversation('b')], currentThreadId: 'a' }) };
  const { plugin, file } = await loadPlugin(saved);
  assert.equal(plugin.settingsStore.get('runtime').cliPathOverride, true);
  assert.equal(plugin.settingsStore.get('actions').actions[0].name, 'Mine');
  assert.deepEqual(plugin.chatData.threads.map((t) => t.id), ['a', 'b']);
  // The move is the one write on load (conversation-store): the options stay, the conversations leave.
  assert.equal(file.writes, 1);
  assert.equal(file.data.cliPathOverride, true);
  assert.deepEqual(file.data.actions, [custom]);
  assert.equal('threads' in file.data.chatSettings, false);
});

test('the next save adds the current settings version and keeps everything else', async () => {
  const saved = { cliPath: '/x', defaultModel: 'gpt-x', actions: [], chatSettings: chatData({ threads: [conversation('a')] }) };
  const { plugin, file } = await loadPlugin(saved);
  await changeOption(plugin, 'runtime', 'cliPathOverride', true);
  // The runtime section saves all its keys, including the new ones with their defaults (no migration, ADR 0013).
  // The conversation was moved out on load (conversation-store).
  assert.deepEqual(file.data, { ...saved, chatSettings: { autoIncludeContext: false }, cliPathOverride: true, useLoginShellEnvironment: true, extraPathEntries: '', settingsVersion: 5 });
  assert.deepEqual(file.saved.threads.map((t) => t.id), ['a']);
});

test('version 1: the chat default model is carried over into the plugin options', async () => {
  const saved = { settingsVersion: 1, cliPath: '/x', chatSettings: { ...chatData({ threads: [conversation('a', [message('1', 'user', 'hi')])], currentThreadId: 'a' }), defaultChatModel: 'gpt-x' } };
  const { plugin, file } = await loadPlugin(saved);
  assert.equal(plugin.settingsStore.get('chatSession').defaultChatModel, 'gpt-x');
  assert.equal(file.writes, 1, 'the move is the one write on load');
  const chat = await openChat(plugin);
  chat.conversations.createNew();
  await settle();
  const data = file.data;
  assert.equal(file.saved.threads[1].model, 'gpt-x', 'the new conversation uses it');
  assert.equal(data.defaultChatModel, 'gpt-x');
  assert.equal('defaultChatModel' in data.chatSettings, false);
  assert.equal(data.settingsVersion, 5);
  assert.equal(data.cliPath, '/x');
  assert.equal(file.saved.threads[0].id, 'a');
});

test('version 1 without a chat default model: auto, and everything else as saved', async () => {
  const saved = { settingsVersion: 1, cliPathOverride: true, chatSettings: chatData({ threads: [conversation('a')], currentThreadId: 'a' }) };
  const { plugin, file } = await loadPlugin(saved);
  assert.equal(plugin.settingsStore.get('chatSession').defaultChatModel, 'auto');
  assert.equal(plugin.settingsStore.get('runtime').cliPathOverride, true);
  await changeOption(plugin, 'runtime', 'cliPath', '/y');
  assert.deepEqual(file.data, { ...saved, chatSettings: { autoIncludeContext: false }, cliPath: '/y', useLoginShellEnvironment: true, extraPathEntries: '', settingsVersion: 5 });
  assert.deepEqual(file.saved.threads.map((t) => t.id), ['a']);
});

// ── Unknown data ──────────────────────────────────────────────────────────────

test('an unknown top-level key and an unknown key in a conversation survive saves', async () => {
  const saved = { futureOption: { x: 1 }, chatSettings: chatData({ threads: [conversation('a', [], { title: 'Hello' })], currentThreadId: 'a' }) };
  const { plugin, file } = await loadPlugin(saved);
  await changeOption(plugin, 'runtime', 'cliPath', '/x');
  const chat = await openChat(plugin);
  await sendAndComplete(chat, 'hi', 'Hello back.');
  assert.deepEqual(file.data.futureOption, { x: 1 });
  assert.equal(file.saved.threads[0].title, 'Hello');
  assert.equal(file.saved.threads[0].messages.length, 2);
});

// ── Data the plugin cannot handle ─────────────────────────────────────────────

test('data from a newer version loads, is reported once, and no save writes it; conversations load and save as usual', async () => {
  const saved = { settingsVersion: 6, cliPathOverride: true, chatSettings: { autoIncludeContext: false } };
  const disk = pluginDisk(saved);
  disk.conversations.files.set('a', JSON.stringify({ formatVersion: 1, ...conversation('a', [message('1', 'user', 'old')]) }));
  disk.conversations.index = JSON.stringify({ formatVersion: 1, currentId: 'a', conversations: [{ id: 'a' }] });
  const { plugin, file } = await loadPlugin(undefined, { disk });
  assert.equal(plugin.settingsStore.get('runtime').cliPathOverride, true);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /newer version of the plugin/);
  assert.match(notices[0], /will not be saved/);

  await changeOption(plugin, 'runtime', 'cliPath', '/changed');
  assert.equal(plugin.settingsStore.get('runtime').cliPath, '/changed', 'the change applies in this session');
  const chat = await openChat(plugin);
  chat.messageList.renderAll();
  assert.deepEqual(chat.rendered.map((el) => el.message.content), ['old']);
  await sendAndComplete(chat, 'hi', 'reply');
  await settle();
  assert.equal(file.writes, 0);
  assert.deepEqual(file.data, saved);
  const { plugin: restarted } = await loadPlugin(undefined, { disk: file });
  assert.deepEqual(restarted.chatData.threads[0].messages.map((m) => m.content), ['old', 'hi', 'reply'], 'after a restart the reply is still there');
});

test('a newer version written meanwhile is found by the next save and reported', async () => {
  const { plugin, file } = await loadPlugin({ cliPath: '/x' });
  file.data = { settingsVersion: 6, cliPath: '/from-newer' };
  await changeOption(plugin, 'runtime', 'cliPath', '/y');
  assert.equal(file.writes, 0);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /newer version/);
});

test('data that cannot be read: defaults, a notice, and no write', async () => {
  const { plugin, file } = await loadPlugin({ cliPathOverride: true }, { loadError: new SyntaxError('Unexpected token b in JSON') });
  assert.equal(plugin.settingsStore.get('runtime').cliPathOverride, false);
  assert.deepEqual(plugin.chatData.threads, [], 'the conversations were never moved out of it: none are shown');
  assert.equal(notices.length, 1);
  assert.match(notices[0], /could not be read/);
  file.loadError = null;
  await changeOption(plugin, 'runtime', 'cliPath', '/x');
  assert.equal(file.writes, 0);
  assert.deepEqual(file.data, { cliPathOverride: true });
});

test('a data.json that is not valid JSON in the plugin folder: defaults, a notice, and no write', async () => {
  // Obsidian's loadData() would return undefined here (check 6.5); the adapter reads the file itself.
  const plugin = Object.create(Plugin.prototype);
  plugin.logged = useRecordingLogger(plugin);
  const files = { '.obsidian/plugins/kinetic/data.json': '{ broken\n{"cliPathOverride": true}' };
  let saves = 0;
  plugin.manifest = { dir: '.obsidian/plugins/kinetic' };
  plugin.app = { vault: { adapter: { exists: async (p) => p in files, read: async (p) => files[p] } } };
  plugin.loadData = async () => undefined;
  plugin.saveData = async () => { saves++; };
  notices.length = 0;
  await plugin.loadSettings();
  assert.equal(plugin.settingsStore.get('runtime').cliPathOverride, false);
  assert.deepEqual(notices.filter((n) => /could not be read/.test(n)).length, 1);
  plugin.availableModels = [];
  plugin.runtime = null;
  const chat = await openChat(plugin);
  chat.conversations.createNew(); // what the chat view does when it opens without conversations
  await settle();
  await changeOption(plugin, 'runtime', 'cliPath', '/x');
  assert.equal(saves, 0);
});

// ── Chat data validation ──────────────────────────────────────────────────────

// plugin-settings, "Migration step 4 → 5 moves the conversations out of the plugin data" (conversation-store, W1).
test('A malformed conversation is left out of the move', async () => {
  const broken = { id: 'b', model: 'auto', created: 1, updated: 1 }; // no messages list
  const saved = { settingsVersion: 4, chatSettings: chatData({ threads: [conversation('a', [message('1', 'user', 'hi')]), broken, conversation('c')], currentThreadId: 'a' }) };
  const { plugin, file } = await loadPlugin(saved);
  const chat = await openChat(plugin);
  chat.messageList.renderAll();
  assert.deepEqual(chat.rendered.map((el) => el.message.content), ['hi']);
  await sendAndComplete(chat, 'more', 'ok');
  assert.deepEqual(file.saved.threads.map((t) => t.id), ['a', 'c'], 'the two valid conversations are saved apart from the data file');
  assert.equal(file.conversations.files.has('b'), false, 'the malformed one is not moved');
  assert.deepEqual(plugin.chatData.threads.map((t) => t.id), ['a', 'c'], 'and not shown');
  assert.equal('threads' in file.data.chatSettings, false);
  const backup = JSON.parse(file.backups.get('data.json.bak-v4'));
  assert.deepEqual(backup.chatSettings.threads.find((t) => t.id === 'b'), broken, 'the backup still holds it');
});

test('a malformed message is dropped and the others are shown in order', async () => {
  const messages = [message('1', 'user', 'a'), message('2', 'robot', 'x'), message('3', 'assistant', 'b'), message('4', 'user', 'c')];
  const { plugin } = await loadPlugin({ chatSettings: chatData({ threads: [conversation('t', messages)], currentThreadId: 't' }) });
  const chat = await openChat(plugin);
  chat.messageList.renderAll();
  assert.deepEqual(chat.rendered.map((el) => el.message.content), ['a', 'b', 'c']);
});

test('a chat option with the wrong type falls back and the conversations stay', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: chatData({ autoIncludeContext: 'yes', threads: [conversation('a'), conversation('b')] }) });
  const chat = await openChat(plugin);
  assert.equal(chat.settings.autoIncludeContext, true);
  assert.equal(chat.settings.threads.length, 2);
  assert.deepEqual(file.saved.threads.map((t) => t.id), ['a', 'b'], 'both conversations are loaded');
});

test('chat data that is not an object: automatic note context is on, the saved conversation is unaffected, and the options stay', async () => {
  const disk = pluginDisk({ settingsVersion: 5, cliPath: '/x', chatSettings: 'broken' });
  const kept = conversation('k', [message('1', 'user', 'still here')]);
  const keptText = JSON.stringify({ formatVersion: 1, ...kept }, null, 2);
  disk.conversations.files.set('k', keptText);
  disk.conversations.index = JSON.stringify({ formatVersion: 1, currentId: 'k', conversations: [{ id: 'k' }] });
  const { plugin, file } = await loadPlugin(undefined, { disk });
  const chat = await openChat(plugin);
  assert.equal(chat.settings.autoIncludeContext, true);
  chat.messageList.renderAll();
  assert.deepEqual(chat.rendered.map((el) => el.message.content), ['still here'], 'the chat shows the saved conversation');
  chat.conversations.createNew();
  await settle();
  assert.equal(file.saved.threads.find((t) => t.id !== 'k').model, 'auto');
  assert.equal(file.conversations.files.get('k'), keptText, 'the saved conversation is unchanged');
  assert.equal(file.data.cliPath, '/x');
});

// ── One shared copy across chat views ─────────────────────────────────────────

test('two chat views: a new conversation in one and a reply in the other are both saved', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: chatData({ threads: [conversation('a', [message('0', 'user', 'earlier')])], currentThreadId: 'a' }) });
  const first = await openChat(plugin);
  const second = await openChat(plugin);

  first.conversations.createNew();
  await settle();
  const turn = await sendAndComplete(second, 'hello', 'reply in the second view');
  assert.equal(turn.thread.id, 'a', 'the second view sends to its own conversation');

  const saved = file.saved;
  assert.equal(saved.threads.length, 2);
  const newId = saved.threads[1].id;
  assert.notEqual(newId, 'a');
  assert.deepEqual(saved.threads[0].messages.map((m) => m.content), ['earlier', 'hello', 'reply in the second view']);
  assert.equal(saved.currentThreadId, newId, 'the conversation started last is current after a restart');

  const next = await sendAndComplete(second, 'again', 'ok');
  assert.equal(next.thread.id, 'a', 'the next message in the second view still goes to its conversation');
});

test('after a restart the chat shows the conversation started last', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: chatData({ threads: [conversation('a', [message('1', 'user', 'old')])], currentThreadId: 'a' }) });
  const first = await openChat(plugin);
  const second = await openChat(plugin);
  first.conversations.createNew();
  await settle();
  await second.onClose(); // e.g. the second view closes
  const newId = file.saved.currentThreadId;

  const { plugin: restarted } = await loadPlugin(undefined, { disk: file });
  const chat = await openChat(restarted);
  chat.messageList.renderAll();
  assert.deepEqual(chat.rendered, [], 'the new, empty conversation is shown');
  assert.equal(restarted.chatData.threads.length, 2);
  assert.equal(restarted.chatData.currentThreadId, newId);
});

// ── conversation-store wiring (tasks.md 5.2) ─────────────────────────────────

test('closing a chat view saves its conversation and the running turn\'s, each once', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: chatData({ threads: [conversation('a'), conversation('b')], currentThreadId: 'a' }) });
  const chat = await openChat(plugin);
  file.conversations.calls.length = 0;
  chat.timers = { setTimeout: () => 0, clearTimeout() {} }; // no sendFlow turn runs, so the wait ends at once
  chat.run.startTurn('b');
  await chat.onClose();
  assert.deepEqual(file.conversations.written.sort(), ['a', 'b']);
  file.conversations.calls.length = 0;
  chat.run.startTurn('a');
  await chat.onClose();
  assert.deepEqual(file.conversations.written, ['a']);
});

test('a new Copilot session of a conversation is recorded with it (onSessionCreated) and survives a restart', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: chatData({ threads: [conversation('a')], currentThreadId: 'a' }) });
  plugin.chatViewsInstance ??= { shownElsewhere: () => false }; // no workspace in this test's app
  const chat = new CopilotChatView({}, plugin.chatViewHost());
  chat.sessionManager.options.onSessionCreated('a', 'sess-1');
  chat.sessionManager.options.onSessionCreated('a', 'sess-2');
  await plugin.conversations.whenIdle();
  const { plugin: restarted } = await loadPlugin(undefined, { disk: file });
  assert.deepEqual(restarted.chatData.threads[0].sessionIds, ['sess-1', 'sess-2']);
});

test('a session that cannot be recorded is reported like a failed save', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: chatData({ threads: [conversation('a')], currentThreadId: 'a' }) });
  file.conversations.fail('writeConversation', { error: new Error('EROFS') });
  plugin.chatViewsInstance ??= { shownElsewhere: () => false }; // no workspace in this test's app
  const chat = new CopilotChatView({}, plugin.chatViewHost());
  chat.sessionManager.options.onSessionCreated('a', 'sess-1');
  await plugin.conversations.whenIdle();
  await settle();
  assert.equal(notices.filter((n) => /could not save a conversation/.test(n)).length, 1);
  assert.ok(plugin.logged.some((e) => e.level === 'error' && e.text.startsWith('Could not save the conversation')));
});

// ── diagnostics-logging wiring (task 5.1) ────────────────────────────────────

async function withDiagnostics(initial, { adapter } = {}) {
  const { plugin, file } = await loadPlugin(initial);
  plugin.manifest = { ...require('../manifest.json'), dir: '.obsidian/plugins/kinetic' };
  plugin.app = { workspace: { getLeavesOfType: () => [] }, vault: { getName: () => 'Vault', adapter: adapter ?? new FileSystemAdapter('/vaults/Vault') } };
  plugin.runtime = null;
  notices.length = 0;
  plugin.startDiagnostics();
  return { plugin, file };
}

test('diagnostics: the vault name, plugin id and base path reach the log path, and the default file is opened', async () => {
  diag.failWith = null;
  diag.sinks.length = 0;
  await withDiagnostics({});
  const facts = diag.facts.at(-1);
  assert.equal(facts.vaultName, 'Vault');
  assert.equal(facts.pluginId, 'kinetic');
  assert.equal(facts.vaultBasePath, '/vaults/Vault');
  assert.equal(facts.platform, process.platform);
  assert.equal(diag.sinks.length, 1);
  assert.equal(diag.sinks[0].options.path, diag.defaultPath);
  assert.equal(diag.sinks[0].options.createFolder, true);
});

test('diagnostics: a vault that is not on a FileSystemAdapter gives no base path', async () => {
  await withDiagnostics({}, { adapter: {} });
  assert.equal(diag.facts.at(-1).vaultBasePath, null);
});

test('diagnostics: an unwritable log file shows one notice naming the path and the reason', async () => {
  diag.failWith = 'EACCES: permission denied';
  try {
    await withDiagnostics({});
  } finally {
    diag.failWith = null;
  }
  const matching = notices.filter((n) => n.includes(`can't write its log file ${diag.defaultPath}: EACCES: permission denied`));
  assert.equal(matching.length, 1);
});

test('diagnostics: unloading the plugin closes the log file', async () => {
  diag.sinks.length = 0;
  const { plugin } = await withDiagnostics({});
  plugin.onunload();
  await settle();
  assert.equal(diag.sinks[0].closed, 1);
  assert.equal(plugin.diagnostics, null);
});

test('diagnostics: Open log folder opens the folder, or says that it does not exist', async () => {
  const { plugin } = await withDiagnostics({});
  const folder = diag.defaultPath.slice(0, diag.defaultPath.lastIndexOf('/'));
  diag.opened.length = 0;
  await plugin.openLogFolder();
  assert.deepEqual(diag.opened, []);
  assert.ok(notices.includes(`Log folder does not exist: ${folder}`));
  existing.add(folder);
  try {
    await plugin.openLogFolder();
  } finally {
    existing.delete(folder);
  }
  assert.deepEqual(diag.opened, [folder]);
});
