// The user's message as Obsidian Markdown (user-message-markdown, design.md
// Decision 2): rendered once, like a reply's text, then given the unresolved
// look on its links. When the render fails, the text shows as typed with its
// wikilinks as note links (note-links), and one warn names the message.

import type { RenderContext } from './context';
import { appendPlainWithLinks, markUnresolved } from './note-links';

/** Renders `text` into `el`; never rejects. */
export async function renderUserMessage(el: HTMLElement, text: string, ctx: RenderContext, messageId: string): Promise<void> {
  try {
    await ctx.renderMarkdown(text, el, { id: messageId, final: true });
  } catch (error) {
    el.empty();
    appendPlainWithLinks(el, text, ctx, messageId);
    el.addClass('kinetic-md-plain');
    ctx.log.warn('User message could not be rendered as Markdown, showing plain text', { message: messageId }, error);
    return;
  }
  // The same look as in the input: a note the agent may not read looks unresolved too (note-link-input-pills, Decision 14).
  markUnresolved(el, ctx, messageId, { scope: true });
}
