import { ButtonComponent, ItemView, Keymap, Notice, WorkspaceLeaf, setIcon } from 'obsidian';
import type { ChatViewHost } from './chat-view-host';
import { CHAT_SYSTEM_MESSAGE, ChatSessionManager, chatSystemMessage } from '../../core/chat-session/session-manager';
import { instructionsLeftOutNoticeParts } from '../../core/chat-session/instruction-notes';
import { ChatClosed, ChatRunState, type RunChange } from '../../core/chat/run-state';
import { defaultChatData, type ChatData } from '../../core/chat/types';
import type { Log } from '../../core/diagnostics/logger';
import type { TodoItem } from '../../core/ports/copilot-session';
import { browserTimers, type RenderContext, type UiTimers } from './context';
import { noteNoticeDeps, showNoteNotice } from './note-notice';
import { ChangedNotesView } from './changed-notes';
import { reviewHostFor, type ReviewHost } from './review-host';
import { askAboutEdits } from './decline-dialog';
import { mountChatInput, type ChatInput } from './chat-input';
import { readAutoPairBrackets } from './note-link-completion';
import { NoteActions } from './note-actions';
import { ChatContext } from './chat-context';
import { StatusLine, type ContextUse } from './status-line';
import { TodoList } from './todo-list';
import type { SelectionContext } from '../../core/chat/queue';
import { QueuedMessagesView } from './queued-messages';
import { PromptInput } from './prompt-input';
import { MessageList } from './message-list';
import { Conversations } from './conversations';
import { SendFlow } from './send-flow';
import { ContextChipRow } from './context-chips';
import { InstructionsRow } from './instructions-row';
import { instructionsView } from '../../core/chat-session/instructions-view';
import type { InstructionNotes } from '../../core/chat-session/instruction-notes';
import { ChatToolbar } from './toolbar';
import { confirmDialog } from '../settings/confirm-modal';
import { CommandRunner } from './command-runner';
import { CommandRegistry } from '../../core/commands/registry';
import { pluginCommandSource } from '../../core/commands/plugin-commands';
import { skillCommandSource } from '../../core/commands/skill-commands';
import { parseCommandLine } from '../../core/commands/parse';
import { skillsFor } from '../../core/skills/session-skills';
import type { ChatThread } from '../../core/chat/types';
import type { CommandMenuDeps } from './command-menu';
import { AgentPicker } from './agent-picker';
import { CHAT_AGENT_NAME, agentModel, resolveSelection } from '../../core/custom-agents/selection';

export const VIEW_TYPE_COPILOT_CHAT = 'kinetic-chat';

/**
 * How long closing a view (or an unload, or a restart) waits for its running
 * turn to end before it closes the sessions anyway (gap-cleanup-2, Decision 3):
 * about 300 times the CLI's usual time to confirm a cancel.
 */
export const CLOSE_WAIT_MS = 2000;

/** Why a view's sessions end: the view closes, the plugin unloads, or the CLI restarts (Reconnect, a stop). */
export type EndSessionsCause = 'close' | 'unload' | 'restart';

// ── Kinetic chat view ──────────────────────────────────────────────────────────

export class CopilotChatView extends ItemView {
  host: ChatViewHost;
  sessionManager: ChatSessionManager;
  /** The shared chat data (one copy for every chat view): the conversation store's conversations and the chat options. */
  settings: ChatData;
  /** What this view runs: its current conversation (the saved one is the one most recently started in any view), the running turn and a waiting regenerate. */
  readonly run = new ChatRunState();
  /** The timers of the close sequence's time limit; a test replaces them. */
  timers: UiTimers = browserTimers;
  /** The close sequence while it runs, so a second call joins it (gap-cleanup-2, Decision 11). */
  private endingSessions: Promise<void> | null = null;

  private messagesContainer: HTMLElement | null = null;
  /** The message input (a CodeMirror editor, src/ui/chat/chat-input.ts); null before onOpen and when it could not be created. */
  private input: ChatInput | null = null;
  private sendButton: HTMLButtonElement | null = null;
  /** The chips above the input: the active note, a selection, the restore chip (vault-context). */
  private chipRow: ContextChipRow | null = null;
  private modelSelect: HTMLSelectElement | null = null;
  /** The agent button left of the model select and its menu (agent-picker). */
  private agentPicker: AgentPicker | null = null;
  /** Verbose transcript in this view (not saved). */
  private verbose = false;
  private statusLine: StatusLine | null = null;
  private toolbar: ChatToolbar | null = null;
  /** The "Instructions:" row under the toolbar (instruction-notes). */
  private instructionsRow: InstructionsRow | null = null;
  /** What a new session would get, read on view open, conversation switch, a watcher batch and a "Kinetic folder" change only. */
  private instructionsPreview: InstructionNotes | null = null;
  /** Counts the preview reads, so a slow read never replaces a newer one. */
  private instructionsReads = 0;
  private unsubscribeInstructions: (() => void)[] = [];
  private todoList: TodoList | null = null;
  /** The last context use the CLI reported, per conversation, in this session. */
  private contextUse: Map<string, ContextUse> = new Map();
  private renderCtx: RenderContext | null = null;
  /** The Changed notes block above the input (turn-review). */
  private changedNotes: ChangedNotesView | null = null;
  private unsubscribeReviews: (() => void) | null = null;
  private reviewHostInstance: { reviews: unknown; host: ReviewHost } | null = null;
  /** The queued blocks below the messages (chat-queue). */
  private queueView: QueuedMessagesView | null = null;
  /** Note links and Insert (note-actions.ts). */
  readonly notes: NoteActions;
  /** The active note, the chips and the pinned selection (chat-context.ts). */
  readonly context: ChatContext;
  /** The input's keys, taking the queue back and the prompts Up and Down recall (prompt-input.ts). */
  readonly prompt: PromptInput;
  /** The shown messages and their scroll (message-list.ts). */
  readonly messageList: MessageList;
  /** The conversations of this view: the shown one, new, switch, delete, rename, save (conversations.ts). */
  readonly conversations: Conversations;
  /** Sending, the queue, Stop, Edit and Regenerate (send-flow.ts). */
  readonly sendFlow: SendFlow;
  /** The commands of the `/` menu, one registry per view (chat-commands). */
  readonly commandRegistry: CommandRegistry;
  /** Runs a typed `/name input` (command-runner.ts). */
  readonly commandRunner: CommandRunner;

