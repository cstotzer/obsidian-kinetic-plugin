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

type Declined = Extract<DeclineOutcome, { type: 'declined' }>;

/** A decline that only took a move on: no text change was declined (vault-move-note, design.md D12). */
const movesOnly = (o: Declined): boolean => o.moves !== undefined && o.reverted + o.kept + o.keptLater + o.overwritten === 0;

/** The folder a note is in, for "moved back to Inbox". */
function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? 'the vault root' : path.slice(0, slash);
}

/** The sentences about the moves of one note's decline, after its text sentence (design.md D12). */
function movesSentences(o: Declined, note: NoticePart): NoticePart[][] {
  const moves = o.moves;
  if (!moves) return [];
  const sentences: NoticePart[][] = [];
  if (moves.taken !== undefined) sentences.push([note, ' was not moved back: ', { note: moves.taken }, ' exists.']);
  if (moves.failed) sentences.push([note, ' could not be moved back. See the log.']);
  if (moves.since) sentences.push([note, ' was moved again since, so it stays here.']);
  if (moves.later) sentences.push([note, ' stays here because a later reply moved it.']);
  return sentences;
}

/** The notice for one decline's outcome. */
export function declineNoticeParts(outcome: DeclineOutcome): NoticePart[] {
  const note: NoticePart = { note: outcome.path };
  switch (outcome.type) {
    case 'declined': {
      if (outcome.how === 'trashed') return ['Moved ', note, ' to the trash.'];
      const back = outcome.moves?.back;
      const where = back ? back.to : outcome.path;
      const shown: NoticePart = { note: where };
      const extras = [
        outcome.kept > 0 ? `; kept ${changes(outcome.kept)} you had edited` : '',
        outcome.keptLater > 0 ? `; kept ${changes(outcome.keptLater)} a later reply made` : '',
        outcome.overwritten > 0 ? '; overwrote your edits' : '',
      ].join('');
      const parts: NoticePart[] = [];
      if (movesOnly(outcome)) {
        if (back) parts.push('Moved ', shown, ` back to ${folderOf(back.to)}.`);
      } else if (back) {
        parts.push("Declined the agent's changes in ", shown, `${extras} and moved it back to ${folderOf(back.to)}.`);
      } else {
        parts.push("Declined the agent's changes in ", note, `${extras}.`);
      }
      for (const sentence of movesSentences(outcome, shown)) parts.push(parts.length > 0 ? ' ' : '', ...sentence);
      return parts;
    }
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
  let movedBack = 0;
  let notMoved = 0;
  let stayed = 0;
  for (const o of outcomes) {
    if (o.type === 'declined') {
      if (!movesOnly(o)) declined++;
      kept += o.kept;
      if (o.overwritten > 0) overwritten++;
      if (o.moves?.back) movedBack++;
      if (o.moves?.taken !== undefined || o.moves?.failed) notMoved++;
      if (o.moves?.since || o.moves?.later) stayed++;
    } else if (o.type === 'failed' || (o.type === 'refused' && o.reason === 'note-edited')) {
      left++;
    }
  }
  const sentences: string[] = [];
  if (declined > 0) sentences.push(`Declined the agent's changes in ${notes(declined)}.`);
  if (kept > 0) sentences.push(`Kept ${changes(kept)} you had edited.`);
  if (overwritten > 0) sentences.push(`Overwrote your edits in ${notes(overwritten)}.`);
  if (movedBack > 0) sentences.push(`Moved ${notes(movedBack)} back.`);
  if (notMoved > 0) sentences.push(`${notes(notMoved)} ${notMoved === 1 ? 'was' : 'were'} not moved back; see Changed notes.`);
  if (stayed > 0) sentences.push(`${notes(stayed)} ${stayed === 1 ? 'was' : 'were'} moved again since, so ${stayed === 1 ? 'it stays' : 'they stay'} where ${stayed === 1 ? 'it is' : 'they are'}.`);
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
  const movedBack: string[] = [];
  const notMoved: string[] = [];
  const moveFailed: string[] = [];
  let stayed = 0;
  for (const o of outcomes) {
    if (o.type === 'declined') {
      if (!movesOnly(o)) declined++;
      if (o.moves?.back) movedBack.push(o.moves.back.to);
      if (o.moves?.taken !== undefined) notMoved.push(o.path);
      if (o.moves?.failed) moveFailed.push(o.path);
      if (o.moves?.since || o.moves?.later) stayed++;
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
  if (movedBack.length > 0) sentences.push(['Moved ', ...noteList(movedBack), ' back.']);
  if (notMoved.length > 0) {
    const one = notMoved.length === 1;
    sentences.push([...noteList(notMoved), one ? ' was' : ' were', ' not moved back: ', one ? 'its old place is taken' : 'their old places are taken', '; see Changed notes.']);
  }
  if (moveFailed.length > 0) sentences.push([...noteList(moveFailed), ' could not be moved back. See the log.']);
  if (stayed > 0) sentences.push([`${notes(stayed)} ${stayed === 1 ? 'was' : 'were'} moved again since, so ${stayed === 1 ? 'it stays' : 'they stay'} where ${stayed === 1 ? 'it is' : 'they are'}.`]);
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
