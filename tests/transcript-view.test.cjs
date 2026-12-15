// The chat transcript's UI (chat-transcript, design.md Decision 5) on a fake
// DOM: the keyed view, live Markdown, the block renderers, the status line and
// the todo list, against the scenarios of the chat-session delta spec.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { FakeElement, setIcon, createEl, createSpan } = require('./helpers/fake-dom.cjs');
const { fakeNotes } = require('./helpers/fake-notes.cjs');

globalThis.createEl = createEl;
globalThis.createSpan = createSpan;
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { TranscriptView } = loadSource('ui/chat/transcript-view.ts');
const { MarkdownStream, OPEN_BLOCK_MS } = loadSource('ui/chat/markdown-stream.ts');
const { previewOutput, looksLikeDiff } = loadSource('ui/chat/renderers/blocks.ts');
const { thoughtLabel } = loadSource('ui/chat/renderers/simple.ts');
const { StatusLine } = loadSource('ui/chat/status-line.ts');
const { TodoList } = loadSource('ui/chat/todo-list.ts');
const R = loadSource('core/chat/transcript/reducer.ts');

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

function context(overrides = {}) {
  const { logger, entries } = recordingLogger();
  const renders = [];
  const timers = fakeTimers();
  let now = 0;
  const ctx = {
    renderMarkdown: async (md, el) => { renders.push(md); el.setText(md); },
    setIcon,
    log: logger.forSource('chat-session'),
    timers,
    now: () => now,
    verbose: false,
    ...overrides,
  };
  return { ctx, entries, renders, timers, setNow: (n) => { now = n; } };
}

const tool = (id, extra = {}) => ({ kind: 'tool', id, name: 'view', status: 'succeeded', summary: 'Viewing file', startedAt: 1000, endedAt: 1400, ...extra });
const text = (id, markdown, streaming = false) => ({ kind: 'text', id, markdown, streaming, at: 0 });
const rows = (container) => container.findAll('kinetic-transcript-row');

// ── TranscriptView ────────────────────────────────────────────────────────────

test('view: items show in order, one element per id; an update touches only the changed item', () => {
  const { ctx, renders } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const a = text('a', 'First');
  const t = tool('t', { status: 'running', endedAt: undefined });
  view.render([a, t]);
  assert.equal(container.children.length, 2);
  const before = container.children[0];
  const rendersBefore = renders.length;
  view.render([a, { ...t, status: 'succeeded', endedAt: 1400 }]);
  assert.equal(container.children[0], before, 'the text element is kept');
  assert.equal(renders.length, rendersBefore, 'the unchanged text is not rendered again');
  assert.equal(container.find('kinetic-transcript-tool').find('kinetic-transcript-dot').icon, 'check');
  view.render([a, { ...t, status: 'succeeded' }, text('b', 'Then')]);
  assert.deepEqual(container.children.map((c) => c.classes.has('kinetic-transcript-text') ? 'text' : 'tool'), ['text', 'tool', 'text']);
});

test('view: a renderer that throws shows an error line, logs at error, and the other items stay', () => {
  const { ctx, entries } = context({ setIcon: () => { throw new Error('icon set broken'); } });
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  view.render([text('a', 'Fine'), tool('t')]);
  assert.equal(container.children.length, 2);
  assert.equal(container.children[0].textContent, 'Fine');
  assert.match(container.children[1].textContent, /could not be shown/);
  const line = entries.find((e) => e.text.startsWith('A part of the reply could not be shown'));
  assert.equal(line.level, 'error');
  assert.equal(line.source, 'chat-session');
  assert.match(line.text, /"part":"tool"/);
});

// ── Tool blocks ───────────────────────────────────────────────────────────────

test('tool: a running row with name and title; it expands to IN and OUT and collapses again', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const running = tool('t', { title: 'Viewing file', status: 'running', endedAt: undefined, mainArg: '/a/b/notes/today.md', argsText: '{"path":"/a/b/notes/today.md"}' });
  view.render([running]);
  const row = rows(container)[0];
  assert.equal(row.find('kinetic-transcript-dot').icon, 'loader-circle');
  assert.equal(row.find('kinetic-transcript-name').textContent, 'view');
  assert.equal(row.find('kinetic-transcript-summary').textContent, 'Viewing file');
  assert.equal(row.find('kinetic-transcript-arg').textContent, '…/notes/today.md');
  assert.equal(row.find('kinetic-transcript-duration').textContent, '');
  view.render([{ ...running, status: 'succeeded', endedAt: 1400, output: 'line 1' }]);
  assert.equal(row.find('kinetic-transcript-duration').textContent, '0.4 s');
  row.click();
  const body = container.find('kinetic-transcript-body');
  assert.deepEqual(body.findAll('kinetic-transcript-section-label').map((l) => l.textContent), ['IN', 'OUT']);
  assert.equal(body.findAll('kinetic-transcript-code')[0].textContent, '/a/b/notes/today.md');
  assert.equal(body.findAll('kinetic-transcript-code')[1].textContent, 'line 1');
  row.click();
  assert.equal(container.find('kinetic-transcript-body'), null);
});

test('tool: long output is cut with "Show all", which shows everything', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const output = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
  new TranscriptView(container, ctx).render([tool('t', { output })]);
  rows(container)[0].click();
  const code = () => container.findAll('kinetic-transcript-code').at(-1).textContent;
  assert.equal(code().split('\n').length, 40);
  container.find('kinetic-transcript-show-all').click();
  assert.equal(code(), output);
  assert.equal(container.find('kinetic-transcript-show-all'), null);
});

test('tool: the output preview stops at 40 lines or 4,000 characters, whichever comes first', () => {
  assert.equal(previewOutput('x'.repeat(5000)).text.length, 4000);
  assert.equal(previewOutput('a\n'.repeat(50)).text.split('\n').length, 40);
  assert.deepEqual(previewOutput('short'), { text: 'short', cut: false });
});

test('tool: an MCP tool names its server; a diff shows as diff code', async () => {
  const { ctx, renders } = context();
  const container = new FakeElement();
  const diff = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new';
  new TranscriptView(container, ctx).render([tool('m', { name: 'search', mcpServer: 'Knowledge base', summary: 'search' }), tool('d', { output: diff })]);
  assert.equal(rows(container)[0].find('kinetic-transcript-tag').textContent, 'Knowledge base');
  rows(container)[1].click();
  await flush();
  assert.ok(renders.some((md) => md.startsWith('```diff\n') && md.includes('+new')));
  assert.equal(looksLikeDiff('@@ -1,2 +1,3 @@\n x'), true);
  assert.equal(looksLikeDiff('plain output'), false);
});

test('tool: a denied call shows as denied, and expanding it shows the reason', () => {
  const { ctx } = context();
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([tool('t', { status: 'denied', error: 'The user rejected this tool call. User feedback: Tools are not available in this Obsidian plugin.' })]);
  const row = rows(container)[0];
  assert.equal(row.find('kinetic-transcript-dot').icon, 'ban');
  assert.equal(row.find('kinetic-transcript-dot').attributes['aria-label'], 'Denied');
  row.click();
  assert.deepEqual(container.findAll('kinetic-transcript-section-label').map((l) => l.textContent), ['DENIED']);
  assert.match(container.find('kinetic-transcript-reason').textContent, /Tools are not available in this Obsidian plugin/);
});

