// vault_related_notes (vault-tools and semantic-context; design.md of
// semantic-related-tools): the notes or sections Latent finds close in meaning
// to a note, a section or a passage of text. Only Latent can answer it: while it
// cannot, the tool says why and points to vault_search_notes. A note target is
// resolved and scope-checked as vault_read_note does it, before Latent is asked,
// and every hit passes the read scope's check before it becomes a line
// (ADR 0048). Logs counts only, never the target's text, an excerpt, a scope
// name or a note path.

import type { PluginTool, PluginToolResult } from '../ports/copilot-runtime';
import type { SemanticFailure, SemanticIndex, SemanticLevel, SemanticTarget } from '../ports/semantic-index';
import { argsObject, failed, scopeOf, type VaultToolContext } from './context';
import { resolveNoteArg } from './note-ref';
import { headingNotFound, invalidArguments, isAFolder, linkIsBlock, noteNotFound, readFailed, type ToolFailure } from './results';
import { notAppliedWhy, refusePicked, resolveScope, SCOPED_DESCRIPTION, scopeParameter } from './scope-argument';
import type { ScopeContext } from './scope';
import { pickScope, type PickedScope, type ScopeNotApplied } from './search-scopes';
import { latentReadiness, textReasonWhy, type SearchChoice } from './semantic-search';
import {
  askWithRetry, boundedFilter, headLine, hitLine, logLeftOut, QUIET_FAILURES, resultLines, settleRecent, type HeadWording, type Settled,
} from './semantic-results';

export const RELATED_NOTES = 'vault_related_notes';

/** Latent's limit for a text target. */
export const RELATED_TEXT_MAX_CHARS = 10_000;
export const RELATED_DEFAULT_LIMIT = 10;
export const RELATED_MAX_LIMIT = 50;
/** The most Latent returns in one call. */
const LATENT_MAX_LIMIT = 100;

const DESCRIPTION =
  'Find notes in the user\'s Obsidian vault that are close in meaning to a note, one section of a note, or a passage of text (semantic search through Latent). '
  + 'Give `note` as its link, e.g. `[[Wiki/Delta Lake]]`, or `[[Wiki/Delta Lake#History]]` for one section; or give `text`. '
  + 'Returns one note or section per line as its link from the vault root, with a short excerpt; the note you gave is never among them. '
  + 'Treat results as candidates: read a note before you rely on it. '
  + 'Use it to find notes to link or to spot a note that already covers a subject; use vault_search_notes to find notes by a question or words.';

const WORDING: HeadWording = {
  candidates: 'Related notes by meaning (Latent). These are candidates: read a note before you rely on it.',
  weaker: 'Related notes by meaning (Latent). No close match; these are weaker matches. Read a note before you rely on it.',
  none: 'Related notes by meaning (Latent). No related notes found.',
};

const USE_SEARCH = 'Use vault_search_notes instead.';
const NOT_INSTALLED_LINE = `Related notes need Latent, which is not installed or not turned on now. ${USE_SEARCH}`;
const UNREACHABLE_LINE = `Related notes need Latent, which could not be reached. ${USE_SEARCH}`;
const FAILED_LINE = `Related notes need Latent, whose search failed. ${USE_SEARCH}`;
const EXCLUDED_LINE = 'Latent does not index this note (the user excluded it); give a passage of it as `text` instead.';

type Target =
  | { kind: 'note'; path: string }
  | { kind: 'section'; path: string; startLine: number; endLine: number | null }
  | { kind: 'text'; text: string };

/** What one call reports in its log line. */
interface CallNote {
  kind: Target['kind'];
  level: SemanticLevel;
  outcome: string;
  shown: number;
  hits: number;
  outside: number;
  own: number;
  retried: boolean;
  settled: Pick<Settled, 'outcome' | 'ms'>;
  scopeNote: string;
}

