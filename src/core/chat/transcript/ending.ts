// How a tool call or sub-agent ended, and the words for it (tool-block-outcomes
// design.md, Decisions 2–5; ADR 0023). The ending is set by the part that
// knows it (the broker, the card, a plugin tool's result, the CLI as a
// fallback) and never parsed from text. One mapping here gives every renderer
// the item's status, its short reason for the row and the detail for the
// expanded body, and the card line its words.

import type { DenyRuleReason, PermissionOutcome } from '../../permissions/types';
import type { PluginToolResult } from '../../ports/copilot-runtime';
import type { ItemStatus, PermissionState } from './items';

export type ToolEnding = 'succeeded' | 'failed' | 'refused' | 'denied-user' | 'denied-policy' | 'cancelled';

export const TOOL_ENDINGS: readonly ToolEnding[] = ['succeeded', 'failed', 'refused', 'denied-user', 'denied-policy', 'cancelled'];

export interface EndingInfo {
  ending: ToolEnding;
  /** Short, for the collapsed row: "refused: config", "denied by you", "cancelled: turn stopped". Empty for succeeded. */
  reason: string;
  /** The full text for the expanded body: the refusal, the comment, the error. */
  detail?: string;
}

/** A fixed token for the `Tool ending` log line; never display text. */
export type EndingReasonCode =
  | 'excluded' | 'unknown' | 'action-session' | 'refused'
  | 'plugin-error' | 'hook-error' | 'unknown-tool' | 'outside-agent' | 'skill-not-available' | 'tool-failed'
  | 'cancelled' | 'turn-ended' | 'closed' | 'left' | 'render-failed';

/** The row's short reason is cut here. */
export const SHORT_REASON_MAX = 80;

/** The status an ending shows as; `ItemStatus` keeps its five values (Decision 2). */
export function statusFor(ending: ToolEnding): ItemStatus {
  switch (ending) {
    case 'succeeded': return 'succeeded';
    case 'failed':
    case 'refused': return 'failed';
    case 'denied-user':
    case 'denied-policy': return 'denied';
    case 'cancelled': return 'stopped';
  }
}

export function isToolEnding(value: unknown): value is ToolEnding {
  return typeof value === 'string' && (TOOL_ENDINGS as readonly string[]).includes(value);
}

/** The first non-empty line of `text`, cut to SHORT_REASON_MAX characters. */
export function shortReason(text: string): string {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  return line.length > SHORT_REASON_MAX ? `${line.slice(0, SHORT_REASON_MAX - 1)}…` : line;
}

// ── The words (Decision 3) ──

export const REASON_DENIED_BY_YOU = 'denied by you';
export const DETAIL_NO_COMMENT = 'No comment.';
export const REASON_CARD_NOT_SHOWN = 'card could not be shown';
export const DETAIL_CARD_NOT_SHOWN = 'The approval request could not be shown, so the call was denied.';
export const REASON_FAILED_INSIDE = 'failed inside the plugin';
export const REASON_NOT_AVAILABLE = 'not available in this plugin';
export const REASON_OUTSIDE_AGENT = 'not one of the agent\'s tools';
export const REASON_SKILL_NOT_AVAILABLE = 'skill not available';
export const REASON_UNKNOWN_ENDING = 'ended without a known reason';
export const REASON_FAILED = 'failed';

const CANCELLED = {
  stopped: { ending: 'cancelled', reason: 'cancelled: turn stopped', detail: 'The turn was stopped before you answered.' },
  turnEnded: { ending: 'cancelled', reason: 'cancelled: turn stopped', detail: 'The turn ended before the call finished.' },
  closed: { ending: 'cancelled', reason: 'cancelled: chat closed', detail: 'The chat was closed.' },
  left: { ending: 'cancelled', reason: 'cancelled: conversation switched', detail: 'You started another conversation.' },
  subagent: { ending: 'cancelled', reason: 'cancelled: sub-agent stopped', detail: 'The sub-agent was stopped.' },
} as const satisfies Record<string, EndingInfo>;

/** A running call the turn's end left behind (`finish()`). */
export const TURN_ENDED_WHILE_RUNNING: EndingInfo = CANCELLED.turnEnded;

/** A running call a closed chat view left behind (`finish()` with the cause `chat-closed`). */
export const CHAT_CLOSED_WHILE_RUNNING: EndingInfo = CANCELLED.closed;

/** A sub-agent the CLI ended as cancelled. */
export const SUBAGENT_CANCELLED: EndingInfo = CANCELLED.subagent;

const POLICY_REASON: Readonly<Record<DenyRuleReason, string>> = {
  excluded: 'not allowed: excluded tool',
  unknown: 'not allowed: unknown request',
  'action-session': 'not allowed: editor action',
};

/** "refused: <reason>", with the prefix added only when missing. */
export function refusedReason(reason: string): string {
  return reason.startsWith('refused: ') ? reason : `refused: ${reason}`;
}

