// The rebuilt settings tab (plugin-settings-tab): sections in order, button
// styles, Retry states, path texts per platform, both default models,
// confirmations for Delete and Restore, and hidden sections.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks } = require('./helpers/active-note-stub.cjs');
const { createSettingStub } = require('./helpers/setting-stub.cjs');
const { pluginDisk } = require('./helpers/plugin-disk.cjs');
const { useRecordingLogger } = require('./helpers/recording-log.cjs');
const { stubRuntime } = require('./helpers/plugin-runtime.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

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
    Plugin: class {}, PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; } },
    FuzzySuggestModal: class {}, SuggestModal: class {}, ItemView: class {}, Notice, Setting: ui.Setting, Modal: class {},
    normalizePath: require('./helpers/fake-vault.cjs').normalizePath,
  },
  '@microsoft/copilot-sdk': { CopilotClient: class {}, RuntimeConnection: {} },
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
const { BUILT_IN_ACTIONS } = loadSource('core/actions/actions.ts');
const { CopilotSettingTab } = loadSource('ui/settings/settings-tab.ts', mocks);

const tick = () => new Promise((resolve) => setImmediate(resolve));
const { NEW_AGENT_TEMPLATE } = loadSource('core/custom-agents/template.ts');
const { NEW_SKILL_TEMPLATE } = loadSource('core/skills/template.ts');
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
const models = [{ id: 'auto', name: 'Auto' }, { id: 'gpt-x', name: 'GPT X' }];

async function loadPlugin(initial, { listModels = async () => models } = {}) {
  const plugin = Object.create(Plugin.prototype);
  plugin.logged = useRecordingLogger(plugin);
  // data.json and the conversation folder in memory (tests/helpers/plugin-disk.cjs).
  const file = pluginDisk(initial);
  plugin.app = { vault: { configDir: '.obsidian' }, workspace: { getLeavesOfType: () => [], updateOptions: () => {} } };
  plugin.availableModels = [];
  // The "Kinetic folder" section lists notes through the vault port: an empty vault unless a test brings its own.
  plugin.obsidianVault = fakeVault({});
  plugin.runtime = stubRuntime({ listModels: (...args) => listModels(...args) });
  await plugin.loadSettings(file.ports);
  await plugin.conversations.whenIdle();
  return { plugin, file };
}

/** In-memory "Environment variables" for the tab's context (secret storage available unless `available` is false). */
function memoryVariables({ available = true, text = '' } = {}) {
  const vars = { text, sets: [], available: () => available, get: () => vars.text, set: (t) => { vars.text = t; vars.sets.push(t); } };
  return vars;
}

/** Opens the tab; `context` overrides parts of its context (platform, confirm, loadCatalog). */
function openTab(plugin, context = {}) {
  const tab = plugin.createSettingTab();
  tab.context = { ...tab.context, confirm: async () => true, environmentVariables: memoryVariables(), ...context };
  tab.containerEl = ui.container();
  tab.display();
  return tab;
}

const headings = () => ui.settings.filter((s) => s.heading).map((s) => s.name);
/** The setting names between a heading and the next top-level heading (action blocks have their own headings). */
function under(heading) {
  const tops = ['Copilot CLI', 'Chat', 'Conversations', 'Kinetic folder', 'Agents', 'Skills', 'Vault tools', 'Editor actions', 'Diagnostics'];
  const start = ui.settings.findIndex((s) => s.heading && s.name === heading);
  const names = [];
  for (const s of ui.settings.slice(start + 1)) {
    if (s.heading && tops.includes(s.name)) break;
    if (!s.heading && s.name) names.push(s.name);
  }
  return names;
}
/** The call-to-action buttons of the Copilot CLI section: one at most (ADR 0014); "New instructions note" belongs to its own section. */
const copilotCliCtas = () => buttons().filter((b) => b.cta && b.text !== 'New instructions note' && b.text !== 'New agent' && b.text !== 'New skill').map((b) => b.text);
const buttons = () => ui.settings.flatMap((s) => s.controls).filter((c) => c.kind === 'button');
const dropdown = (name) => ui.setting(name).controls.find((c) => c.kind === 'dropdown');

// ── plugin-settings: sections and buttons ─────────────────────────────────────

test('the tab shows the sections Copilot CLI, Chat, Conversations, Vault tools, Editor actions and Diagnostics, each setting under its owner', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: true });
  plugin.availableModels = models;
  // "Use login shell environment" is shown on macOS and Linux only; do not depend on the host.
  openTab(plugin, { platform: 'darwin' });
  // The section headings in this order; the action blocks' own headings sit between Editor actions and Diagnostics.
  // MODIFIED by vault-read-tools: "Vault tools" between Chat and Editor actions.
  // MODIFIED by conversation-retention: "Conversations" between Chat and Vault tools.
  const top = headings().filter((h) => ['Copilot CLI', 'Chat', 'Conversations', 'Kinetic folder', 'Agents', 'Skills', 'Vault tools', 'Editor actions', 'Diagnostics'].includes(h));
  assert.deepEqual(top, ['Copilot CLI', 'Chat', 'Conversations', 'Kinetic folder', 'Agents', 'Skills', 'Vault tools', 'Editor actions', 'Diagnostics']);
  assert.equal(headings().at(-1), 'Diagnostics');
  // MODIFIED by runtime-manager: the runtime status, and Reconnect always shown right below it.
  // MODIFIED by cli-environment-and-discovery: the three environment settings after the path field.
  assert.deepEqual(under('Copilot CLI'), [
    'Status', 'Reconnect', 'Use custom CLI path', 'Path to Copilot executable',
    'Use login shell environment', 'Extra PATH entries', 'Environment variables', 'Model catalog',
  ]);
  assert.deepEqual(under('Chat'), ['Default chat model', 'Default agent']);
  assert.deepEqual(under('Conversations'), ['Delete conversations after']);
  // VERIFY-3 (instruction-notes 6.7): the notes list is a setting of its own, so it sits in a card.
  assert.deepEqual(under('Kinetic folder'), ['Kinetic folder', 'Instruction notes', 'New instructions note']);
  // vault-agents 5.1: the Agents section sits after the Kinetic folder and before Vault tools.
  assert.deepEqual(under('Agents'), ['Agent notes', 'New agent']);
  assert.deepEqual(under('Skills'), ['Skill notes', 'New skill']);
  // MODIFIED by semantic-tools: the Latent status line first.
  assert.deepEqual(under('Vault tools'), ['Semantic search', 'Agents can change notes', 'Allowed folders', 'Writable folders']);
  const actions = under('Editor actions');
  assert.equal(actions[0], 'Default action model');
  assert.equal(actions[1], 'Actions');
  assert.ok(actions.includes('Prompt'), 'the action blocks are in this section');
  assert.ok(!actions.includes('Log level'));
  assert.deepEqual(under('Diagnostics'), ['Log level', 'Log-file path', 'Open log folder']);
});

test('button styles: only Reconnect, New instructions note, New agent and New skill are call to action; Delete and Restore are destructive; the rest default', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: true });
  plugin.availableModels = models;
  openTab(plugin);
  const all = buttons();
  assert.deepEqual(all.filter((b) => b.cta).map((b) => b.text), ['Reconnect', 'New instructions note', 'New agent', 'New skill']);
  const destructive = all.filter((b) => b.destructive).map((b) => b.text);
  assert.equal(destructive.filter((t) => t === 'Delete').length, BUILT_IN_ACTIONS.length);
  assert.ok(destructive.includes('Restore default actions'));
  assert.deepEqual(all.filter((b) => b.warning), [], 'the deprecated setWarning() is not used when setDestructive() exists');
  for (const text of ['Browse', 'Retry', 'Add action', 'Open log folder']) {
    const button = all.find((b) => b.text === text);
    assert.ok(button, text);
    assert.equal(button.cta || button.destructive || button.warning, false, `${text} uses the default style`);
  }
  assert.deepEqual(all.flatMap((b) => b.classes), [], 'no plugin classes for button styles');
});

test('a section that does not apply is not rendered', async () => {
  const { plugin } = await loadPlugin({});
  const rendered = [];
  const section = (id, order, applies) => ({
    info: { id, heading: id, order }, applies: () => applies, render: () => rendered.push(id),
  });
  const tab = new CopilotSettingTab({}, plugin, { ...plugin.createSettingTab().context, runtimeState: () => ({ status: 'stopped' }) },
    [section('shown', 2, true), section('hidden', 1, false), section('first', 1, true)]);
  tab.containerEl = ui.container();
  tab.display();
  assert.deepEqual(rendered, ['first', 'shown']);
  assert.deepEqual(headings(), ['first', 'shown']);
});

// ── runtime-connection: Retry ─────────────────────────────────────────────────

test('Retry shows the loading state, ignores a second click, and reports the number of models', async () => {
  const { plugin } = await loadPlugin({});
  plugin.availableModels = [models[0]];
  let finish;
  let loads = 0;
  openTab(plugin, { loadCatalog: () => { loads++; return new Promise((resolve) => { finish = resolve; }); } });
  assert.equal(ui.setting('Model catalog').desc, '1 model available.');
  ui.button('Retry').handler();
  const retry = ui.setting('Model catalog').controls[0];
  assert.equal(retry.text, 'Loading…');
  assert.equal(retry.disabled, true);
  assert.equal(ui.setting('Model catalog').desc, 'Loading models…');
  retry.handler(); // a second click while loading
  assert.equal(loads, 1);
  plugin.availableModels = models;
  finish(2);
  await settle();
  const after = ui.setting('Model catalog');
  assert.equal(after.desc, 'Loaded 2 models.');
  assert.equal(after.controls[0].text, 'Retry');
  assert.equal(after.controls[0].disabled, false);
  assert.deepEqual(dropdown('Default chat model').options.map((o) => o.value), ['auto', 'gpt-x']);
});

test('a failed Retry shows the notice, reports the failure, and Retry can be clicked again', async () => {
  const { plugin } = await loadPlugin({});
  plugin.availableModels = models;
  notices.length = 0;
  openTab(plugin, { loadCatalog: async () => { throw new Error('network down'); } });
  ui.button('Retry').handler();
  await settle();
  assert.ok(notices.some((n) => n.includes('could not load models') && n.includes('network down')));
  assert.ok(plugin.logged.some((e) => e.level === 'error' && e.source === 'runtime-connection' && e.text.startsWith('Failed to fetch available models: Error: network down')));
  const catalog = ui.setting('Model catalog');
  assert.equal(catalog.desc, 'Could not load models: network down');
  assert.equal(catalog.controls[0].text, 'Retry');
  assert.equal(catalog.controls[0].disabled, false);
});

