// Where a note argument becomes a path (note-link-tools; design.md Decisions
// 3, 4, 8 and 9, ADR 0031). `parseNoteArg` tells a path from a link and splits
// a link; `resolveNoteArg` asks the port for Obsidian's pick, then runs the
// scope check on the note it resolved to. Pure: only the port and the scope.

import { noteLink } from '../notes/note-identity';
import type { VaultPort } from '../ports/vault';
import { agentSuffix, checkScoped, failed, type VaultToolContext } from './context';
import { nameRefusal, suggestLink } from './note-name';
import { invalidArguments, linkNotFound, linkOtherRule, linkOutsideScope, scopeRefused, type ToolFailure } from './results';
import { agentReadRefusal, checkPath, listedFolders, type ScopeContext, type ScopeRule } from './scope';

/** At most this many other notes are named in a result or a refusal. */
export const OTHERS_MAX = 5;

export type NoteSubpath = { type: 'heading'; text: string } | { type: 'block' };

export type ParsedNoteArg =
  | { kind: 'path'; raw: string }
  /** `written`: the link as the agent should see it (`[[Plan#Goals]]`), display text dropped; `linkpath` is trimmed. */
  | { kind: 'link'; linkpath: string; subpath: NoteSubpath | null; written: string }
  /** A link without a note name (`[[#Goals]]`, `[[]]`). */
  | { kind: 'invalid' };

const WRAPPED = /^!?\[\[([\s\S]*)\]\]$/;

/** Splits link text at the first `|`: the target (a `\` before the bar, from a table, is dropped) and the display text. */
function splitDisplay(text: string): { target: string; display: string } {
  const bar = text.indexOf('|');
  if (bar === -1) return { target: text, display: '' };
  const target = text.slice(0, bar);
  return { target: target.endsWith('\\') ? target.slice(0, -1) : target, display: text.slice(bar + 1).trim() };
}

/** Splits link text: the first `|` ends the target, the first `#` splits path and subpath. */
function parseLink(text: string): ParsedNoteArg {
  const { target } = splitDisplay(text);
  const hash = target.indexOf('#');
  const linkpath = (hash === -1 ? target : target.slice(0, hash)).trim();
  if (linkpath === '') return { kind: 'invalid' };
  const rest = hash === -1 ? '' : target.slice(hash + 1).trim();
  const subpath: NoteSubpath | null = rest === '' ? null : rest.startsWith('^') ? { type: 'block' } : { type: 'heading', text: rest };
  const written = `[[${linkpath}${rest === '' ? '' : `#${rest}`}]]`;
  return { kind: 'link', linkpath, subpath, written };
}

/**
 * A path when the argument is not wrapped in `[[…]]` and ends in `.md`, or
 * `isPath(text)` says so (it names an existing entry, or a location rule
 * refuses it); otherwise link text. A wrapped argument is always a link.
 */
export function parseNoteArg(raw: unknown, isPath: (text: string) => boolean): ParsedNoteArg {
  if (typeof raw !== 'string') return { kind: 'path', raw: raw as string };
  const text = raw.trim();
  const wrapped = WRAPPED.exec(text);
  if (wrapped) return parseLink(wrapped[1]);
  if (/\.md$/i.test(text) || isPath(text)) return { kind: 'path', raw };
  return parseLink(text);
}

const LOCATION_RULES: readonly ScopeRule[] = ['absolute', 'parent', 'config', 'trash'];

/** The path test of `parseNoteArg`: an existing vault entry, or a location the scope refuses (so today's refusals stay word for word). */
function pathTest(port: VaultPort, scope: ScopeContext): (text: string) => boolean {
  return (text) => {
    if (port.stat(port.normalize(text)) !== null) return true;
    const checked = checkPath(text, 'note', scope);
    return !checked.ok && LOCATION_RULES.includes(checked.rule);
  };
}

/** What a resolved link adds to a result. */
export interface ResolvedLink {
  /** The link as written, with its heading (`[[Plan#Goals]]`). */
  written: string;
  /** The link without its subpath (`[[Plan]]`), for the ambiguity clause. */
  name: string;
  subpath: NoteSubpath | null;
  /** Other notes the name fits, inside the scope, at most OTHERS_MAX. */
  others: string[];
  /** How many notes inside the scope the name fits, the resolved one included. */
  fits: number;
}

