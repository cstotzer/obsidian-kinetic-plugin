// What the plugin learns about changes to notes in the vault, in batches
// (instruction-notes, design.md Q5). One watcher serves many subscribers, each
// with its own path filter: the instruction notes subscribe for `AGENTS` and
// the instructions folder; custom agents (A3) subscribe for their own folder
// without changing the watcher. The adapter reads Obsidian's vault events;
// core only gets the batches.

export interface VaultChange {
  event: 'create' | 'modify' | 'delete' | 'rename';
  /** The note's path; after a rename the new one. */
  path: string;
  /** Set for a rename: the path before. */
  oldPath?: string;
}

export interface VaultWatchPort {
  /**
   * Calls `listener` with the changes to Markdown notes whose path `filter` accepts (a rename passes when its
   * old or its new path does), after a short quiet moment; returns the way to stop. The filter is called per
   * change, so it may read live settings.
   */
  watch(filter: (path: string) => boolean, listener: (changes: VaultChange[]) => void): () => void;
}
