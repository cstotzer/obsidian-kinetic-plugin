// What every vault tool works with: the port, the log, the live settings and
// a clock (design.md of vault-read-tools, Decisions 3, 4 and 9). Settings are
// read on each call (ADR 0012), so a change applies to the next call.

import type { Log } from '../diagnostics/logger';
import type { VaultPort } from '../ports/vault';
import type { PluginToolResult } from '../ports/copilot-runtime';
import { checkPath, effectiveFolders, type ScopeContext, type ScopeResult } from './scope';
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