export type ResolvedNote =
  | { ok: true; path: string; link?: ResolvedLink }
  | { ok: false; result: ToolFailure; kind: 'invalid' | 'refused' }
  /** `written`: the link as the agent wrote it; `logName`: its note part only, for a log line. */
  | { ok: false; result: ToolFailure; kind: 'not-found'; written: string; logName: string };

/** The part of a link a log line may hold: the note, never the heading or the display text. */
const logName = (linkpath: string, subpath: NoteSubpath | null) => `[[${linkpath}${subpath ? '#…' : ''}]]`;

interface Resolution {
  parsed: ParsedNoteArg & { kind: 'link' };
  resolved: { path: string; matches: string[] } | null;
}

function resolveLinkArg(port: VaultPort, parsed: ParsedNoteArg & { kind: 'link' }): Resolution {
  return { parsed, resolved: port.resolveLink(parsed.linkpath) };
}

function inScope(path: string, scope: ScopeContext): boolean {
  return checkPath(path, 'note', scope).ok;
}

/** The scope check of a resolved link: the note's path, or why it is refused and which in-scope notes share the name. */
function checkResolved(scope: ScopeContext, resolution: Resolution & { resolved: NonNullable<Resolution['resolved']> }):
  | { ok: true; path: string; link: ResolvedLink }
  | { ok: false; rule: ScopeRule; result: ToolFailure } {
  const { parsed, resolved } = resolution;
  const checked = checkPath(resolved.path, 'note', scope);
  const sameName = resolved.matches.filter((m) => m !== resolved.path && inScope(m, scope));
  if (checked.ok) {
    return {
      ok: true,
      path: checked.path,
      link: { written: parsed.written, name: `[[${parsed.linkpath}]]`, subpath: parsed.subpath, others: sameName.slice(0, OTHERS_MAX), fits: sameName.length + 1 },
    };
  }
  // The refusal never names the resolved path; only notes inside the scope are named.
  if (checked.rule === 'allowed') {
    const folders = listedFolders(scope.allowed);
    const result = folders.length === 0
      ? scopeRefused('allowed', checked.message)
      : linkOutsideScope(parsed.written, folders, sameName.slice(0, OTHERS_MAX), Math.max(0, sameName.length - OTHERS_MAX));
    return { ok: false, rule: 'allowed', result };
  }
  // The agent's folders refuse the link as written; the resolved path stays unnamed.
  if (checked.rule === 'agent read') return { ok: false, rule: 'agent read', result: scopeRefused('agent read', agentReadRefusal(parsed.written, scope.agent!)) };
  if (checked.rule === 'markdown') return { ok: false, rule: 'markdown', result: scopeRefused('markdown', checked.message) };
  // The Kinetic folder's refusal names the folder and how the user opens it, never the note (ADR 0042).
  if (checked.rule === 'kinetic folder') return { ok: false, rule: 'kinetic folder', result: scopeRefused('kinetic folder', checked.message) };
  return { ok: false, rule: checked.rule, result: linkOtherRule(checked.rule, parsed.written) };
}

/**
 * A note argument as a vault path: a path goes through `checkScoped`; a link
 * through Obsidian's resolution and then the scope check on the resolved
 * note. Logs per design.md Decision 8.
 */
