// certainCode (agent-note-remote-images, design.md D6, ADR 0052): what both of Obsidian's views surely show as
// code. The probe table's rows "Code around an image" are the cases; the rule is strict, so what is not
// certain stays text for the rule that follows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { certainCode } = loadSource('core/vault-tools/certain-code.ts');

const IMG = '![a](https://x.example/a.png)';
/** Whether the image of the text stands in certain code. */
const codeAt = (text) => {
  const c = certainCode(text);
  return c.mask[text.indexOf(IMG)] === 1;
};
const rows = (...lines) => lines.join('\n');

test('a fenced block at the start of a line, closed, is code (probe: no, no)', () => {
  assert.equal(codeAt(rows('```', IMG, '```')), true);
  assert.equal(codeAt(rows('text', '```js', IMG, '```', 'after')), true, 'a fence right after a paragraph line');
  assert.equal(codeAt(rows('~~~', IMG, '~~~')), true);
  assert.equal(codeAt(rows('````', IMG, '```', '````')), true, 'a shorter run inside does not close it');
});

test('inline code on one line is code, in a table too', () => {
  assert.equal(codeAt(`\`${IMG}\``), true);
  assert.equal(codeAt(`\`\`${IMG}\`\``), true);
  assert.equal(codeAt(`| a | \`${IMG}\` |`), true);
});

test('an unclosed span, a span over two lines, an escaped backtick and a span split by a table cell are not code (probe: yes)', () => {
  assert.equal(codeAt(`\`${IMG}`), false);
  assert.equal(codeAt(rows('`x', `${IMG}\``)), false);
  assert.equal(codeAt(`\\\`${IMG}\``), false);
  assert.equal(codeAt(rows(`| \`a | ${IMG}\` |`, '|---|---|')), false);
});

test('inline code after an unclosed bracket, tag or dollar sign is not code', () => {
  assert.equal(codeAt(`[a \`${IMG}\``), false);
  assert.equal(codeAt(`<span title="\`">\`${IMG}\``), false);
  assert.equal(codeAt(`$x \`${IMG}\``), false);
  assert.equal(codeAt(`<b>x</b> \`${IMG}\``), false, 'any tag earlier in the block counts');
  assert.equal(codeAt(rows('<div>', `\`${IMG}\``, '</div>')), false);
});

test('a blank line ends the block of lines', () => {
  assert.equal(codeAt(rows('[a', '', `\`${IMG}\``)), true);
});

test('indented code is never certain; indented text after a paragraph is not code', () => {
  assert.equal(codeAt(`    ${IMG}`), false);
  assert.equal(codeAt(rows('para', `    ${IMG}`)), false);
});

test('a fence indented by four, one with a backtick in its language, or one that is not closed is not code', () => {
  assert.equal(codeAt(rows('    ```', IMG, '    ```')), false);
  assert.equal(codeAt(rows('```a`b', IMG, '```')), false);
  assert.equal(codeAt(rows('```', IMG)), false);
  assert.equal(codeAt(rows(' ```', IMG, ' ```')), false, 'indented by one');
});

test('a fence that starts inside <pre>, an HTML comment, a formula block, frontmatter, an Obsidian comment or a quote is not certain', () => {
  assert.equal(codeAt(rows('<pre>', '```', '</pre>', IMG, '```')), false);
  assert.equal(codeAt(rows('<!--', '```', '-->', IMG, '```')), false);
  assert.equal(codeAt(rows('$$', '```', '$$', IMG, '```')), false);
  assert.equal(codeAt(rows('---', '```', '---', IMG, '```')), false);
  assert.equal(codeAt(rows('%%', '```', '%%', IMG, '```')), false);
  assert.equal(codeAt(rows('> ```', `> ${IMG}`, '> ```')), false);
  assert.equal(codeAt(rows('<div>', '```', '</div>', '', IMG, '```')), false);
});

test('a fence below a tag or a dollar sign of its block of lines is not certain', () => {
  assert.equal(codeAt(rows('<b>x</b>', '```', IMG, '```')), false);
  assert.equal(codeAt(rows('costs $5', '```', IMG, '```')), false);
});

test('a fence in a list item stands at the column of its text, nested lists too, and ends with the item', () => {
  assert.equal(codeAt(rows('- item', '  ```', `  ${IMG}`, '  ```')), true);
  assert.equal(codeAt(rows('1. item', '   ```', `   ${IMG}`, '   ```')), true);
  assert.equal(codeAt(rows('- a', '  - b', '    ```', `    ${IMG}`, '    ```')), true, 'nested');
  assert.equal(codeAt(rows('- ```', IMG, '```')), false, 'the body starts before the column');
  assert.equal(codeAt(rows('- item', '   ```', `   ${IMG}`, '   ```')), false, 'one column too far');
  assert.equal(codeAt(rows('- item', '  ```', `  ${IMG}`, '```')), false, 'a closing line that leaves the item');
  assert.equal(codeAt(rows('- item', '', 'text', '  ```', IMG, '  ```')), false, 'the item ended');
});

