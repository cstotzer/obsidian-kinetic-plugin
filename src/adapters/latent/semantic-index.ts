// The `SemanticIndex` port on the Latent plugin's in-process `api.v1`
// (semantic-context, ADR 0048). The only code that imports `obsidian-latent`.
// It keeps no API object: every use asks `getAPI`, so a Latent that was reloaded
// is reached and a disabled one is not. It never waits for Latent.
//
// Logs (source semantic-context) say whether Latent is there, and each call with
// counts only: never a query, text, snippet, heading, link, path or filter value.

import {
  getAPI,
  isLatentError,
  LATENT_API_READY_EVENT,
  type AppLike,
  type Filter,
  type IndexStatus,
  type LatentV1,
  type LinkHit,
  type Locator,
  type RelatedTarget,
  type SearchResponse,
} from 'obsidian-latent';
import type { Log } from '../../core/diagnostics/logger';
import type {
  AbortSignalLike,
  SemanticFailure,
  SemanticFilter,
  SemanticIndex,
  SemanticLinkHit,
  SemanticLinks,
  SemanticLinksOptions,
  SemanticLocator,
  SemanticOutcome,
  SemanticRelatedOptions,
  SemanticScope,
  SemanticSearchOptions,
  SemanticSearchResult,
  SemanticSection,
  SemanticSettle,
  SemanticStatus,
  SemanticTarget,
} from '../../core/ports/semantic-index';

/** The workspace event Latent fires when its API is there, also after a reload. */
export const LATENT_READY_EVENT = LATENT_API_READY_EVENT;

/** Obsidian's `App` as far as `getAPI` reads it. */
export type LatentApp = AppLike & { readonly plugins?: unknown };

type Fields = Record<string, unknown>;

/** A call's answer and what its log line says about it (counts only). */
interface Answer<T> {
  value: T;
  fields: Fields;
}

/** What the port calls a refusal Latent gives in normal use; anything else is a failure to log. */
const REFUSALS: Readonly<Record<string, SemanticFailure>> = {
  'not-ready': 'not-ready',
  'not-found': 'not-found',
  excluded: 'excluded',
  aborted: 'aborted',
};

export class LatentSemanticIndex implements SemanticIndex {
  private readonly app: LatentApp;
  private readonly log: Log;
  /** What the log last said about Latent; null before it said anything. */
  private seen: 'present' | 'absent' | null = null;

  constructor({ app, log }: { app: LatentApp; log: Log }) {
    this.app = app;
    this.log = log;
  }

  /** Looks for Latent and logs it when that changed; `announced`: Latent said its API is there (it appeared or reloaded). */
  check({ announced = false }: { announced?: boolean } = {}): void {
    this.look(announced);
  }

  status(): SemanticStatus {
    const found = this.look(false);
    if (!found.available) return found;
    const { api, status } = found;
    return {
      available: true,
      apiVersion: api.apiVersion,
      state: status.state,
      semantic: status.semantic,
      // Latent's status has no `partial`; an index that is not ready does not hold every note yet.
      partial: status.state !== 'ready',
      ...(status.progress ? { progress: { done: status.progress.done, total: status.progress.total } } : {}),
      counts: { notes: status.counts.notes, sections: status.counts.sections },
    };
  }

  search(query: string, options: SemanticSearchOptions = {}): Promise<SemanticOutcome<SemanticSearchResult>> {
    const { limit, level, mode, where, relevance, scope, signal } = options;
    return this.call('search', scope === undefined ? null : 'scopes', async (api) => scoped(searchAnswer(await api.search(query, defined({
      limit, level, mode, where: filterOf(where), relevance: relevanceFor(api, relevance), scope, signal: signalOf(signal),
    }))), scope));
  }

