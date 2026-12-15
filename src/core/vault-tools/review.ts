// The review set (vault-tools; design.md of turn-review, Decisions 2 to 6, and
// of change-sets, D1 to D3): one open review per note and conversation, built
// from the journal's applied writes and spanning turns. A reply is the set of a
// conversation's parts with one turn. Accept closes a review or one reply's
// parts; Decline takes parts back by three-way merge inside one vault transform,
// keeping the user's edits unless told to overwrite them (a created note goes to
// the trash while the user did not edit it, or on Overwrite).
// In memory only; only the count of open reviews is kept for the next start.
// Log lines name paths, never note text.

import type { Log } from '../diagnostics/logger';
import { Emitter } from '../events/emitter';
import type { ReviewCountStore } from '../ports/review-count';
import type { VaultPort } from '../ports/vault';
import type { TextEntry, UndoEntry } from './journal';
import type { WriteToolName } from './plan';
import { highlightLines, NO_HIGHLIGHTS, type Highlights } from './highlights';
import { changeCount, firstChangeLine, mergeAgentWrite, revertWrite } from './three-way';

/** How many tool call → conversation bindings are kept; the oldest is dropped beyond. */
export const REVIEW_BINDINGS_CAP = 1_000;
/** How many recorded writes wait for their binding; the oldest is dropped beyond. */
export const REVIEW_UNBOUND_CAP = 20;

/** What started an accept or a decline; only logged. */
export type ReviewTrigger = 'button' | 'all' | 'reply' | 'command' | 'switch' | 'new-conversation' | 'delete';

export interface ReviewPart {
  readonly toolCallId: string;
  /** The turn's key: the `user-turn` event id, or `local-<n>` before it. */
  readonly turn: string;
  readonly tool: WriteToolName;
  readonly before: string | null;
  readonly after: string;
  readonly at: number;
  /** How many changes (hunks) the write made. */
  readonly changes: number;
}

export interface Review {
  readonly conversationId: string;
  /** Follows renames. */
  path: string;
  /** The oldest open part's before was null. */
  readonly created: boolean;
  /** The oldest open part's before. */
  readonly baseline: string | null;
  /** Oldest first. */
  readonly parts: ReviewPart[];
}

/** A row of the Changed notes block. */
export interface ReviewRow {
  path: string;
  created: boolean;
  changes: number;
  /** Time of the newest part. */
  at: number;
}

/** A note one reply changed. */
export interface ReviewGroupNote {
  path: string;
  /** This reply created the note. */
  created: boolean;
  /** This reply's changes in the note. */
  changes: number;
}

/** One agent reply's open changes. */
export interface ReviewGroup {
  turn: string;
  /** Time of its oldest open part. */
  at: number;
  notes: ReviewGroupNote[];
}

/** How a decline runs. */
export interface DeclineOptions {
  /** Only this reply's parts. */
  turn?: string;
  /** Take the changes back also over the user's lines. */
  overwrite?: boolean;
}

/** `prepare` runs before each note's decline; false counts the note as failed. */
export interface DeclineManyOptions {
  overwrite?: boolean;
  prepare?: (path: string) => Promise<boolean>;
}

export type DeclineOutcome =
  | { type: 'declined'; path: string; how: 'reverted' | 'trashed'; reverted: number; kept: number; keptLater: number; overwritten: number }
  | { type: 'refused'; path: string; reason: 'note-edited' | 'note-missing' }
  | { type: 'failed'; path: string };

export interface ReviewSetOptions {
  port: VaultPort;
  /** The `vault-tools` log. */
  log: Log;
  now?: () => number;
  /** Called once for each applied decline, for the agent's line (Decision 7). */
  onDeclined?: (conversationId: string, outcome: Extract<DeclineOutcome, { type: 'declined' }>) => void;
  /** Where the count of open reviews is written when it changes (Decision 10). */
  count?: ReviewCountStore;
}

const key = (conversationId: string, path: string): string => `${conversationId}\u0000${path}`;

