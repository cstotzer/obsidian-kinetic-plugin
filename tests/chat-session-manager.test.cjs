// The chat session manager's turn log points and todo reads (chat-transcript,
// design.md Decisions 8 and 12), with the recording logger and fake sessions.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { fakeSession, mapSessionEvent } = require('./helpers/fake-session.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const { ChatSessionManager, CHAT_SYSTEM_MESSAGE } = loadSource('core/chat-session/session-manager.ts');
const { TodoTracker } = loadSource('core/chat-session/todos.ts');
const { TodosUnavailable } = loadSource('core/ports/copilot-session.ts');

const flush = () => new Promise((resolve) => setImmediate(resolve));
const thread = (id = 't1') => ({ id, model: 'auto', messages: [], created: 0, updated: 0 });

function setup(options = {}) {
  const { logger, entries } = recordingLogger();
  const sessions = [];
  const runtime = {
    beginActivity: () => () => {},
    created: [],
    createSession: async (sessionOptions) => {
      runtime.created.push(sessionOptions);
      if (runtime.createError) throw runtime.createError;
      const s = fakeSession(options.session);
      sessions.push(s);
      return s;
    },
    /** Resumed sessions as [id, options] (conversation-resume). */
    resumed: [],
    resumeSession: async (id, sessionOptions) => {
      runtime.resumed.push([id, sessionOptions]);
      if (runtime.resumeError) throw runtime.resumeError;
      const s = fakeSession({ ...options.session, id });
      sessions.push(s);
      return s;
    },
  };
  let now = 1000;
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), {
    timers: options.timers ?? fakeTimers(),
    now: () => now,
    onTodos: options.onTodos,
    ...(options.systemMessage ? { systemMessage: options.systemMessage } : {}),
    ...(options.tools ? { tools: options.tools } : {}),
    ...(options.agents ? { agents: options.agents } : {}),
    ...(options.agentsSettled ? { agentsSettled: options.agentsSettled } : {}),
    ...(options.agentBuiltinTools ? { agentBuiltinTools: options.agentBuiltinTools } : {}),
    ...(options.onSessionCreated ? { onSessionCreated: options.onSessionCreated } : {}),
    ...(options.turnNotes ? { turnNotes: options.turnNotes } : {}),
    ...(options.linkReminder ? { linkReminder: options.linkReminder } : {}),
    ...(options.instructions ? { instructions: asSets(options.instructions) } : {}),
    ...(options.onInstructionsLeftOut ? { onInstructionsLeftOut: options.onInstructionsLeftOut } : {}),
    ...(options.instructionChanges ? { instructionChanges: options.instructionChanges } : {}),
    ...(options.onInstructionNotes ? { onInstructionNotes: options.onInstructionNotes } : {}),
    ...(options.agentSnapshot ? { agentSnapshot: options.agentSnapshot } : {}),
    ...(options.agentFolders ? { agentFolders: options.agentFolders } : {}),
    ...(options.skills ? { skills: options.skills } : {}),
    ...(options.skillsChanged ? { skillsChanged: options.skillsChanged } : {}),
    ...(options.agentLog ? { agentLog: options.agentLog } : {}),
    ...(options.models ? { models: options.models } : {}),
    ...(options.onAgentFallback ? { onAgentFallback: options.onAgentFallback } : {}),
    ...(options.onThreadChanged ? { onThreadChanged: options.onThreadChanged } : {}),
    ...(options.agentLog ? { agentLog: options.agentLog } : {}),
  });
  return { manager, sessions, runtime, entries, logger, advance: (ms) => { now += ms; } };
}

/** A provider of one InstructionNotes value is a provider of sets (instruction-applies-to): no note agent has notes of its own. */
const asSets = (provider) => async (request) => {
  const result = await provider(request);
  return result && 'selected' in result ? result : { selected: result, agents: {} };
};

/** Plays a fixture's SDK events into the session (as the CLI would). */
function play(session, name) {
  for (const e of require(`./fixtures/turn-events/${name}.json`).events) {
    const mapped = mapSessionEvent(e) ?? { type: 'activity', at: 0 };
    session.emitEvent(mapped);
  }
}

/** Plays a fixture, sending `before(toolCallId)` events just before each CLI tool end (as a live session sends the broker's). */
function playWith(session, name, before) {
  for (const e of require(`./fixtures/turn-events/${name}.json`).events) {
    if (e.type === 'tool.execution_complete') for (const extra of before(e.data.toolCallId)) session.emitEvent(extra);
    session.emitEvent(mapSessionEvent(e) ?? { type: 'activity', at: 0 });
  }
}

const policyDenial = (toolCallId) => ({ type: 'tool-ending', toolCallId, kind: 'read', ending: 'denied-policy', reason: 'not allowed: excluded tool', reasonCode: 'excluded', detail: 'Not allowed.', at: 0 });

test('log: a turn with a denied call logs its start and end at info with duration, tool calls and denied calls, and no text', async () => {
  const { manager, sessions, entries, advance } = setup();
  const turn = manager.sendMessage(thread(), 'SECRET PROMPT TEXT', () => {});
  await flush();
  advance(4200);
  // A live session sends the broker's ending (denied by policy) before the CLI's end (turn-end-fixes, task 3.1).
  playWith(sessions[0], 'denied-tool', (id) => [policyDenial(id)]);
  await turn;
  const info = entries.filter((e) => e.level === 'info' && e.source === 'chat-session');
  assert.equal(info.length, 2);
  assert.match(info[0].text, /^Turn started/);
  assert.match(info[0].text, /t1/);
  assert.match(info[1].text, /^Turn ended: completed, 4200 ms, 1 tool call, 1 denied, tokens \d+ in \/ \d+ out$/);
  for (const line of info) {
    assert.ok(!line.text.includes('SECRET PROMPT TEXT'));
    assert.ok(!/xxxxx/.test(line.text), 'no placeholder text of the reply');
  }
});

// turn-end-fixes task 1.1: baseline for "Chat turns are logged without their
// content", scenario "A turn at level info", as a live session sends it.
test('log: a policy denial (broker tool-ending before the CLI\'s denied end) logs "1 tool call, 1 denied"', async () => {
  const { manager, sessions, entries } = setup();
  const turn = manager.sendMessage(thread(), 'p', () => {});
  await flush();
  playWith(sessions[0], 'denied-tool', (id) => [policyDenial(id)]);
  await turn;
  const end = entries.find((e) => e.level === 'info' && e.source === 'chat-session' && e.text.startsWith('Turn ended'));
  assert.match(end.text, /, 1 tool call, 1 denied(,|$)/);
});

// turn-end-fixes task 3.1: requirement "The turn log counts a call as its
// block shows it" (Decisions 2 and 3).
async function turnEndLine(events) {
  const { manager, sessions, entries, advance } = setup();
  const turn = manager.sendMessage(thread(), 'p', () => {});
  await flush();
  advance(4200);
  for (const e of events) sessions[0].emitEvent(e);
  sessions[0].emit('session.idle');
  await turn;
  const lines = entries.filter((e) => e.text.startsWith('Turn ended'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'info');
  assert.equal(lines[0].source, 'chat-session');
  return lines[0].text;
}
const start = (id, toolName = 'web_fetch') => ({ type: 'tool-start', toolCallId: id, toolName, at: 0 });
const cliDenied = (id) => ({ type: 'tool-complete', toolCallId: id, success: false, errorCode: 'denied', errorMessage: 'Denied: SECRET CLI TEXT', at: 0 });

test('log: a user denial, a refusal and a success log "3 tool calls, 1 denied, 1 refused", with no reason or detail text', async () => {
  const text = await turnEndLine([
    start('c1'),
    { type: 'permission-request', requestId: 'r1', toolCallId: 'c1', card: { kind: 'url', title: 'Fetch' }, at: 0 },
    { type: 'permission-resolved', requestId: 'r1', toolCallId: 'c1', outcome: 'denied-user', comment: 'SECRET COMMENT', at: 0 },
    cliDenied('c1'),
    start('c2', 'vault_create_note'),
    { type: 'tool-ending', toolCallId: 'c2', kind: 'custom-tool', ending: 'refused', reason: 'refused: config', reasonCode: 'refused', detail: 'SECRET DETAIL', at: 0 },
    { type: 'tool-complete', toolCallId: 'c2', success: false, errorMessage: 'refused: config', at: 0 },
    start('c3', 'view'),
    { type: 'tool-complete', toolCallId: 'c3', success: true, output: 'SECRET OUTPUT', at: 0 },
  ]);
  assert.equal(text, 'Turn ended: completed, 4200 ms, 3 tool calls, 1 denied, 1 refused');
  assert.ok(!/SECRET|denied by you|config/.test(text));
});

test('log: a cancelled card (denied-stopped, then the CLI\'s denied) logs "0 denied" and no refused field', async () => {
  const text = await turnEndLine([
    start('c1'),
    { type: 'permission-request', requestId: 'r1', toolCallId: 'c1', card: { kind: 'url', title: 'Fetch' }, at: 0 },
    { type: 'permission-resolved', requestId: 'r1', toolCallId: 'c1', outcome: 'denied-stopped', at: 0 },
    cliDenied('c1'),
  ]);
  assert.equal(text, 'Turn ended: completed, 4200 ms, 1 tool call, 0 denied');
});

test('log: a bare CLI denied with no strong ending counts as neither denied nor refused', async () => {
  const text = await turnEndLine([start('c1'), cliDenied('c1')]);
  assert.equal(text, 'Turn ended: completed, 4200 ms, 1 tool call, 0 denied');
});

test('log: failed calls (a card that could not be shown, a plugin failure) count as neither denied nor refused', async () => {
  const text = await turnEndLine([
    start('c1'),
    { type: 'permission-request', requestId: 'r1', toolCallId: 'c1', card: { kind: 'url', title: 'Fetch' }, at: 0 },
    { type: 'permission-resolved', requestId: 'r1', toolCallId: 'c1', outcome: 'denied-error', at: 0 },
    cliDenied('c1'),
    start('c2', 'vault_create_note'),
    { type: 'tool-ending', toolCallId: 'c2', kind: 'custom-tool', ending: 'failed', reason: 'failed: plugin error', reasonCode: 'plugin-error', detail: 'SECRET DETAIL', at: 0 },
    cliDenied('c2'),
  ]);
  assert.equal(text, 'Turn ended: completed, 4200 ms, 2 tool calls, 0 denied');
});

test('log: event counts at turn end and tool start and end at debug', async () => {
  const { manager, sessions, entries } = setup();
  const turn = manager.sendMessage(thread(), 'p', () => {});
  await flush();
  play(sessions[0], 'denied-tool');
  await turn;
  const debug = entries.filter((e) => e.level === 'debug' && e.source === 'chat-session');
  const counts = debug.find((e) => e.text.startsWith('Turn events'));
  assert.match(counts.text, /"tool-start":1/);
  assert.match(counts.text, /"message-delta":\d+/);
  assert.ok(debug.some((e) => e.text.startsWith('Tool started') && /"tool":"view"/.test(e.text)));
  assert.ok(debug.some((e) => e.text.startsWith('Tool ended') && /"code":"denied"/.test(e.text)));
});

test('log: a registered secret inside a tool argument is masked in the debug line', async () => {
  const { manager, sessions, entries, logger } = setup();
  logger.addSecret('hunter2-very-secret');
  const turn = manager.sendMessage(thread(), 'p', () => {});
  await flush();
  sessions[0].emit('tool.execution_start', { toolCallId: 'c', toolName: 'bash', arguments: { command: 'curl -u me:hunter2-very-secret x' } });
  sessions[0].emit('tool.execution_complete', { toolCallId: 'c', success: false, error: { code: 'denied', message: 'no' } });
  sessions[0].emit('session.idle');
  await turn;
  const line = entries.find((e) => e.text.startsWith('Tool started'));
  assert.ok(line);
  assert.ok(!line.text.includes('hunter2-very-secret'));
});

test('onEvent gets every event of the turn', async () => {
  const { manager, sessions } = setup();
  const types = [];
  const turn = manager.sendMessage(thread(), 'p', (e) => types.push(e.type));
  await flush();
  sessions[0].emit('assistant.message_delta', { messageId: 'm', deltaContent: 'x' });
  sessions[0].emit('session.idle');
  await turn;
  assert.deepEqual(types, ['message-delta', 'idle']);
});

test('todos: a change during the turn reads the list, and once more at the end; the list reaches onTodos', async () => {
  const lists = [];
  const items = [{ id: 'a', title: 'A', status: 'pending' }];
  const { manager, sessions } = setup({ session: { todos: () => items }, onTodos: (id, list) => lists.push([id, list]) });
  const turn = manager.sendMessage(thread(), 'p', () => {});
  await flush();
  sessions[0].emit('session.todos_changed');
  await manager.todosSettled('t1');
  sessions[0].emit('session.idle');
  await turn;
  await manager.todosSettled('t1');
  assert.equal(sessions[0].todoReads, 2);
  assert.deepEqual(lists.at(-1), ['t1', items]);
  assert.deepEqual(manager.todos('t1'), items);
});

test('todos: a turn without changes reads nothing', async () => {
  const { manager, sessions } = setup();
  const turn = manager.sendMessage(thread(), 'p', () => {});
  await flush();
  sessions[0].emit('session.idle');
  await turn;
  assert.equal(sessions[0].todoReads, 0);
});

// ── TodoTracker ──────────────────────────────────────────────────────────────

function tracker(readTodos, hidden) {
  const { logger, entries } = recordingLogger();
  const changes = [];
  const t = new TodoTracker({ readTodos }, logger.forSource('chat-session'), (items) => changes.push(items), () => 0, hidden);
  return { t, entries, changes };
}

test('TodoTracker: three changes in a row give at most two reads (one in flight, one queued)', async () => {
  let reads = 0;
  let release;
  const { t } = tracker(() => { reads++; return new Promise((resolve) => { release = () => resolve([]); }); });
  void t.changed();
  void t.changed();
  void t.changed();
  assert.equal(reads, 1);
  release();
  await flush();
  assert.equal(reads, 2);
  release();
  await t.settled();
  assert.equal(reads, 2);
});

test('TodoTracker: a failure hides the list for the session with one warn line; later changes read nothing', async () => {
  let reads = 0;
  const { t, entries, changes } = tracker(async () => { reads++; throw new TodosUnavailable('unexpected answer (keys: items)'); });
  await t.changed();
  await t.changed();
  assert.equal(reads, 1);
  assert.deepEqual(changes, [null]);
  assert.equal(t.available, false);
  assert.deepEqual(t.current, []);
  const warns = entries.filter((e) => e.level === 'warn');
  assert.equal(warns.length, 1);
  assert.match(warns[0].text, /^Todo list unavailable for this session/);
  assert.match(warns[0].text, /keys: items/);
});

test('TodoTracker: each read is logged at debug with the number of rows, shown and hidden, not their titles or ids', async () => {
  const { t, entries } = tracker(async () => [todo('secret-id', 'done', 'Private title')]);
  await t.changed();
  const line = entries.find((e) => e.text.startsWith('Todos read'));
  assert.equal(line.level, 'debug');
  assert.equal(line.source, 'chat-session');
  assert.equal(line.text, 'Todos read {"rows":1,"shown":1,"hidden":0,"ms":0}');
  t.sweep('turn-start');
  await t.changed();
  assert.equal(entries.filter((e) => e.text.startsWith('Todos read')).at(-1).text, 'Todos read {"rows":1,"shown":0,"hidden":1,"ms":0}');
});

// ── The sweep of a finished list (todo-list-scope 1.2, 1.3) ──────────────────

function todo(id, status = 'done', title = `Step ${id}`) {
  return { id, title, status };
}

const hideLines = (entries) => entries.filter((e) => e.text.startsWith('Finished todo list hidden'));

/** A tracker whose reads wait until the test answers them, in order. */
function heldTracker() {
  const waiting = [];
  const parts = tracker(() => new Promise((resolve, reject) => waiting.push({ resolve, reject })));
  const answer = async (rows) => {
    waiting.shift().resolve(rows);
    await flush();
  };
  return { ...parts, waiting, answer };
}

test('sweep: a list whose items are all done is hidden, and onChange gets []', async () => {
  const rows = [todo('a'), todo('b')];
  const { t, entries, changes } = tracker(async () => rows);
  await t.changed();
  t.sweep('turn-start');
  assert.deepEqual(changes, [rows, []]);
  assert.deepEqual(t.current, []);
  const [line, ...more] = hideLines(entries);
  assert.equal(more.length, 0);
  assert.equal(line.level, 'debug');
  assert.equal(line.source, 'chat-session');
  assert.equal(line.text, 'Finished todo list hidden {"rows":2,"reason":"turn-start"}');
});

test('sweep: a half-done list is kept in full and logs nothing', async () => {
  const rows = [todo('a'), todo('b', 'in_progress'), todo('c', 'pending')];
  const { t, entries, changes } = tracker(async () => rows);
  await t.changed();
  t.sweep('turn-start');
  assert.deepEqual(changes, [rows]);
  assert.deepEqual(t.current, rows);
  assert.equal(hideLines(entries).length, 0);
});

test('sweep: an empty list is not swept and logs nothing', async () => {
  const { t, entries, changes } = tracker(async () => []);
  await t.changed();
  t.sweep('turn-start');
  t.sweep('reopen');
  assert.deepEqual(changes, [[]]);
  assert.equal(hideLines(entries).length, 0);
});

test('sweep: at turn start with nothing read yet the next read is not swept (the turn\'s own list)', async () => {
  const rows = [todo('a')];
  const { t, entries } = tracker(async () => rows);
  t.sweep('turn-start');
  await t.changed();
  assert.deepEqual(t.current, rows);
  assert.equal(hideLines(entries).length, 0);
});

test('sweep: at reopen with nothing read yet the next read is swept, once, also when the turn start follows at once', async () => {
  for (const readFirst of [false, true]) {
    const { t, entries, changes, answer } = heldTracker();
    t.sweep('reopen');
    if (readFirst) void t.changed();
    t.sweep('turn-start');
    if (!readFirst) void t.changed();
    await answer([todo('a'), todo('b')]);
    assert.deepEqual(changes, [[]], `the old list never shows (${readFirst})`);
    assert.deepEqual(hideLines(entries).map((e) => e.text), ['Finished todo list hidden {"rows":2,"reason":"reopen"}']);
  }
});

test('sweep: during a read in flight it runs on that read; a read queued after it is filtered, not swept', async () => {
  const { t, entries, changes, answer } = heldTracker();
  void t.changed();
  t.sweep('turn-start');
  void t.changed();
  await answer([todo('a')]);
  await answer([todo('a'), todo('b')]);
  await t.settled();
  assert.deepEqual(changes, [[], [todo('b')]]);
  assert.equal(hideLines(entries).length, 1);
});

test('sweep: a read queued before it is filtered, not swept', async () => {
  const { t, entries, changes, answer } = heldTracker();
  void t.changed();
  void t.changed(); // queued before the sweep
  t.sweep('turn-start');
  await answer([todo('a'), todo('b', 'pending')]);
  await answer([todo('a'), todo('b')]);
  await t.settled();
  assert.deepEqual(changes.at(-1), [todo('a'), todo('b')]);
  assert.deepEqual(t.current, [todo('a'), todo('b')]);
  assert.equal(hideLines(entries).length, 0);
});

test('sweep: a new row after a sweep shows alone, and a shared hidden set carries to another tracker', async () => {
  let rows = [todo('a'), todo('b')];
  const hidden = new Set();
  const first = tracker(async () => rows, hidden);
  await first.t.changed();
  first.t.sweep('turn-start');
  rows = [...rows, todo('c', 'pending')];
  await first.t.changed();
  assert.deepEqual(first.t.current, [todo('c', 'pending')]);
  const second = tracker(async () => rows, hidden);
  await second.t.changed();
  assert.deepEqual(second.t.current, [todo('c', 'pending')]);
});

test('sweep: a hidden item taken up again shows, alone of the hidden ones, and leaves the hidden set', async () => {
  let rows = [todo('a'), todo('b'), todo('c')];
  const hidden = new Set();
  const { t, changes } = tracker(async () => rows, hidden);
  await t.changed();
  t.sweep('turn-start');
  rows = [todo('a'), todo('b', 'in_progress'), todo('c')];
  await t.changed();
  assert.deepEqual(changes.at(-1), [todo('b', 'in_progress')]);
  assert.deepEqual([...hidden].sort(), ['a', 'c']);
  rows = [todo('a'), todo('b'), todo('c')];
  await t.changed();
  assert.deepEqual(t.current, [todo('b')], 'done again, it shows until the next sweep');
});

test('sweep: a failed read drops a pending sweep and warns once as before', async () => {
  const { t, entries, changes, waiting } = heldTracker();
  void t.changed();
  t.sweep('turn-start');
  waiting.shift().reject(new TodosUnavailable('x'));
  await t.settled();
  t.sweep('turn-start');
  assert.deepEqual(changes, [null]);
  assert.equal(entries.filter((e) => e.level === 'warn').length, 1);
  assert.equal(hideLines(entries).length, 0);
});

test('a new session gets a new tracker: after a failure the next session reads again', async () => {
  let fail = true;
  const { manager, sessions } = setup({ session: { todos: () => { if (fail) throw new TodosUnavailable('x'); return []; } } });
  const t = thread();
  let turn = manager.sendMessage(t, 'p', () => {});
  await flush();
  sessions[0].emit('session.todos_changed');
  sessions[0].emit('session.idle');
  await turn;
  await manager.todosSettled('t1');
  assert.equal(sessions[0].todoReads, 1, 'disabled after the failure: no read at the end');

  await manager.closeSession('t1');
  fail = false;
  turn = manager.sendMessage(t, 'p', () => {});
  await flush();
  sessions[1].emit('session.todos_changed');
  sessions[1].emit('session.idle');
  await turn;
  await manager.todosSettled('t1');
  assert.ok(sessions[1].todoReads >= 1);
});

// ── Approval card answers (tool-permissions, task 5.2) ───────────────────────

test('answerPermission forwards a card\'s answer to the thread\'s session', async () => {
  const { manager, sessions } = setup();
  const turn = manager.sendMessage(thread(), 'hi', () => {});
  await flush();
  manager.answerPermission('t1', 'r1', { type: 'deny', comment: 'no' });
  assert.deepEqual(sessions[0].permissionAnswers, [['r1', { type: 'deny', comment: 'no' }]]);
  sessions[0].emit('session.idle');
  await turn;
});

test('answerPermission without a session for the thread does nothing and logs a warn', () => {
  const { manager, entries } = setup();
  manager.answerPermission('gone', 'r1', { type: 'allow-once' });
  const warn = entries.find((e) => e.level === 'warn');
  assert.match(warn.text, /Approval card answered, but its conversation has no session/);
});

test('system message: a created session is told to link the notes it mentions as wikilinks, and still to provide changed content (note-links)', async () => {
  const { logger } = recordingLogger();
  const options = [];
  const runtime = {
    beginActivity: () => () => {},
    createSession: async (o) => { options.push(o); return fakeSession(); },
  };
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), { timers: fakeTimers() });
  void manager.sendMessage(thread(), 'hi', () => {});
  await flush();
  const { systemMessage } = options[0];
  const { CHAT_NOTE_LINKS_INSTRUCTION } = loadSource('core/chat-session/session-manager.ts');
  assert.ok(systemMessage.endsWith(` ${CHAT_NOTE_LINKS_INSTRUCTION}`));
  assert.match(systemMessage, /provide the modified content/);
});

