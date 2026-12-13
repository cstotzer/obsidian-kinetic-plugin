// The agent's todo list for one session (chat-transcript design.md Decision 8).
// Reads go through the CopilotSession port (an experimental SDK call), one at
// a time with at most one queued, because the CLI reports several changes
// within a millisecond. The first failure turns the list off for the session:
// it is hidden, logged at warn, and a new session tries again.
//
// The CLI keeps every row, so a finished list is hidden at the next prompt and
// when its session reopens (todo-list-scope design.md D1-D5): a sweep puts the
// ids of an all-done shown list into the hidden set, which later reads filter.

import type { Log } from '../diagnostics/logger';
import type { CopilotSession, TodoItem } from '../ports/copilot-session';

/** Why a sweep runs: a new prompt starts, or the conversation's session was resumed. */
export type SweepReason = 'turn-start' | 'reopen';

export class TodoTracker {
  private inFlight: Promise<void> | null = null;
  private queued = false;
  private disabled = false;
  /** Every row of the last read, the hidden ones included. */
  private items: TodoItem[] = [];
  private hasRead = false;
  /** A sweep that waits for the read in flight, or at reopen for the first one. */
  private pending: SweepReason | null = null;

  constructor(
    private readonly session: Pick<CopilotSession, 'readTodos'>,
    private readonly log: Log,
    /** Called with the new list, or null when the list is unavailable for this session. */
    private readonly onChange: (items: TodoItem[] | null) => void,
    private readonly now: () => number = Date.now,
    /** The ids of the hidden rows; the session manager keeps it beyond this tracker. */
    private readonly hidden: Set<string> = new Set(),
  ) {}

  /** The shown items of the last list read; empty before the first read and once unavailable. */
  get current(): TodoItem[] {
    return this.disabled ? [] : this.items.filter((item) => !this.hidden.has(item.id));
  }

  get available(): boolean {
    return !this.disabled;
  }

  /** The agent changed its list: read it (coalesced). Resolves when the reads it started are done. */
  changed(): Promise<void> {
    if (this.disabled) return Promise.resolve();
    if (this.inFlight) {
      this.queued = true;
      return this.inFlight;
    }
    this.inFlight = this.read().finally(() => {
      this.inFlight = null;
      if (this.queued && !this.disabled) {
        this.queued = false;
        void this.changed();
      }
    });
    return this.inFlight;
  }

  /**
   * Hides the shown list if every item of it is done. It applies to the list as of
   * now: while a read runs it waits for that one (a queued read is only filtered),
   * and at reopen, before the first read, for that read. At turn start with nothing
   * read there is nothing to hide, so the turn's own list is never swept.
   */
  sweep(reason: SweepReason): void {
    if (this.disabled) return;
    if (this.inFlight || (reason === 'reopen' && !this.hasRead)) {
      this.pending ??= reason;
      return;
    }
    if (this.hideFinished(reason)) this.onChange(this.current);
  }

  /** Waits for a running and a queued read (tests, turn end). */
  async settled(): Promise<void> {
    while (this.inFlight) await this.inFlight;
  }

  private async read(): Promise<void> {
    const started = this.now();
    try {
      const items = await this.session.readTodos();
      if (this.disabled) return;
      this.items = items;
      this.hasRead = true;
      // A hidden item the agent takes up again shows again.
      for (const item of items) if (item.status !== 'done') this.hidden.delete(item.id);
      const reason = this.pending;
      this.pending = null;
      if (reason) this.hideFinished(reason);
      const shown = this.current;
      this.log.debug('Todos read', { rows: items.length, shown: shown.length, hidden: items.length - shown.length, ms: this.now() - started });
      this.onChange(shown);
    } catch (error) {
      this.disabled = true;
      this.queued = false;
      this.pending = null;
      this.items = [];
      this.log.warn('Todo list unavailable for this session', error);
      this.onChange(null);
    }
  }

  /** True when there is a shown list, all of it done, and it is hidden now. */
  private hideFinished(reason: SweepReason): boolean {
    const shown = this.current;
    if (shown.length === 0 || shown.some((item) => item.status !== 'done')) return false;
    for (const item of shown) this.hidden.add(item.id);
    this.log.debug('Finished todo list hidden', { rows: shown.length, reason });
    return true;
  }
}
