// A fake of what the guard needs from Obsidian (safe-reply-rendering): a
// `MarkdownRenderer.render` that draws the elements Obsidian 1.15.1 draws for
// the forms the probes of task 1.2 checked, then runs the post processors in
// `sortOrder`, as the real one does; `loadPrism`, `sanitizeHTMLToDom`,
// `Platform` and `setIcon`. Tests register their own processors like another
// plugin would.
const { FakeElement, FakeText, setIcon } = require('./fake-dom.cjs');

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Draws `markdown` into `el` the way Obsidian's parser does for the forms the tests use. */
function draw(markdown, el) {
  let p = null;
  const para = () => (p ??= el.createEl('p'));
  const token = /```([\w+-]*)\n([\s\S]*?)\n?```|`([^`\n]+)`|\$([^$\n]+)\$|\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|\[((?:[^[\]]|\[[^\]]*\]\([^)]*\))*)\]\(([^)]*)\)|https?:\/\/[^\s<>)]+|#([A-Za-z][\w-]*)|&#33;|&#60;|&lt;/g;
  let last = 0;
  const text = (value) => {
    if (!value) return;
    const last = para().children[para().children.length - 1];
    // The parser makes one text node of a run of text and entities.
    if (last && last.nodeType === 3) last.data += value;
    else para().appendChild(new FakeText(value));
  };
  for (const m of markdown.matchAll(token)) {
    text(markdown.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[0].startsWith('```')) {
      p = null;
      const pre = el.createEl('pre', m[1] ? { cls: `language-${m[1]}` } : {});
      pre.createEl('code', { cls: m[1] ? `language-${m[1]}` : '', text: m[2] });
    } else if (m[3] !== undefined) para().createEl('code', { text: m[3] });
    else if (m[4] !== undefined) para().createSpan({ cls: 'math math-inline', text: m[4] });
    else if (m[5] !== undefined) para().createEl('a', { cls: 'internal-link', text: m[6] ?? m[5], attr: { 'data-href': m[5], href: m[5] } });
    else if (m[8] !== undefined) {
      const address = m[8];
      if (/^(javascript|vbscript):/i.test(address)) para().createEl('a', { cls: 'external-link', text: m[7] });
      else if (SCHEME.test(address) || address.startsWith('//')) para().createEl('a', { cls: 'external-link', text: m[7], attr: { href: address, 'aria-label': address, rel: 'noopener nofollow', target: '_blank' } });
      else para().createEl('a', { cls: 'internal-link', text: m[7], attr: { 'data-href': address, href: address } });
    } else if (m[9] !== undefined) para().createEl('a', { cls: 'tag', text: `#${m[9]}`, attr: { href: `#${m[9]}` } });
    else if (m[0] === '&#33;') text('!');
    else if (m[0] === '&#60;' || m[0] === '&lt;') text('<');
    else para().createEl('a', { cls: 'external-link', text: m[0], attr: { href: m[0], rel: 'noopener nofollow', target: '_blank' } });
  }
  text(markdown.slice(last));
}

/**
 * `{ obsidian, processors, renders, prism }`: the module mock for `loadSource`, the registered post processors
 * (`add(fn, sortOrder)` like `registerMarkdownPostProcessor`), and every render call. `renderHook(el)` runs after the
 * parse and before the processors, for a test that wants to draw something Obsidian would.
 */
function fakeObsidian({ prefix = 'app://vault/', prism = true } = {}) {
  const processors = [];
  const renders = [];
  const state = { renderHook: null, prismFails: false, drawn: true };
  const obsidian = {
    MarkdownRenderer: {
      async render(_app, markdown, el) {
        renders.push({ markdown, el });
        if (state.drawn) draw(markdown, el);
        if (state.renderHook) state.renderHook(el);
        const ordered = processors.map((p, i) => ({ ...p, i })).sort((a, b) => a.sortOrder - b.sortOrder || a.i - b.i);
        for (const { fn } of ordered) fn(el, {});
        // Obsidian loads `.internal-embed` elements after the processors.
        for (const embed of el.querySelectorAll('.internal-embed')) embed.addClass('is-loaded');
      },
    },
    loadPrism: async () => {
      if (state.prismFails) throw new Error('prism gone');
      return prism
        ? { languages: { js: {}, diff: {} }, highlight: (code, _grammar, lang) => `<span class="token ${lang}">${code.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>` }
        : { languages: {}, highlight: () => '' };
    },
    sanitizeHTMLToDom: (html) => {
      const frag = new FakeElement('span');
      frag.setAttribute('data-html', html);
      frag.ownText = html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
      return frag;
    },
    Platform: { resourcePathPrefix: prefix },
    setIcon,
  };
  return {
    obsidian,
    processors,
    renders,
    state,
    reset() {
      processors.length = 0;
      renders.length = 0;
      Object.assign(state, { renderHook: null, prismFails: false, drawn: true });
    },
    add: (fn, sortOrder = 0) => processors.push({ fn, sortOrder }),
  };
}

module.exports = { fakeObsidian };
