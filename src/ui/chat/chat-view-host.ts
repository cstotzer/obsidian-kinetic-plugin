import type { ChatData } from '../../core/chat/types';
import type { InstructionChanges } from '../../core/chat-session/instruction-changes';
import type { InstructionNotes, InstructionSets } from '../../core/chat-session/instruction-notes';
import type { ChatSessionSettings } from '../../core/chat-session/settings';
import type { ConversationStore } from '../../core/conversation-history/store';
import type { Log } from '../../core/diagnostics/logger';
import type { ActiveNotePort } from '../../core/ports/active-note';
import type { AgentSnapshot } from '../../core/custom-agents/registry';
import type { AgentDefinition, CatalogModel } from '../../core/ports/copilot-runtime';
import type { CopilotSession } from '../../core/ports/copilot-session';
import type { NoteNameIndex } from '../../core/notes/note-identity';
import type { NotePicker } from '../../core/notes/note-picker';
import type { RuntimeManager } from '../../core/runtime/manager';
import type { SkillRegistry } from '../../core/skills/registry';
import type { VaultTools } from '../../core/vault-tools/service';
import type { SafeMarkdown } from './safe-render';

/** The agent notes as the selection reads them (agent-picker). */
export type AgentRegistrySnapshot = Pick<AgentSnapshot, 'all' | 'valid' | 'invalid'>;

/**
 * What the chat view needs from the plugin, and no more. `main.ts` builds it from
 * closures over the plugin (`chatViewHost()`), so everything that can change after
 * the view exists is read per call, as the view read the plugin's members before.
 */
export interface ChatViewHost {
  chatData(): ChatData;
  conversations(): Pick<ConversationStore, 'save' | 'saveIndex' | 'rename' | 'summaries' | 'recordSession'>;
  runtime(): RuntimeManager<CopilotSession> | null;
  activeNote(): ActiveNotePort;
  models(): readonly CatalogModel[];
  vaultTools(): Pick<VaultTools, 'tools' | 'agents' | 'agentFolders' | 'writesEnabled' | 'reviews' | 'declinedNotes'> | null;
  /** The instruction notes for a session about to open: the selected agent's set and one per note agent (instruction-applies-to); never rejects. */
  instructionSets(request: { selected: string; agents: readonly string[] }): Promise<InstructionSets>;
  /** What a new session of `agent` (`chat` or a note agent) would get, read without a log line (instruction-notes); never rejects. */
  previewInstructionNotes(agent: string): Promise<InstructionNotes>;
  /**
   * The agent notes (custom-agents): the valid agents as of now, a wait for pending reads that resolves with the
   * number of invalid notes (never rejects), the built-in tool names the chat filter offers, and (agent-picker) the
   * snapshot of valid and invalid notes with its change events, for the agent menu and the selection. Null without them.
   */
  /** The skill notes (vault-skills); null before the plugin has them. */
  skills(): Pick<SkillRegistry, 'snapshot' | 'read' | 'settled' | 'onChange'> | null;
  customAgents(): {
    agents(): readonly AgentDefinition[];
    settled(): Promise<{ invalid: number }>;
    builtinTools: ReadonlySet<string>;
    snapshot(): AgentRegistrySnapshot;
    onChange(listener: () => void): () => void;
  } | null;
  /** The notes changed since each open session started (instruction-notes). */
  instructionChanges(): InstructionChanges;
  /** The guard every chat text is rendered through (safe-reply-rendering, ADR 0051); one for the plugin. */
  safeMarkdown(): Pick<SafeMarkdown, 'render'>;
  /** The logger of one source (`logger.forSource(source)`). */
  log(source: string): Log;
  /** The chat session settings, read per call (`settingsStore.get('chatSession')`). */
  chatSession(): ChatSessionSettings;
  /** Calls `listener` when the vault tool settings change; returns the unsubscribe function. */
  onVaultToolsChange(listener: () => void): () => void;
  canReadNote(path: string): boolean;
  /** Whether the vault tools' scope allows the note at `path`, without a log line; null without the vault tools service. */
  noteInScope(path: string): boolean | null;
  /** The index of note names: a note's canonical link and shortest unique label (note-link-display). */
  noteNames(): Pick<NoteNameIndex, 'identity' | 'has' | 'pathsIgnoringCase'>;
  /** Saves the note's open editors before a decline; rejects when saving fails (change-highlights, Decision 6). */
  saveOpenEditors(path: string): Promise<void>;
  /** The note picker of the chat input's `[[` completion (note-link-input); one shared instance. */
  notePicker(): Pick<NotePicker, 'notes' | 'headings' | 'insertText' | 'hashText' | 'hashChoice'>;
  deleteConversation(id: string): Promise<boolean>;
  /** Whether a chat view other than `view` shows conversation `id` (turn-review, Decision 9). */
  conversationShownElsewhere(id: string, view: unknown): boolean;
  messagesRemoved(id: string, options: { reset: boolean }): void;
  refreshChatTitles(): void;
  reportConversationSaveFailure(): void;
}
