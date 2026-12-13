// The transcript reducer (chat-transcript, design.md Decision 3; ADR 0019),
// driven by the recorded, redacted fixtures through the real adapter mapping.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { mapSessionEvent } = loadSource('adapters/sdk/session.ts');
const R = loadSource('core/chat/transcript/reducer.ts');
const { ReplyTranscript } = loadSource('core/chat/transcript/reply-transcript.ts');

const fixture = (name) => require(`./fixtures/turn-events/${name}.json`);

/**
 * Reduces every mapped event of a fixture; returns the final state and all
 * anomalies. `before(event)` may return events to reduce before a mapped one
 * (the broker's events, which a fixture of raw SDK events does not hold).
 */
function run(name, before = () => []) {
  let state = R.emptyTranscript();
  const anomalies = [];
  for (const raw of fixture(name).events) {
    const event = mapSessionEvent(raw);
    if (!event) continue;
    for (const extra of before(event)) {
      const r = R.reduce(state, extra);
      state = r.state;
      anomalies.push(...r.anomalies);
    }
    const result = R.reduce(state, event);
    state = result.state;
    anomalies.push(...result.anomalies);
  }
  return { state, anomalies };
}

const kinds = (items) => items.map((i) => i.kind).join(' ');

/** The broker's denial of the fixture's `view` call, as the live session sends it before the CLI's end (tool-block-outcomes). */
const policyDenial = (event) => event.type === 'tool-complete'
  ? [{ type: 'tool-ending', at: event.at, toolCallId: event.toolCallId, kind: 'read', ending: 'denied-policy', reason: 'not allowed: excluded tool', reasonCode: 'excluded', detail: 'Tools are not available in this Obsidian plugin.' }]
  : [];

test('denied tool: text, the tool block, then text, in that order, the tool denied by policy with the reason', () => {
  const { state, anomalies } = run('denied-tool', policyDenial);
  const items = R.listItems(state);
  assert.equal(kinds(items), 'reasoning text tool text');
  const tool = items[2];
  assert.equal(tool.name, 'view');
  assert.equal(tool.title, 'Viewing file');
  assert.equal(tool.summary, 'Viewing file');
  assert.equal(tool.status, 'denied');
  assert.equal(tool.ending, 'denied-policy');
  assert.equal(tool.endingReason, 'not allowed: excluded tool');
  assert.match(tool.error, /Tools are not available in this Obsidian plugin/);
  assert.ok(tool.endedAt >= tool.startedAt);
  assert.deepEqual(anomalies, []);
  assert.equal(items[1].streaming, false, 'the first text ended with its message');
  assert.deepEqual(R.toolCounts(state), { tools: 1, denied: 1 });
  assert.ok(state.context.tokenLimit > 0);
  assert.equal(state.steps, 2);
  assert.ok(state.tokens.input > 0 && state.tokens.output > 0);
});

test('denied tool without the broker\'s event: the CLI\'s denied falls back to failed, as an anomaly', () => {
  const { state, anomalies } = run('denied-tool');
  const tool = R.listItems(state)[2];
  assert.equal(tool.status, 'failed');
  assert.equal(tool.ending, 'failed');
  assert.equal(tool.endingReason, 'ended without a known reason');
  assert.deepEqual(anomalies, [{ kind: 'unknown-ending', toolCallId: tool.id, code: 'denied' }]);
});

test('reasoning: one reasoning item with its first and last time, before the text', () => {
  const { state } = run('reasoning');
  const items = R.listItems(state);
  assert.equal(kinds(items), 'reasoning text');
  const [reasoning] = items;
  assert.equal(reasoning.done, true);
  assert.ok(reasoning.lastAt > reasoning.firstAt, 'the deltas span some time');
  const deltas = fixture('reasoning').events.filter((e) => e.type === 'assistant.reasoning_delta');
  assert.equal(reasoning.firstAt, Date.parse(deltas[0].timestamp));
  assert.equal(reasoning.lastAt, Date.parse(deltas[deltas.length - 1].timestamp));
});