const noteCount = (n: number): string => (n === 1 ? '1 note' : `${n} notes`);

const sumChanges = (parts: readonly ReviewPart[]): number => parts.reduce((sum, p) => sum + p.changes, 0);

function openReview(conversationId: string, path: string, parts: ReviewPart[]): Review {
  return {
    conversationId,
    path,
    parts,
    get created() {
      return this.parts[0]?.before === null;
    },
    get baseline() {
      return this.parts[0]?.before ?? null;
    },
  };
}

/** A part of a note that existed before it, with a `before`. */
const written = (part: ReviewPart): { before: string; after: string } => ({ before: part.before as string, after: part.after });

/** The agent's text after each of `parts`, from the first one's `before` on; a user edit between parts is not in it. */
/** The note as the agent alone would have left it after `parts`, from `start` on: a gap between parts (the user's edit) drops out (D3). */
function agentText(start: string, parts: readonly ReviewPart[]): string {
  let text = start;
  for (const part of parts) text = part.before === null ? part.after : mergeAgentWrite(text, written(part));
  return text;
}

interface Reverted {
  text: string;
  reverted: number;
  kept: number;
  keptLater: number;
  overwritten: number;
}

/**
 * Takes `declined` (newest first) back from `current`, telling the user's lines from a later write's by the agent's
 * own text: `since` (the parts from the oldest declined one on) up to `upto`, replayed without the parts already
 * taken back. Replaying keeps the user's gap edits out of it, also after a part is taken back (D3).
 */
function revertParts(current: string, declined: readonly ReviewPart[], since: readonly ReviewPart[], upto: number, overwrite: boolean): Reverted {
  const result = { text: current, reverted: 0, kept: 0, keptLater: 0, overwritten: 0 };
  const start = since[0]?.before ?? '';
  const done = new Set<ReviewPart>();
  for (const part of declined) {
    const at = since.indexOf(part);
    if (part.before === null || at < 0 || at > upto) continue;
    const agent = agentText(start, since.slice(0, upto + 1).filter((p) => !done.has(p)));
    const r = revertWrite(result.text, written(part), { agentText: agent, overwrite });
    done.add(part);
    result.text = r.text;
    result.reverted += r.reverted;
    result.kept += r.kept;
    result.keptLater += r.keptLater;
    result.overwritten += r.overwritten;
  }
  return result;
}

/** Every write of a created note starts where the previous one left it: the user did not type between them. */
const unbroken = (parts: readonly ReviewPart[]): boolean => parts.every((part, i) => i === 0 || part.before === parts[i - 1].after);

interface Ran {
  /** Null when nothing was left to decline. */
  outcome: DeclineOutcome | null;
  /** The decline replaced or threw away lines the user had typed. */
  overwrote: boolean;
}

export class ReviewSet {
  /** Open reviews in the order they were opened. */
  private reviews = new Map<string, Review>();
  /** Tool call id → conversation and turn, oldest first. */
  private readonly bindings = new Map<string, { conversationId: string; turn: string }>();
  /** Writes recorded before their binding, by tool call id, oldest first. */
  private readonly unbound = new Map<string, TextEntry>();
  /** Declines in progress by review key and turn: a second call gets the same outcome. */
  private readonly running = new Map<string, { ran: Promise<Ran>; outcome: Promise<DeclineOutcome | null> }>();
  /** The last decline started per note, so two never transform it at once. */
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly events: Emitter<{ changed: string }>;
  private readonly now: () => number;
  private writtenCount = 0;

  constructor(private readonly options: ReviewSetOptions) {
    this.now = options.now ?? (() => Date.now());
    this.events = new Emitter((error) => options.log.error('A review listener failed', error));
  }

  /** The number of open reviews across conversations. */
  get openCount(): number {
    return this.reviews.size;
  }

  /** Calls `listener` with the conversation id of each review that opened, changed or closed. */
  subscribe(listener: (conversationId: string) => void): () => void {
    return this.events.subscribe('changed', listener);
  }

