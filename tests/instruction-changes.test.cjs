// The markers of instruction notes changed since a session started (instruction-notes 4.2;
// src/core/chat-session/instruction-changes.ts; design.md Q5), on a fake watcher.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { InstructionChanges, isInstructionPath } = loadSource('core/chat-session/instruction-changes.ts');

const used = (path) => ({ path, size: 10, status: 'used' });

function setup({ kinetic = 'Kinetic' } = {}) {
  const watch = {
    subscriptions: [],
    watch(filter, listener) {
      const subscription = { filter, listener, stopped: false };
      watch.subscriptions.push(subscription);
      return () => { subscription.stopped = true; };
    },
    /** What the watcher would deliver: the changes the filter accepts, as one batch. */
    deliver(changes) {
      for (const s of watch.subscriptions) {
        if (s.stopped) continue;
        const accepted = changes.filter((c) => s.filter(c.path) || (c.oldPath !== undefined && s.filter(c.oldPath)));
        if (accepted.length > 0) s.listener(accepted);
      }
    },
  };
  const { logger, entries } = recordingLogger();
  const state = { kinetic };
  const changes = new InstructionChanges({ watch, kineticFolder: () => state.kinetic, log: logger.forSource('chat-session') });
  const markers = (id = 't') => Object.fromEntries(changes.changesOf(id));
  return { changes, watch, entries, markers, state };
}
const AGENTS = 'AGENTS.md';
const RULES = 'Kinetic/instructions/House rules.md';

test('isInstructionPath: root AGENTS in any case, Markdown notes in the instructions folder and below, nothing else', () => {
  for (const path of ['AGENTS.md', 'agents.md', 'Agents.MD', 'Kinetic/instructions/A.md', 'Kinetic/instructions/a/b.md']) assert.equal(isInstructionPath(path, 'Kinetic'), true, path);
  for (const path of ['Projects/AGENTS.md', 'Kinetic/agents/A.md', 'Kinetic/A.md', 'Kinetic/instructions/pic.png', 'Kinetic/instructions', 'Other/instructions/A.md', 'Kinetic/instructionsX/A.md']) assert.equal(isInstructionPath(path, 'Kinetic'), false, path);
  assert.equal(isInstructionPath('Config/Agent/instructions/R.md', 'Config/Agent'), true);
  assert.equal(isInstructionPath('Kinetic/instructions/R.md', 'Config/Agent'), false);
});

test('the watcher subscription filters by instruction path and reads the folder live', () => {
  const { watch, state } = setup();
  assert.equal(watch.subscriptions.length, 1);
  const { filter } = watch.subscriptions[0];
  assert.equal(filter(RULES), true);
  assert.equal(filter('Projects/Plan.md'), false);
  state.kinetic = 'Config/Agent';
  assert.equal(filter(RULES), false);
  assert.equal(filter('Config/Agent/instructions/R.md'), true);
});

test('a modify of a got note is changed; a create is added; a delete of a got note is removed', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [used(AGENTS), used(RULES)]);
  watch.deliver([{ event: 'modify', path: RULES }]);
  assert.deepEqual(markers(), { [RULES]: 'changed' });
  watch.deliver([{ event: 'create', path: 'Kinetic/instructions/New.md' }]);
  assert.deepEqual(markers(), { [RULES]: 'changed', 'Kinetic/instructions/New.md': 'added' });
  watch.deliver([{ event: 'delete', path: AGENTS }]);
  assert.equal(markers()[AGENTS], 'removed');
});

test('a delete of an added note drops it; a modify of an added note stays added; a modify of a note the session did not get is no marker', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [used(AGENTS)]);
  watch.deliver([{ event: 'create', path: 'Kinetic/instructions/New.md' }]);
  watch.deliver([{ event: 'modify', path: 'Kinetic/instructions/New.md' }]);
  assert.deepEqual(markers(), { 'Kinetic/instructions/New.md': 'added' });
  watch.deliver([{ event: 'delete', path: 'Kinetic/instructions/New.md' }]);
  assert.deepEqual(markers(), {});
  watch.deliver([{ event: 'modify', path: 'Kinetic/instructions/Never seen.md' }]);
  assert.deepEqual(markers(), {});
});

test('a note deleted and created again (a save that replaces the file) ends as changed', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [used(RULES)]);
  watch.deliver([{ event: 'delete', path: RULES }, { event: 'create', path: RULES }]);
  assert.deepEqual(markers(), { [RULES]: 'changed' });
});

test('a rename marks the old name removed and the new one added', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [used(RULES)]);
  watch.deliver([{ event: 'rename', path: 'Kinetic/instructions/Renamed.md', oldPath: RULES }]);
  assert.deepEqual(markers(), { [RULES]: 'removed', 'Kinetic/instructions/Renamed.md': 'added' });
});

test('a rename into or out of the instruction notes marks only the side that counts', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [used(RULES)]);
  watch.deliver([{ event: 'rename', path: 'Projects/Moved.md', oldPath: RULES }]);
  assert.deepEqual(markers(), { [RULES]: 'removed' });
  watch.deliver([{ event: 'rename', path: 'Kinetic/instructions/Back.md', oldPath: 'Projects/Other.md' }]);
  assert.deepEqual(markers(), { [RULES]: 'removed', 'Kinetic/instructions/Back.md': 'added' });
});

