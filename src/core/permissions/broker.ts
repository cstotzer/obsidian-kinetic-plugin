// The permission broker (tool-permissions, design.md Decisions 6 and 10): one
// per session. It runs the policy, holds the session's approvals, keeps the
// requests that wait for an approval card, and logs every decision. Any
// failure while deciding denies the request (fail closed). A plugin tool, read
// or write, is allowed by its rule: no plan before a card (ADR 0037).
// Every denial without a card is reported as `ended`, with who decided and
// why, so the transcript shows the call's real ending (tool-block-outcomes,
// Decision 4; ADR 0023).

import { redactText, redactValue } from '../diagnostics/redact';
import type { Log } from '../diagnostics/logger';
import { SUBAGENT_PROMPT_TOOLS, subagentArguments } from '../diagnostics/subagent-log';
import { Emitter } from '../events/emitter';
import {
  endingFromRule, outsideAgentTool, pluginFailure, skillNotAvailable, unknownTool, type EndingInfo, type EndingReasonCode, type ToolEnding,
} from '../chat/transcript/ending';
import { SessionApprovals, scopeLabel } from './approvals';
import { DENY_OPEN_FEEDBACK, TOOL_NOT_AVAILABLE_FEEDBACK, deniedByUser } from './feedback';
import { decide as defaultDecide, type PolicyContext } from './policy';
import type { ToolRuleLookup } from './rules';
import type {
  BrokerResult,
  DenyOpenReason,
  PermissionAnswer,
  PermissionAsk,
  PermissionOutcome,
  PolicyOutcome,
  SessionKind,
  SessionScope,
} from './types';

/** Longest argument text in the debug line. */
export const MAX_LOGGED_ARGS = 500;

/** What the debug line shows for a plugin tool's arguments: they can hold note text. */
export const PLUGIN_ARGS_NOT_LOGGED = '[plugin tool: not logged]';

export interface PermissionOpened {
  requestId: string;
  ask: PermissionAsk;
  sessionScope?: SessionScope;
  /** The session button's label; absent when the card offers no session option. */
  scopeLabel?: string;
  openedAt: number;
}

export interface PermissionResolved {
  requestId: string;
  toolCallId?: string;
  outcome: PermissionOutcome;
  comment?: string;
  scopeLabel?: string;
}

/** A call an earlier "Allow for this session" covers: allowed without a card, shown as one line (task 5.5). */
export interface PermissionCovered {
  requestId: string;
  toolCallId?: string;
  ask: PermissionAsk;
  /** The label of the approval that covers the call, e.g. "example.com". */
  scopeLabel: string;
  at: number;
}

/** A request denied without a card: who decided and why (tool-block-outcomes, Decision 4). */
export interface PermissionEnded {
  /** Absent for the pre-tool hook's own denial, which has no request. */
  requestId?: string;
  toolCallId?: string;
  kind: PermissionAsk['kind'];
  ending: ToolEnding;
  reasonCode: EndingReasonCode;
  /** Short, for the row. */
  reason: string;
  /** The full text for the expanded body. */
  detail?: string;
}

export interface BrokerEvents {
  opened: PermissionOpened;
  resolved: PermissionResolved;
  covered: PermissionCovered;
  ended: PermissionEnded;
}

/**
 * Why the pre-tool hook denied: it threw, the plugin does not know the tool (ADR 0041), it is outside the selected
 * agent's list (ADR 0046), or the session does not give the model that skill (ADR 0047).
 */
export type HookDenyReason = 'error' | 'unknown-tool' | 'outside-agent' | 'skill-not-available';

/** What the pre-tool hook's denial shows: the plugin failed while deciding. */
export const HOOK_FAILED_DETAIL = 'The plugin failed while checking this call, so it was denied.';

export interface PermissionBrokerOptions {
  kind: SessionKind;
  rules: ToolRuleLookup;
  /** The `tool-permissions` log. */
  log: Log;
  /** Milliseconds, for wait times. */
  now: () => number;
  /** The policy; tests inject one that throws. */
  decide?: (ask: PermissionAsk, context: PolicyContext) => PolicyOutcome;
}

interface OpenRequest extends PermissionOpened {
  resolve: (result: BrokerResult) => void;
}

const DENY_OPEN_OUTCOME: Readonly<Record<DenyOpenReason, PermissionOutcome>> = {
  cancelled: 'denied-stopped',
  'turn-ended': 'denied-stopped',
  closed: 'denied-closed',
  left: 'denied-left',
  'render-failed': 'denied-error',
};

export class PermissionBroker {
  private readonly approvals = new SessionApprovals();
  private readonly open = new Map<string, OpenRequest>();
  private readonly emitter: Emitter<BrokerEvents>;
  private readonly decide: NonNullable<PermissionBrokerOptions['decide']>;

