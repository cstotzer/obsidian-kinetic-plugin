// Tool, sub-agent and folded blocks (chat-transcript design.md Decision 5).
// Collapsed: one row with a status dot, the name in bold, the summary, the MCP
// server, the duration (and in verbose the start time). Expanded: IN with the
// main argument first (verbose: every argument), OUT with the output, cut at
// 40 lines or 4,000 characters with "Show all", a diff shown as diff code.
// Expanded parts are built on expand and dropped on collapse. A block that
// did not succeed shows its short reason on the row in its ending's colour, and
// the full text under ERROR, REFUSED, DENIED or CANCELLED when expanded
// (tool-block-outcomes, Decisions 3 and 5). A block without an ending (saved
// by an earlier version) keeps the look its status gives. A skill the model
// loads is one compact row, "Loaded skill <name>", the name linking to the
// skill note; it expands to the reason only (skill-tool).

import type { ItemStatus, SubagentItem, ToolItem, TranscriptItem } from '../../../core/chat/transcript/items';
import { detailLabel, endingClass, shortReason } from '../../../core/chat/transcript/ending';
import { foldedCalls, type FoldedItem } from '../../../core/chat/transcript/fold';
import { isSkillLoad } from '../../../core/chat/transcript/skill-row';
import { isWrappedLink } from '../../../core/chat/transcript/summary';
import { CREATE_NOTE, MOVE_NOTE } from '../../../core/vault-tools/plan';
import type { RenderContext } from '../context';
import type { EntryView } from '../keyed-list';
import { formatDuration, formatTime } from '../format';
import { isNotePath } from '../../../core/notes/note-identity';
import { markUnresolved, noteIdentityLinkEl, toolPathLinkEl } from '../note-links';

export const OUTPUT_PREVIEW_LINES = 40;
export const OUTPUT_PREVIEW_CHARS = 4_000;

export const STATUS_ICONS: Record<ItemStatus, string> = {
  running: 'loader-circle',
  succeeded: 'check',
  failed: 'x',
  denied: 'ban',
  stopped: 'square',
};

export const STATUS_LABELS: Record<ItemStatus, string> = {
  running: 'Running',
  succeeded: 'Done',
  failed: 'Failed',
  denied: 'Denied',
  stopped: 'Stopped',
};

/** The output cut for display: the first 40 lines or 4,000 characters, whichever comes first. */
export function previewOutput(text: string): { text: string; cut: boolean } {
  let end = Math.min(text.length, OUTPUT_PREVIEW_CHARS);
  let lines = 0;
  for (let i = 0; i < end; i++) {
    if (text[i] === '\n' && ++lines >= OUTPUT_PREVIEW_LINES) {
      end = i;
      break;
    }
  }
  return end < text.length ? { text: text.slice(0, end), cut: true } : { text, cut: false };
}

/** Whether tool output is a diff: a git header, a ---/+++ pair, or @@ hunk lines. */
export function looksLikeDiff(text: string): boolean {
  if (/^diff --git /m.test(text)) return true;
  if (/^--- .*$/m.test(text) && /^\+\+\+ .*$/m.test(text)) return true;
  return /^@@ [-+]\d+(?:,\d+)? [-+]\d+(?:,\d+)? @@/m.test(text);
}

/** A code fence longer than any backtick run in `text`. */
function fence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(longest + 1);
}

/** The short reason a block's row shows, and its colour class; null for none. */
export function rowReason(item: ToolItem | SubagentItem): { text: string; cls: string } | null {
  if (item.ending !== undefined) {
    return item.ending !== 'succeeded' && item.endingReason ? { text: item.endingReason, cls: endingClass(item.ending) } : null;
  }
  // Saved by an earlier version: a failed call's error, as before (a sub-agent's first line).
  if (item.status !== 'failed' || !item.error) return null;
  return { text: item.kind === 'subagent' ? shortReason(item.error) : item.error, cls: 'is-failed' };
}

