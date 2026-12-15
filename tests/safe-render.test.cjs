// The guard behind the chat's renderMarkdown (safe-reply-rendering, design.md
// D1 and D3 to D6): former images and embeds, code and external links kept
// from other plugins, the check after the render and failing closed, with the
// log points. A fake renderer draws what Obsidian 1.15.1 draws (probes of task
// 1.2) and runs the post processors in order, so tests act as another plugin.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { FakeElement, createEl, createSpan, fakeDocument } = require('./helpers/fake-dom.cjs');
const { fakeObsidian } = require('./helpers/fake-obsidian-render.cjs');
const { fakeNotes } = require('./helpers/fake-notes.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

globalThis.createEl = createEl;
globalThis.createSpan = createSpan;
globalThis.document = fakeDocument;
const copied = [];
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (text) => { copied.push(text); } } }, configurable: true });

const fo = fakeObsidian();
const { SafeMarkdown } = loadSource('ui/chat/safe-render.ts', { obsidian: fo.obsidian });
const { markUnresolved } = loadSource('ui/chat/note-links.ts');
const { MarkdownStream, OPEN_BLOCK_MS } = loadSource('ui/chat/markdown-stream.ts');

const VAULT = ['Plan.md', 'Projects/Plan.md', 'Files/chart.png', 'Files/clip.mp4', 'Files/note.pdf', 'Files/My Chart.png'];

function setup({ register = true, notes = fakeNotes(VAULT) } = {}) {
  fo.reset();
  copied.length = 0;
  const guard = new SafeMarkdown();
  if (register) fo.add((el) => guard.process(el), Number.MIN_SAFE_INTEGER);
  const rec = recordingLogger();
  const log = rec.logger.forSource('chat-session');
  const render = async (markdown, { final = true, id = 'm1', withNotes = true } = {}) => {
    const el = new FakeElement('div');
    await guard.render({ app: {}, component: {}, markdown, el, info: { id, final }, log, ...(withNotes ? { notes } : {}) });
    return el;
  };
  return { guard, render, entries: rec.entries, notes };
}

/** A compact picture of an element, for comparing trees. */
function dump(node) {
  if (node.nodeType === 3) return JSON.stringify(node.data);
  const attrs = Object.entries(node.attributes).map(([k, v]) => `${k}=${v}`).join(' ');
  const inner = node.childNodes.map(dump).join(',');
  return `${node.tagName.toLowerCase()}${[...node.classes].map((c) => `.${c}`).join('')}${attrs ? `[${attrs}]` : ''}(${inner})`;
}

const PRIVATE = /[-]/;
const everyText = (el) => el.all().filter((n) => n.nodeType === 3).map((n) => n.data);
const links = (el) => el.querySelectorAll('a');
const cleanOf = (el) => el.all().every((n) => (n.nodeType === 3 ? !PRIVATE.test(n.data) : Object.values(n.attributes).every((v) => !PRIVATE.test(v) && !/%EE%/i.test(v))));

// ── 3.1 the guard's own steps ─────────────────────────────────────────────────

test('an element of a note is untouched by the first processor', () => {
  const { guard } = setup();
  const note = new FakeElement('div');
  note.createEl('pre').createEl('code', { cls: 'language-js', text: 'let a = "<b>"' });
  note.createEl('p').createEl('a', { cls: 'external-link', text: 'x', attr: { href: 'https://example.com' } });
  note.createEl('p', { text: 'a < b ![x](y)' });
  const before = dump(note);
  guard.process(note);
  assert.equal(dump(note), before);
});

test('a later processor sees no image syntax and no HTML in text, also what entities made', async () => {
  const { render } = setup();
  const seen = [];
  fo.add((el) => seen.push(...everyText(el)));
  const el = await render('see ![alt](https://example.com/a.png) and <img src=x> and a < b and &#33;[x](y) and &lt;b>');
  assert.ok(seen.length > 0);
  for (const piece of seen) {
    assert.ok(!piece.includes('!['), `image syntax: ${piece}`);
    assert.ok(!piece.includes('<'), `HTML: ${piece}`);
  }
  assert.ok(cleanOf(el), 'no mark is left');
});

test('text and addresses are right at the end, also for comparisons and tags shown as text', async () => {
  const { render } = setup();
  const el = await render('a < b and <img src=x> and &lt;b> and ![x](https://example.com/a.png)');
  assert.equal(el.textContent, 'a < b and <img src=x> and <b> and x (example.com)');
  const [a] = links(el);
  assert.equal(a.getAttribute('href'), 'https://example.com/a.png');
  assert.equal(a.getAttribute('aria-label'), 'https://example.com/a.png');
});

test('the renderer gets the masked text: no image syntax, no HTML', async () => {
  const { render } = setup();
  await render('![a](https://example.com/a.png) <iframe src="x"></iframe>');
  assert.equal(fo.renders.length, 1);
  assert.ok(!fo.renders[0].markdown.includes('!['));
  assert.ok(!fo.renders[0].markdown.includes('<'));
});

