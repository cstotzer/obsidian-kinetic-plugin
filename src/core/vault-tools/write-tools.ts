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
  APPEND_NOTE, CONTENT_MAX_CHARS, CREATE_NOTE, EDIT_NOTE, MOVE_NOTE, NEW_TEXT_MAX_CHARS, NOTE_MAX_CHARS, OLD_TEXT_MAX_CHARS, refuseWrite,
  appendRefusal, checkAppend, type WriteToolName, checkCreate, checkEdit, checkMove, editRefusal, failureOf, moveNoteExists, moveNoteMissing, noteExists, noteMissing, replaceOnce, type Replaced,
} from './plan';
import type { MovedLinks } from '../ports/vault';
import type { ReviewSet } from './review';
import { moveFailed, writeFailed } from './results';
import { type RemoteCounts, totalOf, withoutNewRemoteContent } from './remote-content';
import { remoteChangedSentence } from './results';

/** A write's result; `applied` is what the undo journal records. The SDK mapping ignores it. */
export type WriteToolResult = PluginToolResult & { applied?: { path: string; before: string | null; after: string } };

/** Said in the descriptions of the three tools that write the agent's text (agent-note-remote-images, D9). */
const REMOTE_SENTENCE = 'Images from the web and embeds of bases are written as links, and other content that would load from the web, or a formula with unusual commands, as text or code.';

const CREATE_DESCRIPTION =
  'Create a new note in the user\'s Obsidian vault, written in Obsidian Flavored Markdown. '
  + 'Give the new note as its link, e.g. `[[Projects/Ideas]]`: a link with folders creates the note there, with missing folders; '
  + 'a link without a folder, e.g. `[[Ideas]]`, puts it where the user\'s Obsidian creates new notes. A vault path works too. '
  + 'The note is created at once; the user reviews the agent\'s changes afterwards. Fails if the link already names a note; use vault_edit_note to change one. '
  + 'To rename or move a note, use vault_move_note. '
  + REMOTE_SENTENCE;

const EDIT_DESCRIPTION =
  'Change a note in the user\'s Obsidian vault by replacing one passage, in Obsidian Flavored Markdown. Give the note as its link, '
  + 'e.g. `[[Projects/Plan]]`; a vault path works too. old_text must be copied exactly from the note\'s '
  + 'current text (read it first with vault_read_note) and must occur exactly once; include surrounding lines to make it unique. '
  + 'The change applies at once; the user reviews the agent\'s changes afterwards. '
  + 'For several changes, call it once per change; each applies to the note as the calls before it left it. '
  + 'To add text at the end of a note or a section, use vault_append_note. '
  + REMOTE_SENTENCE;

const APPEND_DESCRIPTION =
  'Add text at the end of a note in the user\'s Obsidian vault, in Obsidian Flavored Markdown. Use it for logs and lists that grow at the end. '
  + 'Give the note as its link, e.g. `[[Wiki/log]]` to add at the end of the note, or `[[Wiki/index#Concepts]]` to add at the end of that section, '
  + 'after its subsections; a vault path works too. No need to read the note first. '
  + 'It never creates a note or a section: use vault_create_note for a new note. The change applies at once; the user reviews the agent\'s changes afterwards. '
  + REMOTE_SENTENCE;

const MOVE_DESCRIPTION =
  'Rename a note in the user\'s Obsidian vault or move it to another folder. Give the note as its link, e.g. `[[Inbox/Plan]]`, and its new place in new_path: '
  + 'a link with a folder, e.g. `[[Projects/Plan]]`, moves it there, with missing folders; a link without a folder, e.g. `[[Roadmap]]`, renames it in its folder. '
  + 'Use this instead of creating a copy. Obsidian handles the links to the note, so do not edit them yourself. It moves one note, never a folder. '
  + 'The change applies at once; the user reviews the agent\'s changes afterwards.';

const fmt = (n: number) => n.toLocaleString('en-US');

/** What the shared step made of a write's text (D1). */
type Safe =
  | { type: 'safe'; text: string; counts: RemoteCounts }
  | { type: 'nothing-left' }
  | { type: 'too-large' }
  | { type: 'unsafe' };

