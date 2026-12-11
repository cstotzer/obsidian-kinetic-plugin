// Baseline for the settings requirements of plugin-settings, runtime-connection,
// chat-session, editor-actions and conversation-history, written against the
// code before plugin-settings-store moved it. The assertions go only through
// what survives that refactor (the data file, what the plugin starts or sends,
// what the chat shows); only the harness at the top changes with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks } = require('./helpers/active-note-stub.cjs');
const { stubRuntime } = require('./helpers/plugin-runtime.cjs');
const { pluginDisk } = require('./helpers/plugin-disk.cjs');

const notices = [];
class Notice {
  constructor(message) { notices.push(message); }
}

// Settings tab controls, by setting name.
const controls = [];
/** A DOM block that takes children and text and records nothing. */
const fakeBlock = () => ({ empty() {}, createDiv: () => fakeBlock(), createEl: () => fakeBlock(), appendText() {} });
class Setting {
  constructor() { this.settingEl = { style: {} }; this.descEl = fakeBlock(); this.name = ''; }
  setName(name) { this.name = name; return this; }
  setDesc() { return this; }
  setHeading() { return this; }
  control(kind) {
    const c = {
      kind, name: this.name, handler: null, value: undefined,
      inputEl: { style: {}, rows: 0, addClass() {}, listeners: {}, addEventListener(type, fn) { c.inputEl.listeners[type] = fn; } },
      setValue(v) { c.value = v; return c; }, setPlaceholder() { return c; },
      onChange(fn) { c.handler = fn; return c; }, addOption() { return c; },
      setButtonText() { return c; }, setCta() { return c; }, removeCta() { return c; }, buttonEl: { style: {} }, setClass() { return c; }, setWarning() { return c; }, setDisabled() { return c; }, onClick(fn) { c.handler = fn; return c; },
    };
    controls.push(c);
    return c;
  }
  addToggle(cb) { cb(this.control('toggle')); return this; }
  addText(cb) { cb(this.control('text')); return this; }
  addTextArea(cb) { cb(this.control('textarea')); return this; }
  addDropdown(cb) { cb(this.control('dropdown')); return this; }
  addButton(cb) { cb(this.control('button')); return this; }
}

let nextClient = null;
let lastClientOptions;
class CopilotClient {
  constructor(options) { lastClientOptions = options; return nextClient; }
}
const { fakeLauncherDeps } = require('./helpers/fake-launcher.cjs');

const diag = diagnosticsStubs();
const { fakeChatInput, chatInputMock, noteLinkCompletionMock } = require('./helpers/fake-chat-input.cjs');
const mocks = {
  './note-link-completion': noteLinkCompletionMock,
  './chat-input': chatInputMock(),
  ...diag.mocks,
  ...activeNoteMocks,
  obsidian: {
    normalizePath: require('./helpers/fake-vault.cjs').normalizePath,
    Plugin: class {}, Modal: class {}, PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; } },
    FuzzySuggestModal: class {}, SuggestModal: class {}, ItemView: class {}, Notice, Setting,
  },
  '@microsoft/copilot-sdk': {
    CopilotClient,
    RuntimeConnection: { forSpawnedStdio: (o) => o, forSpawnedTcp: (o) => o },
  },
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
const main = loadSource('main.ts', mocks);
const Plugin = main.default;

const tick = () => new Promise((resolve) => setImmediate(resolve));
/** Lets fire-and-forget saves (read, then write) finish. */
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

// ── Harness (the only part the refactor changes) ──────────────────────────────

/** Restarts Obsidian: a fresh plugin on what the last one saved. */
async function restartPlugin(file) {
  return (await loadPlugin(undefined, file)).plugin;
}

/**
 * The plugin with its settings loaded from `initial` (the saved data), or from
 * `disk` of an earlier start. Since conversation-store the disk is data.json
 * and the conversation folder (tests/helpers/plugin-disk.cjs).
 */
