// Which tools the plugin knows (block-unknown-cli-tools, ADR 0041; design.md
// Decisions 2–4 and Log points).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { isKnownTool, KnownTools } = loadSource('core/permissions/known-tools.ts');

const STATICS = new Set(['web_fetch', 'task', 'sql', 'vault_read_note']);
const MCP = { name: 'itprobe-echo_text', mcpServer: 'itprobe' };
const BUILTIN = { name: 'lexical_code_search' };

// ── isKnownTool ────────────────────────────────────────────────────────────

test('a static name is known with or without a list', () => {
  assert.equal(isKnownTool('web_fetch', STATICS, null), true);
  assert.equal(isKnownTool('vault_read_note', STATICS, []), true);
});

test('an entry with an MCP server is known by its name; one without is not', () => {
  assert.equal(isKnownTool('itprobe-echo_text', STATICS, [BUILTIN, MCP]), true);
  assert.equal(isKnownTool('lexical_code_search', STATICS, [BUILTIN, MCP]), false);
});

test('a namespaced-style name is not matched, and null knows only the statics', () => {
  assert.equal(isKnownTool('itprobe/echo_text', STATICS, [MCP]), false);
  assert.equal(isKnownTool('itprobe-echo_text', STATICS, null), false);
});

// ── KnownTools ─────────────────────────────────────────────────────────────

/** A KnownTools whose reader returns `lists` in turn (the last one again), counting the reads. */
function setup(...lists) {
  const { logger, entries } = recordingLogger('debug');
  let reads = 0;
  const read = async () => {
    const list = lists[Math.min(reads, lists.length - 1)];
    reads += 1;
    if (list instanceof Error) throw list;
    return list;
  };
  const known = new KnownTools({ statics: STATICS, read, log: logger.forSource('tool-permissions') });
  return { known, entries, reads: () => reads };
}
const lines = (entries) => entries.map((e) => `${e.level} ${e.source} ${e.text}`);

test('a static name never reads the list', async () => {
  const { known, reads, entries } = setup([MCP]);
  assert.equal(await known.check('web_fetch'), 'known');
  assert.equal(await known.check('vault_read_note'), 'known');
  assert.equal(reads(), 0);
  assert.deepEqual(entries, []);
});

test('the list is read on the first other name and cached', async () => {
  const { known, reads, entries } = setup([MCP]);
  assert.equal(await known.check('itprobe-echo_text'), 'known');
  assert.equal(await known.check('itprobe-echo_text'), 'known');
  assert.equal(reads(), 1);
  assert.deepEqual(entries, []);
});

test('a miss reads once more, so a late MCP tool is found', async () => {
  const late = { name: 'time-now', mcpServer: 'time' };
  const { known, reads } = setup([MCP], [MCP, late]);
  assert.equal(await known.check('itprobe-echo_text'), 'known');
  assert.equal(await known.check('time-now'), 'known');
  assert.equal(reads(), 2);
  assert.equal(await known.check('time-now'), 'known');
  assert.equal(reads(), 2, 'the new list is cached');
});

test('an unknown name costs one read per check', async () => {
  const { known, reads } = setup([MCP, BUILTIN]);
  assert.equal(await known.check('lexical_code_search'), 'unknown');
  assert.equal(reads(), 1);
  assert.equal(await known.check('lexical_code_search'), 'unknown');
  assert.equal(reads(), 2);
});

test('an unreadable list (null or a throw) is not cached and denies MCP names only', async () => {
  for (const unreadable of [null, new Error('rpc broken')]) {
    const { known, reads } = setup(unreadable, [MCP]);
    assert.equal(await known.check('itprobe-echo_text'), 'unknown');
    assert.equal(await known.check('web_fetch'), 'known');
    assert.equal(await known.check('vault_read_note'), 'known');
    assert.equal(reads(), 1);
    assert.equal(await known.check('itprobe-echo_text'), 'known', 'the next name reads again');
  }
});

test('a failed re-read keeps the cached list', async () => {
  const { known } = setup([MCP], null);
  assert.equal(await known.check('itprobe-echo_text'), 'known');
  assert.equal(await known.check('other'), 'unknown');
  assert.equal(await known.check('itprobe-echo_text'), 'known');
});

test('log: an unknown name is warned once per session, later at debug; names only', async () => {
  const { known, entries } = setup([BUILTIN]);
  await known.check('lexical_code_search');
  await known.check('lexical_code_search');
  await known.check('another_tool');
  assert.deepEqual(lines(entries), [
    'warn tool-permissions Denied a tool the plugin does not know: lexical_code_search',
    'debug tool-permissions Denied a tool the plugin does not know again: lexical_code_search',
    'warn tool-permissions Denied a tool the plugin does not know: another_tool',
  ]);
});
