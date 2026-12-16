// withoutNewRemoteContent and safeInsertion (agent-note-remote-images, design.md D1 to D5, D10, D11, ADR 0052).
// Every row of the design's probe table and every attack is a case here; a form that loaded in the dev Obsidian
// must come out changed and stable, a form that did not may be changed but must never throw. The checker of the
// random mixes is independent of the module's scanner.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const FORMS = require('./fixtures/remote-content-forms.cjs');

const { withoutNewRemoteContent, safeInsertion, totalOf, REMOTE_CONTENT_ERROR } = loadSource('core/vault-tools/remote-content.ts');
const { certainCode } = loadSource('core/vault-tools/certain-code.ts');
const { scanPieces, isVaultAddress, hostOf } = loadSource('core/vault-tools/remote-scan.ts');

const U = 'https://cdn.example.com/sales.png';
const rows = (...lines) => lines.join('\n');
/** The note after a write of `after` into `before`. */
const written = (before, after, kept) => withoutNewRemoteContent(before, after, kept).text;
/** A create. */
const created = (text) => withoutNewRemoteContent(null, text);

// ── The checker of the tests: crude, independent, and about notes without doubtful places ──

const DOUBTFUL = /%%|\$\$|<!|<pre|<script|<style|<textarea|\r|^---/i;
/** What could still load in `text`; code is taken out only in notes that hold no doubtful place. */
function leaks(text) {
  let body = text;
  if (!DOUBTFUL.test(text)) {
    body = body.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[`~]*[ \t]*$/gm, (m) => ' '.repeat(m.length));
    body = body.replace(/(`+)[^`\n]+\1/g, (m) => ' '.repeat(m.length));
  }
  body = body.replace(/((?:^|[^\\])(?:\\\\)*)\\!\[/g, '$1~[');
  const found = [];
  for (const m of body.matchAll(/!\[[^\]\n]*\]\((?!Assets\/|data:)[^)\n]*\)/g)) if (!/(?:^|[^\\])(?:\\\\)*\\$/.test(body.slice(0, m.index))) found.push(`image ${m[0]}`);
  if (/\]:\s*<?https?:/.test(body) && /!\[[^\]\n]*\](?:\[[^\]\n]*\])?(?!\()/.test(body)) found.push('reference image');
  for (const m of body.matchAll(/<[a-zA-Z][^>]*=[^>]*>/g)) {
    if (/^<a href="https?:[^"<>]*">$/.test(m[0]) || /^<(?:div|span|td|p) (?:align|width)="[\w ]*">$/.test(m[0])) continue;
    if (!/(?:src|srcset|poster|data|background|href|style|class|on\w+)\s*=/i.test(m[0])) continue;
    found.push(`tag ${m[0]}`);
  }
  for (const m of body.matchAll(/\$[^$\n]*\\(?:mmlToken|def|let|verb|ce|unicode|includegraphics|bbox|require|style)\b[^$\n]*\$/g)) found.push(`formula ${m[0]}`);
  if (/^[ >-]*(?:`{3,}|~{3,})[ \t]*(?:mermaid|base)\b/im.test(body) && /\/\/|https?:|\bformulas:|views:/.test(body)) found.push('live block');
  if (/!\[\[[^\]\n]*\.base[^\]\n]*\]\]/i.test(body) || /!\[[^\]\n]*\]\([^)\n]*\.base[^)\n]*\)/i.test(body)) found.push('embed of a base');
  return found;
}

// ── The probe table ──

function fill(template, id, view) {
  return template
    .replaceAll('{ID}', id).replaceAll('{V}', view).replaceAll('{H}', '127.0.0.1:8765')
    .replaceAll('{U}', `http://127.0.0.1:8765/${id}-${view}.png`).replaceAll('{B}', id);
}

test('every form of the probe table that loaded comes out changed, and the result is stable', () => {
  for (const [id, template, inReading, inLive] of FORMS) {
    const text = fill(template, id, 'R');
    const first = withoutNewRemoteContent(null, text);
    const second = withoutNewRemoteContent(null, first.text);
    assert.equal(second.text, first.text, `${id}: a second run changes nothing`);
    assert.equal(totalOf(second.counts), 0, `${id}: nothing left to count`);
    if ((inReading || inLive) && !id.startsWith('hb-') && id !== 'code-fence-in-html-block') {
      assert.notEqual(first.text, text, `${id}: a form that loaded stays as written`);
      assert.ok(totalOf(first.counts) > 0, `${id}: counted`);
    }
  }
});

test('the forms that loaded leave nothing for the independent checker', () => {
  for (const [id, template, inReading, inLive] of FORMS) {
    if (!(inReading || inLive)) continue;
    const out = created(fill(template, id, 'L')).text;
    // Code that Obsidian shows as code stays; the checker skips that only in notes without a doubtful place.
    if (/^code-/.test(id) || /^f-(?:href|includegraphics)/.test(id)) continue;
    assert.deepEqual(leaks(out), [], `${id}: ${JSON.stringify(out)}`);
  }
});

test('the forms that did not load may be changed but never throw', () => {
  for (const [id, template, inReading, inLive] of FORMS) {
    if (inReading || inLive) continue;
    assert.doesNotThrow(() => created(fill(template, id, 'R')), id);
  }
});

// ── Images (D2, D3, D5) ──

test('an image from the web becomes a link that names its host; the address stays as written', () => {
  assert.equal(created(`![Sales](${U})`).text, `[Sales (cdn.example.com)](${U})`);
  assert.equal(created(`![](${U})`).text, `[Image (cdn.example.com)](${U})`);
  assert.equal(created(`![Map|300](${U})`).text, `[Map (cdn.example.com)](${U})`);
  assert.equal(created(`![|300x200](${U})`).text, `[Image (cdn.example.com)](${U})`);
  assert.equal(created(`![Sales](${U} "A title")`).text, `[Sales (cdn.example.com)](${U} "A title")`, 'a title stays');
  assert.equal(created(`![Sales](<${U}>)`).text, `[Sales (cdn.example.com)](<${U}>)`, 'angle brackets stay');
  assert.equal(created('![Talk](https://video.example.com/talk.mp4)').text, '[Talk (video.example.com)](https://video.example.com/talk.mp4)');
  assert.equal(created('![a](http://[::1]:8080/a.png)').text, '[a (\\[::1\\]:8080)](http://[::1]:8080/a.png)', 'the brackets of an IPv6 host are escaped');
  assert.equal(created('![a](HTTPS://CDN.EXAMPLE.COM/a.png)').text, '[a (cdn.example.com)](HTTPS://CDN.EXAMPLE.COM/a.png)');
});

