// The declined notes (src/core/vault-tools/declined-notes.ts): turn-review
// design.md Decision 7. One line per declined note, in order, once.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { DeclinedNotes } = loadSource('core/vault-tools/declined-notes.ts');

function setup(exists) {
  const { logger, entries } = recordingLogger();
  const notes = new DeclinedNotes({ log: logger.forSource('vault-tools'), conversationExists: exists });
  return { notes, entries, lines: () => entries.map((e) => `${e.level}: ${e.text}`) };
}

test('one line per declined note, in decline order, and once', () => {
  const { notes } = setup();
  notes.queue('c1', { path: 'Projects/B.md', how: 'reverted', kept: 0 });
  notes.queue('c1', { path: 'Projects/A.md', how: 'reverted', kept: 0 });
  const block = notes.take('c1');
  const lines = block.split('\n');
  assert.equal(lines[0], '[Kinetic plugin note, not written by the user]');
  assert.equal(lines.at(-1), '[End of plugin note]');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /\[\[Projects\/B\]\]/);
  assert.match(lines[2], /\[\[Projects\/A\]\]/);
  assert.equal(notes.take('c1'), null);
});

test('the three line forms use the link and never the .md path', () => {
  const { notes } = setup();
  notes.queue('c1', { path: 'Projects/Plan.md', how: 'reverted', kept: 0 });
  notes.queue('c1', { path: 'Projects/Plan.md', how: 'reverted', kept: 2 });
  notes.queue('c1', { path: 'Projects/Ideas.md', how: 'trashed', kept: 0 });
  const [, a, b, c] = notes.take('c1').split('\n');
  assert.equal(a, '- The user declined your changes to [[Projects/Plan]]. The note is back to its text from before your edits. Read it again before you rely on it.');
  assert.equal(b, '- The user declined your changes to [[Projects/Plan]]; 2 of them stayed because the user had edited them. Read it again before you rely on it.');
  assert.equal(c, '- The user declined the note [[Projects/Ideas]] you created. It is in the trash and no longer in the vault.');
  assert.ok(![a, b, c].join('\n').includes('.md'));
});

test('another conversation gets nothing', () => {
  const { notes } = setup();
  notes.queue('c1', { path: 'A.md', how: 'reverted', kept: 0 });
  assert.equal(notes.take('c2'), null);
  assert.notEqual(notes.take('c1'), null);
});

test('a deleted conversation drops the line with a debug line', () => {
  const { notes, lines } = setup((id) => id !== 'gone');
  notes.queue('gone', { path: 'A.md', how: 'reverted', kept: 0 });
  assert.equal(notes.take('gone'), null);
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /^debug: Declined notes dropped/);
});

test('putBack returns a taken block to the front of the queue', () => {
  const { notes } = setup();
  notes.queue('c1', { path: 'A.md', how: 'reverted', kept: 0 });
  const block = notes.take('c1');
  notes.queue('c1', { path: 'B.md', how: 'reverted', kept: 0 });
  notes.putBack('c1', block);
  const lines = notes.take('c1').split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /\[\[A\]\]/);
  assert.match(lines[2], /\[\[B\]\]/);
});

test('log lines name the conversation and path, never the block text', () => {
  const { notes, entries } = setup();
  notes.queue('c1', { path: 'Projects/Plan.md', how: 'reverted', kept: 0 });
  notes.take('c1');
  const text = JSON.stringify(entries);
  assert.ok(!text.includes('declined your changes'));
  assert.deepEqual(entries.map((e) => e.text.split(' {')[0]), ['Declined notes queued', 'Declined notes sent']);
});

// change-sets D6: a reply's decline queues one line per note; what the user's edits kept or lost.
test('a reply decline of two notes queues two lines in decline order; an overwritten note says no change stayed', async () => {
  const { VaultTools } = loadSource('core/vault-tools/service.ts');
  const { fakeVault } = require('./helpers/fake-vault.cjs');
  const { logger } = recordingLogger();
  const vault = fakeVault({ notes: { 'A.md': 'status: final (mine)\n', 'B.md': 'agent b\n' } });
  const tools = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: true, vaultToolsFolders: [] }), now: () => 0, yieldNow: async () => {} });
  const write = (id, path, before, after) => {
    tools.reviews.bind(id, 'conv', 't1');
    tools.reviews.add({ id, tool: 'vault_edit_note', path, before, after, at: Number(id) });
  };
  write('1', 'A.md', 'status: draft\n', 'status: final\n');
  write('2', 'B.md', 'b\n', 'agent b\n');
  await tools.reviews.declineReply('conv', 't1', 'button', { overwrite: true });
  const [, a, b] = tools.declinedNotes.take('conv').split('\n');
  assert.equal(a, '- The user declined your changes to [[A]]. The note is back to its text from before your edits. Read it again before you rely on it.');
  assert.match(b, /\[\[B\]\]/);
});

test('a note moved back: the agent line names both places by link, then the text line when text was taken back too', () => {
  const { notes } = setup();
  notes.queue('c1', { path: 'Projects/Plan.md', how: 'reverted', kept: 0, text: false, moved: { from: 'Projects/Plan.md', to: 'Inbox/Plan.md' } });
  notes.queue('c1', { path: 'Projects/Ideas.md', how: 'reverted', kept: 0, moved: { from: 'Projects/Ideas.md', to: 'Inbox/Ideas.md' } });
  const lines = notes.take('c1').split('\n');
  assert.equal(lines[1], '- The user declined moving [[Inbox/Plan]] to [[Projects/Plan]]; it is back at [[Inbox/Plan]].');
  assert.equal(lines[2], '- The user declined moving [[Inbox/Ideas]] to [[Projects/Ideas]]; it is back at [[Inbox/Ideas]].');
  assert.match(lines[3], /^- The user declined your changes to \[\[Inbox\/Ideas\]\]/);
  assert.ok(!lines.join('\n').includes('.md'));
});
