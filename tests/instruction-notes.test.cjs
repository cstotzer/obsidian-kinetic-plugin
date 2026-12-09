// Instruction notes (instruction-notes 3.1; design.md Q1, Q6 and "The budget
// and the reader in detail"; adapted from R1 vault-instructions-note's tests),
// on the fake vault with the recording logger.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { INSTRUCTIONS_BUDGET, readInstructionNotes, instructionsLeftOutNoticeParts, formatCount } = loadSource('core/chat-session/instruction-notes.ts');

const INTRO = 'The user keeps standing instructions as notes in the vault. Each note below starts with a heading that links to it; follow them in this order. Notes in `Kinetic/` are not available to the vault tools; do not try to read them.';
const INTRO_OPEN = 'The user keeps standing instructions as notes in the vault. Each note below starts with a heading that links to it; follow them in this order.';

async function read(vault, { level, kinetic = 'Kinetic', toolsCanRead = false, preview = false } = {}) {
  const { logger, entries } = recordingLogger(level);
  const result = await readInstructionNotes(vault, kinetic, { ...(preview ? {} : { log: logger.forSource('chat-session') }), toolsCanRead });
  return { result, entries };
}
const withNotes = (notes, options = {}) => fakeVault({ notes, ...options });
const summary = (result) => result.notes.map((n) => [n.path, n.size, n.status]);

test('the budget is 24,000 characters', () => {
  assert.equal(INSTRUCTIONS_BUDGET, 24000);
});

test('AGENTS.md exactly wins over agents.md', async () => {
  const { result } = await read(withNotes({ 'agents.md': 'lower', 'AGENTS.md': 'upper' }));
  assert.deepEqual(summary(result), [['AGENTS.md', 5, 'used']]);
  assert.ok(result.text.includes('upper') && !result.text.includes('lower'));
});

test('without the exact name, the first of the case variants in code-point order', async () => {
  const { result } = await read(withNotes({ 'agents.md': 'lower', 'Agents.md': 'title' }));
  assert.deepEqual(summary(result), [['Agents.md', 5, 'used']]);
});

test('a note in a subfolder or a folder named AGENTS.md is not the root note', async () => {
  assert.deepEqual((await read(withNotes({ 'Projects/AGENTS.md': 'sub' }))).result, { text: null, notes: [], used: 0 });
  assert.deepEqual((await read(withNotes({ 'AGENTS.md/inside.md': 'x' }))).result, { text: null, notes: [], used: 0 });
});

test('AGENTS first, then the instructions folder and its subfolders in code-point order (B.md, a/z.md, b.md)', async () => {
  const { result } = await read(withNotes({
    'Kinetic/instructions/b.md': 'b', 'Kinetic/instructions/a/z.md': 'z', 'Kinetic/instructions/B.md': 'B', 'AGENTS.md': 'root',
  }));
  assert.deepEqual(result.notes.map((n) => n.path), ['AGENTS.md', 'Kinetic/instructions/B.md', 'Kinetic/instructions/a/z.md', 'Kinetic/instructions/b.md']);
});

test('only Markdown notes in the instructions folder count; other folders of the Kinetic folder and notes beside it are not read', async () => {
  const vault = withNotes({ 'Kinetic/instructions/schema.md': 's', 'Kinetic/agents/Writer.md': 'w', 'Kinetic/Top.md': 't', 'Other/instructions/x.md': 'o' }, { files: ['Kinetic/instructions/diagram.png'] });
  const { result } = await read(vault);
  assert.deepEqual(result.notes.map((n) => n.path), ['Kinetic/instructions/schema.md']);
  assert.equal(vault.reads.has('Kinetic/instructions/diagram.png'), false);
  assert.equal(vault.reads.has('Kinetic/agents/Writer.md'), false);
});

test('another Kinetic folder is read, the default one is not', async () => {
  const vault = withNotes({ 'Config/Agent/instructions/Rules.md': 'MANGO', 'Kinetic/instructions/Old.md': 'old' });
  const { result } = await read(vault, { kinetic: 'Config/Agent' });
  assert.deepEqual(result.notes.map((n) => n.path), ['Config/Agent/instructions/Rules.md']);
  assert.ok(result.text.startsWith(INTRO.replace('`Kinetic/`', '`Config/Agent/`')));
});

test('no instructions folder gives AGENTS alone with nothing at warn', async () => {
  const { result, entries } = await read(withNotes({ 'AGENTS.md': 'Be brief.' }));
  assert.deepEqual(summary(result), [['AGENTS.md', 9, 'used']]);
  assert.deepEqual(entries, []);
});

test('no note at all: no text, no notes, nothing logged', async () => {
  const { result, entries } = await read(withNotes({ 'Projects/Plan.md': 'x' }));
  assert.deepEqual(result, { text: null, notes: [], used: 0 });
  assert.deepEqual(entries, []);
});

