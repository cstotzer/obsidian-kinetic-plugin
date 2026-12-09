// The tool map of agent notes (vault-agents 2.3; design.md Q6, pick 3; ADR 0043).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { mapAgentTools, COPILOT_TOOL_ALIASES, VAULT_TOOL_NAMES } = loadSource('core/vault-tools/agent-tool-map.ts');
const { CHAT_BUILTIN_TOOL_NAMES, chatStaticToolNames } = loadSource('adapters/sdk/permissions.ts');

const builtins = new Set(CHAT_BUILTIN_TOOL_NAMES);
const map = (...names) => mapAgentTools(names, builtins);

test('every alias of pick 3 maps to its tools', () => {
  assert.deepEqual(map('read').tools, ['vault_read_note', 'vault_list_folder']);
  assert.deepEqual(map('view').tools, ['vault_read_note', 'vault_list_folder']);
  assert.deepEqual(map('search').tools, ['vault_search_notes']);
  assert.deepEqual(map('edit').tools, ['vault_create_note', 'vault_edit_note']);
  assert.deepEqual(map('web').tools, ['web_fetch']);
  assert.deepEqual(map('fetch').tools, ['web_fetch']);
  assert.deepEqual(Object.keys(COPILOT_TOOL_ALIASES).sort(), ['edit', 'fetch', 'read', 'search', 'view', 'web']);
});

test('vault tool names and the filter\'s built-ins are kept as they are', () => {
  assert.deepEqual(map('vault_search_notes', 'vault_edit_note').tools, ['vault_search_notes', 'vault_edit_note']);
  assert.deepEqual(map('web_fetch', 'task', 'sql').tools, ['web_fetch', 'task', 'sql']);
  assert.deepEqual(map('read_agent', 'list_agents', 'write_agent').tools, ['read_agent', 'list_agents', 'write_agent']);
});

test('names that map to nothing are dropped and reported as typed, in order', () => {
  const result = map('read', 'execute', 'shell', 'bash', 'github/*', 'server/tool', 'agent', 'todo', 'vault_unknown', 'Read', 'constructor', '__proto__');
  assert.deepEqual(result.tools, ['vault_read_note', 'vault_list_folder']);
  assert.deepEqual(result.dropped, ['execute', 'shell', 'bash', 'github/*', 'server/tool', 'agent', 'todo', 'vault_unknown', 'Read', 'constructor', '__proto__']);
});

test('the spec example: read, edit, web_fetch, execute, github/*', () => {
  const result = map('read', 'edit', 'web_fetch', 'execute', 'github/*');
  assert.deepEqual(result.tools, ['vault_read_note', 'vault_list_folder', 'vault_create_note', 'vault_edit_note', 'web_fetch']);
  assert.deepEqual(result.dropped, ['execute', 'github/*']);
});

test('duplicates collapse and the order of first appearance is kept', () => {
  const result = map('search', 'read', 'vault_read_note', 'view', 'web', 'fetch', 'execute', 'execute', 'search');
  assert.deepEqual(result.tools, ['vault_search_notes', 'vault_read_note', 'vault_list_folder', 'web_fetch']);
  assert.deepEqual(result.dropped, ['execute']);
});

test('an empty list maps to nothing, and a list of only dropped names has no tools', () => {
  assert.deepEqual(map(), { tools: [], dropped: [] });
  assert.deepEqual(map('execute', 'shell'), { tools: [], dropped: ['execute', 'shell'] });
});

test('a built-in the filter does not offer is not kept, nor is web_fetch when the filter lacks it', () => {
  const result = mapAgentTools(['lexical_code_search', 'web', 'task'], new Set(['task']));
  assert.deepEqual(result.tools, ['task']);
  assert.deepEqual(result.dropped, ['lexical_code_search', 'web']);
});

test('the ADR 0041 guard: every mapped name is one the chat knows without its tool list', () => {
  const known = chatStaticToolNames(VAULT_TOOL_NAMES);
  const everything = [...Object.keys(COPILOT_TOOL_ALIASES), ...VAULT_TOOL_NAMES, ...CHAT_BUILTIN_TOOL_NAMES];
  for (const tool of mapAgentTools(everything, builtins).tools) assert.ok(known.has(tool), tool);
});
