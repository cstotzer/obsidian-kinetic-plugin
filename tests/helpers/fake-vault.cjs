// A fake VaultPort (src/core/ports/vault.ts) for core tests of vault-tools.
// Notes, folders and other files live in a map; tags per note; a configurable
// configDir; normalize mirrors Obsidian's normalizePath; prepareSearch is a
// simple word matcher (every word, case-insensitive, like prepareSimpleSearch);
// `failRead` makes readNote and readFresh throw; `reads` counts reads per path.
// Write methods (vault-write-tools): `writes` records them, `failWrite` makes
// them throw, `setText` edits a note as the user would, `textOf` reads it.
// trashIfUnchanged (vault-undo) removes the note and records ['trash', path].

/**
 * A small stand-in for Obsidian's parseYaml: `key: value` lines, quoted strings, `true`/`false`, integers, `[a, b]`, `{a: b}`,
 * and a block list under `key:`. Anything else (an unclosed `[`, a line that is no key) throws, as a YAML error does.
 */
function fakeParseYaml(raw) {
  const data = {};
  let listKey = null;
  const scalar = (value) => {
    const v = value.trim();
    if (v === '') return null;
    if (/^"(.*)"$/.test(v) || /^'(.*)'$/.test(v)) return v.slice(1, -1);
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (/^-?\d+$/.test(v)) return Number(v);
    // A flow map, as `{a: b}`: enough to be an object, which is all the callers look at.
    if (v.startsWith('{') && v.endsWith('}')) return Object.fromEntries(v.slice(1, -1).split(',').map((pair) => pair.split(':').map((x) => x.trim())));
    return v;
  };
  for (const line of raw.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey !== null) {
      if (!Array.isArray(data[listKey])) data[listKey] = [];
      data[listKey].push(scalar(item[1]));
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line);
    if (!pair) throw new Error(`bad YAML line: ${line}`);
    const [, key, value = ''] = pair;
    listKey = key;
    if (value.startsWith('[')) {
      if (!value.endsWith(']')) throw new Error('unclosed flow list');
      const inner = value.slice(1, -1).trim();
      data[key] = inner === '' ? [] : inner.split(',').map((x) => scalar(x));
    } else {
      data[key] = scalar(value);
    }
  }
  return data;
}

const FRONTMATTER = /^---\r?\n((?:[\s\S]*?\r?\n)?)---[ \t]*(?:\r?\n|$)/;

/** Obsidian's normalizePath (obsidian.d.ts / app.js, 1.12). */
function normalizePath(path) {
  let result = path.replace(/([\\/])+/g, '/').replace(/(^\/+|\/+$)/g, '');
  if (result === '') result = '/';
  return result.replace(/\u00A0|\u202F/g, ' ').normalize('NFC');
}

