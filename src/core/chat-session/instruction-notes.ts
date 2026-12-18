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
import { ALL_AGENTS, CHAT, appliesTo, namesAnyAgent, noteAgentsOf, unknownAgentNames, type NoteAgents } from './instruction-agents';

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
  /** The kept notes that name the note agent, formatted for its prompt; absent when none (design.md D8). */
  agentText?: string;
  /** The paths of the notes in `agentText`; absent when none. */
  agentPaths?: string[];
  /** The paths of notes left out because they are for other agents; absent when none. */
  otherAgents?: string[];
}

export type InstructionsVault = Pick<VaultPort, 'stat' | 'listFolder' | 'readNote' | 'withoutFrontmatter' | 'frontmatter' | 'notes'>;

export interface ReadInstructionOptions {
  /** The `chat-session` log; without one (a preview) nothing is logged. */
  log?: Log;
  /** Whether "Allowed folders" opens part of the Kinetic folder to the vault tools: the intro then drops its last clause. */
  toolsCanRead: boolean;
  /** `chat` (the default) or a valid agent's name. */
  agent?: string;
  validAgents?: readonly string[];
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

/** A note found in the instructions folder (or the root `AGENTS`), read once; sets are filtered from these. */
export interface InstructionCandidate {
  path: string;
  /** The root `AGENTS` note: vault-wide, whatever its property says. */
  root: boolean;
  status: 'text' | 'empty' | 'unreadable';
  /** The note's text without frontmatter, trimmed; empty unless `status` is `text`. */
  text: string;
  /** Which agents it is for; `all` for an unreadable note (it stays in every set) and for `AGENTS`. */
  agents: NoteAgents;
  /** `AGENTS` had a `kinetic-agents` property (ignored). */
  rootProperty: boolean;
}

/**
 * Reads every instruction note once, in order (design.md D3). Never rejects: a note that cannot be read is
 * `unreadable`; a failing listing gives no candidates.
 */
export async function readInstructionCandidates(vault: InstructionsVault, kineticFolder: string, options: { log?: Log } = {}): Promise<InstructionCandidate[]> {
  const { log } = options;
  let paths: string[];
  try {
    paths = candidatePaths(vault, kineticFolder);
  } catch (error) {
    log?.warn('Instruction notes could not be listed; the chat starts without them', { folder: kineticFolder }, error);
    return [];
  }
  const root = findRootNote(vault);
  const candidates: InstructionCandidate[] = [];
  for (const path of paths) {
    const isRoot = path === root;
    let raw: string;
    try {
      raw = await vault.readNote(path);
    } catch (error) {
      log?.warn('Instruction note could not be read; the chat starts without it', { note: path }, error);
      candidates.push({ path, root: isRoot, status: 'unreadable', text: '', agents: ALL_AGENTS, rootProperty: false });
      continue;
    }
    const text = vault.withoutFrontmatter(raw).trim();
    const read = noteAgentsOf(vault.frontmatter(raw));
    candidates.push({ path, root: isRoot, status: text === '' ? 'empty' : 'text', text, agents: isRoot ? ALL_AGENTS : read, rootProperty: isRoot && read.kind !== 'all' });
  }
  return candidates;
}

export interface InstructionSetOptions {
  /** `chat` or a valid agent's name. */
  agent: string;
  /** The valid note agents' names (for the notes "for other agents"). */
  validAgents: readonly string[];
  kineticFolder: string;
  toolsCanRead: boolean;
  /** Logs the left-out warning; without one nothing is logged. */
  log?: Log;
}

/**
 * The notes of one session's agent, filling the budget as ever on the whole set (design.md D3, D8): `AGENTS`, the
 * notes without the property and the notes that name the agent. For a note agent the notes that name it go to
 * `agentText` (its prompt), the others to `text`; for Chat everything goes to `text`.
 */
export function instructionSet(candidates: readonly InstructionCandidate[], options: InstructionSetOptions): InstructionNotes {
  const { agent, log } = options;
  const intro = introLine(options.kineticFolder, options.toolsCanRead);
  const entries: InstructionNoteEntry[] = [];
  const text: string[] = [];
  const own: string[] = [];
  const ownPaths: string[] = [];
  const otherAgents: string[] = [];
  let used = 0;
  const running = () => (text.length > 0 ? intro.length : 0) + (own.length > 0 ? intro.length : 0) + used;
  for (const note of candidates) {
    if (!appliesTo(note.agents, agent)) {
      if (namesAnyAgent(note.agents, options.validAgents)) otherAgents.push(note.path);
      continue;
    }
    if (note.status === 'unreadable') {
      entries.push({ path: note.path, size: 0, status: 'unreadable' });
      continue;
    }
    if (note.status === 'empty') {
      entries.push({ path: note.path, size: 0, status: 'empty' });
      continue;
    }
    const heading = `## ${noteLink(note.path)}`;
    const cost = heading.length + 2 + note.text.length + 2;
    const target = agent !== CHAT && note.agents.kind === 'names' ? own : text;
    const extra = target.length === 0 ? intro.length : 0;
    if (running() + extra + cost > INSTRUCTIONS_BUDGET) {
      log?.warn('Instruction note left out over the budget', { note: note.path, size: note.text.length, budget: INSTRUCTIONS_BUDGET });
      entries.push({ path: note.path, size: note.text.length, status: 'left-out' });
      continue;
    }
    used += cost;
    if (target === own) ownPaths.push(note.path);
    target.push(`\n\n${heading}\n\n${note.text}`);
    entries.push({ path: note.path, size: note.text.length, status: 'used' });
  }
  const total = running();
  const result: InstructionNotes = { text: text.length === 0 ? null : intro + text.join(''), notes: entries, used: text.length + own.length === 0 ? 0 : total };
  if (own.length > 0) {
    result.agentText = intro + own.join('');
    result.agentPaths = ownPaths;
  }
  if (otherAgents.length > 0) result.otherAgents = otherAgents;
  return result;
}

/** The session's instruction notes for `agent` (default Chat), read once. Never rejects. */
export async function readInstructionNotes(vault: InstructionsVault, kineticFolder: string, options: ReadInstructionOptions): Promise<InstructionNotes> {
  const candidates = await readInstructionCandidates(vault, kineticFolder, options.log ? { log: options.log } : {});
  return instructionSet(candidates, { agent: options.agent ?? CHAT, validAgents: options.validAgents ?? [], kineticFolder, toolsCanRead: options.toolsCanRead, ...(options.log ? { log: options.log } : {}) });
}

/** What a session needs: the set of its selected agent, and the set of every valid note agent (for its prompt). */
export interface InstructionSets {
  selected: InstructionNotes;
  agents: Record<string, InstructionNotes>;
}

export interface InstructionSetsOptions {
  /** `chat` or the selected note agent's name. */
  selected: string;
  validAgents: readonly string[];
  kineticFolder: string;
  toolsCanRead: boolean;
  log?: Log;
}

/** One read, then a set per agent (design.md D3); the warnings about the property are logged once, here. */
export async function readInstructionSets(vault: InstructionsVault, options: InstructionSetsOptions): Promise<InstructionSets> {
  const candidates = await readInstructionCandidates(vault, options.kineticFolder, options.log ? { log: options.log } : {});
  const { log } = options;
  if (log) warnAboutAgents(candidates, options.validAgents, log);
  const base = { validAgents: options.validAgents, kineticFolder: options.kineticFolder, toolsCanRead: options.toolsCanRead };
  const selected = instructionSet(candidates, { ...base, agent: options.selected, ...(log ? { log } : {}) });
  const agents: Record<string, InstructionNotes> = {};
  for (const name of options.validAgents) agents[name] = name === options.selected ? selected : instructionSet(candidates, { ...base, agent: name });
  return { selected, agents };
}

/** The warnings about `kinetic-agents`, once per note and name (design.md, Log points). Never a note's text. */
export function warnAboutAgents(candidates: readonly InstructionCandidate[], validAgents: readonly string[], log: Log): void {
  for (const note of candidates) {
    if (note.rootProperty) log.warn('kinetic-agents on AGENTS is ignored', { note: note.path });
    if (note.agents.kind === 'invalid') log.warn('Instruction note has an invalid kinetic-agents; it reaches no session', { note: note.path });
    for (const agent of unknownAgentNames(note.agents, validAgents)) log.warn('Instruction note names an unknown agent', { note: note.path, agent });
  }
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
