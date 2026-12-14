// The CopilotSession port on the SDK's session (chat-transcript, design.md
// Decisions 1, 2 and 8). mapSessionEvent() is the one place that reads SDK
// session events: it maps each to a core TurnEvent, or to null when the
// transcript does not use it. SdkSession delivers a dropped event as
// `activity`, so the turn's inactivity rule still sees every CLI event, and
// logs each dropped type once per session at debug. It also passes its
// permission broker's opened/resolved/covered events to the listeners as
// `permission-request`/`permission-resolved`/`permission-covered`
// (tool-permissions, Decision 6). The broker's `ended` events and the plugin
// tools' endings sink reach them as `tool-ending` (tool-block-outcomes,
// Decision 4).

import type { CopilotSession as SdkCopilotSession, SessionEvent } from '@microsoft/copilot-sdk';
import type { Log } from '../../core/diagnostics/logger';
import type { PermissionBroker, PermissionCovered, PermissionEnded, PermissionOpened, PermissionResolved } from '../../core/permissions/broker';
import { toCardData } from '../../core/permissions/card';
import type { DenyOpenReason, PermissionAnswer } from '../../core/permissions/types';
import { TodosUnavailable, type CopilotSession, type RewindAnswer, type TodoItem , type SkillInvocation } from '../../core/ports/copilot-session';
import type { TurnEvent, TurnEventBody } from '../../core/turn/events';
import type { EndingsSink, PluginToolEnding } from './plugin-tools';

/** An SDK event as it arrives: the CLI also sends types outside the SDK's union (`model.*`). */
type IncomingEvent = SessionEvent | { type: string; data?: unknown; agentId?: string; timestamp?: string; id?: string };

type Data = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const obj = (value: unknown): Data => (value !== null && typeof value === 'object' ? (value as Data) : {});

/** The event's time: the CLI's timestamp, else the receive time. */
function eventTime(event: IncomingEvent, now: () => number): number {
  const parsed = typeof event.timestamp === 'string' ? Date.parse(event.timestamp) : NaN;
  return Number.isFinite(parsed) ? parsed : now();
}