const REASON_CLASSES = ['is-failed', 'is-denied', 'is-stopped', 'is-succeeded'];

/** The block's row: status dot, bold name, summary, the short reason when it did not succeed, server tag, duration and start time. */
class Row {
  readonly el: HTMLElement;
  private readonly dot: HTMLElement;
  private readonly name: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly extra: HTMLElement;
  private readonly error: HTMLElement;
  private readonly tag: HTMLElement;
  private readonly duration: HTMLElement;
  private readonly time: HTMLElement;
  private icon = '';

  constructor(parent: HTMLElement, private readonly ctx: RenderContext, onClick: () => void) {
    this.el = parent.createDiv({ cls: 'kinetic-transcript-row is-clickable' });
    this.dot = this.el.createSpan({ cls: 'kinetic-transcript-dot' });
    this.name = this.el.createSpan({ cls: 'kinetic-transcript-name' });
    this.summary = this.el.createSpan({ cls: 'kinetic-transcript-summary' });
    this.extra = this.el.createSpan({ cls: 'kinetic-transcript-arg' });
    this.error = this.el.createSpan({ cls: 'kinetic-transcript-error' });
    this.tag = this.el.createSpan({ cls: 'kinetic-transcript-tag' });
    this.duration = this.el.createSpan({ cls: 'kinetic-transcript-duration' });
    this.time = this.el.createSpan({ cls: 'kinetic-transcript-time' });
    // A click on a link in the row opens it (the chat view's handler) and leaves the row as it is.
    this.el.addEventListener('click', (event: MouseEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.('a.internal-link')) return;
      onClick();
    });
  }

  /** An extra class on the summary, for a row that styles its own. */
  classifySummary(cls: string): void {
    this.summary.addClass(cls);
  }

  /**
   * `link`: the vault path the shown path links to (note-links, design.md
   * Decision 6), in the summary, or in the extra span when there is a title.
   * A note (`note`) shows as its identity link (label, `data-note-path`); any
   * other file keeps its shortened path (note-link-display, Decision 5).
   */
  set(status: ItemStatus, name: string, summary: string, opts: { extra?: string; reason?: { text: string; cls: string } | null; tag?: string; startedAt: number; endedAt?: number; link?: RowLink }): void {
    const icon = STATUS_ICONS[status];
    if (icon !== this.icon) {
      this.dot.empty();
      this.ctx.setIcon(this.dot, icon);
      this.icon = icon;
    }
    for (const s of Object.keys(STATUS_ICONS)) this.dot.removeClass(`is-${s}`);
    this.dot.addClass(`is-${status}`);
    this.dot.setAttribute('aria-label', STATUS_LABELS[status]);
    this.name.setText(name);
    this.summary.setText(summary === name ? '' : summary);
    this.extra.setText(opts.extra ?? '');
    if (opts.link) {
      const el = opts.link.in === 'summary' ? this.summary : this.extra;
      const text = el.textContent ?? '';
      if (text) {
        el.empty();
        const notes = this.ctx.notes;
        const link = opts.link;
        if (link.kind === 'plain') {
          // A note the tool scope refuses: the text without `.md`, no link (note-link-display, Decision 5).
          el.setText(link.text ?? text.replace(/\.md$/i, ''));
        } else if (link.kind === 'missing' && notes) {
          // A note that does not exist (yet): the unresolved identity link, which never creates it.
          el.appendChild(noteIdentityLinkEl(notes.noteIdentity(link.target), link.target, false));
        } else if (link.kind === 'found') {
          // The target is a path the vault gave, so the note exists (and the click path is exact, note-link-display N2).
          el.appendChild(link.note && notes ? noteIdentityLinkEl(notes.noteIdentity(link.target), link.target, true) : toolPathLinkEl(link.target, text));
        }
      }
    }
    // The short reason (e.g. "refused: config"), once, in the ending's colour; the full text is in the expanded body.
    const reason = opts.reason ?? null;
    this.error.setText(reason?.text ?? '');
    this.error.toggleClass('is-hidden', !reason);
    for (const cls of REASON_CLASSES) this.error.toggleClass(cls, reason?.cls === cls);
    this.tag.setText(opts.tag ?? '');
    this.tag.toggleClass('is-hidden', !opts.tag);
    this.duration.setText(opts.endedAt !== undefined ? formatDuration(opts.endedAt - opts.startedAt) : '');
    this.time.setText(formatTime(opts.startedAt));
  }
}