  constructor(leaf: WorkspaceLeaf, host: ChatViewHost) {
    super(leaf);
    this.host = host;
    this.sessionManager = new ChatSessionManager(() => host.runtime(), host.log('chat-session'), {
      onTodos: (threadId, items) => this.showTodos(threadId, items),
      // Read per new session: a settings change applies to the next conversation (vault-tools).
      // A selected note agent's folders narrow the session's tools (agent-scopes).
      tools: (agent) => host.vaultTools()?.tools(agent) ?? [],
      // Without VaultTools there is no folder line (agent-folders-hint).
      agentFolders: (agent) => host.vaultTools()?.agentFolders(agent) ?? { name: agent.name, read: null, write: null, ignored: [] },
      // The selected agent's skills, read per new or resumed session and live after it (vault-skills).
      ...(host.skills() ? { skills: host.skills()!, skillsChanged: (listener: () => void) => host.skills()!.onChange(listener) } : {}),
      // The Notes Explorer first, then the valid agent notes (custom-agents), read per new or resumed session after the notes are settled.
      agents: () => [...(host.vaultTools()?.agents() ?? []), ...(host.customAgents()?.agents() ?? [])],
      agentsSettled: () => host.customAgents()?.settled() ?? Promise.resolve({ invalid: 0 }),
      ...(host.customAgents() ? { agentBuiltinTools: host.customAgents()?.builtinTools } : {}),
      // Without VaultTools the session gets no tools, so its message names none (vault-write-toggle, Decision 4).
      systemMessage: () => { const vaultTools = host.vaultTools(); return vaultTools ? chatSystemMessage(vaultTools.writesEnabled) : CHAT_SYSTEM_MESSAGE; },
      // The instruction notes, read per new or resumed session, with or without VaultTools (instruction-notes).
      instructions: (request) => host.instructionSets(request),
      instructionChanges: host.instructionChanges(),
      onInstructionsLeftOut: (_threadId, notes) => showNoteNotice(instructionsLeftOutNoticeParts(notes), noteNoticeDeps(this.app, host.noteNames(), this.log)),
      // Declined notes for the agent (turn-review, Decision 7), read when used like the tools above.
      turnNotes: {
        bind: (toolCallId, conversationId, turn) => host.vaultTools()?.reviews.bind(toolCallId, conversationId, turn),
        take: (conversationId) => host.vaultTools()?.declinedNotes.take(conversationId) ?? null,
        putBack: (conversationId, block) => host.vaultTools()?.declinedNotes.putBack(conversationId, block),
      },
      // The conversation's selected agent is resolved per session against the notes as they are then (agent-picker).
      agentSnapshot: () => host.customAgents()?.snapshot() ?? { all: [], valid: [], invalid: [] },
      models: () => { const models = host.models(); return models.length > 0 ? models.map((model) => model.id) : null; },
      agentLog: host.log('custom-agents'),
      onAgentFallback: (thread, agent) => {
        new Notice(`${this.agentPicker?.labelOf(agent) ?? agent} is no longer available. This conversation now uses Chat.`);
        this.afterAgentChange(thread.id);
      },
      onThreadChanged: (thread) => this.afterAgentChange(thread.id),
      // A conversation records its Copilot sessions (conversation-store, Decision 8).
      onSessionCreated: (threadId, sessionId) => {
        host.conversations().recordSession(threadId, sessionId).catch((error: unknown) => this.conversations.saveFailed(threadId, error));
      },
      // The row now shows the notes the session got, with markers (instruction-notes).
      onInstructionNotes: (threadId) => {
        if (threadId === this.run.currentThreadId) void this.refreshInstructions(false);
      },
    });
    this.settings = defaultChatData();
    this.notes = new NoteActions(host, { app: () => this.app, hoverParent: this, hoverSource: VIEW_TYPE_COPILOT_CHAT });
    this.context = new ChatContext(host, {
      data: () => this.settings,
      currentModel: () => this.conversations.current()?.model,
      chipRow: () => this.chipRow,
      input: () => this.input,
    });
    this.prompt = new PromptInput(host, {
      input: () => this.input,
      queueLength: () => this.sendFlow.queue.items.length,
      takeAllQueued: (trigger) => this.sendFlow.queue.takeAll(trigger),
      takeQueued: (id) => this.sendFlow.queue.take(id, 'edit'),
      renderQueue: () => this.sendFlow.renderQueue(),
      send: () => { void this.sendFlow.sendInput(); },
      abort: () => this.sendFlow.abort(),
      hasSelection: () => this.context.selection !== null,
      restoreSelection: (selection) => this.context.restoreSelection(selection),
    });
    this.messageList = new MessageList({
      el: () => this.messagesContainer,
      queueEl: () => this.queueView?.el,
      currentThread: () => this.conversations.current(),
      renderContext: () => this.renderContext(),
      listen: (el, type, handler) => this.registerDomEvent(el, type, handler),
      insert: (text) => this.notes.insert(text),
      edit: (message) => this.sendFlow.edit(message),
      regenerate: (message) => this.sendFlow.regenerate(message),
    });
    this.conversations = new Conversations(host, this.run, {
      data: () => this.settings,
      sessions: () => this.sessionManager,
      app: () => this.app,
      defaultModel: () => this.defaultChatModel(),
      newConversation: () => this.newConversationAgent(),
      modelName: (id) => this.modelName(id),
      shown: (thread) => {
        this.messageList.renderAll();
        this.updateModelSelectValue();
        this.todoList?.render(this.sessionManager.todos(thread.id));
        this.updateIdleStatus();
        this.context.refresh();
        this.changedNotes?.render();
        void this.refreshInstructions(true);
      },
      acceptReviews: (id, trigger) => this.reviewHost()?.leave(id, trigger),
      shownElsewhere: (id) => host.conversationShownElsewhere(id, this),
      takeBackQueue: (trigger) => this.prompt.takeBack(this.sendFlow.queue.takeAll(trigger)),
      endWalk: () => this.prompt.endWalk(),
      abort: () => this.sendFlow.abort(),
      turnEnded: () => this.sendFlow.pendingTurnEnd(),
      renderMessages: () => this.messageList.renderAll(),
      renderTodos: (id) => this.todoList?.render(this.sessionManager.todos(id)),
      setTitle: (text) => this.toolbar?.setTitle(text),
    });
    this.sendFlow = new SendFlow(host, this.run, {
      sessions: () => this.sessionManager,
      input: () => this.input,
      messagesReady: () => this.messagesContainer !== null,
      queueView: () => this.queueView,
      currentThread: () => this.conversations.current(),
      takeSelection: () => this.context.takeSelection(),
      restoreSelection: (selection) => this.context.restoreSelection(selection),
      prepareContext: (selection, model) => this.context.prepare(selection, model),
      endWalk: () => this.prompt.endWalk(),
      recordPrompt: (text) => this.prompt.record(text),
      put: (text) => this.prompt.put(text),
      hasDraft: () => (this.input?.text.trim() ?? '') !== '',
      show: (message) => this.messageList.show(message),
      refreshRegenerate: () => this.messageList.refreshRegenerate(),
      renderReply: (id, items) => this.messageList.renderReply(id, items),
      updateMessageContent: (id, content, streaming) => this.messageList.updateMessageContent(id, content, streaming),
      setContextLabels: (id, labels) => this.messageList.setContext(id, labels),
      scrollToBottom: (force) => this.messageList.scrollToBottom(force),
      nearBottom: () => this.messageList.nearBottom(),
      save: (id) => this.conversations.save(id),
      refreshTitle: () => this.conversations.refreshTitle(),
      statusLine: () => this.statusLine,
      idleStatus: () => this.idleStatus(),
      recordContextUse: (id, use) => { this.contextUse.set(id, use); },
      confirm: (options) => confirmDialog(this.app, options),
      commandRunner: () => this.commandRunner,
      skillOf: (text, thread) => this.skillOf(text, thread),
    });
    // The commands: the plugin's own, over this view's conversations (chat-commands, slash-menu Decision 1).
    this.commandRegistry = new CommandRegistry(host.log('chat-commands'));
    this.commandRegistry.register(pluginCommandSource({
      newConversation: () => this.conversations.createNew(),
      openHistory: () => this.conversations.openHistory(),
      renameTo: (title) => {
        const thread = this.conversations.current();
        if (thread) void this.conversations.rename(thread.id, title);
      },
      openRename: () => this.conversations.openRename(),
      selectAgent: (input) => this.agentPicker?.selectByInput(input) ?? false,
      openAgentMenu: () => this.agentPicker?.openMenuAtButton(),
      agentChoices: () => this.agentPicker?.pickable() ?? [],
    }, () => this.commandRegistry));
    // The skills of the shown conversation's agent (vault-skills, D9); rebuilt when the skill or agent notes change.
    const skills = host.skills();
    if (skills) {
      this.commandRegistry.register(skillCommandSource({
        skills: () => this.skillsOf(this.conversations.current()),
        onChange: (listener) => {
          const stops = [skills.onChange(listener), host.customAgents()?.onChange(listener)];
          return () => stops.forEach((stop) => stop?.());
        },
      }));
    }
    this.commandRunner = new CommandRunner({
      registry: this.commandRegistry,
      state: () => this.commandState(),
      input: () => this.input,
      endWalk: () => this.prompt.endWalk(),
      recordPrompt: (text) => this.prompt.record(text),
      currentThread: () => this.conversations.current(),
      show: (message) => this.messageList.show(message),
      scrollToBottom: (force) => this.messageList.scrollToBottom(force),
      refreshRegenerate: () => this.messageList.refreshRegenerate(),
      save: (id) => this.conversations.save(id),
      notice: (text) => { new Notice(text); },
      log: host.log('chat-commands'),
    });
    this.run.onChange((change) => this.renderRunState(change));
  }

