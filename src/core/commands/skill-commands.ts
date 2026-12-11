// The skills in the chat's `/` menu (vault-skills, design.md D9): one command per
// skill the user may run. Running one sends the typed text as a message. Pure core.

import type { SessionSkill } from '../ports/copilot-runtime';
import type { Command, CommandSource } from './registry';

export interface SkillCommandDeps {
  /** The skills of the conversation on screen, as they are now. */
  skills(): readonly SessionSkill[];
  /** Reports that `skills()` may have changed; returns the way to stop listening. */
  onChange(listener: () => void): () => void;
}

const ok = { ok: true } as const;

function skillCommand(skill: SessionSkill): Command {
  return {
    name: skill.name,
    aliases: [],
    description: skill.description,
    ...(skill.argumentHint !== undefined ? { inputHint: skill.argumentHint } : {}),
    input: 'optional',
    source: 'skills',
    whileBusy: 'queue',
    sendsAsMessage: true,
    available: () => ok,
    // The send flow sends the line; there is nothing to run here.
    run: async () => ({ kind: 'none' }),
  };
}

export function skillCommandSource(deps: SkillCommandDeps): CommandSource {
  return {
    id: 'skills',
    commands: () => deps.skills().filter((skill) => skill.userInvocable).map(skillCommand),
    onChange: (listener) => deps.onChange(listener),
  };
}
