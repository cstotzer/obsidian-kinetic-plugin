// The CopilotRuntime port on @microsoft/copilot-sdk (runtime-connection;
// design.md of runtime-manager, Decision 2). One CopilotClient per CLI process,
// spawned from the explicit path with the explicit environment (TCP on
// Windows, stdio elsewhere). Every session runs in the plugin-owned working
// directory (ADR 0009) with the tool filter, hook and permission broker of its
// kind (tool-permissions, ADR 0021): chat asks the user, actions get no tools.
//
// It also logs the spawned CLI process (pid, exit, live count), so a DEBUG log
// proves that a Reconnect or an unload ended the old CLI (runtime-manager task
// 7.8). The SDK has no public pid: the child is read from the SDK's private
// field `cliProcess` (CLI_PROCESS_FIELD), guarded by tests/build-patches.test.cjs.

import {
  CopilotClient,
  RuntimeConnection,
  type CopilotClientOptions,
  type CopilotSession as SdkCopilotSession,
  type CreateSessionOptions,
} from '@microsoft/copilot-sdk';
import type { Log } from '../../core/diagnostics/logger';
import type { PidFile } from '../../core/ports/processes';
import {
  CliProtocolMismatch,
  type CliExit,
  type CliLaunch,
  type CliStatus,
  type CopilotRuntime,
  type CopilotRuntimeFactory,
  type ModelInfo,
  type RuntimeConnectionStatus,
  type SessionOptions,
  type SessionSkill,
} from '../../core/ports/copilot-runtime';
import type { AuthKind, AuthStatus } from '../../core/runtime/auth';
import type { CopilotSession } from '../../core/ports/copilot-session';
import { SdkSession } from './session';
import { PermissionBroker } from '../../core/permissions/broker';
import { AgentToolLimit } from '../../core/permissions/agent-tools';
import { KnownTools } from '../../core/permissions/known-tools';
import { SkillCalls } from '../../core/permissions/skill-calls';
import { ToolRuleRegistry, type ToolRuleLookup } from '../../core/permissions/rules';
import {
  availableToolsFor,
  chatStaticToolNames,
  excludedToolsFor,
  CHAT_MANAGED_ASK_RULES,
  CLI_BUILTIN_SKILL_NAMES,
  createPermissionHandler,
  createPreToolUseHook,
  managedPolicyFor,
} from './permissions';
import { SessionToolMetadata } from './offered-tools';
import { EndingsSink, toSdkTool } from './plugin-tools';
import { createPromptContextHook } from './prompt-hook';

/** The SDK's COPILOT_CLI_VERSION, put in by build.js (esbuild define); tests set the global. */
declare const __COPILOT_SDK_CLI_VERSION__: string | undefined;

/** The minimum CLI version: the CLI version the bundled SDK was built for. Null when unknown. */
export const MIN_CLI_VERSION: string | null =
  typeof __COPILOT_SDK_CLI_VERSION__ === 'string' ? __COPILOT_SDK_CLI_VERSION__ : null;

const MISMATCH_REPORTS = /SDK protocol version mismatch: SDK supports versions (\d+)-(\d+), but server reports version (\d+)/;
const MISMATCH_NONE = /SDK protocol version mismatch: .*server does not report a protocol version/;

/**
 * The one place that reads the SDK's protocol-mismatch texts (design.md of
 * runtime-health-checks, Decision 4; guarded by tests/sdk-protocol-guard.test.cjs).
 * Anything else is `other`, so it stays a failed start.
 */
export function classifyStartError(error: unknown):
  | { kind: 'protocol-mismatch'; direction: 'cli-too-old' | 'plugin-too-old'; serverProtocol: number | null }
  | { kind: 'other' } {
  const message = error instanceof Error ? error.message : '';
  const reports = MISMATCH_REPORTS.exec(message);
  if (reports) {
    const server = Number(reports[3]);
    return { kind: 'protocol-mismatch', direction: server > Number(reports[2]) ? 'plugin-too-old' : 'cli-too-old', serverProtocol: server };
  }
  if (MISMATCH_NONE.test(message)) return { kind: 'protocol-mismatch', direction: 'cli-too-old', serverProtocol: null };
  return { kind: 'other' };
}

