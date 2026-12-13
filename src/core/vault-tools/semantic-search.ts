// The search by meaning of vault_search_notes (vault-tools and semantic-context;
// design.md of semantic-tools, D1 to D6): which search runs and Latent's answer
// as result lines; the parts vault_related_notes shares are in
// semantic-results.ts. Every hit passes the read scope's check before it
// becomes a line (ADR 0048). Pure: the index is the `SemanticIndex` port;
// nothing here touches Obsidian or Latent.

import type { SemanticFailure, SemanticFilter, SemanticIndex, SemanticStatus } from '../ports/semantic-index';
import { scopeOf, type VaultToolContext } from './context';
import type { ScopeContext } from './scope';
import { SEARCH_NOTES } from './search-name';
import {
  askWithRetry, boundedFilter, headLine, hitLine, logLeftOut, QUIET_FAILURES, resultLines, settleRecent, type HeadWording,
} from './semantic-results';

export { MAX_SCOPE_FILTERS, scopeFilter, SETTLE_TIMEOUT_MS, SNIPPET_MAX_CHARS } from './semantic-results';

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

const CANDIDATE_ADVICE = 'Read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.';
const CANDIDATES_LINE = 'Search by meaning (Latent). These are candidates: read a note before you rely on it; if none answers the question, tell the user the answer is not in their notes.';
const WEAKER_LINE = `Search by meaning (Latent). No close match; these are weaker matches. ${CANDIDATE_ADVICE}`;
const NONE_LINE = 'Search by meaning (Latent). No notes found. Tell the user the answer is not in their notes; do not guess.';
const SEARCH_WORDING: HeadWording = { candidates: CANDIDATES_LINE, weaker: WEAKER_LINE, none: NONE_LINE };

/** Which search runs for these arguments and Latent's status (design.md, D1); `status` null: no index. */
export function chooseSearch(status: SemanticStatus | null, { query }: { query: string; tag: string | null }): SearchChoice {
  return query === '' ? { use: 'text', reason: null } : latentReadiness(status);
}

/** Whether Latent can answer by meaning now, and if not, why; `reason` null: there is no Latent. */
export function latentReadiness(status: SemanticStatus | null): SearchChoice {
  const text = (reason: TextReason | null): SearchChoice => ({ use: 'text', reason });
  if (!status) return text(null);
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

/** The `where` of a search: the scope, the folder argument and the tag. `leftOut`: the size of a filter whose scope part was dropped. */
export function searchFilter(scope: ScopeContext, folder: string | null, tag: string | null): { where: SemanticFilter | undefined; leftOut: number | null } {
  return boundedFilter(scope, [...(folder ? [{ folder }] : []), ...(tag ? [{ tag }] : [])]);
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
  logLeftOut(ctx, SEARCH_NOTES, leftOut);
  const options = { limit, level: 'section' as const, ...(where ? { where } : {}), ...(searchScope !== undefined ? { scope: searchScope } : {}) };

  const asked = await askWithRetry((relevance) => index.search(query, relevance ? { ...options, relevance } : options));
  if (!asked.ok) {
    if (!QUIET_FAILURES.includes(asked.reason)) ctx.log.warn(`${SEARCH_NOTES}: Latent search failed (${asked.reason}), text search ran`);
    return { fallback: asked.reason };
  }
  const { answer, retried, weaker } = asked;

  // Checked against the scope as it is now, not as it was when the filter was built.
  const current = scopeOf(ctx);
  const inside = answer.hits.map((hit) => hitLine(hit, current)).filter((line): line is string => line !== null);
  const hits = inside.slice(0, limit);
  ctx.log.debug(
    `${SEARCH_NOTES}: query of ${query.length} characters, tag ${tag ? 'yes' : 'no'}, folder ${folder ? 'yes' : 'no'}: `
    + `latent, ${hits.length} results of ${answer.hits.length} hits (${answer.hits.length - inside.length} outside the scope), `
    + `retry ${retried ? 'yes' : 'no'}, settle ${settled.outcome} in ${settled.ms} ms${scopeNote}, ${ctx.now() - search.started} ms`,
  );
  const head = headLine(SEARCH_WORDING, hits.length, weaker, searchScope);
  return { lines: resultLines(head, answer.partial, settled.unsettled, hits) };
}
