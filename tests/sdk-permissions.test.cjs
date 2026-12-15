// The SDK adapter's permission mapping (tool-permissions, design.md Decisions
// 2, 4 and 5): recorded, redacted `permission.requested` fixtures (task 1.3)
// → PermissionAsk, BrokerResult → the SDK decision, the tool filter per
// session kind, the pre-tool hook, and the fail-closed request handler.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const permissions = loadSource('adapters/sdk/permissions.ts');
const { toAsk, toDecision, availableToolsFor, excludedToolsFor, CHAT_AVAILABLE_TOOLS, createPreToolUseHook, createPermissionHandler } = permissions;
const { TOOL_NOT_AVAILABLE_FEEDBACK } = loadSource('core/permissions/feedback.ts');
const { KnownTools } = loadSource('core/permissions/known-tools.ts');
const { chatStaticToolNames } = permissions;

const fixture = (name) => require(`./fixtures/permission-requests/${name}.json`);
const askFor = (name) => {
  const f = fixture(name);
  return toAsk(f.request, f.invocation);
};

const HUMAN = { source: 'human_response', responseCapability: 'interactive', surface: 'sdk', outcome: 'prompted_user' };

// ── toAsk ──────────────────────────────────────────────────────────────────

test('url: web_fetch with the URL as main argument and the intention as reason', () => {
  const f = fixture('url');
  assert.deepEqual(askFor('url'), {
    requestId: f.invocation.requestId,
    kind: 'url',
    rawKind: 'url',
    toolCallId: f.request.toolCallId,
    toolName: 'web_fetch',
    url: 'https://example.test',
    mainArg: 'https://example.test',
    reason: '<intention>',
  });
});

test('mcp (read-only): namespaced name, raw tool from promptRequest, server, read-only hint', () => {
  const f = fixture('mcp-readonly');
  assert.deepEqual(askFor('mcp-readonly'), {
    requestId: f.invocation.requestId,
    kind: 'mcp',
    rawKind: 'mcp',
    toolCallId: f.request.toolCallId,
    toolName: 'probe-clock_now',
    toolTitle: 'clock_now',
    mcpServer: 'probe',
    mcpTool: 'clock_now',
    readOnlyHint: true,
    args: {},
  });
});

test('mcp: the first string argument is the main argument', () => {
  const ask = askFor('mcp');
  assert.equal(ask.kind, 'mcp');
  assert.equal(ask.toolName, 'probe-echo_text');
  assert.equal(ask.mcpTool, 'echo_text');
  assert.equal(ask.readOnlyHint, false);
  assert.equal(ask.mainArg, '<text>');
  assert.deepEqual(ask.args, { text: '<text>' });
});

test('mcp: without promptRequest the raw tool comes from toolTitle, then from the name without the server prefix', () => {
  const f = fixture('mcp');
  const invocation = { ...f.invocation };
  delete invocation.promptRequest;
  assert.equal(toAsk(f.request, invocation).mcpTool, 'echo_text');
  const noTitle = { ...f.request };
  delete noTitle.toolTitle;
  assert.equal(toAsk(noTitle, invocation).mcpTool, 'echo_text');
  assert.equal(toAsk(noTitle, invocation).toolTitle, undefined);
});

test('custom-tool: name, description as reason, args; no main argument comes from a rule (gap-cleanup-1)', () => {
  const ask = askFor('custom-tool');
  assert.equal(ask.kind, 'custom-tool');
  assert.equal(ask.toolName, 'note_lookup');
  assert.equal(ask.reason, "Looks up a note by its title in the user's vault.");
  assert.deepEqual(ask.args, { title: '<title>' });
  assert.equal(ask.mainArg, undefined, 'a custom tool has no main argument');
  assert.equal('mainArgNote' in ask, false);
});