/** The CLI's texts for a managed permission rule it rejects at session creation (github-mcp-asks, Decision 4). */
const MANAGED_RULE_ERROR = /managed (MCP )?permission rule|Invalid rule format/i;

const AUTH_KINDS: Record<string, AuthKind> = {
  env: 'environment-token',
  token: 'environment-token',
  user: 'copilot-login',
  'gh-cli': 'github-cli',
};

/** The SDK's private CopilotClient field that holds the spawned CLI child (SDK 2.0.4 to 2.0.6). */
export const CLI_PROCESS_FIELD = 'cliProcess';

/** How long stop() waits for the child's exit event after the SDK's stop returned. */
export const EXIT_WAIT_MS = 5000;

/** How often start() looks for the spawned child while the SDK's start runs. */
export const SPAWN_POLL_MS = 25;
/** CLI stderr: a longer line is cut (runtime-crash-recovery, Decision 4). */
export const STDERR_LINE_MAX = 2048;
/** CLI stderr: the lines kept per process for a crash. */
export const STDERR_RING_SIZE = 50;

/** The part of Node's ChildProcess the adapter reads. */
interface CliChild {
  readonly pid?: number;
  readonly spawnfile?: string;
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly stderr?: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  once(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
}

/** Splits a byte stream into lines, cut at STDERR_LINE_MAX, and keeps the last STDERR_RING_SIZE. */
class StderrLines {
  private partial = '';
  readonly ring: string[] = [];

  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: Buffer | string): void {
    const text = this.partial + (typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
    const parts = text.split('\n');
    this.partial = parts.pop() ?? '';
    for (const part of parts) this.emit(part);
  }

  /** The partial last line, at the exit. */
  flush(): void {
    if (this.partial !== '') this.emit(this.partial);
    this.partial = '';
  }

  private emit(raw: string): void {
    const trimmed = raw.replace(/\r$/, '');
    const line = trimmed.length > STDERR_LINE_MAX ? `${trimmed.slice(0, STDERR_LINE_MAX)} …(cut)` : trimmed;
    this.ring.push(line);
    if (this.ring.length > STDERR_RING_SIZE) this.ring.shift();
    this.onLine(line);
  }
}

function isCliChild(value: unknown): value is CliChild {
  return typeof value === 'object' && value !== null
    && typeof (value as { once?: unknown }).once === 'function'
    && typeof (value as { pid?: unknown }).pid === 'number';
}

function hasExited(child: CliChild): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/** The CLI children started by one factory's runtimes that have not exited yet. */
export class CliProcessTracker {
  private readonly live = new Set<number>();

  add(pid: number): void {
    this.live.add(pid);
  }

  remove(pid: number): void {
    this.live.delete(pid);
  }

  describe(): string {
    const pids = [...this.live];
    return pids.length === 0
      ? 'Live Copilot CLI processes: 0'
      : `Live Copilot CLI processes: ${pids.length} (pids ${pids.join(', ')})`;
  }
}

export interface SdkCopilotRuntimeOptions {
  /** Shared by the runtimes of one factory, so the live count covers all of them. */
  tracker?: CliProcessTracker;
  now?: () => number;
  exitWaitMs?: number;
  /** Where each spawned CLI is recorded, so a later instance can end it (ADR 0018). */
  pidFile?: PidFile;
  /** The vault the records belong to. */
  vaultId?: string;
  /** The log of the sessions (chat-session): dropped SDK event types (chat-transcript). Defaults to the runtime's log. */
  sessionLog?: Log;
  /** The `tool-permissions` log: decisions, the filter, the hook. Defaults to the runtime's log. */
  permissionLog?: Log;
  /** Rules for the plugin's own tools (tool-permissions). Defaults to an empty registry. */
  toolRules?: ToolRuleLookup;
  /** The log of the plugin tools' handler guard (`vault-tools`, ADR 0022). Defaults to the runtime's log. */
  pluginToolLog?: Log;
}

/** What a chat session's pre-tool hook checks tools against (ADR 0041, ADR 0046). */
interface ToolCheck {
  metadata: SessionToolMetadata;
  known: KnownTools;
  /** Decides `skill` calls from the session's skills (ADR 0047). */
  skills: SkillCalls;
  limit?: AgentToolLimit;
}

/** The CLI's answer for a session id it does not have: "Session file not found for <id>" (CLI 1.0.117, tests-integration/session-delete.test.cjs). */
const SESSION_NOT_FOUND = /session (file )?not found/i;

export class SdkCopilotRuntime implements CopilotRuntime<CopilotSession> {
  private client: CopilotClient | null = null;
  private workingDirectory: string | null = null;
  private currentStatus: RuntimeConnectionStatus = 'idle';
  private readonly exitListeners = new Set<(exit: CliExit) => void>();
  private child: CliChild | null = null;
  /** Resolves on the child's exit event. */
  private exited: Promise<void> | null = null;
  private readonly tracker: CliProcessTracker;
  private readonly now: () => number;
  private readonly exitWaitMs: number;
  private readonly pidFile: PidFile | null;
  private readonly vaultId: string;
  private readonly sessionLog: Log;
  private readonly permissionLog: Log;
  private readonly toolRules: ToolRuleLookup;
  private readonly pluginToolLog: Log;
  /** Set by stop() and forceStop() before they act: the exit that follows is not a crash. */
  private stopping = false;

