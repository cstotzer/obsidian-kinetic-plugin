// The transcript reducer (ADR 0019; chat-transcript design.md Decision 3).
// reduce(state, event) is pure: no clock, no DOM, no logger. Times come in on
// the events, and the caller logs the anomalies. The state is normalized
// (items by id, one ordered list per agent) and immutable, so the renderer
// can compare items by reference.

import type { TurnEvent } from '../../turn/events';
import type {
  NoticeItem, PermissionItem, ReasoningItem, ReplyStatus, SubagentItem, TextItem, ToolItem, TranscriptItem,
} from './items';
import { skillNameOf } from '../../permissions/skill-calls';
import { isSkillLoad } from './skill-row';
import { toolSummary } from './summary';
import {
  CHAT_CLOSED_WHILE_RUNNING, TURN_ENDED_WHILE_RUNNING, endingFields, endingFromCard, endingFromComplete, endingFromSubagentEnd, type EndingInfo,
} from './ending';
import { stripAnsi } from './ansi';
import { omit } from './omit';

/** The list of the main agent. Sub-agents' lists are keyed by their agentId. */
export const ROOT = '';

/** Live output kept per tool item; beyond it the middle is dropped (design.md Decision 5). */
export const LIVE_OUTPUT_MAX = 256 * 1024;

export interface TranscriptState {
  readonly byId: Readonly<Record<string, TranscriptItem>>;
  /** Item ids in order, per list: ROOT, or a sub-agent's agentId. */
  readonly lists: Readonly<Record<string, readonly string[]>>;
  /** The list each item is in. */
  readonly listOf: Readonly<Record<string, string>>;
  /** agentId → the id of its sub-agent item. */
  readonly agents: Readonly<Record<string, string>>;
  /** The main agent's last non-empty intent. */
  readonly intent?: string;
  /** The main agent's context use, from its last report. */
  readonly context?: { currentTokens: number; tokenLimit: number };
  /** Tokens of every model call of the reply, sub-agents included. */
  readonly tokens: { input: number; output: number };
  /** Model steps of the main agent. */
  readonly steps: number;
  /** The compaction notice that is still running. */
  readonly compactionId?: string;
  /** Counter for generated ids. */
  readonly seq: number;
}

export type Anomaly =
  | { kind: 'tool-without-start'; toolCallId: string; eventType: string }
  | { kind: 'agent-without-start'; agentId: string; eventType: string }
  | { kind: 'permission-without-request'; requestId: string }
  /** The CLI ended a call with `denied` (or no code) and no better source set its ending (tool-block-outcomes, Decision 8). */
  | { kind: 'unknown-ending'; toolCallId: string; code: string };

export interface ReduceResult {
  state: TranscriptState;
  /** Ids of the items that were added or changed. */
  changed: string[];
  anomalies: Anomaly[];
}

export function emptyTranscript(): TranscriptState {
  return { byId: {}, lists: { [ROOT]: [] }, listOf: {}, agents: {}, tokens: { input: 0, output: 0 }, steps: 0, seq: 0 };
}

/** A small mutable builder over the immutable state, used inside one reduce call. */
class Draft {
  byId: Record<string, TranscriptItem>;
  lists: Record<string, readonly string[]>;
  listOf: Record<string, string>;
  agents: Record<string, string>;
  rest: Omit<TranscriptState, 'byId' | 'lists' | 'listOf' | 'agents'>;
  readonly changed: string[] = [];
  readonly anomalies: Anomaly[] = [];
  private copiedById = false;
  private copiedLists = false;
  private copiedListOf = false;
  private copiedAgents = false;

  constructor(private readonly base: TranscriptState) {
    this.byId = base.byId as Record<string, TranscriptItem>;
    this.lists = base.lists as Record<string, readonly string[]>;
    this.listOf = base.listOf as Record<string, string>;
    this.agents = base.agents as Record<string, string>;
    this.rest = omit(base, ['byId', 'lists', 'listOf', 'agents']);
  }

  get(id: string): TranscriptItem | undefined {
    return Object.prototype.hasOwnProperty.call(this.byId, id) ? this.byId[id] : undefined;
  }

  nextId(prefix: string): string {
    const seq = this.rest.seq + 1;
    this.rest = { ...this.rest, seq };
    return `${prefix}-${seq}`;
  }

