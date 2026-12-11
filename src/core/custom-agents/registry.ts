// The agent registry (custom-agents, design.md Q2; ADR 0043): reads every agent note of
// `<Kinetic folder>/agents/` into the valid agents and the invalid notes with their reasons. One per plugin.
// A watcher subscriber and a "Kinetic folder" change ask for a full pass; a pass reuses the parse of a note
// whose text did not change. Sessions wait for `settled()`. Logs paths, names and reasons, never text.

import type { Log } from '../diagnostics/logger';
import type { AgentDefinition } from '../ports/copilot-runtime';
import type { VaultPort } from '../ports/vault';
import type { VaultChange, VaultWatchPort } from '../ports/vault-watch';
import { parseAgentNote } from './agent-note';
import { agentTitleOf, isAgentPath } from './paths';
import { evaluateAgentNote, resolveAgents, unreadableNote, type InvalidAgentNote, type InvalidReason, type NoteEvaluation, type ResolvedAgentNote, type ValidAgentNote } from './validity';

export type AgentRegistryVault = Pick<VaultPort, 'notes' | 'readNote' | 'frontmatter' | 'withoutFrontmatter'>;

export interface AgentRegistryOptions {
  vault: AgentRegistryVault;
  watch: VaultWatchPort;
  /** The Kinetic folder that applies now, read per change and per pass. */
  kineticFolder(): string;
  /** The built-ins the chat filter offers by name (`CHAT_BUILTIN_TOOL_NAMES`). */
  builtinTools: ReadonlySet<string>;
  /** The model catalog's ids; null while unknown. */
  models(): readonly string[] | null;
  /** The `custom-agents` log. */
  log: Log;
}

/** What asked for a pass: the first load, a changed "Kinetic folder", a model catalog that arrived, or a batch of note changes. */
export type ReloadTrigger = { kind: 'load' } | { kind: 'kinetic folder' } | { kind: 'models' } | { kind: 'section' } | { kind: 'batch'; changes: readonly VaultChange[] };

export interface AgentSnapshot {
  /** Every agent note in code-point path order, valid and invalid mixed. */
  all: readonly ResolvedAgentNote[];
  valid: readonly ValidAgentNote[];
  invalid: readonly InvalidAgentNote[];
}

interface Entry {
  path: string;
  /** The text's FNV-1a hash, or `unreadable` when the read failed. */
  version: number | 'unreadable';
  evaluation: NoteEvaluation;
  /** The model was compared with the catalog (it was known then). */
  modelChecked: boolean;
  /** The reason last warned about for this version of the note, as a key; null while it is valid. */
  warnedInvalid: string | null;
}

