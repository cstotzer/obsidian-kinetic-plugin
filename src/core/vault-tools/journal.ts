// The journal of applied agent writes (vault-tools; design.md of vault-undo,
// Decisions 2 and 6, and of turn-review, Decision 2): one entry per applied
// write, in memory for this plugin instance, so a reload or restart empties
// it. It only records now; the review set (review.ts) builds the reviews from
// what it records. Log lines name paths, never note text.

import type { Log } from '../diagnostics/logger';
import { Emitter } from '../events/emitter';
import type { WriteToolName } from './plan';

/** How many applied writes the journal keeps; the oldest is dropped beyond. */
export const UNDO_JOURNAL_CAP = 100;
/** How far back a search by meaning waits for the notes agents wrote (semantic-tools, design.md D3). */
export const RECENT_WRITES_MS = 10 * 60_000;
/** How many of those notes it waits for at most. */
export const RECENT_WRITES_MAX = 50;

export interface UndoEntry {
  /** The write's tool call id. */
  readonly id: string;
  readonly tool: WriteToolName;
  readonly path: string;
  /** null: the agent created the note. */
  readonly before: string | null;
  readonly after: string;
  readonly at: number;
}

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
  record(write: { id: string; tool: WriteToolName; path: string; before: string | null; after: string }): UndoEntry {
    const entry: UndoEntry = { ...write, at: this.now() };
    this.entries = this.entries.filter((e) => e.id !== write.id);
    this.entries.push(entry);
    let dropped: UndoEntry | undefined;
    if (this.entries.length > this.cap) dropped = this.entries.shift();
    this.options.log.debug(`Journal: recorded ${entry.tool} ${entry.path}; ${this.entries.length} entries${dropped ? ', dropped oldest' : ''}`);
    if (dropped) this.events.emit('changed', dropped.id);
    this.events.emit('changed', entry.id);
    try {
      this.options.onRecorded?.(entry);
    } catch (error) {
      this.options.log.error('A journal listener failed', error);
    }
    return entry;
  }

  /** The distinct paths written in the last `sinceMs`, newest first, at most `max` (renames are not followed). */
  recentPaths(sinceMs: number, max: number = RECENT_WRITES_MAX): string[] {
    const from = this.now() - sinceMs;
    const paths = new Set<string>();
    for (let i = this.entries.length - 1; i >= 0 && paths.size < max; i--) {
      if (this.entries[i].at >= from) paths.add(this.entries[i].path);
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