  put(item: TranscriptItem): void {
    if (!this.copiedById) { this.byId = { ...this.byId }; this.copiedById = true; }
    this.byId[item.id] = item;
    if (!this.changed.includes(item.id)) this.changed.push(item.id);
  }

  /** Adds a new item at the end of `list`. */
  add(item: TranscriptItem, list: string): void {
    this.put(item);
    if (!this.copiedLists) { this.lists = { ...this.lists }; this.copiedLists = true; }
    this.lists[list] = [...(this.lists[list] ?? []), item.id];
    if (!this.copiedListOf) { this.listOf = { ...this.listOf }; this.copiedListOf = true; }
    this.listOf[item.id] = list;
  }

  /** Adds a new item to `list` right after the item `afterId` (at the end when it is not in the list). */
  insertAfter(item: TranscriptItem, list: string, afterId: string): void {
    const current = this.lists[list] ?? [];
    const at = current.indexOf(afterId);
    if (at < 0) {
      this.add(item, list);
      return;
    }
    this.put(item);
    if (!this.copiedLists) { this.lists = { ...this.lists }; this.copiedLists = true; }
    this.lists[list] = [...current.slice(0, at + 1), item.id, ...current.slice(at + 1)];
    if (!this.copiedListOf) { this.listOf = { ...this.listOf }; this.copiedListOf = true; }
    this.listOf[item.id] = list;
  }

  setAgent(agentId: string, itemId: string): void {
    if (!this.copiedAgents) { this.agents = { ...this.agents }; this.copiedAgents = true; }
    this.agents[agentId] = itemId;
    if (!this.copiedLists) { this.lists = { ...this.lists }; this.copiedLists = true; }
    if (!this.lists[agentId]) this.lists[agentId] = [];
  }

  result(): ReduceResult {
    const state: TranscriptState = { ...this.rest, byId: this.byId, lists: this.lists, listOf: this.listOf, agents: this.agents };
    return { state: this.changed.length || state !== this.base ? state : this.base, changed: this.changed, anomalies: this.anomalies };
  }
}

/** A card's sub-agent label is cut here. */
export const SUBAGENT_LABEL_MAX = 80;

/** The sub-agent's name, and its description when there is one, cut to SUBAGENT_LABEL_MAX characters. */
export function subagentLabel(item: SubagentItem): string {
  const label = item.description ? `${item.name}: ${item.description}` : item.name;
  return label.length > SUBAGENT_LABEL_MAX ? `${label.slice(0, SUBAGENT_LABEL_MAX - 1)}…` : label;
}

/** The list an event's items go into; creates a sub-agent block for an agent seen without its start. */
function listFor(draft: Draft, event: TurnEvent): string {
  const agentId = event.agentId;
  if (!agentId) return ROOT;
  if (!draft.agents[agentId]) {
    const id = `agent-${agentId}`;
    const item: SubagentItem = { kind: 'subagent', id, agentId, name: 'agent', status: 'running', items: [], startedAt: event.at };
    draft.add(item, ROOT);
    draft.setAgent(agentId, id);
    draft.anomalies.push({ kind: 'agent-without-start', agentId, eventType: event.type });
  }
  return agentId;
}

/** The text item for a message id; an empty id continues the list's last streaming text item. */
function textItem(draft: Draft, event: TurnEvent, messageId: string): TextItem {
  const list = listFor(draft, event);
  if (!messageId) {
    const ids = draft.lists[list] ?? [];
    const last = ids.length ? draft.get(ids[ids.length - 1]) : undefined;
    if (last?.kind === 'text' && last.streaming) return last;
  }
  const id = messageId || draft.nextId('text');
  const existing = draft.get(id);
  if (existing?.kind === 'text') return existing;
  const item: TextItem = { kind: 'text', id, markdown: '', streaming: true, at: event.at };
  draft.add(item, list);
  return item;
}

function reasoningItem(draft: Draft, event: TurnEvent, reasoningId: string): ReasoningItem {
  const id = reasoningId || `reasoning-${event.agentId ?? 'main'}`;
  const existing = draft.get(id);
  if (existing?.kind === 'reasoning') return existing;
  const item: ReasoningItem = { kind: 'reasoning', id, text: '', firstAt: event.at, lastAt: event.at, done: false };
  draft.add(item, listFor(draft, event));
  return item;
}

