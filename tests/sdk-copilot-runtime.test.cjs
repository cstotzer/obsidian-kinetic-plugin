// The CopilotRuntime port on the SDK (src/adapters/sdk/copilot-runtime.ts):
// the per-OS transport, an explicit path and environment, coding-agent mode,
// the working directory (ADR 0009), the tool filter, hook and permission
// broker per session kind (tool-permissions), the model mapping and the log lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const clients = [];
/** The fake SDK session's `rpc`: its tool list is CopilotClient.offered. */
const fakeRpc = () => ({
  tools: { getCurrentMetadata: async () => ({ tools: CopilotClient.offered }) },
  // The experimental agent requests (agent-picker): recorded in `CopilotClient.agentCalls`; `agentError` makes them reject.
  agent: {
    select: async (params) => { CopilotClient.agentCalls.push(['select', params.name]); if (CopilotClient.agentError) throw CopilotClient.agentError; return {}; },
    deselect: async () => { CopilotClient.agentCalls.push(['deselect']); if (CopilotClient.agentError) throw CopilotClient.agentError; },
  },
});
class CopilotClient {
  constructor(options) {
    this.options = options;
    this.calls = [];
    this.startError = null;
    clients.push(this);
  }
  async start() {
    this.calls.push('start');
    // Like the SDK: the spawned child is kept in the private field cliProcess.
    if (CopilotClient.nextChild) { this.cliProcess = CopilotClient.nextChild; CopilotClient.nextChild = null; }
    // A start that hangs after the spawn (the CLI never answers the protocol check).
    if (CopilotClient.holdStart) await CopilotClient.holdStart;
    if (CopilotClient.startError) throw CopilotClient.startError;
  }
  async stop() {
    this.calls.push('stop');
    // Like the SDK, stop() ends the child unless a test holds the exit back.
    const child = this.cliProcess;
    if (child && !child.holdExit) child.exitWith(0, null);
  }
  async forceStop() {
    this.calls.push('forceStop');
    const child = this.cliProcess;
    if (child && !child.holdExit) child.exitWith(null, 'SIGKILL');
  }
  async createSession(config) {
    this.calls.push('createSession');
    CopilotClient.lastConfig = config;
    if (CopilotClient.sessionError) throw CopilotClient.sessionError;
    return { config, rpc: fakeRpc() };
  }
  async resumeSession(id, config) {
    this.calls.push('resumeSession');
    if (CopilotClient.sessionError) throw CopilotClient.sessionError;
    CopilotClient.agentCalls.push(['resumed', id]);
    const session = { id, sessionId: id, config, rpc: fakeRpc(), disconnected: false, async disconnect() { session.disconnected = true; } };
    CopilotClient.lastResumed = session;
    return session;
  }
  async deleteSession(id) {
    this.calls.push(`deleteSession ${id}`);
    if (CopilotClient.deleteError) throw CopilotClient.deleteError;
  }
  async listModels() {
    return [
      { id: 'auto', name: 'Auto' },
      { id: 'gpt', name: 'GPT', policy: { state: 'enabled' } },
      { id: 'off', name: 'Off', policy: { state: 'disabled' } },
    ];
  }
}
CopilotClient.startError = null;
/** The agent requests a session received, and the resumes, in order (agent-picker 3.1). */
CopilotClient.agentCalls = [];
CopilotClient.agentError = null;
CopilotClient.lastResumed = null;
/** The tool list every fake session reports. */
CopilotClient.offered = [{ name: 'lexical_code_search' }, { name: 'itprobe-echo_text', mcpServerName: 'itprobe' }];
CopilotClient.lastConfig = null;
CopilotClient.nextChild = null;
CopilotClient.holdStart = null;
/** When set, createSession and resumeSession reject with it (github-mcp-asks, task 1.2). */
CopilotClient.sessionError = null;
/** When set, deleteSession rejects with it (conversation-delete). */
CopilotClient.deleteError = null;

const { EventEmitter } = require('node:events');
/** A spawned child as Node's ChildProcess shows it: pid, spawnfile, exitCode, signalCode and the exit event. */
function fakeChild(pid, spawnfile = '/bin/copilot') {
  const child = new EventEmitter();
  Object.assign(child, { pid, spawnfile, exitCode: null, signalCode: null, holdExit: false, stderr: new EventEmitter() });
  child.exitWith = (code, signal) => {
    child.exitCode = code;
    child.signalCode = signal;
    child.emit('exit', code, signal);
  };
  return child;
}

const mocks = {
  '@microsoft/copilot-sdk': {
    CopilotClient,
    RuntimeConnection: {
      forSpawnedStdio: (options) => ({ kind: 'spawned-stdio', ...options }),
      forSpawnedTcp: (options) => ({ kind: 'spawned-tcp', ...options }),
    },
  },
};
const { TOOL_DENIED_FEEDBACK, TOOL_NOT_AVAILABLE_FEEDBACK } = loadSource('core/permissions/feedback.ts');
const { SdkCopilotRuntime, SdkCopilotRuntimeFactory } = loadSource('adapters/sdk/copilot-runtime.ts', mocks);

const launch = { cliPath: '/bin/copilot', env: { PATH: '/bin' }, workingDirectory: '/state/kinetic/workspace', logLevel: 'debug' };

function runtimeOn(platform) {
  const { logger, entries } = recordingLogger();
  return { runtime: new SdkCopilotRuntime(logger.forSource('runtime-connection'), platform), entries };
}

test('macOS and Linux: stdio, with the explicit path, environment, working directory and log level', async () => {
  for (const platform of ['darwin', 'linux']) {
    clients.length = 0;
    const { runtime } = runtimeOn(platform);
    await runtime.start(launch);
    const { options } = clients[0];
    assert.equal(options.mode, 'coding-agent');
    assert.deepEqual(options.observability, { logLevel: 'debug' });
    assert.deepEqual(options.runtime, { kind: 'spawned-stdio', path: '/bin/copilot', env: { PATH: '/bin' }, workingDirectory: '/state/kinetic/workspace' });
    assert.equal(runtime.status, 'ready');
  }
});

test('Windows: TCP', async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('win32');
  await runtime.start(launch);
  assert.equal(clients[0].options.runtime.kind, 'spawned-tcp');
  assert.equal(clients[0].options.runtime.path, '/bin/copilot');
});

test('a failed start rejects with the error and the status is failed', async () => {
  clients.length = 0;
  CopilotClient.startError = new Error('spawn EACCES');
  try {
    const { runtime } = runtimeOn('darwin');
    await assert.rejects(runtime.start(launch), /spawn EACCES/);
    assert.equal(runtime.status, 'failed');
    await runtime.forceStop();
    assert.deepEqual(clients[0].calls, ['start', 'forceStop']);
  } finally {
    CopilotClient.startError = null;
  }
});

test('sessions stream and run in the plugin-owned working directory (create and resume)', async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  const created = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  const resumed = await runtime.resumeSession('s-1', { kind: 'action', model: 'gpt', systemMessage: 'sys2' });
  // Sessions come behind the CopilotSession port (chat-transcript); the SDK session is `sdk`.
  assert.equal(typeof created.readTodos, 'function');
  for (const [config, model, content] of [[created.sdk.config, 'auto', 'sys'], [resumed.sdk.config, 'gpt', 'sys2']]) {
    assert.equal(config.model, model);
    assert.equal(typeof config.permissions.onRequest, 'function');
    assert.equal(config.workingDirectory, '/state/kinetic/workspace');
    assert.deepEqual(config.events, { streaming: true, includeSubAgentStreamingEvents: false });
    assert.deepEqual(config.systemMessage, { content });
  }
  assert.equal(resumed.sdk.id, 's-1');
});

// vault-instructions-note task 3.1: SessionOptions.instructions → instructions.organizationText.
test('instructions: a chat session carries the text on create and resume, and nothing else under instructions; none without text, none for an action', async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  const chat = { kind: 'chat', model: 'auto', systemMessage: 'sys' };
  const created = await runtime.createSession({ ...chat, instructions: 'Be brief.' });
  const resumed = await runtime.resumeSession('s-1', { ...chat, instructions: 'Be brief.' });
  for (const session of [created, resumed]) {
    assert.deepEqual(session.sdk.config.instructions, { organizationText: 'Be brief.' });
    assert.deepEqual(session.sdk.config.systemMessage, { content: 'sys' }, 'never in the system message');
  }
  for (const options of [chat, { ...chat, instructions: '' }, { ...chat, kind: 'action', instructions: 'Be brief.' }]) {
    assert.equal('instructions' in (await runtime.createSession(options)).sdk.config, false, JSON.stringify(options));
    assert.equal('instructions' in (await runtime.resumeSession('s-2', options)).sdk.config, false, JSON.stringify(options));
  }
});

// ── Tool permissions (tool-permissions, task 3.2; design.md Decisions 2–6) ──