test('system message: the link rule is unconditional, one example, names the heading, block and alias forms, and forbids Markdown links to notes, in both messages (note-link-guidance)', async () => {
  const { CHAT_NOTE_LINKS_INSTRUCTION, CHAT_SYSTEM_MESSAGE_READ_WRITE, CHAT_SYSTEM_MESSAGE_READ_ONLY } = loadSource('core/chat-session/session-manager.ts');
  for (const message of [CHAT_SYSTEM_MESSAGE, CHAT_SYSTEM_MESSAGE_READ_WRITE, CHAT_SYSTEM_MESSAGE_READ_ONLY]) {
    assert.ok(message.includes(CHAT_NOTE_LINKS_INSTRUCTION), 'the sentence is in the message');
  }
  assert.ok(!/When you link/i.test(CHAT_NOTE_LINKS_INSTRUCTION), 'no condition');
  assert.match(CHAT_NOTE_LINKS_INSTRUCTION, /^Write every note you mention, anywhere in your reply, as an Obsidian wikilink with its full path from the vault root and without \.md/);
  assert.ok(CHAT_NOTE_LINKS_INSTRUCTION.includes('[[Projects/Plan]]'), 'the full-folder example');
  assert.ok(CHAT_NOTE_LINKS_INSTRUCTION.includes('[[Projects/Plan#Goals]]'), 'heading form');
  assert.match(CHAT_NOTE_LINKS_INSTRUCTION, /Never write Markdown links such as \[text\]\(#anchor\)/);
  assert.match(CHAT_NOTE_LINKS_INSTRUCTION, /exactly as written in the note/);
  assert.ok(CHAT_NOTE_LINKS_INSTRUCTION.includes('[[Projects/Plan#^block-id]]'), 'block form');
  assert.ok(CHAT_NOTE_LINKS_INSTRUCTION.includes('[[Projects/Plan|shown text]]'), 'alias form');
  assert.match(CHAT_NOTE_LINKS_INSTRUCTION, /but not inside a table/);
  assert.match(CHAT_NOTE_LINKS_INSTRUCTION, /never inside backticks or code/);
  assert.match(CHAT_NOTE_LINKS_INSTRUCTION, /Folders are not notes: write them as paths\.$/);
  assert.ok(!CHAT_NOTE_LINKS_INSTRUCTION.includes('[[Note'), 'no bare-name example');
});

test('system message: neither chat message holds a bare ![[Note]] or ![[Note#Heading]] embed example, so one link form shows (note-link-guidance)', () => {
  const { CHAT_SYSTEM_MESSAGE_READ_WRITE, CHAT_SYSTEM_MESSAGE_READ_ONLY, CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION } = loadSource('core/chat-session/session-manager.ts');
  for (const message of [CHAT_SYSTEM_MESSAGE_READ_WRITE, CHAT_SYSTEM_MESSAGE_READ_ONLY]) {
    assert.ok(!message.includes('![[Note]]') && !message.includes('![[Note#Heading]]'), 'no bare embed example');
    assert.ok(!/\[\[Note[\]#|^]/.test(message), 'no [[Note…]] example anywhere');
  }
  assert.ok(CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION.includes('Embed with ![[Projects/Plan]], ![[Projects/Plan#Goals]] or ![[image.png]].'));
});

test('the per-turn reminder holds the same example link as the rule, and is one short line (note-link-guidance)', () => {
  const { CHAT_NOTE_LINKS_INSTRUCTION, CHAT_NOTE_LINKS_REMINDER } = loadSource('core/chat-session/session-manager.ts');
  assert.equal(CHAT_NOTE_LINKS_REMINDER, 'Reminder: write every note you mention as its wikilink from the vault tools, e.g. [[Projects/Plan]], never as a path or in backticks.');
  assert.ok(CHAT_NOTE_LINKS_INSTRUCTION.includes('[[Projects/Plan]]') && CHAT_NOTE_LINKS_REMINDER.includes('[[Projects/Plan]]'));
  assert.ok(!CHAT_NOTE_LINKS_REMINDER.includes('\n'));
});

// ── Session options (vault-read-tools, task 1.1) ─────────────────────────────

const TODAYS_CHAT_SYSTEM_MESSAGE = 'You are a helpful AI assistant integrated into Obsidian. When helping users with their documents, provide suggestions, explanations, and content they can use. Never attempt to create, modify, or save files yourself - only provide the content or suggestions. If the user asks you to make changes to their document, provide the modified content that they can review and apply. '
  + 'Notes in this vault are Obsidian Flavored Markdown, not GitHub or plain Markdown, for everything you write into a note and for note content in a reply. Write a note\'s text as it should be saved, never wrapped in a ```markdown fence. Properties go in YAML frontmatter at the very top, between --- lines; tags and aliases are lists. Tags are #tag or #parent/child, without spaces. Embed with ![[Projects/Plan]], ![[Projects/Plan#Goals]] or ![[image.png]]. Callouts are > [!note] Title (or tip, warning, info; a - after the type folds it). Where they fit, use ==highlight==, %%comment%%, ^block-id at a block\'s end, $math$ or $$math$$, ```mermaid, - [ ] tasks, [^1] footnotes. When editing, keep the note\'s conventions: frontmatter keys, tag style, heading levels. '
  + 'Write every note you mention, anywhere in your reply, as an Obsidian wikilink with its full path from the vault root and without .md, exactly as the vault tools give it: [[Projects/Plan]], never Projects/Plan.md, `Projects/Plan.md` or a bare note name, and never inside backticks or code. To link a heading, write [[Projects/Plan#Goals]] with the heading text exactly as written in the note: no #-slug, no lower-casing, no hyphens. To link a block, write [[Projects/Plan#^block-id]]. For other link text, write [[Projects/Plan|shown text]], but not inside a table. Never write Markdown links such as [text](#anchor) or [text](Plan.md) for notes. Link a heading or block only when you have seen it in the note\'s text. Folders are not notes: write them as paths.';

test('a new chat session is created with kind chat, the thread\'s model, today\'s system message and no tools', async () => {
  const { manager, runtime } = setup();
  await manager.getOrCreateSession({ ...thread(), model: 'gpt-x' });
  assert.equal(runtime.created.length, 1);
  const created = runtime.created[0];
  assert.equal(created.kind, 'chat');
  assert.equal(created.model, 'gpt-x');
  assert.equal(created.systemMessage, TODAYS_CHAT_SYSTEM_MESSAGE);
  assert.equal(CHAT_SYSTEM_MESSAGE, TODAYS_CHAT_SYSTEM_MESSAGE);
  assert.ok(!created.tools || created.tools.length === 0, 'no tools');
});

// ── Plugin tools and system message per new session (vault-read-tools, tasks 4.3 and 4.4) ──

const { chatSystemMessage, CHAT_SYSTEM_MESSAGE_READ_WRITE, CHAT_SYSTEM_MESSAGE_READ_ONLY } = loadSource('core/chat-session/session-manager.ts');

function providerSetup() {
  const { logger, entries } = recordingLogger();
  const created = [];
  const sessions = [];
  const runtime = {
    beginActivity: () => () => {},
    createSession: async (options) => { created.push(options); const s = fakeSession(); sessions.push(s); return s; },
  };
  const state = { on: true, toolCalls: 0, messageCalls: 0 };
  const tool = { name: 'vault_read_note', description: 'd', parameters: {}, access: 'read', handler: async () => ({ ok: true, text: '' }) };
  const search = { ...tool, name: 'vault_search_notes' };
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), {
    timers: fakeTimers(),
    tools: () => { state.toolCalls++; return state.on ? (state.withSearch ? [tool, search] : [tool]) : []; },
    systemMessage: () => { state.messageCalls++; return chatSystemMessage(state.on); },
  });
  return { manager, created, sessions, state, entries, tool };
}

test('a new chat session gets the provider\'s tools, none when off; the provider is called per new session only', async () => {
  const { manager, created, state, tool } = providerSetup();
  await manager.getOrCreateSession(thread('a'));
  await manager.getOrCreateSession(thread('a'));
  assert.equal(state.toolCalls, 1, 'an existing session is reused without calling the provider');
  assert.deepEqual(created[0].tools, [tool]);
  state.on = false;
  await manager.getOrCreateSession(thread('b'));
  assert.deepEqual(created[1].tools, []);
  assert.equal(state.toolCalls, 2);
});

test('system message: on names the write tools and says the user approves every change; off is the read-only message', async () => {
  const { manager, created, state } = providerSetup();
  await manager.getOrCreateSession(thread('a'));
  state.on = false;
  await manager.getOrCreateSession(thread('b'));
  state.on = true;
  await manager.getOrCreateSession(thread('c'));
  assert.equal(state.messageCalls, 3, 'called per new session, so a toggle applies to the next conversation');
  const on = created[0].systemMessage;
  assert.equal(on, CHAT_SYSTEM_MESSAGE_READ_WRITE);
  for (const name of ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note']) assert.ok(on.includes(name), name);
  assert.match(on, /read, list and search the user's Markdown notes with the vault tools/);
  assert.match(on, /You may change notes only with vault_create_note, vault_edit_note, vault_append_note and vault_move_note\./);
  assert.match(on, /Each change applies at once; the user reviews the changed notes afterwards and may decline them\./);
  assert.ok(!/approves or denies|sees each change as a diff/.test(on), 'the user does not approve each change');
  assert.match(on, /If a change is refused, do not repeat it unchanged: read the note again, or tell the user what happened\./);
  assert.match(on, /Never claim a change was made unless the tool reported success/);
  assert.match(on, /Do not create, modify or save files any other way\./);
  assert.ok(!/only provide the content or suggestions/.test(on), 'the read-only wording is gone');
  assert.equal(created[1].systemMessage, CHAT_SYSTEM_MESSAGE_READ_ONLY);
  assert.equal(created[2].systemMessage, CHAT_SYSTEM_MESSAGE_READ_WRITE);
  assert.equal(chatSystemMessage(false), CHAT_SYSTEM_MESSAGE_READ_ONLY);
});

// ── vault-write-toggle, Decision 4: read-write and read-only messages ────────

const { CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION: MD, CHAT_NOTE_LINKS_INSTRUCTION: LINKS, CHAT_NOTE_LINKS_REMINDER, systemMessageKind } = loadSource('core/chat-session/session-manager.ts');

const TODAYS_READ_WRITE_MESSAGE = 'You are a helpful AI assistant integrated into Obsidian. You can read, list and search the user\'s Markdown notes with the vault tools. '
  + 'You may change notes only with vault_create_note, vault_edit_note, vault_append_note and vault_move_note. Each change applies at once; the user reviews the changed notes afterwards and may decline them. '
  + 'Never claim a change was made unless the tool reported success. Do not create, modify or save files any other way. '
  + 'Read a note before you edit it and copy old_text exactly from it. If a change is refused, do not repeat it unchanged: '
  + 'read the note again, or tell the user what happened. When the user wants content rather than a change to a note, give it in your reply. '
  + MD + ' ' + LINKS;

const READ_ONLY_MESSAGE = 'You are a helpful AI assistant integrated into Obsidian. You can read, list and search the user\'s Markdown notes with the vault tools (vault_read_note, vault_list_folder, vault_search_notes); use them to find and read the notes the user refers to. When helping users with their documents, provide suggestions, explanations, and content they can use. Never attempt to create, modify, or save files yourself - only provide the content or suggestions. If the user asks you to make changes to their document, provide the modified content that they can review and apply. '
  + MD + ' ' + LINKS;

test('chatSystemMessage(true) is the read-write message, with the write-without-card wording', () => {
  assert.equal(chatSystemMessage(true), CHAT_SYSTEM_MESSAGE_READ_WRITE);
  assert.equal(CHAT_SYSTEM_MESSAGE_READ_WRITE, TODAYS_READ_WRITE_MESSAGE);
});

test('chatSystemMessage(false) is the read-only message: the three read tools, no write tool, ending with the Markdown and link instructions', () => {
  assert.equal(chatSystemMessage(false), CHAT_SYSTEM_MESSAGE_READ_ONLY);
  assert.equal(CHAT_SYSTEM_MESSAGE_READ_ONLY, READ_ONLY_MESSAGE);
  for (const name of ['vault_read_note', 'vault_list_folder', 'vault_search_notes']) assert.ok(CHAT_SYSTEM_MESSAGE_READ_ONLY.includes(name), name);
  for (const name of ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note']) assert.ok(!CHAT_SYSTEM_MESSAGE_READ_ONLY.includes(name), name);
  assert.ok(CHAT_SYSTEM_MESSAGE_READ_ONLY.endsWith(`${MD} ${LINKS}`));
});

test('systemMessageKind: read-write, read-only, and other for CHAT_SYSTEM_MESSAGE and any custom text', () => {
  assert.equal(systemMessageKind(CHAT_SYSTEM_MESSAGE_READ_WRITE), 'read-write');
  assert.equal(systemMessageKind(CHAT_SYSTEM_MESSAGE_READ_ONLY), 'read-only');
  assert.equal(systemMessageKind(CHAT_SYSTEM_MESSAGE), 'other');
  assert.equal(systemMessageKind('Custom message.'), 'other');
});

test('log: a plugin tool\'s arguments and output stay out of the debug lines; other tools are logged as before', async () => {
  const { manager, sessions, entries, state } = providerSetup();
  state.withSearch = true;
  const turn = manager.sendMessage(thread('a'), 'hi', () => {});
  await flush();
  const s = sessions[0];
  s.emitEvent({ type: 'tool-start', toolCallId: 'c1', toolName: 'vault_search_notes', arguments: { query: 'salary review' }, at: 0 });
  s.emitEvent({ type: 'tool-complete', toolCallId: 'c1', success: true, output: 'HR/Pay.md — "the salary review is due"', at: 0 });
  s.emitEvent({ type: 'tool-start', toolCallId: 'c2', toolName: 'web_fetch', arguments: { url: 'https://example.com' }, at: 0 });
  s.emit('session.idle');
  await turn;
  const text = entries.map((e) => e.text).join('\n');
  assert.ok(!/salary|HR\/Pay/.test(text), 'no query or note text');
  assert.ok(entries.some((e) => e.text.startsWith('Tool started') && /vault_search_notes/.test(e.text) && /plugin tool: not logged/.test(e.text)));
  assert.ok(entries.some((e) => e.text.startsWith('Tool ended') && /vault_search_notes/.test(e.text) && /plugin tool: not logged/.test(e.text)));
  assert.ok(entries.some((e) => e.text.startsWith('Tool started') && /example\.com/.test(e.text)), 'other tools keep their arguments');
});

test('log: the output of task, read_agent and write_agent is logged as its length only; other built-ins keep their output', async () => {
  const { manager, sessions, entries } = providerSetup();
  const turn = manager.sendMessage(thread('a'), 'hi', () => {});
  await flush();
  const s = sessions[0];
  const reply = `Milestones: kickoff in January. ${'x'.repeat(1200)}`;
  ['task', 'read_agent', 'write_agent'].forEach((tool, i) => {
    s.emitEvent({ type: 'tool-start', toolCallId: `s${i}`, toolName: tool, arguments: { prompt: 'read the plan' }, at: 0 });
    s.emitEvent({ type: 'tool-complete', toolCallId: `s${i}`, success: true, output: reply, at: 0 });
  });
  s.emitEvent({ type: 'tool-start', toolCallId: 'w', toolName: 'web_fetch', arguments: { url: 'https://example.com' }, at: 0 });
  s.emitEvent({ type: 'tool-complete', toolCallId: 'w', success: true, output: 'Example Domain page', at: 0 });
  s.emit('session.idle');
  await turn;
  const ended = entries.filter((e) => e.text.startsWith('Tool ended'));
  for (const tool of ['task', 'read_agent', 'write_agent']) {
    const line = ended.find((e) => e.text.includes(`"tool":"${tool}"`));
    assert.ok(line, tool);
    assert.match(line.text, /"output":"\[sub-agent output: 1,232 characters\]"/, tool);
  }
  assert.ok(!entries.some((e) => /Milestones|kickoff/.test(e.text)), 'no sub-agent reply text');
  assert.ok(ended.some((e) => /"tool":"web_fetch"/.test(e.text) && /Example Domain page/.test(e.text)), 'other built-ins keep their output');
});

test('log: task and write_agent arguments keep their labels; the prompt, the description and other text are logged as lengths', async () => {
  const { manager, sessions, entries } = providerSetup();
  const turn = manager.sendMessage(thread('a'), 'hi', () => {});
  await flush();
  const s = sessions[0];
  const prompt = `Read VT/Plan.md. The plan says the salary review is due in March. ${'y'.repeat(1100)}`;
  s.emitEvent({ type: 'tool-start', toolCallId: 't1', toolName: 'task', arguments: { name: 'read-plan', agent_type: 'general-purpose', mode: 'sync', description: 'Salary review summary', prompt }, at: 0 });
  s.emitEvent({ type: 'tool-start', toolCallId: 't2', toolName: 'write_agent', arguments: { agent_id: 'agent-7', message: 'The salary review moved to April.', priority: 2 }, at: 0 });
  s.emitEvent({ type: 'tool-start', toolCallId: 't3', toolName: 'read_agent', arguments: { agent_id: 'agent-7' }, at: 0 });
  s.emit('session.idle');
  await turn;
  const started = (tool) => JSON.parse(entries.find((e) => e.text.startsWith('Tool started') && e.text.includes(`"tool":"${tool}"`)).text.slice('Tool started '.length)).arguments;
  assert.deepEqual(started('task'), {
    name: 'read-plan', agent_type: 'general-purpose', mode: 'sync',
    description: '[21 characters]',
    prompt: `[sub-agent prompt: ${prompt.length.toLocaleString('en-US')} characters]`,
  });
  assert.deepEqual(started('write_agent'), { agent_id: 'agent-7', message: '[sub-agent prompt: 33 characters]', priority: 2 });
  assert.deepEqual(started('read_agent'), { agent_id: 'agent-7' }, 'read_agent sends no text; its arguments stay');
  assert.ok(!entries.some((e) => /salary|Salary/.test(e.text)), 'no prompt or description text');
});

test('system message: with vault tools on or off, it ends with the wikilink sentence (note-links merged into vault-tools)', async () => {
  const { CHAT_NOTE_LINKS_INSTRUCTION } = loadSource('core/chat-session/session-manager.ts');
  const { manager, created, state } = providerSetup();
  await manager.getOrCreateSession(thread('on'));
  state.on = false;
  await manager.getOrCreateSession(thread('off'));
  for (const message of [created[0].systemMessage, created[1].systemMessage]) {
    assert.ok(message.endsWith(` ${CHAT_NOTE_LINKS_INSTRUCTION}`), message);
  }
  assert.match(created[0].systemMessage, /vault_create_note/);
  assert.match(created[1].systemMessage, /provide the modified content/);
});

// tool-block-outcomes, Decision 8.
test('log: a tool-ending is one debug line from chat-session with id, kind, ending and reason code; no arguments, reason or detail', async () => {
  const { manager, sessions, entries } = providerSetup();
  const turn = manager.sendMessage(thread('a'), 'hi', () => {});
  await flush();
  const s = sessions[0];
  s.emitEvent({ type: 'tool-start', toolCallId: 'c1', toolName: 'vault_edit_note', arguments: { path: 'VT/Secret plan.md', old_text: 'hidden words' }, at: 0 });
  s.emitEvent({ type: 'tool-ending', toolCallId: 'c1', kind: 'custom-tool', ending: 'refused', reason: 'refused: old text found 2 times', reasonCode: 'refused', detail: 'Not a user decision: old_text occurs 2 times in `VT/Secret plan.md`.', at: 0 });
  s.emit('session.idle');
  await turn;
  const lines = entries.filter((e) => e.text.startsWith('Tool ending'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'debug');
  assert.equal(lines[0].source, 'chat-session');
  assert.deepEqual(JSON.parse(lines[0].text.slice('Tool ending '.length)), { toolCallId: 'c1', kind: 'custom-tool', ending: 'refused', reasonCode: 'refused' });
  assert.ok(!/old text found|occurs 2 times|Secret plan|hidden words/.test(lines[0].text));
});

// ── turn-review: declined notes reach the turn as prompt context (design.md Decision 7, tasks 3.1) ──

const { DeclinedNotes } = loadSource('core/vault-tools/declined-notes.ts');

/** A TurnNotes on the real DeclinedNotes; `bound` records the bind calls. */
function notesSetup() {
  const { logger } = recordingLogger();
  const declined = new DeclinedNotes({ log: logger.forSource('vault-tools'), conversationExists: () => true });
  const bound = [];
  const turnNotes = {
    bind: (...args) => bound.push(args),
    take: (id) => declined.take(id),
    putBack: (id, block) => declined.putBack(id, block),
  };
  return { declined, bound, ...setup({ turnNotes }) };
}
/** The real write tools, bound to a conversation through the manager's events as `main.ts` wires them. */
async function subAgentWrite(tool, args) {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const vault = fakeVault({ notes: { 'Wiki/test/log.md': 'A\n' } });
  const { logger } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: [] };
  const vaultTools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  const { manager, sessions, runtime } = setup({ turnNotes: { bind: (...a) => vaultTools.reviews.bind(...a), take: () => null, putBack: () => {} } });
  let written;
  const t = thread('t1');
  const turn = manager.sendMessage(t, 'go', () => {});
  await flush();
  const session = sessions[sessions.length - 1];
  session.emitEvent({ type: 'tool-start', toolCallId: 'sub1', toolName: tool, arguments: args, agentId: 'child', at: 0 });
  written = await vaultTools.tools().find((x) => x.name === tool).handler(args, { toolCallId: 'sub1' });
  session.emit('session.idle');
  await turn;
  return { written, reviews: vaultTools.reviews.list('t1'), vault, runtime };
}

test('turn notes: a sub-agent\'s append joins the conversation\'s review (vault-append-note 3.1)', async () => {
  const { written, reviews, vault } = await subAgentWrite('vault_append_note', { path: '[[Wiki/test/log]]', content: 'B' });
  assert.equal(written.ok, true);
  assert.deepEqual(reviews.map((r) => r.path), ['Wiki/test/log.md']);
  assert.equal(vault.textOf('Wiki/test/log.md'), 'A\nB\n');
});

test('turn notes: a sub-agent\'s edit joins the conversation\'s review (vault-append-note 1.1)', async () => {
  const { written, reviews } = await subAgentWrite('vault_edit_note', { path: 'Wiki/test/log.md', old_text: 'A', new_text: 'B' });
  assert.equal(written.ok, true);
  assert.deepEqual(reviews.map((r) => r.path), ['Wiki/test/log.md']);
});

const reverted = (path) => ({ path, how: 'reverted', kept: 0 });
async function turnWith(manager, sessions, runtime, t, prompt, during = () => {}) {
  const turn = manager.sendMessage(t, prompt, () => {});
  await flush();
  const session = sessions[sessions.length - 1];
  during(session, runtime.created[0]);
  session.emit('session.idle');
  await turn;
  return session;
}

test('turn notes: the prompt sent is the user\'s text only; the session options carry promptContext, which gives the block once', async () => {
  const { manager, sessions, runtime, declined } = notesSetup();
  const t = thread('t1');
  declined.queue('t1', reverted('VT/Plan.md'));
  let first;
  const session = await turnWith(manager, sessions, runtime, t, 'What did you change?', (s, options) => {
    assert.equal(typeof options.promptContext, 'function');
    first = options.promptContext();
    assert.equal(options.promptContext(), null, 'a block is taken once');
  });
  assert.deepEqual(session.sent, ['What did you change?']);
  assert.match(first, /^\[Kinetic plugin note, not written by the user\]\n- The user declined your changes to \[\[VT\/Plan\]\]\. .*\n\[End of plugin note\]$/s);
  await turnWith(manager, sessions, runtime, t, 'Thanks', (s, options) => assert.equal(options.promptContext(), null, 'the second turn gets none'));
});

test('turn notes: an untaken block comes back with a warn line and goes with the next message', async () => {
  const { manager, sessions, runtime, declined, entries } = notesSetup();
  const t = thread('t1');
  declined.queue('t1', reverted('VT/Plan.md'));
  await turnWith(manager, sessions, runtime, t, 'first'); // the hook never ran
  assert.ok(entries.some((e) => e.level === 'warn' && /^Declined notes not delivered/.test(e.text)));
  let block;
  await turnWith(manager, sessions, runtime, t, 'second', (s, options) => { block = options.promptContext(); });
  assert.match(block, /\[\[VT\/Plan\]\]/);
});

test('turn notes: a decline during a running turn waits for the next one; another thread gets nothing', async () => {
  const { manager, sessions, runtime, declined } = notesSetup();
  const t = thread('t1');
  let during;
  await turnWith(manager, sessions, runtime, t, 'first', (s, options) => {
    declined.queue('t1', reverted('VT/Plan.md')); // the user declines while the reply runs
    during = options.promptContext();
  });
  assert.equal(during, null, 'the running reply got none');
  let next;
  await turnWith(manager, sessions, runtime, t, 'second', (s, options) => { next = options.promptContext(); });
  assert.match(next, /\[\[VT\/Plan\]\]/);
});

test('turn notes: tool-start and permission-request bind the tool call with the thread and the turn key', async () => {
  const { manager, sessions, runtime, bound } = notesSetup();
  const t = thread('t1');
  await turnWith(manager, sessions, runtime, t, 'Edit the plan', (s) => {
    s.emitEvent({ type: 'tool-start', toolCallId: 'c0', toolName: 'vault_edit_note' });
    s.emitEvent({ type: 'user-turn', eventId: 'ev1' });
    s.emitEvent({ type: 'tool-start', toolCallId: 'c1', toolName: 'vault_edit_note' });
    s.emitEvent({ type: 'permission-request', requestId: 'r1', toolCallId: 'c2', card: { requestKind: 'custom-tool', toolName: 'vault_edit_note' } });
  });
  assert.equal(bound.length, 3);
  assert.deepEqual(bound.map(([id, conversation]) => [id, conversation]), [['c0', 't1'], ['c1', 't1'], ['c2', 't1']]);
  assert.match(bound[0][2], /^local-\d+$/, 'before the user-turn event: a local key');
  assert.deepEqual([bound[1][2], bound[2][2]], ['ev1', 'ev1']);
});

// ── Obsidian Markdown guidance (obsidian-markdown-guidance) ──────────────────

test('system message: the Obsidian Markdown guidance is in both messages, before the link sentence, which still ends them', () => {
  const { CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION, CHAT_NOTE_LINKS_INSTRUCTION, CHAT_SYSTEM_MESSAGE, CHAT_SYSTEM_MESSAGE_READ_WRITE, CHAT_SYSTEM_MESSAGE_READ_ONLY } = loadSource('core/chat-session/session-manager.ts');
  for (const message of [CHAT_SYSTEM_MESSAGE, CHAT_SYSTEM_MESSAGE_READ_WRITE, CHAT_SYSTEM_MESSAGE_READ_ONLY]) {
    const at = message.indexOf(CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION);
    assert.ok(at > 0, 'the guidance is in the message');
    assert.ok(at < message.indexOf(CHAT_NOTE_LINKS_INSTRUCTION), 'the guidance comes before the link sentence');
    assert.ok(message.endsWith(` ${CHAT_NOTE_LINKS_INSTRUCTION}`), 'the link sentence still ends the message');
  }
});

test('the Obsidian Markdown guidance names the dialect, the forms and the no-fence rule, and stays at or under 800 characters', () => {
  const { CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION: text } = loadSource('core/chat-session/session-manager.ts');
  assert.ok(text.includes('Obsidian Flavored Markdown'), 'the dialect');
  assert.ok(text.includes('between --- lines'), 'frontmatter between --- lines');
  assert.ok(text.includes('![['), 'embeds');
  assert.ok(text.includes('> [!'), 'callouts');
  assert.ok(text.includes('never wrapped in a ```markdown fence'), 'no code fence');
  assert.ok(text.length <= 800, `length ${text.length}`);
});

test('log: a created chat session logs one debug "Session created" line with its message kind, length and tool count, never the message text', async () => {
  const { logger, entries } = recordingLogger();
  const runtime = { beginActivity: () => () => {}, createSession: async () => fakeSession() };
  const read = ['vault_read_note', 'vault_list_folder', 'vault_search_notes'].map((name) => ({ name, description: 'd', parameters: {}, access: 'read', handler: async () => ({ ok: true, text: '' }) }));
  const write = ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note'].map((name) => ({ name, description: 'd', parameters: {}, access: 'write', handler: async () => ({ ok: true, text: '' }) }));
  const state = { on: true };
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), {
    timers: fakeTimers(),
    tools: () => (state.on ? [...read, ...write] : read),
    systemMessage: () => chatSystemMessage(state.on),
  });
  await manager.getOrCreateSession(thread('on'));
  state.on = false;
  await manager.getOrCreateSession(thread('off'));
  const lines = entries.filter((e) => e.text.includes('Session created'));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].level, 'debug');
  assert.match(lines[0].text, /read-write/);
  assert.match(lines[0].text, /tools\W+7\b/);
  assert.ok(lines[0].text.includes(String(CHAT_SYSTEM_MESSAGE_READ_WRITE.length)), 'the length');
  assert.match(lines[1].text, /read-only/);
  assert.match(lines[1].text, /tools\W+3\b/);
  assert.ok(lines[1].text.includes(String(CHAT_SYSTEM_MESSAGE_READ_ONLY.length)), 'the length');
  for (const entry of entries) {
    assert.ok(!entry.text.includes('You may change notes only with'), 'no system message text in the log');
    assert.ok(!entry.text.includes('use them to find and read the notes'), 'no system message text in the log');
  }
});

test('log: the message kind is "other" for any other system message, and there is no "Session created" line at level info', async () => {
  const { logger, entries } = recordingLogger();
  const runtime = { beginActivity: () => () => {}, createSession: async () => fakeSession() };
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), { timers: fakeTimers(), systemMessage: () => 'Custom message.' });
  await manager.getOrCreateSession(thread('x'));
  const line = entries.find((e) => e.text.includes('Session created'));
  assert.match(line.text, /other/);
  assert.ok(!line.text.includes('Custom message.'), 'no message text');

  const quiet = recordingLogger('info');
  const infoManager = new ChatSessionManager(() => runtime, quiet.logger.forSource('chat-session'), { timers: fakeTimers() });
  await infoManager.getOrCreateSession(thread('y'));
  assert.equal(quiet.entries.filter((e) => e.text.includes('Session created')).length, 0);
});

