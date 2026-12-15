// maskMarkdown, unmask, classifyAddress and remoteImageLabel (safe-reply-rendering,
// design.md D2 and D3): the masked text holds no image syntax and no HTML that is
// not one of the allowed forms, whatever the text; unmasking gives the text back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { maskMarkdown, unmask, classifyAddress, remoteImageLabel, findUnmasked, ALLOWED_TAGS, ALT_LIMIT, unmaskProse } = loadSource('core/chat/safe-markdown.ts');

/** The checker of the tests, independent of the module's scanner: every `<` starts an allowed form. */
function problems(masked) {
  const found = [];
  if (masked.includes('![')) found.push('image syntax');
  for (let i = masked.indexOf('<'); i >= 0; i = masked.indexOf('<', i + 1)) {
    const rest = masked.slice(i);
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)( ?\/)?>/.exec(rest);
    if (rest.startsWith('<!--') && !rest.startsWith('<!-->') && !rest.startsWith('<!--->')) {
      const end = rest.indexOf('-->', 4);
      if (end >= 0 && !rest.slice(0, end).includes('--!>')) continue;
    }
    if (/^<(https?:\/\/|mailto:)[^\s<>]*>/i.test(rest)) continue;
    if (tag && ALLOWED_TAGS.has(tag[2].toLowerCase()) && !(tag[1] === '/' && tag[3])) continue;
    found.push(`< at ${i}: ${rest.slice(0, 20)}`);
  }
  return found;
}

const HOSTILE = [
  '![a](https://example.com/a.png)',
  '![a][r]\n\n[r]: https://example.com/a.png',
  '![[Probe]]',
  '![[Probe|100x50]]',
  '[![build](https://img.example/b.svg)](https://example.com/ci)',
  '<img src="https://example.com/a.png">',
  '<IMG SRC=x>',
  '<iframe src="https://example.com"></iframe>',
  '<b onclick="x()">bold</b>',
  '<b\nonclick="x()">bold</b>',
  '<img\nsrc=x>',
  '<video poster="x"></video>',
  '<svg><image href="x"/></svg>',
  '<style>@import url(x)</style>',
  '<input type="image" src="x">',
  '&#60;img src=x&#62;',
  '&lt;img src=x&gt;',
  '<!--> <img src=x> -->',
  '<!---> <img src=x> -->',
  '<!-- a --!> <img src=x> -->',
  '<!-- a <img src=x> -->',
  '<!-- a <!-- b --> <img src=x> -->',
  '<!-- unfinished <img src=x>',
  '<!--',
  '<!-',
  '<http://a.example/x"><img src=x>',
  '<https://a.example/x y><img src=x>',
  '<http://a.example/<img src=x>>',
  '<mailto:a@b.example><img src=x>',
  '</b><img src=x>',
  '<b></b></b><img src=x>',
  '<br></br>',
  '<br/><img src=x>',
  '<b/><img src=x>',
  '<br / ><img src=x>',
  'a < b and $x<y$',
  '`![a](https://example.com/a.png)`',
  '```\n![a](https://example.com/a.png)\n<img src=x>\n```',
  '    ![a](https://example.com/a.png)',
  '| a |\n|---|\n| ![x](https://example.com/t.png) |',
  '> [!note]\n> ![x](https://example.com/c.png)',
  '![a](<my image.png>)',
  '![a](<https://example.com/a b.png>)',
  '![a](data:image/png;base64,AAAA)',
  '![a](DATA:IMAGE/png;base64,AAAA)',
  '![a](file:///etc/a.png)',
  '![b](//server/share/b.png)',
  '![c](\\\\server\\share\\c.png)',
  '![a](javascript:alert(1))',
  '[ref]: <https://example.com/x.png>\n\n![a][ref]',
  '![a](https://example.com/a.png "title <img src=x>")',
  '![nested [brackets]](https://example.com/a.png)',
  '!![a](https://example.com/a.png)',
  '\\![a](https://example.com/a.png)',
  '![\n](https://example.com/a.png)',
  '![a]\n(https://example.com/a.png)',
  '<<img src=x>',
  '<<b>img src=x>',
  '< img src=x>',
  '<\timg src=x>',
  '<b><img src=x></b>',
  '\u202e![a](x)',
  '\uE000![a](x)\uE001<img src=x>\uE002',
];

