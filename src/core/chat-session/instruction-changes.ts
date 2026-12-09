// Which instruction notes changed since a session started (instruction-notes,
// design.md Q5). One record per open session: the notes it got and the changes
// the vault watcher reported since. Paths and markers only, never text. The open
// session keeps the instructions it started with; the markers tell the user a
// new conversation would differ. A new session gets a fresh record, a closed
// one's is gone.

import type { Log } from '../diagnostics/logger';
import type { VaultChange, VaultWatchPort } from '../ports/vault-watch';
import { instructionsFolderOf } from '../kinetic-folder/folder';
import { isWithin } from '../vault-tools/scope';
import type { InstructionNoteEntry } from './instruction-notes';

export type InstructionChange = 'changed' | 'added' | 'removed';

/** The root `AGENTS` note in any case, or a Markdown note in `<folder>/instructions/` or below: the notes a session reads. */
export function isInstructionPath(path: string, kineticFolder: string): boolean {
  if (!/\.md$/i.test(path)) return false;
  if (path.toLowerCase() === 'agents.md') return true;
  return isWithin(path, instructionsFolderOf(kineticFolder)) && path !== instructionsFolderOf(kineticFolder);
}

interface Record {
  /** The notes the session found (used, left out or unreadable): a change to one of them is `changed` or `removed`. */
  got: Set<string>;
  changes: Map<string, InstructionChange>;
}

export interface InstructionChangesOptions {
  watch: VaultWatchPort;
  /** The Kinetic folder that applies now, read per change. */
  kineticFolder(): string;
  /** The `chat-session` log. */
  log: Log;
}

export class InstructionChanges {
  private readonly records = new Map<string, Record>();
  private readonly listeners = new Set<(threadId: string) => void>();
  private readonly batchListeners = new Set<() => void>();
  private readonly stopWatching: () => void;

  constructor(private readonly options: InstructionChangesOptions) {
    this.stopWatching = options.watch.watch((path) => isInstructionPath(path, options.kineticFolder()), (changes) => this.apply(changes));
  }

  /** A session of `threadId` started with `notes`: a fresh record, no markers. */
  begin(threadId: string, notes: readonly InstructionNoteEntry[]): void {
    this.records.set(threadId, { got: new Set(notes.filter((n) => n.status !== 'empty').map((n) => n.path)), changes: new Map() });
  }

  /** The session of `threadId` closed: its record is gone. */
  end(threadId: string): void {
    this.records.delete(threadId);
  }

  /** The markers of the open session of `threadId`, by note path; empty without a session. */
  changesOf(threadId: string): ReadonlyMap<string, InstructionChange> {
    return this.records.get(threadId)?.changes ?? new Map();
  }

  /** Calls `listener` with the thread id after a batch changed its markers; returns the way to stop. */
  onChange(listener: (threadId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Calls `listener` after every batch of changes to the watched notes, whether a session's record took it or not (the row's preview reads again); returns the way to stop. */
  onBatch(listener: () => void): () => void {
    this.batchListeners.add(listener);
    return () => this.batchListeners.delete(listener);
  }

  /** Stops watching the vault and forgets every record. */
  dispose(): void {
    this.stopWatching();
    this.records.clear();
    this.listeners.clear();
    this.batchListeners.clear();
  }

  private apply(changes: readonly VaultChange[]): void {
    const touched = new Set<string>();
    for (const change of changes) {
      let appliedAny = false;
      for (const [threadId, record] of this.records) {
        if (this.applyTo(record, change)) {
          appliedAny = true;
          touched.add(threadId);
        }
      }
      if (appliedAny) this.options.log.debug('Instruction note changed since session start', { event: change.event, path: change.path });
    }
    for (const threadId of touched) for (const listener of [...this.listeners]) listener(threadId);
    if (changes.length > 0) for (const listener of [...this.batchListeners]) listener();
  }

  private applyTo(record: Record, change: VaultChange): boolean {
    const folder = this.options.kineticFolder();
    const watched = (path: string) => isInstructionPath(path, folder);
    switch (change.event) {
      case 'modify':
        return watched(change.path) && this.markChanged(record, change.path);
      case 'create':
        return watched(change.path) && this.markPresent(record, change.path);
      case 'delete':
        return watched(change.path) && this.markGone(record, change.path);
      case 'rename': {
        const removed = change.oldPath !== undefined && watched(change.oldPath) && this.markGone(record, change.oldPath);
        const added = watched(change.path) && this.markPresent(record, change.path);
        return removed || added;
      }
    }
  }

  /** A note the session got was edited; one it did not get is no change to what it started with (an added note stays added). */
  private markChanged(record: Record, path: string): boolean {
    if (!record.got.has(path)) return false;
    record.changes.set(path, 'changed');
    return true;
  }

  /** A note appeared: new to the session, or one it got that came back (a save that replaces the file). */
  private markPresent(record: Record, path: string): boolean {
    record.changes.set(path, record.got.has(path) ? 'changed' : 'added');
    return true;
  }

  /** A note went: one the session got is `removed`; one added since is simply dropped. */
  private markGone(record: Record, path: string): boolean {
    if (record.got.has(path)) {
      record.changes.set(path, 'removed');
      return true;
    }
    return record.changes.delete(path);
  }
}