  /** The skills a conversation's session gets: all valid ones, or those its selected agent names (vault-skills). */
  private skillsOf(thread: ChatThread | null) {
    const registry = this.host.skills();
    if (!registry) return [];
    const agents = this.host.customAgents();
    const agent = agents ? resolveSelection(thread?.agent, agents.snapshot()).agent : {};
    return skillsFor(agent, registry.snapshot().valid).skills;
  }

  /** The skill the first line of `text` runs in `thread`: one its `/` menu lists. */
  private skillOf(text: string, thread: ChatThread): { name: string; input: string } | null {
    const parsed = parseCommandLine(text);
    if (!parsed) return null;
    const wanted = parsed.name.toLowerCase();
    const skill = this.skillsOf(thread).find((candidate) => candidate.userInvocable && candidate.name === wanted);
    return skill ? { name: skill.name, input: parsed.input } : null;
  }

  /** What decides whether a command can run now. */
  private commandState(): { busy: boolean; hasConversation: boolean } {
    return { busy: this.sendFlow.busy, hasConversation: this.conversations.current() !== null };
  }

  /** What the input's `/` menu needs. */
  private commandMenu(): CommandMenuDeps {
    return { registry: this.commandRegistry, state: () => this.commandState(), submit: () => { void this.sendFlow.sendInput(); } };
  }

