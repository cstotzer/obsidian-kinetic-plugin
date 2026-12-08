// The active Markdown note and its selection, as the chat sees them
// (vault-context, design.md Decision 2). The Obsidian adapter reads the
// workspace; core only gets snapshots.

/** A selection in the active note's editor; lines are 1-based. */
export interface NoteSelection {
  text: string;
  fromLine: number;
  toLine: number;
}

/** The active Markdown note. Never a canvas, PDF or image. */
export interface ActiveNoteSnapshot {
  path: string;
  /** The file name without its extension. */
  name: string;
  /** The editor's text, so unsaved edits count. */
  text: string;
  /** The editor's live selection; null when no text is selected. */
  selection: NoteSelection | null;
  /** Where the adapter read the note, for the debug log only: no name, path or text. */
  readFrom?: { via: 'active-editor' | 'pane'; mode: string | null; panes: number };
}

export interface ActiveNotePort {
  /** The active Markdown note now, or null when none is open. May throw when it cannot be read. */
  current(): ActiveNoteSnapshot | null;
  /** Calls `listener` (debounced) when the active note, its text or its selection changed; returns the way to stop. */
  onChange(listener: () => void): () => void;
}
