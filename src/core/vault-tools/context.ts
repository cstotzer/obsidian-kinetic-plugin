// What every vault tool works with: the port, the log, the live settings and
// a clock (design.md of vault-read-tools, Decisions 3, 4 and 9). Settings are
// read on each call (ADR 0012), so a change applies to the next call.

import type { Log } from '../diagnostics/logger';
import type { SemanticIndex } from '../ports/semantic-index';
import type { VaultPort } from '../ports/vault';
import type { PluginToolResult } from '../ports/copilot-runtime';
import {
  ASK_WHERE_NAMED, checkPath, checkWritable, effectiveAgentFolders, effectiveFolders, effectiveWritableFolders,
  type AgentFolderEntries, type AgentFolders, type ScopeContext, type ScopeResult, type ScopeRule, type WritableFolders,
} from './scope';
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
  /** The selected agent's folders, for the tools of its session (agent-scopes); absent for the shared tools. */
  agent?: AgentFolderEntries;
  /** The semantic index a search by meaning asks; absent or null: the text search only (semantic-tools). */
  semantic?(): SemanticIndex | null;
  /** The notes agents wrote in the last minutes, which a search by meaning waits for (semantic-tools). */
  recentWrites?(): readonly string[];
}

/** The ignored entries last logged per tool set, so each changed result is logged once. */
const loggedIgnored = new WeakMap<VaultToolContext, string>();

/** The scope for the current settings, narrowed by the tool set's agent. */
export function scopeOf(ctx: VaultToolContext): ScopeContext {
  const normalize = (path: string) => ctx.port.normalize(path);
  const base = { normalize, configDir: ctx.port.configDir, kineticFolder: ctx.kineticFolder() };
  const scope: ScopeContext = { ...base, allowed: effectiveFolders(ctx.settings().vaultToolsFolders, base) };
  if (!ctx.agent) return scope;
  const agent = effectiveAgentFolders(ctx.agent, scope, writableOf(ctx, scope));
  logIgnored(ctx, agent);
  return { ...scope, agent };
}

function logIgnored(ctx: VaultToolContext, folders: AgentFolders): void {
  const result = JSON.stringify(folders.ignored);
  if (loggedIgnored.get(ctx) === result) return;
  loggedIgnored.set(ctx, result);
  for (const { field, entry, reason } of folders.ignored) ctx.log.debug('Agent folders ignored', { agent: folders.name, field, entry, reason });
}

/** ` (agent <name>)` for a refusal by the selected agent's folders, so its log line names the agent. */
export function agentSuffix(rule: ScopeRule, scope: ScopeContext): string {
  return scope.agent && (rule === 'agent read' || rule === 'agent write') ? ` (agent ${scope.agent.name})` : '';
}

/** The write scope for the current settings: "Writable folders" checked against the read scope, read live on each call (ADR 0012, ADR 0045). */
export function writableOf(ctx: VaultToolContext, scope: ScopeContext): WritableFolders {
  return effectiveWritableFolders(ctx.settings().vaultWritableFolders ?? [], scope);
}

/**
 * The write scope's check of a note path that already passed the read scope; every write tool calls it before it
 * writes anything (ADR 0045). "Writable folders" decides before the selected agent's write folders (rule `agent
 * write`, ADR 0046). A refusal is a plugin refusal with its rule, logged at warn with the tool and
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
  const checked = checkWritable(path, writable, scope.agent);
  if (checked.ok) return checked;
  const { rule } = checked;
  ctx.log.warn(`Path refused (${rule}): ${tool} ${options.link ? `${options.link} → ${path}` : path}${agentSuffix(rule, scope)}`);
  const folders = (rule === 'agent write' ? scope.agent?.write : writable.folders) ?? [];
  const changes = rule === 'agent write' ? `the agent \`${scope.agent!.name}\` changes` : 'the user lets agents change';
  if (options.link && options.placement === 'new-note location' && folders.length > 0) {
    const slash = path.lastIndexOf('/');
    const where = slash === -1 ? 'the vault root' : `\`${path.slice(0, slash)}/\``;
    const name = path.slice(slash + 1).replace(/\.md$/i, '');
    const message = `${options.link} is outside the folders ${changes}: ${folders.map((f) => `\`${f}\``).join(', ')}. `
      + `New notes without a folder go to ${where}; give a link with a folder inside them, e.g. [[${folders[0]}/${name}]]. ${ASK_WHERE_NAMED}`;
    return { ok: false, result: scopeRefused(rule, message) };
  }
  return { ok: false, result: scopeRefused(rule, checked.message) };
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
  const line = `Path refused (${checked.rule}): ${tool} ${typeof raw === 'string' ? raw : JSON.stringify(raw) ?? 'undefined'}${agentSuffix(checked.rule, scope)}`;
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
