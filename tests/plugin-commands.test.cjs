// The plugin's commands (chat-commands, slash-menu design.md Decisions 1 and 5).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { CommandRegistry } = loadSource('core/commands/registry.ts');
const { pluginCommandSource, helpMarkdown } = loadSource('core/commands/plugin-commands.ts');

const state = { busy: false, hasConversation: true };

function setup() {
  const calls = [];
  const actions = {
    newConversation: () => calls.push('new'),
    openHistory: () => calls.push('history'),
    renameTo: (title) => calls.push(['renameTo', title]),
    openRename: () => calls.push('openRename'),
    selectAgent: (input) => { calls.push(['selectAgent', input]); return true; },
    openAgentMenu: () => calls.push('openAgentMenu'),
    agentChoices: () => [{ name: 'chat', displayName: 'Chat' }, { name: 'researcher', displayName: 'Researcher' }, { name: 'wiki-curator', displayName: 'Wiki curator' }],
  };
  const registry = new CommandRegistry(recordingLogger().logger.forSource('chat-commands'));
  registry.register(pluginCommandSource(actions, () => registry));
  return { registry, calls };
}

test('plugin commands: the five built-ins; all but /agent run while a turn runs', () => {
  const { registry } = setup();
  assert.deepEqual(registry.list().map((c) => c.name).sort(), ['agent', 'help', 'history', 'new', 'rename']);
  for (const c of registry.list().filter((c) => c.name !== 'agent')) {
    assert.equal(c.source, 'plugin');
    assert.equal(c.whileBusy, 'run');
    assert.deepEqual(c.available({ busy: true, hasConversation: false }), { ok: true });
  }
  const rename = registry.find('rename');
  assert.equal(rename.inputHint, '[title]');
  assert.equal(rename.description, 'Rename this conversation');
  assert.equal(registry.find('new').description, 'Start a new conversation');
  assert.equal(registry.find('help').description, 'Show the commands');
  assert.equal(registry.find('history').description, 'Open the conversation history');
});

test('plugin commands: each calls its action and returns none', async () => {
  const { registry, calls } = setup();
  const ctx = { state };
  assert.deepEqual(await registry.find('new').run('', ctx), { kind: 'none' });
  assert.deepEqual(await registry.find('history').run('', ctx), { kind: 'none' });
  assert.deepEqual(await registry.find('rename').run('Q4 plan', ctx), { kind: 'none' });
  assert.deepEqual(await registry.find('rename').run('', ctx), { kind: 'none' });
  assert.deepEqual(calls, ['new', 'history', ['renameTo', 'Q4 plan'], 'openRename']);
});

test('plugin commands: /help returns a block listing the commands under "Plugin"', async () => {
  const { registry } = setup();
  const result = await registry.find('help').run('', { state });
  assert.equal(result.kind, 'block');
  assert.match(result.markdown, /Plugin/);
  for (const name of ['/new', '/help', '/history', '/rename [title]', '/agent [name]']) assert.ok(result.markdown.includes(name), name);
  assert.ok(result.markdown.includes('Start a new conversation'));
});

test('help: groups by source and leaves out a command that cannot run now', () => {
  const { registry } = setup();
  registry.register({
    id: 'cli',
    commands: () => [
      { name: 'compact', aliases: [], description: 'Compact', input: 'none', source: 'cli', whileBusy: 'queue', available: () => ({ ok: true }), run: async () => ({ kind: 'none' }) },
      { name: 'later', aliases: [], description: 'Later', input: 'none', source: 'cli', whileBusy: 'queue', available: () => ({ ok: false, reason: 'after the reply' }), run: async () => ({ kind: 'none' }) },
    ],
  });
  const text = helpMarkdown(registry, state);
  assert.ok(text.indexOf('Plugin') < text.indexOf('Copilot CLI'));
  assert.ok(text.includes('/compact'));
  assert.ok(!text.includes('/later'));
});

test('help: while a turn runs, a command that waits for the reply is left out (slash-menu verify 6.4)', () => {
  const { registry } = setup();
  registry.register({
    id: 'cli',
    commands: () => [{ name: 'compact', aliases: [], description: 'Compact', input: 'none', source: 'cli', whileBusy: 'unavailable', available: () => ({ ok: true }), run: async () => ({ kind: 'none' }) }],
  });
  assert.ok(!helpMarkdown(registry, { ...state, busy: true }).includes('/compact'));
  assert.ok(helpMarkdown(registry, { ...state, busy: true }).includes('/new'));
});


// ── agent-picker 5.2: /agent ────────────────────────────────────────────────────
test('/agent: input optional, hint [name], unavailable while a turn runs (agent-picker 5.2)', () => {
  const { registry } = setup();
  const agent = registry.find('agent');
  assert.equal(agent.source, 'plugin');
  assert.equal(agent.input, 'optional');
  assert.equal(agent.inputHint, '[name]');
  assert.equal(agent.whileBusy, 'unavailable');
  const { commandAvailability } = loadSource('core/commands/registry.ts');
  assert.equal(commandAvailability(agent, { busy: true, hasConversation: true }).ok, false);
  assert.equal(commandAvailability(agent, { busy: false, hasConversation: true }).ok, true);
});

test('/agent: a name, a display name or chat selects; no name opens the menu (agent-picker 5.2)', async () => {
  const { registry, calls } = setup();
  const agent = registry.find('agent');
  for (const input of ['researcher', 'Wiki curator', 'chat']) assert.deepEqual(await agent.run(input, { state }), { kind: 'none' });
  assert.deepEqual(await agent.run('', { state }), { kind: 'none' });
  assert.deepEqual(calls, [['selectAgent', 'researcher'], ['selectAgent', 'Wiki curator'], ['selectAgent', 'chat'], 'openAgentMenu']);
});

test('/agent: an unknown name is refused with a notice and a known one is not (agent-picker 5.2)', () => {
  const { registry } = setup();
  const agent = registry.find('agent');
  assert.equal(agent.refuse('nobody'), 'There is no agent `nobody`.');
  for (const ok of ['', 'researcher', 'RESEARCHER', 'Wiki curator', 'wiki-curator', 'chat', 'Chat']) assert.equal(agent.refuse(ok), null, ok);
});

test('/agent: argument completions are the agents matching what is typed (agent-picker 5.2)', () => {
  const { registry } = setup();
  const agent = registry.find('agent');
  assert.deepEqual(agent.argumentCompletions('re'), [{ value: 'researcher', label: 'Researcher' }]);
  assert.deepEqual(agent.argumentCompletions('').map((r) => r.value), ['chat', 'researcher', 'wiki-curator']);
  assert.deepEqual(agent.argumentCompletions('curator').map((r) => r.value), ['wiki-curator']);
  assert.deepEqual(agent.argumentCompletions('zzz'), []);
  assert.equal(registry.find('rename').argumentCompletions, undefined, 'a command without completions offers none');
});

// ── baseline before vault-skills (1.2) ───────────────────────────────────────
test('baseline: /help groups a skills source under "Skills"', () => {
  const { logger } = recordingLogger();
  const registry = new CommandRegistry(logger.forSource('chat-commands'));
  registry.register({ id: 'skills', commands: () => [{ name: 'wiki', aliases: [], description: 'Wiki', input: 'optional', source: 'skills', whileBusy: 'run', available: () => ({ ok: true }), run: async () => ({ kind: 'none' }) }] });
  assert.equal(helpMarkdown(registry, { busy: false, hasConversation: true }), '### Skills\n\n- `/wiki`: Wiki');
});