// ── 3.2 former images and embeds ──────────────────────────────────────────────

test('a remote image is a link with its alt text and host; the full address is the tooltip', async () => {
  const { render } = setup();
  const el = await render('![Sales chart](https://cdn.example.com/c.png?q=text) ![](https://cdn.example.com/d.png) ![logo](https://github.com@evil.example/x.png)');
  const [a, b, c] = links(el);
  assert.equal(a.textContent, 'Sales chart (cdn.example.com)');
  assert.equal(a.getAttribute('href'), 'https://cdn.example.com/c.png?q=text');
  assert.equal(a.getAttribute('aria-label'), 'https://cdn.example.com/c.png?q=text');
  assert.equal(a.getAttribute('rel'), 'noopener nofollow');
  assert.ok(a.hasClass('external-link'));
  assert.equal(b.textContent, 'Image (cdn.example.com)');
  assert.equal(c.textContent, 'logo (evil.example)');
  assert.equal(el.querySelectorAll('img').length, 0);
});

test('a remote image written as a reference, in a table or a callout shows as a link too', async () => {
  const { render } = setup();
  const el = await render('![a](https://one.example/a.png) and ![b](https://two.example/b.png)');
  assert.deepEqual(links(el).map((a) => a.textContent), ['a (one.example)', 'b (two.example)']);
});

test('an image inside a link leaves the link working and shows as its alt text, or its host without one', async () => {
  const { render } = setup();
  const el = await render('[![build](https://img.example/b.svg)](https://example.com/ci) [![](https://img.example/c.svg)](https://example.com/ci2)');
  const [a, b] = links(el);
  assert.equal(a.textContent, 'build');
  assert.equal(a.getAttribute('href'), 'https://example.com/ci');
  assert.equal(b.textContent, 'Image (img.example)');
  assert.ok(!el.all().some((n) => n.nodeType === 3 && n.data.includes('img.example') && n !== b.children[0] && !b.textContent.includes('img.example')), 'no address of the inner image is left');
  for (const a2 of links(el)) assert.ok(!/img\.example\/[bc]\.svg/.test(Object.values(a2.attributes).join(' ')));
});

test('an image from the vault is Obsidian\'s embed, with its size, and loads after the processors', async () => {
  const { render } = setup();
  const el = await render('![chart](Files/chart.png) ![chart|100x50](Files/chart.png) ![[Files/clip.mp4]] ![](Files/My%20Chart.png)');
  const embeds = el.querySelectorAll('.internal-embed');
  assert.equal(embeds.length, 4);
  assert.equal(embeds[0].getAttribute('src'), 'Files/chart.png');
  assert.equal(embeds[0].getAttribute('alt'), 'chart');
  assert.equal(embeds[1].getAttribute('alt'), 'chart');
  assert.equal(embeds[1].getAttribute('width'), '100');
  assert.equal(embeds[1].getAttribute('height'), '50');
  assert.equal(embeds[2].getAttribute('src'), 'Files/clip.mp4');
  assert.equal(embeds[3].getAttribute('src'), 'Files/My Chart.png');
  assert.ok(embeds.every((e) => e.hasClass('is-loaded')), 'Obsidian loaded them after the processors');
});

test('a note embed is a link with the note\'s shortest label that opens as a note link', async () => {
  const { render, notes } = setup();
  const el = await render('![[Projects/Plan]] and ![[Plan#Goals]]');
  const [a, b] = links(el);
  assert.equal(a.textContent, notes.noteIdentity('Projects/Plan.md').label);
  assert.ok(a.hasClass('internal-link'));
  assert.equal(a.getAttribute('data-note-path'), 'Projects/Plan.md');
  assert.equal(a.getAttribute('data-href'), notes.noteIdentity('Projects/Plan.md').link);
  assert.equal(b.getAttribute('data-note-path'), 'Plan.md');
  assert.ok(b.getAttribute('data-href').endsWith('#Goals'));
  assert.equal(el.querySelectorAll('.internal-embed').length, 0, 'nothing of the note\'s content');
});

test('a missing note or another file is a link; a missing one gets the unresolved look', async () => {
  const { render, notes } = setup();
  const el = await render('![[Ideas]] ![[Files/note.pdf]]');
  const [missing, pdf] = links(el);
  assert.equal(missing.getAttribute('data-href'), 'Ideas');
  assert.equal(pdf.getAttribute('data-href'), 'Files/note.pdf');
  markUnresolved(el, { notes, log: { error() {}, warn() {} } }, 'm1');
  assert.ok(missing.hasClass('is-unresolved'));
  assert.ok(!pdf.hasClass('is-unresolved'));
});