  constructor(
    private readonly log: Log,
    private readonly platform: string = process.platform,
    options: SdkCopilotRuntimeOptions = {},
  ) {
    this.tracker = options.tracker ?? new CliProcessTracker();
    this.now = options.now ?? (() => Date.now());
    this.exitWaitMs = options.exitWaitMs ?? EXIT_WAIT_MS;
    this.pidFile = options.pidFile ?? null;
    this.vaultId = options.vaultId ?? '';
    this.sessionLog = options.sessionLog ?? log;
    this.permissionLog = options.permissionLog ?? log;
    this.toolRules = options.toolRules ?? new ToolRuleRegistry();
    this.pluginToolLog = options.pluginToolLog ?? log;
  }

  get status(): RuntimeConnectionStatus {
    return this.currentStatus;
  }

  /**
   * The pid of the spawned CLI child; null when unknown (not spawned yet, or the SDK field is missing).
   * Read from the SDK's `cliProcess` field while `start()` still runs, so a start that hangs after
   * the spawn can name the process it ends (runtime-health-checks, Decision 3).
   */
  get processId(): number | null {
    if (this.child) return this.child.pid ?? null;
    const value: unknown = this.client ? (this.client as unknown as Record<string, unknown>)[CLI_PROCESS_FIELD] : undefined;
    return isCliChild(value) ? (value.pid as number) : null;
  }

  async start(launch: CliLaunch): Promise<void> {
    const isWindows = this.platform === 'win32';
    if (isWindows) {
      this.log.debug('Windows detected - using TCP mode');
    } else {
      this.log.debug('Unix/macOS detected - using stdio mode');
    }

    // Spawned connections keep the runtime in a separate CLI process. The SDK's
    // default (in-process native runtime) is deliberately not used, and the
    // explicit path keeps it from downloading its own runtime.
    const processOptions = {
      path: launch.cliPath,
      env: launch.env,
      workingDirectory: launch.workingDirectory,
    };
    const clientOptions: CopilotClientOptions = {
      mode: 'coding-agent',
      // The CLI takes its level only when it starts (diagnostics-logging design.md).
      observability: { logLevel: launch.logLevel },
      runtime: isWindows
        ? RuntimeConnection.forSpawnedTcp(processOptions)
        : RuntimeConnection.forSpawnedStdio(processOptions),
    };

    this.currentStatus = 'starting';
    this.client = new CopilotClient(clientOptions);
    this.workingDirectory = launch.workingDirectory;
    this.log.debug('Starting Copilot client...');
    // The SDK spawns the child inside start(); look for it meanwhile, so its stderr,
    // its PID record and its pid are there from the spawn on, also for a start that hangs.
    const client = this.client;
    const poll = setInterval(() => this.watchProcess(client, launch.cliPath, isWindows, { quiet: true }), SPAWN_POLL_MS);
    try {
      await this.client.start();
    } catch (error) {
      this.currentStatus = 'failed';
      // A child that was spawned and ended during the start is logged too.
      this.watchProcess(this.client, launch.cliPath, isWindows, { quiet: true });
      const classified = classifyStartError(error);
      if (classified.kind === 'protocol-mismatch') {
        throw new CliProtocolMismatch(classified.direction, classified.serverProtocol, error instanceof Error ? error.message : String(error));
      }
      throw error;
    } finally {
      clearInterval(poll);
    }
    this.watchProcess(this.client, launch.cliPath, isWindows, { quiet: false });
    this.currentStatus = 'ready';
    this.log.info('Copilot client started successfully');
  }

