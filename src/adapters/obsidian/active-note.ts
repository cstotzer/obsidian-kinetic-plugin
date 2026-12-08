// The ActiveNotePort on Obsidian's workspace (vault-context, design.md
// Decision 2). The active note is a Markdown note only: a canvas, a PDF or an
// image gives none. It is read from the editor, so unsaved edits count and the
// live selection is there; the chat view having the focus does not matter,
// because the editor of the last active note is still there.

import { EditorView } from '@codemirror/view';
import { MarkdownView, type TFile, type App, type Editor, type EventRef, type Plugin } from 'obsidian';
import type { ActiveNotePort, ActiveNoteSnapshot, NoteSelection } from '../../core/ports/active-note';

/** How long a burst of editor and selection events waits before listeners are told. */
export const ACTIVE_NOTE_DEBOUNCE_MS = 150;

const isNote = (file: TFile | null | undefined): file is TFile => !!file && file.extension.toLowerCase() === 'md';

export class ObsidianActiveNote implements ActiveNotePort {
  private readonly selectionListeners = new Set<() => void>();
  /** The Markdown pane the user used last; the chat taking the focus does not change it. */
  private lastView: MarkdownView | null = null;

  constructor(private readonly app: Pick<App, 'workspace'>) {}

  /**
   * Follows the editors for the plugin's lifetime. The page's `selectionchange`
   * misses a selection made while the editor has no focus (search, a command,
   * another plugin) and every popout window, so each editor reports its own.
   */
  register(plugin: Pick<Plugin, 'registerEditorExtension' | 'registerEvent'>): void {
    plugin.registerEditorExtension(
      EditorView.updateListener.of((update) => {
        if (update.selectionSet) for (const listener of this.selectionListeners) listener();
      }),
    );
    plugin.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (leaf?.view instanceof MarkdownView) this.lastView = leaf.view;
      }),
    );
  }

  current(): ActiveNoteSnapshot | null {
    const found = this.find();
    if (!found) return null;
    const { file, editor, view, via } = found;
    const text = editor ? editor.getValue() : view?.getViewData() ?? '';
    const readFrom = { via, mode: view?.getMode() ?? null, panes: this.panesOf(file.path).length };
    return { path: file.path, name: file.basename, text, selection: editor ? selectionOf(editor) : null, readFrom };
  }

  onChange(listener: () => void): () => void {
    const workspace = this.app.workspace;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const notify = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        listener();
      }, ACTIVE_NOTE_DEBOUNCE_MS);
    };
    const refs: EventRef[] = [
      workspace.on('file-open', notify),
      workspace.on('active-leaf-change', notify),
      workspace.on('editor-change', notify),
    ];
    document.addEventListener('selectionchange', notify);
    this.selectionListeners.add(notify);
    return () => {
      this.selectionListeners.delete(notify);
      if (timer) clearTimeout(timer);
      for (const ref of refs) workspace.offref(ref);
      document.removeEventListener('selectionchange', notify);
    };
  }

  /**
   * `workspace.activeEditor` when its file is a Markdown note; else a Markdown
   * view that shows `getActiveFile()`: the one used last, since each pane has
   * its own selection. The editor may be missing there, e.g. in reading view:
   * then its text is the view's data.
   */
  private find(): { file: TFile; editor: Editor | null; view: MarkdownView | null; via: 'active-editor' | 'pane' } | null {
    const workspace = this.app.workspace;
    const active = workspace.activeEditor;
    if (active && isNote(active.file)) {
      return { file: active.file, editor: active.editor ?? null, view: active instanceof MarkdownView ? active : null, via: 'active-editor' };
    }
    const file = workspace.getActiveFile();
    if (!isNote(file)) return null;
    const panes = this.panesOf(file.path);
    const recent = [this.lastView, workspace.getMostRecentLeaf()?.view];
    const view = recent.find((candidate): candidate is MarkdownView => panes.includes(candidate as MarkdownView)) ?? panes[0];
    return view ? { file, editor: view.editor ?? null, view, via: 'pane' } : null;
  }

  private panesOf(path: string): MarkdownView[] {
    return this.app.workspace
      .getLeavesOfType('markdown')
      .map((leaf) => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView && view.file?.path === path);
  }
}

/** The lines the editor's selection covers, 1-based; a selection that ends at the start of a line does not count that line. */
export function selectionLines(editor: Editor): { fromLine: number; toLine: number } {
  const from = editor.getCursor('from');
  const to = editor.getCursor('to');
  const toLine = to.ch === 0 && to.line > from.line ? to.line : to.line + 1;
  return { fromLine: from.line + 1, toLine };
}

function selectionOf(editor: Editor): NoteSelection | null {
  const text = editor.getSelection();
  if (text === '') return null;
  return { text, ...selectionLines(editor) };
}
