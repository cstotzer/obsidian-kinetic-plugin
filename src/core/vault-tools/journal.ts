// The journal of applied agent writes (vault-tools; design.md of vault-undo,
// Decisions 2 and 6, and of turn-review, Decision 2): one entry per applied
// write, in memory for this plugin instance, so a reload or restart empties
// it. It only records now; the review set (review.ts) builds the reviews from
// what it records. Log lines name paths, never note text.

import type { Log } from '../diagnostics/logger';
import { Emitter } from '../events/emitter';
import type { MOVE_NOTE, WriteToolName } from './plan';

/** How many applied writes the journal keeps; the oldest is dropped beyond. */
export const UNDO_JOURNAL_CAP = 100;
/** How far back a search by meaning waits for the notes agents wrote (semantic-tools, design.md D3). */
export const RECENT_WRITES_MS = 10 * 60_000;
/** How many of those notes it waits for at most. */
export const RECENT_WRITES_MAX = 50;

/** A write that changed a note's text. */
export interface TextEntry {
  readonly kind: 'text';
  /** The write's tool call id. */
  readonly id: string;
  readonly tool: WriteToolName;
  readonly path: string;
  /** null: the agent created the note. */
  readonly before: string | null;
  readonly after: string;
  readonly at: number;
}

/** A move: the note was at `from` and is now at `to` (vault-move-note, design.md D1). */
export interface MoveEntry {
  readonly kind: 'move';
  readonly id: string;
  readonly tool: typeof MOVE_NOTE;
  readonly from: string;
  readonly to: string;
  readonly at: number;
}

export type UndoEntry = TextEntry | MoveEntry;

export interface UndoJournalOptions {
  /** The `vault-tools` log. */
  log: Log;
  now?: () => number;
  cap?: number;
  /** Called once per recorded write, after it is in the journal (turn-review, Decision 2). */
  onRecorded?: (entry: UndoEntry) => void;
}

interface JournalEvents {
  /** The id of the entry that was recorded or dropped. */
  changed: string;
}

export class UndoJournal {
  /** Oldest first. */
  private entries: UndoEntry[] = [];
  private readonly events: Emitter<JournalEvents>;
  private readonly now: () => number;
  private readonly cap: number;

  constructor(private readonly options: UndoJournalOptions) {
    this.now = options.now ?? (() => Date.now());
    this.cap = options.cap ?? UNDO_JOURNAL_CAP;
    this.events = new Emitter<JournalEvents>((error) => options.log.error('A journal listener failed', error));
  }

  get size(): number {
    return this.entries.length;
  }

  /** Records an applied write; beyond the cap the oldest entry is dropped. */
  record(write: { id: string; tool: WriteToolName; path: string; before: string | null; after: string }): TextEntry {
    const entry: TextEntry = { kind: 'text', ...write, at: this.now() };
    this.push(entry, `${entry.tool} ${entry.path}`);
    return entry;
  }

  /** Records an applied move, as soon as the note is at its new place (design.md D5). */
  recordMove(move: { id: string; from: string; to: string }): MoveEntry {
    const entry: MoveEntry = { kind: 'move', id: move.id, tool: 'vault_move_note', from: move.from, to: move.to, at: this.now() };
    this.push(entry, `${entry.tool} ${entry.from} → ${entry.to}`);
    return entry;
  }

  private push(entry: UndoEntry, what: string): void {
    this.entries = this.entries.filter((e) => e.id !== entry.id);
    this.entries.push(entry);
    let dropped: UndoEntry | undefined;
    if (this.entries.length > this.cap) dropped = this.entries.shift();
    this.options.log.debug(`Journal: recorded ${what}; ${this.entries.length} entries${dropped ? ', dropped oldest' : ''}`);
    if (dropped) this.events.emit('changed', dropped.id);
    this.events.emit('changed', entry.id);
    try {
      this.options.onRecorded?.(entry);
    } catch (error) {
      this.options.log.error('A journal listener failed', error);
    }
  }

  /**
   * The distinct paths written in the last `sinceMs`, newest first, at most `max`. A move gives its new path, and
   * the older writes of the place it moved away from are left out: nothing is there any more.
   */
  recentPaths(sinceMs: number, max: number = RECENT_WRITES_MAX): string[] {
    const from = this.now() - sinceMs;
    const paths = new Set<string>();
    const gone = new Set<string>();
    for (let i = this.entries.length - 1; i >= 0 && paths.size < max; i--) {
      const entry = this.entries[i];
      if (entry.at < from) continue;
      if (entry.kind === 'move') {
        gone.add(entry.from);
        if (!gone.has(entry.to)) paths.add(entry.to);
      } else if (!gone.has(entry.path)) {
        paths.add(entry.path);
      }
    }
    return [...paths];
  }

  /** The entry of a write's tool call, if the journal still has it. */
  entryFor(id: string): UndoEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  /** Calls `listener` with the id of each entry that was recorded or dropped. */
  subscribe(listener: (id: string) => void): () => void {
    return this.events.subscribe('changed', listener);
  }
}
