// The SDK adapter's session (chat-transcript, design.md Decisions 2 and 8):
// mapSessionEvent() on the recorded, redacted fixtures, SdkSession's dropped
// events and their debug line, and the experimental todo read.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { mapSessionEvent, SdkSession, readTodoRows } = loadSource('adapters/sdk/session.ts');
const fixture = (name) => require(`./fixtures/turn-events/${name}.json`);

/** The mapped types, with `@sub` for sub-agent events, activity left out and repeats collapsed. */
function shape(events) {
  const seq = [];
  for (const e of events) {
    const m = mapSessionEvent(e);
    if (!m) continue;
    const t = m.type + (m.agentId ? '@sub' : '');
    if (seq[seq.length - 1] !== t) seq.push(t);
  }
  return seq.join(' ');
}

const mapped = (events) => events.map((e) => mapSessionEvent(e)).filter(Boolean);

test('denied tool: text, the denied call with code "denied", then text, in order', () => {
  const f = fixture('denied-tool');
  assert.equal(shape(f.events),
    'user-turn step-start context reasoning-delta message-start message-delta usage message reasoning tool-start tool-complete '
    + 'step-start context message-start message-delta usage message idle');
  const events = mapped(f.events);
  const start = events.find((e) => e.type === 'tool-start');
  assert.equal(start.toolName, 'view');
  assert.equal(start.title, 'Viewing file');
  assert.deepEqual(Object.keys(start.arguments), ['path']);
  const complete = events.find((e) => e.type === 'tool-complete');
  assert.equal(complete.toolCallId, start.toolCallId);
  assert.equal(complete.success, false);
  assert.equal(complete.errorCode, 'denied');
  assert.match(complete.errorMessage, /Tools are not available in this Obsidian plugin/);
  const context = events.find((e) => e.type === 'context');
  assert.ok(context.currentTokens > 0 && context.tokenLimit > context.currentTokens);
});

test('every mapped event has a time from the CLI\'s timestamp', () => {
  const f = fixture('denied-tool');
  for (const [i, e] of f.events.entries()) {
    const m = mapSessionEvent(e, () => -1);
    if (m) assert.equal(m.at, Date.parse(e.timestamp), `event ${i} (${e.type})`);
  }
});

test('sub-agent: the task call, the sub-agent\'s own events with agentId, its end, then the task result', () => {
  const f = fixture('subagent');
  assert.equal(shape(f.events),
    'user-turn step-start context usage message tool-start subagent-start step-start@sub context@sub usage@sub message@sub '
    + 'subagent-end tool-complete step-start context message-start message-delta usage message idle');
  const events = mapped(f.events);
  const task = events.find((e) => e.type === 'tool-start');
  assert.equal(task.toolName, 'task');
  const started = events.find((e) => e.type === 'subagent-start');
  assert.equal(started.toolCallId, task.toolCallId);
  assert.equal(started.agentId, undefined, 'the start belongs where its task call is');
  assert.equal(started.name, 'general-purpose');
  assert.equal(started.displayName, 'prime-lister');
  const own = events.filter((e) => e.agentId === started.childAgentId);
  assert.ok(own.some((e) => e.type === 'message'), 'the sub-agent\'s message carries its agentId');
  const ended = events.find((e) => e.type === 'subagent-end');
  assert.equal(ended.outcome, 'completed');
  assert.equal(ended.toolCallId, task.toolCallId);
  assert.equal(ended.agentId, undefined);
});

test('todos: sql tool calls and todos-changed; reasoning: reasoning deltas and the full reasoning', () => {
  const todos = mapped(fixture('todos').events);
  assert.ok(todos.filter((e) => e.type === 'todos-changed').length >= 3);
  assert.ok(todos.filter((e) => e.type === 'tool-start').every((e) => e.toolName === 'sql'));
  assert.ok(todos.some((e) => e.type === 'intent'), 'intent is mapped (empty text in the probe)');

  const reasoning = mapped(fixture('reasoning').events);
  const deltas = reasoning.filter((e) => e.type === 'reasoning-delta');
  assert.ok(deltas.length > 10);
  const full = reasoning.find((e) => e.type === 'reasoning');
  assert.equal(full.reasoningId, deltas[0].reasoningId);
  assert.equal(full.content.length, deltas.reduce((n, d) => n + d.delta.length, 0));
});

test('question without a handler: no question event, the turn ends with idle', () => {
  const events = mapped(fixture('question').events);
  assert.equal(events[events.length - 1].type, 'idle');
  assert.ok(!fixture('question').events.some((e) => e.type === 'user_input.requested'));
});

