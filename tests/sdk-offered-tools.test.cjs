// The SDK side of the known-tool check (block-unknown-cli-tools, design.md Q1
// and Log points): the session's tool list read through a fake rpc.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { SessionToolMetadata } = loadSource('adapters/sdk/offered-tools.ts');

const METADATA = [
  { name: 'web_fetch', description: 'secret description', input_schema: {} },
  { name: 'lexical_code_search', description: 'searches' },
  { name: 'itprobe-echo_text', namespacedName: 'itprobe/echo_text', mcpServerName: 'itprobe', mcpToolName: 'echo_text', description: 'echoes' },
];

/** A holder whose fake session answers `getCurrentMetadata()` with `answer` (a value, or an Error to reject with). */
function setup(answer, { attach = true } = {}) {
  const { logger, entries } = recordingLogger('debug');
  const holder = new SessionToolMetadata(logger.forSource('tool-permissions'));
  const state = { answer };
  if (attach) {
    holder.attach({ rpc: { tools: { getCurrentMetadata: async () => {
      if (state.answer instanceof Error) throw state.answer;
      return state.answer;
    } } } });
  }
  return { holder, entries, state };
}
const lines = (entries) => entries.map((e) => `${e.level} ${e.source} ${e.text}`);

test('before attach the list is unreadable', async () => {
  const { holder, entries } = setup({ tools: METADATA }, { attach: false });
  assert.equal(await holder.read(), null);
  assert.deepEqual(entries, []);
});

test('entries map to name and MCP server; the read is logged with counts only', async () => {
  const { holder, entries } = setup({ tools: METADATA });
  assert.deepEqual(await holder.read(), [
    { name: 'web_fetch' },
    { name: 'lexical_code_search' },
    { name: 'itprobe-echo_text', mcpServer: 'itprobe' },
  ]);
  assert.deepEqual(lines(entries), ['debug tool-permissions Offered tools read: 3 tools, 1 MCP tools']);
});

test('an empty list is a list, not a failure', async () => {
  const { holder, entries } = setup({ tools: [] });
  assert.deepEqual(await holder.read(), []);
  assert.deepEqual(lines(entries), ['debug tool-permissions Offered tools read: 0 tools, 0 MCP tools']);
});

test('a throwing read gives null; the first failure warns with the error, later ones are debug', async () => {
  const { holder, entries } = setup(new Error('rpc broken'));
  assert.equal(await holder.read(), null);
  assert.equal(await holder.read(), null);
  assert.deepEqual(entries.map((e) => `${e.level} ${e.source}`), ['warn tool-permissions', 'debug tool-permissions']);
  for (const entry of entries) {
    assert.match(entry.text, /^The offered tools could not be read\b/);
    assert.match(entry.text, /rpc broken/);
  }
});

test('a null list gives null and the same warning', async () => {
  const { holder, entries, state } = setup({ tools: null });
  assert.equal(await holder.read(), null);
  assert.deepEqual(lines(entries), ['warn tool-permissions The offered tools could not be read']);
  state.answer = { tools: METADATA };
  assert.equal((await holder.read()).length, 3, 'a later read can succeed');
});
