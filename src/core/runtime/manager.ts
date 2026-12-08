// The runtime manager of runtime-connection (design.md of runtime-manager,
// Decision 5). The one owner of the Copilot CLI's lifecycle: it finds and
// starts the CLI through the CliLauncher and CopilotRuntime ports, runs start,
// stop and Reconnect one at a time, publishes one RuntimeState, lets chat and
// actions wait while Copilot is starting, and restarts the CLI when its
// settings change, once nothing runs.

import { Emitter } from '../events/emitter';
import type { Log } from '../diagnostics/logger';
import {
  isCliProtocolMismatch,
  type CliExit,
  type CliLaunch,
  type CliLauncher,
  type CopilotRuntime,
  type CopilotRuntimeFactory,
  type LaunchEnvironment,
  type CatalogModel,
  type ModelInfo,
  type SessionOptions,
} from '../ports/copilot-runtime';
import { describeAuthKind, type AuthStatus } from './auth';
import { compareVersions, installKind, updateHint } from './versions';
import type { RuntimeSettings } from './settings';
import { RESTART_DEBOUNCE_MS, RESTART_FIELDS, launchKey } from './restart-policy';
import { SerialQueue } from './serial-queue';
import { MAX_RESTARTS, nextRestart, recentCrashes } from './crash-policy';
import {
  RuntimeNotRunning,
  abortError,
  describeExit,
  isReady,
  type PendingRestart,
  type RuntimeEvents,
  type RuntimeState,
  type RuntimeStateChanged,
} from './state';

/** The part of the settings store the manager uses. */
export interface RuntimeSettingsSource {
  get(id: 'runtime'): RuntimeSettings;
  subscribe(id: 'runtime', listener: (event: { changed: readonly string[] }) => void): () => void;
}

export interface ManagerTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Why the CLI is about to stop: the plugin unloads, or a stop or Reconnect restarts it. */
export type BeforeStopCause = 'unload' | 'restart';

export interface RuntimeManagerOptions<S> {
  launcher: CliLauncher;
  factory: CopilotRuntimeFactory<S>;
  store: RuntimeSettingsSource;
  /** The runtime-connection Log. */
  log: Log;
  /**
   * Runs before a running CLI is stopped: cancel chat turns, close chat sessions.
   * `cause` is `'unload'` for the plugin's shutdown and `'restart'` for a stop or a
   * Reconnect, so a chat can word the end of its turn (gap-cleanup-2, Decision 11).
   */
  beforeStop?: (cause: BeforeStopCause) => Promise<void>;
  timers?: ManagerTimers;
  now?: () => number;
  restartDebounceMs?: number;
  shutdownTimeoutMs?: number;
  /** The bound of one start step, checks included (runtime-health-checks, Decision 3). */
  startTimeoutMs?: number;
  /** `process.platform`; picks the update hint for the install kind. */
  platform?: string;
  /** Launch inputs outside the settings data, e.g. the parsed "Environment variables"; part of the launch key. */
  launchInputs?: () => string;
  /**
   * The CLI stopped unexpectedly (runtime-crash-recovery, Decision 3): end running
   * chat turns and editor actions with `reason`; their sessions are gone.
   */
  onRuntimeLost?: (reason: string) => void;
}

/** What running replies and actions are told after a crash. */
export const RUNTIME_LOST_REASON = 'Copilot stopped unexpectedly';

export type ShutdownResult = 'stopped' | 'forced' | 'none';

export const SHUTDOWN_TIMEOUT_MS = 5000;

export const START_TIMEOUT_MS = 30_000;

/** One start step: set when its timer fired, so its later results are ignored. */
interface StartAttempt<S> {
  timedOut: boolean;
  runtime: CopilotRuntime<S> | null;
  /** The step returned: an exit after this is a crash, not a failed start. */
  finished: boolean;
  /** The CLI exited while the step ran (runtime-crash-recovery, Decision 2). */
  exit: CliExit | null;
}