async function loadPlugin(initial, disk) {
  const plugin = Object.create(Plugin.prototype);
  plugin.manifest = require('../manifest.json');
  const file = disk ?? pluginDisk(initial);
  plugin.app = { vault: { configDir: '.obsidian' }, workspace: { getLeavesOfType: () => [], updateOptions: () => {} } };
  // The Kinetic folder section lists notes through the vault port (instruction-notes).
  plugin.obsidianVault = require('./helpers/fake-vault.cjs').fakeVault({});
  plugin.availableModels = [];
  plugin.runtime = null;
  await plugin.loadSettings(file.ports);
  await plugin.conversations.whenIdle();
  return { plugin, file };
}

/** The saved conversations and current id, as the next start reads them. */
function saved(file) {
  return file.saved;
}

/** The plugin options as the plugin uses them. */
function options(plugin) {
  const { cliPathOverride, cliPath } = plugin.settingsStore.get('runtime');
  const { defaultModel, actions } = plugin.settingsStore.get('actions');
  return { cliPathOverride, cliPath, defaultModel, actions };
}

/** A chat view of `plugin` with its DOM replaced by plain objects, opened on the saved data. */
async function openChat(plugin) {
  const chat = new CopilotChatView({}, plugin.chatViewHost());
  chat.rendered = [];
  chat.messagesContainer = { toggleClass() {}, empty() { chat.rendered = []; }, appendChild(el) { chat.rendered.push(el); } };
  chat.modelSelect = null;
  chat.input = fakeChatInput();
  chat.sendButton = { setText() {}, setAttribute() {}, addClass() {}, removeClass() {} };
  chat.selectionContextChip = null;
  chat.messageList.renderMessage = (message) => ({ el: { message }, render() {}, setStarting() {}, finish() {}, setVerbose() {}, destroy() {}, setRegenerate() {}, setContext() {}, layoutContext() {} });
  chat.messageList.scrollToBottom = () => {};
  chat.messageList.updateMessageContent = () => {};
  chat.turns = [];
  chat.sessionManager = {
    dispose: () => {},
    sendMessage(thread, prompt, onEvent) {
      const onDelta = (delta) => onEvent({ type: 'message-delta', messageId: 'm1', delta, at: 0 });
      return new Promise((resolve) => chat.turns.push({ prompt, onEvent, onDelta, finish: resolve }));
    },
    denyOpenPermissions() {},
    closeSession: async () => {},
    todos: () => [],
  };
  await chat.loadSettings();
  return chat;
}

// ── Helpers that only use the harness ─────────────────────────────────────────

async function settingsTab(plugin) {
  controls.length = 0;
  const tab = plugin.createSettingTab();
  tab.containerEl = fakeBlock();
  tab.display();
  return (kind, name, index = 0) => controls.filter((c) => c.kind === kind && c.name === name)[index];
}

async function sendAndComplete(chat, text, reply) {
  chat.input.text = text;
  const pending = chat.sendFlow.sendInput();
  await tick();
  const turn = chat.turns[chat.turns.length - 1];
  turn.onDelta(reply);
  turn.finish({ status: 'completed', text: reply });
  await pending;
}

const conversation = (id, messages = []) => ({ id, model: 'auto', messages, created: 1, updated: 1 });
const message = (id, role, content) => ({ id, role, content, timestamp: 1 });

let builtIns;
test.before(async () => {
  builtIns = options((await loadPlugin(null)).plugin).actions.map((a) => ({ ...a }));
});

// ── plugin-settings ───────────────────────────────────────────────────────────

test('plugin-settings: first start uses the default of every option', async () => {
  const { plugin } = await loadPlugin(null);
  const o = options(plugin);
  assert.equal(o.cliPathOverride, false);
  assert.equal(o.cliPath, '');
  assert.equal(o.defaultModel, 'auto');
  assert.ok(o.actions.length >= 8);
});

