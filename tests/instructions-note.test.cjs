// The root `AGENTS` note as chat instructions (vault-instructions-note, task 2.2;
// design.md Q2 to Q5), on the fake vault with the recording logger.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');

const { INSTRUCTIONS_CAP, readInstructionsNote, instructionsCutNoticeParts } = loadSource('core/chat-session/instructions-note.ts');

async function read(vault, level) {
  const { logger, entries } = recordingLogger(level);
  const note = await readInstructionsNote(vault, logger.forSource('chat-session'));
  return { note, entries };
}
const withNotes = (notes, options = {}) => fakeVault({ notes, ...options });

test('the cap is 8,000 characters', () => {
  assert.equal(INSTRUCTIONS_CAP, 8000);
});

test('AGENTS.md exactly wins over agents.md', async () => {
  const { note } = await read(withNotes({ 'agents.md': 'lower', 'AGENTS.md': 'upper' }));
  assert.deepEqual(note, { path: 'AGENTS.md', text: 'upper', length: 5, cut: false });
});

test('without the exact name, the first of the case variants in code-point order', async () => {
  const { note } = await read(withNotes({ 'agents.md': 'lower', 'Agents.md': 'title' }));
  assert.equal(note.path, 'Agents.md');
  assert.equal(note.text, 'title');
});

test('a note in a subfolder or a folder named AGENTS.md is not used', async () => {
  assert.equal((await read(withNotes({ 'Projects/AGENTS.md': 'sub' }))).note, null);
  assert.equal((await read(withNotes({ 'AGENTS.md/inside.md': 'x' }))).note, null);
});

test('no note, an empty note and a note with frontmatter only give null and no warning', async () => {
  for (const notes of [{}, { 'AGENTS.md': '' }, { 'AGENTS.md': ' \n\n' }, { 'AGENTS.md': '---\ntags: [config]\n---\n\n' }]) {
    const { note, entries } = await read(withNotes(notes));
    assert.equal(note, null, JSON.stringify(notes));
    assert.deepEqual(entries, []);
  }
});

test('frontmatter is stripped and the text trimmed', async () => {
  const { note, entries } = await read(withNotes({ 'AGENTS.md': '---\ntags: [config]\n---\n\n  Be brief.  \n\n' }));
  assert.deepEqual(note, { path: 'AGENTS.md', text: 'Be brief.', length: 9, cut: false });
  assert.deepEqual(entries, []);
});

test('exactly 8,000 characters is not cut', async () => {
  const { note, entries } = await read(withNotes({ 'AGENTS.md': 'x'.repeat(8000) }));
  assert.equal(note.text.length, 8000);
  assert.equal(note.cut, false);
  assert.deepEqual(entries, []);
});

test('9,000 characters are cut to 8,000 with one warning that holds none of the text', async () => {
  const { note, entries } = await read(withNotes({ 'AGENTS.md': `SECRET${'x'.repeat(8994)}` }));
  assert.equal(note.text, `SECRET${'x'.repeat(7994)}`);
  assert.equal(note.cut, true);
  assert.equal(note.length, 9000);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.equal(entries[0].source, 'chat-session');
  assert.match(entries[0].text, /^Instructions note over the cap/);
  assert.match(entries[0].text, /"length":9000/);
  assert.match(entries[0].text, /"cap":8000/);
  assert.ok(!entries[0].text.includes('SECRET') && !entries[0].text.includes('xxxx'));
});

test('a surrogate pair at the cap is not split', async () => {
  const { note } = await read(withNotes({ 'AGENTS.md': `${'x'.repeat(7999)}😀tail` }));
  assert.equal(note.text, 'x'.repeat(7999));
  assert.equal(note.cut, true);
});

test('a failed read gives null and one warning with the error as details, and never rejects', async () => {
  const vault = withNotes({ 'AGENTS.md': 'Be brief.' });
  vault.failRead = new Error('EBUSY: locked');
  const { note, entries } = await read(vault);
  assert.equal(note, null);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.equal(entries[0].source, 'chat-session');
  assert.match(entries[0].text, /^Instructions note could not be read; the chat starts without it/);
  assert.match(entries[0].text, /AGENTS\.md/);
  assert.match(entries[0].text, /EBUSY: locked/);
});

test('nothing is logged at info', async () => {
  const long = await read(withNotes({ 'AGENTS.md': 'x'.repeat(9000) }), 'info');
  assert.deepEqual(long.entries.filter((e) => e.level === 'info' || e.level === 'debug'), []);
  assert.deepEqual((await read(withNotes({ 'AGENTS.md': 'Be brief.' }), 'info')).entries, []);
});

test('the notice parts name the note as a link part', () => {
  assert.deepEqual(instructionsCutNoticeParts('AGENTS.md'), ['Only the first 8,000 characters of ', { note: 'AGENTS.md' }, ' reach Copilot as instructions; the rest is left out.']);
});