  /** The SDK's stop, then the child's exit event (at most exitWaitMs), so the exit is logged before stop() resolves. */
  async stop(): Promise<void> {
    const client = this.client;
    this.stopping = true;
    this.currentStatus = 'stopped';
    if (client) await client.stop();
    await this.waitForExit();
  }

  async forceStop(): Promise<void> {
    const client = this.client;
    this.stopping = true;
    this.currentStatus = 'stopped';
    if (client) await client.forceStop();
  }

  /** A new session behind the CopilotSession port, which maps the SDK's events (chat-transcript). */
  async createSession(options: SessionOptions): Promise<CopilotSession> {
    const broker = this.newBroker(options);
    const endings = new EndingsSink(this.sessionLog);
    const tools = this.newToolCheck(options);
    const config = this.sessionConfig(options, broker, endings, tools);
    const session = await this.requireClient().createSession(config).catch((error: unknown) => this.rejectedRules(error));
    tools?.metadata.attach(session);
    return new SdkSession(session, this.sessionLog, this.now, broker, endings);
  }

  async resumeSession(sessionId: string, options: SessionOptions): Promise<CopilotSession> {
    const broker = this.newBroker(options);
    const endings = new EndingsSink(this.sessionLog);
    const tools = this.newToolCheck(options);
    const config = this.sessionConfig(options, broker, endings, tools);
    const session = await this.requireClient().resumeSession(sessionId, config).catch((error: unknown) => this.rejectedRules(error));
    await this.setResumedAgent(session, options);
    tools?.metadata.attach(session);
    return new SdkSession(session, this.sessionLog, this.now, broker, endings);
  }

  /**
   * The CLI keeps the agent a session last had and ignores `agents.selected` on resume (agent-picker probe, CLI 1.0.123),
   * so a resume with a note agent selects it explicitly (experimental `rpc.agent.select`) and a "Chat" resume of a session
   * that ran one deselects (ADR 0044). Any other resume makes no agent request. A session that cannot be set is
   * disconnected and the error rethrown, so the manager starts a new session.
   */
  private async setResumedAgent(session: SdkCopilotSession, options: SessionOptions): Promise<void> {
    if (options.kind !== 'chat') return;
    const agent = options.selectedAgent;
    if (agent === undefined && options.deselectAgent !== true) return;
    try {
      if (agent !== undefined) await session.rpc.agent.select({ name: agent });
      else await session.rpc.agent.deselect();
    } catch (error) {
      this.sessionLog.error('Selected agent could not be set', { session: session.sessionId, agent: agent ?? 'chat' }, error);
      await session.disconnect().catch(() => {});
      throw error;
    }
  }

  /**
   * A session the CLI refused: when it names a managed permission rule, says so
   * under `tool-permissions` (design.md Decision 4). Always rethrows the original
   * error; the session is never retried without the rules.
   */
  private rejectedRules(error: unknown): never {
    const message = error instanceof Error ? error.message : String(error);
    if (MANAGED_RULE_ERROR.test(message)) {
      this.permissionLog.error(
        `The Copilot CLI rejected the managed permission rules [${CHAT_MANAGED_ASK_RULES.join(', ')}]; the chat session was not created`,
        error,
      );
    }
    throw error;
  }