const CHAT_TOOLS = ['builtin:web_fetch', 'builtin:task', 'builtin:read_agent', 'builtin:list_agents', 'builtin:write_agent', 'builtin:sql', 'builtin:skill', 'mcp:*', 'custom:*'];
const CHAT_EXCLUDED = ['builtin:lexical_code_search'];
const permFixture = (name) => require(`./fixtures/permission-requests/${name}.json`);
const HUMAN = { source: 'human_response', responseCapability: 'interactive', surface: 'sdk', outcome: 'prompted_user' };

/** A started runtime with recorded `runtime-connection` and `tool-permissions` logs. */
async function permissionRuntime() {
  clients.length = 0;
  const { logger, entries } = recordingLogger();
  const runtime = new SdkCopilotRuntime(logger.forSource('runtime-connection'), 'darwin', {
    permissionLog: logger.forSource('tool-permissions'),
    now: () => 1000,
  });
  await runtime.start(launch);
  return { runtime, entries };
}

test('a chat config has the allowlist (without update_todo) and the hook; an action config has [] and no hook', async () => {
  const { runtime } = await permissionRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  const action = await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'sys' });
  assert.deepEqual(chat.sdk.config.tools, { availableTools: CHAT_TOOLS, excludedTools: CHAT_EXCLUDED });
  assert.ok(!chat.sdk.config.tools.availableTools.includes('builtin:update_todo'));
  assert.equal(typeof chat.sdk.config.hooks.handlers.onPreToolUse, 'function');
  assert.deepEqual(action.sdk.config.tools, { availableTools: [] });
  assert.equal(action.sdk.config.hooks, undefined);
  const resumed = await runtime.resumeSession('s-2', { kind: 'chat', model: 'auto', systemMessage: 'sys' });
  assert.deepEqual(resumed.sdk.config.tools, { availableTools: CHAT_TOOLS, excludedTools: CHAT_EXCLUDED });
});

test('a chat request reaches the broker: a card event opens, and its answer returns the mapped decision', async () => {
  const { runtime } = await permissionRuntime();
  const session = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  // The SDK session stub has no `on`; the broker's events still reach the port's listeners.
  session.sdk.on = () => () => {};
  const events = [];
  session.on((event) => events.push(event));
  const f = permFixture('url');
  const pending = session.sdk.config.permissions.onRequest(f.request, f.invocation);
  await Promise.resolve();
  assert.equal(events.length, 1);
  const [request] = events;
  assert.equal(request.type, 'permission-request');
  assert.equal(request.requestId, f.invocation.requestId);
  assert.equal(request.toolCallId, f.request.toolCallId);
  assert.deepEqual(request.card, { requestKind: 'url', toolName: 'web_fetch', mainArg: 'https://example.test', reason: '<intention>' });
  assert.deepEqual(request.sessionScope, { label: 'example.test' });
  session.answerPermission(f.invocation.requestId, { type: 'allow-session' });
  assert.deepEqual(await pending, { kind: 'attributed', result: { kind: 'approve-once' }, decisionContext: HUMAN });
  assert.equal(events[1].type, 'permission-resolved');
  assert.equal(events[1].outcome, 'allowed-session');
  assert.equal(events[1].scopeLabel, 'example.test');
  // The next fetch from the same host is allowed by the session approval, without a card and unattributed.
  const again = await session.sdk.config.permissions.onRequest(f.request, { ...f.invocation, requestId: 'r-2' });
  assert.deepEqual(again, { kind: 'approve-once' });
  // ... and shows as one line: a permission-covered event with the card data and the approval's label.
  assert.equal(events.length, 3);
  assert.equal(events[2].type, 'permission-covered');
  assert.equal(events[2].requestId, 'r-2');
  assert.equal(events[2].toolCallId, f.request.toolCallId);
  assert.deepEqual(events[2].card, request.card);
  assert.equal(events[2].scopeLabel, 'example.test');
  assert.equal(typeof events[2].at, 'number');
});

test('denyOpenPermissions rejects open requests through the port', async () => {
  const { runtime } = await permissionRuntime();
  const session = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  const f = permFixture('mcp');
  const pending = session.sdk.config.permissions.onRequest(f.request, f.invocation);
  session.denyOpenPermissions('cancelled');
  const result = await pending;
  assert.equal(result.kind, 'reject');
  assert.match(result.feedback, /stopped the turn/);
});

test('each session has its own broker: an approval in one session does not cover another', async () => {
  const { runtime } = await permissionRuntime();
  const first = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  const second = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  const f = permFixture('url');
  const pending = first.sdk.config.permissions.onRequest(f.request, f.invocation);
  first.answerPermission(f.invocation.requestId, { type: 'allow-session' });
  await pending;
  let settled = false;
  const other = second.sdk.config.permissions.onRequest(f.request, { ...f.invocation, requestId: 'r-9' }).then((r) => { settled = true; return r; });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(settled, false, 'the second session asks');
  second.denyOpenPermissions('closed');
  assert.equal((await other).kind, 'reject');
});

test('a replaced chat session loses its approvals: the new session\'s first matching request asks (task 4.2)', async () => {
  const { ChatSessionManager } = loadSource('core/chat-session/session-manager.ts');
  const { runtime } = await permissionRuntime();
  const { logger } = recordingLogger();
  const created = [];
  const chatRuntime = {
    beginActivity: () => () => {},
    createSession: async (options) => {
      const session = await runtime.createSession(options);
      session.sdk.disconnect = async () => { session.disconnected = true; };
      created.push(session);
      return session;
    },
  };
  const manager = new ChatSessionManager(() => chatRuntime, logger.forSource('chat-session'));
  const conversation = { id: 't1', model: 'auto', messages: [], created: 0, updated: 0 };
  const f = permFixture('url');
  const first = await manager.getOrCreateSession(conversation);
  const pending = first.sdk.config.permissions.onRequest(f.request, f.invocation);
  first.answerPermission(f.invocation.requestId, { type: 'allow-session' });
  await pending;
  const covered = await first.sdk.config.permissions.onRequest(f.request, { ...f.invocation, requestId: 'r-2' });
  assert.deepEqual(covered, { kind: 'approve-once' }, 'covered by the session approval');

  await manager.closeSession(conversation.id, 'left');
  assert.equal(first.disconnected, true);
  const second = await manager.getOrCreateSession(conversation);
  assert.notEqual(second, first);
  let settled = false;
  const asked = second.sdk.config.permissions.onRequest(f.request, { ...f.invocation, requestId: 'r-3' }).then((r) => { settled = true; return r; });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(settled, false, 'the new session asks');
  await manager.closeAll();
  assert.equal((await asked).kind, 'reject', 'closing the view denies it');
});

test('a resumed chat session starts with no approvals: after "Allow for this session" and a close, the resumed session asks again (conversation-resume, Decision 8)', async () => {
  const { ChatSessionManager } = loadSource('core/chat-session/session-manager.ts');
  const { runtime } = await permissionRuntime();
  const { logger } = recordingLogger();
  const opened = [];
  const keep = (session) => { session.sdk.disconnect = async () => { session.disconnected = true; }; opened.push(session); return session; };
  const chatRuntime = {
    beginActivity: () => () => {},
    createSession: async (options) => keep(await runtime.createSession(options)),
    resumeSession: async (id, options) => keep(await runtime.resumeSession(id, options)),
  };
  const manager = new ChatSessionManager(() => chatRuntime, logger.forSource('chat-session'));
  const conversation = { id: 't1', model: 'auto', messages: [], created: 0, updated: 0, sessionIds: ['s-1'] };
  const f = permFixture('url');
  const first = await manager.getOrCreateSession(conversation);
  const pending = first.sdk.config.permissions.onRequest(f.request, f.invocation);
  first.answerPermission(f.invocation.requestId, { type: 'allow-session' });
  await pending;

  await manager.closeSession(conversation.id);
  const resumed = await manager.getOrCreateSession(conversation);
  assert.notEqual(resumed, first);
  assert.equal(clients[0].calls.filter((c) => c === 'resumeSession').length, 2, 'both opened by resume');
  let settled = false;
  const asked = resumed.sdk.config.permissions.onRequest(f.request, { ...f.invocation, requestId: 'r-3' }).then((r) => { settled = true; return r; });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(settled, false, 'the resumed session asks');
  await manager.closeAll();
  assert.equal((await asked).kind, 'reject');
});

test('an action session denies every request with the old feedback, without a card', async () => {
  const { runtime } = await permissionRuntime();
  const session = await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'Summarize the selection.' });
  session.sdk.on = () => () => {};
  const events = [];
  session.on((event) => events.push(event));
  for (const name of ['url', 'mcp', 'shell', 'hook-task', 'custom-tool', 'write']) {
    const f = permFixture(name);
    assert.deepEqual(await session.sdk.config.permissions.onRequest(f.request, f.invocation),
      { kind: 'reject', feedback: TOOL_DENIED_FEEDBACK }, name);
  }
  // No card; each denial is reported as denied by policy (tool-block-outcomes).
  assert.deepEqual(events.filter((e) => e.type !== 'tool-ending'), []);
  assert.ok(events.every((e) => e.type !== 'tool-ending' || (e.ending === 'denied-policy' && e.reason === 'not allowed: editor action')));
});

