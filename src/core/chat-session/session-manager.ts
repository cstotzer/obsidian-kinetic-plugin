// One Copilot session per conversation, and each message run as a turn
// (chat-session). Moved from src/chatSession.ts by chat-transcript: it now
// works on the CopilotSession port, passes every turn event on, logs each
// turn's start and end without content (design.md Decision 12), and reads the
// agent's todo list when it changes (Decision 8). tool-permissions (design.md
// Decision 7): a session's open approval cards are denied before the session
// is closed or replaced, and its session approvals end with it. vault-undo
// (design.md Decision 7): a write's card binds its tool call to the
// conversation, and the conversation's declined notes reach its next turn as context.

import { endingFromCard, type ToolEnding } from '../chat/transcript/ending';
import { ownMessages, type ChatThread } from '../chat/types';
import type { AgentFolderEntries, AgentFolders } from '../vault-tools/scope';
import { agentFoldersLine } from '../custom-agents/folders-line';
import { agentModel, resolveSelection, type FallbackReason, type SelectionSnapshot } from '../custom-agents/selection';
import type { Log } from '../diagnostics/logger';
import { SUBAGENT_OUTPUT_TOOLS, SUBAGENT_PROMPT_TOOLS, subagentArguments, subagentOutputLength } from '../diagnostics/subagent-log';
import type { DenyOpenReason, PermissionAnswer } from '../permissions/types';
import type { CopilotSession, SkillInvocation, TodoItem } from '../ports/copilot-session';
import type { AgentDefinition, PluginTool, SessionOptions, SessionSkillSource } from '../ports/copilot-runtime';
import type { SkillRegistry } from '../skills/registry';
import { sessionSkills, skillsFor } from '../skills/session-skills';
import { RuntimeNotRunning, abortError, isRuntimeNotRunning } from '../runtime/state';
import type { TurnEvent } from '../turn/events';
import { defaultTimers, runTurn, type RunTurnOptions, type TurnResult } from '../turn/run-turn';
import { SentNotes, type SentNote, type SentNotesView } from '../vault-context/sent-notes';
import type { InstructionChanges } from './instruction-changes';
import type { InstructionNoteEntry, InstructionNotes, InstructionSets } from './instruction-notes';
import { rewindResult } from './message-edit';
import { TodoTracker } from './todos';

/**
 * Builds a turn's prompt once its Copilot session is known (vault-context,
 * design.md Decision 4): `sent` tells what the session already holds of each
 * note. `notes` are the notes the prompt sends in full; they are recorded
 * when the CLI confirms the prompt.
 */
export type PromptBuilder = (session: { id: string; sent: SentNotesView }) => { text: string; notes: readonly SentNote[]; skill?: SkillInvocation };

/** Tells the agent that notes are Obsidian Flavored Markdown (obsidian-markdown-guidance); goes before the link sentence in both chat system messages. */
export const CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION =
  'Notes in this vault are Obsidian Flavored Markdown, not GitHub or plain Markdown, for everything you write into a note and for note content in a reply. Write a note\'s text as it should be saved, never wrapped in a ```markdown fence. '
  + 'Properties go in YAML frontmatter at the very top, between --- lines; tags and aliases are lists. Tags are #tag or #parent/child, without spaces. '
  + 'Embed with ![[Projects/Plan]], ![[Projects/Plan#Goals]] or ![[image.png]]. Callouts are > [!note] Title (or tip, warning, info; a - after the type folds it). '
  + 'Where they fit, use ==highlight==, %%comment%%, ^block-id at a block\'s end, $math$ or $$math$$, ```mermaid, - [ ] tasks, [^1] footnotes. When editing, keep the note\'s conventions: frontmatter keys, tag style, heading levels.';

/**
 * Asks the agent to write every note it mentions as its full-folder wikilink (note-link-guidance, Decision 4);
 * ends both chat system messages and the Notes Explorer's prompt. Unconditional, one example.
 */
export const CHAT_NOTE_LINKS_INSTRUCTION =
  'Write every note you mention, anywhere in your reply, as an Obsidian wikilink with its full path from the vault root and without .md, exactly as the vault tools give it: [[Projects/Plan]], never Projects/Plan.md, `Projects/Plan.md` or a bare note name, and never inside backticks or code. '
  + 'To link a heading, write [[Projects/Plan#Goals]] with the heading text exactly as written in the note: no #-slug, no lower-casing, no hyphens. To link a block, write [[Projects/Plan#^block-id]]. For other link text, write [[Projects/Plan|shown text]], but not inside a table. '
  + 'Never write Markdown links such as [text](#anchor) or [text](Plan.md) for notes. Link a heading or block only when you have seen it in the note\'s text. Folders are not notes: write them as paths.';

/**
 * The line added to every chat prompt through the SDK's `onUserPromptSubmitted` hook (note-link-guidance, Decisions 4 and 5);
 * it repeats the first sentence of the rule in short and holds the same example link.
 */
export const CHAT_NOTE_LINKS_REMINDER =
  'Reminder: write every note you mention as its wikilink from the vault tools, e.g. [[Projects/Plan]], never as a path or in backticks.';

export const CHAT_SYSTEM_MESSAGE = 'You are a helpful AI assistant integrated into Obsidian. When helping users with their documents, provide suggestions, explanations, and content they can use. Never attempt to create, modify, or save files yourself - only provide the content or suggestions. If the user asks you to make changes to their document, provide the modified content that they can review and apply. ' + CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION + ' ' + CHAT_NOTE_LINKS_INSTRUCTION;

/** The system message while "Agents can change notes" is on (design.md of vault-write-tools, Decision 9; vault-write-toggle, Decision 4; write-without-card, Decision 7). */
export const CHAT_SYSTEM_MESSAGE_READ_WRITE = 'You are a helpful AI assistant integrated into Obsidian. You can read, list and search the user\'s Markdown notes with the vault tools. '
  + 'You may change notes only with vault_create_note, vault_edit_note, vault_append_note and vault_move_note. Each change applies at once; the user reviews the changed notes afterwards and may decline them. '
  + 'Never claim a change was made unless the tool reported success. Do not create, modify or save files any other way. '
  + 'Read a note before you edit it and copy old_text exactly from it. If a change is refused, do not repeat it unchanged: '
  + 'read the note again, or tell the user what happened. When the user wants content rather than a change to a note, give it in your reply. '
  + CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION + ' '
  + CHAT_NOTE_LINKS_INSTRUCTION;

/** The system message while "Agents can change notes" is off: the vault read tools only (vault-write-toggle, Decision 4). */
export const CHAT_SYSTEM_MESSAGE_READ_ONLY = 'You are a helpful AI assistant integrated into Obsidian. You can read, list and search the user\'s Markdown notes with the vault tools (vault_read_note, vault_list_folder, vault_search_notes); use them to find and read the notes the user refers to. '
  + 'When helping users with their documents, provide suggestions, explanations, and content they can use. Never attempt to create, modify, or save files yourself - only provide the content or suggestions. '
  + 'If the user asks you to make changes to their document, provide the modified content that they can review and apply. '
  + CHAT_OBSIDIAN_MARKDOWN_INSTRUCTION + ' '
  + CHAT_NOTE_LINKS_INSTRUCTION;

