// The checks of a vault write before it is written (vault-tools; design.md of
// write-without-card, Decision 3, ADR 0037): the arguments, the note's place
// and scope, and `replaceOnce`, the pure part of an edit. There is no plan and
// no approval card: the handler writes against the note's current text. A call
// that can't be done is a refusal: its feedback starts "Not a user decision:
// …", so the model never takes it for the user's answer.
// Logs sizes and paths only, never note text.

import { agentSuffix, argsObject, checkScoped, checkWritableScoped, scopeOf, type VaultToolContext } from './context';
import { nameRefusal } from './note-name';
import { placeMovedNote, placeNewNote, resolveNoteArg, type MovedNotePlacement, type NewNotePlacement, type ResolvedLink } from './note-ref';
import { ASK_WHERE, ASK_WHERE_NAMED, agentReadRefusal, checkPath, listedFolders } from './scope';
import type { PluginToolResult } from '../ports/copilot-runtime';
import { isNotePath, noteLink } from '../notes/note-identity';
import { headingList, refusal, refused, scopeRefused, type ToolFailure } from './results';
import type { Appended } from './append';

export const CREATE_NOTE = 'vault_create_note';
export const EDIT_NOTE = 'vault_edit_note';
export const APPEND_NOTE = 'vault_append_note';
export const MOVE_NOTE = 'vault_move_note';
export type WriteToolName = typeof CREATE_NOTE | typeof EDIT_NOTE | typeof APPEND_NOTE | typeof MOVE_NOTE;

export const OLD_TEXT_MAX_CHARS = 50_000;
export const NEW_TEXT_MAX_CHARS = 200_000;
export const CONTENT_MAX_CHARS = 200_000;
export const NOTE_MAX_CHARS = 1_000_000;

/** What an append's handler writes: the note, the section's heading if the link names one, and the text. */
export interface AppendCheck {
  tool: typeof APPEND_NOTE;
  path: string;
  content: string;
  /** The link's heading (`A` or `A#B`); null: the end of the note. */
  heading: string | null;
  /** Set when the note was given as a link. */
  link?: ResolvedLink;
}

/** What an edit's handler writes: the note and the passage, checked but not yet read. */
export interface EditCheck {
  tool: typeof EDIT_NOTE;
  path: string;
  oldText: string;
  newText: string;
  /** Set when the note was given as a link: the link and the other notes its name fits (for the result's ambiguity clause). */
  link?: ResolvedLink;
}

/** What a create's handler writes: the final path, the text and what placed the note. */
export interface CreateCheck {
  tool: typeof CREATE_NOTE;
  path: string;
  content: string;
  /** What placed the new note (its path, its link's folder, or the folder for new notes), for the info line. */
  placement: NewNotePlacement;
  /** The display text of a bracketed link, which the note's name ignores (the result says so). */
  droppedDisplay?: string;
}

/** What a move's handler does: the note and its new place, checked but not yet moved. */
export interface MoveCheck {
  tool: typeof MOVE_NOTE;
  from: string;
  to: string;
  /** Set when the note was given as a link (for the result's ambiguity clause). */
  link?: ResolvedLink;
  /** What placed the new place, for the info line. */
  placement: MovedNotePlacement;
  /** The display text of a bracketed new link, which the note's name ignores. */
  droppedDisplay?: string;
}

export type CheckResult<T> =
  | { ok: true; check: T }
  /** `feedback`: for the model, built with `refusal()`; `reason`: the short reason ("old text not found"). */
  | { ok: false; feedback: string; reason: string };

const fmt = (n: number) => n.toLocaleString('en-US');

/** A failed check as the tool's result: "refused: <reason>", the block shows it as refused. */
export function failureOf(result: { ok: false; feedback: string; reason: string }): ToolFailure {
  return { ok: false, forModel: result.feedback, reason: result.reason.startsWith('refused: ') ? result.reason : `refused: ${result.reason}`, refused: true };
}

