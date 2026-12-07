// The SDK side of tool permissions (tool-permissions, design.md Decisions 2,
// 4 and 5; ADR 0021). The one place that reads the CLI's permission requests
// and writes its decisions: request → core PermissionAsk, BrokerResult → SDK
// decision, the tool filter per session kind and the pre-tool hook. The core
// broker decides; nothing here decides on its own except the hook's table.

import type {
  AttributedPermissionResult,
  PermissionHandler,
  PermissionRequest,
  PermissionRequestResult,
  SessionHooks,
} from '@microsoft/copilot-sdk';
import type { Log } from '../../core/diagnostics/logger';
import { TOOL_NOT_AVAILABLE_FEEDBACK } from '../../core/permissions/feedback';
import type { BrokerResult, PermissionAsk, PermissionKind, SessionKind } from '../../core/permissions/types';

/**
 * The tools a chat session is offered (Decision 2): an allowlist, so a
 * built-in a newer CLI adds stays hidden until a change reviews it. Re-check
 * after every CLI update (tests-integration/tool-permissions.test.cjs).
 */
export const CHAT_AVAILABLE_TOOLS: readonly string[] = Object.freeze([
  'builtin:web_fetch',
  'builtin:task',
  'builtin:read_agent',
  'builtin:list_agents',
  'builtin:write_agent',
  'builtin:sql',
  'mcp:*',
  'custom:*',
]);

/**
 * Tools a chat session is never offered, although the allowlist lets them in.
 * CLI 1.0.122's own `lexical_code_search` (GitHub code search) passes `mcp:*`
 * and runs without a permission request. Excluding it also brings back the
 * GitHub server's `search_code`, which asks (CHAT_MANAGED_ASK_RULES). The
 * exclusion needs the `builtin:` prefix. Re-check after every CLI update: the
 * offered-tools case in tests-integration/tool-permissions.test.cjs fails on
 * another such tool.
 */
export const CHAT_EXCLUDED_TOOLS: readonly string[] = Object.freeze(['builtin:lexical_code_search']);

/**
 * The managed `ask` rules a chat session gets (github-mcp-asks, design.md
 * Decisions 1 and 2). In `manual` mode the CLI auto-approves the read-only
 * tools of its built-in MCP servers (the GitHub server's `get_file_contents`,
 * `search_code`, …) without a permission request. `Mcp(*)` turns every MCP
 * call, built-in or user-configured, into an `mcp` request, so it reaches the
 * broker and shows a card (ADR 0021). A bare `Mcp` is not a valid rule, and
 * the CLI fails session creation on a malformed one. Re-check after every CLI
 * update (tests-integration/tool-permissions.test.cjs).
 */
export const CHAT_MANAGED_ASK_RULES: readonly string[] = Object.freeze(['Mcp(*)']);

/** The session's managed policy (`policy` in the SDK's session config): chat only, a fresh copy of the rules. */
export function managedPolicyFor(kind: SessionKind): { managedSettings: { permissions: { ask: string[] } } } | undefined {
  return kind === 'chat' ? { managedSettings: { permissions: { ask: [...CHAT_MANAGED_ASK_RULES] } } } : undefined;
}

/** Editor actions and inline edit: no tools at all. */
export const ACTION_AVAILABLE_TOOLS: readonly string[] = Object.freeze([]);

export function availableToolsFor(kind: SessionKind): readonly string[] {
  return kind === 'chat' ? CHAT_AVAILABLE_TOOLS : ACTION_AVAILABLE_TOOLS;
}

/** Action sessions are offered nothing, so they exclude nothing. */
export function excludedToolsFor(kind: SessionKind): readonly string[] {
  return kind === 'chat' ? CHAT_EXCLUDED_TOOLS : ACTION_AVAILABLE_TOOLS;
}

/** The reason the hook gives with `ask` for `task`; the CLI passes it on as `hookMessage`. */
export const SUBAGENT_HOOK_REASON = "Starting a sub-agent needs the user's approval.";

