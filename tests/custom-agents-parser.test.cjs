// custom-agents: agent note paths and the lenient parser (vault-agents 2.2; design.md "Parser in detail").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { isAgentPath, agentTitleOf, agentsFolderOf, newAgentNotePath } = loadSource('core/custom-agents/paths.ts');
const { NEW_AGENT_TEMPLATE } = loadSource('core/custom-agents/template.ts');
const { mapAgentTools } = loadSource('core/vault-tools/agent-tool-map.ts');
const { parseAgentNote } = loadSource('core/custom-agents/agent-note.ts');
const { CHAT_NOTE_LINKS_INSTRUCTION } = loadSource('core/chat-session/session-manager.ts');

const vault = fakeVault();
const parse = (text, path = 'Kinetic/agents/Researcher.agent.md') => parseAgentNote(text, { path, vault });
const note = (front, body = 'Do the work.') => `---\n${front}\n---\n${body}`;

test('isAgentPath: Markdown notes anywhere below <folder>/agents/, any case of .md; nothing else', () => {
  assert.equal(agentsFolderOf('Kinetic'), 'Kinetic/agents');
  assert.equal(isAgentPath('Kinetic/agents/Wiki keeper.md', 'Kinetic'), true);
  assert.equal(isAgentPath('Kinetic/agents/review/Reviewer.agent.md', 'Kinetic'), true);
  assert.equal(isAgentPath('Kinetic/agents/Upper.MD', 'Kinetic'), true);
  assert.equal(isAgentPath('Config/Agent/agents/Writer.md', 'Config/Agent'), true);
  assert.equal(isAgentPath('Kinetic/agents/Writer.md', 'Config/Agent'), false, 'another Kinetic folder');
  for (const path of ['Kinetic/agents.md', 'Kinetic/agentsX/A.md', 'Kinetic/agents/pic.png', 'Projects/A.agent.md', 'Kinetic/instructions/A.md', 'Kinetic/agents/', 'Kinetic/agents/.md']) {
    assert.equal(isAgentPath(path, 'Kinetic'), false, path);
  }
});

test('agentTitleOf: drops .md and a final .agent, keeps the rest', () => {
  assert.equal(agentTitleOf('Kinetic/agents/Reviewer.agent.md'), 'Reviewer');
  assert.equal(agentTitleOf('Kinetic/agents/a/Wiki keeper.md'), 'Wiki keeper');
  assert.equal(agentTitleOf('Kinetic/agents/Upper.AGENT.MD'), 'Upper');
  assert.equal(agentTitleOf('Kinetic/agents/my.agent.notes.md'), 'my.agent.notes');
  assert.equal(agentTitleOf('Kinetic/agents/.agent.md'), '.agent');
});

test('the fields reach the parse: name default, description, tools, model, infer, and the prompt with the link rule', () => {
  const parsed = parse(note('description: "Finds notes on a topic"\ntools: [read, search]\nmodel: gpt-5', 'Research the topic.'));
  assert.equal(parsed.readable, true);
  assert.equal(parsed.title, 'Researcher');
  assert.equal(parsed.name, null);
  assert.equal(parsed.description, 'Finds notes on a topic');
  assert.deepEqual(parsed.tools, ['read', 'search']);
  assert.equal(parsed.model, 'gpt-5');
  assert.equal(parsed.infer, null);
  assert.equal(parsed.body, 'Research the topic.');
  assert.equal(parsed.prompt, `Research the topic.\n\n${CHAT_NOTE_LINKS_INSTRUCTION}`);
  assert.deepEqual(parsed.warnings, []);
});

test('name as typed is read; an empty name counts as absent', () => {
  assert.equal(parse(note('name: Wiki keeper\ndescription: d\ntools: []')).name, 'Wiki keeper');
  assert.equal(parse(note('name: ""\ndescription: d\ntools: []')).name, null);
});

test('tools: a string splits on commas, a block list is read, [] is an empty list, a wrong type warns and counts as missing', () => {
  assert.deepEqual(parse(note('description: d\ntools: "read, edit"')).tools, ['read', 'edit']);
  assert.deepEqual(parse(note('description: d\ntools: read, edit')).tools, ['read', 'edit']);
  assert.deepEqual(parse(note('description: d\ntools:\n  - read\n  - search')).tools, ['read', 'search']);
  assert.deepEqual(parse(note('description: d\ntools: []')).tools, []);
  const wrong = parse(note('description: d\ntools: true'));
  assert.equal(wrong.tools, null);
  assert.deepEqual(wrong.warnings, [{ kind: 'field-ignored', field: 'tools' }]);
});

