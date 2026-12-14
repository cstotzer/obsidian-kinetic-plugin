// The texts the agent receives with a denied tool call (tool-permissions).
// The CLI adds them to its own message, e.g. "The user rejected this tool call.
// User feedback: <feedback>" (design.md, P1).

import type { DenyOpenReason } from './types';

/** Action sessions: no tools at all (the former deny-all feedback, ADR 0009). */
export const TOOL_DENIED_FEEDBACK =
  'Tools are not available in this Obsidian plugin. Answer without running tools, ' +
  'and tell the user if the request needs a tool.';

/** Chat sessions: an excluded or unknown tool, or a decision that failed. */
export const TOOL_NOT_AVAILABLE_FEEDBACK =
  'This tool is not available in this Obsidian plugin. Answer without it, ' +
  'and tell the user if the request needs it.';

/** A call outside the selected agent's tool list (agent-scopes, ADR 0046). */
export function agentToolDeniedFeedback(tool: string, agent: string): string {
  return `\`${tool}\` is not one of the selected agent \`${agent}\`'s tools in this plugin.`;
}

/** A `skill` call in a session with no skill the model may load (skill-tool, design.md Q4). */
export function noSkillsFeedback(): string {
  return 'No skill is available in this conversation. Continue without one.';
}

/** A `skill` call naming a skill the session does not list (ADR 0047). */
export function skillNotListedFeedback(name: string): string {
  return `\`${name}\` is not one of this conversation's skills. Use one of the skills you were given, or continue without one.`;
}

/** A `skill` call for a skill with `disable-model-invocation: true`: the user runs it. */
export function skillNotForModelFeedback(name: string): string {
  return `The skill \`${name}\` runs only when the user types \`/${name}\`. Continue without it, and tell the user they can run it.`;
}

const DENIED_BY_USER = 'The user denied this tool call. Continue without it.';

/** The user's denial: their comment when they wrote one. */
export function deniedByUser(comment?: string): string {
  const text = comment?.trim();
  return text ? text : DENIED_BY_USER;
}

/** Requests the plugin denies on the user's behalf. */
export const DENY_OPEN_FEEDBACK: Readonly<Record<DenyOpenReason, string>> = {
  cancelled: 'The user stopped the turn before answering. Do not run this tool.',
  'turn-ended': 'The turn ended before the user answered. Do not run this tool.',
  closed: 'The user closed the chat before answering. Do not run this tool.',
  left: 'The user left the conversation before answering. Do not run this tool.',
  'render-failed': 'The approval request could not be shown to the user, so the tool call was denied.',
};

/**
 * How every refusal by the plugin starts (ADR 0022): the CLI puts "The user
 * rejected this tool call" in front of rejection feedback, so these first
 * words tell the model that the user did not decide. `vault-tools` builds its
 * refusals from it (`refusal()` in results.ts).
 */
export const REFUSAL_PREFIX = 'Not a user decision: the plugin refused this call because ';
