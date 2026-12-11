// How a note's title or `name` becomes the name Copilot sees (custom-agents; also skill notes, vault-skills). Pure.

/**
 * The agent name the CLI and the `task` tool see: NFKD, combining marks removed, lower case, every run of
 * characters other than a–z and 0–9 one `-`, edge dashes removed. Empty when nothing usable is left.
 */
export function kebabName(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
