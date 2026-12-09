// The scope check of every vault tool (vault-tools; design.md of
// vault-read-tools, Decision 4). Pure: the port's normalize and config folder
// come in through the context. First failing rule wins.

import { noteLink } from '../notes/note-identity';

/** Which rule refused a path; `allowed` covers rules 8 and 9. */
export type ScopeRule = 'type' | 'absolute' | 'parent' | 'config' | 'trash' | 'markdown' | 'kinetic folder' | 'allowed';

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