/** The ending of an answered card's call; null for an allow (the tool's own ending follows). */
export function endingFromCard(outcome: PermissionOutcome | PermissionState, comment?: string): EndingInfo | null {
  switch (outcome) {
    case 'denied-user': return { ending: 'denied-user', reason: REASON_DENIED_BY_YOU, detail: comment?.trim() || DETAIL_NO_COMMENT };
    case 'denied-stopped': return CANCELLED.stopped;
    case 'denied-closed': return CANCELLED.closed;
    case 'denied-left': return CANCELLED.left;
    case 'denied-error': return { ending: 'failed', reason: REASON_CARD_NOT_SHOWN, detail: DETAIL_CARD_NOT_SHOWN };
    default: return null;
  }
}

/** A policy rule's denial without a card. */
export function endingFromRule(reason: DenyRuleReason, feedback: string): EndingInfo {
  return { ending: 'denied-policy', reason: POLICY_REASON[reason], detail: feedback };
}

/** The plugin denied the call by failing (deciding threw, the hook threw). */
export function pluginFailure(detail?: string): EndingInfo {
  return { ending: 'failed', reason: REASON_FAILED_INSIDE, ...(detail !== undefined ? { detail } : {}) };
}

/** The pre-tool hook refused a tool the plugin does not know (ADR 0041): on purpose, but the call ends as failed. */
export function unknownTool(detail: string): EndingInfo {
  return { ending: 'failed', reason: REASON_NOT_AVAILABLE, detail };
}

/** The pre-tool hook refused a tool outside the selected agent's list (ADR 0046): on purpose, but the call ends as failed. */
export function outsideAgentTool(detail: string): EndingInfo {
  return { ending: 'failed', reason: REASON_OUTSIDE_AGENT, detail };
}

/** The pre-tool hook refused a skill the session does not give the model (skill-tool): the call ends as failed. */
export function skillNotAvailable(detail: string): EndingInfo {
  return { ending: 'failed', reason: REASON_SKILL_NOT_AVAILABLE, detail };
}

/** A plugin tool's result: a failure is *refused* when the tool says so, else *failed*; null for a success. */
export function endingFromToolResult(result: PluginToolResult): { info: EndingInfo; reasonCode: EndingReasonCode } | null {
  if (result.ok) return null;
  if (result.refused) return { info: { ending: 'refused', reason: refusedReason(result.reason), detail: result.forModel }, reasonCode: 'refused' };
  return { info: { ending: 'failed', reason: result.reason, detail: result.forModel }, reasonCode: result.reason === REASON_FAILED_INSIDE ? 'plugin-error' : 'tool-failed' };
}

/**
 * The CLI's `tool.execution_complete` as an ending, the fallback when no
 * better source spoke. `denied` alone cannot tell who denied: it falls back to
 * *failed* and is flagged `unknown` (Decision 8 logs it).
 */
export function endingFromComplete(event: { success: boolean; errorCode?: string; errorMessage?: string }): { info: EndingInfo; unknown: boolean } {
  if (event.success) return { info: { ending: 'succeeded', reason: '' }, unknown: false };
  const message = event.errorMessage;
  if (event.errorCode === 'denied') {
    return { info: { ending: 'failed', reason: REASON_UNKNOWN_ENDING, ...(message ? { detail: message } : {}) }, unknown: true };
  }
  return { info: { ending: 'failed', reason: (message && shortReason(message)) || REASON_FAILED, ...(message ? { detail: message } : {}) }, unknown: false };
}

/** A sub-agent's own end. */
export function endingFromSubagentEnd(outcome: 'completed' | 'failed' | 'cancelled', error?: string): EndingInfo {
  if (outcome === 'completed') return { ending: 'succeeded', reason: '' };
  if (outcome === 'cancelled') return SUBAGENT_CANCELLED;
  return { ending: 'failed', reason: (error && shortReason(error)) || REASON_FAILED, ...(error ? { detail: error } : {}) };
}

/** The label the expanded body puts above the detail. */
export function detailLabel(ending: ToolEnding): 'ERROR' | 'REFUSED' | 'DENIED' | 'CANCELLED' | null {
  switch (ending) {
    case 'succeeded': return null;
    case 'failed': return 'ERROR';
    case 'refused': return 'REFUSED';
    case 'denied-user':
    case 'denied-policy': return 'DENIED';
    case 'cancelled': return 'CANCELLED';
  }
}

/** The look class of an ending's reason and marker: `is-failed`, `is-denied`, `is-stopped`, `is-succeeded`. */
export function endingClass(ending: ToolEnding): string {
  return `is-${statusFor(ending)}`;
}

/** The card line's first words for an answered card (Decision 5); null for a state this version does not know. */
export function cardLineLabel(state: PermissionState): string | null {
  switch (state) {
    case 'allowed-once': return 'Allowed once';
    case 'allowed-session': return 'Allowed for this session';
    case 'allowed-by-session': return 'Allowed by session approval';
    case 'denied-user': return 'Denied by you';
    case 'denied-stopped':
    case 'denied-closed':
    case 'denied-left': return 'Cancelled';
    case 'denied-error': return 'Failed';
    default: return null;
  }
}

/** The fields an item carries for its ending, with the status they imply. */
export function endingFields(info: EndingInfo): { ending: ToolEnding; endingReason: string; endingDetail?: string; status: ItemStatus } {
  return {
    ending: info.ending,
    endingReason: info.reason,
    ...(info.detail !== undefined ? { endingDetail: info.detail } : {}),
    status: statusFor(info.ending),
  };
}
