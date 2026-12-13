// Names and validity of agent notes (vault-agents 3.1; design.md Q1, pick 4).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { parseAgentNote } = loadSource('core/custom-agents/agent-note.ts');
const { kebabName, CLI_BUILTIN_AGENT_NAMES, RESERVED_AGENT_NAMES, evaluateAgentNote, resolveAgents, compareCodePoints, unreadableNote } = loadSource('core/custom-agents/validity.ts');
const { CHAT_BUILTIN_TOOL_NAMES } = loadSource('adapters/sdk/permissions.ts');

const vault = fakeVault();
const builtins = new Set(CHAT_BUILTIN_TOOL_NAMES);
const evaluate = (path, text) => evaluateAgentNote(path, parseAgentNote(text, { path, vault }), builtins);
const note = (front, body = 'Do the work.') => `---\n${front}\n---\n${body}`;
const GOOD = 'description: d\ntools: [read]';
const resolve = (files) => resolveAgents(Object.entries(files).map(([path, text]) => evaluate(path, text)));
const reasonsOf = (resolved) => Object.fromEntries(resolved.invalid.map((n) => [n.path, n.reason]));

test('kebabName: spaces, marks, digits and nothing usable', () => {
  assert.equal(kebabName('Wiki keeper'), 'wiki-keeper');
  assert.equal(kebabName('Übersicht 2'), 'ubersicht-2');
  assert.equal(kebabName('  --Mixed_Case!! name--  '), 'mixed-case-name');
  assert.equal(kebabName('日本語'), '');
  assert.equal(kebabName('---'), '');
  assert.equal(kebabName('ＦＵＬＬ width'), 'full-width');
});

test('the reserved names: notes-explorer, chat (ADR 0044) and the CLI built-ins', () => {
  assert.deepEqual([...CLI_BUILTIN_AGENT_NAMES], ['explore', 'general-purpose', 'rubber-duck', 'code-review', 'research', 'security-review']);
  assert.deepEqual([...RESERVED_AGENT_NAMES], ['notes-explorer', 'chat', ...CLI_BUILTIN_AGENT_NAMES]);
});

test('a valid note gives the definition: kebab name, display name as typed, mapped tools, model, infer, prompt', () => {
  const resolved = resolve({ 'Kinetic/agents/Researcher.agent.md': note('name: Wiki keeper\ndescription: Finds notes\ntools: [read, search, execute]\nmodel: gpt-5\ninfer: false', 'Research the topic.') });
  assert.equal(resolved.invalid.length, 0);
  const [valid] = resolved.valid;
  assert.equal(valid.path, 'Kinetic/agents/Researcher.agent.md');
  assert.equal(valid.title, 'Researcher');
  assert.deepEqual(valid.dropped, ['execute']);
  const { definition } = valid;
  assert.equal(definition.name, 'wiki-keeper');
  assert.equal(definition.displayName, 'Wiki keeper');
  assert.equal(definition.description, 'Finds notes');
  assert.deepEqual(definition.tools, ['vault_read_note', 'vault_list_folder', 'vault_search_notes', 'vault_related_notes']);
  assert.equal(definition.model, 'gpt-5');
  assert.equal(definition.infer, false);
  assert.ok(definition.prompt.startsWith('Research the topic.'));
});

test('without name, model and infer: the title is the name, and the optional fields are left out', () => {
  const { valid } = resolve({ 'Kinetic/agents/Wiki keeper.md': note(GOOD) });
  assert.equal(valid[0].definition.name, 'wiki-keeper');
  assert.equal(valid[0].definition.displayName, 'Wiki keeper');
  assert.ok(!('model' in valid[0].definition));
  assert.ok(!('infer' in valid[0].definition));
});

test('missing tools: invalid with the no-tools reason, never offered', () => {
  const resolved = resolve({ 'Kinetic/agents/Draft.md': note('description: d') });
  assert.deepEqual(resolved.valid, []);
  assert.deepEqual(resolved.invalid[0].reason, { kind: 'no-tools' });
});

test('every tool dropped: invalid and the reason names the dropped tools', () => {
  const resolved = resolve({ 'Kinetic/agents/Shell.md': note('description: d\ntools: [execute, shell]') });
  assert.deepEqual(resolved.invalid[0].reason, { kind: 'all-tools-dropped', dropped: ['execute', 'shell'] });
});

test('tools: [] is valid with an empty tool list', () => {
  const { valid, invalid } = resolve({ 'Kinetic/agents/Talker.md': note('description: d\ntools: []') });
  assert.equal(invalid.length, 0);
  assert.deepEqual(valid[0].definition.tools, []);
});

test('an empty body is invalid: no prompt', () => {
  const { invalid } = resolve({ 'Kinetic/agents/Empty.md': '---\ndescription: d\ntools: [read]\n---\n\n' });
  assert.deepEqual(invalid[0].reason, { kind: 'no-prompt' });
});

