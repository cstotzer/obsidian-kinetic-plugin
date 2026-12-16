// Baseline for agent-note-remote-images (task 1.2): what the write tools, Decline and the editor insertions do with
// text that holds nothing remote. These tests describe today's behavior and must pass before and after the change.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { VaultTools } = loadSource('core/vault-tools/service.ts');

// Code comes first: a `$$` is a place after which the rule no longer counts text as code (design.md D6).
const ORDINARY = [
  '```js\nconst a = "![x](https://x.example/a.png)";\n```',
  'Inline `code ![x](https://x.example/a.png)` stays',
  'A [link](https://example.com) and [[Other note|label]]',
  '![[chart.png]] ![vault](Assets/a.png) ![](Assets/b.png "title")',
  '<b>bold</b> and <span style="color:red">text</span> and <br>',
  '```mermaid\ngraph TD; A-->B\n```',
  'Formula $a+b$ and $$\\frac{1}{2}$$',
];

function setup(note) {
  const vault = fakeVault({ notes: { 'VT/Plan.md': note } });
  const { logger, entries } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [], vaultWritableFolders: [] };
  const tools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings, now: () => 0, yieldNow: async () => {} });
  const run = (name, args, id = 'c1') => tools.tools().find((t) => t.name === name).handler(args, { toolCallId: id });
  return { vault, entries, tools, run };
}

for (const eol of ['\n', '\r\n']) {
  const label = eol === '\n' ? 'LF' : 'CRLF';
  const text = ORDINARY.join(`${eol}${eol}`).replace(/\n/g, eol).replace(/\r\r/g, '\r') + eol;

  test(`create writes ordinary content exactly as given (${label})`, async () => {
    const t = setup('x');
    const result = await t.run('vault_create_note', { path: 'VT/New.md', content: text });
    assert.equal(result.ok, true);
    assert.equal(t.vault.textOf('VT/New.md'), text);
    assert.equal(result.applied.after, text);
    assert.ok(!/Changed so that/.test(result.text));
  });

  test(`edit writes ordinary content exactly as given, and a decline brings back the text of before (${label})`, async () => {
    const before = `# Plan${eol}Chart: none${eol}`;
    const t = setup(before);
    t.tools.reviews.bind('c1', 'conv', 't1');
    const result = await t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'Chart: none', new_text: text });
    assert.equal(result.ok, true);
    const after = `# Plan${eol}${text}${eol}`;
    assert.equal(t.vault.textOf('VT/Plan.md'), after);
    const outcome = await t.tools.reviews.decline('conv', 'VT/Plan.md', 'button');
    assert.equal(outcome.type, 'declined');
    assert.equal(t.vault.textOf('VT/Plan.md'), before);
  });

  test(`append writes ordinary content exactly as given (${label})`, async () => {
    const before = `# Plan${eol}`;
    const t = setup(before);
    const result = await t.run('vault_append_note', { path: 'VT/Plan.md', content: text });
    assert.equal(result.ok, true);
    assert.equal(t.vault.textOf('VT/Plan.md').startsWith(before + text.slice(0, 20)), true);
  });
}

test('two writes of ordinary content in one step both land, and the review holds both parts', async () => {
  const t = setup('# Plan\nA\nB\n');
  t.tools.reviews.bind('c1', 'conv', 't1');
  t.tools.reviews.bind('c2', 'conv', 't1');
  await t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'A', new_text: 'A1 [l](https://example.com)' }, 'c1');
  await t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'B', new_text: 'B1 ![v](Assets/a.png)' }, 'c2');
  assert.equal(t.vault.textOf('VT/Plan.md'), '# Plan\nA1 [l](https://example.com)\nB1 ![v](Assets/a.png)\n');
  const outcome = await t.tools.reviews.decline('conv', 'VT/Plan.md', 'button');
  assert.equal(outcome.type, 'declined');
  assert.equal(t.vault.textOf('VT/Plan.md'), '# Plan\nA\nB\n');
});

test('Decline of the first of two replies keeps the second one\'s text as it was', async () => {
  const t = setup('# Plan\nA\nB\n');
  t.tools.reviews.bind('c1', 'conv', 't1');
  t.tools.reviews.bind('c2', 'conv', 't2');
  await t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'A', new_text: 'A1' }, 'c1');
  await t.run('vault_edit_note', { path: 'VT/Plan.md', old_text: 'B', new_text: 'B1' }, 'c2');
  await t.tools.reviews.decline('conv', 'VT/Plan.md', 'button', { turn: 't1' });
  assert.equal(t.vault.textOf('VT/Plan.md'), '# Plan\nA\nB1\n');
});