  private get log(): Log {
    return this.host.log('chat-session');
  }

  /** What the transcript renderers use: Obsidian's Markdown renderer and icons, and this view's mode. */
  private renderContext(): RenderContext {
    if (!this.renderCtx) {
      this.renderCtx = {
        renderMarkdown: (markdown, el, info) =>
          this.host.safeMarkdown().render({ app: this.app, component: this, markdown, el, info, log: this.log, notes: this.notes.resolver() }),
        setIcon,
        log: this.log,
        timers: browserTimers,
        now: () => Date.now(),
        verbose: this.verbose,
        permissions: {
          // Cards exist only in the running reply, so their answers go to its thread.
          answer: (requestId, answer) => {
            if (this.run.turnThreadId) this.sessionManager.answerPermission(this.run.turnThreadId, requestId, answer);
          },
          chatInputBusy: () => {
            const input = this.input;
            return !!input && input.text.trim() !== '' && input.hasFocus();
          },
          log: this.host.log('tool-permissions'),
        },
        notes: this.notes.resolver(),
        skillNotePath: (name) => this.host.skills()?.snapshot().valid.find((skill) => skill.name === name)?.path ?? null,
      };
    }
    return this.renderCtx;
  }

  /** The review host of the Changed notes block (turn-review, Decision 8); none before the vault tools exist. */
  private reviewHost(): ReviewHost | null {
    const reviews = this.host.vaultTools()?.reviews;
    if (!reviews) return null;
    if (this.reviewHostInstance?.reviews !== reviews) {
      const deps = noteNoticeDeps(this.app, this.host.noteNames(), this.log);
      const names = this.host.noteNames();
      this.reviewHostInstance = {
        reviews,
        host: reviewHostFor(reviews, {
          notify: (parts) => showNoteNotice(parts, deps),
          confirm: (options) => confirmDialog(this.app, options),
          askAboutEdits: (paths) => askAboutEdits(this.app, paths.map((path) => names.identity(path).label)),
          openAt: (path, line, newTab) => {
            this.app.workspace
              .openLinkText(path, '', newTab, line === null ? undefined : { eState: { line } })
              .catch((error: unknown) => this.log.error('Could not open note', { linktext: path }, error));
          },
          save: (path) => this.host.saveOpenEditors(path),
          exists: (path) => this.app.vault.getFileByPath(path) !== null,
          label: (path) => names.identity(path).label,
        }),
      };
    }
    return this.reviewHostInstance.host;
  }

  getViewType(): string {
    return VIEW_TYPE_COPILOT_CHAT;
  }

  getDisplayText(): string {
    return 'Kinetic chat';
  }

  getIcon(): string {
    return 'message-square';
  }

  async onOpen(): Promise<void> {
    // Load chat settings
    await this.loadSettings();

    // The prompts Up and Down recall, from every saved conversation (prompt-recall, design.md Decision 1).
    this.prompt.loadHistory(this.settings.threads);

    // Build UI
    this.buildUI();

    // Create initial thread if none exists
    if (this.settings.threads.length === 0) {
      this.conversations.createNew();
    } else if (this.run.currentThreadId) {
      // Restore current thread
      this.messageList.renderAll();
      // The row's first read (a new conversation draws it when it is shown).
      void this.refreshInstructions(true);
    }

    // The chips follow the active note, its selection and "Allowed folders" (vault-context).
    this.context.start();
  }

  async onClose(): Promise<void> {
    this.context.stop();
    // The open reviews stay in memory: a close cannot be told from a quit (turn-review, Decision 9).
    this.unsubscribeReviews?.();
    this.unsubscribeReviews = null;
    this.unsubscribeInstructions.forEach((stop) => stop());
    this.unsubscribeInstructions = [];
    this.messageList.detach();
    // Deny the open cards, cancel the running turn the way a switch does, save, wait for the turn
    // (at most CLOSE_WAIT_MS) and close the sessions (gap-cleanup-2, Decisions 3 and 11).
    await this.endSessions('close');

    this.commandRegistry.destroy();
    this.messageList.destroy();
    this.statusLine?.destroy();
    this.statusLine = null;
    this.input?.destroy();
    this.input = null;
  }

  /**
   * The close sequence of a view's sessions, shared by `onClose`, an unload and a restart (Decision 11).
   * In this order: the open cards are denied as closed; the running turn is aborted with no await between
   * (a close and an unload with a `ChatClosed`, a restart as Stop does); the held conversations are saved
   * (always on a close, otherwise only while a turn ran); the turn gets CLOSE_WAIT_MS to end, so the CLI
   * confirms the cancel before its session closes; then the sessions close. A second call while the
   * sequence runs returns the same promise.
   */
  endSessions(by: EndSessionsCause): Promise<void> {
    if (this.endingSessions) return this.endingSessions;
    const sequence = this.runEndSessions(by).finally(() => {
      if (this.endingSessions === sequence) this.endingSessions = null;
    });
    this.endingSessions = sequence;
    return sequence;
  }

