// The broker's log points (tool-permissions, design.md Decision 10), recorded
// through a real Logger: source, level and redacted text.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { PermissionBroker } = loadSource('core/permissions/broker.ts');
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');

function setup(options = {}) {
  const { logger, entries } = recordingLogger('debug');
  let now = 0;
  const rules = new ToolRuleRegistry();
  rules.register({ name: 'read_note', access: 'read' });
  rules.register({ name: 'write_note', access: 'write' });
  const broker = new PermissionBroker({
    kind: 'chat', rules, log: logger.forSource('tool-permissions'), now: () => now, ...options,
  });
  return { broker, entries, advance: (ms) => { now += ms; } };
}

const at = (entries, level) => entries.filter((e) => e.level === level);
const decisions = (entries) => at(entries, 'info').map((e) => e.text);

const urlAsk = (requestId, extra = {}) => ({
  requestId, kind: 'url', rawKind: 'url', toolName: 'web_fetch', url: 'https://secret-host.example/path',
  mainArg: 'https://secret-host.example/path', args: { url: 'https://secret-host.example/path' }, ...extra,
});
const mcpAsk = (requestId) => ({
  requestId, kind: 'mcp', rawKind: 'mcp', toolName: 'time-get_time', mcpServer: 'time', mcpTool: 'get_time',
  args: { timezone: 'Europe/Zurich' },
});

test('every entry is from tool-permissions', async () => {
  const { broker, entries } = setup();
  const p = broker.handle(urlAsk('r1'));
  broker.answer('r1', { type: 'allow-once' });
  await p;
  assert.ok(entries.length > 0);
  assert.ok(entries.every((e) => e.source === 'tool-permissions'));
});

test('a user decision is logged at info with outcome, decider and wait time, without URL or comment', async () => {
  const { broker, entries, advance } = setup();
  const p = broker.handle(urlAsk('r1'));
  advance(4012);
  broker.answer('r1', { type: 'deny', comment: 'use the note instead' });
  await p;
  assert.deepEqual(decisions(entries), ['Decision: url web_fetch → denied by user after 4012 ms']);
  const info = at(entries, 'info')[0].text;
  assert.doesNotMatch(info, /secret-host|use the note/);
});

test('allow once and allow for the session by the user', async () => {
  const { broker, entries, advance } = setup();
  const a = broker.handle(urlAsk('a'));
  advance(10);
  broker.answer('a', { type: 'allow-once' });
  const b = broker.handle(mcpAsk('b'));
  advance(5);
  broker.answer('b', { type: 'allow-session' });
  await Promise.all([a, b]);
  assert.deepEqual(decisions(entries), [
    'Decision: url web_fetch → allowed once by user after 10 ms',
    'Decision: mcp time-get_time [time] → allowed for session by user after 5 ms',
  ]);
});

test('a call covered by a session approval gets its own line', async () => {
  const { broker, entries } = setup();
  const p = broker.handle(mcpAsk('a'));
  broker.answer('a', { type: 'allow-session' });
  await p;
  await broker.handle(mcpAsk('b'));
  assert.equal(decisions(entries)[1], 'Decision: mcp time-get_time [time] → allowed by session approval after 0 ms');
});

test('rule decisions are logged at info', async () => {
  const { broker, entries } = setup();
  await broker.handle({ requestId: 'a', kind: 'custom-tool', rawKind: 'custom-tool', toolName: 'read_note' });
  await broker.handle({ requestId: 'b', kind: 'shell', rawKind: 'shell', toolName: 'bash' });
  assert.deepEqual(decisions(entries), [
    'Decision: custom-tool read_note → allowed by rule after 0 ms',
    'Decision: shell bash → denied by rule (excluded) after 0 ms',
  ]);
});

test('a hook decision is logged at info with the hook as decider', () => {
  const { broker, entries } = setup();
  broker.noteHookDecision('sql', 'allow');
  broker.noteHookDecision('task', 'deny');
  assert.deepEqual(decisions(entries), [
    'Decision: hook sql → allowed by hook',
    'Decision: hook task → denied by hook',
  ]);
});

test('the deny of an unknown tool has the same info line as any hook deny', () => {
  const { broker, entries } = setup();
  broker.noteHookDecision('lexical_code_search', 'deny', 'c1', 'unknown-tool');
  assert.deepEqual(decisions(entries), ['Decision: hook lexical_code_search → denied by hook']);
});

test('denials on the user\'s behalf name why', async () => {
  const { broker, entries, advance } = setup();
  const p = broker.handle(urlAsk('a'));
  advance(7);
  broker.denyOpen('cancelled');
  await p;
  assert.deepEqual(decisions(entries), ['Decision: url web_fetch → denied by plugin (cancelled) after 7 ms']);
});