  related(target: SemanticTarget, options: SemanticRelatedOptions = {}): Promise<SemanticOutcome<SemanticSearchResult>> {
    const { limit, level, where, relevance, scope, signal } = options;
    return this.call('related', scope === undefined ? null : 'scopes', async (api) => scoped(searchAnswer(await api.related(target as RelatedTarget, defined({
      limit, level, where: filterOf(where), relevance: relevanceFor(api, relevance), scope, signal: signalOf(signal),
    }))), scope));
  }

  readSection(locator: SemanticLocator, options: { maxChars?: number; signal?: AbortSignalLike } = {}): Promise<SemanticOutcome<SemanticSection>> {
    return this.call('readSection', null, async (api) => {
      const section = await api.readSection(locator as Locator, defined({ maxChars: options.maxChars, signal: signalOf(options.signal) }));
      const value: SemanticSection = {
        locator: locatorOf(section.locator),
        link: section.link,
        text: section.text,
        stale: section.stale,
        ...(section.truncated ? { truncated: true as const } : {}),
      };
      return { value, fields: { length: value.text.length, truncated: value.truncated === true } };
    });
  }

  links(path: string, options: SemanticLinksOptions = {}): Promise<SemanticOutcome<SemanticLinks>> {
    return this.call('links', 'links', async (api) => {
      const { direction, limit, query, where, signal } = options;
      const links = await api.links(path, defined({ direction, limit, query, where: filterOf(where), signal: signalOf(signal) }));
      const value: SemanticLinks = {
        outgoing: links.outgoing.map(linkHitOf),
        backlinks: links.backlinks.map(linkHitOf),
        unresolved: links.unresolved.map(({ text, mentions }) => ({ text, mentions })),
        totals: { outgoing: links.totals.outgoing, backlinks: links.totals.backlinks, unresolved: links.totals.unresolved },
        partial: links.partial,
      };
      return { value, fields: { ...value.totals } };
    });
  }

  settle(paths: readonly string[], options: { timeoutMs?: number; signal?: AbortSignalLike } = {}): Promise<SemanticOutcome<SemanticSettle>> {
    return this.call('settle', 'settle', async (api) => {
      const result = await api.settle(paths, defined({ timeoutMs: options.timeoutMs, signal: signalOf(options.signal) }));
      const value: SemanticSettle = { settled: result.settled, pending: [...result.pending] };
      return { value, fields: { paths: paths.length, pending: value.pending.length } };
    });
  }

  scopes(): Promise<SemanticOutcome<SemanticScope[]>> {
    return this.call('scopes', 'scopes', async (api) => {
      const value = (await api.scopes()).map(({ name, usable }) => ({ name, usable }));
      return { value, fields: { scopes: value.length, usable: value.filter((scope) => scope.usable).length } };
    });
  }

  /** `getAPI` and the status of what it gave, logging a change of availability. */
  private look(announced: boolean):
    | { available: false; reason: 'absent' | 'unloaded' | 'failed' }
    | { available: true; api: LatentV1; status: IndexStatus } {
    const api = getAPI(this.app, 1);
    if (!api) return this.gone('absent');
    try {
      const status = api.status();
      this.found(api, status, announced);
      return { available: true, api, status };
    } catch (error) {
      if (isUnloaded(error)) return this.gone('unloaded');
      this.failed('status', error, {});
      return { available: false, reason: 'failed' };
    }
  }

  private found(api: LatentV1, status: IndexStatus, announced: boolean): void {
    if (announced || this.seen !== 'present') {
      this.log.debug('Latent found', { apiVersion: api.apiVersion, state: status.state, semantic: status.semantic });
    }
    this.seen = 'present';
  }

  private gone(reason: 'absent' | 'unloaded'): { available: false; reason: 'absent' | 'unloaded' } {
    if (this.seen !== 'absent') this.log.debug('Latent not there', { reason });
    this.seen = 'absent';
    return { available: false, reason };
  }

