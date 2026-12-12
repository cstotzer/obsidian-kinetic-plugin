// The three-way revert of one agent write (vault-tools; design.md of
// turn-review, Decision 1). Pure, by line, on `node-diff3`. Lines are split on
// "\n" only and joined with "\n", so a "\r" stays on its line and a note's line
// endings and missing final newline round-trip unchanged.

import { diffIndices } from 'node-diff3';

/** What a revert did: the text, and how many of the write's changes it took back or kept. */
export interface RevertResult {
  text: string;
  /** Changes of the agent's write that went back to the text before it. */
  reverted: number;
  /** Changes that stayed because the user edited the same lines. */
  kept: number;
  /** Changes that stayed because a later agent write changed the same lines (only with `agentText`). */
  keptLater: number;
  /** Changes taken back over the user's lines (only with `overwrite`). */
  overwritten: number;
}

export interface RevertOptions {
  /** The note as the agent alone would have left it: a collision that also happens on it is a later write's, not the user's. */
  agentText?: string;
  /** Take back the changes the user's lines collide with, replacing those lines. */
  overwrite?: boolean;
}

export interface Hunk {
  /** Offset and length in the origin (the agent's `after`). */
  start: number;
  length: number;
  /** The other buffer's lines for that span. */
  content: string[];
  otherLength: number;
}

export const lines = (text: string): string[] => text.split('\n');

export function hunksOf(origin: string[], other: string[]): Hunk[] {
  return diffIndices(origin, other).map((h) => ({
    start: h.buffer1[0],
    length: h.buffer1[1],
    content: h.buffer2Content,
    otherLength: h.buffer2[1],
  }));
}

/**
 * Where a boundary of the origin lies in the user's text. A boundary at the
 * start of an agent change sits after lines the user inserted exactly there;
 * one at its end sits before them, so those lines stay outside the change.
 */
export function mapBoundary(user: readonly Hunk[], at: number, start: boolean): number {
  let delta = 0;
  for (const h of user) {
    const end = h.start + h.length;
    if (end <= at && (start || !(h.length === 0 && h.start === at))) delta += h.otherLength - h.length;
  }
  return at + delta;
}

/** Whether the user's change and the agent's change touch the same lines, or cannot be told apart. */
function collides(agent: Hunk, user: Hunk): boolean {
  const agentEnd = agent.start + agent.length;
  const userEnd = user.start + user.length;
  if (agent.length > 0) return user.start < agentEnd && agent.start < userEnd;
  // An agent deletion sits between two lines: lines the user inserted there come in an unknown order.
  if (user.length === 0) return user.start === agent.start;
  return user.start < agent.start && agent.start < userEnd;
}

const sameLines = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((line, i) => line === y[i]);

type Verdict = 'revert' | 'restored' | 'kept';

/** What becomes of the agent's change `h` against the other side's changes. */
function judge(h: Hunk, other: readonly Hunk[]): { verdict: Verdict; hits: Hunk[] } {
  const hits = other.filter((u) => collides(h, u));
  if (hits.length === 0) return { verdict: 'revert', hits };
  // The other side already put the old lines back.
  const restored = hits.length === 1 && hits[0].start === h.start && hits[0].length === h.length && sameLines(hits[0].content, h.content);
  return { verdict: restored ? 'restored' : 'kept', hits };
}

interface Edit {
  at: number;
  remove: number;
  insert: string[];
}

interface Span {
  start: number;
  end: number;
  hits: Set<Hunk>;
}

/** The spans of the origin that each overwritten change and the lines it collides with cover, merged where they meet. */
function overwriteSpans(mine: readonly { h: Hunk; hits: Hunk[] }[]): Span[] {
  const spans = mine
    .map(({ h, hits }) => ({
      start: Math.min(h.start, ...hits.map((u) => u.start)),
      end: Math.max(h.start + h.length, ...hits.map((u) => u.start + u.length)),
      hits: new Set(hits),
    }))
    .sort((x, y) => x.start - y.start);
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && (span.start < last.end || [...span.hits].some((u) => last.hits.has(u)))) {
      last.end = Math.max(last.end, span.end);
      span.hits.forEach((u) => last.hits.add(u));
    } else {
      merged.push(span);
    }
  }
  return merged;
}

/**
 * The current lines of a span replaced by the agent's lines there, with the
 * write's changes taken back; a later write's change in the span stays.
 */