// ── Sub-agents (notes-explorer-agent, task 1.4; ADR 0024) ────────────────────

const explorerAgent = {
  name: 'notes-explorer',
  displayName: 'Notes Explorer',
  description: 'AGENT DESCRIPTION TEXT about notes',
  prompt: 'AGENT PROMPT TEXT for notes',
  tools: ['vault_read_note', 'vault_list_folder', 'vault_search_notes'],
};

function agentSetup({ withProvider = true, level = 'debug' } = {}) {
  const { logger, entries } = recordingLogger(level);
  const created = [];
  const runtime = {
    beginActivity: () => () => {},
    createSession: async (options) => { created.push(options); return fakeSession(); },
  };
  const state = { on: true, agentCalls: 0 };
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), {
    timers: fakeTimers(),
    ...(withProvider ? { agents: () => { state.agentCalls++; return state.on ? [explorerAgent] : []; } } : {}),
  });
  return { manager, created, state, entries };
}

test('sub-agents: a new chat session gets the provider\'s agents and hides explore; with the provider empty, explore is still hidden', async () => {
  const { CHAT_HIDDEN_BUILTIN_AGENTS } = loadSource('core/chat-session/session-manager.ts');
  assert.deepEqual([...CHAT_HIDDEN_BUILTIN_AGENTS], ['explore']);
  const { manager, created, state } = agentSetup();
  await manager.getOrCreateSession(thread('a'));
  await manager.getOrCreateSession(thread('a'));
  assert.equal(state.agentCalls, 1, 'read per new session only');
  assert.deepEqual(created[0].agents, [explorerAgent]);
  assert.deepEqual([...created[0].hiddenBuiltinAgents], ['explore']);
  state.on = false;
  await manager.getOrCreateSession(thread('b'));
  assert.deepEqual(created[1].agents, []);
  assert.deepEqual([...created[1].hiddenBuiltinAgents], ['explore']);
});

test('sub-agents: the Notes Explorer stays first and alone without agent notes, in a created and a resumed session, and explore is hidden', async () => {
  const { manager, sessions, runtime } = setup({ agents: () => [explorerAgent] });
  await sendAndIdle(manager, sessions, thread('na1'), 'hello');
  await sendAndIdle(manager, sessions, recorded('na2', ['s-5']), 'hello');
  assert.deepEqual(runtime.created[0].agents.map((a) => a.name), ['notes-explorer']);
  assert.deepEqual(runtime.resumed[0][1].agents.map((a) => a.name), ['notes-explorer']);
  assert.deepEqual([...runtime.created[0].hiddenBuiltinAgents], ['explore']);
  assert.deepEqual([...runtime.resumed[0][1].hiddenBuiltinAgents], ['explore']);
});

test('sub-agents: a resume passes the same agent definitions as a create (agent-picker 1.1)', async () => {
  const note = { name: 'researcher', displayName: 'Researcher', description: 'Reads.', prompt: 'Read.', tools: ['vault_read_note'], model: 'gpt-5', infer: false };
  const { manager, sessions, runtime } = setup({ agents: () => [explorerAgent, note] });
  await sendAndIdle(manager, sessions, thread('same1'), 'hello');
  await sendAndIdle(manager, sessions, recorded('same2', ['s-5']), 'hello');
  assert.deepEqual(runtime.resumed[0][1].agents, runtime.created[0].agents);
  assert.deepEqual(runtime.created[0].agents.map((a) => a.name), ['notes-explorer', 'researcher']);
});

test('sub-agents: with no agents option, agents is [] and explore is still hidden', async () => {
  const { manager, created } = agentSetup({ withProvider: false });
  await manager.getOrCreateSession(thread('a'));
  assert.deepEqual(created[0].agents, []);
  assert.deepEqual([...created[0].hiddenBuiltinAgents], ['explore']);
});

test('log: "Session created" names the sub-agents and the hidden built-ins, never an agent\'s prompt or description', async () => {
  const { manager, state, entries } = agentSetup();
  await manager.getOrCreateSession(thread('on'));
  state.on = false;
  await manager.getOrCreateSession(thread('off'));
  const lines = entries.filter((e) => e.text.includes('Session created'));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].level, 'debug');
  assert.match(lines[0].text, /agents[^\n]*notes-explorer/);
  assert.match(lines[0].text, /hiddenBuiltinAgents[^\n]*explore/);
  assert.ok(!lines[1].text.includes('notes-explorer'), 'off: no agent named');
  assert.match(lines[1].text, /hiddenBuiltinAgents[^\n]*explore/);
  for (const entry of entries) {
    assert.ok(!entry.text.includes('AGENT PROMPT TEXT'), 'no prompt in the log');
    assert.ok(!entry.text.includes('AGENT DESCRIPTION TEXT'), 'no description in the log');
  }
});

test('log: at level info there is no "Session created" line with the sub-agents', async () => {
  const { manager, entries } = agentSetup({ level: 'info' });
  await manager.getOrCreateSession(thread('a'));
  assert.equal(entries.filter((e) => e.text.includes('Session created') || e.text.includes('notes-explorer')).length, 0);
});

// ── Session ids (conversation-store, Decision 8) ──────────────────────────────

test('onSessionCreated: once per new session with its id; again after a model change and after a dropped session', async () => {
  const created = [];
  const { manager, sessions } = setup({ onSessionCreated: (threadId, sessionId) => created.push([threadId, sessionId]) });
  const t = thread('a');
  const first = manager.sendMessage(t, 'one', () => {});
  await flush();
  sessions[0].emitEvent({ type: 'idle' });
  await first;
  const second = manager.sendMessage(t, 'two', () => {});
  await flush();
  sessions[0].emitEvent({ type: 'idle' });
  await second;
  assert.deepEqual(created, [['a', sessions[0].id]], 'one session, one call');

  // A model change closes the session; the next message creates a new one.
  await manager.closeSession('a');
  const third = manager.sendMessage(t, 'three', () => {});
  await flush();
  sessions[1].emitEvent({ type: 'idle' });
  await third;

  // A dropped session (the CLI stopped unexpectedly) is forgotten; the next message creates a new one.
  manager.forgetAllSessions();
  const fourth = manager.sendMessage(t, 'four', () => {});
  await flush();
  sessions[2].emitEvent({ type: 'idle' });
  await fourth;

  assert.deepEqual(created, [['a', sessions[0].id], ['a', sessions[1].id], ['a', sessions[2].id]]);
  assert.equal(new Set(created.map(([, id]) => id)).size, 3, 'each fake session has its own id');
});

test('onSessionCreated is not called when the session cannot be created', async () => {
  const created = [];
  const { manager, runtime } = setup({ onSessionCreated: (...args) => created.push(args) });
  runtime.createSession = async () => { throw new Error('nope'); };
  await assert.rejects(manager.sendMessage(thread('a'), 'x', () => {}));
  assert.deepEqual(created, []);
});

// conversation-resume task 1.1: baselines for chat-session "Each conversation
// has its own session" and "The user picks the model per conversation", against
// the code before resume.
test('baseline: a follow-up runs in the same session; another conversation gets its own', async () => {
  const { manager, sessions, runtime } = setup();
  const a = thread('a');
  const first = manager.sendMessage(a, 'one', () => {});
  await flush();
  sessions[0].emitEvent({ type: 'idle', at: 0 });
  await first;
  const second = manager.sendMessage(a, 'two', () => {});
  await flush();
  sessions[0].emitEvent({ type: 'idle', at: 0 });
  await second;
  assert.deepEqual(sessions[0].sent, ['one', 'two']);
  const other = manager.sendMessage(thread('b'), 'three', () => {});
  await flush();
  sessions[1].emitEvent({ type: 'idle', at: 0 });
  await other;
  assert.equal(runtime.created.length, 2);
  assert.deepEqual(sessions[1].sent, ['three']);
});

test('baseline: a model change closes the session; the next message runs with the new model', async () => {
  const { manager, sessions, runtime } = setup();
  const a = thread('a');
  const first = manager.sendMessage(a, 'one', () => {});
  await flush();
  sessions[0].emitEvent({ type: 'idle', at: 0 });
  await first;
  a.model = 'gpt';
  await manager.closeSession('a');
  assert.equal(sessions[0].disconnected, true);
  const second = manager.sendMessage(a, 'two', () => {});
  await flush();
  sessions.at(-1).emitEvent({ type: 'idle', at: 0 });
  await second;
  assert.equal(runtime.created.at(-1).model, 'gpt');
  assert.deepEqual(sessions.at(-1).sent, ['two']);
});

// ── conversation-resume (tasks 3.1–3.5) ──────────────────────────────────────

const recorded = (id = 'a', sessionIds = ['s-old'], model = 'auto') => ({ id, model, messages: [], created: 0, updated: 0, sessionIds });

/** Sends one message and ends its turn on whatever session the manager used. */
async function sendAndIdle(manager, sessions, t, text, events) {
  const before = sessions.length;
  const turn = manager.sendMessage(t, text, (e) => events?.push(e));
  await flush();
  const session = sessions.length > before ? sessions.at(-1) : sessions.find((s) => s.sent.includes(text));
  session.emitEvent({ type: 'idle', at: 0 });
  return { result: await turn, session };
}

test('resume: a conversation with recorded sessions resumes the last one with today\'s options, and is not recorded again', async () => {
  const created = [];
  const state = { on: true };
  const tool = { name: 'vault_read_note', access: 'read' };
  const agent = { name: 'notes-explorer' };
  const { manager, sessions, runtime } = setup({
    onSessionCreated: (...args) => created.push(args),
    systemMessage: () => chatSystemMessage(state.on),
    tools: () => [tool],
    agents: () => [agent],
  });
  const { session } = await sendAndIdle(manager, sessions, recorded('a', ['s-1', 's-2'], 'gpt'), 'hello');
  assert.equal(runtime.created.length, 0, 'nothing created');
  assert.equal(runtime.resumed.length, 1);
  const [id, options] = runtime.resumed[0];
  assert.equal(id, 's-2', 'the last recorded session');
  assert.deepEqual(options, { kind: 'chat', model: 'gpt', systemMessage: chatSystemMessage(true), tools: [tool], agents: [agent], hiddenBuiltinAgents: ['explore'], linkReminder: CHAT_NOTE_LINKS_REMINDER });
  assert.equal(session.id, 's-2');
  assert.deepEqual(session.sent, ['hello']);
  assert.deepEqual(created, [], 'a resumed session is not recorded');
});