/** Occurrences of `needle` in `text`, overlaps included; stops counting at 2 beyond the first. */
function occurrences(text: string, needle: string): { count: number; first: number } {
  let count = 0;
  let first = -1;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
    if (count === 0) first = i;
    count++;
  }
  return { count, first };
}

/** The outcome of an edit applied to a text. */
export type Replaced =
  | { type: 'replaced'; after: string }
  | { type: 'not-found' }
  | { type: 'many'; count: number }
  | { type: 'too-large' };

/** Replaces the one occurrence of `oldText` in `text`; with the Windows line-ending fallback (the model writes `\n`, the note holds `\r\n`). Pure. */
export function replaceOnce(text: string, oldText: string, newText: string): Replaced {
  let old = oldText;
  let next = newText;
  let found = occurrences(text, old);
  if (found.count === 0 && text.includes('\r\n') && old.includes('\n') && !old.includes('\r')) {
    old = old.replace(/\n/g, '\r\n');
    next = next.replace(/\r?\n/g, '\r\n');
    found = occurrences(text, old);
  }
  if (found.count === 0) return { type: 'not-found' };
  if (found.count > 1) return { type: 'many', count: found.count };
  const after = text.slice(0, found.first) + next + text.slice(found.first + old.length);
  return after.length > NOTE_MAX_CHARS ? { type: 'too-large' } : { type: 'replaced', after };
}

/** A refusal the shared helpers built (`refuseWriteWhenOff`, `checkScoped`; already logged) as a check's failure. */
function fromToolFailure(result: PluginToolResult): { ok: false; feedback: string; reason: string } {
  return result.ok ? { ok: false, feedback: refusal('the call could not be checked'), reason: 'invalid arguments' } : { ok: false, feedback: result.forModel, reason: result.reason };
}

/**
 * A write the read scope refuses for its folder also says not to write elsewhere (design.md D4 of writable-folders).
 * Added here, not in `checkPath`: the read tools' refusals keep their text, and so do refusals of a bad path.
 */
function askBeforeElsewhere(result: ToolFailure): ToolFailure {
  if (result.reason !== 'refused: allowed' && result.reason !== 'refused: kinetic folder' && result.reason !== 'refused: agent read') return result;
  return { ...result, forModel: `${result.forModel} ${ASK_WHERE}.` };
}

/** A refusal with its warn line; `reason` is the log's and the row's short reason. */
export function refuseWrite(ctx: VaultToolContext, tool: WriteToolName, path: string, reason: string, text: string): ToolFailure {
  ctx.log.warn(`Write refused (${reason}): ${tool} ${path}`);
  return refused(reason, text);
}

function refuse(ctx: VaultToolContext, tool: WriteToolName, path: string, reason: string, text: string): { ok: false; feedback: string; reason: string } {
  const result = refuseWrite(ctx, tool, path, reason, text);
  return { ok: false, feedback: result.forModel, reason };
}

function invalid(ctx: VaultToolContext, tool: WriteToolName, rawPath: unknown, problem: string) {
  return refuse(ctx, tool, typeof rawPath === 'string' ? rawPath : '', 'invalid arguments', `the arguments are invalid: ${problem}`);
}

/** The refusals of an edit whose passage is not found once in the note as it is now (the text design.md gives). */
export function editRefusal(ctx: VaultToolContext, path: string, replaced: Exclude<Replaced, { type: 'replaced' }>): ToolFailure {
  const tool = EDIT_NOTE;
  switch (replaced.type) {
    case 'not-found':
      return refuseWrite(ctx, tool, path, 'old text not found',
        `old_text was not found in ${noteLink(path)} as it is now, so nothing was written. Read the note again and copy the passage exactly, including spaces and line breaks`);
    case 'many':
      return refuseWrite(ctx, tool, path, `old text found ${replaced.count} times`,
        `old_text occurs ${replaced.count} times in ${noteLink(path)} as it is now, so nothing was written. Read the note again and include more of the surrounding text so it occurs once`);
    case 'too-large':
      return refuseWrite(ctx, tool, path, 'too large', `the note would be larger than ${fmt(NOTE_MAX_CHARS)} characters`);
  }
}

