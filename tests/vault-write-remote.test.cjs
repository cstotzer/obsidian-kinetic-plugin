// The write tools and the rule for remote content (agent-note-remote-images, design.md D1, D9, tasks 3.1 and 3.2,
// ADR 0052): create, edit and append write the text the step returns, record it, review it and say what changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { VaultTools } = loadSource('core/vault-tools/service.ts');

const PREFIX = 'Not a user decision: the plugin refused this call because ';
const U = 'https://cdn.example.com/secret-sales.png';
const PLAN = '# Plan\nChart: none\n';

function setup({ notes = { 'VT/Plan.md': PLAN } } = {}) {
  const vault = fakeVault({ notes });
  const { logger, entries } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: [] };
  const tools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  const tool = (name) => tools.tools().find((t) => t.name === name);
  const run = (name, args, id = 'c1') => tool(name).handler(args, { toolCallId: id });
  return { vault, entries, tools, tool, run, logText: () => entries.map((e) => `${e.level} ${e.text}`).join('\n') };
}

const edit = (t, newText, id) => t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'Chart: none', new_text: newText }, id);

test('edit: an image from the web is written as a link, journaled and reviewed as written, and the result says so', async () => {
  const t = setup();
  t.tools.reviews.bind('c1', 'conv', 't1');
  const result = await edit(t, `Chart: ![Sales](${U})`);
  assert.equal(result.ok, true);
  const written = `# Plan\nChart: [Sales (cdn.example.com)](${U})\n`;
  assert.equal(t.vault.textOf('VT/Plan.md'), written);
  assert.deepEqual(result.applied, { path: 'VT/Plan.md', before: PLAN, after: written });
  assert.equal(t.tools.journal.entryFor('c1').after, written);
  assert.match(result.text, /Changed so that the note loads nothing from the web: 1 image was written as a link\. The note's text differs there from what you sent; read the note before you edit those places\./);
  assert.match(t.entries.find((e) => e.level === 'info').text, /^Write applied: vault_edit_note VT\/Plan\.md \(\d+ → \d+ characters, 1 remote piece changed\)$/);
  assert.deepEqual(t.tools.reviews.list('conv').map((r) => r.path), ['VT/Plan.md']);
});

test('create: two images and a formula; the result counts them; the note holds the changed text', async () => {
  const t = setup();
  const result = await t.run('vault_create_note', { path: 'VT/New.md', content: `![A](${U}) ![B](${U}2)\n\nThe salt $\\ce{NaCl}$ dissolves` });
  assert.equal(result.ok, true);
  assert.equal(t.vault.textOf('VT/New.md'), `[A (cdn.example.com)](${U}) [B (cdn.example.com)](${U}2)\n\nThe salt \`$\\ce{NaCl}$\` dissolves`);
  assert.match(result.text, /2 images were written as links and 1 formula as code\./);
  assert.equal(result.applied.after, t.vault.textOf('VT/New.md'));
  assert.match(t.logText(), /3 remote pieces changed/);
});

test('append: the text goes through the step; a write that adds only HTML with an address is changed', async () => {
  const t = setup();
  const result = await t.run('vault_append_note', { path: 'VT/Plan.md', content: `<img src="${U}" alt="Chart">` });
  assert.equal(result.ok, true);
  assert.equal(t.vault.textOf('VT/Plan.md'), `# Plan\nChart: none\n<a href="${U}">Chart (cdn.example.com)</a>\n`);
  assert.match(result.text, /1 HTML element was written as a link or text\./);
});

test('nothing changed, nothing said: the result is as before', async () => {
  const t = setup();
  const result = await edit(t, 'Chart: ![[chart.png]] ![a](Assets/a.png) [l](https://example.com) `![x](https://x.example/a.png)`');
  assert.equal(result.ok, true);
  assert.doesNotMatch(result.text, /Changed so that/);
  assert.doesNotMatch(t.logText(), /remote piece/);
});

test('edit: an exclamation mark before the user\'s reference link writes nothing and is refused as remote content', async () => {
  const note = '# Plan\n[Sales][1]\n\n[1]: https://cdn.example.com/sales.png\n';
  const t = setup({ notes: { 'VT/Plan.md': note } });
  t.tools.reviews.bind('c1', 'conv', 't1');
  const result = await t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: '[Sales][1]', new_text: '![Sales][1]' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'refused: remote content');
  assert.ok(result.forModel.startsWith(PREFIX));
  assert.match(result.forModel, /the change would only have made the note load content from the web, so nothing was written and the note is unchanged/);
  assert.equal(t.vault.textOf('VT/Plan.md'), note);
  assert.deepEqual(t.vault.writes, []);
  assert.equal(t.tools.journal.size, 0);
  assert.deepEqual(t.tools.reviews.list('conv'), []);
  assert.match(t.logText(), /warn Write refused \(remote content\): vault_edit_note VT\/Plan\.md/);
});