test('infer: a boolean is read; any other value is ignored with a warning', () => {
  assert.equal(parse(note('description: d\ntools: []\ninfer: false')).infer, false);
  assert.equal(parse(note('description: d\ntools: []\ninfer: true')).infer, true);
  const text = parse(note('description: d\ntools: []\ninfer: "no"'));
  assert.equal(text.infer, null);
  assert.deepEqual(text.warnings, [{ kind: 'field-ignored', field: 'infer' }]);
});

test('ignored and unknown fields warn once each by name, in the order they appear; the agent is still read', () => {
  const parsed = parse(note('description: d\nhandoffs:\n  - label: x\nmcp-servers: none\ncolor: blue\ntools: [read]'));
  assert.equal(parsed.readable, true);
  assert.deepEqual(parsed.warnings.map((w) => w.field), ['handoffs', 'mcp-servers', 'color']);
  assert.ok(parsed.warnings.every((w) => w.kind === 'field-ignored'));
});

test('a field of the wrong type warns: description, model and name as non-strings', () => {
  const parsed = parse(note('name: true\ndescription: true\nmodel: true\ntools: []'));
  assert.deepEqual(parsed.warnings, [
    { kind: 'field-ignored', field: 'name' },
    { kind: 'field-ignored', field: 'description' },
    { kind: 'field-ignored', field: 'model' },
    { kind: 'no-description' },
  ]);
});

test('a missing or empty description warns', () => {
  assert.deepEqual(parse(note('tools: [read]')).warnings, [{ kind: 'no-description' }]);
  assert.deepEqual(parse(note('description: ""\ntools: [read]')).warnings, [{ kind: 'no-description' }]);
});

test('flat lines when the YAML does not parse: name, description and tools without brackets', () => {
  const parsed = parse(note('name: Writer\ndescription: Drafts notes\nbroken: [unclosed\ntools: edit, read', 'Write.'), 'Kinetic/agents/Writer.md');
  assert.equal(parsed.readable, true);
  assert.equal(parsed.name, 'Writer');
  assert.equal(parsed.description, 'Drafts notes');
  assert.deepEqual(parsed.tools, ['edit', 'read']);
  assert.equal(parsed.body, 'Write.');
});

test('flat lines: quoted values lose their quotes, [a, b] is a list, indented lines and block lists are not read', () => {
  const parsed = parse(note('name: "Quoted name"\ndescription: \'It works\'\nmodel: "gpt-5"\ntools: [read, "search"]\ninfer: false\nbroken: [unclosed\n  - nested\n  indented: no', 'Body.'));
  assert.equal(parsed.name, 'Quoted name');
  assert.equal(parsed.description, 'It works');
  assert.equal(parsed.model, 'gpt-5');
  assert.deepEqual(parsed.tools, ['read', 'search']);
  assert.equal(parsed.infer, false);
  assert.deepEqual(parsed.warnings.map((w) => w.field), ['broken']);
  const block = parse(note('description: d\ntools:\n  - read\nbroken: [unclosed'));
  assert.equal(block.tools, null, 'a block list is not read by the fallback');
});

test('unreadable: the YAML fails and no flat name, description or tools line is found', () => {
  assert.deepEqual(parse(note('broken: [unclosed\njust text')), { readable: false, title: 'Researcher' });
  assert.deepEqual(parse(note('model: gpt-5\nbroken: [unclosed')), { readable: false, title: 'Researcher' });
});

test('--- with no closing line is no frontmatter: no tools, the whole text is the body', () => {
  const parsed = parse('---\ntools: [read]\nYou are an agent.');
  assert.equal(parsed.readable, true);
  assert.equal(parsed.tools, null);
  assert.ok(parsed.body.startsWith('---'));
});

test('no frontmatter at all: no tools, the text is the prompt', () => {
  const parsed = parse('You are an agent.');
  assert.equal(parsed.tools, null);
  assert.equal(parsed.name, null);
  assert.equal(parsed.body, 'You are an agent.');
  assert.deepEqual(parsed.warnings, [{ kind: 'no-description' }]);
});

test('an empty body gives an empty prompt, not just the link rule', () => {
  const parsed = parse('---\ndescription: d\ntools: []\n---\n\n  \n');
  assert.equal(parsed.body, '');
  assert.equal(parsed.prompt, '');
});

test('the body is trimmed and the frontmatter is not part of it', () => {
  const parsed = parse('---\ndescription: d\ntools: []\n---\n\n\n  First line\nSecond\n\n');
  assert.equal(parsed.body, 'First line\nSecond');
});

