// Names and validity of agent notes (custom-agents, design.md Q1; ADR 0043). `evaluateAgentNote` decides what
// one parsed note can be on its own; `resolveAgents` then settles the names across notes (reserved names, then
// clashes in code-point path order). Pure: the registry caches the evaluations and logs.

import type { AgentDefinition } from '../ports/copilot-runtime';
import { mapAgentTools } from '../vault-tools/agent-tool-map';
import type { AgentFolderLists, AgentNoteWarning, KineticFolderField, ParsedAgentNote } from './agent-note';

/**
 * The Copilot CLI's own sub-agents (the probe of CLI 1.0.123 plus the hidden `explore`). A note cannot take
 * these names. Re-check next to `CHAT_HIDDEN_BUILTIN_AGENTS` after every CLI update (AGENTS.md).
 */
export const CLI_BUILTIN_AGENT_NAMES: readonly string[] = Object.freeze(['explore', 'general-purpose', 'rubber-duck', 'code-review', 'research', 'security-review']);

/** Names no agent note can take: the plugin's Notes Explorer, the built-in "Chat" agent (ADR 0044) and the CLI's built-ins. */
export const RESERVED_AGENT_NAMES: readonly string[] = Object.freeze(['notes-explorer', 'chat', ...CLI_BUILTIN_AGENT_NAMES]);

/**
 * The agent name the CLI and the `task` tool see: NFKD, combining marks removed, lower case, every run of
 * characters other than a–z and 0–9 one `-`, edge dashes removed. Empty when nothing usable is left.
 */
export function kebabName(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Why a note is invalid. `name-taken` names the note that holds the name. */
export type InvalidReason =
  | { kind: 'unreadable-frontmatter' }
  | { kind: 'bad-folder-field'; field: KineticFolderField }
  | { kind: 'no-tools' }
  | { kind: 'all-tools-dropped'; dropped: string[] }
  | { kind: 'no-prompt' }
  | { kind: 'no-name' }
  | { kind: 'reserved'; name: string }
  | { kind: 'name-taken'; name: string; winner: string }
  | { kind: 'unreadable-note' };

export type NoteEvaluation =
  | {
      status: 'invalid';
      path: string;
      title: string;
      reason: InvalidReason;
      /** What the parse and the tool map found on the way, for the log: names only. Empty for a note that could not be read. */
      dropped: string[];
      warnings: AgentNoteWarning[];
    }
  | {
      status: 'candidate';
      path: string;
      title: string;
      definition: AgentDefinition;
      /** The note's Kinetic folder fields: for the plugin, never part of the definition Copilot gets. */
      folders: AgentFolderLists;
      /** Tool names the map dropped, as typed. */
      dropped: string[];
      warnings: AgentNoteWarning[];
    };

export interface ValidAgentNote {
  status: 'valid';
  path: string;
  title: string;
  definition: AgentDefinition;
  folders: AgentFolderLists;
  dropped: string[];
  warnings: AgentNoteWarning[];
}

export interface InvalidAgentNote {
  status: 'invalid';
  path: string;
  title: string;
  reason: InvalidReason;
}

export type ResolvedAgentNote = ValidAgentNote | InvalidAgentNote;

/** A note that could not be read at all (the registry's read error). */
export const unreadableNote = (path: string, title: string): NoteEvaluation => ({ status: 'invalid', path, title, reason: { kind: 'unreadable-note' }, dropped: [], warnings: [] });

/**
 * What one parsed note can be without looking at the others. The first fact that fails gives the reason, in the
 * spec's order: frontmatter, Kinetic fields, `tools`, tools left, prompt, name. `tools: []` is valid.
 */
export function evaluateAgentNote(path: string, parsed: ParsedAgentNote, builtinTools: ReadonlySet<string>): NoteEvaluation {
  if (!parsed.readable) return { status: 'invalid', path, title: parsed.title, reason: { kind: 'unreadable-frontmatter' }, dropped: [], warnings: [] };
  const mapped = parsed.tools === null ? { tools: [] as string[], dropped: [] as string[] } : mapAgentTools(parsed.tools, builtinTools);
  const invalid = (reason: InvalidReason): NoteEvaluation => ({ status: 'invalid', path, title: parsed.title, reason, dropped: mapped.dropped, warnings: parsed.warnings });
  if (parsed.badFolderField !== null) return invalid({ kind: 'bad-folder-field', field: parsed.badFolderField });
  if (parsed.tools === null) return invalid({ kind: 'no-tools' });
  if (parsed.tools.length > 0 && mapped.tools.length === 0) return invalid({ kind: 'all-tools-dropped', dropped: mapped.dropped });
  if (parsed.body === '') return invalid({ kind: 'no-prompt' });
  const displayName = parsed.name ?? parsed.title;
  const name = kebabName(displayName);
  if (name === '') return invalid({ kind: 'no-name' });
  return {
    status: 'candidate',
    path,
    title: parsed.title,
    definition: {
      name,
      displayName,
      description: parsed.description ?? '',
      prompt: parsed.prompt,
      tools: mapped.tools,
      ...(parsed.model !== null ? { model: parsed.model } : {}),
      ...(parsed.infer !== null ? { infer: parsed.infer } : {}),
    },
    folders: parsed.folders,
    dropped: mapped.dropped,
    warnings: parsed.warnings,
  };
}

/** Code-point order of two strings: the same on every platform, unlike a locale compare. */
export function compareCodePoints(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/**
 * Settles the names: in code-point path order, a candidate with a reserved name is invalid (and never claims
 * the name), the first candidate with a name keeps it and every later one is invalid and names the first.
 * Returns every note in path order.
 */
export function resolveAgents(evaluations: readonly NoteEvaluation[]): { all: ResolvedAgentNote[]; valid: ValidAgentNote[]; invalid: InvalidAgentNote[] } {
  const reserved = new Set(RESERVED_AGENT_NAMES);
  const holders = new Map<string, string>();
  const all: ResolvedAgentNote[] = [];
  for (const note of [...evaluations].sort((a, b) => compareCodePoints(a.path, b.path))) {
    if (note.status === 'invalid') {
      all.push(note);
      continue;
    }
    const name = note.definition.name;
    if (reserved.has(name)) {
      all.push({ status: 'invalid', path: note.path, title: note.title, reason: { kind: 'reserved', name } });
      continue;
    }
    const winner = holders.get(name);
    if (winner !== undefined) {
      all.push({ status: 'invalid', path: note.path, title: note.title, reason: { kind: 'name-taken', name, winner } });
      continue;
    }
    holders.set(name, note.path);
    all.push({ status: 'valid', path: note.path, title: note.title, definition: note.definition, folders: note.folders, dropped: note.dropped, warnings: note.warnings });
  }
  return {
    all,
    valid: all.filter((n): n is ValidAgentNote => n.status === 'valid'),
    invalid: all.filter((n): n is InvalidAgentNote => n.status === 'invalid'),
  };
}