test('link reminder: every chat session, created or resumed, gets the reminder; the user\'s text reaches send() unchanged (note-link-guidance 3.2)', async () => {
  const { manager, sessions, runtime } = setup();
  const created = await sendAndIdle(manager, sessions, thread('c1'), 'Where is [[Plan]]?');
  assert.equal(runtime.created[0].linkReminder, CHAT_NOTE_LINKS_REMINDER, 'a new session');
  assert.deepEqual(created.session.sent, ['Where is [[Plan]]?'], 'the typed text is sent as it is; the hook adds the reminder, not the plugin');
  const resumed = await sendAndIdle(manager, sessions, recorded('c2', ['s-9']), 'hello');
  assert.equal(runtime.resumed[0][1].linkReminder, CHAT_NOTE_LINKS_REMINDER, 'a resumed session');
  assert.deepEqual(resumed.session.sent, ['hello']);
});

test('link reminder: the option turns it off or changes it; a null or empty text gives no option', async () => {
  const off = setup({ linkReminder: () => null });
  await off.manager.getOrCreateSession(thread('c3'));
  assert.equal('linkReminder' in off.runtime.created[0], false);
  const empty = setup({ linkReminder: () => '' });
  await empty.manager.getOrCreateSession(thread('c4'));
  assert.equal('linkReminder' in empty.runtime.created[0], false);
  const custom = setup({ linkReminder: () => 'custom' });
  await custom.manager.getOrCreateSession(thread('c5'));
  assert.equal(custom.runtime.created[0].linkReminder, 'custom');
});

test('resume: the todo list is read once right after a resume', async () => {
  const lists = [];
  const { manager, sessions } = setup({ session: { todos: [{ id: '1', title: 'Step', status: 'pending' }] }, onTodos: (threadId, items) => lists.push(items) });
  await manager.getOrCreateSession(recorded());
  await manager.todosSettled('a');
  assert.equal(sessions[0].todoReads, 1);
  assert.equal(lists.length, 1);
});

test('resume: the list read after a resume reaches onTodos, also after the rewind resume (todo-list-scope 1.1)', async () => {
  const items = [{ id: '1', title: 'Step', status: 'pending' }];
  for (const open of [(m) => m.getOrCreateSession(recorded()), (m) => m.rewind(recorded(), 'evt-1')]) {
    const lists = [];
    const { manager, sessions } = setup({ session: { todos: items }, onTodos: (threadId, list) => lists.push([threadId, list]) });
    await open(manager);
    await manager.todosSettled('a');
    assert.equal(sessions[0].todoReads, 1);
    assert.deepEqual(lists, [['a', items]]);
    assert.deepEqual(manager.todos('a'), items);
  }
});

test('resume: a conversation without recorded sessions creates one; a follow-up reuses the open session', async () => {
  const { manager, sessions, runtime } = setup();
  const t = recorded('a', []);
  await sendAndIdle(manager, sessions, t, 'one');
  await sendAndIdle(manager, sessions, t, 'two');
  assert.equal(runtime.resumed.length, 0);
  assert.equal(runtime.created.length, 1);
  assert.deepEqual(sessions[0].sent, ['one', 'two']);
});

test('resume: after closeSession, closeAll or forgetAllSessions the next message resumes', async () => {
  const { manager, sessions, runtime } = setup();
  const t = recorded();
  await sendAndIdle(manager, sessions, t, 'one');
  t.model = 'gpt';
  await manager.closeSession('a');
  await sendAndIdle(manager, sessions, t, 'two');
  await manager.closeAll();
  await sendAndIdle(manager, sessions, t, 'three');
  manager.forgetAllSessions();
  await sendAndIdle(manager, sessions, t, 'four');
  assert.equal(runtime.created.length, 0);
  assert.deepEqual(runtime.resumed.map(([id, o]) => [id, o.model]), [['s-old', 'auto'], ['s-old', 'gpt'], ['s-old', 'gpt'], ['s-old', 'gpt']]);
});

test('fallback: a resume that fails creates a new session, records it, and the turn starts with session-not-resumed', async () => {
  const created = [];
  const { manager, sessions, runtime } = setup({ onSessionCreated: (...args) => created.push(args) });
  runtime.resumeError = new Error('Session not found: s-old');
  const events = [];
  const t = recorded();
  const { result, session } = await sendAndIdle(manager, sessions, t, 'hello', events);
  assert.equal(result.status, 'completed');
  assert.equal(runtime.created.length, 1);
  assert.deepEqual(created, [['a', session.id]]);
  assert.equal(events[0].type, 'session-not-resumed', 'the first event of the turn');
  assert.equal(events.filter((e) => e.type === 'session-not-resumed').length, 1);
  assert.deepEqual(session.sent, ['hello']);
});

test('resumed divider (resume-dividers): only the message that resumes emits session-resumed, first and once', async () => {
  const { manager, sessions } = setup();
  const t = recorded();
  const first = [];
  await sendAndIdle(manager, sessions, t, 'one', first);
  assert.equal(first[0].type, 'session-resumed', 'the first event of the turn');
  assert.equal(first.filter((e) => e.type === 'session-resumed').length, 1);
  assert.equal(first.some((e) => e.type === 'session-not-resumed'), false);
  const second = [];
  await sendAndIdle(manager, sessions, t, 'two', second);
  assert.equal(second.some((e) => e.type === 'session-resumed'), false, 'the open session is reused, not resumed');
});

test('resumed divider (resume-dividers): a new conversation and a fallback emit no session-resumed', async () => {
  const { manager, sessions, runtime } = setup();
  const fresh = [];
  await sendAndIdle(manager, sessions, recorded('a', []), 'hello', fresh);
  assert.equal(fresh.some((e) => e.type === 'session-resumed' || e.type === 'session-not-resumed'), false);
  runtime.resumeError = new Error('Session not found: s-old');
  const fallback = [];
  await sendAndIdle(manager, sessions, recorded('b'), 'hello', fallback);
  assert.equal(fallback.some((e) => e.type === 'session-resumed'), false);
  assert.equal(fallback[0].type, 'session-not-resumed');
});

test('fallback: RuntimeNotRunning and AbortError from a resume pass on, with no create', async () => {
  const { RuntimeNotRunning } = loadSource('core/runtime/state.ts');
  for (const error of [new RuntimeNotRunning({ status: 'signed-out' }), Object.assign(new Error('aborted'), { name: 'AbortError' })]) {
    const { manager, runtime } = setup();
    runtime.resumeError = error;
    await assert.rejects(manager.getOrCreateSession(recorded()), (e) => e.name === error.name);
    assert.equal(runtime.created.length, 0);
  }
});

test('fallback: when the create fails too, the turn fails, and the next message tries the resume again', async () => {
  const { manager, sessions, runtime } = setup();
  runtime.resumeError = new Error('Session not found');
  runtime.createError = new Error('model unavailable');
  const t = recorded();
  await assert.rejects(manager.sendMessage(t, 'one', () => {}), /Failed to create session/);
  runtime.resumeError = null;
  runtime.createError = null;
  await sendAndIdle(manager, sessions, t, 'two');
  assert.deepEqual(runtime.resumed.map(([id]) => id), ['s-old', 's-old']);
});

test('dropped: after an unconfirmed cancel the next message creates a session, and the mark clears after that create', async () => {
  const timers = fakeTimers();
  const { logger } = recordingLogger();
  const sessions = [];
  const runtime = {
    beginActivity: () => () => {},
    created: 0,
    resumed: 0,
    createSession: async () => { runtime.created++; const s = fakeSession(); sessions.push(s); return s; },
    resumeSession: async (id) => { runtime.resumed++; const s = fakeSession({ id }); sessions.push(s); return s; },
  };
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), { timers, abortConfirmMs: 10_000 });
  const t = recorded();
  const controller = new AbortController();
  const first = manager.sendMessage(t, 'one', () => {}, controller.signal);
  await flush();
  controller.abort();
  await flush();
  timers.advance(10_000);
  const result = await first;
  assert.equal(result.cancelConfirmed, false);
  assert.equal(runtime.resumed, 1);

  const second = manager.sendMessage(t, 'two', () => {});
  await flush();
  sessions.at(-1).emitEvent({ type: 'idle', at: 0 });
  await second;
  assert.equal(runtime.created, 1, 'a new session, not a resume');

  // The new session is closed; the next message resumes again (t's ids are unchanged here).
  await manager.closeSession('a');
  const third = manager.sendMessage(t, 'three', () => {});
  await flush();
  sessions.at(-1).emitEvent({ type: 'idle', at: 0 });
  await third;
  assert.equal(runtime.resumed, 2);
});

test('closing: a message sent while the session still disconnects resumes only after the disconnect settled, also when it fails', async () => {
  for (const fails of [false, true]) {
    const { manager, sessions, runtime } = setup();
    const t = recorded();
    await sendAndIdle(manager, sessions, t, 'one');
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    sessions[0].disconnect = async () => { await gate; if (fails) throw new Error('disconnect failed'); };
    const closing = manager.closeSession('a');
    const opening = manager.getOrCreateSession(t);
    await flush();
    assert.equal(runtime.resumed.length, 1, 'not resumed while disconnecting');
    release();
    await closing;
    const session = await opening;
    assert.equal(runtime.resumed.length, 2);
    assert.equal(session.id, 's-old');
  }
});

test('log: "Session resumed" at info with ids and model; the failed resume at warn with the error; "Session created" debug says resumed; no text', async () => {
  const { manager, sessions, runtime, entries } = setup();
  await sendAndIdle(manager, sessions, recorded('a', ['s-1'], 'gpt'), 'SECRET PROMPT');
  const info = entries.find((e) => e.level === 'info' && e.text.startsWith('Session resumed'));
  assert.ok(info, 'info line');
  assert.equal(info.source, 'chat-session');
  assert.match(info.text, /"conversation":"a"/);
  assert.match(info.text, /"session":"s-1"/);
  assert.match(info.text, /"model":"gpt"/);
  const debug = entries.find((e) => e.level === 'debug' && e.text.startsWith('Session created'));
  assert.match(debug.text, /"resumed":true/);

  runtime.resumeError = new Error('Session not found: s-2');
  await sendAndIdle(manager, sessions, recorded('b', ['s-2']), 'SECRET PROMPT');
  const warn = entries.find((e) => e.level === 'warn' && e.text.startsWith('Session could not be resumed; starting a new one'));
  assert.ok(warn, 'warn line');
  assert.match(warn.text, /"session":"s-2"/);
  assert.match(warn.text, /Session not found: s-2/);
  const createdLine = entries.filter((e) => e.level === 'debug' && e.text.startsWith('Session created')).at(-1);
  assert.doesNotMatch(createdLine.text, /resumed/);
  for (const e of entries) assert.ok(!e.text.includes('SECRET PROMPT'));
});

// ── message-edit (task 2.2): the user-turn event gets its session id and a debug line ──

test('user-turn: the manager adds the session\'s id and passes the event on; debug "User turn recorded" holds the event id only', async () => {
  const { manager, sessions, entries } = setup();
  const events = [];
  const turn = manager.sendMessage(thread('a'), 'SECRET PROMPT TEXT', (e) => events.push(e));
  await flush();
  sessions[0].emit('user.message', {}, { id: 'evt-9' });
  sessions[0].emitEvent({ type: 'idle', at: 0 });
  await turn;
  const userTurn = events.find((e) => e.type === 'user-turn');
  assert.equal(userTurn.eventId, 'evt-9');
  assert.equal(userTurn.sessionId, sessions[0].id);
  const line = entries.find((e) => e.level === 'debug' && e.source === 'chat-session' && e.text.startsWith('User turn recorded'));
  assert.ok(line, 'debug line');
  assert.match(line.text, /evt-9/);
  for (const e of entries) assert.ok(!e.text.includes('SECRET PROMPT TEXT'));
});

test('user-turn: a resumed session\'s id is the one passed on', async () => {
  const { manager, sessions } = setup();
  const events = [];
  const turn = manager.sendMessage(recorded('a', ['s-old']), 'x', (e) => events.push(e));
  await flush();
  sessions[0].emit('user.message', {}, { id: 'evt-1' });
  sessions[0].emitEvent({ type: 'idle', at: 0 });
  await turn;
  assert.equal(events.find((e) => e.type === 'user-turn').sessionId, 's-old');
});

// ── message-edit (task 4.2): rewind(thread, eventId) ──

const warnsOf = (entries, start) => entries.filter((e) => e.level === 'warn' && e.source === 'chat-session' && e.text.startsWith(start));

test('rewind: on the open session it rewinds to the event, counts as activity, creates and resumes nothing', async () => {
  const { manager, sessions, runtime } = setup();
  let activity = 0;
  runtime.beginActivity = () => { activity++; return () => { activity--; }; };
  const t = thread('a');
  await sendAndIdle(manager, sessions, t, 'one');
  sessions[0].rewindAnswer = { outcome: 'success', eventsRemoved: 9 };
  const pending = manager.rewind(t, 'evt-2');
  assert.equal(activity, 1, 'a settings restart waits for the rewind');
  assert.deepEqual(await pending, { kind: 'rewound', eventsRemoved: 9 });
  assert.equal(activity, 0);
  assert.deepEqual(sessions[0].rewinds, ['evt-2']);
  assert.equal(runtime.created.length, 1);
  assert.equal(runtime.resumed.length, 0);
});

test('rewind: without an open session it resumes the last recorded one with today\'s options, never creates, and keeps it for the next send without a divider', async () => {
  const { manager, sessions, runtime } = setup();
  const t = recorded('a', ['s-1', 's-2'], 'gpt');
  assert.deepEqual(await manager.rewind(t, 'evt-1'), { kind: 'rewound', eventsRemoved: 2 });
  assert.deepEqual(runtime.resumed.map(([id]) => id), ['s-2']);
  assert.equal(runtime.resumed[0][1].model, 'gpt');
  assert.equal(runtime.created.length, 0);
  assert.equal(manager.hasSession('a'), true);
  assert.deepEqual(sessions[0].rewinds, ['evt-1']);

  const events = [];
  const { session } = await sendAndIdle(manager, sessions, t, 'next', events);
  assert.equal(session, sessions[0], 'the same session');
  assert.equal(runtime.resumed.length, 1);
  assert.equal(runtime.created.length, 0);
  assert.equal(events.some((e) => e.type === 'session-resumed' || e.type === 'session-not-resumed'), false, 'no divider');
});

// vault-instructions-note task 1.2: baseline for the options of a rewind's resume.
test('rewind: the resume gets the options openSession gives a resume, and "Session created" says resumed', async () => {
  const tool = { name: 'vault_read_note', access: 'read' };
  const agent = { name: 'notes-explorer' };
  const options = () => ({ systemMessage: () => chatSystemMessage(true), tools: () => [tool], agents: () => [agent], instructions: async () => instructionNotes('Be brief.') });
  const sent = setup(options());
  await sendAndIdle(sent.manager, sent.sessions, recorded('a', ['s-1'], 'gpt'), 'hello');
  const rewound = setup(options());
  await rewound.manager.rewind(recorded('a', ['s-1'], 'gpt'), 'evt-1');
  assert.deepEqual(rewound.runtime.resumed[0], sent.runtime.resumed[0]);
  assert.deepEqual(rewound.runtime.resumed[0][1], { kind: 'chat', model: 'gpt', systemMessage: chatSystemMessage(true), instructions: 'Be brief.', tools: [tool], agents: [agent], hiddenBuiltinAgents: ['explore'], linkReminder: CHAT_NOTE_LINKS_REMINDER });
  const line = rewound.entries.find((e) => e.level === 'debug' && e.text.startsWith('Session created'));
  assert.match(line.text, /"resumed":true/);
});

test('rewind: a conversation without a recorded session is not resumable, and nothing is created', async () => {
  const { manager, runtime } = setup();
  assert.deepEqual(await manager.rewind(thread('a'), 'evt-1'), { kind: 'not-resumable' });
  assert.equal(runtime.created.length, 0);
  assert.equal(runtime.resumed.length, 0);
});

test('rewind: a resume the CLI rejects is not-resumable with a warn that names the session; no create, no "starting a new one" line', async () => {
  const { manager, runtime, entries } = setup();
  runtime.resumeError = new Error('Session not found: s-old');
  assert.deepEqual(await manager.rewind(recorded('a', ['s-old']), 'evt-1'), { kind: 'not-resumable' });
  assert.equal(runtime.created.length, 0);
  const warn = warnsOf(entries, 'Session could not be resumed for a rewind');
  assert.equal(warn.length, 1);
  assert.match(warn[0].text, /"conversation":"a"/);
  assert.match(warn[0].text, /"session":"s-old"/);
  assert.match(warn[0].text, /Session not found: s-old/);
  assert.equal(warnsOf(entries, 'Session could not be resumed; starting a new one').length, 0);
});

test('rewind: RuntimeNotRunning and AbortError from the resume pass on', async () => {
  const { RuntimeNotRunning } = loadSource('core/runtime/state.ts');
  for (const error of [new RuntimeNotRunning({ status: 'stopped' }), Object.assign(new Error('aborted'), { name: 'AbortError' })]) {
    const { manager, runtime } = setup();
    runtime.resumeError = error;
    await assert.rejects(manager.rewind(recorded(), 'evt-1'), (e) => e.name === error.name);
  }
  const { manager } = setup();
  const stopped = new ChatSessionManager(() => null, recordingLogger().logger.forSource('chat-session'));
  await assert.rejects(stopped.rewind(recorded(), 'evt-1'), (e) => e.name === 'RuntimeNotRunning');
  assert.ok(manager);
});

test('rewind: while the manager runs a turn of the thread it fails with turn-running and does not call the session', async () => {
  const { manager, sessions } = setup();
  const t = thread('a');
  const turn = manager.sendMessage(t, 'one', () => {});
  await flush();
  assert.deepEqual(await manager.rewind(t, 'evt-1'), { kind: 'failed', reason: 'turn-running' });
  assert.deepEqual(sessions[0].rewinds, []);
  // Another conversation is not affected.
  assert.equal((await manager.rewind(recorded('b', ['s-b']), 'evt-b')).kind, 'rewound');
  sessions[0].emitEvent({ type: 'idle', at: 0 });
  await turn;
  assert.equal((await manager.rewind(t, 'evt-1')).kind, 'rewound', 'after the turn ended');
});

test('rewind: session-busy, another outcome, no outcome and a rejection fail with a warn "Rewind failed" and no text', async () => {
  const cases = [
    [{ outcome: 'session-busy' }, 'session-busy', /"reason":"session-busy"/],
    [{ outcome: 'truncation-failed', error: 'broken' }, 'truncation-failed', /broken/],
    [{ outcome: '' }, 'unknown', /"reason":"unknown"/],
    [new Error('Unhandled method session.history.rewind'), 'error', /Unhandled method/],
  ];
  for (const [answer, reason, pattern] of cases) {
    const { manager, sessions, entries } = setup({ session: { rewind: answer } });
    const t = thread('a');
    t.messages.push({ id: 'm', role: 'user', content: 'SECRET MESSAGE TEXT', timestamp: 0 });
    await sendAndIdle(manager, sessions, t, 'SECRET PROMPT');
    const result = await manager.rewind(t, 'evt-1');
    assert.deepEqual(result, { kind: 'failed', reason }, reason);
    const warn = warnsOf(entries, 'Rewind failed');
    assert.equal(warn.length, 1, reason);
    assert.match(warn[0].text, /"conversation":"a"/);
    assert.match(warn[0].text, new RegExp(`"session":"${sessions[0].id}"`));
    assert.match(warn[0].text, pattern);
    for (const e of entries) assert.ok(!e.text.includes('SECRET'), reason);
  }
});

test('rewind: a cleanup outcome counts as rewound and logs a warn "Rewind cleanup failed" with outcome, session and error', async () => {
  const { manager, sessions, entries } = setup({ session: { rewind: { outcome: 'checkpoint-cleanup-failed', eventsRemoved: 3, error: 'disk full' } } });
  const t = thread('a');
  await sendAndIdle(manager, sessions, t, 'one');
  assert.deepEqual(await manager.rewind(t, 'evt-1'), { kind: 'rewound', eventsRemoved: 3, cleanupWarning: 'checkpoint-cleanup-failed' });
  const warn = warnsOf(entries, 'Rewind cleanup failed');
  assert.equal(warn.length, 1);
  assert.match(warn[0].text, /checkpoint-cleanup-failed/);
  assert.match(warn[0].text, /disk full/);
  assert.match(warn[0].text, new RegExp(sessions[0].id));
  assert.equal(warnsOf(entries, 'Rewind failed').length, 0);
});

// ── message-edit (task 4.3): reset, the next session is a new one ──