  private async runEndSessions(by: EndSessionsCause): Promise<void> {
    const turnRunning = this.run.hasTurn;
    const conversation = this.run.turnThreadId;
    const held = new Set(this.run.heldThreadIds());

    this.sessionManager.denyAllOpenPermissions('closed');
    const turnEnded = this.sendFlow.whenTurnEnded();
    if (by === 'restart') this.sendFlow.abort();
    else this.run.abortTurn(new ChatClosed());

    // The safety net: called after the abort and before the turn can end, so it is queued before the turn's own save.
    const saving = by === 'close' || turnRunning
      ? Promise.allSettled([...held].map((id) => this.conversations.save(id)))
      : Promise.resolve();

    let ended = true;
    if (turnRunning) {
      ended = await this.waitForTurn(turnEnded);
    }
    await saving;
    this.sessionManager.dispose();
    await this.sessionManager.closeAll();

    if (turnRunning && by !== 'restart') {
      this.log.info('Chat closed during a turn', { conversation, ended, by });
    }
  }

  /** Waits for `turnEnded` or CLOSE_WAIT_MS; true when the turn ended in time. */
  private waitForTurn(turnEnded: Promise<void>): Promise<boolean> {
    return new Promise((resolve) => {
      const handle = this.timers.setTimeout(() => resolve(false), CLOSE_WAIT_MS);
      void turnEnded.then(() => {
        this.timers.clearTimeout(handle);
        resolve(true);
      });
    });
  }

  /** The Changed notes block, redrawn on review events of the shown conversation. */
  private buildInstructionsRow(el: HTMLElement): void {
    this.instructionsRow = new InstructionsRow(el, { notes: this.notes.resolver() });
    // The row's note links sit outside the messages container: the same open, new tab and preview handlers (note-link-display).
    this.registerDomEvent(el, 'click', (event) => this.notes.open(event));
    this.registerDomEvent(el, 'auxclick', (event) => {
      if (event.button === 1) this.notes.open(event);
    });
    this.registerDomEvent(el, 'mouseover', (event) => this.notes.preview(event));
    const changes = this.host.instructionChanges();
    this.unsubscribeInstructions.forEach((stop) => stop());
    this.unsubscribeInstructions = [
      // A marker changed for a session: the row of that conversation redraws, without a read.
      changes.onChange((threadId) => {
        if (threadId === this.run.currentThreadId) void this.refreshInstructions(false);
      }),
      // A watched note changed: what a new session would get is read again.
      changes.onBatch(() => void this.refreshInstructions(true)),
      // "Kinetic folder" (or Allowed folders) changed.
      this.host.onVaultToolsChange(() => void this.refreshInstructions(true)),
      // An agent note changed: which agents are valid decides which notes a name matches.
      ...(this.host.customAgents() ? [this.host.customAgents()!.onChange(() => void this.refreshInstructions(true))] : []),
    ];
  }

  /**
   * Draws the row: the shown conversation's open session's notes with their markers, else what a new session would get.
   * `read`: read the preview again first (view open, conversation switch, watcher batch, "Kinetic folder" change);
   * without it the last preview is drawn. A session's notes never cause a read.
   */
  private async refreshInstructions(read: boolean): Promise<void> {
    const row = this.instructionsRow;
    if (!row) return;
    const threadId = this.run.currentThreadId;
    const session = threadId ? this.sessionManager.instructionNotesOf(threadId) : null;
    if (session && threadId) {
      row.render(instructionsView('session', session, this.host.instructionChanges().changesOf(threadId)));
      return;
    }
    if (read || this.instructionsPreview === null) {
      const token = ++this.instructionsReads;
      const preview = await this.host.previewInstructionNotes(this.previewAgent());
      if (token !== this.instructionsReads || this.instructionsRow !== row) return;
      this.instructionsPreview = preview;
      // The conversation may have opened its session while the read ran.
      const now = this.run.currentThreadId;
      const opened = now ? this.sessionManager.instructionNotesOf(now) : null;
      if (opened && now) {
        row.render(instructionsView('session', opened, this.host.instructionChanges().changesOf(now)));
        return;
      }
    }
    row.render(this.instructionsPreview ? instructionsView('preview', this.instructionsPreview.notes, new Map()) : null);
  }

  private buildChangedNotes(el: HTMLElement): void {
    const host = this.reviewHost();
    const noReviews: ReviewHost = {
      list: () => [], groups: () => [], accept() {}, acceptReply() {}, acceptAll() {}, decline: async () => {}, declineReply: async () => {}, declineAll: async () => {}, open: async () => {}, leave() {}, subscribe: () => () => {},
    };
    const reviewHost = host ?? noReviews;
    this.changedNotes = new ChangedNotesView(el, {
      setIcon,
      destructive: (button) => button.addClass(typeof ButtonComponent === 'function' && typeof ButtonComponent.prototype.setDestructive === 'function' ? 'mod-destructive' : 'mod-warning'),
      isModEvent: (event) => Keymap.isModEvent(event) !== false,
      notes: this.notes.resolver(),
      reply: (turn) => {
        const message = this.conversations.current()?.messages.find((m) => m.role === 'user' && m.cli?.eventId === turn);
        return message ? { text: message.content, messageId: message.id } : null;
      },
      scrollTo: (messageId) => this.messageList.scrollTo(messageId),
      onError: (error) => this.log.error('A Changed notes action failed', error),
    }, reviewHost, () => this.run.currentThreadId);
    this.unsubscribeReviews = reviewHost.subscribe((conversationId) => {
      if (conversationId === this.run.currentThreadId) this.changedNotes?.render();
    });
  }

