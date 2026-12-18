// Which agents an instruction note is for (instruction-applies-to, design.md D1, D2, D4). A note names them with
// `kinetic-agents`: a list of names, or one text as one name; `Chat` is plain chat. Names are matched as
// `kinetic-skills` matches skill names (trimmed, kebab-cased), so `Wiki curator` names `wiki-curator`. A value
// that cannot be read never widens: the note then reaches no session. Pure: no Obsidian, no I/O.

import { kebabName } from '../custom-agents/kebab-name';
import { nameListField, topLevelLines } from '../kinetic-folder/note-fields';
import type { VaultFrontmatter } from '../ports/vault';

/** The note property that names the agents a note is for. */
export const AGENTS_FIELD = 'kinetic-agents';

/** The name of plain chat, as in `custom-agents/selection.ts` (`CHAT_AGENT_NAME`). */
export const CHAT = 'chat';

/** One name of a note's list: the kebab-cased name, and how it was typed (for the warning). */
export interface NoteAgentName {
  name: string;
  typed: string;
}

/**
 * What a note's `kinetic-agents` says: no property (or no value) is every agent and Chat; `invalid` a value that
 * cannot be read (no session); `names` a list, possibly empty (no session), each name once.
 */
export type NoteAgents =
  | { kind: 'all' }
  | { kind: 'invalid' }
  | { kind: 'names'; names: NoteAgentName[] };

export const ALL_AGENTS: NoteAgents = { kind: 'all' };

/** Reads the property from a note's frontmatter (design.md D4). */
export function noteAgentsOf(frontmatter: VaultFrontmatter): NoteAgents {
  if (!frontmatter.found) return ALL_AGENTS;
  if ('error' in frontmatter) {
    // YAML rejected the block: a top-level `kinetic-agents` line in it must not widen the note.
    return topLevelLines(frontmatter.raw, [AGENTS_FIELD]).length > 0 ? { kind: 'invalid' } : ALL_AGENTS;
  }
  const list = nameListField(frontmatter.data, AGENTS_FIELD);
  if (list === null) return ALL_AGENTS;
  if (list === 'wrong') return { kind: 'invalid' };
  const names: NoteAgentName[] = [];
  for (const typed of list) {
    const name = kebabName(typed);
    if (!names.some((known) => known.name === name)) names.push({ name, typed });
  }
  return { kind: 'names', names };
}

/** Whether a note with `agents` applies to the session of `agent` (`chat` or a valid agent's name). */
export function appliesTo(agents: NoteAgents, agent: string): boolean {
  if (agents.kind === 'all') return true;
  if (agents.kind === 'invalid') return false;
  return agents.names.some((entry) => entry.name === agent);
}

/** The names of a note's list that match neither `chat` nor a valid agent, as typed, in order. */
export function unknownAgentNames(agents: NoteAgents, validAgents: readonly string[]): string[] {
  if (agents.kind !== 'names') return [];
  return agents.names.filter((entry) => entry.name !== CHAT && !validAgents.includes(entry.name)).map((entry) => entry.typed);
}

/** Whether a note names at least one agent (not `chat`) that is valid: it is "for other agents" in a set it is not in. */
export function namesAnyAgent(agents: NoteAgents, validAgents: readonly string[]): boolean {
  return agents.kind === 'names' && agents.names.some((entry) => entry.name === CHAT || validAgents.includes(entry.name));
}
