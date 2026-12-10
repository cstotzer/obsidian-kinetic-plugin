// What every vault tool works with: the port, the log, the live settings and
// a clock (design.md of vault-read-tools, Decisions 3, 4 and 9). Settings are
// read on each call (ADR 0012), so a change applies to the next call.

import type { Log } from '../diagnostics/logger';
import type { VaultPort } from '../ports/vault';
import type { PluginToolResult } from '../ports/copilot-runtime';
import { ASK_WHERE_NAMED, checkPath, checkWritable, effectiveFolders, effectiveWritableFolders, type ScopeContext, type ScopeResult, type WritableFolders } from './scope';
import type { NewNotePlacement } from './note-ref';
import { NOTE_CHANGES_OFF, scopeRefused, type ToolFailure } from './results';
import type { VaultToolsSettings } from './settings';

export interface VaultToolContext {
  port: VaultPort;
  /** The `vault-tools` log. */
  log: Log;
  settings(): VaultToolsSettings;
  /** The Kinetic folder that applies now, hidden from the tools (instruction-notes, ADR 0042). */
  kineticFolder(): string;
  now(): number;
  /** Lets other work run during a long scan (search); default: a macrotask. */
  yieldNow(): Promise<void>;
}

/** The scope for the current settings. */
export function scopeOf(ctx: VaultToolContext): ScopeContext {
  const normalize = (path: string) => ctx.port.normalize(path);
  const base = { normalize, configDir: ctx.port.configDir, kineticFolder: ctx.kineticFolder() };
  return { ...base, allowed: effectiveFolders(ctx.settings().vaultToolsFolders, base) };
}

/** The write scope for the current settings: "Writable folders" checked against the read scope, read live on each call (ADR 0012, ADR 0045). */
export function writableOf(ctx: VaultToolContext, scope: ScopeContext): WritableFolders {
  return effectiveWritableFolders(ctx.settings().vaultWritableFolders ?? [], scope);
}

/**
 * The write scope's check of a note path that already passed the read scope; every write tool calls it before it
 * writes anything (ADR 0045). A refusal is a plugin refusal with the rule `writable`, logged at warn with the tool and
 * the path (a link as `<link> → <path>`), never note text. `link` and `placement` are for a create from a link: a link
 * without a folder that Obsidian's new-note location puts outside the writable folders gets where such notes go and
 * a link inside the first writable folder (design.md Q1).
 */
export function checkWritableScoped(
  ctx: VaultToolContext,
  scope: ScopeContext,
  tool: string,
  path: string,
  options: { link?: string; placement?: NewNotePlacement } = {},
): { ok: true } | { ok: false; result: ToolFailure } {
  const writable = writableOf(ctx, scope);
  const checked = checkWritable(path, writable);
  if (checked.ok) return checked;
  ctx.log.warn(`Path refused (writable): ${tool} ${options.link ? `${options.link} → ${path}` : path}`);
  const folders = writable.folders ?? [];
  if (options.link && options.placement === 'new-note location' && folders.length > 0) {
    const slash = path.lastIndexOf('/');
    const where = slash === -1 ? 'the vault root' : `\`${path.slice(0, slash)}/\``;
    const name = path.slice(slash + 1).replace(/\.md$/i, '');
    const message = `${options.link} is outside the folders the user lets agents change: ${folders.map((f) => `\`${f}\``).join(', ')}. `
      + `New notes without a folder go to ${where}; give a link with a folder inside them, e.g. [[${folders[0]}/${name}]]. ${ASK_WHERE_NAMED}`;
    return { ok: false, result: scopeRefused('writable', message) };
  }
  return { ok: false, result: scopeRefused('writable', checked.message) };
}

/** For a write tool: the "note changes off" refusal while "Agents can change notes" is off, with its warn line; null when on. */
export function refuseWriteWhenOff(ctx: VaultToolContext, tool: string): PluginToolResult | null {
  if (ctx.settings().vaultWriteToolsEnabled) return null;
  ctx.log.warn(`Write called while note changes are off: ${tool}`);
  return NOTE_CHANGES_OFF;
}

/** Checks a path; a refusal is logged with the rule, the tool and the path: at debug for the Kinetic folder (the plugin hides it by design), else at warn. */
export function checkScoped(
  ctx: VaultToolContext,
  scope: ScopeContext,
  tool: string,
  raw: unknown,
  kind: 'note' | 'folder',
): { ok: true; path: string; access: 'full' | 'pass-through' } | { ok: false; result: ToolFailure } {
  const checked: ScopeResult = checkPath(raw, kind, scope);
  if (checked.ok) return checked;
  const line = `Path refused (${checked.rule}): ${tool} ${typeof raw === 'string' ? raw : JSON.stringify(raw) ?? 'undefined'}`;
  if (checked.rule === 'kinetic folder') ctx.log.debug(line);
  else ctx.log.warn(line);
  return { ok: false, result: scopeRefused(checked.rule, checked.message) };
}

/** The arguments as an object; anything else counts as no arguments. */
export function argsObject(args: unknown): Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/** A plain failure (not found, a folder, invalid arguments), logged at debug. */
export function failed<T extends PluginToolResult & { ok: false }>(ctx: VaultToolContext, tool: string, result: T): T {
  ctx.log.debug(`${tool}: ${result.reason}`);
  return result;
}
