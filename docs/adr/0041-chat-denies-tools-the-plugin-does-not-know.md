# 0041. Chat denies tools the plugin does not know

- Status: Accepted. Amended by [0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md). Amendment by `skill-tool`: Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`); see "Amendment (skill-tool)" below.
- Date: 2026-12-08
- Capabilities: tool-permissions; later mcp-servers, custom-agents, vault-tools
- Supersedes: in part [ADR 0021](0021-tool-permission-policy-filter-and-approval-card.md), the pre-tool hook's "no opinion for the rest". The filter, the policy, the card and session approvals stay as 0021 decided.

## Context

ADR 0021 gave chat sessions an allowlist (`tools.availableTools`) so that "a built-in that a newer CLI adds stays hidden until a change adds it to the list". The list holds `mcp:*` so that MCP tools are offered. Copilot CLI 1.0.122 added its own `lexical_code_search` (GitHub code search), which passed `mcp:*` and ran without a permission request, because the CLI treats it as neither a shell, file nor MCP call. The fast track `cli-1-0-122` excluded it by name (`CHAT_EXCLUDED_TOOLS`). The next such tool would slip through the same way until someone notices it.

The pre-tool hook (`hooks.handlers.onPreToolUse`) is called for every tool call of a chat session, also inside sub-agents, and can deny it. A probe against CLI 1.0.122 (block-unknown-cli-tools, design.md) confirmed this for `lexical_code_search` at the root and in a sub-agent, showed that the session's tool list (`rpc.tools.getCurrentMetadata()`) can be read while the hook runs, and that only MCP tools carry an MCP server name there (`lexical_code_search` has none).

## Decision

- **The hook denies every tool the plugin does not know.** Known are: the built-ins the chat filter offers by name, the hook's own todo tools (`sql`, `update_todo`), the session's plugin tools, and tools the session's tool list shows with an MCP server name. Anything else is denied before it runs, without a card or notice; the agent is told the tool is not available in this plugin, and the call's block ends as failed. A warning names the tool once per session.
- **Known tools are unchanged.** The hook still asks for `task`, allows the todo tools and gives no opinion on the other known tools, which the permission path decides as in ADR 0021.
- **The decision lives in core** (`src/core/permissions/known-tools.ts`). The SDK adapter reads the session's tool list and maps the hook's answer.
- **Fail closed.** If the tool list can't be read, MCP tools are denied; the other known tools keep working. If the hook throws, `task` and any name not known without the list are denied.
- **The list is read lazily**, cached per session, and read again once when a name is missing from it.
- **The allowlist and the exclusion list stay.** The filter still hides what it can. An exclusion is still needed when a new built-in hides another tool, as `lexical_code_search` hides the GitHub server's `search_code`.

## Alternatives considered

- **Warn only** (log new tools, let them run). Notices a new tool, but it runs unreviewed until a change excludes it. Rejected by the maintainer on 2026-12-08.
- **Exclude unknown tools up front** (read the tool list after create and resend an exclusion list). Hides them from the model too, but the list is only known after tools are initialized, the SDK takes the filter only at create and resume, and a tool could still run before the exclusion lands. Left as a known gap.
- **`onPreMcpToolCall`.** Sees only MCP calls, which the permission path already covers (`Mcp(*)`), and never a CLI built-in.
- **Drop `mcp:*` and list MCP tools by name.** The plugin can't know the user's configured servers' tools before the session starts, and the CLI's built-in GitHub server would need a name list per CLI version.

## Consequences

- A CLI update that adds a tool shows up as one `tool-permissions` warning instead of a tool that runs. Reviewing it means adding it to the allowlist (and, if it should ask, to the policy) in a change.
- Every CLI or SDK update re-runs the probe and the integration cases (AGENTS.md): a renamed metadata field or a hook the CLI stops calling for some tools changes what chat can run.
- The model may still try a blocked tool once and be refused.
- A new plugin tool or MCP route needs no change here: plugin tools come from the session's definitions, MCP tools from the tool list.

## Amendment (skill-tool, Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`))

`skill` is known as a built-in the chat filter offers by name (`CHAT_BUILTIN_TOOL_NAMES`), so this ADR's hook never denies it as unknown. Whether a load runs is decided by the session's skills (ADR 0047 amendment), not by this check.
