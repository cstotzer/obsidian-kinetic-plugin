// vault_read_note and vault_list_folder (src/core/vault-tools/read-tools.ts;
// design.md of vault-read-tools, Decisions 4–6 and 9) against the fake vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { vaultToolContext } = require('./helpers/vault-tool-context.cjs');

const { readNoteTool, listFolderTool, READ_MAX_CHARS, LIST_MAX_ENTRIES } = loadSource('core/vault-tools/read-tools.ts');

const REFUSAL = 'Not a user decision: the plugin refused this call because';
const lines = (n, f = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n');

function setup(options = {}) {
  const vault = options.vault ?? fakeVault({
    notes: {
      'Projects/Plan.md': '---\ntags: x\n---\n# Plan\nsecret plan text\n',
      'Projects/Long.md': lines(300),
      'Top.md': 'top',
      '.obsidian/notes.md': 'config',
      '.trash/old.md': 'old',
      'Empty.md': '',
    },
    files: ['Projects/photo.png', '.obsidian/app.json'],
  });
  const t = vaultToolContext({ vault, ...options });
  return { ...t, read: readNoteTool(t.ctx), list: listFolderTool(t.ctx) };
}

// ── vault_read_note ──────────────────────────────────────────────────────────

test('read: a whole note, frontmatter included, with a header of lines', async () => {
  const { read } = setup();
  const result = await read.handler({ path: 'Projects/Plan.md' }, { toolCallId: 'c' });
  assert.deepEqual(result, { ok: true, text: '[[Projects/Plan]] · lines 1–5 of 5\n---\ntags: x\n---\n# Plan\nsecret plan text' });
});

test('read: a line range of a 300-line note gives those 11 lines and the total', async () => {
  const { read } = setup();
  const result = await read.handler({ path: 'Projects/Long.md', start_line: 10, end_line: 20 }, { toolCallId: 'c' });
  const [header, ...body] = result.text.split('\n');
  assert.equal(header, '[[Projects/Long]] · lines 10–20 of 300');
  assert.equal(body.length, 11);
  assert.equal(body[0], 'line 10');
  assert.equal(body[10], 'line 20');
  const tail = await read.handler({ path: 'Projects/Long.md', start_line: 299, end_line: 900 }, { toolCallId: 'c' });
  assert.equal(tail.text.split('\n')[0], '[[Projects/Long]] · lines 299–300 of 300');
});

test('read: past 40,000 characters the read is cut at a line end, with "read on with start_line"', async () => {
  const line = 'x'.repeat(99); // 100 characters with its line break
  const vault = fakeVault({ notes: { 'Big.md': lines(1000, () => line) } });
  const { read } = setup({ vault });
  const result = await read.handler({ path: 'Big.md' }, { toolCallId: 'c' });
  const [header, ...body] = result.text.split('\n');
  assert.equal(READ_MAX_CHARS, 40_000);
  assert.equal(body.length, 400);
  assert.ok(body.join('\n').length <= READ_MAX_CHARS);
  assert.equal(header, '[[Big]] · lines 1–400 of 1000 · cut: read on with start_line 401');
  const next = await read.handler({ path: 'Big.md', start_line: 401 }, { toolCallId: 'c' });
  assert.match(next.text.split('\n')[0], /^\[\[Big\]\] · lines 401–800 of 1000 · cut: read on with start_line 801$/);
});

test('read: one line longer than the cap is cut inside the line, and the header says so', async () => {
  const vault = fakeVault({ notes: { 'One.md': `${'y'.repeat(50_000)}\nsecond` } });
  const { read } = setup({ vault });
  const result = await read.handler({ path: 'One.md' }, { toolCallId: 'c' });
  const [header, body] = result.text.split('\n');
  assert.equal(body.length, READ_MAX_CHARS);
  assert.equal(header, '[[One]] · lines 1–1 of 2 · line 1 is longer than 40000 characters and was cut · cut: read on with start_line 2');
});

test('read: an empty note', async () => {
  const { read } = setup();
  assert.deepEqual(await read.handler({ path: 'Empty.md' }, { toolCallId: 'c' }), { ok: true, text: '[[Empty]] · empty note (0 lines)' });
});

test('read: not found, a folder, and end_line before start_line are plain failures', async () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': 'x' }, folders: ['Folder.md'] });
  const { read } = setup({ vault });
  const missing = await read.handler({ path: 'Projects/Missing.md' }, { toolCallId: 'c' });
  assert.equal(missing.ok, false);
  assert.match(missing.forModel, /^Note not found: \[\[Projects\/Missing\]\]/);
  assert.equal(missing.reason, 'not found');
  const folder = await read.handler({ path: 'Folder.md' }, { toolCallId: 'c' });
  assert.equal(folder.reason, 'is a folder');
  assert.match(folder.forModel, /is a folder; use vault_list_folder/);
  const range = await read.handler({ path: 'Projects/Plan.md', start_line: 5, end_line: 2 }, { toolCallId: 'c' });
  assert.equal(range.reason, 'invalid arguments');
  for (const bad of [{ start_line: 0 }, { start_line: 1.5 }, { end_line: '3' }, { start_line: 9 }]) {
    const result = await read.handler({ path: 'Projects/Plan.md', ...bad }, { toolCallId: 'c' });
    assert.equal(result.reason, 'invalid arguments', JSON.stringify(bad));
  }
  for (const result of [missing, folder, range]) assert.ok(!result.forModel.startsWith('Not a user decision'), result.forModel);
});

