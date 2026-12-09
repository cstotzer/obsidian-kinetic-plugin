// The "Instructions:" row under the chat header (instruction-notes, design.md Q4
// and Q6): the instruction notes as links with their shortest label, a left-out
// or unreadable note marked with the reason as a tooltip, and a marker on a note
// changed since the session started. The chat view decides what shows; this only
// draws it, and the row is hidden without a note.
import { INSTRUCTIONS_BUDGET, formatCount } from '../../core/chat-session/instruction-notes';
import type { InstructionsView, InstructionsViewNote } from '../../core/chat-session/instructions-view';
import type { RenderContext } from './context';
import { contextNoteLinkEl } from './note-links';

export const INSTRUCTIONS_LABEL = 'Instructions:';
export const UNREADABLE_TOOLTIP = 'Could not be read';
export const CHANGED_TOOLTIP = "Changed since this conversation's session started; applies in a new conversation.";
export const leftOutTooltip = (size: number): string => `Left out: ${formatCount(size)} characters, over the budget of ${formatCount(INSTRUCTIONS_BUDGET)}`;

export class InstructionsRow {
  constructor(
    readonly el: HTMLElement,
    private readonly ctx: Pick<RenderContext, 'notes'>,
  ) {
    el.addClass('kinetic-instructions-row');
    this.render(null);
  }

  /** Rebuilds the row; it is empty, and hidden, without a note. */
  render(view: InstructionsView | null): void {
    this.el.empty();
    const notes = view?.notes ?? [];
    this.el.toggleClass('is-hidden', notes.length === 0);
    if (notes.length === 0) return;
    this.el.createSpan({ cls: 'kinetic-instructions-label', text: INSTRUCTIONS_LABEL });
    for (const note of notes) this.note(note);
  }

  private note(note: InstructionsViewNote): void {
    const classes = ['kinetic-instructions-note'];
    if (note.status === 'left-out') classes.push('kinetic-instructions-note-left-out');
    if (note.status === 'unreadable') classes.push('kinetic-instructions-note-unreadable');
    const el = this.el.createSpan({ cls: classes.join(' ') });
    if (note.status === 'left-out') el.setAttribute('aria-label', leftOutTooltip(note.size));
    if (note.status === 'unreadable') el.setAttribute('aria-label', UNREADABLE_TOOLTIP);
    const name = note.path.split('/').pop()?.replace(/\.md$/i, '') ?? note.path;
    el.appendChild(contextNoteLinkEl(this.ctx.notes, note.path, name));
    if (note.changed) {
      const marker = el.createSpan({ cls: 'kinetic-instructions-changed', text: '●' });
      marker.setAttribute('aria-label', CHANGED_TOOLTIP);
      marker.setAttribute('data-change', note.changed);
    }
  }
}
