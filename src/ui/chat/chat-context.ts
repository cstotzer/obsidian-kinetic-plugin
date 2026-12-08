// The context a chat message carries (chat-view-split, design.md Q1; vault-context):
// the active note and its chip, the selection pinned with "Send to Kinetic chat",
// the removal of the active note's chip, and the context read for a send. A plain
// class the chat view builds; it reaches the view's data through its deps.
import type { ChatViewHost } from './chat-view-host';
import type { ChatData } from '../../core/chat/types';
import type { SelectionContext } from '../../core/chat/queue';
import { prepareContext, previewContext } from '../../core/vault-context/context';
import type { ContextSource, PinnedSelection } from '../../core/vault-context/items';
import type { ActiveNoteSnapshot } from '../../core/ports/active-note';
import type { ChatInput } from './chat-input';
import type { ContextChipRow } from './context-chips';

export interface ChatContextDeps {
  /** The chat data (`autoIncludeContext`), read per call. */
  data(): ChatData;
  /** The model of the shown conversation, when there is one. */
  currentModel(): string | undefined;
  chipRow(): ContextChipRow | null;
  input(): ChatInput | null;
}

export class ChatContext {
  /** The selection pinned to the next message (the chip in the input); null without one. */
  selection: SelectionContext | null = null;
  /** The path of the active note whose chip the user removed; the removal lasts while that note stays active (vault-context, Decision 7). Not saved. */
  removedPath: string | null = null;
  /** The active note the chips last saw, to tell when another note became active. */
  lastActivePath: string | null = null;
  /** What the last logged redraw read, so that typing does not repeat the line. */
  private lastLogged = '';
  /** Stops listening to the active note's changes and to "Allowed folders". */
  private stopListeners: (() => void) | null = null;

  constructor(
    private readonly host: Pick<ChatViewHost, 'activeNote' | 'canReadNote' | 'models' | 'onVaultToolsChange' | 'log'>,
    private readonly deps: ChatContextDeps,
  ) {}

  /**
   * The chips follow the active note and its selection, and "Allowed folders", which decides
   * whether a too-large note goes as a reference or is left out (vault-context).
   */
  start(): void {
    const stopNote = this.host.activeNote().onChange(() => this.refresh());
    const stopScope = this.host.onVaultToolsChange(() => this.refresh());
    this.stopListeners = () => {
      stopNote();
      stopScope();
    };
    this.refresh();
  }

  stop(): void {
    this.stopListeners?.();
    this.stopListeners = null;
  }

  /** The active note now; null when none is open or it cannot be read (the send logs that). */
  private activeNoteNow(): ActiveNoteSnapshot | null {
    try {
      return this.host.activeNote().current();
    } catch {
      return null;
    }
  }

  /**
   * Tells when another note became active: the removal of the chip ends then, and with
   * "autoIncludeContext" off every newly active note starts removed (vault-context, Decision 7).
   */
  private trackActiveNote(note: ActiveNoteSnapshot | null): void {
    const path = note?.path ?? null;
    if (path === this.lastActivePath) return;
    this.lastActivePath = path;
    this.removedPath = path !== null && !this.deps.data().autoIncludeContext ? path : null;
  }

  /** What the view hands core: the active note, its removal and the pinned selection. */
  private contextSource(note: ActiveNoteSnapshot | null, pinned: SelectionContext | null): ContextSource {
    return {
      activeNote: note,
      activeRemoved: note !== null && this.removedPath === note.path,
      pinned: pinned ? pinnedOf(pinned) : null,
    };
  }

  /** The prompt limit of the shown conversation's model, when the catalog has it. */
  private maxPromptTokens(): number | undefined {
    const model = this.deps.currentModel();
    return this.host.models().find((m) => m.id === model)?.maxPromptTokens;
  }

  /** Redraws the chips from the active note, the pinned selection and the shown conversation's model. */
  refresh(): void {
    const chipRow = this.deps.chipRow();
    if (!chipRow) return;
    const note = this.activeNoteNow();
    this.trackActiveNote(note);
    this.logRead(note);
    const source = this.contextSource(note, this.selection);
    const items = previewContext(source, this.maxPromptTokens(), (path) => this.host.canReadNote(path));
    chipRow.render({ items, removedActive: source.activeRemoved && note ? { path: note.path, name: note.name } : null });
  }

  /** Tells a chip that misses a selection apart from a send that does: lengths and the view's state only. */
  private logRead(note: ActiveNoteSnapshot | null): void {
    if (!note) return;
    const read = { selectionChars: note.selection?.text.length ?? 0, ...note.readFrom };
    const key = JSON.stringify(read);
    if (key === this.lastLogged) return;
    this.lastLogged = key;
    this.host.log('vault-context').debug('Context chips redrawn', read);
  }

  /** Pins `selection` to the next message and focuses the input ("Send to Kinetic chat"). */
  pin(selection: SelectionContext): void {
    const input = this.deps.input();
    if (!input) return;

    this.selection = selection;
    this.refresh();
    input.focus();
  }

  clearSelection(): void {
    this.selection = null;
    this.refresh();
  }

  /** The pinned selection goes with the message being sent: returns it and clears the chip. */
  takeSelection(): SelectionContext | null {
    const selection = this.selection;
    this.clearSelection();
    return selection;
  }

  /** Brings `selection` back as the chip, unless the input has a selection of its own. */
  restoreSelection(selection: SelectionContext): void {
    if (this.selection) return;
    this.selection = selection;
    this.refresh();
  }

  /** The close button on the active note's chip. */
  removeActive(): void {
    this.removedPath = this.lastActivePath;
    this.refresh();
  }

  /** The restore chip. */
  restoreActive(): void {
    this.removedPath = null;
    this.refresh();
  }

  /** The context is read now; the prompt is built once the Copilot session is known (vault-context, Decision 4). */
  prepare(selection: SelectionContext | null, model: string): ReturnType<typeof prepareContext> {
    return prepareContext({
      port: this.host.activeNote(),
      activeRemoved: (note) => {
        this.trackActiveNote(note);
        return this.removedPath === note.path;
      },
      pinned: selection ? pinnedOf(selection) : null,
      maxPromptTokens: this.host.models().find((m) => m.id === model)?.maxPromptTokens,
      canRead: (path) => this.host.canReadNote(path),
      log: this.host.log('vault-context'),
    });
  }
}

/** The selection chip's selection as core's pinned item. */
function pinnedOf(selection: SelectionContext): PinnedSelection {
  return { text: selection.text, name: selection.sourceFile, path: selection.path, fromLine: selection.fromLine, toLine: selection.toLine };
}