test('refusals start with "Not a user decision: the plugin refused this call because"; each scope rule', async () => {
  const cases = [
    [{ path: 42 }, [], 'refused: type'],
    [{ path: '/etc/hosts' }, [], 'refused: absolute'],
    [{ path: '../secrets.md' }, [], 'refused: parent'],
    [{ path: '.obsidian/app.json' }, [], 'refused: config'],
    [{ path: '.trash/old.md' }, [], 'refused: trash'],
    [{ path: 'Projects/photo.png' }, [], 'refused: markdown'],
    [{ path: 'Top.md' }, ['Projects'], 'refused: allowed'],
    [{ path: 'Top.md' }, ['../outside'], 'refused: allowed'],
  ];
  for (const [args, folders, reason] of cases) {
    const { read, vault } = setup({ folders });
    const result = await read.handler(args, { toolCallId: 'c' });
    assert.equal(result.ok, false, JSON.stringify(args));
    assert.equal(result.reason, reason);
    assert.ok(result.forModel.startsWith(REFUSAL), result.forModel);
    assert.equal(vault.readCount, 0, 'a refused call reads nothing');
  }
  const config = await setup().read.handler({ path: '.obsidian/app.json' }, { toolCallId: 'c' });
  assert.equal(config.forModel, `${REFUSAL} the config folder \`.obsidian\` is not available to vault tools.`);

});

test('read: outside the allowed folders is refused by the scope, with its warn line and nothing read', async () => {
  const { read, vault, entries } = setup({ folders: ['Projects'] });
  const result = await read.handler({ path: 'Top.md' }, { toolCallId: 'c' });
  assert.equal(result.reason, 'refused: allowed');
  assert.ok(result.forModel.startsWith(REFUSAL), result.forModel);
  assert.equal(vault.readCount, 0);
  assert.deepEqual(entries.filter((e) => e.level === 'warn').map((e) => e.text), ['Path refused (allowed): vault_read_note Top.md']);
});

test('read and list succeed with note changes off and log no toggle line (vault-write-toggle)', async () => {
  const { read, list, entries } = setup({ enabled: false });
  assert.equal((await read.handler({ path: 'Top.md' }, { toolCallId: 'c' })).ok, true);
  assert.equal((await list.handler({ path: 'Projects' }, { toolCallId: 'c' })).ok, true);
  assert.deepEqual(entries.filter((e) => e.level === 'warn'), []);
  assert.ok(!entries.some((e) => /note changes|vault tools are off/.test(e.text)));
});

