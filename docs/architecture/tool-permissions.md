# Tool permissions

Which tools a session gets, and who decides on a call. What it does: [spec](../../openspec/specs/tool-permissions/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Session policy

Decisions: session policy ([ADR 0009](../adr/0009-deny-tools-and-own-working-directory.md), tool permissions by [ADR 0021](../adr/0021-tool-permission-policy-filter-and-approval-card.md), unknown tools by [ADR 0041](../adr/0041-chat-denies-tools-the-plugin-does-not-know.md)):

- **Tool filter per session kind:**
  - `SessionOptions.kind` is `chat` or `action`.
  - Chat sessions get the allowlist `CHAT_AVAILABLE_TOOLS` (`builtin:web_fetch`, `builtin:task`, `builtin:read_agent`, `builtin:list_agents`, `builtin:write_agent`, `builtin:sql`, `builtin:skill`, `mcp:*`, `custom:*`):
    - minus `CHAT_EXCLUDED_TOOLS` (`tools.excludedTools`: `builtin:lexical_code_search`, which CLI 1.0.122 lets through `mcp:*`; with it excluded the GitHub server offers `search_code` again, which asks)
    - the pre-tool hook, `hooks.handlers.onPreToolUse`:
      - `ask` for `task`
      - `allow` for `sql`
      - `allow` or `deny` for `skill` by the session's skills (`SkillCalls`, ADR 0047; no card and no permission request)
      - `deny` for a tool the plugin does not know and, while a note agent with a tool list is selected, for a tool outside that list
      - no opinion on the other known tools.
  - Known tools are decided in core (`KnownTools`, one per chat session, [ADR 0041](../adr/0041-chat-denies-tools-the-plugin-does-not-know.md)): the filter's `builtin:` names, the session's plugin tools, and tools the session's tool list shows with an MCP server.
  - The list (`rpc.tools.getCurrentMetadata()`) is read only for other names, cached, and read once more on a miss.
  - When the list can't be read, MCP tools are denied as unknown; the other known tools keep working.
  - A denied call, also of a sub-agent, shows no card, tells the agent the tool is not available, and ends as failed.
  - Action and inline-edit sessions get `availableTools: []` and no hook.
  - The filter is logged at debug when a session is created.
  - A chat session also gets the link reminder hook next to the pre-tool hook:
    - `SessionOptions.linkReminder` (one fixed line, `CHAT_NOTE_LINKS_REMINDER`, passed by `ChatSessionManager` on every chat create and resume, never by an editor action) becomes `hooks.handlers.onUserPromptSubmitted` (`src/adapters/sdk/prompt-hook.ts`, note-link-guidance, [ADR 0034](../adr/0034-the-agent-sees-notes-only-as-full-folder-links.md))
    - `createPromptContextHook({ reminder, perTurn })` returns `{ additionalContext }` (the reminder, then the per-turn block of `SessionOptions.promptContext`, once; turn-review) for a root prompt only, and does not call `perTurn` for a sub-agent's, never `modifiedPrompt` or `decision`, so the user's text is stored, shown and sent as typed.
- **Permission requests:**
  - every session has its own `PermissionBroker` (core).
  - `permissions.onRequest` maps the SDK request to a `PermissionAsk`, lets the broker decide by the policy table (`core/permissions/policy.ts`), and maps the result back; any exception denies (fail closed).
  - URL fetches, MCP tools and sub-agent starts ask through an approval card in the transcript; plugin read and write tools are allowed by rule in a chat session (next item); shell, file and unknown requests are denied by rule.
  - Action sessions deny every request.
  - The CLI's permission mode stays `manual`; nothing calls `approveAll`.
- **Plugin writes run without a card** ([ADR 0037](../adr/0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md), superseding parts of [ADR 0021](../adr/0021-tool-permission-policy-filter-and-approval-card.md) and [ADR 0022](../adr/0022-plugin-tools-and-writes-against-an-approved-plan.md)):
  - a plugin tool with a rule, read or write, is allowed by rule in a chat session (`policy.ts`; an action session still denies everything).
  - Write tools keep the permission request, so the broker's info line "allowed by rule" is the audit line for every write.
  - The write tools' handlers check "Agents can change notes", the folder scopes ([ADR 0045](../adr/0045-writes-have-their-own-folder-scope-inside-the-read-scope.md), [ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)) and the arguments on every call, and write on the note's current text; a call that cannot be done ends as a refusal that starts "Not a user decision: the plugin refused this call because" (`REFUSAL_PREFIX`).
  - The broker keeps no plan: there is no `prepare`, no `PermissionAsk.preview` and no diff on the card.
  - The broker's debug "Arguments" line logs `[plugin tool: not logged]` for any tool with a plugin rule, and a sub-agent start's prompt and description as lengths (`core/diagnostics/subagent-log.ts`, shared with `chat-session`).
- **Session approvals in core:**
  - "Allow for this session" adds a scope (URL host, MCP server + raw tool name, sub-agent starts) to the broker's `SessionApprovals`.
  - Covered calls still reach the handler and are answered `approve-once`; the broker emits `covered` for each, which the chat shows as one line ("Allowed by session approval (example.com): web_fetch", item state `allowed-by-session`).
  - The plugin never sends `approve-for-session`, `approve-for-location` or `approve-permanently`.
  - Approvals end with the session and are never saved.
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
  - `agent-tools.ts` (`AgentToolLimit`: the tools of a selected note agent with a tool list, checked on every call, [ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md); `skill` is the one tool it does not limit)
  - `skill-calls.ts` (`SkillCalls`, one per chat session: whether the model may load the named skill, read from the session's skill list at each call; denies `no-skills`, `not-listed`, `not-for-model`; `skillNameOf()`; ADR 0047)
  - `known-tools.ts` (`OfferedTool`, `isKnownTool()`, `KnownTools`: which tools the pre-tool hook lets through, with the once-per-session warning for an unknown one; ADR 0041).
- `ToolRule` has `name` and `access` only.

### `src/adapters/sdk/permissions.ts`

- SDK request → `PermissionAsk` (`toAsk`)
- broker result → SDK decision (`toDecision`, attributed as a human answer only for the user's own answers)
- the filter lists (`CHAT_AVAILABLE_TOOLS`, `ACTION_AVAILABLE_TOOLS`, `CHAT_EXCLUDED_TOOLS`, `availableToolsFor`, `excludedToolsFor`)
- the managed `ask` rules of chat sessions (`CHAT_MANAGED_ASK_RULES`, `managedPolicyFor`: `Mcp(*)`, so every MCP call, also of the CLI's built-in GitHub server, raises a request)
- the pre-tool hook (`createPreToolUseHook`, which asks the selected agent's `AgentToolLimit` first and then `KnownTools` about every name but `task`, `sql` and `skill`, and `SkillCalls` about `skill`)
- `chatStaticToolNames()`
- the fail-closed `onRequest` (`createPermissionHandler`).

### `src/adapters/sdk/offered-tools.ts`

- `SessionToolMetadata` (ADR 0041): the session's tool list for `KnownTools`.
- The hook is built with the session config, so `copilot-runtime.ts` creates the holder first and calls `attach()` once the SDK returns the session; before that, and when the experimental `rpc.tools.getCurrentMetadata()` throws or returns `null`, `read()` gives `null`.

### `src/adapters/node/cli-approvals.ts`

- `warnOnCliApprovals()`: counts the approvals the standalone CLI saved for the plugin's working directory (`<COPILOT_HOME or ~/.copilot>/permissions-config.json`) and logs a warn; never fails the launch.
