// The conversation's selected agent in core (agent-picker 2.1, 2.2; design.md Q1, Q5, Q6, picks 3 and 6).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const {
  CHAT_AGENT_NAME, chatAgentEntry, pickableAgents, findAgentByInput, resolveSelection, agentModel, switchAgent,
} = loadSource('core/custom-agents/selection.ts');

const def = (name, displayName, extra = {}) => ({ name, displayName, description: 'd', prompt: 'p SECRET PROMPT', tools: ['vault_read_note'], ...extra });
const valid = (name, displayName, extra) => ({ status: 'valid', path: `Kinetic/agents/${displayName}.md`, title: displayName, definition: def(name, displayName, extra), folders: { read: null, write: null }, dropped: [], warnings: [] });
const invalid = (title, kind = 'no-tools') => ({ status: 'invalid', path: `Kinetic/agents/${title}.md`, title, reason: { kind } });
const snapshot = (validNotes = [], invalidNotes = []) => ({ all: [...validNotes, ...invalidNotes], valid: validNotes, invalid: invalidNotes });

const SNAP = snapshot([valid('researcher', 'Researcher'), valid('wiki-curator', 'Wiki curator', { infer: false })], [invalid('Draft')]);

test('"Chat" is the first pickable agent, then the valid agents in order, infer false included, invalid never', () => {
  assert.equal(CHAT_AGENT_NAME, 'chat');
  const list = pickableAgents(SNAP);
  assert.deepEqual(list.map((a) => [a.name, a.displayName]), [['chat', 'Chat'], ['researcher', 'Researcher'], ['wiki-curator', 'Wiki curator']]);
  assert.equal(list[0].definition, undefined);
  assert.equal(list[2].definition.infer, false);
  assert.deepEqual(chatAgentEntry(), { name: 'chat', displayName: 'Chat' });
});

test('findAgentByInput matches name, display name and case, and chat', () => {
  const list = pickableAgents(SNAP);
  for (const text of ['researcher', 'Researcher', 'RESEARCHER', '  researcher ']) assert.equal(findAgentByInput(text, list).name, 'researcher', text);
  assert.equal(findAgentByInput('Wiki curator', list).name, 'wiki-curator');
  assert.equal(findAgentByInput('wiki-curator', list).name, 'wiki-curator');
  assert.equal(findAgentByInput('WIKI CURATOR', list).name, 'wiki-curator');
  assert.equal(findAgentByInput('chat', list).name, 'chat');
  assert.equal(findAgentByInput('Chat', list).displayName, 'Chat');
  assert.equal(findAgentByInput('draft', list), null, 'an invalid agent is never pickable');
  assert.equal(findAgentByInput('nobody', list), null);
  assert.equal(findAgentByInput('   ', list), null);
});

test('resolveSelection: no name and chat are "Chat"; a valid note resolves; a deleted and an invalid one fall back with reasons', () => {
  assert.deepEqual(resolveSelection(undefined, SNAP), { agent: chatAgentEntry() });
  assert.deepEqual(resolveSelection('chat', SNAP), { agent: chatAgentEntry() });
  assert.equal(resolveSelection('researcher', SNAP).agent.name, 'researcher');
  assert.equal(resolveSelection('researcher', SNAP).fallback, undefined);
  assert.deepEqual(resolveSelection('gone', SNAP), { agent: chatAgentEntry(), fallback: 'missing' });
  assert.deepEqual(resolveSelection('draft', SNAP), { agent: chatAgentEntry(), fallback: 'no-tools' });
});

test('agentModel: an offered model locks, one not offered is reported, none or an unknown catalog is free', () => {
  assert.deepEqual(agentModel(def('a', 'A', { model: 'gpt-5' }), ['auto', 'gpt-5']), { locked: 'gpt-5' });
  assert.deepEqual(agentModel(def('a', 'A', { model: 'nope' }), ['auto', 'gpt-5']), { notOffered: 'nope' });
  assert.deepEqual(agentModel(def('a', 'A'), ['auto']), {});
  assert.deepEqual(agentModel(def('a', 'A', { model: 'gpt-5' }), null), {}, 'catalog unknown');
  assert.deepEqual(agentModel(undefined, ['auto']), {});
});