test('sub-agent: the task call becomes the sub-agent block in its place; its message is nested inside', () => {
  const { state, anomalies } = run('subagent');
  const items = R.listItems(state);
  assert.equal(kinds(items), 'subagent text');
  const [block] = items;
  assert.equal(block.name, 'prime-lister');
  assert.equal(block.status, 'succeeded');
  assert.ok(block.endedAt > block.startedAt);
  const nested = R.listItems(state, block.agentId);
  assert.equal(kinds(nested), 'text');
  const tree = R.transcriptTree(state);
  assert.equal(tree[0].items.length, 1, 'the tree holds the nested items');
  assert.deepEqual(anomalies, []);
  assert.equal(R.listItems(state).filter((i) => i.kind === 'text').length, 1, 'the sub-agent\'s text is not in the main list');
});

test('todos: three sql tool blocks, each succeeded', () => {
  const { state } = run('todos');
  const tools = R.listItems(state).filter((i) => i.kind === 'tool');
  assert.equal(tools.length, 3);
  assert.ok(tools.every((t) => t.name === 'sql' && t.status === 'succeeded'));
  assert.ok(tools.every((t) => t.summary.length > 0), 'a summary from the description argument');
});

const ev = (type, fields = {}, at = 1000) => ({ type, at, ...fields });

test('an event for a tool call the transcript has not seen creates the block, as an anomaly', () => {
  let { state, anomalies } = R.reduce(R.emptyTranscript(), ev('tool-progress', { toolCallId: 'x', message: 'half way' }));
  assert.deepEqual(anomalies, [{ kind: 'tool-without-start', toolCallId: 'x', eventType: 'tool-progress' }]);
  ({ state, anomalies } = R.reduce(state, ev('tool-complete', { toolCallId: 'x', success: true, output: 'done' })));
  assert.deepEqual(anomalies, []);
  const [tool] = R.listItems(state);
  assert.equal(tool.status, 'succeeded');
  assert.equal(tool.output, 'done');
  assert.equal(tool.progress, 'half way');
});

test('finish("cancelled") stops running tools and sub-agents, ends streaming text, and appends the note', () => {
  let state = R.emptyTranscript();
  for (const e of [
    ev('message-delta', { messageId: 'm', delta: 'Looking…' }),
    ev('tool-start', { toolCallId: 'done', toolName: 'view', arguments: { path: '/a/b/c.md' } }),
    ev('tool-complete', { toolCallId: 'done', success: true, output: 'x' }),
    ev('tool-start', { toolCallId: 'busy', toolName: 'bash', arguments: { command: 'sleep 10' } }),
  ]) state = R.reduce(state, e).state;
  const { state: ended, changed } = R.finish(state, { status: 'cancelled' }, 5000);
  const items = R.listItems(ended);
  assert.equal(kinds(items), 'text tool tool notice');
  assert.equal(items[0].streaming, false);
  assert.equal(items[1].status, 'succeeded', 'a finished block keeps its status');
  assert.equal(items[2].status, 'stopped');
  assert.equal(items[2].endedAt, 5000);
  assert.equal(items[3].notice, 'cancelled');
  assert.equal(items[3].text, 'Cancelled');
  assert.ok(changed.includes('busy'));
});

test('finish("failed") keeps the blocks and appends the error below them', () => {
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('tool-start', { toolCallId: 't', toolName: 'view' })).state;
  state = R.reduce(state, ev('tool-complete', { toolCallId: 't', success: true })).state;
  const items = R.listItems(R.finish(state, { status: 'failed', error: 'model unavailable' }, 9).state);
  assert.equal(kinds(items), 'tool notice');
  assert.equal(items[1].text, 'Error: model unavailable');
});

