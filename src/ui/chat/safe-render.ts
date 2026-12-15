// The one place that gives the chat's Markdown to Obsidian's renderer
// (safe-reply-rendering, design.md D1 and D3 to D6, ADR 0051). A render:
//   1. masks the text (core): no image and no HTML syntax reaches Obsidian;
//   2. renders it; Obsidian's post processors run in order, and ours runs
//      first (`process`) for this target only: it settles former images and
//      embeds, takes external links, code and formulas out, and masks what
//      entities made;
//   3. checks the result, unmasks text and addresses, and puts links and code
//      back (highlighted with Obsidian's `loadPrism`); the formulas are drawn
//      last with Obsidian's `renderMath` once the source holds only known
//      commands (safe-formula), and each drawing gets the same check.
// Anything that goes wrong empties the target and rejects, so the callers show
// plain text. Only this module imports `MarkdownRenderer` (ESLint).

import { finishRenderMath, loadMathJax, loadPrism, MarkdownRenderer, Platform, renderMath, sanitizeHTMLToDom, setIcon } from 'obsidian';
import type { App, Component } from 'obsidian';
import { classifyAddress, findUnmasked, maskMarkdown, remoteImageLabel, splitImageSize, unmask, unmaskProse, type MaskMarks } from '../../core/chat/safe-markdown';
import { isKnownFormula } from '../../core/chat/safe-formula';
import type { Log } from '../../core/diagnostics/logger';
import { isNotePath } from '../../core/notes/note-identity';
import type { NoteResolver, RenderInfo } from './context';
import { noteIdentityLinkEl, noteLinkEl } from './note-links';

export interface SafeRenderArgs {
  app: App;
  component: Component;
  markdown: string;
  el: HTMLElement;
  info: RenderInfo;
  log: Log;
  notes?: NoteResolver;
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'avif']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'webm', 'wav', 'm4a', 'ogg', '3gp', 'flac']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'ogv', 'mov', 'mkv']);

/** Whether Obsidian shows a file of this vault path as an embedded image, audio or video. */
function isMediaPath(path: string): boolean {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return !!ext && (IMAGE_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext));
}

interface Slot {
  kind: 'link' | 'code' | 'math';
  /** The element taken out. */
  node: HTMLElement;
  /** The empty element that holds its place. */
  slot: HTMLElement;
}

interface RenderState {
  marks: MaskMarks;
  /** The masked text, for the reference definitions of an image inside a link. */
  masked: string;
  notes?: NoteResolver;
  /** Set when the first post processor has run for this target. */
  ran: boolean;
  failure: unknown;
  slots: Slot[];
  /** What was not loaded, for the debug line. */
  images: number;
  embeds: number;
  html: number;
  /** Formulas shown as their source because they hold a command the plugin does not know (D7). */
  formulas: number;
}

/** The attributes whose value is an address: marks in them also come percent-encoded, and the brackets of `](<…>)` are dropped. */
const ADDRESS_ATTRIBUTES = new Set(['href', 'data-href', 'src', 'aria-label', 'data-tooltip']);

function childNodesOf(node: Node): Node[] {
  return node.childNodes ? Array.from(node.childNodes) : [];
}

/** Visits every node below `root`, depth first; `visit` returns false to skip a node's children. */
function walk(root: Node, visit: (node: Node) => boolean | void): void {
  for (const child of childNodesOf(root)) {
    if (visit(child) === false) continue;
    walk(child, visit);
  }
}

function elementsBelow(root: Element): HTMLElement[] {
  const found: HTMLElement[] = [];
  walk(root, (node) => {
    if (node.nodeType === 1) found.push(node as HTMLElement);
  });
  return found;
}

const isTextNode = (node: Node): boolean => node.nodeType === 3;

export class SafeMarkdown {
  private readonly targets = new WeakMap<HTMLElement, RenderState>();
  private broken = false;
  private readonly warned = new Set<string>();

