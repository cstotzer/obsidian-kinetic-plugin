// The scope check of every vault tool (vault-tools; design.md of
// vault-read-tools, Decision 4). Pure: the port's normalize and config folder
// come in through the context. First failing rule wins.

import { noteLink } from '../notes/note-identity';

/** Which rule refused a path; `allowed` covers rules 8 and 9. */
export type ScopeRule = 'type' | 'absolute' | 'parent' | 'config' | 'trash' | 'markdown' | 'allowed';

/** Why an "Allowed folders" entry is ignored. */
export type IgnoredReason = 'outside the vault' | 'config folder' | '.trash';

/** "Allowed folders" after normalizing: the usable folders and the ignored entries. */
export interface EffectiveFolders {
  /** Normalized folders; empty with `hadEntries` false means the whole vault. */
  folders: string[];
  ignored: { entry: string; reason: IgnoredReason }[];
  /** The setting holds at least one entry (so an empty `folders` means nothing is in scope). */
  hadEntries: boolean;
}

export interface ScopeContext {
  normalize(path: string): string;
  configDir: string;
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

/** "Allowed folders" as the tools use them: each entry normalized; those failing rules 2, 3, 5 or 6 ignored with a reason. */
export function effectiveFolders(entries: readonly string[], ctx: Pick<ScopeContext, 'normalize' | 'configDir'>): EffectiveFolders {
  const folders: string[] = [];
  const ignored: EffectiveFolders['ignored'] = [];
  let hadEntries = false;
  for (const raw of entries) {
    const entry = raw.trim();
    if (entry === '') continue;
    hadEntries = true;
    const checked = checkLocation(entry, ctx.normalize, ctx.configDir);
    if (!checked.ok) {
      ignored.push({ entry, reason: checked.rule === 'config' ? 'config folder' : checked.rule === 'trash' ? '.trash' : 'outside the vault' });
    } else if (checked.path === '') {
      // The root as an entry ("/" is absolute, but e.g. "." normalizes away): it would mean the whole vault.
      ignored.push({ entry, reason: 'outside the vault' });
    } else if (!folders.includes(checked.path)) {
      folders.push(checked.path);
    }
  }
  return { folders, ignored, hadEntries };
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
  const { folders, hadEntries } = ctx.allowed;
  if (!hadEntries) return { ok: true, path, access: 'full' };
  if (folders.length === 0) {
    return { ok: false, rule: 'allowed', message: 'no folder is available: every entry in "Allowed folders" is invalid' };
  }
  if (folders.some((folder) => isWithin(path, folder))) return { ok: true, path, access: 'full' };
  if (kind === 'folder' && folders.some((folder) => isAncestor(path, folder))) return { ok: true, path, access: 'pass-through' };
  return {
    ok: false,
    rule: 'allowed',
    message: `${kind === 'note' ? noteLink(path) : `\`${path === '' ? '/' : path}\``} is outside the folders the user allows: ${folders.map((f) => `\`${f}\``).join(', ')}`,
  };
}

/** A subfolder shown in a pass-through listing: an allowed folder, or on the way to one. */
export function isOnTheWay(folder: string, allowed: EffectiveFolders): boolean {
  return allowed.folders.some((f) => isWithin(folder, f) || isAncestor(folder, f));
}