test('NEW_AGENT_TEMPLATE parses as a valid agent: the title is the name, read and search map to vault tools', () => {
  const parsed = parse(NEW_AGENT_TEMPLATE, 'Kinetic/agents/New agent.md');
  assert.equal(parsed.readable, true);
  assert.equal(parsed.name, null, 'no name field: the title names the agent');
  assert.equal(parsed.title, 'New agent');
  assert.ok(parsed.description.length > 0);
  assert.deepEqual(parsed.tools, ['read', 'search']);
  assert.ok(parsed.prompt.length > 0);
  assert.deepEqual(parsed.warnings, []);
  const mapped = mapAgentTools(parsed.tools, new Set());
  assert.ok(mapped.tools.length > 0);
  assert.deepEqual(mapped.dropped, []);
});

test('newAgentNotePath: New agent.md, then New agent 1.md, 2.md; taken in any case', () => {
  const taken = new Set();
  const exists = (p) => [...taken].some((t) => t.toLowerCase() === p.toLowerCase());
  assert.equal(newAgentNotePath('Kinetic', exists), 'Kinetic/agents/New agent.md');
  taken.add('Kinetic/agents/new AGENT.md');
  assert.equal(newAgentNotePath('Kinetic', exists), 'Kinetic/agents/New agent 1.md');
  taken.add('Kinetic/agents/New agent 1.md');
  assert.equal(newAgentNotePath('Config/Agent', (p) => taken.has(p)), 'Config/Agent/agents/New agent.md');
  assert.equal(newAgentNotePath('Kinetic', exists), 'Kinetic/agents/New agent 2.md');
});

test('agentLabelOf: drops a final .agent in any case unless another note has the shorter label', () => {
  const { agentLabelOf } = loadSource('core/custom-agents/paths.ts');
  const free = () => false;
  assert.equal(agentLabelOf('Researcher.agent', free), 'Researcher');
  assert.equal(agentLabelOf('Researcher.AGENT', free), 'Researcher');
  assert.equal(agentLabelOf('a/Researcher.agent', free), 'a/Researcher');
  assert.equal(agentLabelOf('Researcher', free), 'Researcher');
  assert.equal(agentLabelOf('my.agent.notes', free), 'my.agent.notes');
  assert.equal(agentLabelOf('.agent', free), '.agent');
  // Researcher.md next to Researcher.agent.md: distinct labels.
  assert.equal(agentLabelOf('Researcher.agent', (s) => s.toLowerCase() === 'researcher'), 'Researcher.agent');
  // The clash is compared without case.
  assert.equal(agentLabelOf('Researcher.agent', (s) => s === 'Researcher'), 'Researcher.agent');
  // The helper hands isTaken the shortened label.
  const seen = [];
  agentLabelOf('x/Y.agent', (s) => { seen.push(s); return false; });
  assert.deepEqual(seen, ['x/Y']);
});

// ── kinetic-read / kinetic-write (agent-scopes 1.2) ──────────────────────────

const front = (fields) => note(`description: d\ntools: [read]\n${fields}`);

test('kinetic folders: a list, a string as one folder, blank items dropped', () => {
  const parsed = parse(front('kinetic-read: [Wiki/test, Archive]\nkinetic-write:\n  - Wiki/test/pages\n  - ""\n  - "  "'));
  assert.deepEqual(parsed.folders, { read: ['Wiki/test', 'Archive'], write: ['Wiki/test/pages'] });
  assert.equal(parsed.badKineticField, null);
  assert.deepEqual(parse(front('kinetic-read: "Projects, 2026"')).folders.read, ['Projects, 2026'], 'no comma split');
});

test('kinetic folders: absent and null are null (no narrowing); [] and a blank string are empty lists', () => {
  assert.deepEqual(parse(front('color: red')).folders, { read: null, write: null });
  assert.deepEqual(parse(front('kinetic-read:\nkinetic-write: []')).folders, { read: null, write: [] });
  assert.deepEqual(parse(front('kinetic-read: "  "')).folders.read, []);
});

test('kinetic folders: a number, a boolean, a map and a list with a non-string item are wrong, read checked first', () => {
  for (const field of ['kinetic-read', 'kinetic-write']) {
    for (const value of ['3', 'true', '{Wiki: true}', '[Wiki, 2]']) {
      const parsed = parse(front(`${field}: ${value}`));
      assert.equal(parsed.badKineticField, field, `${field}: ${value}`);
    }
  }
  assert.equal(parse(front('kinetic-write: 3\nkinetic-read: 3')).badKineticField, 'kinetic-read');
});

test('kinetic folders: neither field warns as ignored', () => {
  assert.deepEqual(parse(front('kinetic-read: [Wiki]\nkinetic-write: 3')).warnings, []);
});

