// The pure part of vault_append_note (src/core/vault-tools/append.ts):
// vault-append-note design.md, Q2 and Q4. The heading rules are those Obsidian's
// metadata cache showed in the dev vault (tasks.md, 1.2 record).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { headingsIn, appendAt } = loadSource('core/vault-tools/append.ts');
const { revertWrite } = loadSource('core/vault-tools/three-way.ts');

const found = (text) => headingsIn(text).map((h) => [h.level, h.text, h.line]);
const names = (text) => headingsIn(text).map((h) => h.text);
/** The line a probe lands after: the section of `subpath` in `text`, as the line before the appended one. */
const before = (text, subpath) => {
  const result = appendAt(text, subpath, 'NEW');
  if (result.type !== 'appended') return result.type;
  const lines = result.after.split('\n');
  return lines[lines.indexOf('NEW') - 1];
};

// ── The parser ──

test('ATX headings: levels, up to three spaces, tabs, empty ones, closing runs', () => {
  const text = '# One\n  ## Two\n##\tTabbed\n###### Six\n##\n## Closing ##\n## C#\n## trail###\n## last \\#\n';
  assert.deepEqual(found(text), [
    [1, 'One', 0], [2, 'Two', 1], [2, 'Tabbed', 2], [6, 'Six', 3], [2, '', 4],
    [2, 'Closing', 5], [2, 'C#', 6], [2, 'trail###', 7], [2, 'last \\#', 8],
  ]);
  assert.deepEqual(names('#NoSpace\n####### Seven\n    ## Indented code\n- ## In a list\n'), []);
});

test('no headings in the frontmatter; a `---` that never closes is no frontmatter', () => {
  assert.deepEqual(names('---\ntitle: # Fake\n# Comment\n---\n# Top\n'), ['Top']);
  assert.deepEqual(names('---\n# Comment\n...\n## Real\n'), ['Real']);
  assert.deepEqual(names('---\n# Seen\n'), ['Seen']);
  assert.deepEqual(names('text\n\n---\n## After a rule\n'), ['After a rule']);
});

test('no headings in fenced code: a closing fence is of the same character and at least as long', () => {
  assert.deepEqual(names('```\n# Notes\n```\n## A\n~~~~\n## B\n~~~\n## C\n~~~~\n## D\n'), ['A', 'D']);
  assert.deepEqual(names('- item\n  ```\n  ## In a list fence\n  ```\n## A\n'), ['A']);
  assert.deepEqual(names('```js\n## Unclosed\n## Still\n'), []);
  assert.deepEqual(names('``` not`a fence\n## A\n'), ['A']);
});

test('no headings in comment, math and HTML blocks, blockquotes and callouts', () => {
  assert.deepEqual(names('%%\n## Hidden\n%%\n## A\n%% one line %%\n## B\n%%multi\n## Hidden\nend%%\n## C\n'), ['A', 'B', 'C']);
  assert.deepEqual(names('text %% inline\n## A\n`inline %%` x\n## B\na %% b %%\n## C\n'), ['A', 'B', 'C']);
  assert.deepEqual(names('$$\n## In math\n$$\n## A\n$$ x $$\n## B\n'), ['A', 'B']);
  assert.deepEqual(names('<!--\nx\n\n## Hidden\n-->\n## A\n<!-- one -->\n## B\ntext <!--\n## C\n'), ['A', 'B', 'C']);
  // a comment also ends at --!> (browsers accept it)
  assert.deepEqual(names('<!--\n## Hidden\n--!>\n## A\n'), ['A']);
  assert.deepEqual(names('<div>\n## In html\n</div>\n\n## A\n<pre>\n\n## Hidden\n</pre>\n## B\n'), ['A', 'B']);
  assert.deepEqual(names('> [!note]\n> ## Quoted\n\n> ## Plain quoted\n## A\n'), ['A']);
});

test('setext headings: a paragraph of one line, then only `=` or `-`', () => {
  assert.deepEqual(found('Setext heading\n===\n\nSetext two\n-\n'), [[1, 'Setext heading', 0], [2, 'Setext two', 3]]);
  assert.deepEqual(names('# H\nafter a heading\n---\nafter setext\n---\n```\nx\n```\nafter a fence\n---\n'),
    ['H', 'after a heading', 'after setext', 'after a fence']);
  assert.deepEqual(names('> q\nlazy\n===\n\n[[Link]]\n---\n\n%%\nx\n%%\nafter a comment\n---\n'), ['lazy', '[[Link]]', 'after a comment']);
  assert.deepEqual(names('| a | b |\n|---|---|\n| 1 | 2 |\nrow\n---\n'), ['row']);
});