  /** 'gone' when the CLI no longer has the session (its "Session not found"; conversation-delete, design.md Decision 3). */
  async deleteSession(sessionId: string): Promise<'deleted' | 'gone'> {
    try {
      await this.requireClient().deleteSession(sessionId);
      return 'deleted';
    } catch (error) {
      if (SESSION_NOT_FOUND.test(error instanceof Error ? error.message : String(error))) return 'gone';
      throw error;
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    const models = await this.requireClient().listModels();
    return models.map((model) => {
      // `capabilities` is experimental in the SDK: read it defensively; a missing or odd value gives no limit.
      const limit: unknown = (model as { capabilities?: { limits?: { max_prompt_tokens?: unknown } } }).capabilities?.limits?.max_prompt_tokens;
      const maxPromptTokens = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : undefined;
      return {
        id: model.id,
        name: model.name,
        disabledByPolicy: model.policy?.state === 'disabled',
        ...(maxPromptTokens !== undefined ? { maxPromptTokens } : {}),
      };
    });
  }

  private async waitForExit(): Promise<void> {
    const child = this.child;
    const exited = this.exited;
    if (!child || !exited || hasExited(child)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), this.exitWaitMs);
    });
    const outcome = await Promise.race([exited, timedOut]);
    clearTimeout(timer);
    if (outcome === 'timeout') {
      throw new Error(`Copilot CLI pid ${child.pid} did not exit within ${this.exitWaitMs / 1000} s after stop`);
    }
  }

  /**
   * Reads the child the SDK spawned: logs it with the live count, records it in the
   * PID file, logs its stderr, and on its exit logs it, removes the record and, when
   * neither stop() nor forceStop() was called, tells the onExit listeners.
   */
  private watchProcess(client: CopilotClient, cliPath: string, isWindows: boolean, { quiet }: { quiet: boolean }): void {
    if (this.child) return;
    const value: unknown = (client as unknown as Record<string, unknown>)[CLI_PROCESS_FIELD];
    if (!isCliChild(value)) {
      if (!quiet) {
        this.log.warn(`Copilot CLI process id unknown: the SDK client has no ${CLI_PROCESS_FIELD} child; its exit is not logged`);
      }
      return;
    }
    const child = value;
    const pid = child.pid as number;
    const began = this.now();
    this.child = child;
    const spawned = (child.spawnfile ?? '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
    const shim = isWindows && (spawned === 'cmd.exe' || spawned === 'cmd')
      ? ', via cmd.exe: the real copilot.exe is a child of this pid and is not covered by it'
      : '';
    this.log.info(`Copilot CLI started (pid ${pid}, transport ${isWindows ? 'tcp' : 'stdio'}, path ${cliPath}${shim})`);
    this.tracker.add(pid);
    this.log.info(this.tracker.describe());
    if (this.pidFile) {
      const image = (child.spawnfile ?? cliPath).split(/[\\/]/).pop() ?? '';
      void this.pidFile.add({ pid, startedAt: new Date(began).toISOString(), image, cliPath, vaultId: this.vaultId }).catch(() => undefined);
    }
    const stderr = new StderrLines((line) => this.log.debug(`CLI stderr: ${line}`));
    child.stderr?.on('data', (chunk) => stderr.push(chunk));

    let exitSeen = false;
    const onExit = (code: number | null, signal: string | null) => {
      if (exitSeen) return;
      exitSeen = true;
      stderr.flush();
      const seconds = ((this.now() - began) / 1000).toFixed(1);
      this.log.info(`Copilot CLI pid ${pid} exited (code ${code}, signal ${signal}) after ${seconds} s`);
      this.tracker.remove(pid);
      this.log.info(this.tracker.describe());
      if (this.pidFile) void this.pidFile.remove(pid).catch(() => undefined);
      if (this.stopping) return;
      const exit: CliExit = { code, signal, lastStderr: [...stderr.ring] };
      for (const listener of [...this.exitListeners]) listener(exit);
    };
    if (hasExited(child)) {
      onExit(child.exitCode, child.signalCode);
      this.exited = Promise.resolve();
      return;
    }
    this.exited = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        onExit(code, signal);
        resolve();
      });
    });
  }

  async getStatus(): Promise<CliStatus> {
    const status = await this.requireStarted().getStatus();
    return { version: status.version, protocolVersion: status.protocolVersion };
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const auth = await this.requireStarted().getAuthStatus();
    if (!auth.isAuthenticated) {
      return { signedIn: false, kind: null, ...(auth.statusMessage ? { message: auth.statusMessage } : {}) };
    }
    const kind: AuthKind | null = auth.authType ? (AUTH_KINDS[auth.authType] ?? auth.authType) : null;
    return {
      signedIn: true,
      kind,
      ...(auth.login ? { login: auth.login } : {}),
      ...(auth.host ? { host: auth.host } : {}),
      ...(auth.statusMessage ? { message: auth.statusMessage } : {}),
    };
  }

  /** The client of a start that resolved: the SDK's getStatus()/getAuthStatus() would otherwise start one. */
  private requireStarted(): CopilotClient {
    if (!this.client || this.currentStatus !== 'ready') throw new Error('Copilot client is not connected');
    return this.client;
  }

  /** Fires once when the CLI exits without stop() or forceStop() (runtime-crash-recovery, Decision 2). */
  onExit(listener: (exit: CliExit) => void): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  /** One broker per session: its approvals end with the session (tool-permissions, Decision 3). */
  private newBroker(options: SessionOptions): PermissionBroker {
    return new PermissionBroker({ kind: options.kind, rules: this.toolRules, log: this.permissionLog, now: this.now });
  }

  /**
   * What a chat session's pre-tool hook checks tools against (ADR 0041); an
   * action session has no tools and no hook. `metadata` reads the session's
   * tool list once the SDK session is attached to it.
   */
  private newToolCheck(options: SessionOptions): ToolCheck | undefined {
    if (options.kind !== 'chat') return undefined;
    const metadata = new SessionToolMetadata(this.permissionLog);
    const known = new KnownTools({
      statics: chatStaticToolNames((options.tools ?? []).map((tool) => tool.name)),
      read: () => metadata.read(),
      log: this.permissionLog,
    });
    const skills = new SkillCalls({ ...(options.skills ? { source: options.skills } : {}), log: this.permissionLog });
    return { metadata, known, skills, ...this.agentLimit(options) };
  }

  /** The selected note agent's tool list as a limit (agent-scopes, ADR 0046); none for "Chat". */
  private agentLimit(options: SessionOptions): { limit?: AgentToolLimit } {
    const selected = options.agents?.find((agent) => agent.name === options.selectedAgent);
    return selected ? { limit: new AgentToolLimit({ agent: selected.name, tools: selected.tools, log: this.permissionLog }) } : {};
  }

  /**
   * The session's config: the plugin-owned working directory (ADR 0009) and,
   * per kind, the tool filter, the pre-tool hook and the link reminder hook (chat only) and the
   * permission handler, which asks the session's broker and fails closed.
   * Chat sessions also get the plugin's tools as definitions (ADR 0022),
   * which report their endings to the session's sink (tool-block-outcomes),
   * and the managed `ask` rules (github-mcp-asks), sent again on every resume
   * because the CLI does not keep them.
   */
  private sessionConfig(options: SessionOptions, broker: PermissionBroker, endings: EndingsSink, tools?: ToolCheck): CreateSessionOptions {
    const availableTools = availableToolsFor(options.kind);
    this.permissionLog.debug(`Tool filter (${options.kind} session): [${availableTools.join(', ')}]`);
    const excludedTools = excludedToolsFor(options.kind);
    if (excludedTools.length > 0) this.permissionLog.debug(`Excluded tools (${options.kind} session): [${excludedTools.join(', ')}]`);
    const policy = managedPolicyFor(options.kind);
    if (policy) this.permissionLog.debug(`Managed ask rules (${options.kind} session): [${policy.managedSettings.permissions.ask.join(', ')}]`);
    return {
      model: options.model,
      events: {
        streaming: true,
        includeSubAgentStreamingEvents: false,
      },
      tools: {
        availableTools: [...availableTools],
        ...(excludedTools.length > 0 ? { excludedTools: [...excludedTools] } : {}),
        ...(options.kind === 'chat' && options.tools && options.tools.length > 0
          ? { definitions: options.tools.map((tool) => toSdkTool(tool, this.pluginToolLog, endings)) }
          : {}),
      },
      ...(options.kind === 'chat'
        ? {
            hooks: {
              handlers: {
                onPreToolUse: createPreToolUseHook(broker, this.permissionLog, tools?.known, tools?.limit, tools?.skills),
                ...(options.linkReminder || options.promptContext ? { onUserPromptSubmitted: createPromptContextHook({ reminder: options.linkReminder, perTurn: options.promptContext }, this.sessionLog) } : {}),
              },
            },
          }
        : {}),
      ...agentsConfig(options),
      ...skillsConfig(options, this.log),
      ...(policy ? { policy } : {}),
      permissions: {
        onRequest: createPermissionHandler(broker, this.permissionLog),
      },
      workingDirectory: this.workingDirectory ?? undefined,
      systemMessage: {
        content: options.systemMessage,
      },
      // The text only (ADR 0024): no instruction directories or discovery.
      ...(options.kind === 'chat' && options.instructions ? { instructions: { organizationText: options.instructions } } : {}),
    };
  }

  private requireClient(): CopilotClient {
    if (!this.client) throw new Error('Copilot client is not connected');
    return this.client;
  }
}

