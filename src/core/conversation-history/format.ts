// File formats of the conversation store (conversation-store, design.md
// Decision 3): one file per conversation and a derived list (index.json).
// Validation lives here: malformed messages are dropped on their own, unknown
// keys are kept at every level, and a reply saved while it ran is shown as
// interrupted (chat-transcript design.md Decision 7).

import { ownMessages, type ChatMessage, type ChatThread, type ConversationData } from '../chat/types';
import type { ContextLabel } from '../vault-context/items';
import { isRecord } from '../settings/section';
import type { SavedItem } from '../chat/transcript/items';
import { outcomeNotice } from '../chat/transcript/reducer';
import { readSavedItems } from '../chat/transcript/saved';
import { conversationTitle } from './titles';

/** The conversation file format this plugin writes. Independent of SETTINGS_VERSION. */
export const CONVERSATION_FORMAT = 1;
/** The index.json format this plugin writes. */
export const INDEX_FORMAT = 1;

/** Why a conversation file is skipped on load (design.md Decision 6); `unreadable` comes from the storage. */
export type SkipReason = 'unreadable' | 'not-json' | 'invalid' | 'id-mismatch' | 'newer-format';

export type ParsedConversation =
  | { thread: ChatThread; newer?: true }
  | { skip: Exclude<SkipReason, 'unreadable'>; bytes?: number };

/** A Copilot session of a deleted conversation that is still to be deleted (conversation-delete, ADR 0027). */
export interface PendingSession {
  id: string;
  /** Failed delete attempts so far (not counting "Copilot is not running"). */
  attempts: number;
}

/** What the store needs from index.json: the current id, the listed ids in order, and the sessions still to delete (when any). */
export interface IndexContent {
  currentId: string | null;
  ids: string[];
  sessionsToDelete?: PendingSession[];
}

export type ParsedIndex =
  | { index: IndexContent; newer: boolean }
  | { invalid: 'not-json' | 'invalid' };

const ROLES = new Set(['user', 'assistant', 'system']);
const FILE_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** The file name of the list; a conversation cannot have it as its id. */
const INDEX_NAME = 'index';

export function isChatMessage(value: unknown): value is ChatMessage {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.role === 'string' && ROLES.has(value.role) &&
    typeof value.content === 'string' &&
    typeof value.timestamp === 'number' &&
    (value.streaming === undefined || typeof value.streaming === 'boolean')
  );
}

export function isChatThread(value: unknown): value is ChatThread {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    Array.isArray(value.messages) &&
    typeof value.model === 'string' &&
    typeof value.created === 'number' &&
    typeof value.updated === 'number' &&
    (value.contextFile === undefined || typeof value.contextFile === 'string')
  );
}

/** Whether `id` can be a conversation's file name. Every id the plugin creates (`Date.now()`) can. */
export function isFileId(id: string): boolean {
  return FILE_ID.test(id) && id !== INDEX_NAME;
}

/** Running blocks of a reply saved while it ran become stopped; streaming text ends. */
export function stopRunning(items: SavedItem[]): SavedItem[] {
  return items.map((item) => {
    if (item.kind === 'tool' && item.status === 'running') return { ...item, status: 'stopped' };
    if (item.kind === 'subagent') return { ...item, ...(item.status === 'running' ? { status: 'stopped' as const } : {}), items: stopRunning(item.items as SavedItem[]) };
    if (item.kind === 'text' && item.streaming) return { ...item, streaming: false };
    return item;
  });
}

const LABEL_KINDS: readonly unknown[] = ['note', 'selection'];
const LABEL_DELIVERIES: readonly unknown[] = ['inline', 'reference', 'unchanged', 'left-out'];

/** One stored context label, or null when it is malformed; a bad line range is dropped, the label stays. */
function readContextLabel(value: unknown): ContextLabel | null {
  if (!isRecord(value)) return null;
  const { kind, name, path, lines, delivery } = value;
  if (!LABEL_KINDS.includes(kind) || typeof name !== 'string' || typeof path !== 'string' || !LABEL_DELIVERIES.includes(delivery)) return null;
  const validLines = Array.isArray(lines) && lines.length === 2 && lines.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 1);
  return {
    kind: kind as ContextLabel['kind'],
    name,
    path,
    ...(validLines ? { lines: [lines[0], lines[1]] as [number, number] } : {}),
    delivery: delivery as ContextLabel['delivery'],
  };
}

/**
 * One stored message: its saved timeline read item by item (malformed items
 * dropped, unknown kinds kept), and a reply saved while it still ran shown as
 * interrupted (chat-transcript design.md Decision 7).
 */
export function readMessage(stored: ChatMessage): ChatMessage {
  const message: ChatMessage = { ...stored };
  if ('items' in message) {
    if (Array.isArray(message.items)) message.items = readSavedItems(message.items);
    else delete message.items;
  }
  // Where the message is in Copilot's session (message-edit): kept only with two non-empty strings; without it an edit resets Copilot's memory.
  if ('cli' in message) {
    const cli: unknown = message.cli;
    if (!(isRecord(cli) && typeof cli.sessionId === 'string' && cli.sessionId !== '' && typeof cli.eventId === 'string' && cli.eventId !== '')) delete message.cli;
  }
  // The labels of the context a user message carried (vault-context): only well-formed ones are kept; none left, no field.
  if ('context' in message) {
    const labels = Array.isArray(message.context) ? message.context.map(readContextLabel).filter((label): label is ContextLabel => label !== null) : [];
    if (labels.length > 0) message.context = labels;
    else delete message.context;
  }
  if ('turn' in message && !(isRecord(message.turn) && typeof message.turn.status === 'string')) delete message.turn;
  if (message.streaming === true && message.role === 'assistant') {
    const note = outcomeNotice({ status: 'interrupted' });
    const items = message.items ?? (message.content ? [{ kind: 'text' as const, id: `${message.id}-0`, markdown: message.content, streaming: false, at: message.timestamp }] : []);
    message.items = [
      ...stopRunning(items),
      ...(note ? [{ kind: 'notice' as const, id: `${message.id}-interrupted`, notice: note.notice, text: note.text, at: message.timestamp }] : []),
    ];
    message.turn = { ...(message.turn ?? {}), status: 'interrupted' };
    message.streaming = false;
  }
  return message;
}

