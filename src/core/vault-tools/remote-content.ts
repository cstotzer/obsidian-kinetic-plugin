// The one step every write of the agent's text goes through (agent-note-remote-images, design.md D1, ADR 0052):
// the text a note gets from an agent write loads nothing from outside the vault that the note did not load before.
// Pure: it reads strings and returns a string.
//
// `after` is the note as the write would leave it. Pieces that could load (remote-scan.ts) are counted by key in
// `before` and in `after`; a piece of `after` is new when its key occurs there more often. New pieces are replaced
// by their harmless forms, last first, and the text is scanned again until nothing is new.

import { certainCode } from './certain-code';
import { NO_KEY, type Piece, type PieceKind, scanPieces } from './remote-scan';

export interface RemoteCounts {
  images: number;
  embeds: number;
  html: number;
  formulas: number;
  blocks: number;
}

export const NO_COUNTS: RemoteCounts = { images: 0, embeds: 0, html: 0, formulas: 0, blocks: 0 };

export const totalOf = (counts: RemoteCounts): number => counts.images + counts.embeds + counts.html + counts.formulas + counts.blocks;

export interface SafeText {
  text: string;
  counts: RemoteCounts;
}

/** The message of the error the step throws; the text never appears in it (D9). */
export const REMOTE_CONTENT_ERROR = 'remote content could not be made safe';

const ROUND_LIMIT = 40;

const COUNT_OF: Record<PieceKind, keyof RemoteCounts> = { image: 'images', embed: 'embeds', html: 'html', formula: 'formulas', block: 'blocks' };

function keyCounts(pieces: readonly Piece[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const piece of pieces) counts.set(piece.key, (counts.get(piece.key) ?? 0) + 1);
  return counts;
}

/** The part of `after` that differs from `before`: [start, end). */
function changedRegion(before: string, after: string): [number, number] {
  let prefix = 0;
  const limit = Math.min(before.length, after.length);
  while (prefix < limit && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix++;
  return [prefix, after.length - suffix];
}

/** Which pieces of `after` are new. */
function newPieces(pieces: readonly Piece[], allowed: ReadonlyMap<string, number>, region: [number, number] | null): Piece[] {
  const byKey = new Map<string, Piece[]>();
  for (const piece of pieces) {
    const list = byKey.get(piece.key);
    if (list === undefined) byKey.set(piece.key, [piece]);
    else list.push(piece);
  }
  const found: Piece[] = [];
  for (const [key, list] of byKey) {
    const surplus = list.length - (key === NO_KEY ? 0 : allowed.get(key) ?? 0);
    if (surplus <= 0) continue;
    const touches = (piece: Piece): boolean => region !== null && piece.start < Math.max(region[1], region[0] + 1) && piece.end > region[0];
    const ordered = region === null ? list : [...list.filter(touches), ...list.filter((piece) => !touches(piece))];
    for (let k = 0; k < surplus; k++) found.push(ordered[k]);
  }
  return found;
}

/** The text after the write, without anything new that could load. `kept` are other texts whose content counts as there before (a decline, D8). */
export function withoutNewRemoteContent(before: string | null, after: string, kept: readonly string[] = []): SafeText {
  const counts: RemoteCounts = { ...NO_COUNTS };
  const allowed = new Map<string, number>();
  for (const old of before === null ? kept : [before, ...kept]) {
    for (const [key, n] of keyCounts(scanPieces(old, certainCode(old)))) allowed.set(key, Math.max(allowed.get(key) ?? 0, n));
  }
  let text = after;
  for (let round = 0; ; round++) {
    const fresh = newPieces(scanPieces(text, certainCode(text)), allowed, before === null ? null : changedRegion(before, text));
    if (fresh.length === 0) return { text, counts };
    if (round >= ROUND_LIMIT) throw new Error(REMOTE_CONTENT_ERROR);
    // Last first; a piece that overlaps one already replaced waits for the next round.
    const ordered = [...fresh].sort((a, b) => b.start - a.start || b.end - a.end);
    let limit = Number.POSITIVE_INFINITY;
    // Built from the end: the parts between the replaced pieces and the replacements, joined once.
    const parts: string[] = [];
    let cursor = text.length;
    for (const piece of ordered) {
      if (piece.end > limit) continue;
      parts.push(text.slice(piece.end, cursor), piece.repl);
      counts[COUNT_OF[piece.kind]]++;
      cursor = piece.start;
      limit = piece.start;
    }
    parts.push(text.slice(0, cursor));
    const out = parts.reverse().join('');
    if (out === text) throw new Error(REMOTE_CONTENT_ERROR);
    text = out;
  }
}

export interface SafeInsertion {
  /** The one change that leads to the safe text, as offsets in `before` and the text to put there. */
  from: number;
  to: number;
  text: string;
  counts: RemoteCounts;
}

/**
 * An agent's text put into the editor (D11): `insert` replaces `[from, to)` of `before`, the editor's whole text.
 * The change returned is the range and text for one `replaceRange`; its range is wider than `[from, to)` only when
 * the rule also changed a place outside it.
 */
export function safeInsertion(before: string, from: number, to: number, insert: string): SafeInsertion {
  const wanted = before.slice(0, from) + insert + before.slice(to);
  const { text, counts } = withoutNewRemoteContent(before, wanted);
  if (text === wanted) return { from, to, text: insert, counts };
  let prefix = 0;
  const limit = Math.min(before.length, text.length);
  while (prefix < limit && before.charCodeAt(prefix) === text.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && before.charCodeAt(before.length - 1 - suffix) === text.charCodeAt(text.length - 1 - suffix)) suffix++;
  const start = Math.min(prefix, from);
  const end = Math.max(before.length - suffix, to);
  return { from: start, to: end, text: text.slice(start, text.length - (before.length - end)), counts };
}
