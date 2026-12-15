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
  assert.deepEqual(map('search').tools, ['vault_search_notes', 'vault_related_notes']);
  assert.deepEqual(map('edit').tools, ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note']);
  assert.deepEqual(map('web').tools, ['web_fetch']);
  assert.deepEqual(map('fetch').tools, ['web_fetch']);
  assert.deepEqual(Object.keys(COPILOT_TOOL_ALIASES).sort(), ['agent', 'custom-agent', 'edit', 'fetch', 'read', 'search', 'todo', 'view', 'web']);
});

test('vault tool names and the filter\'s built-ins are kept as they are', () => {
  assert.deepEqual(map('vault_search_notes', 'vault_edit_note').tools, ['vault_search_notes', 'vault_edit_note']);
  assert.deepEqual(map('web_fetch', 'task', 'sql').tools, ['web_fetch', 'task', 'sql']);
  assert.deepEqual(map('read_agent', 'list_agents', 'write_agent').tools, ['read_agent', 'list_agents', 'write_agent']);
});

test('names that map to nothing are dropped and reported as typed, in order', () => {
  const result = map('read', 'execute', 'shell', 'bash', 'github/*', 'server/tool', 'vault_unknown', 'Read', 'constructor', '__proto__');
  assert.deepEqual(result.tools, ['vault_read_note', 'vault_list_folder']);
  assert.deepEqual(result.dropped, ['execute', 'shell', 'bash', 'github/*', 'server/tool', 'vault_unknown', 'Read', 'constructor', '__proto__']);
});

test('the spec example: read, edit, web_fetch, execute, github/*', () => {
  const result = map('read', 'edit', 'web_fetch', 'execute', 'github/*');
  assert.deepEqual(result.tools, ['vault_read_note', 'vault_list_folder', 'vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note', 'web_fetch']);
  assert.deepEqual(result.dropped, ['execute', 'github/*']);
});

test('duplicates collapse and the order of first appearance is kept', () => {
  const result = map('search', 'read', 'vault_read_note', 'view', 'web', 'fetch', 'execute', 'execute', 'search');
  assert.deepEqual(result.tools, ['vault_search_notes', 'vault_related_notes', 'vault_read_note', 'vault_list_folder', 'web_fetch']);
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

test('agent, custom-agent and todo (agent-scopes 4.1): the sub-agent tools and the CLI\'s todo tool sql', () => {
  const subagents = ['task', 'list_agents', 'read_agent', 'write_agent'];
  const result = map('read', 'agent');
  assert.deepEqual(result.tools, ['vault_read_note', 'vault_list_folder', ...subagents]);
  assert.deepEqual(result.dropped, []);
  assert.deepEqual(map('custom-agent'), { tools: subagents, dropped: [] });
  assert.deepEqual(map('todo'), { tools: ['sql'], dropped: [] });
});

test('todo with a filter that does not offer sql is dropped; MCP names are still dropped', () => {
  assert.deepEqual(mapAgentTools(['todo'], new Set(['web_fetch'])), { tools: [], dropped: ['todo'] });
  assert.deepEqual(map('github/get_issue', 'github/*'), { tools: [], dropped: ['github/get_issue', 'github/*'] });
});

test('`search` maps to the search and related-notes tools, and the related tool is kept by name (semantic-related-tools 3.2)', () => {
  assert.deepEqual(map('search'), { tools: ['vault_search_notes', 'vault_related_notes'], dropped: [] });
  assert.deepEqual(map('vault_related_notes'), { tools: ['vault_related_notes'], dropped: [] });
});

test('`skill` in an agent\'s tools is kept, nothing dropped (skill-tool)', () => {
  const result = map('read', 'skill');
  assert.deepEqual(result.tools, ['vault_read_note', 'vault_list_folder', 'skill']);
  assert.deepEqual(result.dropped, []);
});

test('vault_append_note is kept by name and known to the chat (vault-append-note 3.1)', () => {
  assert.deepEqual(map('vault_append_note'), { tools: ['vault_append_note'], dropped: [] });
  assert.ok(chatStaticToolNames(VAULT_TOOL_NAMES).has('vault_append_note'));
  assert.deepEqual(map('vault_move_note'), { tools: ['vault_move_note'], dropped: [] });
  assert.ok(chatStaticToolNames(VAULT_TOOL_NAMES).has('vault_move_note'));
});