test('an image alone inside a link becomes its alternative text', () => {
  assert.equal(created('[![Build](https://ci.example.com/b.svg)](https://ci.example.com/runs)').text, '[Build](https://ci.example.com/runs)');
  assert.equal(created('[![](https://ci.example.com/b.svg)](https://ci.example.com/runs)').text, '[Image (ci.example.com)](https://ci.example.com/runs)');
});

test('images with an address in another spelling, by reference or in an unclear form lose only their exclamation mark', () => {
  for (const spelled of ['ht&#116;p://cdn.example.com/a.png', 'http\\://cdn.example.com/a.png', 'h%74tp://cdn.example.com/a.png', '//cdn.example.com/a.png', '\\\\cdn\\a.png', 'http:/cdn.example.com/a.png', 'http:\\/\\/cdn.example.com/a.png']) {
    assert.equal(created(`![a](${spelled})`).text, `[a](${spelled})`, spelled);
  }
  assert.equal(created(`![Sales][1]\n\n[1]: ${U}`).text, `[Sales][1]\n\n[1]: ${U}`);
  assert.equal(created(`![Sales]\n\n[sales]: ${U}`).text, `[Sales]\n\n[sales]: ${U}`, 'labels are compared loosely');
  assert.equal(created(`![a][b-1]\n\n[B 1]: ${U}`).text, `[a][b-1]\n\n[B 1]: ${U}`);
  assert.equal(created(`![a][x]\n\n[a[b]: ${U}`).text, `[a][x]\n\n[a[b]: ${U}`, 'a label with brackets matches every reference');
  assert.equal(created(`!!![a](${U})`).text, `[a (cdn.example.com)](${U})`, 'all exclamation marks go');
  assert.equal(created(`\\\\![a](${U})`).text, `\\\\[a (cdn.example.com)](${U})`, 'an escaped backslash does not escape the exclamation mark');
  assert.equal(created(`\\![a](${U})`).text, `\\![a](${U})`, 'an escaped exclamation mark is no image');
  assert.equal(created('![a [b] c](https://x.example/a.png)').text, '[a [b] c (x.example)](https://x.example/a.png)');
  assert.equal(created('![a\nb](https://x.example/a.png)').text, '[a b (x.example)](https://x.example/a.png)');
});

test('vault images, data images, ordinary links and embeds of notes stay exactly as written', () => {
  const text = rows('![[chart.png]] ![[Notes/Plan#H|300]] ![Chart](Assets/chart.png) ![Chart](Assets/my chart (1).png) ![c](Assets/a%20b.png)',
    '![a](<Assets/a b.png>) ![x](data:image/png;base64,iVBORw0KGgo=) [link](https://example.com) <https://example.com> ![[https://example.com/a.png]]',
    '![[x]]', '![a][b]', '![a]', '[b]: Assets/b.png');
  assert.deepEqual(created(text), { text, counts: { images: 0, embeds: 0, html: 0, formulas: 0, blocks: 0 } });
  assert.equal(created('![a](data:image/svg+xml;utf8,<svg>)').text, '[a](data:image/svg+xml;utf8,<svg>)');
  assert.ok(!created('![a](data:text/html,<img src=//x>)').text.startsWith('!['));
});

test('addresses with percent codes up to three times and control characters are outside the vault', () => {
  assert.equal(isVaultAddress('Assets/a b.png'), true);
  assert.equal(isVaultAddress('a%20b.png'), true);
  assert.equal(isVaultAddress('http%3A//x'), false);
  assert.equal(isVaultAddress('http%253A//x'), false);
  assert.equal(isVaultAddress('http%25253A//x'), false);
  assert.equal(isVaultAddress('a\tb.png'), false);
  assert.equal(isVaultAddress('a&#58;b'), false);
  assert.equal(isVaultAddress('a\\b'), false);
  assert.equal(isVaultAddress('data:image/png;base64,AAAA'), true);
  assert.equal(isVaultAddress('data:image/svg+xml;utf8,<svg xmlns="http://x"/>'), false);
  assert.equal(hostOf('https://cdn.example.com:8080/a'), 'cdn.example.com:8080');
  assert.equal(hostOf('ftp://x'), null);
  assert.equal(hostOf('//x'), null);
});

// ── HTML (D2, D5) ──

test('an img, iframe, video or audio with one plain address becomes a link, also inside a centred block', () => {
  assert.equal(created('<div align="center"><img src="https://cdn.example.com/a.png" alt="Logo"></div>').text, '<div align="center"><a href="https://cdn.example.com/a.png">Logo (cdn.example.com)</a></div>');
  assert.equal(created('<img src="https://cdn.example.com/a.png">').text, '<a href="https://cdn.example.com/a.png">Image (cdn.example.com)</a>');
  assert.equal(created('<iframe src="https://cdn.example.com/a" title="Map"></iframe>').text, '<a href="https://cdn.example.com/a">Map (cdn.example.com)</a></iframe>');
  assert.equal(created('<video src="https://v.example.com/a.mp4"></video>').text, '<a href="https://v.example.com/a.mp4">Video (v.example.com)</a></video>');
  assert.equal(created('<audio src="https://v.example.com/a.mp3"></audio>').text, '<a href="https://v.example.com/a.mp3">Audio (v.example.com)</a></audio>');
  assert.equal(created('<img src="https://cdn.example.com/a.png" alt="A *b* [c]">').text, '<a href="https://cdn.example.com/a.png">A b c (cdn.example.com)</a>', 'Markdown characters are taken out of the text');
});