export function resolveNoteArg(ctx: VaultToolContext, scope: ScopeContext, tool: string, raw: unknown): ResolvedNote {
  const parsed = parseNoteArg(raw, pathTest(ctx.port, scope));
  if (parsed.kind === 'path') {
    const checked = checkScoped(ctx, scope, tool, parsed.raw, 'note');
    return checked.ok ? { ok: true, path: checked.path } : { ok: false, result: checked.result, kind: 'refused' };
  }
  if (parsed.kind === 'invalid') {
    return { ok: false, result: failed(ctx, tool, invalidArguments('a link needs a note name, e.g. `[[Plan]]`.')), kind: 'invalid' };
  }
  const resolution = resolveLinkArg(ctx.port, parsed);
  const name = logName(parsed.linkpath, parsed.subpath);
  if (!resolution.resolved) {
    ctx.log.debug(`Link not resolved: ${tool} ${name}`);
    return { ok: false, result: failed(ctx, tool, linkNotFound(parsed.written)), kind: 'not-found', written: parsed.written, logName: name };
  }
  const checked = checkResolved(scope, resolution as Resolution & { resolved: NonNullable<Resolution['resolved']> });
  if (!checked.ok) {
    const line = `Path refused (${checked.rule}): ${tool} ${name} → ${resolution.resolved.path}${agentSuffix(checked.rule, scope)}`;
    if (checked.rule === 'kinetic folder') ctx.log.debug(line);
    else ctx.log.warn(line);
    return { ok: false, result: checked.result, kind: 'refused' };
  }
  ctx.log.debug(`Link resolved: ${tool} ${name} → ${checked.path}${checked.link.fits > 1 ? ` (${checked.link.fits} notes fit)` : ''}`);
  return { ok: true, path: checked.path, link: checked.link };
}

// ── A new note's argument (note-link-create, design.md Decisions 3 and 4, ADR 0035) ──

/** What placed a new note: the path as written, the folder of a link, or the folder for new notes. */
export type NewNotePlacement = 'path' | 'link folder' | 'new-note location';

export type NewNoteArg =
  /** `raw`: the path to check against the scope (`.md` added for a link); `logName`: the link's note part, for a log line. */
  | { ok: true; raw: unknown; placement: NewNotePlacement; logName?: string; droppedDisplay?: string }
  /**
   * `message`: the clause for the model; `reason`: the log's short reason; `logName`: what the warn line names;
   * `rule`: for a link that names a note the scope refuses, the rule that refuses it.
   */
  | { ok: false; kind: 'invalid' | 'heading' | 'names a note' | 'name'; reason: string; message: string; logName: string; rule?: ScopeRule }
  /** `newNoteFolder()` threw: a failure of the plugin, not a refusal. */
  | { ok: false; kind: 'folder failed'; error: unknown };

/** The segments of a link's note part, with no leading `/`. */
const linkSegments = (linkpath: string): string[] => linkpath.replace(/^\/+/, '').split('/');

/** The heading refusal's addition: `#` is not a name character, and the link without it (`#` of the name, not a heading). */
function hashAdvice(port: VaultPort, linkpath: string, heading: string): string {
  const segments = linkSegments(linkpath);
  segments[segments.length - 1] += `#${heading}`;
  const link = suggestLink(segments, (folder) => port.stat(folder)?.type === 'folder');
  return `. \`#\` cannot be part of a note name${link === null ? '' : `; if it was meant as part of the name, give ${link}`}`;
}

/**
 * Where a create argument puts the note: its path before the scope check, or why it cannot be placed. A
 * wrapped `[[…]]` is a link; other text no location rule refuses and not ending in `.md` is the note's
 * link path taken whole (a `|` or `#` stays in the name, which the name check refuses). The link is
 * resolved as Obsidian would; one that already names a file is refused. A link with a `/` is created at
 * that path from the root, one without in the folder for new notes. No log line, no scope check of the final path.
 */