export function relatedNotesTool(ctx: VaultToolContext): PluginTool {
  // The selected agent's search scopes; null for "Chat" and agents without any (agent-search-scopes).
  const scopes = ctx.agent?.search?.length ? ctx.agent.search : null;
  return {
    name: RELATED_NOTES,
    description: scopes ? `${DESCRIPTION} ${SCOPED_DESCRIPTION}` : DESCRIPTION,
    access: 'read',
    parameters: {
      type: 'object',
      properties: {
        note: { type: 'string', description: 'The note: its link, e.g. `[[Wiki/Delta Lake]]` or `[[Wiki/Delta Lake#History]]` for one section, or its vault path. Give this or `text`.' },
        text: { type: 'string', minLength: 1, maxLength: RELATED_TEXT_MAX_CHARS, description: 'A passage of text to find related notes for. Give this or `note`.' },
        level: { type: 'string', enum: ['note', 'section'], description: '`note` (default): one result per note. `section`: the closest sections.' },
        limit: { type: 'integer', minimum: 1, maximum: RELATED_MAX_LIMIT, description: `Most results to return. Default: ${RELATED_DEFAULT_LIMIT}.` },
        ...(scopes ? { scope: scopeParameter(scopes) } : {}),
      },
      additionalProperties: false,
    },
    handler: (args) => relatedNotes(ctx, scopes, args),
  };
}

const answer = (line: string): PluginToolResult => ({ ok: true, text: line });

/** The target of a call that named exactly one of `note` and `text`, or the refusal; a note is resolved and scope-checked here. */
function resolveTarget(ctx: VaultToolContext, scope: ScopeContext, note: string, text: string): { ok: true; target: Target } | { ok: false; result: ToolFailure } {
  if (note === '') return { ok: true, target: { kind: 'text', text } };
  const resolved = resolveNoteArg(ctx, scope, RELATED_NOTES, note);
  if (!resolved.ok) return resolved;
  const { path, link } = resolved;
  const refuse = (result: ToolFailure) => ({ ok: false as const, result: failed(ctx, RELATED_NOTES, result) });
  const stat = ctx.port.stat(path);
  if (stat?.type === 'folder') return refuse(isAFolder(path));
  if (stat?.type !== 'note') return refuse(noteNotFound(path));
  const subpath = link?.subpath ?? null;
  if (subpath?.type === 'block') return refuse(linkIsBlock(link!.name));
  if (subpath?.type !== 'heading') return { ok: true, target: { kind: 'note', path } };
  const section = ctx.port.headingSection(path, subpath.text);
  if (!section) return refuse(headingNotFound(path, link!.written, ctx.port.headingsOf(path)));
  return { ok: true, target: { kind: 'section', path, ...section } };
}

/** At most `max` characters, cut at a line end; a first line longer than that is cut inside the line. */
function cutAtLineEnd(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = text.lastIndexOf('\n', max);
  return text.slice(0, end > 0 ? end : max);
}

/** The note's text, or null when the read failed (logged without the path above debug). */
async function readTarget(ctx: VaultToolContext, path: string): Promise<string | null> {
  try {
    return await ctx.port.readNote(path);
  } catch (error) {
    ctx.log.error(`${RELATED_NOTES}: reading the target note failed`);
    ctx.log.debug(`${RELATED_NOTES}: the read error`, error);
    return null;
  }
}

/** The line and the log outcome while Latent cannot run a related call. */
function cannotRun(choice: Extract<SearchChoice, { use: 'text' }>): { line: string; outcome: string; reason: ScopeNotApplied } {
  const { reason, progress } = choice;
  if (reason === null) return { line: NOT_INSTALLED_LINE, outcome: 'unavailable (not installed)', reason: 'not installed' };
  if (reason === 'latent unreachable') return { line: UNREACHABLE_LINE, outcome: `unavailable (${reason})`, reason: 'unreachable' };
  return {
    line: `Related notes need Latent's index, which is not ready: ${textReasonWhy(reason, progress)} ${USE_SEARCH}`,
    outcome: `not ready (${reason})`,
    reason,
  };
}