  /**
   * Renders `markdown` into `el` through Obsidian, with the limits of ADR 0051. Rejects, with `el` empty, when it
   * cannot do so; callers then show plain text.
   */
  async render(args: SafeRenderArgs): Promise<void> {
    const { el, info, log } = args;
    if (this.broken) throw new Error('The render guard did not run earlier; chat text shows as plain text');
    let state: RenderState;
    let masked: string;
    try {
      const result = maskMarkdown(args.markdown);
      if (findUnmasked(result.text) !== null) throw new Error('The text still holds image or HTML syntax after masking');
      masked = result.text;
      state = { marks: result.marks, masked, notes: args.notes, ran: false, failure: null, slots: [], images: 0, embeds: 0, html: result.html, formulas: 0 };
    } catch (error) {
      el.empty();
      throw error;
    }
    this.targets.set(el, state);
    try {
      await MarkdownRenderer.render(args.app, masked, el, '', args.component);
    } catch (error) {
      this.targets.delete(el);
      el.empty();
      throw error;
    }
    this.targets.delete(el);
    try {
      if (!state.ran) {
        this.broken = true;
        throw new Error('The render guard did not run');
      }
      if (state.failure !== null) throw state.failure;
      let removed = removeOutside(el);
      unmaskTree(el, state.marks);
      removed += await restore(el, state);
      if (removed > 0) this.warnOutside(log, info.id, removed);
    } catch (error) {
      el.empty();
      throw error;
    }
    if (info.final && state.images + state.embeds + state.html + state.formulas > 0) {
      log.debug('Content not loaded in the chat', { id: info.id, images: state.images, embeds: state.embeds, html: state.html, formulas: state.formulas });
    }
  }

  /**
   * The first post processor (`sortOrder` lowest): for a target of `render` only, it settles former images and
   * embeds, takes external links, code and formulas out and masks what entities made. Every other element
   * (a note, another view) is left alone.
   */
  process(el: HTMLElement): void {
    const state = this.targets.get(el);
    if (!state || state.ran) return;
    state.ran = true;
    try {
      settleImages(el, state);
      takeOutLinks(el, state);
      takeOutCode(el, state);
      takeOutMath(el, state);
      maskEntityMade(el, state.marks);
    } catch (error) {
      state.failure = error;
    }
  }

  private warnOutside(log: Log, id: string, count: number): void {
    if (this.warned.has(id)) return;
    if (this.warned.size > 500) this.warned.clear();
    this.warned.add(id);
    log.warn('Content that points outside was removed after the render', { id, count });
  }
}

// ── The first post processor ────────────────────────────────────────────────

/** The address an `a` holds, unmasked. Null when Obsidian dropped it (an address its sanitizer refuses). */
function addressOf(a: HTMLElement, marks: MaskMarks): string | null {
  const raw = a.getAttribute('data-href') ?? a.getAttribute('href');
  return raw === null ? null : unmask(raw, marks, { address: true });
}

function isImageMark(node: Node | null, marks: MaskMarks): node is Text {
  return !!node && isTextNode(node) && (node.nodeValue ?? '').endsWith(marks.bang);
}

/** Replaces each former image (an `a` right after the image mark) by what D3 says; an image inside a link's text becomes its alt text. */
function settleImages(root: HTMLElement, state: RenderState): void {
  const { marks } = state;
  const links = elementsBelow(root).filter((el) => el.tagName === 'A' && !el.closest('pre, code'));
  for (const a of links) {
    nestedImagesToText(a, state);
    const before = a.previousSibling;
    if (!isImageMark(before, marks)) continue;
    before.nodeValue = (before.nodeValue ?? '').slice(0, -marks.bang.length);
    if (before.nodeValue === '') before.remove();
    settleImage(a, state);
  }
}

/**
 * `[![build](https://img.example/b.svg)](https://example.com/ci)`: Obsidian reads no link inside a link, so the inner
 * image is left as the text `MARK[build](address)`, or `MARK[build][ref]` for a reference. Code in the link stays.
 */
function nestedImagesToText(a: HTMLElement, state: RenderState): void {
  const { marks } = state;
  if (!(a.textContent ?? '').includes(marks.bang)) return;
  const mark = escapeForRegExp(marks.bang);
  const inline = new RegExp(`${mark}\\[([^\\]]*)\\]\\(((?:[^()]|\\([^()]*\\))*)\\)`, 'g');
  const reference = new RegExp(`${mark}\\[([^\\]]*)\\](?:\\[([^\\]]*)\\])?`, 'g');
  const label = (alt: string, address: string): string => {
    const kind = classifyAddress(unmask(address, marks, { address: true }));
    const text = unmaskProse(alt, marks).trim();
    if (kind.kind === 'remote') state.images++;
    return text !== '' ? text : kind.kind === 'remote' ? remoteImageLabel('', kind.host) : 'Image';
  };
  const settle = (text: string): string =>
    text
      .replace(inline, (_all, alt: string, address: string) => label(alt, address))
      .replace(reference, (all, alt: string, ref: string | undefined) => {
        const address = definitionOf(ref || alt, state.masked);
        return address === null ? all : label(alt, address);
      });
  walk(a, (node) => {
    if (node.nodeType === 1 && (node as HTMLElement).tagName === 'CODE') return false;
    if (isTextNode(node) && (node.nodeValue ?? '').includes(marks.bang)) node.nodeValue = settle(node.nodeValue ?? '');
  });
  // Emphasis characters in the address can split the image over several nodes.
  const whole = a.textContent ?? '';
  if (whole.includes(marks.bang) && !a.querySelector('code')) {
    const settled = settle(whole);
    if (settled !== whole) a.textContent = settled;
  }
}