test('the masked text has no image syntax and no HTML outside the allowed forms (hostile list)', () => {
  for (const text of HOSTILE) {
    const masked = maskMarkdown(text);
    assert.deepEqual(problems(masked.text), [], `masked: ${JSON.stringify(text)}`);
    assert.equal(findUnmasked(masked.text), null, JSON.stringify(text));
    assert.equal(unmask(masked.text, masked.marks), text, `round trip: ${JSON.stringify(text)}`);
  }
});

/** A small deterministic generator (mulberry32). */
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('the property holds over generated texts and over every cut of them (fixed seed)', () => {
  const pieces = ['<', '>', '!', '[', ']', '(', ')', '-', '--', '-->', '<!--', '</', '/', ' ', '\n', '"', '=', ':', 'd', 'data:image/', 'b', 'br', 'img', 'src', 'http://', '`', '$', '\\', '&#60;', '<b>', '</b>', '<br>', '![', '](', '](<', '>)', '<img src=x>', '<http://a.example>'];
  const next = rng(20261215);
  for (let n = 0; n < 400; n++) {
    let text = '';
    const length = 1 + Math.floor(next() * 14);
    for (let k = 0; k < length; k++) text += pieces[Math.floor(next() * pieces.length)];
    for (let cut = 0; cut <= text.length; cut++) {
      const part = text.slice(0, cut);
      const masked = maskMarkdown(part);
      assert.deepEqual(problems(masked.text), [], `masked: ${JSON.stringify(part)}`);
      assert.equal(unmask(masked.text, masked.marks), part, `round trip: ${JSON.stringify(part)}`);
    }
  }
});

test('each allowed form stays as written', () => {
  for (const text of ['H<sub>2</sub>O', 'one<br>two', 'one<br/>two', 'one<br />two', '<hr>', '<B>bold</B>', '<details><summary>s</summary>x</details>', '<kbd>Ctrl</kbd>', '<http://example.com/x>', '<https://example.com/x?a=b>', '<mailto:a@b.example>', '<!-- hidden -->', '<!---->', '<!-- a - b -->']) {
    const masked = maskMarkdown(text);
    assert.equal(masked.text, text, text);
    assert.equal(masked.html, 0);
  }
});

test('a tag with an attribute, an unknown tag and a lone closing tag do not stay', () => {
  for (const text of ['<b onclick="x()">', '<b class=x>', '<img src=x>', '<iframe>', '<div>', '<a href=x>', '<script>', '</b>', '</b></b>', '</br>', '<br></br>', '<b/>', '<b\n>']) {
    const masked = maskMarkdown(text);
    assert.ok(masked.html > 0, text);
    assert.ok(!masked.text.includes('<') || masked.text !== text, text);
  }
  const tag = maskMarkdown('<b onclick="x()">bold</b>');
  assert.ok(!tag.text.startsWith('<b'), 'the opening tag with an attribute is masked');
  assert.ok(tag.text.endsWith('</b>') === false, 'a closing tag without an allowed opening one is masked');
});

test('a closing tag stays only while its opening tag is open', () => {
  assert.equal(maskMarkdown('<b>x</b>').text, '<b>x</b>');
  assert.equal(maskMarkdown('<b>x</b></b>').html, 1);
  assert.equal(maskMarkdown('<b>x</i>').html, 1);
});

test('comments stay hidden when closed, also the short forms are masked', () => {
  assert.equal(maskMarkdown('a <!-- c --> b').html, 0);
  for (const text of ['<!-->', '<!--->', '<!-- never closed', '<!-- a --!> <img src=x>', '<!-- a -']) {
    const masked = maskMarkdown(text);
    assert.ok(masked.html >= 1, text);
    assert.deepEqual(problems(masked.text), [], text);
  }
  // Inside a closed comment every `<` is masked, so nothing in it can become a tag.
  const inside = maskMarkdown('<!-- <img src=x> -->');
  assert.ok(!inside.text.includes('<img'));
});