/** Tools the hook allows: the session's own todo database (proposal Decision 1). */
const HOOK_ALLOWED: ReadonlySet<string> = new Set(['sql', 'update_todo']);

/** The CLI's text for a hook request without a reason. */
const NO_HOOK_REASON = 'No reason provided';

const KNOWN_KINDS: ReadonlySet<string> = new Set<PermissionKind>(['url', 'mcp', 'custom-tool', 'hook', 'shell', 'read', 'write', 'memory']);

/** A tool name for kinds whose request names none. */
const DEFAULT_TOOL_NAME: Readonly<Record<string, string>> = { url: 'web_fetch' };

/** Who answered: set only for the user's own answers on the card (P1). */
const HUMAN_RESPONSE = {
  source: 'human_response',
  responseCapability: 'interactive',
  surface: 'sdk',
  outcome: 'prompted_user',
} as const;

/** The SDK types the package does not export by name. */
type PermissionHandlerInvocation = Parameters<PermissionHandler>[1];
type PreToolUseHandler = NonNullable<SessionHooks['onPreToolUse']>;
type PreToolUseHookOutput = Exclude<Awaited<ReturnType<PreToolUseHandler>>, void>;

type Data = Record<string, unknown>;
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const obj = (value: unknown): Data => (value !== null && typeof value === 'object' ? (value as Data) : {});

/**
 * The core request for one SDK permission request. The kind comes from the
 * request, never from `promptRequest` (which says `path` for shell and write);
 * `promptRequest` is read only for the raw MCP tool name. Throws without a
 * request id: the handler then denies.
 */
export function toAsk(request: PermissionRequest, invocation: PermissionHandlerInvocation): PermissionAsk {
  const r = request as unknown as Data;
  const rawKind = str(r.kind) ?? 'unknown';
  const toolCallId = str(r.toolCallId);
  const requestId = str(invocation.requestId);
  if (!requestId) throw new Error(`The permission request has no request id (kind ${rawKind})`);

  const kind: PermissionKind = KNOWN_KINDS.has(rawKind) ? (rawKind as PermissionKind) : 'other';
  const ask: PermissionAsk = {
    requestId,
    kind,
    rawKind,
    ...(toolCallId !== undefined ? { toolCallId } : {}),
    toolName: str(r.toolName) ?? DEFAULT_TOOL_NAME[rawKind] ?? rawKind,
  };

  switch (kind) {
    case 'url': {
      const url = str(r.url);
      assign(ask, { url, mainArg: url, reason: str(r.intention) });
      break;
    }
    case 'mcp': {
      const server = str(r.serverName);
      const title = str(r.toolTitle);
      const prompt = obj(invocation.promptRequest);
      const fromPrompt = prompt.kind === 'mcp' ? str(prompt.toolName) : undefined;
      const prefix = server ? `${server}-` : undefined;
      const stripped = prefix && ask.toolName.startsWith(prefix) ? ask.toolName.slice(prefix.length) : undefined;
      assign(ask, {
        toolTitle: title,
        mcpServer: server,
        mcpTool: fromPrompt ?? title ?? stripped,
        readOnlyHint: typeof r.readOnly === 'boolean' ? r.readOnly : undefined,
        mainArg: firstString(r.args),
      });
      if (r.args !== undefined) ask.args = r.args;
      break;
    }
    case 'custom-tool': {
      assign(ask, { reason: str(r.toolDescription) });
      if (r.args !== undefined) ask.args = r.args;
      break;
    }
    case 'hook': {
      const message = str(r.hookMessage);
      assign(ask, {
        reason: message && message !== NO_HOOK_REASON ? message : undefined,
        mainArg: ask.toolName === 'task' ? str(obj(r.toolArgs).description) : undefined,
      });
      if (r.toolArgs !== undefined) ask.args = r.toolArgs;
      break;
    }
    case 'shell':
      assign(ask, { mainArg: str(r.fullCommandText), reason: str(r.intention) });
      break;
    case 'write':
      assign(ask, { mainArg: str(r.fileName), reason: str(r.intention) });
      break;
    case 'read':
      assign(ask, { mainArg: str(r.path), reason: str(r.intention) });
      break;
    default:
      break;
  }
  return ask;
}

