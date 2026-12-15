// VaultTools (vault-tools; design.md of vault-read-tools, Decisions 3 and 8,
// and of write-without-card, Decision 3, and of vault-undo, Decision 1):
// the read and write tools on one port, log and live settings, the one write
// queue (a note's writes run one after another) and the journal of applied
// writes and the review set built from it. Every new chat
// session gets the read tools and the Notes Explorer sub-agent (notes-explorer-agent);
// the write tools only while "Agents can change notes" is on (vault-write-toggle,
// Decision 1). The write handlers check the setting on every call, so open
// sessions have their writes refused when it is off.

import type { Log } from '../diagnostics/logger';
import type { ToolRule } from '../permissions/types';
import type { AgentDefinition, PluginTool } from '../ports/copilot-runtime';
import type { ReviewCountStore } from '../ports/review-count';
import type { SemanticIndex } from '../ports/semantic-index';
import type { VaultPort } from '../ports/vault';
import { scopeOf, type VaultToolContext } from './context';
import { RECENT_WRITES_MS, UndoJournal } from './journal';
import { DeclinedNotes } from './declined-notes';
import { ReviewSet } from './review';
import { NoteWriteQueue } from './note-queue';
import { NOTES_EXPLORER, NOTES_EXPLORER_WITH_RELATED } from './notes-explorer';
import { LIST_FOLDER, READ_NOTE, listFolderTool, readNoteTool } from './read-tools';
import { RELATED_NOTES, relatedNotesTool } from './related';
import { SEARCH_NOTES, searchNotesTool } from './search';
import { checkPath, type AgentFolderEntries, type AgentFolders } from './scope';
import type { VaultToolsSettings } from './settings';
import { KINETIC_FOLDER_DEFAULT } from '../kinetic-folder/settings';
import { appendNoteTool, createNoteTool, editNoteTool, moveNoteTool, writeRules } from './write-tools';

export interface VaultToolsOptions {
  port: VaultPort;
  /** The `vault-tools` log. */
  log: Log;
  /** The live settings section (ADR 0012: never a copy). */
  settings(): VaultToolsSettings;
  /** The Kinetic folder that applies now (instruction-notes); default `Kinetic`. */
  kineticFolder?: () => string;
  now?: () => number;
  yieldNow?: () => Promise<void>;
  /** Whether a conversation still exists, for the declined notes (turn-review, Decision 7). Default: always. */
  conversationExists?: (conversationId: string) => boolean;
  /** Where the count of open reviews is kept across a restart (turn-review, Decision 10). */
  reviewCount?: ReviewCountStore;
  /** The semantic index, read on each call: `main.ts` builds it after the tools (semantic-tools). */
  semanticIndex?: () => SemanticIndex | null;
}

/** Where rules are registered (`plugin.toolRules`). */
export interface ToolRuleSink {
  register(rule: ToolRule): void;
}

export class VaultTools {
  private readonly all: readonly PluginTool[];
  private readonly ctx: VaultToolContext;
  /** A note's writes run one after another; one queue per plugin, so writes of different conversations are ordered too. */
  private readonly queue = new NoteWriteQueue();
  /** Applied writes of this plugin instance; empty after a reload. The review set is built from it. */
  readonly journal: UndoJournal;
  /** The open reviews of the agent's changes, per note and conversation (turn-review). */
  readonly reviews: ReviewSet;
  /** Lines that tell the agent about a declined note with the conversation's next message (turn-review). */
  readonly declinedNotes: DeclinedNotes;

  constructor(private readonly options: VaultToolsOptions) {
    const ctx: VaultToolContext = (this.ctx = {
      port: options.port,
      log: options.log,
      settings: options.settings,
      kineticFolder: options.kineticFolder ?? (() => KINETIC_FOLDER_DEFAULT),
      now: options.now ?? (() => Date.now()),
      yieldNow: options.yieldNow ?? (() => new Promise((resolve) => setTimeout(resolve, 0))),
      semantic: () => options.semanticIndex?.() ?? null,
      recentWrites: () => this.journal.recentPaths(RECENT_WRITES_MS),
    });
    this.declinedNotes = new DeclinedNotes({ log: options.log, conversationExists: options.conversationExists });
    this.reviews = new ReviewSet({
      port: options.port,
      log: options.log,
      now: ctx.now,
      count: options.reviewCount,
      onDeclined: (conversationId, outcome) => {
        const text = !(outcome.moves && outcome.reverted + outcome.kept + outcome.keptLater + outcome.overwritten === 0);
        const moved = outcome.moves?.back;
        // A decline of only a move that was not taken back tells the agent nothing.
        if (!text && !moved) return;
        this.declinedNotes.queue(conversationId, { path: outcome.path, how: outcome.how, kept: outcome.kept + outcome.keptLater, ...(text ? {} : { text }), ...(moved ? { moved: { from: moved.from, to: moved.to } } : {}) });
      },
    });
    this.journal = new UndoJournal({ log: options.log, now: ctx.now, onRecorded: (entry) => this.reviews.add(entry) });
    this.all = this.build(ctx);
  }