/** The tool item for a call id; an event for an unknown call creates it (an anomaly unless it is the start). */
function toolItem(draft: Draft, event: TurnEvent, toolCallId: string): ToolItem | SubagentItem {
  const existing = draft.get(toolCallId);
  if (existing && (existing.kind === 'tool' || existing.kind === 'subagent')) return existing;
  if (event.type !== 'tool-start') draft.anomalies.push({ kind: 'tool-without-start', toolCallId, eventType: event.type });
  const item: ToolItem = { kind: 'tool', id: toolCallId, name: 'tool', status: 'running', summary: 'tool', startedAt: event.at };
  draft.add(item, listFor(draft, event));
  return item;
}

/** The item with `info` as its ending; `status` follows the ending (Decision 2). */
function withEnding<T extends ToolItem | SubagentItem>(item: T, info: EndingInfo): T {
  return { ...omit(item, ['ending', 'endingReason', 'endingDetail']), ...endingFields(info) } as T;
}

function appendCapped(current: string | undefined, text: string): string {
  const joined = (current ?? '') + text;
  if (joined.length <= LIVE_OUTPUT_MAX) return joined;
  const half = Math.floor(LIVE_OUTPUT_MAX / 2);
  const dropped = joined.length - 2 * half;
  return `${joined.slice(0, half)}\n… ${dropped} characters dropped …\n${joined.slice(-half)}`;
}