test('hook (task): the description is the main argument, the prompt is in args, the hook message is the reason', () => {
  const ask = askFor('hook-task');
  assert.equal(ask.kind, 'hook');
  assert.equal(ask.toolName, 'task');
  assert.equal(ask.mainArg, '<description>');
  assert.equal(ask.args.prompt, '<prompt>');
  assert.equal(ask.reason, "Starting a sub-agent needs the user's approval.");
});

test('hook: "No reason provided" is not a reason', () => {
  const f = fixture('hook-task');
  assert.equal(toAsk({ ...f.request, hookMessage: 'No reason provided' }, f.invocation).reason, undefined);
});

test('shell and write: the kind comes from the request, not from promptRequest (kind "path")', () => {
  const shell = askFor('shell');
  assert.equal(fixture('shell').invocation.promptRequest.kind, 'path');
  assert.equal(shell.kind, 'shell');
  assert.equal(shell.mainArg, 'echo <text> > "/path/to/file.txt"');
  const write = askFor('write');
  assert.equal(write.kind, 'write');
  assert.equal(write.mainArg, '/path/to/file.txt');
});

test('read: the path is the main argument', () => {
  const ask = toAsk({ kind: 'read', path: '/x/y.md', intention: 'look', toolCallId: 'c' }, { sessionId: 's', requestId: 'r' });
  assert.equal(ask.kind, 'read');
  assert.equal(ask.mainArg, '/x/y.md');
});

test('an unknown kind is `other` with the raw kind kept', () => {
  const ask = toAsk({ kind: 'teleport', toolCallId: 'c' }, { sessionId: 's', requestId: 'r' });
  assert.equal(ask.kind, 'other');
  assert.equal(ask.rawKind, 'teleport');
  assert.equal(ask.toolName, 'teleport');
  for (const rawKind of ['workflow', 'extension-launch']) {
    assert.equal(toAsk({ kind: rawKind }, { sessionId: 's', requestId: 'r' }).kind, 'other', rawKind);
  }
  assert.equal(toAsk({ kind: 'memory' }, { sessionId: 's', requestId: 'r' }).kind, 'memory');
});

test('a request without a request id throws (the handler then denies)', () => {
  assert.throws(() => toAsk({ kind: 'url', url: 'https://a.test' }, { sessionId: 's' }), /request id/);
});

// ── toDecision ─────────────────────────────────────────────────────────────

test("the user's allow (once or for the session) is an attributed approve-once", () => {
  assert.deepEqual(toDecision({ type: 'allow', by: 'user' }), {
    kind: 'attributed', result: { kind: 'approve-once' }, decisionContext: HUMAN,
  });
});

test("the user's deny is an attributed reject with the feedback", () => {
  assert.deepEqual(toDecision({ type: 'deny', by: 'user', feedback: 'use the note instead' }), {
    kind: 'attributed', result: { kind: 'reject', feedback: 'use the note instead' }, decisionContext: HUMAN,
  });
});

test('allows by session approval and by rule are plain approve-once, not attributed', () => {
  assert.deepEqual(toDecision({ type: 'allow', by: 'session-approval' }), { kind: 'approve-once' });
  assert.deepEqual(toDecision({ type: 'allow', by: 'rule' }), { kind: 'approve-once' });
});

test('denials by rule or by the plugin are plain rejects, not attributed', () => {
  assert.deepEqual(toDecision({ type: 'deny', by: 'rule', feedback: 'f' }), { kind: 'reject', feedback: 'f' });
  assert.deepEqual(toDecision({ type: 'deny', by: 'plugin', feedback: 'g' }), { kind: 'reject', feedback: 'g' });
});

test('no result is ever approve-for-session, approve-for-location or approve-permanently', () => {
  const results = [
    { type: 'allow', by: 'user' }, { type: 'allow', by: 'session-approval' }, { type: 'allow', by: 'rule' },
    { type: 'deny', by: 'user', feedback: 'x' }, { type: 'deny', by: 'rule', feedback: 'x' }, { type: 'deny', by: 'plugin', feedback: 'x' },
  ];
  for (const result of results) {
    const decision = toDecision(result);
    const inner = decision.kind === 'attributed' ? decision.result : decision;
    assert.ok(['approve-once', 'reject'].includes(inner.kind), JSON.stringify(result));
  }
});