test('without a resolver every vault address is a link and nothing is embedded', async () => {
  const { render } = setup();
  const el = await render('![chart](Files/chart.png) ![[Plan]]', { withNotes: false });
  assert.equal(el.querySelectorAll('.internal-embed').length, 0);
  assert.equal(links(el).length, 2);
});

test('a data image shows as an image; other addresses show as the text that was written', async () => {
  const { render } = setup();
  const el = await render('![a](data:image/png;base64,AAAA)');
  const [img] = el.querySelectorAll('img');
  assert.equal(img.getAttribute('src'), 'data:image/png;base64,AAAA');
  assert.equal(img.getAttribute('alt'), 'a');
  const text = await render('![a](file:///etc/a.png) ![b](//server/share/b.png) ![c](\\\\server\\share\\c.png)');
  assert.equal(text.textContent, '![a](file:///etc/a.png) ![b](//server/share/b.png) ![c](\\\\server\\share\\c.png)');
  assert.equal(links(text).length, 0, 'text, not a link');
  assert.equal(text.querySelectorAll('img').length, 0);
});

test('an address Obsidian\'s sanitizer dropped leaves the alt text alone', async () => {
  const { render } = setup();
  const el = await render('![click me](javascript:void)');
  assert.equal(el.textContent, 'click me');
});

test('a later processor for external links is given neither an ordinary link nor one made from a remote image', async () => {
  const { render } = setup();
  const seen = [];
  fo.add((el) => seen.push(...el.querySelectorAll('a.external-link')));
  const el = await render('[report](https://example.com/r) and ![chart](https://cdn.example.com/c.png) and https://example.com/bare');
  assert.equal(seen.length, 0);
  assert.deepEqual(links(el).map((a) => a.textContent), ['report', 'chart (cdn.example.com)', 'https://example.com/bare']);
  assert.deepEqual(links(el).map((a) => a.getAttribute('href')), ['https://example.com/r', 'https://cdn.example.com/c.png', 'https://example.com/bare']);
});

// ── 3.3 code and external links ───────────────────────────────────────────────

test('other plugins\' processors for code blocks, inline code and diagrams find nothing', async () => {
  const { render } = setup();
  const found = { block: 0, inline: 0, mermaid: 0, pre: 0 };
  fo.add((el) => {
    found.block += el.querySelectorAll('code.language-probe').length;
    found.mermaid += el.querySelectorAll('code.language-mermaid').length;
    found.pre += el.querySelectorAll('pre').length;
    found.inline += el.querySelectorAll('code').length;
  });
  const el = await render('```probe\nrun me\n```\n\ninline `= 1 + 1` here\n\n```mermaid\ngraph TD\nA-->B\n```\n\n```js\nlet a = 1;\n```');
  assert.deepEqual(found, { block: 0, inline: 0, mermaid: 0, pre: 0 });
  const codes = el.querySelectorAll('code');
  assert.deepEqual(codes.map((c) => c.textContent), ['run me', '= 1 + 1', 'graph TD\nA-->B', 'let a = 1;']);
});

test('code shows exactly what was written, image and HTML syntax too', async () => {
  const { render } = setup();
  const code = '![a](https://example.com/a.png)\n<img src="x">\n$x$ [[Plan]]';
  const el = await render('```\n' + code + '\n```\n\nand `![a](https://example.com/a.png)` and `<b onclick="x">`');
  const codes = el.querySelectorAll('code');
  assert.equal(codes[0].textContent, code);
  assert.equal(codes[1].textContent, '![a](https://example.com/a.png)');
  assert.equal(codes[2].textContent, '<b onclick="x">');
  assert.equal(links(el).length, 0);
});

test('fenced code keeps its highlighting and a copy button that copies the code as written', async () => {
  const { render } = setup();
  const el = await render('```js\nlet a = "<b>";\n```');
  const [pre] = el.querySelectorAll('pre');
  const code = pre.querySelector('code');
  assert.ok(code.hasClass('is-loaded'));
  assert.ok(code.children[0].getAttribute('data-html').includes('class="token js"'), 'highlighted with Prism');
  const buttons = pre.querySelectorAll('button');
  assert.equal(buttons.length, 1);
  assert.ok(buttons[0].hasClass('copy-code-button'));
  assert.equal(buttons[0].icon, 'copy');
  buttons[0].click();
  assert.deepEqual(copied, ['let a = "<b>";']);
});

test('when Prism cannot load the code shows without colours and still copies', async () => {
  const { render } = setup();
  fo.state.prismFails = true;
  const el = await render('```js\nlet a = 1;\n```');
  const [pre] = el.querySelectorAll('pre');
  assert.equal(pre.querySelector('code').textContent, 'let a = 1;');
  assert.equal(pre.querySelectorAll('button').length, 1);
});