/** The refusal of a note that is not there any more (it vanished after the check). */
export function noteMissing(ctx: VaultToolContext, path: string): ToolFailure {
  return refuseWrite(ctx, EDIT_NOTE, path, 'note missing', `no note exists at ${noteLink(path)}. Use vault_create_note for a new note, or vault_search_notes to find it`);
}

/** The refusal of an append to a note that is not there; `named` is its link as the model may read it. */
function appendNoteMissing(named: string): string {
  return `no note found for ${named}. An append never creates a note: use vault_create_note for a new note, or vault_search_notes to find it`;
}

/** The refusals of an append the note's current text does not take (design.md of vault-append-note, Q3); the log line never holds the heading. */
export function appendRefusal(ctx: VaultToolContext, path: string, link: ResolvedLink | undefined, outcome: Exclude<Appended, { type: 'appended' }> | { type: 'missing' }): ToolFailure {
  const tool = APPEND_NOTE;
  switch (outcome.type) {
    case 'heading not found':
      return refuseWrite(ctx, tool, path, 'heading not found',
        `\`${link?.written}\` is not a heading in ${noteLink(path)} as it is now, so nothing was written. ${headingList(outcome.headings)}`);
    case 'too-large':
      return refuseWrite(ctx, tool, path, 'too large', `the note would be larger than ${fmt(NOTE_MAX_CHARS)} characters`);
    case 'missing':
      return refuseWrite(ctx, tool, path, 'note missing', appendNoteMissing(noteLink(path)));
  }
}

/** The refusal of a create whose note exists (also one that appeared after the check). */
export function noteExists(ctx: VaultToolContext, path: string): ToolFailure {
  return refuseWrite(ctx, CREATE_NOTE, path, 'note exists', `${noteLink(path)} exists, so nothing was written. Use vault_edit_note to change it`);
}

/**
 * vault_edit_note: the arguments, the note's place and scope. The passage is
 * not looked for here: the handler does that on the note's current text, inside
 * the one read-and-write step (`VaultPort.transform`).
 */
export function checkEdit(ctx: VaultToolContext, rawArgs: unknown): CheckResult<EditCheck> {
  const tool = EDIT_NOTE;
  const args = argsObject(rawArgs);
  const { old_text: oldArg, new_text: newArg } = args;

  if (typeof oldArg !== 'string' || oldArg === '') return invalid(ctx, tool, args.path, 'old_text must be a non-empty text copied from the note');
  if (oldArg.length > OLD_TEXT_MAX_CHARS) {
    return invalid(ctx, tool, args.path, `old_text has ${fmt(oldArg.length)} characters; at most ${fmt(OLD_TEXT_MAX_CHARS)} are allowed`);
  }
  if (typeof newArg !== 'string') return invalid(ctx, tool, args.path, 'new_text must be a text (empty to delete the passage)');
  if (newArg.length > NEW_TEXT_MAX_CHARS) {
    return invalid(ctx, tool, args.path, `new_text has ${fmt(newArg.length)} characters; at most ${fmt(NEW_TEXT_MAX_CHARS)} are allowed`);
  }
  if (oldArg === newArg) {
    return refuse(ctx, tool, typeof args.path === 'string' ? args.path : '', 'nothing to change', 'old_text and new_text are the same, so there is nothing to change');
  }

  // A path or a link; a link's heading or block is ignored: the passage is found in the whole note.
  const scope = scopeOf(ctx);
  const checked = resolveNoteArg(ctx, scope, tool, args.path);
  if (!checked.ok) {
    if (checked.kind === 'not-found') {
      return refuse(ctx, tool, checked.logName, 'note missing',
        `no note found for ${checked.written}. Use vault_search_notes to find it, or vault_create_note for a new note`);
    }
    if (checked.kind === 'invalid') return invalid(ctx, tool, args.path, 'a link needs a note name, e.g. `[[Plan]]`');
    return fromToolFailure(askBeforeElsewhere(checked.result));
  }
  const path = checked.path;
  // The write scope decides after the read scope and before the note is looked at (ADR 0045).
  const writable = checkWritableScoped(ctx, scope, tool, path, checked.link ? { link: checked.link.written } : {});
  if (!writable.ok) return fromToolFailure(writable.result);

  const stat = ctx.port.stat(path);
  if (stat?.type === 'folder') return refuse(ctx, tool, path, 'is a folder', `\`${path}\` is a folder`);
  if (stat?.type !== 'note') {
    return refuse(ctx, tool, path, 'note missing',
      `no note exists at ${noteLink(path)}. Use vault_create_note for a new note, or vault_search_notes to find it`);
  }
  const check: EditCheck = { tool, path, oldText: oldArg, newText: newArg };
  if (checked.link) check.link = checked.link;
  return { ok: true, check };
}