test('a throwing broker returns a reject (fail closed)', async () => {
  const { runtime, entries } = await permissionRuntime();
  const session = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  // A request without a request id makes the mapping throw before the broker; the broker path itself
  // is covered in tests/sdk-permissions.test.cjs.
  const result = await session.sdk.config.permissions.onRequest({ kind: 'url', url: 'https://example.test' }, { sessionId: 's' });
  assert.deepEqual(result, { kind: 'reject', feedback: TOOL_NOT_AVAILABLE_FEEDBACK });
  assert.ok(entries.some((e) => e.level === 'error' && e.source === 'tool-permissions'));
});

test('log: the tool filter at debug per session, and the hook decisions at debug', async () => {
  const { runtime, entries } = await permissionRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'sys' });
  const debug = entries.filter((e) => e.level === 'debug' && e.source === 'tool-permissions').map((e) => e.text);
  assert.ok(debug.includes(`Tool filter (chat session): [${CHAT_TOOLS.join(', ')}]`));
  assert.ok(debug.includes('Tool filter (action session): []'));
  const hook = chat.sdk.config.hooks.handlers.onPreToolUse;
  assert.equal((await hook({ toolName: 'task', toolArgs: {} }, { sessionId: 's' })).permissionDecision, 'ask');
  assert.equal((await hook({ toolName: 'sql', toolArgs: {} }, { sessionId: 's' })).permissionDecision, 'allow');
  const after = entries.filter((e) => e.source === 'tool-permissions').map((e) => `${e.level} ${e.text}`);
  assert.ok(after.includes('debug Hook: task → ask'));
  assert.ok(after.includes('debug Hook: sql → allow'));
  assert.ok(after.includes('info Decision: hook sql → allowed by hook'));
});

// ── Unknown tools (block-unknown-cli-tools, task 3.3; ADR 0041) ──

const VAULT_TOOL = { name: 'vault_read_note', description: 'Reads a note.', parameters: {}, execute: async () => ({ ok: true, forModel: '' }) };
const ask = (hook, toolName) => hook({ toolName, toolArgs: {}, toolCallId: `call-${toolName}` }, { sessionId: 's' });

test('a created and a resumed chat session deny an unknown tool and let plugin and MCP tools through', async () => {
  const { runtime, entries } = await permissionRuntime();
  const options = { kind: 'chat', model: 'auto', systemMessage: 'sys', tools: [VAULT_TOOL] };
  for (const session of [await runtime.createSession(options), await runtime.resumeSession('s-8', options)]) {
    const hook = session.sdk.config.hooks.handlers.onPreToolUse;
    assert.deepEqual(await ask(hook, 'lexical_code_search'), { permissionDecision: 'deny', permissionDecisionReason: TOOL_NOT_AVAILABLE_FEEDBACK });
    assert.equal(await ask(hook, 'vault_read_note'), undefined);
    assert.equal(await ask(hook, 'itprobe-echo_text'), undefined);
  }
  // The warning is once per session.
  assert.equal(entries.filter((e) => e.level === 'warn' && e.source === 'tool-permissions' && e.text === 'Denied a tool the plugin does not know: lexical_code_search').length, 2);
});

test('a denied unknown tool reaches the session\'s listeners as a failed ending', async () => {
  const { runtime } = await permissionRuntime();
  const session = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  session.sdk.on = () => () => {};
  const events = [];
  session.on((event) => events.push(event));
  await ask(session.sdk.config.hooks.handlers.onPreToolUse, 'lexical_code_search');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'tool-ending');
  assert.equal(events[0].toolCallId, 'call-lexical_code_search');
  assert.equal(events[0].ending, 'failed');
  assert.equal(events[0].reason, 'not available in this plugin');
  assert.equal(events[0].reasonCode, 'unknown-tool');
});

test('the hook of a chat session whose create failed denies an MCP name and keeps the built-ins', async () => {
  const { runtime } = await permissionRuntime();
  CopilotClient.sessionError = new Error('create failed');
  try {
    await assert.rejects(runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' }), /create failed/);
  } finally {
    CopilotClient.sessionError = null;
  }
  const hook = CopilotClient.lastConfig.hooks.handlers.onPreToolUse;
  assert.equal((await ask(hook, 'itprobe-echo_text')).permissionDecision, 'deny');
  assert.equal(await ask(hook, 'web_fetch'), undefined);
});

// ── Managed ask rules (github-mcp-asks, task 1.2; design.md Decisions 2 and 4) ──

const CHAT_POLICY = { managedSettings: { permissions: { ask: ['Mcp(*)'] } } };
const RULE_ERROR_TEXT = 'Request session.create failed with message: session construction failed: GenericFailure, '
  + '[fetchManagedSettings] Unexpected response format: permissions.ask.0: Invalid managed MCP permission rule: expected Mcp(server[/tool])';

test('managed ask rules: a chat config carries the policy on create and on resume', async () => {
  const { runtime } = await permissionRuntime();
  const created = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  const resumed = await runtime.resumeSession('s-5', { kind: 'chat', model: 'auto', systemMessage: 'sys' });
  assert.deepEqual(created.sdk.config.policy, CHAT_POLICY);
  assert.deepEqual(resumed.sdk.config.policy, CHAT_POLICY);
});

test('managed ask rules: an action config has no policy key (create and resume)', async () => {
  const { runtime } = await permissionRuntime();
  const created = await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'sys' });
  const resumed = await runtime.resumeSession('s-6', { kind: 'action', model: 'auto', systemMessage: 'sys' });
  assert.ok(!('policy' in created.sdk.config));
  assert.ok(!('policy' in resumed.sdk.config));
});

test('log: each chat config writes the managed ask rules at debug; an action config writes none', async () => {
  const { runtime, entries } = await permissionRuntime();
  await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  await runtime.resumeSession('s-7', { kind: 'chat', model: 'auto', systemMessage: 'sys' });
  await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'sys' });
  const lines = entries.filter((e) => e.source === 'tool-permissions' && e.text.startsWith('Managed ask rules'));
  assert.deepEqual(lines.map((e) => `${e.level} ${e.text}`), [
    'debug Managed ask rules (chat session): [Mcp(*)]',
    'debug Managed ask rules (chat session): [Mcp(*)]',
  ]);
});

test('log: at info there is no managed ask rules line', async () => {
  clients.length = 0;
  const { logger, entries } = recordingLogger('info');
  const runtime = new SdkCopilotRuntime(logger.forSource('runtime-connection'), 'darwin', { permissionLog: logger.forSource('tool-permissions') });
  await runtime.start(launch);
  await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  assert.ok(!entries.some((e) => e.text.startsWith('Managed ask rules')));
});

for (const call of ['createSession', 'resumeSession']) {
  const open = (runtime) => (call === 'createSession'
    ? runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' })
    : runtime.resumeSession('s-8', { kind: 'chat', model: 'auto', systemMessage: 'sys' }));

  test(`${call}: a rejected managed rule rejects with the same error and logs one tool-permissions error naming the rules`, async () => {
    const { runtime, entries } = await permissionRuntime();
    const error = new Error(RULE_ERROR_TEXT);
    CopilotClient.sessionError = error;
    try {
      await assert.rejects(open(runtime), (thrown) => thrown === error);
    } finally {
      CopilotClient.sessionError = null;
    }
    const errors = entries.filter((e) => e.level === 'error' && e.source === 'tool-permissions');
    assert.equal(errors.length, 1);
    assert.ok(errors[0].text.includes('Mcp(*)'), errors[0].text);
    assert.ok(errors[0].text.includes('Invalid managed MCP permission rule'), errors[0].text);
  });

  test(`${call}: another error rejects unchanged without a tool-permissions error line`, async () => {
    const { runtime, entries } = await permissionRuntime();
    const error = new Error('connection closed');
    CopilotClient.sessionError = error;
    try {
      await assert.rejects(open(runtime), (thrown) => thrown === error);
    } finally {
      CopilotClient.sessionError = null;
    }
    assert.ok(!entries.some((e) => e.level === 'error' && e.source === 'tool-permissions'));
  });
}

test('models: policy-disabled ones are marked, the others are not', async () => {
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  assert.deepEqual(await runtime.listModels(), [
    { id: 'auto', name: 'Auto', disabledByPolicy: false },
    { id: 'gpt', name: 'GPT', disabledByPolicy: false },
    { id: 'off', name: 'Off', disabledByPolicy: true },
  ]);
});

test('stop and forceStop reach the client; sessions before a start are refused', async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('darwin');
  await assert.rejects(runtime.createSession({ model: 'auto', systemMessage: '' }), /not connected/);
  await runtime.start(launch);
  await runtime.stop();
  assert.equal(runtime.status, 'stopped');
  assert.deepEqual(clients[0].calls, ['start', 'stop']);
});

test('the factory creates a new runtime each time', () => {
  const { logger } = recordingLogger();
  const factory = new SdkCopilotRuntimeFactory(logger.forSource('runtime-connection'));
  assert.notEqual(factory.create(), factory.create());
});