/** The address of the reference definition `[name]: address` in the text, or null. */
function definitionOf(name: string, masked: string): string | null {
  const wanted = name.trim().toLowerCase();
  for (const match of masked.matchAll(/^ {0,3}\[([^\]\n]+)\]:[ \t]*(\S+)/gm)) if (match[1].trim().toLowerCase() === wanted) return match[2];
  return null;
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replaces the link `a`, which was an image or an embed, by what D3 says its address is. */
function settleImage(a: HTMLElement, state: RenderState): void {
  const { marks, notes } = state;
  const alt = unmaskProse(a.textContent ?? '', marks);
  const address = addressOf(a, marks);
  if (address === null) {
    // Obsidian's sanitizer dropped the address (`javascript:`): the alt text alone.
    state.images++;
    a.replaceWith(document.createTextNode(alt));
    return;
  }
  const kind = classifyAddress(address);
  // The size in `![Chart|300](…)` is no alt text, and neither is the address of `![[https://…]]`.
  const { alt: name, ...size } = splitImageSize(alt === address ? '' : alt);
  switch (kind.kind) {
    case 'data-image':
      a.replaceWith(createEl('img', { attr: { src: address, alt: name, ...size } }));
      return;
    case 'remote':
      state.images++;
      a.replaceWith(
        createEl('a', {
          cls: 'external-link',
          text: remoteImageLabel(name, kind.host),
          attr: { href: address, 'aria-label': address, 'data-tooltip-position': 'top', rel: 'noopener nofollow', target: '_blank' },
        }),
      );
      return;
    case 'text':
      state.images++;
      a.replaceWith(document.createTextNode(`![${alt}](${address})`));
      return;
    case 'vault': {
      const hash = kind.path.indexOf('#');
      const linkPath = hash >= 0 ? kind.path.slice(0, hash) : kind.path;
      const subpath = hash >= 0 ? kind.path.slice(hash) : '';
      const resolved = notes?.resolveNote(kind.path) ?? null;
      if (resolved && isMediaPath(resolved)) {
        // Obsidian's own embed element: it loads the file from the vault right after the post processors.
        a.replaceWith(createEl('span', { cls: 'internal-embed', attr: { src: kind.path, alt: name || kind.path, ...size } }));
        return;
      }
      if (resolved && isNotePath(resolved) && notes) {
        state.embeds++;
        a.replaceWith(noteIdentityLinkEl(notes.noteIdentity(resolved, subpath || undefined), resolved, true));
        return;
      }
      state.embeds++;
      // A file that is not a note and not media, or one that does not exist: a link; a missing one looks unresolved.
      const label = alt !== '' && alt !== kind.path ? alt : (linkPath.split('/').pop() ?? linkPath);
      a.replaceWith(noteLinkEl(kind.path, label));
    }
  }
}

/** Whether `a` is a link inside the document or the vault: a note link, a tag, a place in the same text. */
function isInternalLink(a: HTMLElement, marks: MaskMarks): boolean {
  if ((a.getAttribute('href') ?? '').startsWith('#')) return true;
  // `[[https://host/x]]` is a note link to Obsidian, but its address is outside.
  return a.hasClass('internal-link') && classifyAddress(addressOf(a, marks) ?? '').kind === 'vault';
}

function takeOutLinks(root: HTMLElement, state: RenderState): void {
  for (const a of elementsBelow(root)) {
    if (a.tagName !== 'A' || isInternalLink(a, state.marks) || a.closest('pre, code')) continue;
    state.slots.push(takeOut(a, 'link', 'kinetic-link-slot'));
  }
}

