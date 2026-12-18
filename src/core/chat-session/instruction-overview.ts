// What the Kinetic folder section shows about the instruction notes (instruction-applies-to, design.md D5): each note
// with its agents and warnings, and one budget line per distinct set (Chat first, then the valid agents in picker
// order; agents whose set holds the same notes with the same status share a line). Pure; reads nothing.

import { CHAT, unknownAgentNames } from './instruction-agents';
import { instructionSet, type InstructionCandidate, type InstructionNoteEntry, type InstructionStatus } from './instruction-notes';

export interface OverviewAgent {
  /** The kebab name the notes match. */
  name: string;
  displayName: string;
}

export interface OverviewNote {
  path: string;
  size: number;
  /** Its status for Chat, else for the first set that holds it; null when no session gets it. */
  status: InstructionStatus | null;
  /** "all agents", the names as typed, "no session" (an empty list) or "invalid kinetic-agents". */
  agents: string;
  warnings: string[];
}

export interface OverviewSet {
  /** The display names that share this line; `Chat` first. */
  labels: string[];
  used: number;
  leftOut: InstructionNoteEntry[];
}

export interface InstructionOverview {
  notes: OverviewNote[];
  sets: OverviewSet[];
}

export interface OverviewOptions {
  /** The valid note agents in picker order. */
  agents: readonly OverviewAgent[];
  kineticFolder: string;
  toolsCanRead: boolean;
}

export function instructionOverview(candidates: readonly InstructionCandidate[], options: OverviewOptions): InstructionOverview {
  const validNames = options.agents.map((agent) => agent.name);
  const base = { validAgents: validNames, kineticFolder: options.kineticFolder, toolsCanRead: options.toolsCanRead };
  const members = [{ name: CHAT, label: 'Chat' }, ...options.agents.map((agent) => ({ name: agent.name, label: agent.displayName }))];
  const sets: (OverviewSet & { key: string })[] = [];
  const statusOf = new Map<string, InstructionStatus>();
  for (const member of members) {
    const set = instructionSet(candidates, { ...base, agent: member.name });
    for (const entry of set.notes) if (!statusOf.has(entry.path)) statusOf.set(entry.path, entry.status);
    // The status counts too: a note for an agent and Chat costs the agent a second intro, so only one may leave it out.
    const key = set.notes.map((entry) => `${entry.status} ${entry.path}`).join('\n');
    const same = sets.find((other) => other.key === key);
    if (same) {
      same.labels.push(member.label);
      // The same notes can count one intro more for an agent than for Chat: the line shows the fullest set.
      same.used = Math.max(same.used, set.used);
    }
    else sets.push({ key, labels: [member.label], used: set.used, leftOut: set.notes.filter((entry) => entry.status === 'left-out') });
  }
  const notes = candidates.map((note): OverviewNote => {
    const warnings = unknownAgentNames(note.agents, validNames).map((name) => `\`${name}\` is not a valid agent`);
    if (note.rootProperty) warnings.push('`kinetic-agents` on `AGENTS` is ignored');
    const agents =
      note.agents.kind === 'all' ? 'all agents'
        : note.agents.kind === 'invalid' ? 'invalid kinetic-agents'
          : note.agents.names.length === 0 ? 'no session'
            : note.agents.names.map((entry) => entry.typed).join(', ');
    return { path: note.path, size: note.text.length, status: statusOf.get(note.path) ?? null, agents, warnings };
  });
  return { notes, sets: sets.map((set) => ({ labels: set.labels, used: set.used, leftOut: set.leftOut })) };
}