test('note links, tags and places in the same text stay for other plugins; place and order of everything are kept', async () => {
  const { render } = setup();
  const seen = [];
  fo.add((el) => seen.push(...el.querySelectorAll('a').map((a) => a.textContent)));
  const el = await render('start [[Plan]] then [one](https://example.com/1) and `a` then #tag [h](#heading) then https://example.com/2 and `b` end\n\n```js\nx\n```\n\n[two](https://example.com/3)');
  assert.deepEqual(seen, ['Plan', '#tag', 'h']);
  const sequence = el.all().filter((n) => (n.nodeType === 1 && ['a', 'code', 'pre'].includes(n.tagName.toLowerCase()))).map((n) => `${n.tagName.toLowerCase()}:${n.textContent}`);
  assert.deepEqual(sequence, ['a:Plan', 'a:one', 'code:a', 'a:#tag', 'a:h', 'a:https://example.com/2', 'code:b', 'pre:x', 'code:x', 'a:two']);
});

test('a link comes back with its text and address as written, also with code in its text', async () => {
  const { render } = setup();
  const el = await render('[`code` here](https://example.com/c?a=1&b=<x>) and [t](https://example.com/t "title")');
  const [a, b] = links(el);
  assert.equal(a.getAttribute('href'), 'https://example.com/c?a=1&b=<x>');
  assert.equal(a.textContent, '`code` here');
  assert.equal(b.getAttribute('href'), 'https://example.com/t "title"');
});

test('code in the list, in a table and several blocks keep their order', async () => {
  const { render } = setup();
  const el = await render('```js\none\n```\n\ntext `two` text\n\n```\nthree\n```');
  assert.deepEqual(el.querySelectorAll('code').map((c) => c.textContent), ['one', 'two', 'three']);
  assert.equal(el.querySelectorAll('.kinetic-code-slot, .kinetic-link-slot').length, 0);
});

// ── 3.4 the check after the render and failing closed ─────────────────────────

test('a remote address a later processor added is removed, with one warning; vault and data addresses stay', async () => {
  const { render, entries } = setup();
  fo.add((el) => {
    el.createEl('img', { attr: { src: 'https://evil.example/x.png?q=secret text' } });
    el.createEl('img', { attr: { src: 'app://vault/Files/chart.png?1' } });
    el.createEl('img', { attr: { src: 'data:image/png;base64,AAAA' } });
    el.createEl('iframe', { attr: { src: 'https://evil.example/f' } });
    el.createEl('video', { attr: { poster: '//evil.example/p.png' } });
    el.createEl('img', { attr: { srcset: 'app://vault/a.png 1x, https://evil.example/b.png 2x' } });
    el.createEl('div', { attr: { style: 'background:url(https://evil.example/s.png)' } });
    el.createEl('div', { attr: { style: 'background:url(app://vault/s.png)' } });
    el.createEl('svg').createEl('use', { attr: { href: 'https://evil.example/sprite.svg#a' } });
    el.createEl('svg').createEl('use', { attr: { href: '#local' } });
  });
  const el = await render('hello');
  assert.deepEqual(el.querySelectorAll('img').map((i) => i.getAttribute('src') ?? i.getAttribute('srcset')).filter(Boolean), ['app://vault/Files/chart.png?1', 'data:image/png;base64,AAAA']);
  assert.equal(el.querySelectorAll('iframe').length, 0);
  assert.equal(el.querySelectorAll('video').length, 0);
  assert.equal(el.querySelectorAll('div').length, 1);
  assert.equal(el.querySelectorAll('use').length, 1);
  const warns = entries.filter((e) => e.level === 'warn');
  assert.equal(warns.length, 1);
  assert.ok(warns[0].text.startsWith('Content that points outside was removed after the render'));
  assert.ok(!/evil|secret/.test(warns[0].text));
  await render('hello again');
  assert.equal(entries.filter((e) => e.level === 'warn').length, 1, 'one warning per message');
});

test('an embed\'s vault path is not an address the check removes', async () => {
  const { render, entries } = setup();
  const el = await render('![chart](Files/chart.png)');
  assert.equal(el.querySelectorAll('.internal-embed').length, 1);
  assert.equal(entries.filter((e) => e.level === 'warn').length, 0);
});

test('when masking throws the target is empty, the renderer is not called, and the render rejects', async () => {
  const { render } = setup();
  let all = '';
  for (let code = 0xe000; code <= 0xf8ff; code++) all += String.fromCharCode(code);
  const el = new FakeElement('div');
  el.createEl('p', { text: 'old' });
  const { guard } = setup();
  await assert.rejects(guard.render({ app: {}, component: {}, markdown: all, el, info: { id: 'x', final: true }, log: { debug() {}, warn() {}, error() {}, info() {} } }));
  assert.equal(el.children.length, 0);
  assert.equal(fo.renders.length, 0);
  void render;
});