/** A new chat session's system message for the "Agents can change notes" setting (chat-session). */
export function chatSystemMessage(writesOn: boolean): string {
  return writesOn ? CHAT_SYSTEM_MESSAGE_READ_WRITE : CHAT_SYSTEM_MESSAGE_READ_ONLY;
}

/** Which chat system message a session got, for the debug line: never its text (obsidian-markdown-guidance). */
export function systemMessageKind(message: string): 'read-write' | 'read-only' | 'other' {
  if (message === CHAT_SYSTEM_MESSAGE_READ_WRITE) return 'read-write';
  if (message === CHAT_SYSTEM_MESSAGE_READ_ONLY) return 'read-only';
  return 'other';
}

/**
 * Built-in sub-agents every chat session hides (notes-explorer-agent, Decision 4; ADR 0024):
 * `explore` has no tool the chat filter offers, with note changes on or off.
 */
export const CHAT_HIDDEN_BUILTIN_AGENTS: readonly string[] = Object.freeze(['explore']);

/** What the debug lines show instead of a plugin tool's arguments and output: they hold note text and queries. */
export const PLUGIN_TOOL_CONTENT_NOT_LOGGED = '[plugin tool: not logged]';

// The sub-agent shaping lives in diagnostics, shared with the permission broker's debug line (vault-write-tools, manual check 11).
export { SUBAGENT_OUTPUT_TOOLS, SUBAGENT_PROMPT_TOOLS, subagentArguments, subagentOutputLength } from '../diagnostics/subagent-log';

/** Tool output logged at debug is cut here. */
export const LOGGED_OUTPUT_MAX = 2_048;

/** Notes for the agent that reach a conversation's next turn as additional context (turn-review: declined notes). */
export interface TurnNotes {
  /** A write's tool call runs in this conversation and turn (`tool-start` and `permission-request`). */
  bind(toolCallId: string, conversationId: string, turn: string): void;
  /** The conversation's notes as one block, or null; taking clears them. */
  take(conversationId: string): string | null;
  /** A taken block that the hook never took goes back to the front of the queue. */
  putBack(conversationId: string, block: string): void;
}

/** The part of the runtime manager chat uses (runtime-connection). */
export interface ChatRuntime {
  /** Waits while Copilot is starting; rejects with RuntimeNotRunning, or an AbortError when `signal` aborts. */
  createSession(options: SessionOptions, signal?: AbortSignal): Promise<CopilotSession>;
  /** Resumes a recorded session (conversation-resume); waits and fails like createSession. */
  resumeSession(sessionId: string, options: SessionOptions, signal?: AbortSignal): Promise<CopilotSession>;
  /** Counts a running turn, so a settings restart waits for it. */
  beginActivity(): () => void;
}

export interface ChatSessionManagerOptions extends Pick<RunTurnOptions, 'inactivityMs' | 'abortConfirmMs' | 'timers'> {
  now?: () => number;
  /** A conversation's todo list changed: the new list, or null when it is unavailable for the session. */
  onTodos?: (threadId: string, items: TodoItem[] | null) => void;
  /**
   * The plugin tools for a new chat session (vault-tools, ADR 0022); called per new or resumed session with the
   * selected note agent's folders, none for "Chat" (agent-scopes). Default: none.
   */
  tools?: (agent?: AgentFolderEntries) => readonly PluginTool[];
  /**
   * A selected note agent's effective folders (agent-folders-hint), read when a session opens; the agent is told them
   * in its prompt. Default: no line.
   */
  agentFolders?: (agent: AgentFolderEntries) => AgentFolders;
  /** The sub-agents for a new chat session (ADR 0024); called per new session. Default: none. */
  agents?: () => readonly AgentDefinition[];
  /**
   * Resolves when the agent notes are read as they are now (custom-agents), with the number of invalid ones;
   * awaited with the instruction notes before a session opens or resumes, and never rejects. Default: nothing to wait for, 0.
   */
  agentsSettled?: () => Promise<{ invalid: number }>;
  /**
   * The built-in tool names the chat filter offers (custom-agents, design.md Q6). When set, each sub-agent's tools are
   * intersected per session with the session's plugin tools and these, and what is removed goes into the "Session created" line.
   * Default: the agents' tools are passed as they are.
   */
  agentBuiltinTools?: ReadonlySet<string>;
  /**
   * The skill notes (vault-skills): a new or resumed chat session gets the selected agent's valid skills, waited for
   * like the agent notes. Default: none, so a session has no skills from skill notes.
   */
  skills?: Pick<SkillRegistry, 'snapshot' | 'read' | 'settled'>;
  /**
   * Subscribes to changes of the skill notes (vault-skills, design.md D8): the open sessions then reload their
   * skills. Returns the unsubscribe function. Default: no reload.
   */
  skillsChanged?: (listener: () => void) => () => void;
  /** The system message for a new chat session; called per new session. Default: CHAT_SYSTEM_MESSAGE. */
  systemMessage?: () => string;
  /**
   * The user's standing instructions as notes (instruction-notes), read once per session create or resume;
   * never rejects. Called after the agent is resolved with the selected agent (`chat` or a note agent's name) and
   * every valid note agent's name; gives the selected agent's set and one set per note agent
   * (instruction-applies-to). Default: none.
   */
  instructions?: (request: { selected: string; agents: readonly string[] }) => Promise<InstructionSets>;
  /** A session was created or resumed with notes left out over the budget: those notes, once per session. */
  onInstructionsLeftOut?: (threadId: string, notes: InstructionNoteEntry[]) => void;
  /** Keeps the markers of notes changed since a session started: a record per open session (instruction-notes). */
  instructionChanges?: InstructionChanges;
  /** The line added to every chat prompt (note-link-guidance); called per new or resumed session. Default: CHAT_NOTE_LINKS_REMINDER; null or empty: none. */
  linkReminder?: () => string | null;
  /** Declined notes for the agent (turn-review, Decision 7); none by default. */
  turnNotes?: TurnNotes;
  /** A new Copilot session started for a conversation (conversation-store, Decision 8): the store records its id. */
  onSessionCreated?: (threadId: string, sessionId: string) => void;
  /** A session was created or resumed and its instruction notes are known (instruction-notes): the chat's row shows them. */
  onInstructionNotes?: (threadId: string) => void;
  /**
   * The agent notes as they are now (agent-picker): a conversation's selected agent is resolved against them each time
   * a session opens. Without it every conversation runs with "Chat".
   */
  agentSnapshot?: () => SelectionSnapshot;
  /** The model catalog's ids, null while unknown (agent-picker: an agent's `model` rule). Default: unknown. */
  models?: () => readonly string[] | null;
  /** A selected agent was gone or invalid when a session opened: the conversation is "Chat" again; the view shows the notice and saves. */
  onAgentFallback?: (thread: ChatThread, agent: string, reason: FallbackReason) => void;
  /** The session manager changed a conversation's stored fields (its agent session marker, its model or its agent): save it. */
  onThreadChanged?: (thread: ChatThread) => void;
  /** The `custom-agents` Log for the fallback and the agent model lines. Default: the manager's own log. */
  agentLog?: Log;
}

