// The settings sections of runtime-connection, editor-actions and the stored
// chat data (src/core/*/settings.ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { runtimeSection } = loadSource('core/runtime/settings.ts');
const { actionsSection } = loadSource('core/actions/settings.ts');
const { BUILT_IN_ACTIONS } = loadSource('core/actions/actions.ts');
const { chatSection } = loadSource('core/chat/settings.ts');
const { chatSessionSection } = loadSource('core/chat-session/settings.ts');
const { migrate } = loadSource('core/settings/migrations.ts');

// ── runtime ───────────────────────────────────────────────────────────────────

test('runtime: defaults, and each field falls back on its own', () => {
  const defaults = { cliPathOverride: false, cliPath: '', useLoginShellEnvironment: true, extraPathEntries: '' };
  assert.deepEqual(runtimeSection.read({}), defaults);
  assert.deepEqual(runtimeSection.read({ cliPathOverride: 'yes', cliPath: '/x' }), { ...defaults, cliPath: '/x' });
  assert.deepEqual(runtimeSection.read({ cliPathOverride: true, cliPath: 5 }), { ...defaults, cliPathOverride: true });
  assert.deepEqual(runtimeSection.read({ useLoginShellEnvironment: 'no', extraPathEntries: 7 }), defaults);
  assert.deepEqual(runtimeSection.read({ useLoginShellEnvironment: false, extraPathEntries: '/opt/a\n~/bin' }),
    { ...defaults, useLoginShellEnvironment: false, extraPathEntries: '/opt/a\n~/bin' });
  assert.deepEqual(runtimeSection.write({ ...defaults, cliPathOverride: true, cliPath: '/x' }), { ...defaults, cliPathOverride: true, cliPath: '/x' });
});

test('runtime: version-2 data without the environment keys reads with the defaults; they needed no version of their own', () => {
  const value = runtimeSection.read({ settingsVersion: 2, cliPathOverride: true, cliPath: '/x' });
  assert.equal(value.useLoginShellEnvironment, true);
  assert.equal(value.extraPathEntries, '');
  // Version 3 came with chat-transcript's chat data, version 4 with vault-write-toggle, not with these keys.
  assert.equal(loadSource('core/settings/migrations.ts').SETTINGS_VERSION, 5);
});

// ── actions ───────────────────────────────────────────────────────────────────

const names = (actions) => actions.map((a) => a.name);
const builtInNames = names(BUILT_IN_ACTIONS);

test('actions: without saved actions the built-ins are used, and defaultModel is auto', () => {
  const value = actionsSection.read({});
  assert.deepEqual(names(value.actions), builtInNames);
  assert.equal(value.defaultModel, 'auto');
  assert.deepEqual(names(actionsSection.read({ actions: 'broken' }).actions), builtInNames);
});

test('actions: malformed entries are dropped, valid ones kept in order, missing built-ins appended', () => {
  const mine = { name: 'Mine', icon: 'M', system: 's', prompt: 'p' };
  const value = actionsSection.read({ actions: [mine, { name: 'No prompt', icon: '', system: '' }, { ...BUILT_IN_ACTIONS[0], model: 3 }] });
  assert.deepEqual(names(value.actions), ['Mine', ...builtInNames]);
});

test('actions: defaultModel must be a non-empty string', () => {
  assert.equal(actionsSection.read({ defaultModel: '' }).defaultModel, 'auto');
  assert.equal(actionsSection.read({ defaultModel: 7 }).defaultModel, 'auto');
  assert.equal(actionsSection.read({ defaultModel: 'gpt-x' }).defaultModel, 'gpt-x');
});

test('actions: editing a loaded built-in action does not change the built-ins', () => {
  const before = structuredClone(BUILT_IN_ACTIONS);
  const value = actionsSection.read({});
  value.actions[0].prompt = 'changed';
  actionsSection.read({ actions: [] }).actions[1].name = 'renamed';
  assert.deepEqual(structuredClone(BUILT_IN_ACTIONS), before);
});

test('actions: unknown fields of a saved action are kept', () => {
  const saved = { name: 'Mine', icon: 'M', system: 's', prompt: 'p', color: 'red' };
  assert.equal(actionsSection.read({ actions: [saved] }).actions[0].color, 'red');
});

// ── chat ──────────────────────────────────────────────────────────────────────

const message = (id, extra = {}) => ({ id, role: 'user', content: `text ${id}`, timestamp: 1, ...extra });
const thread = (id, messages = [], extra = {}) => ({ id, model: 'auto', messages, created: 1, updated: 2, ...extra });