test('an image made by two writes: the second completes a reference of the first', async () => {
  const t = setup();
  await t.run('vault_append_note', { path: 'VT/Plan.md', content: '![Sales][1]' }, 'a1');
  assert.equal(t.vault.textOf('VT/Plan.md'), '# Plan\nChart: none\n![Sales][1]\n');
  await t.run('vault_append_note', { path: 'VT/Plan.md', content: `[1]: ${U}` }, 'a2');
  assert.equal(t.vault.textOf('VT/Plan.md'), `# Plan\nChart: none\n[Sales][1]\n[1]: ${U}\n`);
  assert.equal(t.tools.journal.entryFor('a2').before.includes('![Sales][1]'), true, 'the second write\'s before is the first write\'s result');
});

test('transform may run its function more than once: the last run counts and the log counts once', async () => {
  const t = setup();
  const original = t.vault.transform;
  t.vault.transform = async (path, fn) => {
    fn(t.vault.textOf(path));
    return original(path, fn);
  };
  const result = await edit(t, `Chart: ![Sales](${U})`);
  assert.equal(result.ok, true);
  assert.equal(t.entries.filter((e) => e.level === 'info' && /remote piece/.test(e.text)).length, 1);
  assert.match(result.text, /1 image was written as a link/);
});

test('several writes to one note in one step: each is judged against the note as the one before left it', async () => {
  const t = setup();
  const [a, b] = await Promise.all([
    t.run('vault_append_note', { path: 'VT/Plan.md', content: `![One](${U})` }, 'w1'),
    t.run('vault_append_note', { path: 'VT/Plan.md', content: `![Two](${U}2)` }, 'w2'),
  ]);
  assert.equal(a.ok && b.ok, true);
  assert.equal(t.vault.textOf('VT/Plan.md'), `# Plan\nChart: none\n[One (cdn.example.com)](${U})\n[Two (cdn.example.com)](${U}2)\n`);
});

