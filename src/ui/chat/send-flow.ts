// Sending in the chat view (chat-view-split, design.md Q1; chat-session, chat-queue,
// message-edit, message-regenerate): reading the input, queueing while a turn runs,
// one turn (the messages, the prompt with context, the send, the save), Stop, Play,
// and the Edit and Regenerate flows. A plain class the chat view builds; it owns the
// queue and reaches the rest of the view through its deps (design.md Q2).
import { Notice } from 'obsidian';
import type { ChatViewHost } from './chat-view-host';
import type { ChatSessionManager } from '../../core/chat-session/session-manager';
import type { ChatRunState } from '../../core/chat/run-state';
import { ChatQueue, turnEnding, type SelectionContext, type TurnEnding } from '../../core/chat/queue';
import type { ChatMessage, ChatThread } from '../../core/chat/types';
import type { TranscriptItem } from '../../core/chat/transcript/items';
import type { ContextLabel } from '../../core/vault-context/items';
import { ReplyTranscript } from '../../core/chat/transcript/reply-transcript';
import { finishReply, newTurnMessages, turnErrorResult } from '../../core/chat/turn-messages';
import { RuntimeLost, type TurnResult } from '../../core/turn/run-turn';
import type { Log } from '../../core/diagnostics/logger';
import type { ChatInput } from './chat-input';
import type { ChatContext } from './chat-context';
import type { QueuedMessagesView } from './queued-messages';
import type { StatusLine, ContextUse } from './status-line';
import { editMessage } from './message-edit';
import { regenerateReply } from './message-regenerate';
import { parseCommandLine } from '../../core/commands/parse';
import type { CommandRunner } from './command-runner';

/** Shown in the reply while a message waits for Copilot to start. */
export const STARTING_TEXT = 'Copilot is starting…';

export interface SendFlowDeps {
  /** The view's session manager, read per call. */
  sessions(): ChatSessionManager;
  input(): ChatInput | null;
  /** Whether the messages element exists (the view is built). */
  messagesReady(): boolean;
  queueView(): QueuedMessagesView | null;
  currentThread(): ChatThread | null;
  /** The pinned selection goes with the message being sent. */
  takeSelection(): SelectionContext | null;
  /** Brings a selection back as the chip when nothing was sent. */
  restoreSelection(selection: SelectionContext): void;
  /** The context read now for a send (vault-context). */
  prepareContext(selection: SelectionContext | null, model: string): ReturnType<ChatContext['prepare']>;
  /** Ends a walk through the recalled prompts. */
  endWalk(): void;
  /** Every sent prompt can be recalled. */
  recordPrompt(text: string): void;
  /** Puts text into the input (Edit). */
  put(text: string): void;
  hasDraft(): boolean;
  show(message: ChatMessage): void;
  refreshRegenerate(): void;
  renderReply(id: string, items: readonly TranscriptItem[]): void;
  updateMessageContent(id: string, content: string, streaming?: boolean): void;
  setContextLabels(id: string, labels: ContextLabel[]): void;
  scrollToBottom(force?: boolean): void;
  nearBottom(): boolean;
  save(id: string): Promise<void>;
  refreshTitle(): void;
  statusLine(): StatusLine | null;
  idleStatus(): [model: string, context: ContextUse | undefined];
  recordContextUse(id: string, use: ContextUse): void;
  confirm(options: { title: string; message: string; confirmText: string }): Promise<boolean>;
  /** The skill a message's first line runs in this conversation, or null (vault-skills); absent: none. */
  skillOf?(text: string, thread: ChatThread): { name: string; input: string } | null;
  /** Runs `/name input` instead of sending it (chat-commands); absent: every text is a message. */
  commandRunner?(): CommandRunner | null;
}

export class SendFlow {
  /** Messages typed while a turn runs (chat-queue); sent one by one after a completed turn. */
  readonly queue: ChatQueue;

  constructor(
    private readonly host: Pick<ChatViewHost, 'runtime' | 'log' | 'messagesRemoved'>,
    private readonly run: ChatRunState,
    private readonly deps: SendFlowDeps,
  ) {
    this.queue = new ChatQueue(host.log('chat-session'));
  }

  private get log(): Log {
    return this.host.log('chat-session');
  }