/** What a session opens with for the conversation's agent (agent-picker). */
/** Per note agent whose prompt got notes: the notes it carries and those its set left out; nothing without any. */
function agentNotesLine(sets: InstructionSets | null): { agentNotes?: Record<string, { notes: string[]; leftOut: string[] }> } {
  const result: Record<string, { notes: string[]; leftOut: string[] }> = {};
  for (const [name, set] of Object.entries(sets?.agents ?? {})) {
    if (!set.agentText) continue;
    result[name] = { notes: set.agentPaths ?? [], leftOut: set.notes.filter((n) => n.status === 'left-out').map((n) => n.path) };
  }
  return Object.keys(result).length > 0 ? { agentNotes: result } : {};
}

interface AgentAtOpen {
  /** The note agent's name; undefined is "Chat". */
  name?: string;
  /** The conversation's model or marker changed while resolving: save it. */
  changed: boolean;
  /** The selected agent's `model` is dropped from its definition (not offered, or the catalog is unknown). */
  stripModel: boolean;
  /** The selected note agent's folders; absent for "Chat". */
  folders?: AgentFolderEntries;
  /** The selected note agent's `kinetic-skills`; absent or null is every skill. */
  skills?: string[] | null;
}

/** What an edit's rewind came to (message-edit, design.md Decision 5). */
export type RewindOutcome =
  | { kind: 'rewound'; eventsRemoved?: number; cleanupWarning?: string }
  | { kind: 'failed'; reason: string }
  /** The conversation's last session cannot be resumed: the edit continues as a reset. */
  | { kind: 'not-resumable' };

/** What the agent notes were when a session opened (custom-agents): the invalid count and the tools the session's filter removed per agent. */
interface AgentsAtOpen {
  invalid: number;
  removed: Record<string, string[]>;
  /** The number of the selected note agent's folder entries, `all` where it names none; absent for "Chat". */
  folders?: { read: number | 'all'; write: number | 'all' };
  /** Whether the selected note agent was told its folders; absent for "Chat". */
  foldersLine?: boolean;
  /** The number of the selected note agent's search scopes; absent without any (agent-search-scopes). */
  searchScopes?: number;
}

/** `all` for no entries (no narrowing), else their number: counts only, never a folder. */
const folderCount = (entries: readonly string[] | null): number | 'all' => entries?.length || 'all';

/** The selected agent's scope count for its session lines: a number only, never a name. */
const searchScopeCount = (agent: AgentAtOpen): { searchScopes?: number } => (agent.folders?.search?.length ? { searchScopes: agent.folders.search.length } : {});

/** The scope count as the field of a session line, absent without scopes. */
const searchScopeLine = ({ searchScopes }: { searchScopes?: number }): { agentSearchScopes?: number } => (searchScopes ? { agentSearchScopes: searchScopes } : {});

/** The number of skills a resumed session got, for its info line: a count only. */
const skillCount = (options: SessionOptions): { skills?: number } => (options.skills ? { skills: options.skills.list().length } : {});

/** A save fires several vault events: one skill reload per burst (vault-skills, design.md D8). */
export const SKILL_RELOAD_DEBOUNCE_MS = 500;

