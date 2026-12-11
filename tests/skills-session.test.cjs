// custom-agents: the skills a session gets (vault-skills 3.1 and 4.1; design.md D6).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { skillsFor, sessionSkills } = loadSource('core/skills/session-skills.ts');

const skill = (name, extra = {}) => ({ status: 'valid', path: `Kinetic/skills/${name}.md`, title: name, name, displayTitle: name, description: `${name} does`, userInvocable: true, disableModelInvocation: false, warnings: [], ...extra });
const VALID = [skill('lint-links'), skill('weekly-review'), skill('wiki-ingest', { argumentHint: '[note]' })];
const names = (result) => result.skills.map((s) => s.name);

test('"Chat" and an agent without the field get all valid skills in registry order; [] none; a list only those, unknown names apart', () => {
  assert.deepEqual(names(skillsFor({}, VALID)), ['lint-links', 'weekly-review', 'wiki-ingest']);
  assert.deepEqual(names(skillsFor({ skills: null }, VALID)), ['lint-links', 'weekly-review', 'wiki-ingest']);
  assert.deepEqual(skillsFor({ skills: [] }, VALID), { skills: [], unknown: [] });
  const listed = skillsFor({ skills: ['wiki-ingest', 'nope', 'lint-links', 'nope'] }, VALID);
  assert.deepEqual(names(listed), ['lint-links', 'wiki-ingest']);
  assert.deepEqual(listed.unknown, ['nope']);
});

test('the session\'s callbacks: the list is read live, without paths; read refuses a name outside it', async () => {
  const { logger } = recordingLogger();
  let valid = [VALID[2]];
  const read = [];
  const registry = { snapshot: () => ({ valid }), read: async (name) => { read.push(name); return 'body'; } };
  const source = sessionSkills(registry, { skills: ['wiki-ingest', 'lint-links'] }, logger.forSource('custom-agents'));
  assert.deepEqual(source.list(), [{ name: 'wiki-ingest', description: 'wiki-ingest does', argumentHint: '[note]', userInvocable: true, disableModelInvocation: false }]);
  valid = VALID;
  assert.deepEqual(source.list().map((s) => s.name), ['lint-links', 'wiki-ingest']);
  assert.equal(await source.read('weekly-review'), null);
  assert.equal(await source.read('lint-links'), 'body');
  assert.deepEqual(read, ['lint-links']);
});

test('a throwing registry never reaches the caller: [] or null, one error line each', async () => {
  const { logger, entries } = recordingLogger();
  const bad = { snapshot: () => { throw new Error('boom'); }, read: async () => { throw new Error('boom'); } };
  assert.deepEqual(sessionSkills(bad, {}, logger.forSource('custom-agents')).list(), []);
  const half = { snapshot: () => ({ valid: VALID }), read: async () => { throw new Error('boom'); } };
  assert.equal(await sessionSkills(half, {}, logger.forSource('custom-agents')).read('lint-links'), null);
  assert.deepEqual(entries.filter((e) => e.level === 'error').map((e) => [e.source, e.text.split(' Error:')[0]]), [
    ['custom-agents', 'Skill provider call failed {"call":"listSkills"}'],
    ['custom-agents', 'Skill provider call failed {"call":"readSkill","name":"lint-links"}'],
  ]);
});
