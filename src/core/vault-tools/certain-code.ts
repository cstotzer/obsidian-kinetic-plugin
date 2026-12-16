// Which text of a note both of Obsidian's views surely show as code (agent-note-remote-images, design.md D6,
// ADR 0052). Pure: it reads the string and nothing else.
//
// Only a fenced block or an inline code span that fits a strict rule counts. Everything after a doubtful place
// (a fence that does not fit, `%%`, `$$`, an HTML comment or declaration, `<pre>`, `<script>`, `<style>`,
// `<textarea>`, `<?`, frontmatter that is not plainly closed or holds a fence, a lone carriage return or Unicode line separator) is
// uncertain, to the end of the note: the rule then treats it like text. When in doubt the answer is "not code".

export interface CertainCode {
  /** 1 for every character of certain code, the lines of the fences included. */
  mask: Uint8Array;
  /** 1 for the opener line of a certain fence (its language is still read, D7). */
  opener: Uint8Array;
  /** From here on nothing is certain. `text.length` when nothing was doubtful. */
  uncertainFrom: number;
}

/** What the text of a block of lines before a place holds (a block ends at a line with only spaces). */
interface BlockFlags {
  /** Unclosed `[`. */
  brackets: number;
  dollar: boolean;
  tag: boolean;
  /** Something before could take a backtick away from a span (an unpaired one, a link's destination, an address): no span after it is certain. */
  tainted: boolean;
  /** Marks of emphasis and highlights seen so far. One that ends inside a span would take its backtick. */
  marks: Set<string>;
}

const fresh = (): BlockFlags => ({ brackets: 0, dollar: false, tag: false, tainted: false, marks: new Set() });

/** A link's destination that cannot hold a backtick or end anywhere else than here. */
const SIMPLE_DESTINATION = /\]\([^()<>`\\"'\n]*\)/y;
/** A bare address runs to the next space, backticks included. */
const ADDRESS = /:\/\/|www\./i;
const MARKS = ['*', '_', '==', '~~'];

function updateFlags(flags: BlockFlags, text: string): void {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (ch === '[') flags.brackets++;
    else if (ch === ']') {
      if (flags.brackets > 0) flags.brackets--;
      if (text[i + 1] === '(') {
        SIMPLE_DESTINATION.lastIndex = i;
        if (!SIMPLE_DESTINATION.test(text)) flags.tainted = true;
      }
    } else if (ch === '*') flags.marks.add('*');
    else if (ch === '_') {
      // Inside a word it is no mark.
      if (!/[\p{L}\p{N}]/u.test(text[i - 1] ?? '')) flags.marks.add('_');
    } else if ((ch === '=' || ch === '~') && text[i + 1] === ch) flags.marks.add(ch + ch);
    else if (ch === '$') flags.dollar = true;
    else if (ch === '<' && /[A-Za-z/!?]/.test(text[i + 1] ?? '')) flags.tag = true;
  }
}

/** The inline code spans of one line that are certain, as [start, end) in the line. `before` is the text of the block of lines before the line. */
export function inlineCodeSpans(before: string, line: string): Array<[number, number]> {
  const flags = fresh();
  if (before !== '') for (const earlier of before.split('\n')) spansOfLine(earlier, flags);
  return spansOfLine(line, flags);
}

/** The certain spans of a line; `flags` then holds the block up to the end of the line, without what is certain code. */
function spansOfLine(line: string, flags: BlockFlags): Array<[number, number]> {
  if (!line.includes('`')) {
    updateFlags(flags, line);
    return [];
  }
  const pairs = backtickPairs(line);
  if (pairs === null) {
    updateFlags(flags, line);
    flags.tainted = true;
    return [];
  }
  const result: Array<[number, number]> = [];
  let at = 0;
  for (const [start, end] of pairs) {
    updateFlags(flags, line.slice(at, start));
    if (ADDRESS.test(lastWord(line, at, start))) flags.tainted = true;
    at = start;
    const inside = line.slice(start, end);
    const marked = MARKS.some((mark) => flags.marks.has(mark) && inside.includes(mark));
    // A `|` can be the border of a table's cell, also inside code.
    if (flags.tainted || flags.brackets > 0 || flags.dollar || flags.tag || marked || inside.includes('|')) {
      // Where this one really ends is open, so nothing after it is certain either.
      flags.tainted = true;
      break;
    }
    result.push([start, end]);
    at = end;
  }
  updateFlags(flags, line.slice(at));
  return result;
}