test('the state is immutable: an unchanged item keeps its identity, a changed one gets a new object', () => {
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('tool-start', { toolCallId: 'a', toolName: 'view' })).state;
  state = R.reduce(state, ev('message-delta', { messageId: 'm', delta: 'x' })).state;
  const before = state;
  const { state: after, changed } = R.reduce(before, ev('message-delta', { messageId: 'm', delta: 'y' }));
  assert.deepEqual(changed, ['m']);
  assert.equal(after.byId.a, before.byId.a);
  assert.notEqual(after.byId.m, before.byId.m);
  assert.equal(before.byId.m.markdown, 'x', 'the earlier state is untouched');
  assert.equal(after.byId.m.markdown, 'xy');
});

test('a sub-agent event without its start makes a block for it, as an anomaly', () => {
  const { state, anomalies } = R.reduce(R.emptyTranscript(), ev('message', { messageId: 'n', content: 'hi', agentId: 'ghost' }));
  assert.deepEqual(anomalies, [{ kind: 'agent-without-start', agentId: 'ghost', eventType: 'message' }]);
  assert.equal(kinds(R.listItems(state)), 'subagent');
  assert.equal(kinds(R.listItems(state, 'ghost')), 'text');
});

test('deltas without a message id continue the last streaming text; empty tool-request messages add nothing', () => {
  let state = R.emptyTranscript();
  for (const e of [ev('message-delta', { messageId: '', delta: 'Hel' }), ev('message-delta', { messageId: '', delta: 'lo' }), ev('message', { messageId: 'z', content: '' })]) {
    state = R.reduce(state, e).state;
  }
  const items = R.listItems(state);
  assert.equal(items.length, 1);
  assert.equal(items[0].markdown, 'Hello');
});

test('shell output is appended without ANSI codes; compaction is one notice that updates', () => {
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('tool-start', { toolCallId: 's', toolName: 'bash', command: 'ls' })).state;
  state = R.reduce(state, ev('tool-output', { toolCallId: 's', text: '\u001b[32mgreen\u001b[0m\n' })).state;
  assert.equal(state.byId.s.output, 'green\n');
  state = R.reduce(state, ev('compaction', { phase: 'start' })).state;
  state = R.reduce(state, ev('compaction', { phase: 'end', success: true })).state;
  const notices = R.listItems(state).filter((i) => i.kind === 'notice');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].text, 'Conversation compacted');
});

test('intent and context are kept for the main agent only; an empty intent is ignored', () => {
  let state = R.emptyTranscript();
  for (const e of [
    ev('intent', { text: 'Reading files' }),
    ev('intent', { text: '' }),
    ev('intent', { text: 'Sub-agent work', agentId: 'c' }),
    ev('context', { currentTokens: 30000, tokenLimit: 200000 }),
    ev('context', { currentTokens: 1, tokenLimit: 2, agentId: 'c' }),
  ]) state = R.reduce(state, e).state;
  assert.equal(state.intent, 'Reading files');
  assert.deepEqual(state.context, { currentTokens: 30000, tokenLimit: 200000 });
});

test('ReplyTranscript: a tool event without its start is logged at warn from chat-session with the tool call id', () => {
  const { logger, entries } = recordingLogger();
  const reply = new ReplyTranscript(logger.forSource('chat-session'), () => 0);
  reply.apply(ev('tool-complete', { toolCallId: 'toolu_x', success: false, errorCode: 'denied' }));
  const line = entries.find((e) => e.text.startsWith('Tool event without a matching start'));
  assert.equal(line.level, 'warn');
  assert.equal(line.source, 'chat-session');
  assert.match(line.text, /toolu_x/);
});