// ── Filter ─────────────────────────────────────────────────────────────────

test('chat sessions get the allowlist (without update_todo); action sessions get none', () => {
  assert.deepEqual([...availableToolsFor('chat')], [
    'builtin:web_fetch', 'builtin:task', 'builtin:read_agent', 'builtin:list_agents', 'builtin:write_agent', 'builtin:sql', 'builtin:skill', 'mcp:*', 'custom:*',
  ]);
  assert.equal(availableToolsFor('chat'), CHAT_AVAILABLE_TOOLS);
  assert.ok(!CHAT_AVAILABLE_TOOLS.some((t) => t.includes('update_todo')));
  assert.deepEqual([...availableToolsFor('action')], []);
});

// CLI 1.0.122 offers its own `lexical_code_search` through `mcp:*` and runs it without a permission request.
test('chat sessions exclude lexical_code_search; action sessions exclude nothing (they are offered nothing)', () => {
  assert.deepEqual([...excludedToolsFor('chat')], ['builtin:lexical_code_search']);
  assert.ok(Object.isFrozen(excludedToolsFor('chat')));
  assert.deepEqual([...excludedToolsFor('action')], []);
});

// ── Managed ask rules (github-mcp-asks, design.md Decisions 1 and 2) ───────

test('CHAT_MANAGED_ASK_RULES is the one frozen rule Mcp(*)', () => {
  const { CHAT_MANAGED_ASK_RULES } = permissions;
  assert.deepEqual([...CHAT_MANAGED_ASK_RULES], ['Mcp(*)']);
  assert.ok(Object.isFrozen(CHAT_MANAGED_ASK_RULES));
});

test('managedPolicyFor: chat gets the ask rules as a copy; action gets no policy', () => {
  const { CHAT_MANAGED_ASK_RULES, managedPolicyFor } = permissions;
  const policy = managedPolicyFor('chat');
  assert.deepEqual(policy, { managedSettings: { permissions: { ask: ['Mcp(*)'] } } });
  assert.notEqual(policy.managedSettings.permissions.ask, CHAT_MANAGED_ASK_RULES);
  assert.ok(!Object.isFrozen(policy.managedSettings.permissions.ask));
  assert.equal(managedPolicyFor('action'), undefined);
});

// ── Hook ───────────────────────────────────────────────────────────────────

const MCP_TOOL = { name: 'itprobe-echo_text', mcpServer: 'itprobe' };

function hookSetup({ noteThrows = false, debugThrows = false, offered = [MCP_TOOL, { name: 'lexical_code_search' }], pluginTools = ['vault_read_note'], checkThrows = false } = {}) {
  const { logger, entries } = recordingLogger('debug');
  const log = logger.forSource('tool-permissions');
  if (debugThrows) log.debug = () => { throw new Error('log broken'); };
  const notes = [];
  const broker = { noteHookDecision: (...args) => { while (args[args.length - 1] === undefined) args.pop(); notes.push(args); if (noteThrows) throw new Error('note broken'); } };
  const known = new KnownTools({ statics: chatStaticToolNames(pluginTools), read: async () => offered, log });
  if (checkThrows) known.check = async () => { throw new Error('check broken'); };
  return { hook: createPreToolUseHook(broker, log, known), notes, entries };
}
const input = (toolName, extra = {}) => ({ toolName, toolArgs: {}, sessionId: 's', timestamp: new Date(0), workingDirectory: '/w', ...extra });