test('opening the tab with an empty catalog loads it in the background, once', async () => {
  let loads = 0;
  const { plugin } = await loadPlugin({}, { listModels: async () => { loads++; throw new Error('offline'); } });
  openTab(plugin);
  await settle();
  assert.equal(loads, 1, 'a failed background load is not retried in a loop');
  assert.match(ui.setting('Model catalog').desc, /Could not load models: offline/);
});

test('a tab opened while the catalog loads after the runtime became ready does not load it a second time', async () => {
  let loads = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { plugin } = await loadPlugin({}, { listModels: async () => { loads++; await gate; return models; } });
  plugin.onRuntimeStateChanged({ previous: { status: 'starting' }, current: plugin.runtime.state });
  await settle();
  const tab = openTab(plugin);
  await settle();
  release();
  await settle();
  assert.equal(loads, 1, 'one listModels call for the start and the tab together');
  assert.equal(tab.catalog.state, 'loaded');
  assert.deepEqual(plugin.availableModels.map((m) => m.id), ['auto', 'gpt-x']);
});

// ── runtime-connection: path texts ────────────────────────────────────────────

for (const [platform, must, mustNot] of [
  ['darwin', ['/opt/homebrew/bin/copilot', 'which copilot', '⌘⇧G'], []],
  ['win32', ['copilot.exe', 'GitHubCopilotCLI', 'where copilot'], ['⌘⇧G']],
  ['linux', ['/home/you/.local/bin/copilot', 'which copilot'], ['⌘⇧G', 'copilot.cmd']],
]) {
  test(`the path field explains where to find the CLI on ${platform}`, async () => {
    const { plugin } = await loadPlugin({ cliPathOverride: true });
    plugin.availableModels = models;
    openTab(plugin, { platform });
    const desc = ui.setting('Path to Copilot executable').desc;
    for (const text of must) assert.ok(desc.includes(text), `${platform}: ${text}`);
    for (const text of mustNot) assert.ok(!desc.includes(text), `${platform}: not ${text}`);
  });
}

// ── chat-session and editor-actions: two default models ──────────────────────

test('Default chat model lists the catalog and keeps a saved model that is not in it', async () => {
  const { plugin } = await loadPlugin({ defaultChatModel: 'old-chat-model' });
  plugin.availableModels = models;
  openTab(plugin);
  const field = dropdown('Default chat model');
  assert.deepEqual(field.options.map((o) => o.value), ['auto', 'gpt-x', 'old-chat-model']);
  assert.equal(field.value, 'old-chat-model');
});

test('changing Default chat model applies to the next new conversation; the action model stays separate', async () => {
  const { plugin, file } = await loadPlugin({ chatSettings: { threads: [{ id: 'a', model: 'auto', messages: [{ id: '1', role: 'user', content: 'hi', timestamp: 1 }], created: 1, updated: 1 }], currentThreadId: 'a' } });
  plugin.availableModels = models;
  openTab(plugin);
  await dropdown('Default chat model').handler('gpt-x');
  assert.equal(file.data.defaultChatModel, 'gpt-x');
  assert.equal(plugin.settingsStore.get('actions').defaultModel, 'auto', 'the action model is unchanged');

  const chat = new CopilotChatView({}, plugin.chatViewHost());
  Object.assign(chat, {
    messagesContainer: { toggleClass() {}, empty() {}, appendChild() {} }, messageViews: new Map(), modelSelect: null,
  });
  await chat.loadSettings();
  chat.conversations.createNew();
  await settle();
  const threads = file.saved.threads;
  assert.equal(threads[1].model, 'gpt-x');
  assert.equal(threads[0].model, 'auto', 'the earlier conversation keeps its model');

  await dropdown('Default action model').handler('gpt-y');
  assert.equal(plugin.settingsStore.get('chatSession').defaultChatModel, 'gpt-x', 'the chat model is unchanged');
});

test('an action without its own model uses Default action model, not the chat model', async () => {
  const { plugin } = await loadPlugin({ defaultModel: 'gpt-action', defaultChatModel: 'gpt-chat' });
  const created = [];
  plugin.workspaceDirectory = '/ws';
  plugin.runtime = stubRuntime({ createSession: async (options) => { created.push(options.model); throw new Error('stop here'); } });
  const editor = {
    getSelection: () => 'text', getCursor: () => ({ line: 0, ch: 0 }), posToOffset: () => 0,
    offsetToPos: () => ({ line: 0, ch: 0 }), lastLine: () => 0, replaceRange: () => {}, cm: { plugin: () => undefined },
  };
  await plugin.executeAction(editor, { name: 'A', icon: '', system: 's', prompt: 'p' });
  assert.deepEqual(created, ['gpt-action']);
});

// ── editor-actions: Delete and Restore with confirmation ──────────────────────

test('Delete asks for confirmation naming the action; cancel changes nothing, confirm deletes and saves', async () => {
  const { plugin, file } = await loadPlugin({});
  plugin.availableModels = models;
  const asked = [];
  let answer = false;
  openTab(plugin, { confirm: async (options) => { asked.push(options); return answer; } });
  const first = plugin.settingsStore.get('actions').actions[0].name;

  await ui.button('Delete').handler();
  await settle();
  assert.equal(asked.length, 1);
  assert.match(asked[0].message, new RegExp(first));
  assert.equal(asked[0].confirmText, 'Delete');
  assert.equal(file.writes, 0, 'cancel writes nothing');
  assert.equal(plugin.settingsStore.get('actions').actions[0].name, first);

  answer = true;
  await ui.button('Delete').handler();
  await settle();
  assert.ok(!plugin.settingsStore.get('actions').actions.some((a) => a.name === first));
  assert.ok(!file.data.actions.some((a) => a.name === first));
});

test('Restore default actions: cancel changes nothing; confirm resets built-ins and keeps custom actions', async () => {
  const builtIn = (name) => ({ ...BUILT_IN_ACTIONS.find((a) => a.name === name) });
  const saved = [
    { ...builtIn('Summarize'), prompt: 'my summary' },
    { name: 'Translate to German', icon: 'DE', system: 's', prompt: 'Translate' },
    { ...builtIn('Find action items'), name: 'Tasks' },
    { name: 'General help', icon: '!', system: 'mine', prompt: 'my own help' },
    ...BUILT_IN_ACTIONS.filter((a) => !['Summarize', 'Find action items', 'General help', 'Plan'].includes(a.name)),
  ];
  const { plugin, file } = await loadPlugin({ actions: saved });
  plugin.availableModels = models;
  // The load appends missing built-ins ("Find action items", "Plan"); delete "Plan" again as a user would.
  const actions = plugin.settingsStore.get('actions');
  actions.actions = actions.actions.filter((a) => a.name !== 'Plan');
  const asked = [];
  let answer = false;
  openTab(plugin, { confirm: async (options) => { asked.push(options); return answer; } });

  await ui.button('Restore default actions').handler();
  await settle();
  assert.equal(file.writes, 0, 'cancel writes nothing');
  assert.match(asked[0].message, /built-in action's name is reset too/);
  assert.equal(asked[0].confirmText, 'Restore');

  answer = true;
  await ui.button('Restore default actions').handler();
  await settle();
  const names = file.data.actions.map((a) => a.name);
  assert.deepEqual(names, [...BUILT_IN_ACTIONS.map((a) => a.name), 'Translate to German', 'Tasks']);
  assert.equal(file.data.actions.find((a) => a.name === 'Summarize').prompt, builtIn('Summarize').prompt);
  assert.equal(file.data.actions.find((a) => a.name === 'General help').prompt, builtIn('General help').prompt, 'own action with a built-in name is reset');
  assert.equal(file.data.actions.find((a) => a.name === 'Translate to German').prompt, 'Translate');
  assert.deepEqual(plugin.settingsStore.get('actions').actions.map((a) => a.name), names, 'the live list the palette reads');
});

test('Add action adds an action in append mode with an empty prompt; naming it and entering a prompt saves it for the palette', async () => {
  const { plugin, file } = await loadPlugin({});
  plugin.availableModels = models;
  openTab(plugin);
  const before = plugin.settingsStore.get('actions').actions.length;
  await ui.button('Add action').handler();
  await settle();
  const actions = plugin.settingsStore.get('actions').actions;
  assert.equal(actions.length, before + 1);
  const added = actions[actions.length - 1];
  assert.equal(added.replaceSelection, false);
  assert.equal(added.prompt, '');
  assert.ok(added.system.length > 0, 'a generic system prompt');
  // The redrawn tab shows the new block last; name it and enter a prompt.
  const last = (name) => ui.settings.filter((s) => s.name === name).at(-1).controls[0];
  await last('Name').handler('Translate to German');
  await last('Prompt').handler('Translate the text to German.');
  const saved = file.data.actions.at(-1);
  assert.deepEqual([saved.name, saved.prompt], ['Translate to German', 'Translate the text to German.']);
  // The action palette reads this list when it opens.
  assert.equal(plugin.settingsStore.get('actions').actions.at(-1).name, 'Translate to German');
});

// ── diagnostics-logging: the Diagnostics section (task 5.3) ───────────────────

test('Log level offers the four levels and saves the choice', async () => {
  const { plugin, file } = await loadPlugin({});
  openTab(plugin);
  const level = dropdown('Log level');
  assert.deepEqual(level.options, [
    { value: 'error', label: 'Error' }, { value: 'warn', label: 'Warning' },
    { value: 'info', label: 'Info' }, { value: 'debug', label: 'Debug' },
  ]);
  assert.equal(level.value, 'info');
  await level.handler('debug');
  await settle();
  assert.equal(file.data.logLevel, 'debug');
  await level.handler('verbose');
  assert.equal(plugin.settingsStore.get('diagnostics').logLevel, 'debug', 'an unknown value is ignored');
});

test('the Log level description says the CLI uses a new level from its next start', async () => {
  const { plugin } = await loadPlugin({});
  openTab(plugin);
  assert.match(ui.setting('Log level').desc, /at once/);
  assert.match(ui.setting('Log level').desc, /Copilot CLI uses it from its next start/);
});

test('Log-file path shows the default as placeholder and saves what is typed', async () => {
  const { plugin, file } = await loadPlugin({});
  plugin.defaultLogFilePath = '/Users/me/Library/Logs/kinetic/Vault-abc123.log';
  openTab(plugin);
  const field = ui.setting('Log-file path').controls[0];
  assert.equal(field.placeholder, '/Users/me/Library/Logs/kinetic/Vault-abc123.log');
  assert.equal(field.value, '');
  await field.handler('/tmp/a.log');
  await settle();
  assert.equal(file.data.logFilePath, '/tmp/a.log');
});

test('Open log folder uses the default style and calls openLogFolder', async () => {
  const { plugin } = await loadPlugin({});
  let opened = 0;
  openTab(plugin, { openLogFolder: async () => { opened++; } });
  const button = ui.button('Open log folder');
  assert.equal(button.cta || button.destructive || button.warning, false);
  button.handler();
  assert.equal(opened, 1);
});

// ── runtime-manager: Status, Reconnect always shown, pending restart ─────────

const { RuntimeManager } = loadSource('core/runtime/manager.ts');
const { fakeRuntimeWorld } = require('./helpers/fake-runtime.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { PENDING_RESTART_TEXT, RECONNECT_DESCRIPTION } = loadSource('ui/settings/runtime-section.ts', mocks);

/** Gives the plugin a real runtime manager on fake ports, with manual timers. */
function realRuntime(plugin, { holdStart = false } = {}) {
  const world = fakeRuntimeWorld();
  world.holdStart = holdStart;
  const timers = fakeTimers();
  plugin.runtime = new RuntimeManager({
    launcher: world.launcher, factory: world.factory, store: plugin.settingsStore,
    log: plugin.logger.forSource('runtime-connection'), timers,
  });
  return { world, timers };
}

test('Status shows the runtime state and updates in place, without a redraw', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin, { holdStart: true });
  void plugin.runtime.start();
  await settle();
  openTab(plugin);
  const status = ui.setting('Status');
  assert.match(status.desc, /^Starting… — Copilot is starting\.$/);
  world.created[0].startGate.resolve();
  await settle();
  assert.equal(ui.setting('Status'), status, 'the same setting, not a redrawn one');
  assert.equal(status.desc, 'Ready — Running /bin/copilot (known location), CLI 1.0.117. Signed in as octo through copilot login.');
});

