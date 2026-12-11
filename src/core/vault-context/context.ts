// Preparing the context of a message (vault-context, ADR 0029): the items, how
// each goes, the prompt and the labels saved with the message. The chips above
// the input and the prompt come from the same functions on the same inputs.
// Logs from `vault-context`, never a note's name, path or text (Decision 10).
import type { Log } from '../diagnostics/logger';
import type { ActiveNotePort, ActiveNoteSnapshot } from '../ports/active-note';
import { contextBudget, planDelivery, type ContextBudget } from './budget';
import { fingerprint } from './fingerprint';
import { itemsFrom, labelOf, type ContextItem, type ContextLabel, type ContextSource, type PinnedSelection } from './items';
import { buildCommandPrompt, buildPrompt, contextPart } from './prompt';
import type { SentNote, SentNotesView } from './sent-notes';

/** The items the next message would carry and how each goes: what the chips show. */
export function previewContext(source: ContextSource, maxPromptTokens: number | undefined, canRead: (path: string) => boolean): ContextItem[] {
  return planDelivery(itemsFrom(source), contextBudget(maxPromptTokens), canRead);
}

export interface PrepareInput {
  /** Read now, at send. */
  port: Pick<ActiveNotePort, 'current'>;
  /** Whether the user removed the chip of this active note (the view keeps that state). */
  activeRemoved: (note: ActiveNoteSnapshot) => boolean;
  pinned: PinnedSelection | null;
  maxPromptTokens: number | undefined;
  canRead: (path: string) => boolean;
  log: Log;
}

export interface BuiltPrompt {
  /** The framing line and the blocks alone, empty without any (vault-skills: it follows a skill's prompt). */
  context: string;
  text: string;
  /** The notes this prompt sent in full; recorded once the CLI holds the prompt. */
  notes: SentNote[];
  labels: ContextLabel[];
}

export interface PreparedContext {
  /** The items with their delivery, without what the session already holds. */
  items: ContextItem[];
  /** Builds the prompt once the Copilot session is known: its id and what it holds. */
  build(userText: string, session: { id: string; sent: SentNotesView }, order?: { commandFirst?: boolean }): BuiltPrompt;
}

/**
 * Reads the active note and decides what goes. A note that cannot be read is
 * logged at error (its error name only) and the message goes without it.
 */
export function prepareContext(input: PrepareInput): PreparedContext {
  const { log } = input;
  let activeNote = null;
  try {
    activeNote = input.port.current();
  } catch (error) {
    log.error('Could not read the active note', { reason: error instanceof Error ? error.name : 'unknown' });
  }
  const raw = itemsFrom({ activeNote, activeRemoved: activeNote !== null && input.activeRemoved(activeNote), pinned: input.pinned });
  const budget = contextBudget(input.maxPromptTokens);
  return {
    items: planDelivery(raw, budget, input.canRead),
    build(userText, session, order) {
      const items = deliver(raw, budget, input.canRead, session);
      logContext(log, items, budget);
      const notes = items
        .filter((item) => item.kind === 'note' && item.delivery === 'inline')
        .map((item) => ({ path: item.path, fingerprint: fingerprint(item.text) }));
      const text = order?.commandFirst ? buildCommandPrompt(items, userText) : buildPrompt(items, userText);
      return { text, notes, labels: items.map(labelOf), context: contextPart(items) };
    },
  };
}

/** A note whose text the session already holds is `unchanged`; the rest follow the budget in order. */
function deliver(raw: readonly ContextItem[], budget: ContextBudget, canRead: (path: string) => boolean, session: { id: string; sent: SentNotesView }): ContextItem[] {
  const unchanged = raw.map((item) => item.kind === 'note' && session.sent.get(session.id, item.path) === fingerprint(item.text));
  const planned = planDelivery(raw.filter((_, index) => !unchanged[index]), budget, canRead);
  let next = 0;
  return raw.map((item, index) => (unchanged[index] ? { ...item, delivery: 'unchanged' as const, readable: canRead(item.path) } : planned[next++]));
}

function logContext(log: Log, items: readonly ContextItem[], budget: ContextBudget): void {
  for (const item of items) {
    log.debug('Context item resolved', { kind: item.kind, chars: item.chars });
    if (item.delivery === 'unchanged') log.debug('Active note unchanged, not re-sent', { chars: item.chars });
    if (item.delivery === 'reference') {
      log.warn('Context item sent as a reference', { kind: item.kind, chars: item.chars, itemCap: budget.itemCapChars, budget: budget.budgetChars });
    }
    if (item.delivery === 'left-out') {
      log.warn('Context item left out', { kind: item.kind, chars: item.chars, budget: budget.budgetChars, reason: 'outside-allowed-folders' });
    }
  }
  if (items.length === 0) return;
  const count = (delivery: ContextItem['delivery']) => items.filter((item) => item.delivery === delivery).length;
  log.info('Context sent', {
    items: items.length,
    notes: items.filter((item) => item.kind === 'note').length,
    selections: items.filter((item) => item.kind === 'selection').length,
    // The estimated characters that went inline.
    chars: items.filter((item) => item.delivery === 'inline').reduce((sum, item) => sum + item.chars, 0),
    inline: count('inline'),
    references: count('reference'),
    unchanged: count('unchanged'),
    leftOut: count('left-out'),
    budgetChars: budget.budgetChars,
    itemCapChars: budget.itemCapChars,
  });
}