/** An append's note argument as a log line may hold it: a link without its heading or display text. */
const withoutHeading = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/#[^\]]*/, '#…') : '');

/**
 * vault_append_note: the text, the note's place and scope, and the kind of link. The place to write at is not
 * looked for here: the handler does that on the note's current text, inside the one read-and-write step.
 */
export function checkAppend(ctx: VaultToolContext, rawArgs: unknown): CheckResult<AppendCheck> {
  const tool = APPEND_NOTE;
  const args = argsObject(rawArgs);
  const { content } = args;
  const logPath = withoutHeading(args.path);

  if (typeof content !== 'string') return invalid(ctx, tool, logPath, 'content must be the text to add');
  if (content === '') return refuse(ctx, tool, logPath, 'nothing to append', 'content is empty, so there is nothing to append');
  if (content.length > NEW_TEXT_MAX_CHARS) {
    return invalid(ctx, tool, logPath, `content has ${fmt(content.length)} characters; at most ${fmt(NEW_TEXT_MAX_CHARS)} are allowed`);
  }

  const scope = scopeOf(ctx);
  const checked = resolveNoteArg(ctx, scope, tool, args.path);
  if (!checked.ok) {
    if (checked.kind === 'not-found') return refuse(ctx, tool, checked.logName, 'note missing', appendNoteMissing(checked.written));
    if (checked.kind === 'invalid') return invalid(ctx, tool, logPath, 'a link needs a note name, e.g. `[[Plan]]`');
    return fromToolFailure(askBeforeElsewhere(checked.result));
  }
  const path = checked.path;
  // The write scope decides after the read scope and before the note is looked at (ADR 0045).
  const writable = checkWritableScoped(ctx, scope, tool, path, checked.link ? { link: checked.link.name } : {});
  if (!writable.ok) return fromToolFailure(writable.result);

  const stat = ctx.port.stat(path);
  if (stat?.type === 'folder') return refuse(ctx, tool, path, 'is a folder', `\`${path}\` is a folder`);
  if (stat?.type !== 'note') return refuse(ctx, tool, path, 'note missing', appendNoteMissing(noteLink(path)));

  const subpath = checked.link?.subpath;
  if (subpath?.type === 'block') {
    return refuse(ctx, tool, path, 'block link', 'block links (`#^id`) cannot be appended to; give a heading link or the note\'s link to add at its end');
  }
  const check: AppendCheck = { tool, path, content, heading: subpath?.text ?? null };
  if (checked.link) check.link = checked.link;
  return { ok: true, check };
}