test('Status shows a failed start with its error and a missing CLI with its reason', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin);
  world.startError = new Error('spawn EACCES');
  await plugin.runtime.start();
  openTab(plugin);
  assert.equal(ui.setting('Status').desc, 'Failed — Copilot could not be started: spawn EACCES.');
  world.startError = null;
  world.plans.push({ kind: 'missing', reason: 'GitHub Copilot CLI not found.' });
  await plugin.runtime.reconnect('test');
  assert.equal(ui.setting('Status').desc, 'Not found — GitHub Copilot CLI not found.');
});

test('Reconnect is shown with "Use custom CLI path" off, in the call-to-action style, right below Status', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: false });
  openTab(plugin);
  const reconnect = ui.setting('Reconnect');
  assert.notEqual(reconnect.settingEl.style.display, 'none');
  assert.equal(reconnect.desc, RECONNECT_DESCRIPTION);
  assert.deepEqual(copilotCliCtas(), ['Reconnect']);
  const names = under('Copilot CLI');
  assert.equal(names.indexOf('Reconnect'), names.indexOf('Status') + 1);
});

test('Reconnect shows that it runs, ignores a second click, and redraws when done', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin);
  await plugin.runtime.start();
  openTab(plugin);
  world.holdStart = true;
  const button = ui.button('Reconnect');
  const first = button.handler();
  await settle();
  assert.equal(button.text, 'Reconnecting…');
  assert.equal(button.disabled, true);
  await button.handler();
  world.created[1].startGate.resolve();
  await first;
  await settle();
  assert.equal(world.created.length, 2, 'one restart');
  assert.equal(ui.button('Reconnect').text, 'Reconnect');
});

test('a restart that waits for a running reply is shown in Status', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: true, cliPath: '/a' });
  const { timers } = realRuntime(plugin);
  await plugin.runtime.start();
  const end = plugin.runtime.beginActivity();
  openTab(plugin);
  await settle(); // the empty catalog loads and the tab redraws once
  const status = ui.setting('Status');
  plugin.settingsStore.get('runtime').cliPath = '/b';
  await plugin.settingsStore.save('runtime');
  timers.advance(1000);
  assert.ok(status.desc.endsWith(PENDING_RESTART_TEXT), status.desc);
  end();
  await settle();
  assert.ok(!ui.setting('Status').desc.includes('restart is pending'));
});

test('closing the tab stops the Status updates', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin, { holdStart: true });
  void plugin.runtime.start();
  await settle();
  const tab = openTab(plugin);
  const status = ui.setting('Status');
  tab.hide();
  world.created[0].startGate.resolve();
  await settle();
  assert.match(status.desc, /^Starting…/, 'no update after hide()');
});

// ── cli-environment-and-discovery: environment settings, Status environment line, path hint ──

test('"Use login shell environment" is shown on macOS and Linux, not on Windows; Extra PATH and variables on all three', async () => {
  for (const [platform, shown] of [['darwin', true], ['linux', true], ['win32', false]]) {
    const { plugin } = await loadPlugin({});
    openTab(plugin, { platform });
    const names = under('Copilot CLI');
    assert.equal(names.includes('Use login shell environment'), shown, platform);
    assert.ok(names.includes('Extra PATH entries') && names.includes('Environment variables'), platform);
  }
});

test('the login-shell toggle and Extra PATH entries save to the runtime settings', async () => {
  const { plugin, file } = await loadPlugin({});
  openTab(plugin, { platform: 'darwin' });
  const toggle = ui.setting('Use login shell environment').controls[0];
  assert.equal(toggle.value, true, 'on by default');
  await toggle.handler(false);
  const area = ui.setting('Extra PATH entries').controls.find((c) => c.kind === 'textarea');
  await area.handler('/opt/tools\n~/bin');
  assert.equal(file.data.useLoginShellEnvironment, false);
  assert.equal(file.data.extraPathEntries, '/opt/tools\n~/bin');
});

test('"Environment variables" goes to secret storage, not data.json, and names ignored lines by number', async () => {
  const { plugin, file } = await loadPlugin({});
  const vars = memoryVariables();
  openTab(plugin, { platform: 'linux', environmentVariables: vars });
  const setting = ui.setting('Environment variables');
  const area = setting.controls.find((c) => c.kind === 'textarea');
  await area.handler('HTTPS_PROXY=http://proxy.example:8080\nNOEQUALS\n1BAD=x');
  assert.deepEqual(vars.sets, ['HTTPS_PROXY=http://proxy.example:8080\nNOEQUALS\n1BAD=x']);
  assert.ok(!JSON.stringify(file.data ?? {}).includes('proxy.example'));
  assert.ok(setting.desc.includes("Line 2 ignored: no '='."), setting.desc);
  assert.ok(setting.desc.includes('Line 3 ignored: invalid name "1BAD".'), setting.desc);
  assert.ok(setting.desc.includes('secret storage'));
});

test('without secret storage "Environment variables" is not shown, and Extra PATH entries says why', async () => {
  const { plugin } = await loadPlugin({});
  openTab(plugin, { platform: 'darwin', environmentVariables: memoryVariables({ available: false }) });
  assert.ok(!under('Copilot CLI').includes('Environment variables'));
  assert.ok(ui.setting('Extra PATH entries').desc.includes('Obsidian 1.11.4 or newer'));
});

test('Status says where the CLI environment came from, including a fallback and why', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin);
  world.plans.push({ ...world.defaultPlan, environment: { source: 'login-shell', shell: 'zsh', durationMs: 412 } });
  await plugin.runtime.start();
  openTab(plugin);
  assert.equal(ui.setting('Status').desc, 'Ready — Running /bin/copilot (known location), CLI 1.0.117. Signed in as octo through copilot login. Environment: login shell (zsh, 0.4 s).');
  world.plans.push({ ...world.defaultPlan, environment: { source: 'process', shell: 'zsh', durationMs: 10000, fallbackReason: 'the login shell took longer than 10 s' } });
  await plugin.runtime.reconnect('test');
  assert.equal(ui.setting('Status').desc, "Ready — Running /bin/copilot (known location), CLI 1.0.117. Signed in as octo through copilot login. Environment: Obsidian's environment (fallback: the login shell took longer than 10 s).");
  world.plans.push({ ...world.defaultPlan, environment: { source: 'process', durationMs: 0, loginShellOff: true } });
  await plugin.runtime.reconnect('test');
  assert.match(ui.setting('Status').desc, /Environment: Obsidian's environment \(login shell off\)\.$/);
  world.plans.push({ ...world.defaultPlan, environment: { source: 'windows-registry', durationMs: 30 } });
  await plugin.runtime.reconnect('test');
  assert.match(ui.setting('Status').desc, /Environment: Windows environment with the registry Path\.$/);
  world.plans.push({ kind: 'missing', reason: 'GitHub Copilot CLI not found.', environment: { source: 'login-shell', shell: 'bash', durationMs: 90 } });
  await plugin.runtime.reconnect('test');
  assert.equal(ui.setting('Status').desc, 'Not found — GitHub Copilot CLI not found. Environment: login shell (bash, 0.1 s).');
});

test('Browse on Windows offers .exe, .cmd and .bat, not .js', async () => {
  const { plugin } = await loadPlugin({ cliPathOverride: true });
  const inputs = [];
  ui.Setting.document = {
    createElement: () => { const el = { style: {}, addEventListener() {}, click() {} }; inputs.push(el); return el; },
    body: { appendChild() {}, removeChild() {} },
  };
  openTab(plugin, { platform: 'win32' });
  ui.button('Browse').handler();
  assert.equal(inputs[0].accept, '.exe,.cmd,.bat');
  ui.Setting.document = null;
});

// ── runtime-health-checks: signed out, Check again, update needed (task 5.1) ──

const checkAgain = () => ui.setting('Status').controls.find((c) => c.kind === 'button' && c.text === 'Check again');
const reconnectButton = () => ui.setting('Reconnect').controls.find((c) => c.kind === 'button');

test('signed out: Status says to run copilot login; Check again is the call-to-action, Reconnect the default style', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin);
  world.auth = { signedIn: false, kind: null };
  await plugin.runtime.start();
  openTab(plugin);
  assert.equal(ui.setting('Status').desc, 'Signed out — The Copilot CLI is not signed in. Run copilot login in a terminal, then click Check again.');
  assert.notEqual(checkAgain().buttonEl.style.display, 'none');
  assert.equal(checkAgain().cta, true);
  assert.equal(reconnectButton().cta, false);
  assert.deepEqual(copilotCliCtas(), ['Check again'], 'one call-to-action');
});

test('Check again runs the sign-in check; once ready, Check again hides and Reconnect is the call-to-action again, in place', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin);
  world.auth = { signedIn: false, kind: null };
  await plugin.runtime.start();
  openTab(plugin);
  const status = ui.setting('Status');
  world.auth = { signedIn: true, kind: 'copilot-login', login: 'octo' };
  await checkAgain().handler();
  await settle();
  assert.equal(ui.setting('Status'), status, 'updated in place');
  assert.match(status.desc, /^Ready — .*Signed in as octo through copilot login\./);
  assert.equal(checkAgain().buttonEl.style.display, 'none');
  assert.equal(checkAgain().cta, false);
  assert.equal(reconnectButton().cta, true);
});