test('plugin-settings: data that is not an object loads with the defaults', async () => {
  const { plugin } = await loadPlugin('just text');
  const o = options(plugin);
  assert.equal(o.cliPathOverride, false);
  assert.equal(o.cliPath, '');
  assert.equal(o.defaultModel, 'auto');
  assert.deepEqual(o.actions.map((a) => a.name), builtIns.map((a) => a.name));
});

test('plugin-settings: an option with the wrong type falls back on its own', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: 'yes', cliPath: '/opt/copilot' });
  assert.equal(options(plugin).cliPathOverride, false);
  assert.equal(options(plugin).cliPath, '/opt/copilot');
});

test('plugin-settings: a malformed entry in a list is dropped and the valid ones kept', async () => {
  const valid1 = { name: 'Mine 1', icon: 'A', system: 's', prompt: 'p1' };
  const valid2 = { name: 'Mine 2', icon: 'B', system: 's', prompt: 'p2', replaceSelection: true };
  const broken = { name: 'Broken', icon: 'C', system: 's' }; // no prompt
  const { plugin } = await loadPlugin({ actions: [valid1, broken, valid2, ...builtIns] });
  const names = options(plugin).actions.map((a) => a.name);
  assert.deepEqual(names.slice(0, 2), ['Mine 1', 'Mine 2']);
  assert.ok(!names.includes('Broken'));
});

test('plugin-settings: each option change in the settings tab is saved right away', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: { threads: [], currentThreadId: null, defaultChatModel: 'auto', autoIncludeContext: true } });
  const control = await settingsTab(plugin);

  await control('toggle', 'Use custom CLI path').handler(true);
  assert.equal(file.writes, 1);
  assert.equal(file.data.cliPathOverride, true);

  const path = control('text', 'Path to Copilot executable');
  await path.handler('/opt/co');
  await path.handler('/opt/copilot');
  assert.equal(file.writes, 3);
  assert.equal(file.data.cliPath, '/opt/copilot');

  await control('textarea', 'Prompt', 0).handler('A new prompt');
  assert.equal(file.writes, 4);
  assert.equal(file.data.actions[0].prompt, 'A new prompt');
  assert.ok(file.data.chatSettings, 'the conversations stay in the data');
});

// ── runtime-connection ────────────────────────────────────────────────────────

test('runtime-connection: the override path is trimmed and started without searching', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: true, cliPath: '  /x/copilot  ' });
  const deps = fakeLauncherDeps({ files: ['/usr/bin/copilot', '/x/copilot'] });
  nextClient = {
    start: async () => {}, listModels: async () => [{ id: 'auto', name: 'Auto' }],
    getStatus: async () => ({ version: '1.0.117', protocolVersion: 4 }),
    getAuthStatus: async () => ({ isAuthenticated: true, authType: 'user', login: 'octo' }),
  };
  plugin.runtime = plugin.createRuntime({ launcherOptions: deps.options });
  await plugin.runtime.start();
  await settle();
  assert.equal(lastClientOptions.runtime.path, '/x/copilot');
  assert.ok(!deps.probe.checked.includes('/usr/bin/copilot'), 'no candidate was checked');
});

test('runtime-connection: the override with an empty path searches as when it is off', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: true, cliPath: '   ' });
  const deps = fakeLauncherDeps();
  notices.length = 0;
  plugin.runtime = plugin.createRuntime({ launcherOptions: deps.options });
  await plugin.runtime.start();
  await settle();
  assert.ok(deps.probe.checked.includes('/usr/bin/copilot'), 'the resolved PATH is searched');
  assert.ok(deps.probe.checked.includes('/opt/homebrew/bin/copilot'), 'the well-known locations are checked');
  assert.ok(notices.some((n) => n.includes('not found')));
});

// ── editor-actions ────────────────────────────────────────────────────────────

test('editor-actions: a fresh install lists the built-in actions, replacing and appending ones', async () => {
  const { plugin } = await loadPlugin(null);
  const actions = options(plugin).actions;
  assert.ok(actions.some((a) => a.replaceSelection === true));
  assert.ok(actions.some((a) => !a.replaceSelection));
});