// The chat section holds only the chat options since conversation-store (settings version 5).
// Conversations and messages are validated by the conversation store: tests/conversation-format.test.cjs.

test('chat: no chat data, or chat data that is not an object, gives the default option', () => {
  assert.deepEqual(chatSection.read({}), { autoIncludeContext: true });
  assert.deepEqual(chatSection.read({ chatSettings: 'broken' }), { autoIncludeContext: true });
  assert.deepEqual(chatSection.read({ chatSettings: [] }), { autoIncludeContext: true });
});

test('chat: automatic note context falls back on its own; unknown keys are kept and written back', () => {
  assert.equal(chatSection.read({ chatSettings: { autoIncludeContext: 'yes' } }).autoIncludeContext, true);
  const value = chatSection.read({ chatSettings: { autoIncludeContext: false, pinned: ['a'] } });
  assert.deepEqual(value, { autoIncludeContext: false, pinned: ['a'] });
  assert.deepEqual(chatSection.write(value), { chatSettings: value });
});

test('chat: before the move finished (version 4 data) the conversations pass through as unknown keys, unchanged', () => {
  const stored = { threads: [thread('a', [message('1'), message('2', { role: 'robot' })]), 'x'], currentThreadId: 'a', autoIncludeContext: false };
  const value = chatSection.read({ chatSettings: structuredClone(stored) });
  assert.deepEqual(chatSection.write(value), { chatSettings: stored }, 'written back exactly, nothing dropped');
});

// ── chat-session ──────────────────────────────────────────────────────────────

test('chat-session: the default chat model is a non-empty model id, default auto', () => {
  assert.deepEqual(chatSessionSection.read({}), { defaultChatModel: 'auto', defaultAgent: 'chat' });
  assert.equal(chatSessionSection.read({ defaultChatModel: 'gpt-x' }).defaultChatModel, 'gpt-x');
  assert.equal(chatSessionSection.read({ defaultChatModel: '' }).defaultChatModel, 'auto');
  assert.equal(chatSessionSection.read({ defaultChatModel: 7 }).defaultChatModel, 'auto');
  assert.deepEqual(chatSessionSection.write({ defaultChatModel: 'gpt-x', defaultAgent: 'chat' }), { defaultChatModel: 'gpt-x', defaultAgent: 'chat' });
});

test('chat-session: the default agent is a non-empty name, default chat; a fresh install needs no migration (agent-picker 4.2)', () => {
  assert.equal(chatSessionSection.read({}).defaultAgent, 'chat');
  assert.equal(chatSessionSection.read({ defaultAgent: 'researcher' }).defaultAgent, 'researcher');
  for (const bad of ['', 7, null, {}]) assert.equal(chatSessionSection.read({ defaultAgent: bad }).defaultAgent, 'chat', JSON.stringify(bad));
  assert.deepEqual(chatSessionSection.keys, ['defaultChatModel', 'defaultAgent']);
});

test('chat-session: an invalid value moved by the 1 → 2 migration falls back to auto', () => {
  const migrated = migrate({ settingsVersion: 1, chatSettings: { threads: [], defaultChatModel: 42 } }, 1);
  assert.equal(chatSessionSection.read(migrated).defaultChatModel, 'auto');
  assert.equal('defaultChatModel' in chatSection.read(migrated), false, 'the chat data no longer has it');
});

// ── diagnostics ───────────────────────────────────────────────────────────────

const { diagnosticsSection, diagnosticsTabSection } = loadSource('core/diagnostics/settings.ts');
const { SETTINGS_VERSION } = loadSource('core/settings/migrations.ts');

test('diagnostics: defaults are level info and an empty path', () => {
  assert.deepEqual(diagnosticsSection.read({}), { logLevel: 'info', logFilePath: '' });
});

test('diagnostics: each field falls back on its own', () => {
  assert.deepEqual(diagnosticsSection.read({ logLevel: 'verbose', logFilePath: '/var/log/x.log' }), { logLevel: 'info', logFilePath: '/var/log/x.log' });
  assert.deepEqual(diagnosticsSection.read({ logLevel: 'debug', logFilePath: 42 }), { logLevel: 'debug', logFilePath: '' });
  for (const level of ['error', 'warn', 'info', 'debug']) assert.equal(diagnosticsSection.read({ logLevel: level }).logLevel, level);
});

test('diagnostics: writes only its own two keys; adding them needs no new settings version', () => {
  assert.deepEqual(diagnosticsSection.keys, ['logLevel', 'logFilePath']);
  assert.deepEqual(diagnosticsSection.write({ logLevel: 'warn', logFilePath: '' }), { logLevel: 'warn', logFilePath: '' });
  // Version 3 came with chat-transcript's chat data, version 4 with vault-write-toggle, not with these keys.
  assert.equal(SETTINGS_VERSION, 5);
});