  /** A write's tool call runs in this conversation and turn. */
  bind(toolCallId: string, conversationId: string, turn: string): void {
    this.bindings.delete(toolCallId);
    this.bindings.set(toolCallId, { conversationId, turn });
    if (this.bindings.size > REVIEW_BINDINGS_CAP) {
      const oldest = this.bindings.keys().next().value;
      if (oldest !== undefined) this.bindings.delete(oldest);
    }
    const waiting = this.unbound.get(toolCallId);
    if (waiting) {
      this.unbound.delete(toolCallId);
      this.attach(waiting, conversationId, turn);
    }
  }

  /** An applied write (the journal's `onRecorded`). */
  add(entry: UndoEntry): void {
    // A move is not part of a review yet (vault-move-note 3.1); the review set follows its rename.
    if (entry.kind === 'move') return;
    const binding = this.bindings.get(entry.id);
    if (binding) {
      this.attach(entry, binding.conversationId, binding.turn);
      return;
    }
    this.unbound.set(entry.id, entry);
    if (this.unbound.size > REVIEW_UNBOUND_CAP) {
      const oldest = this.unbound.keys().next().value;
      if (oldest !== undefined) {
        const dropped = this.unbound.get(oldest);
        this.unbound.delete(oldest);
        this.options.log.debug(`Review part dropped, no conversation: ${dropped?.path ?? ''}`);
      }
    }
  }

  /** The paths with an open review in any conversation (the notes whose links a move compares, design.md D4). */
  reviewedPaths(): string[] {
    return [...new Set([...this.reviews.values()].map((r) => r.path))];
  }

  /** The conversation's open reviews, oldest first. */
  list(conversationId: string): ReviewRow[] {
    return this.of(conversationId).map((r) => ({
      path: r.path,
      created: r.created,
      changes: sumChanges(r.parts),
      at: r.parts[r.parts.length - 1].at,
    }));
  }

  /** The conversation's open changes per reply, oldest reply first; a note several replies changed is in each. */
  groups(conversationId: string): ReviewGroup[] {
    const groups = new Map<string, ReviewGroup>();
    const starts = new Map<ReviewGroupNote, number>();
    for (const review of this.of(conversationId)) {
      for (const turn of new Set(review.parts.map((p) => p.turn))) {
        const parts = review.parts.filter((p) => p.turn === turn);
        const note: ReviewGroupNote = { path: review.path, created: parts[0].before === null, changes: sumChanges(parts) };
        starts.set(note, parts[0].at);
        const group = groups.get(turn);
        if (group) {
          group.notes.push(note);
          group.at = Math.min(group.at, parts[0].at);
        } else {
          groups.set(turn, { turn, at: parts[0].at, notes: [note] });
        }
      }
    }
    for (const group of groups.values()) group.notes.sort((x, y) => (starts.get(x) ?? 0) - (starts.get(y) ?? 0));
    return [...groups.values()].sort((x, y) => x.at - y.at);
  }

  /** The open reviews of a note, across conversations (the command's pick). */
  reviewsOf(path: string): { conversationId: string; at: number }[] {
    return [...this.reviews.values()]
      .filter((r) => r.path === path)
      .map((r) => ({ conversationId: r.conversationId, at: r.parts[r.parts.length - 1].at }));
  }

  /**
   * The lines the agent added or changed in `current`, over every conversation's open review of the note, and the
   * lines above which it removed lines (change-highlights, Decision 2). A created note has none. Never throws.
   */
  highlightsOf(path: string, current: string): Highlights {
    const open = [...this.reviews.values()].filter((r) => r.path === path && !r.created);
    if (open.length === 0) return NO_HIGHLIGHTS;
    const started = Date.now();
    try {
      const marked = new Set<number>();
      const removals = new Set<number>();
      for (const review of open) {
        const result = highlightLines(review.parts, current);
        result.lines.forEach((n) => marked.add(n));
        result.removals.forEach((n) => removals.add(n));
      }
      const result = { lines: [...marked].sort((x, y) => x - y), removals: [...removals].sort((x, y) => x - y) };
      this.options.log.debug(`Review highlights computed: ${path} (${result.lines.length} lines, ${result.removals.length} removals, ${Date.now() - started} ms)`);
      return result;
    } catch (error) {
      this.options.log.error(`Editor highlights failed: ${path}`, error);
      return NO_HIGHLIGHTS;
    }
  }