test('tool: a failed call shows its short reason on the row; expanding it shows the full message (vault-read-tools)', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const full = 'Not a user decision: the plugin refused this call because the config folder `.obsidian` is not available to vault tools.';
  const view = new TranscriptView(container, ctx);
  const failed = tool('t', { name: 'vault_read_note', summary: '.obsidian/app.json', mainArg: '.obsidian/app.json', status: 'failed', error: 'refused: config', output: full });
  view.render([failed]);
  const row = rows(container)[0];
  assert.equal(row.find('kinetic-transcript-dot').attributes['aria-label'], 'Failed');
  assert.equal(row.find('kinetic-transcript-error').textContent, 'refused: config');
  assert.ok(!row.textContent.includes('Not a user decision'), 'the full message is not on the row');
  row.click();
  const body = container.find('kinetic-transcript-body');
  assert.deepEqual(body.findAll('kinetic-transcript-section-label').map((l) => l.textContent), ['IN', 'ERROR']);
  assert.equal(body.findAll('kinetic-transcript-code').at(-1).textContent, full);
  // A failed call without a short reason, and calls that did not fail, show none on the row.
  view.render([{ ...failed, error: undefined }]);
  assert.equal(row.find('kinetic-transcript-error').textContent, '');
  assert.ok(row.find('kinetic-transcript-error').classes.has('is-hidden'));
  view.render([{ ...failed, status: 'succeeded', error: undefined, output: 'ok' }]);
  assert.ok(row.find('kinetic-transcript-error').classes.has('is-hidden'));
});

test('tool: a saved block that was cut says how much was not saved', () => {
  const { ctx } = context();
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([tool('t', { output: 'x', truncated: { output: 500 } })]);
  rows(container)[0].click();
  assert.equal(container.find('kinetic-transcript-truncated').textContent, '500 more characters not saved');
});

test('verbose: every argument shows in IN; compact shows the main argument only', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const item = tool('t', { mainArg: 'ls', argsText: '{\n  "command": "ls",\n  "timeout": 5\n}' });
  view.render([item]);
  rows(container)[0].click();
  assert.equal(container.findAll('kinetic-transcript-code').filter((c) => c.classes.has('is-args')).length, 0);
  view.setVerbose(true);
  rows(container)[0].click();
  assert.equal(container.find('is-args').textContent, item.argsText);
});

// ── Folding and sub-agents ────────────────────────────────────────────────────

test('fold: three calls in a row of the same MCP tool show as one row with the count, and expand to three', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const search = (id) => tool(id, { name: 'search', mcpServer: 'kb', summary: 'q' });
  new TranscriptView(container, ctx).render([search('1'), search('2'), search('3')]);
  assert.equal(container.children.length, 1);
  const row = rows(container)[0];
  assert.equal(row.find('kinetic-transcript-name').textContent, 'search');
  assert.equal(row.find('kinetic-transcript-summary').textContent, '× 3');
  row.click();
  assert.equal(container.findAll('kinetic-transcript-tool').length, 3);
});

test('fold: a call in between gives three rows', () => {
  const { ctx } = context();
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([tool('1', { name: 'search', mcpServer: 'kb' }), tool('2'), tool('3', { name: 'search', mcpServer: 'kb' })]);
  assert.equal(rows(container).length, 3);
});

test('sub-agent: open while running with its answer inside; finished, it shows its duration and closes; failed shows the error', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const sub = { kind: 'subagent', id: 's', agentId: 'c', name: 'prime-lister', description: 'List primes', status: 'running', startedAt: 1000, items: [] };
  view.render([sub]);
  assert.equal(rows(container)[0].find('kinetic-transcript-dot').icon, 'loader-circle');
  view.render([{ ...sub, items: [text('a', '101, 103, 107')] }]);
  assert.match(container.find('kinetic-transcript-nested').textContent, /101, 103, 107/);
  view.render([{ ...sub, status: 'succeeded', endedAt: 1658, toolCalls: 0, items: [text('a', '101, 103, 107')] }]);
  assert.equal(rows(container)[0].find('kinetic-transcript-duration').textContent, '0.7 s');
  assert.ok(container.find('kinetic-transcript-nested').classes.has('is-hidden'), 'closed once finished');
  rows(container)[0].click();
  assert.match(container.find('kinetic-transcript-nested').textContent, /101, 103, 107/);
  view.render([{ ...sub, status: 'failed', endedAt: 2000, error: 'model unavailable', items: [] }]);
  assert.equal(rows(container)[0].find('kinetic-transcript-dot').icon, 'x');
  assert.equal(container.find('kinetic-transcript-reason').textContent, 'model unavailable');
});

// ── Reasoning ─────────────────────────────────────────────────────────────────

test('reasoning: "Thinking…" while it streams, then a collapsed "Thought for N s" (at least 1) that expands', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const r = { kind: 'reasoning', id: 'r', text: 'Let me think', firstAt: 1000, lastAt: 1000, done: false };
  view.render([r]);
  assert.equal(container.find('kinetic-transcript-summary').textContent, 'Thinking…');
  view.render([{ ...r, lastAt: 4000, done: true }]);
  assert.equal(container.find('kinetic-transcript-summary').textContent, 'Thought for 3 s');
  assert.equal(container.find('kinetic-transcript-reasoning-text'), null, 'collapsed');
  rows(container)[0].click();
  assert.equal(container.find('kinetic-transcript-reasoning-text').textContent, 'Let me think');
  assert.equal(thoughtLabel({ ...r, lastAt: 1002, done: true }), 'Thought for 1 s');
});

test('reasoning: verbose shows the text expanded', () => {
  const { ctx } = context({ verbose: true });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([{ kind: 'reasoning', id: 'r', text: 'Hmm', firstAt: 0, lastAt: 2000, done: true }]);
  assert.equal(container.find('kinetic-transcript-reasoning-text').textContent, 'Hmm');
});

// ── Live Markdown ─────────────────────────────────────────────────────────────

test('markdown: five deltas within 100 ms render the open block once', async () => {
  const { ctx, renders, timers } = context();
  const stream = new MarkdownStream(new FakeElement(), ctx, 'm');
  let md = '';
  for (const piece of ['He', 'll', 'o ', 'wor', 'ld']) {
    md += piece;
    stream.update(md, true);
    timers.advance(10);
  }
  assert.equal(renders.length, 0);
  timers.advance(OPEN_BLOCK_MS);
  await flush();
  assert.deepEqual(renders, ['Hello world']);
});

test('markdown: a finished block is rendered exactly once while later text arrives', async () => {
  const { ctx, renders, timers } = context();
  const el = new FakeElement();
  const stream = new MarkdownStream(el, ctx, 'm');
  stream.update('# Title\n\nFirst para', true);
  await flush();
  for (const more of [' grows', ' and grows', ' more']) {
    stream.update(`# Title\n\nFirst para${more}`, true);
    timers.advance(OPEN_BLOCK_MS);
    await flush();
  }
  assert.equal(renders.filter((r) => r === '# Title').length, 1);
  assert.equal(el.children[0].textContent, '# Title', 'the heading keeps its element');
});