/** The body of the core event for one SDK event, or null when it is not mapped. */
function mapBody(type: string, data: Data, fromSubAgent: boolean): TurnEventBody | null {
  switch (type) {
    case 'assistant.turn_start':
      return { type: 'step-start', stepId: str(data.turnId) ?? '' };
    case 'assistant.message_start':
      return { type: 'message-start', messageId: str(data.messageId) ?? '', ...optional('phase', str(data.phase)) };
    case 'assistant.message_delta':
      return { type: 'message-delta', messageId: str(data.messageId) ?? '', delta: str(data.deltaContent) ?? '' };
    case 'assistant.message': {
      const outputTokens = num(data.outputTokens);
      return {
        type: 'message',
        messageId: str(data.messageId) ?? '',
        content: str(data.content) ?? '',
        ...(outputTokens !== undefined ? { outputTokens } : {}),
        ...optional('phase', str(data.phase)),
      };
    }
    case 'assistant.reasoning_delta':
      return { type: 'reasoning-delta', reasoningId: str(data.reasoningId) ?? '', delta: str(data.deltaContent) ?? '' };
    case 'assistant.reasoning':
      return { type: 'reasoning', reasoningId: str(data.reasoningId) ?? '', content: str(data.content) ?? '' };
    case 'assistant.intent':
      return { type: 'intent', text: str(data.intent) ?? '' };
    case 'assistant.usage':
      return {
        type: 'usage',
        ...optional('model', str(data.model)),
        ...optional('inputTokens', num(data.inputTokens)),
        ...optional('outputTokens', num(data.outputTokens)),
        ...optional('durationMs', num(data.duration)),
      };
    case 'session.usage_info': {
      const currentTokens = num(data.currentTokens);
      const tokenLimit = num(data.tokenLimit);
      return currentTokens !== undefined && tokenLimit !== undefined && tokenLimit > 0
        ? { type: 'context', currentTokens, tokenLimit }
        : null;
    }
    case 'tool.execution_start':
      return {
        type: 'tool-start',
        toolCallId: str(data.toolCallId) ?? '',
        toolName: str(data.toolName) ?? 'tool',
        ...optional('title', str(data.toolTitle)),
        ...(data.arguments !== undefined ? { arguments: data.arguments } : {}),
        ...optional('mcpServer', str(data.mcpServerDisplayName) ?? str(data.mcpServerName)),
        ...optional('mcpTool', str(data.mcpToolName)),
        ...(typeof data.readOnly === 'boolean' ? { readOnly: data.readOnly } : {}),
        ...optional('command', str(obj(data.shellToolInfo).displayCommand)),
      };
    case 'tool.execution_progress':
      return { type: 'tool-progress', toolCallId: str(data.toolCallId) ?? '', message: str(data.progressMessage) ?? '' };
    case 'tool.shell_output':
      return { type: 'tool-output', toolCallId: str(data.toolCallId) ?? '', text: str(data.text) ?? '' };
    case 'tool.execution_complete': {
      const result = obj(data.result);
      const error = obj(data.error);
      return {
        type: 'tool-complete',
        toolCallId: str(data.toolCallId) ?? '',
        success: data.success === true,
        ...optional('output', str(result.content)),
        ...optional('detail', str(result.detailedContent)),
        ...optional('errorCode', str(error.code)),
        ...optional('errorMessage', str(error.message)),
      };
    }
    case 'subagent.completed':
    case 'subagent.failed':
      return {
        type: 'subagent-end',
        toolCallId: str(data.toolCallId) ?? '',
        outcome: type === 'subagent.failed' ? 'failed' : data.cancelled === true ? 'cancelled' : 'completed',
        ...optional('error', str(data.error)),
        ...optional('durationMs', num(data.durationMs)),
        ...optional('toolCalls', num(data.totalToolCalls)),
      };
    case 'session.compaction_start':
      return { type: 'compaction', phase: 'start' };
    case 'session.compaction_complete':
      return { type: 'compaction', phase: 'end', ...(typeof data.success === 'boolean' ? { success: data.success } : {}) };
    case 'session.todos_changed':
      return fromSubAgent ? null : { type: 'todos-changed' };
    // The turn's end belongs to the main agent; a sub-agent's never ends the turn.
    case 'session.error':
      return fromSubAgent ? null : {
        type: 'error',
        message: str(data.message) ?? 'Unknown error',
        ...optional('errorType', nonEmpty(str(data.errorType))),
        ...optional('errorCode', nonEmpty(str(data.errorCode))),
      };
    case 'session.idle':
      return fromSubAgent ? null : { type: 'idle' };
    // The transcript's row comes from the `skill` tool call (skill-tool, D5); this is logged by SdkSession.
    case 'skill.invoked':
      return { type: 'activity' };
    default:
      return null;
  }
}