  /** The 0-based line of the review's first change in the note now; null for a created note, a note without a change, or a note that cannot be read. */
  async firstChange(conversationId: string, path: string): Promise<number | null> {
    const review = this.reviews.get(key(conversationId, path));
    if (!review || review.baseline === null) return null;
    try {
      const current = await this.options.port.readFresh(path);
      return firstChangeLine(review.baseline, review.parts[review.parts.length - 1].after, current);
    } catch {
      return null;
    }
  }

  /** Closes the review, or with `turn` only that reply's changes in it, without changing the note; null when there is none. */
  accept(conversationId: string, path: string, trigger: ReviewTrigger, turn?: string): { path: string; changes: number } | null {
    const review = this.reviews.get(key(conversationId, path));
    if (!review) return null;
    const accepted = turn === undefined ? [...review.parts] : review.parts.filter((p) => p.turn === turn);
    if (accepted.length === 0) return null;
    const changes = sumChanges(accepted);
    this.drop(review, accepted);
    this.options.log.info(`Review accepted by ${trigger}: ${path} (${changes} changes)${turn === undefined ? '' : ', turn only'}`);
    return { path, changes };
  }

  /** Accepts every open review of the conversation, oldest first. */
  acceptAll(conversationId: string, trigger: ReviewTrigger): { path: string; changes: number }[] {
    const accepted: { path: string; changes: number }[] = [];
    for (const row of this.list(conversationId)) {
      const result = this.accept(conversationId, row.path, trigger);
      if (result) accepted.push(result);
    }
    return accepted;
  }

  /** Accepts one reply's changes in every note it changed. */
  acceptReply(conversationId: string, turn: string, trigger: ReviewTrigger): { notes: number; changes: number } {
    let notes = 0;
    let changes = 0;
    for (const note of this.groups(conversationId).find((g) => g.turn === turn)?.notes ?? []) {
      const result = this.accept(conversationId, note.path, 'reply', turn);
      if (!result) continue;
      notes++;
      changes += result.changes;
    }
    if (notes > 0) this.options.log.info(`Reply accepted by ${trigger}: ${noteCount(notes)} (${changes} changes)`);
    return { notes, changes };
  }

  /** Declines one review, or with `turn` one reply's changes in it; null when there is none. Never rejects. */
  decline(conversationId: string, path: string, trigger: ReviewTrigger, options: DeclineOptions = {}): Promise<DeclineOutcome | null> | null {
    return this.start(conversationId, path, trigger, options)?.outcome ?? null;
  }

  /** Declines one reply's changes in every note it changed, one after the other. */
  async declineReply(conversationId: string, turn: string, trigger: ReviewTrigger, options: DeclineManyOptions = {}): Promise<DeclineOutcome[]> {
    const paths = (this.groups(conversationId).find((g) => g.turn === turn)?.notes ?? []).map((n) => n.path);
    if (paths.length === 0) return [];
    const outcomes = await this.declineEach(conversationId, paths, 'reply', turn, options);
    const count = (test: (o: DeclineOutcome) => boolean): number => outcomes.filter(test).length;
    this.options.log.info(
      `Reply declined by ${trigger}: ${noteCount(paths.length)} (` +
        `${count((o) => o.type === 'declined' && o.how === 'reverted')} reverted, ` +
        `${count((o) => o.type === 'declined' && o.how === 'trashed')} trashed, ` +
        `${count((o) => o.type === 'declined' && o.kept > 0)} kept your edits, ` +
        `${count((o) => o.type === 'declined' && o.overwritten > 0)} overwritten, ` +
        `${count((o) => o.type !== 'declined')} refused)`
    );
    return outcomes;
  }