  private buildUI(): void {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass('kinetic-chat-view');

    // Toolbar: New conversation, History, the title, verbose (conversation-list, Decision 8)
    this.toolbar = new ChatToolbar(container.createDiv(), { setIcon }, {
      newConversation: () => this.conversations.createNew(),
      openHistory: () => this.openHistory(),
      rename: () => this.openRename(),
      toggleVerbose: () => this.toggleVerbose(),
    });
    this.refreshTitle();

    // The "Instructions:" row (instruction-notes): hidden until there is an instruction note.
    this.buildInstructionsRow(container.createDiv());

    // Messages container
    this.messagesContainer = container.createDiv({ cls: 'kinetic-chat-messages' });
    // MarkdownRenderer draws [[links]] as a.internal-link; a custom view opens them itself (note-links, design.md Decision 5).
    this.registerDomEvent(this.messagesContainer, 'click', (event) => this.notes.open(event));
    this.registerDomEvent(this.messagesContainer, 'auxclick', (event) => {
      if (event.button === 1) this.notes.open(event);
    });
    this.registerDomEvent(this.messagesContainer, 'mouseover', (event) => this.notes.preview(event));
    // The scroll follows new content only near the end; a user message that grows keeps a pinned view there.
    this.messageList.attach(this.messagesContainer);
    // The queued messages, always the last child of the messages (chat-queue).
    this.queueView = new QueuedMessagesView(this.messagesContainer.createDiv(), this.renderContext(), {
      edit: (id) => this.prompt.editQueued(id),
      play: (id) => this.sendFlow.play(id),
    });

    // The agent's todo list and the status line, between the messages and the input
    this.todoList = new TodoList(container.createDiv(), this.renderContext());
    // The todo items' note links sit outside the messages container: the same open, new tab and preview handlers (note-link-replies).
    const todoEl = this.todoList.el;
    this.registerDomEvent(todoEl, 'click', (event) => this.notes.open(event));
    this.registerDomEvent(todoEl, 'auxclick', (event) => {
      if (event.button === 1) this.notes.open(event);
    });
    this.registerDomEvent(todoEl, 'mouseover', (event) => this.notes.preview(event));
    this.statusLine = new StatusLine(container.createDiv(), this.renderContext());
    this.updateIdleStatus();

    // The Changed notes block (turn-review): the agent's changes to notes, empty and hidden until there is one.
    this.buildChangedNotes(container.createDiv());

    // Input container
    const inputContainer = container.createDiv({ cls: 'kinetic-chat-input-container' });

    // Entering the input redraws the chips: that is when the user reads them (vault-context).
    this.registerDomEvent(inputContainer, 'focusin', () => this.context.refresh());

    // The context chips (vault-context): empty and hidden until there is one.
    this.chipRow = new ContextChipRow(inputContainer.createDiv(), { setIcon, notes: this.notes.resolver() }, {
      removeActive: () => this.context.removeActive(),
      restoreActive: () => this.context.restoreActive(),
      removePinned: () => this.context.clearSelection(),
    });
    // The chips' note links sit outside the messages container: the same open, new tab and preview handlers (note-link-display).
    const chipEl = this.chipRow.el;
    this.registerDomEvent(chipEl, 'click', (event) => this.notes.open(event));
    this.registerDomEvent(chipEl, 'auxclick', (event) => {
      if (event.button === 1) this.notes.open(event);
    });
    this.registerDomEvent(chipEl, 'mouseover', (event) => this.notes.preview(event));

    // Input row (editor + send button side by side)
    const inputRow = inputContainer.createDiv({ cls: 'kinetic-chat-input-row' });

    // The links drawn in the input (note-link-input-pills): the same open, new tab and preview handlers; a press on a link
    // never moves the caret, starts a drag or pastes the primary selection (Decision 11).
    this.registerDomEvent(inputRow, 'click', (event) => this.notes.open(event));
    this.registerDomEvent(inputRow, 'auxclick', (event) => {
      if (event.button === 1) this.notes.open(event);
    });
    this.registerDomEvent(inputRow, 'mouseover', (event) => this.notes.preview(event));
    this.registerDomEvent(inputRow, 'mousedown', (event) => {
      if (event.button <= 1 && (event.target as HTMLElement | null)?.closest?.('.kinetic-input-note-link')) event.preventDefault();
    });

    // Input field: Enter sends (or queues), Shift+Enter adds a line, Escape cancels, Up takes back the queue,
    // Up and Down recall; an edit ends a prompt walk (codemirror-input Decision 8)
    this.input = mountChatInput(inputRow, {
      placeholder: 'Type a message...',
      keys: {
        enter: () => this.prompt.onKey('Enter'),
        escape: () => { this.prompt.onKey('Escape'); },
        up: () => this.prompt.onKey('ArrowUp'),
        down: () => this.prompt.onKey('ArrowDown'),
      },
      onEdit: () => this.prompt.onEdit(),
      log: this.log,
      // `[[` opens the note picker; brackets pair as Obsidian's "Auto pair brackets" says (note-link-input)
      completion: { picker: this.host.notePicker(), log: this.log },
      // `/` at the start opens the command menu (chat-commands)
      commands: this.commandMenu(),
      autoPair: readAutoPairBrackets(this.app, this.log),
      links: { notes: this.notes.resolver() },
    });

    // Send button
    this.sendButton = inputRow.createEl('button', {
      cls: 'mod-cta kinetic-chat-send',
      text: 'Send',
    });
    this.sendButton.addEventListener('click', () => this.sendFlow.onSendButton());

    // Model selector row (below input): the agent button, then the model select (agent-picker)
    const modelRow = inputContainer.createDiv({ cls: 'kinetic-chat-model-row' });
    this.agentPicker = new AgentPicker(modelRow, { setIcon }, {
      agents: () => this.host.customAgents(),
      models: () => { const models = this.host.models(); return models.length > 0 ? models.map((model) => model.id) : null; },
      modelName: (id) => this.modelName(id),
      log: this.host.log('custom-agents'),
      thread: () => this.conversations.current(),
      busy: () => this.sendFlow.busy,
      closeSession: (id) => this.sessionManager.closeSession(id),
      save: (id) => this.conversations.save(id),
      showLine: (message) => {
        this.messageList.show(message);
        this.messageList.refreshRegenerate();
        this.messageList.scrollToBottom(true);
      },
      changed: () => {
        this.updateModelSelectValue();
        this.updateIdleStatus();
        this.context.refresh();
        // The row shows what the selected agent's session gets (instruction-applies-to).
        void this.refreshInstructions(true);
      },
      notice: (text) => { new Notice(text); },
      now: () => Date.now(),
    });
    this.modelSelect = modelRow.createEl('select', { cls: 'kinetic-model-select' });
    this.populateModelSelect();
    this.modelSelect.addEventListener('change', () => {
      const currentThread = this.conversations.current();
      if (currentThread && this.modelSelect) {
        currentThread.model = this.modelSelect.value;
        void this.sessionManager.closeSession(currentThread.id);
        void this.conversations.save(currentThread.id);
        this.updateIdleStatus();
        this.context.refresh();
      }
    });
    this.updateModelLock();
    this.context.refresh();
  }

