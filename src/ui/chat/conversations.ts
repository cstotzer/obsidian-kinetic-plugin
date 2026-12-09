// The conversations of one chat view (chat-view-split, design.md Q1): the one it
// shows, starting a new one, switching, deleting, renaming, the history list and
// saving (conversation-history, conversation-list, conversation-delete). A plain
// class the chat view builds; leaving a conversation, showing one and removing
// messages reach the rest of the view through its deps.
import { Notice, type App } from 'obsidian';
import type { ChatViewHost } from './chat-view-host';
import { ownMessages, type ChatData, type ChatThread } from '../../core/chat/types';
import type { ChatRunState } from '../../core/chat/run-state';
import type { ChatSessionManager } from '../../core/chat-session/session-manager';
import type { Log } from '../../core/diagnostics/logger';
import { conversationTitle } from '../../core/conversation-history/titles';
import { HistoryModal } from './history-modal';
import { RenameModal } from './rename-modal';
import { confirmDialog } from '../settings/confirm-modal';

export interface ConversationsDeps {
  /** The shared chat data, read per call. */
  data(): ChatData;
  /** The view's session manager, read per call. */
  sessions(): ChatSessionManager;
  app(): App;
  /** "Default chat model" for a new conversation. */
  defaultModel(): string;
  /** What a new conversation starts with (agent-picker): its agent, and the model that follows an agent with an offered `model`. */
  newConversation(): { agent?: string; model?: string };
  /** The model's name from the catalog, else its id. */
  modelName(id: string): string;
  /** `thread` is now this view's: shows its messages, model, todos, status line and chips, in that order. */
  shown(thread: ChatThread): void;
  /** Takes the queue back into the input, ends nothing else. */
  takeBackQueue(trigger: 'new-conversation' | 'switch'): void;
  /** Ends a walk through the recalled prompts. */
  endWalk(): void;
  /** Stops the running turn, as Escape does. */
  abort(): void;
  /** Resolves once the running turn's reply is finished and saved; null when no turn runs. */
  turnEnded(): Promise<void> | null;
  /** Draws the shown conversation's messages again. */
  renderMessages(): void;
  /** Shows the todo list of conversation `id`. */
  renderTodos(id: string): void;
  /** Shows `text` as the toolbar's title. */
  setTitle(text: string): void;
  /** Accepts the conversation's open reviews and says how many (turn-review, Decision 9). */
  acceptReviews(id: string, trigger: 'switch' | 'new-conversation' | 'delete'): void;
  /** Whether another chat view still shows conversation `id`. */
  shownElsewhere(id: string): boolean;
}

export class Conversations {
  constructor(
    private readonly host: Pick<ChatViewHost, 'conversations' | 'chatSession' | 'deleteConversation' | 'refreshChatTitles' | 'reportConversationSaveFailure' | 'log'>,
    private readonly run: ChatRunState,
    private readonly deps: ConversationsDeps,
  ) {}

  /** The conversation-history log (conversation-list, Decision 10). */
  private get historyLog(): Log {
    return this.host.log('conversation-history');
  }

  /** The conversation this view shows. */
  current(): ChatThread | null {
    const id = this.run.currentThreadId;
    if (!id) return null;
    return this.deps.data().threads.find((t) => t.id === id) || null;
  }

  /** The toolbar's New conversation. */
  createNew(): void {
    // A current conversation without messages is the new one (conversation-delete, Decision 6).
    const current = this.current();
    if (current && ownMessages(current).length === 0) {
      // It takes the default agent as a new one would (agent-picker); its model is kept unless that agent sets one.
      if (this.applyNewDefaults(current)) void this.save(current.id);
      this.show(current);
      new Notice('New conversation started');
      return;
    }
    void this.leave('new-conversation');
    this.addEmptyThread();
    new Notice('New conversation started');
  }