test('markdown: an open code fence renders as code; the end renders the whole text once', async () => {
  const { ctx, renders, timers } = context();
  const el = new FakeElement();
  const stream = new MarkdownStream(el, ctx, 'm');
  stream.update('```js\nconst a = 1;', true);
  timers.advance(OPEN_BLOCK_MS);
  await flush();
  assert.equal(renders.at(-1), '```js\nconst a = 1;\n```');
  stream.update('```js\nconst a = 1;\n```\n\nDone.', false);
  await flush();
  assert.equal(renders.at(-1), '```js\nconst a = 1;\n```\n\nDone.');
  assert.equal(el.children.length, 1, 'the blocks are replaced by the full render');
});

test('markdown: a render that fails shows plain text and logs one warn line per item', async () => {
  const { ctx, entries } = context({ renderMarkdown: async () => { throw new Error('renderer gone'); } });
  const el = new FakeElement();
  const stream = new MarkdownStream(el, ctx, 'm9');
  stream.update('# A\n\nB', false);
  await flush();
  stream.update('# A\n\nB more', false);
  await flush();
  assert.equal(el.textContent, '# A\n\nB more');
  const warns = entries.filter((e) => e.level === 'warn' && e.text.startsWith('Markdown could not be rendered, showing plain text'));
  assert.equal(warns.length, 1);
  assert.match(warns[0].text, /m9/);
});

// ── Status line and todo list ─────────────────────────────────────────────────

test('status line: while running the intent ("Working" without one), the elapsed time and "Esc to stop"', () => {
  const { ctx, timers, setNow } = context();
  const el = new FakeElement();
  const line = new StatusLine(el, ctx);
  line.start(0);
  assert.equal(el.find('kinetic-status-activity').textContent, 'Working');
  line.setIntent('Reading files');
  setNow(12_000);
  timers.advance(12_000);
  assert.equal(el.find('kinetic-status-elapsed').textContent, '12 s');
  assert.equal(el.find('kinetic-status-hint').textContent, 'Esc to stop');
  assert.equal(el.find('kinetic-status-activity').textContent, 'Reading files');
  assert.ok(el.find('kinetic-status-model').classes.has('is-hidden'));
});

test('status line: idle shows the model and the context use; without a report, no context use', () => {
  const { ctx } = context();
  const el = new FakeElement();
  const line = new StatusLine(el, ctx);
  line.start(0);
  line.stop('Claude Sonnet 5.5', { currentTokens: 30_000, tokenLimit: 200_000 });
  assert.equal(el.find('kinetic-status-model').textContent, 'Claude Sonnet 5.5');
  assert.equal(el.find('kinetic-status-context').textContent, '15% context used');
  assert.ok(el.find('kinetic-status-hint').classes.has('is-hidden'));
  line.showIdle('Auto', undefined);
  assert.ok(el.find('kinetic-status-context').classes.has('is-hidden'));
  assert.equal(el.find('kinetic-status-model').textContent, 'Auto');
});

test('todo list: three items unchecked, then checked; hidden when empty or unavailable', () => {
  const { ctx } = context();
  const el = new FakeElement();
  const list = new TodoList(el, ctx);
  assert.ok(el.classes.has('is-hidden'));
  const items = ['a', 'b', 'c'].map((id) => ({ id, title: `Step ${id}`, status: 'pending' }));
  list.render(items);
  assert.equal(el.classes.has('is-hidden'), false);
  assert.deepEqual(el.findAll('kinetic-todo-icon').map((i) => i.icon), ['circle', 'circle', 'circle']);
  list.render(items.map((i) => ({ ...i, status: 'done' })));
  assert.deepEqual(el.findAll('kinetic-todo-icon').map((i) => i.icon), ['circle-check', 'circle-check', 'circle-check']);
  assert.deepEqual(el.findAll('kinetic-todo-title').map((t) => t.textContent), ['Step a', 'Step b', 'Step c']);
  list.render(null);
  assert.ok(el.classes.has('is-hidden'));
});

// ── From events to the view ───────────────────────────────────────────────────

test('the denied-tool fixture renders as reasoning, text, the denied block, text', async () => {
  const { mapSessionEvent } = require('./helpers/fake-session.cjs');
  const { ctx } = context();
  let state = R.emptyTranscript();
  for (const e of require('./fixtures/turn-events/denied-tool.json').events) {
    const m = mapSessionEvent(e);
    if (!m) continue;
    // The broker's denial, which the live session sends before the CLI's end (tool-block-outcomes).
    if (m.type === 'tool-complete') {
      state = R.reduce(state, { type: 'tool-ending', at: m.at, toolCallId: m.toolCallId, kind: 'read', ending: 'denied-policy', reason: 'not allowed: excluded tool', reasonCode: 'excluded' }).state;
    }
    state = R.reduce(state, m).state;
  }
  const container = new FakeElement();
  new TranscriptView(container, ctx).render(R.transcriptTree(state));
  await flush();
  assert.deepEqual(container.children.map((c) => [...c.classes].find((x) => x !== 'kinetic-transcript-entry')), [
    'kinetic-transcript-reasoning', 'kinetic-transcript-text', 'kinetic-transcript-tool', 'kinetic-transcript-text',
  ]);
  assert.ok(container.find('kinetic-transcript-tool').classes.has('is-denied'));
});

test('view: the task call\'s tool block that becomes a sub-agent block (same id) is shown as a sub-agent block', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  view.render([tool('t1', { name: 'task', status: 'running', endedAt: undefined })]);
  assert.ok(container.find('kinetic-transcript-tool'));
  view.render([{ kind: 'subagent', id: 't1', agentId: 'c', name: 'helper', status: 'running', startedAt: 1000, items: [text('a', 'inside')] }]);
  assert.equal(container.find('kinetic-transcript-tool'), null);
  assert.ok(container.find('kinetic-transcript-subagent'));
  assert.match(container.find('kinetic-transcript-nested').textContent, /inside/);
});

// ── Markers (chat-transcript-layout, design.md Decision 1) ───────────────────

/** The dots of an entry's own row: those not inside a nested list. */
function ownDots(entry) {
  const out = [];
  const walk = (el) => {
    for (const c of el.children) {
      if (c.classes.has('kinetic-transcript-nested')) continue;
      if (c.classes.has('kinetic-transcript-dot')) out.push(c);
      walk(c);
    }
  };
  walk(entry);
  return out;
}

test('markers: every kind renders exactly one dot in its row, with the modifier of its kind', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const notice = (id, kind) => ({ kind: 'notice', id, notice: kind, text: kind, at: 0 });
  const sub = { kind: 'subagent', id: 's', agentId: 'c', name: 'helper', status: 'running', startedAt: 1000, items: [text('in', 'inside')] };
  const search = (id) => tool(id, { name: 'search', mcpServer: 'kb', summary: 'q' });
  new TranscriptView(container, ctx).render([
    text('a', 'Para'),
    tool('t', { status: 'denied' }),
    sub,
    search('f1'), search('f2'),
    { kind: 'reasoning', id: 'r', text: 'Hmm', firstAt: 0, lastAt: 2000, done: true },
    notice('n1', 'error'), notice('n2', 'inactive'), notice('n3', 'stopped-unexpectedly'),
    notice('n4', 'cancelled'), notice('n5', 'interrupted'), notice('n6', 'compaction'),
  ]);
  const expected = [
    ['text', 'is-text', null],
    ['tool', 'is-denied', 'ban'],
    ['subagent', 'is-running', 'loader-circle'],
    ['fold', 'is-succeeded', 'check'],
    ['reasoning', null, 'brain'],
    ['error', 'is-failed', 'x'], ['inactive', 'is-failed', 'x'], ['stopped-unexpectedly', 'is-failed', 'x'],
    ['cancelled', 'is-stopped', 'square'], ['interrupted', 'is-stopped', 'square'], ['compaction', 'is-text', null],
  ];
  assert.equal(container.children.length, expected.length);
  container.children.forEach((entry, i) => {
    const [name, modifier, icon] = expected[i];
    const dots = ownDots(entry);
    assert.equal(dots.length, 1, `${name}: one dot`);
    if (modifier) assert.ok(dots[0].classes.has(modifier), `${name}: ${modifier}`);
    assert.equal(dots[0].icon, icon, `${name}: icon`);
  });
  // The sub-agent's nested text has its own dot on its own line.
  assert.equal(container.find('kinetic-transcript-nested').findAll('kinetic-transcript-dot').length, 1);
});