  /** The agent or model of a conversation changed outside the picker (a fallback, the marker): save it and redraw what shows it. */
  private afterAgentChange(threadId: string): void {
    void this.conversations.save(threadId);
    if (threadId !== this.run.currentThreadId) return;
    this.agentPicker?.refresh();
    this.updateModelSelectValue();
    this.updateIdleStatus();
    void this.refreshInstructions(true);
  }

  /** The agent whose instruction notes the row previews: the conversation's selected agent, `chat` when none or gone. */
  private previewAgent(): string {
    const agents = this.host.customAgents();
    const thread = this.conversations.current();
    return agents ? resolveSelection(thread?.agent, agents.snapshot()).agent.name : 'chat';
  }

  /**
   * The model select follows the selected agent (agent-picker, design.md Q6): while the agent's `model` is offered the
   * select shows it and cannot be changed, with a tooltip naming the agent; otherwise it is free (disabled only during a turn).
   */
  private updateModelLock(running: boolean = this.run.running): void {
    const select = this.modelSelect;
    if (!select) return;
    const lock = this.agentPicker?.lock() ?? null;
    select.toggleClass('kinetic-model-locked', lock !== null);
    select.disabled = running || lock !== null;
    if (lock) select.setAttribute('title', `Model set by the agent ${lock.agent}`);
    else select.removeAttribute('title');
  }

  populateModelSelect(): void {
    if (!this.modelSelect) return;
    this.modelSelect.empty();
    for (const model of this.host.models()) {
      const option = this.modelSelect.createEl('option', {
        text: model.name,
        value: model.id,
      });
      option.value = model.id;
    }
    this.updateModelSelectValue();
    this.updateIdleStatus();
    // A catalog that arrives later gives the budget of the conversation's model (vault-context).
    this.context.refresh();
  }

  private updateModelSelectValue(): void {
    // The conversation or its agent may be another: so may its skills (vault-skills).
    this.commandRegistry.rebuild();
    if (!this.modelSelect) return;
    this.agentPicker?.refresh();
    this.updateModelLock();
    const currentThread = this.conversations.current();
    const preferred = currentThread?.model || this.defaultChatModel();
    // Use preferred model if available, otherwise fall back to first available
    const isAvailable = Array.from(this.modelSelect.options).some((o) => o.value === preferred);
    if (isAvailable) {
      this.modelSelect.value = preferred;
    } else if (this.modelSelect.options.length > 0) {
      this.modelSelect.value = this.modelSelect.options[0].value;
      // Update thread to reflect actual model being used. Its open session was
      // created with the old model, so close it like a manual model change does.
      if (currentThread && currentThread.model !== this.modelSelect.value) {
        const from = currentThread.model;
        currentThread.model = this.modelSelect.value;
        void this.sessionManager.closeSession(currentThread.id);
        void this.conversations.save(currentThread.id);
        // A conversation with messages says so, once: the new model is stored, so the next call finds it offered. An empty one falls back silently.
        if (currentThread.messages.length > 0) {
          this.log.info('Model no longer offered, the conversation falls back', { from, to: currentThread.model });
          new Notice(`${from} is no longer offered. This conversation now uses ${this.modelName(currentThread.model)}.`);
        }
      }
    }
  }

  /**
   * Cancel any running turn and close all Copilot sessions, before the plugin
   * unloads or the CLI restarts (the same sequence as a closing view,
   * `endSessions`): the open cards are denied first, then the turn is aborted,
   * and the sessions close once the turn has ended, so the CLI still confirms
   * the cancel (gap-cleanup-2, Decision 11).
   */
  resetSessions(cause: 'unload' | 'restart'): Promise<void> {
    return this.endSessions(cause);
  }

