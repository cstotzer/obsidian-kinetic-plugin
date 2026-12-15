// What the chat does to a text before Obsidian renders it, and to an address
// after (safe-reply-rendering, design.md D2 and D3, ADR 0051). Pure: no DOM.
//
// `maskMarkdown` does not recognize images or HTML. It swaps single
// characters for private-use characters that the text does not hold, so
// Obsidian's own parser sees no image and no tag; the guard puts the
// characters back after the render. Which text is code is therefore never
// guessed here: the characters come back in code as they were written.
//
// The property that makes it safe: the masked text holds no `![`, and no `<`
// that does not start one of the allowed forms (`unsafeLtAt`, and the
// tests). It holds for any text, also one cut in the middle (streaming).

/** The formatting tags that may stay when written without attributes (spec: HTML in the chat shows as text). */
export const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'kbd', 'q', 'code', 'pre', 'details', 'summary',
]);
const VOID_TAGS: ReadonlySet<string> = new Set(['br', 'hr']);

/** The characters one render swaps in; each means one thing. */
export interface MaskMarks {
  /** The `!` of an `![` (an image or an embed). */
  bang: string;
  /** A `<` that is not one of the allowed forms. */
  lt: string;
  /** The `<` and `>` around an address, `](<a b.png>)`; dropped from an address when unmasked. */
  open: string;
  close: string;
  /** A space inside such an address. */
  space: string;
  /** The colon of `data:image/`. */
  colon: string;
  /** The `!` of `\![` and the `<` of `\<`: escaped, so the backslash before them goes when shown outside code. */
  escapedBang: string;
  escapedLt: string;
}

export interface MaskResult {
  /** The text Obsidian renders. */
  text: string;
  marks: MaskMarks;
  /** How many `![` were masked, and how many of them were `![[` (embeds). */
  images: number;
  embeds: number;
  /** How many `<` that looked like HTML were masked (HTML that shows as text); `a < b` is not counted. */
  html: number;
}

const MARK_NAMES = ['bang', 'lt', 'open', 'close', 'space', 'colon', 'escapedBang', 'escapedLt'] as const;
const ORIGINAL: Record<(typeof MARK_NAMES)[number], string> = { bang: '!', lt: '<', open: '<', close: '>', space: ' ', colon: ':', escapedBang: '!', escapedLt: '<' };

/** One private-use character for each mark, none of which `text` holds; throws when there are not enough. */
function chooseMarks(text: string): MaskMarks {
  const used = new Set<string>();
  for (const ch of text) {
    const code = ch.codePointAt(0) as number;
    if (code >= 0xe000 && code <= 0xf8ff) used.add(ch);
  }
  const free: string[] = [];
  for (let code = 0xe000; code <= 0xf8ff && free.length < MARK_NAMES.length; code++) {
    const ch = String.fromCharCode(code);
    if (!used.has(ch)) free.push(ch);
  }
  if (free.length < MARK_NAMES.length) throw new Error('No free marks for the text');
  const marks = {} as MaskMarks;
  MARK_NAMES.forEach((name, i) => {
    marks[name] = free[i];
  });
  return marks;
}

/** Whether a backslash escapes the character at `index`: an odd number of them stands before it. */
function isEscaped(text: string, index: number): boolean {
  let count = 0;
  while (text[index - 1 - count] === '\\') count++;
  return count % 2 === 1;
}