  /** Declines every open review of the conversation, oldest first, one after the other. */
  async declineAll(conversationId: string, trigger: ReviewTrigger, options: DeclineManyOptions = {}): Promise<DeclineOutcome[]> {
    return this.declineEach(conversationId, this.list(conversationId).map((r) => r.path), trigger, undefined, options);
  }

  /** The notes a decline of `target` would take back where the user changed them: nothing is written (D3). */
  async editedNotes(conversationId: string, target: { turn?: string; path?: string } = {}): Promise<string[]> {
    const started = this.now();
    const edited: string[] = [];
    let checked = 0;
    for (const review of this.of(conversationId)) {
      if (target.path !== undefined && review.path !== target.path) continue;
      const declined = target.turn === undefined ? [...review.parts] : review.parts.filter((p) => p.turn === target.turn);
      if (declined.length === 0) continue;
      checked++;
      if (await this.editedSince(review, declined)) edited.push(review.path);
    }
    this.options.log.debug(`Edited-note check: ${noteCount(checked)} checked, ${edited.length} edited (${this.now() - started} ms)`);
    return edited;
  }

  /** The vault renamed a note or a folder: reviews at or under `oldPath` move. */
  renamed(oldPath: string, newPath: string): void {
    const moved = [...this.reviews.values()].filter((r) => r.path === oldPath || r.path.startsWith(`${oldPath}/`));
    if (moved.length === 0) return;
    for (const review of moved) {
      this.reviews.delete(key(review.conversationId, review.path));
      const path = newPath + review.path.slice(oldPath.length);
      this.options.log.debug(`Review moved: ${review.path} -> ${path}`);
      review.path = path;
      const clash = this.reviews.get(key(review.conversationId, path));
      if (clash) {
        clash.parts.push(...review.parts);
        clash.parts.sort((a, b) => a.at - b.at);
      } else {
        this.reviews.set(key(review.conversationId, path), review);
      }
    }
    for (const id of new Set(moved.map((r) => r.conversationId))) this.events.emit('changed', id);
  }

  /** The vault deleted a note or a folder: the open reviews at or under it close without a notice. */
  deleted(path: string): void {
    for (const review of [...this.reviews.values()].filter((r) => r.path === path || r.path.startsWith(`${path}/`))) {
      this.close(review);
      this.options.log.info(`Review closed: note deleted: ${review.path}`);
    }
  }

  private attach(entry: TextEntry, conversationId: string, turn: string): void {
    const started = this.now();
    const changes = changeCount(entry.before, entry.after);
    this.options.log.debug(`Review changes computed: ${entry.path} (${changes} changes, ${this.now() - started} ms)`);
    const part: ReviewPart = { toolCallId: entry.id, turn, tool: entry.tool, before: entry.before, after: entry.after, at: entry.at, changes };
    const k = key(conversationId, entry.path);
    const open = this.reviews.get(k);
    if (open) {
      open.parts.push(part);
      this.options.log.debug(`Review part added: ${entry.path} (${open.parts.length} parts)`);
    } else {
      this.reviews.set(k, openReview(conversationId, entry.path, [part]));
      this.options.log.debug(`Review opened: ${entry.path}`);
    }
    this.changed(conversationId);
  }

  private of(conversationId: string): Review[] {
    return [...this.reviews.values()].filter((r) => r.conversationId === conversationId);
  }

  private close(review: Review): void {
    this.reviews.delete(key(review.conversationId, review.path));
    this.changed(review.conversationId);
  }

  /** Removes parts from a review; it closes when none is left. */
  private drop(review: Review, parts: readonly ReviewPart[]): void {
    for (const part of parts) {
      const i = review.parts.indexOf(part);
      if (i >= 0) review.parts.splice(i, 1);
    }
    if (review.parts.length === 0) this.close(review);
    else this.changed(review.conversationId);
  }

