// vault_create_note, vault_edit_note and vault_append_note (vault-tools; design.md of
// write-without-card, Decision 3, ADR 0037). A write runs without an approval
// card while "Agents can change notes" is on: the handler checks the setting,
// the scope and the arguments, then writes inside the note's write queue, an
// edit against the note's current text (`VaultPort.transform`), so several
// edits to one note in one step all apply. Handlers never throw and log
// without note text. An applied write goes into the undo journal, which opens
// the note's review (turn-review).

import { noteLink } from '../notes/note-identity';
import type { ToolRule } from '../permissions/types';
import type { PluginTool, PluginToolCall, PluginToolResult } from '../ports/copilot-runtime';
import { appendAt, type Appended } from './append';
import { refuseWriteWhenOff, type VaultToolContext } from './context';
import type { UndoJournal } from './journal';
import { ambiguityClause } from './note-ref';
import type { NoteWriteQueue } from './note-queue';
import {
  APPEND_NOTE, CONTENT_MAX_CHARS, CREATE_NOTE, EDIT_NOTE, NEW_TEXT_MAX_CHARS, OLD_TEXT_MAX_CHARS,
  appendRefusal, checkAppend, checkCreate, checkEdit, editRefusal, failureOf, noteExists, noteMissing, replaceOnce, type Replaced,
} from './plan';
import { writeFailed } from './results';

/** A write's result; `applied` is what the undo journal records. The SDK mapping ignores it. */
export type WriteToolResult = PluginToolResult & { applied?: { path: string; before: string | null; after: string } };

const CREATE_DESCRIPTION =
  'Create a new note in the user\'s Obsidian vault, written in Obsidian Flavored Markdown. '
  + 'Give the new note as its link, e.g. `[[Projects/Ideas]]`: a link with folders creates the note there, with missing folders; '
  + 'a link without a folder, e.g. `[[Ideas]]`, puts it where the user\'s Obsidian creates new notes. A vault path works too. '
  + 'The note is created at once; the user reviews the agent\'s changes afterwards. Fails if the link already names a note; use vault_edit_note to change one.';

const EDIT_DESCRIPTION =
  'Change a note in the user\'s Obsidian vault by replacing one passage, in Obsidian Flavored Markdown. Give the note as its link, '
  + 'e.g. `[[Projects/Plan]]`; a vault path works too. old_text must be copied exactly from the note\'s '
  + 'current text (read it first with vault_read_note) and must occur exactly once; include surrounding lines to make it unique. '
  + 'The change applies at once; the user reviews the agent\'s changes afterwards. '
  + 'For several changes, call it once per change; each applies to the note as the calls before it left it. '
  + 'To add text at the end of a note or a section, use vault_append_note.';

const APPEND_DESCRIPTION =
  'Add text at the end of a note in the user\'s Obsidian vault, in Obsidian Flavored Markdown. Use it for logs and lists that grow at the end. '
  + 'Give the note as its link, e.g. `[[Wiki/log]]` to add at the end of the note, or `[[Wiki/index#Concepts]]` to add at the end of that section, '
  + 'after its subsections; a vault path works too. No need to read the note first. '
  + 'It never creates a note or a section: use vault_create_note for a new note. The change applies at once; the user reviews the agent\'s changes afterwards.';

const fmt = (n: number) => n.toLocaleString('en-US');

/** The rules of the write tools: write access and nothing else. No card shows for a write, so no rule describes a call (write-without-card, Decision 8). */
export function writeRules(): ToolRule[] {
  return [{ name: CREATE_NOTE, access: 'write' }, { name: EDIT_NOTE, access: 'write' }, { name: APPEND_NOTE, access: 'write' }];
}