test('the hook asks for task, allows sql, and has no opinion on others', async () => {
  const { hook, notes } = hookSetup();
  assert.deepEqual(await hook(input('task'), { sessionId: 's' }), {
    permissionDecision: 'ask', permissionDecisionReason: "Starting a sub-agent needs the user's approval.",
  });
  assert.deepEqual(await hook(input('sql'), { sessionId: 's' }), { permissionDecision: 'allow' });
  assert.equal(await hook(input('web_fetch'), { sessionId: 's' }), undefined);
  assert.deepEqual(notes, [['sql', 'allow']], 'allow is noted, ask and none are not');
  // The CLI offers no update_todo (agent-scopes D6), so it is a tool the plugin does not know.
  assert.equal((await hook(input('update_todo'), { sessionId: 's' })).permissionDecision, 'deny');
});

test('the hook logs each decision at debug', async () => {
  const { hook, entries } = hookSetup();
  await hook(input('task'), { sessionId: 's' });
  await hook(input('sql'), { sessionId: 's' });
  await hook(input('web_fetch'), { sessionId: 's' });
  const debug = entries.filter((e) => e.level === 'debug' && e.source === 'tool-permissions').map((e) => e.text);
  assert.deepEqual(debug, ['Hook: task → ask', 'Hook: sql → allow', 'Hook: web_fetch → none']);
});

test('a throwing hook denies task, notes the deny and logs an error; other tools get no opinion', async () => {
  const { hook, notes, entries } = hookSetup({ debugThrows: true });
  assert.deepEqual(await hook(input('task'), { sessionId: 's' }), { permissionDecision: 'deny' });
  assert.deepEqual(notes, [['task', 'deny']]);
  assert.ok(entries.some((e) => e.level === 'error' && /hook failed/i.test(e.text) && e.text.includes('task')));
  assert.equal(await hook(input('web_fetch'), { sessionId: 's' }), undefined);
});

test('a throwing hook passes the tool call id with its deny (tool-block-outcomes)', async () => {
  const { hook, notes } = hookSetup({ debugThrows: true });
  assert.deepEqual(await hook(input('task', { toolCallId: 'call-9' }), { sessionId: 's' }), { permissionDecision: 'deny' });
  assert.deepEqual(notes, [['task', 'deny', 'call-9']]);
});

test('a hook whose note throws still answers', async () => {
  const { hook } = hookSetup({ noteThrows: true });
  // sql: the note throws inside the try → the catch path: no opinion for a tool other than task.
  assert.equal(await hook(input('sql'), { sessionId: 's' }), undefined);
});

test('the static names: the filter\'s built-ins, the todo tool and the plugin tools', () => {
  assert.deepEqual([...chatStaticToolNames(['vault_read_note'])].sort(), [
    'list_agents', 'read_agent', 'skill', 'sql', 'task', 'vault_read_note', 'web_fetch', 'write_agent',
  ]);
});

test('CHAT_BUILTIN_TOOL_NAMES is the filter\'s builtin: names without the prefix, and chatStaticToolNames is built on it', () => {
  assert.deepEqual([...permissions.CHAT_BUILTIN_TOOL_NAMES], ['web_fetch', 'task', 'read_agent', 'list_agents', 'write_agent', 'sql', 'skill']);
  for (const name of permissions.CHAT_BUILTIN_TOOL_NAMES) assert.ok(chatStaticToolNames([]).has(name));
  assert.deepEqual([...chatStaticToolNames([])].sort(), ['list_agents', 'read_agent', 'skill', 'sql', 'task', 'web_fetch', 'write_agent']);
});

test('a tool the plugin does not know is denied, told to the agent and noted with its call id', async () => {
  const { hook, notes, entries } = hookSetup();
  assert.deepEqual(await hook(input('lexical_code_search', { toolCallId: 'call-1', toolArgs: { query: 'secret query' } }), { sessionId: 's' }),
    { permissionDecision: 'deny', permissionDecisionReason: TOOL_NOT_AVAILABLE_FEEDBACK });
  assert.deepEqual(notes, [['lexical_code_search', 'deny', 'call-1', 'unknown-tool']]);
  assert.deepEqual(entries.map((e) => `${e.level} ${e.text}`), [
    'warn Denied a tool the plugin does not know: lexical_code_search',
    'debug Hook: lexical_code_search → deny',
  ]);
});

