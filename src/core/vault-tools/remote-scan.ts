// Finds what could load from outside the vault in the text of a note (agent-note-remote-images, design.md D2 to D7,
// ADR 0052). Pure. No parser: each kind has a character sequence it cannot do without, and the scan stops at each one
// outside certain code. It lets a form pass only when it fits a strict harmless form; any other is a *piece* with
// a place, a key (D4) and the text that replaces it (D5).
//
// Every search runs over a table made once for the text (positions, matching brackets, lines), so a note of a
// million characters made of one stop sequence takes linear time (D10).

import { FORMULA_CHARACTERS, FORMULA_COMMANDS, FORMULA_ENVIRONMENTS } from '../chat/safe-formula';
import { splitImageSize } from '../chat/safe-markdown';
import { type CertainCode, inlineCodeSpans } from './certain-code';

export type PieceKind = 'image' | 'embed' | 'html' | 'formula' | 'block';

/** Something that could load, with the text that replaces `[start, end)`. */
export interface Piece {
  kind: PieceKind;
  start: number;
  end: number;
  key: string;
  repl: string;
}

/** An address whose text is longer than this is judged as unclear (it becomes a link or text, never stays). */
const REACH = 2000;
const TAG_REACH = 4000;
/** Mermaid's own character codes (`#58;`), and the ones it hands on. */
const DIAGRAM_ESCAPE = /[\\&]|#\w+;/;
/** A key that equals no other: its piece is always new. */
export const NO_KEY = '';
/** A key up to this length does not count against the note's budget. */
const FREE_KEY = 200;

const CONTROL = /\p{Cc}/u;
/** HTML also reads a numeric code without its semicolon; no name without one stands for `:`, `/` or a backslash. */
const CHARACTER_CODE = /&(?:#|[A-Za-z0-9]+;)/;

function decodePercent(value: string): string {
  return value.replace(/%[0-9a-fA-F]{2}/g, (m) => String.fromCharCode(parseInt(m.slice(1), 16)));
}

/** D3: an address stays in the vault only if it cannot leave it. */
export function isVaultAddress(address: string): boolean {
  if (/^data:image\//i.test(address)) return /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=.+-]+)*,[A-Za-z0-9+/=%_-]*$/i.test(address);
  let current = address;
  for (let round = 0; round <= 3; round++) {
    if (current.includes(':') || current.includes('//') || current.includes('\\') || CONTROL.test(current) || CHARACTER_CODE.test(current)) return false;
    const next = decodePercent(current);
    if (next === current) break;
    current = next;
  }
  return true;
}

/** The host of an address that starts plainly with `http://` or `https://`, brackets of an IPv6 host escaped; else null. */
export function hostOf(address: string): string | null {
  if (!/^https?:\/\//i.test(address)) return null;
  try {
    const host = new URL(address).host;
    return host === '' ? null : host.replace(/[\\[\]]/g, '\\$&');
  } catch {
    return null;
  }
}

/** The file part of a target (before `#` and `|`), when it is a `.base` file. */
function baseFile(target: string): string | null {
  const file = decodePercent(target.split(/\\?\|/)[0].split('#')[0]).trim();
  return /\.base$/i.test(file) ? file : null;
}

const SIZE = /\\?\|\d+(?:x\d+)?\s*$/;

/** Upper case first: Obsidian compares labels that way, so `ß` is `ss` and `ſ` is `s`. */
const normalizeLabel = (label: string): string => label.toUpperCase().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Sorted positions of a needle, and the first one at or after an index. */
function positions(text: string, needle: string): Int32Array {
  const found: number[] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) found.push(at);
  return Int32Array.from(found);
}

function firstAtOrAfter(list: ArrayLike<number>, index: number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid] < index) low = mid + 1;
    else high = mid;
  }
  return low < list.length ? list[low] : -1;
}

/** The last element before an index, or -1. */
function lastBefore(list: ArrayLike<number>, index: number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid] < index) low = mid + 1;
    else high = mid;
  }
  return low > 0 ? list[low - 1] : -1;
}