  /** "Agents can change notes", read live. */
  get writesEnabled(): boolean {
    return this.options.settings().vaultWriteToolsEnabled;
  }

  /** Whether the read tool may read the note at `path` now (the scope check of vault_read_note, without a log line): a context reference needs it (vault-context). */
  canReadNote(path: string): boolean {
    return checkPath(path, 'note', scopeOf(this.ctx)).ok;
  }

  /** Whether "Allowed folders" opens part of the Kinetic folder to the tools now (instruction-notes): the instructions' intro line says so. */
  opensKineticFolder(): boolean {
    return scopeOf(this.ctx).allowed.kinetic.length > 0;
  }

  /** A selected agent's effective folders as its tools check them now (agent-folders-hint): for the line that tells the agent. */
  agentFolders(agent: AgentFolderEntries): AgentFolders {
    return scopeOf({ ...this.ctx, agent }).agent!;
  }

  /**
   * Whether Latent is installed and turned on now (semantic-related-tools, design.md D1), read when a session is
   * created or resumed; a Latent that cannot be reached counts, so a passing failure does not hide the tool.
   */
  latentInstalled(): boolean {
    const status = this.ctx.semantic?.()?.status();
    return status !== undefined && (status.available || status.reason === 'failed');
  }

  /**
   * The tools for a new chat session: the three read tools, the related-notes tool while Latent is installed, and
   * the three write tools while note changes are on.
   * A selected agent with Kinetic folders gets its own set, narrowed to them (agent-scopes, design.md D4), and one
   * with search scopes gets its own set whose search tools offer them (agent-search-scopes, design.md D2); the
   * write queue and the journal stay shared. "Chat" and agents with neither get the shared set.
   */
  tools(agent?: AgentFolderEntries): readonly PluginTool[] {
    const own = (agent?.read?.length ?? 0) + (agent?.write?.length ?? 0) + (agent?.search?.length ?? 0) > 0;
    const all = own ? this.build({ ...this.ctx, agent }) : this.all;
    const installed = this.latentInstalled();
    const offered = all.filter((tool) => installed || tool.name !== RELATED_NOTES);
    return this.writesEnabled ? offered : offered.filter((tool) => tool.access === 'read');
  }

  private build(ctx: VaultToolContext): readonly PluginTool[] {
    return Object.freeze([
      readNoteTool(ctx), listFolderTool(ctx), searchNotesTool(ctx), relatedNotesTool(ctx),
      createNoteTool(ctx, this.queue, this.journal), editNoteTool(ctx, this.queue, this.journal),
      appendNoteTool(ctx, this.queue, this.journal), moveNoteTool(ctx, this.queue, this.journal, this.reviews),
    ]);
  }

  /** The sub-agents for a new chat session (ADR 0024): the Notes Explorer, whatever the setting; with the related-notes tool when the session has it. */
  agents(): readonly AgentDefinition[] {
    return [this.latentInstalled() ? NOTES_EXPLORER_WITH_RELATED : NOTES_EXPLORER];
  }

  /** Registers one rule per tool (name and access only), whatever the setting; a second call throws (one owner per name). */
  registerRules(registry: ToolRuleSink): void {
    registry.register({ name: LIST_FOLDER, access: 'read' });
    registry.register({ name: READ_NOTE, access: 'read' });
    registry.register({ name: SEARCH_NOTES, access: 'read' });
    registry.register({ name: RELATED_NOTES, access: 'read' });
    for (const rule of writeRules()) registry.register(rule);
  }
}