test('model.*, streaming_delta and permission events are not mapped', () => {
  for (const type of ['model.telemetry', 'assistant.streaming_delta', 'assistant.tool_call_delta', 'permission.requested', 'permission.completed', 'user_input.requested', 'assistant.turn_end', 'session.mcp_servers_loaded']) {
    assert.equal(mapSessionEvent({ type, data: {} }), null, type);
  }
});

test('a sub-agent\'s session.idle, session.error and todos_changed are not mapped', () => {
  for (const type of ['session.idle', 'session.error', 'session.todos_changed']) {
    assert.equal(mapSessionEvent({ type, data: { message: 'x' }, agentId: 'child' }), null, type);
  }
});

test('MCP tool: the display name is the server; the shell command is read from shellToolInfo', () => {
  const mcp = mapSessionEvent({ type: 'tool.execution_start', data: { toolCallId: 'a', toolName: 'search', mcpServerName: 'kb', mcpServerDisplayName: 'Knowledge base', mcpToolName: 'search' } });
  assert.equal(mcp.mcpServer, 'Knowledge base');
  const shell = mapSessionEvent({ type: 'tool.execution_start', data: { toolCallId: 'b', toolName: 'bash', arguments: { command: 'ls' }, shellToolInfo: { displayCommand: 'ls -la', hasWriteFileRedirection: false, possiblePaths: [] } } });
  assert.equal(shell.command, 'ls -la');
});