export function createNoteTool(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal): PluginTool {
  return {
    name: CREATE_NOTE,
    description: CREATE_DESCRIPTION,
    access: 'write',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The new note: its link, e.g. `[[Projects/Ideas]]`, or its vault path.' },
        content: { type: 'string', maxLength: CONTENT_MAX_CHARS, description: 'The note\'s full text, in Obsidian Flavored Markdown (frontmatter, wikilinks, embeds, callouts), not wrapped in a code fence.' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    handler: (args, call) => createNote(ctx, queue, journal, args, call),
  };
}

export function editNoteTool(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal): PluginTool {
  return {
    name: EDIT_NOTE,
    description: EDIT_DESCRIPTION,
    access: 'write',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The note: its link, e.g. `[[Projects/Plan]]`, or its vault path.' },
        old_text: { type: 'string', minLength: 1, maxLength: OLD_TEXT_MAX_CHARS, description: 'The passage to replace, copied exactly from the note; it must occur once.' },
        new_text: { type: 'string', maxLength: NEW_TEXT_MAX_CHARS, description: 'The text to put in its place, in Obsidian Flavored Markdown, not wrapped in a code fence; empty to delete the passage.' },
      },
      required: ['path', 'old_text', 'new_text'],
      additionalProperties: false,
    },
    handler: (args, call) => editNote(ctx, queue, journal, args, call),
  };
}

