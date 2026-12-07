// Editor actions (editor-actions): the pure parts of running an action, apart
// from the editor, the session and the notices.

import type { TurnResult } from '../turn/run-turn';
import type { CopilotAction } from './actions';

/** How inline edit puts its result in the note: replacing the selection, or below it. */
export type InlineEditMode = 'replace' | 'append';

/** What the editor shows and inserts below the selection for the reply `reply`; the selection's first occurrence is dropped from it. Empty for a blank reply. */
export function appendedText(reply: string, selection: string): string {
  if (!reply.trim()) return '';
  const cleanText = reply.trim();
  return ['\n', cleanText.replace(selection, '').trim(), '\n'].join('');
}

/**
 * The trimmed text of a completed reply without its commentary messages, '' when
 * that is empty, null for any other status (a failed, timed-out or cancelled turn changes nothing and says
 * so in its own way; gap-cleanup-1, Decision 4).
 */
export function completedReplyText(result: Pick<TurnResult, 'status' | 'text' | 'answer'> | null | undefined): string | null {
  return result?.status === 'completed' ? (result.answer ?? result.text).trim() : null;
}

/** The CLI's `errorType` for a turn that got no response (gap-cleanup-2, Decision 7). */
export const NO_RESPONSE_ERROR_TYPE = 'query';
/** The `errorCode` CLI 1.0.122 adds to it; older CLIs send none. */
export const NO_RESPONSE_ERROR_CODE = 'empty_turn';

/**
 * Whether a turn failed because the model returned no response: a failed turn
 * whose `session.error` has the type `query` and no code or `empty_turn`, after
 * the main agent sent only empty messages and no text streamed. Matches on the CLI's fields,
 * never on its message text; anything else keeps "Copilot error: …".
 */
export function isNoResponse(result: Pick<TurnResult, 'status' | 'errorType' | 'errorCode' | 'replyEmpty' | 'runtimeLost'> | null | undefined): boolean {
  return result?.status === 'failed'
    && result.errorType === NO_RESPONSE_ERROR_TYPE
    && (result.errorCode === undefined || result.errorCode === NO_RESPONSE_ERROR_CODE)
    && result.replyEmpty === true
    && !result.runtimeLost;
}

/** The model an action runs with: its own, or the default when it names none. */
export function actionModel(action: CopilotAction, defaultModel: string): string {
  return action.model || defaultModel;
}

/** The details of the "Action started" log line: the action's name and the model it runs with, nothing of the text. */
export function actionStartedDetails(action: CopilotAction, defaultModel: string): { action: string; model: string; ownModel: boolean } {
  return { action: action.name, model: actionModel(action, defaultModel), ownModel: Boolean(action.model) };
}

/** The message an action sends: its prompt, then the selection after a blank line. */
export function actionPrompt(action: CopilotAction, selection: string): string {
  return action.prompt + (selection ? '\n\n' + selection : '');
}

/** The action behind one inline edit: the user's instruction as the prompt, with the fixed system prompt. */
export function inlineEditAction(instruction: string, mode: InlineEditMode, model: string): CopilotAction {
  return {
    name: 'Inline edit',
    icon: '✏️',
    system: [
      'You are an AI assistant editing text inline. You output RAW CONTENT ONLY.',
      'When outputting code, always wrap it in a fenced Markdown code block with the correct language identifier (e.g. ```python).',
      'NEVER include introductory text, explanations, preamble, or commentary like "Here is..." or "Sure, here\'s...". Output ONLY the raw content that will be inserted directly into the document.',
    ].join('\n'),
    prompt: instruction,
    replaceSelection: mode === 'replace',
    model: model,
  };
}

/** The command id of an action: `action-` and its name in lower case, runs of other characters as one hyphen. */
export function actionCommandId(action: CopilotAction): string {
  return 'action-' + action.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/**
 * Each action's command id, in list order. An id in `taken` or given to an
 * earlier action gets the first free `-2`, `-3`, …, because a second command
 * with the same id replaces the first (rename-kinetic-runtime, Q2).
 */
export function actionCommandIds(actions: readonly CopilotAction[], taken: ReadonlySet<string>): string[] {
  const used = new Set(taken);
  return actions.map((action) => {
    const base = actionCommandId(action);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  });
}