  /** One call: asks `getAPI`, checks `feature`, and turns whatever happens into an outcome. */
  private async call<T>(method: string, feature: 'links' | 'settle' | 'scopes' | null, run: (api: LatentV1) => Promise<Answer<T>>): Promise<SemanticOutcome<T>> {
    const found = this.look(false);
    if (!found.available) return { ok: false, reason: found.reason === 'failed' ? 'failed' : 'unavailable' };
    const started = Date.now();
    try {
      if (feature && !found.api.supports(feature)) {
        this.log.debug('Latent call refused', { method, reason: 'unsupported' });
        return { ok: false, reason: 'unsupported' };
      }
      const { value, fields } = await run(found.api);
      this.log.debug('Latent call', { method, ms: Date.now() - started, ...fields });
      return { ok: true, value };
    } catch (error) {
      if (isUnloaded(error)) {
        this.gone('unloaded');
        return { ok: false, reason: 'unavailable' };
      }
      return this.failed(method, error, { ms: Date.now() - started });
    }
  }

  private failed(method: string, error: unknown, fields: Fields): { ok: false; reason: SemanticFailure; detail?: string } {
    if (!isLatentError(error)) {
      // Only the name: the message of a foreign error may quote the query or a note.
      this.log.warn('Latent call failed', { method, code: 'thrown', name: error instanceof Error ? error.name : typeof error, ...fields });
      return { ok: false, reason: 'failed' };
    }
    const { code } = error;
    const refusal = Object.prototype.hasOwnProperty.call(REFUSALS, code) ? REFUSALS[code] : undefined;
    if (refusal) {
      const detail = code === 'not-ready' ? error.reason ?? code : code;
      this.log.debug('Latent call refused', { method, reason: refusal, detail });
      return { ok: false, reason: refusal, detail };
    }
    this.log.warn('Latent call failed', { method, code, ...fields });
    return { ok: false, reason: code === 'invalid-argument' ? 'invalid' : 'failed', detail: code };
  }
}

/** Latent's answer for a kept object after Latent was disabled or reloaded. */
function isUnloaded(error: unknown): boolean {
  return isLatentError(error) && error.code === 'not-ready' && error.reason === 'unloaded';
}

/** The options without the ones not set. */
function defined<T extends object>(options: T): Partial<T> {
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) as Partial<T>;
}

/** Core's filter has Latent's kinds. */
const filterOf = (where: SemanticFilter | undefined): Filter | undefined => where;

/** A real `AbortSignal` goes through as it is. */
const signalOf = (signal: AbortSignalLike | undefined): AbortSignal | undefined => signal as AbortSignal | undefined;

/** An older Latent has no cutoff levels; the option is left out for it. */
const relevanceFor = <T>(api: LatentV1, relevance: T | undefined): T | undefined =>
  relevance !== undefined && api.supports('relevance') ? relevance : undefined;

function locatorOf({ path, headings, headingOrdinals, lines }: Locator): SemanticLocator {
  return defined({
    path,
    headings: headings && [...headings],
    headingOrdinals: headingOrdinals && [...headingOrdinals],
    lines: lines && ([lines[0], lines[1]] as const),
  }) as SemanticLocator;
}

function searchAnswer({ results, partial, mode, cut }: SearchResponse): Answer<SemanticSearchResult> {
  const value: SemanticSearchResult = {
    hits: results.map(({ locator, title, link, snippet, score, match }) => ({
      locator: locatorOf(locator), title, link, snippet, score, ...(match === undefined ? {} : { match }),
    })),
    partial,
    mode,
    ...(cut === undefined ? {} : { cut }),
  };
  return { value, fields: { results: value.hits.length, partial, mode, ...(cut === undefined ? {} : { cut }) } };
}

/** A search that named a scope says so in its log fields, never which one. */
function scoped<T>(answer: Answer<T>, scope: string | undefined): Answer<T> {
  return scope === undefined ? answer : { value: answer.value, fields: { ...answer.fields, scope: true } };
}

function linkHitOf({ path, title, link, mentions, degree, hub, score }: LinkHit): SemanticLinkHit {
  return { path, title, link, mentions, degree, hub, ...(score === undefined ? {} : { score }) };
}
