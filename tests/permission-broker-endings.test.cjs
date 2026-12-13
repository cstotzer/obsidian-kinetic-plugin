// The broker reports every denial without a card as `ended`, with who decided
// and why (tool-block-outcomes design.md, Decision 4; ADR 0023).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { PermissionBroker } = loadSource('core/permissions/broker.ts');
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');
const feedback = loadSource('core/permissions/feedback.ts');

const quietLog = { error() {}, warn() {}, info() {}, debug() {} };

function makeBroker({ kind = 'chat', decide } = {}) {
  const rules = new ToolRuleRegistry();
  rules.register({ name: 'vault_read_note', access: 'read' });
  rules.register({ name: 'vault_edit_note', access: 'write' });
  const broker = new PermissionBroker({ kind, rules, log: quietLog, now: () => 0, ...(decide ? { decide } : {}) });
  const ended = [];
  const other = [];
  broker.subscribe('ended', (e) => ended.push(e));
  for (const type of ['opened', 'resolved', 'covered']) broker.subscribe(type, (e) => other.push([type, e]));
  return { broker, ended, other };
}

const ask = (kind, toolName, extra = {}) => ({ requestId: 'r1', toolCallId: 'c1', kind, rawKind: kind, toolName, ...extra });
const writeAsk = () => ask('custom-tool', 'vault_edit_note', { args: { path: 'VT/Plan.md' } });

test('a policy rule: excluded, unknown and an editor action are denied by policy', async () => {
  const cases = [
    [{}, ask('shell', 'bash'), 'excluded', 'not allowed: excluded tool', feedback.TOOL_NOT_AVAILABLE_FEEDBACK],
    [{}, ask('custom-tool', 'not_ours'), 'unknown', 'not allowed: unknown request', feedback.TOOL_NOT_AVAILABLE_FEEDBACK],
    [{ kind: 'action' }, ask('url', 'web_fetch'), 'action-session', 'not allowed: editor action', feedback.TOOL_DENIED_FEEDBACK],
  ];
  for (const [opts, a, reasonCode, reason, detail] of cases) {
    const { broker, ended } = makeBroker(opts);
    await broker.handle(a);
    assert.deepEqual(ended, [{ requestId: 'r1', toolCallId: 'c1', kind: a.kind, ending: 'denied-policy', reasonCode, reason, detail }]);
  }
});

test('plugin failures: deciding threw: failed inside the plugin', async () => {
  const threw = makeBroker({ decide: () => { throw new Error('boom'); } });
  await threw.broker.handle(ask('url', 'web_fetch'));
  assert.deepEqual(threw.ended, [{ requestId: 'r1', toolCallId: 'c1', kind: 'url', ending: 'failed', reasonCode: 'plugin-error', reason: 'failed inside the plugin', detail: feedback.TOOL_NOT_AVAILABLE_FEEDBACK }]);
});

test('a plugin write is allowed by rule: no ended event and no card (ADR 0037)', async () => {
  const { broker, ended, other } = makeBroker();
  assert.deepEqual(await broker.handle(writeAsk()), { type: 'allow', by: 'rule' });
  assert.deepEqual(ended, []);
  assert.deepEqual(other, []);
});

test('the hook\'s denial (the hook threw): failed inside the plugin, hook-error, with the tool call id; an allow emits nothing', () => {
  const { broker, ended } = makeBroker();
  broker.noteHookDecision('report_intent', 'allow', 'c0');
  assert.deepEqual(ended, []);
  broker.noteHookDecision('task', 'deny', 'c1');
  assert.equal(ended.length, 1);
  assert.deepEqual({ ...ended[0], detail: undefined }, { toolCallId: 'c1', kind: 'hook', ending: 'failed', reasonCode: 'hook-error', reason: 'failed inside the plugin', detail: undefined });
});

test('the hook\'s denial of a tool the plugin does not know: failed, not available in this plugin, unknown-tool', () => {
  const { broker, ended } = makeBroker();
  broker.noteHookDecision('lexical_code_search', 'deny', 'c1', 'unknown-tool');
  assert.deepEqual(ended, [{ toolCallId: 'c1', kind: 'hook', ending: 'failed', reasonCode: 'unknown-tool', reason: 'not available in this plugin', detail: feedback.TOOL_NOT_AVAILABLE_FEEDBACK }]);
});

test('no ended event for an allow, a covered call or a card (open, answered or denied by denyOpen)', async () => {
  const { broker, ended } = makeBroker();
  await broker.handle(ask('custom-tool', 'vault_read_note'));
  const pending = broker.handle(ask('url', 'web_fetch', { url: 'https://example.com/a' }));
  broker.answer('r1', { type: 'allow-session' });
  await pending;
  await broker.handle({ ...ask('url', 'web_fetch', { url: 'https://example.com/b' }), requestId: 'r2', toolCallId: 'c2' });
  const denied = broker.handle({ ...ask('mcp', 'time-get', { mcpServer: 'time', mcpTool: 'get' }), requestId: 'r3', toolCallId: 'c3' });
  broker.answer('r3', { type: 'deny', comment: 'no' });
  await denied;
  const open = broker.handle({ ...ask('mcp', 'time-get', { mcpServer: 'time', mcpTool: 'get' }), requestId: 'r4', toolCallId: 'c4' });
  broker.denyOpen('cancelled');
  await open;
  assert.deepEqual(ended, []);
});

test('a hook denial outside the selected agent\'s list ends as failed with the feedback (agent-scopes 4.3)', () => {
  const { broker, ended } = makeBroker();
  broker.noteHookDecision('sql', 'deny', 'call-1', 'outside-agent', 'detail text');
  assert.deepEqual(ended, [{ toolCallId: 'call-1', kind: 'hook', ending: 'failed', reason: 'not one of the agent\'s tools', detail: 'detail text', reasonCode: 'outside-agent' }]);
});

test('a hook denial of a skill load ends as failed, skill not available, with the reason (skill-tool)', () => {
  const { broker, ended } = makeBroker();
  broker.noteHookDecision('skill', 'deny', 'call-1', 'skill-not-available', 'why not');
  assert.deepEqual(ended, [{ toolCallId: 'call-1', kind: 'hook', ending: 'failed', reason: 'skill not available', detail: 'why not', reasonCode: 'skill-not-available' }]);
});