// ── switchAgent (2.2) ────────────────────────────────────────────────────
function switchSetup(models = ['auto', 'gpt-5']) {
  const { logger, entries } = recordingLogger();
  let n = 0;
  const deps = { snapshot: () => SNAP, models: () => models, log: logger.forSource('custom-agents'), now: () => 5000, newId: () => `agent-${++n}`, via: 'menu' };
  return { deps, entries };
}
const withMessages = () => ({ id: 't1', model: 'auto', created: 0, updated: 0, messages: [
  { id: 'm1', role: 'user', content: 'My word is Heron', timestamp: 1 },
  { id: 'm2', role: 'assistant', content: 'ok', timestamp: 2 },
] });
const empty = () => ({ id: 't1', model: 'auto', created: 0, updated: 0, messages: [] });
const pick = (name) => pickableAgents(snapshot([valid('researcher', 'Researcher'), valid('reviewer', 'Reviewer', { model: 'gpt-5' }), valid('odd', 'Odd', { model: 'not-a-model' })], [])).find((a) => a.name === name);

test('switchAgent: sets the field and adds the transcript line only when the conversation has messages', () => {
  const { deps } = switchSetup();
  const thread = withMessages();
  const result = switchAgent(thread, pick('researcher'), deps);
  assert.equal(result.changed, true);
  assert.equal(thread.agent, 'researcher');
  assert.equal(thread.messages.length, 3);
  const line = thread.messages[2];
  assert.equal(line.role, 'system');
  assert.equal(line.content, 'Agent: Researcher');
  assert.deepEqual(line.items, [{ kind: 'agent', id: 'agent-1', from: 'chat', to: 'researcher', toLabel: 'Researcher', at: 5000 }]);
  assert.equal(result.line, line);

  const fresh = empty();
  const { deps: d2 } = switchSetup();
  switchAgent(fresh, pick('researcher'), d2);
  assert.equal(fresh.agent, 'researcher');
  assert.deepEqual(fresh.messages, [], 'no line in an empty conversation');
});

test('switchAgent: a command block alone does not count as messages', () => {
  const { deps } = switchSetup();
  const thread = empty();
  thread.messages.push({ id: 'c', role: 'system', content: 'help', timestamp: 1 });
  switchAgent(thread, pick('researcher'), deps);
  assert.equal(thread.messages.length, 1);
});

test('switchAgent: back to "Chat" removes the field and adds the line; the same agent changes nothing', () => {
  const { deps } = switchSetup();
  const thread = withMessages();
  switchAgent(thread, pick('researcher'), deps);
  const again = switchAgent(thread, pick('researcher'), deps);
  assert.deepEqual(again, { changed: false });
  assert.equal(thread.messages.length, 3, 'no second line');
  const back = switchAgent(thread, chatAgentEntry(), deps);
  assert.equal(back.changed, true);
  assert.equal('agent' in thread, false);
  assert.equal(thread.messages[3].content, 'Agent: Chat');
  assert.equal(thread.messages[3].items[0].from, 'researcher');
  assert.deepEqual(switchAgent(thread, chatAgentEntry(), deps), { changed: false });
});

test('switchAgent: the model rule: an offered model becomes the conversation\'s; "Chat" and an agent without model keep it', () => {
  const { deps } = switchSetup();
  const thread = withMessages();
  switchAgent(thread, pick('reviewer'), deps);
  assert.equal(thread.model, 'gpt-5');
  switchAgent(thread, chatAgentEntry(), deps);
  assert.equal(thread.model, 'gpt-5', 'unlocking keeps the agent\'s model');
  switchAgent(thread, pick('reviewer'), deps);
  switchAgent(thread, pick('researcher'), deps);
  assert.equal(thread.model, 'gpt-5');
});