test('not setext: a longer paragraph, a list, spaces around the underline, a thematic break', () => {
  for (const text of [
    'one\ntwo\n---\n', '- item\n---\n', '- item\nlazy\n---\n', '1. one\n---\n',
    'a\n===  \n', 'b\n ---\n', 'c\n---  \n', 'd\n===\t\n', '  Indented\n  ---\n',
    'x\n* * *\n', 'y\n- - -\n', 'w\n= =\n', 'h\n \n---\n', '    code\n===\n', '| a |\n|---|\n| 1 |\n---\n',
  ]) assert.deepEqual(names(text), [], JSON.stringify(text));
});

test('Windows line endings', () => {
  assert.deepEqual(found('---\r\na: 1\r\n---\r\n## A ##\r\n```\r\n## no\r\n```\r\nB\r\n===\r\n'), [[2, 'A', 3], [1, 'B', 7]]);
});

// ── Which heading a link names ──

test('matching ignores case and punctuation, as Obsidian links do', () => {
  const text = '## Q&A: What? (v2)\nfour\n## Other\n';
  for (const subpath of ['Q&A What v2', 'Q A What v2', 'q a what v2', 'Q&A: What? (v2)']) assert.equal(before(text, subpath), 'four', subpath);
  assert.equal(before('## [[Link|Alias]] `code`\nx\n', 'Link Alias code'), 'x');
  assert.equal(before(text, 'Q&A'), 'heading not found');
});

test('two headings with the same text: the first', () => {
  assert.equal(before('## Notes\none\n\n## Notes\nthree\n', 'notes'), 'one');
});

test('a heading in the frontmatter or a fence is never the section', () => {
  assert.equal(before('---\ntitle: x\n---\n```\n# Notes\n```\n## Notes\nreal\n', 'Notes'), 'real');
});

test('`#A#B` names the first B inside an A', () => {
  const text = '## A\ntext\n## C\n### B\nwrong\n## A\n### B\nright\n## D\n';
  assert.equal(before(text, 'A#B'), 'right');
  assert.equal(before(text, 'A##B'), 'right');
  assert.equal(before(text, 'C#B'), 'wrong');
  assert.equal(before(text, 'A#A#B'), 'heading not found');
  assert.equal(before(text, 'B#A'), 'heading not found');
  assert.equal(before('# Top\n## Notes\n### Sub\ntwo\n', 'Top#Sub'), 'two');
});

test('a missing heading gives the headings; an empty note has none', () => {
  assert.deepEqual(appendAt('# Plan\n## Goals\n', 'Budget', 'x'), {
    type: 'heading not found', headings: [{ text: 'Plan', level: 1 }, { text: 'Goals', level: 2 }],
  });
  assert.deepEqual(appendAt('', 'Budget', 'x'), { type: 'heading not found', headings: [] });
});

// ── The insert point and the new text ──

const after = (text, subpath, content) => appendAt(text, subpath, content).after;

test('the end of a section: after its subsections, before the blank line and the next heading', () => {
  const index = '## Concepts\n- a\n- b\n\n### Older\n- c\n\n## Sources\n- s\n';
  assert.deepEqual(appendAt(index, 'Concepts', '- [[Wiki/test/pages/New]]'), {
    type: 'appended', lines: 1, where: 'section',
    after: '## Concepts\n- a\n- b\n\n### Older\n- c\n- [[Wiki/test/pages/New]]\n\n## Sources\n- s\n',
  });
});

test('an empty section, and a section at the note\'s end', () => {
  assert.equal(after('## A\n\n## B\n', 'A', 'new'), '## A\nnew\n\n## B\n');
  assert.equal(after('## A\n## B\n', 'A', 'new'), '## A\nnew\n## B\n');
  assert.equal(after('A\n===\nB\n', 'A', 'new'), 'A\n===\nB\nnew\n');
  assert.equal(after('A\n===\n\n# C\n', 'A', 'new'), 'A\n===\nnew\n\n# C\n');
  assert.equal(after('## A\nx\n', 'A', 'new'), '## A\nx\nnew\n');
  assert.equal(after('## A\nx\n\n\n', 'A', 'new\n'), '## A\nx\nnew\n\n\n');
  assert.equal(after('## A', 'A', 'new'), '## A\nnew');
});