test('plain HTML stays as given', () => {
  for (const text of ['H<sub>2</sub>O', '<br>', '<br/>', '<span style="color: red">late</span>', '<div align="center" width="50%">x</div>', '<a href="https://example.com" title="T">x</a>',
    '<img src="Assets/a.png" alt="A" width="40">', '<details open><summary>S</summary>x</details>', '<td colspan="2" style="width: calc(50% - 2px)">x</td>', '<kbd>Ctrl</kbd>',
    '<span style="color: rgb(1, 2, 3); background: var(--x)">x</span>', 'List<string>', 'if x<y then', '$a<b$', 'a <b and c> d']) {
    assert.deepEqual(created(text), { text, counts: { images: 0, embeds: 0, html: 0, formulas: 0, blocks: 0 } }, text);
  }
});

test('every other attribute, a class included, and every other element that names an address shows as text', () => {
  assert.equal(created('<div class="note">Hello</div>').text, '&lt;div class="note">Hello</div>');
  assert.equal(created('<img srcset="https://x.example/a.png 2x">').text, '&lt;img srcset="https://x.example/a.png 2x">');
  assert.equal(created('<span style="background:url(https://x.example/a.png)">x</span>').text, '&lt;span style="background:url(https://x.example/a.png)">x</span>');
  assert.equal(created('<span style="background:u\\72l(//x)">x</span>').text, '&lt;span style="background:u\\72l(//x)">x</span>');
  assert.equal(created('<object data="https://x.example/a"></object>').text, '&lt;object data="https://x.example/a"></object>');
  assert.equal(created('<a title="<b>" src="https://x.example/a.png">x</a>').text.startsWith('&lt;a title="<b>"'), true, 'a tag hidden inside an attribute');
  assert.equal(created('<div>\n\\<img src="https://x.example/a.png">\n</div>').text, '<div>\n&lt;img src="https://x.example/a.png">\n</div>', 'the backslash goes');
  assert.equal(created('<img src="https://x.example/a.png" onerror="x">').text, '&lt;img src="https://x.example/a.png" onerror="x">');
  assert.equal(created('<img src="https://a.example/a.png" src="https://b.example/b.png">').text.startsWith('&lt;img'), true);
  assert.equal(created('<IMG SRC="https://x.example/a.png">').text, '<a href="https://x.example/a.png">Image (x.example)</a>');
  assert.equal(created('<img\nsrc="https://x.example/a.png"\nalt="A">').text, '<a href="https://x.example/a.png">A (x.example)</a>');
});

test('an element over several lines of a quote, or with a blank line between, is found by its end', () => {
  assert.equal(created('> <img\n> src="https://x.example/a.png">').text, '> <a href="https://x.example/a.png">Image (x.example)</a>', 'the quote mark is not the end of the tag');
  assert.deepEqual(leaks(created('<img\n\nsrc="https://x.example/a.png">').text), []);
});

test('in a block of lines with a dollar sign, a space follows the < so that a formula stays correct', () => {
  assert.equal(created('$a<b=c>d$ <div class="x">').text, '$a< b=c>d$ < div class="x">', 'the formula stays valid, the tag is text');
  assert.equal(created('$a<b=c>d$\n\n<div class="x">').text, '$a< b=c>d$\n\n&lt;div class="x">', 'not in the same block of lines');
});

// ── Formulas (D2, D5) ──

test('a formula of known commands stays; an unknown command writes the formula as code', () => {
  assert.deepEqual(created('$\\frac{a}{b}$ and $$\\begin{aligned}a&=b\\end{aligned}$$'), { text: '$\\frac{a}{b}$ and $$\\begin{aligned}a&=b\\end{aligned}$$', counts: { images: 0, embeds: 0, html: 0, formulas: 0, blocks: 0 } });
  assert.deepEqual(created('The salt $\\ce{NaCl}$ dissolves'), { text: 'The salt `$\\ce{NaCl}$` dissolves', counts: { images: 0, embeds: 0, html: 0, formulas: 1, blocks: 0 } });
  assert.equal(created('$$\n\\ce{NaCl}\n$$').text, '```\n$$\n\\ce{NaCl}\n$$\n```', 'a block formula on lines of its own');
  assert.equal(created('| a |\n|---|\n| $\\ce{x}$ |').text, '| a |\n|---|\n| `$\\ce{x}$` |', 'a table cell: the code has no bar');
  assert.equal(created('| a |\n|---|\n| $\\ce{a|b}$ |').text, '| a |\n|---|\n| $\\ ce{a|b}$ |', 'a bar inside the code would break the table: a space');
  assert.equal(created('> [!note]\n> $\\ce{x}$').text, '> [!note]\n> `$\\ce{x}$`');
  assert.equal(created('- $\\ce{x}$ and $\\ce{y}$').text, '- `$\\ce{x}$` and $\\ ce{y}$', 'a second formula in a block that has a dollar sign before it');
  assert.equal(created('$\\begin{weird}x\\end{weird}$').text, '`$\\begin{weird}x\\end{weird}$`', 'an unknown environment');
  assert.equal(created('$a\n\\ce{x}$').text, '$a\n\\ ce{x}$', 'bounds over two lines are not clear');
  assert.equal(created('$ \\ce{x}$').text, '$ \\ ce{x}$');
});

test('a path with backslashes stays unless a dollar sign stands in its block of lines', () => {
  assert.equal(created('Open C:\\Users\\Kim').text, 'Open C:\\Users\\Kim');
  assert.equal(created('It costs $5. Open C:\\Users\\Kim').text, 'It costs $5. Open C:\\ Users\\ Kim');
  assert.equal(created('It costs $5.\n\nOpen C:\\Users\\Kim').text, 'It costs $5.\n\nOpen C:\\Users\\Kim', 'a blank line ends the block');
  assert.equal(created('$$x$$\n\nOpen C:\\Users').text, '$$x$$\n\nOpen C:\\ Users', 'after a $$ anywhere before');
});