test('read: a read that throws fails with "failed inside the plugin", logs an error, and never throws', async () => {
  const { read, vault, entries } = setup();
  vault.failRead = new Error('disk gone');
  const result = await read.handler({ path: 'Top.md' }, { toolCallId: 'c' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'failed inside the plugin');
  assert.match(result.forModel, /failed inside the plugin/);
  const errors = entries.filter((e) => e.level === 'error');
  assert.equal(errors.length, 1);
  assert.match(errors[0].text, /Reading Top\.md failed/);
  assert.match(errors[0].text, /disk gone/);
});

test('read: Windows-style paths are normalized', async () => {
  const { read } = setup();
  const result = await read.handler({ path: 'Projects\\Plan.md' }, { toolCallId: 'c' });
  assert.equal(result.ok, true);
  assert.match(result.text, /^\[\[Projects\/Plan\]\] · /);
});

// ── vault_list_folder ────────────────────────────────────────────────────────

test('list: the root, folders first, without the config folder, .trash and non-Markdown files', async () => {
  const vault = fakeVault({
    notes: { 'b.md': '', 'A.md': '', 'Zeta/x.md': '', 'alpha/y.md': '', '.obsidian/n.md': '', '.trash/t.md': '' },
    files: ['image.png', 'alpha/pic.jpg'],
  });
  const { list } = setup({ vault });
  for (const args of [{}, { path: '' }, undefined]) {
    const result = await list.handler(args, { toolCallId: 'c' });
    assert.deepEqual(result, { ok: true, text: '/\nalpha/\nZeta/\n[[A]]\n[[b]]' });
  }
  const sub = await list.handler({ path: 'alpha' }, { toolCallId: 'c' });
  assert.equal(sub.text, 'alpha/\n[[alpha/y]]');
});

test('list: the 500-entry cap names how many were left out', async () => {
  const notes = {};
  for (let i = 0; i < 520; i++) notes[`Many/n${String(i).padStart(3, '0')}.md`] = '';
  const { list } = setup({ vault: fakeVault({ notes }) });
  const result = await list.handler({ path: 'Many' }, { toolCallId: 'c' });
  const out = result.text.split('\n');
  assert.equal(LIST_MAX_ENTRIES, 500);
  assert.equal(out.length, 1 + 500 + 1);
  assert.equal(out.at(-1), '… and 20 more');
});

test('list: with Projects/Work allowed, the root shows only Projects/, Projects only Work/, no notes beside them', async () => {
  const vault = fakeVault({ notes: { 'Top.md': '', 'Journal/j.md': '', 'Projects/Plan.md': '', 'Projects/Work/w.md': '', 'Projects/Other/o.md': '' } });
  const { list } = setup({ vault, folders: ['Projects/Work'] });
  assert.equal((await list.handler({}, { toolCallId: 'c' })).text, '/\nProjects/');
  assert.equal((await list.handler({ path: 'Projects' }, { toolCallId: 'c' })).text, 'Projects/\nProjects/Work/');
  assert.equal((await list.handler({ path: 'Projects/Work' }, { toolCallId: 'c' })).text, 'Projects/Work/\n[[Projects/Work/w]]');
  assert.equal((await list.handler({ path: 'Journal' }, { toolCallId: 'c' })).reason, 'refused: allowed');
});

test('list: a missing folder and a note are plain failures', async () => {
  const { list } = setup();
  const missing = await list.handler({ path: 'Nope' }, { toolCallId: 'c' });
  assert.equal(missing.reason, 'not found');
  assert.ok(!missing.forModel.startsWith('Not a user decision'));
  assert.equal((await list.handler({ path: 'Top.md' }, { toolCallId: 'c' })).reason, 'is a note');
});

// ── Log lines ────────────────────────────────────────────────────────────────

test('log: reads and lists at debug with path, counts and duration, refusals at warn with rule, tool and path; never note text', async () => {
  const { read, list, entries, clock, logText } = setup();
  const pending = read.handler({ path: 'Projects/Plan.md' }, { toolCallId: 'c' });
  clock.now += 7;
  await pending;
  await list.handler({ path: 'Projects' }, { toolCallId: 'c' });
  await read.handler({ path: '.obsidian/app.json' }, { toolCallId: 'c' });
  await read.handler({ path: 'Projects/Missing.md' }, { toolCallId: 'c' });
  const debug = entries.filter((e) => e.level === 'debug').map((e) => e.text);
  assert.match(debug[0], /^vault_read_note Projects\/Plan\.md: lines 1–5 of 5, \d+ characters, \d+ ms$/);
  assert.match(debug[1], /^vault_list_folder Projects: 0 folders, 2 notes, \d+ ms$/);
  assert.equal(debug[2], 'vault_read_note: not found');
  const warn = entries.filter((e) => e.level === 'warn').map((e) => e.text);
  assert.deepEqual(warn, ['Path refused (config): vault_read_note .obsidian/app.json']);
  assert.ok(entries.every((e) => e.source === 'vault-tools'));
  assert.ok(!/secret plan text|# Plan|tags: x/.test(logText()), 'no note text');
});

// tool-block-outcomes, Decision 7: a refusal is marked, so its block shows as refused, not failed.
test('every result built with refusal() carries refused: true and a reason starting "refused: "; plain failures do not', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const results = loadSource('core/vault-tools/results.ts');
  const refusals = [
    ...['config', 'trash', 'outside', 'allowed', 'invalid'].map((rule) => results.scopeRefused(rule, 'x')),
    results.NOTE_CHANGES_OFF,
    results.refused('anything', 'y'),
  ];
  for (const r of refusals) {
    assert.ok(r.forModel.startsWith(REFUSAL), r.reason);
    assert.equal(r.refused, true, r.reason);
    assert.match(r.reason, /^refused: /);
  }
  assert.equal(results.NOTE_CHANGES_OFF.reason, 'refused: note changes off');
  assert.equal('NO_APPROVED_CHANGE' in results, false);
  assert.equal('noteChanged' in results, false);
  assert.equal(results.NOTE_CHANGES_OFF.forModel, 'Not a user decision: the plugin refused this call because changing notes is turned off in the plugin settings.');
  assert.equal('TURNED_OFF' in results, false);
  const plain = [results.noteNotFound('a'), results.folderNotFound('a'), results.isAFolder('a'), results.isANote('a'),
    results.invalidArguments('x'), results.readFailed('a'), results.writeFailed('a')];
  for (const r of plain) {
    assert.equal('refused' in r, false, r.reason);
    assert.ok(!r.forModel.startsWith(REFUSAL), r.reason);
  }
  // Every refusal() in results.ts goes through refused(): its one use is there.
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'vault-tools', 'results.ts'), 'utf8');
  assert.equal(source.match(/forModel: refusal\(/g).length, 1);
  assert.equal(source.match(/refusal\(/g).length, 2, 'the definition and its one use in refused()');
});

// ── Links (note-link-tools 4.1, 4.2) ─────────────────────────────────────────

const linkVault = (extra = {}) => fakeVault({
  notes: {
    'Projects/Plan.md': ['# Plan', 'intro', '## Goals', 'goal one', 'goal two', '### Detail', 'detail', '## Risks', 'risk one'].join('\n'),
    'Projects/Empty.md': '',
    'Diary/Day.md': 'dear diary',
  },
  files: ['Attachments/photo.png'],
  headings: { 'Projects/Plan.md': [
    { text: 'Plan', level: 1, line: 1 }, { text: 'Goals', level: 2, line: 3 }, { text: 'Detail', level: 3, line: 6 }, { text: 'Risks', level: 2, line: 8 },
  ] },
  ...extra,
});
const readCall = (read, args) => read.handler(args, { toolCallId: 'c' });

test('read by link: [[Plan]], bare Plan and [[Plan|x]] give the note; the header names path and link', async () => {
  const { read } = setup({ vault: linkVault() });
  for (const path of ['[[Plan]]', 'Plan', '[[Plan|the plan]]', '![[Plan]]']) {
    const result = await readCall(read, { path });
    assert.equal(result.ok, true, path);
    assert.equal(result.text.split('\n')[0], '[[Projects/Plan]] · lines 1–9 of 9', path);
  }
  assert.equal((await readCall(read, { path: '[[Projects/Plan]]' })).ok, true);
});

test('read: the header names path and link for a path read too, and shows Folder/Note for two notes of a name', async () => {
  const vault = fakeVault({ notes: { 'A/Twin.md': 'a', 'B/Twin.md': 'b' } });
  const { read } = setup({ vault });
  assert.equal((await readCall(read, { path: 'A/Twin.md' })).text, '[[A/Twin]] · lines 1–1 of 1\na');
  assert.equal((await readCall(read, { path: '[[B/Twin]]' })).text, '[[B/Twin]] · lines 1–1 of 1\nb');
});

test('read: an empty note by link', async () => {
  const { read } = setup({ vault: linkVault() });
  assert.equal((await readCall(read, { path: '[[Empty]]' })).text, '[[Projects/Empty]] · empty note (0 lines)');
});

test('read: a link that fits two notes says so, names the note read and the other', async () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': 'p', 'Archive/Plan.md': 'a' }, links: { Plan: 'Projects/Plan.md' } });
  const { read } = setup({ vault });
  const result = await readCall(read, { path: '[[Plan]]' });
  assert.equal(result.text, '[[Projects/Plan]] · lines 1–1 of 1 · [[Plan]] fits 2 notes; this is the one Obsidian opens; others: [[Archive/Plan]]\np');
  const scoped = setup({ vault, folders: ['Projects'] });
  const inScope = await readCall(scoped.read, { path: '[[Plan]]' });
  assert.ok(!inScope.text.includes('Archive'), 'the other note is outside the scope');
  assert.ok(!inScope.text.includes('fits'));
});

