// The VaultPort on Obsidian's API (vault-tools; design.md of vault-read-tools,
// Decision 2): app.vault, app.metadataCache, normalizePath,
// prepareSimpleSearch and getAllTags. It sees only what Obsidian indexes, so
// dot folders (and the config folder) are invisible here too. The writes
// (vault-write-tools design.md, Decision 2) go through vault.process,
// vault.create and vault.createFolder; the undo of a created note
// (vault-undo design.md, Decision 3) through fileManager.trashFile.

import { TFile, TFolder, getAllTags, getFrontMatterInfo, normalizePath, parseYaml, prepareFuzzySearch, prepareSimpleSearch, resolveSubpath, type App } from 'obsidian';
import type { MoveOutcome, MovedLinks, PreparedSearch, RewrittenNote, VaultEntryType, VaultFrontmatter, VaultPort } from '../../core/ports/vault';
import { linkChanges, linkPathOf, linksOf } from '../../core/vault-tools/link-rewrites';

const isNote = (file: TFile) => file.extension.toLowerCase() === 'md';

/** Obsidian's error for a path that exists (create, createFolder). */
const isAlreadyExists = (error: unknown) => error instanceof Error && /already exists/i.test(error.message);

/** How many notes with broken links are read to tell updated links from kept ones (design.md D6). */
const BROKEN_READ_MAX = 20;

/** A note's links as they opened files, read before the rename (design.md D4). */
interface LinkSnapshot {
  file: TFile;
  /** False when the note could not be read before the rename. */
  readable: boolean;
  text: string;
  /** The file each link opened, in the order of the text; null for a link that opens nothing here. */
  targets: (TFile | null)[];
}

/** One reference to the moved note in another note, from Obsidian's cache. */
interface Reference {
  source: TFile;
  linkpath: string;
  original: string;
}