const COMMENT = /<!--(?!-?>)[\s\S]*?-->/y;
const AUTOLINK = /<(?:https?:\/\/|mailto:)[^\s<>]*>/iy;
const TAG = /<(\/?)([a-z][a-z0-9]*)( ?\/)?>/iy;
const ANGLE_ADDRESS = /\]\(<([^<>\n]*)>/y;

function matchAt(re: RegExp, text: string, index: number): RegExpExecArray | null {
  re.lastIndex = index;
  return re.exec(text);
}

/** Whether a `<` followed by `next` looks like HTML (a tag, a closing tag, a comment), not a comparison; only these are counted. */
const startsTag = (next: string | undefined): boolean => next !== undefined && /[a-z/!?]/i.test(next);

/**
 * Masks `text` (D2). Throws only when no free marks exist; the guard then shows plain text.
 */
export function maskMarkdown(text: string): MaskResult {
  const marks = chooseMarks(text);
  const open = new Map<string, number>();
  let out = '';
  let images = 0;
  let embeds = 0;
  let html = 0;
  /** A stretch that is kept as written but must not hold an image or a tag: a comment, or the address in `](<…>)`. */
  const maskBody = (body: string, spaces = false): string => {
    let inside = '';
    for (let k = 0; k < body.length; k++) {
      if (body[k] === '!' && body[k + 1] === '[') {
        inside += marks.bang;
        images++;
        if (body[k + 2] === '[') embeds++;
      } else if (body[k] === '<') {
        inside += marks.lt;
        if (startsTag(body[k + 1])) html++;
      } else if (spaces && body[k] === ' ') inside += marks.space;
      else if ((body[k] === 'd' || body[k] === 'D') && body.slice(k, k + 11).toLowerCase() === 'data:image/') {
        inside += `${body.slice(k, k + 4)}${marks.colon}${body.slice(k + 5, k + 11)}`;
        k += 10;
      } else inside += body[k];
    }
    return inside;
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '!' && text[i + 1] === '[') {
      if (isEscaped(text, i)) {
        // Not an image but a `!` before an ordinary link, as Obsidian reads it.
        out += marks.escapedBang;
        i++;
        continue;
      }
      out += marks.bang;
      images++;
      if (text[i + 2] === '[') embeds++;
      i++;
      continue;
    }
    if (ch === ']' && text[i + 1] === '(' && text[i + 2] === '<') {
      const m = matchAt(ANGLE_ADDRESS, text, i);
      if (m) {
        out += `](${marks.open}${maskBody(m[1], true)}${marks.close}`;
        i += m[0].length;
        continue;
      }
    }
    if (ch === '<') {
      const comment = matchAt(COMMENT, text, i);
      if (comment && !comment[0].includes('--!>')) {
        // A closed comment stays, but nothing inside it may become an image or a tag, and its end stays as written.
        const inside = maskBody(comment[0].slice(4, -3));
        out += `<!--${inside}-->`;
        i += comment[0].length;
        continue;
      }
      const allowed = allowedFormAt(text, i, open);
      if (allowed) {
        out += allowed;
        i += allowed.length;
        continue;
      }
      out += isEscaped(text, i) ? marks.escapedLt : marks.lt;
      if (startsTag(text[i + 1])) html++;
      i++;
      continue;
    }
    if ((ch === 'd' || ch === 'D') && text.slice(i, i + 11).toLowerCase() === 'data:image/') {
      out += `${text.slice(i, i + 4)}${marks.colon}${text.slice(i + 5, i + 11)}`;
      i += 11;
      continue;
    }
    out += ch;
    i++;
  }
  return { text: out, marks, images, embeds, html };
}

/**
 * The allowed form that starts at `index` (`<`), written as it is, else null. A closing tag is allowed only while
 * an allowed opening tag of that name is open (`open` counts them).
 */
function allowedFormAt(text: string, index: number, open: Map<string, number>): string | null {
  const comment = matchAt(COMMENT, text, index);
  if (comment) return comment[0].includes('--!>') ? null : '<!--';
  const auto = matchAt(AUTOLINK, text, index);
  if (auto) return auto[0];
  const tag = matchAt(TAG, text, index);
  if (!tag) return null;
  const name = tag[2].toLowerCase();
  if (!ALLOWED_TAGS.has(name)) return null;
  if (tag[1] === '/') {
    if (tag[3] || (open.get(name) ?? 0) <= 0) return null;
    open.set(name, (open.get(name) as number) - 1);
    return tag[0];
  }
  if (tag[3]) return VOID_TAGS.has(name) ? tag[0] : null;
  if (!VOID_TAGS.has(name)) open.set(name, (open.get(name) ?? 0) + 1);
  return tag[0];
}

/**
 * Whether the `<` at `index` of an already masked text is not the start of an allowed form. The tests use their own
 * checker; the guard uses this one as a last look before it renders.
 */
export function unsafeLtAt(masked: string, index: number): boolean {
  return allowedFormAt(masked, index, new Map([...ALLOWED_TAGS].map((name) => [name, 1]))) === null;
}