/**
 * The one helper that create, edit and append call (agent-note-remote-images, D1, ADR 0052): the text as it may be
 * written. Pure, so `transform` may run it more than once. A step that throws is `unsafe`; the error and its text
 * never reach a log.
 */
function makeSafe(before: string | null, after: string): Safe {
  let result;
  try {
    result = withoutNewRemoteContent(before, after);
  } catch {
    return { type: 'unsafe' };
  }
  if (before !== null && result.text === before && totalOf(result.counts) > 0) return { type: 'nothing-left' };
  if (result.text.length > NOTE_MAX_CHARS) return { type: 'too-large' };
  return { type: 'safe', text: result.text, counts: result.counts };
}

const REFUSED_UNSAFE = 'the text holds content that would load from the web and could not be made safe, so nothing was written. Leave that content out';
const REFUSED_NOTHING_LEFT = 'the change would only have made the note load content from the web, so nothing was written and the note is unchanged';

/** The refusal of a write the step stopped, or null when it only changed the text. */
function remoteRefusal(ctx: VaultToolContext, tool: WriteToolName, path: string, safe: Safe): WriteToolResult | null {
  switch (safe.type) {
    case 'unsafe': return refuseWrite(ctx, tool, path, 'remote content', REFUSED_UNSAFE);
    case 'nothing-left': return refuseWrite(ctx, tool, path, 'remote content', REFUSED_NOTHING_LEFT);
    case 'too-large': return refuseWrite(ctx, tool, path, 'too large', `the note would be larger than ${fmt(NOTE_MAX_CHARS)} characters`);
    case 'safe': return null;
  }
}

/** ", N remote pieces changed" for the info line, or nothing. */
const piecesClause = (counts: RemoteCounts): string => {
  const n = totalOf(counts);
  return n === 0 ? '' : `, ${n} remote ${n === 1 ? 'piece' : 'pieces'} changed`;
};

const sentenceFor = (counts: RemoteCounts): string => (totalOf(counts) === 0 ? '' : ` ${remoteChangedSentence(counts)}`);

/** The rules of the write tools: write access and nothing else. No card shows for a write, so no rule describes a call (write-without-card, Decision 8). */
export function writeRules(): ToolRule[] {
  return [{ name: CREATE_NOTE, access: 'write' }, { name: EDIT_NOTE, access: 'write' }, { name: APPEND_NOTE, access: 'write' }, { name: MOVE_NOTE, access: 'write' }];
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

export function moveNoteTool(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal, reviews: ReviewSet): PluginTool {
  return {
    name: MOVE_NOTE,
    description: MOVE_DESCRIPTION,
    access: 'write',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The note: its link, e.g. `[[Inbox/Plan]]`, or its vault path.' },
        new_path: { type: 'string', description: 'Its new place: `[[Projects/Plan]]` to move it there, `[[Roadmap]]` to rename it in its folder, or a vault path from the vault root, e.g. `Projects/Plan.md`.' },
      },
      required: ['path', 'new_path'],
      additionalProperties: false,
    },
    handler: (args, call) => moveNote(ctx, queue, journal, reviews, args, call),
  };
}

