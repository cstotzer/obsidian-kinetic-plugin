// The links Obsidian rewrites when a note is renamed or moved (vault-tools; design.md of vault-move-note, D4).
// Pure: finds the links of a note's text (wikilinks, embeds, Markdown links and the links of frontmatter, outside
// code), tells a rewrite of links only from any other change, and puts a rewrite into another text. No port.

/** One link as written: `[[Plan|our plan]]`, `![[Plan]]`, `[our plan](Plan.md)`. */
export interface LinkChange {
  from: string;
  to: string;
}

interface Scanned {
  /** The text between the links, `links.length + 1` pieces; code counts as text. */
  segments: string[];
  /** Every link outside code, as written. */
  links: string[];
}

const LINK = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)/g;

/** The parts of `text` outside code: the fenced blocks and the inline code spans are left out of the scan. */
function codeRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const lines = text.split('\n');
  let offset = 0;
  let fence: { marker: string; start: number } | null = null;
  for (const line of lines) {
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (match) {
      if (!fence) fence = { marker: match[1][0].repeat(match[1].length), start: offset };
      else if (match[1][0] === fence.marker[0] && match[1].length >= fence.marker.length) {
        ranges.push([fence.start, offset + line.length]);
        fence = null;
      }
    } else if (!fence) {
      for (const span of line.matchAll(/(`+)[^`\n]*?\1(?!`)/g)) ranges.push([offset + (span.index ?? 0), offset + (span.index ?? 0) + span[0].length]);
    }
    offset += line.length + 1;
  }
  if (fence) ranges.push([fence.start, text.length]);
  return ranges;
}

function scan(text: string): Scanned {
  const code = codeRanges(text);
  const inCode = (at: number) => code.some(([from, to]) => at >= from && at < to);
  const segments: string[] = [];
  const links: string[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const at = match.index ?? 0;
    if (inCode(at)) continue;
    segments.push(text.slice(last, at));
    links.push(match[0]);
    last = at + match[0].length;
  }
  segments.push(text.slice(last));
  return { segments, links };
}

/**
 * The link path a link opens, without its display text, heading or block, or `null` for a link that is no note
 * link (a web address). `[[Plan#Goals|our plan]]` gives `Plan`; `[our plan](My%20Plan.md#Goals)` gives `My Plan.md`.
 */
export function linkPathOf(link: string): string | null {
  if (link.includes('[[')) {
    const inner = link.slice(link.indexOf('[[') + 2, -2);
    const target = inner.split('|')[0].replace(/\\$/, '');
    return target.split('#')[0].trim();
  }
  const open = link.lastIndexOf('](');
  let target = link.slice(open + 2, -1).trim();
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  target = target.split('#')[0];
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/** The links of `text` as written, outside code, in order. */
export function linksOf(text: string): string[] {
  return scan(text).links;
}

/**
 * What Obsidian changed between `before` and `after` when it rewrote links: the old and the new link text of each
 * link that differs. `null` when anything else differs (the text around the links, the number of links) or when
 * one link text became two different ones, so a note that also changed in another way is never taken for a rewrite.
 * No difference at all gives an empty list.
 */
export function linkChanges(before: string, after: string): LinkChange[] | null {
  const a = scan(before);
  const b = scan(after);
  if (a.links.length !== b.links.length) return null;
  if (a.segments.some((segment, i) => segment !== b.segments[i])) return null;
  const changes = new Map<string, string>();
  for (let i = 0; i < a.links.length; i++) {
    if (a.links[i] === b.links[i]) continue;
    const known = changes.get(a.links[i]);
    if (known !== undefined && known !== b.links[i]) return null;
    changes.set(a.links[i], b.links[i]);
  }
  // The same old link left alone elsewhere (in text Obsidian does not rewrite) cannot be told from the rewritten ones.
  for (let i = 0; i < a.links.length; i++) if (a.links[i] === b.links[i] && changes.has(a.links[i])) return null;
  return [...changes].map(([from, to]) => ({ from, to }));
}

/** `text` with each link that is a `from` of `changes` replaced by its `to`, in one pass (links that swap stay apart). */
export function replaceLinks(text: string, changes: readonly LinkChange[]): string {
  if (changes.length === 0) return text;
  const map = new Map(changes.map((c) => [c.from, c.to]));
  const { segments, links } = scan(text);
  let result = segments[0];
  links.forEach((link, i) => {
    result += (map.get(link) ?? link) + segments[i + 1];
  });
  return result;
}