function takeOutCode(root: HTMLElement, state: RenderState): void {
  for (const el of elementsBelow(root)) {
    if (el.tagName === 'PRE') {
      if (el.parentElement?.closest('pre')) continue;
      state.slots.push(takeOut(el, 'code', 'kinetic-code-slot'));
    }
  }
  for (const el of elementsBelow(root)) {
    if (el.tagName === 'CODE' && !el.closest('pre')) state.slots.push(takeOut(el, 'code', 'kinetic-code-slot'));
  }
}

function takeOut(node: HTMLElement, kind: Slot['kind'], cls: string): Slot {
  const slot = createSpan({ cls });
  node.replaceWith(slot);
  return { kind, node, slot };
}

/**
 * Formulas go out last, so that Obsidian's math processor, and every plugin that acts on a formula or on the link
 * `\href` makes, finds none; `restore` draws them (D4, D7). Inline, as a block, in a callout or in a table alike.
 */
function takeOutMath(root: HTMLElement, state: RenderState): void {
  for (const el of elementsBelow(root)) {
    if (el.hasClass('math')) state.slots.push(takeOut(el, 'math', 'kinetic-math-slot'));
  }
}

/** `&#33;[x](y)` and `&lt;img&gt;` come out of the parser as `![` and `<` in text: masked, so the processors after this one never see them. */
function maskEntityMade(root: HTMLElement, marks: MaskMarks): void {
  walk(root, (node) => {
    if (!isTextNode(node)) return;
    const value = node.nodeValue ?? '';
    if (!value.includes('<') && !value.includes('![')) return;
    node.nodeValue = value.split('![').join(`${marks.bang}[`).split('<').join(marks.lt);
  });
}

// ── After the render ────────────────────────────────────────────────────────

/** The second line (D6): everything below `root` that would load from outside the vault is removed. Returns how many elements. */
function removeOutside(root: HTMLElement): number {
  const prefix = Platform.resourcePathPrefix;
  let removed = 0;
  for (const el of elementsBelow(root)) {
    if (pointsOutside(el, prefix)) {
      el.remove();
      removed++;
    }
  }
  return removed;
}

function pointsOutside(el: HTMLElement, prefix: string): boolean {
  // An embed's `src` is a vault path that Obsidian loads from the vault; it is not an address.
  for (const name of el.hasClass('internal-embed') ? ['poster', 'data'] : ['src', 'poster', 'data']) {
    const value = el.getAttribute(name);
    if (value !== null && addressOutside(value, prefix)) return true;
  }
  const srcset = el.getAttribute('srcset');
  if (srcset !== null && srcset.split(',').some((entry) => addressOutside(entry.trim().split(/\s+/)[0] ?? '', prefix))) return true;
  for (const name of ['href', 'xlink:href']) {
    const value = el.getAttribute(name);
    // A link is not loaded; only an SVG element's `href` is.
    if (value !== null && el.tagName.toLowerCase() !== 'a' && addressOutside(value, prefix)) return true;
  }
  const style = el.getAttribute('style');
  if (style !== null) {
    for (const match of style.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) if (addressOutside(match[2], prefix)) return true;
    if (/@import/i.test(style)) return true;
  }
  return false;
}

/** An address that is not in the vault, not a `data:image/` and not in the document. */
function addressOutside(value: string, prefix: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('#') || /^data:image\//i.test(trimmed)) return false;
  return !(prefix !== '' && trimmed.startsWith(prefix));
}

/** Puts the marks back in every text node and attribute below `root`, `root` included. */
function unmaskTree(root: HTMLElement, marks: MaskMarks): void {
  const fix = (el: HTMLElement): void => {
    for (const name of el.getAttributeNames()) {
      const value = el.getAttribute(name);
      if (value === null) continue;
      const next = unmask(value, marks, { address: ADDRESS_ATTRIBUTES.has(name) });
      if (next !== value) el.setAttribute(name, next);
    }
  };
  /** Code shows a backslash as written. */
  const raw = (node: Node): boolean => !!node.parentElement?.closest('pre, code');
  fix(root);
  walk(root, (node) => {
    if (isTextNode(node)) {
      const value = node.nodeValue ?? '';
      const next = raw(node) ? unmask(value, marks) : unmaskProse(value, marks);
      if (next !== value) node.nodeValue = next;
    } else if (node.nodeType === 1) fix(node as HTMLElement);
  });
}