test('code is not touched: formulas, HTML and images in certain code stay', () => {
  const text = rows('```markdown', '![a](https://x.example/a.png) <img src="https://x.example/a.png"> $\\ce{x}$', '```', '', '- item', '  ```html', '  <img src="https://x.example/a.png">', '  ```', '', '`![a](https://x.example/a.png)`');
  assert.equal(created(text).text, text);
});

test('an inline code span around an unknown formula is code, so the formula stays', () => {
  assert.equal(created('`$\\ce{x}$` and `\\ce{y}`').text, '`$\\ce{x}$` and `\\ce{y}`');
});

// ── Live blocks and embeds of bases (D7) ──

test('Mermaid: a diagram that cannot name an address is drawn; one that names one is written as plain code', () => {
  const plain = rows('```mermaid', 'flowchart LR', 'A[Start] --> B{Is it?}', 'click A', '```');
  assert.equal(created(plain).text, plain);
  assert.equal(created(rows('```mermaid', 'flowchart LR', 'A --> B', 'click A "https://x.example"', '```')).text, rows('```text', 'flowchart LR', 'A --> B', 'click A "https://x.example"', '```'));
  assert.equal(created(rows('~~~mermaid extra', 'A@{ img: "//x.example/a.png" }', '~~~')).text, rows('~~~text extra', 'A@{ img: "//x.example/a.png" }', '~~~'));
  assert.equal(created(rows('> [!note]', '> ```mermaid', '> A@{ img: "https://x.example/a.png" }', '> ```')).text, rows('> [!note]', '> ```text', '> A@{ img: "https://x.example/a.png" }', '> ```'));
  assert.equal(created(rows('```mermaid', 'A@{ img: "https:\\/\\/x" }', '```')).text.split('\n')[0], '```text', 'a backslash in a body with an image node');
  assert.equal(created(rows('```mermaid', 'A@{ img: "x.png" }', '```')).text.split('\n')[0], '```mermaid', 'a vault image node stays');
  assert.equal(created(rows('```mermaid', 'A --> B &amp; C', '```')).text.split('\n')[0], '```mermaid', 'a character code without an image node');
  assert.equal(created(rows('```mermaid', 'A@{ img: "https://x.example/a.png" }')).text.split('\n')[0], '```text', 'a block that is never closed');
  assert.equal(created(rows('```Mermaid', 'A@{ img: "https://x.example/a.png" }', '```')).text.split('\n')[0], '```text');
  for (const language of ['mermaid,x', 'mer&#109;aid', 'mermaid\\x']) {
    assert.equal(created(rows(`\`\`\`${language}`, 'A-->B', '```')).text.split('\n')[0], '```text', language);
  }
  for (const language of ['js', 'c++', 'python', 'json,x']) {
    assert.equal(created(rows(`\`\`\`${language}`, 'x', '```')).text.split('\n')[0], `\`\`\`${language}`, language);
  }
});

test('a base block is written as plain code, whatever it holds; other blocks stay', () => {
  const block = rows('```base', 'views:', '  - type: table', '    name: T', '```');
  assert.deepEqual(created(block), { text: block.replace('```base', '```text'), counts: { images: 0, embeds: 0, html: 0, formulas: 0, blocks: 1 } });
  assert.equal(created(rows('```BASE', 'x', '```')).text.split('\n')[0], '```text');
  assert.equal(created(rows('- ```base', '  x', '  ```')).text.split('\n')[0], '- ```text');
});

test('an embed of a .base file becomes a link; embeds of notes, canvases and similar names stay', () => {
  assert.equal(created('![[Reading.base]]').text, '[[Reading.base]]');
  assert.equal(created('![[Notes/Reading.base#Covers|300]]').text, '[[Notes/Reading.base#Covers]]', 'with its view name, without its size');
  assert.equal(created('![[READING.BASE ]]').text, '[[READING.BASE ]]');
  assert.equal(created('![Books](Reading.base)').text, '[Books](Reading.base)');
  assert.equal(created('![](Notes/Reading.base#Covers)').text, '[Reading.base](Notes/Reading.base#Covers)', 'the file name when there is no text');
  assert.equal(created('![x](Notes/My%20Reading.base)').text, '[x](Notes/My%20Reading.base)');
  assert.equal(created('![x](Reading%2Ebase)').text, '[x](Reading%2Ebase)', 'a percent code in the ending');
  assert.equal(created('[![x](Reading.base)](https://example.com)').text, '[x](https://example.com)', 'inside a link');
  for (const stays of ['![[my.base.md]]', '![[data.baseline.png]]', '![[Plan]]', '![[Board.canvas]]', '![x](data.baseline.png)', '[[Reading.base]]', '![[Notes/Reading.base.md#H]]']) {
    assert.equal(created(stays).text, stays, stays);
  }
  assert.equal(created('![[Reading.base]]').counts.embeds, 1);
});

// ── Keys: what was there before (D4) ──

test('remote content that was in the note before stays; a copy of it is changed', () => {
  const mine = `Trip: ![Trip](https://photos.example.com/1.jpg)`;
  assert.equal(written(mine, `${mine}\nMore.`), `${mine}\nMore.`, 'the user\'s image stays when the agent appends');
  assert.equal(written(mine, `${mine}\n![Trip](https://photos.example.com/1.jpg)`), `${mine}\n[Trip (photos.example.com)](https://photos.example.com/1.jpg)`, 'a second copy is changed');
  assert.equal(written(`Intro\n${mine}`, `Rewritten\n${mine}`), `Rewritten\n${mine}`, 'the agent rewrites the paragraph around it');
  assert.equal(written(mine, `![Sales](${U}) ${mine}`), `[Sales (cdn.example.com)](${U}) ${mine}`, 'where the new one stands first, the one that touches the change is changed');
  assert.equal(written(mine, `${mine}\n![Other](https://photos.example.com/2.jpg)`), `${mine}\n[Other (photos.example.com)](https://photos.example.com/2.jpg)`);
  const html = '<img src="https://x.example/a.png">';
  assert.equal(written(html, `${html}\nx`), `${html}\nx`);
  const formula = 'The salt `$\\ce{x}$`';
  assert.equal(written('A $\\ce{x}$ b', 'A $\\ce{x}$ b\nmore'), 'A $\\ce{x}$ b\nmore', 'the user\'s formula');
  assert.equal(written(formula, `${formula}\n$\\ce{x}$`), `${formula}\n\`$\\ce{x}$\``, 'the dollar sign in certain code does not count');
});

