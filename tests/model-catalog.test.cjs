// The model catalog, Reconnect, unload, the working directory, the CLI log
// level and the start notices (runtime-connection), through main.ts and the
// runtime manager. Tests that check what reaches the SDK run the real launcher
// and SDK adapter with the SDK and the file system stubbed; the others use the
// fake runtime ports (tests/helpers/plugin-runtime.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { useRecordingLogger } = require('./helpers/recording-log.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks } = require('./helpers/active-note-stub.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');
const { attachRuntime, readyRuntime, settle } = require('./helpers/plugin-runtime.cjs');
const { fakeLauncherDeps } = require('./helpers/fake-launcher.cjs');

const notices = [];
class Notice {
  constructor(message) {
    notices.push(message);
  }
}
let nextClient;
let lastClientOptions;
class CopilotClient {
  constructor(options) {
    lastClientOptions = options;
    return nextClient;
  }
}

// Tests never touch the real file system.
const createdDirectories = [];
let mkdirError = null;
const fsStub = {
  existsSync: () => false,
  mkdirSync: (dir, options) => {
    if (mkdirError) throw mkdirError;
    createdDirectories.push({ dir, options });
  },
};

const diag = diagnosticsStubs();
const mocks = {
  ...diag.mocks,
  ...activeNoteMocks,
  // The write diff's CodeMirror view (vault-write-tools); renderer tests load the real one.
  obsidian: {
    Plugin: class {}, Modal: class {}, Setting: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {}, SuggestModal: class {}, ItemView: class {}, Notice, FileSystemAdapter: class {},
  },
  '@microsoft/copilot-sdk': {
    CopilotClient,
    RuntimeConnection: {
      forSpawnedStdio: (options) => options,
      forSpawnedTcp: (options) => options,
    },
  },
  './ui/editor/spinner-plugin': {},
  './ui/editor/change-highlights': { changeHighlights: () => ({ extension: {}, refresh() {} }) },
  './ui/editor/request-position-tracker': {
    trackSelectionRange: () => null,
    getTrackedRange: () => null,
    releaseTrackedRange: () => {},
  },
  './inline-edit-popup': {},
  './ui/editor/inline-diff-view': {},
  // Turns are covered in turn-runner and chat-turns tests; here a turn just ends.
  './core/turn/run-turn': { runTurn: async () => ({ status: 'failed', text: '', error: 'stub turn' }) },
  fs: fsStub,
};
// editor-actions.ts imports the editor modules by their own paths and main.ts by ui/editor/...; loadSource matches the specifier as written, so one stub sits under each.
mocks['./spinner-plugin'] = mocks['./ui/editor/spinner-plugin'];
mocks['./change-highlights'] = mocks['./ui/editor/change-highlights'];
mocks['./request-position-tracker'] = mocks['./ui/editor/request-position-tracker'];
mocks['./inline-diff-view'] = mocks['./ui/editor/inline-diff-view'];
mocks['../../core/turn/run-turn'] = mocks['./core/turn/run-turn'];
const { TOOL_DENIED_FEEDBACK } = loadSource('core/permissions/feedback.ts');
const CHAT_TOOLS = ['builtin:web_fetch', 'builtin:task', 'builtin:read_agent', 'builtin:list_agents', 'builtin:write_agent', 'builtin:sql', 'builtin:skill', 'mcp:*', 'custom:*'];
const CHAT_EXCLUDED = ['builtin:lexical_code_search'];
const { ChatSessionManager } = loadSource('core/chat-session/session-manager.ts', mocks);
mocks['../../core/chat-session/session-manager'] = { ChatSessionManager };
const { CopilotChatView } = loadSource('ui/chat/chat-view.ts', mocks);
mocks['./ui/chat/chat-view'] = { CopilotChatView, VIEW_TYPE_COPILOT_CHAT: 'kinetic-chat' };
mocks['./chat-view'] = mocks['./ui/chat/chat-view'];
const Plugin = loadSource('main.ts', mocks).default;

