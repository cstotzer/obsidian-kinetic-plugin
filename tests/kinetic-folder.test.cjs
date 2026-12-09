// The setting "Kinetic folder" (instruction-notes 2.1; src/core/kinetic-folder/).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { kineticFolderSection, kineticFolderTabSection, KINETIC_FOLDER_DEFAULT } = loadSource('core/kinetic-folder/settings.ts');
const { effectiveKineticFolder, instructionsFolderOf, KineticFolder } = loadSource('core/kinetic-folder/folder.ts');

const vault = fakeVault();

test('the setting: default Kinetic; a wrong type or an empty string falls back; the value is kept as typed', () => {
  assert.equal(KINETIC_FOLDER_DEFAULT, 'Kinetic');
  assert.deepEqual(kineticFolderSection.read({}), { kineticFolder: 'Kinetic' });
  assert.deepEqual(kineticFolderSection.read({ kineticFolder: 42 }), { kineticFolder: 'Kinetic' });
  assert.deepEqual(kineticFolderSection.read({ kineticFolder: '' }), { kineticFolder: 'Kinetic' });
  assert.deepEqual(kineticFolderSection.read({ kineticFolder: '../outside' }), { kineticFolder: '../outside' });
  assert.deepEqual(kineticFolderSection.write({ kineticFolder: 'A/B' }), { kineticFolder: 'A/B' });
  assert.deepEqual(kineticFolderSection.keys, ['kineticFolder']);
});

test('the tab section sits at 240 between Conversations and Vault tools', () => {
  assert.deepEqual(kineticFolderTabSection, { id: 'plugin-settings', heading: 'Kinetic folder', order: 240 });
});

test('a wrong type in the stored data keeps every other option of the section owner (a number gives the default)', () => {
  assert.equal(kineticFolderSection.read({ kineticFolder: 7, vaultToolsFolders: ['A'] }).kineticFolder, 'Kinetic');
});

test('effective folder: valid values are normalized', () => {
  assert.deepEqual(effectiveKineticFolder('Kinetic', vault), { folder: 'Kinetic' });
  assert.deepEqual(effectiveKineticFolder('Config/Agent/', vault), { folder: 'Config/Agent' });
  assert.deepEqual(effectiveKineticFolder(' Config\\Agent ', vault), { folder: 'Config/Agent' });
  assert.equal(instructionsFolderOf('Config/Agent'), 'Config/Agent/instructions');
});

test('effective folder: invalid values give the default with their reason', () => {
  const cases = [
    ['../outside', 'outside the vault'],
    ['/', 'vault root'],
    ['.', 'vault root'],
    ['.obsidian', 'config folder'],
    ['.obsidian/x', 'config folder'],
    ['.trash/agent', '.trash'],
    ['', 'empty'],
    ['   ', 'empty'],
    ['/etc/agent', 'outside the vault'],
    ['C:\\agent', 'outside the vault'],
  ];
  for (const [value, reason] of cases) {
    assert.deepEqual(effectiveKineticFolder(value, vault), { folder: 'Kinetic', invalid: { value, reason } }, JSON.stringify(value));
  }
});

test('the config folder is the port\'s, not a literal', () => {
  const other = fakeVault({ configDir: 'cfg' });
  assert.equal(effectiveKineticFolder('cfg/x', other).invalid.reason, 'config folder');
  assert.equal(effectiveKineticFolder('.obsidian', other).invalid, undefined);
});

function live(initial) {
  const { logger, entries } = recordingLogger();
  const state = { value: initial };
  const folder = new KineticFolder({ read: () => state.value, vault, log: logger.forSource('plugin-settings') });
  return { folder, state, entries };
}

test('KineticFolder: reads the setting live', () => {
  const { folder, state } = live('Kinetic');
  assert.equal(folder.get(), 'Kinetic');
  state.value = 'Config/Agent';
  assert.equal(folder.get(), 'Config/Agent');
});

test('KineticFolder: one warn with value, reason and default; none for a repeat of the same value, one for another', () => {
  const { folder, state, entries } = live('../outside');
  assert.equal(folder.get(), 'Kinetic');
  assert.equal(folder.get(), 'Kinetic');
  const warns = () => entries.filter((e) => e.level === 'warn');
  assert.equal(warns().length, 1);
  assert.equal(warns()[0].source, 'plugin-settings');
  assert.match(warns()[0].text, /Kinetic folder is invalid; the default applies/);
  assert.match(warns()[0].text, /\.\.\/outside/);
  assert.match(warns()[0].text, /outside the vault/);
  assert.match(warns()[0].text, /Kinetic/);
  state.value = '.obsidian';
  folder.get();
  assert.equal(warns().length, 2);
  state.value = 'Fine';
  folder.get();
  state.value = '.obsidian';
  folder.get();
  assert.equal(warns().length, 3, 'a valid value in between lets the same invalid value warn again');
});

test('KineticFolder: resolve() never logs', () => {
  const { folder, entries } = live('/');
  assert.deepEqual(folder.resolve().invalid, { value: '/', reason: 'vault root' });
  assert.deepEqual(entries, []);
});

test('newInstructionsNotePath: Instructions.md, then Instructions 1.md, 2.md for the names taken', () => {
  const { newInstructionsNotePath } = loadSource('core/kinetic-folder/folder.ts');
  assert.equal(newInstructionsNotePath('Kinetic', () => false), 'Kinetic/instructions/Instructions.md');
  const taken = new Set(['Kinetic/instructions/Instructions.md', 'Kinetic/instructions/Instructions 1.md']);
  assert.equal(newInstructionsNotePath('Kinetic', (p) => taken.has(p)), 'Kinetic/instructions/Instructions 2.md');
  assert.equal(newInstructionsNotePath('Config/Agent', (p) => p === 'Config/Agent/instructions/Instructions.md'), 'Config/Agent/instructions/Instructions 1.md');
});