test('read: a link to nothing fails "No note found for [[X]]" and a link outside the scope is refused without its path', async () => {
  const { read, vault } = setup({ vault: linkVault(), folders: ['Projects'] });
  const missing = await readCall(read, { path: '[[Missing]]' });
  assert.equal(missing.reason, 'not found');
  assert.match(missing.forModel, /^No note found for \[\[Missing\]\]\./);
  const outside = await readCall(read, { path: '[[Day]]' });
  assert.equal(outside.reason, 'refused: allowed');
  assert.ok(!outside.forModel.includes('Diary/Day.md'));
  assert.match(outside.forModel, /\[\[Day\]\] names a note outside the folders the user allows/);
  assert.equal(vault.readCount, 0);
});

test('read: a link to a file that is not a note is refused as not Markdown', async () => {
  const { read } = setup({ vault: linkVault() });
  assert.equal((await readCall(read, { path: '[[photo.png]]' })).reason, 'refused: markdown');
});

test('read: the description and parameter give the note as a full-folder link, with no .md example', () => {
  const { read } = setup();
  assert.match(read.description, /`\[\[Projects\/Plan\]\]`/);
  assert.match(read.description, /`\[\[Projects\/Plan#Goals\]\]`/);
  assert.match(read.parameters.properties.path.description, /`\[\[Projects\/Plan\]\]`/);
  assert.ok(!/\.md/.test(read.description), read.description);
  assert.ok(!/\.md/.test(read.parameters.properties.path.description));
  assert.ok(!/\[\[Plan\]\]/.test(read.description), 'no bare-name example');
});

