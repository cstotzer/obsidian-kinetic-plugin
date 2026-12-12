// What a settings tab section gets to work with (ADR 0014). Sections reach
// plugin services only through this context; they never import main.ts.

import type { SemanticStatus } from '../../core/ports/semantic-index';
import type { SettingsAccess } from '../../core/settings/store';
import type { TabSectionInfo } from '../../core/settings/tab-sections';
import type { RuntimeSettings } from '../../core/runtime/settings';
import type { ChatSessionSettings } from '../../core/chat-session/settings';
import type { ConversationRetentionSettings } from '../../core/conversation-history/retention';
import type { ActionSettings } from '../../core/actions/settings';
import type { DiagnosticsSettings } from '../../core/diagnostics/settings';
import type { VaultToolsSettings } from '../../core/vault-tools/settings';
import type { AgentFolders, EffectiveFolders, WritableFolders } from '../../core/vault-tools/scope';
import type { KineticFolderSettings } from '../../core/kinetic-folder/settings';
import type { EffectiveKineticFolder } from '../../core/kinetic-folder/folder';
import type { AgentSnapshot } from '../../core/custom-agents/registry';
import type { ValidAgentNote } from '../../core/custom-agents/validity';
import type { SkillSnapshot } from '../../core/skills/registry';
import type { InstructionNotes } from '../../core/chat-session/instruction-notes';
import type { Log } from '../../core/diagnostics/logger';
import type { PendingRestart, RuntimeState, RuntimeStateChanged } from '../../core/runtime/state';

/** The settings sections the tab reads and writes. */
export type TabSettings = {
  runtime: RuntimeSettings;
  chatSession: ChatSessionSettings;
  conversationHistory: ConversationRetentionSettings;
  kineticFolder: KineticFolderSettings;
  vaultTools: VaultToolsSettings;
  actions: ActionSettings;
  diagnostics: DiagnosticsSettings;
};

export interface ConfirmOptions {
  title: string;
  message: string;
  /** Text of the confirm button (warning style). */
  confirmText: string;
}