test('log: transport and start progress at debug, the started client at info', async () => {
  const has = (entries, level, text) => entries.some((e) => e.level === level && e.source === 'runtime-connection' && e.text === text);
  const mac = runtimeOn('darwin');
  await mac.runtime.start(launch);
  assert.ok(has(mac.entries, 'debug', 'Unix/macOS detected - using stdio mode'));
  assert.ok(has(mac.entries, 'debug', 'Starting Copilot client...'));
  assert.ok(has(mac.entries, 'info', 'Copilot client started successfully'));
  const win = runtimeOn('win32');
  await win.runtime.start(launch);
  assert.ok(has(win.entries, 'debug', 'Windows detected - using TCP mode'));
});

// ── The CLI process lifecycle in the log (task 7.8) ───────────────────────────

function processRuntime({ platform = 'darwin', clock = { now: 1000 }, exitWaitMs, pidFile, vaultId } = {}) {
  const { logger, entries } = recordingLogger();
  const log = logger.forSource('runtime-connection');
  const options = { now: () => clock.now, ...(exitWaitMs !== undefined ? { exitWaitMs } : {}), ...(pidFile ? { pidFile } : {}), ...(vaultId ? { vaultId } : {}) };
  const runtimeFactory = new SdkCopilotRuntimeFactory(log, platform, options);
  const info = () => entries.filter((e) => e.level === 'info' && e.source === 'runtime-connection').map((e) => e.text);
  return { runtimeFactory, entries, info, clock, logger };
}

test('log: the spawned CLI at info with pid, transport and path, and the live count', async () => {
  const { runtimeFactory, info } = processRuntime();
  CopilotClient.nextChild = fakeChild(101);
  const runtime = runtimeFactory.create();
  await runtime.start(launch);
  assert.equal(runtime.processId, 101);
  assert.ok(info().includes('Copilot CLI started (pid 101, transport stdio, path /bin/copilot)'), info().join(' | '));
  assert.ok(info().includes('Live Copilot CLI processes: 1 (pids 101)'));
});

test('log: Windows uses TCP, and a cmd.exe shim says that copilot.exe is not covered by the pid', async () => {
  const { runtimeFactory, info } = processRuntime({ platform: 'win32' });
  CopilotClient.nextChild = fakeChild(202, 'C:\\Windows\\System32\\cmd.exe');
  const runtime = runtimeFactory.create();
  await runtime.start({ ...launch, cliPath: 'C:\\npm\\copilot.cmd' });
  const line = info().find((t) => t.startsWith('Copilot CLI started'));
  assert.equal(line, 'Copilot CLI started (pid 202, transport tcp, path C:\\npm\\copilot.cmd, via cmd.exe: the real copilot.exe is a child of this pid and is not covered by it)');
});

test('log: the exit event at info with code, signal and lifetime; the live count drops', async () => {
  const { runtimeFactory, info, clock } = processRuntime();
  CopilotClient.nextChild = fakeChild(101);
  const runtime = runtimeFactory.create();
  await runtime.start(launch);
  clock.now += 2500;
  await runtime.stop();
  assert.ok(info().includes('Copilot CLI pid 101 exited (code 0, signal null) after 2.5 s'), info().join(' | '));
  assert.equal(info().at(-1), 'Live Copilot CLI processes: 0');
});

test('the live count covers every runtime of one factory: two started, one exited → 1', async () => {
  const { runtimeFactory, info } = processRuntime();
  CopilotClient.nextChild = fakeChild(101);
  const first = runtimeFactory.create();
  await first.start(launch);
  CopilotClient.nextChild = fakeChild(102);
  const second = runtimeFactory.create();
  await second.start(launch);
  assert.ok(info().includes('Live Copilot CLI processes: 2 (pids 101, 102)'));
  await first.stop();
  assert.equal(info().at(-1), 'Live Copilot CLI processes: 1 (pids 102)');
});