test('a text without a final line break followed by a heading gets one; one with a line break gets none', () => {
  assert.equal(after('## Goals\n- old\n## Next\n', 'Goals', '- new'), '## Goals\n- old\n- new\n## Next\n');
  assert.equal(after('## Goals\n- old\n## Next\n', 'Goals', '- new\n'), '## Goals\n- old\n- new\n## Next\n');
});

test('the end of the note: after any trailing blank lines; the note keeps or stays without its final line break', () => {
  assert.deepEqual(appendAt('- A', null, '- B'), { type: 'appended', after: '- A\n- B', lines: 1, where: 'end of note' });
  assert.equal(after('- A\n', null, '- B'), '- A\n- B\n');
  assert.equal(after('- A\n', null, '- B\n'), '- A\n- B\n');
  assert.equal(after('- A', null, '- B\n'), '- A\n- B\n');
  assert.equal(after('- A\n\n\n', null, '- B'), '- A\n\n\n- B\n');
  assert.equal(after('- A\n', null, '\n- B\n'), '- A\n\n- B\n');
  assert.equal(after('', null, 'x'), 'x');
});

test('the lines counted are the appended text\'s', () => {
  const count = (content) => appendAt('A\n', null, content).lines;
  assert.deepEqual([count('one'), count('one\n'), count('one\ntwo'), count('\ntwo'), count('one\r\ntwo\r\n')], [1, 1, 2, 2, 2]);
});

test('Windows line endings are kept, for the added breaks and the text\'s own', () => {
  assert.equal(after('## A\r\nx\r\n## B\r\n', 'A', 'one\ntwo'), '## A\r\nx\r\none\r\ntwo\r\n## B\r\n');
  assert.equal(after('a\r\nb', null, 'one\r\ntwo\n'), 'a\r\nb\r\none\r\ntwo\r\n');
});

test('before an underlined heading: one blank line after the text, so the heading stays one', () => {
  assert.equal(after('## Goals\nNext\n----\n', 'Goals', '- new'), '## Goals\n- new\n\nNext\n----\n');
  assert.equal(after('## Goals\nNext\n===\n', 'Goals', '- new\n'), '## Goals\n- new\n\nNext\n===\n');
  const fenced = after('## A\n```\nx\n```\nNext\n----\n', 'A', '- new');
  assert.equal(fenced, '## A\n```\nx\n```\n- new\n\nNext\n----\n');
  assert.deepEqual(names(fenced), ['A', 'Next']);
  assert.deepEqual(names(after('## Goals\nNext\n----\n', 'Goals', 'text')), ['Goals', 'Next']);
  // A text that ends with a blank line of its own keeps it, and gets the one more the rule adds.
  assert.equal(after('## A\nNext\n----\n', 'A', 'new\n\n'), '## A\nnew\n\n\nNext\n----\n');
  assert.equal(after('## A\r\nNext\r\n----\r\n', 'A', 'new'), '## A\r\nnew\r\n\r\nNext\r\n----\r\n');
});

test('no blank line before an ATX heading, or before an underlined one that already has one', () => {
  assert.equal(after('## A\n## B\n', 'A', 'new'), '## A\nnew\n## B\n');
  assert.equal(after('## A\n\nNext\n----\n', 'A', 'new'), '## A\nnew\n\nNext\n----\n');
});

test('Windows line endings: the note keeps its final line break, or stays without one', () => {
  assert.equal(after('a\r\n', null, 'b'), 'a\r\nb\r\n');
  assert.equal(after('a\r\nb', null, 'c'), 'a\r\nb\r\nc');
});

test('declining the first of two appends leaves the second and no blank line, also below a line the user added', () => {
  const before = '# Log\n\n- A\n';
  const first = after(before, null, '- B');
  const second = after(first, null, '- C');
  assert.equal(second, '# Log\n\n- A\n- B\n- C\n');
  const write = { before, after: first };
  assert.equal(revertWrite(second, write, { agentText: second }).text, '# Log\n\n- A\n- C\n');
  const edited = '# Log\n\nmine\n- A\n- B\n- C\n';
  assert.equal(revertWrite(edited, write, { agentText: second }).text, '# Log\n\nmine\n- A\n- C\n');
});

test('a note that would grow past 1,000,000 characters is too-large', () => {
  assert.deepEqual(appendAt('x'.repeat(999_999), null, 'y'), { type: 'too-large' });
  assert.equal(appendAt('x'.repeat(999_998), null, 'y').type, 'appended');
});