/** 32-bit FNV-1a: a cheap fingerprint of a note's text, no crypto import in core. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

const EMPTY: AgentSnapshot = Object.freeze({ all: Object.freeze([]), valid: Object.freeze([]), invalid: Object.freeze([]) });

export class AgentRegistry {
  private entries = new Map<string, Entry>();
  private current: AgentSnapshot = EMPTY;
  private running: Promise<void> | null = null;
  private queued: ReloadTrigger[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly stopWatching: () => void;
  private disposed = false;

  constructor(private readonly options: AgentRegistryOptions) {
    this.stopWatching = options.watch.watch(
      (path) => isAgentPath(path, options.kineticFolder()),
      (changes) => this.reload({ kind: 'batch', changes }),
    );
  }

  /** The agents as of the last finished pass (empty before the first). */
  snapshot(): AgentSnapshot {
    return this.current;
  }

  /** The valid agents' definitions, for a session. */
  agents(): AgentDefinition[] {
    return this.current.valid.map((note) => note.definition);
  }

  /** Resolves when no pass is running or queued; never rejects. */
  settled(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  /** Calls `listener` after every finished pass; returns the way to stop. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Asks for a full pass; one runs at a time and a request during a pass queues exactly one more. */
  reload(trigger: ReloadTrigger): void {
    if (this.disposed) return;
    if (this.running) {
      this.queued.push(trigger);
      return;
    }
    this.running = this.drain([trigger]);
  }

  /** Stops watching the vault and drops the listeners. */
  dispose(): void {
    this.disposed = true;
    this.stopWatching();
    this.listeners.clear();
    this.queued = [];
  }

  private async drain(first: ReloadTrigger[]): Promise<void> {
    let triggers: ReloadTrigger[] = first;
    while (triggers.length > 0) {
      try {
        await this.pass(triggers);
      } catch (error) {
        this.options.log.error('Agent notes could not be reloaded', error);
      }
      triggers = this.disposed ? [] : this.queued;
      this.queued = [];
    }
    this.running = null;
  }

  private async pass(triggers: readonly ReloadTrigger[]): Promise<void> {
    const { vault, log } = this.options;
    const folder = this.options.kineticFolder();
    const next = new Map<string, Entry>();
    for (const path of vault.notes().filter((candidate) => isAgentPath(candidate, folder))) {
      const old = this.entries.get(path);
      let text: string;
      try {
        text = await vault.readNote(path);
      } catch (error) {
        if (old?.version === 'unreadable') {
          next.set(path, old);
        } else {
          log.error('Agent note could not be read', { path }, error);
          next.set(path, { path, version: 'unreadable', evaluation: unreadableNote(path, agentTitleOf(path)), modelChecked: true, warnedInvalid: null });
        }
        continue;
      }
      const version = fnv1a(text);
      if (old && old.version === version) {
        next.set(path, old);
        continue;
      }
      const evaluation = evaluateAgentNote(path, parseAgentNote(text, { path, vault }), this.options.builtinTools);
      this.logFindings(evaluation);
      next.set(path, { path, version, evaluation, modelChecked: false, warnedInvalid: null });
    }
    this.entries = next;

    const resolved = resolveAgents([...next.values()].map((entry) => entry.evaluation));
    this.warnInvalid(resolved.invalid);
    this.checkModels();
    this.current = Object.freeze({ all: Object.freeze(resolved.all), valid: Object.freeze(resolved.valid), invalid: Object.freeze(resolved.invalid) });

    log.debug('Agent notes reloaded', {
      trigger: [...new Set(triggers.map((t) => t.kind))].join(', '),
      changes: triggers.flatMap((t) => (t.kind === 'batch' ? t.changes.map(({ event, path }) => ({ event, path })) : [])),
      valid: resolved.valid.length,
      invalid: resolved.invalid.length,
    });
    for (const listener of [...this.listeners]) listener();
  }

  /** Warnings of a new version of a note: dropped tools, ignored fields, a missing description. Names only. */
  private logFindings(evaluation: NoteEvaluation): void {
    const { log } = this.options;
    const { path } = evaluation;
    for (const tool of evaluation.dropped) log.warn('Agent note tool dropped', { path, tool });
    for (const warning of evaluation.warnings) {
      if (warning.kind === 'field-ignored') log.warn('Agent note field ignored', { path, field: warning.field });
      else log.warn('Agent note has no description', { path });
    }
  }

  /** One warning per invalid note and reason, once per version of the note; a note that could not be read already logged its error. */
  private warnInvalid(invalid: readonly InvalidAgentNote[]): void {
    const invalidPaths = new Set<string>();
    for (const note of invalid) {
      invalidPaths.add(note.path);
      const entry = this.entries.get(note.path);
      if (!entry || note.reason.kind === 'unreadable-note') continue;
      const key = JSON.stringify(note.reason);
      if (entry.warnedInvalid === key) continue;
      entry.warnedInvalid = key;
      this.options.log.warn('Agent note is invalid', { path: note.path, reason: note.reason.kind, ...reasonDetails(note.reason) });
    }
    for (const entry of this.entries.values()) if (!invalidPaths.has(entry.path)) entry.warnedInvalid = null;
  }

  /** A model the known catalog does not offer warns once per version; while the catalog is unknown nothing is checked. */
  private checkModels(): void {
    const models = this.options.models();
    if (models === null) return;
    for (const entry of this.entries.values()) {
      if (entry.modelChecked || entry.evaluation.status !== 'candidate') continue;
      entry.modelChecked = true;
      const model = entry.evaluation.definition.model;
      if (model !== undefined && !models.includes(model)) this.options.log.warn('Agent note model not offered', { path: entry.path, model });
    }
  }
}

/** The reason's facts for the log: the winning path of a clash, the reserved or taken name, the dropped tools, the wrong field (never its value). */
function reasonDetails(reason: InvalidReason): Record<string, unknown> {
  switch (reason.kind) {
    case 'name-taken': return { name: reason.name, winner: reason.winner };
    case 'reserved': return { name: reason.name };
    case 'all-tools-dropped': return { dropped: reason.dropped };
    case 'bad-kinetic-field': return { field: reason.field };
    default: return {};
  }
}