test('stop resolves only after the child has exited', async () => {
  const { runtimeFactory } = processRuntime();
  const child = fakeChild(101);
  child.holdExit = true;
  CopilotClient.nextChild = child;
  const runtime = runtimeFactory.create();
  await runtime.start(launch);
  let stopped = false;
  const stopping = runtime.stop().then(() => { stopped = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, false, 'client.stop() returned, but the exit event has not come');
  child.exitWith(null, 'SIGTERM');
  await stopping;
  assert.equal(stopped, true);
});

test('stop rejects naming the pid when the child does not exit in time', async () => {
  const { runtimeFactory } = processRuntime({ exitWaitMs: 10 });
  const child = fakeChild(101);
  child.holdExit = true;
  CopilotClient.nextChild = child;
  const runtime = runtimeFactory.create();
  await runtime.start(launch);
  await assert.rejects(runtime.stop(), /Copilot CLI pid 101 did not exit within/);
});

test('a child that exits during a failed start is logged as started and exited', async () => {
  const { runtimeFactory, info } = processRuntime();
  const child = fakeChild(303);
  child.exitWith(1, null);
  CopilotClient.nextChild = child;
  CopilotClient.startError = new Error('CLI server exited with code 1');
  try {
    const runtime = runtimeFactory.create();
    await assert.rejects(runtime.start(launch));
    assert.ok(info().includes('Copilot CLI started (pid 303, transport stdio, path /bin/copilot)'));
    assert.ok(info().some((t) => t.startsWith('Copilot CLI pid 303 exited (code 1, signal null)')));
    assert.equal(info().at(-1), 'Live Copilot CLI processes: 0');
  } finally {
    CopilotClient.startError = null;
  }
});

test('log: without the SDK field cliProcess the pid is unknown, said at warn', async () => {
  const { runtimeFactory, entries } = processRuntime();
  const runtime = runtimeFactory.create();
  await runtime.start(launch);
  assert.equal(runtime.processId, null);
  assert.ok(entries.some((e) => e.level === 'warn' && e.text.startsWith('Copilot CLI process id unknown')));
  await runtime.stop();
});

// ── runtime-health-checks: getStatus, getAuthStatus, the protocol mismatch, the minimum version ──

test('getStatus and getAuthStatus reach the client; authType is mapped to a kind', async () => {
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  const client = clients.at(-1);
  client.getStatus = async () => ({ version: '1.0.117', protocolVersion: 4, hostDiagnostics: {} });
  assert.deepEqual(await runtime.getStatus(), { version: '1.0.117', protocolVersion: 4 });
  for (const [authType, kind] of [['env', 'environment-token'], ['token', 'environment-token'], ['user', 'copilot-login'], ['gh-cli', 'github-cli'], ['api-key', 'api-key'], [undefined, null]]) {
    client.getAuthStatus = async () => ({ isAuthenticated: true, authType, login: 'octo', host: 'https://github.com', statusMessage: 'octo (via gh)' });
    assert.deepEqual(await runtime.getAuthStatus(), { signedIn: true, kind, login: 'octo', host: 'https://github.com', message: 'octo (via gh)' }, String(authType));
  }
  client.getAuthStatus = async () => ({ isAuthenticated: false });
  assert.deepEqual(await runtime.getAuthStatus(), { signedIn: false, kind: null });
});

test('getStatus and getAuthStatus are refused before a start (the SDK would start a client itself)', async () => {
  const { runtime } = runtimeOn('darwin');
  await assert.rejects(runtime.getStatus(), /not connected/);
  await assert.rejects(runtime.getAuthStatus(), /not connected/);
});

const { classifyStartError } = loadSource('adapters/sdk/copilot-runtime.ts', mocks);
const { isCliProtocolMismatch } = loadSource('core/ports/copilot-runtime.ts');

test('classifyStartError: the SDK\'s two mismatch texts, both directions; anything else is other', () => {
  const tooOld = new Error('SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 3. Please update your SDK or server to ensure compatibility.');
  const tooNew = new Error('SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 9. Please update your SDK or server to ensure compatibility.');
  const none = new Error('SDK protocol version mismatch: SDK supports versions 4-4, but server does not report a protocol version. Please update your server to ensure compatibility.');
  assert.deepEqual(classifyStartError(tooOld), { kind: 'protocol-mismatch', direction: 'cli-too-old', serverProtocol: 3 });
  assert.deepEqual(classifyStartError(tooNew), { kind: 'protocol-mismatch', direction: 'plugin-too-old', serverProtocol: 9 });
  assert.deepEqual(classifyStartError(none), { kind: 'protocol-mismatch', direction: 'cli-too-old', serverProtocol: null });
  assert.deepEqual(classifyStartError(new Error('spawn EACCES')), { kind: 'other' });
  assert.deepEqual(classifyStartError('not an error'), { kind: 'other' });
});

test('a start that fails with a protocol mismatch rejects with CliProtocolMismatch; other errors pass unchanged', async () => {
  CopilotClient.startError = new Error('SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 3. Please update your SDK or server to ensure compatibility.');
  try {
    const { runtime } = runtimeOn('darwin');
    await assert.rejects(runtime.start(launch), (error) => {
      assert.ok(isCliProtocolMismatch(error));
      assert.equal(error.direction, 'cli-too-old');
      assert.equal(error.serverProtocol, 3);
      return true;
    });
  } finally {
    CopilotClient.startError = null;
  }
});

test('the factory names the minimum CLI version from the build-time constant', () => {
  const { logger } = recordingLogger();
  globalThis.__COPILOT_SDK_CLI_VERSION__ = '1.0.117';
  try {
    const fresh = loadSource('adapters/sdk/copilot-runtime.ts', mocks);
    assert.equal(new fresh.SdkCopilotRuntimeFactory(logger.forSource('runtime-connection')).minCliVersion, '1.0.117');
  } finally {
    delete globalThis.__COPILOT_SDK_CLI_VERSION__;
  }
  const without = loadSource('adapters/sdk/copilot-runtime.ts', mocks);
  assert.equal(new without.SdkCopilotRuntimeFactory(logger.forSource('runtime-connection')).minCliVersion, null);
});

// ── runtime-health-checks: the pid of a start that hangs (verify warning 2) ──

test('processId: known while start() hangs, as soon as the SDK has spawned the child', async () => {
  const { runtimeFactory } = processRuntime();
  CopilotClient.nextChild = fakeChild(303);
  let release;
  CopilotClient.holdStart = new Promise((resolve) => { release = resolve; });
  const runtime = runtimeFactory.create();
  const starting = runtime.start(launch);
  await new Promise((resolve) => setImmediate(resolve));
  try {
    assert.equal(runtime.processId, 303, 'read from the SDK field cliProcess before start() returns');
  } finally {
    CopilotClient.holdStart = null;
    release();
    await starting;
  }
  assert.equal(runtime.processId, 303);
});

test('a start that hangs with the real adapter: the 30 s warn names the pid of the SDK child, and forceStop ends it', async () => {
  const { RuntimeManager } = loadSource('core/runtime/manager.ts');
  const { fakeTimers } = require('./helpers/fake-timers.cjs');
  const { storeWith } = require('./helpers/settings-store.cjs');
  const { fakeRuntimeWorld } = require('./helpers/fake-runtime.cjs');
  const { logger, entries } = recordingLogger();
  const log = logger.forSource('runtime-connection');
  const timers = fakeTimers();
  const manager = new RuntimeManager({
    launcher: fakeRuntimeWorld().launcher,
    factory: new SdkCopilotRuntimeFactory(log, 'darwin', { now: () => 0 }),
    store: storeWith({ cliPathOverride: false, cliPath: '' }),
    log,
    timers,
    now: () => 0,
  });
  const child = fakeChild(4343);
  CopilotClient.nextChild = child;
  let release;
  CopilotClient.holdStart = new Promise((resolve) => { release = resolve; });
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
  try {
    const starting = manager.start();
    await flush();
    timers.advance(30_000);
    const state = await starting;
    assert.deepEqual([state.status, state.reason], ['failed', 'Copilot did not start within 30 s']);
    const warns = entries.filter((e) => e.level === 'warn' && e.source === 'runtime-connection').map((e) => e.text);
    assert.ok(warns.includes('Copilot did not start within 30 s; ended the CLI (pid 4343)'), warns.join(' | '));
    assert.ok(clients.at(-1).calls.includes('forceStop'));
    assert.equal(child.signalCode, 'SIGKILL', 'the hung child was ended');
  } finally {
    CopilotClient.holdStart = null;
    release();
    await flush();
  }
});

// ── runtime-crash-recovery: onExit, CLI stderr, the PID record (task 3.1) ────

/** A PidFile that records its calls. */
function fakePidFile() {
  const calls = [];
  return {
    calls,
    async read() { return []; },
    async add(record) { calls.push(['add', record]); },
    async remove(pid) { calls.push(['remove', pid]); },
  };
}

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

test('onExit: an exit after stop() or forceStop() does not fire', async () => {
  for (const how of ['stop', 'forceStop']) {
    const { runtimeFactory } = processRuntime();
    CopilotClient.nextChild = fakeChild(501);
    const runtime = runtimeFactory.create();
    const exits = [];
    runtime.onExit((exit) => exits.push(exit));
    await runtime.start(launch);
    await runtime[how]();
    await settle();
    assert.deepEqual(exits, [], how);
  }
});

test('onExit: an exit without stop fires once, with code, signal and the stderr ring', async () => {
  const { runtimeFactory } = processRuntime();
  const child = fakeChild(502);
  CopilotClient.nextChild = child;
  const runtime = runtimeFactory.create();
  const exits = [];
  runtime.onExit((exit) => exits.push(exit));
  await runtime.start(launch);
  child.stderr.emit('data', Buffer.from('panic: boom\n'));
  child.exitWith(null, 'SIGKILL');
  child.emit('exit', null, 'SIGKILL');
  await settle();
  assert.deepEqual(exits, [{ code: null, signal: 'SIGKILL', lastStderr: ['panic: boom'] }]);
});

test('onExit: the unsubscribe function removes the listener', async () => {
  const { runtimeFactory } = processRuntime();
  const child = fakeChild(503);
  CopilotClient.nextChild = child;
  const runtime = runtimeFactory.create();
  const exits = [];
  const off = runtime.onExit((exit) => exits.push(exit));
  await runtime.start(launch);
  off();
  child.exitWith(1, null);
  await settle();
  assert.deepEqual(exits, []);
});

test('stderr: lines split across chunks, \r trimmed, each at debug as "CLI stderr: …"; a partial last line is kept at the exit', async () => {
  const { runtimeFactory, entries } = processRuntime();
  const child = fakeChild(504);
  CopilotClient.nextChild = child;
  const runtime = runtimeFactory.create();
  const exits = [];
  runtime.onExit((exit) => exits.push(exit));
  await runtime.start(launch);
  child.stderr.emit('data', Buffer.from('first li'));
  child.stderr.emit('data', 'ne\r\nsecond line\nthird'); // a string chunk, as with setEncoding
  child.exitWith(2, null);
  await settle();
  const debug = entries.filter((e) => e.level === 'debug' && e.text.startsWith('CLI stderr: ')).map((e) => e.text);
  assert.deepEqual(debug, ['CLI stderr: first line', 'CLI stderr: second line', 'CLI stderr: third']);
  assert.deepEqual(exits[0].lastStderr, ['first line', 'second line', 'third']);
});

test('stderr: a line is cut at 2 KB; the ring keeps the last 50 lines', async () => {
  const { runtimeFactory, entries } = processRuntime();
  const child = fakeChild(505);
  CopilotClient.nextChild = child;
  const runtime = runtimeFactory.create();
  const exits = [];
  runtime.onExit((exit) => exits.push(exit));
  await runtime.start(launch);
  child.stderr.emit('data', 'x'.repeat(3000) + '\n');
  for (let i = 1; i <= 60; i++) child.stderr.emit('data', `line ${i}\n`);
  child.exitWith(1, null);
  await settle();
  const long = entries.find((e) => e.level === 'debug' && e.text.startsWith('CLI stderr: xxx'));
  assert.equal(long.text, 'CLI stderr: ' + 'x'.repeat(2048) + ' …(cut)');
  assert.equal(exits[0].lastStderr.length, 50);
  assert.equal(exits[0].lastStderr[0], 'line 11');
  assert.equal(exits[0].lastStderr[49], 'line 60');
});

test('stderr: a line holding a registered secret is masked in the log', async () => {
  const { runtimeFactory, entries, logger } = processRuntime();
  logger.addSecret('ghp_s3cr3tvalue');
  const child = fakeChild(506);
  CopilotClient.nextChild = child;
  const runtime = runtimeFactory.create();
  await runtime.start(launch);
  child.stderr.emit('data', 'auth failed for token ghp_s3cr3tvalue\n');
  const line = entries.find((e) => e.level === 'debug' && e.text.startsWith('CLI stderr: auth failed'));
  assert.ok(line, 'logged');
  assert.ok(!line.text.includes('ghp_s3cr3tvalue'), line.text);
  await runtime.stop();
});

test('PID record: added at the spawn with pid, start time, image, CLI path and vault; removed at a clean exit and at a crash', async () => {
  const pidFile = fakePidFile();
  const clock = { now: Date.parse('2026-11-30T21:00:00.000Z') };
  const { runtimeFactory } = processRuntime({ pidFile, vaultId: 'bef1e6', clock });
  CopilotClient.nextChild = fakeChild(601, '/opt/homebrew/lib/node_modules/@github/copilot/node_modules/@github/copilot-darwin-arm64/copilot');
  const clean = runtimeFactory.create();
  await clean.start(launch);
  await settle();
  assert.deepEqual(pidFile.calls[0], ['add', { pid: 601, startedAt: '2026-11-30T21:00:00.000Z', image: 'copilot', cliPath: '/bin/copilot', vaultId: 'bef1e6' }]);
  await clean.stop();
  await settle();
  assert.deepEqual(pidFile.calls[1], ['remove', 601]);

  const child = fakeChild(602, 'C:\\Windows\\System32\\cmd.exe');
  CopilotClient.nextChild = child;
  const crashing = runtimeFactory.create();
  await crashing.start({ ...launch, cliPath: 'C:\\npm\\copilot.cmd' });
  await settle();
  assert.equal(pidFile.calls[2][1].image, 'cmd.exe');
  child.exitWith(null, 'SIGKILL');
  await settle();
  assert.deepEqual(pidFile.calls[3], ['remove', 602]);
});

test('PID record: a start that hangs after the spawn is recorded before start() returns', async () => {
  const pidFile = fakePidFile();
  const { runtimeFactory } = processRuntime({ pidFile, vaultId: 'v' });
  CopilotClient.nextChild = fakeChild(603);
  let release;
  CopilotClient.holdStart = new Promise((resolve) => { release = resolve; });
  const runtime = runtimeFactory.create();
  const starting = runtime.start(launch);
  try {
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.deepEqual(pidFile.calls.map((c) => c[0]), ['add'], 'recorded while start() still runs');
  } finally {
    CopilotClient.holdStart = null;
    release();
    await starting;
  }
  assert.equal(pidFile.calls.filter((c) => c[0] === 'add').length, 1, 'recorded once');
});

// ── Plugin tools (vault-read-tools, task 2.3; ADR 0022) ──────────────────────

test('plugin tools: a chat session gets them as tools.definitions; an action session gets none', async () => {
  const { runtime } = await permissionRuntime();
  const readTool = { name: 'vault_read_note', description: 'd', parameters: { type: 'object' }, access: 'read', handler: async () => ({ ok: true, text: 'x' }) };
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', tools: [readTool] });
  const defs = chat.sdk.config.tools.definitions;
  assert.deepEqual(defs.map((d) => [d.name, d.skipPermission, d.defer, d.idempotent]), [['vault_read_note', true, 'never', true]]);
  assert.deepEqual(chat.sdk.config.tools.availableTools, CHAT_TOOLS, 'the filter is unchanged');
  assert.deepEqual(chat.sdk.config.tools.excludedTools, CHAT_EXCLUDED);
  assert.deepEqual(await defs[0].handler({}, { toolCallId: 'c' }), { resultType: 'success', textResultForLlm: 'x', skipLargeOutputProcessing: true });
  const action = await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'sys', tools: [readTool] });
  assert.deepEqual(action.sdk.config.tools, { availableTools: [] });
  const empty = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', tools: [] });
  assert.equal(empty.sdk.config.tools.definitions, undefined);
});

