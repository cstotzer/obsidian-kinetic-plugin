// The links Obsidian rewrites on a rename (src/core/vault-tools/link-rewrites.ts): vault-move-note, design.md D4.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { linkChanges, replaceLinks, linksOf, linkPathOf } = loadSource('core/vault-tools/link-rewrites.ts');

test('a wikilink, an embed, a Markdown link and a frontmatter link are changed as whole links', () => {
  const before = '---\nup: "[[Plan]]"\n---\nSee [[Plan]], ![[Plan]] and [the plan](Plan.md).\n';
  const after = '---\nup: "[[Roadmap]]"\n---\nSee [[Roadmap]], ![[Roadmap]] and [the plan](Roadmap.md).\n';
  assert.deepEqual(linkChanges(before, after), [
    { from: '[[Plan]]', to: '[[Roadmap]]' },
    { from: '![[Plan]]', to: '![[Roadmap]]' },
    { from: '[the plan](Plan.md)', to: '[the plan](Roadmap.md)' },
  ]);
});

test('display text and headings are kept in the pair', () => {
  assert.deepEqual(linkChanges('[[Plan#Goals|our plan]]', '[[Projects/Plan#Goals|our plan]]'), [{ from: '[[Plan#Goals|our plan]]', to: '[[Projects/Plan#Goals|our plan]]' }]);
});

test('two links that swap are two pairs, and replaceLinks puts them in one pass', () => {
  const changes = linkChanges('[[A]] and [[B]]', '[[B]] and [[A]]');
  assert.deepEqual(changes, [{ from: '[[A]]', to: '[[B]]' }, { from: '[[B]]', to: '[[A]]' }]);
  assert.equal(replaceLinks('x [[A]] y [[B]] z', changes), 'x [[B]] y [[A]] z');
});

test('the same link in a code block is not a link: it is left alone, also by replaceLinks', () => {
  const before = 'Use [[Plan]].\n\n```\n[[Plan]]\n```\nand `[[Plan]]`\n';
  const after = 'Use [[Roadmap]].\n\n```\n[[Plan]]\n```\nand `[[Plan]]`\n';
  assert.deepEqual(linkChanges(before, after), [{ from: '[[Plan]]', to: '[[Roadmap]]' }]);
  assert.equal(replaceLinks(before, [{ from: '[[Plan]]', to: '[[Roadmap]]' }]), after);
  assert.deepEqual(linksOf(before), ['[[Plan]]']);
});

test('other text changed, or another number of links: not a rewrite of links', () => {
  assert.equal(linkChanges('See [[Plan]].', 'See [[Roadmap]] now.'), null);
  assert.equal(linkChanges('See [[Plan]].', 'See [[Roadmap]] and [[X]].'), null);
  assert.equal(linkChanges('See [[Plan]].\nOne', 'See [[Plan]].\nTwo'), null);
});

test('one old link that became two different ones, or stayed once, is not a rewrite', () => {
  assert.equal(linkChanges('[[A]] [[A]]', '[[B]] [[C]]'), null);
  assert.equal(linkChanges('[[A]] [[A]]', '[[B]] [[A]]'), null);
});

test('no change gives an empty list; replaceLinks with none returns the text', () => {
  assert.deepEqual(linkChanges('same [[A]]', 'same [[A]]'), []);
  assert.equal(replaceLinks('x [[A]]', []), 'x [[A]]');
});

test('linkPathOf: the note a link opens, without display text, heading or block; none for a web address', () => {
  assert.equal(linkPathOf('[[Plan#Goals|our plan]]'), 'Plan');
  assert.equal(linkPathOf('![[Folder/Plan]]'), 'Folder/Plan');
  assert.equal(linkPathOf('[the plan](My%20Plan.md#Goals)'), 'My Plan.md');
  assert.equal(linkPathOf('[site](https://example.com/a)'), null);
});