test('a processor that throws leaves the target empty and rejects', async () => {
  const notes = fakeNotes(VAULT);
  notes.resolveNote = () => { throw new Error('resolver gone'); };
  const { guard } = setup({ notes });
  const el = new FakeElement('div');
  await assert.rejects(guard.render({ app: {}, component: {}, markdown: '![a](Files/chart.png)', el, info: { id: 'x', final: true }, log: { debug() {}, warn() {}, error() {}, info() {} }, notes }), /resolver gone/);
  assert.equal(el.children.length, 0);
});

test('a render in which the first processor did not run leaves the target empty and rejects every later render before it starts', async () => {
  const { render } = setup({ register: false });
  await assert.rejects(render('![a](https://example.com/a.png)'));
  assert.equal(fo.renders.length, 1);
  await assert.rejects(render('hello'));
  assert.equal(fo.renders.length, 1, 'the renderer was not called again');
});

test('a render that Obsidian rejects leaves the target empty', async () => {
  const { guard } = setup();
  const original = fo.obsidian.MarkdownRenderer.render;
  fo.obsidian.MarkdownRenderer.render = async (_a, _m, el) => { el.createEl('p', { text: 'half' }); throw new Error('boom'); };
  const el = new FakeElement('div');
  try {
    await assert.rejects(guard.render({ app: {}, component: {}, markdown: 'x', el, info: { id: 'x', final: true }, log: { debug() {}, warn() {}, error() {}, info() {} } }), /boom/);
  } finally {
    fo.obsidian.MarkdownRenderer.render = original;
  }
  assert.equal(el.children.length, 0);
});

test('a final text logs one debug line with counts, a streamed block none, and no line holds an address, a host or text', async () => {
  const { render, entries } = setup();
  await render('![a](https://secret-host.example/a.png?token=abc) and ![b](https://other.example/b.png) <iframe src="https://secret-host.example"></iframe> ![[Ideas]]', { final: false });
  assert.equal(entries.length, 0);
  await render('![a](https://secret-host.example/a.png?token=abc) and ![b](https://other.example/b.png) <iframe src="https://secret-host.example"></iframe> ![[Ideas]]');
  const lines = entries.filter((e) => e.source === 'chat-session');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'debug');
  assert.ok(lines[0].text.startsWith('Content not loaded in the chat'));
  assert.match(lines[0].text, /"images":2/);
  assert.match(lines[0].text, /"embeds":1/);
  assert.match(lines[0].text, /"html":2/);
  for (const entry of entries) assert.ok(!/secret-host|other\.example|token|iframe|Ideas|abc/.test(entry.text), entry.text);
});

test('a final text with nothing to say logs nothing', async () => {
  const { render, entries } = setup();
  await render('plain **text** with `code` and [[Plan]] and a < b');
  assert.equal(entries.length, 0);
});

// ── Through the stream, as a reply arrives ───────────────────────────────────

test('a streamed image or tag in pieces never reaches the renderer as an image or a tag, at any time', async () => {
  const { guard, entries } = setup();
  const timers = fakeTimers();
  const ctx = {
    renderMarkdown: (markdown, el, info) => guard.render({ app: {}, component: {}, markdown, el, info, log: { debug() {}, warn() {}, error() {}, info() {} } }),
    setIcon() {},
    log: { debug() {}, warn() {}, error() {}, info() {} },
    timers,
    now: () => 0,
    verbose: false,
  };
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };
  const target = new FakeElement('div');
  const stream = new MarkdownStream(target, ctx, 'reply-1');
  const full = 'First paragraph.\n\nLook ![chart](https://example.com/c.png) and <img src="https://example.com/t.png"> here.\n\n```js\nlet a = "![x](https://example.com/x.png)";\n```\n\nEnd.';
  for (let cut = 1; cut <= full.length; cut += 3) {
    stream.update(full.slice(0, cut), true);
    timers.advance(OPEN_BLOCK_MS);
    await flush();
  }
  stream.update(full, false);
  await flush();
  assert.ok(fo.renders.length > 5, 'many renders happened');
  for (const { markdown } of fo.renders) {
    assert.ok(!markdown.includes('!['), `image syntax reached the renderer: ${markdown}`);
    assert.ok(!markdown.includes('<'), `HTML reached the renderer: ${markdown}`);
  }
  const final = target.find('kinetic-md-final');
  assert.ok(final, 'the final render replaced the blocks');
  // The bare address inside the tag's text is an ordinary link, as Obsidian makes of any address; nothing loads from it.
  assert.deepEqual(links(final).map((a) => a.textContent), ['chart (example.com)', 'https://example.com/t.png"']);
  assert.equal(final.querySelectorAll('img').length, 0);
  assert.ok(final.textContent.includes('<img src="https://example.com/t.png'));
  assert.equal(final.querySelector('code').textContent, 'let a = "![x](https://example.com/x.png)";');
  assert.equal(entries.filter((e) => e.level === 'warn').length, 0);
});

