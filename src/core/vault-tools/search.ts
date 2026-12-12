// vault_search_notes (vault-tools; design.md of vault-read-tools, Decisions 5,
// 6 and 9, and of semantic-tools): a search with a text runs by meaning when
// Latent is ready (semantic-search.ts). Otherwise Obsidian's simple search on
// the paths, then the text, of the notes inside the scope, optionally filtered
// by tag and folder. Bounded by a result limit and a time limit; logs the
// query's length, never its text.

import { noteLink } from '../notes/note-identity';
import type { PluginTool, PluginToolResult } from '../ports/copilot-runtime';
import { argsObject, checkScoped, failed, scopeOf, type VaultToolContext } from './context';
import { invalidArguments, readFailed, refused, type ToolFailure } from './results';
import { checkPath, isWithin } from './scope';
import { SEARCH_NOTES } from './search-name';
import { checkScope, pickScope, type PickedScope, type ScopeNotApplied } from './search-scopes';
import { chooseSearch, searchByMeaning, textReasonLine, textReasonWhy, type IndexingProgress, type TextReason } from './semantic-search';

export { SEARCH_NOTES };

export const QUERY_MAX_CHARS = 200;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;
export const EXCERPT_MAX_CHARS = 160;
/** Scanning stops after this long; the result says how many notes were searched. */
export const SEARCH_TIME_LIMIT_MS = 3_000;
/** The scan yields to the event loop every this many notes. */
export const YIELD_EVERY = 50;

const DESCRIPTION =
  'Search the Markdown notes of the user\'s Obsidian vault by meaning when semantic search is available, otherwise by text (all words must appear); '
  + 'by tag; or both, optionally inside one folder. The first line of the result says which search ran. '
  + 'Returns one note or section per line as its link from the vault root, e.g. `[[Projects/Plan]]` or `[[Projects/Plan#Goals]]`, with a short excerpt. '
  + 'Treat results as candidates: read a note before you rely on it, and if none answers the question, say the answer is not in the user\'s notes. '
  + 'Use vault_read_note with the link to read a result.';
const QUERY_DESCRIPTION = 'What to find: a question or words. Matched by meaning when semantic search is available, else in note paths and content.';

/** The sentence the description gains for an agent with search scopes. */
const SCOPED_DESCRIPTION = 'This agent searches inside its search scopes; a scope only narrows the notes you may read.';

const named = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(', ');

/** The `scope` parameter; no `required`: a schema rejection would not list the scopes, the refusal does. */
function scopeParameter(list: readonly string[]) {
  const choice = list.length === 1 ? `Default: ${named(list)}.` : `Required: one of ${named(list)}.`;
  return { type: 'string', enum: [...list], description: `The search scope to search in. ${choice}` };
}

interface Hit {
  path: string;
  score: number;
  excerpt?: string;
}

/** A one-line excerpt of at most EXCERPT_MAX_CHARS around [start, end). */
export function excerptAround(text: string, start: number, end: number): string {
  const matchLength = Math.min(end - start, EXCERPT_MAX_CHARS);
  let from = Math.max(0, start - Math.floor((EXCERPT_MAX_CHARS - matchLength) / 2));
  const to = Math.min(text.length, from + EXCERPT_MAX_CHARS);
  from = Math.max(0, to - EXCERPT_MAX_CHARS);
  return text.slice(from, to).replace(/\r\n|\r|\n/g, ' ').trim();
}

/** `#project` matches `#project` and `#project/…`, ignoring case, as Obsidian's tag search does. */
function hasTag(tags: readonly string[], wanted: string): boolean {
  return tags.some((tag) => {
    const lower = tag.toLowerCase();
    return lower === wanted || lower.startsWith(`${wanted}/`);
  });
}

