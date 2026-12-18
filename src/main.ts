import { Editor, FileSystemAdapter, Plugin, Notice, type MarkdownView, type TAbstractFile, type Command } from 'obsidian';
import type { CopilotSession } from './core/ports/copilot-session';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { dirname } from 'path';
import { spinnerPlugin } from './ui/editor/spinner-plugin';
import { RuntimeLost } from './core/turn/run-turn';
import { requestPositionTracker } from './ui/editor/request-position-tracker';
import { CopilotChatView, VIEW_TYPE_COPILOT_CHAT } from './ui/chat/chat-view';
import { ChatViews } from './ui/chat/chat-views';
import { sendSelectionMenu, type WorkspaceWithEditorMenu } from './ui/chat/send-selection';
import type { ChatViewHost } from './ui/chat/chat-view-host';
import { SafeMarkdown } from './ui/chat/safe-render';
import { EditorActions } from './ui/editor/editor-actions';
import type { CopilotAction } from './core/actions/actions';
import { actionCommandId, actionCommandIds } from './core/actions/run';
import { actionsSection, type ActionSettings } from './core/actions/settings';
import { chatSection } from './core/chat/settings';
import { readInstructionCandidates, readInstructionNotes, readInstructionSets, type InstructionNotes, type InstructionSets } from './core/chat-session/instruction-notes';
import { instructionOverview, type InstructionOverview } from './core/chat-session/instruction-overview';
import { InstructionChanges } from './core/chat-session/instruction-changes';
import { chatSessionSection, type ChatSessionSettings } from './core/chat-session/settings';
import { vaultToolsSection, type VaultToolsSettings } from './core/vault-tools/settings';
import { kineticFolderSection, type KineticFolderSettings } from './core/kinetic-folder/settings';
import { AgentRegistry } from './core/custom-agents/registry';
import { agentLabelOf, agentsFolderOf, newAgentNotePath } from './core/custom-agents/paths';
import { NEW_AGENT_TEMPLATE } from './core/custom-agents/template';
import { newSkillNotePath, skillsFolderOf } from './core/skills/paths';
import { NEW_SKILL_TEMPLATE } from './core/skills/template';
import { skillsSettingsSection } from './ui/settings/skills-section';
import { pluginCommandNames } from './core/commands/plugin-commands';
import { SkillRegistry } from './core/skills/registry';
import { CHAT_BUILTIN_TOOL_NAMES } from './adapters/sdk/permissions';
import { KineticFolder, effectiveKineticFolder, instructionsFolderOf, newInstructionsNotePath } from './core/kinetic-folder/folder';
import { NO_ACTIVE_NOTE_NOTICE, declineNoticeParts, noReviewNoticeParts, restartNotice, saveFailedNoticeParts } from './core/vault-tools/review-notices';
import { ObsidianReviewCount } from './adapters/obsidian/review-count';
import { noteNoticeDeps, showNoteNotice } from './ui/chat/note-notice';
import { askAboutEdits } from './ui/chat/decline-dialog';
import { NoteNameIndex } from './core/notes/note-identity';
import { NotePicker } from './core/notes/note-picker';
import { effectiveAgentFolders, effectiveFolders, effectiveWritableFolders } from './core/vault-tools/scope';
import { VaultTools } from './core/vault-tools/service';
import { ObsidianVault } from './adapters/obsidian/vault';
import { ObsidianVaultWatcher } from './adapters/obsidian/vault-watcher';
import type { VaultWatchPort } from './core/ports/vault-watch';
import { ObsidianActiveNote, selectionLines } from './adapters/obsidian/active-note';
import type { ActiveNotePort } from './core/ports/active-note';
import { vaultToolsSettingsSection } from './ui/settings/vault-tools-section';
import { kineticFolderSettingsSection } from './ui/settings/kinetic-folder-section';
import { agentsSettingsSection } from './ui/settings/agents-section';
import type { ChatData, ChatOptions } from './core/chat/types';
import type { ConversationStorage } from './core/ports/conversation-storage';
import type { CatalogModel } from './core/ports/copilot-runtime';
import type { SettingsStorage } from './core/ports/settings-storage';
import { ConversationStore, type ConversationLoadReport } from './core/conversation-history/store';
import { openStores, type MoveOutcome } from './core/conversation-history/open';
import { ConversationRetention, conversationRetentionSection, type ConversationRetentionSettings } from './core/conversation-history/retention';
import { SessionCleanup } from './core/conversation-history/session-cleanup';
import { InMemoryConversationStorage, ObsidianConversationStorage } from './adapters/obsidian/conversation-storage';
import { CLI_ENVIRONMENT_SECRET_ID, runtimeSection, type RuntimeSettings } from './core/runtime/settings';
import { SettingsStore, type SettingsIssue } from './core/settings/store';
import { ObsidianSettingsStorage } from './adapters/obsidian/settings-storage';
import { CopilotSettingTab } from './ui/settings/settings-tab';
import { confirmDialog } from './ui/settings/confirm-modal';
import type { SettingsTabContext } from './ui/settings/context';
import { runtimeSettingsSection } from './ui/settings/runtime-section';
import { chatSettingsSection } from './ui/settings/chat-section';
import { conversationsSettingsSection } from './ui/settings/conversations-section';
import { actionsSettingsSection } from './ui/settings/actions-section';
import { inlineDiffField } from './ui/editor/inline-diff-view';
import { changeHighlights } from './ui/editor/change-highlights';
import { NO_HIGHLIGHTS } from './core/vault-tools/highlights';
import { ConsoleSink } from './core/diagnostics/console-sink';
import { Logger, type Log } from './core/diagnostics/logger';
import { DiagnosticsService } from './core/diagnostics/service';
import { diagnosticsSection, type DiagnosticsSettings } from './core/diagnostics/settings';
import { FileLogSink } from './adapters/node/file-log-sink';
import { defaultLogFilePath, resolveLogFilePath } from './adapters/node/log-paths';
import { JsonPidFile, pidFilePath } from './adapters/node/pid-file';
import { NodeProcessTable } from './adapters/node/process-table';
import { openFolder } from './adapters/electron/shell';
import { LATENT_READY_EVENT, LatentSemanticIndex } from './adapters/latent/semantic-index';
import type { SemanticIndex } from './core/ports/semantic-index';
import { diagnosticsSettingsSection } from './ui/settings/diagnostics-section';
import { RuntimeManager, type RuntimeManagerOptions } from './core/runtime/manager';
import { describeRuntimeState, isRuntimeNotRunning, type RuntimeStateChanged } from './core/runtime/state';
import { NodeCliLauncher, type NodeCliLauncherOptions } from './adapters/node/cli-launch';
import { SdkCopilotRuntimeFactory } from './adapters/sdk/copilot-runtime';
import { ToolRuleRegistry } from './core/permissions/rules';
import { ObsidianSecretStore } from './adapters/obsidian/secret-store';
import type { SecretStore } from './core/ports/environment';
import { parseEnvironmentLines } from './core/runtime/environment';

// ── Settings ───────────────────────────────────────────────────────────────────

/** The settings sections and their owners (ADR 0012); a capability adds its section here. */
const SETTINGS_SECTIONS = {
  runtime: runtimeSection,
  chatSession: chatSessionSection,
  conversationHistory: conversationRetentionSection,
  kineticFolder: kineticFolderSection,
  vaultTools: vaultToolsSection,
  actions: actionsSection,
  chat: chatSection,
  diagnostics: diagnosticsSection,
};