test('known tools get no opinion: a built-in of the filter, a plugin tool, an MCP tool of the list', async () => {
  const { hook, notes, entries } = hookSetup();
  for (const name of ['web_fetch', 'read_agent', 'vault_read_note', 'itprobe-echo_text']) {
    assert.equal(await hook(input(name), { sessionId: 's' }), undefined, name);
  }
  assert.deepEqual(notes, []);
  assert.ok(!entries.some((e) => e.level === 'warn'));
});

test('with an unreadable list an MCP tool is denied; web_fetch and plugin tools are not', async () => {
  const { hook } = hookSetup({ offered: null });
  assert.equal((await hook(input('itprobe-echo_text'), { sessionId: 's' })).permissionDecision, 'deny');
  assert.equal(await hook(input('web_fetch'), { sessionId: 's' }), undefined);
  assert.equal(await hook(input('vault_read_note'), { sessionId: 's' }), undefined);
});

test('a throwing hook denies a name not known without the list, and no static name but task', async () => {
  const { hook, notes } = hookSetup({ checkThrows: true });
  assert.deepEqual(await hook(input('itprobe-echo_text', { toolCallId: 'call-2' }), { sessionId: 's' }),
    { permissionDecision: 'deny', permissionDecisionReason: TOOL_NOT_AVAILABLE_FEEDBACK });
  assert.deepEqual(notes, [['itprobe-echo_text', 'deny', 'call-2']]);
  assert.equal(await hook(input('web_fetch'), { sessionId: 's' }), undefined);
});

test('an unknown tool stays denied when noting it fails', async () => {
  const { hook } = hookSetup({ noteThrows: true });
  assert.equal((await hook(input('lexical_code_search'), { sessionId: 's' })).permissionDecision, 'deny');
});

// ── Handler ────────────────────────────────────────────────────────────────

test('the handler maps the request, asks the broker and maps its answer', async () => {
  const { logger } = recordingLogger('debug');
  const seen = [];
  const broker = { handle: async (ask) => { seen.push(ask); return { type: 'allow', by: 'user' }; } };
  const handler = createPermissionHandler(broker, logger.forSource('tool-permissions'));
  const f = fixture('url');
  assert.deepEqual(await handler(f.request, f.invocation), { kind: 'attributed', result: { kind: 'approve-once' }, decisionContext: HUMAN });
  assert.equal(seen[0].kind, 'url');
  assert.equal(seen[0].requestId, f.invocation.requestId);
});

test('the handler fails closed: a throwing mapping or broker rejects with the not-available feedback and logs an error', async () => {
  const { logger, entries } = recordingLogger('debug');
  const throwing = { handle: () => { throw new Error('broker broken'); } };
  const handler = createPermissionHandler(throwing, logger.forSource('tool-permissions'));
  const f = fixture('url');
  assert.deepEqual(await handler(f.request, f.invocation), { kind: 'reject', feedback: TOOL_NOT_AVAILABLE_FEEDBACK });
  const rejecting = createPermissionHandler({ handle: async () => { throw new Error('async broken'); } }, logger.forSource('tool-permissions'));
  assert.deepEqual(await rejecting(f.request, f.invocation), { kind: 'reject', feedback: TOOL_NOT_AVAILABLE_FEEDBACK });
  const ok = createPermissionHandler({ handle: async () => ({ type: 'allow', by: 'rule' }) }, logger.forSource('tool-permissions'));
  assert.deepEqual(await ok({ kind: 'url' }, { sessionId: 's' }), { kind: 'reject', feedback: TOOL_NOT_AVAILABLE_FEEDBACK }, 'no request id');
  const errors = entries.filter((e) => e.level === 'error');
  assert.equal(errors.length, 3);
  assert.ok(errors.every((e) => !e.text.includes('example.test')), 'no URL in the error line');
});

// ── The selected agent's tool list (agent-scopes 4.3; ADR 0046) ──

