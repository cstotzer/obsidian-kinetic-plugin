// The semantic index as core sees it (semantic-context, ADR 0048): search by
// meaning, related notes, section reads, a note's links, waiting for written
// notes and the user's search scopes. The types are core's own copies of Latent's `api.v1` shapes; the Latent
// adapter (src/adapters/latent/) maps them. Every call resolves an outcome and
// never rejects (ADR 0022: plugin tools never throw).
//
// Hits, sections and links come unfiltered by the read scope and the Kinetic
// folder: every consumer that shows them to an agent filters them first.

/** A value of an open enum: a newer backend may send one this list does not name. */
type Open<T extends string> = T | (string & {});

/** What an `AbortSignal` offers, without naming DOM or Node types. */
export interface AbortSignalLike {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void): void;
}

export type SemanticIndexState = Open<'starting' | 'indexing' | 'ready' | 'error'>;
export type SemanticSearchMode = Open<'hybrid' | 'semantic' | 'keyword'>;
/** How a hit passed the cutoff. */
export type SemanticMatch = Open<'strong' | 'weak' | 'keyword'>;

export type SemanticStatus =
  | { available: false; reason: 'absent' | 'unloaded' | 'failed' }
  | {
    available: true;
    apiVersion: string;
    state: SemanticIndexState;
    /** Whether a search by meaning can run now. */
    semantic: boolean;
    /** True while the index does not yet hold every note it should. */
    partial: boolean;
    progress?: { done: number; total: number };
    counts: { notes: number; sections: number };
  };

export type SemanticFailure =
  | 'unavailable'
  | 'unsupported'
  | 'not-ready'
  | 'invalid'
  | 'not-found'
  | 'excluded'
  | 'aborted'
  | 'failed';

export type SemanticOutcome<T> =
  | { ok: true; value: T }
  /** `detail` holds only the backend's code or reason, never a query, text or path. */
  | { ok: false; reason: SemanticFailure; detail?: string };

export type SemanticPropertyOperator = 'exists' | 'eq' | 'ne' | 'contains' | 'lt' | 'lte' | 'gt' | 'gte';

/** Which notes may be returned; one kind per object. */
export type SemanticFilter =
  | { all: readonly SemanticFilter[] }
  | { any: readonly SemanticFilter[] }
  | { not: SemanticFilter }
  | { folder: string }
  | { tag: string }
  | { property: string; op: SemanticPropertyOperator; value?: string | number | boolean }
  | { modified: { after?: string; before?: string } };

/** Where a note or a section is. */
export interface SemanticLocator {
  path: string;
  headings?: readonly string[];
  headingOrdinals?: readonly number[];
  lines?: readonly [number, number];
}

export type SemanticTarget = { path: string } | { locator: SemanticLocator } | { text: string };

export type SemanticLevel = 'section' | 'note';
export type SemanticRelevance = 'all' | 'loose' | 'normal' | 'strict';

export interface SemanticSearchOptions {
  limit?: number;
  level?: SemanticLevel;
  mode?: 'hybrid' | 'semantic' | 'keyword';
  where?: SemanticFilter;
  relevance?: SemanticRelevance;
  /** The name of one of the user's Latent search scopes (see `scopes()`); it only narrows the result, it is not access. */
  scope?: string;
  signal?: AbortSignalLike;
}

/** One of the user's named search scopes. The filter behind it is never shown. */
export interface SemanticScope {
  name: string;
  /** False when its filter or name needs fixing in Latent's settings; a search naming it is refused. */
  usable: boolean;
}

export type SemanticRelatedOptions = Omit<SemanticSearchOptions, 'mode'>;

export interface SemanticLinksOptions {
  direction?: 'out' | 'in' | 'both';
  limit?: number;
  query?: string;
  where?: SemanticFilter;
  signal?: AbortSignalLike;
}

export interface SemanticHit {
  locator: SemanticLocator;
  title: string;
  link: string;
  snippet: string;
  score: number;
  match?: SemanticMatch;
}

export interface SemanticSearchResult {
  hits: SemanticHit[];
  partial: boolean;
  mode: SemanticSearchMode;
  /** How many candidates the cutoff dropped; absent when no cutoff ran. */
  cut?: number;
}

export interface SemanticSection {
  locator: SemanticLocator;
  link: string;
  text: string;
  stale: boolean;
  truncated?: true;
}

export interface SemanticLinkHit {
  path: string;
  title: string;
  link: string;
  mentions: number;
  degree: number;
  hub: boolean;
  score?: number;
}

export interface SemanticLinks {
  outgoing: SemanticLinkHit[];
  backlinks: SemanticLinkHit[];
  unresolved: { text: string; mentions: number }[];
  totals: { outgoing: number; backlinks: number; unresolved: number };
  partial: boolean;
}

export interface SemanticSettle {
  settled: boolean;
  pending: string[];
}

export interface SemanticIndex {
  /** Whether the index is there now, and its status. Synchronous, never throws. */
  status(): SemanticStatus;
  search(query: string, options?: SemanticSearchOptions): Promise<SemanticOutcome<SemanticSearchResult>>;
  related(target: SemanticTarget, options?: SemanticRelatedOptions): Promise<SemanticOutcome<SemanticSearchResult>>;
  readSection(locator: SemanticLocator, options?: { maxChars?: number; signal?: AbortSignalLike }): Promise<SemanticOutcome<SemanticSection>>;
  links(path: string, options?: SemanticLinksOptions): Promise<SemanticOutcome<SemanticLinks>>;
  settle(paths: readonly string[], options?: { timeoutMs?: number; signal?: AbortSignalLike }): Promise<SemanticOutcome<SemanticSettle>>;
  /** The user's search scopes, in the settings' order; `unsupported` when the backend has none. */
  scopes(): Promise<SemanticOutcome<SemanticScope[]>>;
}
