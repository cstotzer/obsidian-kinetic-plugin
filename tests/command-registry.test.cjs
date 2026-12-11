// The command registry (chat-commands, slash-menu design.md Decision 1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { CommandRegistry } = loadSource('core/commands/registry.ts');

const command = (name, source, extra = {}) => ({
  name, aliases: [], description: `${name} does it`, input: 'none', source, whileBusy: 'run',
  available: () => ({ ok: true }), run: async () => ({ kind: 'none' }), ...extra,
});
const sourceOf = (id, commands, onChange) => ({ id, commands: () => commands, ...(onChange ? { onChange } : {}) });

function setup() {
  const { logger, entries } = recordingLogger();
  return { registry: new CommandRegistry(logger.forSource('chat-commands')), entries };
}

test('registry: sources registered out of order are listed plugin, skills, cli', () => {
  const { registry } = setup();
  registry.register(sourceOf('cli', [command('compact', 'cli')]));
  registry.register(sourceOf('plugin', [command('new', 'plugin')]));
  registry.register(sourceOf('skills', [command('review', 'skills')]));
  assert.deepEqual(registry.list().map((c) => c.name), ['new', 'review', 'compact']);
});

test('registry: find matches a name or an alias, ignoring case', () => {
  const { registry } = setup();
  registry.register(sourceOf('plugin', [command('list', 'plugin', { aliases: ['ls'] })]));
  assert.equal(registry.find('LS')?.name, 'list');
  assert.equal(registry.find('List')?.name, 'list');
  assert.equal(registry.find('nope'), undefined);
});

test('registry: the earlier source wins a name clash', () => {
  const { registry } = setup();
  registry.register(sourceOf('cli', [command('new', 'cli')]));
  registry.register(sourceOf('plugin', [command('new', 'plugin')]));
  assert.deepEqual(registry.list().map((c) => c.source), ['plugin']);
  assert.equal(registry.find('new')?.source, 'plugin');
});

test('registry: a source change rebuilds the list and logs one debug line with the counts', () => {
  const { registry, entries } = setup();
  let listener = null;
  let commands = [command('a', 'cli')];
  registry.register({ id: 'cli', commands: () => commands, onChange: (fn) => { listener = fn; return () => { listener = null; }; } });
  assert.equal(entries.length, 1);
  commands = [command('a', 'cli'), command('b', 'cli')];
  listener();
  assert.deepEqual(registry.list().map((c) => c.name), ['a', 'b']);
  assert.equal(entries.length, 2);
  assert.equal(entries[1].level, 'debug');
  assert.equal(entries[1].source, 'chat-commands');
  assert.match(entries[1].text, /Command registry rebuilt/);
  assert.match(entries[1].text, /"cli":\s*2|cli.{0,5}2/);
  registry.destroy();
  assert.equal(listener, null);
});

// ── whileBusy (vault-skills) ─────────────────────────────────────────────────
test('a command with whileBusy "queue" runs while a turn runs; "unavailable" does not (vault-skills 5.1)', () => {
  const { commandAvailability, AFTER_THE_REPLY } = loadSource('core/commands/registry.ts');
  const queued = command('wiki', 'skills', { whileBusy: 'queue' });
  assert.deepEqual(commandAvailability(queued, { busy: true, hasConversation: true }), { ok: true });
  const blocked = command('wiki', 'skills', { whileBusy: 'unavailable' });
  assert.deepEqual(commandAvailability(blocked, { busy: true, hasConversation: true }), { ok: false, reason: AFTER_THE_REPLY });
  assert.deepEqual(commandAvailability(queued, { busy: false, hasConversation: true }), { ok: true });
});