/**
 * The session's sub-agents and hidden built-ins (ADR 0024): chat sessions only, each list left out when
 * empty. `model` only when the agent has one, as the SDK's default preference (never `modelPolicy`, so
 * an unavailable model falls back to the chat's), else the agent inherits the chat's model. `infer` is true
 * unless the agent says otherwise. A missing description is left out. Always an explicit tool list (the SDK
 * reads a missing one, or `null`, as all tools).
 */
function agentsConfig(options: SessionOptions): Pick<CreateSessionOptions, 'agents'> {
  if (options.kind !== 'chat') return {};
  const definitions = (options.agents ?? []).map((agent) => ({
    name: agent.name,
    displayName: agent.displayName,
    ...(agent.description !== '' ? { description: agent.description } : {}),
    prompt: agent.prompt,
    tools: [...agent.tools],
    ...(agent.model !== undefined ? { model: agent.model } : {}),
    infer: agent.infer ?? true,
  }));
  const hidden = [...(options.hiddenBuiltinAgents ?? [])];
  if (definitions.length === 0 && hidden.length === 0) return {};
  // The selected note agent (agent-picker): "Chat" sends nothing. Also passed on a resume, for a CLI that starts honouring it.
  const selected = options.selectedAgent !== undefined && definitions.some((definition) => definition.name === options.selectedAgent) ? options.selectedAgent : undefined;
  return {
    agents: {
      ...(definitions.length > 0 ? { definitions } : {}),
      ...(selected !== undefined ? { selected } : {}),
      ...(hidden.length > 0 ? { excludedBuiltinAgents: hidden } : {}),
    },
  };
}