test('ready and other states: Check again is hidden and Reconnect stays the call-to-action', async () => {
  const { plugin } = await loadPlugin({});
  realRuntime(plugin);
  await plugin.runtime.start();
  openTab(plugin);
  assert.equal(checkAgain().buttonEl.style.display, 'none');
  assert.equal(reconnectButton().cta, true);
});

test('update needed: Status names the version found, the version needed and the update command', async () => {
  const { plugin } = await loadPlugin({});
  const { world } = realRuntime(plugin);
  world.factory.minCliVersion = '1.0.117';
  world.status = { version: '1.0.100', protocolVersion: 4 };
  await plugin.runtime.start();
  openTab(plugin);
  assert.match(ui.setting('Status').desc, /^Update needed — Copilot CLI 1\.0\.100 is too old: 1\.0\.117 or newer is needed\. Update it /);
});

// ── runtime-crash-recovery: Status after a crash (task 4.5) ──

test('crashed: Status says how the CLI ended, when it restarts, and the last 5 stderr lines, updated in place', async () => {
  const { plugin } = await loadPlugin({});
  const { world, timers } = realRuntime(plugin);
  await plugin.runtime.start();
  openTab(plugin);
  await settle(); // the tab's own catalog load redraws it once
  const status = ui.setting('Status');
  world.created[0].crash({ code: null, signal: 'SIGKILL', lastStderr: ['a', 'b', 'c', 'd', 'e', 'f'] });
  await settle();
  assert.equal(ui.setting('Status'), status, 'updated in place');
  assert.equal(status.desc,
    'Stopped unexpectedly — The Copilot CLI exited (signal SIGKILL). Restarting in 2 s (restart 1 of 3).\nLast error output:\nb\nc\nd\ne\nf');
  assert.equal(reconnectButton().cta, true);
  timers.advance(2000);
  await settle();
  assert.match(status.desc, /^Ready — /);
});

test('crashed after the limit: Status points to Reconnect, which stays the call-to-action; Check again is hidden', async () => {
  const { plugin } = await loadPlugin({});
  const { world, timers } = realRuntime(plugin);
  await plugin.runtime.start();
  for (const delay of [2000, 10_000, 30_000]) {
    world.created.at(-1).crash({ code: 1, signal: null });
    await settle();
    timers.advance(delay);
    await settle();
  }
  world.created.at(-1).crash({ code: 1, signal: null, lastStderr: [] });
  await settle();
  openTab(plugin);
  assert.equal(ui.setting('Status').desc, 'Stopped unexpectedly — The Copilot CLI exited (code 1) again after 3 restarts within 10 minutes. Use Reconnect to start it again.');
  assert.equal(reconnectButton().cta, true);
  assert.equal(checkAgain().buttonEl.style.display, 'none');
});

// ── vault-tools (vault-read-tools, task 4.2) ─────────────────────────────────

/** The text area of "Allowed folders" and the notes block right after it. */
function allowedFolders(tab) {
  const area = ui.setting('Allowed folders').controls.find((c) => c.kind === 'textarea');
  // VERIFY-3 (instruction-notes 6.7): the lines sit in the setting's description, inside its card, not in a bare block.
  assert.equal(tab.containerEl.children.find((c) => c.cls === 'kinetic-vault-tools-folder-notes'), undefined);
  const block = ui.setting('Allowed folders').descEl.children.find((c) => c.cls === 'kinetic-vault-tools-folder-notes');
  const notes = () => block.children.map((c) => [c.cls, ui.textOf(c)]);
  return { area, notes, block };
}

test('Vault tools: "Agents can change notes" (off by default) and the folders field with their descriptions; a toggle change saves the section', async () => {
  const { plugin, file } = await loadPlugin(null);
  openTab(plugin);
  const toggle = ui.setting('Agents can change notes').controls.find((c) => c.kind === 'toggle');
  assert.equal(toggle.value, false);
  assert.equal(ui.setting('Agents can change notes').desc,
    'Agents in the chat always read, list and search your notes, only within "Allowed folders". Turn this on to let them also create, edit, append to and move notes: changes apply at once, without asking. Review them under "Changed notes" above the chat input, where you can decline them. New conversations get the write tools; in open conversations, changes are refused while this is off.');
  // instruction-notes 2.2: the description names the Kinetic folder (design.md Q6).
  assert.equal(ui.setting('Allowed folders').desc,
    'One folder per line. Empty: the whole vault apart from the Kinetic folder. The config folder and .trash are never available. A folder inside the Kinetic folder opens that part, in addition to the rest.');
  await toggle.handler(true);
  assert.equal(file.data.vaultWriteToolsEnabled, true);
  assert.equal('vaultToolsEnabled' in file.data, false);
  assert.equal(file.data.settingsVersion, 5);
  await toggle.handler(false);
  assert.equal(file.data.vaultWriteToolsEnabled, false);
});

test('Vault tools: ignored entries are listed with their reason, under the field', async () => {
  const { plugin } = await loadPlugin({ vaultToolsFolders: ['Projects', '../outside', '.obsidian'] });
  plugin.app.vault = { configDir: '.obsidian' };
  const tab = openTab(plugin);
  const { area, notes } = allowedFolders(tab);
  assert.equal(area.value, 'Projects\n../outside\n.obsidian');
  assert.deepEqual(notes(), [['', 'Ignored: ../outside (outside the vault), .obsidian (config folder)']]);
});

test('Vault tools: with only invalid entries a mod-warning says no folder is available; it goes away when a valid entry is typed, before saving', async () => {
  const { plugin, file } = await loadPlugin({ vaultToolsFolders: ['../outside'] });
  plugin.app.vault = { configDir: '.obsidian' };
  const tab = openTab(plugin);
  const { area, notes } = allowedFolders(tab);
  const warning = () => notes().find(([cls]) => cls === 'mod-warning');
  assert.deepEqual(warning(), ['mod-warning', 'No folder is available to vault tools: every entry is ignored. Agents can\'t read any note until you fix or clear this list.']);
  const writes = file.writes;
  area.handler('../outside\nProjects');
  assert.equal(warning(), undefined);
  assert.deepEqual(notes(), [['', 'Ignored: ../outside (outside the vault)']]);
  assert.equal(file.writes, writes, 'typing does not save');
});

test('Vault tools: an entry in the Kinetic folder gets a line under the field and no warning; none without one (instruction-notes 2.2)', async () => {
  const { plugin } = await loadPlugin({ vaultToolsFolders: ['Projects', 'Kinetic/instructions'] });
  const tab = openTab(plugin);
  const { area, notes, block } = allowedFolders(tab);
  assert.deepEqual(notes(), [['', 'Opens part of the Kinetic folder: Kinetic/instructions. The rest of the vault is unchanged.']]);
  // VERIFY-3: the folder is inline code, not a word between literal backticks.
  assert.deepEqual(block.children[0].children.map((c) => [c.tag, c.text]), [
    ['#text', 'Opens part of the Kinetic folder: '], ['code', 'Kinetic/instructions'], ['#text', '. The rest of the vault is unchanged.'],
  ]);
  area.handler('Projects');
  assert.deepEqual(notes(), []);
  area.handler('Kinetic/instructions\nKinetic/agents');
  assert.deepEqual(notes(), [['', 'Opens part of the Kinetic folder: Kinetic/instructions, Kinetic/agents. The rest of the vault is unchanged.']]);
});

test('Vault tools: a Kinetic entry alone, or with every other entry ignored, shows no "no folder" warning (instruction-notes 2.2)', async () => {
  const { plugin } = await loadPlugin({ vaultToolsFolders: ['Kinetic/instructions'] });
  const tab = openTab(plugin);
  const { area, notes } = allowedFolders(tab);
  assert.equal(notes().find(([cls]) => cls === 'mod-warning'), undefined);
  area.handler('../outside\nKinetic/instructions');
  assert.deepEqual(notes(), [
    ['', 'Ignored: ../outside (outside the vault)'],
    ['', 'Opens part of the Kinetic folder: Kinetic/instructions. The rest of the vault is unchanged.'],
  ]);
  area.handler('../outside');
  assert.ok(notes().some(([cls]) => cls === 'mod-warning'), 'only ignored entries still warn');
});

test('Vault tools: the folders save when the field loses focus, trimmed and without empty lines', async () => {
  const { plugin, file } = await loadPlugin(null);
  plugin.app.vault = { configDir: '.obsidian' };
  const tab = openTab(plugin);
  const { area } = allowedFolders(tab);
  area.handler(' Projects \n\nJournal/2026\n');
  area.inputEl.fire('blur');
  await settle();
  assert.deepEqual(file.data.vaultToolsFolders, ['Projects', 'Journal/2026']);
  assert.deepEqual(plugin.settingsStore.get('vaultTools').vaultToolsFolders, ['Projects', 'Journal/2026']);
  const writes = file.writes;
  area.inputEl.fire('blur');
  await settle();
  assert.equal(file.writes, writes, 'no save without a change');
});

// ── writable-folders 3.2: "Writable folders" ───────────────────────────────

/** The text area of "Writable folders" and the notes block inside its description. */
function writableFolders() {
  const area = ui.setting('Writable folders').controls.find((c) => c.kind === 'textarea');
  const block = ui.setting('Writable folders').descEl.children.find((c) => c.cls === 'kinetic-vault-tools-folder-notes');
  const notes = () => block.children.map((c) => [c.cls, ui.textOf(c)]);
  return { area, notes, block };
}

const NO_WRITABLE = 'No folder is writable: every entry is ignored. Agents can\'t create or change any note until you fix or clear this list.';

test('Vault tools: "Writable folders" sits after "Allowed folders" with its description and placeholder', async () => {
  const { plugin } = await loadPlugin(null);
  openTab(plugin);
  assert.equal(ui.setting('Writable folders').desc,
    'One folder per line, inside "Allowed folders". Agents create, edit, append to and move notes only there; they still read every allowed folder. Empty: the same as "Allowed folders". Applies only while "Agents can change notes" is on.');
  const { area, notes } = writableFolders();
  assert.equal(area.value, '');
  assert.equal(area.placeholder, 'Wiki/data-platform/pages\nWiki/data-platform/meta');
  assert.deepEqual(notes(), []);
});