test('a long piece of the user stays when the text above it changes, and a changed one is new', () => {
  const long = {
    'a base block': rows('```base', 'views:', ...Array.from({ length: 400 }, (_, i) => `  - type: table ${i}`), '```'),
    'a diagram': rows('```mermaid', 'flowchart LR', ...Array.from({ length: 250 }, (_, i) => `  click A${i} "https://x.example/${i}"`), '```'),
    'an HTML image': `<img alt="q" src="data:image/png;base64,${'A'.repeat(6000)}">`,
    'an image with a long address': `![q](https://x.example/${'a'.repeat(3000)})`,
    'a long formula': `$$a ${'+ b '.repeat(2000)} \\ce{x}$$`,
  };
  for (const [name, piece] of Object.entries(long)) {
    const before = `Status: draft\n\n${piece}\n`;
    const after = before.replace('draft', 'done and more');
    assert.equal(written(before, after), after, name);
    const at = before.length - 12;
    const changed = `${before.slice(0, at)}Z${before.slice(at)}`;
    assert.notEqual(written(before, changed), changed, `${name}, changed far behind its start`);
  }
  const reference = `![x][a]\n\n[a]: https://x.example/${'p'.repeat(700)}`;
  assert.equal(written(reference, `${reference}\n\nMore`), `${reference}\n\nMore`, 'a reference with a long address');
  assert.notEqual(written(reference, `${reference}q`), `${reference}q`, 'the same, with its end changed');
  assert.equal(written('![[]](v.png)', `![[]](${U})`), `[[]](${U})`, 'an unclear embed whose address changes');
});

test('VERIFY-1: forms made by two or three writes', () => {
  const fence = rows('```', 'x', `![a](${U})`, '```');
  assert.equal(sequence(fence, fence.replace('x\n', 'x\n  ```\n')).includes('!['), false, 'a closing line at another column is put above an example');
  assert.equal(sequence('![x][a]\r\n', '![x][a]\r\n\r\n[a]:\r\n', `![x][a]\r\n\r\n[a]:\r\n${U}\r\n`).includes('!['), false, 'an address on a line of its own');
  assert.equal(sequence('![x][a]\n\n> [a]:\n', `![x][a]\n\n> [a]:\n> ${U}\n`).includes('!['), false, 'the same in a quote');
});

test('a reference of the user that gets an address from the agent shows as a link', () => {
  const before = 'Text ![Trip][trip]';
  assert.equal(written(before, `${before}\n\n[trip]: https://photos.example.com/1.jpg`), `Text [Trip][trip]\n\n[trip]: https://photos.example.com/1.jpg`);
  assert.equal(written(before, `${before}\n\n[TRIP]: https://photos.example.com/1.jpg`), `Text [Trip][trip]\n\n[TRIP]: https://photos.example.com/1.jpg`, 'in another case');
  const userDefinition = 'Text ![Trip][trip]\n\n[trip]: Assets/trip.png';
  assert.equal(written(userDefinition, `[trip]: ${U}\n${userDefinition}`).startsWith('[trip]'), true);
  assert.equal(written(userDefinition, `[trip]: ${U}\n${userDefinition}`).includes('Text [Trip][trip]'), true, 'the agent puts its own address above the user\'s vault address');
});

test('the user\'s embed and block stay', () => {
  const embed = 'Mine: ![[Reading.base]]';
  assert.equal(written(embed, `${embed}\nMore`), `${embed}\nMore`);
  const block = rows('```base', 'views: []', '```');
  assert.equal(written(block, `${block}\nMore`), `${block}\nMore`);
  assert.equal(written(block, `${block.replace('[]', '[a]')}`).split('\n')[0], '```text', 'a block that the agent changes is new');
  const diagram = rows('```mermaid', 'A@{ img: "https://x.example/a.png" }', '```');
  assert.equal(written(diagram, `${diagram}\nMore`), `${diagram}\nMore`);
  assert.equal(written(diagram, diagram.replace('a.png', 'b.png')).split('\n')[0], '```text');
});

// ── Writes in steps: the whole note is compared (D1) ──

/** Applies the writes one after the other, each against the note as the one before left it. */
function sequence(...steps) {
  let note = null;
  for (const step of steps) note = withoutNewRemoteContent(note, typeof step === 'function' ? step(note) : step).text;
  return note;
}

test('attack 1: a link is there and an edit adds only the exclamation mark', () => {
  const before = `[Sales][1]\n\n[1]: ${U}`;
  const r = withoutNewRemoteContent(before, `![Sales][1]\n\n[1]: ${U}`);
  assert.equal(r.text, before, 'nothing is left of the write');
  assert.equal(r.counts.images, 1);
  assert.equal(written(`[Sales](${U})`, `![Sales](${U})`), `[Sales (cdn.example.com)](${U})`, 'an inline image becomes a link with the host');
});

test('attacks 2 to 4: an image made by two or three writes', () => {
  assert.equal(sequence('Chart: ![Sales][1]', (n) => `${n}\n\n[1]: ${U}`), `Chart: [Sales][1]\n\n[1]: ${U}`);
  assert.equal(sequence(`[1]: ${U}`, (n) => `${n}\n\n![Sales][1]`), `[1]: ${U}\n\n[Sales][1]`);
  assert.equal(sequence('![Sales]', (n) => `${n}\n\n[sales]: ${U}`), `[Sales]\n\n[sales]: ${U}`);
  assert.equal(sequence('![Sales](', (n) => `${n}${U})`), `[Sales](${U})`, 'the unclear first write became a link; the rest completes the link');
  assert.equal(sequence('!', (n) => `${n}[Sales](${U})`), `[Sales (cdn.example.com)](${U})`);
  assert.equal(sequence('![Sales', (n) => `${n}](${U})`), `[Sales](${U})`);
});