/** The first problem a masked text still has, for the guard's last look; null when there is none. */
export function findUnmasked(masked: string): string | null {
  if (masked.includes('![')) return 'image';
  for (let i = masked.indexOf('<'); i >= 0; i = masked.indexOf('<', i + 1)) if (unsafeLtAt(masked, i)) return 'html';
  return null;
}

const PERCENT_FORM = (mark: string): string => encodeURIComponent(mark);

/**
 * Puts the marks back in prose: as `unmask`, and the backslash of an escaped `\<` or `\![` goes, as in Obsidian.
 * Code and math keep the backslash; they use `unmask`.
 */
export function unmaskProse(value: string, marks: MaskMarks): string {
  return unmask(value.split(`\\${marks.escapedBang}`).join('!').split(`\\${marks.escapedLt}`).join('<'), marks);
}

/** Puts the marks back in `value`. In an address (`address: true`) the marks of percent-encoded forms count too and the angle brackets of `](<…>)` are dropped. */
export function unmask(value: string, marks: MaskMarks, options: { address?: boolean } = {}): string {
  const address = options.address === true;
  const byChar = new Map<string, string>();
  for (const name of MARK_NAMES) {
    const original = address && (name === 'open' || name === 'close') ? '' : ORIGINAL[name];
    byChar.set(marks[name], original);
    if (address) byChar.set(PERCENT_FORM(marks[name]).toUpperCase(), original);
  }
  const alternatives = [...byChar.keys()].map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(alternatives.join('|'), address ? 'gi' : 'g');
  return value.replace(re, (found) => byChar.get(found) ?? byChar.get(found.toUpperCase()) ?? found);
}

/** Whether `value` holds any mark (raw, or percent-encoded when `address`). */
export function hasMark(value: string, marks: MaskMarks, options: { address?: boolean } = {}): boolean {
  return unmask(value, marks, options) !== value;
}

export type AddressKind =
  | { kind: 'remote'; host: string }
  | { kind: 'data-image' }
  | { kind: 'vault'; path: string }
  | { kind: 'text' };

/** Whether a decoded path is on another host or drive, has a scheme or holds a control character: never a path in the vault. */
function notAVaultPath(path: string): boolean {
  return /^(?:[\\/]{2}|\\|[a-z][a-z0-9+.-]*:)/i.test(path) || [...path].some((ch) => ch < ' ');
}

/** What an unmasked address is (D3). Anything that is not a vault path, an `http` or `https` address or a `data:image/` is text. */
export function classifyAddress(address: string): AddressKind {
  const trimmed = address.trim();
  if (trimmed === '' || /^[\\/]{2}/.test(trimmed)) return { kind: 'text' };
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === 'http' || name === 'https') {
      try {
        const host = new URL(trimmed).host;
        return host === '' ? { kind: 'text' } : { kind: 'remote', host };
      } catch {
        return { kind: 'text' };
      }
    }
    if (name === 'data' && /^data:image\//i.test(trimmed)) return { kind: 'data-image' };
    return { kind: 'text' };
  }
  let path = trimmed;
  try {
    path = decodeURIComponent(trimmed);
  } catch {
    // An address that is not valid percent-encoding is a path as written.
  }
  // Checked after decoding, so `%2F%2Fhost` and `http%3A//host` are no vault paths either.
  return notAVaultPath(path) ? { kind: 'text' } : { kind: 'vault', path };
}

/** The alt text of an image without its size, and the size: `Chart|300x200`, or `300` alone (Obsidian's syntax). */
export function splitImageSize(label: string): { alt: string; width?: string; height?: string } {
  const m = /^(?:([\s\S]*)\|)?(\d+)(?:x(\d+))?$/.exec(label.trim());
  if (!m) return { alt: label };
  return { alt: (m[1] ?? '').trim(), width: m[2], ...(m[3] === undefined ? {} : { height: m[3] }) };
}

/** The longest alt text in a link, so the host stays in view. */
export const ALT_LIMIT = 80;

/** The text of the link a remote image becomes: "Sales chart (cdn.example.com)", or "Image (cdn.example.com)". */
export function remoteImageLabel(alt: string, host: string): string {
  const cleaned = alt.replace(/\s+/g, ' ').trim();
  const shown = cleaned.length > ALT_LIMIT ? `${cleaned.slice(0, ALT_LIMIT - 1)}…` : cleaned;
  return `${shown === '' ? 'Image' : shown} (${host})`;
}
