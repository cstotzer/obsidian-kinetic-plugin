// The value the chat's "Instructions:" row shows (instruction-notes, design.md Q4):
// the notes of the open session, or of a preview read, with the markers of the
// changes since the session started. Empty notes are not in the row, unless one
// changed since the session started (a new session would read it).

import type { InstructionChange } from './instruction-changes';
import type { InstructionNoteEntry } from './instruction-notes';

export interface InstructionsViewNote {
  /** The note's vault path. */
  path: string;
  /** Its text length; 0 for a note added since the session started or one that could not be read. */
  size: number;
  status: 'used' | 'left-out' | 'unreadable';
  changed?: InstructionChange;
}

export interface InstructionsView {
  source: 'session' | 'preview';
  notes: InstructionsViewNote[];
}

/**
 * The row's notes: those the session (or the preview) got, marked where they changed, then the notes added since
 * (path order). A removed note stays listed with its marker; a note added and removed again is not listed.
 */
export function instructionsView(
  source: InstructionsView['source'],
  notes: readonly InstructionNoteEntry[],
  changes: ReadonlyMap<string, InstructionChange>,
): InstructionsView {
  const rows: InstructionsViewNote[] = [];
  const listed = new Set<string>();
  for (const note of notes) {
    listed.add(note.path);
    const changed = changes.get(note.path);
    if (note.status === 'empty') {
      if (changed) rows.push({ path: note.path, size: 0, status: 'used', changed });
      continue;
    }
    rows.push({ path: note.path, size: note.size, status: note.status, ...(changed ? { changed } : {}) });
  }
  const added = [...changes].filter(([path]) => !listed.has(path)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [path, changed] of added) rows.push({ path, size: 0, status: 'used', changed });
  return { source, notes: rows };
}
