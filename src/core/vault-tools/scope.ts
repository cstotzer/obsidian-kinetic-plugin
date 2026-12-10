// The scope check of every vault tool (vault-tools; design.md of
// vault-read-tools, Decision 4). Pure: the port's normalize and config folder
// come in through the context. First failing rule wins.

import { noteLink } from '../notes/note-identity';

/** Which rule refused a path; `allowed` covers rules 8 and 9; `writable` is the write tools' own rule (writable-folders, ADR 0045). */
export type ScopeRule = 'type' | 'absolute' | 'parent' | 'config' | 'trash' | 'markdown' | 'kinetic folder' | 'allowed' | 'writable';

/** Why an "Allowed folders" entry is ignored. */
export type IgnoredReason = 'outside the vault' | 'config folder' | '.trash';

/** "Allowed folders" after normalizing: the usable folders and the ignored entries. */
export interface EffectiveFolders {
  /**
   * Normalized folders outside the Kinetic folder. They narrow the vault to themselves; empty with
   * `hadOthers` false means the whole vault outside the Kinetic folder.
   */
  folders: string[];
  /**
   * Normalized entries that are the Kinetic folder or inside it (instruction-notes, ADR 0042). They only
   * open that part, in addition: they never narrow the rest of the vault.
   */
  kinetic: string[];
  ignored: { entry: string; reason: IgnoredReason }[];
  /** The setting holds at least one entry (valid or ignored). */
  hadEntries: boolean;
  /** The setting holds an entry that is not in the Kinetic folder, valid or ignored: the rest of the vault is narrowed to `folders`. */
  hadOthers: boolean;
}

/** Why a "Writable folders" entry is ignored: as an allowed entry, or because the read scope does not open it fully. */
export type WritableIgnoredReason = IgnoredReason | 'outside the allowed folders';

/** "Writable folders" after checking against the read scope (writable-folders, ADR 0045). */
export interface WritableFolders {
  /** `null`: no entry, the write scope is the read scope. `[]` with entries: every entry is ignored, nothing is writable. */
  folders: string[] | null;
  ignored: { entry: string; reason: WritableIgnoredReason }[];
  /** The setting holds at least one entry (valid or ignored). */
  hadEntries: boolean;
}

export interface ScopeContext {
  normalize(path: string): string;
  configDir: string;
  /** The Kinetic folder that applies, normalized (hidden from the tools unless an entry opens it). */
  kineticFolder: string;
  allowed: EffectiveFolders;
}

export type ScopeResult =
  /**
   * `pass-through` (folders only): the root or an ancestor of an allowed folder.
   * Its listing shows only the subfolders on the way to an allowed folder.
   */
  | { ok: true; path: string; access: 'full' | 'pass-through' }
  /** `message`: the reason for the model, as a clause (no capital, no full stop); `refusal()` makes it a sentence. */
  | { ok: false; rule: ScopeRule; message: string };

/** Ends a write refused for its folder, so the agent does not put the note elsewhere (writable-folders, design.md D4). */
export const ASK_WHERE = 'Do not create or change another note instead; tell the user and ask where it should go';
/** The same after a create-from-link hint, which does ask for another link: only a folder the user did not name is ruled out. */
export const ASK_WHERE_NAMED = 'If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go';

const TRASH = '.trash';

/** The Kinetic folder rule's refusal, as a clause (design.md Q3). */
const kineticRefusal = (kineticFolder: string): string =>
  `\`${kineticFolder}\` holds the user's agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders"`;
const OUTSIDE = 'only paths inside the vault are allowed, relative to the vault root';

/** Absolute on any OS, checked on the raw text: `/`, `\`, a drive letter, `~`, a URL scheme. */
function isAbsolute(raw: string): boolean {
  return /^[/\\~]/.test(raw) || /^[A-Za-z]:/.test(raw) || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw) || /^file:/i.test(raw);
}

const segments = (path: string): string[] => path.split(/[/\\]/);

/** Normalizes with the port; `/` (Obsidian's root for `''`) becomes `''`. */
function normalized(raw: string, normalize: (path: string) => string): string {
  const path = normalize(raw);
  return path === '/' ? '' : path;
}