test('frontmatter is stripped, the text trimmed, and a note that is empty after that is skipped with status empty', async () => {
  const { result, entries } = await read(withNotes({
    'AGENTS.md': '---\ntags: [config]\n---\n\n  Be brief.  \n\n',
    'Kinetic/instructions/Draft.md': '---\ntags: [x]\n---\n\n',
    'Kinetic/instructions/Blank.md': ' \n\n',
  }));
  assert.deepEqual(summary(result), [['AGENTS.md', 9, 'used'], ['Kinetic/instructions/Blank.md', 0, 'empty'], ['Kinetic/instructions/Draft.md', 0, 'empty']]);
  assert.ok(!result.text.includes('Draft') && !result.text.includes('Blank'), 'no heading for an empty note');
  assert.deepEqual(entries, []);
});

test('only empty notes: no text', async () => {
  const { result } = await read(withNotes({ 'AGENTS.md': '' }));
  assert.equal(result.text, null);
  assert.equal(result.used, 0);
  assert.deepEqual(summary(result), [['AGENTS.md', 0, 'empty']]);
});

test('the exact text for two notes: intro, then each note under its link heading', async () => {
  const { result } = await read(withNotes({ 'AGENTS.md': 'Start with APPLE.', 'Kinetic/instructions/House rules.md': '---\na: 1\n---\nEnd with PEAR.\n' }));
  assert.equal(result.text, `${INTRO}\n\n## [[AGENTS]]\n\nStart with APPLE.\n\n## [[Kinetic/instructions/House rules]]\n\nEnd with PEAR.`);
  assert.equal(result.used, result.text.length, 'what is counted is what reaches Copilot');
});

test('a path a link cannot carry is headed by its path in backticks', async () => {
  const { result } = await read(withNotes({ 'Kinetic/instructions/C#.md': 'sharp' }));
  assert.ok(result.text.includes('## `Kinetic/instructions/C#.md`\n\nsharp'));
});

test('the intro drops its last clause when the vault tools can read part of the folder', async () => {
  const { result } = await read(withNotes({ 'AGENTS.md': 'x' }), { toolsCanRead: true });
  assert.ok(result.text.startsWith(`${INTRO_OPEN}\n\n## [[AGENTS]]`));
  assert.ok(!result.text.includes('not available'));
});

test('a note that does not fit is left out whole and the next one is still tried', async () => {
  const { result, entries } = await read(withNotes({
    'AGENTS.md': 'a'.repeat(10000),
    'Kinetic/instructions/A.md': 'b'.repeat(20000),
    'Kinetic/instructions/B.md': 'c'.repeat(2000),
  }));
  assert.deepEqual(summary(result), [['AGENTS.md', 10000, 'used'], ['Kinetic/instructions/A.md', 20000, 'left-out'], ['Kinetic/instructions/B.md', 2000, 'used']]);
  assert.ok(result.text.includes('a'.repeat(10000)) && result.text.includes('c'.repeat(2000)) && !result.text.includes('bbbbbbbbbb'));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.equal(entries[0].source, 'chat-session');
  assert.match(entries[0].text, /^Instruction note left out over the budget/);
  assert.match(entries[0].text, /Kinetic\/instructions\/A\.md/);
  assert.match(entries[0].text, /"size":20000/);
  assert.match(entries[0].text, /"budget":24000/);
  assert.ok(!entries[0].text.includes('bbbb'), 'no text in the log');
});

test('AGENTS over the budget is left out whole and the notes after it are used', async () => {
  const { result, entries } = await read(withNotes({ 'AGENTS.md': `SECRET${'x'.repeat(29994)}`, 'Kinetic/instructions/House rules.md': 'y'.repeat(500) }));
  assert.deepEqual(summary(result), [['AGENTS.md', 30000, 'left-out'], ['Kinetic/instructions/House rules.md', 500, 'used']]);
  assert.ok(!result.text.includes('SECRET'));
  assert.equal(entries.length, 1);
  assert.ok(!entries[0].text.includes('SECRET'));
});

test('exactly at the budget every note is used; one character more leaves the last out', async () => {
  const heading = '## [[AGENTS]]';
  const textLength = INSTRUCTIONS_BUDGET - INTRO.length - (heading.length + 2 + 2);
  const exact = await read(withNotes({ 'AGENTS.md': 'x'.repeat(textLength) }));
  assert.deepEqual(summary(exact.result), [['AGENTS.md', textLength, 'used']]);
  assert.equal(exact.result.text.length, INSTRUCTIONS_BUDGET);
  assert.equal(exact.result.used, INSTRUCTIONS_BUDGET);
  assert.deepEqual(exact.entries, []);
  const over = await read(withNotes({ 'AGENTS.md': 'x'.repeat(textLength + 1) }));
  assert.deepEqual(summary(over.result), [['AGENTS.md', textLength + 1, 'left-out']]);
  assert.equal(over.result.text, null);
});

