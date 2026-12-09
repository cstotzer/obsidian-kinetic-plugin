// The saved form of a reply's timeline (conversation-history; chat-transcript
// design.md Decision 7). Reasoning is not saved; a tool's output and arguments
// are cut at fixed limits, an approval card keeps only its one line, sub-agents nest at most SAVED_MAX_DEPTH levels, and
// a reply keeps at most SAVED_MAX_ITEMS items, nested ones included. A block keeps
// its ending, with the detail cut (tool-block-outcomes, Decision 6).

import { isToolEnding } from './ending';
import { ITEM_KINDS, type CommandItem, type PermissionItem, type SavedItem, type SubagentItem, type ToolItem, type TranscriptItem } from './items';
import { omit } from './omit';

export const SAVED_OUTPUT_MAX = 2_000;
export const SAVED_ARGS_MAX = 1_000;
export const SAVED_MAX_ITEMS = 200;
export const SAVED_MAX_DEPTH = 3;
/** An approval card's comment is cut here (tool-permissions, design.md Decision 8). */
export const SAVED_COMMENT_MAX = 200;
/** A block's ending detail is cut here; its reason is short by construction (tool-block-outcomes, Decision 6). */
export const SAVED_ENDING_DETAIL_MAX = 500;

/** Cuts `text` at `max` characters; returns the kept text and the number of characters dropped. */
function cut(text: string | undefined, max: number): { text?: string; dropped: number } {
  if (text === undefined) return { dropped: 0 };
  return text.length > max ? { text: text.slice(0, max), dropped: text.length - max } : { text, dropped: 0 };
}

/** The item with its ending detail cut at SAVED_ENDING_DETAIL_MAX characters. */
function cutEndingDetail<T extends ToolItem | SubagentItem>(item: T): T {
  const detail = cut(item.endingDetail, SAVED_ENDING_DETAIL_MAX).text;
  return detail === item.endingDetail ? item : { ...item, endingDetail: detail };
}

/** Optional ending fields of a later version or a broken file (ADR 0019): each kept when well-formed, dropped otherwise. */
function readEnding<T extends ToolItem | SubagentItem>(item: T): T {
  const bad: ('ending' | 'endingReason' | 'endingDetail')[] = [];
  if (item.ending !== undefined && !isToolEnding(item.ending)) bad.push('ending');
  if (item.endingReason !== undefined && typeof item.endingReason !== 'string') bad.push('endingReason');
  if (item.endingDetail !== undefined && typeof item.endingDetail !== 'string') bad.push('endingDetail');
  return bad.length ? (omit(item, bad) as T) : item;
}

function savedTool(item: ToolItem): ToolItem {
  // What the user saw: the detailed result when it differs, else the concise one.
  const shown = item.detail !== undefined && item.detail !== item.output ? item.detail : item.output;
  const output = cut(shown, SAVED_OUTPUT_MAX);
  const args = cut(item.argsText, SAVED_ARGS_MAX);
  const rest = omit(item, ['detail', 'progress', 'output', 'argsText', 'truncated']);
  const truncated = {
    ...(output.dropped ? { output: output.dropped + (item.truncated?.output ?? 0) } : item.truncated?.output ? { output: item.truncated.output } : {}),
    ...(args.dropped ? { args: args.dropped + (item.truncated?.args ?? 0) } : item.truncated?.args ? { args: item.truncated.args } : {}),
  };
  return {
    ...cutEndingDetail(rest as ToolItem),
    ...(output.text !== undefined ? { output: output.text } : {}),
    ...(args.text !== undefined ? { argsText: args.text } : {}),
    ...(Object.keys(truncated).length ? { truncated } : {}),
  };
}

/** An approval card's one line: no arguments, main argument, reason or diff (tool-permissions, design.md Decision 8). */
function savedPermission(item: PermissionItem): PermissionItem {
  const saved: PermissionItem = {
    kind: 'permission',
    id: item.id,
    ...(item.toolCallId !== undefined ? { toolCallId: item.toolCallId } : {}),
    state: item.state,
    requestKind: item.requestKind,
    toolName: item.toolName,
    ...(item.toolTitle !== undefined ? { toolTitle: item.toolTitle } : {}),
    ...(item.mcpServer !== undefined ? { mcpServer: item.mcpServer } : {}),
    ...(item.sessionScopeLabel !== undefined ? { sessionScopeLabel: item.sessionScopeLabel } : {}),
    ...(item.subagentLabel !== undefined ? { subagentLabel: item.subagentLabel } : {}),
    openedAt: item.openedAt,
  };
  const comment = cut(item.comment, SAVED_COMMENT_MAX).text;
  if (comment !== undefined) saved.comment = comment;
  if (item.resolvedAt !== undefined) saved.resolvedAt = item.resolvedAt;
  return saved;
}

