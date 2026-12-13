# 0021. Tool requests go through a policy in core, a tool filter per session kind and an approval card

- Status: Accepted; superseded in part by [0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md) and [0041](0041-chat-denies-tools-the-plugin-does-not-know.md) (the hook denies tools the plugin does not know). Amended by [0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md). Amendment by `skill-tool`: Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`); see "Amendment (skill-tool)" below.
- Date: 2026-12-01
- Capabilities: tool-permissions, chat-session, editor-actions; later vault-tools, semantic-context, mcp-servers, custom-agents
- Supersedes: the deny-by-default part of [ADR 0009](0009-deny-tools-and-own-working-directory.md). Its working-directory part stays.

## Context

ADR 0009 denies every permission request from every plugin session until an approval dialog exists. It kept all built-in tools visible to the model and relied on the permission step alone. Since then:

- The chat shows each tool call as a block (ADR 0019), with a reserved `permission` item for an approval card.
- Probes against CLI 1.0.117 (tool-permissions design.md) found that two built-ins run without any permission request: `task` starts sub-agents, possibly nested, and `sql` writes the session's todo database. The permission step alone can't stop them.
- The SDK can limit a session's tools with source-qualified patterns (`builtin:`, `mcp:`, `custom:`), and the limit holds for sub-agents too.
- A pre-tool hook can turn any tool call into a permission request.
- The CLI can remember session approvals itself (per URL domain, MCP tool or server, custom tool). But calls it then covers never reach the plugin, and an MCP scope with the wrong name form is accepted and silently never matches.
- The CLI sends no event while a request waits, and waits without a timeout.

`vault-tools`, `semantic-context` and `mcp-servers` will all add tools that need a decision. They need one rule for where that decision is made.

## Decision

- **One policy in core.** `src/core/permissions/` decides every request from a core `PermissionAsk`: allow (by rule or by a session approval), deny (with feedback for the agent), or ask the user (with or without a session option). It imports no SDK or Obsidian types (ADR 0011). The SDK adapter maps requests in and decisions out. Decisions the user made are marked as the user's (`human_response`). Rule decisions and the plugin's own denials are not.
- **Defaults per kind:**
  - URL fetches, MCP tools and sub-agent starts ask, and offer a session approval (per domain, per MCP tool, for sub-agent starts). The server's read-only label is shown, not trusted.
  - MCP calls of the CLI's built-in servers (its GitHub server), which the CLI would auto-approve in `manual` mode when read-only, are made to ask through a session managed-policy rule: chat sessions get `policy.managedSettings.permissions.ask: ['Mcp(*)']` (`CHAT_MANAGED_ASK_RULES`, github-mcp-asks).
  - Plugin tools register a rule: read tools are allowed, write tools always ask and never offer a session option.
  - Everything else is denied: shell, file and memory built-ins, extensions, workflows, plugin tools without a rule, and kinds the plugin does not know.
- **Session approvals live in core, never in the CLI.** "Allow for this session" is recorded per session in the plugin. Every later request still reaches the plugin's handler. When an approval covers it, the plugin answers "approve once", marked as allowed by a session approval, and logs it. The plugin never sends `approve-for-session`, `approve-for-location` or `approve-permanently`, and never saves approvals. They end with the session.
- **A tool filter per session kind.** Chat sessions get an allowlist (`tools.availableTools`): web fetch, the sub-agent tools, the session's todo database, `mcp:*` and `custom:*`. Action and inline-edit sessions get no tools. A built-in that a newer CLI adds stays hidden until a change adds it to the list. The permission handler stays as a second layer behind the filter.
- **The CLI's permission mode stays `manual`.** The plugin never switches it to allow-all, and the CLI's `/allow-all` is not reachable from the plugin.
- **A hook for tools that would not ask.** Chat sessions set the pre-tool hook (`hooks.handlers.onPreToolUse` in SDK 2.0.4). It returns `ask` for `task`, `allow` for the todo database (`sql`, `update_todo`), and no opinion for the rest.
- **Fail closed.** If the policy, the handler or the hook throws, the request is denied. An approval card that fails to render denies its request.
- **The approval card lives in the transcript.** A request that needs the user becomes a `permission` item, keyed by request id and placed after its tool call's block (ADR 0019, ADR 0020). It reaches the UI as a turn event, and the answer goes back through the session. The turn pauses its inactivity limit while a card is open. Cancelling the turn, closing the view or leaving the conversation denies open cards.

## Alternatives considered

- **Keep deny-all, and add only a filter.** Safe, but the agent stays unable to use the MCP servers the user configured (ADR 0010), and FR-10 is not met.
- **An exclude list instead of an allowlist.** It shows every tool a CLI update adds before anyone has reviewed it. P0 found tools such as `skill` and `run_dynamic_workflow` that ADR 0009 never considered.
- **Hide `task` instead of hooking it.** It removes sub-agents from the chat, which FR-4 shows. The hook keeps them behind the user's approval.
- **The CLI's own approval prompts** (no handler, answer through the pending-permission RPC). Moves the decision out of core and makes it untestable without the CLI.
- **Session approvals held by the CLI** (`approve-for-session`). Fewer round trips, but covered calls skip the plugin: they'd go unlogged, two places would decide, MCP scopes need the raw tool name or fail silently, and sub-agent starts (hook requests) have no CLI scope at all.
- **Approvals that last** ("always allow", per vault). Useful, but they need a settings section to review and revoke them. They're left to a later change. Until then, the log records each decision.
- **Trust the MCP server's read-only label.** A server describes itself. One configured outside the plugin may label a tool wrongly.

## Consequences

- `vault-tools` adds tools by registering a rule. It doesn't touch the policy. The change that brings its first writes adds the diff to the card's reserved detail section, built from the before/after text the rule supplies.
- `semantic-context` registers its read-only tools as read rules, defined with `skipPermission`.
- Every CLI update re-checks the allowlist and the hook (AGENTS.md), and the integration test fails if the offered tools change.
- An approval the user saved in the standalone CLI for the plugin's working directory still applies, because the CLI reads it itself. The plugin warns about it in the log; a working directory per session would close it.
- Every call that a session approval covers costs one round trip to the plugin, and gets its own log line.
- Editor actions and inline edit can't use tools until a change gives them a policy of their own.

## Amendment (skill-tool, Accepted by Christoph on 2026-12-13, gate P of `skill-tool`: "Accept all, incl. amendments" (19:19:22Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5CQaUkDunyFG5JLPaX8MxjL`))

The chat filter also offers the Copilot CLI's `skill` built-in (`builtin:skill`), so the model can load a skill the session lists (ADR 0047). The pre-tool hook allows the call without a card when the session lists that skill for the model, and denies it otherwise, decided in core (`src/core/permissions/skill-calls.ts`). Every tool the skill then uses goes through the policy and the card as before; a skill's `allowed-tools` approves nothing. The signed-in probe (CLI 1.0.124, 2026-12-13): the argument that names the skill is `skill`; the CLI calls the pre-tool hook and raises **no permission request**, so there is no `skill-load` rule and the hook's allow is the whole decision. The CLI itself also refuses a `disable-model-invocation` skill, an unknown name and a built-in skill, and offers no `skill` tool to a session without a skill; the plugin does not rely on any of that to keep a skill from the model.
