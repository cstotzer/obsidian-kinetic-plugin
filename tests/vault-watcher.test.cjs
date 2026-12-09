// The Obsidian vault watcher (instruction-notes 4.1; src/adapters/obsidian/vault-watcher.ts;
// design.md Q5): debounced batches per subscriber, Markdown only, per-subscriber filters.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const { ObsidianVaultWatcher, VAULT_WATCH_DEBOUNCE_MS } = loadSource('adapters/obsidian/vault-watcher.ts', { obsidian: {} });

const file = (path) => ({ path, extension: path.split('.').pop() });
const folder = (path) => ({ path, children: [] });

function setup() {
  const handlers = new Map();
  const app = { vault: { on: (name, callback) => { handlers.set(name, callback); return { name }; } } };
  const timers = fakeTimers();
  const watcher = new ObsidianVaultWatcher(app, { timers });
  const plugin = { refs: [], unloads: [], registerEvent(ref) { this.refs.push(ref); }, register(fn) { this.unloads.push(fn); } };
  watcher.register(plugin);
  const fire = (name, f, oldPath) => handlers.get(name)(f, oldPath);
  return { watcher, timers, plugin, fire, handlers };
}
const isInstruction = (path) => path === 'AGENTS.md' || path.startsWith('Kinetic/instructions/');

test('register: listens to create, modify, delete and rename once, through the plugin, and unloads with it', () => {
  const { plugin, handlers, timers, watcher } = setup();
  assert.deepEqual([...handlers.keys()].sort(), ['create', 'delete', 'modify', 'rename']);
  assert.equal(plugin.refs.length, 4);
  assert.equal(plugin.unloads.length, 1);
  const batches = [];
  watcher.watch(() => true, (b) => batches.push(b));
  handlers.get('modify')(file('A.md'));
  assert.equal(timers.pendingCount, 1);
  plugin.unloads[0]();
  assert.equal(timers.pendingCount, 0, 'unload clears the pending delivery');
  handlers.get('modify')(file('B.md'));
  timers.advance(1000);
  assert.deepEqual(batches, []);
});

test('a burst of modifies gives one batch after 300 ms of quiet', () => {
  const { watcher, timers, fire } = setup();
  assert.equal(VAULT_WATCH_DEBOUNCE_MS, 300);
  const batches = [];
  watcher.watch(isInstruction, (b) => batches.push(b));
  fire('modify', file('AGENTS.md'));
  timers.advance(200);
  fire('modify', file('Kinetic/instructions/A.md'));
  timers.advance(200);
  assert.deepEqual(batches, [], 'the second change restarted the wait');
  fire('modify', file('AGENTS.md'));
  timers.advance(300);
  assert.deepEqual(batches, [[
    { event: 'modify', path: 'AGENTS.md' },
    { event: 'modify', path: 'Kinetic/instructions/A.md' },
    { event: 'modify', path: 'AGENTS.md' },
  ]]);
  fire('modify', file('AGENTS.md'));
  timers.advance(300);
  assert.equal(batches.length, 2);
});

test('a path the filter does not accept gives no batch and starts no timer', () => {
  const { watcher, timers, fire } = setup();
  const batches = [];
  watcher.watch(isInstruction, (b) => batches.push(b));
  fire('modify', file('Projects/Plan.md'));
  assert.equal(timers.pendingCount, 0);
  timers.advance(1000);
  assert.deepEqual(batches, []);
});

test('only Markdown notes: a folder, a canvas and an image are ignored', () => {
  const { watcher, timers, fire } = setup();
  const batches = [];
  watcher.watch(() => true, (b) => batches.push(b));
  fire('create', folder('Kinetic'));
  fire('modify', file('Kinetic/instructions/board.canvas'));
  fire('modify', file('Kinetic/instructions/pic.png'));
  fire('create', file('UPPER.MD'));
  timers.advance(300);
  assert.deepEqual(batches, [[{ event: 'create', path: 'UPPER.MD' }]]);
});

test('a rename passes when its old or its new path passes, with both paths', () => {
  const { watcher, timers, fire } = setup();
  const batches = [];
  watcher.watch(isInstruction, (b) => batches.push(b));
  fire('rename', file('Kinetic/instructions/New.md'), 'Elsewhere/Old.md');
  fire('rename', file('Elsewhere/Gone.md'), 'Kinetic/instructions/Was.md');
  fire('rename', file('Elsewhere/B.md'), 'Elsewhere/A.md');
  timers.advance(300);
  assert.deepEqual(batches, [[
    { event: 'rename', path: 'Kinetic/instructions/New.md', oldPath: 'Elsewhere/Old.md' },
    { event: 'rename', path: 'Elsewhere/Gone.md', oldPath: 'Kinetic/instructions/Was.md' },
  ]]);
});

test('unsubscribe stops delivery, also of a pending batch', () => {
  const { watcher, timers, fire } = setup();
  const batches = [];
  const stop = watcher.watch(() => true, (b) => batches.push(b));
  fire('create', file('A.md'));
  stop();
  assert.equal(timers.pendingCount, 0);
  timers.advance(1000);
  assert.deepEqual(batches, []);
  fire('create', file('B.md'));
  timers.advance(1000);
  assert.deepEqual(batches, []);
  stop();
});

test('two subscribers each get only theirs, on their own timers', () => {
  const { watcher, timers, fire } = setup();
  const instructions = [];
  const agents = [];
  watcher.watch(isInstruction, (b) => instructions.push(b));
  watcher.watch((path) => path.startsWith('Kinetic/agents/'), (b) => agents.push(b));
  fire('modify', file('AGENTS.md'));
  fire('modify', file('Kinetic/agents/Writer.md'));
  fire('create', file('Kinetic/agents/Editor.md'));
  timers.advance(300);
  assert.deepEqual(instructions, [[{ event: 'modify', path: 'AGENTS.md' }]]);
  assert.deepEqual(agents, [[{ event: 'modify', path: 'Kinetic/agents/Writer.md' }, { event: 'create', path: 'Kinetic/agents/Editor.md' }]]);
});

test('the filter is called per change, so a live setting applies without a new subscription', () => {
  const { watcher, timers, fire } = setup();
  let folderName = 'Kinetic';
  const batches = [];
  watcher.watch((path) => path.startsWith(`${folderName}/instructions/`), (b) => batches.push(b));
  fire('modify', file('Config/instructions/A.md'));
  timers.advance(300);
  assert.equal(batches.length, 0);
  folderName = 'Config';
  fire('modify', file('Config/instructions/A.md'));
  timers.advance(300);
  assert.equal(batches.length, 1);
});

test('a listener that unsubscribes while a batch is delivered is not called again', () => {
  const { watcher, timers, fire } = setup();
  let calls = 0;
  const stop = watcher.watch(() => true, () => { calls++; stop(); });
  fire('modify', file('A.md'));
  timers.advance(300);
  fire('modify', file('A.md'));
  timers.advance(300);
  assert.equal(calls, 1);
});