function overwriteEdit(span: Span, user: readonly Hunk[], other: readonly Hunk[], agentLines: readonly string[], agent: readonly Hunk[]): Edit {
  // Lines inserted at an edge of the span belong to it only when they collided: `mapBoundary`'s
  // `start` puts them before the boundary.
  const insertedAt = (at: number): boolean => [...span.hits].some((u) => u.length === 0 && u.start === at);
  const startSide = !insertedAt(span.start);
  const endSide = insertedAt(span.end);
  const from = mapBoundary(user, span.start, startSide);
  const to = mapBoundary(user, span.end, endSide);
  const agentFrom = mapBoundary(other, span.start, startSide);
  const agentTo = mapBoundary(other, span.end, endSide);
  const insert = agentLines.slice(agentFrom, agentTo);
  for (const h of [...agent].reverse()) {
    if (h.start < span.start || h.start + h.length > span.end || judge(h, other).verdict !== 'revert') continue;
    const at = mapBoundary(other, h.start, true);
    insert.splice(at - agentFrom, h.length === 0 ? 0 : mapBoundary(other, h.start + h.length, false) - at, ...h.content);
  }
  return { at: from, remove: to - from, insert };
}

/**
 * Takes back one agent write (`before` → `after`) from the note's `current`
 * text. A change only the agent made goes back to `before`; lines the user
 * changed stay; a line the user only added or removed next to an agent change
 * does not keep that change. A change on lines the user also changed counts as
 * kept, unless the user already restored exactly what `before` had. With
 * `agentText`, a collision that happens there too is a later agent write's and
 * counts as `keptLater`. With `overwrite`, the user's colliding lines are
 * replaced by `before`'s; a later write's change is never replaced.
 */
export function revertWrite(current: string, write: { before: string; after: string }, options: RevertOptions = {}): RevertResult {
  const origin = lines(write.after);
  const target = [...lines(current)];
  const agent = hunksOf(origin, lines(write.before));
  const user = hunksOf(origin, lines(current));
  const agentLines = options.agentText === undefined ? origin : lines(options.agentText);
  const other = hunksOf(origin, agentLines);
  let reverted = 0;
  let kept = 0;
  let keptLater = 0;
  const apply: (Edit & { start: number; end: number })[] = [];
  const mine: { h: Hunk; hits: Hunk[] }[] = [];
  for (const h of agent) {
    const { verdict, hits } = judge(h, user);
    // A later write at the same place on the agent's own text keeps the change, also where the user's edits
    // make the current text look free: the stored later parts are rebased by the same rule (change-sets, D2).
    const later = judge(h, other).verdict === 'kept';
    if (verdict === 'revert' && !later) {
      const at = mapBoundary(user, h.start, true);
      apply.push({ at, remove: h.length === 0 ? 0 : mapBoundary(user, h.start + h.length, false) - at, insert: h.content, start: h.start, end: h.start + h.length });
      reverted++;
    } else if (verdict === 'restored') {
      reverted++;
    } else if (later) {
      keptLater++;
    } else if (options.overwrite) {
      mine.push({ h, hits });
    } else {
      kept++;
    }
  }
  if (mine.length > 0 && options.agentText !== undefined) {
    const declined = revertWrite(options.agentText, write).text;
    const text = revertWrite(current, { before: declined, after: options.agentText }, { overwrite: true }).text;
    return { text, reverted, kept, keptLater, overwritten: mine.length };
  }
  const spans = overwriteSpans(mine);
  const edits: (Edit & { start: number })[] = apply.filter((a) => !spans.some((s) => a.start >= s.start && a.end <= s.end));
  for (const span of spans) edits.push({ ...overwriteEdit(span, user, other, agentLines, agent), start: span.start });
  // Edits that land on the same line of the current text go in the origin's order, so they apply from the last one.
  edits.sort((x, y) => x.at - y.at || x.start - y.start);
  for (const a of edits.reverse()) target.splice(a.at, a.remove, ...a.insert);
  return { text: target.join('\n'), reverted, kept, keptLater, overwritten: mine.length };
}

/** The agent's next write (`before` → `after`) on the text it left so far; where they collide, `after` wins. */
export function mergeAgentWrite(soFar: string, write: { before: string; after: string }): string {
  if (soFar === write.before) return write.after;
  return revertWrite(soFar, { before: write.after, after: write.before }, { overwrite: true }).text;
}

/** How many changes (hunks) a write made. */
export function changeCount(before: string | null, after: string): number {
  if (before === null) return 1;
  return diffIndices(lines(before), lines(after)).length;
}

/**
 * The 0-based line in `current` of the first place where `agent` differs from
 * `origin`, found again in the user's text after `agent`; null when they do
 * not differ.
 */
export function firstChangeLine(origin: string, agent: string, current: string): number | null {
  const first = diffIndices(lines(origin), lines(agent))[0];
  if (!first) return null;
  const currentLines = lines(current);
  const user = hunksOf(lines(agent), currentLines);
  const at = mapBoundary(user, first.buffer2[0], true);
  return Math.max(0, Math.min(at, currentLines.length - 1));
}
