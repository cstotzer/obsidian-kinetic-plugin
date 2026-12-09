// The Kinetic folder as the rest of the plugin uses it (instruction-notes,
// design.md Q2): the typed value checked with the scope's own location rules,
// so the folder and the vault tools never disagree about what is a valid place.

import type { Log } from '../diagnostics/logger';
import { checkLocation } from '../vault-tools/scope';
import { KINETIC_FOLDER_DEFAULT } from './settings';

export type KineticInvalidReason = 'empty' | 'vault root' | 'outside the vault' | 'config folder' | '.trash';

export interface EffectiveKineticFolder {
  /** The normalized folder that applies. */
  folder: string;
  /** Set when the typed value cannot be used: the value as typed and why; `folder` is then the default. */
  invalid?: { value: string; reason: KineticInvalidReason };
}

export interface KineticFolderContext {
  normalize(path: string): string;
  configDir: string;
}

/** The folder that applies for a typed value: the value normalized, or the default with the reason. */
export function effectiveKineticFolder(raw: string, ctx: KineticFolderContext): EffectiveKineticFolder {
  const fallback = (reason: KineticInvalidReason): EffectiveKineticFolder => ({
    folder: KINETIC_FOLDER_DEFAULT,
    invalid: { value: raw, reason },
  });
  const typed = raw.trim();
  if (typed === '') return fallback('empty');
  if (typed === '/' || typed === '\\' || typed === '.') return fallback('vault root');
  const checked = checkLocation(typed, ctx.normalize, ctx.configDir);
  if (!checked.ok) {
    return fallback(checked.rule === 'config' ? 'config folder' : checked.rule === 'trash' ? '.trash' : 'outside the vault');
  }
  if (checked.path === '') return fallback('vault root');
  return { folder: checked.path };
}

/** `<folder>/instructions`: where instruction notes live. */
export const instructionsFolderOf = (folder: string): string => `${folder}/instructions`;

/**
 * The path of a new instruction note: `<folder>/instructions/Instructions.md`, else `Instructions 1.md`,
 * `Instructions 2.md`, … the first one `exists` does not name. `exists` decides what counts as taken (any case).
 */
export function newInstructionsNotePath(folder: string, exists: (path: string) => boolean): string {
  const base = instructionsFolderOf(folder);
  let path = `${base}/Instructions.md`;
  for (let n = 1; exists(path); n++) path = `${base}/Instructions ${n}.md`;
  return path;
}

export interface KineticFolderOptions {
  /** The setting as typed, read live (ADR 0012). */
  read(): string;
  vault: KineticFolderContext;
  /** The `plugin-settings` log. */
  log: Log;
}

/**
 * The Kinetic folder that applies now, read live. An invalid value warns once
 * per distinct value, so a settings redraw does not repeat the line.
 */
export class KineticFolder {
  private warned: string | null = null;

  constructor(private readonly options: KineticFolderOptions) {}

  get(): string {
    const { folder, invalid } = this.resolve();
    if (invalid && this.warned !== invalid.value) {
      this.warned = invalid.value;
      this.options.log.warn('Kinetic folder is invalid; the default applies', { value: invalid.value, reason: invalid.reason, default: KINETIC_FOLDER_DEFAULT });
    } else if (!invalid) {
      this.warned = null;
    }
    return folder;
  }

  /** The folder and why a typed value was refused, without a log line (the settings section). */
  resolve(): EffectiveKineticFolder {
    return effectiveKineticFolder(this.options.read(), this.options.vault);
  }
}
