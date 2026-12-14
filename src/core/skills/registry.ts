// The skill registry (vault-skills, design.md D5; ADR 0047): reads every skill note of `<Kinetic folder>/skills/`
// into the valid skills and the invalid notes with their reasons. One per plugin, the only reader of that folder.
// A watcher subscriber and a "Kinetic folder" change ask for a full pass; a pass reuses the parse of a note whose
// text did not change. Listeners hear of a pass only when the skills or the invalid notes changed (skill-tool,
// D6). `read` gives a skill's instructions from its note at the time of the call, so a body edit needs no notify.
// Logs paths, names, reasons and lengths, never a skill's text or description.

import { fnv1a } from '../custom-agents/registry';
import type { Log } from '../diagnostics/logger';
import type { VaultPort } from '../ports/vault';
import type { VaultChange, VaultWatchPort } from '../ports/vault-watch';
import { isSkillPath, skillTitleOf } from './paths';
import { parseSkillNote } from './skill-note';
import { evaluateSkillNote, resolveSkills, unreadableSkill, type InvalidSkill, type ResolvedSkill, type SkillEvaluation, type ValidSkill } from './validity';

export type SkillRegistryVault = Pick<VaultPort, 'notes' | 'readNote' | 'frontmatter' | 'withoutFrontmatter'>;

export interface SkillRegistryOptions {
  vault: SkillRegistryVault;
  watch: VaultWatchPort;
  /** The Kinetic folder that applies now, read per change and per pass. */
  kineticFolder(): string;
  /** The names and aliases of the plugin's own `/` commands, which no skill can take. */
  reservedNames(): readonly string[];
  /** The `custom-agents` log. */
  log: Log;
}

/** What asked for a pass: the first load, a changed "Kinetic folder", the settings section, or a batch of note changes. */
export type SkillReloadTrigger = { kind: 'load' } | { kind: 'kinetic folder' } | { kind: 'section' } | { kind: 'batch'; changes: readonly VaultChange[] };

export interface SkillSnapshot {
  /** Every skill note in code-point path order, valid and invalid mixed. */
  all: readonly ResolvedSkill[];
  valid: readonly ValidSkill[];
  invalid: readonly InvalidSkill[];
}

interface Entry {
  path: string;
  /** The text's FNV-1a hash, or `unreadable` when the read failed. */
  version: number | 'unreadable';
  evaluation: SkillEvaluation;
  /** The reason last warned about for this version of the note, as a key; null while it is valid. */
  warnedInvalid: string | null;
}

const EMPTY: SkillSnapshot = Object.freeze({ all: Object.freeze([]), valid: Object.freeze([]), invalid: Object.freeze([]) });

/** What listeners can see of a snapshot: two equal signatures need no notify. */
function signatureOf(skills: readonly ResolvedSkill[]): string {
  return JSON.stringify(skills.map((skill) => skill.status === 'valid'
    ? [skill.path, skill.status, skill.name, skill.description, skill.argumentHint ?? null, skill.userInvocable, skill.disableModelInvocation, skill.warnings.map((warning) => warning.field).sort()]
    : [skill.path, skill.status, skill.reason]));
}