/** A failed `related` call as the tool's answer; only a failure that is not part of normal use is warned about. */
function failure(ctx: VaultToolContext, index: SemanticIndex, reason: SemanticFailure, detail: string | undefined): { result: PluginToolResult; outcome: string } {
  if (QUIET_FAILURES.includes(reason)) {
    // The status says why, when it still can; else Latent is there and cannot search.
    const now = latentReadiness(index.status());
    const why = now.use === 'text' ? now : { use: 'text' as const, reason: reason === 'unavailable' ? null : 'no meaning' as const };
    const { line, outcome } = cannotRun(why);
    return { result: answer(line), outcome };
  }
  ctx.log.warn(`${RELATED_NOTES}: Latent related failed (${reason})`);
  if (reason === 'invalid') return { result: invalidArguments(`Latent refused the request (${detail ?? reason}).`), outcome: 'unavailable (invalid)' };
  return { result: answer(FAILED_LINE), outcome: 'unavailable (latent failed)' };
}

function logCall(ctx: VaultToolContext, call: CallNote, started: number): void {
  ctx.log.debug(
    `${RELATED_NOTES}: target ${call.kind}, level ${call.level}: ${call.outcome}, `
    + `${call.shown} results of ${call.hits} hits (${call.outside} outside the scope, ${call.own} from the target note), `
    + `retry ${call.retried ? 'yes' : 'no'}, settle ${call.settled.outcome} in ${call.settled.ms} ms${call.scopeNote}, ${ctx.now() - started} ms`,
  );
}

