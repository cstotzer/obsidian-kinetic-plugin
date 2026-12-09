// Baseline for the settings tab requirements that plugin-settings-tab touches,
// written against the tab before that change rebuilt it. Only the harness at
// the top changes with the rebuild. Assertions that a MODIFIED requirement
// changes are marked "MODIFIED by plugin-settings-tab"; they change in the
// task that changes the behaviour, nothing else does.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks } = require('./helpers/active-note-stub.cjs');
const { createSettingStub, fakeDocument } = require('./helpers/setting-stub.cjs');
const { stubRuntime } = require('./helpers/plugin-runtime.cjs');

const notices = [];
class Notice {
  constructor(message) { notices.push(message); }
}
const ui = createSettingStub();

const diag = diagnosticsStubs();
const mocks = {
  ...diag.mocks,
  ...activeNoteMocks,
  obsidian: {
    normalizePath: require('./helpers/fake-vault.cjs').normalizePath,
    Plugin: class {}, PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; } },
    FuzzySuggestModal: class {}, SuggestModal: class {}, ItemView: class {}, Notice, Setting: ui.Setting, Modal: class {},
  },
  '@microsoft/copilot-sdk': { CopilotClient: class {}, RuntimeConnection: {} },
  './ui/editor/spinner-plugin': {},
  './ui/editor/change-highlights': { changeHighlights: () => ({ extension: {}, refresh() {} }) },
  './ui/editor/request-position-tracker': {},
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
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

// ── Harness (the only part the rebuild changes) ───────────────────────────────

/** The plugin on an in-memory data.json, with a model catalog from `listModels`. */
async function loadPlugin(initial, { listModels = async () => models } = {}) {
  const plugin = Object.create(Plugin.prototype);
  const file = { data: initial === undefined ? null : structuredClone(initial), writes: 0 };
  plugin.loadData = async () => { await tick(); return file.data === null ? null : structuredClone(file.data); };
  plugin.saveData = async (data) => { await tick(); file.data = structuredClone(data); file.writes++; };
  plugin.app = { vault: { configDir: '.obsidian' }, workspace: { getLeavesOfType: () => [] } };
  // The Kinetic folder section lists notes through the vault port (instruction-notes).
  plugin.obsidianVault = require('./helpers/fake-vault.cjs').fakeVault({});
  plugin.availableModels = [];
  plugin.runtime = stubRuntime({ listModels: (...args) => listModels(...args) });
  await plugin.loadSettings();
  return { plugin, file };
}

const confirmCalls = [];

/** Opens the plugin's settings tab and renders it; `confirm` answers confirmation dialogs. */
function openTab(plugin, { confirm = async () => true } = {}) {
  const tab = plugin.createSettingTab();
  tab.context = { ...tab.context, confirm: async (options) => { confirmCalls.push(options); return confirm(options); } };
  tab.containerEl = ui.container();
  tab.display();
  return tab;
}

// ── Helpers that only use the harness ─────────────────────────────────────────

const models = [{ id: 'auto', name: 'Auto' }, { id: 'gpt-x', name: 'GPT X' }];
const dropdown = (name) => ui.setting(name).controls.find((c) => c.kind === 'dropdown');

// ── runtime-connection: model catalog and Retry ───────────────────────────────

test('runtime-connection: an empty catalog with a connection loads in the background and the tab redraws', async () => {
  const { plugin } = await loadPlugin({}, { listModels: async () => models });
  openTab(plugin);
  // MODIFIED by plugin-settings-tab: the label became "Default action model".
  assert.deepEqual(dropdown('Default action model').options.map((o) => o.value), ['auto'], 'only the saved value before the catalog arrives');
  await settle();
  assert.deepEqual(dropdown('Default action model').options.map((o) => o.value), ['auto', 'gpt-x']);
});

test('runtime-connection: Retry loads the catalog again and the tab lists the models', async () => {
  let calls = 0;
  const { plugin } = await loadPlugin({}, { listModels: async () => { calls++; return calls === 1 ? [models[0]] : models; } });
  await plugin.fetchModels();
  openTab(plugin);
  // MODIFIED by plugin-settings-tab: the label became "Default action model".
  assert.equal(dropdown('Default action model').options.length, 1);
  await ui.button('Retry').handler();
  await settle();
  assert.equal(calls, 2);
  assert.deepEqual(dropdown('Default action model').options.map((o) => o.value), ['auto', 'gpt-x']);
});