/** A conversation with `count` messages (the turn's own user message and reply included, as the chat view adds them before sending). */
const withMessages = (t, count) => ({ ...t, messages: Array.from({ length: count }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', content: 'x', timestamp: 0 })) });

test('resetSession: drops the open session like an unconfirmed cancel; the next message creates a new one, records it, and does not resume', async () => {
  const created = [];
  const { manager, sessions, runtime } = setup({ onSessionCreated: (...args) => created.push(args) });
  const t = withMessages(recorded('a', ['s-old']), 4);
  await sendAndIdle(manager, sessions, t, 'one');
  assert.equal(runtime.resumed.length, 1);
  manager.resetSession('a');
  assert.equal(manager.hasSession('a'), false);
  assert.equal(sessions[0].disconnected, true);
  assert.equal(sessions[0].deniedOpen.at(-1), 'closed');

  const { session } = await sendAndIdle(manager, sessions, t, 'two');
  assert.equal(runtime.resumed.length, 1, 'not resumed');
  assert.equal(runtime.created.length, 1);
  assert.notEqual(session, sessions[0]);
  assert.deepEqual(created, [['a', session.id]]);
});

test('resetSession: without an open session the next message still creates a new one', async () => {
  const { manager, sessions, runtime } = setup();
  manager.resetSession('a');
  await sendAndIdle(manager, sessions, recorded('a', ['s-old']), 'one');
  assert.equal(runtime.resumed.length, 0);
  assert.equal(runtime.created.length, 1);
});

test('newSessionNext: the next message creates a new session instead of resuming, also in a manager that never saw the reset', async () => {
  for (const name of ['same manager', 'fresh manager (restart or another view)']) {
    const { manager, sessions, runtime } = setup();
    const t = withMessages({ ...recorded('a', ['s-old']), newSessionNext: true }, 4);
    await sendAndIdle(manager, sessions, t, 'one');
    assert.equal(runtime.resumed.length, 0, name);
    assert.equal(runtime.created.length, 1, name);
  }
});

test('newSessionNext: once the new session is recorded and the flag cleared, the next message resumes it as usual', async () => {
  const state = { ids: ['s-old'] };
  const t = withMessages({ ...recorded('a', ['s-old']), newSessionNext: true }, 4);
  const { manager, sessions, runtime } = setup({
    onSessionCreated: (id, sessionId) => { t.sessionIds.push(sessionId); delete t.newSessionNext; state.ids = t.sessionIds; },
  });
  const { session } = await sendAndIdle(manager, sessions, t, 'one');
  assert.deepEqual(t.sessionIds, ['s-old', session.id]);
  await manager.closeSession('a');
  await sendAndIdle(manager, sessions, t, 'two');
  assert.deepEqual(runtime.resumed.map(([id]) => id), [session.id], 'the new session is resumed as usual');
  assert.equal(runtime.created.length, 1);
});

test('newSessionNext: the reply starts with session-not-resumed only when messages precede the turn\'s own user message and reply', async () => {
  const withEarlier = setup();
  const events = [];
  await sendAndIdle(withEarlier.manager, withEarlier.sessions, withMessages({ ...recorded('a', ['s-old']), newSessionNext: true }, 4), 'one', events);
  assert.equal(events.filter((e) => e.type === 'session-not-resumed').length, 1);
  assert.equal(events.some((e) => e.type === 'session-resumed'), false);

  const alone = setup();
  const aloneEvents = [];
  await sendAndIdle(alone.manager, alone.sessions, withMessages({ ...recorded('a', ['s-old']), newSessionNext: true }, 2), 'one', aloneEvents);
  assert.equal(aloneEvents.some((e) => e.type === 'session-not-resumed'), false, 'a reset of the only turn has no divider');
  assert.equal(alone.runtime.created.length, 1);
});

test('newSessionNext: after the reset session is recorded, the following message shows no divider', async () => {
  const t = withMessages({ ...recorded('a', ['s-old']), newSessionNext: true }, 4);
  const { manager, sessions } = setup({ onSessionCreated: (id, sessionId) => { t.sessionIds.push(sessionId); delete t.newSessionNext; } });
  await sendAndIdle(manager, sessions, t, 'one');
  const events = [];
  await sendAndIdle(manager, sessions, t, 'two', events);
  assert.equal(events.some((e) => e.type === 'session-not-resumed' || e.type === 'session-resumed'), false);
});

// ── context-items (task 3.3): the prompt builder and the sent-notes memory ──

const { prepareContext } = loadSource('core/vault-context/context.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {} };

/** A PromptBuilder for the note "Plan" with `text`; records the session ids it was called with. */
function planBuilder(text, calls = []) {
  return (session) => {
    calls.push(session.id);
    const built = prepareContext({
      port: { current: () => ({ path: 'Plan.md', name: 'Plan', text, selection: null }) },
      activeRemoved: () => false, pinned: null, maxPromptTokens: 128_000, canRead: () => true, log: quietLog,
    }).build('Q', session);
    return { text: built.text, notes: built.notes };
  };
}

/** Runs one turn to its end; `userTurn` false ends it without the CLI confirming the prompt. */
async function runTurn(manager, sessions, t, prompt, { userTurn = true, index = sessions.length } = {}) {
  const turn = manager.sendMessage(t, prompt, () => {});
  await flush();
  const session = sessions[index] ?? sessions.at(-1);
  if (userTurn) session.emit('user.message', {}, { id: `evt-${Math.random()}` });
  session.emitEvent({ type: 'idle', at: 0 });
  await turn;
  return session;
}
const sentOf = (session) => session.sent.at(-1);

test('sent notes: a string prompt is sent as it is', async () => {
  const { manager, sessions } = setup();
  const session = await runTurn(manager, sessions, thread('a'), 'plain text', { index: 0 });
  assert.equal(sentOf(session), 'plain text');
});

test('sent notes: the builder runs once the session is open, and its text is the prompt', async () => {
  const { manager, sessions } = setup();
  const calls = [];
  const turn = manager.sendMessage(thread('a'), planBuilder('plan text', calls), () => {});
  await flush();
  assert.deepEqual(calls, [sessions[0].id]);
  sessions[0].emitEvent({ type: 'idle', at: 0 });
  await turn;
  assert.ok(sentOf(sessions[0]).includes('plan text'));
  assert.ok(sentOf(sessions[0]).endsWith('User question: Q'));
});

test('sent notes: the second turn in the same session sees the note as unchanged; a changed text is sent in full', async () => {
  const { manager, sessions } = setup();
  const t = thread('a');
  const session = await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  assert.equal(sessions.length, 1);
  assert.ok(!sentOf(session).includes('plan text'));
  assert.ok(sentOf(session).includes('[Note 1, unchanged]'));
  await runTurn(manager, sessions, t, planBuilder('plan text, edited'), { index: 0 });
  assert.ok(sentOf(session).includes('plan text, edited'));
});

test('sent notes: a turn that fails before the CLI confirms the prompt records nothing', async () => {
  const { manager, sessions } = setup();
  const t = thread('a');
  const session = await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0, userTurn: false });
  await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  assert.ok(sentOf(session).includes('plan text'), 'in full again');
  assert.ok(!sentOf(session).includes('unchanged'));
});

test('sent notes: another conversation, a session reset by an edit and a failed resume start without a record', async () => {
  const { manager, sessions, runtime } = setup();
  await runTurn(manager, sessions, thread('a'), planBuilder('plan text'), { index: 0 });
  // A new conversation has its own session.
  const other = await runTurn(manager, sessions, thread('b'), planBuilder('plan text'), { index: 1 });
  assert.ok(sentOf(other).includes('plan text'));
  // An edit reset the conversation: its next session is new.
  const reset = { ...thread('c'), newSessionNext: true };
  const fresh = await runTurn(manager, sessions, reset, planBuilder('plan text'), { index: 2 });
  assert.ok(sentOf(fresh).includes('plan text'));
  // A resume that fails falls back to a new session.
  runtime.resumeError = new Error('gone');
  const resumed = await runTurn(manager, sessions, recorded('d', ['s-old']), planBuilder('plan text'), { index: 3 });
  assert.ok(sentOf(resumed).includes('plan text'));
});

test('sent notes: after a successful rewind the note goes in full; a failed rewind keeps the record', async () => {
  const { manager, sessions } = setup();
  const t = thread('a');
  const session = await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  session.rewindAnswer = { outcome: 'failure', reason: 'x' };
  await manager.rewind(t, 'evt-1');
  await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  assert.ok(sentOf(session).includes('[Note 1, unchanged]'), 'a rewind that failed removed nothing');
  session.rewindAnswer = { outcome: 'success', eventsRemoved: 2 };
  assert.equal((await manager.rewind(t, 'evt-1')).kind, 'rewound');
  await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  assert.ok(sentOf(session).includes('plan text') && !sentOf(session).includes('unchanged'));
});

test('sent notes: after a reset the next session has no record', async () => {
  const { manager, sessions } = setup();
  const t = thread('a');
  await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  manager.resetSession('a');
  const next = await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 1 });
  assert.ok(sentOf(next).includes('plan text'));
});

test('sent notes: after Copilot reports that it compacted the conversation the note goes in full', async () => {
  const { manager, sessions } = setup();
  const t = thread('a');
  const session = await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  // A compaction that only started changes nothing.
  const start = manager.sendMessage(t, planBuilder('plan text'), () => {});
  await flush();
  session.emit('user.message', {}, { id: 'e1' });
  session.emitEvent({ type: 'compaction', phase: 'start' });
  session.emitEvent({ type: 'idle', at: 0 });
  await start;
  assert.ok(sentOf(session).includes('unchanged'));
  const end = manager.sendMessage(t, planBuilder('plan text'), () => {});
  await flush();
  session.emit('user.message', {}, { id: 'e2' });
  session.emitEvent({ type: 'compaction', phase: 'end', success: true });
  session.emitEvent({ type: 'idle', at: 0 });
  await end;
  await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  assert.ok(sentOf(session).includes('plan text') && !sentOf(session).includes('unchanged'));
});

test('sent notes: when the CLI stops unexpectedly the records are forgotten', async () => {
  const { manager, sessions } = setup();
  const t = thread('a');
  const session = await runTurn(manager, sessions, t, planBuilder('plan text'), { index: 0 });
  manager.forgetAllSessions();
  // Resuming the same Copilot session id: nothing is known about what it holds.
  const resumed = await runTurn(manager, sessions, { ...t, sessionIds: [session.id] }, planBuilder('plan text'), { index: 1 });
  assert.ok(sentOf(resumed).includes('plan text'));
});

test('newSessionNext: a command block is not an earlier turn: a reset with only a /help block before the turn has no divider; with an earlier turn it has one (slash-menu verify 6.3)', async () => {
  const block = { id: 'sys', role: 'system', content: 'help', timestamp: 0 };
  const helpOnly = withMessages({ ...recorded('a', ['s-old']), newSessionNext: true }, 2);
  helpOnly.messages.unshift(block);
  const alone = setup();
  const aloneEvents = [];
  await sendAndIdle(alone.manager, alone.sessions, helpOnly, 'one', aloneEvents);
  assert.equal(aloneEvents.some((e) => e.type === 'session-not-resumed'), false, 'a block is not an earlier turn');

  const withEarlier = withMessages({ ...recorded('a', ['s-old']), newSessionNext: true }, 4);
  withEarlier.messages.splice(2, 0, block);
  const earlier = setup();
  const events = [];
  await sendAndIdle(earlier.manager, earlier.sessions, withEarlier, 'one', events);
  assert.equal(events.filter((e) => e.type === 'session-not-resumed').length, 1);
});

// ── instruction-notes (task 3.2): the instruction notes of a session ──

/** An InstructionNotes value as the reader gives it: one used note `AGENTS.md` with `text`, plus `more` entries. */
function instructionNotes(text, more = []) {
  const notes = [...(text === null ? [] : [{ path: 'AGENTS.md', size: text.length, status: 'used' }]), ...more];
  return { text, notes, used: text === null ? 0 : text.length + 200 };
}
const leftOut = (path, size) => ({ path, size, status: 'left-out' });

/** A provider over a changeable result, counting its reads and the left-out notices. */
function instructed(text = 'SECRET INSTRUCTIONS', extra = {}) {
  const state = { text, more: [], reads: 0, notices: [] };
  const instructions = async () => {
    state.reads++;
    return instructionNotes(state.text, state.more);
  };
  const world = setup({ instructions, onInstructionsLeftOut: (...args) => state.notices.push(args), ...extra });
  const createdLines = () => world.entries.filter((e) => e.text.startsWith('Session created'));
  return { ...world, state, createdLines };
}

test('instructions: a created and a resumed session get the text, and the log has its route, paths, sizes and statuses only', async () => {
  const { manager, sessions, runtime, entries, createdLines } = instructed();
  await sendAndIdle(manager, sessions, thread('new'), 'hello');
  await sendAndIdle(manager, sessions, recorded('old', ['s-1']), 'again');
  assert.equal(runtime.created[0].instructions, 'SECRET INSTRUCTIONS');
  assert.equal(runtime.resumed[0][1].instructions, 'SECRET INSTRUCTIONS');
  assert.deepEqual(sessions[0].sent, ['hello'], 'never part of the prompt');
  assert.equal(createdLines().length, 2);
  for (const line of createdLines()) {
    assert.equal(line.level, 'debug');
    assert.match(line.text, /"instructions":"organization-text"/);
    assert.match(line.text, /"instructionNotes":\[\{"path":"AGENTS\.md","size":19,"status":"used"\}\]/);
    assert.doesNotMatch(line.text, /instructionsLength|instructionsCut/);
  }
  assert.ok(entries.every((e) => !e.text.includes('SECRET INSTRUCTIONS')));
});

test('instructions: the line names a left-out note with its size and status', async () => {
  const { manager, state, createdLines } = instructed('x');
  state.more = [leftOut('Kinetic/instructions/A.md', 30000)];
  await manager.getOrCreateSession(thread('a'));
  assert.match(createdLines()[0].text, /\{"path":"Kinetic\/instructions\/A\.md","size":30000,"status":"left-out"\}/);
});

test('instructions: a failed resume\'s fallback create uses the same read', async () => {
  const { manager, sessions, runtime, state } = instructed();
  runtime.resumeError = new Error('Session not found');
  await sendAndIdle(manager, sessions, recorded(), 'hello');
  assert.equal(runtime.resumed[0][1].instructions, 'SECRET INSTRUCTIONS');
  assert.equal(runtime.created[0].instructions, 'SECRET INSTRUCTIONS');
  assert.equal(state.reads, 1);
});

test('instructions: an edit reaches the next session, not the open one, which reads and notifies no more', async () => {
  const { manager, sessions, runtime, state } = instructed('PINEAPPLE');
  state.more = [leftOut('Kinetic/instructions/A.md', 30000)];
  const t = thread('a');
  await sendAndIdle(manager, sessions, t, 'one');
  state.text = 'MANGO';
  await sendAndIdle(manager, sessions, t, 'two');
  assert.equal(state.reads, 1, 'an open session reads no more');
  assert.deepEqual(state.notices, [['a', [leftOut('Kinetic/instructions/A.md', 30000)]]]);
  await sendAndIdle(manager, sessions, thread('b'), 'three');
  assert.deepEqual(runtime.created.map((options) => options.instructions), ['PINEAPPLE', 'MANGO']);
  assert.equal(state.notices.length, 2);
});

test('instructions: a left-out note notifies once per session, created, resumed or rewound; only the left-out notes are passed', async () => {
  const { manager, sessions, runtime, state } = instructed();
  state.more = [leftOut('Kinetic/instructions/A.md', 30000), { path: 'Kinetic/instructions/B.md', size: 0, status: 'unreadable' }];
  await sendAndIdle(manager, sessions, thread('c'), 'one');
  await manager.getOrCreateSession(recorded('r', ['s-r']));
  await manager.rewind(recorded('w', ['s-w']), 'evt-1');
  runtime.resumeError = new Error('Session not found');
  await manager.getOrCreateSession(recorded('f', ['s-f']));
  assert.deepEqual(state.notices.map(([id]) => id), ['c', 'r', 'w', 'f']);
  assert.ok(state.notices.every(([, notes]) => notes.length === 1 && notes[0].path === 'Kinetic/instructions/A.md'));
});

test('instructions: no left-out note, no notice', async () => {
  const { manager, state } = instructed('x');
  await manager.getOrCreateSession(thread('a'));
  assert.deepEqual(state.notices, []);
});

test('instructions: the open session\'s notes are kept for the row and gone when it closes', async () => {
  const { manager, sessions, state } = instructed('x');
  state.more = [leftOut('Kinetic/instructions/A.md', 30000)];
  assert.equal(manager.instructionNotesOf('a'), null);
  await sendAndIdle(manager, sessions, thread('a'), 'one');
  assert.deepEqual(manager.instructionNotesOf('a'), [{ path: 'AGENTS.md', size: 1, status: 'used' }, leftOut('Kinetic/instructions/A.md', 30000)]);
  manager.forgetAllSessions();
  assert.equal(manager.instructionNotesOf('a'), null);
});

test('instructions: without notes the session gets none, and the line says so', async () => {
  const { manager, runtime, state, createdLines } = instructed(null);
  await manager.getOrCreateSession(thread('a'));
  assert.equal('instructions' in runtime.created[0], false);
  assert.match(createdLines()[0].text, /"instructions":"none"/);
  assert.match(createdLines()[0].text, /"instructionNotes":\[\]/);
  assert.deepEqual(state.notices, []);
});

test('instructions: a turn stopped while the notes are read opens no session and shows no notice', async () => {
  for (const open of [
    (manager, signal) => manager.getOrCreateSession(recorded(), signal),
    (manager, signal) => manager.getOrCreateSession(thread('n'), signal),
    (manager, signal) => manager.rewind(recorded(), 'evt-1', signal),
  ]) {
    const controller = new AbortController();
    const notices = [];
    const { manager, runtime } = setup({
      instructions: async () => {
        controller.abort();
        return instructionNotes('x', [leftOut('Kinetic/instructions/A.md', 30000)]);
      },
      onInstructionsLeftOut: (...args) => notices.push(args),
    });
    await assert.rejects(open(manager, controller.signal), (e) => e.name === 'AbortError');
    assert.equal(runtime.resumed.length, 0);
    assert.equal(runtime.created.length, 0);
    assert.deepEqual(notices, []);
  }
});

test('instructions: no "Session created" line at level info', async () => {
  const { logger, entries } = recordingLogger('info');
  const runtime = { beginActivity: () => () => {}, createSession: async () => fakeSession() };
  const manager = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), { timers: fakeTimers(), instructions: async () => instructionNotes('x') });
  await manager.getOrCreateSession(thread('a'));
  assert.deepEqual(entries.filter((e) => e.text.includes('Session created') || /instructions/i.test(e.text)), []);
});

test('instruction changes: a record begins with each created or resumed session and ends when the session is forgotten', async () => {
  const calls = [];
  const instructionChanges = { begin: (id, notes) => calls.push(['begin', id, notes.map((n) => n.path)]), end: (id) => calls.push(['end', id]) };
  const { manager, sessions } = setup({ instructions: async () => instructionNotes('x'), instructionChanges });
  await sendAndIdle(manager, sessions, thread('a'), 'one');
  await manager.getOrCreateSession(recorded('r', ['s-r']));
  assert.deepEqual(calls, [['begin', 'a', ['AGENTS.md']], ['begin', 'r', ['AGENTS.md']]]);
  manager.resetSession('a');
  assert.deepEqual(calls.at(-1), ['end', 'a']);
  manager.forgetAllSessions();
  assert.deepEqual(calls.slice(-1), [['end', 'r']]);
});

test('instruction notes: onInstructionNotes is called for each created or resumed session, when its notes are known', async () => {
  const calls = [];
  const { manager, sessions } = setup({ instructions: async () => instructionNotes('x'), onInstructionNotes: (id) => calls.push([id, manager.instructionNotesOf(id)?.length]) });
  await sendAndIdle(manager, sessions, thread('a'), 'one');
  await manager.getOrCreateSession(recorded('r', ['s-r']));
  assert.deepEqual(calls, [['a', 1], ['r', 1]]);
});

// ── custom-agents (vault-agents 4.2): note agents reach each new or resumed session ──

const noteAgent = (name, tools) => ({ name, displayName: name, description: 'NOTE AGENT DESCRIPTION', prompt: 'NOTE AGENT PROMPT', tools });
const BUILTINS = new Set(['web_fetch', 'task', 'sql']);
const readTool = (name) => ({ name, access: 'read' });
const sessionLines = (entries) => entries.filter((e) => e.text.includes('Session created'));

test('note agents: a new and a resumed session get the agents as they are when it opens', async () => {
  const state = { agents: [explorerAgent, noteAgent('writer', ['vault_read_note'])] };
  const { manager, sessions, runtime } = setup({ agents: () => state.agents, tools: () => [readTool('vault_read_note')], agentBuiltinTools: BUILTINS });
  await sendAndIdle(manager, sessions, thread('n1'), 'hello');
  state.agents = [explorerAgent, noteAgent('writer', ['vault_read_note']), noteAgent('reviewer', ['vault_read_note'])];
  await sendAndIdle(manager, sessions, thread('n2'), 'hello');
  state.agents = [explorerAgent];
  await sendAndIdle(manager, sessions, recorded('n3', ['s-3']), 'hello');
  assert.deepEqual(runtime.created.map((o) => o.agents.map((a) => a.name)), [['notes-explorer', 'writer'], ['notes-explorer', 'writer', 'reviewer']]);
  assert.deepEqual(runtime.resumed[0][1].agents.map((a) => a.name), ['notes-explorer']);
});

