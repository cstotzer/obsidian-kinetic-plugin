// Runs one turn (prompt and reply) on a Copilot session, for chat and editor
// actions alike. A turn ends on completion, cancel, a CLI error or inactivity;
// it never has a fixed total time limit. See fix-turn-timeout-and-cancel.
// Moved from src/turnRunner.ts by chat-transcript: it now takes the
// CopilotSession port and core TurnEvents, and passes every event on.
// tool-permissions (design.md Decision 7): the inactivity limit pauses while an
// approval card waits, and a turn that ends denies the cards still open.

import type { CopilotSession, SkillInvocation } from '../ports/copilot-session';
import type { TurnEvent } from './events';

/** The part of a CopilotSession a turn needs; tests pass a fake. */
export type TurnSession = Pick<CopilotSession, 'send' | 'on' | 'abort' | 'denyOpenPermissions'>;

export type TurnStatus = 'completed' | 'cancelled' | 'failed' | 'inactive';

export interface TurnResult {
  status: TurnStatus;
  /** The main agent's reply text received so far (the full reply when completed). */
  text: string;
  /**
   * For a `completed` turn in which the main agent marked a message as commentary: `text`
   * without those messages. '' when it sent commentary only.
   */
  answer?: string;
  /** Reason for `failed` and `inactive`. */
  error?: string;
  /** For turns that did not complete: whether the CLI confirmed the end with `session.idle`. */
  cancelConfirmed?: boolean;
  /** The CLI stopped unexpectedly during the turn (runtime-crash-recovery); its session is gone. */
  runtimeLost?: true;
  /** For a `failed` turn the CLI's `session.error` ended: its category and code, when it sent them (gap-cleanup-2, Decision 7). */
  errorType?: string;
  errorCode?: string;
  /**
   * For that `failed` turn: the main agent sent at least one message, every one with empty
   * content, and no text streamed (the CLI's "no response" case).
   */
  replyEmpty?: true;
}

/**
 * The abort reason when the CLI stopped unexpectedly (runtime-crash-recovery,
 * Decision 3): the turn ends at once, without asking the dead CLI to confirm.
 */
export class RuntimeLost extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuntimeLost';
  }
}

/** True for a RuntimeLost, also from another copy of this module (checked by name). */
export function isRuntimeLost(value: unknown): value is RuntimeLost {
  return value instanceof Error && value.name === 'RuntimeLost';
}

export interface TurnTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface RunTurnOptions {
  /**
   * Called with each streamed text chunk of the main agent while the turn is running, never afterwards.
   * Chunks of a message that started as commentary are left out.
   */
  onDelta?: (delta: string) => void;
  /** Called with every event while the turn is running, never afterwards (chat-transcript). */
  onEvent?: (event: TurnEvent) => void;
  /** Aborting it cancels the turn on the CLI. */
  signal?: AbortSignal;
  inactivityMs?: number;
  abortConfirmMs?: number;
  timers?: TurnTimers;
  /** The prompt runs this skill (vault-skills). */
  skill?: SkillInvocation;
}

/** A turn ends when the CLI sends no event for this long. */
export const INACTIVITY_LIMIT_MS = 5 * 60_000;
/** How long to wait for the CLI to confirm a cancel or error with `session.idle`. */
export const ABORT_CONFIRM_MS = 10_000;
export const INACTIVITY_MESSAGE = 'Copilot did not respond for 5 minutes.';

