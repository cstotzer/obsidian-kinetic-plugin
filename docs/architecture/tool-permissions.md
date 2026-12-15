# Tool permissions

Which tools a session gets, and who decides on a call. What it does: [spec](../../openspec/specs/tool-permissions/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Session policy

Decisions: filter, policy and card by [ADR 0021](../adr/0021-tool-permission-policy-filter-and-approval-card.md), unknown tools by [ADR 0041](../adr/0041-chat-denies-tools-the-plugin-does-not-know.md), plugin writes by [ADR 0037](../adr/0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md), a selected agent's tools by [ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md), skills by [ADR 0047](../adr/0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md):

- **Tool filter per session kind:**
  - `SessionOptions.kind` is `chat` or `action`.
  - Chat sessions get the allowlist `CHAT_AVAILABLE_TOOLS` (`builtin:web_fetch`, `builtin:task`, `builtin:read_agent`, `builtin:list_agents`, `builtin:write_agent`, `builtin:sql`, `builtin:skill`, `mcp:*`, `custom:*`):
    - minus `CHAT_EXCLUDED_TOOLS` (`tools.excludedTools`: `builtin:lexical_code_search`, which CLI 1.0.122 lets through `mcp:*`; with it excluded the GitHub server offers `search_code` again, which asks)
    - the pre-tool hook, `hooks.handlers.onPreToolUse` (`createPreToolUseHook`): `AgentToolLimit` first while a note agent with a tool list is selected, then `ask` for `task`, `SkillCalls` for `skill`, `allow` for `sql`, and `KnownTools` for every other name.
  - `KnownTools`, one per chat session, starts from `chatStaticToolNames()` and reads the session's tool list (`rpc.tools.getCurrentMetadata()`) only for other names.
  - Action and inline-edit sessions get `availableTools: []` and no hook.
  - The filter is logged at debug when a session is created.
  - A chat session also gets the prompt hook, described in [note-links.md](note-links.md#srcadapterssdkprompt-hookts).
- **Permission requests:**
  - every session has its own `PermissionBroker` (core).
  - `permissions.onRequest` maps the SDK request to a `PermissionAsk`, lets the broker decide by the policy table (`core/permissions/policy.ts`), and maps the result back; what asks, is allowed or is denied is in ADR 0021.
- **Plugin writes run without a card** ([ADR 0037](../adr/0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md)):
  - `policy.ts` allows a plugin tool with a rule, read or write; the write tools' handlers check the switch, the folder scopes ([ADR 0045](../adr/0045-writes-have-their-own-folder-scope-inside-the-read-scope.md), [ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)) and the arguments on every call.
  - A refusal by the plugin starts with `REFUSAL_PREFIX`.
  - The broker's debug "Arguments" line logs `[plugin tool: not logged]` for any tool with a plugin rule, and a sub-agent start's prompt and description as lengths (`core/diagnostics/subagent-log.ts`, shared with `chat-session`).
- **Session approvals in core:** `SessionApprovals`, one per broker ([ADR 0021](../adr/0021-tool-permission-policy-filter-and-approval-card.md)); the broker emits `covered` for each covered call, which the chat shows as one line ("Allowed by session approval (example.com): web_fetch", item state `allowed-by-session`).
- **Approvals saved by the standalone CLI:** at each CLI start `adapters/node/cli-approvals.ts` (`warnOnCliApprovals`, called from `NodeCliLauncher.prepare()`) logs a warn when `permissions-config.json` holds location approvals for the plugin's working directory, which would apply without a card.

## Source files

### `src/core/permissions/`

- tool-permissions ([ADR 0021](../adr/0021-tool-permission-policy-filter-and-approval-card.md)):
  - `types.ts` (`PermissionAsk`, `PermissionAnswer`, `PolicyOutcome`, `SessionScope`, `ToolRule`)
  - `policy.ts` (pure `decide()`)
  - `approvals.ts` (`SessionApprovals`)
  - `rules.ts` (`ToolRuleRegistry`; `plugin.toolRules` in `main.ts`, holding the vault tools' rules)
  - `broker.ts`:
    - `PermissionBroker`, one per session: decides, holds open requests and session approvals, `answer`, `denyOpen`
    - emits `opened`/`resolved`/`covered`, and `ended` for every denial without a card with its ending and reason code (policy rule, plugin failure, the hook's own deny)
    - logs every decision from `tool-permissions`
  - `feedback.ts` (texts sent to the agent; `REFUSAL_PREFIX`)
  - `card.ts` (`PermissionCardData`, `toCardData()`)
  - `agent-tools.ts` (`AgentToolLimit`: the tools of a selected note agent with a tool list, checked on every call, [ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md))
  - `skill-calls.ts` (`SkillCalls`, one per chat session: whether the model may load the named skill, read from the session's skill list at each call; denies `no-skills`, `not-listed`, `not-for-model`; `skillNameOf()`; ADR 0047)
  - `known-tools.ts` (`OfferedTool`, `isKnownTool()`, `KnownTools`: which tools the pre-tool hook lets through, with the once-per-session warning for an unknown one; ADR 0041).
- `ToolRule` has `name` and `access` only.

### `src/adapters/sdk/permissions.ts`

- SDK request → `PermissionAsk` (`toAsk`)
- broker result → SDK decision (`toDecision`, attributed as a human answer only for the user's own answers)
- the filter lists (`CHAT_AVAILABLE_TOOLS`, `ACTION_AVAILABLE_TOOLS`, `CHAT_EXCLUDED_TOOLS`, `availableToolsFor`, `excludedToolsFor`)
- the managed `ask` rules of chat sessions (`CHAT_MANAGED_ASK_RULES`, `managedPolicyFor`: `Mcp(*)`, ADR 0021)
- the pre-tool hook (`createPreToolUseHook`, which asks the selected agent's `AgentToolLimit` first and then `KnownTools` about every name but `task`, `sql` and `skill`, and `SkillCalls` about `skill`)
- `chatStaticToolNames()`
- the fail-closed `onRequest` (`createPermissionHandler`).

### `src/adapters/sdk/offered-tools.ts`

- `SessionToolMetadata` (ADR 0041): the session's tool list for `KnownTools`.
- The hook is built with the session config, so `copilot-runtime.ts` creates the holder first and calls `attach()` once the SDK returns the session; before that, and when the experimental `rpc.tools.getCurrentMetadata()` throws or returns `null`, `read()` gives `null`.

### `src/adapters/node/cli-approvals.ts`

- `warnOnCliApprovals()`: counts the approvals the standalone CLI saved for the plugin's working directory (`<COPILOT_HOME or ~/.copilot>/permissions-config.json`) and logs a warn; never fails the launch.