/** The refusal of a created note's final path by the scope; for a link without a folder, "Allowed folders" adds where such notes go. */
function createScopeRefusal(ctx: VaultToolContext, scope: ReturnType<typeof scopeOf>, placed: { raw: string; placement: NewNotePlacement; logName?: string }): { ok: false; feedback: string; reason: string } | { path: string } {
  const tool = CREATE_NOTE;
  const checked = checkPath(placed.raw, 'note', scope);
  if (checked.ok) return { path: checked.path };
  // The link and the path it became, as for a refused edit link (design.md Decision 8: the line names the path).
  const line = `Path refused (${checked.rule}): ${tool} ${placed.logName ? `${placed.logName} → ${placed.raw}` : placed.raw}${agentSuffix(checked.rule, scope)}`;
  if (checked.rule === 'kinetic folder') ctx.log.debug(line);
  else ctx.log.warn(line);
  const folders = listedFolders(scope.allowed);
  if (checked.rule === 'allowed' && placed.placement === 'new-note location' && folders.length > 0 && placed.logName) {
    const slash = placed.raw.lastIndexOf('/');
    const where = slash === -1 ? 'the vault root' : `\`${placed.raw.slice(0, slash)}/\``;
    const name = placed.raw.slice(slash + 1).replace(/\.md$/i, '');
    const message = `${placed.logName} is outside the folders the user allows: ${folders.map((f) => `\`${f}\``).join(', ')}. `
      + `New notes without a folder go to ${where}; give a link with a folder inside them, e.g. [[${folders[0]}/${name}]]. ${ASK_WHERE_NAMED}`;
    return fromToolFailure(scopeRefused('allowed', message));
  }
  // The selected agent's read folders refuse a link without a folder: the same hint, with the agent's first write
  // folder (else its first read folder), so the agent can give a link where it may create (agent-scopes, D5).
  const agent = scope.agent;
  const agentFolder = agent?.write?.[0] ?? agent?.read?.[0];
  if (checked.rule === 'agent read' && agent && agentFolder !== undefined && placed.placement === 'new-note location' && placed.logName) {
    const slash = placed.raw.lastIndexOf('/');
    const where = slash === -1 ? 'the vault root' : `\`${placed.raw.slice(0, slash)}/\``;
    const name = placed.raw.slice(slash + 1).replace(/\.md$/i, '');
    const message = `${agentReadRefusal(placed.logName, agent)}. `
      + `New notes without a folder go to ${where}; give a link with a folder inside them, e.g. [[${agentFolder}/${name}]]. ${ASK_WHERE_NAMED}`;
    return fromToolFailure(scopeRefused('agent read', message));
  }
  return fromToolFailure(askBeforeElsewhere(scopeRefused(checked.rule, checked.message)));
}

/**
 * vault_create_note: a new note with `content`, where nothing exists in any case. `path` is a link or a
 * path; a link is placed as Obsidian places a link followed from no note (note-link-create, Decision 4).
 */