test('read a heading link: only the section, with the note\'s line numbers and total', async () => {
  const { read, entries } = setup({ vault: linkVault() });
  const goals = await readCall(read, { path: '[[Plan#Goals]]' });
  assert.equal(goals.text, '[[Projects/Plan#Goals]] · section lines 3–7 of 9\n## Goals\ngoal one\ngoal two\n### Detail\ndetail');
  const detail = await readCall(read, { path: 'Plan#Detail' });
  assert.equal(detail.text, '[[Projects/Plan#Detail]] · section lines 6–7 of 9\n### Detail\ndetail');
  const last = await readCall(read, { path: '[[Plan#Risks|risks]]' });
  assert.equal(last.text, '[[Projects/Plan#Risks]] · section lines 8–9 of 9\n## Risks\nrisk one');
  assert.ok(entries.some((e) => /^vault_read_note Projects\/Plan\.md: section lines 3–7 of 9, \d+ characters, \d+ ms$/.test(e.text)));
});

test('read a heading link: start_line and end_line narrow the section; outside it is invalid', async () => {
  const { read } = setup({ vault: linkVault() });
  const narrowed = await readCall(read, { path: '[[Plan#Goals]]', start_line: 4, end_line: 5 });
  assert.equal(narrowed.text, '[[Projects/Plan#Goals]] · section lines 4–5 of 9\ngoal one\ngoal two');
  for (const bad of [{ start_line: 1 }, { start_line: 8 }, { end_line: 8 }, { end_line: 2 }]) {
    const result = await readCall(read, { path: '[[Plan#Goals]]', ...bad });
    assert.equal(result.reason, 'invalid arguments', JSON.stringify(bad));
    assert.match(result.forModel, /the section, which runs from line 3 to line 7/);
  }
  assert.match((await readCall(read, { path: '[[Plan#Goals]]', start_line: 1 })).forModel, /start_line \(1\) is before the section/);
});