function section(parent: HTMLElement, label: string): HTMLElement {
  const el = parent.createDiv({ cls: 'kinetic-transcript-section' });
  el.createDiv({ cls: 'kinetic-transcript-section-label', text: label });
  return el;
}

/** How a tool row shows its path argument: an existing file, a note that does not exist, or the refused note's text. */
type RowLink =
  | { kind: 'found'; target: string; in: 'summary' | 'extra'; note: boolean }
  | { kind: 'missing'; target: string; in: 'summary' | 'extra' }
  /** `text`: the text to show instead of the row's own (a link's note part, without brackets). */
  | { kind: 'plain'; in: 'summary' | 'extra'; text?: string };

export class ToolView implements EntryView<ToolItem> {
  private readonly row: Row;
  private readonly progress: HTMLElement;
  private body: HTMLElement | null = null;
  private expanded = false;
  private showAll = false;
  private item: ToolItem;

  constructor(private readonly el: HTMLElement, item: ToolItem, private readonly ctx: RenderContext) {
    this.item = item;
    el.addClass('kinetic-transcript-tool');
    this.row = new Row(el, ctx, () => this.toggle());
    this.progress = el.createDiv({ cls: 'kinetic-transcript-progress' });
    this.update(item);
  }

  update(item: ToolItem): void {
    this.item = item;
    if (isSkillLoad(item)) {
      this.updateSkill(item);
      return;
    }
    // With a title, the shortened main argument goes next to it.
    const extra = item.title && item.mainArg && item.mainArg !== item.summary ? shortArg(item.mainArg) : undefined;
    // Resolved on each update, so a file the tool itself creates links once the call ends.
    const target = this.pathTarget(item);
    const slot = item.title ? 'extra' as const : 'summary' as const;
    // A note shows as its link with its label; any other file keeps its shortened path (note-link-display, Decision 5).
    let link: RowLink | undefined;
    if (target) link = { kind: 'found', target, in: slot, note: isNotePath(target) };
    else if (item.name === MOVE_NOTE && item.mainArg && item.mainArgIsPath) {
      // A moved note is not at its old place any more: that place as text, folders included, never a link.
      const old = isWrappedLink(item.mainArg) ? linkTextOfArg(item.mainArg).split('#')[0].trim().replace(/^\/+/, '') : item.mainArg;
      link = { kind: 'plain', in: slot, text: old.replace(/\.md$/i, '') || undefined };
    } else {
      // A path to a note that does not exist: the unresolved link, or the text without `.md` when the scope refuses it.
      const missing = this.missingNote(item);
      if (missing) link = missing.inScope ? { kind: 'missing', target: missing.path, in: slot } : { kind: 'plain', in: slot };
      // A create's link refused before any card: its note part as text, not `[[…]]` (Decision 11).
      else if (item.name === CREATE_NOTE && item.mainArg && item.mainArgIsPath && isWrappedLink(item.mainArg)) {
        link = { kind: 'plain', in: slot, text: notePartOfLink(item.mainArg) };
      }
    }
    this.row.set(item.status, item.name, item.summary, { extra, reason: rowReason(item), tag: item.mcpServer, startedAt: item.startedAt, endedAt: item.endedAt, link });
    this.el.toggleClass('is-denied', item.status === 'denied');
    this.progress.setText(item.status === 'running' && item.progress ? item.progress : '');
    if (this.expanded) this.renderBody();
  }

