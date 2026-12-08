// The label of a selection attached to the chat input (the chip) and of a
// queued message's selection (chat-queue, design.md Decision 5): a paperclip,
// the source note as a link, and the start of the selected text
// (note-link-display, Decision 5).
import type { SelectionContext } from '../../core/chat/queue';
import type { NoteResolver } from './context';
import { contextNoteLinkEl } from './note-links';

const PREVIEW_CHARS = 60;

/** The start of the selected text on one line; leading blank lines would otherwise fill the preview with nothing. */
function previewOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > PREVIEW_CHARS ? line.slice(0, PREVIEW_CHARS) + '...' : line;
}

/** The label as text: `📎 Note — start of the text`. */
export function selectionLabel(selection: Pick<SelectionContext, 'text' | 'sourceFile'>): string {
  return `\u{1F4CE} ${selection.sourceFile} \u2014 ${previewOf(selection.text)}`;
}

/** Builds the label into `el`, with the source note as a link. */
export function appendSelectionLabel(el: HTMLElement, selection: Pick<SelectionContext, 'text' | 'sourceFile' | 'path'>, notes: NoteResolver | undefined): void {
  el.appendText('\u{1F4CE} ');
  // A selection queued without its note's path (an older one) names it as text.
  if (selection.path) el.appendChild(contextNoteLinkEl(notes, selection.path, selection.sourceFile));
  else el.appendText(selection.sourceFile);
  el.appendText(` \u2014 ${previewOf(selection.text)}`);
}
