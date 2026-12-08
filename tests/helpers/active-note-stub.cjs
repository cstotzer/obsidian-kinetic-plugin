// A stand-in for the Obsidian active-note adapter (src/adapters/obsidian/active-note.ts)
// in the mocks of tests that load main.ts or chat-view.ts. `activeNoteStub()`
// is also an ActiveNotePort of its own: set `note` (a snapshot or null) and call
// `fire()` to tell the listeners, as Obsidian's events would.

function activeNoteStub(note = null) {
  const listeners = new Set();
  return {
    note,
    /** Set to an Error to make current() throw. */
    error: null,
    register() {},
    current() {
      if (this.error) throw this.error;
      return this.note;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fire() { for (const listener of [...listeners]) listener(); },
    get listeners() { return listeners.size; },
  };
}

/** The mock entry for `loadSource`: './adapters/obsidian/active-note'. */
const activeNoteMocks = {
  './adapters/obsidian/active-note': {
    ObsidianActiveNote: class { constructor() { return activeNoteStub(); } },
    selectionLines: () => ({ fromLine: 1, toLine: 1 }),
  },
};

/** A snapshot of the active Markdown note. */
const noteSnapshot = (over = {}) => ({ path: 'Plan.md', name: 'Plan', text: 'plan text', selection: null, ...over });

module.exports = { activeNoteStub, activeNoteMocks, noteSnapshot };