  constructor(private readonly options: PermissionBrokerOptions) {
    this.decide = options.decide ?? defaultDecide;
    this.emitter = new Emitter<BrokerEvents>((error) => options.log.error('A permission listener failed', error));
  }

  subscribe<K extends keyof BrokerEvents>(type: K, listener: (event: BrokerEvents[K]) => void): () => void {
    return this.emitter.subscribe(type, listener);
  }

  /** Number of requests waiting for an answer. */
  get openCount(): number {
    return this.open.size;
  }

  /** Decides a request; resolves at once unless the user is asked. Never rejects. */
  handle(ask: PermissionAsk): Promise<BrokerResult> {
    const openedAt = this.options.now();
    try {
      this.logArgs(ask);
    } catch (error) {
      return this.failClosed(ask, error, openedAt);
    }
    return this.route(ask, openedAt);
  }

  private failClosed(ask: PermissionAsk, error: unknown, openedAt: number): Promise<BrokerResult> {
    this.options.log.error(`Deciding a permission request failed, denied: ${describe(ask)}`, error);
    this.logDecision(ask, 'denied by plugin (error)', openedAt);
    this.emitEnded(ask, pluginFailure(TOOL_NOT_AVAILABLE_FEEDBACK), 'plugin-error');
    return Promise.resolve({ type: 'deny', by: 'plugin', feedback: TOOL_NOT_AVAILABLE_FEEDBACK });
  }

  /** Runs the policy and acts on its outcome. */
  private route(ask: PermissionAsk, openedAt: number): Promise<BrokerResult> {
    let outcome: PolicyOutcome;
    try {
      outcome = this.decide(ask, { kind: this.options.kind, rules: this.options.rules, approvals: this.approvals });
    } catch (error) {
      return this.failClosed(ask, error, openedAt);
    }

    switch (outcome.type) {
      case 'allow':
        this.logDecision(ask, outcome.by === 'rule' ? 'allowed by rule' : 'allowed by session approval', openedAt);
        if (outcome.by === 'session-approval') this.emitCovered(ask, openedAt);
        return Promise.resolve({ type: 'allow', by: outcome.by });
      case 'deny':
        if (outcome.reason === 'excluded') {
          this.options.log.warn(`An excluded tool was requested, denied: ${describe(ask)}`);
        } else if (outcome.reason === 'unknown') {
          this.options.log.warn(`An unknown permission request was denied: ${describe(ask)} (kind ${ask.rawKind})`);
        }
        this.logDecision(ask, `denied by rule (${outcome.reason})`, openedAt);
        this.emitEnded(ask, endingFromRule(outcome.reason, outcome.feedback), outcome.reason);
        return Promise.resolve({ type: 'deny', by: 'rule', feedback: outcome.feedback });
      case 'ask':
        return this.openRequest(ask, outcome.sessionScope, openedAt);
    }
  }

  /** The card's answer. An answer for a request that is no longer open is ignored. */
  answer(requestId: string, answer: PermissionAnswer): void {
    const request = this.open.get(requestId);
    if (!request) {
      this.options.log.warn(`A card was answered after its turn ended; ignored (request ${requestId})`);
      return;
    }
    if (answer.type === 'allow-once' || (answer.type === 'allow-session' && !request.sessionScope)) {
      this.finish(request, { type: 'allow', by: 'user' }, { outcome: 'allowed-once' }, 'allowed once by user');
    } else if (answer.type === 'allow-session') {
      this.approvals.add(request.sessionScope as SessionScope);
      this.finish(request, { type: 'allow', by: 'user' },
        { outcome: 'allowed-session', scopeLabel: request.scopeLabel }, 'allowed for session by user');
    } else if ('reason' in answer) {
      this.finishDenyOpen(request, answer.reason);
    } else {
      const comment = answer.comment?.trim() || undefined;
      this.finish(request, { type: 'deny', by: 'user', feedback: deniedByUser(comment) },
        comment ? { outcome: 'denied-user', comment } : { outcome: 'denied-user' }, 'denied by user');
    }
  }

  /** Denies every open request on the user's behalf, e.g. when the turn stops. */
  denyOpen(reason: DenyOpenReason): void {
    for (const request of [...this.open.values()]) this.finishDenyOpen(request, reason);
  }

