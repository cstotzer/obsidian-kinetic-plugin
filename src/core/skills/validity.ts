// Names and validity of skill notes (vault-skills, design.md D2 and D4; ADR 0047). `evaluateSkillNote` decides
// what one parsed note can be on its own; `resolveSkills` then settles the names across notes (reserved names,
// then clashes in code-point path order). An invalid skill never reaches Copilot. Pure: the registry logs.

import { compareCodePoints, kebabName } from '../custom-agents/validity';
import type { FieldIgnored } from '../kinetic-folder/note-fields';
import type { ParsedSkillNote } from './skill-note';

/** The Agent Skills limits the runtime checks too. */
export const MAX_NAME_LENGTH = 64;
export const MAX_DESCRIPTION_LENGTH = 1024;

/**
 * The names and aliases of the Copilot CLI's own `/` commands (the probe of CLI 1.0.124): the CLI runs its own
 * command for them, never a skill, so no skill note can take one. Re-check after every CLI update with
 * `tests-integration/vault-skills.test.cjs` (AGENTS.md).
 */
export const CLI_COMMAND_NAMES: readonly string[] = Object.freeze([
  'add-dir', 'allow-all', 'yolo', 'permissions', 'autopilot', 'goal', 'compact', 'blame', 'chronicle', 'context', 'cwd', 'cd', 'env', 'every', 'loop',
  'after', 'fleet', 'index', 'init', 'list-dirs', 'mcp', 'memory', 'model', 'models', 'plan', 'plugin', 'rename', 'research', 'remote',
  'reset-allowed-tools', 'review', 'rubber-duck', 'sandbox', 'security-review', 'session', 'sessions', 'share', 'skills', 'subconscious', 'usage',
]);

/** Why a skill note is invalid. `name-taken` names the note that holds the name. */
export type SkillInvalidReason =
  | { kind: 'unreadable-note' }
  | { kind: 'no-description' }
  | { kind: 'description-too-long' }
  | { kind: 'no-name' }
  | { kind: 'name-too-long' }
  | { kind: 'name-not-command'; name: string }
  | { kind: 'reserved'; name: string; by: 'plugin' | 'cli' }
  | { kind: 'name-taken'; name: string; winner: string };

/** A skill that can be passed to Copilot. It never holds the body: `readSkill` reads the note live. */
export interface ValidSkill {
  status: 'valid';
  path: string;
  title: string;
  name: string;
  /** `name` as typed, else the title. */
  displayTitle: string;
  description: string;
  argumentHint?: string;
  userInvocable: boolean;
  disableModelInvocation: boolean;
  warnings: FieldIgnored[];
}

export interface InvalidSkill {
  status: 'invalid';
  path: string;
  title: string;
  reason: SkillInvalidReason;
}

export type ResolvedSkill = ValidSkill | InvalidSkill;

export type SkillEvaluation = { status: 'invalid'; path: string; title: string; reason: SkillInvalidReason; warnings: FieldIgnored[] } | ValidSkill;

/** A note that could not be read at all. */
export const unreadableSkill = (path: string, title: string): SkillEvaluation => ({ status: 'invalid', path, title, reason: { kind: 'unreadable-note' }, warnings: [] });

/** What one parsed note can be without looking at the others: the first fact that fails gives the reason. */
export function evaluateSkillNote(path: string, parsed: ParsedSkillNote): SkillEvaluation {
  const invalid = (reason: SkillInvalidReason): SkillEvaluation => ({ status: 'invalid', path, title: parsed.title, reason, warnings: parsed.warnings });
  if (parsed.description === null) return invalid({ kind: 'no-description' });
  if (parsed.description.length > MAX_DESCRIPTION_LENGTH) return invalid({ kind: 'description-too-long' });
  const displayTitle = parsed.name ?? parsed.title;
  const name = kebabName(displayTitle);
  if (name === '') return invalid({ kind: 'no-name' });
  if (name.length > MAX_NAME_LENGTH) return invalid({ kind: 'name-too-long' });
  // The chat's command parser reads only a name that starts with a letter as a command.
  if (!/^[a-z]/.test(name)) return invalid({ kind: 'name-not-command', name });
  return {
    status: 'valid', path, title: parsed.title, name, displayTitle, description: parsed.description,
    ...(parsed.argumentHint !== null ? { argumentHint: parsed.argumentHint } : {}),
    userInvocable: parsed.userInvocable, disableModelInvocation: parsed.disableModelInvocation, warnings: parsed.warnings,
  };
}

/**
 * Settles the names: in code-point path order, a skill named like a plugin command (`reserved`: names and
 * aliases) or a CLI command is invalid, the first skill with a name keeps it and every later one is invalid and
 * names the first. Returns every note in path order.
 */
export function resolveSkills(evaluations: readonly SkillEvaluation[], reserved: readonly string[]): { all: ResolvedSkill[]; valid: ValidSkill[]; invalid: InvalidSkill[] } {
  const plugin = new Set(reserved.map((name) => name.toLowerCase()));
  const cli = new Set(CLI_COMMAND_NAMES);
  const holders = new Map<string, string>();
  const all: ResolvedSkill[] = [];
  for (const skill of [...evaluations].sort((a, b) => compareCodePoints(a.path, b.path))) {
    if (skill.status === 'invalid') {
      all.push({ status: 'invalid', path: skill.path, title: skill.title, reason: skill.reason });
      continue;
    }
    const refuse = (reason: SkillInvalidReason) => all.push({ status: 'invalid', path: skill.path, title: skill.title, reason });
    const { name } = skill;
    const winner = holders.get(name);
    if (plugin.has(name)) refuse({ kind: 'reserved', name, by: 'plugin' });
    else if (cli.has(name)) refuse({ kind: 'reserved', name, by: 'cli' });
    else if (winner !== undefined) refuse({ kind: 'name-taken', name, winner });
    else {
      holders.set(name, skill.path);
      all.push(skill);
    }
  }
  return {
    all,
    valid: all.filter((s): s is ValidSkill => s.status === 'valid'),
    invalid: all.filter((s): s is InvalidSkill => s.status === 'invalid'),
  };
}