test('editor-actions: a built-in action added by an update is appended after the saved ones', async () => {
  const custom = { name: 'Translate to German', icon: '🇩🇪', system: 's', prompt: 'Translate' };
  const edited = { ...builtIns[1], prompt: 'My own prompt' };
  const newOne = builtIns[builtIns.length - 1];
  const saved = [custom, builtIns[0], edited, ...builtIns.slice(2, -1)];
  const { plugin } = await loadPlugin({ actions: saved });
  const actions = options(plugin).actions;
  assert.deepEqual(actions.slice(0, saved.length), saved);
  assert.equal(actions.length, saved.length + 1);
  assert.deepEqual(actions[saved.length], newOne);
});

test('editor-actions: an action without its own model uses the default model', async () => {
  const { plugin } = await loadPlugin({ defaultModel: 'gpt-x' });
  const created = [];
  plugin.runtime = stubRuntime({
    createSession: async (options) => {
      created.push(options.model);
      throw new Error('stop here');
    },
  });
  const editor = {
    getSelection: () => 'text', getCursor: () => ({ line: 0, ch: 0 }), posToOffset: () => 0,
    offsetToPos: () => ({ line: 0, ch: 0 }), lastLine: () => 0, replaceRange: () => {},
    cm: { plugin: () => undefined },
  };
  await plugin.executeAction(editor, { name: 'A', icon: '', system: 's', prompt: 'p' });
  await plugin.executeAction(editor, { name: 'B', icon: '', system: 's', prompt: 'p', model: 'gpt-y' });
  assert.deepEqual(created, ['gpt-x', 'gpt-y']);
});

// ── chat-session and conversation-history ────────────────────────────────────

test('chat-session: a new conversation starts with the saved chat default model', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: { threads: [], currentThreadId: null, defaultChatModel: 'gpt-x', autoIncludeContext: true } });
  const chat = await openChat(plugin);
  chat.conversations.createNew();
  await settle();
  assert.equal(saved(file).threads[0].model, 'gpt-x');
});

test('chat-session: on a fresh install the first conversation uses auto', async () => {
  const { plugin, file } = await loadPlugin(null);
  const chat = await openChat(plugin);
  chat.conversations.createNew();
  await settle();
  assert.equal(saved(file).threads[0].model, 'auto');
  assert.equal(saved(file).currentThreadId, saved(file).threads[0].id, 'it is saved as current');
});

test('conversation-history: a completed reply is saved with the conversation', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: { threads: [conversation('t1')], currentThreadId: 't1', defaultChatModel: 'auto', autoIncludeContext: false } });
  const chat = await openChat(plugin);
  await sendAndComplete(chat, 'hello', 'Hi there.');
  const messages = saved(file).threads[0].messages;
  assert.deepEqual(messages.map((m) => [m.role, m.content]), [['user', 'hello'], ['assistant', 'Hi there.']]);
  assert.equal(saved(file).currentThreadId, 't1');
});

test('conversation-history: the chat reopens the current conversation with its messages in order', async () => {
  const messages = [message('1', 'user', 'a'), message('2', 'assistant', 'b'), message('3', 'user', 'c'), message('4', 'assistant', 'd')];
  const { plugin } = await loadPlugin({ chatSettings: { threads: [conversation('t0'), conversation('t1', messages)], currentThreadId: 't1', defaultChatModel: 'auto', autoIncludeContext: true } });
  const chat = await openChat(plugin);
  chat.messageList.renderAll();
  assert.deepEqual(chat.rendered.map((el) => el.message.content), ['a', 'b', 'c', 'd']);
});

test('conversation-history: a new conversation keeps the previous one in the saved data', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: { threads: [conversation('t1', [message('1', 'user', 'a')])], currentThreadId: 't1', defaultChatModel: 'auto', autoIncludeContext: true } });
  const chat = await openChat(plugin);
  chat.conversations.createNew();
  await settle();
  const { threads, currentThreadId } = saved(file);
  assert.equal(threads.length, 2);
  assert.equal(threads[0].id, 't1');
  assert.equal(currentThreadId, threads[1].id);
});