export function appendNoteTool(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal): PluginTool {
  return {
    name: APPEND_NOTE,
    description: APPEND_DESCRIPTION,
    access: 'write',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The note: its link, e.g. `[[Wiki/log]]`, or `[[Wiki/index#Concepts]]` to add at the end of that section; or its vault path (end of the note).' },
        content: { type: 'string', minLength: 1, maxLength: NEW_TEXT_MAX_CHARS, description: 'The text to add, in Obsidian Flavored Markdown, not wrapped in a code fence. It starts on a new line; begin it with an empty line for a blank line before it.' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    handler: (args, call) => appendNote(ctx, queue, journal, args, call),
  };
}

/** What the last run of an edit's `transform` function found; the run that wrote is the last one (Decision 3). */
type EditRecord = { type: 'replaced'; before: string; after: string } | Exclude<Replaced, { type: 'replaced' }>;

/**
 * vault_edit_note: the checks, then one read-and-write step on the note's
 * current text, inside the note's write queue; the journal entry joins the step.
 */
async function editNote(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal, args: unknown, call: PluginToolCall): Promise<WriteToolResult> {
  const tool = EDIT_NOTE;
  const off = refuseWriteWhenOff(ctx, tool);
  if (off) return off;
  const checked = checkEdit(ctx, args);
  if (!checked.ok) return failureOf(checked);
  const { path, oldText, newText, link } = checked.check;

  return queue.run(path, async (): Promise<WriteToolResult> => {
    let record: EditRecord | null = null;
    let outcome: 'written' | 'unchanged' | 'missing';
    try {
      outcome = await ctx.port.transform(path, (text) => {
        const replaced = replaceOnce(text, oldText, newText);
        if (replaced.type !== 'replaced') {
          record = replaced;
          return null;
        }
        record = { type: 'replaced', before: text, after: replaced.after };
        return replaced.after;
      });
    } catch (error) {
      ctx.log.error(`Writing ${path} failed`, error);
      return writeFailed(path);
    }
    const last = record as EditRecord | null;
    if (outcome === 'missing') return noteMissing(ctx, path);
    if (outcome !== 'written' || last?.type !== 'replaced') {
      return last && last.type !== 'replaced' ? editRefusal(ctx, path, last) : writeFailed(path);
    }

    const applied = { path, before: last.before, after: last.after };
    journal.record({ id: call.toolCallId, tool, ...applied });
    ctx.log.info(`Write applied: ${tool} ${path} (${fmt(last.before.length)} → ${fmt(last.after.length)} characters)`);
    const clause = ambiguityClause(link);
    return { ok: true, text: `Edited ${noteLink(path)}: replaced 1 passage (${fmt(last.before.length)} → ${fmt(last.after.length)} characters).${clause === '' ? '' : ` ${clause}`}`, applied };
  });
}

/** vault_create_note: the checks, then `createIfAbsent` inside the target path's write queue; a note that appeared meanwhile is refused. */
async function createNote(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal, args: unknown, call: PluginToolCall): Promise<WriteToolResult> {
  const tool = CREATE_NOTE;
  const off = refuseWriteWhenOff(ctx, tool);
  if (off) return off;
  const checked = checkCreate(ctx, args);
  if (!checked.ok) return failureOf(checked);
  const { path, content, placement, droppedDisplay } = checked.check;

  return queue.run(path, async (): Promise<WriteToolResult> => {
    let outcome: 'created' | 'exists';
    try {
      outcome = await ctx.port.createIfAbsent(path, content);
    } catch (error) {
      ctx.log.error(`Writing ${path} failed`, error);
      return writeFailed(path);
    }
    if (outcome !== 'created') return noteExists(ctx, path);

    const applied = { path, before: null, after: content };
    journal.record({ id: call.toolCallId, tool, ...applied });
    ctx.log.info(`Write applied: ${tool} ${path} (new, ${fmt(content.length)} characters, placed by ${placement})`);
    const dropped = droppedDisplay === undefined ? '' : ` The display text \`${droppedDisplay}\` was dropped.`;
    return { ok: true, text: `Created ${noteLink(path)} (${fmt(content.length)} characters).${dropped}`, applied };
  });
}

/** `[[Note#A#B]]`: the note's link with the model's own heading; `noteLink` would join a nested heading into one. */
function sectionLink(path: string, heading: string): string {
  const link = noteLink(path);
  return link.endsWith(']]') ? `${link.slice(0, -2)}#${heading}]]` : link;
}

/** What the last run of an append's `transform` function found; the run that wrote is the last one. */
type AppendRecord = (Extract<Appended, { type: 'appended' }> & { before: string }) | Exclude<Appended, { type: 'appended' }>;

/**
 * vault_append_note: the checks, then one read-and-write step on the note's current text, inside the note's
 * write queue; the place to write at is found in that text, so it is never older than the write before.
 */
async function appendNote(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal, args: unknown, call: PluginToolCall): Promise<WriteToolResult> {
  const tool = APPEND_NOTE;
  const off = refuseWriteWhenOff(ctx, tool);
  if (off) return off;
  const checked = checkAppend(ctx, args);
  if (!checked.ok) return failureOf(checked);
  const { path, content, heading, link } = checked.check;

  return queue.run(path, async (): Promise<WriteToolResult> => {
    let record: AppendRecord | null = null;
    let outcome: 'written' | 'unchanged' | 'missing';
    try {
      outcome = await ctx.port.transform(path, (text) => {
        const appended = appendAt(text, heading, content);
        if (appended.type !== 'appended') {
          record = appended;
          return null;
        }
        record = { ...appended, before: text };
        return appended.after;
      });
    } catch (error) {
      ctx.log.error(`Writing ${path} failed`, error);
      return writeFailed(path);
    }
    const last = record as AppendRecord | null;
    if (outcome === 'missing') return appendRefusal(ctx, path, link, { type: 'missing' });
    if (outcome !== 'written' || last?.type !== 'appended') {
      return last && last.type !== 'appended' ? appendRefusal(ctx, path, link, last) : writeFailed(path);
    }

    const applied = { path, before: last.before, after: last.after };
    journal.record({ id: call.toolCallId, tool, ...applied });
    const added = `${fmt(last.lines)} ${last.lines === 1 ? 'line' : 'lines'}`;
    const sizes = `${fmt(last.before.length)} → ${fmt(last.after.length)} characters`;
    ctx.log.info(`Write applied: ${tool} ${path} (${last.where}, ${added}, ${sizes})`);
    const target = heading === null ? `the end of ${noteLink(path)}` : sectionLink(path, heading);
    const clause = ambiguityClause(link);
    return { ok: true, text: `Appended ${added} to ${target} (${sizes}).${clause === '' ? '' : ` ${clause}`}`, applied };
  });
}
