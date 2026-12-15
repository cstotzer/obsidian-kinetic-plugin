// The pure part of vault_append_note (vault-tools; design.md of
// vault-append-note, Q2 and Q4): the headings of a note's current text, read as
// Obsidian's metadata cache reads them (probed, tasks.md 1.2), and the text
// with something appended at the end of the note or of a section. Read from the
// text inside the write queue, never from the cache, which lags behind a write.

import { NOTE_MAX_CHARS } from './plan';

export interface TextHeading {
  level: number;
  /** As written: markup is kept, as in Obsidian's cache. */
  text: string;
  /** 0-based line the heading starts on. */
  line: number;
  /** The last line of the heading itself: `line`, or the underline of a setext heading. */
  lastLine: number;
}

interface Line {
  text: string;
  /** Offset just past the line's terminator (the text's end for a last line without one). */
  next: number;
}

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start < text.length) {
    const lf = text.indexOf('\n', start);
    const next = lf === -1 ? text.length : lf + 1;
    const end = lf === -1 ? text.length : text[lf - 1] === '\r' && lf > start ? lf - 1 : lf;
    lines.push({ text: text.slice(start, end), next });
    start = next;
  }
  return lines;
}

const BLANK = /^[ \t]*$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t](.*))?$/;
const CLOSING_HASHES = /(^|[ \t])#+[ \t]*$/;
const SETEXT = /^(=+|-+)$/;
const THEMATIC = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const QUOTE = /^ {0,3}>/;
const INDENTED = /^(?: {4}| {0,3}\t)/;
const TABLE_DELIMITER = /^ {0,3}\|?[ \t:|-]*-[ \t:|-]*$/;
const COMMENT_OPEN = /^ {0,3}%%/;
const MATH_OPEN = /^ {0,3}\$\$/;
/** HTML blocks that hide their lines: what opens each and the line that closes it. */
const HTML_BLOCKS: readonly (readonly [open: RegExp, close: RegExp])[] = [
  [/^ {0,3}<!--/, /--!?>/],
  [/^ {0,3}<(?:script|pre|style|textarea)(?:[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^ {0,3}<\/?(?:address|article|aside|base|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i, BLANK],
];

/** The line after the frontmatter; 0 when the text starts with none. */
function afterFrontmatter(lines: readonly Line[]): number {
  if (lines.length === 0 || lines[0].text.trimEnd() !== '---') return 0;
  const close = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line.text));
  return close === -1 ? 0 : close + 1;
}

function headingsOfLines(lines: readonly Line[]): TextHeading[] {
  const headings: TextHeading[] = [];
  /** While a fence or a block is open: whether this line closes it. */
  let closes: ((line: string) => boolean) | null = null;
  /** Lines of the paragraph so far: only a paragraph of one line can be a setext heading. */
  let paragraph = 0;
  let list = false;
  let table = false;
  const end = () => {
    paragraph = 0;
    table = false;
  };

  for (let i = afterFrontmatter(lines); i < lines.length; i++) {
    const line = lines[i].text;
    if (closes) {
      if (closes(line)) closes = null;
      continue;
    }
    if (BLANK.test(line)) {
      end();
      list = false;
      continue;
    }
    if (table && line.includes('|')) continue;
    table = false;

    const fence = FENCE.exec(line)?.[1];
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
      closes = (next) => close.test(next);
      end();
      continue;
    }
    if (COMMENT_OPEN.test(line)) {
      if (line.split('%%').length % 2 === 0) closes = (next) => next.includes('%%');
      end();
      continue;
    }
    if (MATH_OPEN.test(line)) {
      if (line.split('$$').length % 2 === 0) closes = (next) => next.includes('$$');
      end();
      continue;
    }
    const html = HTML_BLOCKS.find(([open]) => open.test(line));
    if (html) {
      const [open, close] = html;
      if (close === BLANK || !close.test(line.replace(open, ''))) closes = (next) => close.test(next);
      end();
      continue;
    }
    const atx = ATX.exec(line);
    if (atx) {
      const text = (atx[2] ?? '').replace(CLOSING_HASHES, '').trim();
      headings.push({ level: atx[1].length, text, line: i, lastLine: i });
      end();
      list = false;
      continue;
    }
    if (paragraph === 1 && !list && SETEXT.test(line)) {
      headings.push({ level: line[0] === '=' ? 1 : 2, text: lines[i - 1].text.trim(), line: i - 1, lastLine: i });
      end();
      continue;
    }
    if (THEMATIC.test(line)) {
      end();
      list = false;
      continue;
    }
    if (QUOTE.test(line)) {
      end();
      list = false;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      end();
      list = true;
      continue;
    }
    if (paragraph === 1 && line.includes('-') && TABLE_DELIMITER.test(line) && lines[i - 1].text.includes('|')) {
      end();
      table = true;
      continue;
    }
    if (paragraph === 0 && INDENTED.test(line)) continue;
    paragraph++;
  }
  return headings;
}

