// The vault port (vault-tools, design.md of vault-read-tools, Decision 2).
// What the vault tools need from the vault, without Obsidian types (ADR 0011).
// Implemented on Obsidian's API by src/adapters/obsidian/vault.ts.
// The write methods come from `vault-write-tools` (its design.md, Decision 2);
// `vault-undo` adds the trash method.

/** What a path names: a Markdown note, a folder, or another file (not Markdown). */
export type VaultEntryType = 'note' | 'folder' | 'file';

/** A text search prepared once and run on many texts (Obsidian's prepareSimpleSearch). */
export type PreparedSearch = (text: string) => { score: number; matches: [number, number][] } | null;

/**
 * A note's frontmatter read as YAML (custom-agents, design.md Q5): no block, the properties as an object, or
 * a block Obsidian's YAML parser rejects (or that is not a map) with its raw text for a fallback reader.
 */
export type VaultFrontmatter =
  | { found: false }
  | { found: true; data: Record<string, unknown> }
  | { found: true; error: true; raw: string };

export interface VaultPort {
  /** The vault's config folder (`app.vault.configDir`), e.g. `.obsidian`. */
  readonly configDir: string;
  /** Obsidian's normalizePath: `\` to `/`, repeated and edge slashes removed, NFC; `''` gives `/`. */
  normalize(path: string): string;
  /** What the path names, or null when nothing is there. */
  stat(path: string): { type: VaultEntryType } | null;
  /** The note's text, from Obsidian's cache (cachedRead). Rejects when it cannot be read. */
  readNote(path: string): Promise<string>;
  /** `text` without its frontmatter block, by Obsidian's own rule (getFrontMatterInfo). */
  withoutFrontmatter(text: string): string;
  /** The frontmatter of `text` parsed with Obsidian's YAML (getFrontMatterInfo + parseYaml); never throws. */
  frontmatter(text: string): VaultFrontmatter;
  /** The folder's direct subfolders and Markdown notes, as full vault paths; null when it is not a folder. `''` is the root. */
  listFolder(path: string): { folders: string[]; notes: string[] } | null;
  /** Every Markdown note's path. */
  notes(): string[];
  /** The note's tags, with `#` (frontmatter and inline). */
  tagsOf(path: string): string[];
  /** Obsidian's simple search: every word of the query must appear. */
  prepareSearch(query: string): PreparedSearch;
  /** Obsidian's fuzzy search (prepareFuzzySearch), the matcher of its own link suggester: the query's characters in order; a higher score is a better match, 0 the best. */
  prepareFuzzy(query: string): PreparedSearch;

  // ── Links (note-link-tools, design.md Decision 2). ──

  /** Obsidian's pick for `linkpath` from the vault root (any file type), and every Markdown note the name fits. */
  resolveLink(linkpath: string): { path: string; matches: string[] } | null;
  /** The 1-based first and last line of a heading's section, as Obsidian resolves `#heading`; `endLine` null runs to the note's end. Null when the note has no such heading. */
  headingSection(path: string, heading: string): { startLine: number; endLine: number | null } | null;
  /** The note's headings in order (text and level 1–6), from the metadata cache. */
  headingsOf(path: string): { text: string; level: number }[];

  // ── Writes (vault-write-tools, write-without-card). These are the only methods that change the vault. ──

  /** The note's text read from disk (vault.read, not the cache). Rejects when it is not a note. */
  readFresh(path: string): Promise<string>;
  /**
   * Creates the note with its missing parent folders; `exists` when a note or
   * folder is at the path, in any case, also when one appears meanwhile.
   */
  createIfAbsent(path: string, text: string): Promise<'created' | 'exists'>;
  /**
   * The folder Obsidian creates a note in when a link without a folder is
   * followed from no note (fileManager.getNewFileParent('')): its vault path,
   * '' for the root. Read on each call, so a changed setting applies at once.
   */
  newNoteFolder(): string;
  /** An existing note or folder whose path equals `path` ignoring case; null when there is none. */
  findIgnoringCase(path: string): string | null;

  /**
   * Reads the note and writes `fn`'s answer in one step (vault.process), so a
   * key typed meanwhile is not lost (turn-review, Decision 3): `unchanged`
   * when `fn` gives null or the same text, `missing` when no note is at the
   * path. Rejects on any other error. `fn` may run more than once.
   */
  transform(path: string, fn: (text: string) => string | null): Promise<'written' | 'unchanged' | 'missing'>;

  // ── Trash (vault-undo, design.md Decision 3). ──

  /**
   * Moves the note to the trash (Obsidian's "Deleted files" setting) only if
   * its text read from disk equals `expected`: `changed` when it differs,
   * `missing` when no note is at the path. Rejects on any other error.
   */
  trashIfUnchanged(path: string, expected: string): Promise<'trashed' | 'changed' | 'missing'>;
}