/** Rules 2–6 for a raw path: the refusal, or the normalized path. */
export function checkLocation(raw: string, normalize: (path: string) => string, configDir: string):
  | { ok: true; path: string }
  | { ok: false; rule: ScopeRule; message: string } {
  if (isAbsolute(raw)) return { ok: false, rule: 'absolute', message: OUTSIDE };
  if (segments(raw).includes('..')) return { ok: false, rule: 'parent', message: OUTSIDE };
  const path = normalized(raw, normalize);
  if (path !== '' && path.split('/').some((s) => s === '.' || s === '..')) return { ok: false, rule: 'parent', message: OUTSIDE };
  const first = path.split('/')[0];
  if (path !== '' && first === configDir) {
    return { ok: false, rule: 'config', message: `the config folder \`${configDir}\` is not available to vault tools` };
  }
  if (path !== '' && first === TRASH) return { ok: false, rule: 'trash', message: '`.trash` is not available to vault tools' };
  return { ok: true, path };
}

/** `path` is `folder` or below it, segment-wise. */
export function isWithin(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** `path` is the root or an ancestor of `folder` (segment-wise), not `folder` itself. */
function isAncestor(path: string, folder: string): boolean {
  return path === '' ? folder !== '' : folder.startsWith(`${path}/`);
}

/** Every valid entry, for messages that name the folders the user allows. */
export const listedFolders = (allowed: EffectiveFolders): string[] => [...allowed.folders, ...allowed.kinetic];

/** "Allowed folders" as the tools use them: each entry normalized; those failing rules 2, 3, 5 or 6 ignored with a reason; entries in the Kinetic folder kept apart. */
export function effectiveFolders(entries: readonly string[], ctx: Pick<ScopeContext, 'normalize' | 'configDir' | 'kineticFolder'>): EffectiveFolders {
  const folders: string[] = [];
  const kinetic: string[] = [];
  const ignored: EffectiveFolders['ignored'] = [];
  let hadEntries = false;
  let hadOthers = false;
  for (const raw of entries) {
    const entry = raw.trim();
    if (entry === '') continue;
    hadEntries = true;
    const checked = checkLocation(entry, ctx.normalize, ctx.configDir);
    if (!checked.ok) {
      hadOthers = true;
      ignored.push({ entry, reason: checked.rule === 'config' ? 'config folder' : checked.rule === 'trash' ? '.trash' : 'outside the vault' });
    } else if (checked.path === '') {
      // The root as an entry ("/" is absolute, but e.g. "." normalizes away): it would mean the whole vault.
      hadOthers = true;
      ignored.push({ entry, reason: 'outside the vault' });
    } else if (isWithin(checked.path, ctx.kineticFolder)) {
      if (!kinetic.includes(checked.path)) kinetic.push(checked.path);
    } else {
      hadOthers = true;
      if (!folders.includes(checked.path)) folders.push(checked.path);
    }
  }
  return { folders, kinetic, ignored, hadEntries, hadOthers };
}

/**
 * "Writable folders" as the write tools use them (ADR 0045). Each entry goes through the rules of an allowed entry
 * (absolute, `..`, config folder, `.trash`, the root) and must then be a folder the read scope opens fully:
 * an entry wider than the allowed folders, or in a part of the Kinetic folder that "Allowed folders" does not open,
 * is ignored as "outside the allowed folders", never clipped. Kept entries are normalized and listed once.
 */
export function effectiveWritableFolders(entries: readonly string[], scope: ScopeContext): WritableFolders {
  const folders: string[] = [];
  const ignored: WritableFolders['ignored'] = [];
  let hadEntries = false;
  for (const raw of entries) {
    const entry = raw.trim();
    if (entry === '') continue;
    hadEntries = true;
    const located = checkLocation(entry, scope.normalize, scope.configDir);
    if (!located.ok) {
      ignored.push({ entry, reason: located.rule === 'config' ? 'config folder' : located.rule === 'trash' ? '.trash' : 'outside the vault' });
    } else if (located.path === '') {
      ignored.push({ entry, reason: 'outside the vault' });
    } else {
      const inRead = checkPath(located.path, 'folder', scope);
      if (inRead.ok && inRead.access === 'full') {
        if (!folders.includes(located.path)) folders.push(located.path);
      } else {
        ignored.push({ entry, reason: 'outside the allowed folders' });
      }
    }
  }
  return { folders: hadEntries ? folders : null, ignored, hadEntries };
}

/**
 * The write scope for a note path that already passed `checkPath` (the read scope decides first). No entries
 * passes; every entry ignored refuses everything; otherwise the note must lie in a writable folder. The message is
 * a clause (no capital, no full stop), like `checkPath`'s.
 */
export function checkWritable(path: string, writable: WritableFolders): { ok: true } | { ok: false; rule: 'writable'; message: string } {
  const { folders } = writable;
  if (folders === null) return { ok: true };
  if (folders.length === 0) {
    return { ok: false, rule: 'writable', message: `no folder is writable: every entry in "Writable folders" is ignored, so nothing was written. ${ASK_WHERE}` };
  }
  if (folders.some((folder) => isWithin(path, folder))) return { ok: true };
  return {
    ok: false,
    rule: 'writable',
    message: `${noteLink(path)} is outside the folders the user lets agents change, so nothing was written; you can still read it. Writable folders: ${folders.map((f) => `\`${f}\``).join(', ')}. ${ASK_WHERE}`,
  };
}

/**
 * Checks a note or folder path from a tool call. For a folder, `''` (or an
 * absent path, which the caller passes as `''`) is the vault root.
 */
export function checkPath(raw: unknown, kind: 'note' | 'folder', ctx: ScopeContext): ScopeResult {
  if (typeof raw !== 'string' || (kind === 'note' && raw.trim() === '')) {
    const example = kind === 'note' ? noteLink('Folder/Note.md') : '`Folder/Note.md`';
    return { ok: false, rule: 'type', message: `no vault path was given; give one such as ${example}` };
  }
  const located = checkLocation(raw.trim(), ctx.normalize, ctx.configDir);
  if (!located.ok) return located;
  const path = located.path;
  if (kind === 'note' && (path === '' || !/\.md$/i.test(path))) {
    return { ok: false, rule: 'markdown', message: 'vault tools read and write Markdown notes (`.md`) only' };
  }
  const { folders, kinetic, hadOthers } = ctx.allowed;
  const outside = (): ScopeResult => ({
    ok: false,
    rule: 'allowed',
    message: `${kind === 'note' ? noteLink(path) : `\`${path === '' ? '/' : path}\``} is outside the folders the user allows: ${listedFolders(ctx.allowed).map((f) => `\`${f}\``).join(', ')}`,
  });
  const onTheWayToKinetic = kind === 'folder' && kinetic.some((folder) => isAncestor(path, folder));

  // The Kinetic folder is closed unless an entry in it opens that part; entries elsewhere never open it (ADR 0042).
  if (isWithin(path, ctx.kineticFolder)) {
    if (kinetic.length === 0) return { ok: false, rule: 'kinetic folder', message: kineticRefusal(ctx.kineticFolder) };
    if (kinetic.some((folder) => isWithin(path, folder))) return { ok: true, path, access: 'full' };
    if (onTheWayToKinetic) return { ok: true, path, access: 'pass-through' };
    return outside();
  }

  // Outside the Kinetic folder only the other entries decide: none means the whole vault.
  if (!hadOthers) return { ok: true, path, access: 'full' };
  if (folders.length === 0) {
    // Every other entry is ignored: nothing outside the Kinetic folder is in the scope.
    if (onTheWayToKinetic) return { ok: true, path, access: 'pass-through' };
    return {
      ok: false,
      rule: 'allowed',
      message: kinetic.length === 0
        ? 'no folder is available: every entry in "Allowed folders" is invalid'
        : `no folder outside \`${ctx.kineticFolder}\` is available: every other entry in "Allowed folders" is invalid`,
    };
  }
  if (folders.some((folder) => isWithin(path, folder))) return { ok: true, path, access: 'full' };
  if (kind === 'folder' && (folders.some((folder) => isAncestor(path, folder)) || onTheWayToKinetic)) return { ok: true, path, access: 'pass-through' };
  return outside();
}

/** A subfolder shown in a pass-through listing: an allowed folder, or on the way to one. */
export function isOnTheWay(folder: string, allowed: EffectiveFolders): boolean {
  return listedFolders(allowed).some((f) => isWithin(folder, f) || isAncestor(folder, f));
}