test('dividers (subtle-dividers): resumed and not-resumed render as a divider with two lines, a glyph and the label, and no dot', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  view.render([
    { kind: 'notice', id: 'r', notice: 'resumed', text: 'Resumed', at: 0 },
    { kind: 'notice', id: 'n', notice: 'not-resumed', text: 'Copilot no longer has the earlier turns of this conversation', at: 0 },
    { kind: 'notice', id: 'c', notice: 'cancelled', text: 'Cancelled', at: 0 },
  ]);
  const [resumed, notResumed, cancelled] = container.children;
  for (const [entry, modifier, label, glyph] of [[resumed, 'is-resumed', 'Resumed', '\u21BA'], [notResumed, 'is-not-resumed', 'Copilot no longer has the earlier turns of this conversation', '\u26A0\uFE0E']]) {
    assert.ok(entry.classes.has('kinetic-transcript-divider'), `${modifier}: a divider`);
    assert.ok(entry.classes.has(modifier), modifier);
    assert.equal(ownDots(entry).length, 0, `${modifier}: no dot`);
    assert.equal(entry.findAll('kinetic-transcript-divider-line').length, 2, `${modifier}: two lines`);
    assert.equal(entry.findAll('kinetic-transcript-divider-wave').length, 0, `${modifier}: no wave`);
    const glyphEl = entry.find('kinetic-transcript-divider-glyph');
    assert.equal(entry.findAll('kinetic-transcript-divider-glyph').length, 1, `${modifier}: one glyph`);
    assert.equal(glyphEl.textContent, glyph, `${modifier}: glyph`);
    assert.equal(glyphEl.getAttribute('aria-hidden'), 'true', `${modifier}: glyph aria-hidden`);
    assert.equal(entry.find('kinetic-transcript-divider-label').textContent, label);
    const text = entry.find('kinetic-transcript-divider-text');
    assert.ok(text.find('kinetic-transcript-divider-glyph') && text.find('kinetic-transcript-divider-label'), `${modifier}: glyph and label in the text span`);
  }
  // Other notices keep their marker row.
  assert.ok(!cancelled.classes.has('kinetic-transcript-divider'));
  assert.equal(ownDots(cancelled).length, 1);
  // A notice that turns into a divider (or back) drops the old row.
  view.render([{ kind: 'notice', id: 'r', notice: 'cancelled', text: 'Cancelled', at: 0 }]);
  assert.ok(!container.children[0].classes.has('kinetic-transcript-divider'));
  assert.ok(!container.children[0].classes.has('is-resumed'));
  assert.equal(ownDots(container.children[0]).length, 1);
});

test('markers: a notice changing kind keeps one dot and takes the new modifier', () => {
  const { ctx } = context();
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const n = { kind: 'notice', id: 'n', notice: 'cancelled', text: 'Cancelled', at: 0 };
  view.render([n]);
  view.render([{ ...n, notice: 'error', text: 'Error' }]);
  const dots = ownDots(container.children[0]);
  assert.equal(dots.length, 1);
  assert.ok(dots[0].classes.has('is-failed'));
  assert.equal(dots[0].classes.has('is-stopped'), false);
});

test('markers: the text body carries markdown-rendered', () => {
  const { ctx } = context();
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([text('a', 'Para')]);
  assert.ok(container.find('kinetic-message-content').classes.has('markdown-rendered'));
});

test('markers: the render-error line has one is-failed dot', () => {
  let calls = 0;
  const { ctx } = context({ setIcon: (el, icon) => { if (++calls === 1) throw new Error('icon set broken'); setIcon(el, icon); } });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([tool('t')]);
  const line = container.find('kinetic-transcript-render-error');
  assert.ok(line);
  const dots = ownDots(container.children[0]);
  assert.equal(dots.length, 1);
  assert.ok(dots[0].classes.has('is-failed'));
  assert.equal(dots[0].icon, 'x');
});

// ── Unresolved links in a reply (note-links, design.md Decision 3) ─────────────

test('reply: after the render, a link to a missing note gets is-unresolved; without a resolver neither is marked', async () => {
  // Renders [[X]] as MarkdownRenderer does: an a.internal-link with data-href.
  const renderMarkdown = async (md, el) => {
    for (const m of md.matchAll(/\[\[([^\]]+)\]\]/g)) {
      const [target, label] = m[1].split('|');
      el.createEl('a', { cls: 'internal-link', text: label ?? target, attr: { 'data-href': target, href: target } });
    }
  };
  const marks = async (notes) => {
    const { ctx } = context({ renderMarkdown, ...(notes ? { notes } : {}) });
    const container = new FakeElement();
    new TranscriptView(container, ctx).render([text('a', 'See [[Plan]] and [[Ideas]]')]);
    await flush();
    return container.querySelectorAll('a.internal-link').map((a) => [a.textContent, a.hasClass('is-unresolved')]);
  };
  assert.deepEqual(await marks(fakeNotes(['Plan.md'])), [['Plan', false], ['Ideas', true]]);
  assert.deepEqual(await marks(null), [['Plan', false], ['Ideas', false]]);
});

// ── Tool rows link their path (note-links, design.md Decision 6) ──────────────

function toolRow(item, paths = ['notes/today.md']) {
  const { ctx } = context({ notes: fakeNotes(paths, { basePath: '/Users/me/Vault' }) });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([item]);
  return { container, block: container.find('kinetic-transcript-tool'), row: rows(container)[0] };
}
const toolLinks = (el) => el.querySelectorAll('a.internal-link[data-tool-path]');
/** The row's link to a note (note-link-display): the label, marked data-note-path. */
const noteRowLinks = (el) => el.querySelectorAll('a.internal-link[data-note-path]');

test('tool row: a path to a vault note is a link with the note\'s label, without .md; same-named notes differ', () => {
  const { row } = toolRow(tool('t', { title: undefined, summary: '…/x/today.md', mainArg: '/Users/me/Vault/notes/today.md', mainArgIsPath: true }), ['x/today.md', 'notes/today.md']);
  const [a] = noteRowLinks(row);
  assert.equal(a.getAttribute('data-href'), 'notes/today');
  assert.equal(a.getAttribute('data-note-path'), 'notes/today.md');
  assert.equal(a.hasAttribute('data-tool-path'), false);
  assert.equal(a.textContent, 'notes/today');
  const unique = toolRow(tool('u', { title: undefined, summary: '…/x/today.md', mainArg: '/Users/me/Vault/notes/today.md', mainArgIsPath: true }), ['notes/today.md']);
  assert.equal(noteRowLinks(unique.row)[0].textContent, 'today');
  assert.ok(a.parentElement.classes.has('kinetic-transcript-summary'));
});

