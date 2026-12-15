// The messages of the shown conversation (chat-view-split, design.md Q1): one
// MessageView per message, the queued block kept last, which reply offers
// Regenerate, and the scroll that follows new content only while the user is
// near the end (chat-transcript, design.md Decision 5; user-message-markdown,
// Decision 7), also when a shown message grows later (an embed loads;
// gap-cleanup-2, Decision 1). A plain class the chat view builds; the DOM handles come from
// its deps, read per call, so a replaced handle reaches it.
import { Notice } from 'obsidian';
import type { ChatMessage, ChatThread } from '../../core/chat/types';
import type { ContextLabel } from '../../core/vault-context/items';
import type { TranscriptItem } from '../../core/chat/transcript/items';
import { regenerableReplyId } from '../../core/chat-session/message-regenerate';
import type { RenderContext } from './context';
import { MessageView } from './message-view';

/** How close to the bottom the messages must be for the chat to follow new content. */
export const FOLLOW_BOTTOM_PX = 40;

/**
 * Whether the messages stay pinned to their end after a scroll event
 * (user-message-markdown, Decision 7): at the end they are; a move up away
 * from it unpins; anything else (content growing, scroll anchoring) keeps the state.
 * A move up while the content got shorter (`lastHeight`) is the browser's, not the
 * user's: a completed reply replaces its streamed blocks, and its images have not
 * loaded yet (safe-reply-rendering verify).
 */
export function nextPinned(pinned: boolean, lastTop: number, lastHeight: number, el: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  if (isNearBottom(el)) return true;
  if (el.scrollTop < lastTop && el.scrollHeight >= lastHeight) return false;
  return pinned;
}

/** Whether a scrolled element shows its end, give or take FOLLOW_BOTTOM_PX. */
export function isNearBottom(el: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_BOTTOM_PX;
}

export interface MessageListDeps {
  /** The messages element `buildUI` made; null before it. */
  el(): HTMLElement | null;
  /** The queued messages' element, which stays the last child. */
  queueEl(): HTMLElement | undefined;
  currentThread(): ChatThread | null;
  renderContext(): RenderContext;
  /** Listens to `type` on `el` for the life of the view (Obsidian's `registerDomEvent`). */
  listen<K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, handler: (event: HTMLElementEventMap[K]) => void): void;
  /** Insert on a reply. */
  insert(text: string): void;
  /** Edit on a user message. */
  edit(message: ChatMessage): Promise<void>;
  /** Regenerate on the last reply. */
  regenerate(message: ChatMessage): Promise<void>;
}

export class MessageList {
  /** Each shown message, by message id. */
  views: Map<string, MessageView> = new Map();
  /** Whether the messages show their end: set by each scroll, so growth below does not unset it (user-message-markdown, Decision 7). */
  pinned = true;
  /**
   * Watches every shown message, whose embeds (images, notes) load after it is
   * shown, and keeps a pinned view at the bottom (gap-cleanup-2, Decision 1).
   */
  resize: ResizeObserver | null = null;
  /** The ids of the shown user messages, the ones that lay out context labels. */
  private readonly userIds = new Set<string>();
  /**
   * Where the messages were scrolled to last, by the user or by the list itself: a
   * scroll event that finds them higher up is a move up and unpins. The list's own
   * scrolls set it too, so its scroll to the end of a shorter conversation is not
   * read as a move up (gap-cleanup-2 verify, task 2.2).
   */
  private lastTop = 0;
  /** How tall the messages were then, so a move up that only follows shrinking content is told apart. */
  private lastHeight = 0;

  constructor(private readonly deps: MessageListDeps) {}