/** Applies one event. Pure: the same state and event always give the same result. */
export function reduce(state: TranscriptState, event: TurnEvent): ReduceResult {
  const draft = new Draft(state);
  switch (event.type) {
    case 'message-start':
      textItem(draft, event, event.messageId);
      break;
    case 'message-delta': {
      if (!event.delta) break;
      const item = textItem(draft, event, event.messageId);
      draft.put({ ...item, markdown: item.markdown + event.delta });
      break;
    }
    case 'message': {
      const existing = event.messageId ? draft.get(event.messageId) : undefined;
      // A message that only requests tools has no text: no item.
      if (!event.content && !existing) break;
      const item = textItem(draft, event, event.messageId);
      draft.put({ ...item, markdown: event.content || item.markdown, streaming: false });
      break;
    }
    case 'reasoning-delta': {
      // Reasoning without readable text (some models send it encrypted) is not shown.
      if (!event.delta) break;
      const item = reasoningItem(draft, event, event.reasoningId);
      draft.put({ ...item, text: item.text + event.delta, lastAt: event.at });
      break;
    }
    case 'reasoning': {
      const known = draft.get(event.reasoningId || `reasoning-${event.agentId ?? 'main'}`);
      if (!event.content && known?.kind !== 'reasoning') break;
      const item = reasoningItem(draft, event, event.reasoningId);
      // Without deltas the reasoning has no duration of its own.
      const hadDeltas = item.text.length > 0;
      draft.put({ ...item, text: event.content || item.text, done: true, ...(hadDeltas ? {} : { firstAt: event.at, lastAt: event.at }) });
      break;
    }
    case 'intent':
      if (!event.agentId && event.text.trim()) draft.rest = { ...draft.rest, intent: event.text.trim() };
      break;
    case 'context':
      if (!event.agentId) draft.rest = { ...draft.rest, context: { currentTokens: event.currentTokens, tokenLimit: event.tokenLimit } };
      break;
    case 'usage':
      draft.rest = {
        ...draft.rest,
        tokens: {
          input: draft.rest.tokens.input + (event.inputTokens ?? 0),
          output: draft.rest.tokens.output + (event.outputTokens ?? 0),
        },
      };
      break;
    case 'step-start':
      if (!event.agentId) draft.rest = { ...draft.rest, steps: draft.rest.steps + 1 };
      break;
    case 'tool-start': {
      const item = toolItem(draft, event, event.toolCallId);
      if (item.kind !== 'tool') break;
      if (isSkillLoad({ ...item, name: event.toolName, ...(event.mcpServer ? { mcpServer: event.mcpServer } : {}) })) {
        const skill = skillNameOf(event.arguments);
        draft.put({ ...item, name: event.toolName, summary: skill ?? event.toolName, ...(skill !== null ? { mainArg: skill } : {}), startedAt: event.at });
        break;
      }
      const { summary, mainArg, mainArgIsPath, argsText } = toolSummary(event);
      draft.put({
        ...item,
        name: event.toolName,
        summary,
        ...(event.title ? { title: event.title } : {}),
        ...(event.mcpServer ? { mcpServer: event.mcpServer } : {}),
        ...(mainArg !== undefined ? { mainArg } : {}),
        ...(mainArgIsPath ? { mainArgIsPath } : {}),
        ...(argsText !== undefined ? { argsText } : {}),
        startedAt: event.at,
      });
      break;
    }
    case 'tool-progress': {
      const item = toolItem(draft, event, event.toolCallId);
      if (item.kind === 'tool') draft.put({ ...item, progress: event.message });
      break;
    }
    case 'tool-output': {
      const item = toolItem(draft, event, event.toolCallId);
      if (item.kind === 'tool' && !isSkillLoad(item)) draft.put({ ...item, output: appendCapped(item.output, stripAnsi(event.text)) });
      break;
    }
    case 'tool-complete': {
      const item = toolItem(draft, event, event.toolCallId);
      // The CLI's code is the fallback: an ending set by a better source stays (Decision 4).
      const fallback = item.ending === undefined ? endingFromComplete(event) : null;
      if (item.kind === 'subagent') {
        // The task call's own result arrives after the sub-agent's end; keep the block's status.
        const ended = fallback && item.status === 'running' ? withEnding(item, fallback.info) : item;
        draft.put({ ...ended, endedAt: item.endedAt ?? event.at });
        break;
      }
      if (fallback?.unknown) draft.anomalies.push({ kind: 'unknown-ending', toolCallId: item.id, code: event.errorCode ?? '' });
      // A skill load's result holds the skill's text: none of it is kept (skill-tool).
      const skill = isSkillLoad(item);
      const output = skill ? undefined : event.output !== undefined ? capped(stripAnsi(event.output)) : item.output;
      draft.put({
        ...(fallback ? withEnding(item, fallback.info) : item),
        ...(output !== undefined ? { output } : {}),
        ...(!skill && event.detail !== undefined ? { detail: capped(stripAnsi(event.detail)) } : {}),
        ...(event.errorMessage !== undefined ? { error: event.errorMessage } : {}),
        endedAt: event.at,
      });
      break;
    }
    case 'tool-ending': {
      // A strong source (the broker, a plugin tool's result): it replaces a fallback.
      const item = toolItem(draft, event, event.toolCallId);
      draft.put(withEnding(item, { ending: event.ending, reason: event.reason, ...(event.detail !== undefined ? { detail: event.detail } : {}) }));
      break;
    }
    case 'subagent-start': {
      const existing = draft.get(event.toolCallId);
      const base = {
        kind: 'subagent' as const,
        agentId: event.childAgentId,
        name: event.displayName || event.name,
        ...(event.description ? { description: event.description } : {}),
        status: 'running' as const,
        items: [],
      };
      if (existing && (existing.kind === 'tool' || existing.kind === 'subagent')) {
        // The task call's block becomes the sub-agent's block, in the same place.
        draft.put({ ...base, id: existing.id, startedAt: existing.startedAt });
        draft.setAgent(event.childAgentId, existing.id);
      } else {
        const id = event.toolCallId || draft.nextId('subagent');
        draft.add({ ...base, id, startedAt: event.at }, listFor(draft, { ...event, agentId: undefined }));
        draft.setAgent(event.childAgentId, id);
      }
      break;
    }
    case 'subagent-end': {
      const existing = draft.get(event.toolCallId);
      if (!existing || existing.kind !== 'subagent') {
        draft.anomalies.push({ kind: 'tool-without-start', toolCallId: event.toolCallId, eventType: event.type });
        break;
      }
      draft.put({
        ...withEnding(existing, endingFromSubagentEnd(event.outcome, event.error)),
        ...(event.error ? { error: event.error } : {}),
        ...(event.toolCalls !== undefined ? { toolCalls: event.toolCalls } : {}),
        endedAt: event.durationMs !== undefined ? existing.startedAt + event.durationMs : event.at,
      });
      break;
    }
    case 'compaction': {
      if (event.phase === 'start') {
        const id = draft.nextId('compaction');
        const item: NoticeItem = { kind: 'notice', id, notice: 'compaction', text: 'Compacting the conversation…', at: event.at };
        draft.add(item, ROOT);
        draft.rest = { ...draft.rest, compactionId: id };
      } else {
        const text = event.success === false ? 'Compacting the conversation failed' : 'Conversation compacted';
        const running = draft.rest.compactionId ? draft.get(draft.rest.compactionId) : undefined;
        if (running?.kind === 'notice') {
          draft.put({ ...running, text });
        } else {
          draft.add({ kind: 'notice', id: draft.nextId('compaction'), notice: 'compaction', text, at: event.at }, ROOT);
        }
        draft.rest = omit(draft.rest, ['compactionId']);
      }
      break;
    }
    case 'permission-request':
    case 'permission-covered': {
      if (draft.get(event.requestId)) break;
      const { card } = event;
      const isCovered = event.type === 'permission-covered';
      const item: PermissionItem = {
        kind: 'permission',
        id: event.requestId,
        ...(event.toolCallId !== undefined ? { toolCallId: event.toolCallId } : {}),
        state: isCovered ? 'allowed-by-session' : 'open',
        requestKind: card.requestKind,
        toolName: card.toolName,
        ...(card.toolTitle !== undefined ? { toolTitle: card.toolTitle } : {}),
        ...(card.mcpServer !== undefined ? { mcpServer: card.mcpServer } : {}),
        ...(card.readOnlyHint !== undefined ? { readOnlyHint: card.readOnlyHint } : {}),
        ...(card.mainArg !== undefined ? { mainArg: card.mainArg } : {}),
        ...(card.argsText !== undefined ? { argsText: card.argsText } : {}),
        ...(card.reason !== undefined ? { reason: card.reason } : {}),
        ...(isCovered ? { sessionScopeLabel: event.scopeLabel } : event.sessionScope ? { sessionScopeLabel: event.sessionScope.label } : {}),
        openedAt: event.at,
        // A covered call is allowed when it shows (task 5.5).
        ...(isCovered ? { resolvedAt: event.at } : {}),
      };
      // Right below its call's block, in whichever list that block is in (the
      // CLI's requests carry no agentId, design.md Decision 6); else at the end
      // of the event's list.
      const call = event.toolCallId ? draft.get(event.toolCallId) : undefined;
      const list = call && (call.kind === 'tool' || call.kind === 'subagent') ? draft.listOf[call.id] ?? ROOT : listFor(draft, event);
      // A card in a sub-agent's list names that sub-agent (tool-permissions, vault-write-tools Decision 7).
      const owner = list === ROOT ? undefined : draft.get(draft.agents[list] ?? '');
      if (owner?.kind === 'subagent') item.subagentLabel = subagentLabel(owner);
      if (call && (call.kind === 'tool' || call.kind === 'subagent')) {
        draft.insertAfter(item, list, call.id);
      } else {
        draft.add(item, list);
      }
      break;
    }
    case 'permission-resolved': {
      const item = draft.get(event.requestId);
      if (item?.kind !== 'permission') {
        draft.anomalies.push({ kind: 'permission-without-request', requestId: event.requestId });
        break;
      }
      draft.put({
        ...item,
        state: event.outcome,
        ...(event.comment !== undefined ? { comment: event.comment } : {}),
        ...(event.scopeLabel !== undefined ? { sessionScopeLabel: event.scopeLabel } : {}),
        resolvedAt: event.at,
      });
      // The card's answer sets its call's ending (Decision 4); an allow leaves it to the tool.
      const info = endingFromCard(event.outcome, event.comment);
      const call = event.toolCallId ? draft.get(event.toolCallId) : undefined;
      if (info && call && (call.kind === 'tool' || call.kind === 'subagent')) draft.put(withEnding(call, info));
      break;
    }
    case 'session-not-resumed':
      // conversation-resume (design.md Decision 5): sent before the turn's own events; shown as a divider (resume-dividers).
      draft.add({ kind: 'notice', id: draft.nextId('notice'), notice: 'not-resumed', text: NOT_RESUMED_TEXT, at: event.at }, ROOT);
      break;
    case 'session-resumed':
      // resume-dividers (design.md Decision 1): sent before the turn's own events; shown as a divider.
      draft.add({ kind: 'notice', id: draft.nextId('notice'), notice: 'resumed', text: RESUMED_TEXT, at: event.at }, ROOT);
      break;
    case 'activity':
    case 'user-turn':
    case 'todos-changed':
    case 'error':
    case 'idle':
      break;
  }
  return draft.result();
}

