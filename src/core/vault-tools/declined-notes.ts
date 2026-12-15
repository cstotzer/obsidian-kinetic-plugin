// Telling the agent about a declined note (vault-tools; design.md of
// turn-review, Decision 7, replacing the undo notes). A decline queues one line
// for the review's conversation; the conversation's next message takes the
// lines, which reach the model as that turn's additional context, never as
// part of the user's text. In memory only. A line holds the note's link, never
// note text.

import type { Log } from '../diagnostics/logger';
import { noteLink } from '../notes/note-identity';

const HEAD = '[Kinetic plugin note, not written by the user]';
const TAIL = '[End of plugin note]';

/** What a decline did to one note, for the agent's line. */
export interface DeclinedNote {
  path: string;
  how: 'reverted' | 'trashed';
  /** Changes that stayed because the user had edited them. */
  kept: number;
  /** Whether text changes were declined; false for a decline of only a move. Default true. */
  text?: boolean;
  /** The note was moved back: it was at `from`, it is at `to` now (vault-move-note, design.md D12). */
  moved?: { from: string; to: string };
}

function line(note: DeclinedNote): string {
  const moved = note.moved ? `- The user declined moving ${noteLink(note.moved.to)} to ${noteLink(note.moved.from)}; it is back at ${noteLink(note.moved.to)}.` : null;
  if (note.text === false) return moved ?? '';
  const text = textLine(note);
  return moved ? `${moved}\n${text}` : text;
}

function textLine(note: DeclinedNote): string {
  const link = noteLink(note.moved ? note.moved.to : note.path);
  if (note.how === 'trashed') return `- The user declined the note ${link} you created. It is in the trash and no longer in the vault.`;
  if (note.kept > 0) return `- The user declined your changes to ${link}; ${note.kept} of them stayed because the user had edited them. Read it again before you rely on it.`;
  return `- The user declined your changes to ${link}. The note is back to its text from before your edits. Read it again before you rely on it.`;
}

/** The block for the agent: one line per declined note, in order. */
export function declinedNotesText(notes: readonly DeclinedNote[]): string {
  return [HEAD, ...notes.map(line), TAIL].join('\n');
}

export interface DeclinedNotesOptions {
  /** The `vault-tools` log. */
  log: Log;
  /** Whether the conversation still exists (the chat data's threads). Default: always. */
  conversationExists?: (conversationId: string) => boolean;
}

export class DeclinedNotes {
  /** Conversation id → lines waiting for its next message, in decline order. */
  private readonly queued = new Map<string, string[]>();

  constructor(private readonly options: DeclinedNotesOptions) {}

  /** A decline was applied: queue its line for the conversation, or drop it when there is none. */
  queue(conversationId: string, note: DeclinedNote): void {
    const exists = this.options.conversationExists ?? (() => true);
    if (!exists(conversationId)) {
      this.options.log.debug('Declined notes dropped', { conversation: conversationId, path: note.path });
      return;
    }
    const list = this.queued.get(conversationId) ?? [];
    list.push(line(note));
    this.queued.set(conversationId, list);
    this.options.log.debug('Declined notes queued', { conversation: conversationId, path: note.path });
  }

  /** The block for the conversation's next message, or null; clears it. */
  take(conversationId: string): string | null {
    const list = this.queued.get(conversationId);
    if (!list || list.length === 0) return null;
    this.queued.delete(conversationId);
    this.options.log.debug('Declined notes sent', { conversation: conversationId, count: list.length });
    return [HEAD, ...list, TAIL].join('\n');
  }

  /** A block taken but not delivered goes back to the front of the queue. */
  putBack(conversationId: string, block: string): void {
    const lines = block.split('\n').slice(1, -1);
    if (lines.length === 0) return;
    this.queued.set(conversationId, [...lines, ...(this.queued.get(conversationId) ?? [])]);
  }
}