/**
 * Puts the links and the code back where the slots are, unmasked; code is highlighted as Obsidian does and gets its
 * copy button. Then the formulas are drawn (D7). Returns how many elements the check removed from the drawn formulas.
 */
async function restore(root: HTMLElement, state: RenderState): Promise<number> {
  const { marks } = state;
  let prism: PrismLike | null = null;
  if (state.slots.some((s) => s.kind === 'code' && s.node.tagName === 'PRE')) {
    try {
      prism = (await loadPrism()) as PrismLike;
    } catch {
      prism = null;
    }
  }
  for (const { kind, node, slot } of state.slots) {
    if (kind === 'math') continue;
    if (kind === 'link') {
      unmaskTree(node, marks);
    } else if (node.tagName === 'PRE') {
      restoreBlock(node, marks, prism);
    } else {
      node.textContent = unmask(node.textContent ?? '', marks);
    }
    slot.replaceWith(node);
  }
  const removed = await drawFormulas(state);
  // A slot nobody filled would leave a hole; none is left empty.
  if (root.querySelector('.kinetic-link-slot, .kinetic-code-slot, .kinetic-math-slot')) throw new Error('A slot was not filled');
  return removed;
}

/**
 * Draws each formula taken out with Obsidian's `renderMath` (D7), after the check of its source. One that is not
 * known, or cannot be drawn, or all of them when MathJax does not load, show their source: the rest of the text is not affected. Each drawing gets the check of D6.
 */
async function drawFormulas(state: RenderState): Promise<number> {
  const formulas = state.slots.filter((s) => s.kind === 'math');
  if (formulas.length === 0) return 0;
  // The check comes first: a source with a command the plugin does not know never reaches MathJax (D7).
  const checked = formulas.map((formula) => {
    const source = unmask(formula.node.textContent ?? '', state.marks);
    return { ...formula, source, known: isKnownFormula(source) };
  });
  state.formulas += checked.filter((formula) => !formula.known).length;
  let loaded = false;
  if (checked.some((formula) => formula.known)) {
    loaded = true;
    try {
      await loadMathJax();
    } catch {
      loaded = false;
    }
  }
  let removed = 0;
  let drawn = false;
  for (const { node, slot, source, known } of checked) {
    node.empty();
    if (loaded && known) {
      try {
        const display = node.hasClass('math-block');
        node.appendChild(renderMath(source, display));
        node.addClass('is-loaded');
        removed += removeOutside(node);
        drawn = true;
      } catch {
        node.empty();
        node.removeClass('is-loaded');
        node.appendText(source);
      }
    } else node.appendText(source);
    slot.replaceWith(node);
  }
  // Obsidian flushes MathJax's stylesheet 100 ms later on purpose; a streaming reply renders every 100 ms, so it is not waited for.
  if (drawn) {
    try {
      finishRenderMath().catch(() => undefined);
    } catch {
      // The styles come with the next formula.
    }
  }
  return removed;
}

interface PrismLike {
  languages: Record<string, unknown>;
  highlight(code: string, grammar: unknown, language: string): string;
}

/** A fenced or indented block: its code as written, highlighted, with Obsidian's copy button. */
function restoreBlock(pre: HTMLElement, marks: MaskMarks, prism: PrismLike | null): void {
  // A `<pre>` written as HTML may hold no `code`, or text beside it: then all of its text is the code.
  const only = childNodesOf(pre).length === 1 ? (childNodesOf(pre)[0] as HTMLElement) : null;
  const code = only?.tagName === 'CODE' ? only : null;
  const written = unmask((code ?? pre).textContent ?? '', marks);
  if (!code) pre.empty();
  const target = code ?? pre.createEl('code');
  const language = /(?:^|\s)language-([\w+-]+)/.exec(target.className)?.[1]?.toLowerCase();
  target.empty();
  const grammar = prism && language ? prism.languages[language] : undefined;
  if (prism && language && grammar) {
    try {
      target.appendChild(sanitizeHTMLToDom(prism.highlight(written, grammar, language)));
    } catch {
      target.textContent = written;
    }
  } else target.textContent = written;
  target.addClass('is-loaded');
  const button = pre.createEl('button', { cls: 'copy-code-button', attr: { 'aria-label': 'Copy' } });
  setIcon(button, 'copy');
  button.addEventListener('click', (event: Event) => {
    event.stopPropagation();
    void navigator.clipboard.writeText(written);
  });
}