test('runtime-connection: a failed Retry shows a notice with the error', async () => {
  let fail = false;
  const { plugin } = await loadPlugin({}, { listModels: async () => { if (fail) throw new Error('network down'); return models; } });
  await plugin.fetchModels();
  openTab(plugin);
  notices.length = 0;
  fail = true;
  const error = console.error;
  console.error = () => {};
  try {
    await ui.button('Retry').handler();
    await settle(); // the click starts the load; the notice follows when it fails
  } finally {
    console.error = error;
  }
  assert.ok(notices.some((n) => n.includes('could not load models') && n.includes('network down')));
});

// ── runtime-connection: path override ─────────────────────────────────────────

test('runtime-connection: the path field is shown only while the override is on', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: false });
  plugin.availableModels = models; // no background load, so the tab is not redrawn under the test
  openTab(plugin);
  const path = () => ui.setting('Path to Copilot executable').settingEl.style.display;
  assert.equal(path(), 'none');
  await ui.setting('Use custom CLI path').controls[0].handler(true);
  assert.equal(path(), '');
  await ui.setting('Use custom CLI path').controls[0].handler(false);
  assert.equal(path(), 'none');
});

test('runtime-connection: Browse puts the picked file into cliPath and saves it', async () => {
  const { plugin, file } = await loadPlugin({ cliPathOverride: true });
  const doc = fakeDocument('/opt/homebrew/bin/copilot');
  ui.Setting.document = doc;
  try {
    openTab(plugin);
    ui.button('Browse').handler();
  } finally {
    ui.Setting.document = null;
  }
  const [input] = doc.inputs;
  assert.equal(input.clicked, true);
  await input.listeners.change();
  assert.equal(file.data.cliPath, '/opt/homebrew/bin/copilot');
  const text = ui.setting('Path to Copilot executable').controls.find((c) => c.kind === 'text');
  assert.equal(text.value, '/opt/homebrew/bin/copilot');
});

// ── editor-actions: default model and actions ────────────────────────────────

test('editor-actions: the default model field lists the catalog, keeps a saved model not in it, and saves a change', async () => {
  const { plugin, file } = await loadPlugin({ defaultModel: 'old-model' });
  plugin.availableModels = models;
  openTab(plugin);
  // MODIFIED by plugin-settings-tab: the label became "Default action model".
  const field = dropdown('Default action model');
  assert.deepEqual(field.options.map((o) => o.value), ['auto', 'gpt-x', 'old-model']);
  assert.equal(field.value, 'old-model');
  await field.handler('gpt-x');
  assert.equal(file.data.defaultModel, 'gpt-x');
});

test('editor-actions: each action\'s model field offers the default model first', async () => {
  const { plugin } = await loadPlugin({});
  plugin.availableModels = models;
  openTab(plugin);
  const field = ui.setting('Model').controls.find((c) => c.kind === 'dropdown');
  // MODIFIED by plugin-settings-tab: the label became "Use default action model".
  assert.deepEqual(field.options[0], { value: '', label: 'Use default action model' });
  assert.deepEqual(field.options.slice(1).map((o) => o.value), ['auto', 'gpt-x']);
});

test('editor-actions: Delete removes the action and saves', async () => {
  const { plugin, file } = await loadPlugin({});
  openTab(plugin);
  const first = plugin.settingsStore.get('actions').actions[0].name;
  // MODIFIED by plugin-settings-tab: Delete asks for confirmation first.
  confirmCalls.length = 0;
  await ui.button('Delete').handler();
  await settle();
  assert.equal(confirmCalls.length, 1);
  assert.match(confirmCalls[0].message, new RegExp(first));
  assert.ok(!file.data.actions.some((a) => a.name === first));
  assert.ok(!plugin.settingsStore.get('actions').actions.some((a) => a.name === first));
});