test('note agents: an open session is not changed by a note edit; its agents are read once (design.md P6, a known gap, not a requirement)', async () => {
  const state = { reads: 0, agents: [explorerAgent, noteAgent('writer', ['vault_read_note'])] };
  const { manager, sessions, runtime } = setup({ agents: () => { state.reads++; return state.agents; }, tools: () => [readTool('vault_read_note')], agentBuiltinTools: BUILTINS });
  const t = thread('open');
  await sendAndIdle(manager, sessions, t, 'one');
  state.agents = [explorerAgent];
  await sendAndIdle(manager, sessions, t, 'two');
  assert.equal(state.reads, 1);
  assert.equal(runtime.created.length, 1);
  assert.deepEqual(runtime.created[0].agents.map((a) => a.name), ['notes-explorer', 'writer']);
});

test('note agents: a session opened during a pass waits for it, then reads the agents', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const reads = [];
  const { manager, runtime } = setup({
    agentsSettled: async () => { await gate; return { invalid: 0 }; },
    agents: () => { reads.push('agents'); return []; },
  });
  const opening = manager.getOrCreateSession(thread('wait'));
  await flush();
  assert.deepEqual(reads, [], 'not read while a pass runs');
  assert.equal(runtime.created.length, 0);
  release();
  await opening;
  assert.deepEqual(reads, ['agents']);
  assert.equal(runtime.created.length, 1);
});

test('note agents: a resume and a rewind\'s resume wait for the pass too', async () => {
  const order = [];
  const { manager, runtime } = setup({
    agentsSettled: async () => { order.push('settled'); return { invalid: 0 }; },
    agents: () => { order.push('agents'); return []; },
  });
  await manager.getOrCreateSession(recorded('r1', ['s-1']));
  assert.deepEqual(order, ['settled', 'agents']);
  order.length = 0;
  await manager.rewind(recorded('r2', ['s-2']), 'evt-1');
  assert.deepEqual(order, ['settled', 'agents']);
  assert.equal(runtime.resumed.length, 2);
});

test('note agents: a turn stopped while the pass is awaited opens no session', async () => {
  for (const open of [
    (manager, signal) => manager.getOrCreateSession(recorded(), signal),
    (manager, signal) => manager.getOrCreateSession(thread('n'), signal),
    (manager, signal) => manager.rewind(recorded(), 'evt-1', signal),
  ]) {
    const controller = new AbortController();
    const { manager, runtime } = setup({ agentsSettled: async () => { controller.abort(); return { invalid: 1 }; } });
    await assert.rejects(open(manager, controller.signal), (e) => e.name === 'AbortError');
    assert.equal(runtime.resumed.length + runtime.created.length, 0);
  }
});

test('note agents: a failing settle is logged at warn and the session opens with 0 invalid', async () => {
  const { manager, runtime, entries } = setup({ agentsSettled: async () => { throw new Error('boom'); } });
  await manager.getOrCreateSession(thread('f'));
  assert.equal(runtime.created.length, 1);
  assert.equal(entries.filter((e) => e.level === 'warn' && e.text.includes('Agent notes could not be awaited')).length, 1);
  assert.match(sessionLines(entries)[0].text, /"invalidAgents":0/);
});

test('note agents: "Agents can change notes" off removes the write tools from a note agent and the line names them', async () => {
  const { mapAgentTools } = loadSource('core/vault-tools/agent-tool-map.ts');
  const writer = noteAgent('writer', mapAgentTools(['read', 'edit', 'web'], new Set(['web_fetch'])).tools);
  const { manager, runtime, entries } = setup({ agents: () => [explorerAgent, writer], tools: () => [readTool('vault_read_note'), readTool('vault_list_folder'), readTool('vault_search_notes')], agentBuiltinTools: BUILTINS, agentsSettled: async () => ({ invalid: 1 }) });
  await manager.getOrCreateSession(thread('off'));
  const [, passed] = runtime.created[0].agents;
  assert.deepEqual(passed.tools, ['vault_read_note', 'vault_list_folder', 'web_fetch']);
  assert.deepEqual(runtime.created[0].agents[0].tools, explorerAgent.tools, 'the Notes Explorer keeps its read tools');
  assert.equal(writer.tools.length, 7, 'the provider\'s definition is not changed');
  const [line] = sessionLines(entries);
  assert.equal(line.level, 'debug');
  assert.match(line.text, /"agents":\["notes-explorer","writer"\]/);
  assert.match(line.text, /"invalidAgents":1/);
  assert.match(line.text, /"agentToolsRemoved":\{"writer":\["vault_create_note","vault_edit_note","vault_append_note","vault_move_note"\]\}/);
});

test('note agents: with the write tools on nothing is removed and the line has no agentToolsRemoved', async () => {
  const writer = noteAgent('writer', ['vault_read_note', 'vault_create_note']);
  const { manager, runtime, entries } = setup({ agents: () => [writer], tools: () => [readTool('vault_read_note'), { name: 'vault_create_note', access: 'write' }], agentBuiltinTools: BUILTINS });
  await manager.getOrCreateSession(thread('on'));
  assert.deepEqual(runtime.created[0].agents[0].tools, ['vault_read_note', 'vault_create_note']);
  assert.ok(!sessionLines(entries)[0].text.includes('agentToolsRemoved'));
  assert.match(sessionLines(entries)[0].text, /"invalidAgents":0/, '0 is named');
});

test('note agents: an agent left with no tools is passed with [], never dropped and never without the list', async () => {
  const editor = noteAgent('editor', ['vault_create_note', 'vault_edit_note']);
  const { manager, runtime } = setup({ agents: () => [editor], tools: () => [readTool('vault_read_note')], agentBuiltinTools: BUILTINS });
  await manager.getOrCreateSession(thread('none'));
  assert.deepEqual(runtime.created[0].agents.map((a) => [a.name, a.tools]), [['editor', []]]);
});

test('note agents: without agentBuiltinTools the agents pass as they are', async () => {
  const writer = noteAgent('writer', ['vault_create_note']);
  const { manager, runtime } = setup({ agents: () => [writer] });
  await manager.getOrCreateSession(thread('plain'));
  assert.deepEqual(runtime.created[0].agents, [writer]);
});

test('note agents: no prompt or description in the log, and nothing at info', async () => {
  const { manager, entries } = setup({ agents: () => [noteAgent('writer', ['vault_create_note', 'vault_read_note'])], tools: () => [readTool('vault_read_note')], agentBuiltinTools: BUILTINS, agentsSettled: async () => ({ invalid: 2 }) });
  await manager.getOrCreateSession(thread('log'));
  for (const entry of entries) {
    assert.ok(!entry.text.includes('NOTE AGENT PROMPT'), entry.text);
    assert.ok(!entry.text.includes('NOTE AGENT DESCRIPTION'), entry.text);
  }
  const { logger, entries: info } = recordingLogger('info');
  const runtime = { beginActivity: () => () => {}, createSession: async () => fakeSession() };
  const quiet = new ChatSessionManager(() => runtime, logger.forSource('chat-session'), { timers: fakeTimers(), agents: () => [noteAgent('writer', ['vault_read_note'])], agentsSettled: async () => ({ invalid: 2 }), agentBuiltinTools: BUILTINS });
  await quiet.getOrCreateSession(thread('info'));
  assert.deepEqual(info.filter((e) => /Session created|writer|invalidAgents/.test(e.text)), []);
});


// ── agent-picker 3.2: the conversation's selected agent per open ────────────────
const noteDef = (name, extra = {}) => ({ name, displayName: name[0].toUpperCase() + name.slice(1), description: 'SECRET DESCRIPTION', prompt: 'SECRET PROMPT', tools: ['vault_read_note'], ...extra });
const validNote = (definition) => ({ status: 'valid', path: `Kinetic/agents/${definition.name}.md`, title: definition.displayName, definition, dropped: [], warnings: [] });
const invalidNote = (title, kind) => ({ status: 'invalid', path: `Kinetic/agents/${title}.md`, title, reason: { kind } });

function pickerSetup({ notes = [validNote(noteDef('researcher')), validNote(noteDef('reviewer', { model: 'gpt-5' })), validNote(noteDef('odd', { model: 'not-a-model' }))], invalid = [], models = ['auto', 'gpt-5'], session } = {}) {
  const state = { notes, invalid, models };
  const saved = [];
  const fallbacks = [];
  const { logger, entries } = recordingLogger();
  const setupResult = setup({
    session,
    agents: () => state.notes.map((note) => note.definition),
    agentSnapshot: () => ({ all: [...state.notes, ...state.invalid], valid: state.notes, invalid: state.invalid }),
    models: () => state.models,
    onAgentFallback: (t, agent, reason) => fallbacks.push([t.id, agent, reason]),
    onThreadChanged: (t) => saved.push({ id: t.id, agent: t.agent, agentSession: t.agentSession, model: t.model }),
    agentLog: logger.forSource('custom-agents'),
  });
  return { ...setupResult, state, saved, fallbacks, agentEntries: entries };
}
const withAgent = (t, agent) => ({ ...t, ...(agent ? { agent } : {}) });

test('agent: a new conversation with "Chat" passes no selected agent and sets no marker; the session lines name chat', async () => {
  const { manager, sessions, runtime, entries, saved } = pickerSetup();
  await sendAndIdle(manager, sessions, recorded('a', []), 'hi');
  assert.equal('selectedAgent' in runtime.created[0], false);
  assert.equal('deselectAgent' in runtime.created[0], false);
  assert.equal(saved.length, 0);
  assert.match(entries.find((e) => e.text.startsWith('Session created')).text, /selectedAgent[^\n]*chat/);
});

test('agent: a create and a resume with researcher pass it and set the marker to the session\'s id', async () => {
  const { manager, sessions, runtime, saved, entries } = pickerSetup();
  const created = withAgent(recorded('a', []), 'researcher');
  await sendAndIdle(manager, sessions, created, 'hi');
  assert.equal(runtime.created[0].selectedAgent, 'researcher');
  assert.equal(created.agentSession, sessions[0].id);
  assert.deepEqual(saved.at(-1).agentSession, sessions[0].id);
  const resumed = withAgent(recorded('b', ['s-old']), 'researcher');
  await sendAndIdle(manager, sessions, resumed, 'hi');
  assert.equal(runtime.resumed[0][1].selectedAgent, 'researcher');
  assert.equal('deselectAgent' in runtime.resumed[0][1], false);
  assert.equal(resumed.agentSession, 's-old');
  assert.match(entries.find((e) => e.text.startsWith('Session resumed')).text, /selectedAgent[^\n]*researcher/);
  assert.match(entries.find((e) => e.text.startsWith('Session created')).text, /selectedAgent[^\n]*researcher/);
});

test('agent: a plain "Chat" resume (no marker, an older thread) passes no deselectAgent', async () => {
  const { manager, sessions, runtime, saved } = pickerSetup();
  await sendAndIdle(manager, sessions, recorded('a', ['s-old']), 'hi');
  assert.equal('deselectAgent' in runtime.resumed[0][1], false);
  assert.equal('selectedAgent' in runtime.resumed[0][1], false);
  assert.equal(saved.length, 0);
});

test('agent: a "Chat" resume of the marked session passes deselectAgent, also after an edit\'s rewind; the marker stays', async () => {
  const { manager, sessions, runtime } = pickerSetup();
  const marked = { ...recorded('a', ['s-1', 's-2']), agentSession: 's-2' };
  await sendAndIdle(manager, sessions, marked, 'hi');
  assert.equal(runtime.resumed[0][1].deselectAgent, true);
  assert.equal(marked.agentSession, 's-2', 'kept through the deselect');
  // A rewind resume follows the same rule.
  const rewound = { ...recorded('b', ['s-3']), agentSession: 's-3' };
  await manager.rewind(rewound, 'e-1');
  assert.equal(runtime.resumed[1][1].deselectAgent, true);
  assert.equal(rewound.agentSession, 's-3', 'the rewind does not change the marker');
  // A marker naming another session than the one resumed asks nothing.
  const other = { ...recorded('c', ['s-4']), agentSession: 's-1' };
  await sendAndIdle(manager, sessions, other, 'hi');
  assert.equal('deselectAgent' in runtime.resumed[2][1], false);
});

test('agent: a rewind resume with a note agent selects it and sets the marker', async () => {
  const { manager, runtime } = pickerSetup();
  const t = withAgent(recorded('a', ['s-9']), 'researcher');
  await manager.rewind(t, 'e-1');
  assert.equal(runtime.resumed[0][1].selectedAgent, 'researcher');
  assert.equal(t.agentSession, 's-9');
});

test('agent: a new session opened with "Chat" removes the marker (a fallback to a new session, an edit reset)', async () => {
  const { manager, sessions, runtime, saved } = pickerSetup();
  const reset = { ...recorded('a', ['s-1']), agentSession: 's-1', newSessionNext: true };
  await sendAndIdle(manager, sessions, reset, 'hi');
  assert.equal(runtime.created.length, 1);
  assert.equal('agentSession' in reset, false);
  assert.equal(saved.at(-1).agentSession, undefined);
  runtime.resumeError = new Error('gone');
  const failed = { ...recorded('b', ['s-2']), agentSession: 's-2' };
  const events = [];
  await sendAndIdle(manager, sessions, failed, 'hi', events);
  assert.equal(runtime.resumed.at(-1)[1].deselectAgent, true);
  assert.equal('deselectAgent' in runtime.created.at(-1), false, 'a create never deselects');
  assert.equal('agentSession' in failed, false);
  assert.ok(events.some((e) => e.type === 'session-not-resumed'));
});

test('agent: a rejected resume (also from the select step) creates a new session with the selected agent and emits session-not-resumed', async () => {
  const { manager, sessions, runtime } = pickerSetup();
  runtime.resumeError = new Error('select failed');
  const t = { ...withAgent(recorded('a', ['s-old']), 'researcher'), messages: [{ id: 'm1', role: 'user', content: 'x', timestamp: 0 }, { id: 'm2', role: 'assistant', content: 'y', timestamp: 0 }] };
  const events = [];
  await sendAndIdle(manager, sessions, t, 'again', events);
  assert.equal(runtime.created.length, 1);
  assert.equal(runtime.created[0].selectedAgent, 'researcher');
  assert.equal(t.agentSession, sessions.at(-1).id, 'the marker follows the new session');
  assert.ok(events.some((e) => e.type === 'session-not-resumed'));
});

test('agent: a deleted and an invalid selection fall back to "Chat" once, with the callback and the warn line', async () => {
  const { manager, sessions, runtime, fallbacks, agentEntries, saved } = pickerSetup({ invalid: [invalidNote('Draft', 'no-tools')] });
  const gone = withAgent(recorded('a', []), 'vanished');
  await sendAndIdle(manager, sessions, gone, 'one');
  assert.equal('agent' in gone, false);
  assert.equal('selectedAgent' in runtime.created[0], false);
  await sendAndIdle(manager, sessions, gone, 'two');
  const bad = withAgent(recorded('b', []), 'draft');
  await sendAndIdle(manager, sessions, bad, 'one');
  assert.deepEqual(fallbacks, [['a', 'vanished', 'missing'], ['b', 'draft', 'no-tools']]);
  const warns = agentEntries.filter((e) => e.text.startsWith('Selected agent falls back to Chat'));
  assert.equal(warns.length, 2);
  for (const line of warns) { assert.equal(line.level, 'warn'); assert.equal(line.source, 'custom-agents'); }
  assert.match(warns[0].text, /vanished/);
  assert.match(warns[0].text, /missing/);
  assert.match(warns[1].text, /no-tools/);
  assert.ok(saved.length >= 0);
});

test('agent: an offered model of the selected agent becomes the conversation\'s model and the definition keeps it', async () => {
  const { manager, sessions, runtime, saved } = pickerSetup();
  const t = withAgent(recorded('a', []), 'reviewer');
  await sendAndIdle(manager, sessions, t, 'hi');
  assert.equal(t.model, 'gpt-5');
  assert.equal(runtime.created[0].model, 'gpt-5');
  assert.equal(runtime.created[0].agents.find((a) => a.name === 'reviewer').model, 'gpt-5');
  assert.equal(saved.at(-1).model, 'gpt-5');
});

test('agent: a model that is not offered is dropped only for the selected agent, the others keep theirs; one warn line per open, no notice', async () => {
  const { manager, sessions, runtime, agentEntries, fallbacks } = pickerSetup();
  const t = withAgent(recorded('a', []), 'odd');
  await sendAndIdle(manager, sessions, t, 'hi');
  assert.equal(t.model, 'auto');
  const byName = Object.fromEntries(runtime.created[0].agents.map((a) => [a.name, a]));
  assert.equal('model' in byName.odd, false);
  assert.equal(byName.reviewer.model, 'gpt-5', 'the other agents keep their model');
  const warns = agentEntries.filter((e) => e.text.startsWith('Agent model not offered'));
  assert.equal(warns.length, 1);
  assert.equal(warns[0].level, 'warn');
  assert.match(warns[0].text, /odd/);
  assert.match(warns[0].text, /not-a-model/);
  assert.deepEqual(fallbacks, []);
});

test('agent: an unknown catalog drops the selected agent\'s model without a line', async () => {
  const { manager, sessions, runtime, agentEntries } = pickerSetup({ models: null });
  const t = withAgent(recorded('a', []), 'reviewer');
  await sendAndIdle(manager, sessions, t, 'hi');
  assert.equal('model' in runtime.created[0].agents.find((a) => a.name === 'reviewer'), false);
  assert.equal(t.model, 'auto');
  assert.equal(agentEntries.filter((e) => e.level === 'warn').length, 0);
});

test('agent: no line holds an agent\'s prompt or description', async () => {
  const { manager, sessions, entries, agentEntries } = pickerSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'odd'), 'hi');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', ['s-1']), 'vanished'), 'hi');
  for (const line of [...entries, ...agentEntries]) {
    assert.ok(!line.text.includes('SECRET PROMPT'), line.text);
    assert.ok(!line.text.includes('SECRET DESCRIPTION'), line.text);
  }
});

test('agent: without an agentSnapshot every conversation runs with "Chat" (a stored agent is ignored)', async () => {
  const { manager, sessions, runtime } = setup({ agents: () => [noteDef('researcher')] });
  const t = withAgent(recorded('a', []), 'researcher');
  await sendAndIdle(manager, sessions, t, 'hi');
  assert.equal('selectedAgent' in runtime.created[0], false);
  assert.equal(t.agent, 'researcher');
});

// writable-folders 1.1: a note agent has no tool objects of its own; it names tools of the session, so its write calls run the session's handlers (and so its write scope).
test('note agents: a write tool in a note agent\'s list is the session\'s one tool of that name, so delegation shares its handler', async () => {
  const writer = noteAgent('writer', ['vault_read_note', 'vault_create_note', 'vault_edit_note']);
  const tools = [readTool('vault_read_note'), { name: 'vault_create_note', access: 'write', handler: async () => ({ ok: true, text: 'create' }) }, { name: 'vault_edit_note', access: 'write', handler: async () => ({ ok: true, text: 'edit' }) }];
  const { manager, runtime } = setup({ agents: () => [writer], tools: () => tools, agentBuiltinTools: BUILTINS });
  await manager.getOrCreateSession(thread('shared'));
  const [options] = runtime.created;
  assert.deepEqual(options.agents[0].tools, ['vault_read_note', 'vault_create_note', 'vault_edit_note']);
  for (const name of options.agents[0].tools) {
    const same = options.tools.filter((tool) => tool.name === name);
    assert.equal(same.length, 1, `${name} is offered once`);
    assert.equal(same[0], tools.find((tool) => tool.name === name), `${name} is the plugin's own object`);
  }
});

test('note agents: a note agent\'s write tool is the session\'s, so it is refused outside "Writable folders" and adds no review (writable-folders 2.5)', async () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const vault = fakeVault({ notes: { 'Wiki/test/raw/Source.md': 'Status: draft\n', 'Wiki/test/pages/Topic.md': 'Status: draft\n' } });
  const { logger } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: ['Wiki/test/pages'] };
  const vaultTools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  vaultTools.reviews.bind('a1', 'conv', 't1');
  vaultTools.reviews.bind('a2', 'conv', 't1');
  const writer = noteAgent('writer', ['vault_read_note', 'vault_edit_note']);
  const { manager, runtime } = setup({ agents: () => [writer], tools: () => vaultTools.tools(), agentBuiltinTools: BUILTINS });
  await manager.getOrCreateSession(thread('writable'));
  const [options] = runtime.created;
  assert.deepEqual(options.agents[0].tools, ['vault_read_note', 'vault_edit_note']);
  const editTool = options.tools.find((tool) => tool.name === 'vault_edit_note');
  const refused = await editTool.handler({ path: 'Wiki/test/raw/Source.md', old_text: 'Status: draft', new_text: 'Status: final' }, { toolCallId: 'a1' });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'refused: writable');
  assert.equal(vault.textOf('Wiki/test/raw/Source.md'), 'Status: draft\n');
  assert.deepEqual(vaultTools.reviews.list('conv'), []);
  const applied = await editTool.handler({ path: 'Wiki/test/pages/Topic.md', old_text: 'Status: draft', new_text: 'Status: final' }, { toolCallId: 'a2' });
  assert.equal(applied.ok, true);
  assert.deepEqual(vaultTools.reviews.list('conv').map((r) => r.path), ['Wiki/test/pages/Topic.md']);
});