function createPlugin() {
  const plugin = Object.create(Plugin.prototype);
  plugin.manifest = require('../manifest.json');
  useRecordingLogger(plugin);
  plugin.settingsStore = storeWith({ cliPathOverride: true, cliPath: '/test/copilot' });
  plugin.runtime = null;
  plugin.availableModels = [];
  const chat = new CopilotChatView({}, plugin.chatViewHost());
  chat.settings = { currentThreadId: null, threads: [], defaultChatModel: 'auto' };
  chat.modelSelect = {
    options: [],
    value: '',
    toggleClass() {}, setAttribute() {}, removeAttribute() {},
    empty() { this.options = []; },
    createEl(_tag, option) {
      const element = { value: option.value, text: option.text };
      this.options.push(element);
      return element;
    },
  };
  chat.destroyedSessions = [];
  chat.sessionManager = {
    dispose: () => {},
    closeSession: async (threadId) => { chat.destroyedSessions.push(threadId); },
    closeAll: async () => { chat.destroyedSessions.push("*"); },
    denyAllOpenPermissions: () => {},
  };
  chat.saveCount = 0;
  chat.conversations.save = async () => { chat.saveCount++; };
  plugin.app = { workspace: { getLeavesOfType: () => [{ view: chat }] } };
  return { plugin, chat };
}

/** A stubbed SDK client for the real adapters; `nextClient` is what `new CopilotClient()` returns. */
const sdkClient = (overrides = {}) => ({
  start: async () => {},
  stop: async () => {},
  forceStop: async () => {},
  listModels: async () => [{ id: 'auto', name: 'Auto' }],
  getStatus: async () => ({ version: '1.0.117', protocolVersion: 4 }),
  getAuthStatus: async () => ({ isAuthenticated: true, authType: 'user', login: 'octo' }),
  ...overrides,
});

/** Starts the plugin's runtime on the real launcher and SDK adapter, then waits for the catalog. */
async function startReal(plugin) {
  // The real launcher and SDK adapter; the login shell and the file checks are faked.
  plugin.runtime = plugin.createRuntime({ launcherOptions: fakeLauncherDeps({ files: ['/test/copilot'] }).options });
  await plugin.runtime.start();
  await settle();
}

// context-items task 3.1: the model's prompt limit reaches the catalog (vault-context, design.md Decision 6).
test('the catalog keeps a model\'s prompt limit and drops one that is not a positive number', async () => {
  const caps = (max_prompt_tokens) => ({ capabilities: { limits: { max_prompt_tokens } } });
  nextClient = sdkClient({
    listModels: async () => [
      { id: 'big', name: 'Big', ...caps(128000) },
      { id: 'none', name: 'None' },
      { id: 'zero', name: 'Zero', ...caps(0) },
      { id: 'nan', name: 'NaN', ...caps(NaN) },
      { id: 'text', name: 'Text', ...caps('128000') },
      { id: 'negative', name: 'Negative', ...caps(-1) },
      { id: 'no-limits', name: 'No limits', capabilities: {} },
      { id: 'off', name: 'Off', policy: { state: 'disabled' }, ...caps(1000) },
    ],
  });
  const { plugin } = createPlugin();
  await startReal(plugin);
  assert.deepEqual(plugin.availableModels, [
    { id: 'big', name: 'Big', maxPromptTokens: 128000 },
    { id: 'none', name: 'None' },
    { id: 'zero', name: 'Zero' },
    { id: 'nan', name: 'NaN' },
    { id: 'text', name: 'Text' },
    { id: 'negative', name: 'Negative' },
    { id: 'no-limits', name: 'No limits' },
  ]);
});

test('a failed startup catalog fetch can be retried and updates open chat', async () => {
  notices.length = 0;
  let attempts = 0;
  const { plugin, chat } = createPlugin();
  await readyRuntime(plugin, {
    listModels: async () => {
      if (++attempts === 1) throw new Error('network unavailable');
      return [
        { id: 'auto', name: 'Auto' },
        { id: 'disabled', name: 'Disabled', policy: { state: 'disabled' } },
      ];
    },
  });
  assert.deepEqual(plugin.availableModels, []);
  assert.ok(notices.some((message) => message.includes('network unavailable')));

  await plugin.fetchModels();
  assert.deepEqual(plugin.availableModels, [{ id: 'auto', name: 'Auto' }]);
  assert.deepEqual(chat.modelSelect.options, [{ value: 'auto', text: 'Auto' }]);
  assert.equal(chat.modelSelect.value, 'auto');
});

