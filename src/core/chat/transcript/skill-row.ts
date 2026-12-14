// Which tool rows are skill loads (skill-tool, design.md D5): the model's `skill` call. Such a row keeps only the
// skill's name, never the call's arguments, output or detail, which hold the skill's text. A `/name` run raises no
// call, so it has no row.

import { SKILL_TOOL } from '../../permissions/skill-calls';
import type { TranscriptItem } from './items';

export function isSkillLoad(item: TranscriptItem): boolean {
  return item.kind === 'tool' && item.name === SKILL_TOOL && item.mcpServer === undefined;
}
