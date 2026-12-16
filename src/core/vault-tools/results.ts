// The failure texts of the vault tools (design.md of vault-read-tools,
// Decision 6). A refusal by the plugin starts with "Not a user decision", so
// the model never takes it for the user's answer; a plain failure states the
// problem directly. `forModel` is what the model gets, `reason` the short
// text the transcript's block shows. Every refusal is built by `refused()`:
// `refused: true` and a reason "refused: <reason>" (tool-block-outcomes,
// Decision 7), so its block shows as refused, not failed.

import { noteLink } from '../notes/note-identity';
import type { PluginToolResult } from '../ports/copilot-runtime';
import { REFUSAL_PREFIX } from '../permissions/feedback';
import type { ScopeRule } from './scope';

/** At most this many headings are listed when a heading is missing. */
export const HEADINGS_MAX = 50;

export type ToolFailure = Extract<PluginToolResult, { ok: false }>;

/** The one wording of a refusal; `reason` is a clause without a capital or a full stop. */
export function refusal(reason: string): string {
  return `${REFUSAL_PREFIX}${reason}.`;
}

/** A refusal by the plugin: `reason` is short ("config", "note changed"), `message` the clause for the model. */
export function refused(reason: string, message: string): ToolFailure {
  return { ok: false, forModel: refusal(message), reason: `refused: ${reason}`, refused: true };
}

export function scopeRefused(rule: ScopeRule, message: string): ToolFailure {
  return refused(rule, message);
}

/** A write while "Agents can change notes" is off (vault-write-toggle, Decision 3); reads are never refused for the setting. */
export const NOTE_CHANGES_OFF: ToolFailure = refused('note changes off', 'changing notes is turned off in the plugin settings');

export function noteNotFound(path: string): ToolFailure {
  return { ok: false, forModel: `Note not found: ${noteLink(path)}. Use vault_list_folder or vault_search_notes to find it.`, reason: 'not found' };
}

/** A link that resolves to nothing (note-link-tools, Decision 4); `written` is `[[X]]`. */
export function linkNotFound(written: string): ToolFailure {
  return { ok: false, forModel: `No note found for ${written}. Use vault_search_notes or vault_list_folder to find it.`, reason: 'not found' };
}

/**
 * A link whose note lies outside "Allowed folders": names the link and the folders, never the note's path;
 * `inScope` are notes of the same name inside them (at most a few, `more` left out).
 */
export function linkOutsideScope(written: string, folders: readonly string[], inScope: readonly string[], more: number): ToolFailure {
  let message = `${written} names a note outside the folders the user allows: ${folders.map((f) => `\`${f}\``).join(', ')}`;
  if (inScope.length > 0) {
    message += `. Notes of that name inside them: ${inScope.map((path) => noteLink(path)).join(', ')}${more > 0 ? ` and ${more} more` : ''}. Call again with one of these links`;
  }
  return refused('allowed', message);
}

/** A link whose note another scope rule refuses (config folder, trash, location). */
export function linkOtherRule(rule: ScopeRule, written: string): ToolFailure {
  return refused(rule, `${written} names a file the vault tools may not reach`);
}

/** The heading of a link is not in the note; lists its headings, at most 50 (note-link-tools, Decision 5). */
export function headingNotFound(path: string, written: string, headings: readonly { text: string; level: number }[]): ToolFailure {
  const list = headings.length === 0 ? `${headingList(headings)}.` : headingList(headings);
  return { ok: false, forModel: `Heading not found in ${noteLink(path)}: ${written}. ${list}`, reason: 'heading not found' };
}

/** A note's headings for a message, without a closing full stop: at most 50, "and N more" (read and append). */
export function headingList(headings: readonly { text: string; level: number }[]): string {
  if (headings.length === 0) return 'It has no headings';
  const shown = headings.slice(0, HEADINGS_MAX).map((h) => `${'#'.repeat(h.level)} ${h.text}`);
  const more = headings.length - shown.length;
  return `Its headings: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** A block link (`#^id`) is not read (note-link-tools, Decision 5); `name` is `[[Plan]]`. */