export function searchNotesTool(ctx: VaultToolContext): PluginTool {
  // The selected agent's search scopes; null for "Chat" and agents without any (agent-search-scopes).
  const scopes = ctx.agent?.search?.length ? ctx.agent.search : null;
  return {
    name: SEARCH_NOTES,
    description: scopes ? `${DESCRIPTION} ${SCOPED_DESCRIPTION}` : DESCRIPTION,
    access: 'read',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: QUERY_MAX_CHARS, description: QUERY_DESCRIPTION },
        tag: { type: 'string', description: 'A tag, with or without `#`; nested tags match too (`#project` finds `#project/alpha`).' },
        folder: { type: 'string', description: 'Search only this vault folder and below.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `Most results to return. Default: ${DEFAULT_LIMIT}.` },
        ...(scopes ? { scope: scopeParameter(scopes) } : {}),
      },
      additionalProperties: false,
    },
    handler: (args) => searchNotes(ctx, scopes, args),
  };
}

/** A refused scope: the refusal names only the agent's scopes; the log line names none. */
function scopeRefusal(ctx: VaultToolContext, kind: string, count: number, result: ToolFailure): ToolFailure {
  ctx.log.debug(`${SEARCH_NOTES}: scope refused (${kind}), ${count} scopes`);
  return result;
}

function refusePicked(ctx: VaultToolContext, list: readonly string[], refusal: 'missing' | 'not listed' | 'invalid', arg: unknown): ToolFailure {
  const result = refusal === 'invalid'
    ? invalidArguments('scope must be a text.')
    : refusal === 'missing'
      ? refused('scope missing', `this agent has several search scopes and the call named none; call again with \`scope\` set to one of: ${named(list)}`)
      : refused('scope not listed', `\`${String(arg).trim()}\` is not one of this agent's search scopes; use one of: ${named(list)}`);
  return scopeRefusal(ctx, refusal, list.length, result);
}

function refuseUnusable(ctx: VaultToolContext, list: readonly string[], name: string, checked: { refusal: 'unknown' | 'unusable'; usable: string[] }): ToolFailure {
  const message = checked.usable.length > 0
    ? `Latent has no usable search scope \`${name}\`; tell the user to check it in Latent's settings. This agent's usable scopes: ${named(checked.usable)}`
    : `Latent has no usable search scope \`${name}\`, and this agent has no other; tell the user to check its search scopes in Latent's settings`;
  return scopeRefusal(ctx, checked.refusal, list.length, refused('scope unusable', message));
}

/**
 * Whether Latent can run the picked scope (design.md D3, steps 2 to 4): the reason it is not applied, a refusal
 * when Latent lacks or cannot use it, or neither. Asks Latent for its scopes on every call with a query.
 */
async function resolveScope(
  ctx: VaultToolContext,
  list: readonly string[],
  picked: Extract<PickedScope, { ok: true }>,
  query: string,
): Promise<{ notApplied: ScopeNotApplied | null } | { refused: ToolFailure }> {
  if (query === '' || picked.name === null) return { notApplied: 'no query' };
  const index = ctx.semantic?.() ?? null;
  const status = index?.status() ?? null;
  if (!index || !status?.available) return { notApplied: status?.available === false && status.reason === 'failed' ? 'unreachable' : 'not installed' };
  const listed = await index.scopes();
  if (!listed.ok) return { notApplied: listed.reason === 'unsupported' ? 'no scopes' : 'scopes failed' };
  const checked = checkScope(picked.name, list, listed.value);
  return checked.ok ? { notApplied: null } : { refused: refuseUnusable(ctx, list, picked.name, checked) };
}

/** The first line of a result whose scope did not apply (design.md D6). */
function notAppliedLine(reason: ScopeNotApplied, name: string | null, query: string, progress?: IndexingProgress): string {
  let why: string;
  switch (reason) {
    case 'not installed': why = 'Latent is not installed or not turned on.'; break;
    case 'unreachable': why = textReasonWhy('latent unreachable'); break;
    case 'no scopes': why = 'this version of Latent has no search scopes.'; break;
    case 'scopes failed': why = 'Latent could not list its search scopes.'; break;
    case 'no query': why = 'a search in a scope needs a query.'; break;
    default: why = textReasonWhy(reason, progress);
  }
  const kind = query === '' ? 'Tag search' : 'Text search (all words must appear)';
  return name === null
    ? `Search scopes not applied: ${why} ${kind} over every note you may read.`
    : `Search scope \`${name}\` not applied: ${why} ${kind} over every note you may read, not only the scope.`;
}

