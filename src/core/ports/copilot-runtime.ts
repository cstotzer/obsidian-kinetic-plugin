// The CopilotRuntime port (runtime-connection; design.md of runtime-manager,
// Decision 2). One CLI process and its connection, implemented on the SDK in
// src/adapters/sdk/. The session type is a parameter: core never names the
// SDK's session type (chat-session replaces it with a session port later).

import type { CliLogLevel } from '../diagnostics/levels';
import type { EnvironmentSourceKind } from './environment';
import type { AuthStatus } from '../runtime/auth';
import type { SessionKind } from '../permissions/types';

/** The CLI's version and protocol (status.get). */
export interface CliStatus {
  version: string;
  protocolVersion: number;
}

/** Everything needed to start one CLI process. */
export interface CliLaunch {
  cliPath: string;
  env: Record<string, string>;
  /** The plugin-owned working directory of the CLI and its sessions (ADR 0009). */
  workingDirectory: string;
  logLevel: CliLogLevel;
}

/** Where the CLI's environment came from for one start (cli-environment-and-discovery, Decision 1). */
export interface LaunchEnvironment {
  source: EnvironmentSourceKind;
  /** The login shell's name (zsh, bash, …), when one was used or tried. */
  shell?: string;
  durationMs: number;
  /** Set when the lookup failed and Obsidian's environment was used instead. */
  fallbackReason?: string;
  /** "Use login shell environment" is off. */
  loginShellOff?: boolean;
}

/** What the launcher found for the current settings. `environment` is absent only from launchers without one (tests). */
export type LaunchPlan =
  | { kind: 'launch'; launch: CliLaunch; foundBy: string; environment?: LaunchEnvironment }
  | { kind: 'missing'; reason: string; sandbox?: 'flatpak' | 'snap'; environment?: LaunchEnvironment }
  /** A CLI path is known, but it cannot be started (e.g. the working directory could not be created). */
  | { kind: 'unusable'; reason: string; cliPath: string | null; environment?: LaunchEnvironment };

export interface CliLauncher {
  /** Finds the CLI and prepares its launch from the current settings. Never throws. */
  prepare(): Promise<LaunchPlan>;
  /** The version the CLI file prints (`--version`), or null; used when a start failed with a protocol mismatch. */
  probeVersion?(launch: CliLaunch): Promise<string | null>;
}

/** A sub-agent the plugin defines for a session (ADR 0024). Plain data: no SDK types, no paths. */
export interface AgentDefinition {
  /** Unique, kebab-case. */
  name: string;
  displayName: string;
  /** Written for the main agent: when to pick it. */
  description: string;
  prompt: string;
  /** Tool names; never more than the session's filter offers, and never left out (the SDK reads that as all tools; ADR 0024). */
  tools: readonly string[];
  /** A model id the agent prefers (custom-agents); left out, the agent inherits the chat's model. Never a requirement. */
  model?: string;
  /** `false` turns delegation to the agent off (custom-agents); left out, the SDK's default applies. */
  infer?: boolean;
}

/** One skill as the catalog lists it: plain data, no path. */
export interface SessionSkill {
  name: string;
  description: string;
  argumentHint?: string;
  userInvocable: boolean;
  disableModelInvocation: boolean;
}

/** The host's side of a session's skills: the list as it is now, and one skill's instructions (null when gone). */
export interface SessionSkillSource {
  list(): readonly SessionSkill[];
  read(name: string): Promise<string | null>;
}

export interface SessionOptions {
  /** Chat, or an editor action / inline edit: sets the tool filter and the permission policy (tool-permissions). */
  kind: SessionKind;
  model: string;
  systemMessage: string;
  /**
   * The user's standing instructions as plain text (ADR 0024; vault-instructions-note), never a path.
   * Chat sessions only; an action session ignores it.
   */
  instructions?: string;
  /** The plugin's own tools (ADR 0022). Only chat sessions get them; an action session ignores them. */
  tools?: readonly PluginTool[];
  /** Sub-agents for a chat session (ADR 0024); an action session ignores them. */
  agents?: readonly AgentDefinition[];
  /**
   * The session's skills (vault-skills, ADR 0047), passed to the CLI through its skill provider on create and
   * resume, never as folders. Chat sessions only; an action session ignores it.
   */
  skills?: SessionSkillSource;
  /** Built-in sub-agents to hide in a chat session; an action session ignores them. */
  hiddenBuiltinAgents?: readonly string[];
  /**
   * The name of the note agent the conversation selected (agent-picker, ADR 0044), one of `agents`; absent is "Chat".
   * A new session starts with it; a resumed one is set to it right after the resume. Chat sessions only.
   */
  selectedAgent?: string;
  /**
   * A resume of "Chat" whose session ran a note agent: the runtime sets the session back to the main agent after the
   * resume. Without it a "Chat" resume makes no agent request. Chat sessions only; a resume only.
   */
  deselectAgent?: true;
  /**
   * A line added to every user prompt of a chat session (note-link-guidance, Decision 5), without changing what
   * the plugin stores or shows. Chat sessions only; an action session ignores it, like `tools` and `agents`.
   */
  linkReminder?: string;
  /**
   * A block for the agent that reaches the model as the turn's additional context, once (turn-review, Decision 7):
   * called for every root prompt, null when there is none. Never part of the user's message. Chat sessions only.
   */
  promptContext?: () => string | null;
}