  private changed(conversationId: string): void {
    this.writeCount();
    this.events.emit('changed', conversationId);
  }

  private writeCount(): void {
    const store = this.options.count;
    if (!store || this.writtenCount === this.reviews.size) return;
    this.writtenCount = this.reviews.size;
    try {
      store.write(this.writtenCount);
    } catch (error) {
      this.options.log.warn('The count of open reviews could not be stored', error);
    }
  }

  private async declineEach(conversationId: string, paths: readonly string[], trigger: ReviewTrigger, turn: string | undefined, options: DeclineManyOptions): Promise<DeclineOutcome[]> {
    const outcomes: DeclineOutcome[] = [];
    let overwritten = 0;
    for (const path of paths) {
      if (options.prepare && !(await options.prepare(path))) {
        outcomes.push({ type: 'failed', path });
        continue;
      }
      const running = this.start(conversationId, path, trigger, { turn, overwrite: options.overwrite }, false);
      if (!running) continue;
      const { outcome, overwrote } = await running.ran;
      if (outcome) outcomes.push(outcome);
      if (overwrote) overwritten++;
    }
    this.logOverwritten(overwritten);
    return outcomes;
  }

  private logOverwritten(notes: number): void {
    if (notes > 0) this.options.log.info(`Decline overwrites user edits: ${noteCount(notes)}`);
  }

  /** Starts a decline after the note's earlier ones; the same decline already running is shared. */
  private start(conversationId: string, path: string, trigger: ReviewTrigger, options: DeclineOptions, log = true): { ran: Promise<Ran>; outcome: Promise<DeclineOutcome | null> } | null {
    const noteKey = key(conversationId, path);
    const declineKey = `${noteKey}\u0000${options.turn ?? ''}`;
    const same = this.running.get(declineKey);
    if (same) return same;
    const review = this.reviews.get(noteKey);
    if (!review || (options.turn !== undefined && !review.parts.some((p) => p.turn === options.turn))) return null;
    const run = () => this.run(review, trigger, options);
    const before = this.tails.get(noteKey);
    const ran = before ? before.then(run, run) : run();
    this.tails.set(noteKey, ran);
    const outcome = ran.then((r) => {
      if (log && r.overwrote) this.logOverwritten(1);
      return r.outcome;
    });
    const started = { ran, outcome };
    this.running.set(declineKey, started);
    void ran.finally(() => {
      this.running.delete(declineKey);
      if (this.tails.get(noteKey) === ran) this.tails.delete(noteKey);
    });
    return started;
  }

  private async run(review: Review, trigger: ReviewTrigger, { turn, overwrite = false }: DeclineOptions): Promise<Ran> {
    const log = this.options.log;
    const path = review.path;
    // An earlier decline of the note may have closed it, or taken these parts.
    if (this.reviews.get(key(review.conversationId, path)) !== review) return { outcome: null, overwrote: false };
    const declined = turn === undefined ? [...review.parts] : review.parts.filter((p) => p.turn === turn);
    if (declined.length === 0) return { outcome: null, overwrote: false };
    const creating = declined.some((p) => p.before === null);
    let ran: Ran;
    try {
      ran = creating ? await this.declineCreated(review, overwrite) : await this.declineEdited(review, declined, overwrite);
    } catch (error) {
      log.error(`Decline of ${path} by ${trigger} failed`, error);
      return { outcome: { type: 'failed', path }, overwrote: false };
    }
    const outcome = ran.outcome as DeclineOutcome;
    switch (outcome.type) {
      case 'declined':
        // A created note is gone, with every reply's changes to it.
        if (outcome.how === 'trashed') this.close(review);
        log.info(`Review declined by ${trigger}: ${path} (${outcome.how === 'trashed' ? 'moved to trash' : `${outcome.reverted + outcome.overwritten} changes reverted`})${turn === undefined ? '' : ', turn only'}`);
        if (outcome.kept > 0) log.info(`Decline kept user-edited changes: ${path} (${outcome.kept})`);
        try {
          this.options.onDeclined?.(review.conversationId, outcome);
        } catch (error) {
          log.error('A review listener failed', error);
        }
        break;
      case 'refused':
        log.warn(`Decline refused by ${trigger} (${outcome.reason === 'note-edited' ? 'note edited' : 'note missing'}): ${path}`);
        if (outcome.reason === 'note-missing') this.close(review);
        break;
      case 'failed':
        break;
    }
    return ran;
  }