test('the order with the note-path converter: a path in prose still becomes a link, an image\'s address is not changed into one', async () => {
  const { render, notes } = setup();
  const { linkNotePaths } = loadSource('core/chat/note-paths.ts');
  const lookup = { notePath: (w) => notes.notePathOf(w), resolveLink: (l) => { const p = notes.resolveNote(l); return p && /\.md$/.test(p) ? p : null; }, identity: (p, sub) => notes.noteIdentity(p, sub) };
  const prepared = linkNotePaths('see Projects/Plan.md and ![chart](Files/chart.png) and ![other](https://cdn.example.com/c.png?p=Projects/Plan.md)', lookup).markdown;
  assert.ok(prepared.includes('![chart](Files/chart.png)'));
  assert.ok(prepared.includes('![other](https://cdn.example.com/c.png?p=Projects/Plan.md)'));
  const el = await render(prepared);
  assert.deepEqual(links(el).map((a) => a.textContent), ['Projects/Plan', 'other (cdn.example.com)']);
  assert.equal(links(el)[0].getAttribute('data-href'), 'Projects/Plan');
  assert.equal(el.querySelectorAll('.internal-embed').length, 1);
});

// ── found by VERIFY-1 ─────────────────────────────────────────────────────────

test('a note link whose address is outside is kept from other plugins like an external link', async () => {
  const { render } = setup();
  const seen = [];
  fo.add((el) => seen.push(...links(el).map((a) => a.getAttribute('href'))));
  const el = await render('[[https://host.example/x]] [[//host.example/y]] ![b](http%3A//host.example/z) [[Plan]]');
  assert.deepEqual(seen, ['Plan']);
  assert.ok(el.textContent.startsWith('https://host.example/x //host.example/y ![b](http%3A//host.example/z) Plan'));
});

test('an image by reference inside a link shows as its alt text, or its host', async () => {
  const { render } = setup();
  fo.state.drawn = false;
  fo.state.renderHook = (el) => {
    const mark = fo.renders.at(-1).markdown[0];
    for (const text of [`${mark}[build][1]`, `${mark}[][1]`, `${mark}[note]`]) el.createEl('a', { cls: 'external-link', text, attr: { href: 'https://example.com/ci' } });
  };
  const el = await render('![build][1]\n\n[1]: https://img.example/b.svg');
  assert.deepEqual(links(el).map((a) => a.textContent), ['build', 'Image (img.example)', '![note]']);
});

test('the label of a remote image leaves out the size and an alt text that is the address', async () => {
  const { render } = setup();
  const el = await render('![Chart|300x200](https://cdn.example/c.png) ![[https://cdn.example/d.png]]');
  assert.deepEqual(links(el).map((a) => a.textContent), ['Chart (cdn.example)', 'Image (cdn.example)']);
  // Obsidian reads the size of an embed from its attributes, not from the alt text.
  const [embed] = (await render('![[Files/chart.png|60]]')).querySelectorAll('.internal-embed');
  assert.deepEqual([embed.getAttribute('width'), embed.getAttribute('height'), embed.getAttribute('alt')], ['60', null, 'Files/chart.png']);
});

test('an HTML `pre` without `code`, or with text beside it, shows its text once', async () => {
  const { render } = setup();
  fo.state.drawn = false;
  fo.state.renderHook = (el) => {
    el.createEl('pre', { text: 'plain' });
    const mixed = el.createEl('pre', { text: 'a ' });
    mixed.createEl('code', { text: 'b' });
  };
  const el = await render('x');
  assert.deepEqual(el.querySelectorAll('pre').map((pre) => pre.textContent), ['plain', 'a b']);
});

test('an escaped `<` shows without its backslash, in code with it; an escaped `![` is a `!` and a link', async () => {
  const { render } = setup();
  const el = await render('a \\< b `c \\< d` \\![e](https://host.example/e)');
  assert.equal(el.textContent, 'a < b c \\< d !e');
  assert.ok(cleanOf(el));
});

// ── 6.1 formulas: taken out, drawn by the guard (D4, D6, D7) ──────────────────

/** A processor like another plugin's: it records every link and formula it is given, and what any of them holds. */
function watchLinks() {
  const seen = { links: [], formulas: 0, mjx: 0 };
  fo.add((el) => {
    for (const a of el.querySelectorAll('a')) seen.links.push(a.getAttribute('href'));
    seen.formulas += el.querySelectorAll('.math').length;
    seen.mjx += el.querySelectorAll('mjx-container').length;
  });
  return seen;
}

test('a link processor finds neither a link nor a formula for \\href, inline, as a block and in a callout', async () => {
  const { render } = setup();
  const seen = watchLinks();
  fo.state.renderHook = (el) => {
    const callout = el.createEl('div', { cls: 'callout' });
    callout.createEl('div', { cls: 'callout-content' }).createEl('p').createSpan({ cls: 'math math-inline', text: '\\href{https://host.example/c}{c}' });
  };
  const el = await render('inline $\\href{https://host.example/a}{a}$ and\n\n$$\\href{https://host.example/b}{b}$$');
  assert.deepEqual(seen, { links: [], formulas: 0, mjx: 0 });
  assert.equal(fo.math.drawnByProcessor, 0);
  assert.equal(fo.math.renders.length, 3);
  // The guard drew all three; the links in them stay (a link is not loaded).
  assert.equal(el.querySelectorAll('mjx-container').length, 3);
  assert.deepEqual(links(el).map((a) => a.getAttribute('href')).sort(), ['https://host.example/a', 'https://host.example/b', 'https://host.example/c']);
});

