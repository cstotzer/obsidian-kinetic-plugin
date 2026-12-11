// custom-agents: which notes are skill notes (vault-skills 2.1; design.md D2).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { isSkillPath, skillTitleOf, skillsFolderOf, newSkillNotePath } = loadSource('core/skills/paths.ts');

test('isSkillPath: a note directly in skills/, or SKILL.md in a folder directly in it', () => {
  assert.equal(skillsFolderOf('Kinetic'), 'Kinetic/skills');
  for (const path of ['Kinetic/skills/Wiki ingest.md', 'Kinetic/skills/Upper.MD', 'Kinetic/skills/lint-links/SKILL.md', 'Kinetic/skills/pdf/skill.MD', 'Kinetic/skills/SKILL.md']) {
    assert.equal(isSkillPath(path, 'Kinetic'), true, path);
  }
  assert.equal(isSkillPath('Config/Agent/skills/W.md', 'Config/Agent'), true);
  assert.equal(isSkillPath('Kinetic/skills/W.md', 'Config/Agent'), false, 'another Kinetic folder');
});

test('isSkillPath: other files, other notes of a skill folder and deeper notes are not skills', () => {
  for (const path of ['Kinetic/skills.md', 'Kinetic/skillsX/A.md', 'Kinetic/skills/', 'Kinetic/skills/.md', 'Kinetic/skills/a.png', 'Kinetic/skills/pdf/reference.md', 'Kinetic/skills/pdf/scripts/x.py', 'Kinetic/skills/a/b/c.md', 'Kinetic/skills/a/b/SKILL.md', 'Kinetic/agents/A.md']) {
    assert.equal(isSkillPath(path, 'Kinetic'), false, path);
  }
});

test('skillTitleOf: the file name, or the folder for SKILL.md; SKILL.md directly in skills/ is titled SKILL', () => {
  assert.equal(skillTitleOf('Kinetic/skills/Wiki ingest.md'), 'Wiki ingest');
  assert.equal(skillTitleOf('Kinetic/skills/lint-links/SKILL.md'), 'lint-links');
  assert.equal(skillTitleOf('Kinetic/skills/SKILL.md'), 'SKILL');
});

test('newSkillNotePath: the first free "New skill" name', () => {
  assert.equal(newSkillNotePath('Kinetic', () => false), 'Kinetic/skills/New skill.md');
  const taken = new Set(['Kinetic/skills/New skill.md', 'Kinetic/skills/New skill 1.md']);
  assert.equal(newSkillNotePath('Kinetic', (path) => taken.has(path)), 'Kinetic/skills/New skill 2.md');
});
