// Whether the model may load a skill (skill-tool, design.md D2–D4; ADR 0047).

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { SkillCalls, skillNameOf, SKILL_TOOL } = loadSource('core/permissions/skill-calls.ts');

const skill = (name, extra = {}) => ({ name, description: `SECRET ${name}`, userInvocable: true, disableModelInvocation: false, ...extra });

function setup(skills) {
  const { logger, entries } = recordingLogger('debug');
  let listed = skills;
  const calls = new SkillCalls({
    ...(skills ? { source: { list: () => listed } } : {}),
    log: logger.forSource('tool-permissions'),
  });
  return { calls, entries, set: (next) => { listed = next; }, lines: () => entries.map((e) => `${e.level} ${e.source} ${e.text}`) };
}

test('the tool is `skill`; its `skill` argument names the skill (CLI 1.0.124)', () => {
  assert.equal(SKILL_TOOL, 'skill');
  assert.equal(skillNameOf({ skill: 'wiki-ingest' }), 'wiki-ingest');
  for (const args of [undefined, null, 'wiki-ingest', {}, { skill: '' }, { skill: 4 }, { name: 'wiki-ingest' }]) assert.equal(skillNameOf(args), null, JSON.stringify(args));
});

test('a listed skill for the model is allowed, with no log line', () => {
  const { calls, entries } = setup([skill('wiki-ingest')]);
  assert.deepEqual(calls.check({ skill: 'wiki-ingest' }), { decision: 'allow', name: 'wiki-ingest' });
  assert.deepEqual(entries, []);
});

test('no skill the model may load: no source, an empty list, or only user-only skills', () => {
  for (const skills of [undefined, [], [skill('weekly-review', { disableModelInvocation: true })]]) {
    const decision = setup(skills).calls.check({ skill: 'weekly-review' });
    assert.deepEqual(decision, { decision: 'deny', name: 'weekly-review', reason: 'no-skills', feedback: 'No skill is available in this conversation. Continue without one.' });
  }
});

test('a name the session does not list, and no name', () => {
  const { calls } = setup([skill('wiki-ingest')]);
  assert.deepEqual(calls.check({ skill: 'weekly-review' }), {
    decision: 'deny', name: 'weekly-review', reason: 'not-listed',
    feedback: "`weekly-review` is not one of this conversation's skills. Use one of the skills you were given, or continue without one.",
  });
  assert.equal(calls.check({}).reason, 'not-listed');
});

test('a skill with disable-model-invocation is not for the model', () => {
  const { calls } = setup([skill('wiki-ingest'), skill('weekly-review', { disableModelInvocation: true })]);
  assert.deepEqual(calls.check({ skill: 'weekly-review' }), {
    decision: 'deny', name: 'weekly-review', reason: 'not-for-model',
    feedback: 'The skill `weekly-review` runs only when the user types `/weekly-review`. Continue without it, and tell the user they can run it.',
  });
});

test('the list is read at each call: a reload applies at once', () => {
  const { calls, set } = setup([skill('wiki-ingest')]);
  assert.equal(calls.check({ skill: 'lint-links' }).decision, 'deny');
  set([skill('wiki-ingest'), skill('lint-links')]);
  assert.equal(calls.check({ skill: 'lint-links' }).decision, 'allow');
  set([]);
  assert.equal(calls.check({ skill: 'wiki-ingest' }).reason, 'no-skills');
});

test("a skill's allowed tools are never read", () => {
  const listed = skill('wiki-ingest');
  Object.defineProperty(listed, 'allowedTools', { get() { throw new Error('read'); } });
  assert.equal(setup([listed]).calls.check({ skill: 'wiki-ingest' }).decision, 'allow');
});

test('a denial warns once per name and session, then logs at debug; the name only', () => {
  const { calls, lines } = setup([skill('wiki-ingest')]);
  calls.check({ skill: 'weekly-review', other: 'SECRET argument' });
  calls.check({ skill: 'weekly-review' });
  calls.check({ skill: 'nope' });
  assert.deepEqual(lines(), [
    'warn tool-permissions Denied a skill load: weekly-review (not-listed)',
    'debug tool-permissions Denied a skill load: weekly-review (not-listed)',
    'warn tool-permissions Denied a skill load: nope (not-listed)',
  ]);
});

test('a list that throws is not caught here: the hook denies', () => {
  const { logger } = recordingLogger('debug');
  const calls = new SkillCalls({ source: { list: () => { throw new Error('broken'); } }, log: logger.forSource('tool-permissions') });
  assert.throws(() => calls.check({ skill: 'wiki-ingest' }), /broken/);
});
