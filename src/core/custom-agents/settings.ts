// The "Agents" section of the settings tab (custom-agents, design.md Q4; ADR 0014): where it sits and the
// texts it shows. The section stores no setting. Core holds the words, so the UI only draws them.

import type { TabSectionInfo } from '../settings/tab-sections';
import type { AgentFolders } from '../vault-tools/scope';
import { agentsFolderOf } from './paths';
import type { InvalidReason, ValidAgentNote } from './validity';

/** After "Kinetic folder" (240), whose folder it reads, before "Vault tools" (250). */
export const customAgentsTabSection: TabSectionInfo = { id: 'custom-agents', heading: 'Agents', order: 245 };

export const AGENTS_DESCRIPTION =
  'Sub-agents defined as notes in `<folder>/agents/`. A new or continued conversation gets the valid ones; starting one always asks. '
  + 'An agent\'s `kinetic-read` and `kinetic-write` folders apply while it is the conversation\'s selected agent, and it then gets exactly the tools it lists. '
  + 'A selected agent\'s conversation gets only its skills.';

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

const folderText = (folders: readonly string[] | null, all: string): string => (folders === null ? all : folders.length > 0 ? folders.join(', ') : 'none');

/** "read: Wiki/test · write: Wiki/test/pages", with "all allowed folders" or "all writable folders" where the note names none. */
export const foldersText = (folders: Pick<AgentFolders, 'read' | 'write'>): string =>
  `read: ${folderText(folders.read, 'all allowed folders')} · write: ${folderText(folders.write, 'all writable folders')}`;

/** "ignored folders: Archive (outside the allowed folders)"; null when none. */
export function ignoredFoldersText(folders: Pick<AgentFolders, 'ignored'>): string | null {
  if (folders.ignored.length === 0) return null;
  return `ignored folders: ${folders.ignored.map(({ entry, reason }) => `${entry} (${reason})`).join(', ')}`;
}

/** The warnings for a field whose every entry is ignored. */
export function allIgnoredWarnings(folders: Pick<AgentFolders, 'read' | 'write'>): string[] {
  const warnings: string[] = [];
  if (folders.read?.length === 0) warnings.push('every `kinetic-read` folder is ignored: it can read no note');
  if (folders.write?.length === 0) warnings.push('every `kinetic-write` folder is ignored: it can change no note');
  return warnings;
}

/** An invalid note's reason as text; a clash ends with "taken by " and names the winning note in `link`. */
export function reasonText(reason: InvalidReason): { text: string; link?: string } {
  switch (reason.kind) {
    case 'unreadable-frontmatter': return { text: 'the frontmatter could not be read' };
    case 'bad-kinetic-field':
      if (reason.field === 'kinetic-skills') return { text: 'the `kinetic-skills` field is not a list of skill names' };
      if (reason.field === 'kinetic-search') return { text: '`kinetic-search` is not a list of search scope names' };
      return { text: `\`${reason.field}\` is not a list of folders` };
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
