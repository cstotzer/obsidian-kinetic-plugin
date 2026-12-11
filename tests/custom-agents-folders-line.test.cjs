// The folder line a selected note agent gets (agent-folders-hint, design.md D2).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { agentFoldersLine } = loadSource('core/custom-agents/folders-line.ts');
const folders = (read, write, ignored = []) => ({ name: 'curator', read, write, ignored });
const TAIL = '. A read or change outside the folders named for it is refused; if the work needs another folder, tell the user.';
const READ_NONE = 'you can read no note, because none of the folders in your kinetic-read is open in this vault';
const WRITE_NONE = 'you can change no note, because none of the folders in your kinetic-write is writable in this vault';

test('folders line: read and write', () => {
  assert.equal(agentFoldersLine(folders(['Wiki/test'], ['Wiki/test/pages']), true),
    `Your folders: you read notes only in \`Wiki/test\`; you create and change notes only in \`Wiki/test/pages\`${TAIL}`);
});

test('folders line: read only', () => {
  assert.equal(agentFoldersLine(folders(['Projects'], null), true), `Your folders: you read notes only in \`Projects\`${TAIL}`);
});

test('folders line: write only names no read folder and does not claim reads are narrowed', () => {
  const line = agentFoldersLine(folders(null, ['Wiki/test/pages']), true);
  assert.equal(line, `Your folders: you create and change notes only in \`Wiki/test/pages\`${TAIL}`);
  assert.doesNotMatch(line, /read notes only|read no note/);
});

test('folders line: several folders in the given order, joined with ", "', () => {
  assert.match(agentFoldersLine(folders(['b', 'a/c'], ['b/x', 'a/c']), true), /read notes only in `b`, `a\/c`; you create and change notes only in `b\/x`, `a\/c`\./);
});

test('folders line: every entry of a field ignored', () => {
  assert.equal(agentFoldersLine(folders([], []), true), `Your folders: ${READ_NONE}; ${WRITE_NONE}${TAIL}`);
});

test('folders line: without write tools there is no write part, and a write-only agent gets no line', () => {
  assert.equal(agentFoldersLine(folders(['Wiki'], ['Wiki/x']), false), `Your folders: you read notes only in \`Wiki\`${TAIL}`);
  assert.equal(agentFoldersLine(folders(null, ['Wiki/x']), false), null);
  assert.equal(agentFoldersLine(folders(null, []), false), null);
});

test('folders line: neither field gives no line', () => {
  assert.equal(agentFoldersLine(folders(null, null), true), null);
});

test('folders line: an ignored entry is never named', () => {
  const line = agentFoldersLine(folders(['Wiki'], [], [{ field: 'kinetic-read', entry: 'Archive', reason: 'outside the allowed folders' }]), true);
  assert.doesNotMatch(line, /Archive/);
});
