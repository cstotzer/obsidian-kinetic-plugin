// What an editor action, inline edit or Insert writes into the editor (agent-note-remote-images, design.md D11):
// the reply goes through the same step as a write of the agent, for the whole note, and the caller makes one `replaceRange`.
// Pure: strings in, a plan out. Never throws.

import { safeInsertion, totalOf } from './remote-content';
import { remoteChangedFirstSentence } from './results';

export const INSERTION_UNSAFE_NOTICE = 'Nothing was inserted: the text holds content that would load from the web and could not be made safe.';
export const INSERTION_NOTHING_NOTICE = 'Nothing changed: the result would only have made the note load content from the web.';

export type InsertionPlan =
  | { type: 'change'; from: number; to: number; text: string; notice: string }
  | { type: 'nothing' }
  | { type: 'unsafe' };

/** The change that puts `insert` over `[from, to)` of `before` (the editor's whole text) without anything new that loads. `notice` is '' when nothing was changed. */
export function planInsertion(before: string, from: number, to: number, insert: string): InsertionPlan {
  try {
    const safe = safeInsertion(before, from, to, insert);
    const total = totalOf(safe.counts);
    if (total > 0 && before.slice(0, safe.from) + safe.text + before.slice(safe.to) === before) return { type: 'nothing' };
    return { type: 'change', from: safe.from, to: safe.to, text: safe.text, notice: total > 0 ? remoteChangedFirstSentence(safe.counts) : '' };
  } catch {
    return { type: 'unsafe' };
  }
}