test('too large only after the change: the size of the written text counts', async () => {
  const filler = 'x'.repeat(999_960);
  const t = setup({ notes: { 'VT/Big.md': `${filler}Chart: none` } });
  const result = await t.run('vault_edit_note', { path: 'VT/Big.md', old_text: 'Chart: none', new_text: '![](https://cdn.example.com/a.png)' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'refused: too large');
  assert.equal(t.vault.textOf('VT/Big.md'), `${filler}Chart: none`);
});

test('a failing port writes nothing and records nothing (the step itself is covered by the unit test of its limit)', async () => {
  const t = setup();
  t.vault.failWrite = new Error('disk');
  const result = await edit(t, `Chart: ![Sales](${U})`);
  assert.equal(result.ok, false);
  assert.equal(t.tools.journal.size, 0);
  assert.ok(!t.logText().includes('cdn.example.com'));
});

test('the list of write tools by their rules: each one but vault_move_note writes through the step', async () => {
  const t = setup();
  const checks = {
    vault_create_note: (id) => t.run('vault_create_note', { path: 'VT/Listed.md', content: `![a](${U})` }, id),
    vault_edit_note: (id) => t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'Chart: none', new_text: `![a](${U})` }, id),
    vault_append_note: (id) => t.run('vault_append_note', { path: 'VT/Plan.md', content: `![b](${U}2)` }, id),
  };
  const EXCEPTION = 'vault_move_note'; // moves a note and writes no text
  for (const tool of t.tools.tools().filter((x) => x.access === 'write')) {
    if (tool.name === EXCEPTION) continue;
    assert.ok(checks[tool.name], `${tool.name} is a write tool without a test of the step`);
    const result = await checks[tool.name](`id-${tool.name}`);
    assert.equal(result.ok, true, tool.name);
    assert.match(result.applied.after, /\[a \(cdn\.example\.com\)\]|\[b \(cdn\.example\.com\)\]/, `${tool.name} writes the changed text`);
    assert.doesNotMatch(result.applied.after, /!\[/, tool.name);
  }
});

test('no log line holds an address, a host, an alternative text or a formula, also when a write is refused', async () => {
  const t = setup();
  await edit(t, `Chart: ![Quarterly sales](${U})`);
  await t.run('vault_create_note', { path: 'VT/F.md', content: 'Salt $\\ce{NaCl}$ and <img src="https://cdn.example.com/h.png" alt="Hidden alt">' });
  await t.run('vault_edit_note', { path: 'VT/F.md', old_text: 'Salt', new_text: 'Salt\n\n![Sales][1]\n\n[1]: https://cdn.example.com/r.png' });
  const log = t.logText();
  for (const secret of ['cdn.example.com', 'secret-sales', 'Quarterly', 'NaCl', 'Hidden alt', 'h.png', 'r.png', 'Sales']) assert.ok(!log.includes(secret), `${secret} in the log: ${log}`);
});

test('the three descriptions say what becomes of remote content', () => {
  const t = setup();
  for (const name of ['vault_create_note', 'vault_edit_note', 'vault_append_note']) {
    assert.match(t.tool(name).description, /Images from the web and embeds of bases are written as links, and other content that would load from the web, or a formula with unusual commands, as text or code\./, name);
  }
  assert.doesNotMatch(t.tool('vault_move_note').description, /Images from the web/);
});

test('a step that throws: nothing is written, journaled or reviewed; the tool refuses as remote content and the log holds no text', async () => {
  const real = loadSource('core/vault-tools/remote-content.ts');
  const broken = loadSource('core/vault-tools/service.ts', { './remote-content': { ...real, withoutNewRemoteContent: () => { throw new Error(`secret ${U}`); } } });
  const vault = fakeVault({ notes: { 'VT/Plan.md': PLAN } });
  const { logger, entries } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: [] };
  const tools = new broken.VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  tools.reviews.bind('c1', 'conv', 't1');
  const run = (name, args, id) => tools.tools().find((x) => x.name === name).handler(args, { toolCallId: id });
  const results = [
    await run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'Chart: none', new_text: 'Chart: x' }, 'c1'),
    await run('vault_append_note', { path: 'VT/Plan.md', content: 'x' }, 'c2'),
    await run('vault_create_note', { path: 'VT/New.md', content: 'x' }, 'c3'),
  ];
  for (const r of results) {
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'refused: remote content');
    assert.match(r.forModel, /could not be made safe, so nothing was written\. Leave that content out/);
  }
  assert.equal(vault.textOf('VT/Plan.md'), PLAN);
  assert.deepEqual(vault.writes, []);
  assert.equal(tools.journal.size, 0);
  assert.deepEqual(tools.reviews.list('conv'), []);
  assert.ok(!entries.map((e) => e.text).join('\n').includes('secret'));
});