/** The word that ends at `end`, back to `from` at most. */
function lastWord(line: string, from: number, end: number): string {
  let start = end;
  while (start > from && !/\s/.test(line[start - 1])) start--;
  return line.slice(start, end);
}

/** The runs of backticks of a line, paired by length from the left; null when one is escaped or stays alone. */
function backtickPairs(line: string): Array<[number, number]> | null {
  const runs: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== '`') continue;
    let j = i;
    while (j < line.length && line[j] === '`') j++;
    let slashes = 0;
    while (i - 1 - slashes >= 0 && line[i - 1 - slashes] === '\\') slashes++;
    if (slashes % 2 === 1) return null;
    runs.push({ start: i, end: j });
    i = j - 1;
  }
  const pairs: Array<[number, number]> = [];
  for (let a = 0; a < runs.length; ) {
    const length = runs[a].end - runs[a].start;
    let b = a + 1;
    while (b < runs.length && runs[b].end - runs[b].start !== length) b++;
    if (b >= runs.length) return null;
    pairs.push([runs[a].start, runs[b].end]);
    a = b + 1;
  }
  return pairs;
}

const DOUBTFUL = /%%|\$\$|<[!?]|<(?:pre|script|style|textarea)(?![A-Za-z0-9-])/gi;
const BLANK = /^[ \t]*$/;
const FENCE_START = /^(`{3,}|~{3,})(.*)$/;
const ANY_FENCE_LINE = /^[ \t>]*(?:`{3,}|~{3,})/;
/** A line that could close a fence, wherever it stands. */
const CLOSER = /^[\s>]*(`{3,}|~{3,})\s*$/;
const MARKER = /^( *)([-+*]|\d{1,9}[.)])( +|$)/;

/** Where the first doubtful character that is not a line ending of a Windows file stands, or -1. */
function firstOddLineEnding(text: string): number {
  const m = /\r(?!\n)|[\u2028\u2029]/.exec(text);
  return m === null ? -1 : m.index;
}

export function certainCode(text: string): CertainCode {
  const n = text.length;
  const mask = new Uint8Array(n);
  const opener = new Uint8Array(n);
  let doubtful = n;
  const odd = firstOddLineEnding(text);
  if (odd >= 0) doubtful = odd;

  // Lines: [start, end) without the line break and a carriage return before it.
  const starts: number[] = [];
  const ends: number[] = [];
  for (let at = 0; at <= n; ) {
    let nl = text.indexOf('\n', at);
    if (nl < 0) nl = n;
    starts.push(at);
    ends.push(nl > at && text[nl - 1] === '\r' && nl < n ? nl - 1 : nl);
    at = nl + 1;
    if (nl >= n) break;
  }
  const lineAt = (i: number): string => text.slice(starts[i], ends[i]);

  let flags = fresh();
  const item: number[] = []; // content columns of the open list items
  let li = 0;

  // Frontmatter counts as such only with a plain `---` on both ends, where both views agree. Anything else that starts
  // like one makes the whole note uncertain; in a plain one only doubtful places and fences are looked for.
  let frontmatterEnd = -1;
  if (starts.length > 0 && /^---[ \t]*$/.test(lineAt(0))) {
    let close = -1;
    for (let k = 1; k < starts.length; k++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lineAt(k))) {
        close = k;
        break;
      }
    }
    if (close < 0 || lineAt(0) !== '---' || lineAt(close) !== '---') doubtful = 0;
    else frontmatterEnd = close;
  }

  const markDoubtful = (at: number): void => {
    if (at < doubtful) doubtful = at;
  };

  while (li < starts.length) {
    const lineStart = starts[li];
    if (lineStart >= doubtful) break;
    const line = lineAt(li);

    if (li <= frontmatterEnd) {
      DOUBTFUL.lastIndex = 0;
      const found = DOUBTFUL.exec(line);
      if (found !== null) markDoubtful(lineStart + found.index);
      if (ANY_FENCE_LINE.test(line)) markDoubtful(lineStart);
      li++;
      continue;
    }

    if (BLANK.test(line)) {
      flags = fresh();
      li++;
      continue;
    }

    // The list item this line opens or belongs to.
    const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
    const column = indent.includes('\t') ? Number.NaN : indent.length;
    if (!Number.isNaN(column)) while (item.length > 0 && item[item.length - 1] > column) item.pop();
    let textColumn = Number.isNaN(column) ? 0 : column;
    const marker = Number.isNaN(column) ? null : MARKER.exec(line);
    if (marker !== null) {
      const spaces = marker[3].length;
      const content = marker[1].length + marker[2].length + (spaces === 0 || spaces > 4 ? 1 : spaces);
      if (line.length > content || spaces > 0) {
        item.push(content);
        textColumn = content;
      }
    }

    // A fence.
    const afterMarker = marker !== null && textColumn > 0 && line.length >= textColumn ? line.slice(textColumn) : Number.isNaN(column) ? line : line.slice(column);
    const fenceColumn = marker !== null && textColumn > 0 ? textColumn : column;
    const fence = FENCE_START.exec(afterMarker);
    if (ANY_FENCE_LINE.test(line)) {
      const fits = fence !== null && !Number.isNaN(fenceColumn) && fenceFits(fence, fenceColumn, item, flags);
      if (!fits || fence === null) {
        markDoubtful(lineStart);
        break;
      }
      const closed = closeOfFence(li, fence[1], fenceColumn, starts, ends, text);
      if (closed < 0) {
        markDoubtful(lineStart);
        break;
      }
      for (let k = lineStart; k < ends[closed]; k++) mask[k] = 1;
      for (let k = lineStart; k < ends[li]; k++) opener[k] = 1;
      li = closed + 1;
      continue;
    }

    // Inline code, then the doubtful places of the rest of the line.
    const spans = spansOfLine(line, flags);
    let scanned = line;
    if (spans.length > 0) {
      const chars = line.split('');
      for (const [a, b] of spans) for (let k = a; k < b; k++) chars[k] = ' ';
      scanned = chars.join('');
    }
    DOUBTFUL.lastIndex = 0;
    const found = DOUBTFUL.exec(scanned);
    for (const [a, b] of spans) {
      if (found !== null && a >= found.index) break;
      for (let k = a; k < b; k++) mask[lineStart + k] = 1;
    }
    if (found !== null) {
      markDoubtful(lineStart + found.index);
      break;
    }
    li++;
  }

  return { mask, opener, uncertainFrom: doubtful };
}

/** Whether a fence opener fits the rule of D6: at column 0 or at the text of its list item, no backtick in a backtick fence's language, nothing earlier in the block that could change what it is. */
function fenceFits(fence: RegExpExecArray, column: number, item: number[], flags: BlockFlags): boolean {
  if (flags.tag || flags.dollar) return false;
  if (fence[1][0] === '`' && fence[2].includes('`')) return false;
  if (column === 0) return true;
  return item.length > 0 && item[item.length - 1] === column;
}

/** The line that closes the fence opened at line `from`, or -1. Inside a list item every line of the body must start at or after the fence's column. */
function closeOfFence(from: number, run: string, column: number, starts: number[], ends: number[], text: string): number {
  const char = run[0];
  for (let k = from + 1; k < starts.length; k++) {
    const line = text.slice(starts[k], ends[k]);
    if (BLANK.test(line)) continue;
    const indent = /^ */.exec(line)?.[0].length ?? 0;
    const closer = CLOSER.exec(line);
    if (closer !== null && closer[1][0] === char && closer[1].length >= run.length) {
      // At another column, or behind other characters, the views may take it as the end or not.
      return indent === column && line[column] === char && BLANK.test(line.slice(column + closer[1].length)) ? k : -1;
    }
    if (column > 0 && (indent < column || line.startsWith('\t'))) return -1;
  }
  return -1;
}