const { AgentToolLimit } = loadSource('core/permissions/agent-tools.ts');

function limitedHook(tools, { noteThrows = false, debugThrows = false } = {}) {
  const { logger, entries } = recordingLogger('debug');
  const log = logger.forSource('tool-permissions');
  const limit = new AgentToolLimit({ agent: 'wiki-curator', tools, log: logger.forSource('tool-permissions') });
  if (debugThrows) log.debug = () => { throw new Error('log broken'); };
  const notes = [];
  const broker = { noteHookDecision: (...args) => { while (args[args.length - 1] === undefined) args.pop(); notes.push(args); if (noteThrows) throw new Error('note broken'); } };
  const known = new KnownTools({ statics: chatStaticToolNames(['vault_read_note']), read: async () => [], log });
  return { hook: createPreToolUseHook(broker, log, known, limit), notes, entries };
}
const denied = (tool) => ({ permissionDecision: 'deny', permissionDecisionReason: `\`${tool}\` is not one of the selected agent \`wiki-curator\`'s tools in this plugin.` });

test('a selected agent: tools outside its list are denied before anything else; listed ones go the permission path', async () => {
  const { hook, notes } = limitedHook(['vault_read_note']);
  for (const name of ['sql', 'update_todo', 'task']) assert.deepEqual(await hook(input(name, { toolCallId: name }), { sessionId: 's' }), denied(name), name);
  assert.equal(await hook(input('vault_read_note'), { sessionId: 's' }), undefined);
  assert.deepEqual(notes.map((n) => [n[0], n[1], n[2], n[3]]), [['sql', 'deny', 'sql', 'outside-agent'], ['update_todo', 'deny', 'update_todo', 'outside-agent'], ['task', 'deny', 'task', 'outside-agent']]);
  assert.equal(notes[0][4], denied('sql').permissionDecisionReason);
});

test('a selected agent with the sub-agent tools: task asks as before, and a sub-agent\'s call is limited to the same list', async () => {
  const { hook } = limitedHook(['vault_read_note', 'vault_list_folder', 'task', 'list_agents', 'read_agent', 'write_agent']);
  assert.equal((await hook(input('task'), { sessionId: 's' })).permissionDecision, 'ask');
  // A sub-agent's call reaches the same hook, with no way to tell it apart.
  assert.deepEqual(await hook(input('sql'), { sessionId: 's' }), denied('sql'));
});

test('a throwing hook denies a name the limit does not allow', async () => {
  const { hook } = limitedHook(['vault_read_note'], { debugThrows: true });
  assert.deepEqual(await hook(input('web_fetch'), { sessionId: 's' }), denied('web_fetch'));
  assert.equal(await hook(input('vault_read_note'), { sessionId: 's' }), undefined);
  const noting = limitedHook(['vault_read_note'], { noteThrows: true });
  assert.equal((await noting.hook(input('sql'), { sessionId: 's' })).permissionDecision, 'deny');
});

test('"Chat" has no limit: sql is allowed as before; update_todo is denied as unknown', async () => {
  const { hook } = hookSetup();
  assert.deepEqual(await hook(input('sql'), { sessionId: 's' }), { permissionDecision: 'allow' });
  assert.equal((await hook(input('update_todo'), { sessionId: 's' })).permissionDecision, 'deny');
});

// ── The `skill` built-in (skill-tool 2.2; ADR 0047) ──

const { SkillCalls } = loadSource('core/permissions/skill-calls.ts');

const listedSkill = (name, extra = {}) => ({ name, description: 'd', userInvocable: true, disableModelInvocation: false, ...extra });

