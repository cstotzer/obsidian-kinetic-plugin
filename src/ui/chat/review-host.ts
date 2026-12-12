// The chat view's review host (turn-review, design.md Decision 8): the review
// set's methods for the Changed notes block, with the notices, the Decline all
// dialog and the open-at-first-change call. It replaces the undo host.

import type { DeclineOutcome, ReviewRow, ReviewSet } from '../../core/vault-tools/review';
import { declineAllNoticeParts, declineNoticeParts, leaveNoticeParts, saveFailedNoticeParts, type NoticePart } from '../../core/vault-tools/review-notices';
import type { ConfirmOptions } from '../settings/context';

export interface ReviewHost {
  /** The conversation's open reviews, oldest first. */
  list(conversationId: string): ReviewRow[];
  accept(conversationId: string, path: string): void;
  acceptAll(conversationId: string): void;
  /** Declines one note without a dialog (Decision 12) and shows the notice. Never rejects on a vault failure. */
  decline(conversationId: string, path: string): Promise<void>;
  /** Asks, then declines every review and shows one summary notice. */
  declineAll(conversationId: string): Promise<void>;
  /** Opens the note at its first change; a note that is gone shows a notice and is never created. */
  open(conversationId: string, path: string, newTab: boolean): Promise<void>;
  /** The user left or deleted the conversation: accepts its reviews and says how many (Decision 9). */
  leave(conversationId: string, trigger: 'switch' | 'new-conversation' | 'delete'): void;
  /** Calls `listener` with the conversation id of each review that changed; returns the unsubscribe. */
  subscribe(listener: (conversationId: string) => void): () => void;
}

export interface ReviewHostDeps {
  /** Shows a notice, its notes as links (note-link-display, Decision 6). */
  notify(parts: readonly NoticePart[]): void;
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Opens the note at the 0-based line (none: the top); a new tab when asked. */
  openAt(path: string, line: number | null, newTab: boolean): void;
  /** Saves the note's open editors before it is declined; rejects when that fails (the failure is logged by the implementation). */
  save(path: string): Promise<void>;
  /** Whether a note is at the vault path now. */
  exists(path: string): boolean;
  /** The note's label, for "Note not found". */
  label(path: string): string;
}

export function reviewHostFor(reviews: Pick<ReviewSet, 'list' | 'accept' | 'acceptAll' | 'decline' | 'firstChange' | 'subscribe'>, deps: ReviewHostDeps): ReviewHost {
  /** Saves the note's editors; on a failure shows the notice and says so. */
  const saved = async (path: string): Promise<boolean> => {
    try {
      await deps.save(path);
      return true;
    } catch {
      deps.notify(saveFailedNoticeParts(path));
      return false;
    }
  };
  return {
    list: (id) => reviews.list(id),
    accept: (id, path) => { reviews.accept(id, path, 'button'); },
    acceptAll: (id) => { reviews.acceptAll(id, 'all'); },
    async decline(id, path) {
      if (!reviews.list(id).some((r) => r.path === path)) return;
      if (!(await saved(path))) return;
      const running = reviews.decline(id, path, 'button');
      if (!running) return;
      const outcome = await running;
      if (outcome) deps.notify(declineNoticeParts(outcome));
    },
    async declineAll(id) {
      const count = reviews.list(id).length;
      if (count === 0) return;
      const confirmed = await deps.confirm({
        title: 'Decline all agent changes?',
        message: `Reverts the agent's changes in ${count === 1 ? '1 note' : `${count} notes`}. Your own edits stay. Notes the agent created go to the trash.`,
        confirmText: 'Decline all',
      });
      if (!confirmed) return;
      const outcomes: DeclineOutcome[] = [];
      for (const row of reviews.list(id)) {
        // Each note is saved just before its own decline; one that cannot be saved is skipped and counts as not declined.
        if (!(await saved(row.path))) {
          outcomes.push({ type: 'failed', path: row.path });
          continue;
        }
        const outcome = await reviews.decline(id, row.path, 'all');
        if (outcome) outcomes.push(outcome);
      }
      deps.notify(declineAllNoticeParts(outcomes));
    },
    async open(id, path, newTab) {
      // Checked now, not when the row was drawn: a note deleted since decides (Decision 8).
      if (!deps.exists(path)) {
        deps.notify([`Note not found: ${deps.label(path)}`]);
        return;
      }
      const row = reviews.list(id).find((r) => r.path === path);
      const line = row && !row.created ? await reviews.firstChange(id, path) : null;
      deps.openAt(path, line, newTab);
    },
    leave(id, trigger) {
      const accepted = reviews.acceptAll(id, trigger);
      if (accepted.length > 0) deps.notify(leaveNoticeParts(accepted.map((a) => a.path)));
    },
    subscribe: (listener) => reviews.subscribe(listener),
  };
}