test('Vault tools: an entry outside the allowed folders is listed with the reason; typing it into "Allowed folders" without leaving the field removes the line', async () => {
  const { plugin } = await loadPlugin({ vaultToolsFolders: ['Wiki/test'], vaultWritableFolders: ['Wiki/test/pages', 'Archive'] });
  plugin.app.vault = { configDir: '.obsidian' };
  const tab = openTab(plugin);
  const { notes } = writableFolders();
  assert.deepEqual(notes(), [['', 'Ignored: Archive (outside the allowed folders)']]);
  allowedFolders(tab).area.handler('Wiki/test\nArchive');
  assert.deepEqual(notes(), []);
  allowedFolders(tab).area.handler('Wiki/test');
  assert.deepEqual(notes(), [['', 'Ignored: Archive (outside the allowed folders)']]);
});

test('Vault tools: entries an allowed entry would ignore are listed with the same reasons', async () => {
  const { plugin } = await loadPlugin({ vaultWritableFolders: ['../outside', '.obsidian', '.trash/old', 'Wiki/pages'] });
  plugin.app.vault = { configDir: '.obsidian' };
  openTab(plugin);
  assert.deepEqual(writableFolders().notes(), [['', 'Ignored: ../outside (outside the vault), .obsidian (config folder), .trash/old (.trash)']]);
});

test('Vault tools: with every entry ignored a warning says no folder is writable; none for an empty field; it goes away when a valid entry is typed, before saving', async () => {
  const { plugin, file } = await loadPlugin({ vaultToolsFolders: ['Wiki/test'], vaultWritableFolders: ['Archive'] });
  plugin.app.vault = { configDir: '.obsidian' };
  openTab(plugin);
  const { area, notes } = writableFolders();
  assert.deepEqual(notes().find(([cls]) => cls === 'mod-warning'), ['mod-warning', NO_WRITABLE]);
  const writes = file.writes;
  area.handler('Archive\nWiki/test/pages');
  assert.equal(notes().find(([cls]) => cls === 'mod-warning'), undefined);
  assert.deepEqual(notes(), [['', 'Ignored: Archive (outside the allowed folders)']]);
  assert.equal(file.writes, writes, 'typing does not save');
  area.handler('');
  assert.deepEqual(notes(), [], 'an empty field has no warning');
});

test('Vault tools: the warning of "Writable folders" follows "Allowed folders" while typing', async () => {
  const { plugin } = await loadPlugin({ vaultToolsFolders: ['Wiki'], vaultWritableFolders: ['Archive'] });
  plugin.app.vault = { configDir: '.obsidian' };
  const tab = openTab(plugin);
  const { notes } = writableFolders();
  assert.ok(notes().some(([cls]) => cls === 'mod-warning'));
  allowedFolders(tab).area.handler('Wiki\nArchive');
  assert.deepEqual(notes(), []);
});

test('Vault tools: the writable folders save on blur, trimmed; an unchanged blur does not save; the other list is untouched', async () => {
  const { plugin, file } = await loadPlugin({ vaultToolsFolders: ['Wiki'] });
  plugin.app.vault = { configDir: '.obsidian' };
  openTab(plugin);
  const { area } = writableFolders();
  area.handler(' Wiki/a/pages \n\nWiki/a/meta\n');
  area.inputEl.fire('blur');
  await settle();
  assert.deepEqual(file.data.vaultWritableFolders, ['Wiki/a/pages', 'Wiki/a/meta']);
  assert.deepEqual(plugin.settingsStore.get('vaultTools').vaultWritableFolders, ['Wiki/a/pages', 'Wiki/a/meta']);
  assert.deepEqual(file.data.vaultToolsFolders, ['Wiki']);
  const writes = file.writes;
  area.inputEl.fire('blur');
  await settle();
  assert.equal(file.writes, writes, 'no save without a change');
});

test('Vault tools: a failed save of "Writable folders" is logged as an error, without the entries in the text', async () => {
  const { plugin, file } = await loadPlugin(null);
  plugin.app.vault = { configDir: '.obsidian' };
  openTab(plugin);
  const { area } = writableFolders();
  file.failNextSave = new Error('disk full');
  area.handler('Wiki/pages');
  area.inputEl.fire('blur');
  await settle();
  const line = plugin.logged.find((e) => e.level === 'error' && e.text.includes('Writable folders'));
  assert.ok(line, JSON.stringify(plugin.logged.map((e) => e.text)));
  assert.ok(line.text.startsWith('Saving "Writable folders" failed'), line.text);
  assert.ok(!line.text.includes('Wiki/pages'), 'no entry in the log line');
});

// ── conversation-retention: "Delete conversations after" (design.md Decisions 2, 6 and 7) ──

const { serializeConversation: serializeThread, serializeIndex: serializeThreads } = loadSource('core/conversation-history/format.ts');
const { memoryConversationStorage } = require('./helpers/memory-conversation-storage.cjs');
const DAY_MS = 86_400_000;
const agedThread = (id, days) => {
  const t = Date.now() - days * DAY_MS;
  return { id, model: 'auto', created: t, updated: t, messages: [{ id: `${id}-m`, role: 'user', content: 'x', timestamp: t }] };
};

/** The plugin on a disk with `threads` (the first is the saved current one), the limit set to `days`. */
async function loadRetentionPlugin(threads, days) {
  const conversations = memoryConversationStorage({
    files: Object.fromEntries(threads.map((t) => [t.id, serializeThread(t)])),
    index: serializeThreads({ threads, currentThreadId: threads[0].id }),
  });
  const disk = pluginDisk({ settingsVersion: 5, conversationRetentionDays: days }, { conversations });
  const plugin = Object.create(Plugin.prototype);
  plugin.logged = useRecordingLogger(plugin);
  plugin.app = { vault: { configDir: '.obsidian' }, workspace: { getLeavesOfType: () => [], updateOptions: () => {} } };
  plugin.availableModels = [];
  plugin.runtime = stubRuntime({});
  plugin.chatViews.list = () => [];
  await plugin.loadSettings(disk.ports);
  await plugin.conversations.whenIdle();
  return { plugin, disk };
}
const retentionDropdown = () => dropdown('Delete conversations after');
const threeOld = () => [agedThread('cur', 1), agedThread('a', 400), agedThread('b', 300), agedThread('c', 200)];

test('Conversations: the dropdown lists Never, 30, 90, 180 and 365 days, shows the stored value, has the description and no button', async () => {
  const { plugin } = await loadRetentionPlugin([agedThread('cur', 1)], 180);
  openTab(plugin);
  const control = retentionDropdown();
  assert.deepEqual(control.options.map((o) => [o.value, o.label]), [['0', 'Never'], ['30', '30 days'], ['90', '90 days'], ['180', '180 days'], ['365', '365 days']]);
  assert.equal(control.value, '180');
  assert.equal(ui.setting('Delete conversations after').desc,
    'Deletes conversations that had no reply for this long, together with Copilot\'s saved sessions of them. The conversation on screen is kept. Runs when Obsidian starts and when you change this setting.');
  const start = ui.settings.findIndex((s) => s.heading && s.name === 'Conversations');
  const next = ui.settings.findIndex((s, i) => i > start && s.heading);
  assert.deepEqual(ui.settings.slice(start + 1, next).flatMap((s) => s.controls).filter((c) => c.kind === 'button'), []);
});

test('Conversations: a vault without the key shows 90 days', async () => {
  const { plugin } = await loadRetentionPlugin([agedThread('cur', 1)], undefined);
  openTab(plugin);
  assert.equal(retentionDropdown().value, '90');
});

test('lowering with 3 due conversations: the dialog says so; Delete saves the value and deletes them', async () => {
  const { plugin, disk } = await loadRetentionPlugin(threeOld(), 0);
  const asked = [];
  openTab(plugin, { confirm: async (options) => { asked.push(options); return true; } });
  await retentionDropdown().handler('180');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].title, 'Delete old conversations');
  assert.equal(asked[0].confirmText, 'Delete');
  assert.equal(asked[0].message, 'Delete 3 conversations now? They had no reply for more than 180 days. Their messages and Copilot\'s saved sessions of them are deleted. This cannot be undone.');
  assert.equal(plugin.settingsStore.get('conversationHistory').conversationRetentionDays, 180);
  assert.equal(disk.data.conversationRetentionDays, 180);
  assert.deepEqual(plugin.conversations.data.threads.map((t) => t.id), ['cur']);
});

test('lowering with 1 due conversation says "1 conversation"', async () => {
  const { plugin } = await loadRetentionPlugin([agedThread('cur', 1), agedThread('a', 400)], 0);
  const asked = [];
  openTab(plugin, { confirm: async (options) => { asked.push(options); return false; } });
  await retentionDropdown().handler('365');
  assert.match(asked[0].message, /^Delete 1 conversation now\?/);
});

test('Cancel or Escape: nothing is saved or deleted, and the dropdown shows the old value again', async () => {
  const { plugin, disk } = await loadRetentionPlugin(threeOld(), 0);
  openTab(plugin, { confirm: async () => false });
  const control = retentionDropdown();
  control.setValue('180');
  await control.handler('180');
  assert.equal(control.value, '0');
  assert.equal(plugin.settingsStore.get('conversationHistory').conversationRetentionDays, 0);
  assert.equal(disk.data.conversationRetentionDays, 0);
  assert.equal(plugin.conversations.data.threads.length, 4);
});

test('no dialog when none are due, when raised, or when set to Never; the value is saved and the limit still runs', async () => {
  const { plugin } = await loadRetentionPlugin([agedThread('cur', 1), agedThread('young', 20)], 365);
  const runs = [];
  plugin.applyRetention = async () => { runs.push('run'); };
  const asked = [];
  openTab(plugin, { confirm: async (options) => { asked.push(options); return true; } });
  for (const value of ['30', '90', '365', '0']) await retentionDropdown().handler(value); // lowering with nothing due, raising, Never
  assert.deepEqual(asked, []);
  assert.deepEqual(runs, ['run', 'run', 'run', 'run']);
  assert.equal(plugin.settingsStore.get('conversationHistory').conversationRetentionDays, 0);
});

test('raising with a conversation already due under the higher value asks first (it crossed the limit while Obsidian ran)', async () => {
  const { plugin, disk } = await loadRetentionPlugin([agedThread('cur', 1), agedThread('crossed', 100), agedThread('young', 40)], 30);
  const asked = [];
  openTab(plugin, { confirm: async (options) => { asked.push(options); return false; } });
  const control = retentionDropdown();
  control.setValue('90');
  await control.handler('90');
  assert.equal(asked.length, 1);
  assert.match(asked[0].message, /^Delete 1 conversation now\? They had no reply for more than 90 days\./);
  assert.equal(control.value, '30');
  assert.equal(disk.data.conversationRetentionDays, 30);
  assert.equal(plugin.conversations.data.threads.length, 3);
});