test('arguments are logged at debug, redacted and cut to 500 characters', async () => {
  const { broker, entries } = setup();
  broker.handle(mcpAsk('a')); // waits for a card; the debug line is written at once
  const debug = at(entries, 'debug').map((e) => e.text);
  assert.deepEqual(debug, ['Arguments: mcp time-get_time [time] {"timezone":"Europe/Zurich"}']);

  const { broker: b2, entries: e2 } = setup();
  b2.handle({ ...mcpAsk('x'), args: { token: 'abcdefghijklmnopqrstuvwxyz', text: 'y'.repeat(2000) } });
  const line = at(e2, 'debug')[0].text;
  assert.doesNotMatch(line, /abcdefghijklmnop/);
  assert.match(line, /\[REDACTED\]/);
  const json = line.slice('Arguments: mcp time-get_time [time] '.length);
  assert.ok(json.length <= 500, `cut to 500, got ${json.length}`);
});

test('arguments are redacted before they are cut, so a cut token does not escape', () => {
  const { broker, entries } = setup();
  const token = `ghp_${'A'.repeat(40)}`;
  // {"text":" is 9 characters; the token starts at 480, so a cut at 500 keeps 20 of its characters.
  broker.handle({ ...mcpAsk('x'), args: { text: `${'y'.repeat(470)} ${token}` } });
  const line = at(entries, 'debug')[0].text;
  assert.doesNotMatch(line, /ghp_A/);
});

test('no debug line without arguments', async () => {
  const { broker, entries } = setup();
  await broker.handle({ requestId: 'b', kind: 'shell', rawKind: 'shell', toolName: 'bash' });
  assert.equal(at(entries, 'debug').length, 0);
});

test('warn for an unknown kind, naming the raw kind', async () => {
  const { broker, entries } = setup();
  await broker.handle({ requestId: 'a', kind: 'other', rawKind: 'teleport', toolName: 'beam' });
  const warns = at(entries, 'warn').map((e) => e.text);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /unknown/i);
  assert.match(warns[0], /teleport/);
});

test('warn for a custom tool without a rule and for a hook on another tool', async () => {
  const { broker, entries } = setup();
  await broker.handle({ requestId: 'a', kind: 'custom-tool', rawKind: 'custom-tool', toolName: 'foreign' });
  await broker.handle({ requestId: 'b', kind: 'hook', rawKind: 'hook', toolName: 'bash' });
  const warns = at(entries, 'warn').map((e) => e.text);
  assert.equal(warns.length, 2);
  assert.match(warns[0], /foreign/);
  assert.match(warns[1], /bash/);
});

test('warn for an excluded tool', async () => {
  const { broker, entries } = setup();
  await broker.handle({ requestId: 'a', kind: 'write', rawKind: 'write', toolName: 'create' });
  const warns = at(entries, 'warn').map((e) => e.text);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /excluded/i);
  assert.match(warns[0], /write create/);
});

test('no warn for an action session\'s denial', async () => {
  const { broker, entries } = setup({ kind: 'action' });
  await broker.handle({ requestId: 'a', kind: 'shell', rawKind: 'shell', toolName: 'bash' });
  assert.equal(at(entries, 'warn').length, 0);
  assert.deepEqual(decisions(entries), ['Decision: shell bash → denied by rule (action-session) after 0 ms']);
});

test('warn for a late answer', async () => {
  const { broker, entries } = setup();
  const p = broker.handle(urlAsk('r1'));
  broker.denyOpen('turn-ended');
  await p;
  broker.answer('r1', { type: 'allow-once' });
  const warns = at(entries, 'warn').map((e) => e.text);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /answered after its turn ended/);
});

test('error for a throwing policy, with the error as a detail', async () => {
  const { broker, entries } = setup({ decide: () => { throw new Error('policy exploded'); } });
  await broker.handle(urlAsk('r1'));
  const errors = at(entries, 'error').map((e) => e.text);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /url web_fetch/);
  assert.match(errors[0], /policy exploded/);
  assert.deepEqual(decisions(entries), ['Decision: url web_fetch → denied by plugin (error) after 0 ms']);
});

test('a plugin write is logged as allowed by rule, without its arguments (write-without-card)', async () => {
  const { broker, entries } = setup();
  const result = await broker.handle({
    requestId: 'w1', kind: 'custom-tool', rawKind: 'custom-tool', toolName: 'write_note',
    args: { path: 'VT/Plan.md', old_text: 'secret alpha', new_text: 'hidden beta' },
  });
  assert.deepEqual(result, { type: 'allow', by: 'rule' });
  assert.deepEqual(decisions(entries), ['Decision: custom-tool write_note → allowed by rule after 0 ms']);
  const text = entries.map((e) => e.text).join('\n');
  for (const secret of ['secret', 'alpha', 'hidden', 'beta']) assert.ok(!text.includes(secret), secret);
});