test('a response from an old connection cannot replace the current catalog', async () => {
  const { plugin, chat } = createPlugin();
  const resolvers = [];
  let first = true;
  await readyRuntime(plugin, {
    listModels: () => {
      if (first) { first = false; return [{ id: 'start', name: 'Start' }]; }
      return new Promise((resolve) => { resolvers.push(resolve); });
    },
  });
  const pending = plugin.fetchModels();
  const [resolveOld] = resolvers;
  await plugin.runtime.reconnect('test');
  plugin.availableModels = [{ id: 'new', name: 'New' }];
  chat.modelSelect.options = [];
  resolveOld([{ id: 'old', name: 'Old' }]);
  await assert.rejects(pending, /connection changed/);
  assert.deepEqual(plugin.availableModels, [{ id: 'new', name: 'New' }]);
  assert.deepEqual(chat.modelSelect.options, []);
});

test('an empty catalog is reported as an error and does not erase existing models', async () => {
  const { plugin } = createPlugin();
  let models = [{ id: 'existing', name: 'Existing' }];
  await readyRuntime(plugin, { listModels: async () => models });
  models = [];
  await assert.rejects(plugin.fetchModels(), /No available models/);
  assert.deepEqual(plugin.availableModels, [{ id: 'existing', name: 'Existing' }]);
});

test('a refreshed catalog without the thread model closes its session and saves the fallback', async () => {
  const { plugin, chat } = createPlugin();
  await readyRuntime(plugin, { listModels: async () => [{ id: 'auto', name: 'Auto' }] });
  chat.settings.threads = [{ id: 't1', model: 'gone', messages: [] }];
  chat.settings.currentThreadId = 't1';
  chat.run.setCurrentThread('t1');
  chat.destroyedSessions = [];
  chat.saveCount = 0;
  await plugin.fetchModels();
  assert.equal(chat.settings.threads[0].model, 'auto');
  assert.deepEqual(chat.destroyedSessions, ['t1']);
  assert.equal(chat.saveCount, 1);
});

test('a refreshed catalog that still has the thread model keeps its session', async () => {
  const { plugin, chat } = createPlugin();
  await readyRuntime(plugin, { listModels: async () => [{ id: 'auto', name: 'Auto' }] });
  chat.settings.threads = [{ id: 't1', model: 'auto', messages: [] }];
  chat.settings.currentThreadId = 't1';
  chat.run.setCurrentThread('t1');
  chat.destroyedSessions = [];
  chat.saveCount = 0;
  await plugin.fetchModels();
  assert.deepEqual(chat.destroyedSessions, []);
  assert.equal(chat.saveCount, 0);
});

test('reconnecting closes chat sessions before stopping the old client', async () => {
  const { plugin, chat } = createPlugin();
  const order = [];
  const world = await readyRuntime(plugin);
  chat.sessionManager.closeAll = async () => { order.push('sessions closed'); };
  world.created[0].stop = async () => { order.push('client stopped'); };
  await plugin.createSettingTab().context.reconnect();
  assert.deepEqual(order, ['sessions closed', 'client stopped']);
  assert.equal(plugin.runtime.state.status, 'ready');
  assert.equal(world.created.length, 2);
});

test('the CLI process starts in the plugin-owned working directory', async () => {
  createdDirectories.length = 0;
  mkdirError = null;
  nextClient = sdkClient();
  const { plugin } = createPlugin();
  await startReal(plugin);
  assert.equal(createdDirectories.length, 1);
  const { dir, options } = createdDirectories[0];
  assert.match(dir, /kinetic[\\/]workspace$/);
  assert.deepEqual(options, { recursive: true });
  assert.equal(lastClientOptions.runtime.workingDirectory, dir);
});

test('a working directory that cannot be created stops the start', async () => {
  notices.length = 0;
  mkdirError = new Error('EACCES: permission denied');
  lastClientOptions = undefined;
  nextClient = sdkClient({ start: async () => { throw new Error('must not start'); } });
  const { plugin } = createPlugin();
  try {
    await startReal(plugin);
  } finally {
    mkdirError = null;
  }
  assert.equal(plugin.runtime.state.status, 'failed');
  assert.equal(lastClientOptions, undefined);
  assert.ok(notices.some((message) =>
    message.includes('kinetic') && message.includes('EACCES') && !message.startsWith('Copilot failed to initialize')));
});

