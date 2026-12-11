// The skills of one chat session (vault-skills, design.md D6; ADR 0047): the selected agent's `kinetic-skills`
// among the valid skills, and the callbacks the session's provider calls. The filter is fixed when the session
// opens; the skills are read as they are at each call. Pure: no SDK, no Obsidian.

import type { PickableAgent } from '../custom-agents/selection';
import type { Log } from '../diagnostics/logger';
import type { SessionSkill, SessionSkillSource } from '../ports/copilot-runtime';
import type { SkillRegistry } from './registry';
import type { ValidSkill } from './validity';

export interface AgentSkillList<S> {
  /** The valid skills the agent gets, in the registry's order. */
  skills: S[];
  /** Names the agent lists that no valid skill has. */
  unknown: string[];
}

/** "Chat" (no `skills`) and an agent without the field get every valid skill; `[]` gets none. */
export function skillsFor<S extends { name: string }>(agent: Pick<PickableAgent, 'skills'>, valid: readonly S[]): AgentSkillList<S> {
  const names = agent.skills ?? null;
  if (names === null) return { skills: [...valid], unknown: [] };
  const wanted = new Set(names);
  const known = new Set(valid.map((skill) => skill.name));
  return { skills: valid.filter((skill) => wanted.has(skill.name)), unknown: [...new Set(names)].filter((name) => !known.has(name)) };
}

/** The part of the registry a session reads. */
export type SessionSkillRegistry = Pick<SkillRegistry, 'snapshot' | 'read'>;

/** What a skill's note gives Copilot: never its path. */
export const toSessionSkill = (skill: ValidSkill): SessionSkill => ({
  name: skill.name,
  description: skill.description,
  ...(skill.argumentHint !== undefined ? { argumentHint: skill.argumentHint } : {}),
  userInvocable: skill.userInvocable,
  disableModelInvocation: skill.disableModelInvocation,
});

/**
 * The session's skills for the provider. Both callbacks never throw or reject: anything thrown is logged and
 * gives no skill. `read` refuses a name outside the current list.
 */
export function sessionSkills(registry: SessionSkillRegistry, agent: Pick<PickableAgent, 'skills'>, log: Log): SessionSkillSource {
  const list = (): SessionSkill[] => {
    try {
      return skillsFor(agent, registry.snapshot().valid).skills.map(toSessionSkill);
    } catch (error) {
      log.error('Skill provider call failed', { call: 'listSkills' }, error);
      return [];
    }
  };
  return {
    list,
    read: async (name) => {
      try {
        return list().some((skill) => skill.name === name) ? await registry.read(name) : null;
      } catch (error) {
        log.error('Skill provider call failed', { call: 'readSkill', name }, error);
        return null;
      }
    },
  };
}
