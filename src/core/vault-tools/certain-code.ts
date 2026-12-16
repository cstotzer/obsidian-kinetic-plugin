// Which text of a note both of Obsidian's views surely show as code (agent-note-remote-images, design.md D6,
// ADR 0052). Pure: it reads the string and nothing else.
//
// Only a fenced block or an inline code span that fits a strict rule counts. Everything after a doubtful place
// (a fence that does not fit, `%%`, `$$`, an HTML comment or declaration, `<pre>`, `<script>`, `<style>`,
// `<textarea>`, frontmatter that is not closed, a lone carriage return or Unicode line separator) is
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
}

const fresh = (): BlockFlags => ({ brackets: 0, dollar: false, tag: false });

function updateFlags(flags: BlockFlags, text: string): void {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (ch === '[') flags.brackets++;
    else if (ch === ']') {
      if (flags.brackets > 0) flags.brackets--;
    } else if (ch === '$') flags.dollar = true;
    else if (ch === '<' && /[A-Za-z/!?]/.test(text[i + 1] ?? '')) flags.tag = true;
  }
}

const copy = (flags: BlockFlags): BlockFlags => ({ ...flags });

/** The inline code spans of one line that are certain, as [start, end) in the line. `before` is the text of the block of lines before the line. */
export function inlineCodeSpans(before: string, line: string): Array<[number, number]> {
  const flags = fresh();
  updateFlags(flags, before);
  return spansOfLine(line, flags);
}

function spansOfLine(line: string, flags: BlockFlags): Array<[number, number]> {
  if (!line.includes('`')) return [];
  const runs: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== '`') continue;
    let j = i;
    while (j < line.length && line[j] === '`') j++;
    let slashes = 0;
    while (i - 1 - slashes >= 0 && line[i - 1 - slashes] === '\\') slashes++;
    if (slashes % 2 === 1) return [];
    runs.push({ start: i, end: j });
    i = j - 1;
  }
  const pairs: Array<[number, number]> = [];
  for (let a = 0; a < runs.length; ) {
    const length = runs[a].end - runs[a].start;
    let b = a + 1;
    while (b < runs.length && runs[b].end - runs[b].start !== length) b++;
    if (b >= runs.length) return [];
    pairs.push([runs[a].start, runs[b].end]);
    a = b + 1;
  }
  const bars = (line.match(/\|/g) ?? []).length;
  const result: Array<[number, number]> = [];
  const running = copy(flags);
  let at = 0;
  for (const [start, end] of pairs) {
    updateFlags(running, line.slice(at, start));
    at = start;
    const inside = line.slice(start, end);
    const insideBars = (inside.match(/\|/g) ?? []).length;
    if (running.brackets === 0 && !running.dollar && !running.tag && !(insideBars > 0 && bars > insideBars)) result.push([start, end]);
  }
  return result;
}

const DOUBTFUL = /%%|\$\$|<!|<(?:pre|script|style|textarea)(?![A-Za-z0-9-])/gi;
const BLANK = /^[ \t]*$/;
const FENCE_START = /^(`{3,}|~{3,})(.*)$/;
const ANY_FENCE_LINE = /^[ \t>]*(?:`{3,}|~{3,})/;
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

  const flags = fresh();
  const item: number[] = []; // content columns of the open list items
  let li = 0;

  // Frontmatter: the whole note is uncertain when it is not closed; a closed one is scanned for doubtful places only.
  let frontmatterEnd = -1;
  if (starts.length > 0 && /^---[ \t]*$/.test(lineAt(0))) {
    let close = -1;
    for (let k = 1; k < starts.length; k++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lineAt(k))) {
        close = k;
        break;
      }
    }
    if (close < 0) doubtful = Math.min(doubtful, 0);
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
      li++;
      continue;
    }

    if (BLANK.test(line)) {
      flags.brackets = 0;
      flags.dollar = false;
      flags.tag = false;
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
    updateFlags(flags, line);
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
    if (indent === column) {
      const rest = line.slice(column);
      if (rest.length >= run.length && rest[0] === char) {
        let j = 0;
        while (rest[j] === char) j++;
        if (j >= run.length && BLANK.test(rest.slice(j))) return k;
      }
    }
    if (column > 0 && (indent < column || line.startsWith('\t'))) return -1;
  }
  return -1;
}