  /**
   * Logs a decision the pre-tool hook made without a request (design.md
   * Decision 4). A deny ends the call as *failed* (tool-block-outcomes,
   * Decision 4): the hook threw, or it refused a tool the plugin does not know
   * (block-unknown-cli-tools, Q6).
   */
  noteHookDecision(toolName: string, decision: 'allow' | 'deny', toolCallId?: string, reason: HookDenyReason = 'error', detail?: string): void {
    this.options.log.info(`Decision: hook ${toolName} → ${decision === 'allow' ? 'allowed' : 'denied'} by hook`);
    if (decision === 'deny') {
      this.emitter.emit('ended', {
        ...(toolCallId ? { toolCallId } : {}),
        kind: 'hook',
        ...(reason === 'unknown-tool'
          ? { ...unknownTool(TOOL_NOT_AVAILABLE_FEEDBACK), reasonCode: 'unknown-tool' as const }
          : reason === 'outside-agent'
            ? { ...outsideAgentTool(detail ?? TOOL_NOT_AVAILABLE_FEEDBACK), reasonCode: 'outside-agent' as const }
            : reason === 'skill-not-available'
              ? { ...skillNotAvailable(detail ?? TOOL_NOT_AVAILABLE_FEEDBACK), reasonCode: 'skill-not-available' as const }
              : { ...pluginFailure(HOOK_FAILED_DETAIL), reasonCode: 'hook-error' as const }),
      });
    }
  }

  /** Reports a denial without a card. A failing listener never changes the decision (the emitter logs it). */
  private emitEnded(ask: PermissionAsk, info: EndingInfo, reasonCode: EndingReasonCode): void {
    this.emitter.emit('ended', {
      requestId: ask.requestId,
      ...(ask.toolCallId !== undefined ? { toolCallId: ask.toolCallId } : {}),
      kind: ask.kind,
      ...info,
      reasonCode,
    });
  }

  private openRequest(ask: PermissionAsk, sessionScope: SessionScope | undefined, openedAt: number): Promise<BrokerResult> {
    return new Promise<BrokerResult>((resolve) => {
      const opened: PermissionOpened = { requestId: ask.requestId, ask, openedAt };
      if (sessionScope) {
        opened.sessionScope = sessionScope;
        opened.scopeLabel = scopeLabel(sessionScope);
      }
      this.open.set(ask.requestId, { ...opened, resolve });
      this.emitter.emit('opened', opened);
    });
  }

  /** Shows a covered call as one line. A failure here never changes the decision. */
  private emitCovered(ask: PermissionAsk, at: number): void {
    const scope = this.approvals.match(ask);
    if (!scope) return;
    const event: PermissionCovered = { requestId: ask.requestId, ask, scopeLabel: scopeLabel(scope), at };
    if (ask.toolCallId !== undefined) event.toolCallId = ask.toolCallId;
    this.emitter.emit('covered', event);
  }

  private finishDenyOpen(request: OpenRequest, reason: DenyOpenReason): void {
    this.finish(request, { type: 'deny', by: 'plugin', feedback: DENY_OPEN_FEEDBACK[reason] },
      { outcome: DENY_OPEN_OUTCOME[reason] }, `denied by plugin (${reason})`);
  }

  private finish(
    request: OpenRequest,
    result: BrokerResult,
    resolved: Omit<PermissionResolved, 'requestId' | 'toolCallId'>,
    logOutcome: string,
  ): void {
    this.open.delete(request.requestId);
    this.logDecision(request.ask, logOutcome, request.openedAt);
    request.resolve(result);
    const event: PermissionResolved = { requestId: request.requestId, ...resolved };
    if (request.ask.toolCallId !== undefined) event.toolCallId = request.ask.toolCallId;
    this.emitter.emit('resolved', event);
  }

  private logDecision(ask: PermissionAsk, outcome: string, openedAt: number): void {
    const waited = Math.max(0, Math.round(this.options.now() - openedAt));
    this.options.log.info(`Decision: ${describe(ask)} → ${outcome} after ${waited} ms`);
  }

  private logArgs(ask: PermissionAsk): void {
    if (ask.args === undefined) return;
    // A plugin tool's arguments can hold note text (a write's new text): never logged.
    if (this.options.rules.lookup(ask.toolName)) {
      this.options.log.debug(`Arguments: ${describe(ask)} ${PLUGIN_ARGS_NOT_LOGGED}`);
      return;
    }
    // A sub-agent start's prompt and description can quote notes: logged as lengths, as in chat-session.
    const args = ask.kind === 'hook' && SUBAGENT_PROMPT_TOOLS.has(ask.toolName) ? subagentArguments(ask.args) : ask.args;
    let text: string;
    try {
      // Redact before cutting: a token cut short no longer matches the logger's patterns.
      text = redactText(JSON.stringify(redactValue(args)) ?? String(args));
    } catch {
      text = '[unformattable arguments]';
    }
    this.options.log.debug(`Arguments: ${describe(ask)} ${text.slice(0, MAX_LOGGED_ARGS)}`);
  }
}

/** Kind, tool and MCP server; never arguments. */
function describe(ask: PermissionAsk): string {
  const server = ask.mcpServer ? ` [${ask.mcpServer}]` : '';
  return `${ask.kind} ${ask.toolName}${server}`;
}