export function placeNewNote(port: VaultPort, scope: ScopeContext, raw: unknown): NewNoteArg {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: true, raw, placement: 'path' };
  const text = raw.trim();
  const wrapped = WRAPPED.exec(text);
  let parsed: ParsedNoteArg;
  if (wrapped) parsed = parseLink(wrapped[1]);
  else {
    const checked = checkPath(text, 'note', scope);
    if (/\.md$/i.test(text) || (!checked.ok && LOCATION_RULES.includes(checked.rule))) return { ok: true, raw, placement: 'path' };
    parsed = { kind: 'link', linkpath: text, subpath: null, written: `[[${text}]]` };
  }
  if (parsed.kind === 'path') return { ok: true, raw, placement: 'path' };
  if (parsed.kind === 'invalid') {
    return { ok: false, kind: 'invalid', reason: 'invalid arguments', message: 'the arguments are invalid: a link needs a note name, e.g. `[[Plan]]`', logName: text };
  }
  const name = logName(parsed.linkpath, parsed.subpath);
  if (parsed.subpath) {
    const advice = parsed.subpath.type === 'heading' ? hashAdvice(port, parsed.linkpath, parsed.subpath.text) : '';
    return {
      ok: false, kind: 'heading', reason: 'link with heading', logName: name,
      message: `a new note's link takes no heading or block; give [[${parsed.linkpath}]] and write the heading into the content${advice}`,
    };
  }
  const badName = (segments: readonly string[]): NewNoteArg => ({
    ok: false, kind: 'name', reason: 'invalid name', logName: name,
    // A folder of the link is taken as there only without a `\`, so the refusal always has a name to give.
    message: nameRefusal(segments, (folder) => !folder.includes('\\') && port.stat(folder)?.type === 'folder') as string,
  });
  const link = wrapped ? splitDisplay(wrapped[1]) : { target: '', display: '' };
  // In a link, wrapped or bare, `\` is not a folder separator, and placing it would turn it into one.
  if ((wrapped ? link.target : parsed.linkpath).includes('\\')) return badName(linkSegments(parsed.linkpath));
  const written = `[[${parsed.linkpath}]]`;
  const resolved = port.resolveLink(parsed.linkpath.replace(/^\/+/, ''));
  if (resolved) {
    const checked = checkPath(resolved.path, 'note', scope);
    const shown = `${written} → ${resolved.path}`;
    let message: string;
    if (checked.ok) message = `${written} already names ${noteLink(checked.path)}. Use vault_edit_note to change it, or give a link with another folder for a new note`;
    else if (checked.rule === 'allowed') {
      const folders = listedFolders(scope.allowed);
      message = folders.length === 0 ? checked.message : `${written} already names a note outside the folders the user allows: ${folders.map((f) => `\`${f}\``).join(', ')}`;
    } else if (checked.rule === 'agent read') message = agentReadRefusal(written, scope.agent!);
    else if (checked.rule === 'markdown' || checked.rule === 'kinetic folder') message = checked.message;
    else message = `${written} names a file the vault tools may not reach`;
    return { ok: false, kind: 'names a note', reason: 'link names a note', message, logName: shown, ...(checked.ok ? {} : { rule: checked.rule }) };
  }
  // `[[C#]]`: the `#` is not dropped silently. After resolving, so `[[C]]` naming a note is said first.
  if (link.target.includes('#')) {
    const segments = linkSegments(parsed.linkpath);
    segments[segments.length - 1] += '#';
    return badName(segments);
  }
  const { linkpath } = parsed;
  let candidate: string;
  let placement: NewNotePlacement;
  if (linkpath.includes('/')) {
    candidate = linkpath.replace(/^\/+/, '');
    placement = 'link folder';
  } else {
    let folder: string;
    try {
      folder = port.newNoteFolder();
    } catch (error) {
      return { ok: false, kind: 'folder failed', error };
    }
    candidate = folder === '' ? linkpath : `${folder}/${linkpath}`;
    placement = 'new-note location';
  }
  const placed: NewNoteArg = { ok: true, raw: /\.md$/i.test(candidate) ? candidate : `${candidate}.md`, placement, logName: name };
  if (link.display !== '') placed.droppedDisplay = link.display;
  return placed;
}

/** The clause for a result when a link fits more than one note inside the scope; empty otherwise. */
export function ambiguityClause(link: ResolvedLink | undefined): string {
  if (!link || link.fits < 2) return '';
  const more = link.fits - 1 - link.others.length;
  const others = `${link.others.map((other) => noteLink(other)).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  return `${link.name} fits ${link.fits} notes; this is the one Obsidian opens; others: ${others}`;
}


// ── A moved note's new place (vault-move-note, design.md D8, D9, D12) ──

/** What placed a moved note: its path as given, the folders of a link, or the folder the note is in. */
export type MovedNotePlacement = 'path' | 'link folder' | 'note folder';

export type MovedNoteArg =
  /** `raw`: the path to check against the scope; `logName`: the link's note part, for a log line. */
  | { ok: true; raw: string; placement: MovedNotePlacement; logName?: string; droppedDisplay?: string }
  /** `message`: the clause for the model; `reason`: the log's and the row's short reason; `logName`: what the warn line names. */
  | { ok: false; kind: 'invalid' | 'heading' | 'name'; reason: string; message: string; logName: string }
  /** `raw`: the note's path inside that folder, to check against the scope before the refusal says the folder is there. */
  | { ok: false; kind: 'folder'; reason: string; message: string; logName: string; raw: string };

/**
 * Where `new_path` puts the note now at `from`: a wrapped link with a folder is taken from the vault root, one
 * without keeps the note's folder; a path ending in `.md` is taken as it is; other text is a link, unless it names
 * an existing folder or ends in `/`, which is refused with the link that would move the note there. Unlike a create,
 * a link that fits another note elsewhere is fine: the agent names a place, not a note (D9). No log line, no scope check.
 */
export function placeMovedNote(port: VaultPort, from: string, raw: unknown): MovedNoteArg {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, kind: 'invalid', reason: 'invalid arguments', message: 'the arguments are invalid: new_path must be the note\'s new place, e.g. `[[Projects/Plan]]`', logName: typeof raw === 'string' ? raw : '' };
  }
  const text = raw.trim();
  const noteName = from.slice(from.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  const wrapped = WRAPPED.exec(text);
  if (!wrapped) {
    if (/\.md$/i.test(text)) return { ok: true, raw: text, placement: 'path' };
    const folder = text.replace(/\/+$/, '');
    if (text.endsWith('/') || port.stat(port.normalize(text))?.type === 'folder') {
      return {
        ok: false, kind: 'folder', reason: 'is a folder', logName: text, raw: `${folder === '' ? '' : `${folder}/`}${noteName}.md`,
        message: `\`${folder}\` is a folder; to move the note there, give [[${folder}/${noteName}]]`,
      };
    }
  }
  const parsed: ParsedNoteArg = wrapped ? parseLink(wrapped[1]) : { kind: 'link', linkpath: text, subpath: null, written: `[[${text}]]` };
  if (parsed.kind !== 'link') {
    return { ok: false, kind: 'invalid', reason: 'invalid arguments', message: 'the arguments are invalid: a link needs a note name, e.g. `[[Plan]]`', logName: text };
  }
  const name = logName(parsed.linkpath, parsed.subpath);
  if (parsed.subpath) {
    return {
      ok: false, kind: 'heading', reason: 'link with heading', logName: name,
      message: `a note's new link takes no heading or block; give [[${parsed.linkpath}]]`,
    };
  }
  const link = wrapped ? splitDisplay(wrapped[1]) : { target: '', display: '' };
  const segments = linkSegments(parsed.linkpath);
  const parent = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  const candidate = parsed.linkpath.includes('/') ? parsed.linkpath.replace(/^\/+/, '') : parent === '' ? parsed.linkpath : `${parent}/${parsed.linkpath}`;
  const placement: MovedNotePlacement = parsed.linkpath.includes('/') ? 'link folder' : 'note folder';
  // `\` and `#` in a link are not folder separators or headings here: the name check names them.
  if ((wrapped ? link.target : parsed.linkpath).includes('\\') || link.target.includes('#')) {
    const bad = segments.slice();
    if (link.target.includes('#') && !link.target.includes('\\')) bad[bad.length - 1] += '#';
    const base = placement === 'note folder' && parent !== '' ? [...parent.split('/'), ...bad] : bad;
    return {
      ok: false, kind: 'name', reason: 'invalid name', logName: name,
      message: nameRefusal(base, (folder) => !folder.includes('\\') && port.stat(folder)?.type === 'folder', noteName) as string,
    };
  }
  const placed: MovedNoteArg = { ok: true, raw: /\.md$/i.test(candidate) ? candidate : `${candidate}.md`, placement, logName: name };
  if (link.display !== '') placed.droppedDisplay = link.display;
  return placed;
}