test('autolinks stay, with no space or bracket', () => {
  assert.equal(maskMarkdown('<https://example.com/a>').html, 0);
  assert.equal(maskMarkdown('<https://example.com/a b>').html, 1);
  assert.equal(maskMarkdown('<https://example.com/a<img src=x>>').html >= 1, true);
  assert.equal(maskMarkdown('<ftp://example.com/a>').html, 1);
});

test('an image mark is swapped for `![`, wikilink embeds too, and the counts are kept', () => {
  const one = maskMarkdown('![a](https://example.com/a.png) and ![[Note]]');
  assert.equal(one.images, 2);
  assert.equal(one.embeds, 1);
  assert.ok(!one.text.includes('!['));
  assert.equal(one.text.split(one.marks.bang).length - 1, 2);
});

test('the angle-bracket address loses its brackets and spaces, and gets them back', () => {
  const masked = maskMarkdown('![a](<Wiki/my image.png>)');
  assert.ok(!masked.text.includes('<'));
  assert.ok(!masked.text.includes(' i'), 'the space inside the address is a mark');
  assert.equal(unmask(masked.text, masked.marks), '![a](<Wiki/my image.png>)');
  // As an address (what Obsidian puts in an attribute) the brackets are gone and the space is back.
  const address = masked.text.slice(masked.text.indexOf('(') + 1, masked.text.lastIndexOf(')'));
  assert.equal(unmask(address, masked.marks, { address: true }), 'Wiki/my image.png');
});

test('an address with a mark percent-encoded unmasks as an address only', () => {
  const masked = maskMarkdown('[x](<a b.png>)');
  const encoded = encodeURIComponent(masked.marks.open) + 'a' + encodeURIComponent(masked.marks.space) + 'b.png' + encodeURIComponent(masked.marks.close);
  assert.equal(unmask(encoded, masked.marks, { address: true }), 'a b.png');
  assert.equal(unmask(encoded.toLowerCase(), masked.marks, { address: true }), 'a b.png', 'lower-case hex');
  assert.equal(unmask(encoded, masked.marks), encoded, 'in text the percent form is text');
});