test('tool row: with a title, the extra span holds the link', () => {
  const { row } = toolRow(tool('t', { title: 'Viewing file', summary: 'Viewing file', mainArg: 'notes/today.md', mainArgIsPath: true }));
  const [a] = noteRowLinks(row);
  assert.ok(a.parentElement.classes.has('kinetic-transcript-arg'));
  assert.equal(a.textContent, 'today');
  assert.equal(row.find('kinetic-transcript-summary').textContent, 'Viewing file');
});

test('tool row: a click on the link does not toggle the row; a click elsewhere still does', () => {
  const { block, row } = toolRow(tool('t', { summary: 'notes/today.md', mainArg: 'notes/today.md', mainArgIsPath: true }));
  const [a] = noteRowLinks(row);
  row.dispatch('click', { target: a });
  assert.equal(block.classes.has('is-expanded'), false);
  row.dispatch('click', { target: row.find('kinetic-transcript-name') });
  assert.equal(block.classes.has('is-expanded'), true);
});

test('tool row: expanded, the IN pre holds the link with the full path', () => {
  const { block, row } = toolRow(tool('t', { summary: '…/notes/today.md', mainArg: '/Users/me/Vault/notes/today.md', mainArgIsPath: true }));
  row.dispatch('click', { target: row });
  const pre = block.find('kinetic-transcript-body').querySelector('pre');
  const [a] = toolLinks(pre);
  assert.equal(a.textContent, '/Users/me/Vault/notes/today.md');
  assert.equal(a.getAttribute('data-href'), 'notes/today.md');
});

test('tool row: a path outside the vault, and a tool item without the flag, stay text', () => {
  const outside = toolRow(tool('a', { summary: '…/Other/today.md', mainArg: '/Users/me/Other/today.md', mainArgIsPath: true }));
  assert.equal(outside.container.querySelectorAll('a').length, 0);
  assert.equal(outside.row.find('kinetic-transcript-summary').textContent, '…/Other/today.md');
  const old = toolRow(tool('b', { summary: 'notes/today.md', mainArg: 'notes/today.md' }));
  assert.equal(old.container.querySelectorAll('a').length, 0);
  old.row.dispatch('click', { target: old.row });
  assert.equal(old.block.querySelectorAll('a').length, 0);
});

// ── The row names a note by its name (note-link-tools 5.2, Decision 9) ────────

test('tool row: a Projects/Plan.md argument and a [[Plan|the plan]] argument both show Plan, linked to the note, no brackets', () => {
  for (const mainArg of ['Projects/Plan.md', '[[Plan|the plan]]', '[[Plan]]', '[[Projects/Plan#Goals]]']) {
    const summary = mainArg.startsWith('[[') ? mainArg : '…/Projects/Plan.md';
    const { row } = toolRow(tool('t', { title: undefined, summary, mainArg, mainArgIsPath: true }), ['Projects/Plan.md']);
    const [a] = noteRowLinks(row);
    assert.equal(a.textContent, 'Plan', mainArg);
    assert.equal(a.getAttribute('data-href'), 'Projects/Plan', mainArg);
    assert.equal(a.getAttribute('data-note-path'), 'Projects/Plan.md', mainArg);
    assert.equal(a.hasAttribute('data-tool-path'), false, mainArg);
    assert.ok(!row.textContent.includes('['), `no brackets: ${mainArg}`);
  }
});

test('tool row: with a title, the extra span holds the note\'s name for a link argument', () => {
  const { row } = toolRow(tool('t', { title: 'Reading', summary: 'Reading', mainArg: '[[Plan|the plan]]', mainArgIsPath: true }), ['Projects/Plan.md']);
  const [a] = noteRowLinks(row);
  assert.ok(a.parentElement.classes.has('kinetic-transcript-arg'));
  assert.equal(a.textContent, 'Plan');
  assert.equal(row.find('kinetic-transcript-summary').textContent, 'Reading');
});

test('tool row: expanded, the IN section shows each argument as written, linked', () => {
  for (const [mainArg, written] of [['Projects/Plan.md', 'Projects/Plan.md'], ['[[Plan|the plan]]', '[[Plan|the plan]]']]) {
    const { block, row } = toolRow(tool('t', { summary: mainArg, mainArg, mainArgIsPath: true }), ['Projects/Plan.md']);
    row.dispatch('click', { target: row });
    const pre = block.find('kinetic-transcript-body').querySelector('pre');
    const [a] = toolLinks(pre);
    assert.equal(a.textContent, written);
    assert.equal(a.getAttribute('data-href'), 'Projects/Plan.md');
  }
});

test('tool row: a dotted note name links by its vault path; a non-note file keeps data-tool-path (note-link-display 6.1)', () => {
  const dotted = toolRow(tool('d', { title: undefined, summary: '…/Journal/2026.12.04.md', mainArg: 'Journal/2026.12.04.md', mainArgIsPath: true }), ['Journal/2026.12.04.md']);
  const [a] = noteRowLinks(dotted.row);
  assert.equal(a.textContent, '2026.12.04');
  assert.equal(a.getAttribute('data-href'), 'Journal/2026.12.04');
  assert.equal(a.getAttribute('data-note-path'), 'Journal/2026.12.04.md');
  const photo = toolRow(tool('p', { title: undefined, summary: '…/assets/photo.png', mainArg: 'assets/photo.png', mainArgIsPath: true }), ['assets/photo.png']);
  assert.equal(noteRowLinks(photo.row).length, 0);
  assert.equal(toolLinks(photo.row).length, 1);
});

test('tool row: the data-note-path is the path the vault gave, not the argument as typed', () => {
  const { row } = toolRow(tool('c', { title: undefined, summary: '[[Plan]]', mainArg: '[[Plan]]', mainArgIsPath: true }), ['Projects/Plan.md']);
  assert.equal(noteRowLinks(row)[0].getAttribute('data-note-path'), 'Projects/Plan.md');
});

test('tool row: another vault file keeps its shortened path, linked; a link to nothing stays text, whole', () => {
  const photo = toolRow(tool('t', { title: undefined, summary: '…/assets/photo.png', mainArg: '/Users/me/Vault/assets/photo.png', mainArgIsPath: true }), ['assets/photo.png']);
  const [a] = toolLinks(photo.row);
  assert.equal(a.textContent, '…/assets/photo.png');
  assert.equal(a.getAttribute('data-href'), 'assets/photo.png');
  const missing = toolRow(tool('u', { title: undefined, summary: '[[Missing]]', mainArg: '[[Missing]]', mainArgIsPath: true }), ['Projects/Plan.md']);
  assert.equal(toolLinks(missing.row).length, 0);
  assert.equal(missing.row.find('kinetic-transcript-summary').textContent, '[[Missing]]');
});

// ── A note that does not exist (note-link-display 6.3, Decision 5) ────────────

const createRow = (mainArg, extra = {}, paths = ['Projects/Plan.md'], opts = {}) => {
  const { ctx } = context({ notes: fakeNotes(paths, { basePath: '/Users/me/Vault', ...opts }) });
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const item = tool('n', { name: 'vault_create_note', title: undefined, summary: mainArg, mainArg, mainArgIsPath: true, ...extra });
  view.render([item]);
  return { container, block: container.find('kinetic-transcript-tool'), row: rows(container)[0], ctx, view, item };
};