/** The name the session lines give "Chat". */
const CHAT_AGENT = 'chat';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export class ChatSessionManager {
  private readonly activeSessions = new Map<string, CopilotSession>();
  private readonly todoTrackers = new Map<string, TodoTracker>();
  /** The hidden todo rows per conversation, for one Copilot session; in memory, kept when the session closes (todo-list-scope D4). */
  private readonly hiddenTodos = new Map<string, { sessionId: string; ids: Set<string> }>();
  /** The plugin tool names each session was created with: their arguments and output are not logged. */
  private readonly pluginToolNames = new Map<string, ReadonlySet<string>>();
  /** The instruction notes each open session got, for the chat's "Instructions:" row (instruction-notes); paths, sizes and statuses only. */
  private readonly sessionNotes = new Map<string, readonly InstructionNoteEntry[]>();
  /** Conversations whose next session is created, not resumed: their session was dropped (conversation-resume, Decision 4). */
  private readonly fresh = new Set<string>();
  /** A conversation's session disconnect still running (Decision 6). */
  private readonly closing = new Map<string, Promise<void>>();
  /** Conversations with a turn running in this manager (message-edit: a rewind is refused then). */
  private readonly running = new Set<string>();
  /** What each Copilot session last received of each note (vault-context, Decision 4); in memory only. */
  private readonly sentNotes = new SentNotes();
  /** Declined notes staged for a thread's running turn, until the prompt hook takes them (turn-review, Decision 7). */
  private readonly staged = new Map<string, string>();
  /** Counts turns before their `user-turn` event gives the turn its key. */
  private localTurns = 0;
  private readonly now: () => number;
  /** The pending debounce of a skill change, if any. */
  private skillTimer: { handle: unknown } | null = null;
  /** Conversations whose skills changed while their turn ran: reloaded when it ends. */
  private readonly reloadDue = new Set<string>();
  /** A conversation's running skill reload; its next turn sends after it. */
  private readonly reloading = new Map<string, Promise<void>>();
  private readonly offSkills: (() => void) | undefined;

  /**
   * @param runtime the current runtime, or null while there is none (after unload).
   * @param log the chat-session Log (diagnostics-logging).
   */
  constructor(
    private readonly runtime: () => ChatRuntime | null,
    private readonly log: Log,
    private readonly options: ChatSessionManagerOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.offSkills = options.skillsChanged?.(() => this.scheduleSkillReload());
  }

  private get timers() {
    return this.options.timers ?? defaultTimers;
  }

  /** Stops following the skill notes (the view closed). */
  dispose(): void {
    this.offSkills?.();
    this.cancelSkillTimer();
    this.reloadDue.clear();
  }

  private cancelSkillTimer(): void {
    if (this.skillTimer) this.timers.clearTimeout(this.skillTimer.handle);
    this.skillTimer = null;
  }

  private scheduleSkillReload(): void {
    this.cancelSkillTimer();
    this.skillTimer = { handle: this.timers.setTimeout(() => this.reloadAllSkills(), SKILL_RELOAD_DEBOUNCE_MS) };
  }

  /** Reloads every open session; one whose turn runs gets its reload when the turn ends. */
  private reloadAllSkills(): void {
    this.cancelSkillTimer();
    // Also a turn still opening its session: it may have listed the skills before the change.
    for (const threadId of this.running) this.reloadDue.add(threadId);
    const idle = [...this.activeSessions].filter(([threadId]) => !this.running.has(threadId));
    if (idle.length === 0) return;
    this.log.debug('Skills reloaded in sessions', { sessions: idle.length, cause: 'skill notes changed' });
    for (const [threadId, session] of idle) this.reloadSkills(threadId, session);
  }

  private reloadSkills(threadId: string, session: CopilotSession): void {
    const reload = Promise.resolve()
      .then(() => session.reloadSkills())
      .catch((error: unknown) => {
        this.log.warn('Skills reload failed', { conversation: threadId, session: session.id }, error);
      })
      .then(() => {
        if (this.reloading.get(threadId) === reload) this.reloading.delete(threadId);
      });
    this.reloading.set(threadId, reload);
  }

  /** The reload a conversation's turn left due, now that the turn has ended. */
  private reloadAfterTurn(threadId: string): void {
    if (!this.reloadDue.delete(threadId)) return;
    const session = this.activeSessions.get(threadId);
    if (!session) return;
    this.log.debug('Skills reloaded in sessions', { sessions: 1, cause: 'turn ended' });
    this.reloadSkills(threadId, session);
  }

  /**
   * Get, resume or create a Copilot session for a thread (conversation-resume,
   * design.md Decision 1). Waits while Copilot is starting; rejects with
   * RuntimeNotRunning when it isn't running, and with an AbortError when
   * `signal` aborts the wait. Other failures resolve to null.
   */
  async getOrCreateSession(thread: ChatThread, signal?: AbortSignal): Promise<CopilotSession | null> {
    return (await this.openSession(thread, signal))?.session ?? null;
  }

  /**
   * The open session, else the resumed last one, else a new one. `resumed` when this call resumed the session,
   * `notResumed` when a resume fell back to a new session (resume-dividers, design.md Decision 1).
   */
  private async openSession(thread: ChatThread, signal?: AbortSignal): Promise<OpenedSession | null> {
    const existing = this.activeSessions.get(thread.id);
    if (existing) return { session: existing, resumed: false, notResumed: false };

    const runtime = this.runtime();
    if (!runtime) throw new RuntimeNotRunning({ status: 'stopped' });

    // A session still disconnecting is resumed only once it is closed (Decision 6).
    const closing = this.closing.get(thread.id);
    if (closing) {
      await closing;
      const opened = this.activeSessions.get(thread.id);
      if (opened) return { session: opened, resumed: false, notResumed: false };
    }

    const invalidAgents = await this.settleAgents(signal);
    if (this.options.skills) await this.settleSkills(signal);
    // A session dropped after an unconfirmed cancel may still be busy: not resumed in this view (Decision 4).
    const ids = thread.sessionIds ?? [];
    // An edit that reset Copilot's memory marks the conversation: its next session is a new one (message-edit, Decision 6).
    const resetByEdit = thread.newSessionNext === true;
    const lastId = this.fresh.has(thread.id) || resetByEdit ? undefined : ids[ids.length - 1];
    const agent = this.resolveAgent(thread);
    // The instructions are read once the agent is resolved: a fall back to Chat gets Chat's set (instruction-applies-to).
    const sets = await this.readInstructions(agent, signal);
    const instructions = sets?.selected ?? null;
    const { options, agentToolsRemoved, foldersLine } = this.sessionOptions(thread, sets, agent, lastId);
    const agentState: AgentsAtOpen = {
      invalid: invalidAgents, removed: agentToolsRemoved, foldersLine,
      ...(agent.folders ? { folders: { read: folderCount(agent.folders.read), write: folderCount(agent.folders.write) } } : {}),
      ...searchScopeCount(agent),
    };
    // The reply starts with the "earlier turns" divider when messages precede the turn's own user message and reply,
    // which the chat adds before it sends.
    let notResumed = resetByEdit && ownMessages(thread).length > 2;
    if (lastId) {
      try {
        const session = await runtime.resumeSession(lastId, options, signal);
        this.register(thread, session, options, true, sets, agentState);
        this.log.info('Session resumed', { conversation: thread.id, session: lastId, model: thread.model, selectedAgent: options.selectedAgent ?? CHAT_AGENT, ...(agentState.folders ? { agentFolders: agentState.folders } : {}), ...searchScopeLine(agentState), ...skillCount(options) });
        // A note agent ran in this session: the next "Chat" resume of it deselects (ADR 0044).
        if (agent.name !== undefined && thread.agentSession !== lastId) {
          thread.agentSession = lastId;
          agent.changed = true;
        }
        this.saveIfChanged(thread, agent);
        // A list the session still has shows again (Decision 7).
        void this.todoTrackers.get(thread.id)?.changed();
        return { session, resumed: true, notResumed: false };
      } catch (error) {
        if (isRuntimeNotRunning(error) || isAbortError(error)) throw error;
        this.log.warn('Session could not be resumed; starting a new one', { conversation: thread.id, session: lastId }, error);
        notResumed = true;
      }
    }

    try {
      // Only a resume deselects.
      const createOptions: SessionOptions = { ...options };
      delete createOptions.deselectAgent;
      const session = await runtime.createSession(createOptions, signal);
      this.register(thread, session, createOptions, false, sets, agentState);
      this.fresh.delete(thread.id);
      // The marker follows the new session: set when a note agent starts it, removed when "Chat" does (ADR 0044).
      if (agent.name !== undefined) {
        if (thread.agentSession !== session.id) { thread.agentSession = session.id; agent.changed = true; }
      } else if (thread.agentSession !== undefined) {
        delete thread.agentSession;
        agent.changed = true;
      }
      this.options.onSessionCreated?.(thread.id, session.id);
      this.saveIfChanged(thread, agent);
      return { session, resumed: false, notResumed };
    } catch (error) {
      if (isRuntimeNotRunning(error) || isAbortError(error)) throw error;
      this.log.error('Failed to create Copilot session:', error);
      return null;
    }
  }

  /**
   * Resolves the conversation's selected agent against the agent notes as they are now (agent-picker, design.md Q1, Q6):
   * a gone or invalid one makes the conversation "Chat" again (once, with the callback and a warn line); an offered
   * `model` of the agent becomes the conversation's model; one not offered, or any while the catalog is unknown, is
   * dropped from the selected agent's definition.
   */
  private resolveAgent(thread: ChatThread): AgentAtOpen {
    const snapshot = this.options.agentSnapshot?.();
    const result: AgentAtOpen = { changed: false, stripModel: false };
    if (!snapshot) return result;
    const agentLog = this.options.agentLog ?? this.log;
    const stored = thread.agent;
    const resolution = resolveSelection(stored, snapshot);
    if (resolution.fallback !== undefined && stored !== undefined) {
      delete thread.agent;
      result.changed = true;
      agentLog.warn('Selected agent falls back to Chat', { conversation: thread.id, agent: stored, reason: resolution.fallback });
      this.options.onAgentFallback?.(thread, stored, resolution.fallback);
    }
    const definition = resolution.agent.definition;
    if (!definition) return result;
    result.name = definition.name;
    result.skills = resolution.agent.skills;
    const { folders } = resolution.agent;
    const { search } = resolution.agent;
    if (folders) result.folders = { name: definition.name, ...folders, ...(search?.length ? { search } : {}) };
    const rule = agentModel(definition, this.options.models?.() ?? null);
    if ('locked' in rule) {
      if (thread.model !== rule.locked) {
        thread.model = rule.locked;
        result.changed = true;
      }
    } else if ('notOffered' in rule) {
      agentLog.warn('Agent model not offered', { agent: definition.name, model: rule.notOffered });
      result.stripModel = true;
    } else if (definition.model !== undefined) {
      result.stripModel = true;
    }
    return result;
  }

  private saveIfChanged(thread: ChatThread, agent: AgentAtOpen): void {
    if (!agent.changed) return;
    agent.changed = false;
    this.options.onThreadChanged?.(thread);
  }

  /** Reads the instruction notes for a session about to be opened; an aborted turn opens none (instruction-notes). */
  private async readInstructions(agent: AgentAtOpen, signal?: AbortSignal): Promise<InstructionSets | null> {
    if (!this.options.instructions) return null;
    const valid = this.options.agentSnapshot?.().valid.map((entry) => entry.definition.name) ?? [];
    const sets = await this.options.instructions({ selected: agent.name ?? CHAT_AGENT, agents: valid });
    if (signal?.aborted) throw abortError();
    return sets;
  }

  /** Waits for the agent notes to be read (custom-agents) and gives the number of invalid ones; an aborted turn opens none. */
  private async settleAgents(signal?: AbortSignal): Promise<number> {
    if (!this.options.agentsSettled) return 0;
    let invalid = 0;
    try {
      invalid = (await this.options.agentsSettled()).invalid;
    } catch (error) {
      this.log.warn('Agent notes could not be awaited', error);
    }
    if (signal?.aborted) throw abortError();
    return invalid;
  }

  /** Waits for the skill notes to be read (vault-skills); an aborted turn opens none. */
  private async settleSkills(signal?: AbortSignal): Promise<void> {
    try {
      await this.options.skills!.settled();
    } catch (error) {
      this.log.warn('Skill notes could not be awaited', error);
    }
    if (signal?.aborted) throw abortError();
  }

  /** The agent's skills for a session about to open; names it lists that no skill has are warned about (vault-skills). */
  private skillSource(agent: AgentAtOpen): SessionSkillSource | undefined {
    const registry = this.options.skills;
    if (!registry) return undefined;
    const log = this.options.agentLog ?? this.log;
    for (const skill of skillsFor(agent, registry.snapshot().valid).unknown) log.warn('Agent skill not found', { agent: agent.name, skill });
    return sessionSkills(registry, agent, log);
  }

  /**
   * The options of a new or resumed chat session. Streaming, the denied tools and the working directory
   * (ADR 0009) are set by the runtime. Tools, sub-agents and system message are read per session, so a
   * settings change applies to the next session, resumed or new.
   */
  private sessionOptions(thread: ChatThread, sets: InstructionSets | null, agent: AgentAtOpen, resumeId?: string): { options: SessionOptions; agentToolsRemoved: Record<string, string[]>; foldersLine?: boolean } {
    const tools = this.options.tools?.(agent.folders) ?? [];
    const limited = this.limitAgentTools(this.options.agents?.() ?? [], tools);
    const agentToolsRemoved = limited.removed;
    // The selected agent runs without its `model` when that is not offered (agent-picker, Q6); the others keep theirs for delegation.
    // The selected agent is also told its folders (agent-folders-hint): the line ends its own prompt only.
    const foldersLine = this.folderLine(agent, limited.agents, tools);
    // Each note agent's own instruction notes are appended to its prompt (instruction-applies-to, D8), before the folders line.
    const instructions = sets?.selected ?? null;
    const agents = limited.agents.map((candidate) => {
      const own = sets?.agents[candidate.name]?.agentText;
      const selected = candidate.name === agent.name;
      if (!own && !selected) return candidate;
      const changed: AgentDefinition = { ...candidate };
      if (own) changed.prompt = `${changed.prompt}\n\n${own}`;
      if (selected && agent.stripModel) delete changed.model;
      if (selected && foldersLine !== null) changed.prompt = `${changed.prompt}\n\n${foldersLine}`;
      return changed;
    });
    // A "Chat" resume of the session that ran a note agent deselects it (ADR 0044); any other "Chat" resume asks nothing.
    const deselect = agent.name === undefined && resumeId !== undefined && thread.agentSession === resumeId;
    const hiddenBuiltinAgents = CHAT_HIDDEN_BUILTIN_AGENTS;
    const systemMessage = this.options.systemMessage?.() ?? CHAT_SYSTEM_MESSAGE;
    const linkReminder = this.options.linkReminder ? this.options.linkReminder() : CHAT_NOTE_LINKS_REMINDER;
    // The hook takes the block staged for the turn, once (turn-review, Decision 7); the prompt itself stays the user's text.
    const promptContext = this.options.turnNotes ? () => this.takeStaged(thread.id) : undefined;
    const skills = this.skillSource(agent);
    return { options: { kind: 'chat', model: thread.model, systemMessage, ...(instructions?.text ? { instructions: instructions.text } : {}), ...(skills ? { skills } : {}), tools, agents, hiddenBuiltinAgents, ...(agent.name !== undefined ? { selectedAgent: agent.name } : {}), ...(deselect ? { deselectAgent: true as const } : {}), ...(linkReminder ? { linkReminder } : {}), ...(promptContext ? { promptContext } : {}) }, agentToolsRemoved, ...(agent.name !== undefined ? { foldersLine: foldersLine !== null } : {}) };
  }

  /** The selected note agent's folder line, or null: no folders, no `agentFolders` option, or nothing to say. */
  private folderLine(agent: AgentAtOpen, agents: readonly AgentDefinition[], tools: readonly PluginTool[]): string | null {
    const entries = agent.folders;
    if (!entries || !this.options.agentFolders || (entries.read?.length ?? 0) + (entries.write?.length ?? 0) === 0) return null;
    const definition = agents.find((candidate) => candidate.name === agent.name);
    if (!definition) return null;
    const canWrite = tools.some((tool) => tool.access === 'write' && definition.tools.includes(tool.name));
    return agentFoldersLine(this.options.agentFolders(entries), canWrite);
  }

  /**
   * Keeps each sub-agent to the tools this session offers (custom-agents, design.md Q6): its plugin tools (without
   * the write tools while "Agents can change notes" is off) and the chat filter's built-ins. An agent left with none
   * keeps an empty list, never a missing one (ADR 0024). Without `agentBuiltinTools` the agents pass unchanged.
   */
  private limitAgentTools(agents: readonly AgentDefinition[], tools: readonly PluginTool[]): { agents: readonly AgentDefinition[]; removed: Record<string, string[]> } {
    const builtins = this.options.agentBuiltinTools;
    if (!builtins) return { agents, removed: {} };
    const offered = new Set([...tools.map((tool) => tool.name), ...builtins]);
    const removed: Record<string, string[]> = {};
    const limited = agents.map((agent) => {
      const gone = agent.tools.filter((tool) => !offered.has(tool));
      if (gone.length === 0) return agent;
      removed[agent.name] = gone;
      return { ...agent, tools: agent.tools.filter((tool) => offered.has(tool)) };
    });
    return { agents: limited, removed };
  }

  /** Keeps an opened session for its thread, with its todo tracker and plugin tool names, and logs it at debug. */
  private register(thread: ChatThread, session: CopilotSession, options: SessionOptions, resumed: boolean, sets: InstructionSets | null, agentState: AgentsAtOpen): void {
    const instructions = sets?.selected ?? null;
    const tools = options.tools ?? [];
    const agents = options.agents ?? [];
    const systemMessage = options.systemMessage ?? '';
    this.activeSessions.set(thread.id, session);
    this.pluginToolNames.set(thread.id, new Set(tools.map((tool) => tool.name)));
    this.log.debug('Session created', {
      conversation: thread.id, model: thread.model, systemMessage: systemMessageKind(systemMessage), systemMessageLength: systemMessage.length,
      tools: tools.length, agents: agents.map((agent) => agent.name), selectedAgent: options.selectedAgent ?? CHAT_AGENT, invalidAgents: agentState.invalid,
      ...(agentState.folders ? { agentFolders: agentState.folders } : {}),
      // A boolean, never the line or a folder.
      ...(agentState.foldersLine !== undefined ? { agentFoldersLine: agentState.foldersLine } : {}),
      ...searchScopeLine(agentState),
      // Skill names only, never a skill's text or description.
      ...(options.skills ? { skills: options.skills.list().map((skill) => skill.name) } : {}),
      // Names and tool names only, never an agent's prompt or description.
      ...(Object.keys(agentState.removed).length > 0 ? { agentToolsRemoved: agentState.removed } : {}),
      hiddenBuiltinAgents: [...(options.hiddenBuiltinAgents ?? [])],
      // By route and length, never the text.
      instructions: instructions?.text ? 'organization-text' : 'none',
      instructionNotes: (instructions?.notes ?? []).map(({ path, size, status }) => ({ path, size, status })),
      // Paths only, never a note's text (instruction-applies-to).
      ...(instructions?.otherAgents ? { otherAgents: instructions.otherAgents } : {}),
      ...agentNotesLine(sets),
      ...(resumed ? { resumed: true } : {}),
    });
    let hidden = this.hiddenTodos.get(thread.id);
    // Another session has its own todo table, whose ids may repeat the old ones.
    if (!hidden || hidden.sessionId !== session.id) {
      hidden = { sessionId: session.id, ids: new Set() };
      this.hiddenTodos.set(thread.id, hidden);
    }
    const tracker = new TodoTracker(session, this.log, (items) => this.options.onTodos?.(thread.id, items), this.now, hidden.ids);
    // A resumed session still has its list: a finished one is hidden at its first read.
    if (resumed) tracker.sweep('reopen');
    this.todoTrackers.set(thread.id, tracker);
    this.sessionNotes.set(thread.id, instructions?.notes ?? []);
    this.options.instructionChanges?.begin(thread.id, instructions?.notes ?? []);
    const leftOut = (instructions?.notes ?? []).filter((note) => note.status === 'left-out');
    if (leftOut.length > 0) this.options.onInstructionsLeftOut?.(thread.id, leftOut);
    this.options.onInstructionNotes?.(thread.id);
  }

  /**
   * Run one turn in the thread's session. Events reach onEvent only while the
   * turn runs; aborting the signal cancels the turn on the CLI.
   */
  async sendMessage(
    thread: ChatThread,
    content: string | PromptBuilder,
    onEvent: (event: TurnEvent) => void,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    // A settings restart waits until this turn has ended.
    const endActivity = this.runtime()?.beginActivity() ?? (() => {});
    // A change still being debounced reaches the CLI before this turn's message does (D8).
    if (this.skillTimer) this.reloadAllSkills();
    this.running.add(thread.id);
    try {
      const opened = await this.openSession(thread, signal);
      if (!opened) {
        throw new Error('Failed to create session');
      }
      const { session } = opened;
      await this.reloading.get(thread.id);
      // The reply starts with a divider: resumed, or no earlier turns (resume-dividers, Decision 1).
      if (opened.resumed) onEvent({ type: 'session-resumed', at: this.now() });
      if (opened.notResumed) onEvent({ type: 'session-not-resumed', at: this.now() });
      const tracker = this.todoTrackers.get(thread.id);
      // The next prompt starts: a finished list goes (todo-list-scope D2).
      tracker?.sweep('turn-start');
      const stats = new TurnStats(this.pluginToolNames.get(thread.id) ?? new Set());
      const started = this.now();
      this.log.info('Turn started', { thread: thread.id, model: thread.model });

      // Declined notes queued until now (also during an earlier turn) are staged for this turn's hook, once.
      const turnNotes = this.options.turnNotes;
      const block = turnNotes?.take(thread.id) ?? null;
      if (block) this.staged.set(thread.id, block);
      let turnKey = `local-${++this.localTurns}`;
      // The prompt is built now that the session is known: what it holds decides what the context carries.
      const built: ReturnType<PromptBuilder> = typeof content === 'string' ? { text: content, notes: [] } : content({ id: session.id, sent: this.sentNotes });

      const result = await runTurn(session, built.text, {
        inactivityMs: this.options.inactivityMs,
        abortConfirmMs: this.options.abortConfirmMs,
        timers: this.options.timers,
        signal,
        ...(built.skill ? { skill: built.skill } : {}),
        onEvent: (event) => {
          stats.count(event, this.log);
          if ((event.type === 'tool-start' || event.type === 'permission-request') && event.toolCallId) turnNotes?.bind(event.toolCallId, thread.id, turnKey);
          if (event.type === 'todos-changed') void tracker?.changed();
          // The CLI holds the prompt now: the session holds the notes it sent in full (Decision 4).
          if (event.type === 'user-turn') {
            this.sentNotes.record(session.id, built.notes);
            turnKey = event.eventId;
          }
          // A compacted conversation may no longer hold them.
          if (event.type === 'compaction' && event.phase === 'end') this.sentNotes.forgetSession(session.id);
          if (event.type === 'user-turn') {
            // Only the manager knows which session runs the turn (message-edit, Decision 2); the event id only is logged.
            this.log.debug('User turn recorded', { conversation: thread.id, session: session.id, event: event.eventId });
            onEvent({ ...event, sessionId: session.id });
            return;
          }
          onEvent(event);
        },
      });

      this.logTurnEnd(result, this.now() - started, stats);
      // One more read at the end, when the list changed during the turn.
      if (stats.todosChanged && !result.runtimeLost) void tracker?.changed();

      // The CLI stopped unexpectedly: its sessions are gone, so forget this one
      // without disconnect(), which would wait on a dead connection.
      if (result.runtimeLost) {
        this.sentNotes.forgetSession(session.id);
        this.forget(thread.id);
      } else if (result.cancelConfirmed === false) {
        // The CLI did not confirm the end of the turn: the session may still be
        // busy, so the next message in this thread gets a new one.
        this.dropSession(thread.id);
      }
      return result;
    } finally {
      this.running.delete(thread.id);
      this.reloadAfterTurn(thread.id);
      this.putBackStaged(thread.id);
      endActivity();
    }
  }

  /** The block staged for the thread's running turn, once (the prompt hook's `promptContext`). */
  private takeStaged(threadId: string): string | null {
    const block = this.staged.get(threadId) ?? null;
    this.staged.delete(threadId);
    return block;
  }

  /** A block the hook never took (a CLI that stopped calling it, or a turn that failed before the prompt) waits for the next message. */
  private putBackStaged(threadId: string): void {
    const block = this.staged.get(threadId);
    if (block === undefined) return;
    this.staged.delete(threadId);
    this.options.turnNotes?.putBack(threadId, block);
    this.log.warn('Declined notes not delivered', { conversation: threadId });
  }

  /**
   * Has Copilot forget the turn that starts at `eventId` and every later one (message-edit, design.md Decision 5).
   * Uses the open session, else resumes the last recorded one (never creating one) and keeps it open. Counted as
   * activity. Rejects with RuntimeNotRunning, or an AbortError when `signal` aborts the wait.
   */
  async rewind(thread: ChatThread, eventId: string, signal?: AbortSignal): Promise<RewindOutcome> {
    if (this.running.has(thread.id)) return { kind: 'failed', reason: 'turn-running' };
    const endActivity = this.runtime()?.beginActivity() ?? (() => {});
    try {
      const session = await this.resumeForRewind(thread, signal);
      if (!session) return { kind: 'not-resumable' };
      let answer;
      try {
        answer = rewindResult(await session.rewindTo(eventId));
      } catch (error) {
        answer = rewindResult(error instanceof Error ? error : new Error(String(error)));
      }
      if (!answer.ok) {
        this.log.warn('Rewind failed', { conversation: thread.id, session: session.id, reason: answer.reason, ...(answer.error !== undefined ? { error: answer.error } : {}) });
        return { kind: 'failed', reason: answer.reason };
      }
      if (answer.cleanupWarning !== undefined) {
        this.log.warn('Rewind cleanup failed', { conversation: thread.id, session: session.id, outcome: answer.cleanupWarning, ...(answer.error !== undefined ? { error: answer.error } : {}) });
      }
      // The rewound turns may have held notes: the session is not known to hold them any more.
      this.sentNotes.forgetSession(session.id);
      return {
        kind: 'rewound',
        ...(answer.eventsRemoved !== undefined ? { eventsRemoved: answer.eventsRemoved } : {}),
        ...(answer.cleanupWarning !== undefined ? { cleanupWarning: answer.cleanupWarning } : {}),
      };
    } finally {
      endActivity();
    }
  }

  /** The open session, else the last recorded one resumed; null when there is none or the CLI cannot resume it. Never creates one. */
  private async resumeForRewind(thread: ChatThread, signal?: AbortSignal): Promise<CopilotSession | null> {
    const existing = this.activeSessions.get(thread.id);
    if (existing) return existing;
    const runtime = this.runtime();
    if (!runtime) throw new RuntimeNotRunning({ status: 'stopped' });
    const closing = this.closing.get(thread.id);
    if (closing) {
      await closing;
      const opened = this.activeSessions.get(thread.id);
      if (opened) return opened;
    }
    const ids = thread.sessionIds ?? [];
    const lastId = this.fresh.has(thread.id) ? undefined : ids[ids.length - 1];
    if (!lastId) return null;
    const invalidAgents = await this.settleAgents(signal);
    if (this.options.skills) await this.settleSkills(signal);
    const agent = this.resolveAgent(thread);
    const sets = await this.readInstructions(agent, signal);
    const { options, agentToolsRemoved, foldersLine } = this.sessionOptions(thread, sets, agent, lastId);
    try {
      const session = await runtime.resumeSession(lastId, options, signal);
      this.register(thread, session, options, true, sets, { invalid: invalidAgents, removed: agentToolsRemoved, foldersLine, ...searchScopeCount(agent) });
      this.log.info('Session resumed', { conversation: thread.id, session: lastId, model: thread.model, selectedAgent: options.selectedAgent ?? CHAT_AGENT, ...searchScopeLine(searchScopeCount(agent)), ...skillCount(options) });
      if (agent.name !== undefined && thread.agentSession !== lastId) {
        thread.agentSession = lastId;
        agent.changed = true;
      }
      this.saveIfChanged(thread, agent);
      void this.todoTrackers.get(thread.id)?.changed();
      return session;
    } catch (error) {
      if (isRuntimeNotRunning(error) || isAbortError(error)) throw error;
      this.log.warn('Session could not be resumed for a rewind', { conversation: thread.id, session: lastId }, error);
      return null;
    }
  }

  /** The thread's todo list as last read; empty when there is none or it is unavailable. */
  todos(threadId: string): TodoItem[] {
    return this.todoTrackers.get(threadId)?.current ?? [];
  }

  /** Waits for the thread's todo reads (tests). */
  async todosSettled(threadId: string): Promise<void> {
    await this.todoTrackers.get(threadId)?.settled();
  }

  private logTurnEnd(result: TurnResult, durationMs: number, stats: TurnStats): void {
    const parts = [
      result.runtimeLost ? 'stopped unexpectedly' : result.status,
      `${durationMs} ms`,
      plural(stats.tools, 'tool call', 'tool calls'),
      `${stats.denied} denied`,
    ];
    // Refused calls only when there are any (turn-end-fixes, Decision 3, Proposed).
    if (stats.refused) parts.push(`${stats.refused} refused`);
    if (stats.inputTokens || stats.outputTokens) parts.push(`tokens ${stats.inputTokens} in / ${stats.outputTokens} out`);
    this.log.info(`Turn ended: ${parts.join(', ')}`);
    this.log.debug('Turn events', { counts: stats.counts, dropped: stats.counts.activity ?? 0 });
  }

  /**
   * Forgets every session without disconnecting: the CLI they belonged to
   * stopped unexpectedly (runtime-crash-recovery, Decision 3).
   */
  forgetAllSessions(): void {
    this.sentNotes.forgetAll();
    this.reloading.clear();
    this.activeSessions.clear();
    this.todoTrackers.clear();
    this.pluginToolNames.clear();
    for (const id of this.sessionNotes.keys()) this.options.instructionChanges?.end(id);
    this.sessionNotes.clear();
  }

  private forget(threadId: string): void {
    this.reloading.delete(threadId);
    this.activeSessions.delete(threadId);
    this.todoTrackers.delete(threadId);
    this.pluginToolNames.delete(threadId);
    this.sessionNotes.delete(threadId);
    this.options.instructionChanges?.end(threadId);
  }

  /** The instruction notes the thread's open session got, or null without an open session (instruction-notes). */
  instructionNotesOf(threadId: string): readonly InstructionNoteEntry[] | null {
    return this.sessionNotes.get(threadId) ?? null;
  }

  /**
   * An edit reset Copilot's memory of the conversation (message-edit, Decision 6): drops its open session like an
   * unconfirmed cancel, and its next session is a new one even when no session is open here.
   */
  resetSession(threadId: string): void {
    const open = this.activeSessions.get(threadId);
    if (open) this.sentNotes.forgetSession(open.id);
    this.dropSession(threadId);
    this.fresh.add(threadId);
  }

  /** Forget a session at once and disconnect it in the background. */
  private dropSession(threadId: string): void {
    const session = this.activeSessions.get(threadId);
    if (!session) return;
    this.forget(threadId);
    this.fresh.add(threadId);
    denyOpen(session, 'closed', this.log);
    session.disconnect().catch((error: unknown) => {
      this.log.error('Error disconnecting session:', error);
    });
  }

  /**
   * Denies the open approval cards of a thread's session on the user's behalf
   * (`left`: the user started another conversation). The session stays open.
   */
  denyOpenPermissions(threadId: string, reason: DenyOpenReason): void {
    const session = this.activeSessions.get(threadId);
    if (session) denyOpen(session, reason, this.log);
  }

  /** Sends an approval card's answer to the thread's session (tool-permissions, design.md Decision 8). */
  answerPermission(threadId: string, requestId: string, answer: PermissionAnswer): void {
    const session = this.activeSessions.get(threadId);
    if (!session) {
      this.log.warn('Approval card answered, but its conversation has no session', { requestId });
      return;
    }
    session.answerPermission(requestId, answer);
  }

  /**
   * Closes a thread's session: denies its open cards with `reason` first, then
   * disconnects it. Its session approvals end with it. Used for a model change
   * (`closed`) and a new conversation (`left`).
   */
  async closeSession(threadId: string, reason: DenyOpenReason = 'closed'): Promise<void> {
    const session = this.activeSessions.get(threadId);
    if (!session) return;
    this.forget(threadId);
    denyOpen(session, reason, this.log);
    await this.trackClosing(threadId, this.disconnect(session));
  }

  /**
   * Denies the open approval cards of every session of the view with `reason`;
   * no session is disconnected or forgotten (the deny half of `closeAll()`,
   * gap-cleanup-2, Decision 3).
   */
  denyAllOpenPermissions(reason: DenyOpenReason): void {
    for (const session of this.activeSessions.values()) denyOpen(session, reason, this.log);
  }

  /**
   * Closes every session of the view (view closed, unload, Reconnect). The open
   * cards of all sessions are denied before this returns its promise and before
   * any disconnect, so a caller that cancels the turn right after sees the
   * cards denied as closed.
   */
  async closeAll(): Promise<void> {
    const sessions = Array.from(this.activeSessions.entries());
    this.denyAllOpenPermissions('closed');
    this.forgetAllSessions();
    await Promise.all(sessions.map(([threadId, session]) => this.trackClosing(threadId, this.disconnect(session))));
  }

  /** Resolves once the conversation's running disconnect, if any, has settled (conversation-delete, Decision 4). */
  async whenClosed(threadId: string): Promise<void> {
    await this.closing.get(threadId)?.catch(() => {});
  }

  /** Remembers a conversation's running disconnect until it settles, so a resume waits for it (Decision 6). */
  private trackClosing(threadId: string, closing: Promise<void>): Promise<void> {
    this.closing.set(threadId, closing);
    void closing.finally(() => {
      if (this.closing.get(threadId) === closing) this.closing.delete(threadId);
    });
    return closing;
  }

  private async disconnect(session: CopilotSession): Promise<void> {
    try {
      await session.disconnect();
    } catch (error) {
      this.log.error('Error closing session:', error);
    }
  }

  /**
   * Check if a session exists for a thread
   */
  hasSession(threadId: string): boolean {
    return this.activeSessions.has(threadId);
  }
}