test('every doubtful place makes the rest of the note uncertain', () => {
  for (const doubt of ['%%', '$$', '<!-- c -->', '<!DOCTYPE x>', '<pre>', '<script>', '<style>', '<textarea>', '<PRE>', '```a`b']) {
    const text = rows('```', IMG, '```', doubt, '', '```', IMG, '```');
    const c = certainCode(text);
    assert.equal(c.mask[text.indexOf(IMG)], 1, `before ${doubt}`);
    assert.equal(c.mask[text.lastIndexOf(IMG)], 0, `after ${doubt}`);
    assert.equal(c.uncertainFrom, text.indexOf(doubt), doubt);
  }
});

test('a doubtful place inside certain code is not one', () => {
  const text = rows('```', '%% $$ <pre>', '```', '', '```', IMG, '```');
  assert.equal(codeAt(text), true);
  assert.equal(certainCode(text).uncertainFrom, text.length);
});

test('frontmatter that is not closed makes the whole note uncertain; a closed one does not', () => {
  assert.equal(codeAt(rows('---', 'k: v', '```', IMG, '```')), false);
  assert.equal(codeAt(rows('---', 'k: v', '---', '```', IMG, '```')), true);
  assert.equal(codeAt(rows('---', 'k: %%', '---', '```', IMG, '```')), false, 'frontmatter that holds one of the doubtful places');
});

test('a lone carriage return or Unicode line separator makes the rest uncertain', () => {
  assert.equal(codeAt(`x\ry\n\`\`\`\n${IMG}\n\`\`\``), false);
  assert.equal(codeAt(`x\u2028y\n\`\`\`\n${IMG}\n\`\`\``), false);
  assert.equal(codeAt(`\`\`\`\n${IMG}\n\`\`\`\nx\ry`), true, 'before it');
});

test('Windows line endings', () => {
  assert.equal(codeAt(['```', IMG, '```'].join('\r\n')), true);
  assert.equal(codeAt(['- a', '  ```', `  ${IMG}`, '  ```'].join('\r\n')), true);
});

test('the opener line of a certain fence is marked, so its language can be read', () => {
  const text = rows('```mermaid', 'A-->B', '```');
  const c = certainCode(text);
  assert.equal(c.opener[3], 1);
  assert.equal(c.opener[text.indexOf('A-->B')], 0);
});

test('an empty note and a note of one character', () => {
  assert.equal(certainCode('').uncertainFrom, 0);
  assert.equal(certainCode('x').mask.length, 1);
});

test('a line that looks like a closing line at another column makes the rest uncertain', () => {
  for (const closer of ['  ```', '   ```', '\t```', '    ```', '> ```', '```\u00a0']) assert.equal(codeAt(rows('```', 'x', closer, IMG, '```')), false, JSON.stringify(closer));
  assert.equal(codeAt(rows('- a', '  ```', '  x', '    ```', `  ${IMG}`, '  ```')), false, 'in a list item');
  assert.equal(codeAt(rows('````', '  ```', IMG, '````')), true, 'a shorter one closes nothing');
  assert.equal(codeAt(rows('~~~', '  ```', IMG, '~~~')), true, 'one of the other character closes nothing');
});

test('frontmatter counts only where both views see it', () => {
  assert.equal(codeAt(rows('---', '```', '...', '```', IMG, '```')), false, 'closed by dots');
  assert.equal(codeAt(rows('--- ', '```', '---', '```', IMG, '```')), false, 'a space after the first line');
  assert.equal(codeAt(rows('---', '```', '---', '```', IMG, '```')), false, 'a fence in it');
});

test('inline code after something that could take its backtick is uncertain, and so is every span after it', () => {
  for (const line of [
    `[x](\`) ${IMG} \` z`, `[x](<)\`>) ${IMG} \` z`, `[x](y "\`") ${IMG} \` z`, `[x](a(b)\`) ${IMG} \` z`,
    `https://e.example/\` ${IMG} \` z`, `www.e.example/\` ${IMG} \` z`, `==a\`== ${IMG} \` z`,
    `[n\`] b\` c \`${IMG}\``, `==a\`== b\` c \`${IMG}\``, `a \`b\n\`${IMG}\``, `\`a | ${IMG}\``,
  ]) assert.equal(codeAt(line), false, line);
  assert.equal(codeAt(`<?x\n\n\`\`\`\n${IMG}\n\`\`\``), false, 'a processing instruction');
});

test('inline code in ordinary text stays certain', () => {
  for (const line of [
    `Write \`${IMG}\` for an image`, `**Note:** see [the docs](https://e.example/a) and use \`${IMG}\``, `- \`a=b\`, \`x[0]\` and \`${IMG}\``,
    `# Use \`${IMG}\``, `my_note has \`${IMG}\``, `Open https://e.example/a and write \`${IMG}\``,
  ]) assert.equal(codeAt(line), true, line);
});
