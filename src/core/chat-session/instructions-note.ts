// The note `AGENTS` at the vault root as every chat's standing instructions
// (vault-instructions-note, design.md Q2 to Q5; ADR 0024: the plugin reads the
// note through the vault port and passes the CLI its text, never a path). Read
// once per session create or resume, never cached.

import type { Log } from '../diagnostics/logger';
import type { VaultPort } from '../ports/vault';
import type { NoticePart } from '../vault-tools/review-notices';

/** The most characters (UTF-16 code units) of the note that reach Copilot (design.md P2). */
export const INSTRUCTIONS_CAP = 8000;

const NOTE_PATH = 'AGENTS.md';

export interface InstructionsNote {
  /** The note's vault path. */
  path: string;
  /** What is passed to Copilot: without frontmatter, trimmed, cut at the cap. */
  text: string;
  /** The length before the cut. */
  length: number;
  cut: boolean;
}

export type InstructionsVault = Pick<VaultPort, 'stat' | 'listFolder' | 'readNote' | 'withoutFrontmatter'>;

/** `AGENTS.md` at the root, else a root note of that name in another case, first in code-point order (Q4). */
function findNote(vault: InstructionsVault): string | null {
  if (vault.stat(NOTE_PATH)?.type === 'note') return NOTE_PATH;
  const wanted = NOTE_PATH.toLowerCase();
  const others = (vault.listFolder('')?.notes ?? []).filter((path) => path.toLowerCase() === wanted);
  return others.sort()[0] ?? null;
}

/**
 * The root note's instructions, or null when there is no note, it is empty or it
 * cannot be read. Never rejects: a chat starts with or without the note.
 */
export async function readInstructionsNote(vault: InstructionsVault, log: Log): Promise<InstructionsNote | null> {
  let path: string | null = null;
  try {
    path = findNote(vault);
    if (path === null) return null;
    const full = vault.withoutFrontmatter(await vault.readNote(path)).trim();
    if (full === '') return null;
    if (full.length <= INSTRUCTIONS_CAP) return { path, text: full, length: full.length, cut: false };
    // Never half of a surrogate pair.
    const last = full.charCodeAt(INSTRUCTIONS_CAP - 1);
    const end = last >= 0xd800 && last <= 0xdbff ? INSTRUCTIONS_CAP - 1 : INSTRUCTIONS_CAP;
    log.warn('Instructions note over the cap', { note: path, length: full.length, cap: INSTRUCTIONS_CAP });
    return { path, text: full.slice(0, end), length: full.length, cut: true };
  } catch (error) {
    log.warn('Instructions note could not be read; the chat starts without it', { note: path ?? NOTE_PATH }, error);
    return null;
  }
}

/** The notice for a cut note, the note as a link part (Q5). */
export function instructionsCutNoticeParts(path: string): NoticePart[] {
  return ['Only the first 8,000 characters of ', { note: path }, ' reach Copilot as instructions; the rest is left out.'];
}