function skillHook(skills, { limit: tools, debugThrows = false, listThrows = false } = {}) {
  const { logger, entries } = recordingLogger('debug');
  const log = logger.forSource('tool-permissions');
  if (debugThrows) log.debug = () => { throw new Error('log broken'); };
  const notes = [];
  const broker = { noteHookDecision: (...args) => { while (args[args.length - 1] === undefined) args.pop(); notes.push(args); } };
  const known = new KnownTools({ statics: chatStaticToolNames([]), read: async () => [], log });
  const calls = new SkillCalls({ source: { list: () => { if (listThrows) throw new Error('list broken'); return skills; } }, log });
  const limit = tools ? new AgentToolLimit({ agent: 'wiki-curator', tools, log }) : undefined;
  return { hook: createPreToolUseHook(broker, log, known, limit, calls), notes, entries };
}
const load = (name, extra = {}) => input('skill', { toolArgs: { skill: name }, toolCallId: 'call-1', ...extra });

test('skill: a listed skill is allowed without a card and noted', async () => {
  const { hook, notes, entries } = skillHook([listedSkill('wiki-ingest')]);
  assert.deepEqual(await hook(load('wiki-ingest'), { sessionId: 's' }), { permissionDecision: 'allow' });
  assert.deepEqual(notes, [['skill', 'allow']]);
  assert.ok(entries.some((e) => e.text === 'Hook: skill → allow'));
});

test('skill: each denial gives the agent its reason and ends the call as skill-not-available', async () => {
  const skills = [listedSkill('wiki-ingest'), listedSkill('weekly-review', { disableModelInvocation: true })];
  for (const [listed, name, feedback] of [
    [[], 'wiki-ingest', 'No skill is available in this conversation. Continue without one.'],
    [skills, 'nope', "`nope` is not one of this conversation's skills. Use one of the skills you were given, or continue without one."],
    [skills, 'weekly-review', 'The skill `weekly-review` runs only when the user types `/weekly-review`. Continue without it, and tell the user they can run it.'],
  ]) {
    const { hook, notes } = skillHook(listed);
    assert.deepEqual(await hook(load(name), { sessionId: 's' }), { permissionDecision: 'deny', permissionDecisionReason: feedback }, name);
    assert.deepEqual(notes, [['skill', 'deny', 'call-1', 'skill-not-available', feedback]]);
  }
});

test('skill: a hook without a skill source denies no-skills', async () => {
  const { hook } = hookSetup();
  assert.match((await hook(load('wiki-ingest'), { sessionId: 's' })).permissionDecisionReason, /^No skill is available/);
});

test('skill: a decision that throws denies the load and logs an error', async () => {
  for (const options of [{ listThrows: true }, { debugThrows: true }]) {
    const { hook, notes, entries } = skillHook([listedSkill('wiki-ingest')], options);
    assert.deepEqual(await hook(load('wiki-ingest'), { sessionId: 's' }), { permissionDecision: 'deny' });
    assert.deepEqual(notes, [['skill', 'deny', 'call-1']]);
    assert.ok(entries.some((e) => e.level === 'error' && e.text.includes('The pre-tool hook failed for skill')));
  }
});

test("skill: a selected agent loads a skill without `skill` in its list, with no outside-agent warning", async () => {
  const { hook, entries } = skillHook([listedSkill('wiki-ingest')], { limit: ['vault_read_note'] });
  assert.deepEqual(await hook(load('wiki-ingest'), { sessionId: 's' }), { permissionDecision: 'allow' });
  assert.ok(!entries.some((e) => e.level === 'warn'));
});

test('vault_append_note passes custom:* and, as a plugin tool of the session, the pre-tool hook (vault-append-note 3.1)', async () => {
  assert.ok(availableToolsFor('chat').includes('custom:*'));
  const { hook } = hookSetup({ pluginTools: ['vault_append_note'], offered: null });
  assert.equal(await hook(input('vault_append_note'), { sessionId: 's' }), undefined);
});

test('vault_move_note passes custom:* and, as a plugin tool of the session, the pre-tool hook (vault-move-note 4.2)', async () => {
  assert.ok(availableToolsFor('chat').includes('custom:*'));
  const { hook } = hookSetup({ pluginTools: ['vault_move_note'], offered: null });
  assert.equal(await hook(input('vault_move_note'), { sessionId: 's' }), undefined);
});
