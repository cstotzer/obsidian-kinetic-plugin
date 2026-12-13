// The `scope` argument of a tool set whose agent has search scopes
// (agent-search-scopes; semantic-related-tools, design.md D3 and D5): the
// parameter, the refusals and whether Latent can run the picked scope. Shared by
// vault_search_notes and vault_related_notes; `tool` names the caller in log
// lines. The rules themselves are in search-scopes.ts.

import type { VaultToolContext } from './context';
import { invalidArguments, refused, type ToolFailure } from './results';
import { checkScope, type PickedScope, type ScopeNotApplied } from './search-scopes';
import { textReasonWhy, type IndexingProgress } from './semantic-search';

/** The sentence the description gains for an agent with search scopes. */
export const SCOPED_DESCRIPTION = 'This agent searches inside its search scopes; a scope only narrows the notes you may read.';

const named = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(', ');

/** The `scope` parameter; no `required`: a schema rejection would not list the scopes, the refusal does. */
export function scopeParameter(list: readonly string[]) {
  const choice = list.length === 1 ? `Default: ${named(list)}.` : `Required: one of ${named(list)}.`;
  return { type: 'string', enum: [...list], description: `The search scope to search in. ${choice}` };
}

/** A refused scope: the refusal names only the agent's scopes; the log line names none. */
function scopeRefusal(ctx: VaultToolContext, tool: string, kind: string, count: number, result: ToolFailure): ToolFailure {
  ctx.log.debug(`${tool}: scope refused (${kind}), ${count} scopes`);
  return result;
}

export function refusePicked(ctx: VaultToolContext, tool: string, list: readonly string[], refusal: 'missing' | 'not listed' | 'invalid', arg: unknown): ToolFailure {
  const result = refusal === 'invalid'
    ? invalidArguments('scope must be a text.')
    : refusal === 'missing'
      ? refused('scope missing', `this agent has several search scopes and the call named none; call again with \`scope\` set to one of: ${named(list)}`)
      : refused('scope not listed', `\`${String(arg).trim()}\` is not one of this agent's search scopes; use one of: ${named(list)}`);
  return scopeRefusal(ctx, tool, refusal, list.length, result);
}

function refuseUnusable(ctx: VaultToolContext, tool: string, list: readonly string[], name: string, checked: { refusal: 'unknown' | 'unusable'; usable: string[] }): ToolFailure {
  const message = checked.usable.length > 0
    ? `Latent has no usable search scope \`${name}\`; tell the user to check it in Latent's settings. This agent's usable scopes: ${named(checked.usable)}`
    : `Latent has no usable search scope \`${name}\`, and this agent has no other; tell the user to check its search scopes in Latent's settings`;
  return scopeRefusal(ctx, tool, checked.refusal, list.length, refused('scope unusable', message));
}

/**
 * Whether Latent can run the picked scope (design.md D3, steps 2 to 4): the reason it is not applied, a refusal
 * when Latent lacks or cannot use it, or neither. Asks Latent for its scopes on every call with a query or a target.
 */
export async function resolveScope(
  ctx: VaultToolContext,
  tool: string,
  list: readonly string[],
  picked: Extract<PickedScope, { ok: true }>,
  hasQuery: boolean,
): Promise<{ notApplied: ScopeNotApplied | null } | { refused: ToolFailure }> {
  if (!hasQuery || picked.name === null) return { notApplied: 'no query' };
  const index = ctx.semantic?.() ?? null;
  const status = index?.status() ?? null;
  if (!index || !status?.available) return { notApplied: status?.available === false && status.reason === 'failed' ? 'unreachable' : 'not installed' };
  const listed = await index.scopes();
  if (!listed.ok) return { notApplied: listed.reason === 'unsupported' ? 'no scopes' : 'scopes failed' };
  const checked = checkScope(picked.name, list, listed.value);
  return checked.ok ? { notApplied: null } : { refused: refuseUnusable(ctx, tool, list, picked.name, checked) };
}

/** Why a scope was not applied, as a sentence. */
export function notAppliedWhy(reason: ScopeNotApplied, progress?: IndexingProgress): string {
  switch (reason) {
    case 'not installed': return 'Latent is not installed or not turned on.';
    case 'unreachable': return textReasonWhy('latent unreachable');
    case 'no scopes': return 'this version of Latent has no search scopes.';
    case 'scopes failed': return 'Latent could not list its search scopes.';
    case 'no query': return 'a search in a scope needs a query.';
    default: return textReasonWhy(reason, progress);
  }
}