test('agent: the selected agent\'s tool list does not widen the session\'s tools (agent-scopes 1.1)', async () => {
  const writer = noteAgent('writer', ['vault_read_note', 'vault_edit_note']);
  const tools = [readTool('vault_read_note')];
  const { manager, runtime, sessions } = setup({
    agents: () => [writer], tools: () => tools, agentBuiltinTools: BUILTINS,
    agentSnapshot: () => ({ all: [validNote(writer)], valid: [validNote(writer)], invalid: [] }),
  });
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'writer'), 'hi');
  assert.equal(runtime.created[0].selectedAgent, 'writer');
  assert.deepEqual(runtime.created[0].tools.map((t) => t.name), ['vault_read_note']);
  assert.deepEqual(runtime.created[0].agents[0].tools, ['vault_read_note']);
});

// ── The selected agent's folders reach the session (agent-scopes 3.1) ────────

const { VaultTools: FolderVaultTools } = loadSource('core/vault-tools/service.ts');
const { NOTES_EXPLORER } = loadSource('core/vault-tools/notes-explorer.ts');
const { fakeVault: folderVault } = require('./helpers/fake-vault.cjs');

const folderNote = (name, tools, read) => ({ ...validNote(noteAgent(name, tools)), folders: { read, write: null } });

/** A manager on the real vault tools, with `curator` (reads Wiki) and `helper` (no folders) as agent notes. */
function folderSetup() {
  const notes = [folderNote('curator', ['vault_read_note', 'task'], ['Wiki']), folderNote('helper', ['vault_read_note'], null)];
  const vault = folderVault({ notes: { 'Wiki/a.md': 'wiki text', 'Projects/Plan.md': 'plan text' } });
  const { logger } = recordingLogger();
  const vaultTools = new FolderVaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: false, vaultToolsFolders: [] }) });
  const asked = [];
  const parts = setup({
    agents: () => [NOTES_EXPLORER, ...notes.map((note) => note.definition)],
    tools: (agent) => { asked.push(agent); return vaultTools.tools(agent); },
    agentBuiltinTools: BUILTINS,
    agentSnapshot: () => ({ all: notes, valid: notes, invalid: [] }),
  });
  return { ...parts, notes, asked };
}
const reading = (options, path) => options.tools.find((tool) => tool.name === 'vault_read_note').handler({ path }, { toolCallId: 'c' });

test('related notes: without Latent an agent that lists the tool, or `search`, does not get it (semantic-related-tools 3.2)', async () => {
  const { mapAgentTools } = loadSource('core/vault-tools/agent-tool-map.ts');
  for (const [listed, kept] of [['search', ['vault_search_notes']], ['vault_related_notes', []]]) {
    const notes = [folderNote('finder', mapAgentTools([listed], new Set()).tools, null)];
    const { logger } = recordingLogger();
    const vaultTools = new FolderVaultTools({ port: folderVault(), log: logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: false, vaultToolsFolders: [] }) });
    const { manager, sessions, runtime } = setup({
      agents: () => notes.map((note) => note.definition),
      tools: (agent) => vaultTools.tools(agent),
      agentBuiltinTools: BUILTINS,
      agentSnapshot: () => ({ all: notes, valid: notes, invalid: [] }),
    });
    await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'finder'), 'hi');
    const [created] = runtime.created;
    assert.ok(!created.tools.some((tool) => tool.name === 'vault_related_notes'), listed);
    assert.deepEqual(created.agents[0].tools, kept, listed);
  }
});

test('agent folders: create and resume ask for the tools with the selected agent\'s entries, "Chat" with none; the session lines carry counts only', async () => {
  const { manager, sessions, runtime, asked, entries } = folderSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', ['s-old']), 'curator'), 'hi');
  await sendAndIdle(manager, sessions, recorded('c', []), 'hi');
  const entry = { name: 'curator', read: ['Wiki'], write: null };
  assert.deepEqual(asked, [entry, entry, undefined]);
  assert.equal((await reading(runtime.created[0], 'Projects/Plan.md')).reason, 'refused: agent read');
  assert.equal((await reading(runtime.resumed[0][1], 'Projects/Plan.md')).reason, 'refused: agent read');
  const lines = entries.filter((e) => /^Session (created|resumed)/.test(e.text));
  const counted = lines.filter((e) => e.text.includes('"agentFolders":{"read":1,"write":"all"}'));
  assert.equal(counted.length, 3, lines.map((e) => e.text).join('\n'));
  assert.ok(lines.at(-1).text.includes('"selectedAgent":"chat"') && !lines.at(-1).text.includes('agentFolders'));
  assert.ok(lines.every((e) => !e.text.includes('Wiki')), 'no folder text');
});

test('agent folders: the Notes Explorer of a selected agent gets the agent\'s own read tool; a delegated note agent in "Chat" reads globally', async () => {
  const { manager, sessions, runtime } = folderSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  const [selected] = runtime.created;
  const explorer = selected.agents.find((a) => a.name === 'notes-explorer');
  assert.ok(explorer.tools.includes('vault_read_note'));
  assert.equal(selected.tools.filter((t) => t.name === 'vault_read_note').length, 1);
  assert.equal((await reading(selected, 'Projects/Plan.md')).reason, 'refused: agent read');
  await sendAndIdle(manager, sessions, recorded('b', []), 'hi');
  assert.equal((await reading(runtime.created[1], 'Projects/Plan.md')).ok, true);
});

test('agent folders: an edited note\'s entries reach the next session only', async () => {
  const { manager, sessions, runtime, notes } = folderSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  notes[0].folders = { read: ['Projects'], write: null };
  assert.equal((await reading(runtime.created[0], 'Projects/Plan.md')).reason, 'refused: agent read');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', []), 'curator'), 'hi');
  assert.equal((await reading(runtime.created[1], 'Projects/Plan.md')).ok, true);
});

// ── The selected agent's search scopes reach the session (agent-search-scopes 1.3) ──

/** As folderSetup, with `curator` (scope `secret pages`) and `helper` (scope `other scope`) as agent notes. */
function scopeSetup() {
  const notes = [
    { ...validNote(noteAgent('curator', ['vault_read_note', 'vault_search_notes', 'task'])), folders: { read: null, write: null }, search: ['secret pages'] },
    { ...validNote(noteAgent('helper', ['vault_search_notes'])), folders: { read: null, write: null }, search: ['other scope'] },
  ];
  const vault = folderVault({ notes: { 'Wiki/a.md': 'wiki text' } });
  const { logger } = recordingLogger();
  const vaultTools = new FolderVaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: false, vaultToolsFolders: [] }) });
  const asked = [];
  const parts = setup({
    agents: () => [NOTES_EXPLORER, ...notes.map((note) => note.definition)],
    tools: (agent) => { asked.push(agent); return vaultTools.tools(agent); },
    agentBuiltinTools: BUILTINS,
    agentSnapshot: () => ({ all: notes, valid: notes, invalid: [] }),
  });
  return { ...parts, notes, asked, vaultTools };
}
const searchToolOf = (tools) => tools.find((tool) => tool.name === 'vault_search_notes');

test('search scopes: the selected agent\'s list reaches the tools on create and resume; "Chat" and a delegated agent have none', async () => {
  const { manager, sessions, asked, runtime, vaultTools } = scopeSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', ['s-old']), 'curator'), 'hi');
  await sendAndIdle(manager, sessions, recorded('c', []), 'hi');
  const entry = { name: 'curator', read: null, write: null, search: ['secret pages'] };
  assert.deepEqual(asked, [entry, entry, undefined]);
  // Under "Chat" the delegated agents share the session's tools, which are the unscoped ones.
  assert.equal(searchToolOf(runtime.created[1].tools), searchToolOf(vaultTools.tools()));
  // The Notes Explorer of the selected agent searches with the session's one search tool, the agent's own.
  const [selected] = runtime.created;
  assert.ok(selected.agents.find((a) => a.name === 'notes-explorer').tools.includes('vault_search_notes'));
  assert.equal(selected.tools.filter((t) => t.name === 'vault_search_notes').length, 1);
  assert.notEqual(searchToolOf(selected.tools), searchToolOf(vaultTools.tools()));
  assert.deepEqual(searchToolOf(selected.tools).parameters.properties.scope.enum, ['secret pages']);
  assert.equal('scope' in searchToolOf(runtime.created[1].tools).parameters.properties, false);
});

test('search scopes: an edited note\'s list reaches the next session only', async () => {
  const { manager, sessions, asked, notes } = scopeSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  notes[0].search = ['secret pages', 'secret sources'];
  assert.equal(asked.length, 1, 'the open session keeps its tools');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', []), 'curator'), 'hi');
  assert.deepEqual(asked[1].search, ['secret pages', 'secret sources']);
});

test('search scopes: the session lines count the scopes and never name them', async () => {
  const { manager, sessions, entries } = scopeSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', ['s-old']), 'curator'), 'hi');
  await manager.rewind(withAgent(recorded('c', ['s-c']), 'curator'), 'e-1');
  await sendAndIdle(manager, sessions, recorded('d', []), 'hi');
  const lines = entries.filter((e) => /^Session (created|resumed)/.test(e.text) && e.source === 'chat-session');
  assert.ok(lines.length >= 5, lines.map((e) => e.text).join('\n'));
  assert.equal(lines.filter((e) => e.text.includes('"agentSearchScopes":1')).length, lines.length - 1);
  assert.ok(!lines.at(-1).text.includes('agentSearchScopes'), 'none for "Chat"');
  assert.doesNotMatch(entries.map((e) => e.text).join('\n'), /secret pages|other scope/);
});

// ── baseline before agent-folders-hint (1.1) ─────────────────────────────────
test('baseline: a selected agent without folders and every other agent get their prompt unchanged on create, resume and a rewind resume', async () => {
  const { manager, sessions, runtime, notes } = folderSetup();
  const prompts = Object.fromEntries([NOTES_EXPLORER, ...notes.map((note) => note.definition)].map((a) => [a.name, a.prompt]));
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'helper'), 'hi');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', ['s-old']), 'helper'), 'hi');
  await manager.rewind(withAgent(recorded('c', ['s-c']), 'helper'), 'e-1');
  await sendAndIdle(manager, sessions, recorded('d', []), 'hi');
  await sendAndIdle(manager, sessions, withAgent(recorded('e', []), 'curator'), 'hi');
  const options = [...runtime.created, ...runtime.resumed.map(([, o]) => o)];
  assert.equal(options.length, 5);
  for (const { agents, selectedAgent } of options) {
    for (const agent of agents) {
      if (agent.name === 'curator' && selectedAgent === 'curator') continue;
      assert.equal(agent.prompt, prompts[agent.name], agent.name);
    }
  }
});

test('baseline: the system message of a session with a selected agent with folders equals the one without', async () => {
  const { manager, sessions, runtime } = folderSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  await sendAndIdle(manager, sessions, withAgent(recorded('b', []), 'helper'), 'hi');
  assert.equal(runtime.created[0].systemMessage, runtime.created[1].systemMessage);
});

// ── the selected agent is told its folders (agent-folders-hint 2.1) ──────────

/** A manager on the real vault tools, with the agent notes of a case and the folders bound as chat-view binds them. */
function toldSetup({ settings = {}, notes } = {}) {
  const live = { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: [], ...settings };
  const vault = folderVault({ notes: { 'Wiki/test/a.md': 'wiki text', 'Wiki/test/pages/p.md': 'page text', 'Archive/old.md': 'old text', 'Projects/Plan.md': 'plan text' } });
  const { logger } = recordingLogger();
  const vaultTools = new FolderVaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => live });
  const parts = setup({
    agents: () => [NOTES_EXPLORER, ...notes.map((note) => note.definition)],
    tools: (agent) => vaultTools.tools(agent),
    agentFolders: (agent) => vaultTools.agentFolders(agent),
    agentBuiltinTools: BUILTINS,
    agentSnapshot: () => ({ all: notes, valid: notes, invalid: [] }),
  });
  return { ...parts, live, notes };
}

const WRITE_TOOLS = ['vault_read_note', 'vault_edit_note', 'vault_create_note'];
const toldNote = (name, read, write, tools = WRITE_TOOLS) => ({ ...validNote(noteAgent(name, tools)), folders: { read, write } });
const curatorNote = (read = ['Wiki/test'], write = ['Wiki/test/pages'], tools) => toldNote('curator', read, write, tools);
const promptOf = (options, name) => options.agents.find((a) => a.name === name).prompt;
const lineOf = (options, name = 'curator') => {
  const prompt = promptOf(options, name);
  return prompt === 'NOTE AGENT PROMPT' ? null : prompt.replace('NOTE AGENT PROMPT\n\n', '');
};
const TAIL = '. A read or change outside the folders named for it is refused; if the work needs another folder, tell the user.';
const READS = (f) => `Your folders: you read notes only in ${f}`;

async function open(parts, { agent = 'curator', id = 'a', sessions = [] } = {}) {
  await sendAndIdle(parts.manager, parts.sessions, withAgent(recorded(id, sessions), agent), 'hi');
  return sessions.length ? parts.runtime.resumed.at(-1)[1] : parts.runtime.created.at(-1);
}

test('told: the selected agent knows its folders on create; the other agents\' prompts are unchanged', async () => {
  const parts = toldSetup({ notes: [curatorNote(), toldNote('other', ['Projects'], null)] });
  const options = await open(parts);
  assert.equal(lineOf(options), `${READS('`Wiki/test`')}; you create and change notes only in \`Wiki/test/pages\`${TAIL}`);
  assert.equal(promptOf(options, 'curator'), `NOTE AGENT PROMPT\n\n${lineOf(options)}`);
  assert.equal(promptOf(options, 'other'), 'NOTE AGENT PROMPT');
  assert.equal(promptOf(options, 'notes-explorer'), NOTES_EXPLORER.prompt);
  assert.equal(parts.notes[0].definition.prompt, 'NOTE AGENT PROMPT', 'the note\'s definition is not changed');
});

test('told: a resumed session tells the agent again, with the folders that apply now', async () => {
  const parts = toldSetup({ notes: [curatorNote()] });
  await open(parts);
  parts.notes[0].folders = { read: ['Wiki/test'], write: ['Wiki/test/meta'] };
  const options = await open(parts, { id: 'b', sessions: ['s-old'] });
  assert.match(lineOf(options), /create and change notes only in `Wiki\/test\/meta`/);
});

test('told: a rewind resume gets the line too', async () => {
  const parts = toldSetup({ notes: [curatorNote()] });
  await parts.manager.rewind(withAgent(recorded('r', ['s-r']), 'curator'), 'e-1');
  assert.match(lineOf(parts.runtime.resumed[0][1]), /^Your folders: you read notes only in `Wiki\/test`/);
});

test('told: only the field the note gives', async () => {
  const parts = toldSetup({ notes: [toldNote('curator', ['Projects'], null)] });
  assert.equal(lineOf(await open(parts)), `${READS('`Projects`')}${TAIL}`);
});

test('told: ignored entries are not named', async () => {
  const parts = toldSetup({ settings: { vaultToolsFolders: ['Wiki/test'] }, notes: [toldNote('curator', ['Wiki/test', 'Archive'], null)] });
  assert.equal(lineOf(await open(parts)), `${READS('`Wiki/test`')}${TAIL}`);
});

test('told: a field with every entry ignored says no note can be changed and names no folder', async () => {
  const parts = toldSetup({ settings: { vaultWritableFolders: ['Wiki/test/meta'] }, notes: [toldNote('curator', null, ['Wiki/test/pages'])] });
  const line = lineOf(await open(parts));
  assert.equal(line, `Your folders: you can change no note, because none of the folders in your kinetic-write is writable in this vault${TAIL}`);
});

test('told: no write part with "Agents can change notes" off or an agent whose tools only read', async () => {
  const off = toldSetup({ settings: { vaultWriteToolsEnabled: false }, notes: [curatorNote()] });
  assert.equal(lineOf(await open(off)), `${READS('`Wiki/test`')}${TAIL}`);
  const readOnly = toldSetup({ notes: [curatorNote(undefined, undefined, ['vault_read_note'])] });
  assert.equal(lineOf(await open(readOnly)), `${READS('`Wiki/test`')}${TAIL}`);
});

test('told: no line for "Chat" or a note agent with no or empty fields', async () => {
  const parts = toldSetup({ notes: [curatorNote(), toldNote('plain', null, null), toldNote('empty', [], [])] });
  for (const [agent, id] of [[null, 'a'], ['plain', 'b'], ['empty', 'c']]) {
    const options = await open(parts, { agent, id });
    for (const definition of options.agents) assert.equal(definition.prompt, definition.name === 'notes-explorer' ? NOTES_EXPLORER.prompt : 'NOTE AGENT PROMPT', `${agent} ${definition.name}`);
  }
});

test('told: a later turn in the same session gets no new line, and the tools check live', async () => {
  const parts = toldSetup({ notes: [curatorNote(['Wiki/test'], null)] });
  const t = withAgent(recorded('a', []), 'curator');
  await sendAndIdle(parts.manager, parts.sessions, t, 'one');
  parts.notes[0].folders = { read: ['Wiki/test', 'Archive'], write: null };
  await sendAndIdle(parts.manager, parts.sessions, t, 'two');
  assert.equal(parts.runtime.created.length, 1);
  assert.equal(parts.runtime.resumed.length, 0);
  assert.equal((await reading(parts.runtime.created[0], 'Archive/old.md')).reason, 'refused: agent read');
});

test('told: without the agentFolders option there is no line', async () => {
  const { manager, sessions, runtime, entries } = folderSetup();
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'curator'), 'hi');
  assert.equal(promptOf(runtime.created[0], 'curator'), 'NOTE AGENT PROMPT');
  assert.match(sessionLines(entries)[0].text, /"agentFoldersLine":false/);
});

test('log: "Session created" says whether the folder line was added, never its text or a folder; absent for "Chat"', async () => {
  const parts = toldSetup({ notes: [curatorNote(), toldNote('plain', null, null)] });
  await open(parts, { id: 'a' });
  await open(parts, { agent: 'plain', id: 'b' });
  await open(parts, { agent: null, id: 'c' });
  await open(parts, { id: 'd', sessions: ['s-old'] });
  await parts.manager.rewind(withAgent(recorded('e', ['s-e']), 'curator'), 'e-1');
  const lines = sessionLines(parts.entries).map((e) => e.text);
  assert.deepEqual(lines.map((text) => text.match(/"agentFoldersLine":(true|false)/)?.[1] ?? null), ['true', 'false', null, 'true', 'true']);
  const all = parts.entries.filter((e) => e.source === 'chat-session').map((e) => e.text).join('\n');
  assert.doesNotMatch(all, /Wiki|Your folders|refused; if the work/);
});

// ── baseline before vault-skills (1.2) ───────────────────────────────────────
test('baseline: create and resume options carry agents and instructions and no skills key', async () => {
  const { manager, sessions, runtime } = setup({ agents: () => [explorerAgent], instructions: async () => ({ text: 'Be brief.', notes: [] }) });
  await sendAndIdle(manager, sessions, thread('sk1'), 'hello');
  await sendAndIdle(manager, sessions, recorded('sk2', ['s-5']), 'hello');
  for (const options of [runtime.created[0], runtime.resumed[0][1]]) {
    assert.equal(options.instructions, 'Be brief.');
    assert.deepEqual(options.agents.map((a) => a.name), ['notes-explorer']);
    assert.equal('skills' in options, false);
  }
});

// ── the session's skills (vault-skills 4.1) ──────────────────────────────────
const skillOf = (name) => ({ status: 'valid', path: `Kinetic/skills/${name}.md`, title: name, name, displayTitle: name, description: `SECRET ${name}`, userInvocable: true, disableModelInvocation: false, warnings: [] });

function skillRegistry(names) {
  const state = { names, reads: [], settled: 0 };
  return {
    state,
    snapshot: () => ({ valid: state.names.map(skillOf) }),
    read: async (name) => { state.reads.push(name); return `SECRET body ${name}`; },
    settled: async () => { state.settled++; },
  };
}

const skilledAgent = (skills) => ({ ...validNote(noteAgent('wiki-curator', [])), skills });
const withSkillAgent = (skills) => ({ agentSnapshot: () => ({ all: [skilledAgent(skills)], valid: [skilledAgent(skills)], invalid: [] }) });
const listOf = (options) => options.skills.list().map((s) => s.name);

test('skills: "Chat" gets every valid skill on create and resume; the registry is awaited', async () => {
  const registry = skillRegistry(['lint-links', 'wiki-ingest']);
  const { manager, sessions, runtime } = setup({ skills: registry });
  await sendAndIdle(manager, sessions, thread('k1'), 'hello');
  await sendAndIdle(manager, sessions, recorded('k2', ['s-5']), 'hello');
  assert.deepEqual(listOf(runtime.created[0]), ['lint-links', 'wiki-ingest']);
  assert.deepEqual(listOf(runtime.resumed[0][1]), ['lint-links', 'wiki-ingest']);
  assert.equal(registry.state.settled, 2);
  assert.equal('directory' in runtime.created[0].skills.list()[0], false);
});