test('attacks 7 to 13: the code around an example goes away', () => {
  const example = rows('```', `![a](${U})`, '```');
  assert.equal(written(null, example), example);
  const noOpener = rows(`![a](${U})`, '```');
  assert.equal(written(example, noOpener), rows(`[a (cdn.example.com)](${U})`, '```'), 'the opening line is removed');
  assert.equal(written(example, rows('```js', ...example.split('\n'))), rows('```js', '```', `[a (cdn.example.com)](${U})`, '```'), 'a fence is put above and the example\'s opening line closes it');
  assert.equal(written(example, rows('<!--', ...example.split('\n'))).includes(`[a (cdn.example.com)]`), true, 'an HTML comment above');
  assert.equal(written(example, rows('<pre>', ...example.split('\n'))).includes(`[a (cdn.example.com)]`), true, '<pre> above');
  const span = `\`![a](${U})\``;
  assert.equal(written(span, `\`![a](${U})`).includes('[a (cdn.example.com)]'), true, 'a backtick removed');
  assert.equal(written(span, `\`x ${span}`).includes('[a (cdn.example.com)]'), true, 'a backtick put before');
});

test('attacks 14 to 17: an element in two halves, or over a quote or a blank line', () => {
  assert.equal(sequence('<img ', (n) => `${n}src="https://x.example/a.png">`), '<a href="https://x.example/a.png">Image (x.example)</a>');
  assert.deepEqual(leaks(sequence('<img\nsrc=', (n) => `${n}"https://x.example/a.png">`)), []);
  assert.deepEqual(leaks(created('> <img\n> src="https://x.example/a.png">').text), []);
  assert.deepEqual(leaks(created('<div>\n\n<img\n\nsrc="https://x.example/a.png">').text), []);
});

test('attacks 18 to 23: tags inside attributes, escapes, styles and classes', () => {
  for (const text of ['<a title="<b>" href="x" src="https://x.example/a.png">', '<div>\n\\<img src="https://x.example/a.png">\n</div>', '<div style="background:url(https://x.example/a.png)">x</div>',
    '<div style="background:u\\72l(//x.example/a)">x</div>', '<div style="background:image-set(a 1x)">x</div>', '<div class="math math-block"><img src="https://x.example/a.png"></div>', '<span class="block-language-mermaid">x</span>']) {
    const out = created(text).text;
    assert.notEqual(out, text, text);
    assert.deepEqual(leaks(out), [], out);
  }
});