/** The call a plugin tool's handler runs for. */
export interface PluginToolCall {
  toolCallId: string;
}

/**
 * What a plugin tool returns (ADR 0022). Handlers never throw: a refusal or
 * failure is `ok: false` with the full text for the model and a short reason
 * that the transcript's block shows. `refused` marks a refusal by the plugin
 * (shown as refused, not failed; tool-block-outcomes, ADR 0023).
 */
export type PluginToolResult =
  | { ok: true; text: string }
  | { ok: false; forModel: string; reason: string; refused?: true };

/** A tool the plugin defines in core and passes to chat sessions (ADR 0022). No SDK types. */
export interface PluginTool {
  name: string;
  /** Written for the model. */
  description: string;
  /** JSON schema of the arguments, `type: 'object'`. */
  parameters: Record<string, unknown>;
  /** Read tools run without a card; write tools always ask (ADR 0021). */
  access: 'read' | 'write';
  handler(args: unknown, call: PluginToolCall): Promise<PluginToolResult>;
}

export interface ModelInfo {
  id: string;
  name: string;
  disabledByPolicy: boolean;
  /** The model's prompt limit in tokens, when the catalog gives one (vault-context, context budget). */
  maxPromptTokens?: number;
}

/** A model of the catalog as the chat and the inline edit list it. */
export interface CatalogModel {
  id: string;
  name: string;
  maxPromptTokens?: number;
}

export type RuntimeConnectionStatus = 'idle' | 'starting' | 'ready' | 'stopped' | 'failed';

/** One CLI process. Used once: a stopped or failed runtime is dropped and a new one created. */
export interface CopilotRuntime<S> {
  readonly status: RuntimeConnectionStatus;
  /** The OS process id of the spawned CLI, for log lines; null or absent when unknown. */
  readonly processId?: number | null;
  /** Starts the CLI and connects; rejects with the start error. */
  start(launch: CliLaunch): Promise<void>;
  /** Asks the CLI to stop and waits for it, including the process's exit. */
  stop(): Promise<void>;
  /** Ends the CLI process without waiting for it. */
  forceStop(): Promise<void>;
  createSession(options: SessionOptions): Promise<S>;
  resumeSession(sessionId: string, options: SessionOptions): Promise<S>;
  /**
   * Deletes a session from the CLI's store (conversation-delete, ADR 0027):
   * 'deleted', or 'gone' when the CLI no longer has it. Rejects on other errors.
   */
  deleteSession(sessionId: string): Promise<'deleted' | 'gone'>;
  listModels(): Promise<ModelInfo[]>;
  /** The CLI's version and protocol. Only on a started runtime (the SDK would otherwise start one). */
  getStatus(): Promise<CliStatus>;
  /** Who is signed in. Only on a started runtime. */
  getAuthStatus(): Promise<AuthStatus>;
  /**
   * Fires once when the CLI process exits and neither stop() nor forceStop() was
   * called (runtime-crash-recovery, Decision 2). Returns the unsubscribe function.
   */
  onExit(listener: (exit: CliExit) => void): () => void;
}

/** How the CLI process ended, for a crash (runtime-crash-recovery, Decision 1). */
export interface CliExit {
  code: number | null;
  signal: string | null;
  /** The last stderr lines of this process, oldest first (at most 50). */
  lastStderr: string[];
}

export interface CopilotRuntimeFactory<S> {
  create(): CopilotRuntime<S>;
  /** The minimum CLI version the runtime needs (the SDK's own); null when unknown (no check). */
  readonly minCliVersion?: string | null;
}

/**
 * The CLI and the plugin speak no common protocol (runtime-health-checks,
 * Decision 4). Thrown by CopilotRuntime.start(); the manager turns it into
 * the state `incompatible`.
 */
export class CliProtocolMismatch extends Error {
  constructor(
    readonly direction: 'cli-too-old' | 'plugin-too-old',
    /** The protocol the CLI reported; null when it reported none. */
    readonly serverProtocol: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'CliProtocolMismatch';
  }
}

/** True for a CliProtocolMismatch, also from another copy of this module (checked by name). */
export function isCliProtocolMismatch(error: unknown): error is CliProtocolMismatch {
  return error instanceof Error && error.name === 'CliProtocolMismatch';
}
