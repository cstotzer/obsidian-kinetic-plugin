// The search by meaning of vault_search_notes (vault-tools and semantic-context;
// design.md of semantic-tools, D1 to D6): which search runs, the session's read
// scope as a Latent filter, and Latent's hits as result lines. Every hit passes
// the read scope's check before it becomes a line (ADR 0048). Pure: the index is
// the `SemanticIndex` port; nothing here touches Obsidian or Latent.

import { noteLink } from '../notes/note-identity';
import type { SemanticFailure, SemanticFilter, SemanticHit, SemanticIndex, SemanticStatus } from '../ports/semantic-index';
import { scopeOf, type VaultToolContext } from './context';
import { checkPath, type ScopeContext } from './scope';
import { SEARCH_NOTES } from './search-name';

/** Why a search with a text ran as a text search although Latent is installed; also the reason its log line names. */
export type TextReason = 'starting' | 'indexing' | 'error' | 'no meaning' | 'latent unreachable' | 'latent failed';

export interface IndexingProgress {
  done: number;
  total: number;
}

export type SearchChoice =
  | { use: 'latent' }
  /** `reason` null: today's search, with no line about Latent. */
  | { use: 'text'; reason: TextReason | null; progress?: IndexingProgress };

/** A filter larger than this leaves the scope part out (Latent takes at most 64); the per-hit check keeps the scope. */
export const MAX_SCOPE_FILTERS = 60;
/** How long a search by meaning waits for the notes agents just wrote. */
export const SETTLE_TIMEOUT_MS = 2_000;
/** The reasons of a failed search that are part of normal use; the adapter logs them, the text line names them. */
const QUIET_FAILURES: readonly SemanticFailure[] = ['unavailable', 'not-ready', 'aborted'];
/** As the text search's excerpt. */
export const SNIPPET_MAX_CHARS = 160;

const CANDIDATE_ADVICE = 'Read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.';
const CANDIDATES_LINE = 'Search by meaning (Latent). These are candidates: read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.';
const WEAKER_LINE = `Search by meaning (Latent). No close match; these are weaker matches. ${CANDIDATE_ADVICE}`;
const NONE_LINE = 'Search by meaning (Latent). No notes found. Tell the user the answer is not in their notes; do not guess.';
const PARTIAL_LINE = 'Latent\'s index does not hold every note yet; a note may be missing.';
const UNSETTLED_LINE = 'Notes changed in the last minutes may not be found yet.';

/** Which search runs for these arguments and Latent's status (design.md, D1); `status` null: no index. */
export function chooseSearch(status: SemanticStatus | null, { query }: { query: string; tag: string | null }): SearchChoice {
  const text = (reason: TextReason | null): SearchChoice => ({ use: 'text', reason });
  if (query === '' || !status) return text(null);
  if (!status.available) return text(status.reason === 'failed' ? 'latent unreachable' : null);
  switch (status.state) {
    case 'starting': return text('starting');
    case 'indexing': return { use: 'text', reason: 'indexing', ...(status.progress ? { progress: status.progress } : {}) };
    case 'error': return text('error');
    case 'ready': return status.semantic ? { use: 'latent' } : text('no meaning');
    default: return text('no meaning');
  }
}

/** Why a text search ran, as a sentence; the "not applied" line of a search scope uses it too. */
export function textReasonWhy(reason: TextReason, progress?: IndexingProgress, locale?: string): string {
  const counted = progress ? ` (${progress.done.toLocaleString(locale)} of ${progress.total.toLocaleString(locale)} notes)` : '';
  const why: Record<TextReason, string> = {
    starting: 'Latent is still starting.',
    indexing: `Latent is still indexing${counted}.`,
    error: 'Latent reports an error.',
    'no meaning': 'Latent cannot search by meaning right now.',
    'latent failed': 'Latent\'s search failed.',
    'latent unreachable': 'Latent could not be reached.',
  };
  return why[reason];
}