/** What the last run of an edit's `transform` function found; the run that wrote is the last one (Decision 3). */
type EditRecord =
  | { type: 'replaced'; before: string; after: string; counts: RemoteCounts }
  | { type: 'remote'; safe: Exclude<Safe, { type: 'safe' }> }
  | Exclude<Replaced, { type: 'replaced' }>;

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
        const safe = makeSafe(text, replaced.after);
        if (safe.type !== 'safe') {
          record = { type: 'remote', safe };
          return null;
        }
        record = { type: 'replaced', before: text, after: safe.text, counts: safe.counts };
        return safe.text;
      });
    } catch (error) {
      ctx.log.error(`Writing ${path} failed`, error);
      return writeFailed(path);
    }
    const last = record as EditRecord | null;
    if (outcome === 'missing') return noteMissing(ctx, path);
    if (outcome !== 'written' || last?.type !== 'replaced') {
      if (last?.type === 'remote') return remoteRefusal(ctx, tool, path, last.safe) ?? writeFailed(path);
      return last && last.type !== 'replaced' ? editRefusal(ctx, path, last) : writeFailed(path);
    }

    const applied = { path, before: last.before, after: last.after };
    journal.record({ id: call.toolCallId, tool, ...applied });
    ctx.log.info(`Write applied: ${tool} ${path} (${fmt(last.before.length)} → ${fmt(last.after.length)} characters${piecesClause(last.counts)})`);
    const clause = ambiguityClause(link);
    return { ok: true, text: `Edited ${noteLink(path)}: replaced 1 passage (${fmt(last.before.length)} → ${fmt(last.after.length)} characters).${sentenceFor(last.counts)}${clause === '' ? '' : ` ${clause}`}`, applied };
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
    const safe = makeSafe(null, content);
    const stopped = remoteRefusal(ctx, tool, path, safe);
    if (stopped !== null || safe.type !== 'safe') return stopped ?? writeFailed(path);
    let outcome: 'created' | 'exists';
    try {
      outcome = await ctx.port.createIfAbsent(path, safe.text);
    } catch (error) {
      ctx.log.error(`Writing ${path} failed`, error);
      return writeFailed(path);
    }
    if (outcome !== 'created') return noteExists(ctx, path);

    const applied = { path, before: null, after: safe.text };
    journal.record({ id: call.toolCallId, tool, ...applied });
    ctx.log.info(`Write applied: ${tool} ${path} (new, ${fmt(safe.text.length)} characters, placed by ${placement}${piecesClause(safe.counts)})`);
    const dropped = droppedDisplay === undefined ? '' : ` The display text \`${droppedDisplay}\` was dropped.`;
    return { ok: true, text: `Created ${noteLink(path)} (${fmt(safe.text.length)} characters).${sentenceFor(safe.counts)}${dropped}`, applied };
  });
}

/** `[[Note#A#B]]`: the note's link with the model's own heading; `noteLink` would join a nested heading into one. */
function sectionLink(path: string, heading: string): string {
  const link = noteLink(path);
  return link.endsWith(']]') ? `${link.slice(0, -2)}#${heading}]]` : link;
}

/** What the last run of an append's `transform` function found; the run that wrote is the last one. */
type AppendRecord =
  | (Extract<Appended, { type: 'appended' }> & { before: string; counts: RemoteCounts })
  | { type: 'remote'; safe: Exclude<Safe, { type: 'safe' }> }
  | Exclude<Appended, { type: 'appended' }>;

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
        const safe = makeSafe(text, appended.after);
        if (safe.type !== 'safe') {
          record = { type: 'remote', safe };
          return null;
        }
        record = { ...appended, after: safe.text, before: text, counts: safe.counts };
        return safe.text;
      });
    } catch (error) {
      ctx.log.error(`Writing ${path} failed`, error);
      return writeFailed(path);
    }
    const last = record as AppendRecord | null;
    if (outcome === 'missing') return appendRefusal(ctx, path, link, { type: 'missing' });
    if (outcome !== 'written' || last?.type !== 'appended') {
      if (last?.type === 'remote') return remoteRefusal(ctx, tool, path, last.safe) ?? writeFailed(path);
      return last && last.type !== 'appended' ? appendRefusal(ctx, path, link, last) : writeFailed(path);
    }

    const applied = { path, before: last.before, after: last.after };
    journal.record({ id: call.toolCallId, tool, ...applied });
    const added = `${fmt(last.lines)} ${last.lines === 1 ? 'line' : 'lines'}`;
    const sizes = `${fmt(last.before.length)} → ${fmt(last.after.length)} characters`;
    ctx.log.info(`Write applied: ${tool} ${path} (${last.where}, ${added}, ${sizes}${piecesClause(last.counts)})`);
    const target = heading === null ? `the end of ${noteLink(path)}` : sectionLink(path, heading);
    const clause = ambiguityClause(link);
    return { ok: true, text: `Appended ${added} to ${target} (${sizes}).${sentenceFor(last.counts)}${clause === '' ? '' : ` ${clause}`}`, applied };
  });
}

const notesOf = (n: number): string => (n === 1 ? '1 note' : `${n} notes`);