  /** An empty conversation reused as the new one gets "Default agent" and that agent's offered `model`; true when it changed. */
  private applyNewDefaults(thread: ChatThread): boolean {
    const { agent, model } = this.deps.newConversation();
    let changed = false;
    if (thread.agent !== agent) {
      if (agent === undefined) delete thread.agent;
      else thread.agent = agent;
      changed = true;
    }
    if (model !== undefined && thread.model !== model) {
      thread.model = model;
      changed = true;
    }
    return changed;
  }

  /** Adds an empty conversation, shows it and saves it. */
  addEmptyThread(): void {
    const thread: ChatThread = {
      id: Date.now().toString(),
      messages: [],
      model: this.deps.defaultModel(),
      created: Date.now(),
      updated: Date.now(),
      ...this.deps.newConversation(),
    };
    this.deps.data().threads.push(thread);
    this.show(thread);
    void this.save(thread.id);
  }

  /**
   * Conversation `id` is about to be deleted (conversation-delete, design.md
   * Decision 4): when this view shows it, it leaves it like a switch and shows
   * the most recently used other conversation with messages, or a new empty
   * one. Resolves once this view's session of it is closed.
   */
  async deleting(id: string): Promise<void> {
    // A deleted conversation is gone: its reviews are accepted, also while another view shows it (turn-review, Decision 9).
    this.deps.acceptReviews(id, 'delete');
    let leftClosing: Promise<void> | null = null;
    if (this.run.currentThreadId === id) {
      leftClosing = this.leave('switch');
      const next = this.host.conversations().summaries().find((summary) => summary.id !== id);
      const thread = next ? this.deps.data().threads.find((t) => t.id === next.id) : undefined;
      if (thread) this.show(thread);
      else this.addEmptyThread();
    }
    // The session closes once the turn has ended: closing it earlier stops the CLI from confirming the cancel (gap-cleanup-2, Decision 6).
    if (leftClosing) await leftClosing;
    else if (this.run.turnThreadId === id) await this.deps.turnEnded();
    await this.deps.sessions().closeSession(id, 'left');
    await this.deps.sessions().whenClosed(id);
  }

  /** Asks, then deletes conversation `id` (conversation-delete, Decision 4). Resolves true when it was deleted. */
  async confirmDelete(id: string): Promise<boolean> {
    const thread = this.deps.data().threads.find((t) => t.id === id);
    if (!thread) return false;
    const confirmed = await confirmDialog(this.deps.app(), {
      title: 'Delete conversation',
      message: `Delete "${conversationTitle(thread)}"? Its messages and its Copilot sessions are deleted. This cannot be undone.`,
      confirmText: 'Delete',
    });
    if (!confirmed) return false;
    return this.host.deleteConversation(id);
  }

  /** The command "Delete current conversation" (conversation-delete, Decision 5). */
  async deleteCurrent(): Promise<void> {
    const thread = this.current();
    if (!thread) return;
    if (thread.messages.length === 0) {
      new Notice('This conversation has no messages to delete');
      return;
    }
    await this.confirmDelete(thread.id);
  }

  /**
   * Leaves the current conversation (chat-session, "Starting another
   * conversation ends the running turn"; conversation-list, Decision 6).
   * Resolves once its session is closed, which waits for the turn to end.
   */
  leave(trigger: 'new-conversation' | 'switch'): Promise<void> {
    // Queued messages, waiting or held, go into the input and are not sent (chat-queue, Decision 9).
    this.deps.takeBackQueue(trigger);
    this.deps.endWalk();
    // Leaving a conversation denies its open approval cards, cancels its turn
    // and closes its session, which ends its session approvals (tool-permissions).
    const previous = this.current();
    // Its open reviews are accepted unless another view still shows it (turn-review, Decision 9).
    if (previous && !this.deps.shownElsewhere(previous.id)) this.deps.acceptReviews(previous.id, trigger);
    if (!previous) return Promise.resolve();
    this.deps.sessions().denyOpenPermissions(previous.id, 'left');
    // Only a turn of the conversation being left holds its close: a turn still ending in another
    // conversation (a second switch) does not (gap-cleanup-2, task 3.7).
    const turnEnded = this.run.turnThreadId === previous.id ? this.deps.turnEnded() : null;
    this.deps.abort();
    // The session closes once the turn has ended (at once with no turn): closing it right after the
    // abort stops the CLI from confirming the cancel, so the turn would end only after 10 s and the
    // new conversation's Send button would stay disabled meanwhile (gap-cleanup-2, Decision 6).
    const close = () => this.deps.sessions().closeSession(previous.id, 'left');
    return turnEnded ? turnEnded.then(close) : close();
  }

