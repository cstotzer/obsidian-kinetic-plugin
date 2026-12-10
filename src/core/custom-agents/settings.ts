// The "Agents" section of the settings tab (custom-agents, design.md Q4; ADR 0014): where it sits and the
// texts it shows. The section stores no setting. Core holds the words, so the UI only draws them.

import type { TabSectionInfo } from '../settings/tab-sections';
import { agentsFolderOf } from './paths';
import type { InvalidReason, ValidAgentNote } from './validity';

/** After "Kinetic folder" (240), whose folder it reads, before "Vault tools" (250). */
export const customAgentsTabSection: TabSectionInfo = { id: 'custom-agents', heading: 'Agents', order: 245 };

export const AGENTS_DESCRIPTION =
  'Sub-agents defined as notes in `<folder>/agents/`. A new or continued conversation gets the valid ones; starting one always asks.';

export const NO_AGENT_NOTES_TEXT = 'No agent notes yet.';

export const missingAgentsFolderText = (kineticFolder: string): string => `\`${agentsFolderOf(kineticFolder)}/\` does not exist yet.`;

/** "tools: vault_read_note, vault_search_notes", or "tools: none" for an agent with an empty list. */
export const toolsText = (tools: readonly string[]): string => `tools: ${tools.length > 0 ? tools.join(', ') : 'none'}`;

/** "model: gpt-5", with " (not in the model list)" when the catalog is known and lacks it; null without a model. */
export function modelText(model: string | undefined, catalog: readonly string[] | null): string | null {
  if (model === undefined) return null;
  return `model: ${model}${catalog !== null && !catalog.includes(model) ? ' (not in the model list)' : ''}`;
}

/** "ignored: execute, handoffs": the tools the map dropped, then the fields the parser ignored; null when none. */
export function ignoredText(note: Pick<ValidAgentNote, 'dropped' | 'warnings'>): string | null {
  const fields = note.warnings.flatMap((warning) => (warning.kind === 'field-ignored' ? [warning.field] : []));
  const ignored = [...note.dropped, ...fields];
  return ignored.length > 0 ? `ignored: ${ignored.join(', ')}` : null;
}

/** An invalid note's reason as text; a clash ends with "taken by " and names the winning note in `link`. */
export function reasonText(reason: InvalidReason): { text: string; link?: string } {
  switch (reason.kind) {
    case 'unreadable-frontmatter': return { text: 'the frontmatter could not be read' };
    case 'bad-folder-field': return { text: `\`${reason.field}\` is not a list of folders` };
    case 'no-tools': return { text: 'no `tools` list' };
    case 'all-tools-dropped': return { text: `none of its tools can run in chat (${reason.dropped.join(', ')})` };
    case 'no-prompt': return { text: 'no prompt: the note has no text below its properties' };
    case 'no-name': return { text: 'no usable name' };
    case 'reserved': return { text: `the name \`${reason.name}\` is reserved` };
    case 'name-taken': return { text: `the name \`${reason.name}\` is taken by `, link: reason.winner };
    case 'unreadable-note': return { text: 'the note could not be read' };
  }
}

export const NEW_AGENT_DESCRIPTION = 'Creates an agent note in the agents folder and opens it.';