/** `value` when it is a non-empty string. */
function nonEmpty(value: string | undefined): string | undefined {
  return value ? value : undefined;
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

/**
 * Maps one SDK session event to a core TurnEvent, or null when the transcript
 * does not use it (the table in chat-transcript design.md, Decision 2).
 */
export function mapSessionEvent(event: IncomingEvent, now: () => number = Date.now): TurnEvent | null {
  const at = eventTime(event, now);
  const data = obj((event as { data?: unknown }).data);
  const agentId = typeof event.agentId === 'string' && event.agentId ? event.agentId : undefined;

  // subagent.started carries the new sub-agent's id as its agentId; it belongs
  // where its `task` tool call is, not inside the sub-agent.
  if (event.type === 'subagent.started') {
    if (!agentId) return null;
    return {
      at,
      type: 'subagent-start',
      toolCallId: str(data.toolCallId) ?? '',
      childAgentId: agentId,
      name: str(data.agentName) ?? 'agent',
      ...optional('displayName', str(data.agentDisplayName)),
      ...optional('description', str(data.agentDescription)),
    };
  }
  // The main agent's user.message is where the turn's prompt sits in the session's history (message-edit, Decision 2).
  // A sub-agent's stays unmapped; so does one without an id.
  if (event.type === 'user.message') {
    const eventId = str((event as { id?: unknown }).id);
    if (agentId || !eventId) return null;
    return { at, type: 'user-turn', eventId };
  }
  // A sub-agent's end event also carries its own id; it updates the block where the task call is.
  const body = mapBody(event.type, data, agentId !== undefined && !event.type.startsWith('subagent.'));
  if (!body) return null;
  if (event.type.startsWith('subagent.')) return { at, ...body };
  return { at, ...(agentId ? { agentId } : {}), ...body };
}

/** The SDK session behind the port, as far as SdkSession uses it. */
export type SdkSessionLike = Pick<SdkCopilotSession, 'sessionId' | 'send' | 'on' | 'abort' | 'disconnect'> & {
  rpc: {
    plan: { readSqlTodosWithDependencies(): Promise<unknown> };
    /** Experimental (message-edit): conversation mode only. */
    history: { rewind(params: { eventId: string; mode: 'conversation' }): Promise<unknown> };
    /** Experimental (vault-skills): lists the provider's skills again. */
    skills: { reload(): Promise<unknown> };
    /** Experimental (vault-skills): runs a `/` command; for a skill it gives the prompt that runs it. */
    commands: { invoke(params: { name: string; input?: string }): Promise<unknown> };
  };
};

const TODO_STATUSES = new Set(['pending', 'in_progress', 'done']);

/** Checks the experimental todo read's answer; anything unexpected is TodosUnavailable. */
export function readTodoRows(answer: unknown): TodoItem[] {
  const rows = obj(answer).rows;
  if (!Array.isArray(rows)) {
    throw new TodosUnavailable(`unexpected answer (keys: ${Object.keys(obj(answer)).join(', ') || 'none'})`);
  }
  return rows.map((row: unknown) => {
    const r = obj(row);
    const id = str(r.id);
    const title = str(r.title);
    if (id === undefined || title === undefined) {
      throw new TodosUnavailable(`unexpected row (keys: ${Object.keys(r).join(', ') || 'none'})`);
    }
    const status = str(r.status);
    return { id, title, status: status && TODO_STATUSES.has(status) ? (status as TodoItem['status']) : 'pending' };
  });
}

/** The CopilotSession port on one SDK session. */
export class SdkSession implements CopilotSession {
  private readonly dropped = new Set<string>();

  constructor(
    /** The SDK's session; only this adapter touches it. */
    readonly sdk: SdkSessionLike,
    private readonly log: Log,
    private readonly now: () => number = Date.now,
    /** The session's permission broker (tool-permissions); its requests reach the listeners as turn events. */
    private readonly broker: PermissionBroker | null = null,
    /** The session's plugin tool endings (tool-block-outcomes). */
    private readonly endings: EndingsSink | null = null,
  ) {}

  get id(): string {
    return this.sdk.sessionId;
  }

  /** Counts aborts: a turn stopped while the CLI was still making a skill's prompt sends nothing. */
  private aborts = 0;

  send(options: { prompt: string; skill?: SkillInvocation }): Promise<unknown> {
    return options.skill ? this.sendSkill(options.skill) : this.sdk.send({ prompt: options.prompt });
  }

  /**
   * A plain send of `/name input` does not run a skill (vault-skills, design.md D10): the CLI's command gives
   * the prompt, and the message's context blocks follow it.
   */
  private async sendSkill({ name, input, context }: SkillInvocation): Promise<unknown> {
    const aborts = this.aborts;
    const failed = new Error(`Copilot could not run the skill /${name}.`);
    let result: Record<string, unknown>;
    try {
      result = obj(await this.sdk.rpc.commands.invoke({ name, input }));
    } catch (error) {
      this.log.error('Skill command failed', { name, kind: 'rejected' }, error);
      throw failed;
    }
    const prompt = str(result.prompt);
    if (result.kind !== 'agent-prompt' || prompt === undefined) {
      this.log.error('Skill command failed', { name, kind: str(result.kind) ?? 'unknown' });
      throw failed;
    }
    if (aborts !== this.aborts) return undefined;
    return this.sdk.send({ prompt: context === '' ? prompt : `${prompt}\n\n${context}` });
  }

  on(handler: (event: TurnEvent) => void): () => void {
    const offPermissions = this.broker ? [
      this.broker.subscribe('opened', (opened) => handler(this.permissionRequest(opened))),
      this.broker.subscribe('resolved', (resolved) => handler(this.permissionResolved(resolved))),
      this.broker.subscribe('covered', (covered) => handler(this.permissionCovered(covered))),
      this.broker.subscribe('ended', (ended) => {
        // Without a tool call id there is no block to attach it to; the broker logged the decision.
        const event = this.brokerEnding(ended);
        if (event) handler(event);
      }),
    ] : [];
    if (this.endings) offPermissions.push(this.endings.subscribe((ending) => handler(this.pluginToolEnding(ending))));
    const offSdk = this.sdk.on((event: SessionEvent) => {
      const mapped = mapSessionEvent(event as IncomingEvent, this.now);
      if (event.type === 'skill.invoked') this.logSkillLoad(event as IncomingEvent);
      if (mapped) {
        handler(mapped);
        return;
      }
      if (!this.dropped.has(event.type)) {
        this.dropped.add(event.type);
        this.log.debug('Dropped SDK event type', { type: event.type });
      }
      handler({ type: 'activity', at: eventTime(event as IncomingEvent, this.now) });
    });
    return () => {
      offSdk();
      for (const off of offPermissions) off();
    };
  }

  /** A skill the CLI loaded, by the model or a `/name` run: never its text, arguments, tools or path. */
  private logSkillLoad(event: IncomingEvent): void {
    const data = obj((event as { data?: unknown }).data);
    const agent = nonEmpty(str((event as { agentId?: unknown }).agentId));
    this.log.debug('Skill loaded', { name: str(data.name), trigger: str(data.trigger), ...(agent !== undefined ? { agent } : {}) });
  }

  answerPermission(requestId: string, answer: PermissionAnswer): void {
    this.broker?.answer(requestId, answer);
  }

  denyOpenPermissions(reason: DenyOpenReason): void {
    this.broker?.denyOpen(reason);
  }

  /** The card's turn event; the PermissionAsk (with arguments) is never logged here. */
  private permissionRequest(opened: PermissionOpened): TurnEvent {
    return {
      type: 'permission-request',
      at: this.now(),
      ...(opened.ask.agentId !== undefined ? { agentId: opened.ask.agentId } : {}),
      requestId: opened.requestId,
      ...(opened.ask.toolCallId !== undefined ? { toolCallId: opened.ask.toolCallId } : {}),
      card: toCardData(opened),
      ...(opened.scopeLabel !== undefined ? { sessionScope: { label: opened.scopeLabel } } : {}),
    };
  }

  private permissionResolved(resolved: PermissionResolved): TurnEvent {
    return { type: 'permission-resolved', at: this.now(), ...resolved };
  }

  /** A covered call's one line; like a card, the PermissionAsk is never logged here. */
  private permissionCovered(covered: PermissionCovered): TurnEvent {
    return {
      type: 'permission-covered',
      at: this.now(),
      ...(covered.ask.agentId !== undefined ? { agentId: covered.ask.agentId } : {}),
      requestId: covered.requestId,
      ...(covered.toolCallId !== undefined ? { toolCallId: covered.toolCallId } : {}),
      card: toCardData({ requestId: covered.requestId, ask: covered.ask, openedAt: covered.at }),
      scopeLabel: covered.scopeLabel,
    };
  }

  private brokerEnding(ended: PermissionEnded): TurnEvent | null {
    if (!ended.toolCallId) return null;
    return {
      type: 'tool-ending',
      at: this.now(),
      toolCallId: ended.toolCallId,
      kind: ended.kind,
      ending: ended.ending,
      reason: ended.reason,
      reasonCode: ended.reasonCode,
      ...(ended.detail !== undefined ? { detail: ended.detail } : {}),
    };
  }

  private pluginToolEnding(ending: PluginToolEnding): TurnEvent {
    return {
      type: 'tool-ending',
      at: this.now(),
      toolCallId: ending.toolCallId,
      kind: 'custom-tool',
      ending: ending.info.ending,
      reason: ending.info.reason,
      reasonCode: ending.reasonCode,
      ...(ending.info.detail !== undefined ? { detail: ending.info.detail } : {}),
    };
  }

  abort(): Promise<void> {
    this.aborts++;
    return this.sdk.abort();
  }

  disconnect(): Promise<void> {
    return this.sdk.disconnect();
  }

  /** The experimental rewind in conversation mode; an answer in a shape the plugin does not know has outcome "unknown". */
  async rewindTo(eventId: string): Promise<RewindAnswer> {
    const answer = obj(await this.sdk.rpc.history.rewind({ eventId, mode: 'conversation' }));
    return {
      outcome: str(answer.outcome) ?? 'unknown',
      ...optional('eventsRemoved', num(answer.eventsRemoved)),
      ...optional('error', str(answer.error)),
    };
  }

  async reloadSkills(): Promise<void> {
    await this.sdk.rpc.skills.reload();
  }

  async readTodos(): Promise<TodoItem[]> {
    let answer: unknown;
    try {
      answer = await this.sdk.rpc.plan.readSqlTodosWithDependencies();
    } catch (error) {
      throw new TodosUnavailable(error instanceof Error ? error.message : String(error));
    }
    return readTodoRows(answer);
  }
}
