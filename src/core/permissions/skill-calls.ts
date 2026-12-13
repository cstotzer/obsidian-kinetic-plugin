// Whether the model may load a skill with the CLI's `skill` tool (skill-tool, design.md D2–D3; ADR 0047). Loading
// shows no card: the pre-tool hook allows a skill the session lists for the model and denies everything else,
// telling the agent why. The list is read at each call, so a skill reload applies at once. One per chat session.
// A skill's `allowed-tools` is never read: every tool the skill then uses asks as it would without it.

import type { Log } from '../diagnostics/logger';
import type { SessionSkillSource } from '../ports/copilot-runtime';
import { noSkillsFeedback, skillNotForModelFeedback, skillNotListedFeedback } from './feedback';

/** The CLI's built-in that loads a skill. */
export const SKILL_TOOL = 'skill';

/** The skill a `skill` call names (its `skill` argument, CLI 1.0.124); null when it names none. */
export function skillNameOf(args: unknown): string | null {
  const name = args !== null && typeof args === 'object' ? (args as { skill?: unknown }).skill : undefined;
  return typeof name === 'string' && name !== '' ? name : null;
}

export type SkillDenyReason = 'no-skills' | 'not-listed' | 'not-for-model';

export type SkillDecision =
  | { decision: 'allow'; name: string }
  | { decision: 'deny'; name: string | null; reason: SkillDenyReason; feedback: string };

export interface SkillCallsOptions {
  /** The session's skills; absent in a session without any. */
  source?: Pick<SessionSkillSource, 'list'>;
  /** The `tool-permissions` log. */
  log: Log;
}

export class SkillCalls {
  /** Names already warned about in this session. */
  private readonly warned = new Set<string>();

  constructor(private readonly options: SkillCallsOptions) {}

  check(args: unknown): SkillDecision {
    const name = skillNameOf(args);
    const listed = this.options.source?.list() ?? [];
    if (!listed.some((skill) => !skill.disableModelInvocation)) return this.deny(name, 'no-skills', noSkillsFeedback());
    const skill = name === null ? undefined : listed.find((candidate) => candidate.name === name);
    if (!skill) return this.deny(name, 'not-listed', skillNotListedFeedback(name ?? ''));
    if (skill.disableModelInvocation) return this.deny(name, 'not-for-model', skillNotForModelFeedback(skill.name));
    return { decision: 'allow', name: skill.name };
  }

  private deny(name: string | null, reason: SkillDenyReason, feedback: string): SkillDecision {
    const line = `Denied a skill load: ${name ?? '(no name)'} (${reason})`;
    const key = name ?? '';
    if (this.warned.has(key)) this.options.log.debug(line);
    else {
      this.warned.add(key);
      this.options.log.warn(line);
    }
    return { decision: 'deny', name, reason, feedback };
  }
}
