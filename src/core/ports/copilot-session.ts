// The CopilotSession port (chat-session; chat-transcript design.md Decision 1).
// One Copilot session: send a prompt, receive core TurnEvents, abort, close.
// Implemented on the SDK in src/adapters/sdk/session.ts, which maps the SDK's
// events; core never names the SDK's session type.

import type { DenyOpenReason, PermissionAnswer } from '../permissions/types';
import type { TurnEvent } from '../turn/events';

/** One item of the agent's todo list. Unknown statuses are read as pending. */
export interface TodoItem {
  id: string;
  title: string;
  status: 'pending' | 'in_progress' | 'done';
}

/** The CLI's answer to a rewind (message-edit, design.md Decision 3): its outcome name, and the fields it fills. */
export interface RewindAnswer {
  outcome: string;
  eventsRemoved?: number;
  error?: string;
}

/** A message that runs a skill (vault-skills, design.md D10): the command, and the context part that follows it. */
export interface SkillInvocation {
  name: string;
  input: string;
  /** The context blocks of the message, empty without any. */
  context: string;
}

export interface CopilotSession {
  /** The session's id on the CLI; saved with its conversation (conversation-store, Decision 8). */
  readonly id: string;
  /**
   * Sends a prompt; the reply arrives as events. With `skill` the CLI's command for that skill makes the
   * prompt that is sent (experimental in the SDK); rejects when it cannot run the skill.
   */
  send(options: { prompt: string; skill?: SkillInvocation }): Promise<unknown>;
  /** Adds a listener for every event of this session; the returned function removes it. */
  on(handler: (event: TurnEvent) => void): () => void;
  /** Asks the CLI to stop the running turn. */
  abort(): Promise<void>;
  /** Closes the session on the CLI. */
  disconnect(): Promise<void>;
  /**
   * Has the CLI list the session's skills again (vault-skills; experimental in the SDK). Rejects when the call
   * fails, which leaves the session's list as it was.
   */
  reloadSkills(): Promise<void>;
  /**
   * Reads the agent's todo list (experimental in the SDK). Rejects with
   * TodosUnavailable when the CLI cannot read it or answers in a shape the
   * plugin does not know.
   */
  readTodos(): Promise<TodoItem[]>;
  /**
   * Has the CLI forget the user turn that starts at `eventId` and every later turn (experimental in the SDK;
   * conversation only, files are never restored). Resolves with the CLI's answer; rejects when the call fails.
   */
  rewindTo(eventId: string): Promise<RewindAnswer>;
  /**
   * The approval card's answer for an open permission request (tool-permissions).
   * An answer for a request that is no longer open is ignored.
   */
  answerPermission(requestId: string, answer: PermissionAnswer): void;
  /** Denies every open permission request on the user's behalf (turn stopped, chat closed, …). */
  denyOpenPermissions(reason: DenyOpenReason): void;
}

/** The todo list cannot be read in this session (chat-transcript, Decision 8). */
export class TodosUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TodosUnavailable';
  }
}

/** True for a TodosUnavailable, also from another copy of this module (checked by name). */
export function isTodosUnavailable(value: unknown): value is TodosUnavailable {
  return value instanceof Error && value.name === 'TodosUnavailable';
}
