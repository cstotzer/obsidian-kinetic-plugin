// The menu's matching (chat-commands, slash-menu Decision 1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { matchCommands } = loadSource('core/commands/match.ts');

const command = (name, source = 'plugin', extra = {}) => ({
  name, aliases: [], description: `Does ${name}`, input: 'none', source, whileBusy: 'run',
  available: () => ({ ok: true }), run: async () => ({ kind: 'none' }), ...extra,
});
const state = { busy: false, hasConversation: true };
const names = (matches) => matches.map((m) => m.command.name);

test('match: prefix first, then names, aliases and descriptions that contain the text', () => {
  const list = [command('unread', 'plugin', { description: 'Mark as read' }), command('rename'), command('alpha', 'plugin', { description: 'Rereads' })];
  assert.deepEqual(names(matchCommands(list, 're', state)), ['rename', 'alpha', 'unread']);
});

test('match: an alias counts as a name', () => {
  const list = [command('list', 'plugin', { aliases: ['ls'] }), command('other')];
  assert.deepEqual(names(matchCommands(list, 'ls', state)), ['list']);
});

test('match: inside a group the source order wins, then the name', () => {
  const list = [command('summary', 'skills'), command('sum', 'plugin'), command('suma', 'plugin'), command('suml', 'cli')];
  assert.deepEqual(names(matchCommands(list, 'su', state)), ['sum', 'suma', 'summary', 'suml']);
});

test('match: at most ten rows', () => {
  const list = Array.from({ length: 14 }, (_, i) => command(`cmd${String(i).padStart(2, '0')}`));
  assert.equal(matchCommands(list, 'cmd', state).length, 10);
  assert.equal(matchCommands(list, '', state).length, 10);
});

test('match: the typed text is not case sensitive; no match gives nothing', () => {
  const list = [command('help')];
  assert.deepEqual(names(matchCommands(list, 'HE', state)), ['help']);
  assert.deepEqual(matchCommands(list, 'zzz', state), []);
});

test('match: an unavailable row carries its reason', () => {
  const list = [command('later', 'cli', { available: (s) => (s.busy ? { ok: false, reason: 'after the reply' } : { ok: true }) })];
  assert.deepEqual(matchCommands(list, 'la', { busy: true, hasConversation: true })[0].availability, { ok: false, reason: 'after the reply' });
  assert.deepEqual(matchCommands(list, 'la', state)[0].availability, { ok: true });
});

test('match: a command that waits for the reply is dimmed "after the reply" while a turn runs and available when idle (slash-menu verify 6.4)', () => {
  const list = [command('compact', 'cli', { whileBusy: 'unavailable' }), command('new')];
  const busy = matchCommands(list, '', { busy: true, hasConversation: true });
  assert.deepEqual(busy.map((m) => [m.command.name, m.availability]), [['new', { ok: true }], ['compact', { ok: false, reason: 'after the reply' }]]);
  assert.deepEqual(matchCommands(list, 'com', state)[0].availability, { ok: true });
});