interface Scan {
  text: string;
  code: CertainCode;
  starts: number[];
  blockOfLine: number[];
  newlines: Int32Array;
  doubleClose: Int32Array;
  bracketClose: Int32Array;
  parenClose: Int32Array;
  tagEnds: Int32Array;
  equals: Int32Array;
  dollars: Int32Array;
  firstDoubleDollar: number;
  remoteDefs: Map<string, Set<string>>;
  wildcard: Set<string>;
  /** Characters the long keys may still hold, so that a note made of one stop sequence stays linear (D10). */
  keyBudget: number;
}

/**
 * A key that holds the whole piece (D4): a shortened one would let a changed piece pass as the old one, and one with
 * the place in it would take a piece of the user for new when the text above it changes. `NO_KEY` when the note's
 * long keys are used up.
 */
function wholeKey(s: Scan, prefix: string, length: number, body: () => string): string {
  if (length > FREE_KEY) {
    if (length > s.keyBudget) return NO_KEY;
    s.keyBudget -= length;
  }
  return prefix + body();
}

function lineOf(s: Scan, index: number): number {
  let low = 0;
  let high = s.starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (s.starts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return low;
}

const blockStartOf = (s: Scan, index: number): number => s.starts[s.blockOfLine[lineOf(s, index)]];

const lineEndOf = (s: Scan, index: number): number => {
  const nl = firstAtOrAfter(s.newlines, index);
  return nl < 0 ? s.text.length : nl;
};

/** Matching brackets of one kind, in one pass; a block of lines ends them all. Characters of certain code are skipped. */
function matchPairs(text: string, mask: Uint8Array, open: string, close: string): Int32Array {
  const result = new Int32Array(text.length).fill(-1);
  const stack: number[] = [];
  let lineHasText = false;
  let afterBreak = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (mask[i] === 1) continue;
    if (ch === '\n') {
      if (!lineHasText && afterBreak) stack.length = 0;
      afterBreak = true;
      lineHasText = false;
      continue;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\r') lineHasText = true;
    if (ch === '\\') i++;
    else if (ch === open) stack.push(i);
    else if (ch === close && stack.length > 0) result[stack.pop() as number] = i;
  }
  return result;
}

const WHITE = /\s/;
const WORD_END = /[\s>]/g;
/** A longer address than this is taken as outside the vault. */
const ADDRESS_LIMIT = 512;

/** The labels with a definition that holds an address outside the vault (D2). */
function collectDefinitions(s: Scan): void {
  const { text } = s;
  const marks = positions(text, ']:');
  if (marks.length === 0) return;
  const brackets = positions(text, '[');
  // The run of characters read last: many marks can stand in one, and it is read once (D10).
  let run = { start: 0, end: 0, text: '' };
  for (const at of marks) {
    if (s.code.mask[at] === 1) continue;
    // The address can stand on the next line, also behind quote marks and with Windows line endings.
    let i = at + 2;
    while (i < text.length && (text[i] === '>' || WHITE.test(text[i]))) i++;
    if (text[i] === '<') i++;
    if (i < run.start || i >= run.end) {
      WORD_END.lastIndex = i;
      const end = WORD_END.exec(text)?.index ?? text.length;
      run = { start: i, end, text: text.slice(i, end) };
    }
    if (i >= run.end) continue;
    // A long address inside a run stands for the whole run, so that it is compared to its end.
    const long = run.end - i >= ADDRESS_LIMIT;
    const word = long || i === run.start ? run.text : text.slice(i, run.end);
    if (!long && isVaultAddress(word)) continue;
    // The label: from the nearest `[` before, within the block of lines.
    const floor = Math.max(blockStartOf(s, at), at - 999);
    let first = s.starts[lineOf(s, at)];
    while (first < at && (text[first] === ' ' || text[first] === '\t' || text[first] === '>')) first++;
    const open = text[first] === '[' && first < at ? first : lastBefore(brackets, at);
    const label = open >= floor ? text.slice(open + 1, at) : null;
    if (label === null || /[[\]\\]/.test(label)) s.wildcard.add(word);
    else {
      const key = normalizeLabel(label);
      const set = s.remoteDefs.get(key) ?? new Set<string>();
      set.add(word);
      s.remoteDefs.set(key, set);
    }
  }
}

const remoteAddressesOf = (s: Scan, label: string): string[] => [...(s.remoteDefs.get(normalizeLabel(label)) ?? []), ...s.wildcard].sort();

function build(text: string, code: CertainCode): Scan {
  const starts: number[] = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const blockOfLine: number[] = [];
  let block = 0;
  for (let k = 0; k < starts.length; k++) {
    const end = k + 1 < starts.length ? starts[k + 1] - 1 : text.length;
    const blank = /^[ \t\r]*$/.test(text.slice(starts[k], end));
    if (blank) {
      blockOfLine.push(k);
      block = k + 1;
    } else blockOfLine.push(block);
  }
  // `>` that is not the quote mark at the start of a line: the quote marks of a line end at `quoteEnd`.
  const quoteEnd: number[] = [];
  for (let k = 0; k < starts.length; k++) {
    const end = k + 1 < starts.length ? starts[k + 1] - 1 : text.length;
    let i = starts[k];
    for (;;) {
      while (i < end && (text[i] === ' ' || text[i] === '\t')) i++;
      if (text[i] === '>' && i < end) i++;
      else break;
    }
    quoteEnd.push(i);
  }
  const tagEnds: number[] = [];
  let row = 0;
  for (let at = text.indexOf('>'); at >= 0; at = text.indexOf('>', at + 1)) {
    while (row + 1 < starts.length && starts[row + 1] <= at) row++;
    if (at >= quoteEnd[row]) tagEnds.push(at);
  }
  const dollarList: number[] = [];
  let firstDoubleDollar = -1;
  for (let at = text.indexOf('$'); at >= 0; at = text.indexOf('$', at + 1)) {
    if (code.mask[at] === 1) continue;
    dollarList.push(at);
    if (firstDoubleDollar < 0 && text[at + 1] === '$') firstDoubleDollar = at;
  }
  const scan: Scan = {
    text,
    code,
    starts,
    blockOfLine,
    newlines: positions(text, '\n'),
    doubleClose: positions(text, ']]'),
    bracketClose: matchPairs(text, code.mask, '[', ']'),
    parenClose: matchPairs(text, code.mask, '(', ')'),
    tagEnds: Int32Array.from(tagEnds),
    equals: positions(text, '='),
    dollars: Int32Array.from(dollarList),
    firstDoubleDollar,
    remoteDefs: new Map(),
    wildcard: new Set(),
    keyBudget: text.length * 8 + 100_000,
  };
  collectDefinitions(scan);
  return scan;
}

const slashesBefore = (text: string, index: number): number => {
  let count = 0;
  while (index - 1 - count >= 0 && text[index - 1 - count] === '\\') count++;
  return count;
};

/** The address of the text inside the parentheses of an inline image, without its title and angle brackets. */
function destinationOf(inside: string): string {
  let value = inside.trim();
  const title = /\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/.exec(value);
  if (title !== null) value = value.slice(0, title.index).trim();
  if (value.startsWith('<') && value.endsWith('>')) value = value.slice(1, -1);
  return value;
}

function fileNameOf(target: string): string {
  const file = baseFile(target) ?? target;
  const parts = file.split('/');
  return parts[parts.length - 1];
}

/** Whether the image at [start, end) is alone inside the text of a link: `[![a](b)](c)`. */
function insideLink(text: string, start: number, end: number): boolean {
  return text[start - 1] === '[' && text[end] === ']' && text[end + 1] === '(' && slashesBefore(text, start - 1) % 2 === 0 && !(start >= 2 && text[start - 2] === '!');
}

function scanImages(s: Scan, out: Piece[]): void {
  const { text } = s;
  const mask = s.code.mask;
  for (let p = text.indexOf('!['); p >= 0; p = text.indexOf('![', p + 1)) {
    if (mask[p] === 1) continue;
    let q = p;
    while (q > 0 && text[q - 1] === '!') q--;
    if (slashesBefore(text, q) % 2 === 1) q++;
    if (q > p) continue;
    const lb = p + 1;
    const nl = firstAtOrAfter(s.newlines, lb);
    const lineEnd = nl < 0 ? text.length : nl;
    // `to` is where the parts that decide what it shows end, as far as they can be told.
    const unclear = (prefix = 'u:', to = lineEnd): void => {
      out.push({ kind: 'image', start: q, end: p + 1, key: wholeKey(s, prefix, to - p, () => text.slice(p, to)), repl: '' });
    };
    const partsEnd = (open: number): number => Math.max(s.parenClose[open], s.bracketClose[open], lineEnd - 1) + 1;

    if (text[lb + 1] === '[') {
      const j = firstAtOrAfter(s.doubleClose, lb + 2);
      if (j < 0 || j >= lineEnd) {
        unclear();
        continue;
      }
      const after = text[j + 2];
      const target = text.slice(lb + 2, j);
      // A bracket in the target: no wikilink, so an image can stand before the `]]` found here.
      if (after === '(' || after === '[' || after === ':' || /[[\]]/.test(target)) {
        unclear('w:', after === '(' || after === '[' ? partsEnd(j + 2) : lineEnd);
        continue;
      }
      if (baseFile(target) !== null) {
        const bare = target.replace(SIZE, '');
        out.push({ kind: 'embed', start: q, end: j + 2, key: `e:${bare}`, repl: `[[${bare}]]` });
      }
      continue;
    }

    const c = s.bracketClose[lb];
    if (c < 0 || c - lb > REACH) {
      unclear('u:', c < 0 ? lineEnd : partsEnd(c + 1));
      continue;
    }
    const alt = text.slice(lb + 1, c);
    const next = text[c + 1];
    let end = c + 1;
    let inside: string | null = null;
    let address: string | null = null;
    let reference: string | null = null;
    if (next === '(') {
      const e = s.parenClose[c + 1];
      if (e < 0 || e - c > REACH) {
        unclear('u:', e < 0 ? lineEnd : e + 1);
        continue;
      }
      inside = text.slice(c + 2, e);
      address = destinationOf(inside);
      end = e + 1;
    } else if (next === '[') {
      const e = s.bracketClose[c + 1];
      if (e >= 0 && e - c <= REACH) {
        const label = text.slice(c + 2, e);
        reference = label === '' ? alt : label;
        end = e + 1;
      } else reference = alt;
    } else reference = alt;

    // An embed of a base file, written as a Markdown image.
    if (address !== null && baseFile(address) !== null) {
      const sized = splitImageSize(alt);
      const shown = sized.alt === '' ? fileNameOf(address) : sized.alt;
      let embed: Piece = { kind: 'embed', start: q, end, key: `e:${address.replace(SIZE, '')}`, repl: `[${shown}](${inside})` };
      if (insideLink(text, q, end)) embed = { ...embed, start: q - 1, end: end + 1, repl: `[${shown}]` };
      out.push(embed);
      continue;
    }

    const labelForDefs = address !== null ? alt : reference ?? alt;
    const defs = remoteAddressesOf(s, labelForDefs);
    if (address !== null && isVaultAddress(address) && defs.length === 0) continue;
    if (address === null && defs.length === 0) continue;

    let piece: Piece;
    const host = address === null ? null : hostOf(address);
    if (address !== null && !isVaultAddress(address)) {
      const { alt: shownAlt } = splitImageSize(alt);
      const clean = shownAlt.replace(/\s*\n\s*/g, ' ').trim();
      const link = host === null ? null : `[${clean === '' ? 'Image' : clean} (${host})](${inside})`;
      piece = { kind: 'image', start: q, end, key: `i:${address}`, repl: link ?? '' };
      if (link === null) piece.end = p + 1;
    } else if (address !== null) piece = { kind: 'image', start: q, end: p + 1, key: `r:${normalizeLabel(alt)}|${defs.join(' ')}`, repl: '' };
    else piece = { kind: 'image', start: q, end: p + 1, key: `r:${normalizeLabel(reference ?? '')}|${defs.join(' ')}`, repl: '' };

    // An image alone inside a link becomes its alternative text.
    if (insideLink(text, q, end)) {
      const clean = splitImageSize(alt).alt.replace(/\s*\n\s*/g, ' ').trim();
      piece = { ...piece, start: q - 1, end: end + 1, repl: `[${clean === '' ? (host === null ? 'Image' : `Image (${host})`) : clean}]` };
    }
    out.push(piece);
  }
}

// ── HTML ──

const SIMPLE_ATTRIBUTES: ReadonlySet<string> = new Set([
  'align', 'valign', 'width', 'height', 'colspan', 'rowspan', 'lang', 'dir', 'id', 'name', 'start', 'type', 'value', 'color', 'size', 'face',
  'border', 'cellpadding', 'cellspacing', 'target', 'rel',
]);
const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set(['open', 'checked', 'disabled', 'reversed']);
const SIMPLE_VALUE = /^[A-Za-z0-9 #%.,+\-_]*$/;
const FUNCTIONS: ReadonlySet<string> = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'var', 'calc']);
const LINK_ELEMENTS: Record<string, string> = { img: 'Image', iframe: 'Frame', video: 'Video', audio: 'Audio' };