  /**
   * "Default agent" for a new conversation (agent-picker, design.md Q4, Q6): the agent when it is valid, with its offered
   * `model` as the conversation's model; a default that is gone or invalid starts with "Chat", silently.
   */
  private newConversationAgent(): { agent?: string; model?: string } {
    const wanted = this.host.chatSession().defaultAgent;
    const agents = this.host.customAgents();
    if (wanted === CHAT_AGENT_NAME || !agents) return {};
    const resolved = resolveSelection(wanted, agents.snapshot());
    if (resolved.fallback !== undefined || !resolved.agent.definition) return {};
    const models = this.host.models();
    const rule = agentModel(resolved.agent.definition, models.length > 0 ? models.map((model) => model.id) : null);
    return { agent: resolved.agent.name, ...('locked' in rule ? { model: rule.locked } : {}) };
  }

  /** "Default chat model" (chat-session), read when needed so a change applies to the next conversation. */
  private defaultChatModel(): string {
    return this.host.chatSession().defaultChatModel;
  }

  /** The conversations this view holds: the one it shows and the one of its running turn (conversation-retention, Decision 6). */
  heldConversationIds(): string[] {
    return this.run.heldThreadIds();
  }

  /** Conversation `id` is about to be deleted: leaves it when this view shows it (conversation-delete, Decision 4). */
  conversationDeleting(id: string): Promise<void> {
    return this.conversations.deleting(id);
  }

  /** The command "Delete current conversation" (conversation-delete, Decision 5). */
  deleteCurrent(): Promise<void> {
    return this.conversations.deleteCurrent();
  }

  /** Messages of conversation `id` were removed by an edit (message-edit, Decision 7). */
  messagesRemoved(id: string, options: { reset: boolean }): void {
    this.conversations.messagesRemoved(id, options);
  }

  /** Opens the history list for this view (conversation-list, Decision 1). */
  openHistory(): void {
    this.conversations.openHistory();
  }

  /** Opens the rename dialog for the current conversation (conversation-list, Decision 7). */
  openRename(): void {
    this.conversations.openRename();
  }

  /** Shows the current conversation's title in the toolbar (also after another view renamed it). */
  refreshTitle(): void {
    this.conversations.refreshTitle();
  }

  /**
   * The run state changed (design.md Q3). A turn starting or ending: while it runs the button is a
   * Stop button and the model select is disabled; no user message offers Edit and no reply Regenerate
   * (message-edit, Decision 9). Stop: the button stays disabled until the turn has ended (the CLI
   * confirmed the cancel), then the turn's end restores Send. A regenerate waiting sets only the class.
   */
  private renderRunState(change: RunChange): void {
    if (change === 'turn-started' || change === 'turn-ended') {
      const running = change === 'turn-started';
      if (this.sendButton) {
        this.sendButton.setText(running ? 'Stop' : 'Send');
        this.sendButton.setAttribute('aria-label', running ? 'Stop the reply' : 'Send message');
        if (running) {
          this.sendButton.removeClass('mod-cta');
        } else {
          this.sendButton.addClass('mod-cta');
        }
        this.sendButton.disabled = false;
      }
      this.updateModelLock(running);
      this.agentPicker?.refresh(running);
    } else if (change === 'stop-requested') {
      if (this.sendButton) this.sendButton.disabled = true;
    }
    if (change === 'current-thread') return;
    this.messagesContainer?.toggleClass('kinetic-turn-running', this.run.running);
  }

  /**
   * The CLI stopped unexpectedly (runtime-crash-recovery, Decision 3): ends the running reply at once
   * with `reason` and forgets the sessions, which belonged to the CLI that is gone.
   */
  endRunningTurn(reason: string): void {
    this.sendFlow.endRunningTurn(reason);
  }

  public setContextAndFocus(selection: SelectionContext): void {
    this.context.pin(selection);
  }

  /** Takes the plugin's shared chat data; this view starts on the saved current conversation. */
  async loadSettings(): Promise<void> {
    this.settings = this.host.chatData();
    this.run.setCurrentThread(this.settings.currentThreadId);
  }

  /** Switches this view between compact and verbose (chat-transcript); not saved. */
  toggleVerbose(): void {
    this.verbose = !this.verbose;
    this.renderContext().verbose = this.verbose;
    this.containerEl.toggleClass('is-verbose', this.verbose);
    this.messageList.setVerbose(this.verbose);
    this.log.debug(`Verbose transcript ${this.verbose ? 'on' : 'off'}`);
  }

  get isVerbose(): boolean {
    return this.verbose;
  }

  /** A conversation's todo list changed; shown when it is this view's conversation. */
  private showTodos(threadId: string, items: TodoItem[] | null): void {
    if (threadId === this.run.currentThreadId) this.todoList?.render(items);
  }

  /** The model's name from the catalog, else its id. */
  private modelName(modelId: string): string {
    return this.host.models().find((m) => m.id === modelId)?.name ?? modelId;
  }

  /** The current conversation's model name and context use, for the idle status line. */
  private idleStatus(): [model: string, context: ContextUse | undefined] {
    const thread = this.conversations.current();
    return [thread ? this.modelName(thread.model) : '', thread ? this.contextUse.get(thread.id) : undefined];
  }

  /** The status line while idle: the current conversation's model and context use. */
  private updateIdleStatus(): void {
    this.statusLine?.showIdle(...this.idleStatus());
  }
}

