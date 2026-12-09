// The chips above the chat input (vault-context, design.md Decisions 7 and 8):
// the active Markdown note (or its live selection) with a close button, a
// muted restore chip after it was removed, and the selection sent with "Send
// to Kinetic chat". The chat view decides what shows; this only draws it.
import type { ContextItem } from '../../core/vault-context/items';
import { approximateChars } from '../../core/vault-context/prompt';
import type { RenderContext } from './context';
import { contextNoteLinkEl } from './note-links';
import { appendSelectionLabel, selectionLabel } from './selection-label';

export interface ChipRowActions {
  /** × on the active-note chip: the note leaves the context while it stays active. */
  removeActive(): void;
  /** The restore chip: the removed active note comes back. */
  restoreActive(): void;
  /** × on the selection chip. */
  removePinned(): void;
}

export interface ChipRowState {
  /** The items the next message would carry, with their delivery. */
  items: readonly ContextItem[];
  /** The active note whose chip was removed (vault path and name); null when it was not. */
  removedActive: { path: string; name: string } | null;
}

export const REFERENCE_TOOLTIP = (chars: number): string => `Too large to include (about ${approximateChars(chars)} characters). Copilot reads it with the vault tools.`;
export const LEFT_OUT_TOOLTIP = 'Too large to include, and outside the folders the vault tools may read. Not sent.';

/** The text of an item's chip (the chip itself shows the note as a link). */
export function chipText(item: ContextItem): string {
  let text: string;
  if (item.origin === 'pinned') {
    text = selectionLabel({ text: item.text, sourceFile: item.name });
  } else if (item.kind === 'selection' && item.lines) {
    const count = item.lines[1] - item.lines[0] + 1;
    text = `${item.name} · ${count} ${count === 1 ? 'line' : 'lines'} selected`;
  } else {
    text = item.name;
  }
  if (item.delivery === 'reference') text += ' · reference';
  if (item.delivery === 'left-out') text += ' · not sent';
  return text;
}

/** What a state draws, so that a redraw of the same state can be skipped: the item's text only counts where the chip shows it (a pinned selection). */
function drawnKey(state: ChipRowState): string {
  const items = state.items.map((i) => [i.kind, i.origin, i.name, i.path, i.lines, i.delivery, i.chars, i.origin === 'pinned' ? i.text : '']);
  return JSON.stringify([items, state.removedActive]);
}

export class ContextChipRow {
  /** What the row shows now; null before the first draw. */
  private drawn: string | null = null;

  constructor(
    readonly el: HTMLElement,
    private readonly ctx: Pick<RenderContext, 'setIcon' | 'notes'>,
    private readonly actions: ChipRowActions,
  ) {
    el.addClass('kinetic-context-row');
    this.render({ items: [], removedActive: null });
  }

  /**
   * Rebuilds the row; it is empty, and hidden, without a chip. A state the row already shows
   * is left alone: the editor events that follow a mouse press on the close button redraw the
   * same chips, and a button replaced between the press and the release never gets its click.
   */
  render(state: ChipRowState): void {
    const key = drawnKey(state);
    if (key === this.drawn) return;
    this.drawn = key;
    this.el.empty();
    this.el.toggleClass('is-hidden', state.items.length === 0 && state.removedActive === null);
    for (const item of state.items) this.chip(item);
    if (state.removedActive !== null) this.restoreChip(state.removedActive);
  }

  private chip(item: ContextItem): void {
    const classes = ['kinetic-context-chip'];
    if (item.kind === 'selection') classes.push('is-selection');
    if (item.delivery === 'reference') classes.push('is-reference');
    if (item.delivery === 'left-out') classes.push('is-left-out');
    const chip = this.el.createDiv({ cls: classes.join(' ') });
    if (item.delivery === 'reference') chip.setAttribute('aria-label', REFERENCE_TOOLTIP(item.chars));
    if (item.delivery === 'left-out') chip.setAttribute('aria-label', LEFT_OUT_TOOLTIP);
    this.fillLabel(chip.createSpan({ cls: 'kinetic-context-label' }), item);
    const pinned = item.origin === 'pinned';
    const close = chip.createEl('button', {
      cls: 'clickable-icon kinetic-context-remove',
      attr: { 'aria-label': pinned ? 'Remove selection' : 'Remove from context' },
    });
    this.ctx.setIcon(close, 'x');
    close.addEventListener('click', () => (pinned ? this.actions.removePinned() : this.actions.removeActive()));
  }

  /** The chip's text with the note as a link: `<link>`, `<link> · 3 lines selected`, `📎 <link> — start`, and the delivery suffix. */
  private fillLabel(el: HTMLElement, item: ContextItem): void {
    const notes = this.ctx.notes;
    if (item.origin === 'pinned') {
      appendSelectionLabel(el, { text: item.text, sourceFile: item.name, path: item.path }, notes);
    } else {
      el.appendChild(contextNoteLinkEl(notes, item.path, item.name));
      if (item.kind === 'selection' && item.lines) {
        const count = item.lines[1] - item.lines[0] + 1;
        el.appendText(` · ${count} ${count === 1 ? 'line' : 'lines'} selected`);
      }
    }
    if (item.delivery === 'reference') el.appendText(' · reference');
    if (item.delivery === 'left-out') el.appendText(' · not sent');
  }

  /** A muted chip: the removed note as a link (it opens the note), and a separate "+" button that brings it back. */
  private restoreChip(note: { path: string; name: string }): void {
    const chip = this.el.createDiv({ cls: 'kinetic-context-chip is-restore' });
    const link = contextNoteLinkEl(this.ctx.notes, note.path, note.name);
    chip.createSpan({ cls: 'kinetic-context-restore-label' }).appendChild(link);
    const add = chip.createEl('button', {
      cls: 'clickable-icon kinetic-context-add',
      text: '+',
      attr: { 'aria-label': `Add ${link.textContent ?? note.name} to the context` },
    });
    add.addEventListener('click', () => this.actions.restoreActive());
  }
}