/** What became of the links, as the result says it (design.md D6) and as the info line abbreviates it. */
function linkSentence(links: MovedLinks): { text: string; log: string } {
  switch (links.state) {
    case 'none': return { text: 'No other note links to it.', log: 'none' };
    case 'intact': return { text: `Links to it in ${notesOf(links.notes)} still work.`, log: `intact in ${notesOf(links.notes)}` };
    case 'updated': return { text: `Obsidian updated the links to it in ${notesOf(links.notes)}.`, log: `updated in ${notesOf(links.notes)}` };
    case 'kept':
      return {
        text: `Links to it in ${notesOf(links.notes)} still use the old name and no longer open it; Obsidian did not update them. Change them only if the user asks.`,
        log: `kept in ${notesOf(links.notes)}`,
      };
    case 'unknown': return { text: 'It is not known whether links to it were updated.', log: 'unknown' };
  }
}

/**
 * vault_move_note: the checks, then Obsidian's rename inside the queue of both places. The move is recorded and the
 * review follows the rename as soon as the note is at its new place, while Obsidian's dialog may still be open (D5).
 */
async function moveNote(ctx: VaultToolContext, queue: NoteWriteQueue, journal: UndoJournal, reviews: ReviewSet, args: unknown, call: PluginToolCall): Promise<WriteToolResult> {
  const tool = MOVE_NOTE;
  const off = refuseWriteWhenOff(ctx, tool);
  if (off) return off;
  const checked = checkMove(ctx, args);
  if (!checked.ok) return failureOf(checked);
  const { from, to, link, droppedDisplay } = checked.check;

  return queue.run([from, to], async (): Promise<WriteToolResult> => {
    const started = ctx.now();
    let recorded = false;
    let outcome;
    try {
      outcome = await ctx.port.moveNote(from, to, {
        onMoved: () => {
          if (recorded) return;
          recorded = true;
          // The review follows the note first, so the move joins the review at the new place.
          reviews.renamed(from, to);
          journal.recordMove({ id: call.toolCallId, from, to });
          ctx.log.debug(`Note moved, Obsidian handles its links: ${from} → ${to}`);
        },
        reviewed: () => reviews.reviewedPaths(),
      });
    } catch (error) {
      ctx.log.error(recorded ? `Links of ${to} failed after the move` : `Moving ${from} failed`, error);
      return recorded ? movedResult(ctx, { from, to, links: { state: 'unknown' }, droppedDisplay, link, started }) : moveFailed(from);
    }
    if (outcome.type === 'missing') return moveNoteMissing(ctx, from, noteLink(from));
    if (outcome.type === 'exists') return moveNoteExists(ctx, from, to, ctx.port.findIgnoringCase(to) ?? to);
    if (outcome.error !== undefined) ctx.log.error(`Links of ${to} failed after the move`, outcome.error);
    // The links Obsidian rewrote in reviewed notes are not the user's edits (D4).
    reviews.relink(outcome.rewritten, outcome.unclear);
    return movedResult(ctx, { from, to, links: outcome.links, droppedDisplay, link, started, failed: outcome.error !== undefined });
  });
}

function movedResult(
  ctx: VaultToolContext,
  moved: { from: string; to: string; links: MovedLinks; droppedDisplay?: string; link?: Parameters<typeof ambiguityClause>[0]; started: number; failed?: boolean },
): WriteToolResult {
  const { from, to, links } = moved;
  const sentence = linkSentence(links);
  const waited = ctx.now() - moved.started;
  ctx.log.info(`Write applied: ${MOVE_NOTE} ${from} → ${to} (links: ${sentence.log}${waited >= 1_000 ? `, ${Math.round(waited / 1_000)} s` : ''})`);
  const dropped = moved.droppedDisplay === undefined ? '' : ` The display text \`${moved.droppedDisplay}\` was dropped.`;
  const clause = ambiguityClause(moved.link);
  const failed = moved.failed ? ' Obsidian failed while it handled the links.' : '';
  return { ok: true, text: `Moved ${noteLink(from)} to ${noteLink(to)}.${failed} ${sentence.text}${dropped}${clause === '' ? '' : ` ${clause}`}` };
}