async function relatedNotes(ctx: VaultToolContext, scopes: readonly string[] | null, rawArgs: unknown): Promise<PluginToolResult> {
  const started = ctx.now();
  const args = argsObject(rawArgs);
  const refuseArgs = (problem: string) => failed(ctx, RELATED_NOTES, invalidArguments(problem));

  const { note: noteArg, text: textArg, level: levelArg, limit: limitArg } = args;
  if (noteArg !== undefined && typeof noteArg !== 'string') return refuseArgs('note must be a text.');
  if (textArg !== undefined && typeof textArg !== 'string') return refuseArgs('text must be a text.');
  const note = typeof noteArg === 'string' ? noteArg.trim() : '';
  const text = typeof textArg === 'string' ? textArg.trim() : '';
  if ((note === '') === (text === '')) return refuseArgs('give exactly one of `note` or `text`.');
  if (text.length > RELATED_TEXT_MAX_CHARS) return refuseArgs(`the text has ${text.length} characters; at most ${RELATED_TEXT_MAX_CHARS} are allowed.`);
  if (levelArg !== undefined && levelArg !== 'note' && levelArg !== 'section') return refuseArgs('level must be `note` or `section`.');
  const level: SemanticLevel = levelArg === 'section' ? 'section' : 'note';
  if (limitArg !== undefined && !(typeof limitArg === 'number' && Number.isInteger(limitArg) && limitArg >= 1 && limitArg <= RELATED_MAX_LIMIT)) {
    return refuseArgs(`limit must be a whole number from 1 to ${RELATED_MAX_LIMIT}.`);
  }
  const limit = typeof limitArg === 'number' ? limitArg : RELATED_DEFAULT_LIMIT;

  const scope = scopeOf(ctx);
  const resolved = resolveTarget(ctx, scope, note, text);
  if (!resolved.ok) return resolved.result;
  const { target } = resolved;

  // A related call always has a target, so it picks a scope as a search with a query does.
  let picked: Extract<PickedScope, { ok: true }> | null = null;
  if (scopes) {
    const chosen = pickScope(scopes, args.scope, true);
    if (!chosen.ok) return refusePicked(ctx, RELATED_NOTES, scopes, chosen.refusal, args.scope);
    picked = chosen;
  }
  const call: CallNote = {
    kind: target.kind, level, outcome: 'latent', shown: 0, hits: 0, outside: 0, own: 0, retried: false,
    settled: { outcome: 'skipped', ms: 0 }, scopeNote: '',
  };
  const scopeNote = (notApplied: ScopeNotApplied | null): string =>
    picked ? `, scope ${notApplied ? `not applied (${notApplied})` : picked.how} of ${scopes!.length} scopes` : '';
  const done = (result: PluginToolResult): PluginToolResult => {
    logCall(ctx, call, started);
    return result;
  };

  const index = ctx.semantic?.() ?? null;
  const readiness = latentReadiness(index?.status() ?? null);
  if (!index || readiness.use === 'text') {
    const cannot = cannotRun(readiness.use === 'text' ? readiness : { use: 'text', reason: null });
    call.outcome = cannot.outcome;
    call.scopeNote = scopeNote(cannot.reason);
    return done(answer(cannot.line));
  }

  // The agent's search scope: refused, or not applied and why; Latent is never asked without a scope the agent has.
  let searchScope: string | undefined;
  if (picked) {
    const checked = await resolveScope(ctx, RELATED_NOTES, scopes!, picked, true);
    if ('refused' in checked) return checked.refused;
    if (checked.notApplied !== null) {
      call.outcome = 'unavailable (scope not applied)';
      call.scopeNote = scopeNote(checked.notApplied);
      return done(answer(`Search scope \`${picked.name}\` not applied: ${notAppliedWhy(checked.notApplied)} Use vault_search_notes, which searches every note you may read.`));
    }
    searchScope = picked.name ?? undefined;
  }
  call.scopeNote = scopeNote(null);

  let sent: SemanticTarget;
  if (target.kind === 'note') sent = { path: target.path };
  else if (target.kind === 'text') sent = { text: target.text };
  else {
    const whole = await readTarget(ctx, target.path);
    if (whole === null) return readFailed(target.path);
    const section = whole.split('\n').slice(target.startLine - 1, target.endLine ?? undefined).join('\n');
    sent = { text: cutAtLineEnd(section, RELATED_TEXT_MAX_CHARS) };
  }

  const settled = await settleRecent(ctx, index);
  call.settled = settled;
  const { where, leftOut } = boundedFilter(scope, []);
  logLeftOut(ctx, RELATED_NOTES, leftOut);
  // The target note's own hits are dropped below, so ask for that many more.
  const ownSections = level === 'section' && target.kind !== 'text' ? ctx.port.headingsOf(target.path).length : 0;
  const options = {
    limit: Math.min(LATENT_MAX_LIMIT, limit + 1 + ownSections),
    level,
    ...(where ? { where } : {}),
    ...(searchScope !== undefined ? { scope: searchScope } : {}),
  };
  const ask = (to: SemanticTarget) => askWithRetry((relevance) => index.related(to, relevance ? { ...options, relevance } : options));

  let asked = await ask(sent);
  // Not indexed yet (a note written a moment ago): its text stands in for it.
  if (!asked.ok && asked.reason === 'not-found' && target.kind === 'note') {
    const whole = await readTarget(ctx, target.path);
    if (whole === null) return readFailed(target.path);
    const head = whole.slice(0, RELATED_TEXT_MAX_CHARS);
    asked = head.trim() === ''
      ? { ok: true, answer: { hits: [], partial: false, mode: 'semantic' }, retried: false, weaker: false }
      : await ask({ text: head });
  }
  if (!asked.ok) {
    // Excluded by the user: its text is not sent unasked.
    if (asked.reason === 'excluded' && target.kind === 'note') {
      call.outcome = 'unavailable (excluded)';
      return done(answer(EXCLUDED_LINE));
    }
    const failedCall = failure(ctx, index, asked.reason, asked.detail);
    call.outcome = failedCall.outcome;
    return done(failedCall.result);
  }

  const { answer: found, retried, weaker } = asked;
  // Checked against the scope as it is now, not as it was when the filter was built.
  const current = scopeOf(ctx);
  const inside = found.hits
    .map((hit) => ({ path: ctx.port.normalize(hit.locator.path), line: hitLine(hit, current) }))
    .filter((hit): hit is { path: string; line: string } => hit.line !== null);
  const others = inside.filter((hit) => target.kind === 'text' || hit.path !== target.path);
  const lines = others.slice(0, limit).map((hit) => hit.line);
  Object.assign(call, {
    retried, shown: lines.length, hits: found.hits.length, outside: found.hits.length - inside.length, own: inside.length - others.length,
  });
  const head = headLine(WORDING, lines.length, weaker, searchScope);
  return done(answer(resultLines(head, found.partial, settled.unsettled, lines).join('\n')));
}
