// kinetic-agents on instruction notes (instruction-applies-to 2.1; design.md D1, D2, D4).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { noteAgentsOf, appliesTo, unknownAgentNames, namesAnyAgent } = loadSource('core/chat-session/instruction-agents.ts');

const fm = (front) => fakeVault({ notes: { 'n.md': `---\n${front}\n---\nbody` } }).frontmatter(`---\n${front}\n---\nbody`);
const of = (front) => noteAgentsOf(fm(front));
const names = (value) => (value.kind === 'names' ? value.names.map((n) => n.name) : value.kind);

test('no frontmatter, no property, or no value after the colon: every agent and Chat', () => {
  assert.equal(noteAgentsOf({ found: false }).kind, 'all');
  assert.equal(of('title: x').kind, 'all');
  assert.equal(of('kinetic-agents:').kind, 'all');
});

test('one text is one name, a list is its names, the probe table of design.md', () => {
  assert.deepEqual(names(of('kinetic-agents: Chat')), ['chat']);
  assert.deepEqual(names(of('kinetic-agents: [Wiki curator, Chat]')), ['wiki-curator', 'chat']);
  assert.deepEqual(names(of('kinetic-agents:\n  - Wiki curator\n  - chat')), ['wiki-curator', 'chat']);
  assert.deepEqual(names(of('kinetic-agents: []')), []);
});

test('the kebab rule: spaces, case and accents; Chat in any case; each name once', () => {
  assert.deepEqual(names(of('kinetic-agents: [WIKI CURATOR, wiki-curator, Wiki  Curator, CHAT, Château]')), ['wiki-curator', 'chat', 'chateau']);
  assert.equal(of('kinetic-agents: [Wiki curator, wiki-curator]').names[0].typed, 'Wiki curator');
});

test('a wrong type is invalid, also inside a list', () => {
  assert.equal(of('kinetic-agents: 3').kind, 'invalid');
  assert.equal(of('kinetic-agents: [a, 3]').kind, 'invalid');
});

test('broken YAML: a top-level kinetic-agents line is invalid; none, or only an indented one, is all', () => {
  assert.equal(of('kinetic-agents: [wiki-curator').kind, 'invalid');
  assert.equal(of('title: x\nkinetic-agents:\nbad [').kind, 'invalid');
  assert.equal(of('title: [x').kind, 'all');
  assert.equal(of('note: [x\n  kinetic-agents: a').kind, 'all');
});

test('appliesTo: all always, invalid never, names by kebab name; an empty list never', () => {
  assert.equal(appliesTo(of('title: x'), 'chat'), true);
  assert.equal(appliesTo(of('kinetic-agents: 3'), 'chat'), false);
  assert.equal(appliesTo(of('kinetic-agents: []'), 'wiki-curator'), false);
  const value = of('kinetic-agents: [Wiki curator, Chat]');
  assert.equal(appliesTo(value, 'wiki-curator'), true);
  assert.equal(appliesTo(value, 'chat'), true);
  assert.equal(appliesTo(value, 'researcher'), false);
});

test('unknown names are kept as typed, chat and valid names are not unknown', () => {
  const value = of('kinetic-agents: [Wiki curator, Wiki Curatr, chat]');
  assert.deepEqual(unknownAgentNames(value, ['wiki-curator']), ['Wiki Curatr']);
  assert.deepEqual(unknownAgentNames(of('title: x'), []), []);
  assert.equal(namesAnyAgent(value, ['wiki-curator']), true);
  assert.equal(namesAnyAgent(of('kinetic-agents: [retired]'), ['wiki-curator']), false);
});
