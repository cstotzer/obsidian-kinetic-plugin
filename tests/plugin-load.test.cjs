// runtime-connection "Plugin load does not wait for the CLI": onload() registers
// the settings tab, the chat view, the ribbon icon and every command before the
// CLI has started, and starts the CLI in the background.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { useRecordingLogger } = require('./helpers/recording-log.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks } = require('./helpers/active-note-stub.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');
const { fakeRuntimeWorld, deferred } = require('./helpers/fake-runtime.cjs');
const { pluginDisk } = require('./helpers/plugin-disk.cjs');
const { fakeLauncherDeps } = require('./helpers/fake-launcher.cjs');
const { memoryConversationStorage } = require('./helpers/memory-conversation-storage.cjs');

const notices = [];
/** A DocumentFragment stand-in: a notice with note links is built from one (note-link-display). */
class FakeFragment {
  constructor() { this.nodes = []; }
  appendText(text) { this.nodes.push(text); }
  appendChild(el) { this.nodes.push(el); }
  get textContent() { return this.nodes.map((node) => (typeof node === 'string' ? node : node.textContent)).join(''); }
}
globalThis.createFragment = () => new FakeFragment();
globalThis.createEl = require('./helpers/fake-dom.cjs').createEl;
const fragments = [];
class Notice {
  constructor(message) {
    if (typeof message !== 'string') fragments.push(message);
    notices.push(typeof message === 'string' ? message : message.textContent);
  }
}

/** Recording stand-ins for the editor's modules (editor-actions): the action palette modal, the inline edit popup and the diff review. */
const editorStubs = {
  modals: [],
  popups: [],
  diffs: [],
  highlightHosts: [],
  highlightsKey: { highlights: true },
  refreshes: 0,
  reset() { this.modals.length = 0; this.popups.length = 0; this.diffs.length = 0; this.highlightHosts.length = 0; this.refreshes = 0; },
};
class FakeFuzzySuggestModal {
  constructor(app) { this.app = app; }
  setPlaceholder(text) { this.placeholder = text; }
  open() { editorStubs.modals.push(this); }
}
class FakeInlineEditPopup {
  constructor(view, from, to, models, defaultModel, onSubmit, onDismiss) {
    Object.assign(this, { view, from, to, models, defaultModel, onSubmit, onDismiss, shown: 0, dismissed: 0 });
    editorStubs.popups.push(this);
  }
  show() { this.shown++; }
  dismiss() { this.dismissed++; }
}

class FakeChatView {}

/** What the command's dialog for edited notes was asked and answers. */
const dialogStub = { asked: [], choice: 'cancel' };

const diag = diagnosticsStubs();
const mocks = {
  ...diag.mocks,
  ...activeNoteMocks,
  obsidian: {
    Plugin: class {}, Modal: class {}, Setting: class {}, FuzzySuggestModal: FakeFuzzySuggestModal, SuggestModal: class {}, ItemView: class {}, Notice, FileSystemAdapter: class {}, normalizePath: require('./helpers/fake-vault.cjs').normalizePath, Keymap: { isModEvent: () => false },
    PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; } },
  },
  '@microsoft/copilot-sdk': { CopilotClient: class {}, RuntimeConnection: {} },
  './ui/editor/spinner-plugin': { spinnerPlugin: {} },
  './ui/editor/change-highlights': { changeHighlights: (host) => { editorStubs.highlightHosts.push(host); return { extension: editorStubs.highlightsKey, refresh: () => { editorStubs.refreshes++; } }; } },
  './ui/editor/request-position-tracker': { requestPositionTracker: {}, trackSelectionRange: () => null, getTrackedRange: () => null, releaseTrackedRange: () => {} },
  './inline-edit-popup': { InlineEditPopup: FakeInlineEditPopup },
  './ui/editor/inline-diff-view': { inlineDiffField: {}, showInlineDiff: async (...args) => { editorStubs.diffs.push(args.slice(1)); return 'keep'; } },
  './core/chat-session/session-manager': {},
  './ui/chat/decline-dialog': { askAboutEdits: async (_app, labels) => { dialogStub.asked.push(labels); return dialogStub.choice; } },
  './ui/chat/chat-view': { CopilotChatView: FakeChatView, VIEW_TYPE_COPILOT_CHAT: 'kinetic-chat' },
  './chat-view': { CopilotChatView: FakeChatView, VIEW_TYPE_COPILOT_CHAT: 'kinetic-chat' },
  './adapters/obsidian/vault-watcher': { ObsidianVaultWatcher: class { register() {} watch() { return () => {}; } unload() {} } },
  fs: { existsSync: () => false, mkdirSync: () => {} },
};
// editor-actions.ts imports the editor modules by their own paths and main.ts by ui/editor/...; loadSource matches the specifier as written, so one stub sits under each.
mocks['./spinner-plugin'] = mocks['./ui/editor/spinner-plugin'];
mocks['./change-highlights'] = mocks['./ui/editor/change-highlights'];
mocks['./request-position-tracker'] = mocks['./ui/editor/request-position-tracker'];
mocks['./inline-diff-view'] = mocks['./ui/editor/inline-diff-view'];
const Plugin = loadSource('main.ts', mocks).default;
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** A plugin whose Obsidian registration calls are recorded, and whose CLI start waits for `gate`. */
function createPlugin() {
  globalThis.activeDocument = {};
  const plugin = Object.create(Plugin.prototype);
  useRecordingLogger(plugin);
  // Field initializers do not run without the constructor.
  Object.defineProperty(plugin, 'toolRules', { value: new ToolRuleRegistry() });
  const registered = { postProcessors: [], extensions: [], commands: [], commandObjects: [], tabs: 0, views: [], hoverSources: [], ribbon: 0, order: [], vaultEvents: [], layoutReady: [], localStorage: {}, activeFile: null };
  plugin.manifest = require('../manifest.json');
  plugin.app = {
    vault: { getName: () => 'Vault', configDir: '.obsidian', adapter: {}, on: (name, callback) => { registered.vaultEvents.push([name, callback]); return {}; } },
    workspace: { getLeavesOfType: () => [], on: () => ({}), getActiveFile: () => registered.activeFile, onLayoutReady: (callback) => { registered.layoutReady.push(callback); } },
    loadLocalStorage: (key) => registered.localStorage[key] ?? null,
    saveLocalStorage: (key, value) => { if (value === null) delete registered.localStorage[key]; else registered.localStorage[key] = value; },
  };
  plugin.loadSettings = async function () { this.settingsStore = storeWith({}); };
  plugin.addSettingTab = () => { registered.tabs++; registered.order.push('settings tab'); };
  plugin.registerEditorExtension = (extension) => { registered.extensions.push(extension); };
  plugin.registerMarkdownPostProcessor = (processor, sortOrder) => { registered.postProcessors.push({ processor, sortOrder }); };
  plugin.registerView = (type) => { registered.views.push(type); registered.order.push('view'); };
  plugin.registerHoverLinkSource = (type, info) => { registered.hoverSources.push([type, info.display]); };
  plugin.addRibbonIcon = () => { registered.ribbon++; };
  plugin.registerDomEvent = () => {};
  plugin.registerEvent = () => {};
  plugin.addCommand = (command) => { registered.commands.push(command.id); registered.commandObjects.push(command); };

  const world = fakeRuntimeWorld();
  const gate = deferred();
  const launcher = {
    async prepare() {
      registered.order.push(`prepare after ${registered.commands.length} commands`);
      await gate.promise;
      return world.defaultPlan;
    },
  };
  plugin.createRuntime = () => Plugin.prototype.createRuntime.call(plugin, { launcher, factory: world.factory });
  return { plugin, registered, gate, world };
}

test('commands, the chat view and the settings tab exist while the CLI is still starting', async () => {
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  assert.equal(registered.tabs, 1);
  assert.deepEqual(registered.views, ['kinetic-chat']);
  assert.deepEqual(registered.hoverSources, [['kinetic-chat', 'Kinetic chat']]);
  assert.equal(registered.ribbon, 1);
  for (const id of ['open-chat', 'toggle-chat', 'toggle-verbose-transcript', 'action-palette', 'inline-edit', 'decline-agent-changes']) {
    assert.ok(registered.commands.includes(id), id);
  }
  assert.ok(registered.commands.some((id) => id.startsWith('action-') && id !== 'action-palette'), 'the action commands');
  await settle();
  assert.equal(plugin.runtime.state.status, 'starting', 'onload returned before the CLI started');

  gate.resolve();
  await settle();
  assert.equal(plugin.runtime.state.status, 'ready');
  await plugin.runtime.shutdown();
});