/** The headings of a note's text, in order. */
export function headingsIn(text: string): TextHeading[] {
  return headingsOfLines(linesOf(text));
}

/** As Obsidian's `stripHeading`, then ignoring case: punctuation and runs of spaces do not count. */
function normalise(heading: string): string {
  return heading.replace(/[!"#$%&()*+,.:;<=>?@^`{|}~/[\]\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The index of the next heading of the same or a higher level: where the section of `headings[at]` ends. */
function sectionLimit(headings: readonly TextHeading[], at: number): number {
  let next = at + 1;
  while (next < headings.length && headings[next].level > headings[at].level) next++;
  return next;
}

/** The heading a link's `A` or `A#B` names between `from` and `to`, each part inside the section of the one before. */
function findHeading(headings: readonly TextHeading[], parts: readonly string[], from: number, to: number, above: number): number | null {
  for (let i = from; i < to; i++) {
    if (headings[i].level <= above || normalise(headings[i].text) !== parts[0]) continue;
    if (parts.length === 1) return i;
    const nested = findHeading(headings, parts.slice(1), i + 1, sectionLimit(headings, i), headings[i].level);
    if (nested !== null) return nested;
  }
  return null;
}

export type Appended =
  | { type: 'appended'; after: string; lines: number; where: 'section' | 'end of note' }
  | { type: 'heading not found'; headings: { text: string; level: number }[] }
  | { type: 'too-large' };

/**
 * `text` with `content` added at the end of the note, or, for a link's heading `subpath`, after the last line of
 * that section that is not blank. The content starts on its own line, and ends one when more of the note follows or
 * the note ended with a line break. Right before an underlined heading one blank line follows it, or the heading's
 * text would join the content's last line. In a note with Windows line endings every `\n` is written `\r\n`.
 */
export function appendAt(text: string, subpath: string | null, content: string): Appended {
  let offset = text.length;
  let beforeSetext = false;
  if (subpath !== null) {
    const lines = linesOf(text);
    const headings = headingsOfLines(lines);
    const parts = subpath.split('#').map(normalise).filter((part) => part !== '');
    const at = parts.length === 0 ? null : findHeading(headings, parts, 0, headings.length, 0);
    if (at === null) return { type: 'heading not found', headings: headings.map(({ text: heading, level }) => ({ text: heading, level })) };
    const limit = sectionLimit(headings, at);
    let last = (limit < headings.length ? headings[limit].line : lines.length) - 1;
    while (last > headings[at].lastLine && BLANK.test(lines[last].text)) last--;
    offset = lines[last].next;
    // A setext heading is the only one that ends below the line it starts on.
    beforeSetext = headings.some((heading) => heading.line === last + 1 && heading.lastLine > heading.line);
  }

  const crlf = text.includes('\r\n');
  const eol = crlf ? '\r\n' : '\n';
  const added = crlf ? content.replace(/\r?\n/g, '\r\n') : content;
  const head = text.slice(0, offset);
  const tail = text.slice(offset);
  const after = head
    + (head === '' || head.endsWith('\n') ? '' : eol)
    + added
    + (added.endsWith('\n') || (tail === '' && !head.endsWith('\n')) ? '' : eol)
    + (beforeSetext ? eol : '')
    + tail;
  if (after.length > NOTE_MAX_CHARS) return { type: 'too-large' };
  const lineCount = content.replace(/\r?\n$/, '').split('\n').length;
  return { type: 'appended', after, lines: lineCount, where: subpath === null ? 'end of note' : 'section' };
}