test('formulas keep order and place, with text and links around them', async () => {
  const { render } = setup();
  const el = await render('one $a$ two [x](https://example.com/p) three $b$ four\n\n$$c$$\n\nfive');
  assert.equal(el.textContent.replace(/\s+/g, ' ').trim(), 'one a two x three b four c five');
  const order = el.all().filter((n) => n.nodeType === 1 && (n.hasClass('math') || n.tagName === 'A')).map((n) => (n.hasClass('math') ? `m:${n.textContent}` : `a:${n.textContent}`));
  assert.deepEqual(order, ['m:a', 'a:x', 'm:b', 'm:c']);
  assert.equal(el.querySelector('.kinetic-math-slot'), null);
});

test('display is right for both kinds; the outer element keeps its classes and is loaded', async () => {
  const { render } = setup();
  const el = await render('$a$ and\n\n$$b$$');
  assert.deepEqual(fo.math.renders, [{ source: 'a', display: false }, { source: 'b', display: true }]);
  const [inline, block] = el.querySelectorAll('.math');
  assert.ok(inline.hasClass('math-inline') && inline.hasClass('is-loaded'));
  assert.ok(block.hasClass('math-block') && block.hasClass('is-loaded'));
  assert.equal(inline.querySelectorAll('mjx-container').length, 1);
  assert.equal(block.querySelector('mjx-container').getAttribute('display'), 'true');
});

test('math is unmasked before it is drawn: x<y and ![a] reach renderMath as written', async () => {
  const { render } = setup();
  const el = await render('and $x<y ![a]$');
  assert.deepEqual(fo.math.renders, [{ source: 'x<y ![a]', display: false }]);
  assert.ok(el.textContent.includes('x<y ![a]'));
  assert.ok(cleanOf(el));
});

test('a formula that cannot be drawn shows its source and the rest of the text renders', async () => {
  const { render } = setup();
  fo.state.renderMath = (source) => { if (source === 'bad') throw new Error('parse'); return new FakeElement('mjx-container'); };
  const el = await render('good $ok$ bad $bad$ **after**');
  const [ok, bad] = el.querySelectorAll('.math');
  assert.equal(ok.querySelectorAll('mjx-container').length, 1);
  assert.equal(bad.textContent, 'bad');
  assert.equal(bad.querySelectorAll('mjx-container').length, 0);
  assert.ok(el.textContent.includes('after'));
});

test('when MathJax does not load, every formula shows its source and the rest renders', async () => {
  const { render, entries } = setup();
  fo.state.mathLoadFails = true;
  const el = await render('a $x<y$ b $$z$$ c [l](https://example.com/l)');
  assert.deepEqual(el.querySelectorAll('.math').map((m) => m.textContent), ['x<y', 'z']);
  assert.equal(fo.math.renders.length, 0);
  assert.equal(links(el).length, 1);
  assert.equal(entries.filter((e) => e.level === 'warn').length, 0);
});

test('a text without a formula does not load MathJax', async () => {
  const { render } = setup();
  await render('plain **text** with `code` and [a](https://example.com)');
  assert.equal(fo.math.loads, 0);
  assert.equal(fo.math.finishes, 0);
});

test('a remote src in a drawn formula is removed with one warning that counts the rest of the message too; a link in it stays', async () => {
  const { render, entries } = setup();
  fo.state.renderHook = (el) => el.createEl('p').createEl('img', { attr: { src: 'https://tracker.example/p.gif' } });
  fo.state.renderMath = () => {
    const container = new FakeElement('mjx-container');
    container.createEl('img', { attr: { src: 'https://tracker.example/f.png' } });
    container.createEl('a', { text: 'l', attr: { href: 'https://example.com/l' } });
    return container;
  };
  const el = await render('$x$');
  assert.equal(el.querySelectorAll('img').length, 0);
  assert.equal(links(el).length, 1);
  const warns = entries.filter((e) => e.level === 'warn');
  assert.equal(warns.length, 1);
  assert.match(warns[0].text, /"count":2/);
  assert.ok(!JSON.stringify(entries).includes('tracker.example'));
});

test('finishRenderMath is called once per render, after the last formula, and the render does not wait for it', async () => {
  const { render } = setup();
  let release;
  fo.state.finish = () => new Promise((resolve) => { release = resolve; });
  const done = render('$a$ $b$ $$c$$');
  const result = await Promise.race([done.then(() => 'rendered'), new Promise((resolve) => setTimeout(() => resolve('waited'), 50))]);
  assert.equal(result, 'rendered');
  assert.equal(fo.math.finishes, 1);
  assert.equal(fo.math.renders.length, 3);
  release();
});