const TAG = /^<([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][-A-Za-z0-9_:.]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>$/;
const ATTRIBUTE = /\s+([A-Za-z_:][-A-Za-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const AUTOLINK = /^<(?:https?:\/\/|mailto:)[^\s<>]*>$/i;

function styleIsPlain(value: string): boolean {
  if (/[/\\&"'<>]/.test(value)) return false;
  for (let i = value.indexOf('('); i >= 0; i = value.indexOf('(', i + 1)) {
    const name = /([A-Za-z-]*)$/.exec(value.slice(0, i))?.[1] ?? '';
    if (!FUNCTIONS.has(name.toLowerCase())) return false;
  }
  return true;
}

type TagVerdict = { type: 'fine' } | { type: 'link'; element: string; src: string; label: string } | { type: 'text' };

function judgeTag(tag: string): TagVerdict {
  if (AUTOLINK.test(tag)) return { type: 'fine' };
  const parsed = tag.length > TAG_REACH ? null : TAG.exec(tag);
  if (parsed === null) return { type: 'text' };
  const name = parsed[1].toLowerCase();
  let src: string | null = null;
  let alt: string | null = null;
  let title: string | null = null;
  ATTRIBUTE.lastIndex = 0;
  for (let m = ATTRIBUTE.exec(parsed[2]); m !== null; m = ATTRIBUTE.exec(parsed[2])) {
    const attribute = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4];
    if (value === undefined) {
      if (!BOOLEAN_ATTRIBUTES.has(attribute)) return { type: 'text' };
      continue;
    }
    if (SIMPLE_ATTRIBUTES.has(attribute)) {
      if (!SIMPLE_VALUE.test(value)) return { type: 'text' };
    } else if (attribute === 'title' || attribute === 'alt') {
      if (value.includes('<')) return { type: 'text' };
      if (attribute === 'alt') alt = value;
      else title = value;
    } else if (attribute === 'href' && name === 'a') {
      if (value.includes('<')) return { type: 'text' };
    } else if (attribute === 'src' && name in LINK_ELEMENTS) {
      if (src !== null) return { type: 'text' };
      src = value;
    } else if (attribute === 'style') {
      if (!styleIsPlain(value)) return { type: 'text' };
    } else return { type: 'text' };
  }
  if (src === null) return { type: 'fine' };
  if (name === 'img' && isVaultAddress(src)) return { type: 'fine' };
  if (/^https?:\/\/[^\s"'<>\\&]*$/i.test(src) && hostOf(src) !== null) {
    const words = (alt !== null && alt.trim() !== '' ? alt : title ?? '').replace(/[[\]()*_`~<>"'&\\|#!{}]/g, ' ').replace(/\s+/g, ' ').trim();
    return { type: 'link', element: name, src, label: words === '' ? LINK_ELEMENTS[name] : words };
  }
  return { type: 'text' };
}

function scanHtml(s: Scan, out: Piece[]): void {
  const { text } = s;
  for (let p = text.indexOf('<'); p >= 0; p = text.indexOf('<', p + 1)) {
    if (s.code.mask[p] === 1) continue;
    if (!/[A-Za-z]/.test(text[p + 1] ?? '')) continue;
    const gt = firstAtOrAfter(s.tagEnds, p + 1);
    const end = gt < 0 ? text.length : gt + 1;
    const eq = firstAtOrAfter(s.equals, p);
    if (eq < 0 || eq >= end) continue;
    const long = end - p > TAG_REACH;
    const tag = long ? '' : text.slice(p, end);
    const key = wholeKey(s, 'h:', end - p, () => text.slice(p, end));
    const escaped = slashesBefore(text, p) % 2 === 1;
    const verdict: TagVerdict = long || escaped ? { type: 'text' } : judgeTag(tag.replace(/\n[ \t]*(?:>[ \t]*)+/g, '\n'));
    if (verdict.type === 'fine') continue;
    if (verdict.type === 'link') {
      const host = hostOf(verdict.src) as string;
      out.push({ kind: 'html', start: p, end, key, repl: `<a href="${verdict.src}">${verdict.label} (${host})</a>` });
      continue;
    }
    const dollar = lastBefore(s.dollars, p);
    const inFormulaBlock = dollar >= 0 && dollar >= blockStartOf(s, p);
    out.push({
      kind: 'html',
      start: escaped ? p - 1 : p,
      end: p + 1,
      key,
      repl: inFormulaBlock ? '< ' : '&lt;',
    });
  }
}

// ── Formulas ──

const LETTER = /[A-Za-z]/;
const ENVIRONMENT = /^\s*\{([A-Za-z]+\*?)\}/;

/** Whether the command at `at` (a backslash) is one the chat draws; `length` is how far it reads. */
function commandIsKnown(text: string, at: number): boolean {
  const first = text[at + 1];
  if (first === undefined) return true;
  if (!LETTER.test(first)) return FORMULA_CHARACTERS.has(first);
  let end = at + 1;
  while (end < text.length && LETTER.test(text[end])) end++;
  const name = text.slice(at + 1, end);
  if (!FORMULA_COMMANDS.has(name)) return false;
  if (name === 'begin' || name === 'end') {
    const match = ENVIRONMENT.exec(text.slice(end, end + 60));
    return match !== null && FORMULA_ENVIRONMENTS.has(match[1]);
  }
  return true;
}

function scanFormulas(s: Scan, out: Piece[]): void {
  const { text } = s;
  const wrapped = new Set<number>();
  let run = 0;
  let last = -2;
  for (let b = text.indexOf('\\'); b >= 0; b = text.indexOf('\\', b + 1)) {
    run = last === b - 1 ? run + 1 : 0;
    last = b;
    if (s.code.mask[b] === 1) continue;
    // A backslash after an odd number of backslashes is escaped; one before another is the first of a pair.
    if (run % 2 === 1 || text[b + 1] === '\\') continue;
    const dollar = lastBefore(s.dollars, b);
    const hasDollar = dollar >= 0 && dollar >= blockStartOf(s, b);
    if (!hasDollar && !(s.firstDoubleDollar >= 0 && s.firstDoubleDollar < b)) continue;
    if (commandIsKnown(text, b)) continue;
    const region = formulaRegion(s, b);
    if (region !== null) {
      if (wrapped.has(region.start)) continue;
      wrapped.add(region.start);
      out.push({ kind: 'formula', start: region.start, end: region.end, key: `f:${text.slice(region.start, region.end)}`, repl: region.repl });
      continue;
    }
    const open = dollar >= 0 && dollar >= blockStartOf(s, b) ? dollar : blockStartOf(s, b);
    const close = firstAtOrAfter(s.dollars, b + 1);
    out.push({ kind: 'formula', start: b, end: b + 1, key: wholeKey(s, 'f:', (close < 0 ? text.length : close + 1) - open, () => text.slice(open, close < 0 ? text.length : close + 1)), repl: '\\ ' });
  }
}

/** The formula around the command at `b`, written as code, when its bounds are clear and the code is certain; else null. */
function formulaRegion(s: Scan, b: number): { start: number; end: number; repl: string } | null {
  const { text } = s;
  const line = lineOf(s, b);
  const lineStart = s.starts[line];
  const lineEnd = lineEndOf(s, b);
  const trimEnd = (i: number): number => (text[i - 1] === '\r' ? i - 1 : i);
  const blockLine = s.blockOfLine[line];

  // Block form: `$$` at the start of a line, closed at the end of one.
  let k = line;
  while (k >= blockLine && line - k < 200 && !text.startsWith('$$', s.starts[k])) k--;
  if (k >= blockLine && text.startsWith('$$', s.starts[k])) {
    let m = k;
    const endOf = (row: number): number => trimEnd(row + 1 < s.starts.length ? s.starts[row + 1] - 1 : text.length);
    const closed = (row: number): boolean => /\$\$[ \t]*$/.test(text.slice(s.starts[row], endOf(row))) && (row > k || endOf(row) - s.starts[row] >= 4);
    while (m < s.starts.length && m - k < 200 && s.blockOfLine[m] === blockLine && !closed(m)) m++;
    if (m < s.starts.length && m - k < 200 && s.blockOfLine[m] === blockLine && m >= line && s.blockOfLine[k] === blockLine && s.starts[blockLine] === s.starts[k]) {
      const start = s.starts[k];
      const end = endOf(m);
      const body = text.slice(start, end);
      if (!body.includes('```') && start <= s.code.uncertainFrom) {
        const eol = text.includes('\r\n') ? '\r\n' : '\n';
        return { start, end, repl: `\`\`\`${eol}${body}${eol}\`\`\`` };
      }
    }
  }

  // Inline form: the nearest `$` before and after on the line. A long line or block is not judged (the space form follows).
  if (lineEnd - lineStart > 4000 || lineStart - blockStartOf(s, lineStart) > 4000) return null;
  const single = (i: number): boolean => text[i] === '$' && text[i - 1] !== '$' && text[i + 1] !== '$' && slashesBefore(text, i) % 2 === 0;
  let open = b - 1;
  while (open >= lineStart && !(text[open] === '$' && s.code.mask[open] !== 1)) open--;
  let close = b + 1;
  while (close < lineEnd && !(text[close] === '$' && s.code.mask[close] !== 1)) close++;
  if (open >= s.code.uncertainFrom) return null;
  if (open < lineStart || close >= lineEnd || !single(open) || !single(close)) return null;
  if (/\s/.test(text[open + 1] ?? ' ') || /\s/.test(text[close - 1] ?? ' ') || /[0-9]/.test(text[close + 1] ?? '')) return null;
  const body = text.slice(open, close + 1);
  if (body.includes('`')) return null;
  const line0 = text.slice(lineStart, trimEnd(lineEnd));
  const rel = open - lineStart;
  const newLine = `${line0.slice(0, rel)}\`${body}\`${line0.slice(rel + body.length)}`;
  const before = text.slice(blockStartOf(s, lineStart), lineStart);
  const certain = inlineCodeSpans(before, newLine).some(([a, z]) => a === rel && z === rel + body.length + 2);
  return certain ? { start: open, end: close + 1, repl: `\`${body}\`` } : null;
}

// ── Live blocks ──

const LIVE = /(`{3,}|~{3,})[ \t]*(\S+)/g;
const PLAIN_WORD = /^[A-Za-z0-9_+#.-]+$/;

type LiveKind = 'mermaid' | 'base' | 'plain';

function liveKind(token: string): LiveKind {
  const lower = token.toLowerCase();
  if (lower === 'mermaid') return 'mermaid';
  if (lower === 'base') return 'base';
  if (!PLAIN_WORD.test(token) && (/[\\]/.test(token) || CHARACTER_CODE.test(token) || token.includes('&') || lower.includes('mermaid') || lower.includes('base'))) return 'base';
  return 'plain';
}

function quoteDepthAndIndent(line: string): { depth: number; indent: number; rest: string } {
  let i = 0;
  let depth = 0;
  for (;;) {
    let j = i;
    while (line[j] === ' ' || line[j] === '\t') j++;
    if (line[j] === '>') {
      depth++;
      i = j + 1;
    } else break;
  }
  const rest = line.slice(i);
  const indent = /^[ \t]*/.exec(rest)?.[0].length ?? 0;
  return { depth, indent, rest: rest.slice(indent) };
}

function scanLiveBlocks(s: Scan, out: Piece[]): void {
  const { text } = s;
  const rows = s.starts.length;
  const lineText = (row: number): string => text.slice(s.starts[row], row + 1 < rows ? s.starts[row + 1] - 1 : text.length).replace(/\r$/, '');
  // Prefix counts over the lines, made on first use.
  interface Tables { address: Int32Array; escape: Int32Array; node: Int32Array; closers: Array<{ row: number; char: string; length: number; depth: number; indent: number }> }
  let prefix: Tables | null = null;
  const tables = (): Tables => {
    if (prefix !== null) return prefix;
    const address = new Int32Array(rows + 1);
    const escape = new Int32Array(rows + 1);
    const node = new Int32Array(rows + 1);
    const closers: Tables['closers'] = [];
    for (let row = 0; row < rows; row++) {
      const line = lineText(row);
      const hasAddress = /\/\/|https?:/i.test(line);
      const hasEscape = DIAGRAM_ESCAPE.test(line);
      address[row + 1] = address[row] + (hasAddress ? 1 : 0);
      escape[row + 1] = escape[row] + (hasEscape ? 1 : 0);
      node[row + 1] = node[row] + (line.includes('@{') ? 1 : 0);
      const q = quoteDepthAndIndent(line);
      const m = /^(`{3,}|~{3,})[ \t]*$/.exec(q.rest);
      if (m !== null) closers.push({ row, char: m[1][0], length: m[1].length, depth: q.depth, indent: q.indent });
    }
    prefix = { address, escape, node, closers };
    return prefix;
  };

  LIVE.lastIndex = 0;
  for (let m = LIVE.exec(text); m !== null; m = LIVE.exec(text)) {
    const at = m.index;
    if (s.code.mask[at] === 1 && s.code.opener[at] !== 1) continue;
    const token = m[2];
    const kind = liveKind(token);
    if (kind === 'plain') continue;
    const tokenStart = at + m[0].length - token.length;
    const piece = (key: string): Piece => ({ kind: 'block', start: tokenStart, end: tokenStart + token.length, key, repl: 'text' });
    const row = lineOf(s, at);
    const t = tables();
    // The body ends at a closing line of the same kind, at the same quote depth, not further in than the opener.
    const opening = quoteDepthAndIndent(lineText(row));
    const column = at - s.starts[row];
    const prefixLength = lineText(row).length - opening.rest.length - opening.indent;
    const openIndent = Math.max(0, column - prefixLength);
    let closeRow = rows;
    let from = 0;
    for (let high = t.closers.length; from < high; ) {
      const mid = (from + high) >> 1;
      if (t.closers[mid].row <= row) from = mid + 1;
      else high = mid;
    }
    for (let k = from; k < t.closers.length; k++) {
      const c = t.closers[k];
      if (c.char === m[1][0] && c.length >= m[1].length && c.depth === opening.depth && c.indent <= openIndent) {
        closeRow = c.row;
        break;
      }
    }
    const bodyFrom = Math.min(row + 1, rows);
    const bodyStart = bodyFrom < rows ? s.starts[bodyFrom] : text.length;
    const bodyEnd = closeRow < rows ? Math.max(bodyStart, s.starts[closeRow] - 1) : text.length;
    if (kind === 'base') {
      out.push(piece(wholeKey(s, 'b:', bodyEnd - bodyStart, () => text.slice(bodyStart, bodyEnd))));
      continue;
    }
    const hasNode = t.node[closeRow] - t.node[bodyFrom] > 0;
    const hasRows = (counts: Int32Array): boolean => counts[closeRow] - counts[bodyFrom] > 0;
    if (!hasRows(t.address) && !(hasNode && hasRows(t.escape))) continue;
    // The lines that could hold an address; only they are the key, so the user may change the rest of the diagram.
    out.push(piece(wholeKey(s, 'm:', bodyEnd - bodyStart, () => {
      const lines: string[] = [];
      for (let r = bodyFrom; r < closeRow; r++) if (t.address[r + 1] > t.address[r] || (hasNode && t.escape[r + 1] > t.escape[r])) lines.push(lineText(r));
      return lines.join('\n');
    })));
  }
}

/** Everything in `text` that could load from outside the vault, in the order of the text. */
export function scanPieces(text: string, code: CertainCode): Piece[] {
  if (text === '') return [];
  const s = build(text, code);
  const out: Piece[] = [];
  scanImages(s, out);
  scanHtml(s, out);
  scanFormulas(s, out);
  scanLiveBlocks(s, out);
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}