test('SdkSession: a dropped type arrives as activity, and is logged once per type at debug', () => {
  const { logger, entries } = recordingLogger();
  const handlers = [];
  const sdk = { on: (h) => { handlers.push(h); return () => {}; }, send: async () => 'id', abort: async () => {}, disconnect: async () => {}, rpc: { plan: { readSqlTodosWithDependencies: async () => ({ rows: [] }) } } };
  const session = new SdkSession(sdk, logger.forSource('chat-session'), () => 42);
  const got = [];
  session.on((e) => got.push(e));
  handlers[0]({ type: 'model.telemetry', data: {} });
  handlers[0]({ type: 'model.telemetry', data: {} });
  handlers[0]({ type: 'session.idle', data: {} });
  assert.deepEqual(got, [{ type: 'activity', at: 42 }, { type: 'activity', at: 42 }, { type: 'idle', at: 42 }]);
  const lines = entries.filter((e) => e.text.startsWith('Dropped SDK event type'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'debug');
  assert.equal(lines[0].source, 'chat-session');
  assert.match(lines[0].text, /model\.telemetry/);
});

test('hook.start and hook.end events carrying the reminder map to no turn event, and the session shows them as activity only (note-link-guidance 3.4)', () => {
  const REMINDER = 'Reminder: write every note you mention as its wikilink from the vault tools, e.g. [[Projects/Plan]], never as a path or in backticks.';
  const start = { type: 'hook.start', data: { hookInvocationId: 'h1', hookType: 'userPromptSubmitted', input: { prompt: 'What is in [[Plan]]?' } } };
  const end = { type: 'hook.end', data: { hookInvocationId: 'h1', hookType: 'userPromptSubmitted', success: true, output: { additionalContext: REMINDER } } };
  assert.equal(mapSessionEvent(start), null);
  assert.equal(mapSessionEvent(end), null);
  const { logger, entries } = recordingLogger();
  const handlers = [];
  const sdk = { on: (h) => { handlers.push(h); return () => {}; }, send: async () => 'id', abort: async () => {}, disconnect: async () => {}, rpc: { plan: { readSqlTodosWithDependencies: async () => ({ rows: [] }) } } };
  const session = new SdkSession(sdk, logger.forSource('chat-session'), () => 7);
  const got = [];
  session.on((e) => got.push(e));
  handlers[0](start);
  handlers[0](end);
  assert.deepEqual(got, [{ type: 'activity', at: 7 }, { type: 'activity', at: 7 }], 'no text, no user message, no tool event');
  assert.ok(!JSON.stringify(got).includes('Reminder'), 'the reminder text reaches no event');
  assert.ok(!JSON.stringify(entries).includes('Reminder: write'), 'nor a log line');
});

test('readTodos: rows are read; an unknown status is pending; a bad shape or a failing call is TodosUnavailable', async () => {
  const f = fixture('todos');
  assert.deepEqual(readTodoRows(f.todos).map((t) => [t.id, t.status]), f.todos.rows.map((r) => [r.id, r.status]));
  assert.equal(readTodoRows({ rows: [{ id: 'a', title: 'A', status: 'blocked' }] })[0].status, 'pending');
  assert.throws(() => readTodoRows({ items: [] }), (e) => e.name === 'TodosUnavailable' && /keys: items/.test(e.message));
  assert.throws(() => readTodoRows({ rows: [{ title: 'no id' }] }), { name: 'TodosUnavailable' });

  const { logger } = recordingLogger();
  const failing = new SdkSession({ on: () => () => {}, send: async () => 0, abort: async () => {}, disconnect: async () => {},
    rpc: { plan: { readSqlTodosWithDependencies: async () => { throw new Error('Unhandled method session.plan.readSqlTodosWithDependencies'); } } } },
  logger.forSource('chat-session'));
  await assert.rejects(failing.readTodos(), { name: 'TodosUnavailable' });
});

// ── Endings (tool-block-outcomes design.md, Decision 4) ──

const { PermissionBroker } = loadSource('core/permissions/broker.ts');
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');
const { EndingsSink } = loadSource('adapters/sdk/plugin-tools.ts', { '@microsoft/copilot-sdk': {} });

function endingSession() {
  const { logger } = recordingLogger();
  const log = logger.forSource('chat-session');
  const sdk = { on: () => () => {}, send: async () => 'id', abort: async () => {}, disconnect: async () => {}, rpc: { plan: { readSqlTodosWithDependencies: async () => ({ rows: [] }) } } };
  const broker = new PermissionBroker({ kind: 'chat', rules: new ToolRuleRegistry(), log: logger.forSource('tool-permissions'), now: () => 0 });
  const endings = new EndingsSink(log);
  const session = new SdkSession(sdk, log, () => 42, broker, endings);
  const got = [];
  const off = session.on((e) => got.push(e));
  return { session, broker, endings, got, off };
}

test('SdkSession: the broker\'s ended becomes tool-ending with the same fields', async () => {
  const { broker, got } = endingSession();
  await broker.handle({ requestId: 'r1', toolCallId: 'c1', kind: 'shell', rawKind: 'shell', toolName: 'bash' });
  assert.deepEqual(got, [{
    type: 'tool-ending', at: 42, toolCallId: 'c1', kind: 'shell', ending: 'denied-policy', reason: 'not allowed: excluded tool',
    reasonCode: 'excluded', detail: 'This tool is not available in this Obsidian plugin. Answer without it, and tell the user if the request needs it.',
  }]);
});

test('SdkSession: an ended without a tool call id is dropped', async () => {
  const { broker, got } = endingSession();
  await broker.handle({ requestId: 'r1', kind: 'shell', rawKind: 'shell', toolName: 'bash' });
  broker.noteHookDecision('task', 'deny');
  assert.deepEqual(got, []);
});

test('SdkSession: a plugin tool\'s ending becomes tool-ending (custom-tool); unsubscribing stops both', () => {
  const { endings, broker, got, off } = endingSession();
  endings.report({ toolCallId: 'c2', info: { ending: 'refused', reason: 'refused: config', detail: 'd' }, reasonCode: 'refused' });
  assert.deepEqual(got, [{ type: 'tool-ending', at: 42, toolCallId: 'c2', kind: 'custom-tool', ending: 'refused', reason: 'refused: config', reasonCode: 'refused', detail: 'd' }]);
  off();
  endings.report({ toolCallId: 'c3', info: { ending: 'failed', reason: 'x' }, reasonCode: 'tool-failed' });
  broker.noteHookDecision('task', 'deny', 'c4');
  assert.equal(got.length, 1);
});

test('SdkSession: its id is the SDK session id (conversation-store, Decision 8)', () => {
  const { logger } = recordingLogger();
  const sdk = { sessionId: 'sess-4f0c', on: () => () => {}, send: async () => 'id', abort: async () => {}, disconnect: async () => {}, rpc: { plan: { readSqlTodosWithDependencies: async () => ({ rows: [] }) } } };
  assert.equal(new SdkSession(sdk, logger.forSource('chat-session')).id, 'sess-4f0c');
});

// message-edit (task 2.1, design.md Decision 2): the main agent's user.message is the `user-turn` event.
test('user-turn (message-edit): the main agent\'s user.message with an id maps to user-turn with that id', () => {
  const m = mapSessionEvent({ type: 'user.message', id: 'evt-1', timestamp: '2026-11-30T23:30:05.688Z', data: {} });
  assert.equal(m.type, 'user-turn');
  assert.equal(m.eventId, 'evt-1');
  assert.equal(m.at, Date.parse('2026-11-30T23:30:05.688Z'));
  assert.equal(m.agentId, undefined);
});

test('user-turn (message-edit): a user.message without an id, with an empty id or from a sub-agent stays unmapped', () => {
  assert.equal(mapSessionEvent({ type: 'user.message', data: {} }), null);
  assert.equal(mapSessionEvent({ type: 'user.message', id: '', data: {} }), null);
  assert.equal(mapSessionEvent({ type: 'user.message', id: 'evt-2', agentId: 'sub-1', data: {} }), null);
});

test('user-turn (message-edit): the recorded fixtures give one user-turn for the main agent, none for a sub-agent', () => {
  const f = fixture('subagent');
  const turns = mapped(f.events).filter((e) => e.type === 'user-turn');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].eventId, f.events.find((e) => e.type === 'user.message' && !e.agentId).id);
});