export function linkIsBlock(name: string): ToolFailure {
  return { ok: false, forModel: `Block links (\`#^id\`) are not supported; read ${name} without the block.`, reason: 'block link' };
}

export function folderNotFound(path: string): ToolFailure {
  return { ok: false, forModel: `Folder not found: ${path}. Use vault_list_folder on its parent to see what is there.`, reason: 'not found' };
}

export function isAFolder(path: string): ToolFailure {
  return { ok: false, forModel: `\`${path}\` is a folder; use vault_list_folder.`, reason: 'is a folder' };
}

export function isANote(path: string): ToolFailure {
  return { ok: false, forModel: `${noteLink(path)} is a note; use vault_read_note.`, reason: 'is a note' };
}

/** `problem`: what is wrong with the arguments, as a sentence. */
export function invalidArguments(problem: string): ToolFailure {
  return { ok: false, forModel: `Invalid arguments: ${problem}`, reason: 'invalid arguments' };
}

/** A vault read that threw inside the plugin. */
export function readFailed(path: string): ToolFailure {
  return { ok: false, forModel: `Reading ${noteLink(path)} failed inside the plugin. Tell the user; do not retry.`, reason: 'failed inside the plugin' };
}

// ── Writes (write-without-card design.md, Decision 3) ──

/** A vault write that threw inside the plugin. */
export function writeFailed(path: string): ToolFailure {
  return {
    ok: false,
    forModel: `Writing ${noteLink(path)} failed inside the plugin; nothing may have been written. Tell the user; do not retry.`,
    reason: 'write failed',
  };
}

/** A move that threw inside the plugin before the note moved. */
export function moveFailed(from: string): ToolFailure {
  return {
    ok: false,
    forModel: `Moving ${noteLink(from)} failed inside the plugin; it may not have been moved. Tell the user; do not retry.`,
    reason: 'write failed',
  };
}

// ── Remote content (agent-note-remote-images, design.md D9) ──

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * What a write changed so that the note loads nothing from the web, said to the agent and, shortened, to the user.
 * Never an address, host, alternative text or any part of the text.
 */
export function remoteChangedParts(counts: { images: number; embeds: number; html: number; formulas: number; blocks: number }): string[] {
  const parts: string[] = [];
  if (counts.images > 0) parts.push(`${plural(counts.images, 'image was', 'images were')} written as ${counts.images === 1 ? 'a link' : 'links'}`);
  if (counts.embeds > 0) parts.push(`${plural(counts.embeds, 'embed of a base was', 'embeds of bases were')} written as ${counts.embeds === 1 ? 'a link' : 'links'}`);
  if (counts.html > 0) parts.push(`${plural(counts.html, 'HTML element was', 'HTML elements were')} written as ${counts.html === 1 ? 'a link or text' : 'links or text'}`);
  if (counts.formulas > 0) parts.push(`${plural(counts.formulas, 'formula was', 'formulas were')} written as code`);
  if (counts.blocks > 0) parts.push(`${plural(counts.blocks, 'block was', 'blocks were')} written as code`);
  return parts.map((part, i) => (i === 0 ? part : part.replace(/ (?:was|were) written as /, ' as ')));
}

export function remoteChangedSentence(counts: { images: number; embeds: number; html: number; formulas: number; blocks: number }): string {
  const parts = remoteChangedParts(counts);
  const list = parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Changed so that the note loads nothing from the web: ${list}. The note's text differs there from what you sent; read the note before you edit those places.`;
}

/** The first sentence of the result sentence: what the user's notice says about an editor action (D11). */
export function remoteChangedFirstSentence(counts: { images: number; embeds: number; html: number; formulas: number; blocks: number }): string {
  const parts = remoteChangedParts(counts);
  const list = parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Changed so that the note loads nothing from the web: ${list}.`;
}
