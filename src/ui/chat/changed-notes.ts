// The Changed notes block above the chat input (turn-review, design.md
// Decision 8; change-sets, D4): one group per agent reply, headed by the reply
// with Accept and Decline for it, under it one row per note the reply changed,
// with Accept and Decline, and Accept all and Decline all below. Empty and
// hidden without an open review. The chat view decides when it redraws; this
// only draws it. It imports nothing from Obsidian: `setIcon`, the modifier-key
// test and the button style come in through the context.
import type { ReviewGroup } from '../../core/vault-tools/review';
import type { NoteResolver } from './context';
import { contextNoteLinkEl } from './note-links';
import type { ReviewHost } from './review-host';

export interface ChangedNotesContext {
  /** Puts an icon into `el` (Obsidian's setIcon). */
  setIcon(el: HTMLElement, icon: string): void;
  /** Styles a button as destructive (Decision 12). */
  destructive(el: HTMLElement): void;
  /** Whether the click asks for a new tab or split (`Keymap.isModEvent`). */
  isModEvent(event: MouseEvent): boolean;
  notes?: NoteResolver;
  /** The user message of the reply `turn` in the shown conversation, or null when it is not there. */
  reply(turn: string): { text: string; messageId: string } | null;
  /** Scrolls the chat to a message. */
  scrollTo(messageId: string): void;
  /** An action threw: the chat view logs it. */
  onError(error: unknown): void;
}

export const BLOCK_TOOLTIP = "The agent's changes to these notes. Leaving this conversation or restarting Obsidian accepts them.";

const basename = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/i, '');

/** How much of the user's message names a reply. */
const REPLY_NAME_CHARS = 48;

/** The time of a reply, with the date in front when it was not today, in the user's locale. */
function replyTime(at: number, now: number): string {
  const when = new Date(at);
  const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return when.toDateString() === new Date(now).toDateString() ? time : `${when.toLocaleDateString()} ${time}`;
}

/** The first non-empty line of the message, whitespace collapsed and cut; `''` when there is none. */
function replyName(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).find((l) => l !== '') ?? '';
  return line.length > REPLY_NAME_CHARS ? `${line.slice(0, REPLY_NAME_CHARS)}…` : line;
}

/** A group's header: the start of the reply's message and the time of its first change; without the message, the time alone. */
export function replyLabel(text: string | null, at: number, now: number): string {
  const name = text === null ? '' : replyName(text);
  return name === '' ? `Reply at ${replyTime(at, now)}` : `${name} · ${replyTime(at, now)}`;
}

export class ChangedNotesView {
  constructor(
    readonly el: HTMLElement,
    private readonly ctx: ChangedNotesContext,
    private readonly host: ReviewHost,
    /** The conversation this view shows, read per call. */
    private readonly conversationId: () => string | null,
  ) {
    el.addClass('kinetic-changed-notes');
    this.render();
  }

  /** Redraws from the host's current reviews. */
  render(): void {
    this.el.empty();
    const id = this.conversationId();
    const groups = id ? this.host.groups(id) : [];
    this.el.toggleClass('is-hidden', groups.length === 0);
    if (!id || groups.length === 0) return;

    const header = this.el.createDiv({ cls: 'kinetic-changed-notes-header', attr: { 'aria-label': BLOCK_TOOLTIP } });
    header.createSpan({ cls: 'kinetic-changed-notes-title', text: 'Changed notes' });
    const count = new Set(groups.flatMap((g) => g.notes.map((n) => n.path))).size;
    header.createSpan({ cls: 'kinetic-changed-notes-count', text: String(count) });

    const list = this.el.createDiv({ cls: 'kinetic-changed-notes-list' });
    for (const group of groups) this.renderGroup(list, id, group);

    const footer = this.el.createDiv({ cls: 'kinetic-changed-notes-footer' });
    footer.createEl('button', { text: 'Accept all' }).addEventListener('click', () => this.host.acceptAll(id));
    const declineAll = footer.createEl('button', { text: 'Decline all' });
    this.ctx.destructive(declineAll);
    declineAll.addEventListener('click', () => this.run(this.host.declineAll(id)));
  }

  private renderGroup(list: HTMLElement, id: string, group: ReviewGroup): void {
    const el = list.createDiv({ cls: 'kinetic-changed-notes-group' });
    const header = el.createDiv({ cls: 'kinetic-changed-notes-group-header' });
    const message = this.ctx.reply(group.turn);
    const label = replyLabel(message?.text ?? null, group.at, Date.now());
    const title = header.createSpan({ cls: 'kinetic-changed-notes-group-label', text: label });
    if (message) {
      title.addClass('kinetic-changed-notes-group-link');
      title.addEventListener('click', () => this.ctx.scrollTo(message.messageId));
    }
    // The buttons name the reply without its time; a reply without a message has only the time.
    const name = (message && replyName(message.text)) || label;
    this.addActions(
      header,
      [`Accept the agent's changes from "${name}"`, () => this.host.acceptReply(id, group.turn)],
      [`Decline the agent's changes from "${name}"`, () => this.run(this.host.declineReply(id, group.turn))]
    );
    for (const note of group.notes) {
      const item = el.createDiv({ cls: 'kinetic-changed-notes-row' });
      if (note.created) {
        const mark = item.createSpan({ cls: 'kinetic-changed-notes-created', attr: { 'aria-label': 'Created by the agent in this reply' } });
        this.ctx.setIcon(mark, 'file-plus');
      }
      const link = contextNoteLinkEl(this.ctx.notes, note.path, basename(note.path));
      link.addEventListener('click', (event: MouseEvent) => {
        event.preventDefault();
        this.run(this.host.open(id, note.path, this.ctx.isModEvent(event)));
      });
      item.createSpan({ cls: 'kinetic-changed-notes-label' }).appendChild(link);
      // Where this reply's first open move started (design.md D12).
      if (note.movedFrom) item.createSpan({ cls: 'kinetic-changed-notes-moved', text: `moved from ${note.movedFrom.replace(/\.md$/, '')}` });
      const noteName = link.textContent ?? basename(note.path);
      this.addActions(
        item,
        [`Accept this reply's changes in ${noteName}`, () => this.host.accept(id, note.path, group.turn)],
        [`Decline this reply's changes in ${noteName}`, () => this.run(this.host.decline(id, note.path, group.turn))]
      );
    }
  }

  private addActions(parent: HTMLElement, accept: [string, () => void], decline: [string, () => void]): void {
    const actions = parent.createDiv({ cls: 'kinetic-changed-notes-actions' });
    const yes = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': accept[0] } });
    this.ctx.setIcon(yes, 'check');
    yes.addEventListener('click', accept[1]);
    const no = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': decline[0] } });
    this.ctx.setIcon(no, 'x');
    this.ctx.destructive(no);
    no.addEventListener('click', decline[1]);
  }

  private run(action: Promise<void>): void {
    action.catch((error: unknown) => this.ctx.onError(error));
  }
}
