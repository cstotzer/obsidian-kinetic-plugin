// Reading a command from the chat input (chat-commands, slash-menu design.md
// Decisions 2, 3 and 8). Pure.

/** A command name starts with a letter and holds letters, digits, `-` and `_` (Decision 8). */
const NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

export interface ParsedCommand {
  /** Without the slash, as typed. */
  name: string;
  /** The text after the name, trimmed; later lines included. */
  input: string;
  /** Where the command word (`/name`) sits in the text. */
  from: number;
  to: number;
}

/** The start of the first line that is not blank (empty or whitespace only), or -1. */
function firstContentLine(text: string): number {
  let at = 0;
  while (at <= text.length) {
    let end = text.indexOf('\n', at);
    if (end === -1) end = text.length;
    if (text.slice(at, end).trim() !== '') return at;
    if (end === text.length) return -1;
    at = end + 1;
  }
  return -1;
}

/** The end of the word that starts at `from`: the first whitespace or the end of the text. */
function wordEnd(text: string, from: number): number {
  let at = from;
  while (at < text.length && !/\s/.test(text[at])) at++;
  return at;
}

/**
 * The command in `raw`, or null when it is text to send. Leading blank lines
 * are skipped; the first other line must start with `/` in column 0 followed by
 * a word of the name shape. A leading space, `/Users/me`, `/2026` and `//` give null.
 */
export function parseCommandLine(raw: string): ParsedCommand | null {
  const from = firstContentLine(raw);
  if (from === -1 || raw[from] !== '/') return null;
  const to = wordEnd(raw, from);
  const name = raw.slice(from + 1, to);
  if (!NAME.test(name)) return null;
  return { name, input: raw.slice(to).trim(), from, to };
}

export interface CommandQuery {
  /** The `/` of the command word. */
  from: number;
  /** The end of the command word: what an accepted row replaces. */
  to: number;
  /** What is typed after the slash, up to the caret. */
  typed: string;
}

/**
 * What the menu filters on: the caret is inside the first word of the first
 * non-blank line, that word starts with `/` in column 0, and what is typed
 * after it can still become a name. Otherwise null.
 */
export function commandQueryAt(doc: string, caret: number): CommandQuery | null {
  const from = firstContentLine(doc);
  if (from === -1 || doc[from] !== '/' || caret <= from) return null;
  const to = wordEnd(doc, from);
  if (caret > to) return null;
  const typed = doc.slice(from + 1, caret);
  if (typed !== '' && !NAME.test(typed)) return null;
  return { from, to, typed };
}

export interface ArgumentQuery {
  /** The command word without the slash, as typed. */
  name: string;
  /** Where the argument starts: after `/<name>` and its first space. */
  from: number;
  /** The end of the first line: what an accepted row replaces. */
  to: number;
  /** What is typed of the argument, up to the caret. */
  typed: string;
}

/**
 * The argument completion's query (agent-picker): the caret is after `/<name> ` on the first non-blank line,
 * with the name of the right shape and a space before the caret. Otherwise null.
 */
export function commandArgumentAt(doc: string, caret: number): ArgumentQuery | null {
  const start = firstContentLine(doc);
  if (start === -1 || doc[start] !== '/') return null;
  const wordTo = wordEnd(doc, start);
  const name = doc.slice(start + 1, wordTo);
  if (!NAME.test(name) || doc[wordTo] !== ' ' || caret <= wordTo) return null;
  const lineEnd = doc.indexOf('\n', wordTo) === -1 ? doc.length : doc.indexOf('\n', wordTo);
  if (caret > lineEnd) return null;
  const from = wordTo + 1;
  return { name, from, to: lineEnd, typed: doc.slice(from, caret) };
}
