// SendFlow (chat-view-split, design.md Q1), without the chat view: fake deps and a
// session manager whose turns the test finishes itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { fakeChatInput } = require('./helpers/fake-chat-input.cjs');

const notices = [];
class Notice { constructor(message) { notices.push(message); } }
const mocks = { obsidian: { Notice } };
const turnRunner = loadSource('core/turn/run-turn.ts', mocks);
mocks['../../core/turn/run-turn'] = turnRunner;
const { SendFlow, STARTING_TEXT } = loadSource('ui/chat/send-flow.ts', mocks);
const { ChatRunState } = loadSource('core/chat/run-state.ts');
const { RuntimeNotRunning } = loadSource('core/runtime/state.ts');

const flush = () => new Promise((resolve) => setImmediate(resolve));
const SEL = { text: 'chip', sourceFile: 'N', path: 'N.md', fromLine: 1, toLine: 1 };

function setup({ runtime = { waiting: false }, conversation = true, commands = null, skillOf = null, build = null } = {}) {
  const { logger, entries } = recordingLogger();
  const thread = { id: 't1', model: 'auto', messages: [], created: 0, updated: 0 };
  const run = new ChatRunState();
  run.setCurrentThread('t1');
  const input = fakeChatInput();
  const log = [];
  const state = { selection: null, updates: [], saves: 0, statusStops: 0, abortedSignals: [] };
  const turns = [];
  const sessions = {
    sendMessage(t, prompt, onEvent, signal) {
      return new Promise((resolve, reject) => {
        const built = typeof prompt === 'function' ? prompt({ id: 's1' }) : { text: prompt };
        turns.push({ prompt: built.text, skill: built.skill, onEvent, signal, finish: resolve, fail: reject });
      });
    },
    forgetAllSessions: () => log.push('forget'),
    rewind: async () => ({ kind: 'rewound', eventsRemoved: 1 }),
    resetSession() {},
  };
  const host = { runtime: () => runtime, log: (source) => logger.forSource(source), messagesRemoved: () => {} };
  const flow = new SendFlow(host, run, {
    sessions: () => sessions,
    input: () => input,
    messagesReady: () => true,
    queueView: () => ({ render: (items, s) => log.push(['queue', items.map((m) => m.text), s.held, s.turnRunning]) }),
    currentThread: () => (conversation ? thread : null),
    takeSelection: () => { const s = state.selection; state.selection = null; return s; },
    restoreSelection: (s) => { if (!state.selection) state.selection = s; },
    prepareContext: () => ({ build: build ?? ((content) => ({ text: content, notes: [], labels: [], context: '' })) }),
    ...(skillOf ? { skillOf } : {}),
    endWalk: () => log.push('endWalk'),
    recordPrompt: (text) => log.push(['record', text]),
    put: (text) => input.setText(text),
    hasDraft: () => input.text.trim() !== '',
    show: (m) => log.push(['show', m.role]),
    refreshRegenerate: () => {},
    renderReply: () => {},
    updateMessageContent: (id, content, streaming = true) => state.updates.push({ id, content, streaming }),
    setContextLabels: () => {},
    scrollToBottom: () => {},
    nearBottom: () => false,
    save: async () => { state.saves++; },
    refreshTitle: () => log.push('title'),
    statusLine: () => ({ start() {}, setIntent() {}, stop() { state.statusStops++; } }),
    idleStatus: () => ['Auto', undefined],
    recordContextUse: () => {},
    confirm: async () => true,
    ...(commands ? { commandRunner: () => commands(state, input, thread, log) } : {}),
  });
  return { flow, run, input, thread, turns, log, state, entries };
}