/** A command block with its result cut at SAVED_OUTPUT_MAX characters; `truncated` holds the dropped count (chat-commands). */
function savedCommand(item: CommandItem): CommandItem {
  const markdown = cut(item.markdown, SAVED_OUTPUT_MAX);
  return { ...omit(item, ['truncated']), markdown: markdown.text ?? '', ...(markdown.dropped + (item.truncated ?? 0) > 0 ? { truncated: markdown.dropped + (item.truncated ?? 0) } : {}) };
}

/** The compact form of a reply's items (the tree from transcriptTree, or saved items). */
export function toSavedItems(items: readonly TranscriptItem[]): SavedItem[] {
  let budget = SAVED_MAX_ITEMS;
  let left = 0;

  const walk = (list: readonly TranscriptItem[], depth: number): SavedItem[] => {
    const out: SavedItem[] = [];
    for (const item of list) {
      if (item.kind === 'reasoning') continue;
      if (budget <= 0) {
        left += 1 + (item.kind === 'subagent' ? countItems(item.items) : 0);
        continue;
      }
      budget--;
      if (item.kind === 'tool') {
        out.push(savedTool(item));
      } else if (item.kind === 'permission') {
        out.push(savedPermission(item));
      } else if (item.kind === 'command') {
        out.push(savedCommand(item));
      } else if (item.kind === 'subagent') {
        if (depth >= SAVED_MAX_DEPTH) {
          const dropped = countItems(item.items) + (item.droppedItems ?? 0);
          out.push({ ...cutEndingDetail(item), items: [], ...(dropped ? { droppedItems: dropped } : {}) });
        } else {
          out.push({ ...cutEndingDetail(item), items: walk(item.items, depth + 1) });
        }
      } else {
        out.push(item);
      }
    }
    return out;
  };

  const saved = walk(items, 1);
  if (left > 0) {
    saved.push({ kind: 'notice', id: 'not-saved', notice: 'not-saved', text: `${left} more steps not saved`, at: 0 });
  }
  return saved;
}

function countItems(items: readonly TranscriptItem[]): number {
  return items.reduce((n, item) => n + (item.kind === 'reasoning' ? 0 : 1) + (item.kind === 'subagent' ? countItems(item.items) : 0), 0);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Whether a stored value can be shown as a saved item: it has a string kind
 * and id and the fields its kind needs. A kind this version does not know
 * (from a newer version) passes, so it is kept; it is shown as nothing.
 */
export function isSavedItem(value: unknown): value is SavedItem {
  if (!isRecord(value) || typeof value.kind !== 'string' || typeof value.id !== 'string') return false;
  switch (value.kind) {
    case 'text':
      return typeof value.markdown === 'string';
    case 'tool':
      return typeof value.name === 'string' && typeof value.status === 'string' && typeof value.summary === 'string';
    case 'subagent':
      return typeof value.agentId === 'string' && typeof value.name === 'string' && typeof value.status === 'string' && Array.isArray(value.items);
    case 'notice':
      return typeof value.notice === 'string' && typeof value.text === 'string';
    case 'user':
      return typeof value.text === 'string';
    case 'permission':
      return typeof value.state === 'string' && typeof value.requestKind === 'string' && typeof value.toolName === 'string';
    case 'command':
      return typeof value.name === 'string' && typeof value.markdown === 'string';
    case 'agent':
      return typeof value.from === 'string' && typeof value.to === 'string' && typeof value.toLabel === 'string';
    case 'reasoning':
      return false;
    default:
      return !(ITEM_KINDS as readonly string[]).includes(value.kind);
  }
}

/** A copy without `mainArgNote`, a field of earlier versions that the types no longer declare (gap-cleanup-1, Decision 2); old files are not rewritten. */
function withoutStaleNote<T extends object>(item: T): T {
  const copy = { ...item } as Record<string, unknown>;
  delete copy.mainArgNote;
  return copy as T;
}

/** Saved items with every malformed item dropped on its own, also inside sub-agents. */
export function readSavedItems(value: unknown): SavedItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isSavedItem).map((item) => {
    if (item.kind === 'subagent') return { ...readEnding(item), items: readSavedItems(item.items) };
    if (item.kind === 'tool') return withoutStaleNote(readEnding(item));
    if (item.kind === 'permission') {
      // An optional field of a later version (ADR 0019): kept when well-formed, dropped otherwise.
      const card = withoutStaleNote(typeof item.subagentLabel === 'string' || item.subagentLabel === undefined ? { ...item } : omit(item, ['subagentLabel']));
      // A card saved while open (a save during the turn) can no longer be answered.
      return card.state === 'open' ? { ...card, state: 'denied-closed' as const } : card;
    }
    return { ...item };
  });
}