test('plugin tools: the handler guard logs through the pluginToolLog', async () => {
  clients.length = 0;
  const { logger, entries } = recordingLogger();
  const runtime = new SdkCopilotRuntime(logger.forSource('runtime-connection'), 'darwin', { pluginToolLog: logger.forSource('vault-tools') });
  await runtime.start(launch);
  const throwing = { name: 'vault_read_note', description: 'd', parameters: { type: 'object' }, access: 'read', handler: async () => { throw new Error('x'); } };
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', tools: [throwing] });
  const result = await chat.sdk.config.tools.definitions[0].handler({}, { toolCallId: 'c' });
  assert.equal(result.resultType, 'failure');
  assert.deepEqual(entries.filter((e) => e.level === 'error').map((e) => e.source), ['vault-tools']);
});

// ── Sub-agents (notes-explorer-agent, task 1.2; ADR 0024) ────────────────────

const probeAgent = () => ({
  name: 'notes-explorer',
  displayName: 'Notes Explorer',
  description: 'Finds notes.',
  prompt: 'Read notes.',
  tools: ['vault_read_note', 'vault_list_folder', 'vault_search_notes'],
});

test('sub-agents: a chat session maps agents to definitions (infer, no model, a copy of tools) and hidden built-ins to excludedBuiltinAgents', async () => {
  const { runtime } = await permissionRuntime();
  const agent = probeAgent();
  const hidden = ['explore'];
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [agent], hiddenBuiltinAgents: hidden });
  const agents = chat.sdk.config.agents;
  assert.deepEqual(agents, {
    definitions: [{
      name: 'notes-explorer',
      displayName: 'Notes Explorer',
      description: 'Finds notes.',
      prompt: 'Read notes.',
      tools: ['vault_read_note', 'vault_list_folder', 'vault_search_notes'],
      infer: true,
    }],
    excludedBuiltinAgents: ['explore'],
  });
  assert.ok(!('model' in agents.definitions[0]), 'the agent inherits the chat model');
  assert.notStrictEqual(agents.definitions[0].tools, agent.tools, 'tools is a copy');
  assert.notStrictEqual(agents.excludedBuiltinAgents, hidden, 'excludedBuiltinAgents is a copy');
});

test('sub-agents: a definition never gets tools null or a modelPolicy, also with an empty tool list (vault-agents 1.1)', async () => {
  const { runtime } = await permissionRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [{ ...probeAgent(), tools: [] }, probeAgent()], hiddenBuiltinAgents: [] });
  for (const definition of chat.sdk.config.agents.definitions) {
    assert.ok(Array.isArray(definition.tools), 'tools is a list');
    assert.ok(!('modelPolicy' in definition));
  }
  assert.deepEqual(chat.sdk.config.agents.definitions[0].tools, []);
});

test('sub-agents: model and infer false are mapped when the definition has them; a definition without them leaves model out and infers (vault-agents 4.1)', async () => {
  const { runtime } = await permissionRuntime();
  const note = { name: 'researcher', displayName: 'Researcher', description: 'Finds notes.', prompt: 'Research.', tools: ['vault_read_note'], model: 'gpt-5', infer: false };
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [note, probeAgent()], hiddenBuiltinAgents: [] });
  const [withModel, plain] = chat.sdk.config.agents.definitions;
  assert.deepEqual(withModel, { name: 'researcher', displayName: 'Researcher', description: 'Finds notes.', prompt: 'Research.', tools: ['vault_read_note'], model: 'gpt-5', infer: false });
  assert.ok(!('modelPolicy' in withModel));
  assert.notStrictEqual(withModel.tools, note.tools, 'tools is a copy');
  assert.ok(!('model' in plain), 'the Notes Explorer inherits the chat model');
  assert.equal(plain.infer, true);
});

test('sub-agents: infer true is kept, and an empty description is left out of the definition (vault-agents 4.1)', async () => {
  const { runtime } = await permissionRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [{ ...probeAgent(), name: 'quiet', description: '', infer: true }], hiddenBuiltinAgents: [] });
  const [definition] = chat.sdk.config.agents.definitions;
  assert.ok(!('description' in definition));
  assert.equal(definition.infer, true);
});

test('sub-agents: resumeSession maps model and infer the same way (vault-agents 4.1)', async () => {
  const { runtime } = await permissionRuntime();
  const note = { ...probeAgent(), name: 'researcher', model: 'gpt-5', infer: false };
  const resumed = await runtime.resumeSession('s-5', { kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [note, probeAgent()], hiddenBuiltinAgents: [] });
  assert.deepEqual(resumed.sdk.config.agents.definitions.map((d) => [d.name, d.model, d.infer]), [['researcher', 'gpt-5', false], ['notes-explorer', undefined, true]]);
});

test('sub-agents: a chat session with only hidden built-ins gets excludedBuiltinAgents and no definitions', async () => {
  const { runtime } = await permissionRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [], hiddenBuiltinAgents: ['explore'] });
  assert.deepEqual(chat.sdk.config.agents, { excludedBuiltinAgents: ['explore'] });
});

test('sub-agents: a chat session with neither has no agents key', async () => {
  const { runtime } = await permissionRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  assert.ok(!('agents' in chat.sdk.config));
  const empty = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [], hiddenBuiltinAgents: [] });
  assert.ok(!('agents' in empty.sdk.config));
});

test('sub-agents: an action session with both has no agents key', async () => {
  const { runtime } = await permissionRuntime();
  const action = await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'sys', agents: [probeAgent()], hiddenBuiltinAgents: ['explore'] });
  assert.ok(!('agents' in action.sdk.config));
});

test('sub-agents: resumeSession maps them the same way', async () => {
  const { runtime } = await permissionRuntime();
  const resumed = await runtime.resumeSession('s-3', { kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [probeAgent()], hiddenBuiltinAgents: ['explore'] });
  assert.deepEqual(resumed.sdk.config.agents.definitions.map((d) => [d.name, d.infer]), [['notes-explorer', true]]);
  assert.deepEqual(resumed.sdk.config.agents.excludedBuiltinAgents, ['explore']);
  const action = await runtime.resumeSession('s-4', { kind: 'action', model: 'auto', systemMessage: 'sys', agents: [probeAgent()], hiddenBuiltinAgents: ['explore'] });
  assert.ok(!('agents' in action.sdk.config));
});

test('sub-agents: no session config carries agents.selected without a selected agent (agent-picker 1.1)', async () => {
  const { runtime } = await permissionRuntime();
  const options = { kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [probeAgent()], hiddenBuiltinAgents: ['explore'] };
  for (const session of [await runtime.createSession(options), await runtime.resumeSession('s-9', options)]) {
    assert.ok(!('selected' in session.sdk.config.agents), 'no selected key');
  }
});

// ── The selected agent (agent-picker 3.1; design.md Q1, Q6) ──────────────────────
const noteAgent = (name, extra = {}) => ({ name, displayName: name, description: 'd', prompt: 'p', tools: ['vault_read_note'], ...extra });
const agentOptions = (extra = {}) => ({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents: [probeAgent(), noteAgent('researcher'), noteAgent('reviewer', { model: 'gpt-5' })], hiddenBuiltinAgents: ['explore'], ...extra });

