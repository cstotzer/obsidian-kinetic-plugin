// Reads one agent note (custom-agents, design.md "Parser in detail"; ADR 0043): Copilot's agent file format.
// Frontmatter through the vault port's strict YAML, a flat-line fallback when the YAML does not parse, field
// type checks, the body and the prompt. Pure: no Obsidian, no log; the warnings are data the registry logs.

import { CHAT_NOTE_LINKS_INSTRUCTION } from '../chat-session/session-manager';
import { nameListField, stringField, topLevelLines, unquote } from '../kinetic-folder/note-fields';
import type { VaultPort } from '../ports/vault';
import { kebabName } from './kebab-name';
import { agentTitleOf } from './paths';

/** What the parser asks of the vault: Obsidian's YAML and its frontmatter rule. */
export type AgentNoteVault = Pick<VaultPort, 'frontmatter' | 'withoutFrontmatter'>;

/** A field or fact about a note that is worth a warning; names only, never values. */
export type AgentNoteWarning =
  /** A field the plugin does not use, or one with a value of the wrong type. */
  | { kind: 'field-ignored'; field: string }
  | { kind: 'no-description' };

/** The Kinetic folder fields. */
export type KineticFolderField = 'kinetic-read' | 'kinetic-write';

/** The plugin's own fields; a value of the wrong type makes the agent invalid. */
export type KineticField = KineticFolderField | 'kinetic-skills' | 'kinetic-search';

/** The folders a note names, as typed (trimmed, blank items dropped); null: no field, so no narrowing. */
export interface AgentFolderLists {
  read: string[] | null;
  write: string[] | null;
}

export interface ReadableAgentNote {
  readable: true;
  /** The file name without `.md` and a final `.agent`. */
  title: string;
  /** `name` as typed, else null (the title applies). */
  name: string | null;
  description: string | null;
  /** The tool names as typed; null when there is no usable `tools` field. */
  tools: string[] | null;
  model: string | null;
  infer: boolean | null;
  folders: AgentFolderLists;
  /** `kinetic-skills` kebab-cased as skill names are (vault-skills); null: no field, so all skills. */
  skills: string[] | null;
  /**
   * `kinetic-search`: the Latent search scope names, as typed, counted once ignoring case; null: no field or an
   * empty list, so no scopes (agent-search-scopes, design.md D1).
   */
  search: string[] | null;
  /** The first Kinetic field (read, write, skills, search) with a value that is not a name or a list of names. */
  badKineticField: KineticField | null;
  /** The note's text below its frontmatter, trimmed. */
  body: string;
  /** The body and the chat's link rule; empty when the body is. */
  prompt: string;
  warnings: AgentNoteWarning[];
}

/**
 * The frontmatter neither parsed as YAML nor held a readable flat `name`, `description` or `tools` line, or it
 * did not parse and names a `kinetic-` field the flat fallback cannot read (agent-scopes, design.md D2).
 */
export interface UnreadableAgentNote {
  readable: false;
  title: string;
}

export type ParsedAgentNote = ReadableAgentNote | UnreadableAgentNote;

const KNOWN_FIELDS: ReadonlySet<string> = new Set(['name', 'description', 'tools', 'model', 'infer', 'kinetic-read', 'kinetic-write', 'kinetic-skills', 'kinetic-search']);

/** Each name once, ignoring case (Latent matches so), with the first spelling kept; null when none is left. */
function uniqueNames(names: readonly string[]): string[] | null {
  const seen = new Map<string, string>();
  for (const name of names) if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  return seen.size === 0 ? null : [...seen.values()];
}

/** `[a, b]`, `a, b` or one name to a list of trimmed, unquoted, non-empty names. */
function splitTools(value: string): string[] {
  const v = value.trim();
  const inner = v.startsWith('[') && v.endsWith(']') ? v.slice(1, -1) : v;
  return inner.split(',').map((item) => unquote(item)).filter((item) => item !== '');
}