  /** Starts following the scroll of the messages element `el`, which `buildUI` just made. */
  attach(el: HTMLElement): void {
    // A user who scrolls away is not pulled back when a user message grows (user-message-markdown, Decision 7).
    // Only a move up, away from the end, unpins: growth and scroll anchoring never move up.
    this.remember(el);
    this.deps.listen(el, 'scroll', () => {
      this.pinned = nextPinned(this.pinned, this.lastTop, this.lastHeight, el);
      this.remember(el);
    });
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver((entries) => {
        // The labels under a user message count which of them no longer fit its line (vault-context);
        // they depend on that message's own width, so only the resized user messages are laid out again.
        const resized = new Set<Element>(entries?.map((entry) => entry.target) ?? []);
        for (const [id, view] of this.views) {
          if (this.userIds.has(id) && resized.has(view.el)) view.layoutContext();
        }
        if (this.pinned) this.scrollToEnd(el);
      });
    }
  }

  /** Stops watching the messages (the view is closing). */
  detach(): void {
    this.resize?.disconnect();
    this.resize = null;
  }

  /** Brings a shown message's top into view; a message that is not shown does nothing. */
  scrollTo(messageId: string): void {
    this.views.get(messageId)?.el.scrollIntoView({ block: 'start' });
  }

  /** Destroys the message views (the view is closing). */
  destroy(): void {
    for (const view of this.views.values()) view.destroy();
    this.views.clear();
    this.userIds.clear();
  }

  /** Draws the shown conversation's messages again, from the start. */
  renderAll(): void {
    const el = this.deps.el();
    if (!el) return;

    el.empty();
    this.resize?.disconnect();
    for (const view of this.views.values()) view.destroy();
    this.views.clear();
    this.userIds.clear();
    const queueEl = this.deps.queueEl();
    if (queueEl) el.appendChild(queueEl);

    const currentThread = this.deps.currentThread();
    if (!currentThread) return;

    for (const message of currentThread.messages) this.show(message);
    this.refreshRegenerate();

    this.scrollToBottom(true);
  }

  /** Only the reply `regenerableReplyId` names offers Regenerate; every other one loses it (message-regenerate, Decision 1). */
  refreshRegenerate(): void {
    const id = regenerableReplyId(this.deps.currentThread());
    for (const [messageId, view] of this.views) view.setRegenerate(messageId === id);
  }

  /** Builds a message's view (src/ui/chat/message-view.ts); Copy and Insert act through this list's deps. */
  renderMessage(message: ChatMessage): MessageView {
    return new MessageView(message, this.deps.renderContext(), {
      copy: (text) => {
        void navigator.clipboard.writeText(text).then(() => {
          new Notice('Copied to clipboard');
        });
      },
      insert: (text) => this.deps.insert(text),
      edit: (message) => void this.deps.edit(message),
      regenerate: (message) => void this.deps.regenerate(message),
    });
  }

  /** Adds a message to the end of the shown conversation. */
  show(message: ChatMessage): void {
    const el = this.deps.el();
    if (!el) return;
    const view = this.renderMessage(message);
    const earlier = this.views.get(message.id);
    if (earlier) {
      this.resize?.unobserve(earlier.el);
      earlier.destroy();
    }
    this.views.set(message.id, view);
    if (message.role === 'user') this.userIds.add(message.id);
    else this.userIds.delete(message.id);
    // Above the queued messages, which stay last.
    const queueEl = this.deps.queueEl();
    if (queueEl) el.insertBefore(view.el, queueEl);
    else el.appendChild(view.el);
    this.resize?.observe(view.el);
  }

  /**
   * While a reply waits or streams: shows `content` as its status line
   * ("Copilot is starting…"; empty clears it). When it is final
   * (`isStreaming` false): ends the streaming look and adds Copy and Insert
   * when the reply has text of its own.
   */
  updateMessageContent(messageId: string, content: string, isStreaming = true): void {
    const view = this.views.get(messageId);
    if (!view) return;

    if (isStreaming) view.setStarting(content);
    else view.finish(this.deps.currentThread()?.messages.find((m) => m.id === messageId));

    this.scrollToBottom();
  }

  /** Shows a reply's current items in its transcript view. */
  renderReply(messageId: string, items: readonly TranscriptItem[]): void {
    this.views.get(messageId)?.render(items);
    this.scrollToBottom();
  }

  /** The labels of the context a user message carried, under that message. */
  setContext(messageId: string, labels: ContextLabel[]): void {
    this.views.get(messageId)?.setContext(labels);
  }

  /** Switches every message between compact and verbose. */
  setVerbose(verbose: boolean): void {
    for (const view of this.views.values()) view.setVerbose(verbose);
  }

  /**
   * Follows new content only while the user is near the bottom (within
   * FOLLOW_BOTTOM_PX), so a user who scrolled up is not pulled down
   * (chat-transcript, design.md Decision 5). `force` scrolls anyway: a sent
   * message and a reopened conversation start at the bottom.
   */
  scrollToBottom(force = false): void {
    const el = this.deps.el();
    if (!el) return;
    if (force || isNearBottom(el)) {
      this.scrollToEnd(el);
      this.pinned = true;
    }
  }

  /** Scrolls `el` to its end and records where that left it (the browser clamps `scrollTop`). */
  private scrollToEnd(el: HTMLElement): void {
    el.scrollTop = el.scrollHeight;
    this.remember(el);
  }

  private remember(el: HTMLElement): void {
    this.lastTop = el.scrollTop;
    this.lastHeight = el.scrollHeight;
  }

  /** Whether the messages show their end now. */
  nearBottom(): boolean {
    const el = this.deps.el();
    return !!el && isNearBottom(el);
  }
}
