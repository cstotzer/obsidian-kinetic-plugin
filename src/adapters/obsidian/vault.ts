// The VaultPort on Obsidian's API (vault-tools; design.md of vault-read-tools,
// Decision 2): app.vault, app.metadataCache, normalizePath,
// prepareSimpleSearch and getAllTags. It sees only what Obsidian indexes, so
// dot folders (and the config folder) are invisible here too. The writes
// (vault-write-tools design.md, Decision 2) go through vault.process,
// vault.create and vault.createFolder; the undo of a created note
// (vault-undo design.md, Decision 3) through fileManager.trashFile.

import { TFile, TFolder, getAllTags, getFrontMatterInfo, normalizePath, parseYaml, prepareFuzzySearch, prepareSimpleSearch, resolveSubpath, type App } from 'obsidian';
import type { PreparedSearch, VaultEntryType, VaultFrontmatter, VaultPort } from '../../core/ports/vault';

const isNote = (file: TFile) => file.extension.toLowerCase() === 'md';

/** Obsidian's error for a path that exists (create, createFolder). */
const isAlreadyExists = (error: unknown) => error instanceof Error && /already exists/i.test(error.message);

export class ObsidianVault implements VaultPort {
  constructor(private readonly app: Pick<App, 'vault' | 'metadataCache' | 'fileManager'>) {}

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
}