test('data:image/ is masked, in any case, and comes back', () => {
  for (const text of ['![a](data:image/png;base64,AAAA)', '[a](Data:Image/png;base64,AAAA)', 'data:image/svg+xml;utf8,x']) {
    const masked = maskMarkdown(text);
    assert.ok(!/data:image\//i.test(masked.text), text);
    assert.equal(unmask(masked.text, masked.marks), text);
  }
  assert.equal(maskMarkdown('data:text/plain,x').text, 'data:text/plain,x');
});

test('the marks avoid characters the text uses', () => {
  const text = '\uE000\uE001\uE002 ![a](x) <img>';
  const masked = maskMarkdown(text);
  const marks = Object.values(masked.marks);
  assert.equal(new Set(marks).size, marks.length);
  for (const mark of marks) assert.ok(!text.includes(mark), 'a mark the text uses');
  assert.equal(unmask(masked.text, masked.marks), text);
});

test('too many private-use characters in the text makes masking throw, so the guard fails closed', () => {
  let all = '';
  for (let code = 0xe000; code <= 0xf8ff; code++) all += String.fromCharCode(code);
  assert.throws(() => maskMarkdown(all));
});

test('only HTML-like `<` is counted: a comparison is masked but is not HTML', () => {
  const masked = maskMarkdown('a < b, c<d and <img src=x>');
  assert.equal(masked.html, 2);
  assert.ok(!masked.text.includes('<'));
});

test('findUnmasked sees what the masking missed', () => {
  assert.equal(findUnmasked('plain'), null);
  assert.equal(findUnmasked('a ![b](c)'), 'image');
  assert.equal(findUnmasked('<img src=x>'), 'html');
  assert.equal(findUnmasked('<b>x</b> <br>'), null);
});

test('classifyAddress: remote addresses name their host', () => {
  assert.deepEqual(classifyAddress('https://cdn.example.com/c.png?q=1'), { kind: 'remote', host: 'cdn.example.com' });
  assert.deepEqual(classifyAddress('HTTP://CDN.Example.com/c.png'), { kind: 'remote', host: 'cdn.example.com' });
  assert.deepEqual(classifyAddress('https://example.com:8443/x'), { kind: 'remote', host: 'example.com:8443' });
  assert.deepEqual(classifyAddress('https://github.com@evil.example/x.png'), { kind: 'remote', host: 'evil.example' });
  assert.deepEqual(classifyAddress('https://user:pw@evil.example/x.png'), { kind: 'remote', host: 'evil.example' });
  assert.deepEqual(classifyAddress('https://bücher.example/x.png'), { kind: 'remote', host: 'xn--bcher-kva.example' });
});

test('classifyAddress: everything that is not a vault path, http(s) or a data image is text', () => {
  for (const address of ['file:///etc/a.png', 'FILE:///etc/a.png', '//server/share/b.png', '\\\\server\\share\\c.png', '/\\server/x', 'javascript:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'ftp://example.com/a.png', 'C:\\Users\\a.png', 'https://', 'https://exa mple.com/x', '']) {
    assert.deepEqual(classifyAddress(address), { kind: 'text' }, address);
  }
});

test('classifyAddress: data images and vault paths', () => {
  assert.deepEqual(classifyAddress('data:image/png;base64,AAAA'), { kind: 'data-image' });
  assert.deepEqual(classifyAddress('DATA:IMAGE/svg+xml,x'), { kind: 'data-image' });
  assert.deepEqual(classifyAddress('Wiki/Chart.png'), { kind: 'vault', path: 'Wiki/Chart.png' });
  assert.deepEqual(classifyAddress('Wiki/My%20Chart.png'), { kind: 'vault', path: 'Wiki/My Chart.png' });
  assert.deepEqual(classifyAddress('Wiki/100%.png'), { kind: 'vault', path: 'Wiki/100%.png' });
  assert.deepEqual(classifyAddress('Chart'), { kind: 'vault', path: 'Chart' });
});

test('remoteImageLabel: alt text and host, or "Image" and host; a long alt text keeps the host', () => {
  assert.equal(remoteImageLabel('Sales chart', 'cdn.example.com'), 'Sales chart (cdn.example.com)');
  assert.equal(remoteImageLabel('', 'cdn.example.com'), 'Image (cdn.example.com)');
  assert.equal(remoteImageLabel('  \n ', 'cdn.example.com'), 'Image (cdn.example.com)');
  assert.equal(remoteImageLabel('a\nb', 'h.example'), 'a b (h.example)');
  const long = remoteImageLabel('x'.repeat(500), 'cdn.example.com');
  assert.ok(long.endsWith('(cdn.example.com)'));
  assert.ok(long.length <= ALT_LIMIT + ' (cdn.example.com)'.length);
});

test('classifyAddress: an address that leaves the vault only once decoded is text', () => {
  for (const address of ['%2F%2Fhost/a.png', '/%5Chost/a.png', '\\server\\share\\a.png', 'http%3A//host/a.png', 'ht\ttp://host/a.png']) {
    assert.deepEqual(classifyAddress(address), { kind: 'text' }, JSON.stringify(address));
  }
});

test('an escaped `\\<` and `\\![` lose their backslash in prose and keep it in code; two backslashes escape nothing', () => {
  const written = 'a \\< b \\![x](y) \\\\<i';
  const { text, marks, images } = maskMarkdown(written);
  assert.equal(images, 0, 'an ordinary link after a `!`, no image');
  assert.ok(!text.includes('![') && !text.includes('<'));
  assert.equal(unmask(text, marks), written);
  assert.equal(unmaskProse(text, marks), 'a < b ![x](y) \\\\<i');
});