function capped(text: string): string {
  return text.length > LIVE_OUTPUT_MAX ? appendCapped('', text) : text;
}

export interface ReplyOutcome {
  status: ReplyStatus;
  error?: string;
  /** Why a cancelled reply was cancelled, when it says more than "stopped": the chat view closed. */
  cause?: 'chat-closed';
}

/** The line a reply starts with when the conversation's session could not be resumed (conversation-resume). */
export const NOT_RESUMED_TEXT = 'Copilot no longer has the earlier turns of this conversation';

/** The label of the divider a reply starts with when it resumed the conversation's session (resume-dividers). */
export const RESUMED_TEXT = 'Resumed';

/** The note a reply ends with, by how it ended; none for a completed reply. */
export function outcomeNotice(outcome: ReplyOutcome): { notice: NoticeItem['notice']; text: string } | null {
  switch (outcome.status) {
    case 'completed':
      return null;
    case 'cancelled':
      return { notice: 'cancelled', text: 'Cancelled' };
    case 'failed':
      return { notice: 'error', text: `Error: ${outcome.error ?? 'Unknown error'}` };
    case 'inactive':
      return { notice: 'inactive', text: `Error: ${outcome.error ?? 'Copilot did not respond'}` };
    case 'stopped-unexpectedly':
      return { notice: 'stopped-unexpectedly', text: outcome.error ?? 'Copilot stopped unexpectedly' };
    case 'interrupted':
      return { notice: 'interrupted', text: 'The reply was interrupted' };
  }
}