test('chat sessions get the chat tool filter, the hook and a handler, in the plugin-owned working directory', async () => {
  createdDirectories.length = 0;
  const createdWith = [];
  nextClient = sdkClient({
    createSession: async (config) => {
      createdWith.push(config);
      return { on: () => () => {} };
    },
  });
  const { plugin } = createPlugin();
  await startReal(plugin);
  const manager = new ChatSessionManager(() => plugin.runtime, { error() {}, warn() {}, info() {}, debug() {} });
  await manager.getOrCreateSession({ id: 't1', model: 'auto', messages: [] });
  assert.equal(createdWith.length, 1);
  assert.deepEqual(createdWith[0].tools, { availableTools: CHAT_TOOLS, excludedTools: CHAT_EXCLUDED });
  assert.equal(typeof createdWith[0].hooks.handlers.onPreToolUse, 'function');
  assert.equal(typeof createdWith[0].permissions.onRequest, 'function');
  assert.equal(createdWith[0].workingDirectory, createdDirectories[0].dir);
  assert.equal(createdWith[0].model, 'auto');
});

// editor-actions, "An action runs in its own session" and "An action that asks for a tool".
test('editor-action sessions are offered no tools and deny every request without a card, in the plugin-owned working directory', async () => {
  createdDirectories.length = 0;
  const createdWith = [];
  nextClient = sdkClient({
    createSession: async (config) => {
      createdWith.push(config);
      return { on: () => () => {}, sendAndWait: async () => undefined, disconnect: async () => {} };
    },
  });
  const { plugin } = createPlugin();
  await startReal(plugin);
  plugin.app.workspace.updateOptions = () => {};
  const editor = {
    getSelection: () => 'some text',
    getCursor: () => ({ line: 0, ch: 0 }),
    posToOffset: () => 0,
    replaceRange: () => { throw new Error('nothing should be inserted'); },
    cm: { plugin: () => undefined },
  };
  await plugin.executeAction(editor, { name: 'Generate code', icon: '', system: 'sys', prompt: 'p', replaceSelection: false });
  assert.equal(createdWith.length, 1);
  assert.deepEqual(createdWith[0].tools, { availableTools: [] });
  assert.equal(createdWith[0].hooks, undefined);
  assert.equal(createdWith[0].workingDirectory, createdDirectories[0].dir);
  assert.deepEqual(createdWith[0].systemMessage, { content: 'sys' });
  // A request that arrives anyway (fetch a page, run a command) is denied with the old feedback;
  // nothing reaches the editor (replaceRange throws if called).
  for (const name of ['url', 'shell']) {
    const f = require(`./fixtures/permission-requests/${name}.json`);
    assert.deepEqual(await createdWith[0].permissions.onRequest(f.request, f.invocation),
      { kind: 'reject', feedback: TOOL_DENIED_FEEDBACK }, name);
  }
});

// ── Baseline next to the replaced console calls (diagnostics-logging, task 1.2) ──
// "A missing CLI is reported and nothing starts" is covered in cli-discovery.test.cjs
// (the launcher) and below (the notice).

test('a missing CLI gives the not-found notice and starts nothing', async () => {
  notices.length = 0;
  const { plugin } = createPlugin();
  const world = attachRuntime(plugin);
  world.plans.push({ kind: 'missing', reason: 'GitHub Copilot CLI not found. Please install it using winget, npm, or your package manager.' });
  await plugin.runtime.start();
  await settle();
  assert.equal(world.created.length, 0);
  assert.ok(notices.includes('GitHub Copilot CLI not found. Please install it using winget, npm, or your package manager.'));
});