export function checkCreate(ctx: VaultToolContext, rawArgs: unknown): CheckResult<CreateCheck> {
  const tool = CREATE_NOTE;
  const args = argsObject(rawArgs);
  const { content } = args;

  if (typeof content !== 'string') return invalid(ctx, tool, args.path, 'content must be the note\'s text');
  if (content.length > CONTENT_MAX_CHARS) {
    return invalid(ctx, tool, args.path, `content has ${fmt(content.length)} characters; at most ${fmt(CONTENT_MAX_CHARS)} are allowed`);
  }

  const scope = scopeOf(ctx);
  const placed = placeNewNote(ctx.port, scope, args.path);
  if (!placed.ok) {
    if (placed.kind === 'folder failed') {
      ctx.log.error('Finding the folder for new notes failed', placed.error);
      return { ok: false, feedback: 'Finding the folder for new notes failed inside the plugin. Tell the user; do not retry.', reason: 'failed inside the plugin' };
    }
    // A link naming a note outside the read scope is a refusal for its folder too (design.md D4 of writable-folders).
    const folderRefused = placed.kind === 'names a note' && (placed.rule === 'allowed' || placed.rule === 'kinetic folder' || placed.rule === 'agent read');
    return refuse(ctx, tool, placed.logName, placed.reason, folderRefused ? `${placed.message}. ${ASK_WHERE}` : placed.message);
  }
  let path: string;
  if (placed.placement === 'path') {
    const checked = checkScoped(ctx, scope, tool, args.path, 'note');
    if (!checked.ok) return fromToolFailure(askBeforeElsewhere(checked.result));
    path = checked.path;
    const writable = checkWritableScoped(ctx, scope, tool, path);
    if (!writable.ok) return fromToolFailure(writable.result);
  } else {
    const raw = placed.raw as string;
    ctx.log.debug(`Placed new note: ${tool} ${placed.logName} → ${raw} (${placed.placement})`);
    const checked = createScopeRefusal(ctx, scope, { raw, placement: placed.placement, logName: placed.logName });
    if ('ok' in checked) return checked;
    path = checked.path;
    const writable = checkWritableScoped(ctx, scope, tool, path, { link: placed.logName, placement: placed.placement });
    if (!writable.ok) return fromToolFailure(writable.result);
  }

  if (ctx.port.stat(path)) {
    const result = noteExists(ctx, path);
    return { ok: false, feedback: result.forModel, reason: 'note exists' };
  }
  const other = ctx.port.findIgnoringCase(path);
  if (other !== null) {
    return refuse(ctx, tool, path, 'note exists with other case', `${noteLink(other)} exists with a different case. Use vault_edit_note to change it`);
  }
  // Each parent folder: absent (created with the note), a folder as written, or refused.
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folder = parts.slice(0, i).join('/');
    const stat = ctx.port.stat(folder);
    if (stat?.type === 'folder') continue;
    if (stat) return refuse(ctx, tool, path, 'parent is not a folder', `${isNotePath(folder) ? noteLink(folder) : `\`${folder}\``} is not a folder`);
    const otherFolder = ctx.port.findIgnoringCase(folder);
    if (otherFolder !== null) {
      return refuse(ctx, tool, path, 'folder exists with other case', `\`${otherFolder}/\` exists with a different case; create the note under that folder`);
    }
  }
  // Last, the names that would be made: the note's and each folder not there yet (note-name-check, Decision 2).
  const names = [...parts.slice(0, -1), parts[parts.length - 1].replace(/\.md$/i, '')];
  const badName = nameRefusal(names, (folder) => ctx.port.stat(folder) !== null);
  if (badName !== null) return refuse(ctx, tool, path, 'invalid name', badName);
  const check: CreateCheck = { tool, path, content, placement: placed.placement };
  if (placed.droppedDisplay !== undefined) check.droppedDisplay = placed.droppedDisplay;
  return { ok: true, check };
}

/** The refusal of a move whose note is not there any more (it vanished after the check, or never was). */
export function moveNoteMissing(ctx: VaultToolContext, from: string, named: string): ToolFailure {
  return refuseWrite(ctx, MOVE_NOTE, from, 'note missing', `no note found for ${named}. Use vault_search_notes to find it`);
}

/** The refusal of a move whose new place is taken (also one taken after the check); `existing` is the spelling found. */
export function moveNoteExists(ctx: VaultToolContext, from: string, to: string, existing: string): ToolFailure {
  const named = isNotePath(existing) ? noteLink(existing) : `\`${existing}\``;
  return refuseWrite(ctx, MOVE_NOTE, `${from} → ${to}`, 'note exists', `${named} exists, so nothing was moved. Give another name or folder`);
}

/**
 * vault_move_note: the setting is checked by the handler; here the arguments, then the note's place and scope, the
 * new place and its scope, what is at the new place, the folders on its way and the names it would make (design.md D12,
 * Order of checks). The port checks the two places again inside the queue.
 */
