# Design

## Context

See proposal.md (Why). Today:

- The chat filter is `CHAT_AVAILABLE_TOOLS` (`src/adapters/sdk/permissions.ts:23`, six `builtin:` names plus `mcp:*` and `custom:*`) and `CHAT_EXCLUDED_TOOLS` (`:43`, `builtin:lexical_code_search`). `sessionConfig()` (`src/adapters/sdk/copilot-runtime.ts:490`) passes them for create (`:310`) and resume (`:318`).
- The pre-tool hook `createPreToolUseHook` (`permissions.ts:227`) is synchronous: `task` → `ask`, `HOOK_ALLOWED` (`:78`, `sql`, `update_todo`) → `allow` (noted through `noteHookDecision`), everything else → no opinion. If it throws, `task` is denied and noted with its tool call id. It is built in `sessionConfig()` (`copilot-runtime.ts:514`), **before** the SDK session exists. The SDK's `PreToolUseHandler` may return a Promise (`types.d.ts:1395`).
- `PermissionBroker.noteHookDecision` (`src/core/permissions/broker.ts:210`) logs `Decision: hook <name> → allowed|denied by hook` at info; a deny emits `ended` with `pluginFailure(HOOK_FAILED_DETAIL)` and reason code `hook-error`, so the block ends as *failed* "failed inside the plugin" (ADR 0023).
- The policy (`src/core/permissions/policy.ts:24`) already denies permission requests of unknown kinds and plugin tools without a rule ("Requests the plugin does not know are denied"). A built-in that raises no permission request never reaches it.
- Plugin tools reach the session as `SessionOptions.tools` (`src/core/ports/copilot-runtime.ts:75`), so their names are known when the config is built.
- SDK 2.0.6: `session.rpc.tools.getCurrentMetadata()` returns `{ tools: CurrentToolMetadata[] | null }` (`rpc.d.ts:46407`), each with `name`, `namespacedName?`, `mcpServerName?`, `mcpToolName?` (experimental).

### Evidence: the probe (pick 1), run in PROPOSE

`tests-integration/unknown-tools-probe.test.cjs`, 2026-12-08, macOS, Copilot CLI 1.0.122, protocol 4, SDK 2.0.6, signed in, model `auto`. The plugin's own `SdkCopilotRuntime` and session config, with a test-only wrapper around the SDK client's `createSession` that drops `excludedTools`, adds the stdio MCP test server and wraps the plugin's hook with a recorder. The recorder reads the root session's metadata on every hook call and denies `lexical_code_search` itself with a random marker in the reason; every other call goes on to the plugin's hook. The plugin's defaults are not touched. 1 of 1 pass, 33.8 s.

| Question | Result |
| --- | --- |
| (a) Hook called for `lexical_code_search` at the root | Yes, once, `toolName: "lexical_code_search"`, hook `sessionId` = root session id |
| (a) … inside a sync sub-agent (`general-purpose`) | Yes: after the `task` hook call, one call with `agentId`/`sessionId` = the child id, `agentType: "general-purpose"` |
| (b) Metadata readable inside the hook | Yes, on all 5 hook calls (root and sub-agent), 0–1 ms, never `null` (16 tools). Before the first turn it returns an **empty list**, not `null` |
| (c) `lexical_code_search` metadata | `{ name: "lexical_code_search" }`: **no `mcpServerName`** |
| (c) MCP test-server tool | hook `toolName` `itprobe-echo_text` = metadata `name`; `namespacedName` is `itprobe/echo_text`, `mcpServerName` `itprobe` |
| (c) GitHub tool | hook `toolName` `github-mcp-server-get_file_contents` = metadata `name`; `namespacedName` `github-mcp-server/get_file_contents`, `mcpServerName` `github-mcp-server` |
| (d) Deny reason reaches the model | Yes: `tool.execution_complete` `success: false`, error `{ code: "denied", message: "Denied by preToolUse hook: <reason>" }`; the reply quoted the reason word for word |
| `lexical_code_search` ran | No (root and sub-agent) |

The full tool list with the exclusion dropped: `web_fetch`, `lexical_code_search`, `sql`, `read_agent`, `list_agents`, `write_agent`, `task` (no MCP server name), and MCP tools of `github-mcp-server` (`get_copilot_space`, `get_file_contents`, `list_copilot_spaces`, `search_users`), `itprobe` and the user's own `time` server. No `update_todo`, and `search_code` is gone while `lexical_code_search` is offered (as PR 9 found).