  /** Whether the user changed what a decline of `declined` would take back (D3). */
  private async editedSince(review: Review, declined: readonly ReviewPart[]): Promise<boolean> {
    const { port } = this.options;
    if (port.stat(review.path) === null) return false;
    const current = await port.readFresh(review.path);
    if (declined.some((p) => p.before === null)) {
      return !unbroken(review.parts) || current !== review.parts[review.parts.length - 1].after;
    }
    const since = review.parts.slice(review.parts.indexOf(declined[0]));
    return revertParts(current, [...declined].reverse(), since, since.length - 1, false).kept > 0;
  }

  private async declineEdited(review: Review, declined: readonly ReviewPart[], overwrite: boolean): Promise<Ran> {
    const newestFirst = [...declined].reverse();
    // The parts from the oldest declined one on, as they are when the decline starts.
    const since = review.parts.slice(review.parts.indexOf(declined[0]));
    let result: Reverted = { text: '', reverted: 0, kept: 0, keptLater: 0, overwritten: 0 };
    const transformed = await this.options.port.transform(review.path, (text) => {
      result = revertParts(text, newestFirst, since, since.length - 1, overwrite);
      return result.text === text ? null : result.text;
    });
    if (transformed === 'missing') return { outcome: { type: 'refused', path: review.path, reason: 'note-missing' }, overwrote: false };
    this.rebase(review, since, newestFirst, overwrite);
    this.drop(review, declined);
    const { reverted, kept, keptLater, overwritten } = result;
    return {
      outcome: { type: 'declined', path: review.path, how: 'reverted', reverted, kept, keptLater, overwritten },
      overwrote: overwritten > 0,
    };
  }

  /**
   * Takes the declined changes out of the later parts' stored texts, so that
   * declining them does not bring the declined text back (D2). A part left
   * without a change is dropped.
   */
  private rebase(review: Review, since: readonly ReviewPart[], declined: readonly ReviewPart[], overwrite: boolean): void {
    since.forEach((part, i) => {
      if (declined.includes(part) || part.before === null) return;
      const at = review.parts.indexOf(part);
      if (at < 0) return;
      const before = revertParts(part.before, declined, since, i - 1, overwrite).text;
      const after = revertParts(part.after, declined, since, i, overwrite).text;
      if (before === after) review.parts.splice(at, 1);
      else review.parts[at] = { ...part, before, after, changes: changeCount(before, after) };
    });
  }

  private async declineCreated(review: Review, overwrite: boolean): Promise<Ran> {
    const { parts, path } = review;
    const { port } = this.options;
    const refused = (reason: 'note-edited' | 'note-missing'): Ran => ({ outcome: { type: 'refused', path, reason }, overwrote: false });
    let expected = parts[parts.length - 1].after;
    let edited = !unbroken(parts);
    if (overwrite) {
      if (port.stat(path) === null) return refused('note-missing');
      const current = await port.readFresh(path);
      edited = edited || current !== expected;
      expected = current;
    } else if (edited) {
      return refused('note-edited');
    }
    const result = await port.trashIfUnchanged(path, expected);
    if (result === 'changed') return refused('note-edited');
    if (result === 'missing') return refused('note-missing');
    return { outcome: { type: 'declined', path, how: 'trashed', reverted: 0, kept: 0, keptLater: 0, overwritten: 0 }, overwrote: edited };
  }
}