export function checkMove(ctx: VaultToolContext, rawArgs: unknown): CheckResult<MoveCheck> {
  const tool = MOVE_NOTE;
  const args = argsObject(rawArgs);
  const logFrom = typeof args.path === 'string' ? args.path : '';
  if (typeof args.path !== 'string') return invalid(ctx, tool, args.path, 'path must be the note: its link, e.g. `[[Inbox/Plan]]`, or its vault path');
  if (typeof args.new_path !== 'string') return invalid(ctx, tool, logFrom, 'new_path must be the note\'s new place, e.g. `[[Projects/Plan]]`');

  const scope = scopeOf(ctx);
  const checked = resolveNoteArg(ctx, scope, tool, args.path);
  if (!checked.ok) {
    if (checked.kind === 'not-found') return refuse(ctx, tool, checked.logName, 'note missing', `no note found for ${checked.written}. Use vault_search_notes to find it`);
    if (checked.kind === 'invalid') return invalid(ctx, tool, logFrom, 'a link needs a note name, e.g. `[[Plan]]`');
    return fromToolFailure(askBeforeElsewhere(checked.result));
  }
  const from = checked.path;
  const writableFrom = checkWritableScoped(ctx, scope, tool, from, checked.link ? { link: checked.link.written } : {});
  if (!writableFrom.ok) return fromToolFailure(writableFrom.result);
  const stat = ctx.port.stat(from);
  if (stat?.type === 'folder') return refuse(ctx, tool, from, 'is a folder', `\`${from}\` is a folder; this tool moves one note, never a folder`);
  if (stat?.type !== 'note') return refuse(ctx, tool, from, 'note missing', `no note found for ${noteLink(from)}. Use vault_search_notes to find it`);

  const placed = placeMovedNote(ctx.port, from, args.new_path);
  if (!placed.ok) {
    if (placed.kind === 'folder') {
      // The scope first: a folder the agent may not see or change is not said to be there.
      const inside = checkScoped(ctx, scope, tool, placed.raw, 'note');
      if (!inside.ok) return fromToolFailure(askBeforeElsewhere(inside.result));
      const writableInside = checkWritableScoped(ctx, scope, tool, inside.path);
      if (!writableInside.ok) return fromToolFailure(writableInside.result);
    }
    return refuse(ctx, tool, `${from} → ${placed.logName}`, placed.reason, placed.message);
  }
  ctx.log.debug(`Placed moved note: ${tool} ${from} → ${placed.raw} (${placed.placement})`);
  const scopedTo = checkScoped(ctx, scope, tool, placed.raw, 'note');
  if (!scopedTo.ok) return fromToolFailure(askBeforeElsewhere(scopedTo.result));
  const to = scopedTo.path;
  const writableTo = checkWritableScoped(ctx, scope, tool, to, placed.logName ? { link: placed.logName } : {});
  if (!writableTo.ok) return fromToolFailure(writableTo.result);

  const label = `${from} → ${to}`;
  if (to === from) return refuse(ctx, tool, label, 'nothing to change', `${noteLink(to)} is already there, so there is nothing to change`);
  // Anything at the new place in any case is a conflict; the note itself, found in another case, is a change of case (D8).
  const existing = ctx.port.stat(to) ? to : ctx.port.findIgnoringCase(to);
  if (existing !== null && existing !== from) {
    const result = moveNoteExists(ctx, from, to, existing);
    return { ok: false, feedback: result.forModel, reason: 'note exists' };
  }
  const parts = to.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folder = parts.slice(0, i).join('/');
    const folderStat = ctx.port.stat(folder);
    if (folderStat?.type === 'folder') continue;
    if (folderStat) return refuse(ctx, tool, label, 'parent is not a folder', `${isNotePath(folder) ? noteLink(folder) : `\`${folder}\``} is not a folder`);
    const otherFolder = ctx.port.findIgnoringCase(folder);
    if (otherFolder !== null) {
      return refuse(ctx, tool, label, 'folder exists with other case', `\`${otherFolder}/\` exists with a different case; use that folder`);
    }
  }
  // Last, the names the move would make: the note's, unless it keeps it, and each folder not there yet.
  const keptName = from.slice(from.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  const names = [...parts.slice(0, -1), parts[parts.length - 1].replace(/\.md$/i, '')];
  const badName = nameRefusal(names, (folder) => ctx.port.stat(folder) !== null, keptName);
  if (badName !== null) return refuse(ctx, tool, label, 'invalid name', badName);
  const check: MoveCheck = { tool, from, to, placement: placed.placement };
  if (checked.link) check.link = checked.link;
  if (placed.droppedDisplay !== undefined) check.droppedDisplay = placed.droppedDisplay;
  return { ok: true, check };
}