/**
 * The flat fallback (Parser in detail, step 2): top-level `key: value` lines of a block YAML rejected. Block
 * lists are not read; `tools` is read as `[a, b]` or `a, b`; `infer` as `true`/`false`. Null when none of
 * `name`, `description`, `tools` is found, and when any `kinetic-` key is there: reading some of its lines and
 * not others would widen the agent (design.md D2).
 */
function flatLines(raw: string): Record<string, unknown> | null {
  const data: Record<string, unknown> = {};
  for (const [key, value] of topLevelLines(raw, null)) {
    if (key.startsWith('kinetic-')) return null;
    if (value.trim() === '') continue;
    if (key === 'tools') data[key] = splitTools(value);
    else if (key === 'infer') data[key] = value.trim() === 'true' ? true : value.trim() === 'false' ? false : value.trim();
    else data[key] = unquote(value);
  }
  return ['name', 'description', 'tools'].some((key) => key in data) ? data : null;
}

/** `tools` as a list of names; a string splits on commas (as Copilot accepts); any other value warns and counts as missing. */
function toolsField(data: Record<string, unknown>, warnings: AgentNoteWarning[]): string[] | null {
  const value = data.tools;
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return splitTools(value);
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return (value as string[]).map((item) => item.trim()).filter((item) => item !== '');
  }
  warnings.push({ kind: 'field-ignored', field: 'tools' });
  return null;
}

/** Parses an agent note's text. Never throws. */
export function parseAgentNote(text: string, ctx: { path: string; vault: AgentNoteVault }): ParsedAgentNote {
  const title = agentTitleOf(ctx.path);
  const found = ctx.vault.frontmatter(text);
  let data: Record<string, unknown>;
  if (!found.found) data = {};
  else if ('error' in found) {
    const flat = flatLines(found.raw);
    if (!flat) return { readable: false, title };
    data = flat;
  } else data = found.data;

  const warnings: AgentNoteWarning[] = [];
  for (const field of Object.keys(data)) {
    if (!KNOWN_FIELDS.has(field)) warnings.push({ kind: 'field-ignored', field });
  }
  const name = stringField(data, 'name', warnings);
  const description = stringField(data, 'description', warnings);
  const tools = toolsField(data, warnings);
  const model = stringField(data, 'model', warnings);
  let infer: boolean | null = null;
  if (data.infer !== undefined && data.infer !== null) {
    if (typeof data.infer === 'boolean') infer = data.infer;
    else warnings.push({ kind: 'field-ignored', field: 'infer' });
  }
  if (description === null) warnings.push({ kind: 'no-description' });
  const read = nameListField(data, 'kinetic-read');
  const write = nameListField(data, 'kinetic-write');
  const skillNames = nameListField(data, 'kinetic-skills');
  const searchNames = nameListField(data, 'kinetic-search');
  const badKineticField = read === 'wrong' ? 'kinetic-read'
    : write === 'wrong' ? 'kinetic-write'
      : skillNames === 'wrong' ? 'kinetic-skills'
        : searchNames === 'wrong' ? 'kinetic-search' : null;

  const body = ctx.vault.withoutFrontmatter(text).trim();
  return {
    readable: true,
    title,
    name,
    description,
    tools,
    model,
    infer,
    folders: { read: read === 'wrong' ? null : read, write: write === 'wrong' ? null : write },
    // Matched like a skill's name: `Wiki Ingest` is `wiki-ingest`.
    skills: skillNames === null || skillNames === 'wrong' ? null : skillNames.map((item) => kebabName(item) || item),
    search: searchNames === null || searchNames === 'wrong' ? null : uniqueNames(searchNames),
    badKineticField,
    body,
    prompt: body === '' ? '' : `${body}\n\n${CHAT_NOTE_LINKS_INSTRUCTION}`,
    warnings,
  };
}