  private updateSkill(item: ToolItem): void {
    const name = item.mainArg ?? '';
    const label = item.status === 'running' ? 'Loading skill' : item.status === 'succeeded' ? 'Loaded skill' : 'Could not load skill';
    // Looked up on each update: a skill note gone since shows the bare name.
    const path = name ? this.ctx.skillNotePath?.(name) ?? null : null;
    const link: RowLink | undefined = path ? { kind: 'found', target: path, in: 'summary', note: false } : undefined;
    this.el.addClass('kinetic-skill-row');
    this.row.classifySummary('kinetic-skill-row-name');
    this.row.set(item.status, label, name, { reason: rowReason(item), startedAt: item.startedAt, endedAt: item.endedAt, link });
    this.el.toggleClass('is-denied', item.status === 'denied');
    this.progress.setText('');
    if (this.expanded) this.renderBody();
  }

  /**
   * The existing vault file the call's path argument names (note-links, design.md
   * Decision 6), else null. An argument in `[[…]]` is resolved as a link, its
   * display text dropped (note-link-tools, Decision 9).
   */
  private pathTarget(item: ToolItem): string | null {
    if (!item.mainArgIsPath || !item.mainArg || !this.ctx.notes) return null;
    if (isWrappedLink(item.mainArg)) return this.ctx.notes.resolveNote(linkTextOfArg(item.mainArg));
    return this.ctx.notes.vaultPathOf(item.mainArg);
  }

  /** The note a path argument names that does not exist yet (not an argument in `[[…]]`), else null. */
  private missingNote(item: ToolItem): { path: string; inScope: boolean } | null {
    if (!item.mainArgIsPath || !item.mainArg || isWrappedLink(item.mainArg)) return null;
    return this.ctx.notes?.missingNote(item.mainArg) ?? null;
  }

  private toggle(): void {
    this.expanded = !this.expanded;
    this.el.toggleClass('is-expanded', this.expanded);
    if (this.expanded) this.renderBody();
    else {
      this.body?.remove();
      this.body = null;
      this.showAll = false;
    }
  }

  private renderBody(): void {
    this.body?.remove();
    const body = this.el.createDiv({ cls: 'kinetic-transcript-body' });
    this.body = body;
    const item = this.item;

    // A skill load shows no input: only why it failed.
    const input = isSkillLoad(item) ? undefined : item.mainArg ?? (this.ctx.verbose ? undefined : item.argsText);
    if (input || (this.ctx.verbose && item.argsText)) {
      const inEl = section(body, 'IN');
      if (input) {
        const pre = inEl.createEl('pre', { cls: 'kinetic-transcript-code' });
        const target = input === item.mainArg ? this.pathTarget(item) : null;
        if (target) pre.appendChild(toolPathLinkEl(target, input));
        else pre.setText(input);
      }
      if (this.ctx.verbose && item.argsText && item.argsText !== input) inEl.createEl('pre', { cls: 'kinetic-transcript-code is-args', text: item.argsText });
      if (item.truncated?.args) inEl.createDiv({ cls: 'kinetic-transcript-truncated', text: `${item.truncated.args} more characters not saved` });
    }

    if (item.ending !== undefined && item.ending !== 'succeeded') {
      this.renderEnding(body, item);
      return;
    }
    if (item.status === 'denied') {
      section(body, 'DENIED').createDiv({ cls: 'kinetic-transcript-reason', text: item.error ?? 'The tool call was denied.' });
      return;
    }
    const output = item.detail ?? item.output ?? (item.status === 'failed' ? item.error : undefined);
    if (output === undefined || output === '') {
      if (item.status === 'failed' && item.error) section(body, 'ERROR').createDiv({ cls: 'kinetic-transcript-reason', text: item.error });
      return;
    }
    this.renderOutput(section(body, item.status === 'failed' ? 'ERROR' : 'OUT'), output);
  }

