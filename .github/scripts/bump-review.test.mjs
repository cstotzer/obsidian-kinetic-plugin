import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKER, cliVersionIn, commentBody, findBumps, releasesBetween, typesOnly } from './bump-review.mjs';

const lock = (versions) => ({
  packages: Object.fromEntries(Object.entries(versions).map(([n, version]) => [`node_modules/${n}`, { version }])),
});

test('finds version changes of watched packages only', () => {
  const base = lock({ '@microsoft/copilot-sdk': '2.0.4', obsidian: '1.14.4', esbuild: '0.27.0' });
  const head = lock({ '@microsoft/copilot-sdk': '2.0.6', obsidian: '1.14.4', esbuild: '0.28.0' });
  assert.deepEqual(findBumps(base, head), [{ name: '@microsoft/copilot-sdk', from: '2.0.4', to: '2.0.6' }]);
});

test('rejects a version that is not a version', () => {
  assert.throws(() => findBumps(lock({ obsidian: '1.0.0' }), lock({ obsidian: 'file:../x' })), /Unexpected version/);
});

test('picks the stable releases in the range, oldest first', () => {
  const releases = ['v1.0.10', 'v1.0.9-preview.1', 'v1.0.9', 'v1.0.8', 'v1.0.11'].map((tag_name) => ({ tag_name }));
  assert.deepEqual(releasesBetween(releases, '1.0.8', '1.0.10').map((r) => r.version), ['1.0.9', '1.0.10']);
  assert.deepEqual(releasesBetween(releases, '1.0.9').map((r) => r.version), ['1.0.10', '1.0.11']);
});

test('reads the pinned CLI version', () => {
  assert.equal(cliVersionIn('export const COPILOT_CLI_VERSION = "1.0.119";'), '1.0.119');
  assert.equal(cliVersionIn('nothing'), null);
});

test('keeps the type, manifest and CLI version parts of a diff', () => {
  const part = (file) => `diff --git a/old/${file} b/new/${file}\n+x\n`;
  const diff = ['dist/a.d.ts', 'dist/a.js', 'package.json', 'dist/cliVersion.js'].map(part).join('');
  assert.equal(typesOnly(diff), ['dist/a.d.ts', 'package.json', 'dist/cliVersion.js'].map(part).join(''));
});

test('builds the comment and defuses images, HTML and mentions', () => {
  const body = commentBody(JSON.stringify({ rating: 'check', comment: '![x](http://e) <img src=y> cc @someone, `@types/node`' }));
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /bump review: check/);
  assert.ok(!body.includes('!['));
  assert.ok(!body.includes('<img'));
  assert.ok(!body.includes(' @someone'));
  assert.ok(body.includes('`@types/node`'));
});

test('refuses a missing review or one that carries a token', () => {
  assert.throws(() => commentBody(''), /no valid rating/);
  assert.throws(() => commentBody(JSON.stringify({ rating: 'none', comment: 'sk-ant-oat01-abc' })), /token/);
});