export interface SettingsTabContext {
  store: SettingsAccess<TabSettings>;
  /** `process.platform`, injectable for tests: picks the path texts. */
  platform: string;
  /** The current model catalog. */
  models(): readonly { id: string; name: string }[];
  /** The current runtime state (runtime-connection). */
  runtimeState(): RuntimeState;
  /** A settings restart waiting for running replies and actions, or null. */
  pendingRestart(): PendingRestart | null;
  /** Listens for runtime state changes; the returned function stops listening. */
  subscribeRuntime(listener: (event: RuntimeStateChanged) => void): () => void;
  /** Loads the model catalog again; resolves to the number of models, rejects on failure. */
  loadCatalog(): Promise<number>;
  /** Restarts the Copilot connection with the current settings; resolves with the state afterwards. */
  reconnect(): Promise<RuntimeState>;
  /** "Check again" in signed-out: asks the CLI again, restarting it once if needed. */
  checkSignIn(): Promise<RuntimeState>;
  /** Latent's status now, for the "Semantic search" line (semantic-tools). */
  semanticStatus(): SemanticStatus;
  /** The conversation retention limit (conversation-retention, design.md Decision 7). */
  conversations: {
    /** How many conversations a limit of `days` would delete now. */
    dueCount(days: number): number;
    /** Deletes the conversations due under the saved limit; never rejects. */
    applyRetention(): Promise<void>;
  };
  /** Asks the user to confirm; resolves true only when the user confirms. */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** The default log file for this vault, shown as the placeholder of "Log-file path". */
  defaultLogFilePath: string;
  /** Opens the folder of the current log file, or shows a notice that it does not exist. */
  openLogFolder(): Promise<void>;
  /** "Allowed folders" entries as vault tools use them: the usable folders and the ignored entries (vault-tools). */
  checkFolders(entries: readonly string[]): EffectiveFolders;
  /**
   * "Writable folders" entries as the write tools use them, checked against the "Allowed folders" entries as typed
   * (not yet saved): the usable folders and the ignored entries (writable-folders, ADR 0045).
   */
  checkWritableFolders(writable: readonly string[], allowed: readonly string[]): WritableFolders;
  /** The Kinetic folder section (instruction-notes). */
  kineticFolder: {
    /** The folder a typed value gives, or the default with the reason; no log line. */
    check(raw: string): EffectiveKineticFolder;
    /** Whether the instructions folder of the folder that applies exists. */
    instructionsFolderExists(): boolean;
    /** The notes a new session would get, with their status and the budget used; never rejects, logs nothing. */
    previewNotes(): Promise<InstructionNotes>;
    /** Creates the next free `Instructions.md`, opens it and logs its path; resolves to the path, null when it failed. */
    newInstructionsNote(): Promise<string | null>;
    /** Opens the note at the vault path. */
    openNote(path: string): void;
  };
  /** The "Agents" section (custom-agents). */
  agents: {
    /** Reads the agent notes again; resolves when the pass is done, never rejects. */
    refresh(): Promise<void>;
    /** The agents as the last pass left them. */
    snapshot(): AgentSnapshot;
    /** The agent's folders checked against the live "Allowed folders" and "Writable folders" (agent-scopes). */
    folders(note: ValidAgentNote): AgentFolders;
    /** Calls `listener` after every pass and every change of the vault tools' settings (the folders follow them); returns the way to stop. */
    onChange(listener: () => void): () => void;
    /** The Kinetic folder that applies (the agents folder is inside it), no log line. */
    kineticFolder(): string;
    /** Whether the agents folder exists. */
    folderExists(): boolean;
    /** The model catalog's ids; null while unknown. */
    models(): readonly string[] | null;
    /** The note's shortest unique label (note-link-display), never a path or `.md`. */
    label(path: string): string;
    /** Opens the note at the vault path. */
    openNote(path: string): void;
    /** Creates the next free agent note and opens it; null when it could not be created. */
    newAgentNote(): Promise<string | null>;
  };
  /** The "Skills" section (vault-skills); the Agents section reads the valid skills too. */
  skills: {
    /** Reads the skill notes again; resolves when the pass is done, never rejects. */
    refresh(): Promise<void>;
    /** The skills as the last pass left them. */
    snapshot(): SkillSnapshot;
    /** Calls `listener` after every pass; returns the way to stop. */
    onChange(listener: () => void): () => void;
    /** The Kinetic folder that applies (the skills folder is inside it), no log line. */
    kineticFolder(): string;
    /** Whether the skills folder exists. */
    folderExists(): boolean;
    /** Opens the note at the vault path. */
    openNote(path: string): void;
    /** Creates the next free skill note and opens it; null when it could not be created. */
    newSkillNote(): Promise<string | null>;
  };
  /** Log for the tab's own diagnostics (diagnostics-logging). */
  log: Log;
  /** "Environment variables" (KEY=value lines) in Obsidian's secret storage; not in data.json. */
  environmentVariables: {
    /** False without secret storage (Obsidian before 1.11.4): the setting is not shown. */
    available(): boolean;
    get(): string;
    set(text: string): void;
  };
}

export type CatalogState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'loaded'; count: number }
  | { state: 'failed'; error: string };

/** What the tab shell offers its sections. */
export interface SettingsTabShell {
  /** Renders the whole tab again (after structural changes). */
  redraw(): void;
  readonly catalog: CatalogState;
  /** Loads the catalog again, unless it is already loading; then redraws. */
  reloadCatalog(): Promise<void>;
  /** Lets the runtime section show the loading state in place, without a redraw. */
  showCatalogLoading?: () => void;
  /** Runs `cleanup` when the tab is redrawn or closed (e.g. to stop a subscription). */
  onCleanup(cleanup: () => void): void;
}

export interface SettingsTabSection {
  info: TabSectionInfo;
  /** False hides the section (default: it applies). */
  applies?(context: SettingsTabContext): boolean;
  render(containerEl: HTMLElement, context: SettingsTabContext, tab: SettingsTabShell): void;
}