interface OpenedSession {
  session: CopilotSession;
  resumed: boolean;
  notResumed: boolean;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** Denies a session's open cards; a failure is logged and never stops a close. */
function denyOpen(session: CopilotSession, reason: DenyOpenReason, log: Log): void {
  try {
    session.denyOpenPermissions(reason);
  } catch (error) {
    log.error('Denying open approval cards failed:', error);
  }
}

/** What one turn did, for its log lines. */
class TurnStats {
  readonly counts: Record<string, number> = {};
  tools = 0;
  inputTokens = 0;
  outputTokens = 0;
  todosChanged = false;
  private readonly toolNames = new Map<string, string>();
  /** Each call's ending, as its block shows it (turn-end-fixes, Decision 2): a card's answer first, a `tool-ending` replaces it. */
  private readonly endings = new Map<string, ToolEnding>();

  /** @param quiet plugin tool names whose arguments and output are not logged. */
  constructor(private readonly quiet: ReadonlySet<string>) {}

  /** Calls denied by the user or by policy; a cancelled or failed call, or a bare CLI `denied`, is not counted. */
  get denied(): number {
    return this.countEndings((e) => e === 'denied-user' || e === 'denied-policy');
  }

  /** Calls the plugin refused. */
  get refused(): number {
    return this.countEndings((e) => e === 'refused');
  }

