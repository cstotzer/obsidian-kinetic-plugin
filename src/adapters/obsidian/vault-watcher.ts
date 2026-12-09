// The VaultWatchPort on Obsidian's vault events (instruction-notes, design.md
// Q5). Registered once by main.ts. Markdown files only; each subscriber gets
// the changes its filter accepts, batched after a quiet moment, so a sync or
// a save burst reaches it as one call.

import type { App, EventRef, Plugin, TAbstractFile } from 'obsidian';
import type { VaultChange, VaultWatchPort } from '../../core/ports/vault-watch';

/** How long a burst of vault events waits before a subscriber is told. */
export const VAULT_WATCH_DEBOUNCE_MS = 300;

export interface WatcherTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultTimers: WatcherTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

interface Subscriber {
  filter: (path: string) => boolean;
  listener: (changes: VaultChange[]) => void;
  pending: VaultChange[];
  timer: unknown;
}

/** A Markdown file: a folder has no extension. */
const isNote = (file: TAbstractFile | undefined | null): file is TAbstractFile & { extension: string } =>
  !!file && 'extension' in file && typeof file.extension === 'string' && file.extension.toLowerCase() === 'md';

export class ObsidianVaultWatcher implements VaultWatchPort {
  private readonly subscribers = new Set<Subscriber>();
  private readonly timers: WatcherTimers;
  private readonly debounceMs: number;

  constructor(private readonly app: Pick<App, 'vault'>, options: { timers?: WatcherTimers; debounceMs?: number } = {}) {
    this.timers = options.timers ?? defaultTimers;
    this.debounceMs = options.debounceMs ?? VAULT_WATCH_DEBOUNCE_MS;
  }

  /** Listens to the vault for the plugin's lifetime; the timers end with it. */
  register(plugin: Pick<Plugin, 'registerEvent' | 'register'>): void {
    for (const event of ['create', 'modify', 'delete', 'rename'] as const) {
      const ref: EventRef = this.app.vault.on(event as 'rename', (file: TAbstractFile, oldPath?: string) => this.handle(event, file, oldPath));
      plugin.registerEvent(ref);
    }
    plugin.register(() => this.unload());
  }

  watch(filter: (path: string) => boolean, listener: (changes: VaultChange[]) => void): () => void {
    const subscriber: Subscriber = { filter, listener, pending: [], timer: null };
    this.subscribers.add(subscriber);
    return () => this.drop(subscriber);
  }

  /** Stops every subscriber's pending delivery and forgets them. */
  unload(): void {
    for (const subscriber of [...this.subscribers]) this.drop(subscriber);
  }

  private drop(subscriber: Subscriber): void {
    if (subscriber.timer !== null) this.timers.clearTimeout(subscriber.timer);
    subscriber.timer = null;
    subscriber.pending = [];
    this.subscribers.delete(subscriber);
  }

  private handle(event: VaultChange['event'], file: TAbstractFile, oldPath: string | undefined): void {
    if (!isNote(file)) return;
    const change: VaultChange = event === 'rename' && oldPath !== undefined ? { event, path: file.path, oldPath } : { event, path: file.path };
    for (const subscriber of this.subscribers) {
      if (!this.accepts(subscriber, change)) continue;
      subscriber.pending.push(change);
      if (subscriber.timer !== null) this.timers.clearTimeout(subscriber.timer);
      subscriber.timer = this.timers.setTimeout(() => this.flush(subscriber), this.debounceMs);
    }
  }

  private accepts(subscriber: Subscriber, change: VaultChange): boolean {
    return subscriber.filter(change.path) || (change.oldPath !== undefined && subscriber.filter(change.oldPath));
  }

  private flush(subscriber: Subscriber): void {
    subscriber.timer = null;
    const batch = subscriber.pending;
    subscriber.pending = [];
    if (batch.length === 0 || !this.subscribers.has(subscriber)) return;
    subscriber.listener(batch);
  }
}
