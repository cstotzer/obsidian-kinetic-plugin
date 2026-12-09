// The user's standing instructions as notes (instruction-notes, design.md Q1,
// Q6 and "The budget and the reader in detail"; ADR 0042, ADR 0024): the root
// `AGENTS` note first, then every Markdown note in `<Kinetic folder>/instructions/`
// and its subfolders, in code-point order of the path. The plugin reads them
// through the vault port and passes the CLI their text, never a path. Read at
// every session create or resume, never cached. All notes share one budget;
// a note that does not fit is left out whole and later notes are still tried.

import type { Log } from '../diagnostics/logger';
import { noteLink } from '../notes/note-identity';
import type { VaultPort } from '../ports/vault';
import { instructionsFolderOf } from '../kinetic-folder/folder';
import type { NoticePart } from '../vault-tools/review-notices';
import { isWithin } from '../vault-tools/scope';

/** The most characters (UTF-16 code units) of instructions that reach Copilot: intro line, headings and texts (design.md P4). */
export const INSTRUCTIONS_BUDGET = 24000;

const ROOT_NOTE = 'AGENTS.md';

export type InstructionStatus = 'used' | 'left-out' | 'unreadable' | 'empty';

export interface InstructionNoteEntry {
  /** The note's vault path. */
  path: string;
  /** The note's text length (without frontmatter, trimmed); 0 when it could not be read. */
  size: number;
  status: InstructionStatus;
}

export interface InstructionNotes {
  /** What is passed to Copilot as `organizationText`; null when no note is used. */
  text: string | null;
  /** Every note found, in order, with its status. */
  notes: InstructionNoteEntry[];
  /** Characters of the budget used, counted as they reach Copilot (0 when no note is used). */
  used: number;
}

export type InstructionsVault = Pick<VaultPort, 'stat' | 'listFolder' | 'readNote' | 'withoutFrontmatter' | 'notes'>;

export interface ReadInstructionOptions {
  /** The `chat-session` log; without one (a preview) nothing is logged. */
  log?: Log;
  /** Whether "Allowed folders" opens part of the Kinetic folder to the vault tools: the intro then drops its last clause. */
  toolsCanRead: boolean;
}

/** `20000` as `20,000`. */
export const formatCount = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** The line before the notes (design.md Q1): the headings are links, the order is the order to follow, the folder is closed to the tools. */
function introLine(kineticFolder: string, toolsCanRead: boolean): string {
  const base = 'The user keeps standing instructions as notes in the vault. Each note below starts with a heading that links to it; follow them in this order.';
  return toolsCanRead ? base : `${base} Notes in \`${kineticFolder}/\` are not available to the vault tools; do not try to read them.`;
}

/** `AGENTS.md` at the root, else a root note of that name in another case, first in code-point order. */
function findRootNote(vault: InstructionsVault): string | null {
  if (vault.stat(ROOT_NOTE)?.type === 'note') return ROOT_NOTE;
  const wanted = ROOT_NOTE.toLowerCase();
  const others = (vault.listFolder('')?.notes ?? []).filter((path) => path.toLowerCase() === wanted);
  return others.sort()[0] ?? null;
}

/** The notes to read, in order: the root note, then the instructions folder's Markdown notes by code-point path order. */
function candidatePaths(vault: InstructionsVault, kineticFolder: string): string[] {
  const paths: string[] = [];
  const root = findRootNote(vault);
  if (root !== null) paths.push(root);
  const folder = instructionsFolderOf(kineticFolder);
  const inside = vault.notes().filter((path) => /\.md$/i.test(path) && isWithin(path, folder) && path !== folder);
  inside.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return [...paths, ...inside];
}

/**
 * The session's instruction notes. Never rejects: a note that cannot be read is
 * marked unreadable and the others are used; a chat starts with whatever it got.
 */
export async function readInstructionNotes(vault: InstructionsVault, kineticFolder: string, options: ReadInstructionOptions): Promise<InstructionNotes> {
  const { log } = options;
  const intro = introLine(kineticFolder, options.toolsCanRead);
  const entries: InstructionNoteEntry[] = [];
  const body: string[] = [];
  let used = intro.length;
  let paths: string[];
  try {
    paths = candidatePaths(vault, kineticFolder);
  } catch (error) {
    log?.warn('Instruction notes could not be listed; the chat starts without them', { folder: kineticFolder }, error);
    return { text: null, notes: [], used: 0 };
  }
  for (const path of paths) {
    let text: string;
    try {
      text = vault.withoutFrontmatter(await vault.readNote(path)).trim();
    } catch (error) {
      log?.warn('Instruction note could not be read; the chat starts without it', { note: path }, error);
      entries.push({ path, size: 0, status: 'unreadable' });
      continue;
    }
    if (text === '') {
      entries.push({ path, size: 0, status: 'empty' });
      continue;
    }
    const heading = `## ${noteLink(path)}`;
    const cost = heading.length + 2 + text.length + 2;
    if (used + cost > INSTRUCTIONS_BUDGET) {
      log?.warn('Instruction note left out over the budget', { note: path, size: text.length, budget: INSTRUCTIONS_BUDGET });
      entries.push({ path, size: text.length, status: 'left-out' });
      continue;
    }
    used += cost;
    body.push(`\n\n${heading}\n\n${text}`);
    entries.push({ path, size: text.length, status: 'used' });
  }
  if (body.length === 0) return { text: null, notes: entries, used: 0 };
  return { text: intro + body.join(''), notes: entries, used };
}

/** The notice for the notes left out of a session, each as a link part with its size and the budget; empty without any. */
export function instructionsLeftOutNoticeParts(notes: readonly InstructionNoteEntry[]): NoticePart[] {
  const left = notes.filter((note) => note.status === 'left-out');
  if (left.length === 0) return [];
  const parts: NoticePart[] = [`Left out of this conversation's instructions, over the budget of ${formatCount(INSTRUCTIONS_BUDGET)} characters: `];
  left.forEach((note, index) => {
    parts.push({ note: note.path }, ` (${formatCount(note.size)} characters)${index === left.length - 1 ? '.' : ', '}`);
  });
  return parts;
}