**What it decides:** the design holds ((a) yes). Pick 2 is **not** tightened: the one CLI built-in that passes `mcp:*` carries no MCP server name, so "a metadata entry with an `mcpServerName`" separates it from MCP tools (Decision 2). Names match on `name` (Q2). The root session's list covers sub-agent calls (Q3).

### Evidence: baseline requirements touched (tests first)

| Requirement (tool-permissions) | Today | Planned | Test (today) |
| --- | --- | --- | --- |
| Starting a sub-agent asks first (the hook's `task` → `ask`) | `permissions.ts:233` | unchanged, before any known-tool check | `tests/sdk-permissions.test.cjs:213` |
| Nothing is approved without the user or a rule (a throwing hook denies `task`, notes it with the call id) | `permissions.ts:244` | unchanged for `task`; an unknown tool is denied too | `tests/sdk-permissions.test.cjs:233`, `:241`, `:247` |
| The hook allows `sql`/`update_todo`, no opinion for others | `permissions.ts:235` | no opinion for known tools only | `tests/sdk-permissions.test.cjs:213`; `tests/sdk-copilot-runtime.test.cjs:360` |
| The hook's deny ends the block as failed (tool-block-outcomes) | `broker.ts:210` | a reason for the deny: `error` (today) or `unknown-tool` | `tests/permission-broker-endings.test.cjs:54`; `tests/permission-log.test.cjs:91` |
| Requests the plugin does not know are denied (policy) | `policy.ts:24` | unchanged | `tests/permission-policy.test.cjs:42`, `:64`, `:86` |
| A chat session has the hook; an action session has none | `copilot-runtime.ts:510` | unchanged | `tests/sdk-copilot-runtime.test.cjs:195` |
| New: the hook gives no opinion on a tool it does not know (today's behaviour, flipped in task 3.2) | `permissions.ts:237` | denied | added in task 1.2 |

## Goals / Non-Goals

**Goals:** a tool call in a chat session (root or sub-agent) runs only when the plugin knows the tool; known tools behave as today; the decision and its warning live in core; a CLI update that adds a tool shows up as one warning in the log instead of a tool that runs.

**Non-Goals:** see proposal.md, Out of scope.

## Decisions

Picks 1 to 15 were accepted by Christoph as recommended: "that file is gone, Picks ok!" (2026-12-08 21:56:50Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5X4bqkoRGhywm9oMa5t5zfg`). Decisions 1 to 12 below are those picks (**Accepted**). Q1 to Q6 were this proposal's own; they and ADR 0041 were accepted by Christoph on 2026-12-08 (gate P): "Go UPDATE-1, all accepted" (22:08:16Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW58itGXGd44s7Cpkk8a1cHUi`) (**Accepted**).

### 1. Probe first (pick 1) — Accepted

Task 1 is the signed-in, opt-in probe `tests-integration/unknown-tools-probe.test.cjs` (a new file next to `tool-permissions.test.cjs`, so the probe's recorder and its exclusion override stay apart from the kept cases). The exclusion is dropped only by a wrapper around the SDK client's `createSession` inside the test; `CHAT_EXCLUDED_TOOLS` is unchanged. Run in PROPOSE: see Evidence. It stays in the suite as a re-check after CLI updates.

### 2. What counts as known (pick 2) — Accepted, not tightened

A tool name is known when it is:
1. a `builtin:` entry of `CHAT_AVAILABLE_TOOLS` without its prefix (`web_fetch`, `task`, `read_agent`, `list_agents`, `write_agent`, `sql`);
2. in `HOOK_ALLOWED` (`sql`, `update_todo`);
3. the name of one of the session's plugin tools (`SessionOptions.tools`, the `vault_*` definitions);
4. the `name` of an entry of the session's tool metadata that has an `mcpServerName`.

The probe shows `lexical_code_search` without an MCP server name, so rule 4 stays "any server" and is not tightened to the servers the plugin knows. `custom:*` adds nothing beyond rule 3: the plugin's own definitions are the only custom tools.

### 3. Fail closed (pick 3) — Accepted

When the metadata can't be read (the call throws, or returns `null`), rule 4 knows nothing: MCP tools are denied, rules 1 to 3 still hold. An unreadable list is not cached: the next name that needs it reads again.

### 4. Reading the metadata (pick 4) — Accepted

Read lazily, the first time a name is not known by rules 1 to 3; the result is cached for the session; a name missing from the cached list triggers one fresh read before it is called unknown (an MCP server can connect late, and the probe shows an empty list before the first turn). Known names never cause a read.

### 5. Where it is decided (pick 5) — Accepted

In core: `src/core/permissions/known-tools.ts` (Q5) holds the decision and its cache and imports nothing from the SDK. The SDK adapter supplies the reader and maps the hook's answer (ADR 0011).

### 6. What the user and the agent see (pick 6) — Accepted

The hook returns `{ permissionDecision: 'deny', permissionDecisionReason: TOOL_NOT_AVAILABLE_FEEDBACK }`. The probe shows the CLI hands the reason to the model ("Denied by preToolUse hook: …"). The hook notes the deny through `noteHookDecision` with the tool call id, so the block ends as failed (Q6 for its words). No card, no Obsidian notice. `task` still asks first, `sql`/`update_todo` are still allowed, known tools get no opinion as today. If the hook itself throws, `task` is denied as today, and a name not known by rules 1 to 3 is denied too.

### 7. Logging (pick 7) — Accepted

See Log points. The unknown-tool warning lives in core where the decision is made; the failed-read warning lives in the SDK adapter where the SDK error is translated.

### 8. `CHAT_EXCLUDED_TOOLS` stays (pick 8) — Accepted

It keeps `builtin:lexical_code_search`: excluding it brings back the GitHub server's `search_code`, which asks (probe: `search_code` is missing while `lexical_code_search` is offered). Its comment and the AGENTS.md pitfall are rewritten: the exclusion restores `search_code`; the hook blocks the next unknown tool.

### 9. Action and inline-edit sessions (pick 9) — Accepted

Unchanged: no tools, no hook.

**`onPreMcpToolCall` (brief, Out of scope).** Considered and not needed: it fires only for MCP calls, which the permission path already sees (`Mcp(*)`, ADR 0021), and never for a CLI built-in like `lexical_code_search`. The pre-tool hook sees every call.

### 10. ADR (pick 10) — Accepted

[ADR 0041](../../../docs/adr/0041-chat-denies-tools-the-plugin-does-not-know.md), **Accepted** (accepted by Christoph on 2026-12-08 (gate P)); it supersedes ADR 0021 in part (the hook's "no opinion for the rest"), and 0021's status line names it.

### 11. Spec (pick 11) — Accepted

tool-permissions: one ADDED requirement, "Tools the plugin does not know are denied". No scenario of an existing requirement changes, so nothing is MODIFIED.

### 12. Libraries (pick 12), size (pick 13), UI checks (pick 14), known gaps (pick 15) — Accepted

No library (see Libraries considered). One change, 12 tasks. The deny path is covered by the integration tests; VERIFY checks in the dev Obsidian that known tools still work and that no false warning appears (tasks.md group 6). Known gaps as in proposal.md.

### Q1. Reaching the session — Accepted (accepted by Christoph on 2026-12-08 (gate P))

The hook is built in `sessionConfig()` before the session exists. **Pick:** a per-session holder, `SessionToolMetadata` in `src/adapters/sdk/offered-tools.ts`, created next to the broker in `createSession()`/`resumeSession()` and passed to `sessionConfig()`. Once the SDK returns the session, the runtime calls `holder.attach(session)`; `holder.read()` then calls `session.rpc.tools.getCurrentMetadata()`. Before `attach` (or after a create/resume that failed) `read()` returns `null`, which counts as unreadable (Decision 3). In practice the CLI calls the hook only during a turn, after create/resume returned. *Why not* create the session first and set hooks later: the SDK takes hooks only in the session config.

### Q2. Name matching — Accepted (accepted by Christoph on 2026-12-08 (gate P))

**Pick:** match the hook's `toolName` against the metadata's `name`. The probe shows `name` equals the hook's name for MCP tools (`itprobe-echo_text`, `github-mcp-server-get_file_contents`), while `namespacedName` uses a slash (`itprobe/echo_text`) and never matched.

### Q3. Sub-agents — Accepted (accepted by Christoph on 2026-12-08 (gate P))

**Pick:** a sub-agent's hook call (child `sessionId`/`agentId`) goes to the root session's handler and is checked against the **root** session's metadata and static names. The probe's sub-agent call of `lexical_code_search` was found in the root list, and a sub-agent's tools are a subset of the root's filter (ADR 0024: "an agent's tool list does not widen the chat filter"). A custom agent's own tool list changes nothing: it names root tools (`vault_*`), which rule 3 knows.

### Q4. `update_todo` — Accepted (accepted by Christoph on 2026-12-08 (gate P))

CLI 1.0.122 does not offer it (not in the probe's list; it is not on the allowlist either). **Pick:** keep it in `HOOK_ALLOWED` and so known (pick 2 names it). It changes nothing while the CLI doesn't offer it, and dropping it is a separate decision about the todo tools, not about unknown tools.

### Q5. Names — Accepted (accepted by Christoph on 2026-12-08 (gate P))

- Core `src/core/permissions/known-tools.ts`: type `OfferedTool { name: string; mcpServer?: string }`; type `OfferedToolsReader = () => Promise<readonly OfferedTool[] | null>`; pure `isKnownTool(name, statics: ReadonlySet<string>, offered: readonly OfferedTool[] | null): boolean`; class `KnownTools` (one per chat session) with `constructor({ statics, read, log })` and `check(name): Promise<'known' | 'unknown'>`; it holds the cache and `warned: Set<string>`, the once-per-session record of names already warned about.
- Adapter `src/adapters/sdk/offered-tools.ts`: class `SessionToolMetadata` (`attach(session)`, `read(): Promise<OfferedTool[] | null>`), mapping `mcpServerName` to `mcpServer` and logging per Log points.
- Adapter `permissions.ts`: `chatStaticToolNames(pluginTools)` (rules 1 to 3) and `createPreToolUseHook(broker, log, known?)`, async when `known` is given.

### Q6. The block's words for an unknown tool — Accepted (accepted by Christoph on 2026-12-08 (gate P); user-visible)

`noteHookDecision(toolName, 'deny', toolCallId)` today shows "failed inside the plugin" with "The plugin failed while checking this call, so it was denied.", which is wrong for a tool the plugin refused on purpose. **Pick:** `noteHookDecision` takes an optional fourth argument, the reason, `'error'` (default, today's words) or `'unknown-tool'`. For `'unknown-tool'` the block ends as **failed** (pick 6), short reason "not available in this plugin", detail `TOOL_NOT_AVAILABLE_FEEDBACK`, new reason code `unknown-tool` (`src/core/chat/transcript/ending.ts`). The broker's info line stays `Decision: hook <name> → denied by hook`. *Alternative:* `denied-policy` "not allowed: unknown request" (as the policy's own unknown denials); not picked because pick 6 says failed.

## Log points

All with source `tool-permissions` (ADR 0015). Tool names only; never arguments, never the metadata's descriptions.

| Level | Text | Details | Where | When |
| --- | --- | --- | --- | --- |
| warn | `Denied a tool the plugin does not know: <name>` | — | core `KnownTools.check` (`known-tools.ts`) | the first denial of that name in the session |
| debug | `Denied a tool the plugin does not know again: <name>` | — | core `KnownTools.check` | later denials of that name in the session |
| info | `Decision: hook <name> → denied by hook` (existing line) | — | core `PermissionBroker.noteHookDecision` | every denial |
| debug | `Hook: <name> → deny` (existing line format) | — | adapter hook (`permissions.ts`) | every denial |
| warn | `The offered tools could not be read` | the error (redacted by the logger) | adapter `SessionToolMetadata.read` (`offered-tools.ts`) | a throwing read or a `null` list; the first in the session at warn, later ones at debug |
| debug | `Offered tools read: <n> tools, <m> MCP tools` | — | adapter `SessionToolMetadata.read` | every successful read |

Each gets a recording-Log test (source, level, text, no arguments).

## Libraries considered

None (pick 12). The SDK's own `rpc.tools.getCurrentMetadata()` (experimental; re-checked by the probe after every CLI or SDK update) and its pre-tool hook. Nothing new is added.

## Risks / Trade-offs

- **A CLI tool the hook sees but the plugin never offered by name** (e.g. an internal tool such as `report_intent`, which an older test names) would now be denied. The probe saw no such call on 1.0.122; the kept integration cases assert that a normal chat turn, a sub-agent start, an MCP call and a GitHub read log no "does not know" warning, so a CLI update that adds one is caught there.
- **`getCurrentMetadata()` is experimental.** A renamed field turns every MCP tool unknown (fail closed: MCP calls denied, the warning names them). The probe and the kept cases are added to AGENTS.md's re-check list.
- **One extra RPC per miss.** Only names not known statically cost a read; a repeated unknown name costs one read per call. Acceptable: such calls are rare and end the tool call anyway.
- **The model still sees a blocked tool** (known gap found): it may try it once and be told it's not available.

## Migration Plan

None: no stored data or setting changes. Rollback is reverting the change.

## Open Questions

None: Q1 to Q6 were accepted by Christoph on 2026-12-08 (gate P).