test('send flow: Enter text starts a turn, clears the input and the walk, records the prompt and shows both messages', async () => {
  const { flow, input, thread, turns, log, run } = setup();
  input.setText('  hello  ');
  const pending = flow.sendInput();
  await flush();
  assert.equal(input.text, '');
  assert.deepEqual(thread.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(thread.messages[0].content, 'hello');
  assert.equal(turns[0].prompt, 'hello');
  assert.ok(log.some((l) => l === 'endWalk'));
  assert.ok(log.some((l) => Array.isArray(l) && l[0] === 'record' && l[1] === 'hello'));
  assert.equal(run.turnActive, true);
  turns[0].finish({ status: 'completed', text: 'hi' });
  await pending;
  assert.equal(run.turnActive, false);
  assert.equal(thread.messages[1].streaming, false);
  assert.equal(thread.messages[1].content, 'hi');
});

test('send flow: an empty input sends nothing; without a conversation a notice says so and the text stays', async () => {
  notices.length = 0;
  const { flow, input, turns } = setup();
  await flow.sendInput();
  assert.equal(turns.length, 0);

  const none = setup({ conversation: false });
  none.input.setText('hello');
  await none.flow.sendInput();
  assert.deepEqual(notices, ['No active conversation']);
  assert.equal(none.input.text, 'hello');
  assert.equal(none.turns.length, 0);
  assert.equal(input.text, '');
});

test('send flow: a completed turn sends the next queued message', async () => {
  const { flow, input, turns } = setup();
  input.setText('one');
  const pending = flow.sendInput();
  await flush();
  input.setText('two');
  await flow.sendInput();
  assert.deepEqual(flow.queue.items.map((m) => m.text), ['two']);
  assert.equal(turns.length, 1);
  assert.equal(flow.busy, true);
  turns[0].finish({ status: 'completed', text: 'ok' });
  await flush();
  assert.equal(turns.length, 2);
  assert.equal(turns[1].prompt, 'two');
  assert.deepEqual(flow.queue.items, []);
  turns[1].finish({ status: 'completed', text: 'ok' });
  await pending;
});

test('send flow: a cancelled turn holds the queue, and Play sends the held message', async () => {
  const { flow, input, turns, log } = setup();
  input.setText('one');
  const pending = flow.sendInput();
  await flush();
  input.setText('two');
  await flow.sendInput();
  turns[0].finish({ status: 'cancelled', text: '', cancelConfirmed: true });
  await pending;
  assert.equal(flow.queue.held, true);
  assert.equal(turns.length, 1);
  assert.deepEqual(log.filter((l) => Array.isArray(l) && l[0] === 'queue').at(-1), ['queue', ['two'], true, false]);
  const id = flow.queue.items[0].id;
  flow.play(id);
  await flush();
  assert.equal(turns.length, 2);
  assert.equal(turns[1].prompt, 'two');
  turns[1].finish({ status: 'completed', text: 'ok' });
  await flush();
});

test('send flow: a turn that was not connected brings the selection chip back and ends failed with the notice', async () => {
  notices.length = 0;
  const { flow, input, turns, state, thread } = setup();
  state.selection = SEL;
  input.setText('hello');
  const pending = flow.sendInput();
  await flush();
  assert.equal(state.selection, null, 'the chip went with the message');
  turns[0].fail(new RuntimeNotRunning({ status: 'stopped' }));
  await pending;
  assert.deepEqual(state.selection, SEL);
  assert.equal(thread.messages[1].turn.status, 'failed');
  assert.ok(notices.some((n) => n.startsWith('Error: ')));
});

test('send flow: Stop twice gives one notice and aborts once; Escape does nothing without a turn', async () => {
  notices.length = 0;
  const { flow, input, turns, run } = setup();
  flow.abort();
  assert.deepEqual(notices, []);
  input.setText('hello');
  const pending = flow.sendInput();
  await flush();
  flow.abort();
  flow.abort();
  assert.deepEqual(notices, ['Request aborted']);
  assert.equal(turns[0].signal.aborted, true);
  assert.equal(run.stopRequested, true);
  turns[0].finish({ status: 'cancelled', text: '', cancelConfirmed: true });
  await pending;
  assert.equal(run.stopRequested, false);
});

test('send flow: the button stops a running turn and sends when idle', async () => {
  const { flow, input, turns } = setup();
  input.setText('hello');
  flow.onSendButton();
  await flush();
  assert.equal(turns.length, 1);
  flow.onSendButton();
  assert.equal(turns[0].signal.aborted, true);
  turns[0].finish({ status: 'cancelled', text: '', cancelConfirmed: true });
  await flush();
});

test('send flow: while the runtime waits the reply says Copilot is starting until the first output', async () => {
  const { flow, input, turns, state } = setup({ runtime: { waiting: true } });
  input.setText('hello');
  const pending = flow.sendInput();
  await flush();
  assert.equal(state.updates[0].content, STARTING_TEXT);
  turns[0].onEvent({ type: 'message-delta', messageId: 'm', delta: 'Hi', at: 0 });
  assert.equal(state.updates.at(-1).content, '', 'the first output clears it');
  turns[0].finish({ status: 'completed', text: 'Hi' });
  await pending;
});

test('send flow: endRunningTurn aborts with the reason and forgets the sessions; the reply ends stopped unexpectedly', async () => {
  const { flow, input, turns, log, thread } = setup();
  input.setText('hello');
  const pending = flow.sendInput();
  await flush();
  flow.endRunningTurn('CLI crashed');
  assert.equal(turns[0].signal.aborted, true);
  assert.equal(turns[0].signal.reason.message, 'CLI crashed');
  assert.ok(log.includes('forget'));
  turns[0].finish({ status: 'failed', text: 'part', error: 'CLI crashed', runtimeLost: true });
  await pending;
  assert.equal(thread.messages[1].turn.status, 'stopped-unexpectedly');
});

test('send flow: a failed turn logs at error and a runtime loss at warn, with the error text', async () => {
  notices.length = 0;
  const failed = setup();
  failed.input.setText('a');
  const p1 = failed.flow.sendInput();
  await flush();
  failed.turns[0].finish({ status: 'failed', text: '', error: 'bad' });
  await p1;
  const error = failed.entries.find((e) => e.text.startsWith('Error sending message:'));
  assert.deepEqual([error.level, error.source], ['error', 'chat-session']);
  assert.deepEqual(notices, ['Error: bad']);

  const lost = setup();
  lost.input.setText('a');
  const p2 = lost.flow.sendInput();
  await flush();
  lost.turns[0].finish({ status: 'failed', text: '', error: 'gone', runtimeLost: true });
  await p2;
  const warn = lost.entries.find((e) => e.text.startsWith('Reply ended:'));
  assert.deepEqual([warn.level, warn.source], ['warn', 'chat-session']);
});

// ── slash-menu 1.1: a leading slash is text today ──

test('send flow: "/x" and " /x" are sent as text prompts (pins what slash-menu changes for "/x")', async () => {
  for (const [typed, sent] of [['/x', '/x'], [' /x', '/x']]) {
    const { flow, input, thread, turns } = setup();
    input.setText(typed);
    const pending = flow.sendInput();
    await flush();
    assert.equal(turns[0].prompt, sent);
    assert.equal(thread.messages[0].content, sent);
    turns[0].finish({ status: 'completed', text: 'ok' });
    await pending;
  }
});

// ── slash-menu 5.1: a command runs instead of a message ──

const { CommandRunner } = loadSource('ui/chat/command-runner.ts');
const { CommandRegistry } = loadSource('core/commands/registry.ts');
const { pluginCommandSource } = loadSource('core/commands/plugin-commands.ts');

/** A runner over the built-ins; `calls` records their actions. */
function withCommands({ extra = [], busy = () => false } = {}) {
  const calls = [];
  const rec = recordingLogger();
  const registry = new CommandRegistry(rec.logger.forSource('chat-commands'));
  const actions = {
    newConversation: () => calls.push('new'), openHistory: () => calls.push('history'),
    renameTo: (title) => calls.push(['renameTo', title]), openRename: () => calls.push('openRename'),
  };
  registry.register(pluginCommandSource(actions, () => registry));
  for (const source of extra) registry.register(source);
  const commands = (state, input, thread, log) => new CommandRunner({
    registry, state: () => ({ busy: busy(), hasConversation: true }), input: () => input,
    endWalk: () => log.push('endWalk'), recordPrompt: (text) => log.push(['record', text]),
    currentThread: () => thread, show: (m) => log.push(['show', m.role, m.id]), scrollToBottom: () => {}, refreshRegenerate: () => {},
    save: async (id) => { state.saves++; log.push(['save', id]); }, notice: (t) => notices.push(t), log: rec.logger.forSource('chat-commands'),
  });
  return { commands, calls, entries: rec.entries };
}

test('send flow: /nope is not sent, the text stays and a notice says what to do; " /nope" is sent as text', async () => {
  notices.length = 0;
  const { commands } = withCommands();
  const { flow, input, thread, turns } = setup({ commands });
  input.setText('/nope');
  await flow.sendInput();
  assert.equal(input.text, '/nope');
  assert.equal(turns.length, 0);
  assert.deepEqual(thread.messages, []);
  assert.deepEqual(notices, ['Unknown command /nope. Type / to see the commands; start with a space to send it as text.']);

  const spaced = setup({ commands });
  spaced.input.setText(' /nope');
  const pending = spaced.flow.sendInput();
  await flush();
  assert.equal(spaced.turns[0].prompt, '/nope');
  spaced.turns[0].finish({ status: 'completed', text: 'ok' });
  await pending;
});

test('send flow: a path or a number after the slash is sent as a message', async () => {
  const { commands } = withCommands();
  for (const typed of ['/Users/me/notes is empty', '/2026 plan']) {
    const { flow, input, turns } = setup({ commands });
    input.setText(typed);
    const pending = flow.sendInput();
    await flush();
    assert.equal(turns[0].prompt, typed);
    turns[0].finish({ status: 'completed', text: 'ok' });
    await pending;
  }
});

test('send flow: /rename Q4 plan while a turn runs renames, queues nothing, clears and records it; the chip stays', async () => {
  notices.length = 0;
  const wired = withCommands();
  const { flow, input, turns, log, state, run } = setup({ commands: wired.commands });
  input.setText('hello');
  const pending = flow.sendInput();
  await flush();
  assert.equal(flow.busy, true);
  state.selection = SEL;
  input.setText('/rename Q4 plan');
  await flow.sendInput();
  assert.deepEqual(wired.calls, [['renameTo', 'Q4 plan']]);
  assert.equal(input.text, '');
  assert.deepEqual(flow.queue.items, []);
  assert.deepEqual(state.selection, SEL, 'a command is not a message: the chip stays');
  assert.ok(log.some((l) => Array.isArray(l) && l[0] === 'record' && l[1] === '/rename Q4 plan'));
  assert.equal(log.filter((l) => l === 'endWalk').length, 2);
  assert.equal(turns.length, 1);
  turns[0].finish({ status: 'completed', text: 'ok' });
  await pending;
  assert.equal(run.turnActive, false);
});

test('send flow: /history and /new run; /rename without a title opens the dialog', async () => {
  const wired = withCommands();
  const { flow, input } = setup({ commands: wired.commands });
  for (const typed of ['/history', '/new', '/rename', '/rename   ']) {
    input.setText(typed);
    await flow.sendInput();
  }
  assert.deepEqual(wired.calls, ['history', 'new', 'openRename', 'openRename']);
});

test('send flow: /help adds one saved block that no turn sees, and leaves the conversation titled by its first prompt', async () => {
  const wired = withCommands();
  const { flow, input, thread, state, log, turns } = setup({ commands: wired.commands });
  input.setText('/help');
  await flow.sendInput();
  assert.equal(thread.messages.length, 1);
  const [block] = thread.messages;
  assert.equal(block.role, 'system');
  assert.equal(block.items.length, 1);
  assert.deepEqual([block.items[0].kind, block.items[0].name, block.items[0].typed], ['command', 'help', '/help']);
  assert.match(block.items[0].markdown, /### Plugin/);
  assert.equal(block.content, block.items[0].markdown);
  assert.equal(thread.updated, 0, 'a block is not activity');
  assert.equal(state.saves, 1);
  assert.ok(log.some((l) => Array.isArray(l) && l[0] === 'show' && l[1] === 'system'));
  assert.equal(turns.length, 0);
});

test('send flow: the info line has name, source, result and duration and not the input; the debug line has the input', async () => {
  const wired = withCommands();
  const { flow, input } = setup({ commands: wired.commands });
  input.setText('/rename Q4 plan');
  await flow.sendInput();
  const info = wired.entries.filter((e) => e.level === 'info' && e.source === 'chat-commands');
  assert.equal(info.length, 1);
  assert.match(info[0].text, /Command run/);
  assert.match(info[0].text, /"name":"rename"/);
  assert.match(info[0].text, /"source":"plugin"/);
  assert.match(info[0].text, /"result":"none"/);
  assert.match(info[0].text, /"durationMs":\d+/);
  assert.ok(!info[0].text.includes('Q4 plan'));
  const debug = wired.entries.filter((e) => e.level === 'debug' && /Command input/.test(e.text));
  assert.equal(debug.length, 1);
  assert.ok(debug[0].text.includes('Q4 plan'));
});

test('send flow: a command that throws logs one error and shows the failed notice; the input stays cleared', async () => {
  notices.length = 0;
  const boom = { id: 'cli', commands: () => [{ name: 'boom', aliases: [], description: 'x', input: 'none', source: 'cli', whileBusy: 'run', available: () => ({ ok: true }), run: async () => { throw new Error('exploded'); } }] };
  const wired = withCommands({ extra: [boom] });
  const { flow, input } = setup({ commands: wired.commands });
  input.setText('/boom');
  await flow.sendInput();
  assert.deepEqual(notices, ['/boom failed. See the log.']);
  assert.equal(input.text, '');
  const errors = wired.entries.filter((e) => e.level === 'error');
  assert.equal(errors.length, 1);
  assert.match(errors[0].text, /Command failed/);
  assert.match(errors[0].text, /boom/);
});

test('send flow: a command that cannot run now gives its reason and keeps the text; a command that cannot run during a turn waits for the reply', async () => {
  notices.length = 0;
  const gated = { id: 'skills', commands: () => [
    { name: 'later', aliases: [], description: 'x', input: 'none', source: 'skills', whileBusy: 'run', available: () => ({ ok: false, reason: 'needs a conversation' }), run: async () => ({ kind: 'none' }) },
    { name: 'compact', aliases: [], description: 'x', input: 'none', source: 'cli', whileBusy: 'unavailable', available: () => ({ ok: true }), run: async () => ({ kind: 'none' }) },
  ] };
  let busy = false;
  const wired = withCommands({ extra: [gated], busy: () => busy });
  const { flow, input } = setup({ commands: wired.commands });
  input.setText('/later');
  await flow.sendInput();
  assert.deepEqual(notices, ["/later can't run now: needs a conversation."]);
  assert.equal(input.text, '/later');
  notices.length = 0;
  busy = true;
  input.setText('/compact');
  await flow.sendInput();
  assert.deepEqual(notices, ["/compact can't run now: after the reply."]);
  assert.equal(input.text, '/compact');
});

test('send flow: an alias runs its command', async () => {
  const aliased = { id: 'skills', commands: () => [{ name: 'list', aliases: ['ls'], description: 'x', input: 'none', source: 'skills', whileBusy: 'run', available: () => ({ ok: true }), run: async () => { aliasRan.push(1); return { kind: 'none' }; } }] };
  const aliasRan = [];
  const wired = withCommands({ extra: [aliased] });
  const { flow, input } = setup({ commands: wired.commands });
  input.setText('/ls');
  await flow.sendInput();
  assert.equal(aliasRan.length, 1);
});

// ── a message that runs a skill (vault-skills 5.2) ───────────────────────────
const wikiSource = { id: 'skills', commands: () => [{ name: 'wiki-ingest', aliases: [], description: 'x', input: 'optional', source: 'skills', whileBusy: 'queue', sendsAsMessage: true, available: () => ({ ok: true }), run: async () => { throw new Error('not called'); } }] };
const wikiOf = (text) => {
  const match = /^\/wiki-ingest(?:\s+([\s\S]*))?$/.exec(text);
  return match ? { name: 'wiki-ingest', input: match[1] ?? '' } : null;
};

function skillSetup(extra = {}) {
  const wired = withCommands({ extra: [wikiSource], ...extra });
  const orders = [];
  const build = (content, session, order) => { orders.push(order?.commandFirst === true); return { text: content, notes: [], labels: [], context: 'CONTEXT' }; };
  return { ...setup({ commands: wired.commands, skillOf: wikiOf, build }), wired, orders };
}

test('send flow: a skill command is sent as typed, with its chip, command first; the info line holds no input', async () => {
  const { flow, input, turns, thread, state, orders, wired } = skillSetup();
  state.selection = SEL;
  input.setText('/wiki-ingest [[Raw/Kafka talk]]');
  const pending = flow.sendInput();
  await flush();
  assert.equal(state.selection, null);
  assert.equal(input.text, '');
  assert.equal(thread.messages[0].content, '/wiki-ingest [[Raw/Kafka talk]]');
  assert.equal(turns[0].prompt, '/wiki-ingest [[Raw/Kafka talk]]');
  assert.deepEqual(turns[0].skill, { name: 'wiki-ingest', input: '[[Raw/Kafka talk]]', context: 'CONTEXT' });
  assert.deepEqual(orders, [true]);
  turns[0].finish({ status: 'completed', text: 'ok' });
  await pending;
  const info = wired.entries.filter((e) => e.level === 'info' && /Command run/.test(e.text));
  assert.equal(info.length, 1);
  assert.match(info[0].text, /"name":"wiki-ingest","source":"skills","result":"message","durationMs":0/);
  assert.equal(wired.entries.some((e) => e.level !== 'debug' && e.text.includes('Kafka')), false);
});

test('send flow: a skill command queues while a turn runs and is built command first when sent; a plain message is not', async () => {
  let busy = false;
  const { flow, input, turns, orders } = skillSetup({ busy: () => busy });
  input.setText('hello');
  const pending = flow.sendInput();
  await flush();
  busy = true;
  input.setText('/wiki-ingest a');
  await flow.sendInput();
  assert.deepEqual(flow.queue.items.map((m) => m.text), ['/wiki-ingest a']);
  turns[0].finish({ status: 'completed', text: 'ok' });
  await flush();
  assert.equal(turns[1].prompt, '/wiki-ingest a');
  assert.equal(turns[1].skill.input, 'a');
  assert.equal(turns[0].skill, undefined);
  assert.deepEqual(orders, [false, true]);
  turns[1].finish({ status: 'completed', text: 'ok' });
  await pending;
});
