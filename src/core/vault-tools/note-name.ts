// Which names a new note or folder may have (note-name-check, design.md
// Decisions 1, 3 and 5): what Obsidian cannot create on some OS or what breaks
// a link, the same rules everywhere because a vault syncs. Pure: no port.
// A later tool that names a new note (rename, move) uses it too.

import { noteLink } from '../notes/note-identity';

export type NameKind = 'note' | 'folder';

export type NameRule = 'empty' | 'leading dot' | 'trailing space' | 'trailing dot' | 'reserved' | 'too long';

/** The refused characters a name holds, each once in order of first appearance, or the one rule it breaks. */
export type NameProblem = { type: 'characters'; characters: string[] } | { type: 'rule'; rule: NameRule };

/** A name's limit in UTF-8 bytes; a note's counts with its `.md`. */
export const NAME_MAX_BYTES = 255;

const REFUSED = '*"\\/<>:|?#^[]';
const REFUSED_GLOBAL = /[*"\\/<>:|?#^[\]]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

const bytes = (text: string): number => new TextEncoder().encode(text).length;

/** What is wrong with `segment` (a folder name, or a note name without `.md`), or `null`. */
export function checkNoteName(segment: string, kind: NameKind): NameProblem | null {
  const characters = [...new Set([...segment].filter((c) => REFUSED.includes(c)))];
  if (characters.length > 0) return { type: 'characters', characters };
  const rule = brokenRule(segment, kind);
  return rule === null ? null : { type: 'rule', rule };
}

function brokenRule(segment: string, kind: NameKind): NameRule | null {
  if (segment === '') return 'empty';
  if (segment.startsWith('.')) return 'leading dot';
  if (segment.endsWith(' ')) return 'trailing space';
  if (segment.endsWith('.')) return 'trailing dot';
  if (RESERVED.test(segment.split('.')[0])) return 'reserved';
  if (bytes(kind === 'note' ? `${segment}.md` : segment) > NAME_MAX_BYTES) return 'too long';
  return null;
}

/** The name cleaned: refused characters to spaces, spaces collapsed, dots and spaces trimmed; `null` when nothing valid is left. */
export function suggestName(segment: string, kind: NameKind = 'note'): string | null {
  let name = segment.replace(REFUSED_GLOBAL, ' ').replace(/ {2,}/g, ' ');
  // Trimming can uncover more to trim (`. .a`), so until it holds still.
  let before: string;
  do {
    before = name;
    name = name.replace(/^\.+/, '').replace(/[. ]+$/, '').trim();
  } while (name !== before);
  return checkNoteName(name, kind) === null ? name : null;
}

const list = (characters: readonly string[]): string => {
  const shown = characters.map((c) => `\`${c}\``);
  return shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
};

/** The clause that says what is wrong with a segment, for a refusal. */
export function describeProblem(segment: string, kind: NameKind, problem: NameProblem): string {
  const what = `the ${kind} name \`${segment}\``;
  const where = kind === 'note' ? what : `the folder \`${segment}\``;
  if (problem.type === 'characters') return `${where} holds ${list(problem.characters)}, which a ${kind} name cannot contain`;
  switch (problem.rule) {
    case 'empty': return `the ${kind} name is empty; give one`;
    case 'leading dot': return `${where} starts with a dot`;
    case 'trailing space': return `${where} ends with a space`;
    case 'trailing dot': return `${where} ends with a dot`;
    case 'reserved': return `${where} is a name Windows reserves`;
    case 'too long': return `${kind === 'note' ? 'the note name' : 'a folder name'} is longer than ${NAME_MAX_BYTES} bytes; use a shorter name`;
  }
}

interface Checked {
  segment: string;
  kind: NameKind;
  problem: NameProblem | null;
}

/**
 * The names of a new note's path (folders, then the note name without `.md`), an
 * existing folder left alone. `suggestion` is the whole path with every failing
 * name cleaned, or `null` when one of them cannot be.
 */
function checkSegments(segments: readonly string[], folderExists: (path: string) => boolean, keptName?: string): { failed: Checked[]; suggestion: string | null } {
  const last = segments.length - 1;
  const checked: Checked[] = segments.map((segment, i) => {
    const kind: NameKind = i === last ? 'note' : 'folder';
    // A folder that exists, and the name a moved note keeps, are the user's: not checked.
    const exists = i < last ? folderExists(segments.slice(0, i + 1).join('/')) : segment === keptName;
    return { segment, kind, problem: exists ? null : checkNoteName(segment, kind) };
  });
  // The note name first, then the folders from the root down.
  const failed = [checked[last], ...checked.slice(0, last)].filter((c) => c.problem !== null);
  const cleaned = checked.map((c) => (c.problem === null ? c.segment : suggestName(c.segment, c.kind)));
  return { failed, suggestion: cleaned.every((s) => s !== null) ? cleaned.join('/') : null };
}

/** The link a refusal offers for a new note's path, or `null`. */
export function suggestLink(segments: readonly string[], folderExists: (path: string) => boolean, keptName?: string): string | null {
  const { suggestion } = checkSegments(segments, folderExists, keptName);
  return suggestion === null ? null : noteLink(`${suggestion}.md`);
}

/**
 * Why a new note's path is refused for a name, for the model, or `null` when every new name is fine. `keptName`: the
 * note name a moved note keeps, which is not checked (vault-move-note, design.md D12).
 */
export function nameRefusal(segments: readonly string[], folderExists: (path: string) => boolean, keptName?: string): string | null {
  const { failed } = checkSegments(segments, folderExists, keptName);
  const first = failed[0];
  if (!first) return null;
  const message = describeProblem(first.segment, first.kind, first.problem as NameProblem);
  const link = suggestLink(segments, folderExists, keptName);
  return link === null ? message : `${message}. Use ${link} instead`;
}