test('unreadable frontmatter is invalid, and a note that could not be read has its own reason', () => {
  const { invalid } = resolveAgents([evaluate('Kinetic/agents/Broken.md', note('broken: [unclosed\njust text')), unreadableNote('Kinetic/agents/Gone.md', 'Gone')]);
  assert.deepEqual(invalid.map((n) => [n.path, n.reason.kind]), [['Kinetic/agents/Broken.md', 'unreadable-frontmatter'], ['Kinetic/agents/Gone.md', 'unreadable-note']]);
});

test('no usable name: a title or name that kebab-cases to nothing', () => {
  const { invalid } = resolve({ 'Kinetic/agents/日本語.md': note(GOOD), 'Kinetic/agents/Ok.md': note('name: "---"\n' + GOOD) });
  assert.deepEqual(invalid.map((n) => n.reason.kind), ['no-name', 'no-name']);
});

test('the checks run in the spec order: frontmatter, tools, tools left, prompt, name', () => {
  assert.equal(resolve({ 'Kinetic/agents/日本語.md': '---\ndescription: d\n---\n' }).invalid[0].reason.kind, 'no-tools');
  assert.equal(resolve({ 'Kinetic/agents/日本語.md': '---\ntools: [execute]\n---\n' }).invalid[0].reason.kind, 'all-tools-dropped');
  assert.equal(resolve({ 'Kinetic/agents/日本語.md': '---\ntools: [read]\n---\n' }).invalid[0].reason.kind, 'no-prompt');
});

test('reserved names: notes-explorer, general-purpose and explore are invalid; the reason names the name', () => {
  const resolved = resolve({
    'Kinetic/agents/notes-explorer.md': note(GOOD),
    'Kinetic/agents/General Purpose.md': note(GOOD),
    'Kinetic/agents/explore.agent.md': note(GOOD),
  });
  assert.deepEqual(resolved.valid, []);
  assert.deepEqual(resolved.invalid.map((n) => n.reason), [
    { kind: 'reserved', name: 'general-purpose' },
    { kind: 'reserved', name: 'explore' },
    { kind: 'reserved', name: 'notes-explorer' },
  ], 'in path order');
  assert.deepEqual(resolved.invalid.map((n) => n.reason.name).sort(), ['explore', 'general-purpose', 'notes-explorer']);
});

test('a name clash: the first path in code-point order keeps the name, later notes link it', () => {
  const resolved = resolve({
    'Kinetic/agents/b/Writer.agent.md': note(GOOD),
    'Kinetic/agents/a/Writer.md': note(GOOD),
    'Kinetic/agents/c/writer.md': note('name: WRITER\n' + GOOD),
  });
  assert.deepEqual(resolved.valid.map((n) => n.path), ['Kinetic/agents/a/Writer.md']);
  assert.deepEqual(reasonsOf(resolved), {
    'Kinetic/agents/b/Writer.agent.md': { kind: 'name-taken', name: 'writer', winner: 'Kinetic/agents/a/Writer.md' },
    'Kinetic/agents/c/writer.md': { kind: 'name-taken', name: 'writer', winner: 'Kinetic/agents/a/Writer.md' },
  });
});

test('a reserved name never claims the slot, and an invalid note never holds a name', () => {
  const resolved = resolve({
    'Kinetic/agents/a/Research.md': note(GOOD),
    'Kinetic/agents/b/Writer.md': note('description: d'),
    'Kinetic/agents/c/Writer.md': note(GOOD),
  });
  assert.deepEqual(resolved.valid.map((n) => n.path), ['Kinetic/agents/c/Writer.md']);
  assert.equal(reasonsOf(resolved)['Kinetic/agents/a/Research.md'].kind, 'reserved');
  assert.equal(reasonsOf(resolved)['Kinetic/agents/b/Writer.md'].kind, 'no-tools');
});

test('all notes come back in code-point path order, valid and invalid mixed', () => {
  const resolved = resolve({ 'Kinetic/agents/b.md': note(GOOD), 'Kinetic/agents/B.md': note('description: d'), 'Kinetic/agents/a/z.md': note(GOOD) });
  assert.deepEqual(resolved.all.map((n) => n.path), ['Kinetic/agents/B.md', 'Kinetic/agents/a/z.md', 'Kinetic/agents/b.md']);
});

test('compareCodePoints: by code point, not by locale; a prefix sorts first', () => {
  assert.ok(compareCodePoints('B', 'a') < 0);
  assert.ok(compareCodePoints('a', 'ab') < 0);
  assert.equal(compareCodePoints('x', 'x'), 0);
  assert.ok(compareCodePoints('\u{1F600}', '￿') > 0, 'an astral code point sorts after the BMP');
});

