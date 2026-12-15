// Taking a note back to where the agent found it (vault-tools; design.md of vault-move-note, D2, D10).
// Pure: decides what a decline of some moves does with the note and with the moves left open.

/** A move as `planMoveBack` reads it. */
export interface PlannedMove {
  from: string;
  to: string;
}

export interface MoveBackPlan<T extends PlannedMove> {
  /** Where the note goes, or `null` when it stays where it is. */
  target: string | null;
  /** The open moves after the decline, oldest first: the declined ones are gone, later ones start where the note now is. */
  remaining: T[];
  /** How many later open moves took over a declined move's start (a later reply moved the note on). */
  keptLater: number;
  /** Whether the note was moved again since, by the user or in another conversation: it stays, the move closes. */
  keptSince: boolean;
}

/**
 * What declining `declined` (a subset of `moves`, oldest first) does for a note now at `path`. The declined moves are
 * walked newest first:
 * - an open move after it that starts where it ended takes over its start (`keptLater`), and the note stays;
 * - else, when the note is where the move put it, the note goes to where the move found it, and the walk goes on from there;
 * - else the note was moved in between or since: it stays where it is (`keptSince`) and the walk ends.
 * Several declined moves become one rename. A later move left with the same start and end is dropped. `moves` are
 * not changed; the rebased moves in `remaining` are copies.
 */
export function planMoveBack<T extends PlannedMove>(moves: readonly T[], declined: readonly T[], path: string): MoveBackPlan<T> {
  const open = moves.map((move) => ({ move, copy: { ...move } as T }));
  const gone = new Set<T>(declined);
  let current = path;
  let target: string | null = null;
  let keptLater = 0;
  let keptSince = false;
  const newestFirst = open.filter((entry) => gone.has(entry.move)).reverse();
  for (const entry of newestFirst) {
    const at = open.indexOf(entry);
    const later = open.slice(at + 1).find((other) => !gone.has(other.move) && other.copy.from === entry.copy.to);
    if (later) {
      later.copy.from = entry.copy.from;
      keptLater++;
      continue;
    }
    if (current === entry.copy.to) {
      target = entry.copy.from;
      current = entry.copy.from;
      continue;
    }
    keptSince = true;
    break;
  }
  // Declined moves that cancel each other leave the note where it is.
  if (target === path) target = null;
  const remaining = open.filter((entry) => !gone.has(entry.move) && entry.copy.from !== entry.copy.to).map((entry) => entry.copy);
  return { target, remaining, keptLater, keptSince };
}