test('selected agent: a create with a note agent sends agents.selected; "Chat" sends none (agent-picker 3.1)', async () => {
  const { runtime } = await permissionRuntime();
  const picked = await runtime.createSession(agentOptions({ selectedAgent: 'researcher' }));
  assert.equal(picked.sdk.config.agents.selected, 'researcher');
  assert.deepEqual(picked.sdk.config.agents.definitions.map((d) => d.name), ['notes-explorer', 'researcher', 'reviewer'], 'the definitions are passed as given');
  const plain = await runtime.createSession(agentOptions());
  assert.ok(!('selected' in plain.sdk.config.agents));
  const action = await runtime.createSession({ ...agentOptions({ selectedAgent: 'researcher' }), kind: 'action' });
  assert.ok(!('agents' in action.sdk.config));
});

test('selected agent: a selection that is not among the definitions sends no selected (agent-picker 3.1)', async () => {
  const { runtime } = await permissionRuntime();
  const session = await runtime.createSession(agentOptions({ selectedAgent: 'gone' }));
  assert.ok(!('selected' in session.sdk.config.agents));
});

test('selected agent: a resume with a note agent selects it after the resume, every time (agent-picker 3.1)', async () => {
  const { runtime } = await permissionRuntime();
  CopilotClient.agentCalls = [];
  const resumed = await runtime.resumeSession('s-1', agentOptions({ selectedAgent: 'researcher' }));
  assert.equal(resumed.sdk.config.agents.selected, 'researcher', 'also passed, for a CLI that honours it');
  assert.deepEqual(CopilotClient.agentCalls, [['resumed', 's-1'], ['select', 'researcher']], 'select after the resume');
  await runtime.resumeSession('s-1', agentOptions({ selectedAgent: 'reviewer' }));
  assert.deepEqual(CopilotClient.agentCalls.slice(-2), [['resumed', 's-1'], ['select', 'reviewer']]);
});

test('selected agent: a "Chat" resume makes no agent request; with deselectAgent it deselects after the resume (agent-picker 3.1)', async () => {
  const { runtime } = await permissionRuntime();
  CopilotClient.agentCalls = [];
  await runtime.resumeSession('s-1', agentOptions());
  assert.deepEqual(CopilotClient.agentCalls, [['resumed', 's-1']], 'no rpc.agent call');
  CopilotClient.agentCalls = [];
  await runtime.resumeSession('s-1', agentOptions({ deselectAgent: true }));
  assert.deepEqual(CopilotClient.agentCalls, [['resumed', 's-1'], ['deselect']]);
  CopilotClient.agentCalls = [];
  await runtime.resumeSession('s-2', { ...agentOptions({ deselectAgent: true }), kind: 'action' });
  assert.deepEqual(CopilotClient.agentCalls, [['resumed', 's-2']], 'an action session never calls it');
  await runtime.createSession(agentOptions({ deselectAgent: true }));
  assert.ok(!CopilotClient.agentCalls.some(([name]) => name === 'deselect'), 'a create never deselects');
});

test('selected agent: an agent\'s model reaches the SDK config unchanged (agent-picker 3.1)', async () => {
  const { runtime } = await permissionRuntime();
  const session = await runtime.createSession(agentOptions({ selectedAgent: 'reviewer' }));
  assert.deepEqual(session.sdk.config.agents.definitions.map((d) => [d.name, d.model]), [['notes-explorer', undefined], ['researcher', undefined], ['reviewer', 'gpt-5']]);
});

test('selected agent: a rejected select disconnects the session, rejects with the error and logs one error line under the session log (agent-picker 3.1)', async () => {
  clients.length = 0;
  const { logger, entries } = recordingLogger();
  const runtime = new SdkCopilotRuntime(logger.forSource('runtime-connection'), 'darwin', { permissionLog: logger.forSource('tool-permissions'), sessionLog: logger.forSource('chat-session'), now: () => 1000 });
  await runtime.start(launch);
  CopilotClient.agentError = new Error('no such agent: SECRET PROMPT');
  try {
    await assert.rejects(runtime.resumeSession('s-3', agentOptions({ selectedAgent: 'researcher' })), /no such agent/);
    assert.equal(CopilotClient.lastResumed.disconnected, true);
    CopilotClient.lastResumed = null;
    await assert.rejects(runtime.resumeSession('s-4', agentOptions({ deselectAgent: true })), /no such agent/);
    assert.equal(CopilotClient.lastResumed.disconnected, true);
  } finally {
    CopilotClient.agentError = null;
  }
  const lines = entries.filter((e) => e.text.startsWith('Selected agent could not be set'));
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.equal(line.level, 'error');
    assert.equal(line.source, 'chat-session');
  }
  assert.match(lines[0].text, /s-3/);
  assert.match(lines[0].text, /researcher/);
  assert.match(lines[1].text, /chat/);
});

test('deleteSession (conversation-delete, Decision 3): deleted; the CLI\'s "Session not found" is gone; other errors reject', async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  try {
    assert.equal(await runtime.deleteSession('s-1'), 'deleted');
    assert.ok(clients[0].calls.includes('deleteSession s-1'));
    CopilotClient.deleteError = new Error('Request session.delete failed with message: Session not found: s-2');
    assert.equal(await runtime.deleteSession('s-2'), 'gone');
    // CLI 1.0.117's actual answer (tests-integration/session-delete.test.cjs).
    CopilotClient.deleteError = new Error('Request session.delete failed with message: Session file not found for s-4');
    assert.equal(await runtime.deleteSession('s-4'), 'gone');
    CopilotClient.deleteError = new Error('connection closed');
    await assert.rejects(runtime.deleteSession('s-3'), /connection closed/);
  } finally {
    CopilotClient.deleteError = null;
  }
});

// ── The link reminder hook (note-link-guidance, task 3.3; design.md Decisions 5, 6 and 8) ──

const REMINDER = 'Reminder: write every note you mention as its wikilink from the vault tools, e.g. [[Projects/Plan]], never as a path or in backticks.';

/** A started runtime with a recorded `chat-session` log, for the sessions' own lines. */
async function reminderRuntime() {
  clients.length = 0;
  const { logger, entries } = recordingLogger();
  const runtime = new SdkCopilotRuntime(logger.forSource('runtime-connection'), 'darwin', {
    permissionLog: logger.forSource('tool-permissions'),
    sessionLog: logger.forSource('chat-session'),
    now: () => 1000,
  });
  await runtime.start(launch);
  return { runtime, entries };
}

test('link reminder: a chat session, created or resumed, has onUserPromptSubmitted next to onPreToolUse; it returns exactly { additionalContext }', async () => {
  const { runtime } = await reminderRuntime();
  const options = { kind: 'chat', model: 'auto', systemMessage: 'sys', linkReminder: REMINDER };
  const created = await runtime.createSession(options);
  const resumed = await runtime.resumeSession('s-2', options);
  for (const session of [created, resumed]) {
    const { handlers } = session.sdk.config.hooks;
    assert.equal(typeof handlers.onPreToolUse, 'function');
    assert.equal(typeof handlers.onUserPromptSubmitted, 'function');
    const out = await handlers.onUserPromptSubmitted({ prompt: 'What is in [[Plan]]?', sessionId: 's' }, { sessionId: 's' });
    assert.deepEqual(out, { additionalContext: REMINDER });
    assert.deepEqual(Object.keys(out), ['additionalContext'], 'no modifiedPrompt, no decision');
  }
});

test('link reminder: a chat session without the option, an empty one, and an action session have no onUserPromptSubmitted', async () => {
  const { runtime } = await reminderRuntime();
  const none = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  assert.equal(none.sdk.config.hooks.handlers.onUserPromptSubmitted, undefined);
  assert.equal(typeof none.sdk.config.hooks.handlers.onPreToolUse, 'function');
  const empty = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', linkReminder: '' });
  assert.equal(empty.sdk.config.hooks.handlers.onUserPromptSubmitted, undefined);
  const action = await runtime.createSession({ kind: 'action', model: 'auto', systemMessage: 'sys', linkReminder: REMINDER });
  assert.equal(action.sdk.config.hooks, undefined, 'an action session has no hooks at all');
  const resumedAction = await runtime.resumeSession('s-5', { kind: 'action', model: 'auto', systemMessage: 'sys', linkReminder: REMINDER });
  assert.equal(resumedAction.sdk.config.hooks, undefined);
});

test('link reminder: a sub-agent\'s prompt input (agentId set) gets nothing and logs nothing', async () => {
  const { runtime, entries } = await reminderRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', linkReminder: REMINDER });
  const hook = chat.sdk.config.hooks.handlers.onUserPromptSubmitted;
  assert.equal(await hook({ prompt: 'find it', agentId: 'agent-1', sessionId: 's' }, { sessionId: 's' }), undefined);
  assert.deepEqual(entries.filter((e) => e.source === 'chat-session' && /Prompt context/.test(e.text)), []);
});