test('switchAgent: a model that is not offered keeps the conversation\'s model and is reported', () => {
  const { deps, entries } = switchSetup();
  const thread = withMessages();
  const result = switchAgent(thread, pick('odd'), deps);
  assert.equal(thread.model, 'auto');
  assert.deepEqual(result.notOffered, { agent: 'odd', model: 'not-a-model' });
  const warn = entries.filter((e) => e.level === 'warn');
  assert.equal(warn.length, 1);
  assert.equal(warn[0].source, 'custom-agents');
  assert.match(warn[0].text, /^Agent model not offered/);
  assert.match(warn[0].text, /odd/);
  assert.match(warn[0].text, /not-a-model/);
});

test('switchAgent: an unknown catalog leaves the model alone without a warning', () => {
  const { deps, entries } = switchSetup(null);
  const thread = withMessages();
  const result = switchAgent(thread, pick('reviewer'), deps);
  assert.equal(thread.model, 'auto');
  assert.equal(result.notOffered, undefined);
  assert.equal(entries.filter((e) => e.level === 'warn').length, 0);
});

test('switchAgent logs "Agent selected" at info under custom-agents with names only', () => {
  const { deps, entries } = switchSetup();
  const thread = withMessages();
  switchAgent(thread, pick('researcher'), deps);
  switchAgent(thread, pick('researcher'), deps);
  const lines = entries.filter((e) => e.level === 'info');
  assert.equal(lines.length, 1, 'once; the unchanged selection logs nothing');
  assert.equal(lines[0].source, 'custom-agents');
  assert.match(lines[0].text, /^Agent selected/);
  assert.match(lines[0].text, /t1/);
  assert.match(lines[0].text, /chat/);
  assert.match(lines[0].text, /researcher/);
  for (const line of entries) assert.ok(!line.text.includes('SECRET PROMPT'));
});

test('a note with a wrong Kinetic field is not pickable and falls back to "Chat" with that reason (agent-scopes 1.3)', () => {
  const snap = snapshot([], [{ status: 'invalid', path: 'Kinetic/agents/Curator.md', title: 'Curator', reason: { kind: 'bad-kinetic-field', field: 'kinetic-write' } }]);
  assert.deepEqual(pickableAgents(snap).map((a) => a.name), ['chat']);
  assert.deepEqual(resolveSelection('curator', snap), { agent: chatAgentEntry(), fallback: 'bad-kinetic-field' });
});

test('a note agent carries its folders; "Chat" has none (agent-scopes 1.3)', () => {
  const folders = { read: ['Wiki'], write: null };
  const list = pickableAgents(snapshot([{ ...valid('curator', 'Curator'), folders }]));
  assert.equal('folders' in list[0], false);
  assert.deepEqual(list[1].folders, folders);
});

// ── kinetic-skills (vault-skills 3.1) ────────────────────────────────────────
test('a pickable agent carries its kinetic-skills; "Chat" carries none', () => {
  const snap = snapshot([{ status: 'valid', path: 'Kinetic/agents/W.md', title: 'W', definition: { name: 'w', displayName: 'W', tools: [] }, folders: { read: null, write: null }, skills: ['wiki'], dropped: [], warnings: [] }], []);
  assert.deepEqual(resolveSelection('w', snap).agent.skills, ['wiki']);
  assert.equal(chatAgentEntry().skills, undefined);
});

// ── kinetic-search (agent-search-scopes 1.3) ─────────────────────────────────
test('a pickable agent carries its kinetic-search; "Chat" carries none', () => {
  const snap = snapshot([{ ...valid('curator', 'Curator'), search: ['wiki pages'] }]);
  assert.deepEqual(resolveSelection('curator', snap).agent.search, ['wiki pages']);
  assert.equal(chatAgentEntry().search, undefined);
});