  /** Whether a turn runs or a regenerate waits for Copilot: no Edit or Regenerate then, and typed text is queued. */
  get busy(): boolean {
    return this.queue.turnRunning || this.run.regenerateBusy;
  }

  /**
   * Reads the input. While a turn runs, including a cancel the CLI has not
   * confirmed yet, the text is queued (chat-queue); else it is sent.
   */
  async sendInput(): Promise<void> {
    const input = this.deps.input();
    if (!input || !this.deps.messagesReady()) return;

    // `/name input` runs a command instead of sending a message; read before the trim, the
    // conversation check and the queue (chat-commands, slash-menu Decision 3).
    const parsed = parseCommandLine(input.text);
    const runner = parsed ? this.deps.commandRunner?.() : null;
    // A skill's command is a message: it goes on like any text (vault-skills, D10).
    if (parsed && runner && (await runner.run(parsed, input.text)) !== 'message') return;

    const content = input.text.trim();
    if (!content) return;

    // A busy view queues the text, so it needs no conversation; else there must be one.
    if (!this.busy && !this.deps.currentThread()) {
      new Notice('No active conversation');
      return;
    }

    // Capture and clear selection context before sending
    const selectionContext = this.deps.takeSelection();

    // Clear input; the prompt walk ends
    this.deps.endWalk();
    input.clear();

    await this.sendOrQueue(content, selectionContext);
  }

  /** The button reads Send while idle and Stop while a turn runs. */
  onSendButton(): void {
    if (this.run.hasTurn) {
      this.abort();
    } else {
      void this.sendInput();
    }
  }

  /**
   * One turn at a time: while a turn runs, or a regenerate waits for Copilot, the text is queued and
   * the queue sends it after the turn has ended (chat-queue); else it is sent.
   */
  private async sendOrQueue(text: string, selection: SelectionContext | null): Promise<void> {
    if (this.busy) {
      this.queue.add(text, selection);
      this.renderQueueAndFollow();
      return;
    }
    await this.sendText(text, selection);
  }

  /**
   * The one send path for a typed, a queued and a played message: runs its
   * turn, then, after a completed turn, the next queued message (chat-queue,
   * design.md Decision 2).
   */
  private async sendText(text: string, selection: SelectionContext | null): Promise<void> {
    let next: { text: string; selection: SelectionContext | null } | null = { text, selection };
    while (next) {
      const currentThread = this.deps.currentThread();
      if (!currentThread) return;
      const ending = await this.runTurnFor(currentThread, next.text, next.selection);
      const wasHeld = this.queue.held;
      next = this.queue.turnEnded(ending); // logs "Sending queued message"
      // The queue became held: bring the held blocks into view, as when a message is queued.
      if (!wasHeld && this.queue.held) this.renderQueueAndFollow();
      else this.renderQueue();
    }
  }

  /** Sends one held message now (Play); only while no turn runs. */
  play(id: string): void {
    if (!this.deps.currentThread()) return;
    const message = this.queue.play(id);
    this.renderQueue();
    if (message) void this.sendText(message.text, message.selection);
  }

  /**
   * Redraws the queue and, when the messages were near the bottom before the
   * redraw, scrolls to the bottom after it (design.md Decision 6): a queued
   * block is taller than the follow margin, so measuring afterwards would never
   * follow. A user who has scrolled up is not pulled down.
   */
  private renderQueueAndFollow(): void {
    const follow = this.deps.nearBottom();
    this.renderQueue();
    if (follow) this.deps.scrollToBottom(true);
  }

  /** Redraws the queued blocks. */
  renderQueue(): void {
    this.deps.queueView()?.render(this.queue.items, { held: this.queue.held, turnRunning: this.queue.turnRunning });
  }

  /** Resolves once `runTurnFor` has finished the running turn's reply and saved it; at once while no turn runs. */
  whenTurnEnded(): Promise<void> {
    return this.turnEnded ?? Promise.resolve();
  }

  /** The running turn's end as a promise, or null while no turn runs (a caller that must act at once without one). */
  pendingTurnEnd(): Promise<void> | null {
    return this.turnEnded;
  }

  /** The running turn's end, for `whenTurnEnded()`. */
  private turnEnded: Promise<void> | null = null;

