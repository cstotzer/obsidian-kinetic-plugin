// Editor actions (editor-actions): running an action on the selection of an
// editor, the action palette and inline edit. The plugin builds one
// EditorActions and registers its commands; the flow reaches the plugin's
// state only through the narrow EditorActionsHost.

import { App, Editor, Notice } from 'obsidian';
import type { EditorView } from '@codemirror/view';
import { spinnerPlugin, SpinnerPlugin } from './spinner-plugin';
import { trackSelectionRange, getTrackedRange, releaseTrackedRange } from './request-position-tracker';
import { showInlineDiff } from './inline-diff-view';
import { InlineEditPopup } from './inline-edit-popup';
import { CopilotActionModal } from './action-modal';
import { INSERTION_NOTHING_NOTICE, INSERTION_UNSAFE_NOTICE, planInsertion } from '../../core/vault-tools/insertion';
import type { CopilotAction } from '../../core/actions/actions';
import { actionModel, actionPrompt, completedReplyText, isNoResponse, actionStartedDetails, appendedText, inlineEditAction, type InlineEditMode } from '../../core/actions/run';
import type { ActionSettings } from '../../core/actions/settings';
import type { Log } from '../../core/diagnostics/logger';
import type { CatalogModel } from '../../core/ports/copilot-runtime';
import type { CopilotSession } from '../../core/ports/copilot-session';
import type { RuntimeManager } from '../../core/runtime/manager';
import { describeRuntimeState, isRuntimeNotRunning } from '../../core/runtime/state';
import { runTurn, type TurnResult } from '../../core/turn/run-turn';

/** What the flow needs from the plugin; every getter is read per call, so a settings change or a new model catalog applies at once. */
export interface EditorActionsHost {
  /** The Copilot runtime, or null before onload() and after onunload(). */
  runtime(): RuntimeManager<CopilotSession> | null;
  /** The actions and the default model. */
  actionSettings(): ActionSettings;
  /** The model catalog, for the inline edit popup. */
  availableModels(): CatalogModel[];
  /** Has the editors redraw their extensions (today `app.workspace.updateOptions()`). */
  refreshEditors(): void;
  /** The log of source `editor-actions`. */
  readonly log: Log;
}

// Obsidian's public Editor type does not declare the CodeMirror 6 EditorView it wraps; at runtime a Markdown editor has it as `cm`, so the flow casts to reach it (spinner, tracker, diff, popup position).
interface EditorWithCodeMirror extends Editor {
  cm?: EditorView;
}

async function disconnectSession(session: CopilotSession): Promise<void> {
  await session.disconnect();
}

export class EditorActions {
  private abortControllers: AbortController[] = [];
  private activeInlineEditPopup: InlineEditPopup | null = null;
  private pendingDiffReview = false;

  constructor(private readonly app: App, private readonly host: EditorActionsHost) {}

  /** The number of actions that are running. */
  get running(): number {
    return this.abortControllers.length;
  }