/** The settings tab sections (ADR 0014); a capability with settings in the tab adds its section here. */
const SETTINGS_TAB_SECTIONS = [runtimeSettingsSection, chatSettingsSection, conversationsSettingsSection, kineticFolderSettingsSection, agentsSettingsSection, skillsSettingsSection, vaultToolsSettingsSection, actionsSettingsSection, diagnosticsSettingsSection];

export type PluginSettings = {
  runtime: RuntimeSettings;
  chatSession: ChatSessionSettings;
  conversationHistory: ConversationRetentionSettings;
  kineticFolder: KineticFolderSettings;
  vaultTools: VaultToolsSettings;
  actions: ActionSettings;
  chat: ChatOptions;
  diagnostics: DiagnosticsSettings;
};

/**
 * The chat views' shared ChatData (conversation-store, design.md Decision 1):
 * the conversations live in the conversation store, the chat options in the
 * settings store. Read on every access, so it follows both stores.
 */
function chatDataOn(plugin: CopilotPlugin): ChatData {
  return {
    get threads() { return plugin.conversations.data.threads; },
    set threads(threads) { plugin.conversations.data.threads = threads; },
    get currentThreadId() { return plugin.conversations.data.currentThreadId; },
    set currentThreadId(id) { plugin.conversations.data.currentThreadId = id; },
    get autoIncludeContext() { return plugin.settingsStore.get('chat').autoIncludeContext; },
    set autoIncludeContext(on) { plugin.settingsStore.get('chat').autoIncludeContext = on; },
  };
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// ── Main Plugin ────────────────────────────────────────────────────────────────

export default class CopilotPlugin extends Plugin {
  /** The one copy of the plugin's settings (plugin-settings). */
  settingsStore!: SettingsStore<PluginSettings>;
  /** The one copy of the conversations (conversation-history, ADR 0025). */
  conversations!: ConversationStore;
  /** What every chat view reads: the conversations and the chat options. */
  chatData!: ChatData;
  /** A failed conversation save has shown its notice in this run (design.md Decision 11). */
  private conversationSaveFailed = false;
  /** Secret storage for "Environment variables" (runtime-connection); null before onload(). */
  private secrets: SecretStore | null = null;
  private stopWatchingSecrets: (() => void) | null = null;
  /** The Copilot runtime (runtime-connection); null before onload() and after onunload(). */
  runtime: RuntimeManager<CopilotSession> | null = null;
  /** Deletes the Copilot sessions of deleted conversations (conversation-delete, ADR 0027). */
  sessionCleanup: SessionCleanup | null = null;
  /** Deletes conversations without a reply for longer than the limit (conversation-retention); null before loadSettings(). */
  retention: ConversationRetention | null = null;
  /** How the move of conversations out of data.json went on this load; the run at load needs it. */
  private moveOutcome: MoveOutcome = 'none';
  /** Rules for the plugin's own tools (tool-permissions); vault-tools and semantic-context register theirs. */
  readonly toolRules = new ToolRuleRegistry();
  /** The vault tools of chat sessions (vault-tools); null before onload(). */
  vaultTools: VaultTools | null = null;
  private obsidianVault?: ObsidianVault;
  private kineticFolderInstance?: KineticFolder;
  private vaultWatcherInstance?: ObsidianVaultWatcher;
  private instructionChangesInstance?: InstructionChanges;
  private agentRegistryInstance?: AgentRegistry;
  private skillRegistryInstance?: SkillRegistry;
  private noteNameIndex?: NoteNameIndex;
  private notePickerInstance?: NotePicker;
  private obsidianActiveNote?: ObsidianActiveNote;
  /** Latent's semantic index (semantic-context, ADR 0048); null before onload(). Consumers filter what it returns by their read scope. */
  semanticIndex: SemanticIndex | null = null;
  availableModels: CatalogModel[] = [];
  /** The catalog load in flight, if any (see `fetchModels`). */
  private catalogLoading?: Promise<void>;
  private editorActionsInstance?: EditorActions;
  private chatViewsInstance?: ChatViews;
  private diagnosticsConsole?: ConsoleSink;
  private diagnosticsLogger?: Logger;
  /** Applies the log settings live; null before onload() and after onunload(). */
  diagnostics: DiagnosticsService | null = null;
  /** The default log file for this vault (ADR 0008, ADR 0016). */
  defaultLogFilePath = '';

  /** The developer console sink of the logger (warn and error, or everything when the file fails). */
  get consoleSink(): ConsoleSink {
    return (this.diagnosticsConsole ??= new ConsoleSink());
  }

  /** The active Markdown note and its selection, for the chat's context items (vault-context). */
  get activeNote(): ActiveNotePort {
    return (this.obsidianActiveNote ??= new ObsidianActiveNote(this.app));
  }

  /** Whether the agent's read tool may read the note at `path`: a too-large context item goes as a reference only then (vault-context). */
  canReadNote = (path: string): boolean => this.vaultTools?.canReadNote(path) ?? false;

  /** The label of an agent-note link in the Agents section: the shortest unique label without a final `.agent` unless another note has that label (vault-agents 5.3, design.md Q4). */
  agentLabel(path: string): string {
    const names = this.noteNames;
    return agentLabelOf(names.identity(path).label, (shortened) => {
      const wanted = shortened.toLowerCase();
      const file = wanted.slice(wanted.lastIndexOf('/') + 1);
      return names.notes().some((other) => {
        if (other === path) return false;
        const base = other.replace(/\.md$/i, '').toLowerCase();
        return base.slice(base.lastIndexOf('/') + 1) === file && names.identity(other).label.toLowerCase() === wanted;
      });
    });
  }

  /** The index every surface takes a note's canonical link and label from (note-link-display, ADR 0032). Built on first use. */
  get noteNames(): NoteNameIndex {
    return (this.noteNameIndex ??= new NoteNameIndex(() => this.vaultPort.notes(), this.logger.forSource('chat-session')));
  }

  /**
   * The notes and headings the chat input's `[[` picker offers (note-link-input).
   * One shared instance, built on first use; `note-mentions` takes it for `@`.
   */
  get notePicker(): NotePicker {
    return (this.notePickerInstance ??= new NotePicker({
      notes: () => this.noteNames.notes(),
      inScope: (path) => this.vaultTools?.canReadNote(path) ?? null,
      identity: (path, subpath) => this.noteNames.identity(path, subpath),
      pathsIgnoringCase: (path) => this.noteNames.pathsIgnoringCase(path),
      resolveLink: (linkpath) => this.vaultPort.resolveLink(linkpath),
      headingsOf: (path) => this.vaultPort.headingsOf(path),
      prepareFuzzy: (query) => this.vaultPort.prepareFuzzy(query),
      log: this.logger.forSource('chat-session'),
    }));
  }

  /**
   * Changes to Markdown notes in batches, for the instruction notes (instruction-notes); custom agents (A3)
   * add their own `watch()` for their folder. Registered once in `onload()`.
   */
  get vaultWatcher(): VaultWatchPort {
    return (this.vaultWatcherInstance ??= new ObsidianVaultWatcher(this.app));
  }

  /** The notes changed since each open session started (instruction-notes); built on first use, watching until unload. */
  get instructionChanges(): InstructionChanges {
    return (this.instructionChangesInstance ??= new InstructionChanges({
      watch: this.vaultWatcher,
      kineticFolder: () => this.kineticFolder(),
      log: this.logger.forSource('chat-session'),
    }));
  }

  /**
   * The agent notes as the next chat session gets them (custom-agents): valid agents and invalid notes with reasons.
   * Built on first use; watches `<Kinetic folder>/agents/` until unload.
   */
  get agents(): AgentRegistry {
    return (this.agentRegistryInstance ??= new AgentRegistry({
      vault: this.vaultPort,
      watch: this.vaultWatcher,
      kineticFolder: () => this.kineticFolder(),
      builtinTools: new Set(CHAT_BUILTIN_TOOL_NAMES),
      // The catalog is unknown until it loads; an empty one counts as unknown.
      models: () => (this.availableModels.length > 0 ? this.availableModels.map((model) => model.id) : null),
      log: this.logger.forSource('custom-agents'),
    }));
  }

  /**
   * The skill notes as chat sessions get them (vault-skills, ADR 0047): valid skills and invalid notes with reasons.
   * Built on first use; watches `<Kinetic folder>/skills/` until unload. The only reader of that folder.
   */
  get skills(): SkillRegistry {
    return (this.skillRegistryInstance ??= new SkillRegistry({
      vault: this.vaultPort,
      watch: this.vaultWatcher,
      kineticFolder: () => this.kineticFolder(),
      reservedNames: pluginCommandNames,
      log: this.logger.forSource('custom-agents'),
    }));
  }

  /** The vault behind the vault tools (vault-tools); reads Obsidian's vault only when used. */
  get vaultPort(): ObsidianVault {
    return (this.obsidianVault ??= new ObsidianVault(this.app));
  }

  /** The plugin's one logger (diagnostics-logging, ADR 0015). Exists before the settings load. */
  get logger(): Logger {
    return (this.diagnosticsLogger ??= new Logger(this.consoleSink));
  }

  /** The editor actions: running an action, the action palette and inline edit (editor-actions). Built on first use. */
  get editorActions(): EditorActions {
    return (this.editorActionsInstance ??= new EditorActions(this.app, {
      runtime: () => this.runtime,
      actionSettings: () => this.settingsStore.get('actions'),
      availableModels: () => this.availableModels,
      refreshEditors: () => this.app.workspace.updateOptions(),
      log: this.logger.forSource('editor-actions'),
    }));
  }

  /** The open chat views: finding, opening and the fan-outs over all of them. Built on first use. */
  get chatViews(): ChatViews {
    return (this.chatViewsInstance ??= new ChatViews({
      workspace: () => this.app.workspace,
      deleteStored: (id) => this.conversations.delete(id),
      cleanUpSessions: () => { void this.sessionCleanup?.run(); },
      conversationLog: () => this.logger.forSource('conversation-history'),
    }));
  }

  /**
   * The Kinetic folder that applies now (instruction-notes, ADR 0042): the setting, or `Kinetic` when its value
   * is invalid (warned once per distinct value). Every capability reads the folder through this.
   */
  kineticFolder(): string {
    return (this.kineticFolderInstance ??= new KineticFolder({
      read: () => this.settingsStore.get('kineticFolder').kineticFolder,
      vault: this.vaultPort,
      log: this.logger.forSource('plugin-settings'),
    })).get();
  }

  /** The valid note agents' names, in picker order. */
  private validAgentNames(): string[] {
    return this.agents.snapshot().valid.map((entry) => entry.definition.name);
  }

  /**
   * The instruction notes of a session about to open (instruction-notes): the root `AGENTS` note and the notes of the
   * Kinetic folder's `instructions` folder, through the vault port, so the vault tools' scope does not apply. One read,
   * then the selected agent's set and one per note agent (instruction-applies-to).
   */
  instructionSets(request: { selected: string; agents: readonly string[] }): Promise<InstructionSets> {
    return readInstructionSets(this.vaultPort, {
      selected: request.selected,
      validAgents: request.agents,
      kineticFolder: this.kineticFolder(),
      toolsCanRead: this.vaultTools?.opensKineticFolder() ?? false,
      log: this.logger.forSource('chat-session'),
    });
  }

  /** What a new session of `agent` would get, read without a log line: the chat's "Instructions:" row (instruction-notes). */
  previewInstructionNotes(agent: string): Promise<InstructionNotes> {
    return readInstructionNotes(this.vaultPort, this.kineticFolder(), { agent, validAgents: this.validAgentNames(), toolsCanRead: this.vaultTools?.opensKineticFolder() ?? false });
  }

  /** Every note with its agents and one budget line per set, read without a log line: the settings section (instruction-applies-to). */
  async previewInstructionOverview(): Promise<InstructionOverview> {
    const candidates = await readInstructionCandidates(this.vaultPort, this.kineticFolder());
    const agents = this.agents.snapshot().valid.map((entry) => ({ name: entry.definition.name, displayName: entry.definition.displayName }));
    return instructionOverview(candidates, { agents, kineticFolder: this.kineticFolder(), toolsCanRead: this.vaultTools?.opensKineticFolder() ?? false });
  }

  /**
   * "New instructions note" (instruction-notes): the next free `Instructions.md` in the instructions folder, created
   * empty with its folders, then opened. Resolves to its path; null when it could not be created (a notice says so).
   */
  async createInstructionsNote(): Promise<string | null> {
    const log = this.logger.forSource('plugin-settings');
    const folder = this.kineticFolder();
    try {
      // A note that appears between the check and the create is retried under the next name.
      for (let attempt = 0; attempt < 5; attempt++) {
        const path = newInstructionsNotePath(folder, (candidate) => this.vaultPort.findIgnoringCase(candidate) !== null);
        if ((await this.vaultPort.createIfAbsent(path, '')) === 'exists') continue;
        log.info('Instructions note created', { path });
        await this.app.workspace.openLinkText(path, '', false);
        return path;
      }
      throw new Error('No free name for a new instructions note');
    } catch (error) {
      log.error('A new instructions note could not be created', { folder }, error);
      new Notice('Kinetic could not create the instructions note. See the log for details.');
      return null;
    }
  }

  /**
   * "New agent" (custom-agents): the next free `New agent.md` in the agents folder, created from the template with its
   * folders, then opened. Resolves to its path; null when it could not be created (a notice says so).
   */
  async newAgentNote(): Promise<string | null> {
    return this.createConfigNote({
      nextPath: newAgentNotePath,
      folderOf: (folder) => folder,
      template: NEW_AGENT_TEMPLATE,
      created: 'Agent note created',
      failed: 'A new agent note could not be created',
      notice: 'Kinetic could not create the agent note. See the log for details.',
    });
  }

  /** "New skill" (vault-skills): as "New agent", in the skills folder. */
  async newSkillNote(): Promise<string | null> {
    return this.createConfigNote({
      nextPath: newSkillNotePath,
      folderOf: skillsFolderOf,
      template: NEW_SKILL_TEMPLATE,
      created: 'Skill note created',
      failed: 'Skill note could not be created',
      notice: 'Kinetic could not create the skill note. See the log for details.',
    });
  }

  private async createConfigNote(spec: {
    nextPath(folder: string, exists: (path: string) => boolean): string;
    /** The folder the failure line names. */
    folderOf(kineticFolder: string): string;
    template: string;
    created: string;
    failed: string;
    notice: string;
  }): Promise<string | null> {
    const log = this.logger.forSource('custom-agents');
    const folder = this.kineticFolder();
    try {
      // A note that appears between the check and the create is retried under the next name.
      for (let attempt = 0; attempt < 5; attempt++) {
        const path = spec.nextPath(folder, (candidate) => this.vaultPort.findIgnoringCase(candidate) !== null);
        if ((await this.vaultPort.createIfAbsent(path, spec.template)) === 'exists') continue;
        log.info(spec.created, { path });
        await this.app.workspace.openLinkText(path, '', false);
        return path;
      }
      throw new Error('No free name for the new note');
    } catch (error) {
      log.error(spec.failed, { folder: spec.folderOf(folder) }, error);
      new Notice(spec.notice);
      return null;
    }
  }

  private safeMarkdownInstance?: SafeMarkdown;

  /** The guard every chat text is rendered through (safe-reply-rendering, ADR 0051); one for the plugin. */
  private get safeMarkdown(): SafeMarkdown {
    return (this.safeMarkdownInstance ??= new SafeMarkdown());
  }

  /** What the chat view needs from the plugin: closures read per call, so the view sees later changes (ChatViewHost). */
  chatViewHost(): ChatViewHost {
    return {
      safeMarkdown: () => this.safeMarkdown,
      chatData: () => this.chatData,
      conversations: () => this.conversations,
      runtime: () => this.runtime,
      activeNote: () => this.activeNote,
      models: () => this.availableModels,
      vaultTools: () => this.vaultTools,
      instructionSets: (request) => this.instructionSets(request),
      previewInstructionNotes: (agent) => this.previewInstructionNotes(agent),
      instructionChanges: () => this.instructionChanges,
      skills: () => this.skills,
      customAgents: () => ({
        agents: () => this.agents.agents(),
        // The notes are read as they are now before a session opens; the count is read after the wait.
        settled: async () => {
          await this.agents.settled();
          return { invalid: this.agents.snapshot().invalid.length };
        },
        builtinTools: new Set(CHAT_BUILTIN_TOOL_NAMES),
        snapshot: () => this.agents.snapshot(),
        onChange: (listener) => this.agents.onChange(listener),
      }),
      log: (source) => this.logger.forSource(source),
      chatSession: () => this.settingsStore.get('chatSession'),
      onVaultToolsChange: (listener) => {
        // The chips follow "Allowed folders" and the "Kinetic folder" alike (instruction-notes).
        const stops = [this.settingsStore.subscribe('vaultTools', () => listener()), this.settingsStore.subscribe('kineticFolder', () => listener())];
        return () => stops.forEach((stop) => stop());
      },
      canReadNote: (path) => this.canReadNote(path),
      noteInScope: (path) => this.vaultTools?.canReadNote(path) ?? null,
      noteNames: () => this.noteNames,
      saveOpenEditors: (path) => this.saveOpenEditors(path),
      notePicker: () => this.notePicker,
      deleteConversation: (id) => this.deleteConversation(id),
      conversationShownElsewhere: (id, view) => this.chatViews.shownElsewhere(id, view as CopilotChatView),
      messagesRemoved: (id, options) => this.messagesRemoved(id, options),
      refreshChatTitles: () => this.refreshChatTitles(),
      reportConversationSaveFailure: () => this.reportConversationSaveFailure(),
    };
  }

  async onload() {
    await this.loadSettings();
    this.startDiagnostics();
    // After the log level applies, so the run's debug lines reach the log; before any chat view exists.
    await this.runRetentionAtLoad();
    // "Environment variables" live in Obsidian's secret storage, not in data.json.
    this.useSecretStore(new ObsidianSecretStore(this.app));
    this.startVaultTools();
    this.vaultWatcherInstance ??= new ObsidianVaultWatcher(this.app);
    this.vaultWatcherInstance.register(this);
    // An invalid "Kinetic folder" warns when the plugin loads and on each change (instruction-notes, ADR 0042).
    this.kineticFolder();
    this.settingsStore.subscribe('kineticFolder', () => { this.kineticFolder(); });
    // Agent notes (custom-agents): the registry watches its folder, reads again when "Kinetic folder" changes, and loads once the vault is indexed.
    const agents = this.agents;
    this.settingsStore.subscribe('kineticFolder', () => agents.reload({ kind: 'kinetic folder' }));
    this.app.workspace.onLayoutReady(() => agents.reload({ kind: 'load' }));
    // Skill notes (vault-skills): the same, for the skills folder.
    const skills = this.skills;
    this.settingsStore.subscribe('kineticFolder', () => skills.reload({ kind: 'kinetic folder' }));
    this.app.workspace.onLayoutReady(() => skills.reload({ kind: 'load' }));
    // Latent's semantic index (semantic-context): nothing waits on it. Looked for once the layout is ready, and again when Latent announces its API (it appeared or reloaded).
    const semanticIndex = new LatentSemanticIndex({ app: this.app, log: this.logger.forSource('semantic-context') });
    this.semanticIndex = semanticIndex;
    this.app.workspace.onLayoutReady(() => semanticIndex.check());
    this.registerEvent(this.app.workspace.on(LATENT_READY_EVENT as 'quit', () => semanticIndex.check({ announced: true })));
    // A note created, deleted or renamed changes which names are unique: the next label lookup rebuilds the index (note-link-display, Decision 3).
    for (const event of ['create', 'delete', 'rename'] as const) {
      this.registerEvent(this.app.vault.on(event as 'rename', (file?: TAbstractFile, oldPath?: string) => {
        this.noteNames.invalidate();
        this.notePickerInstance?.invalidate();
        // A review follows its note when it is renamed or moved, and closes when it is deleted (turn-review, Decision 2).
        if (!file) return;
        if (event === 'rename' && oldPath !== undefined) this.vaultTools?.reviews.renamed(oldPath, file.path);
        else if (event === 'delete') this.vaultTools?.reviews.deleted(file.path);
      }));
    }
    // "Allowed folders" and "Kinetic folder" decide which notes the picker offers (note-link-input, Decision 3; instruction-notes).
    this.settingsStore.subscribe('vaultTools', () => this.notePickerInstance?.invalidate());
    this.settingsStore.subscribe('kineticFolder', () => this.notePickerInstance?.invalidate());
    this.runtime = this.createRuntime();
    this.addSettingTab(this.createSettingTab());

    // The guard of the chat's Markdown (ADR 0051): the first post processor of every render, acting on the chat's own targets only.
    this.registerMarkdownPostProcessor((el) => this.safeMarkdown.process(el), Number.MIN_SAFE_INTEGER);

    // Register CM6 editor extensions for decoration-based streaming
    // The context chips follow the selection of every Markdown editor (vault-context).
    (this.obsidianActiveNote ??= new ObsidianActiveNote(this.app)).register(this);
    this.registerEditorExtension(spinnerPlugin);
    this.registerEditorExtension(requestPositionTracker);
    this.registerEditorExtension(inlineDiffField);
    // The agent's lines of an open review, in every editor of the note (change-highlights).
    const highlights = changeHighlights({
      highlightsOf: (path, text) => this.vaultTools?.reviews.highlightsOf(path, text) ?? NO_HIGHLIGHTS,
      log: this.logger.forSource('vault-tools'),
    });
    this.registerEditorExtension(highlights.extension);
    this.vaultTools?.reviews.subscribe(() => highlights.refresh());

    // Register chat view
    this.registerView(
      VIEW_TYPE_COPILOT_CHAT,
      (leaf) => new CopilotChatView(leaf, this.chatViewHost())
    );
    // Links in chat replies show a page preview on hover (with Ctrl/Cmd, like other views).
    this.registerHoverLinkSource?.(VIEW_TYPE_COPILOT_CHAT, { display: 'Kinetic chat', defaultMod: true });

    // Add ribbon icon for chat
    this.addRibbonIcon('message-square', 'Open Kinetic chat', () => {
      void this.chatViews.activate();
    });

    // Listen for Escape to abort streaming
    this.registerDomEvent(activeDocument, 'keydown', this.editorActions.onKeydown);

    // The built-in command ids, which no action's command may take (editor-actions).
    const builtInIds = new Set<string>();
    const addBuiltInCommand = (command: Command): void => {
      builtInIds.add(command.id); // before addCommand, which prefixes the id with the plugin's
      this.addCommand(command);
    };

    // Chat commands
    addBuiltInCommand({
      id: 'open-chat',
      name: 'Open chat',
      callback: () => {
        void this.chatViews.activate();
      },
    });

    addBuiltInCommand({
      id: 'toggle-chat',
      name: 'Toggle chat',
      callback: () => {
        void this.chatViews.toggle();
      },
    });

    // "New agent" (custom-agents): the same as the Agents section's button; no default hotkey.
    addBuiltInCommand({
      id: 'new-agent',
      name: 'New agent',
      callback: () => {
        void this.newAgentNote();
      },
    });

    // "New skill" (vault-skills): the same as the Skills section's button; no default hotkey.
    addBuiltInCommand({
      id: 'new-skill',
      name: 'New skill',
      callback: () => {
        void this.newSkillNote();
      },
    });

    // Compact or verbose transcript, per chat view (chat-transcript); no default hotkey.
    addBuiltInCommand({
      id: 'toggle-verbose-transcript',
      name: 'Toggle verbose transcript',
      callback: () => {
        void this.chatViews.toggleVerbose();
      },
    });

    // Conversation history and rename (conversation-list, design.md Decision 9); no default hotkeys.
    addBuiltInCommand({
      id: 'open-conversation-history',
      name: 'Open conversation history',
      callback: () => {
        void this.chatViews.withView((view) => view.openHistory());
      },
    });
    addBuiltInCommand({
      id: 'rename-current-conversation',
      name: 'Rename current conversation',
      callback: () => {
        void this.chatViews.withView((view) => view.openRename());
      },
    });
    // conversation-delete (design.md Decision 5); no default hotkey.
    addBuiltInCommand({
      id: 'delete-current-conversation',
      name: 'Delete current conversation',
      callback: () => {
        void this.chatViews.withView((view) => void view.deleteCurrent());
      },
    });

    // Action Palette
    addBuiltInCommand({
      id: 'action-palette',
      name: 'Action palette',
      editorCallback: (editor: Editor) => {
        this.editorActions.openPalette(editor);
      },
    });

    // Inline edit command
    addBuiltInCommand({
      id: 'inline-edit',
      name: 'Inline edit',
      editorCallback: (editor: Editor) => {
        this.editorActions.openInlineEdit(editor);
      },
    });

    // Declines the agent's changes in the active note (turn-review, Decision 11); no default hotkey.
    addBuiltInCommand({
      id: 'decline-agent-changes',
      name: 'Decline agent changes in this note',
      callback: () => {
        void this.declineActiveNote();
      },
    });

    // Right-click context menu: send selection to chat
    this.registerEvent(
      (this.app.workspace as unknown as WorkspaceWithEditorMenu).on('editor-menu', sendSelectionMenu(this.chatViews, selectionLines))
    );

    // Register individual action commands
    const { actions } = this.settingsStore.get('actions');
    const actionIds = actionCommandIds(actions, builtInIds);
    actions.forEach((action, index) => {
      const id = actionIds[index];
      const baseId = actionCommandId(action);
      if (id !== baseId) {
        this.logger.forSource('editor-actions').warn(`Action "${action.name}" got command id ${id}: ${baseId} is already taken`);
      }
      this.addCommand({
        id,
        name: action.icon + ' ' + action.name,
        editorCallback: (editor: Editor) => this.editorActions.run(editor, action),
      });
    });

    // Everything is registered: find and start the CLI in the background (F6).
    void this.runtime.start();
  }

  /**
   * The runtime manager on the Node launcher and the SDK adapter (runtime-connection).
   * `ports` replaces them; only tests pass it.
   */
  createRuntime(
    ports: Partial<Pick<RuntimeManagerOptions<CopilotSession>, 'launcher' | 'factory'>> & {
      /** Replaces the launcher's Node dependencies (file probe, environment source, …); tests only. */
      launcherOptions?: Partial<NodeCliLauncherOptions>;
    } = {},
  ): RuntimeManager<CopilotSession> {
    const log = this.logger.forSource('runtime-connection');
    const processes = this.processPorts(log);
    const manager = new RuntimeManager<CopilotSession>({
      launcher: ports.launcher ?? new NodeCliLauncher({
        pluginId: this.manifest.id,
        runtimeSettings: () => this.settingsStore.get('runtime'),
        logLevel: () => this.settingsStore.get('diagnostics').logLevel,
        log,
        environmentVariables: () => this.environmentVariablesText(),
        permissionLog: this.logger.forSource('tool-permissions'),
        ...(processes ? { pidFile: processes.pidFile, processTable: processes.processTable } : {}),
        ...ports.launcherOptions,
      }),
      factory: ports.factory ?? new SdkCopilotRuntimeFactory(log, process.platform, { sessionLog: this.logger.forSource('chat-session'), permissionLog: this.logger.forSource('tool-permissions'), toolRules: this.toolRules, pluginToolLog: this.logger.forSource('vault-tools'), ...(processes ? { pidFile: processes.pidFile, vaultId: processes.vaultId } : {}) }),
      store: this.settingsStore,
      log,
      platform: process.platform,
      // The parsed variables, so a comment line or blank line does not restart the CLI.
      launchInputs: () => JSON.stringify(parseEnvironmentLines(this.environmentVariablesText(), process.platform).vars),
      // Chat sessions are bound to the old CLI; close them while it still runs.
      beforeStop: (cause) => this.chatViews.resetSessions(cause),
      // The CLI stopped unexpectedly: end what runs on it (runtime-crash-recovery).
      onRuntimeLost: (reason) => this.onRuntimeLost(reason),
    });
    manager.subscribe((event) => this.onRuntimeStateChanged(event));
    return manager;
  }

  /**
   * The PID file of the CLIs this vault's plugin starts, next to the default log
   * file (outside the vault, per vault), and the process table for the leftover
   * sweep (runtime-crash-recovery, Decision 6; ADR 0018). Null before the
   * diagnostics have set the default log file path.
   */
  private processPorts(log: Log): { pidFile: JsonPidFile; processTable: NodeProcessTable; vaultId: string } | null {
    if (!this.defaultLogFilePath) return null;
    const vaultId = (this.defaultLogFilePath.split(/[\\/]/).pop() ?? '').replace(/\.log$/i, '');
    return {
      pidFile: new JsonPidFile(pidFilePath(this.defaultLogFilePath), log),
      processTable: new NodeProcessTable({ platform: process.platform, log }),
      vaultId,
    };
  }

  /**
   * Attaches the secret store of "Environment variables": registers every value
   * with the logger (so it is masked in every log line) now and on each change,
   * and restarts the CLI on a change like a CLI setting.
   */
  useSecretStore(secrets: SecretStore): void {
    this.stopWatchingSecrets?.();
    this.secrets = secrets;
    this.registerVariableSecrets(this.environmentVariablesText());
    this.stopWatchingSecrets = secrets.onChange(CLI_ENVIRONMENT_SECRET_ID, (value) => {
      this.registerVariableSecrets(value ?? '');
      this.runtime?.notifyLaunchInputChanged();
    });
  }

  /** The "Environment variables" text (KEY=value lines); empty without secret storage. */
  environmentVariablesText(): string {
    return this.secrets?.get(CLI_ENVIRONMENT_SECRET_ID) ?? '';
  }

  private registerVariableSecrets(text: string): void {
    for (const [, value] of parseEnvironmentLines(text, process.platform).vars) {
      // A shorter value is masked anyway: only variable names are logged.
      if (value.length >= 4) this.logger.addSecret(value);
    }
  }

  /** Notices and the model catalog follow the runtime state. */
  private onRuntimeStateChanged({ previous, current }: RuntimeStateChanged): void {
    if (previous === current) return; // only the pending restart changed
    switch (current.status) {
      case 'starting':
      case 'stopped':
        this.clearModels();
        return;
      case 'incompatible':
      case 'signed-out':
        // Expected states with a fix the user can do: the notice says which (runtime-health-checks).
        this.clearModels();
        new Notice(describeRuntimeState(current).notRunning, 10000);
        return;
      case 'missing':
        new Notice(current.reason, 8000);
        return;
      case 'failed':
        // A launch that could not even be prepared (e.g. the working directory) keeps its own message.
        new Notice(current.error === null ? current.reason : `Copilot failed to initialize: ${current.reason}`, 8000);
        return;
      case 'ready':
        void this.loadCatalogAfterStart();
        // Sessions of conversations deleted while Copilot was not running (conversation-delete, ADR 0027).
        void this.sessionCleanup?.run();
        return;
    }
  }

  private clearModels(): void {
    if (this.availableModels.length === 0) return;
    this.availableModels = [];
    this.chatViews.populateModelSelects();
  }

  private async loadCatalogAfterStart(): Promise<void> {
    try {
      await this.fetchModels();
      new Notice('GitHub Copilot initialized successfully');
    } catch (error) {
      // The manager found the sign-in lost: the signed-out notice says what to do.
      if (isRuntimeNotRunning(error)) return;
      this.logger.forSource('runtime-connection').error('Failed to fetch available models:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      new Notice(`Copilot could not load models: ${errorMessage}. Retry in plugin settings.`, 8000);
    }
  }

  /**
   * Loads the model catalog. A load already running is joined, not repeated:
   * the load after Copilot became ready and the settings tab's own load (after
   * Reconnect) share one `listModels` call.
   */
  fetchModels(): Promise<void> {
    this.catalogLoading ??= this.loadModels().finally(() => {
      this.catalogLoading = undefined;
    });
    return this.catalogLoading;
  }

  private async loadModels(): Promise<void> {
    const runtime = this.runtime;
    if (!runtime) {
      throw new Error('Copilot client is not connected');
    }
    // The manager discards a list from a connection that was replaced meanwhile.
    const availableModels = await runtime.listModels();
    if (availableModels.length === 0) {
      throw new Error('No available models were returned');
    }
    this.availableModels = availableModels;
    this.logger.forSource('runtime-connection').info('Successfully fetched models:', this.availableModels.length);
    // An agent note's `model` is compared with the catalog once it is known (custom-agents).
    this.agentRegistryInstance?.reload({ kind: 'models' });
    this.chatViews.populateModelSelects();
  }

  /**
   * The CLI stopped unexpectedly (runtime-crash-recovery, Decision 3): every
   * chat view ends its running reply, and running editor actions end with a
   * notice. Nothing is sent again.
   */
  onRuntimeLost(reason: string): void {
    this.chatViews.endRunningTurns(reason);
    this.editorActionsInstance?.abortAll(new RuntimeLost(reason));
  }

  /**
   * Deletes conversation `id` after the user confirmed (conversation-delete,
   * design.md Decision 4): every chat view leaves it and closes its session
   * first, then the store deletes it and its sessions are deleted. Resolves
   * false when it was not deleted; never rejects.
   */
  deleteConversation(id: string): Promise<boolean> {
    return this.chatViews.deleteConversation(id);
  }

  /**
   * An edit removed messages of conversation `id` (message-edit, design.md Decision 7): every chat view shows it
   * without them, and on a reset drops its open session of it.
   */
  messagesRemoved(id: string, options: { reset: boolean }): void {
    this.chatViews.messagesRemoved(id, options);
  }

  /** Every chat view shows its conversation's current title (after a rename). */
  refreshChatTitles(): void {
    this.chatViews.refreshTitles();
  }

  onunload() {
    // Abort any in-flight requests
    this.editorActionsInstance?.abortAll();

    this.instructionChangesInstance?.dispose();
    this.agentRegistryInstance?.dispose();
    this.skillRegistryInstance?.dispose();
    // Close chat sessions, then stop the CLI with a bounded wait; then write
    // what is pending to the log file (later lines reach the console only).
    // Obsidian does not await onunload(), so this runs on in the background.
    const runtime = this.runtime;
    this.runtime = null;
    const diagnostics = this.diagnostics;
    this.diagnostics = null;
    // Saves the chat views queued on close run on; Obsidian does not wait for them.
    void this.conversations?.whenIdle();
    void (runtime ? runtime.shutdown() : Promise.resolve('none'))
      .catch((error: unknown) => {
        this.logger.forSource('runtime-connection').error('Error stopping Copilot SDK client:', error);
      })
      .finally(() => {
        void diagnostics?.close();
      });
  }

  /** Runs `action` on the selection of `editor` (editor-actions); the flow lives in EditorActions. */
  executeAction(editor: Editor, action: CopilotAction): Promise<void> {
    return this.editorActions.run(editor, action);
  }

  /**
   * Opens the settings store on the plugin data file and the conversation store
   * on the plugin folder, moving the conversations out of data.json once
   * (conversation-store, design.md Decision 7); reports when this session
   * cannot save settings, and conversations that could not be read.
   * `ports` replaces the plugin data file and the folder; only tests pass it.
   */
  async loadSettings(ports: { settingsStorage?: SettingsStorage; conversationStorage?: ConversationStorage } = {}) {
    const settingsLog = this.logger.forSource('plugin-settings');
    const conversationLog = this.logger.forSource('conversation-history');
    const opened = await openStores({
      settingsStorage: ports.settingsStorage ?? new ObsidianSettingsStorage(this),
      sections: SETTINGS_SECTIONS,
      settingsOptions: { onListenerError: (error) => settingsLog.error('Settings listener failed:', error) },
      conversationStorage: ports.conversationStorage ?? this.conversationStorage(conversationLog),
      log: conversationLog,
    });
    this.settingsStore = opened.settings;
    this.conversations = opened.conversations;
    this.sessionCleanup = new SessionCleanup(this.conversations, () => this.runtime, conversationLog);
    this.moveOutcome = opened.move;
    this.retention = new ConversationRetention({
      store: this.conversations,
      now: () => Date.now(),
      limitDays: () => this.settingsStore.get('conversationHistory').conversationRetentionDays,
      protectedIds: () => this.retentionProtectedIds(),
      beforeDelete: (ids) => this.chatViews.leaveConversations(ids),
      afterDelete: () => this.sessionCleanup?.run(),
      log: conversationLog,
    });
    this.chatData = chatDataOn(this);
    this.conversationSaveFailed = false;
    if (this.settingsStore.issue) this.reportSettingsIssue(this.settingsStore.issue);
    this.settingsStore.onIssue((issue) => this.reportSettingsIssue(issue));
    this.reportConversationLoad(opened.report);
  }

  /** The conversations the retention limit spares: the saved current one and every chat view's shown and running ones (conversation-retention, Decision 6). */
  private retentionProtectedIds(): Set<string> {
    const ids = new Set<string>();
    const current = this.conversations.data.currentThreadId;
    if (current) ids.add(current);
    for (const id of this.chatViews.heldConversationIds()) ids.add(id);
    return ids;
  }

  /** Why the limit must not run on the settings as they are, or null (conversation-retention, Decision 6). */
  private retentionSkipReason(): 'settings-unreadable' | 'settings-newer' | null {
    const issue = this.settingsStore.issue;
    if (!issue) return null;
    return issue.kind === 'newer-version' ? 'settings-newer' : 'settings-unreadable';
  }

  /** The run at load, before any chat view exists: skipped when the move did not finish or the settings are not trustworthy. */
  private async runRetentionAtLoad(): Promise<void> {
    if (!this.retention) return;
    const move = this.moveOutcome === 'held' ? 'move-held' : this.moveOutcome === 'failed' ? 'move-failed' : null;
    const reason = move ?? this.retentionSkipReason();
    if (reason) {
      this.logger.forSource('conversation-history').debug('Old conversations not checked', { reason, trigger: 'load' });
      return;
    }
    await this.retention.run('load');
  }

  /** Runs the limit after the setting changed; skipped when the settings cannot be saved (conversation-retention, Decision 6). */
  async applyRetention(): Promise<void> {
    const reason = this.retentionSkipReason();
    if (reason) {
      this.logger.forSource('conversation-history').debug('Old conversations not checked', { reason, trigger: 'setting' });
      return;
    }
    await this.retention?.run('setting');
  }

  /** The plugin folder's conversations; in memory for this session when there is no plugin folder (never on desktop). */
  private conversationStorage(log: Log): ConversationStorage {
    const dir = this.manifest?.dir;
    const adapter = this.app?.vault?.adapter;
    if (!dir || !adapter) {
      log.error('No plugin folder: conversations are kept in memory for this session');
      return new InMemoryConversationStorage();
    }
    return new ObsidianConversationStorage(adapter, dir, log);
  }

  /** One notice each for conversations that could not be read and ones saved by a newer version (design.md Decision 11). */
  private reportConversationLoad(report: ConversationLoadReport): void {
    if (report.skipped > 0) {
      new Notice(`Kinetic could not read ${report.skipped} saved ${plural(report.skipped, 'conversation', 'conversations')}. ${plural(report.skipped, 'It was', 'They were')} left as ${plural(report.skipped, 'it is', 'they are')}; see the log.`, 10000);
    }
    if (report.newer > 0) {
      new Notice(`${report.newer} ${plural(report.newer, 'conversation was', 'conversations were')} saved by a newer version of Kinetic. Changes to ${plural(report.newer, 'it', 'them')} will not be saved until you update.`, 10000);
    }
  }

  /**
   * A conversation save failed (the chat view logged it): the first failure in
   * this run shows one notice, later ones only log (design.md Decision 11).
   */
  reportConversationSaveFailure(): void {
    if (this.conversationSaveFailed) return;
    this.conversationSaveFailed = true;
    new Notice('Kinetic could not save a conversation. See the log.', 10000);
  }

  /**
   * Declines the open review of the active note and says how it went (turn-review, Decision 11): the review of the
   * conversation the active chat view shows, else the one with the newest write. Asks first when the user edited
   * the note after the agent (change-sets, D7).
   */
  async declineActiveNote(): Promise<void> {
    const deps = noteNoticeDeps(this.app, this.noteNames, this.logger.forSource('vault-tools'));
    const file = this.app.workspace.getActiveFile();
    const reviews = this.vaultTools?.reviews;
    if (!reviews || !file || file.extension !== 'md') {
      showNoteNotice(NO_ACTIVE_NOTE_NOTICE, deps);
      return;
    }
    const open = reviews.reviewsOf(file.path);
    if (open.length === 0) {
      showNoteNotice(noReviewNoticeParts(file.path), deps);
      return;
    }
    const shown = this.chatViews.shownConversationId();
    const pick = open.find((review) => review.conversationId === shown) ?? open.reduce((newest, review) => (review.at > newest.at ? review : newest));
    if (!(await this.saveBeforeDecline(file.path, deps))) return;
    try {
      const edited = await reviews.editedNotes(pick.conversationId, { path: file.path });
      const choice = edited.length > 0 ? await askAboutEdits(this.app, edited.map((path) => this.noteNames.identity(path).label)) : 'keep';
      if (choice === 'cancel') return;
      const outcome = await reviews.decline(pick.conversationId, file.path, 'command', { overwrite: choice === 'overwrite' });
      if (outcome) showNoteNotice(declineNoticeParts(outcome), deps);
    } catch (error) {
      this.logger.forSource('vault-tools').error(`Decline of ${file.path} by command failed`, error);
      showNoteNotice(declineNoticeParts({ type: 'failed', path: file.path }), deps);
    }
  }

  /** Saves the note's open editors; false (with the notice) when that fails, so nothing is declined. */
  async saveBeforeDecline(path: string, deps: ReturnType<typeof noteNoticeDeps> = noteNoticeDeps(this.app, this.noteNames, this.logger.forSource('vault-tools'))): Promise<boolean> {
    try {
      await this.saveOpenEditors(path);
      return true;
    } catch {
      showNoteNotice(saveFailedNoticeParts(path), deps); // saveOpenEditors logged it.
      return false;
    }
  }

  /** Saves every open Markdown editor of the note, so a decline reads what the user typed (change-highlights, Decision 6). Logs and rejects with the first error. */
  async saveOpenEditors(path: string): Promise<void> {
    const views = this.app.workspace
      .getLeavesOfType('markdown')
      .map((leaf) => leaf.view as MarkdownView)
      .filter((view) => view.file?.path === path);
    const results = await Promise.allSettled(views.map((view) => view.save()));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) {
      this.logger.forSource('vault-tools').error(`Save before decline failed: ${path}`, failed.reason);
      throw failed.reason;
    }
  }

  /** The vault tools on the settings store; their read rules go into toolRules (vault-tools, ADR 0022). */
  startVaultTools(): void {
    const count = new ObsidianReviewCount(this.app);
    this.vaultTools = new VaultTools({
      port: this.vaultPort,
      log: this.logger.forSource('vault-tools'),
      settings: () => this.settingsStore.get('vaultTools'),
      kineticFolder: () => this.kineticFolder(),
      // Built later in onload, so read on each call (semantic-tools).
      semanticIndex: () => this.semanticIndex,
      conversationExists: (id) => this.conversations.data.threads.some((thread) => thread.id === id),
      reviewCount: count,
    });
    this.vaultTools.registerRules(this.toolRules);
    // Reviews end with a restart: the ones open at the end of the last run count as accepted (turn-review, Decision 10).
    const stale = count.read();
    if (stale > 0) {
      new Notice(restartNotice(stale), 10000);
      this.logger.forSource('vault-tools').info(`Reviews accepted by restart: ${stale}`);
      count.write(0);
    }
  }

  /** Starts the log file and applies the log settings live (diagnostics-logging). */
  startDiagnostics(): void {
    const adapter = this.app.vault.adapter;
    this.defaultLogFilePath = defaultLogFilePath({
      platform: process.platform,
      env: process.env,
      homedir: homedir(),
      pluginId: this.manifest.id,
      vaultName: this.app.vault.getName(),
      vaultBasePath: adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null,
    });
    const service = new DiagnosticsService({
      logger: this.logger,
      consoleSink: this.consoleSink,
      store: this.settingsStore,
      resolvePath: (setting) => resolveLogFilePath(setting, this.defaultLogFilePath, process.platform),
      openSink: (path, createFolder, handlers) => new FileLogSink({ path, createFolder, handlers }),
    });
    service.onFileFailed((failure) => {
      new Notice(
        `Kinetic can't write its log file ${failure.path}: ${failure.reason}. Logs go to the developer console until the log-file path changes.`,
        10000,
      );
    });
    this.diagnostics = service;
    service.start();
  }

  /** Opens the folder of the current log file, or says that it does not exist. */
  async openLogFolder(): Promise<void> {
    const folder = dirname(this.diagnostics?.currentPath ?? this.defaultLogFilePath);
    if (!existsSync(folder)) {
      new Notice(`Log folder does not exist: ${folder}`);
      return;
    }
    const error = await openFolder(folder);
    if (error) new Notice(`Kinetic could not open ${folder}: ${error}`);
  }

  /** The settings tab with one section per capability (ADR 0014). */
  createSettingTab(): CopilotSettingTab {
    const context: SettingsTabContext = {
      store: this.settingsStore,
      platform: process.platform,
      models: () => this.availableModels,
      runtimeState: () => this.runtime?.state ?? { status: 'stopped' },
      pendingRestart: () => this.runtime?.pendingRestart ?? null,
      subscribeRuntime: (listener) => this.runtime?.subscribe(listener) ?? (() => {}),
      loadCatalog: async () => {
        await this.fetchModels();
        return this.availableModels.length;
      },
      reconnect: async () => (this.runtime ? this.runtime.reconnect('Reconnect') : { status: 'stopped' }),
      checkSignIn: async () => (this.runtime ? this.runtime.checkSignIn() : { status: 'stopped' }),
      confirm: (options) => confirmDialog(this.app, options),
      conversations: {
        dueCount: (days) => this.retention?.dueCount(days) ?? 0,
        applyRetention: () => this.applyRetention(),
      },
      defaultLogFilePath: this.defaultLogFilePath,
      openLogFolder: () => this.openLogFolder(),
      semanticStatus: () => this.semanticIndex?.status() ?? { available: false, reason: 'absent' },
      checkFolders: (entries) => effectiveFolders(entries, { normalize: (path) => this.vaultPort.normalize(path), configDir: this.vaultPort.configDir, kineticFolder: this.kineticFolder() }),
      checkWritableFolders: (writable, allowed) => {
        const base = { normalize: (path: string) => this.vaultPort.normalize(path), configDir: this.vaultPort.configDir, kineticFolder: this.kineticFolder() };
        return effectiveWritableFolders(writable, { ...base, allowed: effectiveFolders(allowed, base) });
      },
      kineticFolder: {
        check: (raw) => effectiveKineticFolder(raw, this.vaultPort),
        instructionsFolderExists: () => this.vaultPort.stat(instructionsFolderOf(this.kineticFolder()))?.type === 'folder',
        previewOverview: () => this.previewInstructionOverview(),
        newInstructionsNote: () => this.createInstructionsNote(),
        openNote: (path) => void this.app.workspace.openLinkText(path, '', false),
      },
      agents: {
        refresh: () => {
          this.agents.reload({ kind: 'section' });
          return this.agents.settled();
        },
        snapshot: () => this.agents.snapshot(),
        folders: (note) => {
          const base = { normalize: (path: string) => this.vaultPort.normalize(path), configDir: this.vaultPort.configDir, kineticFolder: this.kineticFolder() };
          const settings = this.settingsStore.get('vaultTools');
          const scope = { ...base, allowed: effectiveFolders(settings.vaultToolsFolders, base) };
          return effectiveAgentFolders({ name: note.definition.name, ...note.folders }, scope, effectiveWritableFolders(settings.vaultWritableFolders ?? [], scope));
        },
        onChange: (listener) => {
          const stops = [this.agents.onChange(listener), this.settingsStore.subscribe('vaultTools', () => listener())];
          return () => stops.forEach((stop) => stop());
        },
        kineticFolder: () => this.kineticFolder(),
        folderExists: () => this.vaultPort.stat(agentsFolderOf(this.kineticFolder()))?.type === 'folder',
        models: () => (this.availableModels.length > 0 ? this.availableModels.map((model) => model.id) : null),
        label: (path) => this.agentLabel(path),
        openNote: (path) => void this.app.workspace.openLinkText(path, '', false),
        newAgentNote: () => this.newAgentNote(),
      },
      skills: {
        refresh: () => {
          this.skills.reload({ kind: 'section' });
          return this.skills.settled();
        },
        snapshot: () => this.skills.snapshot(),
        onChange: (listener) => this.skills.onChange(listener),
        kineticFolder: () => this.kineticFolder(),
        folderExists: () => this.vaultPort.stat(skillsFolderOf(this.kineticFolder()))?.type === 'folder',
        openNote: (path) => void this.app.workspace.openLinkText(path, '', false),
        newSkillNote: () => this.newSkillNote(),
      },
      log: this.logger.forSource('runtime-connection'),
      environmentVariables: {
        available: () => this.secrets?.available ?? false,
        get: () => this.environmentVariablesText(),
        set: (text) => this.secrets?.set(CLI_ENVIRONMENT_SECRET_ID, text),
      },
    };
    return new CopilotSettingTab(this.app, this, context, SETTINGS_TAB_SECTIONS);
  }

  private reportSettingsIssue(issue: SettingsIssue): void {
    const message = issue.kind === 'newer-version'
      ? 'Kinetic: settings were saved by a newer version of the plugin. Changes in this session will not be saved.'
      : 'Kinetic: settings could not be read. Changes in this session will not be saved.';
    this.logger.forSource('plugin-settings').warn(message, issue);
    new Notice(message, 10000);
  }
}