  /** One turn, tracked for `whenTurnEnded()`. */
  private async runTurnFor(currentThread: ChatThread, content: string, selectionContext: SelectionContext | null): Promise<TurnEnding> {
    let resolveEnded!: () => void;
    const ended = new Promise<void>((resolve) => { resolveEnded = resolve; });
    this.turnEnded = ended;
    try {
      return await this.runTurnBody(currentThread, content, selectionContext);
    } finally {
      if (this.turnEnded === ended) this.turnEnded = null;
      resolveEnded();
    }
  }

  /** One turn: the user message and reply, the prompt with context read now, the send and the save. */
  private async runTurnBody(currentThread: ChatThread, content: string, selectionContext: SelectionContext | null): Promise<TurnEnding> {
    const signal = this.run.startTurn(currentThread.id);
    this.queue.turnStarted();
    this.renderQueue();

    // The user message and the reply placeholder
    const { userMessage, assistantMessage } = newTurnMessages(content, Date.now());

    currentThread.messages.push(userMessage);
    // Every sent prompt, typed, queued or played, can be recalled (prompt-recall, design.md Decision 1).
    this.deps.recordPrompt(content);
    this.deps.show(userMessage);
    // The first prompt gives an unnamed conversation its title (conversation-list, Decision 2).
    if (currentThread.id === this.run.currentThreadId) this.deps.refreshTitle();

    currentThread.messages.push(assistantMessage);
    this.deps.show(assistantMessage);
    // No reply offers Regenerate while this one streams.
    this.deps.refreshRegenerate();

    this.deps.scrollToBottom(true);

    // The reply's timeline, built from the turn's events (chat-transcript).
    const transcript = new ReplyTranscript(this.log);
    assistantMessage.items = [];
    const started = Date.now();
    this.deps.statusLine()?.start(started);

    let result: TurnResult;
    let turnEnded = false;
    let notConnected = false;
    let sawOutput = false;
    // Until the first output, say that the message waits for Copilot to start:
    // while starting, with a start queued, or during a Reconnect (runtime.waiting).
    if (this.host.runtime()?.waiting) {
      this.deps.updateMessageContent(assistantMessage.id, STARTING_TEXT);
    }
    try {
      // The context is read now; the prompt is built once the Copilot session is known (vault-context, Decision 4).
      const prepared = this.deps.prepareContext(selectionContext, currentThread.model);

      result = await this.deps.sessions().sendMessage(
        currentThread,
        (session) => {
          // A skill message starts with its command; read from the text now, so a queued, regenerated or edited one is the same.
          const skill = this.deps.skillOf?.(content, currentThread) ?? null;
          const built = prepared.build(content, session, { commandFirst: skill !== null });
          // The labels go with the message once the context is prepared; a turn that fails before keeps none.
          if (built.labels.length > 0) {
            userMessage.context = built.labels;
            this.deps.setContextLabels(userMessage.id, built.labels);
          }
          return { text: built.text, notes: built.notes, ...(skill ? { skill: { ...skill, context: built.context } } : {}) };
        },
        (event) => {
          if (turnEnded) return;
          if (!sawOutput && event.type !== 'activity') {
            sawOutput = true;
            this.deps.updateMessageContent(assistantMessage.id, '');
          }
          // Where the prompt sits in Copilot's session; the first one is the user's (message-edit, Decision 2).
          if (event.type === 'user-turn' && !userMessage.cli && event.sessionId) {
            userMessage.cli = { sessionId: event.sessionId, eventId: event.eventId };
          }
          transcript.apply(event);
          if (event.type === 'context' && !event.agentId) {
            this.deps.recordContextUse(currentThread.id, { currentTokens: event.currentTokens, tokenLimit: event.tokenLimit });
          }
          if (event.type === 'intent') this.deps.statusLine()?.setIntent(transcript.state.intent);
          // The reply text and a compact copy of the timeline stay current, so a save during the turn keeps them.
          assistantMessage.content = transcript.replyText;
          const saved = transcript.savedItemsIfDue();
          if (saved) assistantMessage.items = saved;
          this.deps.renderReply(assistantMessage.id, transcript.tree());
        },
        signal
      );
    } catch (error) {
      // Errors before the turn started (turnErrorResult says what each means).
      ({ result, notConnected } = turnErrorResult(error));
    } finally {
      turnEnded = true;
      this.run.endTurn(signal);
    }

    // Nothing was sent: the selection chip stays (vault-context, "The selection chip goes with the next message").
    if (notConnected && selectionContext) this.deps.restoreSelection(selectionContext);

    if (result.runtimeLost) {
      // The runtime manager logged the crash at error; the reply says what happened.
      this.log.warn('Reply ended:', result.error);
    } else if (result.status === 'failed' || result.status === 'inactive') {
      this.log.error('Error sending message:', result.error);
      new Notice(`Error: ${result.error ?? 'Unknown error'}`);
    }

    // The message is final now (finishReply); the abort reason says whether a closing view cancelled it (gap-cleanup-2, Decision 4).
    finishReply(assistantMessage, transcript, result, started, Date.now(), signal.reason);
    currentThread.updated = Date.now();
    // The save starts before the UI updates, so one that throws (or a view that is already destroyed) cannot drop it;
    // what it writes is fixed now, because the save takes the conversation's text when it is called (Decision 11, F3).
    const saving = this.deps.save(currentThread.id);
    try {
      this.deps.renderReply(assistantMessage.id, transcript.tree());
      this.deps.updateMessageContent(assistantMessage.id, assistantMessage.content, false);
      this.deps.refreshRegenerate();
      // The idle state of the conversation on screen, which may no longer be this turn's (turn-end-fixes, Decision 1).
      this.deps.statusLine()?.stop(...this.deps.idleStatus());
    } finally {
      await saving;
    }
    return turnEnding(result, notConnected);
  }