  private countEndings(matches: (ending: ToolEnding) => boolean): number {
    let n = 0;
    for (const ending of this.endings.values()) if (matches(ending)) n++;
    return n;
  }

  count(event: TurnEvent, log: Log): void {
    this.counts[event.type] = (this.counts[event.type] ?? 0) + 1;
    switch (event.type) {
      case 'tool-start':
        if (!this.toolNames.has(event.toolCallId)) this.tools++;
        this.toolNames.set(event.toolCallId, event.toolName);
        log.debug('Tool started', {
          toolCallId: event.toolCallId,
          tool: event.toolName,
          arguments: this.quiet.has(event.toolName)
            ? PLUGIN_TOOL_CONTENT_NOT_LOGGED
            : SUBAGENT_PROMPT_TOOLS.has(event.toolName) ? subagentArguments(event.arguments) : event.arguments,
        });
        break;
      case 'tool-complete': {
        if (!this.toolNames.has(event.toolCallId)) this.tools++;
        const tool = this.toolNames.get(event.toolCallId) ?? 'tool';
        const full = event.detail ?? event.output ?? '';
        const output = this.quiet.has(tool)
          ? PLUGIN_TOOL_CONTENT_NOT_LOGGED
          : SUBAGENT_OUTPUT_TOOLS.has(tool) ? subagentOutputLength(full) : full;
        log.debug('Tool ended', {
          toolCallId: event.toolCallId,
          tool,
          success: event.success,
          ...(event.errorCode ? { code: event.errorCode } : {}),
          ...(event.errorMessage ? { error: event.errorMessage } : {}),
          output: output.length > LOGGED_OUTPUT_MAX ? `${output.slice(0, LOGGED_OUTPUT_MAX)}…` : output,
        });
        break;
      }
      case 'permission-resolved': {
        // An allow sets no ending; the tool's own ending follows.
        const ending = event.toolCallId !== undefined ? endingFromCard(event.outcome)?.ending : undefined;
        if (ending && event.toolCallId !== undefined && !this.endings.has(event.toolCallId)) this.endings.set(event.toolCallId, ending);
        break;
      }
      case 'tool-ending':
        this.endings.set(event.toolCallId, event.ending);
        // Never arguments, the reason text or the detail (tool-block-outcomes, Decision 8).
        log.debug('Tool ending', { toolCallId: event.toolCallId, kind: event.kind, ending: event.ending, reasonCode: event.reasonCode });
        break;
      case 'usage':
        this.inputTokens += event.inputTokens ?? 0;
        this.outputTokens += event.outputTokens ?? 0;
        break;
      case 'todos-changed':
        this.todosChanged = true;
        break;
    }
  }
}