test('while the settings are read-only: no dialog, nothing saved or deleted, the dropdown shows the stored value again', async () => {
  const { plugin } = await loadRetentionPlugin(threeOld(), 0);
  Object.defineProperty(plugin.settingsStore, 'issue', { value: { kind: 'newer-version', found: 99, supported: 5 }, configurable: true });
  let applied = 0;
  plugin.applyRetention = async () => { applied++; };
  const asked = [];
  openTab(plugin, { confirm: async (options) => { asked.push(options); return true; } });
  const control = retentionDropdown();
  control.setValue('30');
  await control.handler('30');
  assert.deepEqual(asked, []);
  assert.equal(applied, 0);
  assert.equal(control.value, '0');
  assert.equal(plugin.settingsStore.get('conversationHistory').conversationRetentionDays, 0);
  assert.equal(plugin.conversations.data.threads.length, 4);
});

test('applyRetention skips with a debug line when the settings became read-only during the save', async () => {
  const { plugin } = await loadRetentionPlugin(threeOld(), 0);
  openTab(plugin, { confirm: async () => true });
  const save = plugin.settingsStore.save.bind(plugin.settingsStore);
  plugin.settingsStore.save = async (id) => {
    await save(id);
    Object.defineProperty(plugin.settingsStore, 'issue', { value: { kind: 'unreadable', reason: 'x' }, configurable: true });
  };
  await retentionDropdown().handler('180');
  assert.equal(plugin.conversations.data.threads.length, 4);
  const line = plugin.logged.find((e) => e.text.startsWith('Old conversations not checked'));
  assert.equal(line.level, 'debug');
  assert.match(line.text, /"reason":"settings-unreadable"/);
  assert.match(line.text, /"trigger":"setting"/);
});

// ── instruction-notes 5.2: the "Kinetic folder" section ──

/** A plugin whose vault is a fake with `notes`; the tab opens on it, and the notes list has been drawn. */
async function kineticTab(notes, initial = null) {
  const { plugin } = await loadPlugin(initial);
  const vault = fakeVault({ notes });
  plugin.obsidianVault = vault;
  const opened = [];
  plugin.app.workspace.openLinkText = async (...args) => { opened.push(args); };
  const tab = openTab(plugin);
  await settle();
  // VERIFY-3 (instruction-notes 6.7): every line sits in a setting's description, none in a bare block between the cards.
  for (const cls of ['kinetic-instruction-notes', 'kinetic-kinetic-folder-invalid']) assert.equal(tab.containerEl.children.find((c) => c.cls === cls), undefined, cls);
  const block = (cls) => ui.settings.flatMap((s) => s.descEl.children).find((c) => c.cls === cls);
  const items = () => block('kinetic-instruction-notes').children.map((c) => [c.cls, ui.textOf(c), c.children.map((k) => k.text)]);
  return { plugin, tab, vault, opened, block, items };
}

test('Kinetic folder: the setting shows Kinetic by default, with its description; it saves when the field loses focus', async () => {
  const { plugin, file } = await loadPlugin(null);
  plugin.obsidianVault = fakeVault({});
  openTab(plugin);
  await settle();
  const setting = ui.setting('Kinetic folder', 1);
  // VERIFY-3: the folder name is inline code, not a word between literal backticks.
  assert.deepEqual(setting.descEl.children.filter((c) => c.tag !== 'div').map((c) => [c.tag, c.text]), [
    ['#text', 'The folder that holds your agent configuration: instruction notes in its '],
    ['code', 'instructions'],
    ['#text', ' folder. The vault tools cannot see it unless "Allowed folders" names it or a folder inside it.'],
  ]);
  const field = setting.controls[0];
  assert.equal(field.value, 'Kinetic');
  assert.equal(field.placeholder, 'Kinetic');
  field.handler('Config/Agent');
  assert.equal(plugin.settingsStore.get('kineticFolder').kineticFolder, 'Kinetic', 'typing alone saves nothing');
  field.inputEl.fire('blur');
  await settle();
  assert.equal(plugin.settingsStore.get('kineticFolder').kineticFolder, 'Config/Agent');
  assert.equal(plugin.kineticFolder(), 'Config/Agent');
  assert.equal(file.data.kineticFolder, 'Config/Agent');
});

test('Kinetic folder: an invalid value shows its reason and the default that applies, while typing; the value is kept', async () => {
  const { block, tab } = await kineticTab({});
  const field = ui.setting('Kinetic folder', 1).controls[0];
  for (const [typed, reason] of [['../outside', 'Outside the vault'], ['/', 'Vault root'], ['.obsidian', 'Config folder'], ['.trash/agent', '.trash']]) {
    field.handler(typed);
    assert.deepEqual(block('kinetic-kinetic-folder-invalid').children.map((c) => [c.cls, ui.textOf(c)]), [['mod-warning', `${reason}: Kinetic applies.`]], typed);
    assert.deepEqual(block('kinetic-kinetic-folder-invalid').children[0].children.filter((c) => c.tag === 'code').map((c) => c.text), ['Kinetic'], typed);
  }
  field.handler('Config/Agent');
  assert.deepEqual(block('kinetic-kinetic-folder-invalid').children, []);
  assert.ok(ui.setting('Kinetic folder', 1).descEl.children.includes(block('kinetic-kinetic-folder-invalid')), 'the invalid line is in the setting\'s card');
  assert.ok(tab);
});

test('Kinetic folder: the notes a new session would get, with size and status, then the budget line counted as for a session', async () => {
  const { items, block } = await kineticTab({
    'AGENTS.md': 'a'.repeat(1200),
    'Kinetic/instructions/A.md': 'b'.repeat(30000),
    'Kinetic/instructions/B.md': '---\ntitle: x\n---\n',
  });
  assert.deepEqual(items().map(([cls, , parts]) => [cls, parts]), [
    ['kinetic-instruction-note-item', ['AGENTS', ' 1,200 characters, used, all agents']],
    ['kinetic-instruction-note-item', ['A', ' 30,000 characters, left out (over budget), all agents']],
    ['kinetic-instruction-note-item', ['B', ' empty, all agents']],
    ['kinetic-instruction-budget', []],
    ['kinetic-instruction-delegation', ['An agent started by delegation gets only the notes that name it, not ', 'AGENTS', ' or the notes for all agents. A note shared by several agents lists each of them.']],
  ]);
  const budget = items()[3][1];
  const used = Number(budget.replace(/,/g, '').split(' ')[0]);
  assert.match(budget, /^[\d,]+ of 24,000 characters used; left out: A$/);
  assert.ok(used > 1200, 'the intro line and the heading count');
  assert.ok(ui.setting('Instruction notes').descEl.children.includes(block('kinetic-instruction-notes')), 'the list is in the "Instruction notes" card');
});

test('Kinetic folder: a click on a note opens it; an unreadable note says so', async () => {
  const { block, opened, vault } = await kineticTab({ 'AGENTS.md': 'x' });
  block('kinetic-instruction-notes').children[0].children[0].fire('click');
  assert.deepEqual(opened, [['AGENTS.md', '', false]]);
  assert.ok(vault);
});

test('Kinetic folder: without the instructions folder one line says so, and the button is there; with it, no such line', async () => {
  const { items, block } = await kineticTab({});
  assert.deepEqual(items().map(([, text]) => text), ['0 of 24,000 characters used', 'Kinetic/instructions/ does not exist yet.']);
  // VERIFY-3: the folder is inline code, not a path between literal backticks.
  assert.deepEqual(items()[1][2], ['Kinetic/instructions/', ' does not exist yet.']);
  assert.deepEqual(block('kinetic-instruction-notes').children[1].children.map((c) => c.tag), ['code', '#text']);
  assert.ok(ui.button('New instructions note'));
  const withFolder = await kineticTab({ 'Kinetic/instructions/A.md': 'x' });
  assert.ok(!withFolder.items().some(([, text]) => /does not exist/.test(text)));
});

test('Kinetic folder: "New instructions note" creates Instructions.md with its folders, opens it and logs one info line with the path; a second click takes the next name', async () => {
  const { plugin, vault, opened } = await kineticTab({});
  ui.button('New instructions note').handler();
  await settle();
  assert.deepEqual(vault.writes, [['create', 'Kinetic/instructions/Instructions.md']]);
  assert.equal(vault.stat('Kinetic/instructions').type, 'folder');
  assert.deepEqual(opened, [['Kinetic/instructions/Instructions.md', '', false]]);
  const info = plugin.logged.filter((e) => e.source === 'plugin-settings' && e.level === 'info' && /Instructions note created/.test(e.text));
  assert.equal(info.length, 1);
  assert.ok(info[0].text.includes('Kinetic/instructions/Instructions.md'));
  ui.button('New instructions note').handler();
  await settle();
  assert.deepEqual(vault.writes.at(-1), ['create', 'Kinetic/instructions/Instructions 1.md']);
  assert.equal(vault.textOf('Kinetic/instructions/Instructions.md'), '', 'the first note is unchanged');
});

test('Kinetic folder: a note that cannot be created shows a notice and logs an error; nothing opens', async () => {
  const { plugin, vault, opened } = await kineticTab({});
  vault.failWrite = new Error('disk full');
  notices.length = 0;
  ui.button('New instructions note').handler();
  await settle();
  assert.deepEqual(opened, []);
  assert.deepEqual(notices, ['Kinetic could not create the instructions note. See the log for details.']);
  assert.equal(plugin.logged.filter((e) => e.source === 'plugin-settings' && e.level === 'error').length, 1);
});

// ── vault-agents 5.1: the Agents section ──────────────────────────────────────

const agentNote = (name, extra = '') => `---\ndescription: d\ntools:\n  - read\n${name ? `name: ${name}\n` : ''}${extra}---\nDo the work.\n`;

async function agentsTab(notes) {
  const world = await kineticTab(notes);
  await settle();
  const list = world.block('kinetic-agent-list');
  const rows = () => list.children.map((c) => [c.cls, ui.textOf(c)]);
  return { ...world, list, rows };
}

test('Agents: the spec\'s three notes in path order, valid with name, tools and model, invalid with their reason', async () => {
  const { rows } = await agentsTab({
    'Kinetic/agents/Researcher.md': agentNote('', 'model: gpt-5\n'),
    'Kinetic/agents/Broken.md': '---\ndescription: d\n---\nText\n',
    'Kinetic/agents/Writer.md': agentNote('', 'handoffs: x\n'),
  });
  const text = rows();
  assert.deepEqual(text.map(([cls]) => cls), ['kinetic-agent-item kinetic-agent-invalid', 'kinetic-agent-item', 'kinetic-agent-item']);
  assert.match(text[0][1], /^Broken invalid: no tools list$/);
  assert.match(text[1][1], /^Researcher researcher tools: vault_read_note.*model: gpt-5/);
  assert.match(text[2][1], /^Writer writer tools: .*ignored: handoffs$/);
});