test('diagnostics: the tab section comes after the others, at 900', () => {
  const { runtimeTabSection } = loadSource('core/runtime/settings.ts');
  const { chatSessionTabSection } = loadSource('core/chat-session/settings.ts');
  const { actionsTabSection } = loadSource('core/actions/settings.ts');
  assert.deepEqual(diagnosticsTabSection, { id: 'diagnostics-logging', heading: 'Diagnostics', order: 900 });
  assert.deepEqual([runtimeTabSection, chatSessionTabSection, actionsTabSection, diagnosticsTabSection].map((s) => s.order), [100, 200, 300, 900]);
});

// ── vault-tools (vault-read-tools, task 4.1) ─────────────────────────────────

const { vaultToolsSection, vaultToolsTabSection, folderEntries } = loadSource('core/vault-tools/settings.ts');

test('vault-tools: defaults are note changes off, no allowed folders and no writable folders', () => {
  assert.deepEqual(vaultToolsSection.read({}), { vaultWriteToolsEnabled: false, vaultToolsFolders: [], vaultWritableFolders: [] });
});

test('vault-tools: each field falls back on its own; invalid list entries are dropped, the rest kept as typed (trimmed)', () => {
  assert.deepEqual(vaultToolsSection.read({ vaultWriteToolsEnabled: 'yes', vaultToolsFolders: ['Projects', 3, ' Work ', '', '../outside'] }), {
    vaultWriteToolsEnabled: false, vaultToolsFolders: ['Projects', 'Work', '../outside'], vaultWritableFolders: [],
  });
  for (const value of [1, null, 'true']) assert.equal(vaultToolsSection.read({ vaultWriteToolsEnabled: value }).vaultWriteToolsEnabled, false, JSON.stringify(value));
  assert.deepEqual(vaultToolsSection.read({ vaultWriteToolsEnabled: true, vaultToolsFolders: 'Projects' }), { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: [] });
  assert.deepEqual(folderEntries([' a ', '', '  ', 'b/c']), ['a', 'b/c']);
});

test('vault-tools: writes only its own three keys, so unknown keys stay with the store', () => {
  assert.deepEqual(vaultToolsSection.keys, ['vaultWriteToolsEnabled', 'vaultToolsFolders', 'vaultWritableFolders']);
  const value = vaultToolsSection.read({ vaultWriteToolsEnabled: true, vaultToolsEnabled: false, vaultToolsFolders: ['A'], vaultWritableFolders: ['A/pages'], futureKey: 1 });
  assert.deepEqual(vaultToolsSection.write(value), { vaultWriteToolsEnabled: true, vaultToolsFolders: ['A'], vaultWritableFolders: ['A/pages'] });
  assert.equal(SETTINGS_VERSION, 5);
});

test('vault-tools: "Writable folders" falls back to [] on its own, drops non-string entries and empty lines, and keeps invalid folders as typed (writable-folders 2.1)', () => {
  assert.deepEqual(vaultToolsSection.read({ vaultToolsFolders: ['Wiki'], vaultWritableFolders: 'Wiki/pages' }),
    { vaultWriteToolsEnabled: false, vaultToolsFolders: ['Wiki'], vaultWritableFolders: [] }, 'a non-list falls back; "Allowed folders" keeps its value');
  assert.deepEqual(vaultToolsSection.read({ vaultWritableFolders: ['Wiki/pages', 3, null, ' Wiki/meta ', '', '  ', '../outside'] }).vaultWritableFolders,
    ['Wiki/pages', 'Wiki/meta', '../outside']);
  assert.deepEqual(vaultToolsSection.read({ vaultToolsFolders: 7, vaultWritableFolders: ['A'] }).vaultWritableFolders, ['A'], 'each list falls back on its own');
});

test('vault-tools: saved data without "Writable folders" loads with the default and no migration (writable-folders 2.1)', () => {
  assert.equal(SETTINGS_VERSION, 5, 'no SETTINGS_VERSION raise (ADR 0013)');
  assert.deepEqual(vaultToolsSection.read({ vaultWriteToolsEnabled: true, vaultToolsFolders: ['A'] }), { vaultWriteToolsEnabled: true, vaultToolsFolders: ['A'], vaultWritableFolders: [] });
});

test('vault-tools: the tab section sits between Chat (200) and Editor actions (300)', () => {
  assert.deepEqual(vaultToolsTabSection, { id: 'vault-tools', heading: 'Vault tools', order: 250 });
});