/**
 * The SDK decision for the broker's result. Every allow is `approve-once`
 * (the CLI never holds an approval, Decision 3); only the user's own answers
 * are attributed as a human response.
 */
export function toDecision(result: BrokerResult): PermissionRequestResult | AttributedPermissionResult {
  const decision: PermissionRequestResult = result.type === 'allow'
    ? { kind: 'approve-once' }
    : { kind: 'reject', feedback: result.feedback };
  if (result.by !== 'user') return decision;
  // The shape of the SDK's createAttributedPermissionResult(), built here so
  // this module needs no SDK runtime code.
  return { kind: 'attributed', result: decision, decisionContext: { ...HUMAN_RESPONSE } };
}

/** What the request handler needs from the session's broker. */
export interface PermissionDecider {
  handle(ask: PermissionAsk): Promise<BrokerResult>;
}

/**
 * The session's `permissions.onRequest`: maps the request, lets the broker
 * decide, maps the answer. Fails closed: any exception rejects the call.
 */
export function createPermissionHandler(broker: PermissionDecider, log: Log): PermissionHandler {
  return async (request, invocation) => {
    try {
      return toDecision(await broker.handle(toAsk(request, invocation)));
    } catch (error) {
      const kind = str((request as unknown as Data)?.kind) ?? 'unknown';
      log.error(`Handling a permission request failed, denied (kind ${kind})`, error);
      return { kind: 'reject', feedback: TOOL_NOT_AVAILABLE_FEEDBACK };
    }
  };
}

/** What the hook needs from the session's broker. */
export interface HookDecisionNoter {
  noteHookDecision(toolName: string, decision: 'allow' | 'deny', toolCallId?: string): void;
}

/**
 * The chat sessions' `hooks.onPreToolUse` (Decision 4): `task` asks (raising a
 * `hook` request), the todo tools are allowed, everything else is left to the
 * permission path. If the hook throws, `task` is denied, and the broker
 * reports it with the tool call id so its block ends as failed
 * (tool-block-outcomes, Decision 4).
 */
export function createPreToolUseHook(broker: HookDecisionNoter, log: Log): PreToolUseHandler {
  return (input) => {
    const toolName = str(input?.toolName) ?? '';
    try {
      let output: PreToolUseHookOutput | undefined;
      if (toolName === 'task') {
        output = { permissionDecision: 'ask', permissionDecisionReason: SUBAGENT_HOOK_REASON };
      } else if (HOOK_ALLOWED.has(toolName)) {
        output = { permissionDecision: 'allow' };
      }
      log.debug(`Hook: ${toolName} → ${output?.permissionDecision ?? 'none'}`);
      if (output?.permissionDecision === 'allow') broker.noteHookDecision(toolName, 'allow');
      return output;
    } catch (error) {
      log.error(`The pre-tool hook failed for ${toolName}`, error);
      if (toolName !== 'task') return undefined;
      try {
        broker.noteHookDecision(toolName, 'deny', str(input?.toolCallId));
      } catch {
        // The deny stands without its log line.
      }
      return { permissionDecision: 'deny' };
    }
  };
}

/** Sets the defined values only, so the ask has no `undefined` fields. */
function assign(target: PermissionAsk, values: Partial<PermissionAsk>): void {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) (target as unknown as Data)[key] = value;
  }
}

function firstString(args: unknown): string | undefined {
  for (const value of Object.values(obj(args))) {
    if (typeof value === 'string') return value;
  }
  return undefined;
}