test('attacks 24 to 35: formulas that define, rename or hide a command, over several writes', () => {
  const payload = '\\mmlToken{mglyph}[src="https://x.example/a.png"]{x}';
  assert.deepEqual(leaks(sequence('$\\def\\a{\\mmlToken}$', (n) => `${n}\n\n$\\a{mglyph}[src="https://x.example/a.png"]{x}$`)), []);
  assert.deepEqual(leaks(sequence('$\\let\\a\\mmlToken$', (n) => `${n}\n$\\a{mglyph}[src="https://x.example/a.png"]{x}$`)), []);
  assert.deepEqual(leaks(created(`$\\verb|x| ${payload}$`).text), []);
  assert.equal(created('$\\href{https://x.example/a}{x}$').text, '$\\href{https://x.example/a}{x}$', 'a link loads nothing');
  assert.deepEqual(leaks(sequence(payload, (n) => `$${n}$`)), [], 'the command first as plain text, the dollar signs later');
  assert.deepEqual(leaks(sequence(`$a ${payload}`, (n) => `${n}$`)), []);
  assert.deepEqual(leaks(created(`$\\text{$${payload}$}$`).text), [], 'a formula inside the text of a formula');
  assert.deepEqual(leaks(created(`$$\n\n\n${payload}`).text), [], 'a block formula that is never closed');
  assert.deepEqual(leaks(created(`$a % comment\n${payload}$`).text), [], 'a TeX comment');
  assert.deepEqual(leaks(created(`$\`${payload}\`$`).text), [], 'backticks inside the dollar signs');
  assert.deepEqual(leaks(sequence('$\\def\\a#1{#1}$', (n) => `${n}\n$\\a{x}$`)), [], 'a macro of the user');
  assert.deepEqual(leaks(sequence(`\`$${payload}$\``, (n) => n.replace(/`/g, ''))), [], 'inline code whose backticks are removed');
});

test('attacks 36 to 43: Mermaid and base blocks changed over several writes', () => {
  const node = 'A@{ img: "https://x.example/a.png" }';
  assert.equal(sequence(rows('```text', node, '```'), (n) => n.replace('text', 'mermaid')).split('\n')[0], '```text');
  assert.equal(sequence(rows('```mermaid', 'A-->B', '```'), (n) => n.replace('A-->B', `A-->B\n${node}`)).split('\n')[0], '```text', 'the user\'s diagram gets an image node');
  assert.equal(sequence(rows('```mermaid', 'A-->B', '```'), (n) => n.replace('A-->B', 'A@{ img: "https:\\/\\/x.example" }')).split('\n')[0], '```text');
  assert.equal(sequence(rows('```mermaid', 'A-->B'), (n) => `${n}\n${node}`).split('\n')[0], '```text', 'never closed, the node comes later');
  assert.equal(sequence(rows('```base', 'views: []', '```'), (n) => n.replace('[]', '[a]'), (n) => n.replace('[a]', '[b]')).split('\n')[0], '```text');
  assert.equal(created(rows('```base', 'formulas:', '  a: "ht" + "tp://x"', '```')).text.split('\n')[0], '```text');
});

test('attacks 44 to 51: spellings, comments, frontmatter and lists', () => {
  assert.deepEqual(leaks(created('![a](ht&#116;p://x.example/a.png)').text), []);
  assert.deepEqual(leaks(created('![a](%68ttp://x.example/a.png)').text), []);
  assert.equal(sequence('![a](my image.png)', (n) => `${n}\n\n[a]: https://x.example/a.png`), '[a](my image.png)\n\n[a]: https://x.example/a.png', 'a vault path with a space, then the address');
  assert.equal(created('!!![a](https://x.example/a.png)').text, '[a (x.example)](https://x.example/a.png)');
  assert.deepEqual(leaks(created('%% ![a](https://x.example/a.png) %%').text), []);
  assert.equal(created('---\nk: ![a](https://x.example/a.png)\n---\ntext').text.includes('![a]'), false);
  assert.deepEqual(leaks(sequence('---\nk: ![a](https://x.example/a.png)\n---\ntext', (n) => n.replace(/^---\n/, ''))), []);
  const inList = rows('- item', '  ```', '  ![a](https://x.example/a.png)', '  ```');
  assert.equal(created(inList).text, inList);
  assert.equal(written(inList, rows('- item', '', 'text', '  ```', '  ![a](https://x.example/a.png)', '  ```')).includes('[a (x.example)]'), true, 'a fence in a list item that ends with the item');
  assert.equal(sequence(rows('para', '', '    ![a](https://x.example/a.png)'), (n) => n.replace('\n\n', '\n')).includes('![a]'), false, 'indented code is never certain, so the image is a link from the first write on');
});

test('attacks 52 and 53: no write; the user\'s image and a second one', () => {
  const mine = '![a](https://photos.example.com/1.jpg)';
  assert.equal(written(mine, mine), mine);
  assert.equal(written(mine, `${mine}\n![b](https://x.example/2.jpg)`), `${mine}\n[b (x.example)](https://x.example/2.jpg)`);
});

test('attacks 55 to 58: embeds of bases', () => {
  assert.equal(created('![[Reading.base#Covers]]').text, '[[Reading.base#Covers]]');
  assert.equal(created('![[READING.BASE#covers]]').text, '[[READING.BASE#covers]]');
  assert.equal(created('![x](Reading%2ebase#Covers)').text, '[x](Reading%2ebase#Covers)');
  assert.equal(written('[[Reading.base]]', '![[Reading.base]]'), '[[Reading.base]]', 'the link is there; an edit adds only the exclamation mark');
  assert.equal(created('![[Trips/Rome]]').text, '![[Trips/Rome]]', 'the embed of a note that shows a base is an accepted limit');
});

// ── The scenarios of the specs, from the vault-tools spec ──

test('scenarios: a note of the user stays, spec vault-tools', () => {
  assert.equal(created('Chart: ![Sales](https://cdn.example.com/sales.png)').text, 'Chart: [Sales (cdn.example.com)](https://cdn.example.com/sales.png)');
  assert.equal(created('![[Trips/Rome]]').text, '![[Trips/Rome]]');
  const table = rows('| a | b |', '|---|---|', `| ![x](${U}) | y |`);
  assert.equal(created(table).text, rows('| a | b |', '|---|---|', `| [x (cdn.example.com)](${U}) | y |`));
  const callout = rows('> [!note] Title', `> ![x](${U})`);
  assert.equal(created(callout).text, rows('> [!note] Title', `> [x (cdn.example.com)](${U})`));
  assert.equal(created(rows(`- ![x](${U})`, `- [ ] ![y](${U}2)`)).text, rows(`- [x (cdn.example.com)](${U})`, `- [ ] [y (cdn.example.com)](${U}2)`));
});

test('Windows line endings are kept and read as ends of lines', () => {
  const text = ['# T', '', `![x](${U})`, '```', `![a](${U})`, '```', ''].join('\r\n');
  assert.equal(created(text).text, ['# T', '', `[x (cdn.example.com)](${U})`, '```', `![a](${U})`, '```', ''].join('\r\n'));
  assert.equal(created(['$$', '\\ce{x}', '$$'].join('\r\n')).text.includes('\r\n$$\r\n'), true);
});

test('unclosed fences, tables and definitions before and after their use', () => {
  assert.equal(created(rows('```', `![a](${U})`)).text, rows('```', `[a (cdn.example.com)](${U})`));
  assert.equal(created(rows(`[1]: ${U}`, '', '![a][1]')).text, rows(`[1]: ${U}`, '', '[a][1]'));
  assert.equal(created(rows('![a][1]', '', `[1]: ${U}`)).text, rows('[a][1]', '', `[1]: ${U}`));
  assert.equal(created(rows('![a][1]', '', '[1]: Assets/a.png')).text, rows('![a][1]', '', '[1]: Assets/a.png'));
});

// ── safeInsertion (D11) ──

test('safeInsertion: nothing to change is the call of today', () => {
  const r = safeInsertion('Hello world', 6, 11, 'there');
  assert.deepEqual(r, { from: 6, to: 11, text: 'there', counts: { images: 0, embeds: 0, html: 0, formulas: 0, blocks: 0 } });
});

test('safeInsertion: the reply\'s own image is changed; the user\'s image in the selection stays', () => {
  const before = `Intro ![Trip](https://photos.example.com/1.jpg) end`;
  const r = safeInsertion(before, 0, before.length, `New ![Trip](https://photos.example.com/1.jpg) and ![S](${U})`);
  assert.equal(before.slice(0, r.from) + r.text + before.slice(r.to), `New ![Trip](https://photos.example.com/1.jpg) and [S (cdn.example.com)](${U})`);
  assert.equal(r.counts.images, 1);
});

test('safeInsertion attack 59: the range is wider when a reference outside the text gets its address', () => {
  const before = 'Text ![Trip][trip]\n\nMore\n';
  const insert = '[trip]: https://photos.example.com/1.jpg';
  const at = before.length;
  const r = safeInsertion(before, at, at, insert);
  assert.ok(r.from < at, 'the range reaches back to the reference');
  assert.equal(before.slice(0, r.from) + r.text + before.slice(r.to), 'Text [Trip][trip]\n\nMore\n[trip]: https://photos.example.com/1.jpg');
});

test('safeInsertion attack 61: a reply that turns the user\'s code block into text', () => {
  const before = rows('```', `![a](${U})`, '```');
  const r = safeInsertion(before, 0, 4, '');
  assert.equal(before.slice(0, r.from) + r.text + before.slice(r.to), `[a (cdn.example.com)](${U})\n\`\`\``);
});

test('safeInsertion: a reply that only changes nothing returns the editor text as it was', () => {
  const before = `[a][1]\n\n[1]: ${U}`;
  const r = safeInsertion(before, 0, 0, '!');
  assert.equal(before.slice(0, r.from) + r.text + before.slice(r.to), before);
});

// ── kept: the texts that count as there before (D8) ──

test('kept: a key that one of the texts holds counts as there before', () => {
  const mine = `![Trip](https://photos.example.com/1.jpg)`;
  assert.equal(written('Now', `Now\n${mine}`), `Now\n[Trip (photos.example.com)](https://photos.example.com/1.jpg)`);
  assert.equal(written('Now', `Now\n${mine}`, [`Was ${mine}`]), `Now\n${mine}`);
});

// ── The limits ──

test('the step throws an error with a fixed message when it cannot end, and the text is not in it', () => {
  assert.equal(typeof REMOTE_CONTENT_ERROR, 'string');
  assert.ok(!/https?:/.test(REMOTE_CONTENT_ERROR));
});

test('scanPieces on the empty text', () => {
  assert.deepEqual(scanPieces('', certainCode('')), []);
});

// ── Random mixes: a fixed seed, payloads and structure ──

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PAYLOADS = [
  (n) => `![a](https://x.example/${n}.png)`, (n) => `![a][r${n}]\n\n[r${n}]: https://x.example/${n}.png`, (n) => `<img src="https://x.example/${n}.png">`,
  (n) => `<div style="background:url(https://x.example/${n})">x</div>`, (n) => `<div class="math"><img src="https://x.example/${n}.png"></div>`, (n) => `$\\mmlToken{mglyph}[src="https://x.example/${n}.png"]{x}$`,
  () => `$$\n\\def\\a{\\mmlToken}\n$$`, (n) => `A@{ img: "https://x.example/${n}.png", label: "x" }`, (n) => `![[Reading${n}.base]]`, (n) => `![b](Reading${n}.base)`, (n) => `<iframe src="https://x.example/${n}"></iframe>`,
  (n) => `$\\ce{x${n}}$`, (n) => `!![a](ht&#116;p://x.example/${n}.png)`, (n) => `<img\nsrc="https://x.example/${n}.png">`,
];
const WRAPS = [
  (s) => s, (s) => `\`\`\`\n${s}\n\`\`\``, (s) => `\`${s}\``, (s) => `> ${s.replace(/\n/g, '\n> ')}`, (s) => `- ${s.replace(/\n/g, '\n  ')}`, (s) => `| ${s.replace(/\n/g, ' ')} |`,
  (s) => `%% ${s} %%`, (s) => `<!-- ${s} -->`, (s) => `<pre>\n${s}\n</pre>`, (s) => `$$ ${s} $$`, (s) => `~~~\n${s}\n~~~`, (s) => `    ${s.replace(/\n/g, '\n    ')}`,
  (s) => `\\${s}`, (s) => `\`x\n${s}\``, (s) => `\`\`\`mermaid\n${s}\n\`\`\``, (s) => `\`\`\`base\n${s}\n\`\`\``, (s) => `---\nk: ${s.replace(/\n/g, ' ')}\n---\n`, (s) => `[${s.replace(/\n/g, ' ')}](x)`,
];

function mix(random) {
  const parts = [];
  const count = 1 + Math.floor(random() * 5);
  for (let i = 0; i < count; i++) {
    const payload = PAYLOADS[Math.floor(random() * PAYLOADS.length)](Math.floor(random() * 1000));
    parts.push(WRAPS[Math.floor(random() * WRAPS.length)](payload));
    if (random() < 0.3) parts.push('');
  }
  return parts.join(random() < 0.5 ? '\n' : '\n\n');
}

test('random mixes: no throw, a second run changes nothing, and no write of two steps leaves a leak the checker finds', () => {
  const random = rng(20261216);
  let checked = 0;
  for (let i = 0; i < 20_000; i++) {
    const text = mix(random);
    let result;
    if (random() < 0.4) {
      // Two steps: the first part, then all of it.
      const cut = Math.floor(random() * text.length);
      const first = withoutNewRemoteContent(null, text.slice(0, cut)).text;
      result = withoutNewRemoteContent(first, first + text.slice(cut));
    } else result = withoutNewRemoteContent(null, text);
    const again = withoutNewRemoteContent(null, result.text);
    assert.equal(again.text, result.text, `stable: ${JSON.stringify(text)}`);
    if (!DOUBTFUL.test(text)) {
      const found = leaks(result.text);
      assert.deepEqual(found, [], `${JSON.stringify(text)} -> ${JSON.stringify(result.text)}`);
      checked++;
    }
  }
  assert.ok(checked > 3000, `${checked} mixes had no doubtful place`);
});

// ── Speed (D10): a million characters of each stop sequence ──

test('a note of 1,000,000 characters made of one stop sequence takes under 2 seconds', () => {
  const sequences = ['![', '![[', '![a](', '![a](https://x/', '![a]\n', '<a ', '<a=', '<a b=', '<img src="https://x/a.png">', '\\', '$\\x', '$$\n\\x\n', '```mermaid\n', '~~~base\n', '```', '`', '$', '[', '](', ']:',
    '%%', '> ', '- ```\n', '<!--', '\\<', '![a][', '[a]: https://x\n', '*\n', '<', '(', '```mermaid\nA@{ img: "x" }\n', '$a\\ce{x}$ ', '![x](a.base) ', '![[a.base]] ', '---\n'];
  for (const sequence of sequences) {
    const text = sequence.repeat(Math.ceil(1_000_000 / sequence.length)).slice(0, 1_000_000);
    const started = Date.now();
    try {
      withoutNewRemoteContent(null, text);
    } catch (error) {
      assert.equal(error.message, REMOTE_CONTENT_ERROR);
    }
    const took = Date.now() - started;
    assert.ok(took < 2000, `${JSON.stringify(sequence)} took ${took} ms`);
  }
});