function parentOf(path) {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

/**
 * @param {object} options
 * @param {Record<string, string>} [options.notes] path → text (Markdown notes; `.md`)
 * @param {string[]} [options.files] other files (not Markdown), e.g. `VT/image.png`
 * @param {string[]} [options.folders] extra (empty) folders
 * @param {Record<string, string[]>} [options.tags] path → tags with `#`
 * @param {string} [options.configDir]
 * @param {Record<string, string>} [options.links] linkpath → path: Obsidian's pick, when the default rule is not wanted
 * @param {Record<string, {text: string, level: number, line: number}[]>} [options.headings] path → headings (`line` 1-based), for sections
 * @param {string} [options.newNoteFolder] the folder `newNoteFolder()` answers (`''` the root); change it later with `vault.newFolder`
 */
function fakeVault({ notes = {}, files = [], folders = [], tags = {}, configDir = '.obsidian', links = {}, headings = {}, newNoteFolder = '' } = {}) {
  const entries = new Map(); // path → 'note' | 'folder' | 'file'
  const texts = new Map();
  const addFolder = (path) => {
    for (let p = path; p !== ''; p = parentOf(p)) entries.set(p, 'folder');
  };
  const addFile = (path, type) => {
    entries.set(path, type);
    const parent = parentOf(path);
    if (parent) addFolder(parent);
  };
  for (const [path, text] of Object.entries(notes)) {
    addFile(path, 'note');
    texts.set(path, text);
  }
  for (const path of files) addFile(path, 'file');
  for (const path of folders) addFolder(path);

  const vault = {
    configDir,
    reads: new Map(),
    /** Set to an Error (or true) to make readNote throw. */
    failRead: null,
    normalize: normalizePath,
    stat(path) {
      const type = entries.get(path);
      return type ? { type } : null;
    },
    async readNote(path) {
      vault.reads.set(path, (vault.reads.get(path) ?? 0) + 1);
      if (vault.failRead) throw vault.failRead instanceof Error ? vault.failRead : new Error('read failed');
      if (entries.get(path) !== 'note') throw new Error(`no note ${path}`);
      return texts.get(path);
    },
    withoutFrontmatter(text) {
      return text.replace(/^---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, '');
    },
    frontmatter(text) {
      const block = FRONTMATTER.exec(text);
      if (!block) return { found: false };
      const raw = block[1].replace(/\r?\n$/, '');
      try {
        return { found: true, data: fakeParseYaml(raw) };
      } catch {
        return { found: true, error: true, raw };
      }
    },
    listFolder(path) {
      if (path !== '' && entries.get(path) !== 'folder') return null;
      const folders = [];
      const notesHere = [];
      for (const [p, type] of entries) {
        if (parentOf(p) !== path) continue;
        if (type === 'folder') folders.push(p);
        else if (type === 'note') notesHere.push(p);
      }
      return { folders, notes: notesHere };
    },
    notes() {
      return [...entries].filter(([, type]) => type === 'note').map(([p]) => p);
    },
    tagsOf(path) {
      return tags[path] ?? [];
    },
    prepareSearch(query) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return (text) => {
        const lower = text.toLowerCase();
        const matches = [];
        for (const word of words) {
          const at = lower.indexOf(word);
          if (at === -1) return null;
          matches.push([at, at + word.length]);
        }
        matches.sort((a, b) => a[0] - b[0]);
        return { score: -matches[0][0], matches };
      };
    },
    prepareFuzzy(query) {
      const chars = [...query.toLowerCase().replace(/\s+/g, '')];
      return (text) => {
        const lower = text.toLowerCase();
        let at = -1;
        let first = -1;
        const matches = [];
        for (const c of chars) {
          at = lower.indexOf(c, at + 1);
          if (at === -1) return null;
          if (first === -1) first = at;
          matches.push([at, at + 1]);
        }
        // Higher is better, 0 the best: gaps and a late start cost.
        const span = chars.length === 0 ? 0 : at - first + 1 - chars.length;
        return { score: -(span + first * 0.01), matches };
      };
    },
    // ── Links (note-link-tools) ──
    /** The pick: `links[linkpath]`, else the shortest path whose name fits (a note before another file), ties by path. */
    resolveLink(linkpath) {
      const forced = links[linkpath];
      const fits = (path, type) => {
        const name = type === 'note' && !/\.md$/i.test(linkpath) ? path.replace(/\.md$/i, '') : path;
        const [a, b] = [name.toLowerCase(), linkpath.toLowerCase()];
        return a === b || a.endsWith(`/${b}`);
      };
      const candidates = [...entries].filter(([p, type]) => type !== 'folder' && fits(p, type)).map(([p, type]) => ({ p, type }));
      const matches = candidates.filter((c) => c.type === 'note').map((c) => c.p).sort();
      if (forced !== undefined) return entries.has(forced) ? { path: forced, matches } : null;
      if (candidates.length === 0) return null;
      candidates.sort((x, y) => (x.type === y.type ? 0 : x.type === 'note' ? -1 : 1) || x.p.length - y.p.length || (x.p < y.p ? -1 : 1));
      return { path: candidates[0].p, matches };
    },
    headingSection(path, heading) {
      const list = headings[path] ?? [];
      const at = list.findIndex((h) => h.text.toLowerCase() === heading.toLowerCase());
      if (at === -1) return null;
      const next = list.slice(at + 1).find((h) => h.level <= list[at].level);
      return { startLine: list[at].line, endLine: next ? next.line - 1 : null };
    },
    headingsOf(path) {
      return (headings[path] ?? []).map(({ text, level }) => ({ text, level }));
    },
    /** Where a link without a folder is created (fileManager.getNewFileParent('')); `''` is the root. */
    newFolder: newNoteFolder,
    /** Set to an Error to make newNoteFolder throw. */
    failNewNoteFolder: null,
    newNoteFolder() {
      if (vault.failNewNoteFolder) throw vault.failNewNoteFolder;
      return vault.newFolder;
    },
    freshReads: 0,
    /** ['replace' | 'create' | 'trash', path] per write that changed the vault. */
    writes: [],
    /** Set to an Error to make the write methods throw. */
    failWrite: null,
    async readFresh(path) {
      vault.freshReads++;
      if (vault.failRead) throw vault.failRead instanceof Error ? vault.failRead : new Error('read failed');
      if (entries.get(path) !== 'note') throw new Error(`no note ${path}`);
      return texts.get(path);
    },
    /** Test hook: runs before the transform reads the text (a key typed meanwhile). */
    beforeTransform: null,
    async transform(path, fn) {
      if (vault.failWrite) throw vault.failWrite;
      if (entries.get(path) !== 'note') return 'missing';
      vault.beforeTransform?.(path);
      const text = texts.get(path);
      const next = fn(text);
      if (next === null || next === text) return 'unchanged';
      texts.set(path, next);
      vault.writes.push(['replace', path]);
      return 'written';
    },
    async createIfAbsent(path, text) {
      if (vault.failWrite) throw vault.failWrite;
      if (entries.has(path) || vault.findIgnoringCase(path) !== null) return 'exists';
      addFile(path, 'note');
      texts.set(path, text);
      vault.writes.push(['create', path]);
      return 'created';
    },
    async trashIfUnchanged(path, expected) {
      if (vault.failWrite) throw vault.failWrite;
      if (entries.get(path) !== 'note') return 'missing';
      if (texts.get(path) !== expected) return 'changed';
      entries.delete(path);
      texts.delete(path);
      vault.writes.push(['trash', path]);
      return 'trashed';
    },
    // ── moveNote (vault-move-note): Obsidian's rename, as far as the tools see it ──
    /** What moveNote answers besides `type: 'moved'`: `links`, `rewritten`, `unclear`, `error`. Settable per test. */
    moveResult: { links: { state: 'none' }, rewritten: [], unclear: 0 },
    /** A promise: moveNote waits for it after the note moved and `onMoved` ran (Obsidian's dialog). */
    holdMove: null,
    /** Runs after the note moved and before the hold (a user or a sync typing, Obsidian rewriting links). */
    afterMove: null,
    /** Called with (from, to) when a note moved, as the vault's `rename` event is (before `onMoved`). */
    onRename: null,
    /** ['from', 'to'] per move that happened, and the order they started and ended in. */
    moves: [],
    moveLog: [],
    /** Set to an Error: moveNote rejects before anything moved. */
    failMove: null,
    /** Every `reviewed()` answer moveNote asked for. */
    reviewedAsked: [],
    moveTail: Promise.resolve(),
    moveNote(from, to, options) {
      const run = vault.moveTail.then(() => vault.moveOne(from, to, options));
      vault.moveTail = run.then(() => undefined, () => undefined);
      return run;
    },
    async moveOne(from, to, { onMoved, reviewed }) {
      if (vault.failMove) throw vault.failMove;
      if (entries.get(from) !== 'note') return { type: 'missing' };
      const other = vault.findIgnoringCase(to);
      if (entries.has(to) || (other !== null && other !== from) || to === from) return { type: 'exists' };
      vault.moveLog.push(`start ${from} -> ${to}`);
      vault.reviewedAsked.push([...reviewed()]);
      const parent = parentOf(to);
      if (parent) addFolder(parent);
      const text = texts.get(from);
      entries.delete(from);
      texts.delete(from);
      addFile(to, 'note');
      texts.set(to, text);
      vault.moves.push([from, to]);
      vault.writes.push(['move', from, to]);
      vault.onRename?.(from, to);
      onMoved();
      vault.afterMove?.(from, to);
      if (vault.holdMove) await vault.holdMove;
      vault.moveLog.push(`end ${from} -> ${to}`);
      const result = typeof vault.moveResult === 'function' ? vault.moveResult(from, to) : vault.moveResult;
      return { type: 'moved', rewritten: [], unclear: 0, ...result };
    },
    /** Test helper: remove a note (the user renamed or deleted it). */
    remove(path) {
      entries.delete(path);
      texts.delete(path);
    },
    findIgnoringCase(path) {
      if (path === '') return null;
      const lower = path.toLowerCase();
      for (const p of entries.keys()) if (p.toLowerCase() === lower) return p;
      return null;
    },
    /** Test helper: the note's text now. */
    textOf(path) {
      return texts.get(path);
    },
    /** Test helper: change a note's text (the user typing). */
    setText(path, text) {
      if (entries.get(path) !== 'note') addFile(path, 'note');
      texts.set(path, text);
    },
    /** Total reads (tests: notes outside the scope are never read). */
    get readCount() {
      return [...vault.reads.values()].reduce((a, b) => a + b, 0);
    },
  };
  return vault;
}

module.exports = { fakeVault, fakeParseYaml, normalizePath };