test('read a heading link: the cap and "read on" stop at the section\'s end', async () => {
  const line = 'x'.repeat(99);
  const body = Array.from({ length: 700 }, () => line);
  const text = ['# Top', '## Big', ...body, '## After', 'tail'].join('\n');
  const vault = fakeVault({ notes: { 'Big.md': text }, headings: { 'Big.md': [{ text: 'Top', level: 1, line: 1 }, { text: 'Big', level: 2, line: 2 }, { text: 'After', level: 2, line: 703 }] } });
  const { read } = setup({ vault });
  const first = await readCall(read, { path: '[[Big#Big]]' });
  const header = first.text.split('\n')[0];
  assert.match(header, /^\[\[Big#Big\]\] · section lines 2–\d+ of 704 · cut: read on with start_line \d+$/);
  const resume = Number(header.match(/start_line (\d+)$/)[1]);
  const rest = await readCall(read, { path: '[[Big#Big]]', start_line: resume });
  const tail = rest.text.split('\n');
  assert.match(tail[0], /section lines \d+–702 of 704$/);
  assert.ok(!rest.text.includes('## After'), 'the section ends before the next heading');
});

test('read a heading link: a missing heading lists the headings; none, 3 and 60 headings', async () => {
  const { read } = setup({ vault: linkVault() });
  const missing = await readCall(read, { path: '[[Plan#Budget]]' });
  assert.equal(missing.reason, 'heading not found');
  assert.equal(missing.forModel, 'Heading not found in [[Projects/Plan]]: [[Plan#Budget]]. Its headings: # Plan, ## Goals, ### Detail, ## Risks');
  assert.ok(!missing.forModel.startsWith('Not a user decision'));
  const none = await readCall(read, { path: '[[Day#Budget]]' });
  assert.equal(none.forModel, 'Heading not found in [[Diary/Day]]: [[Day#Budget]]. It has no headings.');
  const many = fakeVault({ notes: { 'Many.md': 'x' }, headings: { 'Many.md': Array.from({ length: 60 }, (_, i) => ({ text: `H${i + 1}`, level: 2, line: i + 1 })) } });
  const result = await readCall(setup({ vault: many }).read, { path: '[[Many#Nope]]' });
  assert.match(result.forModel, /## H1, ## H2,/);
  assert.match(result.forModel, /## H50 and 10 more$/);
  assert.ok(!result.forModel.includes('H51'));
});

test('read a heading link: a block link fails with its reason and reads nothing', async () => {
  const { read, vault } = setup({ vault: linkVault() });
  const result = await readCall(read, { path: '[[Plan#^abc123]]' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'block link');
  assert.equal(result.forModel, 'Block links (`#^id`) are not supported; read [[Plan]] without the block.');
  assert.equal(vault.readCount, 0);
});

test('read a heading link: an invalid link name is invalid arguments', async () => {
  const { read } = setup({ vault: linkVault() });
  assert.equal((await readCall(read, { path: '[[#Goals]]' })).reason, 'invalid arguments');
});

test('log: a read by link logs the note part only, at debug; a refused link at warn with both paths', async () => {
  const { read, entries, logText } = setup({ vault: linkVault(), folders: ['Projects'] });
  await readCall(read, { path: '[[Plan#Goals|my goals]]' });
  await readCall(read, { path: '[[Day]]' });
  assert.ok(entries.some((e) => e.level === 'debug' && e.text === 'Link resolved: vault_read_note [[Plan#…]] → Projects/Plan.md'));
  assert.deepEqual(entries.filter((e) => e.level === 'warn').map((e) => e.text), ['Path refused (allowed): vault_read_note [[Day]] → Diary/Day.md']);
  assert.ok(!/my goals/.test(logText()));
  assert.ok(!/Goals/.test(logText().replace(/## Goals/g, '')), 'no heading text in a log line');
});

test('list: notes show as full-folder links, folders stay as paths; the description says so', async () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': '', 'Projects/Work/Twin.md': '', 'Projects/Twin.md': '' } });
  const { list } = setup({ vault });
  assert.equal((await list.handler({ path: 'Projects' }, { toolCallId: 'c' })).text, 'Projects/\nProjects/Work/\n[[Projects/Plan]]\n[[Projects/Twin]]');
  assert.match(list.description, /notes as links from the vault root, e\.g\. `\[\[Projects\/Plan\]\]`/);
  assert.match(list.description, /folders as full vault paths ending in `\/`/);
  assert.ok(!/\.md/.test(list.description), list.description);
});

test('baseline: a root listing with the config folder, .trash and an ordinary folder side by side lists only the ordinary one (instruction-notes 1.1)', async () => {
  const vault = fakeVault({ notes: { '.obsidian/n.md': '', '.trash/t.md': '', 'Projects/p.md': '' } });
  const { list, entries } = setup({ vault });
  assert.equal((await list.handler({}, { toolCallId: 'c' })).text, '/\nProjects/');
  assert.deepEqual(entries.filter((e) => e.level === 'warn'), [], 'a hidden child is left out without a log line');
});

// ── instruction-notes 2.2: the Kinetic folder ────────────────────────────────

const KINETIC_VAULT = () => fakeVault({
  notes: {
    'Projects/Plan.md': 'plan',
    'Kinetic/instructions/House rules.md': 'rules',
    'Kinetic/agents/Writer.md': 'writer',
    'AGENTS.md': 'agents',
  },
});

test('kinetic: read and a listing inside the folder are refused with the folder named and the hint; nothing is read', async () => {
  const { read, list, vault } = setup({ vault: KINETIC_VAULT() });
  const result = await read.handler({ path: 'Kinetic/instructions/House rules.md' }, { toolCallId: 'c' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'refused: kinetic folder');
  assert.equal(result.forModel, `${REFUSAL} \`Kinetic\` holds the user's agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders".`);
  assert.equal(vault.readCount, 0);
  const listed = await list.handler({ path: 'Kinetic' }, { toolCallId: 'c' });
  assert.equal(listed.reason, 'refused: kinetic folder');
});

test('kinetic: the refusal logs at debug, not at warn; the config-folder refusal still warns', async () => {
  const { read, entries } = setup({ vault: KINETIC_VAULT() });
  await read.handler({ path: 'Kinetic/instructions/House rules.md' }, { toolCallId: 'c' });
  assert.deepEqual(entries.filter((e) => e.level === 'warn'), []);
  assert.deepEqual(entries.filter((e) => e.level === 'debug' && /Path refused/.test(e.text)).map((e) => [e.source, e.text]), [['vault-tools', 'Path refused (kinetic folder): vault_read_note Kinetic/instructions/House rules.md']]);
  await read.handler({ path: '.obsidian/app.json' }, { toolCallId: 'c' });
  assert.deepEqual(entries.filter((e) => e.level === 'warn').map((e) => e.text), ['Path refused (config): vault_read_note .obsidian/app.json']);
});

test('kinetic: a link to a note in the folder is refused with the folder named, not the note, and logged at debug (instruction-notes verify 6.5)', async () => {
  const { read, entries } = setup({ vault: KINETIC_VAULT() });
  const result = await read.handler({ path: '[[House rules]]' }, { toolCallId: 'c' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'refused: kinetic folder');
  assert.equal(result.forModel, `${REFUSAL} \`Kinetic\` holds the user's agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders".`);
  assert.deepEqual(entries.filter((e) => e.level === 'warn'), []);
  assert.deepEqual(entries.filter((e) => /Path refused/.test(e.text)).map((e) => [e.level, e.text]), [['debug', 'Path refused (kinetic folder): vault_read_note [[House rules]] → Kinetic/instructions/House rules.md']]);
});

test('kinetic: the root listing leaves the folder out without a log line; root AGENTS is listed and readable', async () => {
  const { read, list, entries } = setup({ vault: KINETIC_VAULT() });
  assert.equal((await list.handler({}, { toolCallId: 'c' })).text, '/\nProjects/\n[[AGENTS]]');
  assert.deepEqual(entries.filter((e) => /refused/.test(e.text)), []);
  assert.equal((await read.handler({ path: 'AGENTS.md' }, { toolCallId: 'c' })).ok, true);
});

test('kinetic: empty "Allowed folders" still hides it; Kinetic/instructions alone opens that part and keeps Projects readable', async () => {
  const { read, list } = setup({ vault: KINETIC_VAULT(), folders: ['Kinetic/instructions'] });
  assert.equal((await read.handler({ path: 'Kinetic/instructions/House rules.md' }, { toolCallId: 'c' })).ok, true);
  assert.equal((await read.handler({ path: 'Projects/Plan.md' }, { toolCallId: 'c' })).ok, true);
  const agents = await read.handler({ path: 'Kinetic/agents/Writer.md' }, { toolCallId: 'c' });
  assert.equal(agents.reason, 'refused: allowed');
  assert.match(agents.forModel, /outside the folders the user allows: `Kinetic\/instructions`/);
  assert.equal((await list.handler({}, { toolCallId: 'c' })).text, '/\nKinetic/\nProjects/\n[[AGENTS]]');
  assert.equal((await list.handler({ path: 'Kinetic' }, { toolCallId: 'c' })).text, 'Kinetic/\nKinetic/instructions/');
});

test('kinetic: Projects plus Kinetic/instructions reads the instructions and refuses Archive', async () => {
  const vault = fakeVault({ notes: { 'Projects/Plan.md': '', 'Archive/Old.md': '', 'Kinetic/instructions/House rules.md': 'r' } });
  const { read } = setup({ vault, folders: ['Projects', 'Kinetic/instructions'] });
  assert.equal((await read.handler({ path: 'Kinetic/instructions/House rules.md' }, { toolCallId: 'c' })).ok, true);
  assert.equal((await read.handler({ path: 'Archive/Old.md' }, { toolCallId: 'c' })).reason, 'refused: allowed');
});

test('kinetic: listing Kinetic/agents is refused by the kinetic folder rule and the note in it is not read (vault-agents 1.1)', async () => {
  const { read, list, vault } = setup({ vault: KINETIC_VAULT() });
  assert.equal((await list.handler({ path: 'Kinetic/agents' }, { toolCallId: 'c' })).reason, 'refused: kinetic folder');
  assert.equal((await read.handler({ path: 'Kinetic/agents/Writer.md' }, { toolCallId: 'c' })).reason, 'refused: kinetic folder');
  assert.equal(vault.readCount, 0);
});

test('kinetic: another Kinetic folder moves the rule', async () => {
  const vault = fakeVault({ notes: { 'Kinetic/Notes.md': 'n', 'Config/Agent/instructions/Rules.md': 'r' } });
  const { read, kinetic } = setup({ vault });
  kinetic.value = 'Config/Agent';
  assert.equal((await read.handler({ path: 'Kinetic/Notes.md' }, { toolCallId: 'c' })).ok, true);
  assert.equal((await read.handler({ path: 'Config/Agent/instructions/Rules.md' }, { toolCallId: 'c' })).reason, 'refused: kinetic folder');
});

test('kinetic: a link to a note in the folder is refused too', async () => {
  const { read } = setup({ vault: KINETIC_VAULT() });
  const result = await read.handler({ path: '[[House rules]]' }, { toolCallId: 'c' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'refused: kinetic folder');
});

// ── The selected agent's folders (agent-scopes 2.2) ──────────────────────────

const { VaultTools } = loadSource('core/vault-tools/service.ts');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const curator = { name: 'wiki-curator', read: ['Wiki/test'], write: null };
function agentSetup(agent = curator, allowed = []) {
  const vault = fakeVault({ notes: { 'Wiki/test/a.md': 'alpha', 'Wiki/other/b.md': 'alpha', 'Projects/Plan.md': 'alpha' } });
  const { logger, entries } = recordingLogger();
  const service = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: true, vaultToolsFolders: allowed, vaultWritableFolders: [] }), now: () => 0, yieldNow: async () => {} });
  const tool = (name) => service.tools(agent).find((t) => t.name === name);
  const run = (name, args) => tool(name).handler(args, { toolCallId: 'c' });
  return { vault, entries, service, run };
}

test('agent read: a read outside is refused with the rule and the text; search and listings stay inside', async () => {
  const t = agentSetup();
  const refused = await t.run('vault_read_note', { path: 'Projects/Plan.md' });
  assert.equal(refused.reason, 'refused: agent read');
  assert.equal(refused.forModel, `${REFUSAL} [[Projects/Plan]] is outside the folders the agent \`wiki-curator\` reads: \`Wiki/test\`. The user can change them in the agent note's \`kinetic-read\`.`);
  assert.equal((await t.run('vault_read_note', { path: 'Wiki/test/a.md' })).ok, true);
  const search = await t.run('vault_search_notes', { query: 'alpha' });
  assert.match(search.text, /\[\[Wiki\/test\/a\]\]/);
  assert.doesNotMatch(search.text, /other|Projects/);
  assert.equal((await t.run('vault_list_folder', { path: '' })).text, '/\nWiki/');
  assert.equal((await t.run('vault_list_folder', { path: 'Wiki' })).text, 'Wiki/\nWiki/test/');
  assert.ok(t.entries.some((e) => e.level === 'warn' && e.text === 'Path refused (agent read): vault_read_note Projects/Plan.md (agent wiki-curator)'), t.entries.map((e) => e.text).join('\n'));
});

test('agent read: a link resolving outside names the link, never the path', async () => {
  const t = agentSetup();
  const refused = await t.run('vault_read_note', { path: '[[Plan]]' });
  assert.equal(refused.reason, 'refused: agent read');
  assert.match(refused.forModel, /\[\[Plan\]\] is outside the folders the agent `wiki-curator` reads/);
  assert.doesNotMatch(refused.forModel, /Projects/);
});

test('agent read: every entry ignored refuses a search and a listing as a whole', async () => {
  const t = agentSetup({ name: 'wiki-curator', read: ['Wiki'], write: null }, ['Projects']);
  for (const [name, args] of [['vault_read_note', { path: 'Projects/Plan.md' }], ['vault_search_notes', { query: 'alpha' }], ['vault_list_folder', { path: '' }]]) {
    const result = await t.run(name, args);
    assert.equal(result.reason, 'refused: agent read', name);
    assert.match(result.forModel, /every folder in the agent `wiki-curator`'s `kinetic-read` is ignored, so it can read no note/);
  }
});
