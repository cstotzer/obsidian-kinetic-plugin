// The SDK side of tool permissions (tool-permissions, design.md Decisions 2,
// 4 and 5; ADR 0021 and ADR 0041). The one place that reads the CLI's
// permission requests and writes its decisions: request → core PermissionAsk,
// BrokerResult → SDK decision, the tool filter per session kind and the
// pre-tool hook. The core decides (the broker, and KnownTools for the hook);
// nothing here decides on its own except the hook's table.

import type {
  AttributedPermissionResult,
  PermissionHandler,
  PermissionRequest,
  PermissionRequestResult,
  SessionHooks,
} from '@microsoft/copilot-sdk';
import type { Log } from '../../core/diagnostics/logger';
import type { AgentToolLimit } from '../../core/permissions/agent-tools';
import type { HookDenyReason } from '../../core/permissions/broker';
import { TOOL_NOT_AVAILABLE_FEEDBACK, agentToolDeniedFeedback } from '../../core/permissions/feedback';
import type { KnownTools } from '../../core/permissions/known-tools';
import { SKILL_TOOL, SkillCalls } from '../../core/permissions/skill-calls';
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
  'builtin:skill',
  'mcp:*',
  'custom:*',
]);

/**
 * Tools a chat session is never offered, although the allowlist lets them in.
 * CLI 1.0.122 offers its own `lexical_code_search` (GitHub code search) through
 * `mcp:*`, and hides the GitHub server's `search_code` while it does. The
 * exclusion brings `search_code` back, which asks (CHAT_MANAGED_ASK_RULES). It
 * needs the `builtin:` prefix. It is not what keeps unreviewed tools from
 * running: the pre-tool hook denies the next tool the plugin does not know
 * (ADR 0041). Re-check after every CLI update: the offered-tools case in
 * tests-integration/tool-permissions.test.cjs fails on another such tool.
 */
export const CHAT_EXCLUDED_TOOLS: readonly string[] = Object.freeze(['builtin:lexical_code_search']);

/**
 * The Copilot CLI's built-in skills (CLI 1.0.124), turned off in chat sessions (vault-skills, design.md D7 fallback,
 * ADR 0047): a disabled skill is not a `/` command and not offered. `includedBuiltinSkills: []` hides them too, but a
 * session created with it and closed without a turn makes every later turn of that CLI process hang. Re-check after
 * every CLI update with tests-integration/vault-skills.test.cjs: a new built-in skill is offered until it is listed here.
 */
export const CLI_BUILTIN_SKILL_NAMES: readonly string[] = Object.freeze(['customize-cloud-agent', 'github-pr-media', 'pr-stack']);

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

/** Tools the hook allows: the session's own todo database (proposal Decision 1; `sql` alone, agent-scopes D6). */
const HOOK_ALLOWED: ReadonlySet<string> = new Set(['sql']);

const BUILTIN_PREFIX = 'builtin:';

/**
 * The built-in tool names the chat filter offers by name, without the `builtin:` prefix. The tool map of
 * agent notes keeps exactly these (custom-agents, ADR 0043), so an agent never lists a built-in the filter hides.
 */
export const CHAT_BUILTIN_TOOL_NAMES: readonly string[] = Object.freeze(
  CHAT_AVAILABLE_TOOLS.filter((tool) => tool.startsWith(BUILTIN_PREFIX)).map((tool) => tool.slice(BUILTIN_PREFIX.length)),
);

/**
 * The names a chat session knows without its tool list (ADR 0041): the
 * built-ins the filter offers by name, the hook's own todo tool and the
 * session's plugin tools.
 */
export function chatStaticToolNames(pluginToolNames: readonly string[]): ReadonlySet<string> {
  return new Set([...CHAT_BUILTIN_TOOL_NAMES, ...HOOK_ALLOWED, ...pluginToolNames]);
}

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
  noteHookDecision(toolName: string, decision: 'allow' | 'deny', toolCallId?: string, reason?: HookDenyReason, detail?: string): void;
}