test('ReplyTranscript: the saved form is refreshed at most once per second; the final text is used when no text arrived', () => {
  let now = 0;
  const { logger } = recordingLogger();
  const reply = new ReplyTranscript(logger.forSource('chat-session'), () => now);
  reply.apply(ev('tool-start', { toolCallId: 't', toolName: 'view' }));
  assert.ok(reply.savedItemsIfDue(), 'the first refresh is due');
  now = 500;
  assert.equal(reply.savedItemsIfDue(), null);
  now = 1000;
  assert.ok(reply.savedItemsIfDue());
  reply.finish({ status: 'completed' }, 'Final message.');
  assert.equal(reply.replyText, 'Final message.');
  assert.equal(kinds(reply.tree()), 'tool text');
});

test('reasoning without readable text (an empty reasoning event, no deltas) shows no reasoning item', () => {
  // Seen in the dev vault with gpt-6-luna on 2026-12-01: one assistant.reasoning with empty content.
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('reasoning-delta', { reasoningId: 'r', delta: '' })).state;
  state = R.reduce(state, ev('reasoning', { reasoningId: 'r', content: '' })).state;
  state = R.reduce(state, ev('message', { messageId: 'm', content: 'Answer' })).state;
  assert.equal(kinds(R.listItems(state)), 'text');
});

test('a tool whose main argument is a path carries mainArgIsPath; other tools do not (note-links)', () => {
  let state = R.emptyTranscript();
  for (const e of [
    ev('tool-start', { toolCallId: 'v', toolName: 'view', arguments: { path: 'notes/today.md' } }),
    ev('tool-start', { toolCallId: 'b', toolName: 'bash', arguments: { command: 'ls' } }),
  ]) state = R.reduce(state, e).state;
  const [view, bash] = R.listItems(state);
  assert.equal(view.mainArgIsPath, true);
  assert.equal('mainArgIsPath' in bash, false);
});

// Baseline (tool-block-outcomes 1.1): a failed sub-agent keeps its error.
test('baseline: a failed sub-agent shows as failed and keeps its error', () => {
  let state = R.emptyTranscript();
  for (const e of [
    ev('tool-start', { toolCallId: 'task1', toolName: 'task' }),
    ev('subagent-start', { toolCallId: 'task1', childAgentId: 'c1', name: 'general-purpose' }),
    ev('subagent-end', { toolCallId: 'task1', outcome: 'failed', error: 'model unavailable\nretry later' }, 3000),
  ]) state = R.reduce(state, e).state;
  const [block] = R.listItems(state);
  assert.equal(block.kind, 'subagent');
  assert.equal(block.status, 'failed');
  assert.equal(block.error, 'model unavailable\nretry later');
});

test('session-resumed (resume-dividers): a root notice "Resumed" that stays the reply\'s first item', () => {
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('session-resumed', {})).state;
  state = R.reduce(state, ev('message', { messageId: 'm', content: 'Hello' })).state;
  const items = R.listItems(state);
  assert.equal(items[0].kind, 'notice');
  assert.equal(items[0].notice, 'resumed');
  assert.equal(items[0].text, 'Resumed');
  assert.equal(R.RESUMED_TEXT, items[0].text);
  assert.equal(items[1].kind, 'text');
});

test('session-not-resumed (conversation-resume): a neutral root notice that stays the reply\'s first item', () => {
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('session-not-resumed', {})).state;
  state = R.reduce(state, ev('message', { messageId: 'm', content: 'Hello' })).state;
  const items = R.listItems(state);
  assert.equal(items[0].kind, 'notice');
  assert.equal(items[0].notice, 'not-resumed');
  assert.equal(items[0].text, 'Copilot no longer has the earlier turns of this conversation');
  assert.equal(R.NOT_RESUMED_TEXT, items[0].text);
  assert.equal(items[1].kind, 'text');
});

test('user-turn (message-edit): the reducer ignores it and adds no item', () => {
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('user-turn', { eventId: 'evt-1', sessionId: 's-1' })).state;
  assert.deepEqual(R.listItems(state), []);
});