test('a failed CLI start shows the error and loads no catalog', async () => {
  notices.length = 0;
  let listed = 0;
  nextClient = sdkClient({
    start: async () => { throw new Error('spawn EACCES'); },
    listModels: async () => { listed++; return [{ id: 'auto', name: 'Auto' }]; },
  });
  const { plugin } = createPlugin();
  await startReal(plugin);
  assert.ok(notices.some((message) => message === 'Copilot failed to initialize: spawn EACCES'));
  assert.equal(listed, 0);
  assert.deepEqual(plugin.availableModels, []);
  assert.equal(plugin.runtime.state.status, 'failed');
});

test('a catalog that fails at start is reported with a hint to retry in the settings', async () => {
  notices.length = 0;
  const { plugin } = createPlugin();
  await readyRuntime(plugin, { listModels: async () => { throw new Error('offline'); } });
  assert.ok(notices.some((message) => message.includes('offline') && message.includes('Retry in plugin settings')));
  assert.equal(plugin.runtime.state.status, 'ready');
});

test('a started CLI with a loaded catalog says Copilot is initialized', async () => {
  notices.length = 0;
  const { plugin } = createPlugin();
  await readyRuntime(plugin);
  assert.ok(notices.includes('GitHub Copilot initialized successfully'));
  assert.deepEqual(plugin.availableModels, [{ id: 'auto', name: 'Auto' }]);
});

test('unloading the plugin stops the CLI', async () => {
  const { plugin } = createPlugin();
  const world = await readyRuntime(plugin);
  plugin.onunload();
  await settle();
  assert.ok(world.calls.includes('stop 1'));
  assert.equal(plugin.runtime, null);
});

test('unloading closes chat sessions before it stops the CLI', async () => {
  const { plugin, chat } = createPlugin();
  const order = [];
  const world = await readyRuntime(plugin);
  chat.sessionManager.closeAll = async () => { order.push('sessions closed'); };
  world.created[0].stop = async () => { order.push('cli stopped'); };
  plugin.onunload();
  await settle();
  assert.deepEqual(order, ['sessions closed', 'cli stopped']);
});

// ── runtime-connection "The CLI starts with the plugin's log level" (task 5.2) ──

test('the CLI starts with log level info by default', async () => {
  nextClient = sdkClient();
  const { plugin } = createPlugin();
  await startReal(plugin);
  assert.deepEqual(lastClientOptions.observability, { logLevel: 'info' });
});

test('"Log level" warn starts the CLI with warning', async () => {
  nextClient = sdkClient();
  const { plugin } = createPlugin();
  plugin.settingsStore.get('diagnostics').logLevel = 'warn';
  await startReal(plugin);
  assert.deepEqual(lastClientOptions.observability, { logLevel: 'warning' });
});

test('a level change alone keeps the running CLI; Reconnect starts the new one with the new level', async () => {
  let stops = 0;
  const first = sdkClient({ stop: async () => { stops++; } });
  nextClient = first;
  const { plugin } = createPlugin();
  plugin.app.vault = { getName: () => 'Vault', adapter: {} };
  plugin.startDiagnostics();
  await startReal(plugin);
  const optionsAtStart = lastClientOptions;

  await plugin.settingsStore.update('diagnostics', (d) => { d.logLevel = 'debug'; });
  await settle();
  assert.equal(plugin.logger.level, 'debug', 'the plugin uses the new level at once');
  assert.equal(lastClientOptions, optionsAtStart, 'no new client');
  assert.equal(stops, 0, 'the running CLI is not stopped');

  nextClient = sdkClient();
  await plugin.runtime.reconnect('test');
  assert.equal(stops, 1);
  assert.deepEqual(lastClientOptions.observability, { logLevel: 'debug' });
  await plugin.diagnostics.close();
});

// ── diagnostics-logging "Messages the plugin already reports are logged" (task 6.1) ──

test('log: a failed start is logged at error with the error as a detail, redacted', async () => {
  const token = 'ghp_' + 'T'.repeat(36);
  nextClient = sdkClient({ start: async () => { throw new Error(`spawn failed for ${token}`); } });
  const { plugin } = createPlugin();
  const entries = useRecordingLogger(plugin);
  await startReal(plugin);
  const entry = entries.find((e) => e.text.startsWith('Failed to initialize Copilot SDK client:'));
  assert.equal(entry.level, 'error');
  assert.equal(entry.source, 'runtime-connection');
  assert.match(entry.text, /^Failed to initialize Copilot SDK client: Error: spawn failed for \[REDACTED\]/);
  assert.ok(!entries.some((e) => e.text.includes(token)));
});