test('a 9,000-character AGENTS reaches Copilot whole (R1 cut it at 8,000)', async () => {
  const text = `Always end your reply with the word PINEAPPLE.${'x'.repeat(8954)}`;
  const { result, entries } = await read(withNotes({ 'AGENTS.md': text }));
  assert.equal(text.length, 9000);
  assert.ok(result.text.endsWith(text));
  assert.deepEqual(summary(result), [['AGENTS.md', 9000, 'used']]);
  assert.deepEqual(entries, []);
});

test('a rejecting read marks the note unreadable, warns once with the error as details, uses the others and never rejects', async () => {
  const vault = withNotes({ 'AGENTS.md': 'Be brief.', 'Kinetic/instructions/B.md': 'bee', 'Kinetic/instructions/C.md': 'see' });
  const original = vault.readNote.bind(vault);
  vault.readNote = async (path) => {
    if (path === 'Kinetic/instructions/B.md') throw new Error('EBUSY: locked');
    return original(path);
  };
  const { result, entries } = await read(vault);
  assert.deepEqual(summary(result), [['AGENTS.md', 9, 'used'], ['Kinetic/instructions/B.md', 0, 'unreadable'], ['Kinetic/instructions/C.md', 3, 'used']]);
  assert.ok(result.text.includes('Be brief.') && result.text.includes('see') && !result.text.includes('bee'));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.equal(entries[0].source, 'chat-session');
  assert.match(entries[0].text, /^Instruction note could not be read; the chat starts without it/);
  assert.match(entries[0].text, /Kinetic\/instructions\/B\.md/);
  assert.match(entries[0].text, /EBUSY: locked/);
});

test('every read failing gives no text and never rejects', async () => {
  const vault = withNotes({ 'AGENTS.md': 'Be brief.' });
  vault.failRead = new Error('disk gone');
  const { result } = await read(vault);
  assert.deepEqual(result, { text: null, notes: [{ path: 'AGENTS.md', size: 0, status: 'unreadable' }], used: 0 });
});

test('a failing listing gives nothing and one warning, and never rejects', async () => {
  const vault = withNotes({ 'AGENTS.md': 'x' });
  vault.notes = () => { throw new Error('index gone'); };
  const { result, entries } = await read(vault);
  assert.deepEqual(result, { text: null, notes: [], used: 0 });
  assert.equal(entries.filter((e) => e.level === 'warn').length, 1);
});

test('a preview (no log) logs nothing, also for a left-out or unreadable note', async () => {
  const vault = withNotes({ 'AGENTS.md': 'x'.repeat(30000), 'Kinetic/instructions/B.md': 'b' });
  const original = vault.readNote.bind(vault);
  vault.readNote = async (path) => { if (path.endsWith('B.md')) throw new Error('no'); return original(path); };
  const { result, entries } = await read(vault, { preview: true });
  assert.deepEqual(summary(result), [['AGENTS.md', 30000, 'left-out'], ['Kinetic/instructions/B.md', 0, 'unreadable']]);
  assert.deepEqual(entries, []);
});

test('nothing is logged at info and no log line holds a note\'s text', async () => {
  const vault = withNotes({ 'AGENTS.md': 'SECRETWORD', 'Kinetic/instructions/Big.md': `SECRETBIG${'x'.repeat(30000)}` });
  const info = await read(vault, { level: 'info' });
  assert.deepEqual(info.entries.filter((e) => e.level === 'info' || e.level === 'debug'), []);
  const debug = await read(vault, { level: 'debug' });
  assert.ok(debug.entries.every((e) => !e.text.includes('SECRET') && !e.text.includes('xxxx')));
});

test('the notice parts name each left-out note as a link part with its size and the budget', () => {
  const notes = [
    { path: 'AGENTS.md', size: 100, status: 'used' },
    { path: 'Kinetic/instructions/A.md', size: 20000, status: 'left-out' },
    { path: 'Kinetic/instructions/B.md', size: 30000, status: 'left-out' },
    { path: 'Kinetic/instructions/C.md', size: 0, status: 'unreadable' },
  ];
  assert.deepEqual(instructionsLeftOutNoticeParts(notes), [
    "Left out of this conversation's instructions, over the budget of 24,000 characters: ",
    { note: 'Kinetic/instructions/A.md' }, ' (20,000 characters), ',
    { note: 'Kinetic/instructions/B.md' }, ' (30,000 characters).',
  ]);
  assert.deepEqual(instructionsLeftOutNoticeParts(notes.slice(0, 1)), []);
  assert.equal(formatCount(24000), '24,000');
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(1234567), '1,234,567');
});