test('tool row: a create row for a missing in-scope note shows the unresolved identity link, no .md (running, denied, failed)', () => {
  for (const status of ['running', 'denied', 'failed']) {
    const { row } = createRow('Ideas/New.md', { status });
    const [a] = noteRowLinks(row);
    assert.equal(a.textContent, 'New', status);
    assert.equal(a.getAttribute('data-note-path'), 'Ideas/New.md', status);
    assert.ok(a.hasClass('is-unresolved'), status);
    assert.ok(!row.textContent.includes('.md'), status);
  }
});

test('tool row: a create row read back from saved items shows the unresolved identity link (the missingNote path, gap-cleanup-1 1.1)', () => {
  const S = loadSource('core/chat/transcript/saved.ts');
  const [saved] = S.toSavedItems([tool('n', { name: 'vault_create_note', title: undefined, summary: 'Ideas/New.md', mainArg: 'Ideas/New.md', mainArgIsPath: true, status: 'failed' })]);
  const [read] = S.readSavedItems(JSON.parse(JSON.stringify([saved])));
  const { ctx } = context({ notes: fakeNotes(['Projects/Plan.md'], { basePath: '/Users/me/Vault' }) });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([read]);
  const [a] = noteRowLinks(rows(container)[0]);
  assert.equal(a.textContent, 'New');
  assert.equal(a.getAttribute('data-note-path'), 'Ideas/New.md');
  assert.ok(a.hasClass('is-unresolved'));
});

test('tool row: after the note exists, the next update shows the resolved link', () => {
  const { row, ctx, view, item, container } = createRow('Ideas/New.md', { status: 'running' });
  assert.ok(noteRowLinks(row)[0].hasClass('is-unresolved'));
  ctx.notes.files.add('Ideas/New.md');
  view.render([{ ...item, status: 'succeeded' }]);
  const [a] = noteRowLinks(rows(container)[0]);
  assert.equal(a.getAttribute('data-note-path'), 'Ideas/New.md');
  assert.equal(a.hasClass('is-unresolved'), false);
});

test('tool row: a note the scope refuses shows its text without .md, no link', () => {
  const trash = createRow('.trash/Old.md', {}, [], { inScope: () => false });
  assert.equal(trash.container.querySelectorAll('a').length, 0);
  assert.equal(trash.row.find('kinetic-transcript-summary').textContent, '.trash/Old');
  const deep = createRow('Projects/2025/Archive/Old.md', { summary: '…/2025/Archive/Old.md' }, [], { inScope: () => false });
  assert.equal(deep.container.querySelectorAll('a').length, 0);
  assert.equal(deep.row.find('kinetic-transcript-summary').textContent, '…/2025/Archive/Old');
});

test('tool row: a path outside the vault and a missing .png stay as today; a read of [[Missing]] too', () => {
  const read = createRow('[[Missing]]', { name: 'vault_read_note' });
  assert.equal(read.container.querySelectorAll('a').length, 0);
  assert.equal(read.row.find('kinetic-transcript-summary').textContent, '[[Missing]]');
  const outside = createRow('/Users/me/Other/New.md', { summary: '…/Other/New.md' });
  assert.equal(outside.container.querySelectorAll('a').length, 0);
  assert.equal(outside.row.find('kinetic-transcript-summary').textContent, '…/Other/New.md');
  const png = createRow('assets/missing.png', { summary: '…/assets/missing.png' });
  assert.equal(png.container.querySelectorAll('a').length, 0);
  assert.equal(png.row.find('kinetic-transcript-summary').textContent, '…/assets/missing.png');
});

// ── A create given a link (note-link-create 3.3, Decision 11) ────────────────

