// custom-agents: skill names and validity (vault-skills 2.2; design.md D2, D4).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { parseSkillNote } = loadSource('core/skills/skill-note.ts');
const { evaluateSkillNote, resolveSkills, unreadableSkill, CLI_COMMAND_NAMES } = loadSource('core/skills/validity.ts');

const vault = fakeVault();
const note = (front, body = 'Do it.') => `---\n${front}\n---\n${body}`;
const evaluate = (path, text) => evaluateSkillNote(path, parseSkillNote(text, { path, vault }));
const resolve = (notes, reserved = []) => resolveSkills(Object.entries(notes).map(([path, text]) => evaluate(path, text)), reserved);
const one = (path, front) => resolve({ [path]: note(front) }).all[0];
const GOOD = 'description: d';

test('names are kebab-cased from the title or the name field', () => {
  assert.equal(one('Kinetic/skills/Wiki Ingest.md', GOOD).name, 'wiki-ingest');
  assert.equal(one('Kinetic/skills/Wiki Ingest.md', GOOD).displayTitle, 'Wiki Ingest');
  assert.equal(one('Kinetic/skills/Ingest.md', `${GOOD}\nname: Wiki_Ingest`).name, 'wiki-ingest');
});

test('each reason, the first that fails', () => {
  assert.deepEqual(one('Kinetic/skills/Draft.md', 'argument-hint: x').reason, { kind: 'no-description' });
  assert.deepEqual(one('Kinetic/skills/A.md', `description: ${'y'.repeat(1025)}`).reason, { kind: 'description-too-long' });
  assert.equal(one('Kinetic/skills/A.md', `description: ${'y'.repeat(1024)}`).status, 'valid');
  assert.deepEqual(one('Kinetic/skills/---.md', GOOD).reason, { kind: 'no-name' });
  assert.deepEqual(one(`Kinetic/skills/${'a'.repeat(65)}.md`, GOOD).reason, { kind: 'name-too-long' });
  assert.equal(one(`Kinetic/skills/${'a'.repeat(64)}.md`, GOOD).status, 'valid');
  assert.deepEqual(one('Kinetic/skills/2026 review.md', GOOD).reason, { kind: 'name-not-command', name: '2026-review' });
});

test('a plugin command\'s name or alias and a CLI command\'s name are reserved', () => {
  const result = resolve({ 'Kinetic/skills/help.md': note(GOOD), 'Kinetic/skills/ls.md': note(GOOD), 'Kinetic/skills/compact.md': note(GOOD), 'Kinetic/skills/yolo.md': note(GOOD) }, ['help', 'LS']);
  assert.equal(result.valid.length, 0);
  assert.deepEqual(result.invalid.map((s) => [s.reason.name, s.reason.by]), [['compact', 'cli'], ['help', 'plugin'], ['ls', 'plugin'], ['yolo', 'cli']]);
  assert.ok(CLI_COMMAND_NAMES.includes('model'));
});

test('two notes with one name: the first in code-point path order wins, the second names it', () => {
  const result = resolve({ 'Kinetic/skills/b.md': note(`${GOOD}\nname: wiki-ingest`), 'Kinetic/skills/a/SKILL.md': note(`${GOOD}\nname: wiki-ingest`) });
  assert.deepEqual(result.valid.map((s) => s.path), ['Kinetic/skills/a/SKILL.md']);
  assert.deepEqual(result.invalid[0].reason, { kind: 'name-taken', name: 'wiki-ingest', winner: 'Kinetic/skills/a/SKILL.md' });
});

test('an empty body is valid, the valid skill holds no body, and an unreadable note keeps its reason', () => {
  const skill = resolve({ 'Kinetic/skills/A.md': note(GOOD, '') }).valid[0];
  assert.equal('body' in skill, false);
  assert.deepEqual(resolveSkills([unreadableSkill('Kinetic/skills/B.md', 'B')], []).invalid[0].reason, { kind: 'unreadable-note' });
});