test('the fixed commands, besides one per action, none with a default hotkey (baseline, plus decline-agent-changes and the conversation-list commands)', async () => {
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  const actionIds = new Set(plugin.settingsStore.get('actions').actions.map((a) => 'action-' + a.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')));
  assert.deepEqual(registered.commands.filter((id) => !actionIds.has(id)),
    ['open-chat', 'toggle-chat', 'new-agent', 'new-skill', 'toggle-verbose-transcript', 'open-conversation-history', 'rename-current-conversation', 'delete-current-conversation', 'action-palette', 'inline-edit', 'decline-agent-changes']);
  assert.ok(registered.commandObjects.every((c) => c.hotkeys === undefined));
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

// conversation-list task 4.6 (design.md Decision 9).
test('"Open conversation history" and "Rename current conversation" act on the chat view, opening the chat first when none is open', async () => {
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  const calls = [];
  const view = { openHistory: () => calls.push('history'), openRename: () => calls.push('rename') };
  let views = [];
  plugin.app.workspace.getActiveViewOfType = () => null;
  plugin.app.workspace.revealLeaf = async () => {};
  plugin.app.workspace.setActiveLeaf = () => {};
  plugin.chatViews.list = () => views;
  plugin.chatViews.activate = async () => { calls.push('open chat'); views = [view]; };
  const run = async (id) => { registered.commandObjects.find((c) => c.id === id).callback(); await settle(); };
  await run('open-conversation-history');
  await run('rename-current-conversation');
  assert.deepEqual(calls, ['open chat', 'history', 'rename']);
  assert.equal(registered.commandObjects.find((c) => c.id === 'open-conversation-history').name, 'Open conversation history');
  assert.equal(registered.commandObjects.find((c) => c.id === 'rename-current-conversation').name, 'Rename current conversation');
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

// ── chat-view-host group 1: the chat views' registry and the menu, through the entry points onload registers ──

/** A fake workspace that tracks chat leaves: opening a right leaf adds one, detach removes it. */
function chatWorkspace(plugin, { open = 0 } = {}) {
  const calls = [];
  const leaves = [];
  const newLeaf = () => {
    const leaf = { view: new FakeChatView(), loadIfDeferred: async () => {}, detach() { calls.push('detach'); leaves.splice(leaves.indexOf(leaf), 1); } };
    leaf.view.leaf = leaf;
    return leaf;
  };
  for (let i = 0; i < open; i++) leaves.push(newLeaf());
  const workspace = plugin.app.workspace;
  workspace.getLeavesOfType = (type) => (type === 'kinetic-chat' ? [...leaves] : []);
  workspace.getRightLeaf = (split) => {
    calls.push(`getRightLeaf ${split}`);
    return { setViewState: async (state) => { calls.push(`setViewState ${state.type} ${state.active}`); leaves.push(newLeaf()); } };
  };
  workspace.revealLeaf = async (leaf) => { calls.push(['revealLeaf', leaves.indexOf(leaf)]); };
  workspace.setActiveLeaf = (leaf, options) => { calls.push(['setActiveLeaf', leaves.indexOf(leaf), options]); };
  return { calls, leaves };
}

async function loaded(options) {
  const world = createPlugin();
  const { plugin, registered } = world;
  let ribbon = null;
  plugin.addRibbonIcon = (icon, title, callback) => { ribbon = { icon, title, callback }; };
  const handlers = {};
  plugin.app.workspace.on = (name, callback) => { handlers[name] = callback; return {}; };
  const chat = chatWorkspace(plugin, options);
  await plugin.onload();
  const command = (id) => registered.commandObjects.find((c) => c.id === id);
  const finish = async () => { world.gate.resolve(); await settle(); await plugin.runtime.shutdown(); };
  return { ...world, ...chat, ribbon, handlers, command, finish };
}

test('chat opens from the ribbon and "Open chat": a right leaf of type kinetic-chat is opened and focused when none is open', async () => {
  const world = await loaded();
  assert.deepEqual([world.ribbon.icon, world.ribbon.title], ['message-square', 'Open Kinetic chat']);
  world.ribbon.callback();
  await settle();
  assert.deepEqual(world.calls, ['getRightLeaf false', 'setViewState kinetic-chat true', ['revealLeaf', 0], ['setActiveLeaf', 0, { focus: true }]]);
  assert.equal(world.leaves.length, 1);

  const second = await loaded();
  second.command('open-chat').callback();
  await settle();
  assert.deepEqual(second.calls, ['getRightLeaf false', 'setViewState kinetic-chat true', ['revealLeaf', 0], ['setActiveLeaf', 0, { focus: true }]]);
  await world.finish();
  await second.finish();
});

test('chat opens from the ribbon and "Open chat": an open chat is focused and no second one is opened', async () => {
  const world = await loaded({ open: 1 });
  world.ribbon.callback();
  await settle();
  world.command('open-chat').callback();
  await settle();
  assert.deepEqual(world.calls, [['revealLeaf', 0], ['setActiveLeaf', 0, { focus: true }], ['revealLeaf', 0], ['setActiveLeaf', 0, { focus: true }]]);
  assert.equal(world.leaves.length, 1);
  await world.finish();
});

test('the conversation commands reveal and focus the open chat before they act on it', async () => {
  const commands = { 'open-conversation-history': 'openHistory', 'rename-current-conversation': 'openRename', 'delete-current-conversation': 'deleteCurrent' };
  for (const [id, method] of Object.entries(commands)) {
    const world = await loaded({ open: 2 });
    // The second view is the active one: its own leaf is revealed, not the first chat leaf.
    const view = world.leaves[1].view;
    view[method] = () => { world.calls.push(method); };
    world.plugin.app.workspace.getActiveViewOfType = () => view;
    world.command(id).callback();
    await settle();
    assert.deepEqual(world.calls, [['revealLeaf', 1], ['setActiveLeaf', 1, { focus: true }], method], id);
    await world.finish();
  }
});

test('"Toggle chat" detaches every chat leaf when some are open, and opens one when none is', async () => {
  const world = await loaded({ open: 2 });
  world.command('toggle-chat').callback();
  await settle();
  assert.deepEqual(world.calls, ['detach', 'detach']);
  assert.equal(world.leaves.length, 0);
  world.calls.length = 0;
  world.command('toggle-chat').callback();
  await settle();
  assert.deepEqual(world.calls, ['getRightLeaf false', 'setViewState kinetic-chat true', ['revealLeaf', 0], ['setActiveLeaf', 0, { focus: true }]]);
  assert.equal(world.leaves.length, 1);
  await world.finish();
});

test('the editor menu adds "Send to Kinetic chat" only with a selection; its click hands the chat view the text, the note and the lines', async () => {
  const world = await loaded({ open: 1 });
  const handed = [];
  world.leaves[0].view.setContextAndFocus = (selection) => handed.push(selection);
  const items = [];
  const menu = { addItem: (build) => { const item = { title: null, icon: null, click: null, setTitle(t) { this.title = t; return this; }, setIcon(i) { this.icon = i; return this; }, onClick(f) { this.click = f; return this; } }; build(item); items.push(item); } };
  const view = { file: { basename: 'Ideas', path: 'Notes/Ideas.md' } };

  world.handlers['editor-menu'](menu, { getSelection: () => '' }, view);
  assert.equal(items.length, 0, 'no selection: no item');
  world.handlers['editor-menu'](menu, { getSelection: () => 'words' }, view);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].title, items[0].icon], ['Send to Kinetic chat', 'message-square']);
  items[0].click();
  await settle();
  // selectionLines is the stubbed adapter function ('./adapters/obsidian/active-note'): { fromLine: 1, toLine: 1 }.
  assert.deepEqual(handed, [{ text: 'words', sourceFile: 'Ideas', path: 'Notes/Ideas.md', fromLine: 1, toLine: 1 }]);
  await world.finish();
});

test('refreshChatTitles refreshes the title of every chat view', async () => {
  const world = await loaded({ open: 2 });
  const refreshed = [];
  world.leaves.forEach((leaf, i) => { leaf.view.refreshTitle = () => refreshed.push(i); });
  world.plugin.refreshChatTitles();
  assert.deepEqual(refreshed, [0, 1]);
  await world.finish();
});

test('the runtime\'s beforeStop resets the sessions of every chat view', async () => {
  const world = await loaded({ open: 2 });
  const reset = [];
  world.leaves.forEach((leaf, i) => { leaf.view.resetSessions = async (cause) => { reset.push([i, cause]); }; });
  await world.plugin.runtime.options.beforeStop('restart');
  assert.deepEqual(reset, [[0, 'restart'], [1, 'restart']]);
  reset.length = 0;
  await world.plugin.runtime.options.beforeStop('unload');
  assert.deepEqual(reset, [[0, 'unload'], [1, 'unload']], 'the cause reaches every view');
  await world.finish();
});

test('the CLI is looked for only after everything is registered', async () => {
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  await settle();
  const prepare = registered.order.find((entry) => entry.startsWith('prepare'));
  assert.equal(prepare, `prepare after ${registered.commands.length} commands`);
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

// ── runtime-crash-recovery: the PID file and the leftover sweep are wired (task 4.3) ──

test('the launcher and the SDK factory get the PID file next to the default log file; the launcher also the process table', () => {
  const plugin = Object.create(Plugin.prototype);
  useRecordingLogger(plugin);
  plugin.manifest = require('../manifest.json');
  plugin.app = { vault: { getName: () => 'Vault', adapter: {} }, workspace: { getLeavesOfType: () => [] } };
  plugin.settingsStore = storeWith({});
  plugin.startDiagnostics();
  const runtime = plugin.createRuntime();
  const launcher = runtime.options.launcher;
  const factory = runtime.options.factory;
  assert.equal(launcher.options.pidFile.path, '/logs/kinetic/Vault-abc123.cli-pids.json');
  assert.equal(launcher.options.processTable, diag.processTables.at(-1));
  assert.equal(factory.options.pidFile, launcher.options.pidFile, 'one PID file for records and the sweep');
  assert.equal(factory.options.vaultId, 'Vault-abc123');
  runtime.shutdown();
});

test('without a default log file (no diagnostics yet) no PID file is used', () => {
  const plugin = Object.create(Plugin.prototype);
  useRecordingLogger(plugin);
  plugin.manifest = require('../manifest.json');
  plugin.settingsStore = storeWith({});
  const runtime = plugin.createRuntime();
  assert.equal(runtime.options.launcher.options.pidFile, undefined);
  assert.equal(runtime.options.factory.options.pidFile, undefined);
  runtime.shutdown();
});

// rename-kinetic-runtime 1.1: the real log paths, so the folder follows whatever id the manifest says.
test('the default log folder, and the CLI PID file beside it, are named after the manifest id', () => {
  const realPaths = { ...mocks };
  delete realPaths['./adapters/node/log-paths'];
  const RealPathsPlugin = loadSource('main.ts', realPaths).default;
  const plugin = Object.create(RealPathsPlugin.prototype);
  useRecordingLogger(plugin);
  plugin.manifest = { id: 'some-plugin' };
  plugin.app = { vault: { getName: () => 'Vault', adapter: {} }, workspace: { getLeavesOfType: () => [] } };
  plugin.settingsStore = storeWith({});
  plugin.startDiagnostics();
  const runtime = plugin.createRuntime();
  const parts = (file) => file.split(/[\\/]/);
  assert.ok(parts(plugin.defaultLogFilePath).includes('some-plugin'), plugin.defaultLogFilePath);
  const pidFile = runtime.options.launcher.options.pidFile.path;
  assert.deepEqual(parts(pidFile).slice(0, -1), parts(plugin.defaultLogFilePath).slice(0, -1), 'beside the log file');
  assert.equal(parts(pidFile).at(-1), 'Vault.cli-pids.json');
  runtime.shutdown();
});

// rename-kinetic-runtime 3.2: the real manifest names the folders outside the vault.
test('the plugin is "kinetic": the CLI working folder and the default log folder are named after the manifest id', async () => {
  const manifest = require('../manifest.json');
  assert.equal(manifest.id, 'kinetic');
  const realPaths = { ...mocks };
  delete realPaths['./adapters/node/log-paths'];
  const RealPathsPlugin = loadSource('main.ts', realPaths).default;
  const plugin = Object.create(RealPathsPlugin.prototype);
  useRecordingLogger(plugin);
  plugin.manifest = manifest;
  plugin.app = { vault: { getName: () => 'Vault', adapter: {} }, workspace: { getLeavesOfType: () => [] } };
  plugin.settingsStore = storeWith({});
  plugin.startDiagnostics();
  const deps = fakeLauncherDeps({ files: ['/opt/homebrew/bin/copilot'], env: { PATH: '/opt/homebrew/bin' }, ensureDirectory: () => {} });
  const runtime = plugin.createRuntime({ launcherOptions: deps.options });
  const plan = await runtime.options.launcher.prepare();
  assert.equal(plan.launch.workingDirectory, '/Users/me/Library/Application Support/kinetic/workspace');
  const folder = plugin.defaultLogFilePath.split(/[\\/]/).slice(0, -1);
  assert.ok(folder.slice(-2).includes(manifest.id), plugin.defaultLogFilePath); // Logs/<id> or <id>/logs
  runtime.shutdown();
});

// ── vault-tools: the service, its rules and its log are wired (vault-read-tools, task 4.3) ──

test('onload creates the vault tools on the settings store, registers their read and write rules and gives the SDK factory the vault-tools log', async () => {
  const { plugin, gate } = createPlugin();
  await plugin.onload();
  assert.ok(plugin.vaultTools, 'plugin.vaultTools exists');
  const reads = ['vault_read_note', 'vault_list_folder', 'vault_search_notes'];
  assert.deepEqual(plugin.vaultTools.tools().map((t) => t.name), reads, 'note changes are off by default');
  for (const name of reads) assert.equal(plugin.toolRules.lookup(name).access, 'read');
  for (const name of ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note']) assert.equal(plugin.toolRules.lookup(name).access, 'write');
  await plugin.settingsStore.update('vaultTools', (v) => { v.vaultWriteToolsEnabled = true; });
  assert.deepEqual(plugin.vaultTools.tools().map((t) => t.name), [...reads, 'vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note'], 'the setting is read live');
  await plugin.settingsStore.update('vaultTools', (v) => { v.vaultWriteToolsEnabled = false; });
  assert.deepEqual(plugin.vaultTools.tools().map((t) => t.name), reads);
  gate.resolve();
  await plugin.runtime.shutdown();

  const fresh = Object.create(Plugin.prototype);
  const entries = useRecordingLogger(fresh);
  Object.defineProperty(fresh, 'toolRules', { value: new ToolRuleRegistry() });
  fresh.manifest = require('../manifest.json');
  fresh.app = { vault: { getName: () => 'Vault', adapter: {} }, workspace: { getLeavesOfType: () => [] } };
  fresh.settingsStore = storeWith({});
  const runtime = fresh.createRuntime();
  runtime.options.factory.options.pluginToolLog.error('probe');
  assert.ok(entries.some((e) => e.source === 'vault-tools' && e.text === 'probe'));
  runtime.shutdown();
});

// ── turn-review: the command "Decline agent changes in this note" (design.md Decision 11, task 4.3) ──

test('the command: id decline-agent-changes, its name, no hotkey; no active note, no review, a decline, and two conversations', async () => {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, registered, gate } = createPlugin();
  const vault = fakeVault({ notes: { 'VT/Plan.md': 'plan after', 'VT/Other.md': 'other' } });
  Object.defineProperty(plugin, 'vaultPort', { value: vault });
  const opened = [];
  plugin.app.vault.getFileByPath = (path) => (vault.stat(path) ? { path } : null);
  plugin.app.workspace.openLinkText = async (...args) => { opened.push(args); };
  await plugin.onload();
  const command = registered.commandObjects.find((c) => c.id === 'decline-agent-changes');
  assert.equal(command.name, 'Decline agent changes in this note');
  assert.equal(command.hotkeys, undefined);
  assert.equal(typeof command.callback, 'function');
  const run = async () => { notices.length = 0; fragments.length = 0; command.callback(); await settle(); return notices.slice(); };

  assert.deepEqual(await run(), ["Open a note to decline the agent's changes in it."]);
  registered.activeFile = { path: 'VT/Plan.md', extension: 'md' };
  assert.deepEqual(await run(), ['Plan has no agent changes to decline.']);
  registered.activeFile = { path: 'VT/image.png', extension: 'png' };
  assert.deepEqual(await run(), ["Open a note to decline the agent's changes in it."], 'Markdown notes only');

  // Two conversations changed the note: the one shown in the active chat view is declined.
  registered.activeFile = { path: 'VT/Plan.md', extension: 'md' };
  const { reviews } = plugin.vaultTools;
  plugin.conversations = { data: { threads: ['conv-1', 'conv-2', 'conv-3'].map((id) => ({ id, model: 'auto', messages: [], created: 0, updated: 0 })) } };
  reviews.bind('a', 'conv-1', 't1');
  reviews.bind('b', 'conv-2', 't1');
  // A clock that always advances: two writes in one millisecond would tie for "newest" (a flaky test before).
  const realNow = Date.now;
  let tick = realNow();
  Date.now = () => ++tick;
  try {
    plugin.vaultTools.journal.record({ id: 'a', tool: 'vault_edit_note', path: 'VT/Plan.md', before: 'plan before', after: 'plan after' });
    plugin.vaultTools.journal.record({ id: 'b', tool: 'vault_edit_note', path: 'VT/Plan.md', before: 'plan after', after: 'plan after' });
  } finally { Date.now = realNow; }
  plugin.chatViewsInstance = { shownConversationId: () => 'conv-1' };
  assert.deepEqual(await run(), ["Declined the agent's changes in Plan."]);
  assert.equal(vault.textOf('VT/Plan.md'), 'plan before');
  assert.deepEqual(reviews.reviewsOf('VT/Plan.md').map((r) => r.conversationId), ['conv-2'], 'the other conversation keeps its review');
  assert.match(plugin.vaultTools.declinedNotes.take('conv-1'), /\[\[VT\/Plan\]\]/);
  assert.equal(plugin.vaultTools.declinedNotes.take('conv-2'), null);
  // The note in the notice is a link that opens the note's vault path (note-link-display, Decision 6).
  const [link] = fragments[0].nodes.filter((node) => typeof node !== 'string');
  assert.equal(link.getAttribute('data-note-path'), 'VT/Plan.md');
  link.dispatch('click');
  assert.deepEqual(opened, [['VT/Plan.md', '', false]]);

  // Without a chat view showing either, the review with the newest write is declined.
  reviews.bind('c', 'conv-3', 't1');
  Date.now = () => ++tick;
  try {
    plugin.vaultTools.journal.record({ id: 'c', tool: 'vault_edit_note', path: 'VT/Plan.md', before: 'plan before', after: 'plan later' });
  } finally { Date.now = realNow; }
  vault.setText('VT/Plan.md', 'plan later');
  plugin.chatViewsInstance = { shownConversationId: () => null };
  await run();
  assert.deepEqual(reviews.reviewsOf('VT/Plan.md').map((r) => r.conversationId), ['conv-2']);
  assert.equal(vault.textOf('VT/Plan.md'), 'plan before');

  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

test('the command: a note the agent created and nothing typed is moved to the trash; an edited note is reverted (change-highlights 1.1, today\'s behaviour)', async () => {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, registered, gate } = createPlugin();
  const vault = fakeVault({ notes: { 'VT/New.md': 'agent text', 'VT/Plan.md': 'plan after' } });
  Object.defineProperty(plugin, 'vaultPort', { value: vault });
  plugin.app.vault.getFileByPath = (path) => (vault.stat(path) ? { path } : null);
  await plugin.onload();
  const command = registered.commandObjects.find((c) => c.id === 'decline-agent-changes');
  plugin.chatViewsInstance = { shownConversationId: () => 'conv-1' };
  plugin.conversations = { data: { threads: [{ id: 'conv-1', model: 'auto', messages: [], created: 0, updated: 0 }] } };
  const { reviews, journal } = plugin.vaultTools;
  reviews.bind('a', 'conv-1', 't1');
  journal.record({ id: 'a', tool: 'vault_create_note', path: 'VT/New.md', before: null, after: 'agent text' });
  registered.activeFile = { path: 'VT/New.md', extension: 'md' };
  command.callback();
  await settle();
  assert.equal(vault.stat('VT/New.md'), null, 'the created note is gone');
  assert.equal(reviews.reviewsOf('VT/New.md').length, 0);

  reviews.bind('b', 'conv-1', 't2');
  journal.record({ id: 'b', tool: 'vault_edit_note', path: 'VT/Plan.md', before: 'plan before', after: 'plan after' });
  registered.activeFile = { path: 'VT/Plan.md', extension: 'md' };
  command.callback();
  await settle();
  assert.equal(vault.textOf('VT/Plan.md'), 'plan before');
  assert.equal(reviews.reviewsOf('VT/Plan.md').length, 0);

  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

// ── change-highlights 4.1: the command saves the note's open editors first ──

async function saveWorld() {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, registered, gate } = createPlugin();
  useRecordingLogger(plugin);
  const entries = [];
  const vault = fakeVault({ notes: { 'VT/New.md': 'agent text', 'VT/Plan.md': L('top', 'agent', 'bottom') } });
  Object.defineProperty(plugin, 'vaultPort', { value: vault });
  plugin.app.vault.getFileByPath = (path) => (vault.stat(path) ? { path } : null);
  const order = [];
  const leaves = [];
  plugin.app.workspace.getLeavesOfType = (type) => (type === 'markdown' ? leaves : []);
  /** A markdown leaf for `path` whose save writes `typed` to the vault, or rejects. */
  const leaf = (path, { typed, fail } = {}) => leaves.push({ view: { file: { path }, save: async () => {
    order.push('save');
    if (fail) throw new Error('disk full');
    if (typed !== undefined) vault.setText(path, typed);
  } } });
  await plugin.onload();
  // onload gives the logger the diagnostics service's file sink; record again.
  plugin.logger.setFileSink({ write: (r) => entries.push({ level: r.level, source: r.source, text: r.line.split('] ').slice(1).join('] ') }), flush: async () => {}, close: async () => {} });
  plugin.chatViewsInstance = { shownConversationId: () => 'conv-1' };
  plugin.conversations = { data: { threads: [{ id: 'conv-1', model: 'auto', messages: [], created: 0, updated: 0 }] } };
  const { reviews, journal } = plugin.vaultTools;
  const record = (id, entry) => { reviews.bind(id, 'conv-1', id); journal.record({ id, tool: 'vault_edit_note', ...entry }); };
  for (const name of ['transform', 'trashIfUnchanged']) {
    const original = vault[name].bind(vault);
    vault[name] = (...args) => { order.push(name); return original(...args); };
  }
  const command = registered.commandObjects.find((c) => c.id === 'decline-agent-changes');
  const run = async (path) => { registered.activeFile = { path, extension: 'md' }; notices.length = 0; command.callback(); await settle(); return notices.slice(); };
  const finish = async () => { gate.resolve(); await settle(); await plugin.runtime.shutdown(); };
  return { plugin, vault, reviews, record, leaf, order, entries, run, finish };
}
const L = (...lines) => lines.join('\n');

test('the command: save runs before the vault is read; a created note with a word typed and not yet saved is refused and keeps the word', async () => {
  const w = await saveWorld();
  w.record('a', { tool: 'vault_create_note', path: 'VT/New.md', before: null, after: 'agent text' });
  w.leaf('VT/New.md', { typed: 'agent text word' });
  // The note is edited now, so the command asks first (change-sets D7); "Keep my edits" keeps it.
  dialogStub.asked.length = 0;
  dialogStub.choice = 'keep';
  const shown = await w.run('VT/New.md');
  assert.deepEqual(dialogStub.asked, [['New']]);
  assert.deepEqual(w.order.slice(0, 2), ['save', 'trashIfUnchanged']);
  assert.equal(w.vault.textOf('VT/New.md'), 'agent text word');
  assert.equal(w.reviews.reviewsOf('VT/New.md').length, 1, 'refused: the review stays open');
  assert.equal(shown.length, 1);
  await w.finish();
});

test('the command: an edited note with a typed line keeps it after the decline', async () => {
  const w = await saveWorld();
  w.record('b', { tool: 'vault_edit_note', path: 'VT/Plan.md', before: L('top', 'original', 'bottom'), after: L('top', 'agent', 'bottom') });
  w.leaf('VT/Plan.md', { typed: L('top', 'agent', 'bottom', 'mine') });
  await w.run('VT/Plan.md');
  assert.equal(w.order[0], 'save');
  assert.ok(w.order.includes('transform'));
  assert.equal(w.vault.textOf('VT/Plan.md'), L('top', 'original', 'bottom', 'mine'));
  assert.equal(w.reviews.reviewsOf('VT/Plan.md').length, 0);
  await w.finish();
});

test('the command: a rejecting save logs the error, shows the notice, declines nothing and leaves the review open', async () => {
  const w = await saveWorld();
  w.record('c', { tool: 'vault_edit_note', path: 'VT/Plan.md', before: L('top', 'original', 'bottom'), after: L('top', 'agent', 'bottom') });
  w.leaf('VT/Plan.md', { fail: true });
  await w.run('VT/Plan.md');
  assert.deepEqual(w.order, ['save']);
  assert.equal(w.vault.textOf('VT/Plan.md'), L('top', 'agent', 'bottom'));
  assert.equal(w.reviews.reviewsOf('VT/Plan.md').length, 1);
  assert.ok(w.entries.some((e) => e.level === 'error' && e.source === 'vault-tools' && e.text.startsWith('Save before decline failed: VT/Plan.md')));
  assert.ok(notices.includes('Could not save Plan before declining. Nothing was declined.'));
  await w.finish();
});

test('the command: no leaf for the note declines as before, without a save', async () => {
  const w = await saveWorld();
  w.record('d', { tool: 'vault_edit_note', path: 'VT/Plan.md', before: L('top', 'original', 'bottom'), after: L('top', 'agent', 'bottom') });
  await w.run('VT/Plan.md');
  assert.ok(!w.order.includes('save'));
  assert.equal(w.vault.textOf('VT/Plan.md'), L('top', 'original', 'bottom'));
  await w.finish();
});

test('the command: two replies in one note are both declined (change-sets 1.1)', async () => {
  const w = await saveWorld();
  w.record('e', { tool: 'vault_edit_note', path: 'VT/Plan.md', before: L('top', 'one', 'two', 'bottom'), after: L('top', 'ONE', 'two', 'bottom') });
  w.record('f', { tool: 'vault_edit_note', path: 'VT/Plan.md', before: L('top', 'ONE', 'two', 'bottom'), after: L('top', 'ONE', 'TWO', 'bottom') });
  w.vault.setText('VT/Plan.md', L('top', 'ONE', 'TWO', 'bottom'));
  dialogStub.asked.length = 0;
  await w.run('VT/Plan.md');
  assert.equal(dialogStub.asked.length, 0, 'an unedited note does not ask');
  assert.equal(w.vault.textOf('VT/Plan.md'), L('top', 'one', 'two', 'bottom'));
  assert.equal(w.reviews.reviewsOf('VT/Plan.md').length, 0);
  await w.finish();
});

test('the command: an edited note asks first; Cancel declines nothing, Overwrite takes both replies back; an unedited note does not ask (change-sets 3.3)', async () => {
  const w = await saveWorld();
  dialogStub.asked.length = 0;
  w.record('g', { tool: 'vault_edit_note', path: 'VT/Plan.md', before: L('top', 'one', 'two', 'bottom'), after: L('top', 'ONE', 'two', 'bottom') });
  w.record('h', { tool: 'vault_edit_note', path: 'VT/Plan.md', before: L('top', 'ONE', 'two', 'bottom'), after: L('top', 'ONE', 'TWO', 'bottom') });
  w.vault.setText('VT/Plan.md', L('top', 'ONE', 'TWO (mine)', 'bottom'));
  dialogStub.choice = 'cancel';
  await w.run('VT/Plan.md');
  assert.equal(dialogStub.asked.length, 1);
  assert.deepEqual(dialogStub.asked[0], ['Plan']);
  assert.equal(w.vault.textOf('VT/Plan.md'), L('top', 'ONE', 'TWO (mine)', 'bottom'));
  assert.equal(w.reviews.reviewsOf('VT/Plan.md').length, 1);
  dialogStub.choice = 'overwrite';
  await w.run('VT/Plan.md');
  assert.equal(w.vault.textOf('VT/Plan.md'), L('top', 'one', 'two', 'bottom'));
  assert.equal(w.reviews.reviewsOf('VT/Plan.md').length, 0);
  await w.finish();
});

test('change-highlights: the extension is registered, the host reads the review set, and a recorded agent write refreshes the editors', async () => {
  editorStubs.reset();
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  assert.ok(registered.extensions.includes(editorStubs.highlightsKey));
  assert.equal(editorStubs.highlightHosts.length, 1);
  const [host] = editorStubs.highlightHosts;
  assert.deepEqual(host.highlightsOf('VT/Plan.md', 'x'), { lines: [], removals: [] });
  const { reviews, journal } = plugin.vaultTools;
  const before = editorStubs.refreshes;
  reviews.bind('a', 'conv-1', 't1');
  journal.record({ id: 'a', tool: 'vault_edit_note', path: 'VT/Plan.md', before: 'a\nb', after: 'a\nB' });
  assert.ok(editorStubs.refreshes > before, 'an agent write refreshes');
  assert.deepEqual(host.highlightsOf('VT/Plan.md', 'a\nB'), { lines: [1], removals: [] });
  const afterWrite = editorStubs.refreshes;
  reviews.accept('conv-1', 'VT/Plan.md', 'button');
  assert.ok(editorStubs.refreshes > afterWrite, 'closing a review refreshes');
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

test('reviews: the vault\'s rename and delete events reach the review set', async () => {
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  const { reviews, journal } = plugin.vaultTools;
  reviews.bind('a', 'conv-1', 't1');
  journal.record({ id: 'a', tool: 'vault_edit_note', path: 'VT/Plan.md', before: 'x', after: 'y' });
  const fire = (name, ...args) => registered.vaultEvents.filter(([n]) => n === name).forEach(([, callback]) => callback(...args));
  fire('rename', { path: 'VT/Roadmap.md' }, 'VT/Plan.md');
  assert.deepEqual(reviews.list('conv-1').map((r) => r.path), ['VT/Roadmap.md']);
  fire('delete', { path: 'VT/Roadmap.md' });
  assert.deepEqual(reviews.list('conv-1'), []);
  fire('create', { path: 'VT/New.md' });
  fire('rename');
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

// ── turn-review: the count of open reviews across a restart (Decision 10, task 2.5) ──

test('reviews: the count is written on open and close; a start with a stored count of 3 shows the restart notice and writes 0', async () => {
  const { plugin, registered, gate } = createPlugin();
  registered.localStorage['kinetic-open-reviews'] = 3;
  notices.length = 0;
  await plugin.onload();
  assert.ok(notices.includes("Kinetic: the agent's changes in 3 notes from the last session were kept. Reviews end when Obsidian restarts."));
  assert.equal(registered.localStorage['kinetic-open-reviews'], undefined, 'written back as 0 (removed)');
  const { reviews, journal } = plugin.vaultTools;
  reviews.bind('a', 'conv-1', 't1');
  journal.record({ id: 'a', tool: 'vault_edit_note', path: 'VT/Plan.md', before: 'x', after: 'y' });
  reviews.bind('b', 'conv-1', 't1');
  journal.record({ id: 'b', tool: 'vault_edit_note', path: 'VT/Other.md', before: 'x', after: 'y' });
  assert.equal(registered.localStorage['kinetic-open-reviews'], 2);
  reviews.acceptAll('conv-1', 'switch');
  assert.equal(registered.localStorage['kinetic-open-reviews'], undefined);
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

test('reviews: a start with a stored count of 0 shows no notice; a stored 1 says "1 note" and logs the restart', async () => {
  const none = createPlugin();
  none.registered.localStorage['kinetic-open-reviews'] = 0;
  notices.length = 0;
  await none.plugin.onload();
  assert.ok(!notices.some((text) => text.includes('from the last session')));
  none.gate.resolve();
  await settle();
  await none.plugin.runtime.shutdown();

  const one = createPlugin();
  one.registered.localStorage['kinetic-open-reviews'] = 1;
  const entries = useRecordingLogger(one.plugin);
  one.plugin.logger.setFileSink = () => {}; // keep the recording sink through onload
  notices.length = 0;
  await one.plugin.onload();
  assert.ok(notices.includes("Kinetic: the agent's changes in 1 note from the last session were kept. Reviews end when Obsidian restarts."));
  assert.ok(entries.some((e) => e.source === 'vault-tools' && e.level === 'info' && e.text === 'Reviews accepted by restart: 1'));
  one.gate.resolve();
  await settle();
  await one.plugin.runtime.shutdown();
});

// ── conversation-retention: the run at load (design.md Decisions 6 and 8) ─────

const DAY = 86_400_000;
const { serializeConversation, serializeIndex } = loadSource('core/conversation-history/format.ts');
const aged = (id, days, extra = {}) => {
  const t = Date.now() - days * DAY;
  return { id, model: 'auto', created: t, updated: t, messages: [{ id: `${id}-m`, role: 'user', content: `text ${id}`, timestamp: t }], ...extra };
};

/** A disk whose conversation folder holds `threads`, `current` being the saved current one. */
function diskWith(threads, { current = threads[0].id, settings = null, newerFiles = {} } = {}) {
  const conversations = memoryConversationStorage({
    files: { ...Object.fromEntries(threads.map((t) => [t.id, serializeConversation(t)])), ...newerFiles },
    index: serializeIndex({ threads, currentThreadId: current }),
  });
  return pluginDisk(settings, { conversations });
}

/**
 * The log lines of an onload(): the recording sink's until diagnostics start,
 * then those of the file sinks main.ts opened since `firstSink` (the stub sinks
 * replace the recording sink).
 */
const loggedSince = (entries, firstSink) => [
  ...entries,
  ...diag.sinks.slice(firstSink).flatMap((sink) => sink.records)
    .map((r) => ({ level: r.level, source: r.source, text: r.line.split('] ').slice(1).join('] ') })),
];

/** onload() with the real stores on `disk`; returns the plugin and its recorded log lines. */
async function loadOn(disk, level = 'debug') {
  const { plugin, gate } = createPlugin();
  const recorded = useRecordingLogger(plugin, level);
  const firstSink = diag.sinks.length;
  plugin.loadSettings = function () { return Plugin.prototype.loadSettings.call(this, disk.ports); };
  await plugin.onload();
  await settle();
  await plugin.conversations.whenIdle();
  const entries = loggedSince(recorded, firstSink);
  // While Copilot is still starting: the sessions of deleted conversations wait in the list.
  const pending = plugin.conversations.pendingSessions().map((p) => p.id);
  gate.resolve();
  await settle();
  const done = async () => { await plugin.runtime.shutdown(); };
  return { plugin, entries, done, pending };
}
const idsOf = (plugin) => plugin.conversations.data.threads.map((t) => t.id);
const lines = (entries, text) => entries.filter((e) => e.text.startsWith(text));

test('retention at load: a conversation 120 days old is deleted and its sessions are pending; one 30 days old stays', async () => {
  const disk = diskWith([aged('cur', 1), aged('old', 120, { sessionIds: ['s-old'] }), aged('young', 30)]);
  const { plugin, entries, done, pending } = await loadOn(disk);
  assert.deepEqual(idsOf(plugin), ['cur', 'young']);
  assert.ok(!disk.conversations.files.has('old'), 'the file is gone');
  assert.deepEqual(pending, ['s-old']);
  assert.deepEqual(JSON.parse(disk.conversations.index).conversations.map((c) => c.id), ['cur', 'young']);
  const info = lines(entries, 'Old conversations deleted');
  assert.equal(info.length, 1);
  assert.match(info[0].text, /"trigger":"load"/);
  assert.ok(!JSON.stringify(entries).includes('text old'), 'no message text in the log');
  await done();
});

test('retention at load: a vault without the key gets 90 days', async () => {
  const disk = diskWith([aged('cur', 1), aged('old', 100)]);
  const { plugin, done } = await loadOn(disk);
  assert.equal(plugin.settingsStore.get('conversationHistory').conversationRetentionDays, 90);
  assert.deepEqual(idsOf(plugin), ['cur']);
  await done();
});

test('retention at load: Never keeps every conversation', async () => {
  const disk = diskWith([aged('cur', 1), aged('old', 730)], { settings: { settingsVersion: 5, conversationRetentionDays: 0 } });
  const { plugin, entries, done } = await loadOn(disk);
  assert.deepEqual(idsOf(plugin), ['cur', 'old']);
  assert.deepEqual(lines(entries, 'Old conversations deleted'), []);
  await done();
});

test('retention at load: the saved current conversation stays at any age', async () => {
  const disk = diskWith([aged('cur', 200), aged('old', 200)], { current: 'cur' });
  const { plugin, done } = await loadOn(disk);
  assert.deepEqual(idsOf(plugin), ['cur']);
  await done();
});

test('retention at load: a conversation from a newer version and a damaged file are unchanged on disk', async () => {
  const newerText = JSON.stringify({ ...JSON.parse(serializeConversation(aged('newer', 60))), formatVersion: 99 });
  const damaged = '{ not json';
  const disk = diskWith([aged('cur', 1)], { newerFiles: { newer: newerText, damaged } });
  disk.settingsStorage.load = async () => ({ settingsVersion: 5, conversationRetentionDays: 30 });
  const { plugin, done } = await loadOn(disk);
  assert.equal(disk.conversations.files.get('newer'), newerText);
  assert.equal(disk.conversations.files.get('damaged'), damaged);
  assert.ok(idsOf(plugin).includes('newer'));
  await done();
});

test('retention at load: with "Log level" debug, the debug lines of the run reach the log (the level applies before the run)', async () => {
  const disk = diskWith([aged('cur', 1), aged('old', 120, { sessionIds: ['s-old'] })], { settings: { settingsVersion: 5, logLevel: 'debug' } });
  // The logger's own default (info) until diagnostics apply "Log level".
  const { entries, done } = await loadOn(disk, 'info');
  const deleted = lines(entries, 'Conversation deleted');
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].level, 'debug');
  assert.match(deleted[0].text, /"id":"old"/);
  assert.match(deleted[0].text, /"reason":"retention"/);
  await done();
});

test('retention at load: skipped, with a debug reason, when settings are unreadable or newer, or the move held or failed', async () => {
  const cases = [
    ['settings-unreadable', (d) => { d.loadError = new Error('EACCES'); }],
    ['settings-newer', (d) => { d.data = { settingsVersion: 99, logLevel: 'debug' }; }],
    ['move-failed', (d) => {
      d.data = { settingsVersion: 4, logLevel: 'debug', chatSettings: { threads: [aged('legacy', 1)], currentThreadId: 'legacy', autoIncludeContext: true } };
      d.settingsStorage.backup = async () => { throw new Error('EACCES'); };
    }],
    ['move-held', (d) => {
      d.data = { settingsVersion: 4, logLevel: 'debug', chatSettings: { threads: [aged('legacy', 1)], currentThreadId: 'legacy', autoIncludeContext: true } };
      const load = d.settingsStorage.load;
      let n = 0;
      d.settingsStorage.load = async () => {
        const data = await load();
        if (++n === 2) data.chatSettings.threads.push(aged('unseen', 1));
        return data;
      };
    }],
  ];
  for (const [reason, arrange] of cases) {
    const disk = diskWith([aged('cur', 1), aged('old', 200)]);
    arrange(disk);
    const { plugin, entries, done } = await loadOn(disk);
    assert.ok(idsOf(plugin).includes('old'), `${reason}: nothing deleted`);
    assert.ok(disk.conversations.files.has('old'), `${reason}: file kept`);
    // Unreadable settings give the default "Log level" (info), so that debug line is filtered out of the log;
    // the others read "Log level" debug from the saved settings.
    if (reason === 'settings-unreadable') {
      assert.deepEqual(lines(entries, 'Old conversations not checked'), [], reason);
      await done();
      continue;
    }
    const skipped = lines(entries, 'Old conversations not checked');
    assert.equal(skipped.length, 1, reason);
    assert.equal(skipped[0].level, 'debug');
    assert.match(skipped[0].text, new RegExp(`"reason":"${reason}"`));
    assert.match(skipped[0].text, /"trigger":"load"/);
    assert.deepEqual(lines(entries, 'Old conversations deleted'), [], reason);
    await done();
  }
});

// ── editor-actions: the commands onload registers (flat-modules task 1.3) ──
// Through the registered commands, so they hold when the flow moves out of main.ts.

const { fakeSession } = require('./helpers/fake-session.cjs');

const INLINE_EDIT_SYSTEM = [
  'You are an AI assistant editing text inline. You output RAW CONTENT ONLY.',
  'When outputting code, always wrap it in a fenced Markdown code block with the correct language identifier (e.g. ```python).',
  'NEVER include introductory text, explanations, preamble, or commentary like "Here is..." or "Sure, here\'s...". Output ONLY the raw content that will be inserted directly into the document.',
].join('\n');

/** A loaded plugin whose runtime hands out fake sessions that answer 'Reply text.', plus an editor on "selected text". */
async function loadedEditorPlugin() {
  editorStubs.reset();
  const harness = createPlugin();
  const { plugin } = harness;
  plugin.app.workspace.updateOptions = () => {};
  await plugin.onload();
  const started = plugin.runtime;
  const sessions = [];
  plugin.runtime = {
    state: { status: 'ready' },
    waiting: false,
    beginActivity: () => () => {},
    async createSession(options) {
      const session = fakeSession();
      session.send = async (sendOptions) => {
        session.sent.push(sendOptions.prompt);
        setImmediate(() => { session.emit('assistant.message_delta', { deltaContent: 'Reply text.' }); session.emit('session.idle'); });
        return 'message-id';
      };
      sessions.push({ options, session });
      return session;
    },
  };
  const edits = [];
  const editor = {
    getSelection: () => 'selected text',
    getValue: () => '',
    getCursor: (which) => ({ line: which === 'from' ? 0 : 1, ch: 0 }),
    posToOffset: (pos) => (pos.line === 0 ? 2 : 14),
    offsetToPos: (offset) => ({ line: offset, ch: 0 }),
    lastLine: () => 99,
    replaceRange: (text, from, to) => edits.push({ text, from, to }),
    cm: { plugin: () => undefined },
  };
  const command = (id) => harness.registered.commandObjects.find((c) => c.id === id);
  const finish = async () => {
    harness.gate.resolve();
    await settle();
    await started.shutdown();
  };
  return { ...harness, sessions, editor, edits, command, finish };
}

test('each action is a command action-<slug> named "<icon> <name>" whose callback runs the action in its own session', async () => {
  const { plugin, command, editor, sessions, finish } = await loadedEditorPlugin();
  const actions = plugin.settingsStore.get('actions').actions;
  assert.ok(actions.length > 0);
  for (const action of actions) {
    const slug = 'action-' + action.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    assert.equal(command(slug)?.name, `${action.icon} ${action.name}`, slug);
  }
  assert.equal(command('action-fix-spelling-and-grammar')?.name, '📖 Fix spelling and grammar');
  const summarize = actions.find((a) => a.name === 'Summarize');
  await command('action-summarize').editorCallback(editor);
  await settle();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].options.systemMessage, summarize.system);
  assert.deepEqual(sessions[0].session.sent, [summarize.prompt + '\n\nselected text']);
  await finish();
});

// rename-kinetic-runtime Q2: Obsidian replaces a command with the same id, and prefixes the id it is given.
test('actions named like a built-in command or like each other get numbered command ids, with a warning each', async () => {
  const { plugin, registered, gate } = createPlugin();
  const entries = useRecordingLogger(plugin);
  plugin.logger.setFileSink = () => {}; // keep the recording sink through onload
  const own = (name, prompt) => ({ name, icon: '*', system: 's', prompt });
  plugin.loadSettings = async function () {
    this.settingsStore = storeWith({ actions: [own('Palette', 'p'), own('Summarize', 'one'), own('Summarize', 'two')] });
  };
  plugin.addCommand = (command) => {
    registered.commands.push(command.id);
    registered.commandObjects.push({ ...command });
    command.id = `kinetic:${command.id}`;
  };
  await plugin.onload();
  const named = (id) => registered.commandObjects.find((c) => c.id === id)?.name;
  assert.equal(named('action-palette'), 'Action palette');
  assert.equal(named('action-palette-2'), '* Palette');
  assert.equal(named('action-summarize'), '* Summarize');
  assert.equal(named('action-summarize-2'), '* Summarize');
  assert.equal(new Set(registered.commands).size, registered.commands.length, 'no id twice');
  assert.deepEqual(entries.filter((e) => e.source === 'editor-actions' && e.level === 'warn').map((e) => e.text), [
    'Action "Palette" got command id action-palette-2: action-palette is already taken',
    'Action "Summarize" got command id action-summarize-2: action-summarize is already taken',
  ]);
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

test('the action palette opens a modal listing the actions as "<icon> <name>"; the chosen action runs', async () => {
  const { plugin, command, editor, sessions, finish } = await loadedEditorPlugin();
  const actions = plugin.settingsStore.get('actions').actions;
  command('action-palette').editorCallback(editor);
  assert.equal(editorStubs.modals.length, 1, 'the modal opened');
  const modal = editorStubs.modals[0];
  assert.equal(modal.placeholder, 'Choose an action...');
  assert.deepEqual(modal.getItems(), actions);
  assert.deepEqual(modal.getItems().map((a) => modal.getItemText(a)), actions.map((a) => `${a.icon} ${a.name}`));
  modal.onChooseItem(actions[2]);
  await settle();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].options.systemMessage, actions[2].system);
  await finish();
});

test('inline edit opens the popup at the selection with the model catalog and the default model; a second open dismisses the first', async () => {
  const { plugin, command, editor, finish } = await loadedEditorPlugin();
  plugin.availableModels = [{ id: 'm1', name: 'Model 1' }];
  command('inline-edit').editorCallback(editor);
  assert.equal(editorStubs.popups.length, 1);
  const [first] = editorStubs.popups;
  assert.equal(first.view, editor.cm);
  assert.deepEqual([first.from, first.to], [2, 14]);
  assert.deepEqual(first.models, [{ id: 'm1', name: 'Model 1' }]);
  assert.equal(first.defaultModel, plugin.settingsStore.get('actions').defaultModel);
  assert.equal(first.shown, 1);
  assert.equal(first.dismissed, 0);
  command('inline-edit').editorCallback(editor);
  assert.equal(editorStubs.popups.length, 2);
  assert.equal(first.dismissed, 1, 'the first popup was dismissed');
  assert.equal(editorStubs.popups[1].shown, 1);
  editorStubs.popups[1].onDismiss();
  assert.equal(editorStubs.popups[1].dismissed, 1, 'dismissing closes the popup');
  await finish();
});

test('inline edit without a CodeMirror editor shows a notice and opens no popup', async () => {
  const { command, editor, finish } = await loadedEditorPlugin();
  notices.length = 0;
  delete editor.cm;
  command('inline-edit').editorCallback(editor);
  assert.equal(editorStubs.popups.length, 0);
  assert.deepEqual(notices, ['Unable to open inline edit for this editor.']);
  await finish();
});

test('inline edit in append mode runs an action with the fixed system prompt and the chosen model, and appends below the selection', async () => {
  const { command, editor, sessions, edits, finish } = await loadedEditorPlugin();
  command('inline-edit').editorCallback(editor);
  const [popup] = editorStubs.popups;
  popup.onSubmit('Make it shorter', 'append', 'model-x');
  assert.equal(popup.dismissed, 1, 'the popup closes on submit');
  await settle();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].options.model, 'model-x');
  assert.equal(sessions[0].options.systemMessage, INLINE_EDIT_SYSTEM);
  assert.deepEqual(sessions[0].session.sent, ['Make it shorter\n\nselected text']);
  assert.deepEqual(editorStubs.diffs, [], 'no diff review in append mode');
  assert.deepEqual(edits, [{ text: '\nReply text.\n', from: { ch: 0, line: 15 }, to: undefined }]);
  await finish();
});

test('inline edit in replace mode runs the same action with replaceSelection: the result goes through the diff review and replaces the selection', async () => {
  const { command, editor, sessions, edits, finish } = await loadedEditorPlugin();
  command('inline-edit').editorCallback(editor);
  editorStubs.popups[0].onSubmit('Rewrite', 'replace', 'model-y');
  await settle();
  assert.equal(sessions[0].options.model, 'model-y');
  assert.equal(sessions[0].options.systemMessage, INLINE_EDIT_SYSTEM);
  assert.deepEqual(editorStubs.diffs, [[2, 14, 'Reply text.']], 'the diff was shown for the selection');
  assert.deepEqual(edits, [{ text: 'Reply text.', from: { line: 2, ch: 0 }, to: { line: 14, ch: 0 } }]);
  await finish();
});

test('note names: the vault\'s create, delete and rename events mark the name index stale (note-link-display, Decision 3)', async () => {
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  assert.deepEqual(registered.vaultEvents.map(([name]) => name), ['create', 'delete', 'rename']);
  let notes = ['A/Plan.md'];
  plugin.obsidianVault = { notes: () => notes };
  assert.equal(plugin.noteNames.identity('A/Plan.md').label, 'Plan');
  notes = ['A/Plan.md', 'B/Plan.md'];
  assert.equal(plugin.noteNames.identity('A/Plan.md').label, 'Plan', 'stale until an event');
  for (const [name, callback] of registered.vaultEvents) {
    plugin.noteNames.identity('A/Plan.md');
    callback();
    assert.equal(plugin.noteNames.identity('A/Plan.md').label, 'A/Plan', name);
    notes = ['A/Plan.md'];
    callback();
    assert.equal(plugin.noteNames.identity('A/Plan.md').label, 'Plan', name);
    notes = ['A/Plan.md', 'B/Plan.md'];
    callback();
  }
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

test('note picker: a vault create, delete or rename and a vault-tools settings change each rebuild its list (note-link-input, Decision 3)', async () => {
  const { plugin, registered, gate } = createPlugin();
  await plugin.onload();
  let notes = ['A/Plan.md'];
  let allowed = true;
  plugin.obsidianVault = { notes: () => notes };
  plugin.vaultTools = { canReadNote: () => allowed };
  const offered = () => plugin.notePicker.notes('').map((o) => o.path);
  assert.strictEqual(plugin.notePicker, plugin.notePicker, 'one shared instance');
  assert.deepEqual(offered(), ['A/Plan.md']);
  notes = ['A/Plan.md', 'B/Idea.md'];
  assert.deepEqual(offered(), ['A/Plan.md'], 'stale until an event');
  for (const [name, callback] of registered.vaultEvents) {
    callback();
    assert.deepEqual(offered(), ['A/Plan.md', 'B/Idea.md'], name);
    notes = ['A/Plan.md'];
    callback();
    assert.deepEqual(offered(), ['A/Plan.md'], name);
    notes = ['A/Plan.md', 'B/Idea.md'];
  }
  plugin.noteNames.invalidate();
  plugin.notePicker.invalidate();
  assert.deepEqual(offered(), ['A/Plan.md', 'B/Idea.md']);
  allowed = false;
  assert.deepEqual(offered(), ['A/Plan.md', 'B/Idea.md'], 'scope read once until the settings change');
  await plugin.settingsStore.update('vaultTools', (v) => { v.vaultWriteToolsEnabled = !v.vaultWriteToolsEnabled; });
  assert.deepEqual(offered(), [], 'the vault-tools settings changed: scope read again');
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

// ── instruction-notes: the notes are read whatever the vault tools allow ──

test('instructionNotes reads the root AGENTS note and the instructions folder through the vault port, with Allowed folders set to a subfolder and without the vault tools', async () => {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, gate } = createPlugin();
  Object.defineProperty(plugin, 'vaultPort', { value: fakeVault({ notes: { 'AGENTS.md': 'Be brief.', 'Projects/Plan.md': 'plan', 'Kinetic/instructions/House rules.md': 'Rules.' } }) });
  await plugin.onload();
  await plugin.settingsStore.update('vaultTools', (v) => { v.vaultToolsFolders = ['Projects']; });
  assert.equal(plugin.vaultTools.canReadNote('AGENTS.md'), false, 'outside the Allowed folders');
  const read = async () => (await plugin.chatViewHost().instructionSets({ selected: 'chat', agents: [] })).selected.notes.map((n) => [n.path, n.status]);
  const expected = [['AGENTS.md', 'used'], ['Kinetic/instructions/House rules.md', 'used']];
  assert.deepEqual(await read(), expected);
  plugin.vaultTools = null;
  assert.deepEqual(await read(), expected);
  gate.resolve();
  await plugin.runtime.shutdown();
});

test('instructionNotes follows "Kinetic folder", and the intro drops its last clause when Allowed folders opens part of the folder', async () => {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, gate } = createPlugin();
  Object.defineProperty(plugin, 'vaultPort', { value: fakeVault({ notes: { 'Config/Agent/instructions/Rules.md': 'MANGO', 'Kinetic/instructions/Old.md': 'old' } }) });
  await plugin.onload();
  await plugin.settingsStore.update('kineticFolder', (v) => { v.kineticFolder = 'Config/Agent'; });
  const closed = (await plugin.chatViewHost().instructionSets({ selected: 'chat', agents: [] })).selected;
  assert.deepEqual(closed.notes.map((n) => n.path), ['Config/Agent/instructions/Rules.md']);
  assert.match(closed.text, /Notes in `Config\/Agent\/` are not available to the vault tools/);
  await plugin.settingsStore.update('vaultTools', (v) => { v.vaultToolsFolders = ['Config/Agent/instructions']; });
  assert.doesNotMatch((await plugin.chatViewHost().instructionSets({ selected: 'chat', agents: [] })).selected.text, /not available/);
  gate.resolve();
  await plugin.runtime.shutdown();
});

test('previewInstructionNotes logs nothing, also for a note left out', async () => {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, gate } = createPlugin();
  const recorded = useRecordingLogger(plugin);
  const firstSink = diag.sinks.length;
  Object.defineProperty(plugin, 'vaultPort', { value: fakeVault({ notes: { 'AGENTS.md': 'x'.repeat(30000) } }) });
  await plugin.onload();
  const before = loggedSince(recorded, firstSink).length;
  const preview = await plugin.chatViewHost().previewInstructionNotes('chat');
  assert.deepEqual(preview.notes.map((n) => n.status), ['left-out']);
  assert.equal(loggedSince(recorded, firstSink).length, before);
  gate.resolve();
  await plugin.runtime.shutdown();
});

// ── instruction-notes 2.1 and 2.3: the Kinetic folder setting ──

test('"Kinetic folder": a change rebuilds the note picker list and tells the chat context, like "Allowed folders"', async () => {
  const { plugin, gate } = createPlugin();
  await plugin.onload();
  let notes = ['A/Plan.md'];
  plugin.obsidianVault = { notes: () => notes };
  plugin.vaultTools = { canReadNote: () => true };
  const offered = () => plugin.notePicker.notes('').map((o) => o.path);
  assert.deepEqual(offered(), ['A/Plan.md']);
  let told = 0;
  const stop = plugin.chatViewHost().onVaultToolsChange(() => { told++; });
  notes = ['A/Plan.md', 'B/Idea.md'];
  plugin.noteNames.invalidate();
  assert.deepEqual(offered(), ['A/Plan.md'], 'stale until a change');
  await plugin.settingsStore.update('kineticFolder', (v) => { v.kineticFolder = 'Config/Agent'; });
  assert.deepEqual(offered(), ['A/Plan.md', 'B/Idea.md']);
  assert.equal(told, 1);
  await plugin.settingsStore.update('vaultTools', (v) => { v.vaultWriteToolsEnabled = !v.vaultWriteToolsEnabled; });
  assert.equal(told, 2);
  stop();
  await plugin.settingsStore.update('kineticFolder', (v) => { v.kineticFolder = 'Kinetic'; });
  assert.equal(told, 2, 'a stopped listener hears nothing');
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

test('"Kinetic folder": the plugin reads it live, warns once per invalid value (load and change) and falls back to Kinetic', async () => {
  const { plugin, gate } = createPlugin();
  const recorded = useRecordingLogger(plugin);
  const firstSink = diag.sinks.length;
  plugin.loadSettings = async function () { this.settingsStore = storeWith({ kineticFolder: '../outside' }); };
  await plugin.onload();
  const warns = () => loggedSince(recorded, firstSink).filter((e) => e.level === 'warn' && e.source === 'plugin-settings' && /Kinetic folder is invalid/.test(e.text));
  assert.equal(plugin.kineticFolder(), 'Kinetic');
  assert.equal(warns().length, 1, 'one warn at load, none for the repeat read');
  await plugin.settingsStore.update('kineticFolder', (v) => { v.kineticFolder = '.obsidian'; });
  assert.equal(warns().length, 2);
  await plugin.settingsStore.update('kineticFolder', (v) => { v.kineticFolder = 'Config/Agent/'; });
  assert.equal(plugin.kineticFolder(), 'Config/Agent');
  assert.equal(warns().length, 2);
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
});

// ── custom-agents (vault-agents 4.2): the registry and what the chat view's host gives ──

test('agent notes: the registry loads at layout ready, the host gives the valid agents and the invalid count after the pass, and a changed "Kinetic folder" reads the new folder', async () => {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, registered, gate } = createPlugin();
  plugin.availableModels = [];
  const watchers = [];
  plugin.vaultWatcherInstance = { register() {}, unload() {}, watch(filter, listener) { watchers.push({ filter, listener }); return () => {}; } };
  const ok = '---\ndescription: d\ntools: [read]\n---\nDo the work.';
  const vault = fakeVault({ notes: { 'Kinetic/agents/Writer.md': ok, 'Kinetic/agents/Draft.md': '---\ndescription: d\n---\nBody', 'Config/Agent/agents/Editor.md': ok } });
  Object.defineProperty(plugin, 'vaultPort', { value: vault });
  await plugin.onload();
  assert.deepEqual(plugin.agents.snapshot().all, [], 'nothing before layout ready');
  assert.equal(registered.layoutReady.length, 3, 'the agent notes, the skill notes and the Latent check');
  assert.ok(watchers.some(({ filter }) => filter('Kinetic/agents/X.md') && !filter('AGENTS.md')), 'a subscriber for the agents folder');
  assert.ok(watchers.some(({ filter }) => filter('Kinetic/skills/X.md') && !filter('AGENTS.md')), 'a subscriber for the skills folder');

  const host = plugin.chatViewHost().customAgents();
  registered.layoutReady[0]();
  assert.deepEqual(await host.settled(), { invalid: 1 });
  assert.deepEqual(host.agents().map((a) => a.name), ['writer']);
  assert.ok(host.builtinTools.has('task') && host.builtinTools.has('web_fetch'));

  await plugin.settingsStore.update('kineticFolder', (v) => { v.kineticFolder = 'Config/Agent'; });
  assert.deepEqual(await host.settled(), { invalid: 0 });
  assert.deepEqual(host.agents().map((a) => a.name), ['editor']);
  gate.resolve();
  await plugin.runtime.shutdown();
});

test('agent notes: a batch from the watcher reads again, and the model catalog arriving checks the notes\' models', async () => {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, registered, gate } = createPlugin();
  plugin.availableModels = [];
  const recorded = useRecordingLogger(plugin);
  const firstSink = diag.sinks.length;
  const warnings = () => loggedSince(recorded, firstSink).filter((e) => e.source === 'custom-agents' && e.level === 'warn').map((e) => e.text);
  const watchers = [];
  plugin.vaultWatcherInstance = { register() {}, unload() {}, watch(filter, listener) { watchers.push({ filter, listener }); return () => {}; } };
  const vault = fakeVault({ notes: { 'Kinetic/agents/Writer.md': '---\ndescription: d\ntools: [read]\nmodel: not-a-model\n---\nBody' } });
  Object.defineProperty(plugin, 'vaultPort', { value: vault });
  await plugin.onload();
  registered.layoutReady[0]();
  const host = plugin.chatViewHost().customAgents();
  await host.settled();
  assert.deepEqual(warnings(), [], 'catalog unknown: no model warning');

  vault.setText('Kinetic/agents/Reviewer.md', '---\ndescription: d\ntools: []\n---\nBody');
  watchers.find(({ filter }) => filter('Kinetic/agents/X.md') && !filter('AGENTS.md')).listener([{ event: 'create', path: 'Kinetic/agents/Reviewer.md' }]);
  await host.settled();
  assert.deepEqual(host.agents().map((a) => a.name), ['reviewer', 'writer']);

  plugin.runtime.listModels = async () => [{ id: 'gpt-5', name: 'GPT-5', disabledByPolicy: false }];
  plugin.chatViews.populateModelSelects = () => {};
  await plugin.fetchModels();
  await host.settled();
  assert.deepEqual(warnings(), ['Agent note model not offered {"path":"Kinetic/agents/Writer.md","model":"not-a-model"}']);
  gate.resolve();
  await plugin.runtime.shutdown();
});

test('agent notes: unload disposes the registry', async () => {
  const { plugin, gate } = createPlugin();
  plugin.availableModels = [];
  const stops = [];
  plugin.vaultWatcherInstance = { register() {}, unload() {}, watch() { return () => stops.push('stopped'); } };
  await plugin.onload();
  plugin.onunload();
  assert.ok(stops.length >= 1);
  gate.resolve();
});

// ── semantic-context: the Latent adapter is wired, nothing waits on Latent (semantic-index-port 3.2) ──

async function loadedForLatent() {
  const world = createPlugin();
  const { plugin } = world;
  const handlers = {};
  const refs = {};
  plugin.app.workspace.on = (name, callback) => { handlers[name] = callback; return (refs[name] = { name }); };
  const registeredRefs = [];
  plugin.registerEvent = (ref) => { registeredRefs.push(ref); };
  await plugin.onload();
  // onload attaches its own file sink and applies the stored level (info): record after it, at debug.
  const entries = [];
  plugin.logger.setFileSink({ write: (r) => entries.push({ level: r.level, source: r.source, text: r.line.split('] ').slice(1).join('] ') }), flush: async () => {}, close: async () => {} });
  plugin.logger.setLevel('debug');
  const latentLines = () => entries.filter((e) => e.source === 'semantic-context');
  const finish = async () => { world.gate.resolve(); await settle(); await plugin.runtime.shutdown(); };
  return { ...world, handlers, refs, registeredRefs, latentLines, finish };
}

test('without Latent the plugin loads, logs nothing about it before the layout is ready, then that it is not there', async () => {
  const world = await loadedForLatent();
  assert.deepEqual(world.latentLines(), []);
  for (const callback of world.registered.layoutReady) callback();
  await settle();
  assert.deepEqual(world.latentLines().map((e) => [e.level, e.text]), [['debug', 'Latent not there {"reason":"absent"}']]);
  assert.deepEqual(notices.filter((n) => /latent/i.test(n)), []);
  assert.deepEqual(await world.plugin.semanticIndex.search('anything'), { ok: false, reason: 'unavailable' });
  await world.finish();
});

test('Latent announcing its API is logged and reaches the next request; the listener is registered for unload', async () => {
  const world = await loadedForLatent();
  for (const callback of world.registered.layoutReady) callback();
  const { createFakeLatent } = require('obsidian-latent/testing');
  const fake = createFakeLatent({ notes: { 'Wiki/Page.md': '# Page\n\nwords\n' } });
  world.plugin.app.plugins = { plugins: { latent: { api: fake.api } } };
  world.handlers['latent:api-ready']();
  const last = world.latentLines().at(-1);
  assert.equal(last.text, 'Latent found {"apiVersion":"1.0.0","state":"ready","semantic":true}');
  assert.equal((await world.plugin.semanticIndex.search('words')).ok, true);
  // Obsidian removes what registerEvent got when the plugin unloads.
  assert.ok(world.registeredRefs.includes(world.refs['latent:api-ready']));
  await world.finish();
});

// ── semantic-tools 4.1: the vault search gets the plugin's semantic index ────

async function searchThroughPlugin(latent) {
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { plugin, gate } = createPlugin();
  plugin.obsidianVault = fakeVault({ notes: { 'Wiki/Page.md': 'some words here\n' } });
  if (latent) plugin.app.plugins = { plugins: { latent: { api: latent.api } } };
  await plugin.onload();
  const search = plugin.vaultTools.tools().find((t) => t.name === 'vault_search_notes');
  const result = await search.handler({ query: 'words' }, { toolCallId: 'c' });
  gate.resolve();
  await settle();
  await plugin.runtime.shutdown();
  return result;
}

test('without Latent a search through the plugin gives the text search\'s result', async () => {
  assert.deepEqual(await searchThroughPlugin(), { ok: true, text: '[[Wiki/Page]] — "some words here"' });
});

test('with Latent ready a search through the plugin runs by meaning', async () => {
  const { createFakeLatent } = require('obsidian-latent/testing');
  const result = await searchThroughPlugin(createFakeLatent({ notes: { 'Wiki/Page.md': 'some words here\n' } }));
  assert.equal(result.ok, true);
  const [first, ...hits] = result.text.split('\n');
  assert.match(first, /^Search by meaning \(Latent\)\. These are candidates/);
  assert.ok(hits.some((line) => line.startsWith('[[Wiki/Page]]')), result.text);
});

test('onload registers the guard of the chat\'s Markdown as the first post processor, and it acts on a note\'s element not at all (safe-reply-rendering)', async () => {
  const { plugin, registered } = createPlugin();
  await plugin.onload();
  assert.equal(registered.postProcessors.length, 1);
  assert.equal(registered.postProcessors[0].sortOrder, Number.MIN_SAFE_INTEGER);
  assert.doesNotThrow(() => registered.postProcessors[0].processor({}));
  assert.equal(typeof plugin.chatViewHost().safeMarkdown().render, 'function');
});