test('the name of "Chat": a note named Chat is invalid with a reserved reason, and the menu lists only the built-in (agent-picker 2.1)', () => {
  const resolved = resolve({ 'Kinetic/agents/Chat.md': note(GOOD), 'Kinetic/agents/Other.md': note(GOOD) });
  assert.deepEqual(reasonsOf(resolved)['Kinetic/agents/Chat.md'], { kind: 'reserved', name: 'chat' });
  assert.deepEqual(resolved.valid.map((n) => n.definition.name), ['other']);
  const named = resolve({ 'Kinetic/agents/Talk.md': note('name: CHAT\n' + GOOD) });
  assert.deepEqual(reasonsOf(named)['Kinetic/agents/Talk.md'], { kind: 'reserved', name: 'chat' });
});

// ── bad-kinetic-field (agent-scopes 1.3) ──────────────────────────────────────

test('a Kinetic field of the wrong type: invalid with the field, checked before tools, never offered', () => {
  const resolved = resolve({
    'Kinetic/agents/A.md': note(`${GOOD}\nkinetic-write: 3`),
    'Kinetic/agents/B.md': note(`${GOOD}\nkinetic-read: {Wiki: true}`),
    'Kinetic/agents/C.md': note(`${GOOD}\nkinetic-read: [Wiki, 2]`),
    'Kinetic/agents/D.md': note('description: d\nkinetic-write: true'),
  });
  assert.deepEqual(resolved.valid, []);
  assert.deepEqual(reasonsOf(resolved), {
    'Kinetic/agents/A.md': { kind: 'bad-kinetic-field', field: 'kinetic-write' },
    'Kinetic/agents/B.md': { kind: 'bad-kinetic-field', field: 'kinetic-read' },
    'Kinetic/agents/C.md': { kind: 'bad-kinetic-field', field: 'kinetic-read' },
    'Kinetic/agents/D.md': { kind: 'bad-kinetic-field', field: 'kinetic-write' },
  });
});

test('the folders are on the valid note and never on the definition Copilot gets', () => {
  const [valid] = resolve({ 'Kinetic/agents/W.md': note(`${GOOD}\nkinetic-read: [Wiki/test]\nkinetic-write: Wiki/test/pages`) }).valid;
  assert.deepEqual(valid.folders, { read: ['Wiki/test'], write: ['Wiki/test/pages'] });
  assert.deepEqual(Object.keys(valid.definition).filter((key) => key.startsWith('kinetic') || key === 'folders'), []);
});

// ── baseline before vault-skills (1.2) ───────────────────────────────────────
test('baseline: the reason text of a wrong Kinetic folder field', () => {
  const { reasonText } = loadSource('core/custom-agents/settings.ts');
  assert.deepEqual(reasonText({ kind: 'bad-kinetic-field', field: 'kinetic-write' }), { text: '`kinetic-write` is not a list of folders' });
});

// ── kinetic-skills (vault-skills 3.1) ────────────────────────────────────────
test('kinetic-skills of the wrong type makes the agent invalid with its reason; a valid agent carries the names, not the definition', () => {
  const { reasonText } = loadSource('core/custom-agents/settings.ts');
  const { all, valid } = resolve({
    'Kinetic/agents/A.md': note(`${GOOD}\nkinetic-skills: 3`),
    'Kinetic/agents/B.md': note(`${GOOD}\nkinetic-skills: [wiki-ingest]`),
  });
  assert.deepEqual(all[0].reason, { kind: 'bad-kinetic-field', field: 'kinetic-skills' });
  assert.deepEqual(reasonText(all[0].reason), { text: 'the `kinetic-skills` field is not a list of skill names' });
  assert.deepEqual(valid[0].skills, ['wiki-ingest']);
  assert.equal('skills' in valid[0].definition, false);
});

// ── kinetic-search (agent-search-scopes 1.2) ─────────────────────────────────
test('kinetic-search of the wrong type makes the agent invalid with its reason; a valid agent carries the names, not the definition', () => {
  const { reasonText } = loadSource('core/custom-agents/settings.ts');
  const { all, valid } = resolve({
    'Kinetic/agents/A.md': note(`${GOOD}\nkinetic-search: 3`),
    'Kinetic/agents/B.md': note(`${GOOD}\nkinetic-search: [wiki, 2]`),
    'Kinetic/agents/C.md': note(`${GOOD}\nkinetic-search: [wiki pages]`),
  });
  for (const invalid of [all[0], all[1]]) {
    assert.deepEqual(invalid.reason, { kind: 'bad-kinetic-field', field: 'kinetic-search' });
    assert.deepEqual(reasonText(invalid.reason), { text: '`kinetic-search` is not a list of search scope names' });
  }
  assert.deepEqual(valid.map((n) => n.path), ['Kinetic/agents/C.md']);
  assert.deepEqual(valid[0].search, ['wiki pages']);
  assert.equal('search' in valid[0].definition, false);
});

test('kinetic-search is not checked against Latent: the agent is valid without it, with no warning', () => {
  const { valid } = resolve({ 'Kinetic/agents/Curator.md': note(`${GOOD}\nkinetic-search: [wiki pages]`) });
  assert.equal(valid.length, 1);
  assert.deepEqual(valid[0].warnings, []);
});
