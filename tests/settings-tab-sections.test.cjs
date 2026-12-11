// Settings tab sections: order and hidden sections (src/core/settings/tab-sections.ts, ADR 0014).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { orderTabSections } = loadSource('core/settings/tab-sections.ts');
const { runtimeTabSection } = loadSource('core/runtime/settings.ts');
const { chatSessionTabSection } = loadSource('core/chat-session/settings.ts');
const { actionsTabSection } = loadSource('core/actions/settings.ts');
const { vaultToolsTabSection } = loadSource('core/vault-tools/settings.ts');
const { customAgentsTabSection } = loadSource('core/custom-agents/settings.ts');
const { customAgentsSkillsTabSection } = loadSource('core/skills/settings.ts');
const { kineticFolderTabSection } = loadSource('core/kinetic-folder/settings.ts');
const { conversationRetentionTabSection } = loadSource('core/conversation-history/retention.ts');

const section = (id, order) => ({ info: { id, heading: id, order } });
const ids = (sections) => sections.map((s) => s.info.id);
const always = () => true;

test('sections are sorted by order, then by id', () => {
  const sorted = orderTabSections([section('c', 300), section('b', 100), section('z', 200), section('a', 200)], always);
  assert.deepEqual(ids(sorted), ['b', 'a', 'z', 'c']);
});

test('a section that does not apply is left out', () => {
  const hidden = section('hidden', 150);
  const sorted = orderTabSections([section('a', 100), hidden, section('b', 200)], (s) => s !== hidden);
  assert.deepEqual(ids(sorted), ['a', 'b']);
});

test('the input list is not changed, and an empty list stays empty', () => {
  const list = [section('b', 2), section('a', 1)];
  orderTabSections(list, always);
  assert.deepEqual(ids(list), ['b', 'a']);
  assert.deepEqual(orderTabSections([], always), []);
});

test('the plugin\'s sections: Copilot CLI, Chat, Conversations, Kinetic folder, Agents, Skills, Vault tools, Editor actions', () => {
  const sorted = orderTabSections([actionsTabSection, customAgentsSkillsTabSection, customAgentsTabSection, vaultToolsTabSection, kineticFolderTabSection, conversationRetentionTabSection, chatSessionTabSection, runtimeTabSection].map((info) => ({ info })), always);
  assert.deepEqual(sorted.map((s) => [s.info.heading, s.info.order]), [['Copilot CLI', 100], ['Chat', 200], ['Conversations', 225], ['Kinetic folder', 240], ['Agents', 245], ['Skills', 247], ['Vault tools', 250], ['Editor actions', 300]]);
  assert.deepEqual(ids(sorted), ['runtime-connection', 'chat-session', 'conversation-history', 'plugin-settings', 'custom-agents', 'custom-agents-skills', 'vault-tools', 'editor-actions']);
});