  /** Escape aborts every running action, except while a diff review waits. Register it as a keydown listener. */
  readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      if (this.pendingDiffReview) return;
      this.abortControllers.forEach((ac) => ac.abort());
      this.abortControllers = [];
    }
  };

  /** Aborts every running action with `reason` (none: the default abort). */
  abortAll(reason?: unknown): void {
    for (const controller of this.abortControllers) controller.abort(reason);
    this.abortControllers = [];
  }

  /** The action palette: the user picks an action and it runs on the selection. */
  openPalette(editor: Editor): void {
    new CopilotActionModal(this.app, this.host.actionSettings().actions, (action) => {
      void this.run(editor, action);
    }).open();
  }

  openInlineEdit(editor: Editor): void {
    // Dismiss any existing popup
    if (this.activeInlineEditPopup) {
      this.activeInlineEditPopup.dismiss();
      this.activeInlineEditPopup = null;
    }

    const editorView = (editor as EditorWithCodeMirror).cm;
    if (!editorView) {
      new Notice('Unable to open inline edit for this editor.');
      return;
    }
    const cursorFrom = editor.posToOffset(editor.getCursor('from'));
    const cursorTo = editor.posToOffset(editor.getCursor('to'));

    const popup = new InlineEditPopup(
      editorView,
      cursorFrom,
      cursorTo,
      this.host.availableModels(),
      this.host.actionSettings().defaultModel,
      (instruction: string, mode: InlineEditMode, model: string) => {
        popup.dismiss();
        this.activeInlineEditPopup = null;

        const action = inlineEditAction(instruction, mode, model);
        void this.run(editor, action);
      },
      () => {
        popup.dismiss();
        this.activeInlineEditPopup = null;
      },
    );

    this.activeInlineEditPopup = popup;
    popup.show();
  }

  async run(editor: Editor, action: CopilotAction): Promise<void> {
    const runtime = this.host.runtime();
    if (!runtime) {
      new Notice(describeRuntimeState({ status: 'stopped' }).notRunning);
      return;
    }

    const selection = editor.getSelection();

    // Access the CM6 EditorView
    const editorView = (editor as EditorWithCodeMirror).cm;
    if (!editorView) {
      new Notice('Unable to access the editor view.');
      return;
    }

    // Track cursor positions
    const cursorPositionFrom = editor.getCursor('from');
    const cursorPositionTo = editor.getCursor('to');
    const cursorOffsetFrom = editor.posToOffset(cursorPositionFrom);
    const cursorOffsetTo = editor.posToOffset(cursorPositionTo);

    // Set up abort controller
    const abortController = new AbortController();
    this.abortControllers.push(abortController);

    // Track the selection range through document changes
    let selectionTrackerId = trackSelectionRange(
      editorView,
      cursorOffsetFrom,
      cursorOffsetTo,
    );
    const releaseTracker = () => {
      if (selectionTrackerId) {
        releaseTrackedRange(editorView, selectionTrackerId);
        selectionTrackerId = null;
      }
    };
    abortController.signal.addEventListener('abort', releaseTracker);

    // Show spinner decoration at cursor position
    const spinner = editorView.plugin(spinnerPlugin) as SpinnerPlugin | undefined;
    const hideSpinner = spinner?.show(cursorOffsetTo);
    this.host.refreshEditors();

    abortController.signal.addEventListener('abort', () => {
      hideSpinner?.();
      this.host.refreshEditors();
    });

    // Set up the onUpdate callback for streaming text into the decoration
    const onUpdate = (updatedString: string) => {
      if (!spinner) return;
      spinner.processText(
        updatedString,
        (text: string) => appendedText(text, selection || ''),
        cursorOffsetTo,
      );
      this.host.refreshEditors();
    };

    const actionLog = this.host.log;
    let session: CopilotSession | null = null;
    let result: TurnResult | null = null;
    // The model the session was created with; the empty-reply line names it.
    let model = '';
    // A settings restart waits until this action, including its diff review, has ended.
    const endActivity = runtime.beginActivity();

    try {
      // The request waits: starting, a start queued, or a Reconnect not yet past its stop.
      if (runtime.waiting) new Notice('Copilot is starting…');
      // A new session for every action; it waits while Copilot is starting
      // (Escape cancels the wait). Streaming, the working directory (ADR 0009)
      // and the action policy (no tools, every request denied) are set by the runtime.
      const defaultModel = this.host.actionSettings().defaultModel;
      actionLog.info('Action started', actionStartedDetails(action, defaultModel));
      model = actionModel(action, defaultModel);
      session = await runtime.createSession({
        kind: 'action',
        model,
        systemMessage: action.system,
      }, abortController.signal);

      // Stream into the decoration (not the document). Escape aborts the
      // controller, which cancels the turn on the CLI.
      let streamedText = '';
      result = await runTurn(session, actionPrompt(action, selection), {
        signal: abortController.signal,
        onDelta: (delta) => {
          streamedText += delta;
          onUpdate(streamedText);
        },
      });

      if (result.runtimeLost) {
        // The runtime manager logged the crash at error.
        actionLog.warn('Action ended:', result.error);
        new Notice(result.error ?? 'Copilot stopped unexpectedly');
      } else if (isNoResponse(result)) {
        // The model returned nothing: the empty-reply notice below says so; this is no error (gap-cleanup-2, Decision 8).
      } else if (result.status === 'failed' || result.status === 'inactive') {
        actionLog.error('Copilot SDK error:', result.error);
        new Notice('Copilot error: ' + (result.error ?? 'Unknown error'));
      }

    } catch (error: unknown) {
      if (isRuntimeNotRunning(error)) {
        // Copilot isn't running: say why and where Reconnect is; no session was attempted.
        actionLog.warn('Action not run:', error.message);
        new Notice(error.message, 8000);
      } else if (!abortController.signal.aborted) {
        actionLog.error('Copilot SDK error:', error);
        const message = error instanceof Error ? error.message : 'Unknown error';
        new Notice('Copilot error: ' + message);
      }
    } finally {
      // Remove spinner decoration
      hideSpinner?.();
      this.host.refreshEditors();

      // Clean up the session in the background: after a cancel the CLI did
      // not confirm, disconnecting may not return. After a crash there is
      // nothing to disconnect from.
      if (session && !result?.runtimeLost) {
        disconnectSession(session).catch((error: unknown) => {
          actionLog.error('Error disconnecting session:', error);
        });
      }

      // Remove this abort controller from the list
      this.abortControllers = this.abortControllers.filter((ac) => ac !== abortController);

      // The diff review and the insert have their own finally: a throw in
      // showInlineDiff or replaceRange still ends the activity, so a settings
      // restart does not wait for it forever.
      try {
        // Insert only a completed reply; a failed, timed-out or cancelled turn
        // changes nothing in the note.
        const finalText = completedReplyText(result);
        const noResponse = isNoResponse(result);
        if (finalText === '' || noResponse) {
          // A completed reply with nothing in it, or none at all (the CLI's no-response failure): the note stays as it is, and the user is told.
          actionLog.info('Action reply empty, nothing inserted', { action: action.name, model, ...(noResponse ? { errorType: result?.errorType } : {}) });
          new Notice("Copilot's reply was empty. Nothing changed.");
        } else if (finalText !== null) {
          const trackedRange = selectionTrackerId
            ? getTrackedRange(editorView, selectionTrackerId)
            : null;
          const mappedRange = trackedRange || {
            from: cursorOffsetFrom,
            to: cursorOffsetTo,
            insertAfter: cursorOffsetTo,
          };

          // The reply goes through the rule for remote content for the whole note (D11): one replaceRange, one undo step.
          const label = action.icon + ' ' + action.name;
          const refuse = (type: 'nothing' | 'unsafe'): void => {
            if (type === 'unsafe') actionLog.warn('Action result not inserted (remote content)', { action: action.name });
            new Notice(type === 'unsafe' ? INSERTION_UNSAFE_NOTICE : INSERTION_NOTHING_NOTICE);
          };
          const write = (from: number, to: number, insert: string, at?: { line: number; ch: number }): boolean => {
            const plan = planInsertion(editor.getValue(), from, to, insert);
            if (plan.type !== 'change') {
              refuse(plan.type);
              return false;
            }
            // Unchanged range: the call of today, at the position as the editor gave it.
            if (at && plan.from === from && plan.to === to) editor.replaceRange(plan.text, at);
            else editor.replaceRange(plan.text, editor.offsetToPos(plan.from), editor.offsetToPos(plan.to));
            new Notice(label + ' - done!' + (plan.notice === '' ? '' : ' ' + plan.notice));
            return true;
          };

          if (action.replaceSelection && selection) {
            // The diff shows what Keep writes; Keep checks again, the note may have changed meanwhile.
            const preview = planInsertion(editor.getValue(), mappedRange.from, mappedRange.to, finalText);
            if (preview.type !== 'change') {
              refuse(preview.type);
            } else {
              this.pendingDiffReview = true;
              const decision = await showInlineDiff(editorView, preview.from, preview.to, preview.text);
              this.pendingDiffReview = false;

              if (decision === 'keep') {
                write(mappedRange.from, mappedRange.to, finalText);
              } else {
                new Notice(label + ' - undone');
              }
            }
          } else {
            // Insert after selection
            const insertOffset = mappedRange.insertAfter;
            const insertPos = editor.offsetToPos(insertOffset);
            const isLastLine = editor.lastLine() === insertPos.line;
            const text = appendedText(finalText, selection || '');
            const offset = isLastLine ? editor.getValue().length : editor.posToOffset({ line: insertPos.line + 1, ch: 0 });
            write(offset, offset, isLastLine ? '\n' + text : text, { ch: 0, line: insertPos.line + 1 });
          }
        }
      } finally {
        this.pendingDiffReview = false;
        releaseTracker();
        endActivity();
      }
    }
  }
}