test('finish("cancelled") with the cause "chat-closed" ends running tools and sub-agents as "cancelled: chat closed"; the note stays "Cancelled"', () => {
  let state = R.emptyTranscript();
  state = R.reduce(state, ev('tool-start', { toolCallId: 'busy', toolName: 'bash' })).state;
  const closed = R.listItems(R.finish(state, { status: 'cancelled', cause: 'chat-closed' }, 5).state);
  assert.equal(closed[0].status, 'stopped');
  assert.equal(closed[0].ending, 'cancelled');
  assert.equal(closed[0].endingReason, 'cancelled: chat closed');
  assert.equal(closed.at(-1).text, 'Cancelled');
  const stopped = R.listItems(R.finish(state, { status: 'cancelled' }, 5).state);
  assert.equal(stopped[0].endingReason, 'cancelled: turn stopped');
});

// ── skill loads (skill-tool 3.1) ──
const reduceAll = (events) => events.reduce((state, event) => R.reduce(state, event).state, R.emptyTranscript());
const skillStart = (extra = {}) => ({ type: 'tool-start', at: 1, toolCallId: 'c1', toolName: 'skill', arguments: { skill: 'wiki-ingest' }, ...extra });
const SKILL_TEXT = 'SECRET skill text';

test('a skill load keeps the name, and no arguments, output or detail', () => {
  const [item] = R.listItems(reduceAll([
    skillStart({ title: 'SECRET title' }),
    { type: 'tool-output', at: 2, toolCallId: 'c1', text: SKILL_TEXT },
    { type: 'tool-complete', at: 3, toolCallId: 'c1', success: true, output: SKILL_TEXT, detail: SKILL_TEXT },
  ]));
  assert.deepEqual(item, { kind: 'tool', id: 'c1', name: 'skill', status: 'succeeded', summary: 'wiki-ingest', mainArg: 'wiki-ingest', startedAt: 1, endedAt: 3, ending: 'succeeded', endingReason: '' });
});

test('a failed skill load keeps the CLI error as its reason; a refused one the hook\'s, and neither the output', () => {
  const failed = R.listItems(reduceAll([
    skillStart(),
    { type: 'tool-complete', at: 3, toolCallId: 'c1', success: false, output: SKILL_TEXT, errorMessage: 'Skill not found: wiki-ingest', errorCode: 'failure' },
  ]))[0];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.endingReason, 'Skill not found: wiki-ingest');
  assert.equal(failed.output, undefined);
  const refused = R.listItems(reduceAll([
    skillStart(),
    { type: 'tool-ending', at: 2, toolCallId: 'c1', kind: 'hook', ending: 'failed', reason: 'skill not available', reasonCode: 'skill-not-available', detail: 'why not' },
    { type: 'tool-complete', at: 3, toolCallId: 'c1', success: false, output: SKILL_TEXT, errorMessage: 'Denied by preToolUse hook: why not', errorCode: 'denied' },
  ]))[0];
  assert.equal(refused.endingReason, 'skill not available');
  assert.equal(refused.endingDetail, 'why not');
  assert.equal(refused.output, undefined);
});

test('a skill load inside a sub-agent shows in that sub-agent\'s block', () => {
  const [sub] = R.transcriptTree(reduceAll([
    { type: 'tool-start', at: 1, toolCallId: 't1', toolName: 'task', arguments: { description: 'x' } },
    { type: 'subagent-start', at: 2, toolCallId: 't1', childAgentId: 'a1', name: 'general-purpose' },
    skillStart({ agentId: 'a1' }),
  ]));
  assert.equal(sub.kind, 'subagent');
  assert.deepEqual(sub.items.map((i) => [i.name, i.mainArg]), [['skill', 'wiki-ingest']]);
});

test('an MCP tool named skill is not a skill load: it keeps its arguments and output', () => {
  const [item] = R.listItems(reduceAll([
    skillStart({ mcpServer: 'kb' }),
    { type: 'tool-complete', at: 3, toolCallId: 'c1', success: true, output: 'mcp output' },
  ]));
  assert.equal(item.output, 'mcp output');
  assert.ok(item.argsText);
});