test('link reminder log: debug "Prompt context added" with the session for a root prompt; no prompt or reminder text in any line', async () => {
  const { runtime, entries } = await reminderRuntime();
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', linkReminder: REMINDER });
  await chat.sdk.config.hooks.handlers.onUserPromptSubmitted({ prompt: 'secret question', sessionId: 'abc' }, { sessionId: 'abc' });
  const lines = entries.filter((e) => /Prompt context/.test(e.text));
  assert.deepEqual(lines.map((e) => [e.level, e.source, e.text]), [['debug', 'chat-session', 'Prompt context added {"session":"abc","reminder":true,"perTurnLength":0}']]);
  const all = JSON.stringify(entries);
  assert.ok(!all.includes('secret question'), 'no prompt text');
  assert.ok(!all.includes('Reminder: write every note'), 'no reminder text');
});

test('link reminder log: a log that throws leaves the turn input untouched and ends in a warn line with the error', async () => {
  clients.length = 0;
  const { logger, entries } = recordingLogger();
  const sessionLog = logger.forSource('chat-session');
  const base = sessionLog.debug.bind(sessionLog);
  sessionLog.debug = (text, ...rest) => { if (text === 'Prompt context added') throw new Error('log sink broke'); return base(text, ...rest); };
  const runtime = new SdkCopilotRuntime(logger.forSource('runtime-connection'), 'darwin', { sessionLog, now: () => 1000 });
  await runtime.start(launch);
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', linkReminder: REMINDER });
  const out = await chat.sdk.config.hooks.handlers.onUserPromptSubmitted({ prompt: 'secret question', sessionId: 'abc' }, { sessionId: 'abc' });
  assert.equal(out, undefined, 'nothing added: the prompt goes as it is');
  const warn = entries.filter((e) => e.level === 'warn' && /^Prompt context not added/.test(e.text));
  assert.equal(warn.length, 1);
  assert.equal(warn[0].source, 'chat-session');
  assert.match(warn[0].text, /^Prompt context not added \{"session":"abc"\}/);
  assert.match(warn[0].text, /log sink broke/);
  assert.ok(!JSON.stringify(entries).includes('secret question'));
});

// ── turn-review: the per-turn prompt context (design.md Decision 7, task 3.2) ──

test('prompt context: the hook is present with only a reminder, with only promptContext, and with both; absent with neither', async () => {
  const { runtime } = await reminderRuntime();
  const base = { kind: 'chat', model: 'auto', systemMessage: 'sys' };
  const hookOf = (s) => s.sdk.config.hooks.handlers.onUserPromptSubmitted;
  assert.equal(typeof hookOf(await runtime.createSession({ ...base, linkReminder: REMINDER })), 'function');
  assert.equal(typeof hookOf(await runtime.createSession({ ...base, promptContext: () => 'B' })), 'function');
  assert.equal(typeof hookOf(await runtime.createSession({ ...base, linkReminder: REMINDER, promptContext: () => 'B' })), 'function');
  assert.equal(hookOf(await runtime.createSession(base)), undefined);
  assert.equal(typeof hookOf(await runtime.resumeSession('s-9', { ...base, promptContext: () => 'B' })), 'function', 'a resumed session too');
});

test('prompt context: a root prompt gets the reminder and the block, a sub-agent neither, and the context text is in no log line', async () => {
  const { runtime, entries } = await reminderRuntime();
  let blocks = ['PER-TURN SECRET', null];
  const chat = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', linkReminder: REMINDER, promptContext: () => blocks.shift() ?? null });
  const hook = chat.sdk.config.hooks.handlers.onUserPromptSubmitted;
  assert.equal(await hook({ prompt: 'find it', agentId: 'agent-1', sessionId: 's' }, { sessionId: 's' }), undefined);
  assert.deepEqual(await hook({ prompt: 'q1', sessionId: 's' }, { sessionId: 's' }), { additionalContext: `${REMINDER}\n\nPER-TURN SECRET` });
  assert.deepEqual(await hook({ prompt: 'q2', sessionId: 's' }, { sessionId: 's' }), { additionalContext: REMINDER });
  assert.ok(!JSON.stringify(entries).includes('PER-TURN SECRET'));
});

test('the selected agent\'s list limits the hook of its session; "Chat" has no limit (agent-scopes 4.3)', async () => {
  const { runtime } = await permissionRuntime();
  const agents = [{ name: 'curator', displayName: 'Curator', description: '', prompt: 'p', tools: ['vault_read_note'] }];
  const run = async (options) => {
    const session = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', agents, ...options });
    return session.sdk.config.hooks.handlers.onPreToolUse({ toolName: 'sql', toolArgs: {} }, { sessionId: 's' });
  };
  assert.equal((await run({ selectedAgent: 'curator' })).permissionDecision, 'deny');
  assert.equal((await run({})).permissionDecision, 'allow');
});

// ── baseline before vault-skills (1.2) ───────────────────────────────────────
test('chat sessions carry agents and instructions on create and resume, and hide the built-in skills; an action session has none of these', async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  const agents = [{ name: 'a', displayName: 'A', description: 'd', prompt: 'p', tools: [] }];
  const chat = { kind: 'chat', model: 'auto', systemMessage: 'sys', instructions: 'Be brief.', agents };
  for (const session of [await runtime.createSession(chat), await runtime.resumeSession('s-1', chat)]) {
    assert.ok(session.sdk.config.agents);
    assert.ok(session.sdk.config.instructions);
    assert.deepEqual(session.sdk.config.skills, { disabledSkills: ['customize-cloud-agent', 'github-pr-media', 'pr-stack'] });
  }
  for (const session of [await runtime.createSession({ ...chat, kind: 'action' }), await runtime.resumeSession('s-2', { ...chat, kind: 'action' })]) {
    for (const key of ['agents', 'instructions', 'skills']) assert.equal(key in session.sdk.config, false, key);
  }
});

// ── the session's skills (vault-skills 4.1) ──────────────────────────────────
const sessionSkill = (name, extra = {}) => ({ name, description: `${name} does`, userInvocable: true, disableModelInvocation: false, ...extra });

test('skills: create and resume both carry the provider and hide the built-ins; descriptors have no directory; an action session has neither', async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  const read = [];
  const skills = { list: () => [sessionSkill('wiki', { argumentHint: '[note]' }), sessionSkill('lint')], read: async (name) => { read.push(name); return `body of ${name}`; } };
  const chat = { kind: 'chat', model: 'auto', systemMessage: 'sys', skills };
  for (const session of [await runtime.createSession(chat), await runtime.resumeSession('s-1', chat)]) {
    const config = session.sdk.config.skills;
    assert.deepEqual(config.disabledSkills, ['customize-cloud-agent', 'github-pr-media', 'pr-stack']);
    assert.equal('includedBuiltinSkills' in config, false, 'includedBuiltinSkills: [] hangs the CLI after a session closed without a turn');
    assert.equal('enabled' in config, false);
    assert.equal('directories' in config, false);
    assert.deepEqual(config.provider.listSkills(), [
      { name: 'wiki', description: 'wiki does', userInvocable: true, disableModelInvocation: false, argumentHint: '[note]' },
      { name: 'lint', description: 'lint does', userInvocable: true, disableModelInvocation: false },
    ]);
    assert.equal(await config.provider.readSkill('lint'), 'body of lint');
  }
  const action = await runtime.createSession({ ...chat, kind: 'action' });
  assert.equal('skills' in action.sdk.config, false);
});

test('skills: a callback that throws gives no skill and one error line; nothing reaches the CLI', async () => {
  clients.length = 0;
  const { runtime, entries } = runtimeOn('darwin');
  await runtime.start(launch);
  const skills = { list: () => { throw new Error('boom'); }, read: async () => { throw new Error('boom'); } };
  const session = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys', skills });
  assert.deepEqual(session.sdk.config.skills.provider.listSkills(), []);
  assert.equal(await session.sdk.config.skills.provider.readSkill('x'), null);
  if (entries) assert.equal(entries.filter((e) => e.text.startsWith('Skill provider callback threw')).length, 2);
});

// ── the `skill` built-in (skill-tool 2.2) ──
test("the hook decides `skill` from the session's skills, on create and resume; an action session has no hook", async () => {
  clients.length = 0;
  const { runtime } = runtimeOn('darwin');
  await runtime.start(launch);
  const skills = { list: () => [sessionSkill('wiki')], read: async () => 'body' };
  const chat = { kind: 'chat', model: 'auto', systemMessage: 'sys', skills };
  const load = (session, name) => session.sdk.config.hooks.handlers.onPreToolUse({ toolName: 'skill', toolArgs: { skill: name } }, { sessionId: 's' });
  for (const session of [await runtime.createSession(chat), await runtime.resumeSession('s-1', chat)]) {
    assert.equal((await load(session, 'wiki')).permissionDecision, 'allow');
    assert.equal((await load(session, 'other')).permissionDecision, 'deny');
  }
  const none = await runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'sys' });
  assert.match((await load(none, 'wiki')).permissionDecisionReason, /^No skill is available/);
  const action = await runtime.createSession({ ...chat, kind: 'action' });
  assert.equal('hooks' in action.sdk.config, false);
});
