// The chat data: conversations (conversation-history, in the conversation
// store) and automatic note context (vault-context, in the plugin data). The
// chat default model moved to chat-session's own section in settings version 2.

import type { ContextLabel } from '../vault-context/items';
import type { ReplyStatus, SavedItem } from './transcript/items';

export type MessageRole = 'user' | 'assistant' | 'system';

/** How a reply's turn went (chat-transcript): its end, duration and tokens when known. */
export interface ReplyTurn {
  status: ReplyStatus;
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  /** The text: the user's prompt, or the reply's own text (what Copy and Insert use). */
  content: string;
  timestamp: number;
  streaming?: boolean;
  /** A reply's timeline in compact form (chat-transcript; settings version 3). */
  items?: SavedItem[];
  turn?: ReplyTurn;
  /** Where a user message is in Copilot's session, so an edit can rewind to it (message-edit, design.md Decision 2). */
  cli?: { sessionId: string; eventId: string };
  /** The labels of the context a user message carried: kind, name, path, how each was sent; never their content (vault-context, Decision 9). */
  context?: ContextLabel[];
}

export interface ChatThread {
  id: string;
  messages: ChatMessage[];
  model: string;
  /** @deprecated No longer read or written (vault-context, Decision 7); kept so saved conversations that hold it still load. */
  contextFile?: string;
  created: number;
  updated: number;
  /** The ids of the Copilot sessions this conversation used, in the order they started (conversation-store, Decision 8). */
  sessionIds?: string[];
  /** The name the user gave it (conversation-list); without one the title is derived (conversation-history/titles.ts). */
  title?: string;
  /** An edit reset Copilot's memory: the next message starts a new session, in every view and after a restart (message-edit, Decision 6). Cleared when that session is recorded. */
  newSessionNext?: true;
  /** The conversation's selected agent (agent-picker, design.md Q5): a valid agent note's name. Absent, or `chat`, is "Chat". */
  agent?: string;
  /** The id of the Copilot session in which a note agent was last selected (agent-picker, ADR 0044); a "Chat" resume of it deselects. Absent in older conversations. */
  agentSession?: string;
}

/**
 * The messages that are the conversation's own: the user's and the replies. A
 * system message (a command block, chat-commands) is not one: it is not activity,
 * does not make a conversation non-empty and is not counted.
 */
export function ownMessages(thread: Pick<ChatThread, 'messages'>): ChatMessage[] {
  return thread.messages.filter((message) => message.role !== 'system');
}

/** The conversations (conversation-history): the live value of the conversation store. */
export interface ConversationData {
  threads: ChatThread[];
  /** The conversation most recently started; each chat view also keeps its own. */
  currentThreadId: string | null;
}

/** The chat options stored in the plugin data (vault-context). */
export interface ChatOptions {
  /** Send the active note with each message; default on. */
  autoIncludeContext: boolean;
}

/** What a chat view reads: the conversations and the chat options. */
export type ChatData = ConversationData & ChatOptions;

export function defaultChatData(): ChatData {
  return { threads: [], currentThreadId: null, autoIncludeContext: true };
}