// ── plugin-settings: settings version (vault-read-tools, task 1.1) ────────────

test('plugin-settings: a save writes settingsVersion 5', async () => {
  const { plugin, file } = await loadPlugin(null);
  const control = await settingsTab(plugin);
  await control('toggle', 'Use custom CLI path').handler(true);
  assert.equal(file.data.settingsVersion, 5);
});

test('plugin-settings: version 3 data with vault tools off and no conversation loads with note changes off, and the next save writes version 5 with the new key', async () => {
  const saved = {
    settingsVersion: 3, cliPathOverride: true, cliPath: '/opt/copilot', defaultChatModel: 'gpt-x', logLevel: 'debug', futureOption: { x: 1 },
    vaultToolsEnabled: false, vaultToolsFolders: [],
    chatSettings: { autoIncludeContext: true },
  };
  const { plugin, file } = await loadPlugin(saved);
  assert.equal(file.writes, 0, 'loading writes nothing');
  assert.deepEqual(plugin.settingsStore.get('vaultTools'), { vaultWriteToolsEnabled: false, vaultToolsFolders: [], vaultWritableFolders: [] });
  const control = await settingsTab(plugin);
  await control('text', 'Path to Copilot executable').handler('/opt/copilot2');
  assert.equal(file.data.settingsVersion, 5);
  assert.equal(file.data.vaultWriteToolsEnabled, false);
  assert.equal('vaultToolsEnabled' in file.data, false);
  for (const key of ['cliPathOverride', 'defaultChatModel', 'logLevel', 'futureOption', 'vaultToolsFolders', 'chatSettings']) assert.deepEqual(file.data[key], saved[key], key);
  assert.equal(file.data.cliPath, '/opt/copilot2');
});

test('plugin-settings: version 3 data with conversations: loading moves them (the one write on load), and they are still shown', async () => {
  const saved = { settingsVersion: 3, vaultToolsEnabled: false, chatSettings: { threads: [conversation('t1', [message('1', 'user', 'a')])], currentThreadId: 't1', autoIncludeContext: true } };
  const { plugin, file } = await loadPlugin(saved);
  assert.equal(file.writes, 1);
  assert.equal(file.data.settingsVersion, 5);
  assert.equal('threads' in file.data.chatSettings, false);
  assert.deepEqual((await shownMessages(plugin)).map((m) => m.content), ['a']);
});

test('plugin-settings: a new setting with a default keeps the version (version 5, "Allowed folders")', async () => {
  const saved = { settingsVersion: 5, cliPath: '/opt/copilot', vaultWriteToolsEnabled: true, chatSettings: { autoIncludeContext: true } };
  const disk = pluginDisk(saved);
  disk.conversations.files.set('t1', JSON.stringify({ formatVersion: 1, ...conversation('t1') }));
  const { plugin, file } = await loadPlugin(undefined, disk);
  assert.deepEqual(plugin.settingsStore.get('vaultTools'), { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: [] });
  await plugin.settingsStore.update('vaultTools', (v) => { v.vaultToolsFolders = ['Projects']; });
  assert.equal(file.data.settingsVersion, 5);
  assert.deepEqual(file.data.vaultToolsFolders, ['Projects']);
  assert.equal(file.data.vaultWriteToolsEnabled, true);
  assert.equal(file.data.cliPath, '/opt/copilot');
  assert.deepEqual(file.saved.threads.map((t) => t.id), ['t1'], 'the conversation is still saved');
});

// ── plugin-settings requirements that conversation-store modifies (tasks.md 1.2) ──
// Named after the requirement. Other modified requirements are covered by:
// - "Saved data that cannot be read is not overwritten": settings-plugin.test.cjs, "data that cannot be read: …" and "a data.json that is not valid JSON …"
// - "Data from a newer plugin version is not overwritten": settings-plugin.test.cjs, "data from a newer version loads, …" (with a reply in that session)
// - "An invalid saved chat option falls back on its own": settings-plugin.test.cjs, "a chat option with the wrong type …" and "chat data that is not an object …"
// - "Migration step 3 → 4 …": the version 3 cases above.