test('a path outside the instruction notes changes nothing, also if a batch carries it', () => {
  const { changes, watch, markers, entries } = setup();
  changes.begin('t', [used(AGENTS)]);
  watch.deliver([{ event: 'modify', path: 'Projects/Plan.md' }]);
  assert.deepEqual(markers(), {});
  const listener = watch.subscriptions[0].listener;
  listener([{ event: 'modify', path: 'Projects/Plan.md' }]);
  assert.deepEqual(markers(), {});
  assert.deepEqual(entries, []);
});

test('every note the session found is got, also an empty one: editing it is a change (instruction-notes verify 6.4)', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [{ path: 'Kinetic/instructions/Draft.md', size: 0, status: 'empty' }, { path: AGENTS, size: 0, status: 'unreadable' }, { path: RULES, size: 30000, status: 'left-out' }]);
  watch.deliver([{ event: 'modify', path: 'Kinetic/instructions/Draft.md' }, { event: 'modify', path: AGENTS }, { event: 'modify', path: RULES }]);
  assert.deepEqual(markers(), { 'Kinetic/instructions/Draft.md': 'changed', [AGENTS]: 'changed', [RULES]: 'changed' });
});

test('every open session has its own record; a new session starts clean; a closed one is gone', () => {
  const { changes, watch, markers } = setup();
  changes.begin('a', [used(RULES)]);
  changes.begin('b', [used(AGENTS)]);
  watch.deliver([{ event: 'modify', path: RULES }, { event: 'modify', path: AGENTS }]);
  assert.deepEqual(markers('a'), { [RULES]: 'changed' });
  assert.deepEqual(markers('b'), { [AGENTS]: 'changed' });
  changes.begin('a', [used(RULES)]);
  assert.deepEqual(markers('a'), {}, 'a new session starts clean');
  changes.end('b');
  assert.deepEqual(markers('b'), {});
  watch.deliver([{ event: 'modify', path: AGENTS }]);
  assert.deepEqual(markers('b'), {}, 'a closed session records nothing');
});

test('one chat-session debug line per applied change with event and path, and none for a change no session cares about', () => {
  const { changes, watch, entries } = setup();
  watch.deliver([{ event: 'modify', path: RULES }]);
  assert.deepEqual(entries, [], 'no open session: nothing to apply');
  changes.begin('a', [used(RULES)]);
  changes.begin('b', [used(RULES)]);
  watch.deliver([{ event: 'modify', path: RULES }, { event: 'create', path: 'Kinetic/instructions/New.md' }]);
  assert.deepEqual(entries.map((e) => [e.level, e.source, e.text]), [
    ['debug', 'chat-session', `Instruction note changed since session start {"event":"modify","path":"${RULES}"}`],
    ['debug', 'chat-session', 'Instruction note changed since session start {"event":"create","path":"Kinetic/instructions/New.md"}'],
  ]);
});

test('listeners hear the threads whose markers changed, once per batch; stopping ends it', () => {
  const { changes, watch } = setup();
  changes.begin('a', [used(RULES)]);
  changes.begin('b', [used(AGENTS)]);
  const heard = [];
  const stop = changes.onChange((id) => heard.push(id));
  watch.deliver([{ event: 'modify', path: RULES }, { event: 'create', path: 'Kinetic/instructions/X.md' }]);
  assert.deepEqual(heard.sort(), ['a', 'b']);
  heard.length = 0;
  watch.deliver([{ event: 'modify', path: 'Kinetic/instructions/Unknown.md' }]);
  assert.deepEqual(heard, []);
  stop();
  watch.deliver([{ event: 'modify', path: RULES }]);
  assert.deepEqual(heard, []);
});

test('dispose stops watching and forgets the records', () => {
  const { changes, watch, markers } = setup();
  changes.begin('a', [used(RULES)]);
  changes.dispose();
  assert.equal(watch.subscriptions[0].stopped, true);
  assert.deepEqual(markers('a'), {});
});

test('onBatch: called once per delivered batch, also without an open session; a stopped listener is not called', () => {
  const { changes, watch } = setup();
  let batches = 0;
  const stop = changes.onBatch(() => batches++);
  watch.deliver([{ event: 'modify', path: RULES }, { event: 'modify', path: AGENTS }]);
  assert.equal(batches, 1);
  watch.deliver([{ event: 'modify', path: 'Projects/Plan.md' }]);
  assert.equal(batches, 1);
  stop();
  watch.deliver([{ event: 'modify', path: RULES }]);
  assert.equal(batches, 1);
});

// ── instruction-applies-to 3.3: the record holds the session's set ──
const WIKI_RULES = 'Kinetic/instructions/Wiki rules.md';

test('a note outside the session\'s set gets no marker when edited, also when its property changes; an added note is added whatever its property', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [used(AGENTS), used(RULES)]);
  watch.deliver([{ event: 'modify', path: WIKI_RULES }]);
  assert.deepEqual(markers(), {});
  watch.deliver([{ event: 'create', path: 'Kinetic/instructions/New.md' }]);
  assert.deepEqual(markers(), { 'Kinetic/instructions/New.md': 'added' });
});

test('an edit of a note in the set, its property included, is changed; a delete is removed', () => {
  const { changes, watch, markers } = setup();
  changes.begin('t', [used(AGENTS), used(WIKI_RULES)]);
  watch.deliver([{ event: 'modify', path: WIKI_RULES }]);
  assert.deepEqual(markers(), { [WIKI_RULES]: 'changed' });
  watch.deliver([{ event: 'delete', path: WIKI_RULES }]);
  assert.deepEqual(markers(), { [WIKI_RULES]: 'removed' });
});
