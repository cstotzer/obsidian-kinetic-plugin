// custom-agents: the skill note parser (vault-skills 2.1; design.md D3).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { parseSkillNote } = loadSource('core/skills/skill-note.ts');

const vault = fakeVault();
const parse = (text, path = 'Kinetic/skills/Wiki ingest.md') => parseSkillNote(text, { path, vault });
const note = (front, body = 'Do the work.') => `---\n${front}\n---\n${body}`;

test('the fields reach the parse, with defaults for the flags and the body without frontmatter', () => {
  const parsed = parse(note('description: Turns a raw note into wiki pages\nargument-hint: "[note]"', '\nSteps.\n\n'));
  assert.deepEqual(parsed, {
    title: 'Wiki ingest', name: null, description: 'Turns a raw note into wiki pages', argumentHint: '[note]',
    userInvocable: true, disableModelInvocation: false, body: 'Steps.', warnings: [],
  });
  const flags = parse(note('description: d\nuser-invocable: false\ndisable-model-invocation: true'));
  assert.equal(flags.userInvocable, false);
  assert.equal(flags.disableModelInvocation, true);
});

test('a SKILL.md note takes its title from the folder', () => {
  assert.equal(parse(note('description: d'), 'Kinetic/skills/lint-links/SKILL.md').title, 'lint-links');
});

test('YAML that does not parse: the folded description is read with its lines joined, up to the first line that is not indented', () => {
  // As the measured download (draft section 5): a ` #` in a plain folded description starts a comment, and the next line is an error.
  const text = '---\nname: implement-enhancement\ndescription:\n  Implements an enhancement. Use when an issue\n  #12 asks for one.\n  Covers tests.\nallowed-tools: Bash\n---\nBody.';
  const parsed = parse(text, 'Kinetic/skills/implement-enhancement/SKILL.md');
  assert.equal(parsed.name, 'implement-enhancement');
  assert.equal(parsed.description, 'Implements an enhancement. Use when an issue #12 asks for one. Covers tests.');
  assert.deepEqual(parsed.warnings, [{ kind: 'field-ignored', field: 'allowed-tools' }], 'the fallback reads two keys; every other key warns');
});

test('fallback: a value that starts on the key line keeps its continuation lines; >- and | blocks are joined', () => {
  const broken = (front) => parse(`---\n${front}\nbroken: [\n---\n`);
  assert.equal(broken('description: First part\n  second part').description, 'First part second part');
  assert.equal(broken('description: >-\n  one\n  two').description, 'one two');
  assert.equal(broken('description: |\n  one\n  two').description, 'one two');
  assert.equal(broken('description: "quoted # text"').description, 'quoted # text');
});

test('fallback: a broken metadata block does not hide the description', () => {
  const parsed = parse('---\nname: x\nmetadata:\n  : [\nhooks: {\ndescription: Still read\n---\n');
  assert.equal(parsed.description, 'Still read');
  assert.deepEqual(parsed.warnings.map((w) => w.field), ['metadata', 'hooks']);
});

test('fallback: known fields it cannot read warn as ignored, so their defaults apply', () => {
  const parsed = parse('---\ndescription: d\nuser-invocable: false\nargument-hint: "[x]"\nbroken: [\n---\nBody.');
  assert.equal(parsed.userInvocable, true);
  assert.equal(parsed.argumentHint, null);
  assert.deepEqual(parsed.warnings.map((w) => w.field), ['user-invocable', 'argument-hint', 'broken']);
});

test('fields the plugin does not use warn once each by name', () => {
  const parsed = parse(note('description: d\nallowed-tools: Bash\nhooks:\n  - a\nmetadata:\n  - b'));
  assert.deepEqual(parsed.warnings, ['allowed-tools', 'hooks', 'metadata'].map((field) => ({ kind: 'field-ignored', field })));
});

test('a field of the wrong type warns and counts as absent, so the defaults apply', () => {
  const parsed = parse(note('description: d\nuser-invocable: "no"\ndisable-model-invocation: 3\nargument-hint: true\nname: 4'));
  assert.equal(parsed.userInvocable, true);
  assert.equal(parsed.disableModelInvocation, false);
  assert.equal(parsed.argumentHint, null);
  assert.equal(parsed.name, null);
  assert.deepEqual(parsed.warnings.map((w) => w.field).sort(), ['argument-hint', 'disable-model-invocation', 'name', 'user-invocable']);
});

test('no frontmatter gives no description; the body is the whole text, trimmed', () => {
  const parsed = parse('\n# Steps\n\n');
  assert.equal(parsed.description, null);
  assert.equal(parsed.body, '# Steps');
});