test('flat lines with a kinetic- key are unreadable, also with the value on block lines; without one the note is read', () => {
  const broken = 'name: Writer\ntools: edit\nbroken: [unclosed';
  assert.equal(parse(note(`${broken}\nkinetic-write: Wiki/test/pages`)).readable, false);
  assert.equal(parse(note(`${broken}\nkinetic-write:\n  - Wiki/test/pages`)).readable, false);
  assert.equal(parse(note(broken)).readable, true);
});

// ── baseline before vault-skills (1.2) ───────────────────────────────────────
test('baseline: Copilot\'s skills field warns field-ignored and the agent stays readable', () => {
  const parsed = parse(note('description: d\ntools: []\nskills: [x]'));
  assert.equal(parsed.readable, true);
  assert.deepEqual(parsed.warnings, [{ kind: 'field-ignored', field: 'skills' }]);
});

// ── kinetic-skills (vault-skills 3.1) ────────────────────────────────────────
test('kinetic-skills: a list or one text as one name, kebab-cased; absent, null and [] kept apart; no warning', () => {
  const skills = (front) => parse(note(`description: d\ntools: []\n${front}`));
  assert.deepEqual(skills('kinetic-skills: [Wiki Ingest, lint-links]').skills, ['wiki-ingest', 'lint-links']);
  assert.deepEqual(skills('kinetic-skills: Wiki Ingest').skills, ['wiki-ingest']);
  assert.equal(skills('color_free: x').skills, null);
  assert.equal(skills('kinetic-skills:').skills, null);
  assert.deepEqual(skills('kinetic-skills: []').skills, []);
  assert.deepEqual(skills('kinetic-skills: [wiki-ingest]').warnings, []);
});

test('kinetic-skills of the wrong type is a bad Kinetic field; Copilot\'s skills field is still ignored', () => {
  for (const value of ['3', 'true', '{a: b}', '[a, 2]']) {
    assert.equal(parse(note(`description: d\ntools: []\nkinetic-skills: ${value}`)).badKineticField, 'kinetic-skills', value);
  }
  assert.equal(parse(note('description: d\ntools: []\nkinetic-write: 3\nkinetic-skills: 3')).badKineticField, 'kinetic-write');
  assert.deepEqual(parse(note('description: d\ntools: []\nskills: [x]')).warnings, [{ kind: 'field-ignored', field: 'skills' }]);
});

test('kinetic-skills in frontmatter that does not parse makes the note unreadable', () => {
  assert.equal(parse('---\nname: W\ndescription: d\nbroken: [\nkinetic-skills: wiki\n---\nBody').readable, false);
});

// ── kinetic-search (agent-search-scopes 1.2) ─────────────────────────────────
const search = (front) => parse(note(`description: d\ntools: [read, search]\n${front}`));

test('kinetic-search: a list of scope names, or one text as one name, never split at commas', () => {
  assert.deepEqual(search('kinetic-search: [wiki pages, wiki sources]').search, ['wiki pages', 'wiki sources']);
  assert.deepEqual(search('kinetic-search: "pages, drafts"').search, ['pages, drafts']);
});

test('kinetic-search: names that differ only in case count once, the first spelling kept; blanks dropped', () => {
  assert.deepEqual(search('kinetic-search: [Wiki, wiki, " WIKI "]').search, ['Wiki']);
  assert.deepEqual(search('kinetic-search: ["", " wiki "]').search, ['wiki']);
});

test('kinetic-search: absent, null, [] and blank are no scopes', () => {
  for (const front of ['color_free: x', 'kinetic-search:', 'kinetic-search: []', 'kinetic-search: "  "']) {
    assert.equal(search(front).search, null, front);
  }
});

test('kinetic-search of the wrong type is a bad Kinetic field, checked after kinetic-skills; no ignored-field warning', () => {
  for (const value of ['3', '[wiki, 2]', '{a: true}', 'true']) {
    assert.equal(search(`kinetic-search: ${value}`).badKineticField, 'kinetic-search', value);
  }
  assert.equal(search('kinetic-skills: 3\nkinetic-search: 3').badKineticField, 'kinetic-skills');
  assert.deepEqual(search('kinetic-read: [Wiki]\nkinetic-skills: [wiki-ingest]\nkinetic-search: [wiki pages]').warnings, []);
});

test('kinetic-search in frontmatter that does not parse makes the note unreadable', () => {
  assert.equal(parse('---\nname: Curator\ntools: search\nkinetic-search: wiki\nbroken: [\n---\nBody').readable, false);
});