/** The line on top of a text search that did not run by meaning (design.md, D4). */
export function textReasonLine(reason: TextReason, progress?: IndexingProgress, locale?: string): string {
  return `Text search (all words must appear): ${textReasonWhy(reason, progress, locale)}`;
}

const anyOf = (folders: readonly string[]): SemanticFilter => ({ any: folders.map((folder) => ({ folder })) });
/** The vault root as an entry narrows nothing (Latent refuses an empty folder). */
const narrows = (folders: readonly string[]): boolean => folders.length > 0 && !folders.includes('');
const allOf = (clauses: readonly SemanticFilter[]): SemanticFilter | undefined =>
  clauses.length > 1 ? { all: clauses } : clauses[0];

/** The read scope as clauses that must all hold, as `checkPath` decides it for a note. */
function scopeClauses(scope: ScopeContext): SemanticFilter[] {
  const { folders, kinetic, hadOthers } = scope.allowed;
  // Every entry outside the Kinetic folder ignored: nothing outside it is in the scope.
  const outside: SemanticFilter[] | null = hadOthers && folders.length === 0
    ? null
    : [...(narrows(folders) ? [anyOf(folders)] : []), { not: { folder: scope.kineticFolder } }];
  const clauses: SemanticFilter[] = [];
  if (kinetic.length > 0) {
    const opened: SemanticFilter[] = kinetic.map((folder) => ({ folder }));
    const rest = outside && allOf(outside);
    clauses.push({ any: rest ? [rest, ...opened] : opened });
  } else if (outside) {
    clauses.push(...outside);
  }
  const read = scope.agent?.read;
  if (read && narrows(read)) clauses.push(anyOf(read));
  return clauses;
}

/** The session's read scope as a Latent filter. */
export function scopeFilter(scope: ScopeContext): SemanticFilter | undefined {
  return allOf(scopeClauses(scope));
}

function filterCount(filter: SemanticFilter): number {
  if ('all' in filter) return filter.all.reduce((sum, child) => sum + filterCount(child), 1);
  if ('any' in filter) return filter.any.reduce((sum, child) => sum + filterCount(child), 1);
  if ('not' in filter) return 1 + filterCount(filter.not);
  return 1;
}

/** The `where` of a search: the scope, the folder argument and the tag. `leftOut`: the size of a filter whose scope part was dropped. */
export function searchFilter(scope: ScopeContext, folder: string | null, tag: string | null): { where: SemanticFilter | undefined; leftOut: number | null } {
  const asked: SemanticFilter[] = [...(folder ? [{ folder }] : []), ...(tag ? [{ tag }] : [])];
  const where = allOf([...scopeClauses(scope), ...asked]);
  const count = where ? filterCount(where) : 0;
  return count > MAX_SCOPE_FILTERS ? { where: allOf(asked), leftOut: count } : { where, leftOut: null };
}

/** A hit as one line, or null when it is outside the read scope (never named then). */
function hitLine(hit: SemanticHit, scope: ScopeContext): string | null {
  const checked = checkPath(hit.locator.path, 'note', scope);
  if (!checked.ok) return null;
  const { headings, headingOrdinals } = hit.locator;
  // `[[Note#Heading]]` opens the first heading of that name, so a repeated one links the note.
  const repeated = headingOrdinals?.some((ordinal) => ordinal > 1) ?? false;
  const link = noteLink(checked.path, repeated ? undefined : headings?.[headings.length - 1]);
  const snippet = hit.snippet.replace(/\s+/g, ' ').trim().slice(0, SNIPPET_MAX_CHARS);
  return snippet === '' ? link : `${link} — "${snippet}"`;
}

export interface MeaningSearch {
  index: SemanticIndex;
  query: string;
  limit: number;
  folder: string | null;
  tag: string | null;
  /** When the tool call began, for its log line. */
  started: number;
  /** The agent's search scope, passed to Latent with the read-scope filter (agent-search-scopes). */
  scope?: string;
  /** What the log line says about the agent's scopes: counts and the outcome, never a name. */
  scopeNote?: string;
}