/**
 * The session's skills (vault-skills, ADR 0047): chat sessions only, on create and on resume (the provider is not
 * persisted). The CLI's built-in skills are turned off by name (`disabledSkills`, not `includedBuiltinSkills: []`,
 * which leaves the CLI hanging after a session closed without a turn); skills reach it only through the provider,
 * as data, with no folder. Experimental in the SDK. A callback that throws gives no skill: nothing of ours may reach the CLI.
 */
function skillsConfig(options: SessionOptions, log: Log): Pick<CreateSessionOptions, 'skills'> {
  if (options.kind !== 'chat') return {};
  const source = options.skills;
  return {
    skills: {
      disabledSkills: [...CLI_BUILTIN_SKILL_NAMES],
      ...(source
        ? {
            provider: {
              listSkills: () => {
                try {
                  return source.list().map(toSkillDescriptor);
                } catch (error) {
                  log.error('Skill provider callback threw', { call: 'listSkills' }, error);
                  return [];
                }
              },
              readSkill: async (name: string) => {
                try {
                  return await source.read(name);
                } catch (error) {
                  log.error('Skill provider callback threw', { call: 'readSkill' }, error);
                  return null;
                }
              },
            },
          }
        : {}),
    },
  };
}

/** One catalog entry; never a `directory`. */
function toSkillDescriptor(skill: SessionSkill) {
  return {
    name: skill.name,
    description: skill.description,
    userInvocable: skill.userInvocable,
    disableModelInvocation: skill.disableModelInvocation,
    ...(skill.argumentHint !== undefined ? { argumentHint: skill.argumentHint } : {}),
  };
}

export class SdkCopilotRuntimeFactory implements CopilotRuntimeFactory<CopilotSession> {
  private readonly tracker: CliProcessTracker;
  readonly minCliVersion = MIN_CLI_VERSION;

  constructor(
    private readonly log: Log,
    private readonly platform: string = process.platform,
    private readonly options: Omit<SdkCopilotRuntimeOptions, 'tracker'> = {},
  ) {
    this.tracker = new CliProcessTracker();
  }

  create(): SdkCopilotRuntime {
    return new SdkCopilotRuntime(this.log, this.platform, { ...this.options, tracker: this.tracker });
  }
}