// message-edit (task 3.1, design.md Decision 3): rewindTo calls history.rewind in conversation mode and hands back the answer's fields.
test('rewindTo: calls history.rewind with the event id in conversation mode and returns the outcome, events removed and error', async () => {
  const { logger } = recordingLogger();
  const calls = [];
  const answers = [
    { outcome: 'success', eventsRemoved: 7, restoredFiles: [], skippedFiles: [] },
    { outcome: 'checkpoint-cleanup-failed', eventsRemoved: 3, error: 'disk', restoredFiles: [], skippedFiles: [] },
    { outcome: 'session-busy', restoredFiles: [], skippedFiles: [] },
  ];
  const sdk = {
    on: () => () => {}, send: async () => 0, abort: async () => {}, disconnect: async () => {},
    rpc: { plan: {}, history: { rewind: async (params) => { calls.push(params); return answers.shift(); } } },
  };
  const session = new SdkSession(sdk, logger.forSource('chat-session'));
  assert.deepEqual(await session.rewindTo('evt-1'), { outcome: 'success', eventsRemoved: 7 });
  assert.deepEqual(await session.rewindTo('evt-2'), { outcome: 'checkpoint-cleanup-failed', eventsRemoved: 3, error: 'disk' });
  assert.deepEqual(await session.rewindTo('evt-3'), { outcome: 'session-busy' });
  assert.deepEqual(calls, [
    { eventId: 'evt-1', mode: 'conversation' }, { eventId: 'evt-2', mode: 'conversation' }, { eventId: 'evt-3', mode: 'conversation' },
  ]);
});

test('rewindTo: an answer without an outcome has outcome "unknown"; an RPC rejection rejects', async () => {
  const { logger } = recordingLogger();
  let answer = {};
  const sdk = {
    on: () => () => {}, send: async () => 0, abort: async () => {}, disconnect: async () => {},
    rpc: { plan: {}, history: { rewind: async () => { if (answer instanceof Error) throw answer; return answer; } } },
  };
  const session = new SdkSession(sdk, logger.forSource('chat-session'));
  assert.deepEqual(await session.rewindTo('e'), { outcome: 'unknown' });
  answer = null;
  assert.deepEqual(await session.rewindTo('e'), { outcome: 'unknown' });
  answer = new Error('Unhandled method session.history.rewind');
  await assert.rejects(session.rewindTo('e'), /Unhandled method/);
});

// gap-cleanup-2 task 4.1: session.error carries the CLI's errorType and errorCode.
test('session.error maps its message, errorType and errorCode (the recorded no-response payload has a type and no code)', () => {
  const recorded = { type: 'session.error', data: { errorType: 'query', message: 'No response was returned. Send your message again to retry.' } };
  assert.deepEqual(mapSessionEvent(recorded, () => 0), {
    type: 'error', at: 0, message: 'No response was returned. Send your message again to retry.', errorType: 'query',
  });
  const withCode = mapSessionEvent({ type: 'session.error', data: { errorType: 'query', errorCode: 'E42', message: 'x' } }, () => 0);
  assert.equal(withCode.errorType, 'query');
  assert.equal(withCode.errorCode, 'E42');
});

test('session.error: an empty or non-string errorType and errorCode are left out; a missing message is "Unknown error"', () => {
  const event = mapSessionEvent({ type: 'session.error', data: { errorType: '', errorCode: 7 } }, () => 0);
  assert.deepEqual(event, { type: 'error', at: 0, message: 'Unknown error' });
});

