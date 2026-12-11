// The "Skills" section of the settings tab (vault-skills, design.md D11 and D12; ADR 0014): where it sits and the
// texts it shows. The section stores no setting. Core holds the words, so the UI only draws them.

import type { TabSectionInfo } from '../settings/tab-sections';
import { skillsFolderOf } from './paths';
import type { SkillInvalidReason, ValidSkill } from './validity';

/** After "Agents" (245), before "Vault tools" (250). */
export const customAgentsSkillsTabSection: TabSectionInfo = { id: 'custom-agents-skills', heading: 'Skills', order: 247 };

export const SKILLS_DESCRIPTION =
  'Skills defined as notes in `<folder>/skills/`, as `<name>.md` or a `<name>/SKILL.md` folder. Run one with `/name` in the chat. '
  + 'A selected agent\'s `kinetic-skills` limits the skills its conversation gets.';

export const NO_SKILL_NOTES_TEXT = 'No skill notes yet.';

export const missingSkillsFolderText = (kineticFolder: string): string => `\`${skillsFolderOf(kineticFolder)}/\` does not exist yet.`;

export const NEW_SKILL_DESCRIPTION = 'Creates a skill note in the skills folder and opens it.';

/** A row shows this many characters of a description. */
export const DESCRIPTION_SHOWN_MAX = 120;

/** The description on one line, cut with "…". */
export function shortDescription(description: string): string {
  const line = description.replace(/\s+/g, ' ').trim();
  return line.length > DESCRIPTION_SHOWN_MAX ? `${line.slice(0, DESCRIPTION_SHOWN_MAX - 1)}…` : line;
}

export const hintText = (argumentHint: string | undefined): string | null => (argumentHint === undefined ? null : `input: ${argumentHint}`);

export function skillFlags(skill: Pick<ValidSkill, 'userInvocable' | 'disableModelInvocation'>): string[] {
  return [
    ...(skill.userInvocable ? [] : ['not in the / menu']),
    ...(skill.disableModelInvocation ? ['not for the model'] : []),
  ];
}

/** "ignored: allowed-tools, hooks": the fields the parser ignored; null when none. */
export function ignoredSkillText(skill: Pick<ValidSkill, 'warnings'>): string | null {
  const fields = skill.warnings.map((warning) => warning.field);
  return fields.length > 0 ? `ignored: ${fields.join(', ')}` : null;
}

/** An invalid note's reason as text; a clash ends with "taken by " and names the winning note in `link`. */
export function skillReasonText(reason: SkillInvalidReason): { text: string; link?: string } {
  switch (reason.kind) {
    case 'unreadable-note': return { text: 'the note could not be read' };
    case 'no-description': return { text: 'no `description`' };
    case 'description-too-long': return { text: 'the description is longer than 1,024 characters' };
    case 'no-name': return { text: 'no usable name' };
    case 'name-too-long': return { text: 'the name is longer than 64 characters' };
    case 'name-not-command': return { text: `the name \`${reason.name}\` must start with a letter` };
    case 'reserved': return { text: `the name \`${reason.name}\` is reserved for a ${reason.by === 'plugin' ? 'plugin' : 'Copilot'} command` };
    case 'name-taken': return { text: `the name \`${reason.name}\` is taken by `, link: reason.winner };
  }
}

/** The Agents section's line: the skills a selected agent's conversation gets. */
export function agentSkillsText(listed: readonly string[] | null | undefined, got: readonly string[]): string {
  if (listed === null || listed === undefined) return 'skills: all skills';
  return `skills: ${got.length > 0 ? got.join(', ') : 'none'}`;
}

export const unknownSkillsText = (unknown: readonly string[]): string => `unknown skills: ${unknown.join(', ')} (no valid skill by that name)`;
