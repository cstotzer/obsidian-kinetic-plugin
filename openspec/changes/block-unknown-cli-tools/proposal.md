# Proposal

## Why

ADR 0021 chose an allowlist for the chat's tools so that "a built-in that a newer CLI adds stays hidden until a change adds it to the list". Copilot CLI 1.0.122 broke that promise: its own `lexical_code_search` (GitHub code search) passed the allowlist's `mcp:*` entry and ran without a permission request. The fast track `cli-1-0-122` (PR 9, `bfc3bed`) excluded it by name (`CHAT_EXCLUDED_TOOLS`), but the next such tool will slip through the same way until someone notices it and excludes it too. The offered-tools integration test only catches it when someone runs it after a CLI update.

The maintainer decided on 2026-12-07/08 to block unknown tools outright ("we should definitely block unknown cli tools"), replacing an earlier warn-only idea. The chat's pre-tool hook sees every tool call, also those of sub-agents, so it is the one place that can refuse a tool the plugin has not reviewed. The probe run in this proposal (design.md, Evidence) shows that it does: on CLI 1.0.122 the hook is called for `lexical_code_search` at the root and inside a sub-agent, the session's tool list is readable while the hook runs, and the hook's deny reason reaches the model.

## What Changes

- The chat sessions' pre-tool hook **denies every tool the plugin does not know**, before it runs. Known tools are: the built-ins the chat filter offers by name (`web_fetch`, `task`, `read_agent`, `list_agents`, `write_agent`, `sql`), the hook's own `sql` and `update_todo`, the session's plugin tools (`vault_*`), and MCP tools, meaning tools that the session's tool list (`rpc.tools.getCurrentMetadata()`) shows with an MCP server name.
- An unknown tool is denied without a card and without a notice. The agent is told that the tool is not available in this plugin (`TOOL_NOT_AVAILABLE_FEEDBACK`), and the call's block in the transcript ends as failed.
- **Fail closed:** when the session's tool list can't be read, the tools known only through it (MCP tools) are denied. Built-ins on the list and plugin tools keep working.
- The tool list is read lazily, on the first name not known statically, cached per session, and read again once when a name is missing from it (an MCP server can connect late).
- Known tools behave exactly as today: `task` asks, `sql` and `update_todo` are allowed, MCP tools and web fetch ask through the permission path, plugin tools follow their rules. `CHAT_EXCLUDED_TOOLS` keeps `lexical_code_search`, because excluding it brings back the GitHub server's `search_code`, which asks.
- The decision lives in core (`src/core/permissions/`); the SDK adapter reads the tool list and maps the hook's answer.
- Log output (diagnostics-logging), source `tool-permissions`: a new warning "Denied a tool the plugin does not know: <name>" once per tool name per session (later denials of that name at debug); a new warning "The offered tools could not be read" with the error as a detail; a debug line for each tool-list read (counts only). The broker's existing info decision line covers each denial. Tool names only, never arguments.
- New ADR 0041 "Chat denies tools the plugin does not know" (Accepted at gate P, 2026-12-08), which supersedes ADR 0021 in part (the hook's "no opinion for the rest").
- No settings are added or changed (plugin-settings untouched).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `tool-permissions`: one ADDED requirement, "Tools the plugin does not know are denied". No existing scenario changes.

## Out of scope

- Removing a blocked tool from what the model is offered (excluding unknown tools up front). It stays a known limit (see Known gaps).
- Persistent approvals (`persistent-approvals`, S3), per-vault policy settings (S4) and the ask-user card (S2).
- Tools for editor actions and inline edit: those sessions have no tools and no hook, and stay unchanged.
- An `onPreMcpToolCall` hook (design.md, Decision 9).
- Any change to the policy table for known kinds, to the approval card, or to session approvals.
- Changing `CHAT_AVAILABLE_TOOLS`.

## Known gaps

- **Fixes:** tool-permissions, "A tool a newer CLI adds can still pass the chat allowlist through `mcp:*` and run without a card, until it is excluded by name." New status: fixed (the hook denies it; an exclusion is still needed when such a tool hides another, see below).
- **Finds (new row):** tool-permissions, "A tool the hook blocks is still offered to the model, which may try it and be refused. A blocked tool that hides another tool (as `lexical_code_search` hides the GitHub server's `search_code`) still needs an entry in `CHAT_EXCLUDED_TOOLS`." Status: open, accepted limit of this change.

## Impact

- `src/core/permissions/`: a new module `known-tools.ts` (the decision, the per-session cache and the unknown-tool warning); `broker.ts` (`noteHookDecision` takes the reason of a hook deny); `types.ts` (the offered-tool view).
- `src/core/chat/transcript/ending.ts`: a reason code and words for a tool the plugin does not know.
- `src/adapters/sdk/`: a new module `offered-tools.ts` (reads `rpc.tools.getCurrentMetadata()` for the session once it exists, logs a failed read); `permissions.ts` (the hook checks unknown tools, `CHAT_EXCLUDED_TOOLS` comment); `copilot-runtime.ts` (wires the reader and the known-tool check into `sessionConfig()`, `createSession()` and `resumeSession()`).
- Tests: unit tests in `tests/`; the probe `tests-integration/unknown-tools-probe.test.cjs` (added in this proposal) and new cases in `tests-integration/tool-permissions.test.cjs`.
- Docs: ADR 0041 (new), ADR 0021 status line, `docs/architecture.md`, `AGENTS.md` (Tool permissions and the CLI-update re-checks).
- No new dependency, no settings migration, no SDK or CLI version change.