// ── vault-skills: a message that runs a skill, and reload ──
function skillSdk(answer) {
  const world = { sent: [], invoked: [], reloads: 0, aborted: 0 };
  world.sdk = {
    on: () => () => {}, send: async (options) => { world.sent.push(options); return 'id'; }, abort: async () => { world.aborted++; }, disconnect: async () => {},
    rpc: { plan: {}, history: {}, skills: { reload: async () => { world.reloads++; } }, commands: { invoke: async (params) => { world.invoked.push(params); return answer(); } } },
  };
  const { logger, entries } = recordingLogger();
  return { ...world, world, entries, session: new SdkSession(world.sdk, logger.forSource('chat-session')) };
}
const INVOCATION = { name: 'wiki-ingest', input: 'SECRET input', context: 'CONTEXT' };

test('send with a skill: invokes the command and sends its prompt followed by the context part', async () => {
  const { session, world } = skillSdk(() => ({ kind: 'agent-prompt', prompt: 'SECRET expanded' }));
  await session.send({ prompt: '/wiki-ingest SECRET input', skill: INVOCATION });
  await session.send({ prompt: 'x', skill: { ...INVOCATION, context: '' } });
  assert.deepEqual(world.invoked[0], { name: 'wiki-ingest', input: 'SECRET input' });
  assert.deepEqual(world.sent, [{ prompt: 'SECRET expanded\n\nCONTEXT' }, { prompt: 'SECRET expanded' }]);
});

test('send with a skill: another result or a rejection fails with one error line without input or prompt', async () => {
  for (const [answer, kind] of [[() => ({ kind: 'text', text: 'SECRET' }), 'text'], [() => { throw new Error('nope'); }, 'rejected']]) {
    const { session, world, entries } = skillSdk(answer);
    await assert.rejects(session.send({ prompt: 'p', skill: INVOCATION }), /^Error: Copilot could not run the skill \/wiki-ingest\.$/);
    assert.deepEqual(world.sent, []);
    const errors = entries.filter((e) => e.level === 'error');
    assert.equal(errors.length, 1);
    assert.ok(errors[0].text.startsWith(`Skill command failed {"name":"wiki-ingest","kind":"${kind}"}`), errors[0].text);
    assert.ok(!errors[0].text.includes('SECRET'));
  }
});

test('send with a skill: stopped while the command runs, nothing is sent; reloadSkills calls the reload', async () => {
  let release;
  const { session, world } = skillSdk(() => new Promise((resolve) => { release = resolve; }));
  const sending = session.send({ prompt: 'p', skill: INVOCATION });
  await session.abort();
  release({ kind: 'agent-prompt', prompt: 'x' });
  await sending;
  assert.deepEqual(world.sent, []);
  await session.reloadSkills();
  assert.equal(world.reloads, 1);
});

// ── skill loads (skill-tool 3.1) ──
test('skill.invoked maps to activity for every trigger, and is logged without the skill text, arguments, tools or path', () => {
  const { logger, entries } = recordingLogger('debug');
  const handlers = [];
  const sdk = { on: (h) => { handlers.push(h); return () => {}; }, send: async () => 'id', abort: async () => {}, disconnect: async () => {}, rpc: { plan: { readSqlTodosWithDependencies: async () => ({ rows: [] }) } } };
  const session = new SdkSession(sdk, logger.forSource('chat-session'), () => 42);
  const got = [];
  session.on((e) => got.push(e));
  const data = (trigger) => ({ name: 'wiki-ingest', trigger, content: 'SECRET body', arguments: 'SECRET args', allowedTools: ['SECRET_tool'], path: '/SECRET/path', description: 'SECRET description' });
  for (const trigger of ['user-invoked', 'agent-invoked', 'context-load']) handlers[0]({ type: 'skill.invoked', data: data(trigger) });
  handlers[0]({ type: 'skill.invoked', data: data('agent-invoked'), agentId: 'agent-1' });
  assert.deepEqual(got, [...Array(3).fill({ type: 'activity', at: 42 }), { type: 'activity', at: 42, agentId: 'agent-1' }]);
  assert.deepEqual(entries.map((e) => [e.source, e.level, e.text]), [
    ['chat-session', 'debug', 'Skill loaded {"name":"wiki-ingest","trigger":"user-invoked"}'],
    ['chat-session', 'debug', 'Skill loaded {"name":"wiki-ingest","trigger":"agent-invoked"}'],
    ['chat-session', 'debug', 'Skill loaded {"name":"wiki-ingest","trigger":"context-load"}'],
    ['chat-session', 'debug', 'Skill loaded {"name":"wiki-ingest","trigger":"agent-invoked","agent":"agent-1"}'],
  ]);
  assert.ok(!JSON.stringify(entries).includes('SECRET'));
});