/** What the hook needs of the selected agent's tool limit; absent for "Chat". */
export type AgentLimitCheck = Pick<AgentToolLimit, 'agent' | 'check' | 'allows'>;

/** What the hook needs of the session's known tools. */
export type KnownToolCheck = Pick<KnownTools, 'check' | 'isStatic'>;

/** What the hook needs to decide a `skill` call. */
export type SkillCallCheck = Pick<SkillCalls, 'check'>;

/**
 * The chat sessions' `hooks.onPreToolUse` (Decision 4; ADR 0041, ADR 0046): a
 * tool outside the selected agent's list is denied first, then `task` asks
 * (raising a `hook` request), `skill` is allowed or denied by the session's
 * skills (ADR 0047), the todo tool is allowed, a tool the plugin
 * does not know is denied before it runs, and every other tool is left to the
 * permission path. If the hook throws, `task`, `skill`, any name not known without the
 * tool list and any name the limit does not allow are denied, and the broker
 * reports it with the tool call id so its block ends as failed
 * (tool-block-outcomes, Decision 4).
 */
export function createPreToolUseHook(
  broker: HookDecisionNoter,
  log: Log,
  known?: KnownToolCheck,
  limit?: AgentLimitCheck,
  skills: SkillCallCheck = new SkillCalls({ log }),
): PreToolUseHandler {
  return async (input) => {
    const toolName = str(input?.toolName) ?? '';
    try {
      let output: PreToolUseHookOutput | undefined;
      let skillDenied: string | undefined;
      const outside = limit && limit.check(toolName) === 'outside-agent' ? agentToolDeniedFeedback(toolName, limit.agent) : undefined;
      if (outside !== undefined) {
        output = { permissionDecision: 'deny', permissionDecisionReason: outside };
      } else if (toolName === 'task') {
        output = { permissionDecision: 'ask', permissionDecisionReason: SUBAGENT_HOOK_REASON };
      } else if (toolName === SKILL_TOOL) {
        const decision = skills.check(input?.toolArgs);
        if (decision.decision === 'deny') skillDenied = decision.feedback;
        output = decision.decision === 'allow' ? { permissionDecision: 'allow' } : { permissionDecision: 'deny', permissionDecisionReason: decision.feedback };
      } else if (HOOK_ALLOWED.has(toolName)) {
        output = { permissionDecision: 'allow' };
      } else if (known && (await known.check(toolName)) === 'unknown') {
        output = { permissionDecision: 'deny', permissionDecisionReason: TOOL_NOT_AVAILABLE_FEEDBACK };
      }
      log.debug(`Hook: ${toolName} → ${output?.permissionDecision ?? 'none'}`);
      if (output?.permissionDecision === 'allow') broker.noteHookDecision(toolName, 'allow');
      if (output?.permissionDecision === 'deny') {
        if (outside !== undefined) broker.noteHookDecision(toolName, 'deny', str(input?.toolCallId), 'outside-agent', outside);
        else if (skillDenied !== undefined) broker.noteHookDecision(toolName, 'deny', str(input?.toolCallId), 'skill-not-available', skillDenied);
        else broker.noteHookDecision(toolName, 'deny', str(input?.toolCallId), 'unknown-tool');
      }
      return output;
    } catch (error) {
      log.error(`The pre-tool hook failed for ${toolName}`, error);
      const unknown = known !== undefined && !known.isStatic(toolName);
      const outside = limit && !limit.allows(toolName) ? agentToolDeniedFeedback(toolName, limit.agent) : undefined;
      if (toolName !== 'task' && toolName !== SKILL_TOOL && !unknown && outside === undefined) return undefined;
      try {
        broker.noteHookDecision(toolName, 'deny', str(input?.toolCallId));
      } catch {
        // The deny stands without its log line.
      }
      if (outside !== undefined) return { permissionDecision: 'deny', permissionDecisionReason: outside };
      return unknown ? { permissionDecision: 'deny', permissionDecisionReason: TOOL_NOT_AVAILABLE_FEEDBACK } : { permissionDecision: 'deny' };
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