  /**
   * A block that did not succeed: its section and the full text, never the
   * CLI's "The user rejected this tool call" (tool-block-outcomes, Decision 3).
   */
  private renderEnding(body: HTMLElement, item: ToolItem): void {
    const ending = item.ending as NonNullable<ToolItem['ending']>;
    const label = detailLabel(ending) ?? 'OUT';
    if (ending === 'failed' || ending === 'refused') {
      const text = item.endingDetail ?? item.detail ?? item.output ?? item.error ?? item.endingReason ?? '';
      this.renderOutput(section(body, label), text, text === item.output);
      return;
    }
    section(body, label).createDiv({ cls: 'kinetic-transcript-reason', text: item.endingDetail ?? item.endingReason ?? '' });
  }

  /** Output in a section: cut with "Show all", a diff shown as diff code. */
  private renderOutput(outEl: HTMLElement, output: string, isOutput = true): void {
    const item = this.item;
    const preview = this.showAll ? { text: output, cut: false } : previewOutput(output);
    if (looksLikeDiff(preview.text)) {
      const diffEl = outEl.createDiv({ cls: 'kinetic-transcript-diff' });
      const f = fence(preview.text);
      void this.ctx.renderMarkdown(`${f}diff\n${preview.text}\n${f}`, diffEl, { id: item.id, final: true }).then(() => markUnresolved(diffEl, this.ctx, item.id), (error) => {
        this.ctx.log.warn('Diff could not be rendered, showing plain text', { id: item.id }, error);
        diffEl.empty();
        diffEl.createEl('pre', { cls: 'kinetic-transcript-code', text: preview.text });
      });
    } else {
      outEl.createEl('pre', { cls: 'kinetic-transcript-code', text: preview.text });
    }
    if (preview.cut) {
      const more = outEl.createEl('button', { cls: 'kinetic-transcript-show-all', text: 'Show all' });
      more.addEventListener('click', (event: Event) => {
        event.stopPropagation();
        this.showAll = true;
        this.renderBody();
      });
    }
    if (isOutput && item.truncated?.output) outEl.createDiv({ cls: 'kinetic-transcript-truncated', text: `${item.truncated.output} more characters not saved` });
  }
}

/** The link text inside `[[…]]`, without the embed mark and the display text. */
function linkTextOfArg(value: string): string {
  const inner = value.trim().replace(/^!?\[\[/, '').replace(/\]\]$/, '');
  const bar = inner.indexOf('|');
  return (bar === -1 ? inner : inner.slice(0, bar)).replace(/\\$/, '').trim();
}

/** The note a wrapped link names, as text: the name after the last `/`, without the heading, the display text or `.md`. */
function notePartOfLink(value: string): string {
  const target = linkTextOfArg(value).split('#')[0].trim().replace(/^\/+/, '');
  return (target.split('/').pop() ?? target).replace(/\.md$/i, '');
}