const defaultTimers: ManagerTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class RuntimeManager<S> {
  private current: RuntimeState = { status: 'stopped' };
  private pending: PendingRestart | null = null;
  private runtime: CopilotRuntime<S> | null = null;
  /** The launch key the current runtime (or the last start) was prepared from. */
  private runtimeKey: string | null = null;
  private activity = 0;
  private debounce: unknown = null;
  private queuedReconnect: { token: object; promise: Promise<RuntimeState> } | null = null;
  private shutDown = false;
  /** Starts requested (start() or a new Reconnect) whose start step has not begun yet. */
  private startsQueued = 0;
  /** Reconnects that have not yet stopped the old CLI; sessions wait for the new one. */
  private reconnectsQueued = 0;
  private readonly queue: SerialQueue;
  private readonly events: Emitter<RuntimeEvents>;
  private readonly timers: ManagerTimers;
  private readonly now: () => number;
  private readonly debounceMs: number;
  private readonly shutdownTimeoutMs: number;
  private readonly startTimeoutMs: number;
  /** A sign-in check shared by concurrent failing requests. */
  private signInCheck: Promise<boolean> | null = null;
  /** When the CLI crashed, for the restart policy (runtime-crash-recovery, Decision 5). */
  private crashTimes: number[] = [];
  /** The scheduled restart after a crash. */
  private crashRestart: unknown = null;
  private readonly log: Log;
  private readonly unsubscribeSettings: () => void;

  constructor(private readonly options: RuntimeManagerOptions<S>) {
    this.log = options.log;
    this.timers = options.timers ?? defaultTimers;
    this.now = options.now ?? (() => Date.now());
    this.debounceMs = options.restartDebounceMs ?? RESTART_DEBOUNCE_MS;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? SHUTDOWN_TIMEOUT_MS;
    this.startTimeoutMs = options.startTimeoutMs ?? START_TIMEOUT_MS;
    this.queue = new SerialQueue(this.log, this.now);
    this.events = new Emitter<RuntimeEvents>((error) => this.log.error('Runtime state listener failed:', error));
    this.unsubscribeSettings = options.store.subscribe('runtime', (event) => this.onSettingsChanged(event.changed));
  }

  get state(): RuntimeState {
    return this.current;
  }

  get pendingRestart(): PendingRestart | null {
    return this.pending;
  }

  /**
   * True while a session request would wait: the CLI is starting, a start is
   * queued, or a Reconnect has not yet stopped the old CLI. Chat and actions
   * show "Copilot is starting" while it is true. False after a shutdown.
   */
  get waiting(): boolean {
    return !this.isSettled();
  }

  /** Listens for RuntimeStateChanged; the returned function stops listening. */
  subscribe(listener: (event: RuntimeStateChanged) => void): () => void {
    return this.events.subscribe('RuntimeStateChanged', listener);
  }

  /** Starts the CLI unless it already runs. Resolves with the state after the start. */
  start(): Promise<RuntimeState> {
    this.startsQueued++;
    return this.queue.run('start', async () => {
      if (!isReady(this.current)) return this.startStep();
      this.startsQueued--;
      return this.current;
    });
  }

  /** Stops the CLI. Resolves with the state afterwards. */
  stop(): Promise<RuntimeState> {
    this.cancelCrashRestart();
    return this.queue.run('stop', async () => {
      await this.stopStep();
      return this.current;
    });
  }

  /**
   * Restarts the CLI with the current settings. A Reconnect that has not yet
   * begun its start is joined, so a double click starts one CLI.
   */
  reconnect(reason: string): Promise<RuntimeState> {
    if (this.shutDown) return Promise.resolve(this.current);
    if (this.queuedReconnect) {
      this.log.debug('Reconnect joined the one already waiting');
      return this.queuedReconnect.promise;
    }
    this.setPending(null);
    // A Reconnect (the user, a settings restart, "Check again") starts the crash count again.
    this.crashTimes = [];
    this.cancelCrashRestart();
    const token = {};
    const began = this.now();
    this.startsQueued++;
    this.reconnectsQueued++;
    const promise = this.queue.run('reconnect', async () => {
      try {
        await this.stopStep();
      } catch (error) {
        this.startsQueued--;
        throw error;
      } finally {
        this.reconnectsQueued--;
        if (this.queuedReconnect?.token === token) this.queuedReconnect = null;
      }
      const state = await this.startStep();
      this.log.info(`Reconnect (${reason}) took ${this.now() - began} ms`);
      return state;
    });
    this.queuedReconnect = { token, promise };
    return promise;
  }

  /** Resolves once the runtime is not starting; rejects with an AbortError when `signal` aborts first. */
  whenSettled(signal?: AbortSignal): Promise<RuntimeState> {
    if (signal?.aborted) return Promise.reject(abortError());
    if (this.isSettled()) return Promise.resolve(this.current);
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        unsubscribe();
        reject(abortError());
      };
      const unsubscribe = this.subscribe(() => {
        if (!this.isSettled()) return;
        unsubscribe();
        signal?.removeEventListener('abort', onAbort);
        resolve(this.current);
      });
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** A new session on the running CLI; waits while Copilot is starting, throws RuntimeNotRunning otherwise. */
  async createSession(options: SessionOptions, signal?: AbortSignal): Promise<S> {
    return this.onReadyRuntime(signal, (runtime) => runtime.createSession(options));
  }

  /**
   * Resumes a recorded session on the running CLI (conversation-resume, design.md
   * Decision 2): waits and fails like createSession.
   */
  async resumeSession(sessionId: string, options: SessionOptions, signal?: AbortSignal): Promise<S> {
    return this.onReadyRuntime(signal, (runtime) => runtime.resumeSession(sessionId, options));
  }

  /** Deletes a session from the CLI's store (conversation-delete, ADR 0027); waits and fails like createSession(). */
  async deleteSession(sessionId: string, signal?: AbortSignal): Promise<'deleted' | 'gone'> {
    return this.onReadyRuntime(signal, (runtime) => runtime.deleteSession(sessionId));
  }

  /** Waits while Copilot is starting, then runs `request` on the ready runtime; throws RuntimeNotRunning otherwise. */
  private async onReadyRuntime<T>(signal: AbortSignal | undefined, request: (runtime: CopilotRuntime<S>) => Promise<T>): Promise<T> {
    this.rejectAfterShutdown();
    const state = await this.whenSettled(signal);
    // A shutdown ends every wait, also one whose start finished in the same turn.
    this.rejectAfterShutdown();
    const runtime = this.runtime;
    if (!isReady(state) || !runtime) throw new RuntimeNotRunning(state);
    try {
      return await request(runtime);
    } catch (error) {
      throw await this.afterRequestFailed(runtime, error);
    }
  }

  /** No session is created on a CLI that the unload is stopping. */
  private rejectAfterShutdown(): void {
    if (!this.shutDown) return;
    const state: RuntimeState = { status: 'stopped' };
    this.log.debug(`Session request rejected: the plugin is unloading (state ${this.current.status})`);
    throw new RuntimeNotRunning(state);
  }

  /** The models of the running CLI without those disabled by policy. A list from a replaced runtime is discarded. */
  async listModels(): Promise<CatalogModel[]> {
    const runtime = this.runtime;
    if (!isReady(this.current) || !runtime) throw new RuntimeNotRunning(this.current);
    let models: ModelInfo[];
    try {
      models = await runtime.listModels();
    } catch (error) {
      throw await this.afterRequestFailed(runtime, error);
    }
    if (runtime !== this.runtime) throw new Error('Copilot connection changed while loading models');
    return models
      .filter((model) => !model.disabledByPolicy)
      .map(({ id, name, maxPromptTokens }) => ({ id, name, ...(maxPromptTokens !== undefined ? { maxPromptTokens } : {}) }));
  }

  /**
   * "Check again" (runtime-health-checks, Decision 7): asks the running CLI
   * whether a user is signed in; when it still says nobody, restarts it once.
   */
  checkSignIn(): Promise<RuntimeState> {
    if (this.shutDown) return Promise.resolve(this.current);
    return this.queue.run('check sign-in', async () => {
      const current = this.current;
      const runtime = this.runtime;
      if (current.status !== 'signed-out' || !runtime) return current;
      let auth: AuthStatus | null = null;
      try {
        auth = await runtime.getAuthStatus();
      } catch (error) {
        this.log.warn('Could not check the sign-in', error);
      }
      if (auth?.signedIn && runtime === this.runtime) {
        this.log.info(`Check again: signed in as ${auth.login ?? 'an unknown user'} through ${describeAuthKind(auth.kind)}`);
        const { message: _unused, ...rest } = current;
        void _unused;
        this.setState({ ...rest, status: 'ready', since: this.now(), auth });
        return this.current;
      }
      this.log.info('Check again: still signed out; restarting the CLI once');
      return null;
    }).then((state) => state ?? this.reconnect('Check again'));
  }

  /** A request failed while ready: asks once whether the user is still signed in (never parses the error). */
  private async afterRequestFailed(runtime: CopilotRuntime<S>, error: unknown): Promise<unknown> {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'RuntimeNotRunning')) return error;
    if (runtime !== this.runtime || !isReady(this.current)) return error;
    if (!this.signInCheck) {
      this.signInCheck = runtime.getAuthStatus().then((auth) => auth.signedIn, () => true).finally(() => {
        this.signInCheck = null;
      });
    }
    const signedIn = await this.signInCheck;
    if (signedIn) return error;
    const current = this.current;
    if (isReady(current) && runtime === this.runtime) {
      this.log.info('Copilot CLI is not signed in');
      this.setState({
        status: 'signed-out', cliPath: current.cliPath, foundBy: current.foundBy, since: this.now(),
        version: current.version ?? null, ...(current.environment ? { environment: current.environment } : {}),
      });
    }
    return new RuntimeNotRunning(this.current);
  }

  /** Counts a running reply or action until the returned function is called (once). */
  beginActivity(): () => void {
    this.activity++;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.activity--;
      if (this.activity === 0 && this.pending) this.runPendingRestart();
    };
  }

  /**
   * Unload: stops listening, cancels chat turns and closes chat sessions, then
   * stops the CLI, waiting at most the shutdown timeout before ending it.
   */
  shutdown(): Promise<ShutdownResult> {
    if (this.shutDown) return Promise.resolve('none');
    this.shutDown = true;
    this.clearDebounce();
    this.cancelCrashRestart();
    this.unsubscribeSettings();
    this.pending = null;
    // Waiters for a start settle: no start follows a shutdown.
    this.events.emit('RuntimeStateChanged', { previous: this.current, current: this.current, pendingRestart: null });
    return this.queue.run('shutdown', async (): Promise<ShutdownResult> => {
      const runtime = this.runtime;
      if (!runtime) return 'none';
      const seconds = this.shutdownTimeoutMs / 1000;
      this.log.debug(`Stopping Copilot CLI on unload (waiting up to ${seconds} s)`);
      const began = this.now();
      await this.runBeforeStop('unload');
      const stopped = await this.stopWithin(runtime, this.shutdownTimeoutMs);
      let result: ShutdownResult = 'stopped';
      if (stopped) {
        this.log.debug(`Copilot CLI stopped on unload in ${this.now() - began} ms`);
      } else {
        const pid = runtime.processId;
        const which = pid === undefined || pid === null ? 'Copilot CLI' : `Copilot CLI (pid ${pid})`;
        this.log.warn(`${which} did not stop within ${seconds} s; ending it`);
        await this.forceStop(runtime);
        result = 'forced';
      }
      this.runtime = null;
      this.setState({ status: 'stopped' }, { durationMs: this.now() - began });
      return result;
    });
  }

  // ── Lifecycle steps (always inside the queue) ──────────────────────────────

  private async startStep(): Promise<RuntimeState> {
    this.startsQueued--;
    if (this.shutDown) {
      // Waiters on a start that will not come settle now.
      this.events.emit('RuntimeStateChanged', { previous: this.current, current: this.current, pendingRestart: this.pending });
      return this.current;
    }
    const began = this.now();
    this.runtimeKey = this.currentLaunchKey();
    this.setState({ status: 'starting', since: began });

    // The whole step, checks included, is bounded (runtime-health-checks, Decision 3).
    const attempt: StartAttempt<S> = { timedOut: false, runtime: null, finished: false, exit: null };
    let timer: unknown;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = this.timers.setTimeout(() => resolve('timeout'), this.startTimeoutMs);
    });
    const result = await Promise.race([this.runStart(attempt, began), timedOut]);
    this.timers.clearTimeout(timer);
    attempt.finished = true;
    if (result !== 'timeout') return result;

    attempt.timedOut = true;
    const runtime = attempt.runtime;
    const seconds = this.startTimeoutMs / 1000;
    if (runtime) {
      if (this.runtime === runtime) this.runtime = null;
      const pid = runtime.processId;
      await this.forceStop(runtime);
      this.log.warn(`Copilot did not start within ${seconds} s; ended the CLI${pid === undefined || pid === null ? '' : ` (pid ${pid})`}`);
    } else {
      this.log.warn(`Copilot did not start within ${seconds} s`);
    }
    this.setState(
      { status: 'failed', reason: `Copilot did not start within ${seconds} s`, error: null, cliPath: null },
      { durationMs: this.now() - began },
    );
    return this.current;
  }

  /** The start step's work: launch, start, protocol, version and sign-in. Ignores its results once timed out. */
  private async runStart(attempt: StartAttempt<S>, began: number): Promise<RuntimeState> {
    const finish = (state: RuntimeState): RuntimeState => {
      if (!attempt.timedOut) this.setState(state, { durationMs: this.now() - began });
      return this.current;
    };
    let plan;
    try {
      plan = await this.options.launcher.prepare();
    } catch (error) {
      plan = { kind: 'unusable' as const, reason: errorMessage(error), cliPath: null };
    }
    if (attempt.timedOut) return this.current;
    const environment: { environment?: LaunchEnvironment } = plan.environment ? { environment: plan.environment } : {};
    if (plan.kind === 'missing') return finish({ status: 'missing', reason: plan.reason, ...environment });
    if (plan.kind === 'unusable') {
      return finish({ status: 'failed', reason: plan.reason, error: null, cliPath: plan.cliPath, ...environment });
    }

    const { launch, foundBy } = plan;
    const runtime = this.options.factory.create();
    attempt.runtime = runtime;
    runtime.onExit((exit) => this.onRuntimeExit(runtime, attempt, launch.cliPath, exit));
    try {
      await runtime.start(launch);
    } catch (error) {
      if (attempt.timedOut) return this.current;
      await this.forceStop(runtime);
      if (isCliProtocolMismatch(error)) {
        const version = (await this.options.launcher.probeVersion?.(launch)) ?? null;
        return finish(this.incompatible(launch, foundBy, environment, version, error.direction, error.message));
      }
      this.log.error('Failed to initialize Copilot SDK client:', error);
      return finish({ status: 'failed', reason: errorMessage(error), error, cliPath: launch.cliPath, ...environment });
    }
    if (attempt.timedOut) {
      await this.forceStop(runtime);
      return this.current;
    }

    // The version (ADR 0006): at least the SDK's own CLI version; newer is fine.
    let version: string | null = null;
    let versionError: string | undefined;
    try {
      const status = await runtime.getStatus();
      version = status.version;
      this.log.info(`Copilot CLI ${status.version}, protocol ${status.protocolVersion}`);
    } catch (error) {
      versionError = errorMessage(error);
      this.log.warn('Could not read the Copilot CLI version', error);
    }
    if (attempt.timedOut) return this.current;
    const minimum = this.options.factory.minCliVersion ?? null;
    if (minimum && version && compareVersions(version, minimum) === -1) {
      await this.stopQuietly(runtime);
      return finish(this.incompatible(launch, foundBy, environment, version, 'cli-too-old', `Copilot CLI ${version} is older than ${minimum}`));
    }

    // The sign-in (ADR 0007).
    let auth: AuthStatus | null = null;
    let authError: string | undefined;
    try {
      auth = await runtime.getAuthStatus();
    } catch (error) {
      authError = errorMessage(error);
      this.log.warn('Could not check the sign-in', error);
    }
    if (attempt.timedOut) return this.current;
    if (attempt.exit) {
      // An exit during the start step is a failed start, not a crash (Decision 2).
      await this.forceStop(runtime);
      const reason = `The Copilot CLI exited during the start (${describeExit(attempt.exit.code, attempt.exit.signal)})`;
      this.log.error(reason, { lastStderr: attempt.exit.lastStderr });
      return finish({ status: 'failed', reason, error: null, cliPath: launch.cliPath, ...environment });
    }
    this.runtime = runtime;
    if (auth && !auth.signedIn) {
      if (auth.message) this.log.info('Copilot CLI is not signed in', auth.message);
      else this.log.info('Copilot CLI is not signed in');
      return finish({
        status: 'signed-out', cliPath: launch.cliPath, foundBy, since: this.now(), version,
        ...(auth.message ? { message: auth.message } : {}), ...environment,
      });
    }
    if (auth) this.log.info(`Signed in as ${auth.login ?? 'an unknown user'} through ${describeAuthKind(auth.kind)}`);
    return finish({
      status: 'ready', cliPath: launch.cliPath, foundBy, since: this.now(), version, auth,
      ...(versionError ? { versionError } : {}), ...(authError ? { authError } : {}), ...environment,
    });
  }

  /**
   * The CLI exited without stop() or forceStop() (runtime-crash-recovery,
   * Decision 2). During the start step it is a failed start; afterwards, for the
   * current runtime while ready or signed out, a crash: drop the runtime, end
   * running turns, set `crashed` and schedule the restart (Decision 5).
   */
  private onRuntimeExit(runtime: CopilotRuntime<S>, attempt: StartAttempt<S>, cliPath: string, exit: CliExit): void {
    if (!attempt.finished) {
      attempt.exit = exit;
      return;
    }
    const status = this.current.status;
    if (this.shutDown || runtime !== this.runtime || (status !== 'ready' && status !== 'signed-out')) return;
    const pid = runtime.processId ?? null;
    this.runtime = null;
    // Releases the SDK client; never stop(), which would wait on a dead connection.
    void this.forceStop(runtime);
    try {
      this.options.onRuntimeLost?.(RUNTIME_LOST_REASON);
    } catch (error) {
      this.log.warn('Ending running replies after a crash failed', error);
    }
    const now = this.now();
    this.crashTimes = recentCrashes([...this.crashTimes, now], now);
    const next = nextRestart(this.crashTimes, now);
    const which = pid === null ? 'Copilot CLI' : `Copilot CLI pid ${pid}`;
    this.log.error(`${which} stopped unexpectedly (${describeExit(exit.code, exit.signal)})`, { lastStderr: exit.lastStderr });
    this.setState({
      status: 'crashed', cliPath, pid, code: exit.code, signal: exit.signal, lastStderr: exit.lastStderr,
      restarts: next?.attempt ?? MAX_RESTARTS,
      restartDelayMs: next?.delayMs ?? null,
      nextRestartAt: next ? now + next.delayMs : null,
    });
    if (!next) {
      this.log.info(`Copilot CLI stopped unexpectedly again after ${MAX_RESTARTS} restarts within 10 minutes; not restarting`);
      return;
    }
    this.log.info(`Restarting Copilot CLI in ${next.delayMs / 1000} s (restart ${next.attempt} of ${MAX_RESTARTS})`);
    this.crashRestart = this.timers.setTimeout(() => {
      this.crashRestart = null;
      if (this.shutDown) return;
      // A queued start, so the lock and the deferred-restart rules apply (Decision 5).
      void this.start();
    }, next.delayMs);
  }

  private cancelCrashRestart(): void {
    if (this.crashRestart !== null) this.timers.clearTimeout(this.crashRestart);
    this.crashRestart = null;
  }

  private incompatible(
    launch: CliLaunch,
    foundBy: string,
    environment: { environment?: LaunchEnvironment },
    version: string | null,
    direction: 'cli-too-old' | 'plugin-too-old',
    reason: string,
  ): RuntimeState {
    return {
      status: 'incompatible', cliPath: launch.cliPath, foundBy, version,
      required: this.options.factory.minCliVersion ?? 'a newer version',
      direction,
      updateHint: updateHint(installKind(launch.cliPath, this.options.platform ?? (launch.cliPath.includes('\\') ? 'win32' : 'linux'))),
      reason,
      ...environment,
    };
  }

  /** Stops a runtime that is not kept (too old): stop(), and forceStop() when that fails. */
  private async stopQuietly(runtime: CopilotRuntime<S>): Promise<void> {
    try {
      await runtime.stop();
    } catch (error) {
      this.log.warn('Copilot CLI did not stop cleanly; ending it', error);
      await this.forceStop(runtime);
    }
  }

  private async stopStep(): Promise<void> {
    const runtime = this.runtime;
    if (!runtime) {
      if (this.current.status !== 'stopped') this.setState({ status: 'stopped' });
      return;
    }
    const began = this.now();
    await this.runBeforeStop('restart');
    try {
      await runtime.stop();
    } catch (error) {
      this.log.warn('Copilot CLI did not stop cleanly; ending it', error);
      await this.forceStop(runtime);
    }
    this.runtime = null;
    this.setState({ status: 'stopped' }, { durationMs: this.now() - began });
  }

  private async runBeforeStop(cause: BeforeStopCause): Promise<void> {
    try {
      await this.options.beforeStop?.(cause);
    } catch (error) {
      this.log.warn('Closing chat sessions before the stop failed', error);
    }
  }

  private async forceStop(runtime: CopilotRuntime<S>): Promise<void> {
    try {
      await runtime.forceStop();
    } catch (error) {
      this.log.error('Copilot CLI could not be ended:', error);
    }
  }

  /** True when `runtime.stop()` resolved (or failed) within `ms`; false on timeout. */
  private stopWithin(runtime: CopilotRuntime<S>, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = this.timers.setTimeout(() => resolve(false), ms);
      runtime.stop().then(
        () => { this.timers.clearTimeout(timer); resolve(true); },
        (error: unknown) => {
          this.timers.clearTimeout(timer);
          this.log.warn('Copilot CLI did not stop cleanly; ending it', error);
          void this.forceStop(runtime).then(() => resolve(true));
        },
      );
    });
  }

  // ── Settings restart ───────────────────────────────────────────────────────

  /**
   * A launch input outside the settings data changed (the "Environment
   * variables" in secret storage): restarts like a settings change.
   */
  notifyLaunchInputChanged(): void {
    this.scheduleRestartCheck();
  }

  private currentLaunchKey(): string {
    return launchKey(this.options.store.get('runtime'), this.options.launchInputs?.() ?? '');
  }

  private onSettingsChanged(changed: readonly string[]): void {
    if (!changed.some((field) => (RESTART_FIELDS as readonly string[]).includes(field))) return;
    this.scheduleRestartCheck();
  }

  /** The debounced check of design.md Decision 6: restart when the launch key changed and nothing runs. */
  private scheduleRestartCheck(): void {
    if (this.shutDown) return;
    this.clearDebounce();
    this.debounce = this.timers.setTimeout(() => {
      this.debounce = null;
      this.onSettingsSettled();
    }, this.debounceMs);
  }

  private onSettingsSettled(): void {
    if (this.shutDown) return;
    if (this.currentLaunchKey() === this.runtimeKey) {
      // Back to what runs (or last started): nothing to restart.
      this.setPending(null);
      return;
    }
    if (this.activity > 0) {
      if (!this.pending) {
        const waitingFor = this.activity;
        this.log.info(`Restart deferred until ${waitingFor} running ${waitingFor === 1 ? 'reply or action ends' : 'replies or actions end'}`, { reason: 'settings changed' });
        this.setPending({ reason: 'settings changed', since: this.now(), waitingFor });
      }
      return;
    }
    void this.reconnect('settings changed');
  }

  private runPendingRestart(): void {
    const pending = this.pending;
    if (!pending || this.shutDown) return;
    const waited = ((this.now() - pending.since) / 1000).toFixed(1);
    this.log.info(`Deferred restart runs now (waited ${waited} s)`);
    void this.reconnect(pending.reason);
  }

  private clearDebounce(): void {
    if (this.debounce !== null) this.timers.clearTimeout(this.debounce);
    this.debounce = null;
  }

  // ── State ──────────────────────────────────────────────────────────────────

  private isSettled(): boolean {
    // A shutdown ends every wait: no start follows it.
    if (this.shutDown) return true;
    if (this.current.status === 'starting') return false;
    // A Reconnect is about to replace the running CLI: wait for the new one.
    if (this.reconnectsQueued > 0) return false;
    // A restart after a crash is scheduled: requests wait for it (runtime-crash-recovery, Decision 5).
    if (this.crashRestart !== null) return false;
    // Stopped or crashed, but a start is queued (plugin load, a crash restart, or between the stop and the start of a Reconnect).
    if ((this.current.status === 'stopped' || this.current.status === 'crashed') && this.startsQueued > 0) return false;
    return true;
  }

  private setPending(pending: PendingRestart | null): void {
    if (pending === null && this.pending === null) return;
    this.pending = pending;
    this.events.emit('RuntimeStateChanged', { previous: this.current, current: this.current, pendingRestart: pending });
  }

  private setState(next: RuntimeState, timing: { durationMs?: number } = {}): void {
    const previous = this.current;
    this.current = next;
    const details = stateDetails(next, timing);
    const message = `Copilot runtime: ${previous.status} → ${next.status}`;
    if (Object.keys(details).length > 0) this.log.info(message, details);
    else this.log.info(message);
    this.events.emit('RuntimeStateChanged', { previous, current: next, pendingRestart: this.pending });
  }
}

function stateDetails(state: RuntimeState, timing: { durationMs?: number }): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  if (state.status === 'ready') {
    details.cliPath = state.cliPath;
    details.foundBy = state.foundBy;
  }
  if (state.status === 'missing' || state.status === 'failed') details.reason = state.reason;
  if (state.status === 'incompatible') {
    details.reason = state.reason;
    details.version = state.version;
    details.required = state.required;
  }
  if (state.status === 'signed-out') details.version = state.version;
  if (state.status === 'crashed') {
    details.pid = state.pid;
    details.code = state.code;
    details.signal = state.signal;
    details.restarts = state.restarts;
    details.nextRestartAt = state.nextRestartAt;
  }
  if (timing.durationMs !== undefined) details.durationMs = timing.durationMs;
  return details;
}
