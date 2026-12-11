// The note "New skill" creates (vault-skills 6.1): a valid skill note with properties Obsidian can read.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { NEW_SKILL_TEMPLATE } = loadSource('core/skills/template.ts');
const { parseSkillNote } = loadSource('core/skills/skill-note.ts');
const { evaluateSkillNote } = loadSource('core/skills/validity.ts');

test('the template parses as a valid skill with a quoted description and user-invocable', () => {
  const path = 'Kinetic/skills/New skill.md';
  const vault = fakeVault({ [path]: NEW_SKILL_TEMPLATE });
  const skill = evaluateSkillNote(path, parseSkillNote(NEW_SKILL_TEMPLATE, { path, vault }));
  assert.deepEqual([skill.status, skill.name, skill.description, skill.argumentHint, skill.userInvocable, skill.warnings],
    ['valid', 'new-skill', 'What this skill does and when to use it.', '[note]', true, []]);
  assert.ok(NEW_SKILL_TEMPLATE.includes('description: "What this skill does and when to use it."'));
  assert.ok(vault.withoutFrontmatter(NEW_SKILL_TEMPLATE).includes('/new-skill'));
});
