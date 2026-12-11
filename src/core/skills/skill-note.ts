// Reads one skill note (vault-skills, design.md D3; ADR 0047): Copilot's skill file format. Frontmatter through
// the vault port's strict YAML, a fallback that reads only the top-level `name:` and `description:` lines when
// the YAML does not parse, field type checks and the body. Pure: the warnings are data the registry logs.

import { stringField, topLevelLines, unquote, type FieldIgnored } from '../kinetic-folder/note-fields';
import type { VaultPort } from '../ports/vault';
import { skillTitleOf } from './paths';

/** What the parser asks of the vault: Obsidian's YAML and its frontmatter rule. */
export type SkillNoteVault = Pick<VaultPort, 'frontmatter' | 'withoutFrontmatter'>;

export interface ParsedSkillNote {
  /** The file name without `.md`, or the folder's name for `<name>/SKILL.md`. */
  title: string;
  /** `name` as typed, else null (the title applies). */
  name: string | null;
  description: string | null;
  argumentHint: string | null;
  /** `user-invocable`; true when absent. */
  userInvocable: boolean;
  /** `disable-model-invocation`; false when absent. */
  disableModelInvocation: boolean;
  /** The note's text below its frontmatter, trimmed. */
  body: string;
  /** Fields the plugin does not use or whose value has the wrong type; names only. */
  warnings: FieldIgnored[];
}

const KNOWN_FIELDS: ReadonlySet<string> = new Set(['name', 'description', 'argument-hint', 'user-invocable', 'disable-model-invocation']);

/**
 * The two lines a skill's frontmatter YAML rejected still gives: a broken block elsewhere hides neither. Every
 * other top-level key is named in `skipped`, so it warns as ignored as in a frontmatter that parses.
 */
function fallbackLines(raw: string): { data: Record<string, unknown>; skipped: string[] } {
  const data: Record<string, unknown> = {};
  for (const [key, value] of topLevelLines(raw, ['name', 'description'], { folded: true })) {
    if (value !== '') data[key] = unquote(value);
  }
  const skipped = [...new Set(topLevelLines(raw, null).map(([key]) => key))].filter((key) => key !== 'name' && key !== 'description');
  return { data, skipped };
}

/** A boolean field, or `otherwise` when absent; a value of another type warns and counts as absent. */
function booleanField(data: Record<string, unknown>, field: string, otherwise: boolean, warnings: FieldIgnored[]): boolean {
  const value = data[field];
  if (value === undefined || value === null) return otherwise;
  if (typeof value === 'boolean') return value;
  warnings.push({ kind: 'field-ignored', field });
  return otherwise;
}

/** Parses a skill note's text. Never throws; a note without readable frontmatter simply has no description. */
export function parseSkillNote(text: string, ctx: { path: string; vault: SkillNoteVault }): ParsedSkillNote {
  const found = ctx.vault.frontmatter(text);
  const fallback = found.found && 'error' in found ? fallbackLines(found.raw) : null;
  const data: Record<string, unknown> = !found.found ? {} : 'error' in found ? fallback!.data : found.data;

  const warnings: FieldIgnored[] = [];
  for (const field of Object.keys(data)) {
    if (!KNOWN_FIELDS.has(field)) warnings.push({ kind: 'field-ignored', field });
  }
  // A frontmatter YAML rejected: the fallback reads only `name` and `description`; every other key, a known one
  // included, is ignored and says so (custom-agents "A skill note follows Copilot's skill file format").
  for (const field of fallback?.skipped ?? []) warnings.push({ kind: 'field-ignored', field });
  return {
    title: skillTitleOf(ctx.path),
    name: stringField(data, 'name', warnings),
    description: stringField(data, 'description', warnings),
    argumentHint: stringField(data, 'argument-hint', warnings),
    userInvocable: booleanField(data, 'user-invocable', true, warnings),
    disableModelInvocation: booleanField(data, 'disable-model-invocation', false, warnings),
    body: ctx.vault.withoutFrontmatter(text).trim(),
    warnings,
  };
}
