// The plugin's writes to one note, one after another (vault-tools; design.md of
// write-without-card, Decision 3, ADR 0037). Several edits to one note in one
// step must not depend on how Obsidian orders simultaneous `vault.process`
// calls on one file, so every write runs as a step of its note's chain.
// Plain promises, nothing else: core imports nothing outside core.

export class NoteWriteQueue {
  /** The tail of each note's chain; an entry is removed when its chain drains. */
  private readonly tails = new Map<string, Promise<void>>();

  /**
   * Runs `step` after every step queued before it for the same note. The key is
   * the vault-relative path, lowercased, so two spellings of one note on a
   * case-insensitive file system share a chain. A step that fails rejects only
   * its own call; the chain goes on. Writes to different notes do not wait.
   * Given several paths (a move: the note and its new place), the step waits for
   * the chains of all of them and joins all of them in the same synchronous
   * step, so any two calls are in the same order on every key they share and a
   * circle of waiting calls cannot form (vault-move-note, design.md D7).
   */
  run<T>(path: string | readonly string[], step: () => Promise<T>): Promise<T> {
    const keys = [...new Set((typeof path === 'string' ? [path] : path).map((p) => p.toLowerCase()))];
    const before = Promise.all(keys.map((key) => this.tails.get(key) ?? Promise.resolve()));
    const result = before.then(step);
    const tail = result.then(() => undefined, () => undefined);
    for (const key of keys) {
      this.tails.set(key, tail);
      void tail.then(() => {
        if (this.tails.get(key) === tail) this.tails.delete(key);
      });
    }
    return result;
  }

  /** How many notes have writes waiting or running (tests and diagnostics). */
  get size(): number {
    return this.tails.size;
  }
}
