// What the Latent tools share (design.md of semantic-related-tools, D3): the
// session's read scope as a Latent filter, a hit as a result line, the wait for
// the notes agents just wrote, the retry without the cutoff and the lines above
// the hits. Used by vault_search_notes (semantic-search.ts) and
// vault_related_notes (related.ts). Pure: nothing here touches Obsidian or Latent.

import { noteLink } from '../notes/note-identity';
import type { SemanticFailure, SemanticFilter, SemanticHit, SemanticIndex, SemanticOutcome, SemanticSearchResult } from '../ports/semantic-index';
import type { VaultToolContext } from './context';
import { checkPath, type ScopeContext } from './scope';

/** A filter larger than this leaves the scope part out (Latent takes at most 64); the per-hit check keeps the scope. */
export const MAX_SCOPE_FILTERS = 60;
/** How long a search by meaning waits for the notes agents just wrote. */
export const SETTLE_TIMEOUT_MS = 2_000;
/** The reasons of a failed call that are part of normal use; the adapter logs them, the tool's line names them. */
export const QUIET_FAILURES: readonly SemanticFailure[] = ['unavailable', 'not-ready', 'aborted'];
/** As the text search's excerpt. */
export const SNIPPET_MAX_CHARS = 160;

const PARTIAL_LINE = 'Latent\'s index does not hold every note yet; a note may be missing.';
const UNSETTLED_LINE = 'Notes changed in the last minutes may not be found yet.';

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

/** The scope's clauses and the call's own, as one filter; `leftOut`: the size of a filter whose scope part was dropped. */
export function boundedFilter(scope: ScopeContext, asked: readonly SemanticFilter[]): { where: SemanticFilter | undefined; leftOut: number | null } {
  const where = allOf([...scopeClauses(scope), ...asked]);
  const count = where ? filterCount(where) : 0;
  return count > MAX_SCOPE_FILTERS ? { where: allOf(asked), leftOut: count } : { where, leftOut: null };
}

/** The line in the log when the scope part of a filter was left out; `tool`: who asked. */
export function logLeftOut(ctx: VaultToolContext, tool: string, leftOut: number | null): void {
  if (leftOut !== null) ctx.log.debug(`${tool}: scope filter left out (${leftOut} filters)`);
}

/** A hit as one line, or null when it is outside the read scope (never named then). */
export function hitLine(hit: SemanticHit, scope: ScopeContext): string | null {
  const checked = checkPath(hit.locator.path, 'note', scope);
  if (!checked.ok) return null;
  const { headings, headingOrdinals } = hit.locator;
  // `[[Note#Heading]]` opens the first heading of that name, so a repeated one links the note.
  const repeated = headingOrdinals?.some((ordinal) => ordinal > 1) ?? false;
  const link = noteLink(checked.path, repeated ? undefined : headings?.[headings.length - 1]);
  const snippet = hit.snippet.replace(/\s+/g, ' ').trim().slice(0, SNIPPET_MAX_CHARS);
  return snippet === '' ? link : `${link} — "${snippet}"`;
}

export interface Settled {
  /** Recent changes may not be found. */
  unsettled: boolean;
  /** For the log line: `settled`, `pending <n>`, `failed`, `unsupported` or `skipped`. */
  outcome: string;
  ms: number;
}

/** Waits for the notes agents just wrote. */
export async function settleRecent(ctx: VaultToolContext, index: SemanticIndex): Promise<Settled> {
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

export type Retried =
  | { ok: false; reason: SemanticFailure; detail?: string }
  | { ok: true; answer: SemanticSearchResult; retried: boolean; weaker: boolean };

/** Asks, and once more without the cutoff when it cut everything; a failed second ask keeps the first answer. */
export async function askWithRetry(ask: (relevance?: 'all') => Promise<SemanticOutcome<SemanticSearchResult>>): Promise<Retried> {
  const first = await ask();
  if (!first.ok) return first;
  if (first.value.hits.length > 0 || (first.value.cut ?? 0) === 0) return { ok: true, answer: first.value, retried: false, weaker: false };
  const second = await ask('all');
  return second.ok
    ? { ok: true, answer: second.value, retried: true, weaker: true }
    : { ok: true, answer: first.value, retried: true, weaker: false };
}

/** A tool's first lines: with candidates, with weaker matches, with none. Each holds `(Latent)`. */
export interface HeadWording {
  candidates: string;
  weaker: string;
  none: string;
}

/** The first line for `shown` results, naming the search scope when one applies. */
export function headLine(wording: HeadWording, shown: number, weaker: boolean, searchScope?: string): string {
  const plain = shown === 0 ? wording.none : weaker ? wording.weaker : wording.candidates;
  return searchScope === undefined ? plain : plain.replace('(Latent)', () => `(Latent) in the search scope \`${searchScope}\``);
}

/** The head line, the `partial` and unsettled lines, then the hits. */
export function resultLines(head: string, partial: boolean, unsettled: boolean, hits: readonly string[]): string[] {
  return [head, ...(partial ? [PARTIAL_LINE] : []), ...(unsettled ? [UNSETTLED_LINE] : []), ...hits];
}
