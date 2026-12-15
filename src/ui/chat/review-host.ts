// The chat view's review host (turn-review, design.md Decision 8; change-sets,
// design.md D5): the review set's methods for the Changed notes block, with the
// notices, the dialogs before a decline and the open-at-first-change call. It
// replaces the undo host.

import type { ReviewGroup, ReviewRow, ReviewSet } from '../../core/vault-tools/review';
import {
  declineAllNoticeParts,
  declineNoticeParts,
  declineReplyNoticeParts,
  leaveNoticeParts,
  saveFailedNoticeParts,
  type NoticePart,
} from '../../core/vault-tools/review-notices';
import type { ConfirmOptions } from '../settings/context';
import type { EditsChoice } from './decline-dialog';

export interface ReviewHost {
  /** The conversation's open reviews, oldest first. */
  list(conversationId: string): ReviewRow[];
  /** The conversation's open changes per reply, oldest first. */
  groups(conversationId: string): ReviewGroup[];
  /** Accepts a note's review, or one reply's changes in it. */
  accept(conversationId: string, path: string, turn?: string): void;
  acceptReply(conversationId: string, turn: string): void;
  acceptAll(conversationId: string): void;
  /** Declines one note (with `turn`, one reply's changes in it), asking only about the user's edits, and shows the notice. Never rejects on a vault failure. */
  decline(conversationId: string, path: string, turn?: string): Promise<void>;
  /** Asks, then declines one reply's changes in every note and shows one notice. */
  declineReply(conversationId: string, turn: string): Promise<void>;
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
  /** The dialog for notes the user edited after the agent (change-sets, D5). */
  askAboutEdits(paths: readonly string[]): Promise<EditsChoice>;
  /** Opens the note at the 0-based line (none: the top); a new tab when asked. */
  openAt(path: string, line: number | null, newTab: boolean): void;
  /** Saves the note's open editors before it is declined; rejects when that fails (the failure is logged by the implementation). */
  save(path: string): Promise<void>;
  /** Whether a note is at the vault path now. */
  exists(path: string): boolean;
  /** The note's label, for "Note not found". */
  label(path: string): string;
}

type ReviewCalls = 'list' | 'groups' | 'accept' | 'acceptReply' | 'acceptAll' | 'decline' | 'declineReply' | 'declineAll' | 'editedNotes' | 'firstChange' | 'subscribe';

export function reviewHostFor(reviews: Pick<ReviewSet, ReviewCalls>, deps: ReviewHostDeps): ReviewHost {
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
  /** Saves each note and returns the ones that could not be saved. */
  const saveEach = async (paths: readonly string[]): Promise<Set<string>> => {
    const failed = new Set<string>();
    for (const path of paths) if (!(await saved(path))) failed.add(path);
    return failed;
  };
  return {
    list: (id) => reviews.list(id),
    groups: (id) => reviews.groups(id),
    accept: (id, path, turn) => { reviews.accept(id, path, 'button', turn); },
    acceptReply: (id, turn) => { reviews.acceptReply(id, turn, 'button'); },
    acceptAll: (id) => { reviews.acceptAll(id, 'all'); },
    async decline(id, path, turn) {
      if (!reviews.list(id).some((r) => r.path === path)) return;
      if (!(await saved(path))) return;
      const edited = await reviews.editedNotes(id, { path, turn });
      const choice = edited.length > 0 ? await deps.askAboutEdits(edited) : 'keep';
      if (choice === 'cancel') return;
      const running = reviews.decline(id, path, 'button', { turn, overwrite: choice === 'overwrite' });
      if (!running) return;
      const outcome = await running;
      if (outcome) deps.notify(declineNoticeParts(outcome));
    },
    async declineReply(id, turn) {
      const group = reviews.groups(id).find((g) => g.turn === turn);
      if (!group) return;
      const failed = await saveEach(group.notes.map((n) => n.path));
      if (failed.size === group.notes.length) return;
      const edited = (await reviews.editedNotes(id, { turn })).filter((path) => !failed.has(path));
      let overwrite = false;
      if (edited.length > 0) {
        const choice = await deps.askAboutEdits(edited);
        if (choice === 'cancel') return;
        overwrite = choice === 'overwrite';
      } else {
        const count = group.notes.length;
        const trash = group.notes.some((n) => n.created) ? ' Notes this reply created go to the trash.' : '';
        const back = group.notes.some((n) => n.movedFrom) ? ' Notes this reply moved go back.' : '';
        const confirmed = await deps.confirm({
          title: "Decline this reply's changes?",
          message: `Reverts the agent's changes from this reply in ${count === 1 ? '1 note' : `${count} notes`}. Your own edits stay.${trash}${back}`,
          confirmText: 'Decline reply',
        });
        if (!confirmed) return;
      }
      const outcomes = await reviews.declineReply(id, turn, 'button', { overwrite, prepare: async (path) => !failed.has(path) });
      deps.notify(declineReplyNoticeParts(outcomes));
    },
    async declineAll(id) {
      const rows = reviews.list(id);
      if (rows.length === 0) return;
      const failed = await saveEach(rows.map((r) => r.path));
      const edited = (await reviews.editedNotes(id)).filter((path) => !failed.has(path));
      let overwrite = false;
      if (edited.length > 0) {
        const choice = await deps.askAboutEdits(edited);
        if (choice === 'cancel') return;
        overwrite = choice === 'overwrite';
      } else {
        const back = reviews.groups(id).some((g) => g.notes.some((n) => n.movedFrom)) ? ' Notes the agent moved go back.' : '';
        const confirmed = await deps.confirm({
          title: 'Decline all agent changes?',
          message: `Reverts the agent's changes in ${rows.length === 1 ? '1 note' : `${rows.length} notes`}. Your own edits stay. Notes the agent created go to the trash.${back}`,
          confirmText: 'Decline all',
        });
        if (!confirmed) return;
      }
      // A note that could not be saved is skipped and counts as not declined.
      const outcomes = await reviews.declineAll(id, 'all', { overwrite, prepare: async (path) => !failed.has(path) });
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
