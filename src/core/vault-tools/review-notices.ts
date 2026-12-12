// The notices of reviews, in parts (vault-tools; design.md of turn-review,
// Texts). Core builds them; the UI shows them with each note as a link
// (note-link-display, Decision 6).

import type { DeclineOutcome } from './review';

/** A part of a notice: text, or a note (a vault path) the UI shows as a link. */
export type NoticePart = string | { note: string };

const notes = (n: number): string => (n === 1 ? '1 note' : `${n} notes`);
const changes = (n: number): string => (n === 1 ? '1 change' : `${n} changes`);

/** How many note names a sentence of the reply's notice lists before "and N more". */
const NAMED_NOTES = 3;

/** The notes of a sentence, as links: "A", "A and B", "A, B and C", "A, B, C and 2 more". */
function noteList(paths: readonly string[]): NoticePart[] {
  const named = paths.slice(0, NAMED_NOTES);
  const more = paths.length - named.length;
  const parts: NoticePart[] = [];
  named.forEach((path, i) => {
    if (i > 0) parts.push(more === 0 && i === named.length - 1 ? ' and ' : ', ');
    parts.push({ note: path });
  });
  if (more > 0) parts.push(` and ${more} more`);
  return parts;
}

/** The notice for one decline's outcome. */
export function declineNoticeParts(outcome: DeclineOutcome): NoticePart[] {
  const note: NoticePart = { note: outcome.path };
  switch (outcome.type) {
    case 'declined':
      if (outcome.how === 'trashed') return ['Moved ', note, ' to the trash.'];
      return [
        "Declined the agent's changes in ",
        note,
        [
          outcome.kept > 0 ? `; kept ${changes(outcome.kept)} you had edited` : '',
          outcome.keptLater > 0 ? `; kept ${changes(outcome.keptLater)} a later reply made` : '',
          outcome.overwritten > 0 ? '; overwrote your edits' : '',
          '.',
        ].join(''),
      ];
    case 'failed':
      return ["Could not decline the agent's changes in ", note, '. See the log.'];
    case 'refused':
      return outcome.reason === 'note-edited'
        ? [note, ' was created by the agent and you edited it; not moved to the trash.']
        : [note, ' no longer exists; its review is closed.'];
  }
}

/** The summary notice of Decline all. */
export function declineAllNoticeParts(outcomes: readonly DeclineOutcome[]): NoticePart[] {
  let declined = 0;
  let kept = 0;
  let overwritten = 0;
  let left = 0;
  for (const o of outcomes) {
    if (o.type === 'declined') {
      declined++;
      kept += o.kept;
      if (o.overwritten > 0) overwritten++;
    } else if (o.type === 'failed' || (o.type === 'refused' && o.reason === 'note-edited')) {
      left++;
    }
  }
  const sentences: string[] = [];
  if (declined > 0) sentences.push(`Declined the agent's changes in ${notes(declined)}.`);
  if (kept > 0) sentences.push(`Kept ${changes(kept)} you had edited.`);
  if (overwritten > 0) sentences.push(`Overwrote your edits in ${notes(overwritten)}.`);
  if (left > 0) sentences.push(`${notes(left)} ${left === 1 ? 'was' : 'were'} not declined; see Changed notes.`);
  return [sentences.length > 0 ? sentences.join(' ') : 'No agent changes to decline.'];
}

/** The one notice of a reply's decline: each sentence only when its count is above 0. */
export function declineReplyNoticeParts(outcomes: readonly DeclineOutcome[]): NoticePart[] {
  let declined = 0;
  let keptLater = 0;
  let left = 0;
  const trashed: string[] = [];
  const kept: string[] = [];
  const overwritten: string[] = [];
  for (const o of outcomes) {
    if (o.type === 'declined') {
      declined++;
      keptLater += o.keptLater;
      if (o.how === 'trashed') trashed.push(o.path);
      if (o.kept > 0) kept.push(o.path);
      if (o.overwritten > 0) overwritten.push(o.path);
    } else if (o.type === 'failed' || (o.type === 'refused' && o.reason === 'note-edited')) {
      left++;
    }
  }
  const sentences: NoticePart[][] = [];
  if (declined > 0) sentences.push([`Declined this reply's changes in ${notes(declined)}.`]);
  if (trashed.length > 0) sentences.push(['Moved ', ...noteList(trashed), ' to the trash.']);
  if (kept.length > 0) sentences.push(['Kept your edits in ', ...noteList(kept), '.']);
  if (overwritten.length > 0) sentences.push(['Overwrote your edits in ', ...noteList(overwritten), '.']);
  if (keptLater > 0) sentences.push([`${changes(keptLater)} stayed because a later reply made ${keptLater === 1 ? 'it' : 'them'}.`]);
  if (left > 0) sentences.push([`${notes(left)} ${left === 1 ? 'was' : 'were'} not declined; see Changed notes.`]);
  if (sentences.length === 0) return ['No agent changes to decline.'];
  return sentences.flatMap((sentence, i) => (i === 0 ? sentence : [' ', ...sentence]));
}

/** The notice when leaving a conversation (or deleting it) accepted its reviews. */
export function leaveNoticeParts(paths: readonly string[]): NoticePart[] {
  return paths.length === 1
    ? ["Accepted the agent's changes in ", { note: paths[0] }, '.']
    : [`Accepted the agent's changes in ${notes(paths.length)}.`];
}

/** The notice at the start after reviews were open at the end of the last run. */
export function restartNotice(count: number): string {
  return `Kinetic: the agent's changes in ${notes(count)} from the last session were kept. Reviews end when Obsidian restarts.`;
}

export const NO_ACTIVE_NOTE_NOTICE: NoticePart[] = ["Open a note to decline the agent's changes in it."];

export const noReviewNoticeParts = (path: string): NoticePart[] => [{ note: path }, ' has no agent changes to decline.'];

export const saveFailedNoticeParts = (path: string): NoticePart[] => ['Could not save ', { note: path }, ' before declining. Nothing was declined.'];