  /**
   * Stop: only asks the turn to stop. The button stays disabled until the turn has
   * ended (the CLI confirmed the cancel), then the view's run-state render restores Send.
   */
  abort(): void {
    if (this.run.requestStop()) new Notice('Request aborted');
  }

  /**
   * The CLI stopped unexpectedly (runtime-crash-recovery, Decision 3): ends the
   * running reply at once with `reason` (it keeps its text and is not sent
   * again), and forgets the sessions, which belonged to the CLI that is gone.
   */
  endRunningTurn(reason: string): void {
    this.run.abortTurn(new RuntimeLost(reason));
    this.deps.sessions().forgetAllSessions();
  }

  /** Regenerate on the last reply (message-regenerate): the flow is in src/ui/chat/message-regenerate.ts. */
  async regenerate(message: ChatMessage): Promise<void> {
    const thread = this.deps.currentThread();
    if (!thread) return;
    await regenerateReply({
      confirm: (options) => this.deps.confirm(options),
      turnRunning: () => this.busy,
      rewind: (t, eventId) => this.deps.sessions().rewind(t, eventId),
      resetSession: (id) => this.deps.sessions().resetSession(id),
      save: (id) => this.deps.save(id),
      messagesRemoved: (id, options) => this.host.messagesRemoved(id, options),
      notice: (text) => { new Notice(text); },
      log: this.log,
      // Not sendOrQueue: the resend starts its turn at once and is not queued behind its own busy state (Decision 7).
      send: (text) => { void this.sendText(text, null); },
      busy: (on) => this.setRegenerateBusy(on),
    }, thread, message.id);
  }

  /**
   * The regenerate's busy state. When it ends without a turn running, nothing was sent: text typed
   * meanwhile is held (Play), as after any turn that does not complete (Decision 7).
   */
  private setRegenerateBusy(on: boolean): void {
    this.run.setRegenerateBusy(on);
    if (on || this.queue.turnRunning) return;
    const wasHeld = this.queue.held;
    this.queue.hold('regenerate-failed');
    if (!wasHeld && this.queue.held) this.renderQueueAndFollow();
  }

  /** Edit on a user message (message-edit, Decision 9): the flow is in src/ui/chat/message-edit.ts. */
  async edit(message: ChatMessage): Promise<void> {
    const thread = this.deps.currentThread();
    if (!thread) return;
    await editMessage({
      confirm: (options) => this.deps.confirm(options),
      hasDraft: () => this.deps.hasDraft(),
      turnRunning: () => this.busy,
      rewind: (t, eventId) => this.deps.sessions().rewind(t, eventId),
      resetSession: (id) => this.deps.sessions().resetSession(id),
      save: (id) => this.deps.save(id),
      messagesRemoved: (id, options) => this.host.messagesRemoved(id, options),
      setInput: (text) => this.deps.put(text),
      notice: (text) => { new Notice(text); },
      log: this.log,
    }, thread, message.id);
  }
}