function shortArg(value: string): string {
  const parts = value.split(/[\\/]+/).filter(Boolean);
  const short = parts.length > 2 && /[\\/]/.test(value) ? `…/${parts.slice(-2).join('/')}` : value;
  const line = short.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

/** Renders a nested list of items into a container (the transcript view's list rendering). */
export type ListRenderer = (container: HTMLElement, items: readonly TranscriptItem[], options?: { fold?: boolean }) => { update(items: readonly TranscriptItem[]): void; destroy(): void };

export class SubagentView implements EntryView<SubagentItem> {
  private readonly row: Row;
  private readonly body: HTMLElement;
  private readonly error: HTMLElement;
  private list: ReturnType<ListRenderer> | null = null;
  /** Set once the user opened or closed the block; until then it is open while it runs. */
  private userChoice: boolean | null = null;
  private item: SubagentItem;

  constructor(private readonly el: HTMLElement, item: SubagentItem, ctx: RenderContext, private readonly renderList: ListRenderer) {
    this.item = item;
    el.addClass('kinetic-transcript-subagent');
    this.row = new Row(el, ctx, () => {
      this.userChoice = !this.expanded();
      this.layout();
    });
    // The full error (or why it ended) first in the expanded body; the short reason is on the row.
    this.error = el.createDiv({ cls: 'kinetic-transcript-reason kinetic-transcript-subagent-detail' });
    this.body = el.createDiv({ cls: 'kinetic-transcript-nested' });
    this.update(item);
  }

  private expanded(): boolean {
    return this.userChoice ?? this.item.status === 'running';
  }

  update(item: SubagentItem): void {
    this.item = item;
    const calls = item.toolCalls !== undefined ? `${item.toolCalls} tool call${item.toolCalls === 1 ? '' : 's'}` : undefined;
    this.row.set(item.status, item.name, item.description ?? 'Sub-agent', { extra: calls, reason: rowReason(item), startedAt: item.startedAt, endedAt: item.endedAt });
    this.error.setText(this.detail());
    this.layout();
  }

  /** The text shown first when expanded: the ending's detail, else the error; none for a success. */
  private detail(): string {
    const item = this.item;
    if (item.ending === 'succeeded') return '';
    return item.endingDetail ?? item.error ?? '';
  }

  private layout(): void {
    const open = this.expanded();
    this.el.toggleClass('is-expanded', open);
    this.body.toggleClass('is-hidden', !open);
    this.error.toggleClass('is-hidden', !open || !this.detail());
    if (!open) {
      this.list?.destroy();
      this.list = null;
      this.body.empty();
      return;
    }
    const items = this.item.droppedItems
      ? [...this.item.items, { kind: 'notice' as const, id: `${this.item.id}-dropped`, notice: 'not-saved' as const, text: `${this.item.droppedItems} more steps not saved`, at: 0 }]
      : this.item.items;
    if (this.list) this.list.update(items);
    else this.list = this.renderList(this.body, items);
  }

  destroy(): void {
    this.list?.destroy();
  }
}

/** Two or more calls in a row of the same MCP tool, as one row with a count. */
export interface FoldValue {
  id: string;
  name: string;
  mcpServer: string;
  status: ItemStatus;
  /** The calls, with their resolved approval cards. */
  items: FoldedItem[];
}

export class FoldView implements EntryView<FoldValue> {
  private readonly row: Row;
  private readonly body: HTMLElement;
  private list: ReturnType<ListRenderer> | null = null;
  private expanded = false;
  private value: FoldValue;

  constructor(private readonly el: HTMLElement, value: FoldValue, ctx: RenderContext, private readonly renderList: ListRenderer) {
    this.value = value;
    el.addClass('kinetic-transcript-fold');
    this.row = new Row(el, ctx, () => {
      this.expanded = !this.expanded;
      this.layout();
    });
    this.body = el.createDiv({ cls: 'kinetic-transcript-nested' });
    this.update(value);
  }

  update(value: FoldValue): void {
    this.value = value;
    const calls = foldedCalls(value.items);
    const first = calls[0];
    const last = calls[calls.length - 1];
    const ended = calls.every((t) => t.endedAt !== undefined) ? last.endedAt : undefined;
    this.row.set(value.status, value.name, `× ${calls.length}`, { tag: value.mcpServer, startedAt: first.startedAt, endedAt: ended });
    this.layout();
  }

  private layout(): void {
    this.el.toggleClass('is-expanded', this.expanded);
    this.body.toggleClass('is-hidden', !this.expanded);
    if (!this.expanded) {
      this.list?.destroy();
      this.list = null;
      this.body.empty();
      return;
    }
    if (this.list) this.list.update(this.value.items);
    else this.list = this.renderList(this.body, this.value.items, { fold: false });
  }

  destroy(): void {
    this.list?.destroy();
  }
}