/**
 * A system message (a command block) whose items were all malformed: dropped, the
 * other messages stay (chat-commands, "A block that cannot be read"). One that
 * never had items is kept as stored.
 */
function leftEmpty(stored: ChatMessage): boolean {
  if (stored.role !== 'system' || !Array.isArray(stored.items) || stored.items.length === 0) return false;
  return readSavedItems(stored.items).length === 0;
}

/** A stored conversation (a file, or a legacy one from data.json) as a valid ChatThread, or null. */
export function readThread(value: unknown): ChatThread | null {
  if (!isChatThread(value)) return null;
  const thread: ChatThread = { ...value, messages: value.messages.filter(isChatMessage).filter((stored) => !leftEmpty(stored)).map(readMessage) };
  if ('sessionIds' in thread) {
    if (Array.isArray(thread.sessionIds)) {
      thread.sessionIds = thread.sessionIds.filter((id): id is string => typeof id === 'string' && id !== '');
    } else {
      delete thread.sessionIds;
    }
  }
  // An edit reset Copilot's memory (message-edit): kept only as true.
  if ('newSessionNext' in thread && (thread.newSessionNext as unknown) !== true) delete thread.newSessionNext;
  // The name the user gave it (conversation-list): kept only as a string.
  if ('title' in thread && typeof thread.title !== 'string') delete thread.title;
  // The selected agent and the session that ran a note agent (agent-picker): kept only as non-empty strings; "Chat" is the absence.
  for (const key of ['agent', 'agentSession'] as const) {
    if (key in thread && !(typeof thread[key] === 'string' && thread[key] !== '')) delete thread[key];
  }
  if (thread.agent === 'chat') delete thread.agent;
  return thread;
}

/** A whole number of 1 or more; anything else counts as 1 (no version 0 exists). */
function readFormat(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : 1;
}

/** Parses one conversation file named `id`. Never throws, and never puts the file's text into the result. */
export function parseConversation(id: string, text: string): ParsedConversation {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's message quotes the text around the error: only the size is kept.
    return { skip: 'not-json', bytes: text.length };
  }
  if (!isRecord(value)) return { skip: 'invalid' };
  const { formatVersion, ...rest } = value;
  const newer = readFormat(formatVersion) > CONVERSATION_FORMAT;
  const thread = readThread(rest);
  if (!thread) return { skip: newer ? 'newer-format' : 'invalid' };
  if (thread.id !== id) return { skip: 'id-mismatch' };
  return newer ? { thread, newer: true } : { thread };
}

/** One conversation's file text, pretty-printed with 2 spaces like data.json. */
export function serializeConversation(thread: ChatThread): string {
  return JSON.stringify({ formatVersion: CONVERSATION_FORMAT, ...thread }, null, 2);
}

/** index.json's text for the conversations in memory: metadata and each title (conversation-list), no other message text. */
export function serializeIndex(data: ConversationData, sessionsToDelete: readonly PendingSession[] = []): string {
  return JSON.stringify({
    formatVersion: INDEX_FORMAT,
    currentId: data.currentThreadId,
    conversations: data.threads.map((thread) => ({
      id: thread.id,
      title: conversationTitle(thread),
      model: thread.model,
      created: thread.created,
      updated: thread.updated,
      messageCount: ownMessages(thread).length,
    })),
    // Only when some are waiting: older versions ignore the field (ADR 0027).
    ...(sessionsToDelete.length > 0 ? { sessionsToDelete: sessionsToDelete.map(({ id, attempts }) => ({ id, attempts })) } : {}),
  }, null, 2);
}

/** Parses index.json. A newer index gives only its current id. */
export function parseIndex(text: string): ParsedIndex {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { invalid: 'not-json' };
  }
  if (!isRecord(value)) return { invalid: 'invalid' };
  const currentId = typeof value.currentId === 'string' ? value.currentId : null;
  if (readFormat(value.formatVersion) > INDEX_FORMAT) return { index: { currentId, ids: [] }, newer: true };
  if (!Array.isArray(value.conversations)) return { invalid: 'invalid' };
  const ids = value.conversations
    .filter((entry): entry is { id: string } => isRecord(entry) && typeof entry.id === 'string')
    .map((entry) => entry.id);
  const pending = readPendingSessions(value.sessionsToDelete);
  return { index: { currentId, ids, ...(pending.length > 0 ? { sessionsToDelete: pending } : {}) }, newer: false };
}

/** The sessions still to delete; malformed entries and repeated ids are dropped. */
function readPendingSessions(value: unknown): PendingSession[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: PendingSession[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '' || seen.has(entry.id)) continue;
    const attempts = typeof entry.attempts === 'number' && Number.isInteger(entry.attempts) && entry.attempts >= 0 ? entry.attempts : 0;
    seen.add(entry.id);
    out.push({ id: entry.id, attempts });
  }
  return out;
}