  /** Makes `thread` this view's and the saved current conversation, and shows it. */
  show(thread: ChatThread): void {
    this.run.setCurrentThread(thread.id);
    this.deps.data().currentThreadId = thread.id;

    this.deps.shown(thread);
    this.refreshTitle();
  }

  /**
   * Shows the earlier conversation `id` in this view (conversation-list,
   * Decision 6): the current one changes nothing; one that is gone shows a
   * notice. The next message goes into it, in a new session.
   */
  switchTo(id: string): void {
    if (id === this.run.currentThreadId) return;
    const thread = this.deps.data().threads.find((t) => t.id === id);
    if (!thread) {
      new Notice('That conversation is no longer available');
      return;
    }
    void this.leave('switch');
    this.show(thread);
    this.host.conversations().saveIndex().catch((error: unknown) => this.saveFailed(id, error));
    this.historyLog.info('Switched conversation', { id, messages: thread.messages.length });
  }

  /** Shows the current conversation's title in the toolbar (also after another view renamed it). */
  refreshTitle(): void {
    const thread = this.current();
    this.deps.setTitle(thread ? conversationTitle(thread) : '');
  }

  /** Opens the history list for this view (conversation-list, Decision 1). */
  openHistory(): void {
    const run = this.run;
    new HistoryModal(this.deps.app(), {
      summaries: () => this.host.conversations().summaries(),
      get currentId() { return run.currentThreadId; },
      modelName: (id) => this.deps.modelName(id),
      choose: (id) => this.switchTo(id),
      delete: (id) => this.confirmDelete(id),
    }).open();
  }

  /** Opens the rename dialog for the current conversation (conversation-list, Decision 7). */
  openRename(): void {
    const thread = this.current();
    if (!thread) return;
    new RenameModal(this.deps.app(), conversationTitle(thread), (name) => void this.rename(thread.id, name)).open();
  }

  /** Renames conversation `id`; every chat view shows the new title. Never rejects. */
  async rename(id: string, name: string): Promise<void> {
    let renamed: boolean;
    try {
      renamed = await this.host.conversations().rename(id, name);
    } catch (error) {
      this.saveFailed(id, error);
      this.host.refreshChatTitles();
      return;
    }
    if (!renamed) {
      new Notice('This conversation was saved by a newer version and cannot be renamed');
      return;
    }
    this.host.refreshChatTitles();
  }

  /**
   * Messages of conversation `id` were removed by an edit (message-edit, Decision 7): this view shows it
   * without them, and on a reset drops its open session of it. Only the editing view changes its input.
   */
  messagesRemoved(id: string, options: { reset: boolean }): void {
    const sessions = this.deps.sessions();
    if (options.reset && sessions.hasSession(id)) sessions.resetSession(id);
    if (this.run.currentThreadId !== id) return;
    this.deps.renderMessages();
    this.refreshTitle();
    this.deps.renderTodos(id);
  }

  /** Saves one conversation and the list (conversation-store); never rejects. */
  async save(threadId: string): Promise<void> {
    try {
      await this.host.conversations().save(threadId);
    } catch (error) {
      this.saveFailed(threadId, error);
    }
  }

  /** A conversation save failed: logged each time; the plugin shows one notice per run (design.md Decision 11). */
  saveFailed(threadId: string, error: unknown): void {
    this.historyLog.error('Could not save the conversation', { id: threadId }, error);
    this.host.reportConversationSaveFailure();
  }
}