export type MeaningResult = { lines: string[] } | { fallback: SemanticFailure };

interface Settled {
  /** Recent changes may not be found. */
  unsettled: boolean;
  /** For the log line: `settled`, `pending <n>`, `failed`, `unsupported` or `skipped`. */
  outcome: string;
  ms: number;
}

/** Waits for the notes agents just wrote. */
async function settleRecent(ctx: VaultToolContext, index: SemanticIndex): Promise<Settled> {
  const recent = ctx.recentWrites?.() ?? [];
  if (recent.length === 0) return { unsettled: false, outcome: 'skipped', ms: 0 };
  const from = ctx.now();
  const answered = await index.settle(recent, { timeoutMs: SETTLE_TIMEOUT_MS });
  const ms = ctx.now() - from;
  if (answered.ok) {
    const { settled, pending } = answered.value;
    return { unsettled: !settled, outcome: settled ? 'settled' : `pending ${pending.length}`, ms };
  }
  const unsupported = answered.reason === 'unsupported';
  return { unsettled: !unsupported, outcome: unsupported ? 'unsupported' : 'failed', ms };
}

/**
 * Searches by meaning: `settle`, the search, one retry without the cutoff when
 * it cut everything, then the hits inside the scope as lines. A failed search
 * answers `fallback`: the text search runs instead. Logs counts only, never the
 * query, an excerpt, a path or a filter value.
 */
export async function searchByMeaning(ctx: VaultToolContext, scope: ScopeContext, search: MeaningSearch): Promise<MeaningResult> {
  const { index, query, limit, folder, tag, scope: searchScope, scopeNote = '' } = search;
  const settled = await settleRecent(ctx, index);
  const { where, leftOut } = searchFilter(scope, folder, tag);
  if (leftOut !== null) ctx.log.debug(`${SEARCH_NOTES}: scope filter left out (${leftOut} filters)`);
  const options = { limit, level: 'section' as const, ...(where ? { where } : {}), ...(searchScope !== undefined ? { scope: searchScope } : {}) };

  const first = await index.search(query, options);
  if (!first.ok) {
    if (!QUIET_FAILURES.includes(first.reason)) ctx.log.warn(`${SEARCH_NOTES}: Latent search failed (${first.reason}), text search ran`);
    return { fallback: first.reason };
  }
  let answer = first.value;
  let retried = false;
  let weaker = false;
  if (answer.hits.length === 0 && (answer.cut ?? 0) > 0) {
    retried = true;
    const second = await index.search(query, { ...options, relevance: 'all' });
    if (second.ok) {
      answer = second.value;
      weaker = true;
    }
  }

  // Checked against the scope as it is now, not as it was when the filter was built.
  const current = scopeOf(ctx);
  const inside = answer.hits.map((hit) => hitLine(hit, current)).filter((line): line is string => line !== null);
  const hits = inside.slice(0, limit);
  const plain = hits.length === 0 ? NONE_LINE : weaker ? WEAKER_LINE : CANDIDATES_LINE;
  const head = searchScope === undefined ? plain : plain.replace('(Latent)', () => `(Latent) in the search scope \`${searchScope}\``);
  ctx.log.debug(
    `${SEARCH_NOTES}: query of ${query.length} characters, tag ${tag ? 'yes' : 'no'}, folder ${folder ? 'yes' : 'no'}: `
    + `latent, ${hits.length} results of ${answer.hits.length} hits (${answer.hits.length - inside.length} outside the scope), `
    + `retry ${retried ? 'yes' : 'no'}, settle ${settled.outcome} in ${settled.ms} ms${scopeNote}, ${ctx.now() - search.started} ms`,
  );
  return { lines: [head, ...(answer.partial ? [PARTIAL_LINE] : []), ...(settled.unsettled ? [UNSETTLED_LINE] : []), ...hits] };
}
