// The skills in the chat's `/` menu (vault-skills, design.md D9).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { skillCommandSource } = loadSource('core/commands/skill-commands.ts');
const { CommandRegistry } = loadSource('core/commands/registry.ts');
const { matchCommands } = loadSource('core/commands/match.ts');
const { pluginCommandSource, helpMarkdown } = loadSource('core/commands/plugin-commands.ts');

const skill = (name, extra = {}) => ({ name, description: `About ${name}`, userInvocable: true, disableModelInvocation: false, ...extra });
const state = { busy: false, hasConversation: true };

function setup(skills) {
  const { logger } = recordingLogger();
  const world = { skills, listeners: new Set() };
  const registry = new CommandRegistry(logger.forSource('chat-commands'));
  registry.register(pluginCommandSource({ agentChoices: () => [] }, () => registry));
  registry.register(skillCommandSource({
    skills: () => world.skills,
    onChange: (listener) => { world.listeners.add(listener); return () => world.listeners.delete(listener); },
  }));
  world.change = (next) => { world.skills = next; for (const listener of world.listeners) listener(); };
  return { registry, world };
}

test('skill commands: a row has name, description and hint; it runs as a message, also while a turn runs', () => {
  const { registry } = setup([skill('wiki-ingest', { argumentHint: '[note]' }), skill('lint')]);
  const command = registry.find('wiki-ingest');
  assert.deepEqual(
    [command.name, command.description, command.inputHint, command.input, command.source, command.whileBusy, command.sendsAsMessage],
    ['wiki-ingest', 'About wiki-ingest', '[note]', 'optional', 'skills', 'queue', true],
  );
  assert.equal('inputHint' in registry.find('lint'), false);
  const busy = matchCommands(registry.list(), 'wiki', { busy: true, hasConversation: true });
  assert.deepEqual(busy[0].availability, { ok: true });
});

test('skill commands: user-invocable false is absent; plugin commands come first; a plugin name wins', () => {
  const { registry } = setup([skill('hidden', { userInvocable: false }), skill('help'), skill('abc'), skill('newer')]);
  assert.equal(registry.find('hidden'), undefined);
  assert.equal(registry.find('help').source, 'plugin');
  assert.deepEqual(matchCommands(registry.list(), 'new', state).map((m) => m.command.name), ['new', 'newer']);
  const all = matchCommands(registry.list(), '', state).map((m) => m.command.source);
  assert.ok(all.lastIndexOf('plugin') < all.indexOf('skills'));
});

test('skill commands: /help lists them under "Skills"; the list follows a change; destroy stops listening', () => {
  const { registry, world } = setup([skill('wiki-ingest')]);
  const help = helpMarkdown(registry, state);
  assert.ok(help.indexOf('Skills') > help.indexOf('Plugin'));
  assert.ok(help.includes('/wiki-ingest'));
  world.change([skill('added')]);
  assert.equal(registry.find('wiki-ingest'), undefined);
  assert.equal(registry.find('added').source, 'skills');
  registry.destroy();
  assert.equal(world.listeners.size, 0);
});