/**
 * Ends the reply: running tools and sub-agents become cancelled ("cancelled: turn stopped"), streaming text
 * and reasoning end, and the note for how the turn ended is appended.
 */
export function finish(state: TranscriptState, outcome: ReplyOutcome, at: number): ReduceResult {
  const draft = new Draft(state);
  const leftRunning = outcome.cause === 'chat-closed' ? CHAT_CLOSED_WHILE_RUNNING : TURN_ENDED_WHILE_RUNNING;
  for (const item of Object.values(state.byId)) {
    if ((item.kind === 'tool' || item.kind === 'subagent') && item.status === 'running') {
      const ended = item.ending === undefined ? withEnding(item, leftRunning) : { ...item, status: 'stopped' as const };
      draft.put({ ...ended, endedAt: item.endedAt ?? at });
    } else if (item.kind === 'text' && item.streaming) {
      draft.put({ ...item, streaming: false });
    } else if (item.kind === 'reasoning' && !item.done) {
      draft.put({ ...item, done: true });
    }
  }
  const note = outcomeNotice(outcome);
  if (note) draft.add({ kind: 'notice', id: draft.nextId('notice'), notice: note.notice, text: note.text, at }, ROOT);
  return draft.result();
}

/** Adds a finished text item at the end of the main list (the final message when no text event arrived). */
export function addText(state: TranscriptState, markdown: string, at: number): ReduceResult {
  const draft = new Draft(state);
  draft.add({ kind: 'text', id: draft.nextId('text'), markdown, streaming: false, at }, ROOT);
  return draft.result();
}

/** The items of one list, in order. */
export function listItems(state: TranscriptState, list: string = ROOT): TranscriptItem[] {
  return (state.lists[list] ?? []).map((id) => state.byId[id]).filter((item): item is TranscriptItem => item !== undefined);
}

/** The whole transcript as a tree: each sub-agent item with its own items. */
export function transcriptTree(state: TranscriptState, list: string = ROOT): TranscriptItem[] {
  return listItems(state, list).map((item) =>
    item.kind === 'subagent' ? { ...item, items: transcriptTree(state, item.agentId) } : item,
  );
}

/** Counts of the reply's tool calls (sub-agents included) and of the denied ones. */
export function toolCounts(state: TranscriptState): { tools: number; denied: number } {
  let tools = 0;
  let denied = 0;
  for (const item of Object.values(state.byId)) {
    if (item.kind === 'tool' || item.kind === 'subagent') tools++;
    if (item.kind === 'tool' && item.status === 'denied') denied++;
  }
  return { tools, denied };
}
