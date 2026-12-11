// Reading the frontmatter of the notes in the Kinetic folder (vault-skills, design.md D1): the helpers the agent
// note and skill note parsers share. Pure.

/** The warning a field of the wrong type gives; each parser's warnings include it. */
export interface FieldIgnored {
  kind: 'field-ignored';
  field: string;
}

/** Where a parser collects its warnings. */
export interface FieldWarnings {
  push(warning: FieldIgnored): unknown;
}

/** Removes one pair of surrounding quotes. */
export const unquote = (value: string): string => {
  const v = value.trim();
  return v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) ? v.slice(1, -1) : v;
};

const BLOCK_INDICATORS: ReadonlySet<string> = new Set(['', '>', '>-', '|', '|-']);

/**
 * The top-level `key: value` lines of a frontmatter block YAML rejected, in order, each value as typed (not
 * unquoted). `keys` limits them; null takes every key. With `folded`, the lines indented below a key belong to
 * its value, joined to it by one space (a `>`, `>-`, `|` or `|-` indicator is dropped); the block ends at the
 * first line that is not indented.
 */
export function topLevelLines(raw: string, keys: readonly string[] | null, options: { folded?: boolean } = {}): [string, string][] {
  const lines = raw.split(/\r?\n/);
  const pairs: [string, string][] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s/.test(line)) continue;
    const pair = /^([^:\s][^:]*):(?:\s+(.*)|\s*)$/.exec(line);
    if (!pair) continue;
    const key = pair[1]!.trim();
    if (keys !== null && !keys.includes(key)) continue;
    let value = pair[2] ?? '';
    if (options.folded) {
      const first = value.trim();
      const parts = BLOCK_INDICATORS.has(first) ? [] : [first];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) parts.push(lines[++i]!.trim());
      value = parts.join(' ');
    }
    pairs.push([key, value]);
  }
  return pairs;
}

/** A non-empty string field, null when absent or empty; a value of another type warns and counts as absent. */
export function stringField(data: Record<string, unknown>, field: string, warnings: FieldWarnings): string | null {
  const value = data[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    warnings.push({ kind: 'field-ignored', field });
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * A list of names, or one text as one name (no comma split): null when absent, `[]` for an empty list or a blank
 * string, else the trimmed non-blank texts. `'wrong'` for every other value.
 */
export function nameListField(data: Record<string, unknown>, field: string): string[] | null | 'wrong' {
  const value = data[field];
  if (value === undefined || value === null) return null;
  const items = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(items) || !items.every((item) => typeof item === 'string')) return 'wrong';
  return (items as string[]).map((item) => item.trim()).filter((item) => item !== '');
}