test('Agents: labels are the shortest unique label, never a path or .md', async () => {
  const { list } = await agentsTab({ 'Kinetic/agents/Researcher.md': agentNote('') });
  const link = list.children[0].children[0];
  assert.equal(link.text, 'Researcher');
  assert.ok(!/\.md|\//.test(link.text));
});

test('Agents: a click on a note opens it', async () => {
  const { list, opened } = await agentsTab({ 'Kinetic/agents/Researcher.md': agentNote('') });
  list.children[0].children[0].fire('click');
  assert.deepEqual(opened, [['Kinetic/agents/Researcher.md', '', false]]);
});

test('Agents: a name taken by an earlier note names the winner as a link', async () => {
  const { list } = await agentsTab({
    'Kinetic/agents/A.md': agentNote('same'),
    'Kinetic/agents/B.md': agentNote('same'),
  });
  const invalid = list.children[1];
  assert.match(ui.textOf(invalid), /^B invalid: the name same is taken by A$/);
  assert.equal(invalid.children.at(-1).children.at(-1).text, 'A');
});

test('Agents: a reserved name says so', async () => {
  const { rows } = await agentsTab({ 'Kinetic/agents/explore.md': agentNote('explore') });
  assert.match(rows()[0][1], /the name explore is reserved/);
});

test('Agents: a missing folder says so; an empty one says there are no notes', async () => {
  const missing = await agentsTab({});
  assert.deepEqual(missing.list.children.map((c) => ui.textOf(c)), ['Kinetic/agents/ does not exist yet.']);
  const empty = await agentsTab({ 'Kinetic/agents/readme.txt': 'x' });
  assert.deepEqual(empty.list.children.map((c) => ui.textOf(c)), ['No agent notes yet.']);
});

test('Agents: a model missing from the catalog is flagged', async () => {
  const { rows } = await agentsTab({ 'Kinetic/agents/R.md': agentNote('', 'model: no-such-model\n') });
  assert.match(rows()[0][1], /model: no-such-model \(not in the model list\)/);
});

test('Agents: "New agent" creates New agent.md from the template with its folders, opens it and logs one info line; a second click takes the next name', async () => {
  const { plugin, vault, opened } = await kineticTab({});
  ui.button('New agent').handler();
  await settle();
  assert.deepEqual(vault.writes, [['create', 'Kinetic/agents/New agent.md']]);
  assert.equal(vault.stat('Kinetic/agents').type, 'folder');
  assert.equal(vault.textOf('Kinetic/agents/New agent.md'), NEW_AGENT_TEMPLATE);
  assert.deepEqual(opened, [['Kinetic/agents/New agent.md', '', false]]);
  const info = plugin.logged.filter((e) => e.source === 'custom-agents' && e.level === 'info' && /Agent note created/.test(e.text));
  assert.equal(info.length, 1);
  assert.ok(info[0].text.includes('Kinetic/agents/New agent.md'));
  ui.button('New agent').handler();
  await settle();
  assert.deepEqual(vault.writes.at(-1), ['create', 'Kinetic/agents/New agent 1.md']);
  assert.equal(vault.textOf('Kinetic/agents/New agent.md'), NEW_AGENT_TEMPLATE, 'the first note is unchanged');
  // The section lists both as valid.
  assert.deepEqual(ui.setting('Agent notes').descEl.children.find((c) => c.cls === 'kinetic-agent-list').children.map((c) => c.cls), ['kinetic-agent-item', 'kinetic-agent-item']);
});

test('Agents: a note that cannot be created shows a notice and logs an error on custom-agents; nothing opens', async () => {
  const { plugin, vault, opened } = await kineticTab({});
  vault.failWrite = new Error('disk full');
  notices.length = 0;
  ui.button('New agent').handler();
  await settle();
  assert.deepEqual(opened, []);
  assert.deepEqual(notices, ['Kinetic could not create the agent note. See the log for details.']);
  assert.equal(plugin.logged.filter((e) => e.source === 'custom-agents' && e.level === 'error' && /could not be created/.test(e.text)).length, 1);
});


// ── agent-picker 4.2: "Default agent" ─────────────────────────────────────────

const pickNote = (name, displayName, extra = {}) => ({ status: 'valid', path: `Kinetic/agents/${displayName}.md`, title: displayName, definition: { name, displayName, description: 'd', prompt: 'p', tools: ['vault_read_note'], ...extra }, dropped: [], warnings: [] });
const withAgents = (plugin, valid) => { plugin.agents.snapshot = () => ({ all: valid, valid, invalid: [] }); };

test('Default agent sits under Default chat model, lists Chat and the valid agents, and a gone default shows as missing (agent-picker 4.2)', async () => {
  const { plugin } = await loadPlugin({ defaultAgent: 'vanished' });
  plugin.availableModels = models;
  withAgents(plugin, [pickNote('researcher', 'Researcher'), pickNote('reviewer', 'Reviewer')]);
  openTab(plugin);
  const field = dropdown('Default agent');
  assert.deepEqual(field.options.map((o) => [o.value, o.label ?? o.text]), [['chat', 'Chat'], ['researcher', 'Researcher'], ['reviewer', 'Reviewer'], ['vanished', 'vanished (missing)']]);
  assert.equal(field.value, 'vanished');
});

test('Default agent: a fresh install shows Chat, and a pick is saved (agent-picker 4.2)', async () => {
  const { plugin, file } = await loadPlugin({});
  withAgents(plugin, [pickNote('researcher', 'Researcher')]);
  openTab(plugin);
  assert.equal(dropdown('Default agent').value, 'chat');
  await dropdown('Default agent').handler('researcher');
  assert.equal(file.data.defaultAgent, 'researcher');
});

test('a new conversation starts with the default agent and its offered model; a gone default starts with Chat without a notice (agent-picker 4.2)', async () => {
  const { plugin } = await loadPlugin({ defaultAgent: 'reviewer' });
  plugin.availableModels = models;
  withAgents(plugin, [pickNote('reviewer', 'Reviewer', { model: 'gpt-x' }), pickNote('researcher', 'Researcher')]);
  const chat = new CopilotChatView({}, plugin.chatViewHost());
  Object.assign(chat, { messagesContainer: { toggleClass() {}, empty() {}, appendChild() {} }, messageViews: new Map(), modelSelect: null });
  await chat.loadSettings();
  chat.conversations.createNew();
  await settle();
  const first = chat.conversations.current();
  assert.equal(first.agent, 'reviewer');
  assert.equal(first.model, 'gpt-x', 'the agent\'s offered model');
  // The default goes away: a new conversation is "Chat", with the default model.
  withAgents(plugin, [pickNote('researcher', 'Researcher')]);
  await new Promise((resolve) => setTimeout(resolve, 5));
  first.messages.push({ id: 'm', role: 'user', content: 'x', timestamp: 1 });
  chat.conversations.createNew();
  await settle();
  const second = chat.conversations.current();
  assert.notEqual(second.id, first.id);
  assert.equal('agent' in second, false);
  assert.equal(second.model, 'auto');
});

// ── agent-scopes 5.1: the folders in the Agents section ───────────────────────

const scopedNote = (fields) => agentNote('', fields);
const folderLines = (list, i = 0) => list.children[i].children.map((c) => [c.cls, ui.textOf(c)]).filter(([cls]) => cls === 'kinetic-agent-folders' || cls === 'mod-warning' || cls === 'kinetic-agent-ignored');

test('Agents: an agent\'s folders, and "all allowed folders" / "all writable folders" without the fields; the description says when they apply', async () => {
  const { list } = await agentsTab({
    'Kinetic/agents/Curator.md': scopedNote('kinetic-read: [Wiki/test]\nkinetic-write: [Wiki/test/pages]\n'),
    'Kinetic/agents/Plain.md': agentNote(''),
  });
  assert.deepEqual(folderLines(list, 0), [['kinetic-agent-folders', 'read: Wiki/test · write: Wiki/test/pages']]);
  assert.deepEqual(folderLines(list, 1), [['kinetic-agent-folders', 'read: all allowed folders · write: all writable folders']]);
  assert.match(ui.textOf(ui.setting('Agent notes').descEl), /kinetic-read and kinetic-write folders apply while it is the conversation's selected agent, and it then gets exactly the tools it lists/);
});

test('Agents: an ignored entry is listed with its reason, and every entry ignored warns', async () => {
  const world = await kineticTab({
    'Kinetic/agents/A.md': scopedNote('kinetic-read: [Wiki/test, Archive]\n'),
    'Kinetic/agents/B.md': scopedNote('kinetic-write: [Wiki/test/pages]\n'),
  }, { vaultToolsFolders: ['Wiki/test'], vaultWritableFolders: ['Wiki/test/meta'] });
  await settle();
  const list = world.block('kinetic-agent-list');
  assert.deepEqual(folderLines(list, 0), [
    ['kinetic-agent-folders', 'read: Wiki/test · write: all writable folders'],
    ['kinetic-agent-ignored', 'ignored folders: Archive (outside the allowed folders)'],
  ]);
  assert.deepEqual(folderLines(list, 1), [
    ['kinetic-agent-folders', 'read: all allowed folders · write: none'],
    ['kinetic-agent-ignored', 'ignored folders: Wiki/test/pages (outside the writable folders)'],
    ['mod-warning', 'every kinetic-write folder is ignored: it can change no note'],
  ]);
});

test('Agents: the folders redraw after "Allowed folders" changes', async () => {
  const world = await kineticTab({ 'Kinetic/agents/A.md': scopedNote('kinetic-read: [Wiki, Archive]\n') }, { vaultToolsFolders: ['Wiki'] });
  await settle();
  const list = world.block('kinetic-agent-list');
  assert.ok(folderLines(list).some(([, text]) => text === 'ignored folders: Archive (outside the allowed folders)'));
  await world.plugin.settingsStore.update('vaultTools', (v) => { v.vaultToolsFolders = ['Wiki', 'Archive']; });
  await settle();
  assert.deepEqual(folderLines(list), [['kinetic-agent-folders', 'read: Wiki, Archive · write: all writable folders']]);
});

// ── vault-skills 6.1: the Skills section and the Agents section's skills ──────

const skillNote = (description = 'About it', extra = '') => `---\n${description === null ? '' : `description: ${description}\n`}${extra}---\nDo the work.\n`;

async function skillsTab(notes) {
  const world = await kineticTab(notes);
  await settle();
  const list = () => ui.setting('Skill notes').descEl.children.find((c) => c.cls === 'kinetic-agent-list');
  const rows = () => list().children.map((c) => ui.textOf(c));
  return { ...world, list, rows };
}

test('Skills: valid and invalid notes in path order, with name, description, flags, ignored fields and reason', async () => {
  const { rows, list, opened } = await skillsTab({
    'Kinetic/skills/Wiki ingest.md': skillNote('About it', 'user-invocable: false\ndisable-model-invocation: true\nargument-hint: "[note]"\n'),
    'Kinetic/skills/lint-links/SKILL.md': skillNote('x'.repeat(200), 'hooks: y\n'),
    'Kinetic/skills/Draft.md': skillNote(null, 'name: draft\n'),
  });
  const [draft, wiki, lint] = rows();
  assert.match(draft, /^Draft invalid: no description$/);
  assert.ok(wiki.startsWith('Wiki ingest wiki-ingest About it'), wiki);
  assert.ok(wiki.includes('input: [note]') && wiki.includes('not in the / menu, not for the model'), wiki);
  assert.ok(lint.startsWith(`lint-links lint-links ${'x'.repeat(119)}…`), lint);
  assert.ok(lint.endsWith('ignored: hooks'), lint);
  const link = list().children[2].children[0];
  assert.equal(link.text, 'lint-links');
  link.fire('click');
  assert.deepEqual(opened, [['Kinetic/skills/lint-links/SKILL.md', '', false]]);
});

test('Skills: a plugin command\'s name and a Copilot CLI command\'s name are listed invalid with their reasons (vault-skills 8.1)', async () => {
  const { rows } = await skillsTab({
    'Kinetic/skills/help.md': skillNote(),
    'Kinetic/skills/model.md': skillNote(),
  });
  assert.deepEqual(rows(), [
    'help invalid: the name help is reserved for a plugin command',
    'model invalid: the name model is reserved for a Copilot command',
  ]);
});

test('Skills: a missing folder says so; "New skill" creates the note from the template, then the next name, and lists it valid', async () => {
  const { plugin, vault, opened, rows } = await skillsTab({});
  assert.deepEqual(rows(), ['Kinetic/skills/ does not exist yet.']);
  ui.button('New skill').handler();
  await settle();
  assert.deepEqual(vault.writes, [['create', 'Kinetic/skills/New skill.md']]);
  assert.equal(vault.textOf('Kinetic/skills/New skill.md'), NEW_SKILL_TEMPLATE);
  assert.deepEqual(opened, [['Kinetic/skills/New skill.md', '', false]]);
  assert.equal(plugin.logged.filter((e) => e.source === 'custom-agents' && e.level === 'info' && /Skill note created/.test(e.text) && e.text.includes('Kinetic/skills/New skill.md')).length, 1);
  assert.ok(rows()[0].startsWith('New skill new-skill What this skill does'), rows()[0]);
  ui.button('New skill').handler();
  await settle();
  assert.deepEqual(vault.writes.at(-1), ['create', 'Kinetic/skills/New skill 1.md']);
});

test('Skills: a note that cannot be created shows a notice and logs one error with the folder', async () => {
  const { plugin, vault, opened } = await skillsTab({});
  vault.failWrite = new Error('disk full');
  notices.length = 0;
  ui.button('New skill').handler();
  await settle();
  assert.deepEqual(opened, []);
  assert.deepEqual(notices, ['Kinetic could not create the skill note. See the log for details.']);
  const errors = plugin.logged.filter((e) => e.source === 'custom-agents' && e.level === 'error' && /Skill note could not be created/.test(e.text));
  assert.equal(errors.length, 1);
  assert.ok(errors[0].text.includes('Kinetic/skills'));
});

test('Agents: an agent\'s skills line: listed with an unknown name, none, and all', async () => {
  const { rows } = await agentsTab({
    'Kinetic/agents/A.md': agentNote('', 'kinetic-skills: [wiki-ingest, nope]\n'),
    'Kinetic/agents/B.md': agentNote('', 'kinetic-skills: []\n'),
    'Kinetic/agents/C.md': agentNote(''),
    'Kinetic/skills/wiki-ingest.md': skillNote(),
  });
  const [a, b, c] = rows().map(([, text]) => text);
  assert.ok(a.includes('skills: wiki-ingest') && a.includes('unknown skills: nope (no valid skill by that name)'), a);
  assert.ok(b.includes('skills: none') && !b.includes('unknown'), b);
  assert.ok(c.includes('skills: all skills'), c);
});

// ── semantic-tools 4.2: the "Semantic search" status line ────────────────────

const { semanticStatusText } = loadSource('ui/settings/vault-tools-section.ts', mocks);

const latent = (over = {}) => ({ available: true, apiVersion: '1.0', state: 'ready', semantic: true, partial: false, counts: { notes: 5000, sections: 9000 }, ...over });

test('Semantic search: the text of each status (design.md D7)', () => {
  const text = (status) => semanticStatusText(status, 'en-US');
  const unready = 'Agents search your notes by text until it is ready.';
  const cannot = 'Latent can\'t search by meaning right now. Agents search your notes by text.';
  for (const reason of ['absent', 'unloaded']) {
    assert.equal(text({ available: false, reason }), 'Latent is not installed or not enabled. Agents search your notes by text.');
  }
  assert.equal(text({ available: false, reason: 'failed' }), 'Latent could not be reached. Agents search your notes by text.');
  assert.equal(text(latent({ state: 'starting' })), `Latent is starting. ${unready}`);
  assert.equal(text(latent({ state: 'indexing', progress: { done: 1234, total: 5000 } })), `Latent is indexing (1,234 of 5,000 notes). ${unready}`);
  assert.equal(text(latent({ state: 'indexing' })), `Latent is indexing. ${unready}`);
  assert.equal(text(latent()), 'Latent is ready (5,000 notes). Agents search your notes by meaning.');
  for (const over of [{ semantic: false }, { state: 'error' }, { state: 'paused' }]) assert.equal(text(latent(over)), cannot);
});

test('Semantic search: the first row under "Vault tools", with no control, reading the status once per render', async () => {
  const { plugin } = await loadPlugin({});
  let reads = 0;
  openTab(plugin, { semanticStatus: () => { reads++; return latent({ state: 'starting' }); } });
  assert.equal(reads, 1);
  assert.equal(under('Vault tools')[0], 'Semantic search');
  const row = ui.setting('Semantic search');
  assert.equal(row.desc, 'Latent is starting. Agents search your notes by text until it is ready.');
  assert.deepEqual(row.controls, []);
});

test('Semantic search: without Latent the plugin\'s own context says it is not installed', async () => {
  const { plugin } = await loadPlugin({});
  openTab(plugin);
  assert.equal(ui.setting('Semantic search').desc, 'Latent is not installed or not enabled. Agents search your notes by text.');
});

// ── instruction-applies-to 3.5: each note's agents and one budget line per set ──
const scoped = (front, body = 'rules') => `---\n${front}\n---\n${body}`;

test('Kinetic folder: one budget line per set, equal sets share a line, each note shows its agents', async () => {
  const { items, block } = await kineticTab({
    'Kinetic/agents/Data curator.md': agentNote('data-curator'),
    'Kinetic/agents/Data linter.md': agentNote('data-linter'),
    'Kinetic/agents/Researcher.md': agentNote('researcher'),
    'Kinetic/instructions/Data rules.md': scoped('kinetic-agents: [data-curator, data-linter]'),
    'Kinetic/instructions/House rules.md': 'house',
  });
  await settle();
  const rows = items().map(([cls, text]) => [cls, text]);
  assert.deepEqual(rows.slice(0, 2), [
    ['kinetic-instruction-note-item', 'Data rules 5 characters, used, data-curator, data-linter'],
    ['kinetic-instruction-note-item', 'House rules 5 characters, used, all agents'],
  ]);
  const budgets = rows.filter(([cls]) => cls === 'kinetic-instruction-budget').map(([, text]) => text);
  assert.equal(budgets.length, 2);
  assert.match(budgets[0], /^Chat, researcher: [\d,]+ of 24,000 characters used$/);
  assert.match(budgets[1], /^data-curator, data-linter: [\d,]+ of 24,000 characters used$/);
  assert.ok(block('kinetic-instruction-notes'));
});

test('Kinetic folder: the same notes share a line only with the same left-out notes, and the line shows the fullest count', async () => {
  const budgetsOf = async (size) => {
    const { items } = await kineticTab({
      'Kinetic/agents/Data curator.md': agentNote('data-curator'),
      'Kinetic/instructions/A.md': 'a'.repeat(12000),
      'Kinetic/instructions/B.md': scoped('kinetic-agents: [data-curator, Chat]', 'b'.repeat(size)),
    });
    await settle();
    return items().filter(([cls]) => cls === 'kinetic-instruction-budget').map(([, text]) => text);
  };
  // Fits with one intro (Chat), not with two (the agent's prompt has its own).
  const tight = await budgetsOf(11650);
  assert.equal(tight.length, 2);
  assert.match(tight[0], /^Chat: [\d,]+ of 24,000 characters used$/);
  assert.match(tight[1], /^data-curator: [\d,]+ of 24,000 characters used; left out: B$/);
  const roomy = await budgetsOf(1000);
  assert.equal(roomy.length, 1);
  const used = Number(/^Chat, data-curator: ([\d,]+) of/.exec(roomy[0])[1].replace(',', ''));
  assert.ok(used > 13000 + 2 * 200, `both intros count: ${used}`);
});

test('Kinetic folder: an unknown name, a wrong type and the property on AGENTS show as warnings or invalid, and count in no line', async () => {
  const { items } = await kineticTab({
    'Kinetic/agents/Data curator.md': agentNote('data-curator'),
    'AGENTS.md': scoped('kinetic-agents: data-curator', 'root'),
    'Kinetic/instructions/A.md': scoped('kinetic-agents: [data-curator, data-curatr]'),
    'Kinetic/instructions/B.md': scoped('kinetic-agents: 3'),
    'Kinetic/instructions/C.md': scoped('kinetic-agents: []'),
  });
  await settle();
  const rows = items().map(([cls, text]) => [cls, text]);
  assert.deepEqual(rows.slice(0, 7), [
    ['kinetic-instruction-note-item', 'AGENTS 4 characters, used, all agents'],
    ['kinetic-instruction-note-warning mod-warning', 'kinetic-agents on AGENTS is ignored'],
    ['kinetic-instruction-note-item', 'A 5 characters, used, data-curator, data-curatr'],
    ['kinetic-instruction-note-warning mod-warning', 'data-curatr is not a valid agent'],
    ['kinetic-instruction-note-item', 'B invalid kinetic-agents'],
    ['kinetic-instruction-note-item', 'C no session'],
    ['kinetic-instruction-budget', rows[6][1]],
  ]);
  assert.match(rows[6][1], /^Chat: /);
  assert.match(rows[7][1], /^data-curator: /);
});