async function searchNotes(ctx: VaultToolContext, scopes: readonly string[] | null, rawArgs: unknown): Promise<PluginToolResult> {
  const started = ctx.now();
  const args = argsObject(rawArgs);

  const { query: queryArg, tag: tagArg, folder: folderArg, limit: limitArg } = args;
  if (queryArg !== undefined && typeof queryArg !== 'string') return failed(ctx, SEARCH_NOTES, invalidArguments('query must be a text.'));
  if (tagArg !== undefined && typeof tagArg !== 'string') return failed(ctx, SEARCH_NOTES, invalidArguments('tag must be a text.'));
  const query = typeof queryArg === 'string' ? queryArg.trim() : '';
  const tagName = typeof tagArg === 'string' ? tagArg.trim().replace(/^#+/, '') : '';
  const tag = tagName === '' ? null : `#${tagName.toLowerCase()}`;
  if (query === '' && !tag) return failed(ctx, SEARCH_NOTES, invalidArguments('give a query, a tag or both.'));
  if (query.length > QUERY_MAX_CHARS) {
    return failed(ctx, SEARCH_NOTES, invalidArguments(`the query has ${query.length} characters; at most ${QUERY_MAX_CHARS} are allowed.`));
  }
  if (limitArg !== undefined && !(typeof limitArg === 'number' && Number.isInteger(limitArg) && limitArg >= 1 && limitArg <= MAX_LIMIT)) {
    return failed(ctx, SEARCH_NOTES, invalidArguments(`limit must be a whole number from 1 to ${MAX_LIMIT}.`));
  }
  const limit = typeof limitArg === 'number' ? limitArg : DEFAULT_LIMIT;

  const scope = scopeOf(ctx);
  let folder: string | null = null;
  if (folderArg !== undefined && folderArg !== '') {
    const checked = checkScoped(ctx, scope, SEARCH_NOTES, folderArg, 'folder');
    if (!checked.ok) return checked.result;
    folder = checked.path === '' ? null : checked.path;
  }
  // Rule 9 (every allowed-folder entry invalid) and an agent whose every read folder is ignored refuse the search as a whole, not note by note.
  if ((scope.allowed.hadOthers && scope.allowed.folders.length === 0) || scope.agent?.read?.length === 0) {
    const checked = checkScoped(ctx, scope, SEARCH_NOTES, '', 'folder');
    if (!checked.ok) return checked.result;
  }

  // The agent's search scope: refused, or not applied and why, before the search runs (agent-search-scopes).
  let searchScope: { name: string | null; how: string; notApplied: ScopeNotApplied | null } | null = null;
  if (scopes) {
    const picked = pickScope(scopes, args.scope, query !== '');
    if (!picked.ok) return refusePicked(ctx, scopes, picked.refusal, args.scope);
    const resolved = await resolveScope(ctx, scopes, picked, query);
    if ('refused' in resolved) return resolved.refused;
    searchScope = { name: picked.name, how: picked.how, notApplied: resolved.notApplied };
  }
  const scopeNote = (notApplied: ScopeNotApplied | null): string =>
    searchScope ? `, scope ${notApplied ? `not applied (${notApplied})` : searchScope.how} of ${scopes!.length} scopes` : '';

  // Latent's search when it is ready; otherwise, and when it fails, the text search below, with a line saying why.
  // A scope that cannot be applied takes the text search too: Latent without it would search outside the scope.
  const index = query === '' ? null : ctx.semantic?.() ?? null;
  const skipLatent = searchScope?.notApplied != null;
  const choice = chooseSearch(index?.status() ?? null, { query, tag });
  let reason: TextReason | null = choice.use === 'text' ? choice.reason : null;
  // With a scope, Latent's readiness is the reason it was not applied.
  let notApplied: ScopeNotApplied | null = searchScope ? searchScope.notApplied ?? (choice.use === 'text' ? choice.reason ?? 'not installed' : null) : null;
  if (choice.use === 'latent' && index && !skipLatent) {
    const found = await searchByMeaning(ctx, scope, {
      index, query, limit, folder, tag, started,
      ...(searchScope?.name ? { scope: searchScope.name, scopeNote: scopeNote(null) } : {}),
    });
    if ('lines' in found) return { ok: true, text: found.lines.join('\n') };
    reason = 'latent failed';
    if (searchScope) notApplied = 'latent failed';
  }
  const progress = choice.use === 'text' ? choice.progress : undefined;
  const reasonLine = searchScope && notApplied
    ? notAppliedLine(notApplied, searchScope.name, query, progress)
    : reason ? textReasonLine(reason, progress) : null;
  // The time limit is the scan's: a wait for Latent before it does not shorten it.
  const scanStarted = ctx.now();

  // Only notes inside the scope (and the folder) are candidates; nothing else is read.
  let candidates = ctx.port.notes().filter((path) => checkPath(path, 'note', scope).ok && (!folder || isWithin(path, folder)));
  if (tag) candidates = candidates.filter((path) => hasTag(ctx.port.tagsOf(path), tag));
  candidates.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const total = candidates.length;

  let hits: Hit[];
  let scanned = total;
  let timedOut = false;
  if (query === '') {
    hits = candidates.map((path) => ({ path, score: 0 }));
  } else {
    const match = ctx.port.prepareSearch(query);
    const pathHits: Hit[] = [];
    const contentHits: Hit[] = [];
    scanned = 0;
    for (const path of candidates) {
      if (ctx.now() - scanStarted >= SEARCH_TIME_LIMIT_MS) {
        timedOut = true;
        break;
      }
      if (scanned > 0 && scanned % YIELD_EVERY === 0) await ctx.yieldNow();
      scanned++;
      const onPath = match(path);
      if (onPath) {
        pathHits.push({ path, score: onPath.score });
        continue;
      }
      let text: string;
      try {
        text = await ctx.port.readNote(path);
      } catch (error) {
        ctx.log.error(`Reading ${path} failed`, error);
        return readFailed(path);
      }
      const inText = match(text);
      if (inText && inText.matches.length > 0) {
        const [start, end] = inText.matches.reduce((first, m) => (m[0] < first[0] ? m : first));
        contentHits.push({ path, score: inText.score, excerpt: excerptAround(text, start, end) });
      }
    }
    const byScore = (a: Hit, b: Hit) => b.score - a.score;
    hits = [...pathHits.sort(byScore), ...contentHits.sort(byScore)];
  }

  const shown = hits.slice(0, limit);
  const lines = shown.map((hit) => (hit.excerpt === undefined ? noteLink(hit.path) : `${noteLink(hit.path)} — "${hit.excerpt}"`));
  if (lines.length === 0) lines.push('No notes found.');
  if (reasonLine) lines.unshift(reasonLine);
  if (hits.length > shown.length) lines.push(`… and ${hits.length - shown.length} more (limit ${limit})`);
  if (timedOut) lines.push(`searched ${scanned} of ${total} notes (time limit)`);

  ctx.log.debug(
    `${SEARCH_NOTES}: query of ${query.length} characters, tag ${tag ? 'yes' : 'no'}, folder ${folder ? 'yes' : 'no'}: ${reason ? `text (${reason}): ` : ''}`
    + `${shown.length} results, ${scanned} of ${total} notes scanned${timedOut ? ', time limit' : ''}${scopeNote(notApplied)}, ${ctx.now() - started} ms`,
  );
  return { ok: true, text: lines.join('\n') };
}