test('log: a catalog that fails at start is logged at error; a loaded one at info with the count', async () => {
  const { plugin } = createPlugin();
  const entries = useRecordingLogger(plugin);
  let fail = true;
  await readyRuntime(plugin, {
    listModels: async () => {
      if (fail) throw new Error('offline');
      return [{ id: 'auto', name: 'Auto' }, { id: 'x', name: 'X' }];
    },
  });
  assert.ok(entries.some((e) => e.level === 'error' && e.text.startsWith('Failed to fetch available models: Error: offline')));
  fail = false;
  await plugin.fetchModels();
  assert.ok(entries.some((e) => e.level === 'info' && e.source === 'runtime-connection' && e.text === 'Successfully fetched models: 2'));
});

// ── runtime-health-checks task 1.2: baseline "The plugin uses the Copilot CLI's own login and configuration" ──

test('the plugin uses the CLI\'s own login: no token option reaches the SDK, and no token is saved', async () => {
  nextClient = sdkClient();
  const { plugin } = createPlugin();
  await startReal(plugin);
  for (const key of ['gitHubToken', 'githubToken', 'token', 'authToken']) {
    assert.equal(lastClientOptions[key], undefined, `no ${key} option`);
  }
  assert.equal(lastClientOptions.useLoggedInUser, undefined, 'the SDK default (the CLI\'s login) is kept');
  const saved = JSON.stringify(['runtime', 'chatSession', 'actions', 'chat', 'diagnostics'].map((id) => plugin.settingsStore.get(id)));
  assert.ok(saved.length > 100, 'the settings were read');
  assert.ok(!/gh[opsu]_|github_pat_|token/i.test(saved), 'no token in the settings data');
});

// ── runtime-health-checks: notices and the catalog in the new states (task 5.2) ──

test('signed out at start: the copilot login notice, no catalog; Check again → ready loads it', async () => {
  notices.length = 0;
  const { plugin } = createPlugin();
  let listed = 0;
  const world = attachRuntime(plugin, { listModels: async () => { listed++; return [{ id: 'auto', name: 'Auto' }]; } });
  world.auth = { signedIn: false, kind: null };
  await plugin.runtime.start();
  await settle();
  assert.ok(notices.some((n) => n.startsWith("Copilot isn't signed in. Run copilot login in a terminal")), notices.join(' | '));
  assert.equal(listed, 0, 'no catalog while signed out');
  assert.deepEqual(plugin.availableModels, []);
  world.auth = { signedIn: true, kind: 'copilot-login', login: 'octo' };
  await plugin.runtime.checkSignIn();
  await settle();
  assert.equal(listed, 1, 'the catalog loads once ready');
  assert.equal(plugin.availableModels.length, 1);
});

test('update needed: a notice with the versions and the update hint, no catalog', async () => {
  notices.length = 0;
  const { plugin } = createPlugin();
  const world = attachRuntime(plugin);
  world.factory.minCliVersion = '1.0.117';
  world.status = { version: '1.0.100', protocolVersion: 4 };
  await plugin.runtime.start();
  await settle();
  assert.ok(notices.some((n) => n.startsWith("Copilot isn't running: the Copilot CLI 1.0.100 is too old (1.0.117 or newer is needed).")), notices.join(' | '));
});

test('a catalog load that finds the sign-in lost shows the signed-out notice, not "could not load models"', async () => {
  notices.length = 0;
  const { plugin } = createPlugin();
  const world = attachRuntime(plugin, { listModels: async () => { throw new Error('401 Unauthorized'); } });
  // Signed in at the start; signed out when the failing catalog load asks again.
  world.auth = (call) => (call === 1 ? { signedIn: true, kind: 'copilot-login', login: 'octo' } : { signedIn: false, kind: null });
  await plugin.runtime.start();
  await settle();
  assert.equal(plugin.runtime.state.status, 'signed-out');
  assert.ok(!notices.some((n) => n.includes('could not load models')), notices.join(' | '));
  assert.ok(notices.some((n) => n.startsWith("Copilot isn't signed in.")));
});