export class SkillRegistry {
  private signature = signatureOf([]);
  private entries = new Map<string, Entry>();
  private current: SkillSnapshot = EMPTY;
  private running: Promise<void> | null = null;
  private queued: SkillReloadTrigger[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly stopWatching: () => void;
  private disposed = false;

  constructor(private readonly options: SkillRegistryOptions) {
    this.stopWatching = options.watch.watch(
      (path) => isSkillPath(path, options.kineticFolder()),
      (changes) => this.reload({ kind: 'batch', changes }),
    );
  }

  /** The skills as of the last finished pass (empty before the first). */
  snapshot(): SkillSnapshot {
    return this.current;
  }

  /** Resolves when no pass is running or queued; never rejects. */
  settled(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  /** Calls `listener` after every pass that changed the skills or the invalid notes; returns the way to stop. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Asks for a full pass; one runs at a time and a request during a pass queues exactly one more. */
  reload(trigger: SkillReloadTrigger): void {
    if (this.disposed) return;
    if (this.running) {
      this.queued.push(trigger);
      return;
    }
    this.running = this.drain([trigger]);
  }

  /** The instructions of the valid skill `name`, read from its note now; null when it is gone or cannot be read. */
  async read(name: string): Promise<string | null> {
    const skill = this.current.valid.find((candidate) => candidate.name === name);
    if (!skill) return null;
    const { vault, log } = this.options;
    try {
      const body = vault.withoutFrontmatter(await vault.readNote(skill.path)).trim();
      log.debug('Skill read', { name, length: body.length });
      return body;
    } catch (error) {
      log.error('Skill note could not be read for Copilot', { name, path: skill.path }, error);
      return null;
    }
  }

  /** Stops watching the vault and drops the listeners. */
  dispose(): void {
    this.disposed = true;
    this.stopWatching();
    this.listeners.clear();
    this.queued = [];
  }

  private async drain(first: SkillReloadTrigger[]): Promise<void> {
    let triggers: SkillReloadTrigger[] = first;
    while (triggers.length > 0) {
      try {
        await this.pass(triggers);
      } catch (error) {
        this.options.log.error('Skill notes could not be reloaded', error);
      }
      triggers = this.disposed ? [] : this.queued;
      this.queued = [];
    }
    this.running = null;
  }

  private async pass(triggers: readonly SkillReloadTrigger[]): Promise<void> {
    const { vault, log } = this.options;
    const folder = this.options.kineticFolder();
    const next = new Map<string, Entry>();
    for (const path of vault.notes().filter((candidate) => isSkillPath(candidate, folder))) {
      const old = this.entries.get(path);
      let text: string;
      try {
        text = await vault.readNote(path);
      } catch (error) {
        if (old?.version === 'unreadable') {
          next.set(path, old);
        } else {
          log.error('Skill note could not be read', { path }, error);
          next.set(path, { path, version: 'unreadable', evaluation: unreadableSkill(path, skillTitleOf(path)), warnedInvalid: null });
        }
        continue;
      }
      const version = fnv1a(text);
      if (old && old.version === version) {
        next.set(path, old);
        continue;
      }
      const evaluation = evaluateSkillNote(path, parseSkillNote(text, { path, vault }));
      for (const warning of evaluation.warnings) log.warn('Skill note field ignored', { path, field: warning.field });
      next.set(path, { path, version, evaluation, warnedInvalid: null });
    }
    this.entries = next;

    const resolved = resolveSkills([...next.values()].map((entry) => entry.evaluation), this.options.reservedNames());
    this.warnInvalid(resolved.invalid);
    this.current = Object.freeze({ all: Object.freeze(resolved.all), valid: Object.freeze(resolved.valid), invalid: Object.freeze(resolved.invalid) });

    const signature = signatureOf(resolved.all);
    const changed = signature !== this.signature;
    this.signature = signature;

    log.debug('Skill notes reloaded', {
      trigger: [...new Set(triggers.map((t) => t.kind))].join(', '),
      changes: triggers.flatMap((t) => (t.kind === 'batch' ? t.changes.map(({ event, path }) => ({ event, path })) : [])),
      valid: resolved.valid.length,
      invalid: resolved.invalid.length,
      changed,
    });
    if (changed) for (const listener of [...this.listeners]) listener();
  }

  /** One warning per invalid note and reason, once per version of the note; a note that could not be read already logged its error. */
  private warnInvalid(invalid: readonly InvalidSkill[]): void {
    const invalidPaths = new Set<string>();
    for (const skill of invalid) {
      invalidPaths.add(skill.path);
      const entry = this.entries.get(skill.path);
      const { reason } = skill;
      if (!entry || reason.kind === 'unreadable-note') continue;
      const key = JSON.stringify(reason);
      if (entry.warnedInvalid === key) continue;
      entry.warnedInvalid = key;
      this.options.log.warn('Skill note is invalid', {
        path: skill.path, reason: reason.kind,
        ...(reason.kind === 'reserved' || reason.kind === 'name-not-command' ? { name: reason.name } : {}),
        ...(reason.kind === 'name-taken' ? { name: reason.name, winner: reason.winner } : {}),
      });
    }
    for (const entry of this.entries.values()) if (!invalidPaths.has(entry.path)) entry.warnedInvalid = null;
  }
}
