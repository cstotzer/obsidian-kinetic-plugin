import { Notice, type Workspace, type WorkspaceLeaf } from 'obsidian';
import type { Log } from '../../core/diagnostics/logger';
import { CopilotChatView, VIEW_TYPE_COPILOT_CHAT } from './chat-view';

/** What the registry reads from the plugin; every member is read per call. */
export interface ChatViewsHost {
  workspace(): Workspace;
  /** Deletes the stored conversation; resolves false when it was not there. */
  deleteStored(id: string): Promise<boolean>;
  /** Starts the deletion of Copilot sessions of deleted conversations. */
  cleanUpSessions(): void;
  conversationLog(): Log;
}

/**
 * The open chat views: finding them, opening and toggling the chat, and what
 * the plugin does to every view at once (conversation-history, chat-controls,
 * runtime-connection).
 */
export class ChatViews {
  constructor(private readonly host: ChatViewsHost) {}

  /** Every open chat view. */
  list(): CopilotChatView[] {
    return this.host.workspace()
      .getLeavesOfType(VIEW_TYPE_COPILOT_CHAT)
      .map((leaf) => leaf.view)
      .filter((view): view is CopilotChatView => view instanceof CopilotChatView);
  }

  /** The conversation the active chat view shows, else the first view's; null without a view or a conversation. */
  shownConversationId(): string | null {
    const view = this.host.workspace().getActiveViewOfType(CopilotChatView) ?? this.list()[0];
    return view?.run.currentThreadId ?? null;
  }

  /** Whether a chat view other than `except` shows conversation `id` (turn-review, Decision 9). */
  shownElsewhere(id: string, except: CopilotChatView): boolean {
    return this.list().some((view) => view !== except && view.run.currentThreadId === id);
  }

  /** The first chat leaf that is a loaded chat view; a deferred leaf is loaded first ("Send to Kinetic chat"). */
  async firstLeafView(): Promise<CopilotChatView | undefined> {
    for (const leaf of this.host.workspace().getLeavesOfType(VIEW_TYPE_COPILOT_CHAT)) {
      await leaf.loadIfDeferred();
      if (leaf.view instanceof CopilotChatView) return leaf.view;
    }
    return undefined;
  }

  async activate(): Promise<void> {
    const workspace = this.host.workspace();

    let leaf = workspace.getLeavesOfType(VIEW_TYPE_COPILOT_CHAT)[0];

    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (rightLeaf) {
        await rightLeaf.setViewState({
          type: VIEW_TYPE_COPILOT_CHAT,
          active: true,
        });
        leaf = workspace.getLeavesOfType(VIEW_TYPE_COPILOT_CHAT)[0];
      }
    }

    if (leaf) await this.show(leaf);
  }

  /** Brings a chat leaf into view and focuses it. */
  private async show(leaf: WorkspaceLeaf): Promise<void> {
    const workspace = this.host.workspace();
    // setActiveLeaf alone leaves a collapsed sidebar closed; revealLeaf expands it.
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
  }

  async toggle(): Promise<void> {
    const leaves = this.host.workspace().getLeavesOfType(VIEW_TYPE_COPILOT_CHAT);

    if (leaves.length > 0) {
      // Close all chat views
      leaves.forEach((leaf) => leaf.detach());
    } else {
      // Open chat view
      await this.activate();
    }
  }

  /** Shows the active chat view, else the first one, and runs `act` on it; opens the chat first when none is open. */
  async withView(act: (view: CopilotChatView) => void): Promise<void> {
    let view = this.host.workspace().getActiveViewOfType(CopilotChatView) ?? this.list()[0];
    if (view) {
      await this.show(view.leaf);
    } else {
      await this.activate();
      view = this.list()[0];
    }
    if (view) act(view);
  }

  /** Shows the active chat view, else the first one, and switches it between compact and verbose. */
  async toggleVerbose(): Promise<void> {
    await this.withView((view) => view.toggleVerbose());
  }

  /**
   * Deletes conversation `id` after the user confirmed (conversation-delete,
   * design.md Decision 4): every chat view leaves it and closes its session
   * first, then the store deletes it and its sessions are deleted. Resolves
   * false when it was not deleted; never rejects.
   */
  async deleteConversation(id: string): Promise<boolean> {
    const views = this.list();
    await Promise.all(views.map((view) => view.conversationDeleting(id)));
    let deleted: boolean;
    try {
      deleted = await this.host.deleteStored(id);
    } catch (error) {
      this.host.conversationLog().error('Could not delete the conversation', { id }, error);
      new Notice('Kinetic could not delete the conversation. See the log.', 10000);
      return false;
    }
    for (const view of views) view.refreshTitle();
    this.host.cleanUpSessions();
    return deleted;
  }

  /**
   * An edit removed messages of conversation `id` (message-edit, design.md Decision 7): every chat view shows it
   * without them, and on a reset drops its open session of it.
   */
  messagesRemoved(id: string, options: { reset: boolean }): void {
    for (const view of this.list()) view.messagesRemoved(id, options);
  }

  /** Every chat view shows its conversation's current title (after a rename). */
  refreshTitles(): void {
    for (const view of this.list()) view.refreshTitle();
  }

  /** The CLI stopped unexpectedly: every chat view ends its running reply (runtime-crash-recovery). */
  endRunningTurns(reason: string): void {
    for (const view of this.list()) view.endRunningTurn(reason);
  }

  /** Cancels running chat turns and closes every chat session before the CLI stops (`cause`: the plugin unloads, or the CLI restarts). */
  async resetSessions(cause: 'unload' | 'restart'): Promise<void> {
    await Promise.all(this.list().map((view) => view.resetSessions(cause)));
  }

  /** Every chat view shows the current model catalog. */
  populateModelSelects(): void {
    for (const view of this.list()) {
      view.populateModelSelect();
    }
  }

  /** Every chat view leaves the conversations the retention limit is about to delete. */
  async leaveConversations(ids: readonly string[]): Promise<void> {
    for (const id of ids) await Promise.all(this.list().map((view) => view.conversationDeleting(id)));
  }

  /** The conversations every chat view shows or runs. */
  heldConversationIds(): string[] {
    return this.list().flatMap((view) => [...view.heldConversationIds()]);
  }
}