test('skills: a selected agent with kinetic-skills gets only those; a skill added later is in the next list; read refuses others', async () => {
  const registry = skillRegistry(['lint-links', 'wiki-ingest']);
  const { manager, runtime } = setup({ skills: registry, ...withSkillAgent(['wiki-ingest', 'nope', 'later']) });
  await manager.getOrCreateSession({ ...thread('k3'), agent: 'wiki-curator' });
  const source = runtime.created[0].skills;
  assert.deepEqual(listOf(runtime.created[0]), ['wiki-ingest']);
  registry.state.names = ['later', 'lint-links', 'wiki-ingest'];
  assert.deepEqual(listOf(runtime.created[0]), ['later', 'wiki-ingest']);
  assert.equal(await source.read('lint-links'), null);
  assert.equal(await source.read('wiki-ingest'), 'SECRET body wiki-ingest');
  assert.deepEqual(registry.state.reads, ['wiki-ingest']);
});

test('skills: log lines hold names and counts only; one warn per unknown name at each open', async () => {
  const registry = skillRegistry(['lint-links', 'wiki-ingest']);
  const { logger: agentLog, entries: agentEntries } = recordingLogger();
  const { manager, sessions, entries } = setup({ skills: registry, agentLog: agentLog.forSource('custom-agents'), ...withSkillAgent(['wiki-ingest', 'nope']) });
  await sendAndIdle(manager, sessions, { ...thread('k4'), agent: 'wiki-curator' }, 'hello');
  await sendAndIdle(manager, sessions, { ...recorded('k5', ['s-5']), agent: 'wiki-curator' }, 'hello');
  assert.deepEqual(agentEntries.filter((e) => e.text.startsWith('Agent skill not found')).map((e) => [e.level, e.text]), [
    ['warn', 'Agent skill not found {"agent":"wiki-curator","skill":"nope"}'],
    ['warn', 'Agent skill not found {"agent":"wiki-curator","skill":"nope"}'],
  ]);
  const created = entries.find((e) => e.text.startsWith('Session created'));
  assert.match(created.text, /"skills":\["wiki-ingest"\]/);
  const resumed = entries.find((e) => e.text.startsWith('Session resumed'));
  assert.match(resumed.text, /"skills":1/);
  assert.equal(entries.concat(agentEntries).some((e) => e.text.includes('SECRET')), false);
});

test('skills: without a skill registry the options carry no skills', async () => {
  const { manager, sessions, runtime } = setup();
  await sendAndIdle(manager, sessions, thread('k6'), 'hello');
  assert.equal('skills' in runtime.created[0], false);
});

// ── reloading skills in open sessions (vault-skills 4.2) ─────────────────────
function reloadSetup({ session, ...options } = {}) {
  const listeners = new Set();
  const timers = fakeTimers();
  const world = setup({
    session, timers,
    skills: skillRegistry(['wiki-ingest']),
    skillsChanged: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    ...options,
  });
  const change = () => { for (const listener of [...listeners]) listener(); };
  return { ...world, timers, change, listeners };
}
const reloadLines = (entries) => entries.filter((e) => /^Skills reload/.test(e.text)).map((e) => [e.level, e.text.split(' Error:')[0]]);

test('reload: three changes within 500 ms give one reload per open session; a closed session gets none', async () => {
  const { manager, sessions, runtime, timers, change, entries } = reloadSetup();
  for (const id of ['r1', 'r2', 'r3']) await manager.getOrCreateSession(thread(id));
  await manager.closeSession('r3');
  change(); timers.advance(200); change(); timers.advance(200); change();
  timers.advance(499);
  assert.deepEqual(sessions.map((s) => s.reloads), [0, 0, 0]);
  timers.advance(1);
  await flush();
  assert.deepEqual(sessions.map((s) => s.reloads), [1, 1, 0]);
  assert.equal(runtime.created.length, 3);
  assert.deepEqual(reloadLines(entries), [['debug', 'Skills reloaded in sessions {"sessions":2,"cause":"skill notes changed"}']]);
});

test('reload: a session with a running turn reloads after the turn; the next message waits for the reload', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { manager, sessions, timers, change } = reloadSetup({ session: { reload: () => gate } });
  const t = thread('r4');
  const first = manager.sendMessage(t, 'one', () => {});
  await flush();
  change();
  timers.advance(500);
  assert.equal(sessions[0].reloads, 0);
  sessions[0].emit('session.idle');
  await first;
  await flush();
  assert.equal(sessions[0].reloads, 1);
  const second = manager.sendMessage(t, 'two', () => {});
  await flush();
  assert.deepEqual(sessions[0].sent, ['one'], 'sent before the reload resolved');
  release();
  await flush();
  assert.deepEqual(sessions[0].sent, ['one', 'two']);
  sessions[0].emit('session.idle');
  await second;
});

test('reload: a change still being debounced reaches the session before the next message', async () => {
  const { manager, sessions, change } = reloadSetup();
  await sendAndIdle(manager, sessions, thread('r5'), 'one');
  change();
  await sendAndIdle(manager, sessions, thread('r5'), 'two');
  assert.equal(sessions[0].reloads, 1);
});

test('reload: a rejected reload logs one warning, lets the next message send, and the next change reloads again', async () => {
  const { manager, sessions, timers, change, entries } = reloadSetup({ session: { reload: () => Promise.reject(new Error('no rpc')) } });
  const t = thread('r6');
  const first = manager.sendMessage(t, 'one', () => {});
  await flush();
  change();
  timers.advance(500);
  sessions[0].emit('session.idle');
  await first;
  await sendAndIdle(manager, sessions, t, 'two');
  assert.deepEqual(sessions[0].sent, ['one', 'two']);
  assert.deepEqual(reloadLines(entries).filter(([level]) => level === 'warn'), [['warn', `Skills reload failed {"conversation":"r6","session":"${sessions[0].id}"}`]]);
  change();
  timers.advance(500);
  await flush();
  assert.equal(sessions[0].reloads, 2);
});

test('reload: after dispose nothing reloads', async () => {
  const { manager, sessions, timers, change, listeners } = reloadSetup();
  await manager.getOrCreateSession(thread('r7'));
  change();
  manager.dispose();
  assert.equal(listeners.size, 0);
  timers.advance(500);
  await flush();
  assert.equal(sessions[0].reloads, 0);
});

// ── A finished todo list is hidden at the next prompt (todo-list-scope 2.1) ──

const hiddenLines = (entries) => entries.filter((e) => e.text.startsWith('Finished todo list hidden'));

/** A manager whose fake sessions read `state.rows`; `lists` are the lists onTodos got. */
function todoSetup(rows = [], options = {}) {
  const state = { rows };
  const lists = [];
  const parts = setup({ ...options, session: { todos: () => state.rows }, onTodos: (id, list) => lists.push(list) });
  return { ...parts, state, lists };
}

/** Sends `text`, has the agent write `rows` during the turn, and ends it. */
async function todoTurn({ manager, sessions, state }, t, text, rows) {
  const before = sessions.length;
  const turn = manager.sendMessage(t, text, () => {});
  await flush();
  const session = sessions.length > before ? sessions.at(-1) : sessions.find((s) => s.sent.includes(text));
  if (rows) {
    state.rows = rows;
    session.emit('session.todos_changed');
    await manager.todosSettled(t.id);
  }
  session.emitEvent({ type: 'idle', at: 0 });
  await turn;
  await manager.todosSettled(t.id);
}

const finished = [todo('a'), todo('b'), todo('c')];

test('todo list: a finished list stays until the next prompt', async () => {
  const world = todoSetup();
  await todoTurn(world, thread('t1'), 'one', finished);
  assert.deepEqual(world.manager.todos('t1'), finished);
  assert.deepEqual(world.lists.at(-1), finished);
  assert.equal(hiddenLines(world.entries).length, 0, 'no sweep at turn end');
});

for (const [name, make] of [
  ['"Chat"', () => ({ world: todoSetup(), t: thread('t1') })],
  ['a note agent', () => {
    const notes = [validNote(noteDef('researcher'))];
    return { world: todoSetup([], { agentSnapshot: () => ({ all: notes, valid: notes, invalid: [] }) }), t: withAgent(thread('t1'), 'researcher') };
  }],
]) {
  test(`todo list: a finished list is hidden at the next prompt and the new list shows alone, with ${name}`, async () => {
    const { world, t } = make();
    await todoTurn(world, t, 'one', finished);
    const turn = world.manager.sendMessage(t, 'two', () => {});
    await flush();
    assert.deepEqual(world.manager.todos('t1'), []);
    assert.deepEqual(world.lists.at(-1), []);
    assert.deepEqual(hiddenLines(world.entries).map((e) => e.text), ['Finished todo list hidden {"rows":3,"reason":"turn-start"}']);
    const added = [todo('d', 'pending'), todo('e', 'pending')];
    world.state.rows = [...finished, ...added];
    world.sessions[0].emit('session.todos_changed');
    await world.manager.todosSettled('t1');
    assert.deepEqual(world.manager.todos('t1'), added);
    assert.deepEqual(world.lists.at(-1), added);
    world.sessions[0].emitEvent({ type: 'idle', at: 0 });
    await turn;
  });
}

test('todo list: a half-done list keeps showing at the next prompt', async () => {
  const world = todoSetup();
  const rows = [todo('a'), todo('b'), todo('c', 'pending')];
  await todoTurn(world, thread('t1'), 'one', rows);
  await todoTurn(world, thread('t1'), 'two');
  assert.deepEqual(world.manager.todos('t1'), rows);
  assert.equal(hiddenLines(world.entries).length, 0);
});

test('todo list: a reopened conversation whose list is finished shows only what the turn adds', async () => {
  const world = todoSetup(finished);
  const turn = world.manager.sendMessage(recorded(), 'hello', () => {});
  await flush();
  await world.manager.todosSettled('a');
  assert.deepEqual(world.manager.todos('a'), []);
  assert.ok(world.lists.every((list) => list.length === 0), 'the old list never shows');
  assert.deepEqual(hiddenLines(world.entries).map((e) => e.text), ['Finished todo list hidden {"rows":3,"reason":"reopen"}']);
  world.state.rows = [...finished, todo('d', 'pending')];
  world.sessions[0].emit('session.todos_changed');
  await world.manager.todosSettled('a');
  assert.deepEqual(world.manager.todos('a'), [todo('d', 'pending')]);
  world.sessions[0].emitEvent({ type: 'idle', at: 0 });
  await turn;
});

test('todo list: the rewind resume hides a finished list too, and the send that follows adds no second line', async () => {
  const world = todoSetup(finished);
  const t = recorded();
  await world.manager.rewind(t, 'evt-1');
  await world.manager.todosSettled('a');
  assert.deepEqual(world.manager.todos('a'), []);
  await todoTurn(world, t, 'edited');
  assert.deepEqual(hiddenLines(world.entries).map((e) => e.text), ['Finished todo list hidden {"rows":3,"reason":"reopen"}']);
});

test('todo list: a closed or forgotten session keeps what was hidden when it is resumed', async () => {
  for (const close of [(m) => m.closeSession('a'), (m) => m.forgetAllSessions()]) {
    const world = todoSetup();
    const t = recorded();
    await todoTurn(world, t, 'one', finished);
    const pending = [...finished, todo('d', 'pending')];
    await todoTurn(world, t, 'two', pending);
    await close(world.manager);
    await todoTurn(world, t, 'three');
    assert.equal(world.runtime.resumed.length, 2);
    // The list as a whole is not finished, so only the kept ids hide the old rows.
    assert.deepEqual(world.manager.todos('a'), [todo('d', 'pending')]);
  }
});

test('todo list: a new session after an edit\'s reset starts with nothing hidden', async () => {
  const world = todoSetup();
  const t = recorded();
  await todoTurn(world, t, 'one', finished);
  await todoTurn(world, t, 'two');
  assert.deepEqual(world.manager.todos('a'), []);
  world.manager.resetSession('a');
  // The new session has its own table: its ids may repeat the old ones.
  await todoTurn(world, { ...t, newSessionNext: true }, 'three', [todo('a'), todo('z', 'pending')]);
  assert.equal(world.runtime.created.length, 1);
  assert.deepEqual(world.manager.todos('a'), [todo('a'), todo('z', 'pending')]);
});

test('reload: opening the Skills settings section, with no skill note changed, reloads no session (skill-tool 4.1)', async () => {
  const { SkillRegistry } = loadSource('core/skills/registry.ts');
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const base = fakeVault();
  const texts = { 'Kinetic/skills/wiki-ingest.md': '---\ndescription: d\n---\nbody' };
  const registry = new SkillRegistry({
    vault: { notes: () => Object.keys(texts), readNote: async (path) => texts[path], frontmatter: (text) => base.frontmatter(text), withoutFrontmatter: (text) => base.withoutFrontmatter(text) },
    watch: { watch: () => () => {} },
    kineticFolder: () => 'Kinetic',
    reservedNames: () => [],
    log: { error() {}, warn() {}, info() {}, debug() {} },
  });
  registry.reload({ kind: 'load' });
  await registry.settled();
  const timers = fakeTimers();
  const { manager, sessions } = setup({ timers, skills: registry, skillsChanged: (listener) => registry.onChange(listener) });
  await manager.getOrCreateSession(thread('r9'));
  registry.reload({ kind: 'section' });
  await registry.settled();
  timers.advance(1000);
  await flush();
  assert.equal(sessions[0].reloads, 0);
  texts['Kinetic/skills/wiki-ingest.md'] = '---\ndescription: new\n---\nbody';
  registry.reload({ kind: 'section' });
  await registry.settled();
  timers.advance(1000);
  await flush();
  assert.equal(sessions[0].reloads, 1);
});

// ── instruction-applies-to 3.1 and 3.2: the instruction notes follow the selected agent ──
const { readInstructionSets } = loadSource('core/chat-session/instruction-notes.ts');
const { fakeVault: instructionVault } = require('./helpers/fake-vault.cjs');

const scopedNote = (front, body) => `---\n${front}\n---\n${body}`;

/** A manager whose instructions come from the real reader over a fake vault; `reads` counts the provider's calls. */
function scopedSetup(notes, { agents = ['wiki-curator', 'researcher'] } = {}) {
  const vault = instructionVault({ notes });
  const state = { requests: [] };
  const valid = agents.map((name) => validNote(noteDef(name)));
  const world = pickerSetup({
    notes: valid,
    models: ['auto'],
  });
  world.state.notes = valid;
  const instructions = async (request) => {
    state.requests.push(request);
    return readInstructionSets(vault, { selected: request.selected, validAgents: request.agents, kineticFolder: 'Kinetic', toolsCanRead: false });
  };
  const built = setup({
    agents: () => valid.map((note) => note.definition),
    agentSnapshot: () => ({ all: valid, valid, invalid: [] }),
    models: () => ['auto'],
    instructions,
    onThreadChanged: () => {},
    onAgentFallback: () => {},
  });
  return { ...built, state, vault, valid };
}
const WIKI = { 'Kinetic/instructions/Wiki rules.md': scopedNote('kinetic-agents: wiki-curator', 'WIKI-RULES'), 'Kinetic/instructions/House.md': 'HOUSE' };

test('instructions per agent: each create and resume reads once with the resolved agent, and Chat gets no scoped note', async () => {
  const { manager, sessions, runtime, state } = scopedSetup(WIKI);
  await sendAndIdle(manager, sessions, recorded('a', []), 'hi');
  await sendAndIdle(manager, sessions, recorded('b', ['s-old']), 'hi');
  assert.deepEqual(state.requests.map((r) => r.selected), ['chat', 'chat']);
  assert.deepEqual(state.requests[0].agents, ['wiki-curator', 'researcher']);
  for (const options of [runtime.created[0], runtime.resumed[0][1]]) {
    assert.match(options.instructions, /HOUSE/);
    assert.doesNotMatch(options.instructions, /WIKI-RULES/);
  }
});

test('instructions per agent: the selected agent\'s notes are in its definition, not in organizationText, and the row\'s notes list them', async () => {
  const { manager, sessions, runtime } = scopedSetup(WIKI);
  const created = withAgent(recorded('a', []), 'wiki-curator');
  await sendAndIdle(manager, sessions, created, 'hi');
  const options = runtime.created[0];
  assert.doesNotMatch(options.instructions, /WIKI-RULES/);
  assert.match(options.instructions, /HOUSE/);
  assert.match(options.agents.find((a) => a.name === 'wiki-curator').prompt, /SECRET PROMPT\n\nThe user keeps standing instructions[\s\S]*WIKI-RULES/);
  assert.deepEqual(manager.instructionNotesOf('a').map((n) => n.path), ['Kinetic/instructions/House.md', 'Kinetic/instructions/Wiki rules.md']);
});

test('instructions per agent: in a Chat session the agent definition holds its notes and organizationText does not; an agent without notes keeps its prompt', async () => {
  const { manager, sessions, runtime } = scopedSetup(WIKI);
  await sendAndIdle(manager, sessions, recorded('a', []), 'hi');
  const agents = runtime.created[0].agents;
  assert.match(agents.find((a) => a.name === 'wiki-curator').prompt, /WIKI-RULES/);
  assert.equal(agents.find((a) => a.name === 'researcher').prompt, 'SECRET PROMPT');
  assert.doesNotMatch(runtime.created[0].instructions, /WIKI-RULES/);
});

test('instructions per agent: a note shared by two agents travels with each and with no organizationText', async () => {
  const notes = { 'Kinetic/instructions/Conv.md': scopedNote('kinetic-agents: [data-curator, tech-curator]', 'CONVENTIONS') };
  const { manager, sessions, runtime } = scopedSetup(notes, { agents: ['data-curator', 'tech-curator', 'other'] });
  await sendAndIdle(manager, sessions, recorded('a', []), 'hi');
  const { agents, instructions } = runtime.created[0];
  assert.match(agents.find((a) => a.name === 'data-curator').prompt, /CONVENTIONS/);
  assert.match(agents.find((a) => a.name === 'tech-curator').prompt, /CONVENTIONS/);
  assert.doesNotMatch(agents.find((a) => a.name === 'other').prompt, /CONVENTIONS/);
  assert.equal(instructions, undefined);
});

test('instructions per agent: a switch opens a new session with the new agent\'s set, and the fallback to Chat reads Chat\'s', async () => {
  const { manager, sessions, runtime, state } = scopedSetup(WIKI);
  const t = recorded('a', []);
  await sendAndIdle(manager, sessions, t, 'hi');
  await manager.closeSession('a');
  t.agent = 'wiki-curator';
  await sendAndIdle(manager, sessions, t, 'again');
  assert.deepEqual(state.requests.map((r) => r.selected), ['chat', 'wiki-curator']);
  assert.match(runtime.created[1].agents.find((a) => a.name === 'wiki-curator').prompt, /WIKI-RULES/);
  await manager.closeSession('a');
  t.agent = 'gone';
  await sendAndIdle(manager, sessions, t, 'third');
  assert.equal(state.requests.at(-1).selected, 'chat');
  assert.equal(t.agent, undefined);
});

test('instructions per agent: a resume of a conversation with an agent reads that agent\'s set; the debug line has otherAgents and agentNotes, paths only', async () => {
  const { manager, sessions, entries } = scopedSetup(WIKI);
  await sendAndIdle(manager, sessions, recorded('a', []), 'hi');
  const line = entries.find((e) => e.text.startsWith('Session created')).text;
  assert.match(line, /"otherAgents":\["Kinetic\/instructions\/Wiki rules\.md"\]/);
  assert.match(line, /"agentNotes":\{"wiki-curator":\{"notes":\["Kinetic\/instructions\/Wiki rules\.md"\],"leftOut":\[\]\}\}/);
  assert.doesNotMatch(line, /WIKI-RULES|HOUSE/);
  const resumed = scopedSetup(WIKI);
  await sendAndIdle(resumed.manager, resumed.sessions, withAgent(recorded('b', ['s-old']), 'wiki-curator'), 'hi');
  assert.equal(resumed.state.requests[0].selected, 'wiki-curator');
  assert.match(resumed.runtime.resumed[0][1].agents.find((a) => a.name === 'wiki-curator').prompt, /WIKI-RULES/);
});

test('instructions per agent: the debug line names an agent whose only note its set left out', async () => {
  const { manager, sessions, entries } = scopedSetup({
    'AGENTS.md': 'a'.repeat(10000),
    'Kinetic/instructions/Big.md': scopedNote('kinetic-agents: wiki-curator', 'b'.repeat(20000)),
  });
  await sendAndIdle(manager, sessions, recorded('a', []), 'hi');
  const line = entries.find((e) => e.text.startsWith('Session created')).text;
  assert.match(line, /"agentNotes":\{"wiki-curator":\{"notes":\[\],"leftOut":\["Kinetic\/instructions\/Big\.md"\]\}/);
});

test('instructions per agent: the budget is per set, a note over it for one agent fits for the other', async () => {
  const notes = {
    'AGENTS.md': 'a'.repeat(10000),
    'Kinetic/instructions/Big.md': scopedNote('kinetic-agents: wiki-curator', 'b'.repeat(20000)),
  };
  const { manager, sessions } = scopedSetup(notes);
  await sendAndIdle(manager, sessions, withAgent(recorded('a', []), 'wiki-curator'), 'hi');
  assert.deepEqual(manager.instructionNotesOf('a').map((n) => n.status), ['used', 'left-out']);
  await sendAndIdle(manager, sessions, recorded('c', []), 'hi');
  assert.deepEqual(manager.instructionNotesOf('c').map((n) => n.status), ['used']);
});