export class ObsidianVault implements VaultPort {
  /** The end of the last move this port started: its moves run one after another. */
  private moveTail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly app: Pick<App, 'vault' | 'metadataCache' | 'fileManager'>,
    /** How long a rename that resolved before the note moved waits for the vault's event. */
    private readonly earlyReturnWaitMs = 10_000,
  ) {}

  /** Read when used, so the port can exist before the vault is ready. */
  get configDir(): string {
    return this.app.vault.configDir;
  }

  normalize(path: string): string {
    return normalizePath(path);
  }

  stat(path: string): { type: VaultEntryType } | null {
    const entry = path === '' ? this.app.vault.getRoot() : this.app.vault.getAbstractFileByPath(path);
    if (entry instanceof TFolder) return { type: 'folder' };
    if (entry instanceof TFile) return { type: isNote(entry) ? 'note' : 'file' };
    return null;
  }

  async readNote(path: string): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !isNote(file)) throw new Error(`Not a note: ${path}`);
    return this.app.vault.cachedRead(file);
  }

  withoutFrontmatter(text: string): string {
    return text.slice(getFrontMatterInfo(text).contentStart);
  }

  frontmatter(text: string): VaultFrontmatter {
    const info = getFrontMatterInfo(text);
    if (!info.exists) return { found: false };
    try {
      const data: unknown = parseYaml(info.frontmatter);
      // An empty block parses to null: no properties, not an error.
      if (data === null || data === undefined) return { found: true, data: {} };
      if (typeof data === 'object' && !Array.isArray(data)) return { found: true, data: data as Record<string, unknown> };
    } catch {
      // A YAML error: the caller reads the flat lines of `raw`.
    }
    return { found: true, error: true, raw: info.frontmatter };
  }

  listFolder(path: string): { folders: string[]; notes: string[] } | null {
    const folder = path === '' ? this.app.vault.getRoot() : this.app.vault.getAbstractFileByPath(path);
    if (!(folder instanceof TFolder)) return null;
    const folders: string[] = [];
    const notes: string[] = [];
    for (const child of folder.children) {
      if (child instanceof TFolder) folders.push(child.path);
      else if (child instanceof TFile && isNote(child)) notes.push(child.path);
    }
    return { folders, notes };
  }

  notes(): string[] {
    // `getMarkdownFiles()` lists lower-case `.md` only; `isNote` also takes `.MD`.
    return this.app.vault.getFiles().filter(isNote).map((file) => file.path);
  }

  tagsOf(path: string): string[] {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return [];
    const cache = this.app.metadataCache.getFileCache(file);
    return cache ? (getAllTags(cache) ?? []) : [];
  }

  prepareSearch(query: string): PreparedSearch {
    const search = prepareSimpleSearch(query);
    return (text) => {
      const result = search(text);
      return result ? { score: result.score, matches: result.matches.map(([from, to]) => [from, to] as [number, number]) } : null;
    };
  }

  prepareFuzzy(query: string): PreparedSearch {
    const search = prepareFuzzySearch(query);
    return (text) => {
      const result = search(text);
      return result ? { score: result.score, matches: result.matches.map(([from, to]) => [from, to] as [number, number]) } : null;
    };
  }

  resolveLink(linkpath: string): { path: string; matches: string[] } | null {
    const file = this.app.metadataCache.getFirstLinkpathDest(linkpath, '');
    if (!file) return null;
    // Obsidian has no public "all matches" call: the same suffix rule it applies, ignoring case.
    const wanted = linkpath.toLowerCase();
    const withExtension = /\.md$/i.test(linkpath);
    const matches = this.app.vault.getFiles().filter(isNote)
      .filter((note) => {
        const name = (withExtension ? note.path : note.path.replace(/\.md$/i, '')).toLowerCase();
        return name === wanted || name.endsWith(`/${wanted}`);
      })
      .map((note) => note.path);
    return { path: file.path, matches };
  }

  headingSection(path: string, heading: string): { startLine: number; endLine: number | null } | null {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return null;
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache) return null;
    const found = resolveSubpath(cache, `#${heading}`);
    if (!found || found.type !== 'heading') return null;
    // `next` starts on a 0-based line, which is the 1-based line before it.
    return { startLine: found.current.position.start.line + 1, endLine: found.next ? found.next.position.start.line : null };
  }

  headingsOf(path: string): { text: string; level: number }[] {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return [];
    const headings = this.app.metadataCache.getFileCache(file)?.headings;
    return headings ? headings.map((h) => ({ text: h.heading, level: h.level })) : [];
  }

  async readFresh(path: string): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !isNote(file)) throw new Error(`Not a note: ${path}`);
    return this.app.vault.read(file);
  }

  async transform(path: string, fn: (text: string) => string | null): Promise<'written' | 'unchanged' | 'missing'> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !isNote(file)) return 'missing';
    let changed = false;
    // fn runs on the text process hands over, so a key typed meanwhile is not lost (turn-review, Decision 3).
    await this.app.vault.process(file, (data) => {
      const next = fn(data);
      changed = next !== null && next !== data;
      return changed ? (next as string) : data;
    });
    return changed ? 'written' : 'unchanged';
  }

  async createIfAbsent(path: string, text: string): Promise<'created' | 'exists'> {
    if (this.app.vault.getAbstractFileByPath(path) || this.findIgnoringCase(path) !== null) return 'exists';
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/');
      if (this.app.vault.getAbstractFileByPath(folder)) continue;
      try {
        await this.app.vault.createFolder(folder);
      } catch (error) {
        // Created meanwhile (another write, a sync): the folder is there, which is all we need.
        if (!isAlreadyExists(error)) throw error;
      }
    }
    try {
      await this.app.vault.create(path, text);
      return 'created';
    } catch (error) {
      if (isAlreadyExists(error)) return 'exists';
      throw error;
    }
  }

  async trashIfUnchanged(path: string, expected: string): Promise<'trashed' | 'changed' | 'missing'> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !isNote(file)) return 'missing';
    // Two calls: an edit between the read and the trash is possible (one read's window; design.md, Risks).
    if (await this.app.vault.read(file) !== expected) return 'changed';
    await this.app.fileManager.trashFile(file);
    return 'trashed';
  }

  newNoteFolder(): string {
    const folder = this.app.fileManager.getNewFileParent('');
    return folder.isRoot() ? '' : folder.path;
  }

  findIgnoringCase(path: string): string | null {
    if (path === '') return null;
    const lower = path.toLowerCase();
    for (const entry of this.app.vault.getAllLoadedFiles()) {
      if (entry.path.toLowerCase() === lower) return entry.path;
    }
    return null;
  }

  moveNote(from: string, to: string, options: { onMoved: () => void; reviewed: () => readonly string[] }): Promise<MoveOutcome> {
    const run = this.moveTail.then(() => this.moveOne(from, to, options));
    this.moveTail = run.then(() => undefined, () => undefined);
    return run;
  }

  private async moveOne(from: string, to: string, options: { onMoved: () => void; reviewed: () => readonly string[] }): Promise<MoveOutcome> {
    const { vault, fileManager } = this.app;
    const file = vault.getAbstractFileByPath(from);
    if (!(file instanceof TFile) || !isNote(file)) return { type: 'missing' };
    const other = this.findIgnoringCase(to);
    // A case-only rename finds the note itself; anything else at the new place is a conflict.
    if (vault.getAbstractFileByPath(to) || (other !== null && other !== from)) return { type: 'exists' };
    if (to === from) return { type: 'exists' };
    const parts = to.split('/');
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/');
      if (vault.getAbstractFileByPath(folder)) continue;
      try {
        await vault.createFolder(folder);
      } catch (error) {
        if (!isAlreadyExists(error)) throw error;
      }
    }
    const references = this.referencesTo(file);
    const snapshots = await this.snapshot(file, options.reviewed());
    let moved = false;
    let notify!: () => void;
    const arrived = new Promise<void>((resolve) => { notify = resolve; });
    const ref = vault.on('rename', (renamed) => {
      if (renamed !== file || moved) return;
      moved = true;
      try {
        options.onMoved();
      } finally {
        notify();
      }
    });
    let error: unknown;
    let failed = false;
    try {
      try {
        await fileManager.renameFile(file, to);
      } catch (caught) {
        failed = true;
        error = caught;
      }
      if (file.path !== to) {
        if (failed) throw error;
        // renameFile resolved before the note moved (design.md D5): wait for the event, then give up.
        await Promise.race([arrived, new Promise<void>((resolve) => setTimeout(resolve, this.earlyReturnWaitMs))]);
        if (file.path !== to) throw new Error(`Obsidian did not move the note to ${to}`);
        failed = true;
        error = new Error('renameFile resolved before the note moved');
      }
    } finally {
      vault.offref(ref);
    }
    if (!moved) {
      // The event did not arrive but the note is there: the move still counts, once.
      moved = true;
      options.onMoved();
    }
    const { rewritten, unclear } = await this.compare(snapshots);
    let links: MovedLinks;
    try {
      links = failed ? { state: 'unknown' } : await this.linkState(file, references);
    } catch {
      links = { state: 'unknown' };
    }
    return failed ? { type: 'moved', links: { state: 'unknown' }, rewritten, unclear, error } : { type: 'moved', links, rewritten, unclear };
  }

  /** The references to `file` in other notes, from the metadata cache (the links, embeds and frontmatter links that resolve to it). */
  private referencesTo(file: TFile): Reference[] {
    const { vault, metadataCache } = this.app;
    const references: Reference[] = [];
    const resolved = metadataCache.resolvedLinks ?? {};
    for (const source of Object.keys(resolved)) {
      if (source === file.path || !resolved[source]?.[file.path]) continue;
      const sourceFile = vault.getAbstractFileByPath(source);
      if (!(sourceFile instanceof TFile)) continue;
      const cache = metadataCache.getFileCache(sourceFile);
      const cached = [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])];
      let any = false;
      for (const link of cached) {
        const linkpath = link.link.split('#')[0];
        if (metadataCache.getFirstLinkpathDest(linkpath, source) === file) {
          references.push({ source: sourceFile, linkpath, original: link.original });
          any = true;
        }
      }
      // A note the cache lists but whose references it cannot name still counts as linking.
      if (!any) references.push({ source: sourceFile, linkpath: '', original: '' });
    }
    return references;
  }

  /** The links of the moved note and the reviewed notes, and what each opens, read from disk (design.md D4). */
  private async snapshot(moved: TFile, reviewed: readonly string[]): Promise<LinkSnapshot[]> {
    const { vault, metadataCache } = this.app;
    const files = new Set<TFile>([moved]);
    for (const path of reviewed) {
      const file = vault.getAbstractFileByPath(path);
      if (file instanceof TFile && isNote(file)) files.add(file);
    }
    const snapshots: LinkSnapshot[] = [];
    for (const file of files) {
      try {
        const text = await vault.read(file);
        const targets = linksOf(text).map((link) => {
          const linkpath = linkPathOf(link);
          return linkpath === null || linkpath === '' ? null : metadataCache.getFirstLinkpathDest(linkpath, file.path);
        });
        snapshots.push({ file, readable: true, text, targets });
      } catch {
        // Not readable now: it is counted as unclear after the rename.
        snapshots.push({ file, readable: false, text: '', targets: [] });
      }
    }
    return snapshots;
  }

  /** The notes of `snapshots` in which Obsidian changed only links, and how many it could not tell (design.md D4). */
  private async compare(snapshots: readonly LinkSnapshot[]): Promise<{ rewritten: RewrittenNote[]; unclear: number }> {
    const { vault, metadataCache } = this.app;
    const rewritten: RewrittenNote[] = [];
    let unclear = 0;
    for (const snap of snapshots) {
      let text: string;
      try {
        text = await vault.read(snap.file);
      } catch {
        unclear++;
        continue;
      }
      if (!snap.readable) {
        unclear++;
        continue;
      }
      if (text === snap.text) continue;
      const changes = linkChanges(snap.text, text);
      if (changes === null) {
        unclear++;
        continue;
      }
      // Each new link must open what the old one opened.
      const before = linksOf(snap.text);
      const after = linksOf(text);
      const sound = after.every((link, i) => {
        if (link === before[i]) return true;
        const linkpath = linkPathOf(link);
        const opened = linkpath === null || linkpath === '' ? null : metadataCache.getFirstLinkpathDest(linkpath, snap.file.path);
        // Obsidian rewrites only links that opened a file: a changed link that opened none is someone's edit.
        return opened !== null && opened === snap.targets[i];
      });
      if (!sound) {
        unclear++;
        continue;
      }
      if (changes.length > 0) rewritten.push({ path: snap.file.path, changes });
    }
    return { rewritten, unclear };
  }

  /** What became of the links to the moved note (design.md D6). */
  private async linkState(file: TFile, references: readonly Reference[]): Promise<MovedLinks> {
    const { vault, metadataCache } = this.app;
    const sources = [...new Set(references.map((r) => r.source))];
    if (sources.length === 0) return { state: 'none' };
    const broken = new Map<TFile, Reference[]>();
    for (const reference of references) {
      const dest = reference.linkpath === '' ? null : metadataCache.getFirstLinkpathDest(reference.linkpath, reference.source.path);
      if (reference.linkpath !== '' && dest === file) continue;
      broken.set(reference.source, [...(broken.get(reference.source) ?? []), reference]);
    }
    if (broken.size === 0) return { state: 'intact', notes: sources.length };
    // A reference the cache could not name cannot be looked up in its note.
    if ([...broken.values()].some((refs) => refs.some((r) => r.original === ''))) return { state: 'unknown' };
    const notes = broken.size;
    const read = [...broken].slice(0, BROKEN_READ_MAX);
    let updated = 0;
    let kept = 0;
    for (const [source, refs] of read) {
      let text: string;
      try {
        text = await vault.read(source);
      } catch {
        return { state: 'unknown' };
      }
      const still = refs.some((r) => text.includes(r.original));
      if (still) kept++;
      else updated++;
    }
    if (updated > 0 && kept > 0) return { state: 'unknown' };
    return { state: kept > 0 ? 'kept' : 'updated', notes };
  }
}