/** The messages the chat of `plugin` shows for its current conversation. */
async function shownMessages(plugin) {
  const chat = await openChat(plugin);
  chat.messageList.renderAll();
  return chat.rendered.map((el) => el.message);
}

test('plugin-settings: Saving plugin options keeps saved conversations: they are unchanged and still there after a restart', async () => {
  const messages = [message('1', 'user', 'hi'), message('2', 'assistant', 'hello')];
  const { plugin, file } = await loadPlugin({ settingsVersion: 4, chatSettings: { threads: [conversation('t1', messages), conversation('t2', [message('3', 'user', 'other')])], currentThreadId: 't1', autoIncludeContext: true } });
  const control = await settingsTab(plugin);
  await control('toggle', 'Use custom CLI path').handler(true);
  await settle();
  const restarted = await restartPlugin(file);
  assert.equal(options(restarted).cliPathOverride, true);
  assert.deepEqual((await shownMessages(restarted)).map((m) => m.content), ['hi', 'hello']);
  const chat = await openChat(restarted);
  assert.deepEqual(chat.settings.threads.map((t) => t.id), ['t1', 't2']);
});

test('plugin-settings: Saving plugin options keeps saved conversations: an option change while no chat view is open', async () => {
  const { plugin, file } = await loadPlugin({ settingsVersion: 4, chatSettings: { threads: [conversation('t1', [message('1', 'user', 'kept')])], currentThreadId: 't1', autoIncludeContext: true } });
  await plugin.settingsStore.update('actions', (a) => { a.defaultModel = 'gpt-y'; });
  const restarted = await restartPlugin(file);
  assert.equal(options(restarted).defaultModel, 'gpt-y');
  assert.deepEqual((await shownMessages(restarted)).map((m) => m.content), ['kept']);
});

test('plugin-settings: Saved data carries a settings version: the next save adds it to data without a version and without conversations', async () => {
  const saved = { cliPath: '/opt/copilot', defaultModel: 'gpt-x' };
  const { plugin, file } = await loadPlugin(saved);
  const control = await settingsTab(plugin);
  await control('toggle', 'Use custom CLI path').handler(true);
  assert.equal(file.data.settingsVersion, 5);
  assert.equal(file.data.cliPathOverride, true);
  assert.equal(file.data.cliPath, '/opt/copilot');
  assert.equal(file.data.defaultModel, 'gpt-x');
});

test('plugin-settings: Older saved data is migrated when it loads: data before settings versions without conversations is not written', async () => {
  const { plugin, file } = await loadPlugin({ cliPathOverride: true });
  await settle();
  assert.equal(options(plugin).cliPathOverride, true);
  assert.equal(file.writes, 0);
});

test('plugin-settings: Older saved data is migrated when it loads: a cancelled reply from version 2 shows its text and a cancelled notice', async () => {
  const reply = { id: 'r', role: 'assistant', content: 'Half an answer\n\n_Cancelled_', timestamp: 1 };
  const { plugin, file } = await loadPlugin({ settingsVersion: 2, chatSettings: { threads: [conversation('t1', [message('1', 'user', 'q'), reply])], currentThreadId: 't1', autoIncludeContext: true } });
  await settle();
  // Step 4 → 5 is the one step that writes on load: it moves the conversations (conversation-store).
  assert.equal(file.writes, 1);
  assert.equal('threads' in file.data.chatSettings, false);
  const [, shown] = await shownMessages(plugin);
  assert.equal(shown.content, 'Half an answer');
  assert.equal(shown.turn.status, 'cancelled');
  assert.deepEqual(shown.items.map((i) => [i.kind, i.notice]), [['text', undefined], ['notice', 'cancelled']]);
});