test('a rejected finishRenderMath is caught', async () => {
  const { render } = setup();
  fo.state.finish = () => Promise.reject(new Error('css'));
  await render('$a$');
  await new Promise((resolve) => setImmediate(resolve));
});

test('a formula in the text of an external link stays with that link and shows as its source', async () => {
  const { render } = setup();
  const seen = watchLinks();
  const el = await render('[see $x$](https://example.com/p)');
  assert.deepEqual(seen, { links: [], formulas: 0, mjx: 0 });
  assert.equal(fo.math.renders.length, 0);
  assert.equal(links(el).length, 1);
});

// ── 7.1 only formulas of known commands are drawn (D7) ───────────────────────

const MML = '\\mmlToken{mglyph}[src="http://127.0.0.1:8765/x.png"]{}';

test('a refused formula never reaches renderMath, shows unmasked and keeps its place next to one that is drawn', async () => {
  const { render } = setup();
  const el = await render(`before $\\alpha + x<y$ middle $${MML}$ after $$\\frac{a}{b}$$ end`);
  assert.deepEqual(fo.math.renders.map((r) => r.source), ['\\alpha + x<y', '\\frac{a}{b}']);
  const formulas = el.querySelectorAll('.math');
  assert.equal(formulas.length, 3);
  assert.equal(formulas[1].textContent, MML);
  assert.ok(!formulas[1].hasClass('is-loaded'));
  assert.equal(formulas[1].querySelectorAll('mjx-container').length, 0);
  assert.equal(el.querySelector('.kinetic-math-slot'), null);
  assert.deepEqual(formulas.map((n) => n.hasClass('is-loaded')), [true, false, true]);
});

test('the string that was checked is the one drawn', async () => {
  const { render } = setup();
  await render('$a \\\\ b ![c] \\, \\href{https://example.com/p}{x}$');
  assert.equal(fo.math.renders.length, 1);
  assert.equal(fo.math.renders[0].source, 'a \\\\ b ![c] \\, \\href{https://example.com/p}{x}');
});

test('a macro hides nothing: \\def, \\let and \\verb show as their source and nothing is drawn', async () => {
  const { render } = setup();
  const sources = ['\\def\\zy#1{\\mmlToken{mglyph}[src="#1"]{}}\\zy{http://127.0.0.1:8765/y.png}', '\\let\\zz\\mmlToken', '\\verb\\alpha\\\\mmlToken{x}'];
  const el = await render(sources.map((s) => `$${s}$`).join(' and '));
  assert.equal(fo.math.renders.length, 0);
  assert.deepEqual(el.querySelectorAll('.math').map((m) => m.textContent), sources);
});

test('a text with only refused formulas does not load MathJax', async () => {
  const { render } = setup();
  const el = await render(`a $${MML}$ b $$\\unknown{x}$$ c`);
  assert.equal(fo.math.loads, 0);
  assert.equal(fo.math.finishes, 0);
  assert.equal(fo.math.renders.length, 0);
  assert.equal(el.querySelectorAll('.math').length, 2);
});

test('a refused formula in a callout, a block and a table is refused too', async () => {
  const { render } = setup();
  fo.state.renderHook = (el) => {
    const callout = el.createEl('div', { cls: 'callout' });
    callout.createEl('div', { cls: 'callout-content' }).createEl('p').createSpan({ cls: 'math math-inline', text: MML });
  };
  const el = await render(`$$${MML}$$\n\n| a |\n| - |\n| $${MML}$ |`);
  assert.equal(fo.math.renders.length, 0);
  assert.ok(el.querySelectorAll('.math').length >= 2);
  assert.ok(el.querySelectorAll('.math').every((m) => m.textContent === MML));
});

test('the debug line counts formulas, also as the only count, and holds no command name and no source', async () => {
  const { render, entries } = setup();
  const text = `$${MML}$ and $\\alpha$ and $\\def\\q{1}$`;
  await render(text, { final: false });
  assert.equal(entries.length, 0);
  await render(text);
  const lines = entries.filter((e) => e.level === 'debug');
  assert.equal(lines.length, 1);
  assert.ok(lines[0].text.startsWith('Content not loaded in the chat'));
  assert.match(lines[0].text, /"formulas":2/);
  assert.match(lines[0].text, /"images":0/);
  for (const entry of entries) assert.ok(!/mmlToken|mglyph|127\.0\.0\.1|def|alpha|8765/.test(entry.text), entry.text);
});

test('a final text with known formulas only logs nothing', async () => {
  const { render, entries } = setup();
  await render('$\\alpha$ and $x$');
  assert.equal(entries.length, 0);
});