export const defaultTimers: TurnTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function runTurn(session: TurnSession, prompt: string, options: RunTurnOptions = {}): Promise<TurnResult> {
  const {
    onDelta,
    onEvent,
    signal,
    inactivityMs = INACTIVITY_LIMIT_MS,
    abortConfirmMs = ABORT_CONFIRM_MS,
    timers = defaultTimers,
  } = options;

  if (signal?.aborted) {
    return Promise.resolve({ status: 'cancelled', text: '', cancelConfirmed: true });
  }

  return new Promise<TurnResult>((resolve) => {
    let phase: 'running' | 'ending' | 'done' = 'running';
    let text = '';
    let finalMessage = '';
    let endStatus: Exclude<TurnStatus, 'completed'> = 'cancelled';
    let endError: string | undefined;
    let endErrorType: string | undefined;
    let endErrorCode: string | undefined;
    // The main agent's `message` events while the turn ran: how many, and whether one had content.
    let mainMessages = 0;
    let mainMessageWithContent = false;
    // The streamed text per message, to leave the commentary ones out of the answer.
    const streamed = new Map<string, string>();
    const commentary = new Set<string>();
    let answerMessage = '';
    let inactivityTimer: unknown = null;
    let confirmTimer: unknown = null;
    let unsubscribe: () => void = () => {};
    // Approval cards of this turn that wait for the user, by request id.
    const openRequests = new Set<string>();

    const clearTimers = () => {
      if (inactivityTimer !== null) timers.clearTimeout(inactivityTimer);
      if (confirmTimer !== null) timers.clearTimeout(confirmTimer);
      inactivityTimer = confirmTimer = null;
    };

    // Denies the cards still open; called while the phase still forwards the
    // resolved events, so each card learns how the turn ended.
    const denyOpen = (reason: 'cancelled' | 'turn-ended') => {
      try {
        session.denyOpenPermissions(reason);
      } catch {
        /* the turn ends anyway; the session is dropped or closed after it */
      }
    };

    const finish = (result: TurnResult) => {
      if (phase === 'done') return;
      denyOpen('turn-ended');
      phase = 'done';
      clearTimers();
      unsubscribe();
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const answerFields = (): Pick<TurnResult, 'answer'> => {
      if (commentary.size === 0) return {};
      if (!text) return { answer: answerMessage };
      return { answer: [...streamed].filter(([id]) => !commentary.has(id)).map(([, part]) => part).join('') };
    };

    const endedResult = (cancelConfirmed: boolean): TurnResult => ({
      status: endStatus,
      text,
      ...(endError !== undefined ? { error: endError } : {}),
      cancelConfirmed,
      ...(endStatus === 'failed' ? failureFields() : {}),
    });

    // What the CLI's `session.error` said, and whether the reply was empty (a `failed` end comes only from an error event).
    const failureFields = (): Pick<TurnResult, 'errorType' | 'errorCode' | 'replyEmpty'> => ({
      ...(endErrorType !== undefined ? { errorType: endErrorType } : {}),
      ...(endErrorCode !== undefined ? { errorCode: endErrorCode } : {}),
      ...(mainMessages > 0 && !mainMessageWithContent && text === '' ? { replyEmpty: true as const } : {}),
    });

    // Stop forwarding output, optionally ask the CLI to stop, and wait for it
    // to report idle (or give up after abortConfirmMs).
    const startEnding = (status: Exclude<TurnStatus, 'completed'>, error: string | undefined, abortOnCli: boolean) => {
      if (phase !== 'running') return;
      // On cancel the CLI sees the denials first, then the abort.
      denyOpen(status === 'cancelled' ? 'cancelled' : 'turn-ended');
      phase = 'ending';
      endStatus = status;
      endError = error;
      if (inactivityTimer !== null) timers.clearTimeout(inactivityTimer);
      inactivityTimer = null;
      if (abortOnCli) {
        session.abort().catch(() => { /* the confirm timer still ends the turn */ });
      }
      confirmTimer = timers.setTimeout(() => finish(endedResult(false)), abortConfirmMs);
    };

    const armInactivity = () => {
      if (inactivityTimer !== null) timers.clearTimeout(inactivityTimer);
      inactivityTimer = null;
      // No limit while a card waits: the CLI sends nothing meanwhile (probe P7).
      if (openRequests.size > 0) return;
      inactivityTimer = timers.setTimeout(() => startEnding('inactive', INACTIVITY_MESSAGE, true), inactivityMs);
    };

    function onAbort() {
      if (isRuntimeLost(signal?.reason)) {
        // The CLI is gone: nothing can confirm the end, and abort() would go nowhere.
        if (phase === 'done') return;
        finish({ status: 'failed', text, error: (signal?.reason as RuntimeLost).message, cancelConfirmed: false, runtimeLost: true });
        return;
      }
      startEnding('cancelled', undefined, true);
    }

    // Subscribe before sending so no early event is missed.
    unsubscribe = session.on((event) => {
      if (phase === 'done') return;
      if (event.type === 'permission-request') {
        if (phase !== 'running') {
          // A card that opens while the turn ends is denied at once.
          denyOpen(endStatus === 'cancelled' ? 'cancelled' : 'turn-ended');
          return;
        }
        openRequests.add(event.requestId);
      } else if (event.type === 'permission-resolved') {
        openRequests.delete(event.requestId);
      }
      if (phase === 'running') {
        armInactivity();
        onEvent?.(event);
      }
      // A sub-agent's text is never the reply's own text.
      const mainAgent = event.agentId === undefined;
      switch (event.type) {
        case 'message-start':
          if (phase === 'running' && mainAgent && event.phase === 'commentary') commentary.add(event.messageId);
          break;
        case 'message-delta':
          if (phase === 'running' && mainAgent && event.delta) {
            text += event.delta;
            streamed.set(event.messageId, (streamed.get(event.messageId) ?? '') + event.delta);
            if (!commentary.has(event.messageId)) onDelta?.(event.delta);
          }
          break;
        case 'message':
          if (phase === 'running' && mainAgent) {
            mainMessages++;
            if (event.phase === 'commentary') commentary.add(event.messageId);
            else if (event.content) answerMessage = event.content;
            if (event.content) {
              mainMessageWithContent = true;
              finalMessage = event.content;
            }
          }
          break;
        case 'error':
          if (phase === 'running') {
            endErrorType = event.errorType;
            endErrorCode = event.errorCode;
          }
          startEnding('failed', event.message || 'Unknown error', false);
          break;
        case 'idle':
          if (phase === 'running') {
            finish({ status: 'completed', text: text || finalMessage, ...answerFields() });
          } else {
            finish(endedResult(true));
          }
          break;
      }
    });

    signal?.addEventListener('abort', onAbort);
    armInactivity();

    session.send({ prompt, ...(options.skill ? { skill: options.skill } : {}) }).catch((error: unknown) => {
      if (phase !== 'running') return;
      finish({ status: 'failed', text, error: error instanceof Error ? error.message : String(error) });
    });
  });
}