test('tool row: a create of a link whose note does not exist yet shows its note part as text, no brackets, while running and after denial or failure (gap-cleanup-1)', () => {
  for (const status of ['running', 'denied', 'failed']) {
    for (const arg of ['[[Ideas]]', '[[Ideas|my ideas]]']) {
      const { container, row } = createRow(arg, { status });
      assert.equal(container.querySelectorAll('a').length, 0, `${status} ${arg}`);
      assert.equal(row.find('kinetic-transcript-summary').textContent, 'Ideas', `${status} ${arg}`);
      assert.ok(!/\[\[|\.md/.test(row.textContent), row.textContent);
    }
  }
});

test('tool row: with a title, the note part of a link create shows as text', () => {
  const { row, container } = createRow('[[Ideas]]', { title: 'Creating file', summary: 'Creating file' });
  assert.equal(container.querySelectorAll('a').length, 0);
  assert.ok(row.textContent.includes('Ideas'));
  assert.ok(!row.textContent.includes('[['));
});

test('tool row: once the link\'s note exists, the row links to it', () => {
  const { row, ctx, view, item, container } = createRow('[[Ideas]]', { status: 'running' });
  assert.equal(noteRowLinks(row).length, 0);
  ctx.notes.files.add('Inbox/Ideas.md');
  view.render([{ ...item, status: 'succeeded' }]);
  const [a] = noteRowLinks(rows(container)[0]);
  assert.equal(a.getAttribute('data-note-path'), 'Inbox/Ideas.md');
  assert.equal(a.hasClass('is-unresolved'), false);
});

test('tool row: a link refused before a card shows its note part as text, without brackets, heading or display text; an existing note still links', () => {
  for (const arg of ['[[Ideas#Goals]]', '[[Ideas|text]]', '[[Some Folder/Ideas]]', '[[Ideas.md]]']) {
    const { container, row } = createRow(arg);
    assert.equal(container.querySelectorAll('a').length, 0, arg);
    assert.equal(row.find('kinetic-transcript-summary').textContent, 'Ideas', arg);
  }
  const existing = createRow('[[Plan#Goals]]');
  assert.equal(noteRowLinks(existing.row)[0].getAttribute('data-note-path'), 'Projects/Plan.md');
});

test('tool row: IN shows the argument of a link create as written', () => {
  const { block, row } = createRow('[[Ideas]]');
  row.dispatch('click', { target: row });
  const pre = block.find('kinetic-transcript-body').querySelector('pre');
  assert.equal(pre.textContent, '[[Ideas]]');
  assert.equal(pre.querySelectorAll('a').length, 0);
});

test('tool row: IN shows the missing note\'s argument as written, as text', () => {
  const { block, row } = createRow('Ideas/New.md');
  row.dispatch('click', { target: row });
  const pre = block.find('kinetic-transcript-body').querySelector('pre');
  assert.equal(pre.textContent, 'Ideas/New.md');
  assert.equal(pre.querySelectorAll('a').length, 0);
});

test('tool row: without a resolver, or without the vault tools service (missingNote null), the row is unchanged', () => {
  const { ctx } = context({});
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([tool('n', { name: 'vault_create_note', title: undefined, summary: 'Ideas/New.md', mainArg: 'Ideas/New.md', mainArgIsPath: true })]);
  assert.equal(container.querySelectorAll('a').length, 0);
  assert.equal(rows(container)[0].find('kinetic-transcript-summary').textContent, 'Ideas/New.md');
  const nul = createRow('Ideas/New.md', {}, [], { inScope: () => null });
  assert.equal(nul.container.querySelectorAll('a').length, 0);
  assert.equal(nul.row.find('kinetic-transcript-summary').textContent, 'Ideas/New.md');
});

// ── Baseline for note-link-replies (tasks 1.1): reply paths stay as written ───

test('baseline (note-link-replies): without a resolver a reply\'s text item reaches renderMarkdown exactly as its markdown, paths included', async () => {
  const { ctx, renders } = context();
  const md = 'see Projects/Plan.md and `Projects/Plan.md`';
  new TranscriptView(new FakeElement(), ctx).render([text('a', md)]);
  await flush();
  assert.deepEqual(renders, [md]);
});

test('baseline (safe-reply-rendering): a reply with an image link, HTML and code reaches renderMarkdown as written, streaming and final', async () => {
  const { ctx, renders, timers } = context();
  const md = '![chart](https://example.com/c.png)\n\n<b onclick="x()">bold</b> and `<img src=x>`\n\n```js\nlet a = 1;\n```';
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  view.render([text('a', md, true)]);
  timers.advance(OPEN_BLOCK_MS);
  await flush();
  assert.ok(renders.length > 0 && renders.every((piece) => md.includes(piece.trimEnd().replace(/\n```$/, ''))), 'every streamed piece is a piece of the text');
  renders.length = 0;
  view.render([text('a', md, false)]);
  await flush();
  assert.deepEqual(renders, [md]);
});

test('safe-reply-rendering: a diff in tool output shows as plain text when the renderer rejects, with one warning', async () => {
  const diff = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new <img src=x>';
  const { ctx, entries } = context({ renderMarkdown: async () => { throw new Error('renderer gone'); } });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([tool('d', { output: diff })]);
  rows(container)[0].click();
  await flush();
  const pre = container.find('kinetic-transcript-code');
  assert.ok(pre, 'the plain-text fallback');
  assert.equal(pre.textContent, diff);
  assert.equal(container.find('kinetic-transcript-diff').find('kinetic-transcript-code'), pre);
  // safe-reply-rendering: the fallback names the item in one warning, with none of the output.
  const warns = entries.filter((e) => e.level === 'warn' && /diff/i.test(e.text));
  assert.equal(warns.length, 1);
  assert.ok(warns[0].text.startsWith('Diff could not be rendered, showing plain text'));
  assert.ok(!warns[0].text.includes('+new'));
});

test('baseline (note-link-replies): without a resolver expanded reasoning and a todo title show a path as plain text', () => {
  const { ctx } = context({ verbose: true });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([{ kind: 'reasoning', id: 'r', text: 'read Projects/Plan.md first', firstAt: 0, lastAt: 2000, done: true }]);
  const body = container.find('kinetic-transcript-reasoning-text');
  assert.equal(body.textContent, 'read Projects/Plan.md first');
  assert.equal(body.querySelectorAll('a').length, 0);
  const el = new FakeElement();
  new TodoList(el, ctx).render([{ id: 't', title: 'Update `Projects/Plan.md`', status: 'pending' }]);
  assert.equal(el.find('kinetic-todo-title').textContent, 'Update `Projects/Plan.md`');
  assert.equal(el.querySelectorAll('a').length, 0);
});

// ── Replies show vault paths as note links (note-link-replies 3.2) ────────────

/** Renders [[link|label]] as MarkdownRenderer does, the rest as text. */
const renderWikilinks = (renders) => async (md, el) => {
  renders.push(md);
  let at = 0;
  for (const m of md.matchAll(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g)) {
    el.appendText(md.slice(at, m.index));
    el.createEl('a', { cls: 'internal-link', text: m[2] || m[1], attr: { 'data-href': m[1], href: m[1] } });
    at = m.index + m[0].length;
  }
  el.appendText(md.slice(at));
};

test('reply paths: a path of a note renders as a note link; the item\'s own text is unchanged', async () => {
  const renders = [];
  const { ctx } = context({ renderMarkdown: renderWikilinks(renders), notes: fakeNotes(['Projects/Plan.md']) });
  const container = new FakeElement();
  const item = text('a', 'see Projects/Plan.md and `Projects/Plan`.');
  new TranscriptView(container, ctx).render([item]);
  await flush();
  assert.deepEqual(renders, ['see [[Projects/Plan|Plan]] and [[Projects/Plan|Plan]].']);
  assert.deepEqual(container.querySelectorAll('a.internal-link').map((a) => [a.getAttribute('data-href'), a.textContent, a.hasClass('is-unresolved')]), [['Projects/Plan', 'Plan', false], ['Projects/Plan', 'Plan', false]]);
  assert.equal(item.markdown, 'see Projects/Plan.md and `Projects/Plan`.');
});

test('reply paths: a path to a missing note renders as a link that markUnresolved marks unresolved', async () => {
  const renders = [];
  const { ctx } = context({ renderMarkdown: renderWikilinks(renders), notes: fakeNotes(['Plan.md']) });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([text('a', 'see Ideas/New.md and `Ideas/Other idea.md`')]);
  await flush();
  assert.deepEqual(renders, ['see [[Ideas/New|New]] and [[Ideas/Other idea|Other idea]]']);
  assert.deepEqual(container.querySelectorAll('a.internal-link').map((a) => [a.textContent, a.hasClass('is-unresolved')]), [['New', true], ['Other idea', true]]);
});

test('reply paths: closed blocks once, the open block with the open flag, the final text whole', async () => {
  const renders = [];
  const { ctx, timers } = context({ renderMarkdown: renderWikilinks(renders), notes: fakeNotes(['Projects/Plan.md']) });
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  view.render([text('a', 'first Projects/Plan.md\n\nsee Projects/Plan.md', true)]);
  await flush();
  // The path at the very end of the open block may still grow; the closed block holds the whole path.
  assert.deepEqual(renders, ['first [[Projects/Plan|Plan]]', 'see Projects/Plan.md']);
  view.render([text('a', 'first Projects/Plan.md\n\nsee Projects/Plan.md now', true)]);
  timers.advance(OPEN_BLOCK_MS);
  await flush();
  assert.equal(renders.at(-1), 'see [[Projects/Plan|Plan]] now');
  assert.equal(renders.filter((r) => r === 'first [[Projects/Plan|Plan]]').length, 1, 'the closed block renders once');
  view.render([text('a', 'first Projects/Plan.md\n\nsee Projects/Plan.md', false)]);
  await flush();
  assert.equal(renders.at(-1), 'first [[Projects/Plan|Plan]]\n\nsee [[Projects/Plan|Plan]]', 'the final text converts the end too');
});

test('reply paths: no part of Plan.md.bak is ever a link while the reply streams', async () => {
  const renders = [];
  const { ctx, timers } = context({ renderMarkdown: renderWikilinks(renders), notes: fakeNotes(['Projects/Plan.md']) });
  const view = new TranscriptView(new FakeElement(), ctx);
  let md = '';
  for (const piece of ['see Projects/Plan.md', '.bak', ' is the old one']) {
    md += piece;
    view.render([text('a', md, true)]);
    timers.advance(OPEN_BLOCK_MS);
    await flush();
  }
  assert.ok(renders.length >= 2);
  for (const r of renders) assert.equal(r.includes('[['), false, r);
});

test('reply paths: a throwing lookup renders the text unchanged with one warn per item, without the text', async () => {
  const notes = { ...fakeNotes(['Projects/Plan.md']), notePathOf() { throw new Error('vault gone'); } };
  const renders = [];
  const { ctx, entries } = context({ renderMarkdown: renderWikilinks(renders), notes });
  const view = new TranscriptView(new FakeElement(), ctx);
  view.render([text('a', 'first Projects/Plan.md\n\nsecret Projects/Plan.md now', false)]);
  await flush();
  view.render([text('a', 'first Projects/Plan.md\n\nsecret Projects/Plan.md now!', false)]);
  await flush();
  assert.deepEqual(renders, ['first Projects/Plan.md\n\nsecret Projects/Plan.md now', 'first Projects/Plan.md\n\nsecret Projects/Plan.md now!']);
  const warns = entries.filter((e) => e.level === 'warn' && e.text.startsWith('Note paths could not be shown as links, showing the text unchanged'));
  assert.equal(warns.length, 1);
  assert.match(warns[0].text, /"id":"a"|id.*a/);
  assert.equal(warns[0].text.includes('secret'), false);
});

// ── Reasoning and todo items show paths as links (note-link-replies 4.1, 4.2) ─

test('reasoning: expanded text shows a path of a note as a link with data-note-path, the rest plain; a missing note is unresolved', () => {
  const { ctx } = context({ notes: fakeNotes(['Projects/Plan.md']), verbose: true });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([{ kind: 'reasoning', id: 'r', text: 'read Projects/Plan.md first, then Ideas/New.md', firstAt: 0, lastAt: 2000, done: true }]);
  const body = container.find('kinetic-transcript-reasoning-text');
  assert.equal(body.textContent, 'read Plan first, then New');
  assert.deepEqual(body.querySelectorAll('a.internal-link').map((a) => [a.getAttribute('data-note-path'), a.hasClass('is-unresolved')]), [['Projects/Plan.md', false], ['Ideas/New.md', true]]);
});

test('reasoning: while it streams a path at the very end waits; a click on a link does not toggle the row', () => {
  const { ctx } = context({ notes: fakeNotes(['Projects/Plan.md']), verbose: true });
  const container = new FakeElement();
  const view = new TranscriptView(container, ctx);
  const r = { kind: 'reasoning', id: 'r', text: 'read Projects/Plan.md', firstAt: 0, lastAt: 1000, done: false };
  view.render([r]);
  assert.equal(container.find('kinetic-transcript-reasoning-text').querySelectorAll('a').length, 0);
  view.render([{ ...r, done: true }]);
  const [a] = container.find('kinetic-transcript-reasoning-text').querySelectorAll('a.internal-link');
  assert.ok(a);
  a.click();
  assert.ok(container.find('kinetic-transcript-reasoning-text'), 'the body stays open');
});

test('reasoning: without a resolver the text is plain', () => {
  const { ctx } = context({ verbose: true });
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([{ kind: 'reasoning', id: 'r', text: 'read Projects/Plan.md', firstAt: 0, lastAt: 2000, done: true }]);
  assert.equal(container.find('kinetic-transcript-reasoning-text').textContent, 'read Projects/Plan.md');
});

test('todo list: a title with a path of a note shows the link, the rest plain; a missing note is unresolved; without a resolver plain (note-link-replies 4.2)', () => {
  const { ctx } = context({ notes: fakeNotes(['Projects/Plan.md']) });
  const el = new FakeElement();
  const list = new TodoList(el, ctx);
  list.render([
    { id: 'a', title: 'Update `Projects/Plan.md`', status: 'pending' },
    { id: 'b', title: 'Write `Ideas/New.md`', status: 'in_progress' },
    { id: 'c', title: 'Plain step', status: 'done' },
  ]);
  const titles = el.findAll('kinetic-todo-title');
  assert.deepEqual(titles.map((t) => t.textContent), ['Update Plan', 'Write New', 'Plain step']);
  assert.deepEqual(el.querySelectorAll('a.internal-link').map((a) => [a.getAttribute('data-note-path'), a.hasClass('is-unresolved')]), [['Projects/Plan.md', false], ['Ideas/New.md', true]]);
  const plain = new FakeElement();
  new TodoList(plain, context().ctx).render([{ id: 'a', title: 'Update `Projects/Plan.md`', status: 'pending' }]);
  assert.equal(plain.find('kinetic-todo-title').textContent, 'Update `Projects/Plan.md`');
});

// ── skill loads (skill-tool 3.2) ──
const skillRow = (extra = {}) => tool('s', { name: 'skill', summary: 'wiki-ingest', mainArg: 'wiki-ingest', ending: 'succeeded', endingReason: '', ...extra });
const skillNote = (name) => (name === 'wiki-ingest' ? 'Kinetic/skills/wiki-ingest.md' : null);
const skillShown = (item, overrides = { skillNotePath: skillNote }) => {
  const { ctx } = context(overrides);
  const container = new FakeElement();
  new TranscriptView(container, ctx).render([item]);
  return container;
};

test('skill row: running, loaded and failed texts; the name links to the skill note', () => {
  for (const [extra, label] of [
    [{ status: 'running', ending: undefined, endingReason: undefined, endedAt: undefined }, 'Loading skill'],
    [{}, 'Loaded skill'],
    [{ status: 'failed', ending: 'failed', endingReason: 'skill not available', endingDetail: 'why not' }, 'Could not load skill'],
  ]) {
    const container = skillShown(skillRow(extra));
    assert.equal(container.find('kinetic-transcript-name').textContent, label);
    assert.equal(container.find('kinetic-skill-row-name').textContent, 'wiki-ingest', label);
    assert.ok(container.find('kinetic-skill-row'));
    const [link] = container.querySelectorAll('a.internal-link[data-tool-path]');
    assert.equal(link.getAttribute('data-href'), 'Kinetic/skills/wiki-ingest.md', label);
  }
  assert.equal(skillShown(skillRow({ status: 'failed', ending: 'failed', endingReason: 'skill not available' })).find('kinetic-transcript-error').textContent, 'skill not available');
});

test('skill row: a skill gone since shows the bare name, without a link', () => {
  for (const overrides of [{ skillNotePath: () => null }, {}]) {
    const container = skillShown(skillRow(), overrides);
    assert.equal(container.find('kinetic-skill-row-name').textContent, 'wiki-ingest');
    assert.equal(container.querySelectorAll('a.internal-link').length, 0);
  }
});

test('skill row: expanding shows no arguments or output, only why it failed; verbose too', () => {
  const loaded = skillShown(skillRow(), { verbose: true });
  rows(loaded)[0].click();
  assert.equal(loaded.find('kinetic-transcript-body').textContent, '');
  const failed = skillShown(skillRow({ status: 'failed', ending: 'failed', endingReason: 'skill not available', endingDetail: 'why not' }), { verbose: true });
  rows(failed)[0].click();
  assert.equal(failed.find('kinetic-transcript-body').textContent, 'ERRORwhy not');
});

test('tool row: a moved note shows its old place as text with its folder, no brackets and no link, given as a link or a path (vault-move-note 4.1, 6.5)', () => {
  for (const arg of ['[[Inbox/Plan]]', '[[Inbox/Plan|our plan]]', 'Inbox/Plan.md']) {
    const { ctx } = context({ notes: fakeNotes(['Projects/Roadmap.md'], { basePath: '/Users/me/Vault' }) });
    const container = new FakeElement();
    new TranscriptView(container, ctx).render([tool('n', { name: 'vault_move_note', title: undefined, summary: arg, mainArg: arg, mainArgIsPath: true })]);
    const row = rows(container)[0];
    assert.equal(row.find('kinetic-transcript-summary').textContent, 'Inbox/Plan', arg);
    assert.equal(row.querySelectorAll('a').length, 0, arg);
  }
});
