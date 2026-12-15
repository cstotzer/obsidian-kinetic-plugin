// Live Markdown for one text item (chat-transcript design.md Decision 5).
// Finished blocks are rendered once into their own element and never touched
// again; the open last block is rendered again at most every OPEN_BLOCK_MS
// (trailing), and at once when it closes. When the text stops streaming, the
// whole text is rendered once into a fresh element that replaces the blocks.
// A render that fails falls back to plain text, with one warn line per item.
// A render that succeeds gets the unresolved look on its links (note-links,
// design.md Decision 3). An optional `prepare` rewrites each piece of Markdown
// before it renders (note-link-replies, Decision 6); when it throws, the text
// renders as it is, with one warn line per item.

import { displayOpenBlock, splitBlocks } from '../../core/chat/transcript/markdown-blocks';
import type { RenderContext } from './context';
import { markUnresolved } from './note-links';

export const OPEN_BLOCK_MS = 100;

/** Rewrites Markdown before it renders; `open`: the text is the streaming open block. */
export type PrepareMarkdown = (markdown: string, open: boolean) => string;

export class MarkdownStream {
  private closedEls: HTMLElement[] = [];
  private openEl: HTMLElement | null = null;
  private openText = '';
  private renderedOpen: string | null = null;
  private timer: unknown = null;
  private openRendering = false;
  private openPending = false;
  private finalText: string | null = null;
  private warned = false;
  private prepareWarned = false;
  private destroyed = false;

  constructor(
    private readonly el: HTMLElement,
    private readonly ctx: RenderContext,
    private readonly id: string,
    private readonly prepare?: PrepareMarkdown,
  ) {}

  update(markdown: string, streaming: boolean): void {
    if (this.destroyed) return;
    if (!streaming) {
      this.renderFinal(markdown);
      return;
    }
    this.finalText = null;
    const blocks = splitBlocks(markdown);
    let closedNow = false;
    while (this.closedEls.length < blocks.closed.length) {
      const blockEl = this.el.createDiv({ cls: 'kinetic-md-block' });
      if (this.openEl) this.el.insertBefore(blockEl, this.openEl);
      this.closedEls.push(blockEl);
      void this.render(blocks.closed[this.closedEls.length - 1], blockEl);
      closedNow = true;
    }
    this.openText = displayOpenBlock(blocks);
    if (closedNow) {
      this.cancelTimer();
      void this.renderOpen();
    } else if (this.openText !== this.renderedOpen && this.timer === null) {
      this.timer = this.ctx.timers.setTimeout(() => {
        this.timer = null;
        void this.renderOpen();
      }, OPEN_BLOCK_MS);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.cancelTimer();
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.ctx.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  /** Renders the open block; a request while one runs becomes one follow-up render. */
  private async renderOpen(): Promise<void> {
    if (this.openRendering) {
      this.openPending = true;
      return;
    }
    this.openRendering = true;
    try {
      do {
        this.openPending = false;
        const text = this.openText;
        if (text === this.renderedOpen) continue;
        // Render into a new element and swap, so the old text stays until the new one is there.
        const next = this.el.createDiv({ cls: 'kinetic-md-block kinetic-md-open' });
        await this.render(text, next, true, false);
        if (this.destroyed || this.finalText !== null) {
          next.remove();
          return;
        }
        this.openEl?.remove();
        this.openEl = next;
        this.renderedOpen = text;
      } while (this.openPending);
    } finally {
      this.openRendering = false;
    }
  }

  private renderFinal(markdown: string): void {
    if (this.finalText === markdown) return;
    this.finalText = markdown;
    this.cancelTimer();
    const fresh = this.el.createDiv({ cls: 'kinetic-md-final' });
    void this.render(markdown, fresh, false, true).then(() => {
      if (this.finalText !== markdown || this.destroyed) {
        fresh.remove();
        return;
      }
      for (const child of [...Array.from(this.el.children)]) if (child !== fresh) child.remove();
      this.closedEls = [];
      this.openEl = null;
      this.renderedOpen = null;
    });
  }

  /** The Markdown as it renders: through `prepare`, or as it is when that is absent or throws. */
  private prepared(markdown: string, open: boolean): string {
    if (!this.prepare) return markdown;
    try {
      return this.prepare(markdown, open);
    } catch (error) {
      if (!this.prepareWarned) {
        this.prepareWarned = true;
        this.ctx.log.warn('Note paths could not be shown as links, showing the text unchanged', { id: this.id }, error);
      }
      return markdown;
    }
  }

  /** `final`: the whole text, not a block of a text that is still streaming (the guard logs only those). */
  private async render(markdown: string, target: HTMLElement, open = false, final = false): Promise<void> {
    try {
      await this.ctx.renderMarkdown(this.prepared(markdown, open), target, { id: this.id, final });
    } catch (error) {
      target.empty();
      target.textContent = markdown;
      target.addClass('kinetic-md-plain');
      if (!this.warned) {
        this.warned = true;
        this.ctx.log.warn('Markdown could not be rendered, showing plain text', { id: this.id }, error);
      }
      return;
    }
    markUnresolved(target, this.ctx, this.id);
  }
}
