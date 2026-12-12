// The rules of an agent's search scopes (agent-search-scopes, design.md D2 and
// D3; vault-tools): which scope a call runs in and whether Latent can run it.
// Pure: no Latent call and no log; `search.ts` asks Latent and writes the lines,
// and a later tool with scopes (vault_related_notes) can use the same rules.

import type { SemanticScope } from '../ports/semantic-index';
import type { TextReason } from './semantic-search';

/** Why a search of an agent with scopes ran without one; also the reason its log line names. */
export type ScopeNotApplied = 'not installed' | 'unreachable' | 'no scopes' | 'scopes failed' | 'no query' | TextReason;

export type PickedScope =
  | { ok: true; name: string; how: 'default' | 'chosen' }
  /** No query and no scope named: nothing to choose. */
  | { ok: true; name: null; how: 'none' }
  | { ok: false; refusal: 'missing' | 'not listed' | 'invalid' };

export type CheckedScope =
  | { ok: true }
  /** `usable`: the agent's scopes Latent can use, in the agent's order; never another of Latent's. */
  | { ok: false; refusal: 'unknown' | 'unusable'; usable: string[] };

/** Latent matches a scope name ignoring case and surrounding spaces. */
const fold = (name: string): string => name.trim().toLowerCase();

/**
 * Step 1: the agent's list and the call's `scope` argument. A given name becomes the list's spelling. With a
 * query, no name takes the only scope and is refused with several. A call without a query cannot run in a scope,
 * so it never has to choose one. A blank text names no scope, as a blank folder names no folder.
 */
export function pickScope(list: readonly string[], arg: unknown, hasQuery: boolean): PickedScope {
  if (arg !== undefined && typeof arg !== 'string') return { ok: false, refusal: 'invalid' };
  const wanted = typeof arg === 'string' ? fold(arg) : '';
  if (wanted !== '') {
    const name = list.find((entry) => fold(entry) === wanted);
    return name === undefined ? { ok: false, refusal: 'not listed' } : { ok: true, name, how: 'chosen' };
  }
  if (!hasQuery) return { ok: true, name: null, how: 'none' };
  const [only, ...others] = list;
  return only !== undefined && others.length === 0 ? { ok: true, name: only, how: 'default' } : { ok: false, refusal: 'missing' };
}

/** Step 2: the picked scope against the scopes Latent lists. */
export function checkScope(name: string, list: readonly string[], latent: readonly SemanticScope[]): CheckedScope {
  // Latent takes the first scope of a name.
  const find = (wanted: string) => latent.find((scope) => fold(scope.name) === fold(wanted));
  const found = find(name);
  if (found?.usable) return { ok: true };
  return { ok: false, refusal: found ? 'unusable' : 'unknown', usable: list.filter((entry) => find(entry)?.usable) };
}
