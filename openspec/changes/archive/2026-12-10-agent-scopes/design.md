# Design: agent-scopes

## Context

See proposal.md for the why. Today (main at `af92209`, 0.5.0):

- Agent notes are parsed in `src/core/custom-agents/agent-note.ts` (`KNOWN_FIELDS` = `name`, `description`, `tools`, `model`, `infer`; every other field warns `field-ignored`), judged in `validity.ts` (`InvalidReason`, `evaluateAgentNote`, `resolveAgents`), cached and logged by `registry.ts`, and selected per conversation through `selection.ts` (ADR 0044). The selected agent reaches a session as `SessionOptions.selectedAgent`; `ChatSessionManager.resolveAgent` resolves it against the snapshot each time a session opens.
- The read scope is `effectiveFolders` / `checkPath`, the write scope `effectiveWritableFolders` / `checkWritable` (`src/core/vault-tools/scope.ts`); `scopeOf`, `writableOf`, `checkScoped`, `checkWritableScoped` (`context.ts`) read the settings on every call (ADR 0012). Every read, list, search and write handler goes through them.
- **The vault tools are one shared set**: `VaultTools.tools()` returns `this.all`, built once on one `VaultToolContext`. `chat-view.ts:117` passes `host.vaultTools()?.tools()` as the manager's `tools` option, called per session; `limitAgentTools` hands the same `PluginTool` objects to the sub-agents.
- The pre-tool hook (`src/adapters/sdk/permissions.ts`, `createPreToolUseHook`) asks for `task`, allows `sql` and `update_todo` outright (`HOOK_ALLOWED`), and denies a tool `KnownTools` does not know (ADR 0041). Allowing `sql` there is why a selected agent runs `sql` beyond its own list (agent-picker probe).
- The "Agents" section (`src/ui/settings/agents-section.ts`) draws each note from the registry snapshot with texts from `src/core/custom-agents/settings.ts`.

No other Kinetic change is in flight (`gh pr list`: none open; `search-cutoff` is Latent), so no file overlap.

## Goals / Non-Goals

**Goals:** per-agent folders that only narrow, checked in the same core functions as today's scopes; one place each for the field rules (custom-agents), the folder rules (vault-tools) and the tool-list rule (permissions); the SDK adapter only maps.

**Non-Goals:** telling sub-agents apart on a tool call; changing the open-note chip or the `[[` link picker; restarting sessions on note edits; any new setting or migration.

## Accepted picks (from the runs file, 2026-12-10)

Picks 1–6 and 8–14 are as recommended by the BRIEF, not objected to; pick 7 is Christoph's. The field names and the sub-agent rule were accepted on 2026-12-09 with the wiki requirements (mapping decisions 4 and 11, all picks as recommended).

| # | Pick | Status |
| --- | --- | --- |
| 1 | Field values: a YAML list of folders, or one string as one folder (no comma split); same rules as an "Allowed folders" entry; absent, null or empty list = no narrowing. Names `kinetic-read` / `kinetic-write` | Accepted (names 2026-12-09, decision 4; values recommended by the BRIEF, not objected to) |
| 2 | Never wider: `kinetic-read` only inside the global read scope (Kinetic folder only where "Allowed folders" opens it, ADR 0042); `kinetic-write` only inside the global write scope (ADR 0045) and the agent's read folders; a wider entry ignored with its reason, checked live per call | Accepted (recommended, not objected to) |
| 3 | Every entry of a present field ignored → valid agent that can read (or change) nothing, warning in the section (fail closed) | Accepted (recommended, not objected to) |
| 4 | A field with a wrong value type → agent invalid with the reason, never passed to Copilot | Accepted (recommended, not objected to) |
| 5 | The session takes the agent's entries at create or resume; global lists stay live; an edit reaches the next session | Accepted (recommended, not objected to) |
| 6 | Sub-agents (Notes Explorer, delegated note agents) run with the selected agent's folders; a note agent delegated from "Chat" runs with the global folders | Accepted (2026-12-09, decision 11) |
| 7 | Context the user attaches (the open-note chip) stays on the global read scope; a note linked with `[[` is no attachment (ADR 0034, 0038) and follows the selected agent's read folders | Accepted, Christoph: "a" (2026-12-10 17:46:05Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5PdBGqUVPEZAWtEAtSoEwos`, after asking for a plain description); wording accepted by Christoph on 2026-12-10: "a" (2026-12-10 19:32:31Z, `cmsg_01JFeYtwwdns7gBVg3jASaW51a9DRxnwde1PBPwnx2SHMz`), after VERIFY-1 found the plugin has no `@` picker |
| 8 | Refusal like today's, writes nothing, names the agent and its folders, says they can be changed in the agent note, a write ends with ADR 0045's "ask the user" | Accepted (recommended, not objected to) |
| 9 | The Agents section lists read and write folders and ignored entries; agent button and menu unchanged | Accepted (recommended, not objected to) |
| 10 | The pre-tool hook denies a selected agent's call to a tool outside its mapped list | Accepted (recommended, not objected to) |
| 11 | Logging as in Log points below | Accepted (recommended, not objected to) |
| 12 | ADR 0046, Proposed until gate P; amends ADR 0043 and 0045 | Accepted (recommended, not objected to); ADR 0046 itself accepted by Christoph with the Q4 change (D7) |
| 13 | About 13 tasks; split past 15 (`agent-scopes-tools` for pick 10) | Accepted: 14 tasks after UPDATE-1 (the tool-map aliases, D6), no split |
| 14 | Known gaps as listed in proposal.md | Accepted (recommended, not objected to) |

No pick in the runs file differs from the brief.

## Decisions

### D1. The fields (custom-agents)

`agent-note.ts`: `kinetic-read` and `kinetic-write` join `KNOWN_FIELDS`. A new `folderField(data, field)` returns `null` (absent, null), `[]` (empty list or an empty/blank string), a list of trimmed non-empty strings (a list of strings, or one string as a one-element list), or `{ wrong: field }` for any other value (number, boolean, map, a list with a non-string item). `ReadableAgentNote` gets `folders: { read: string[] | null; write: string[] | null }` and `badFolderField: 'kinetic-read' | 'kinetic-write' | null` (the first wrong one, read before write). An entry `''` inside a list is dropped like a blank "Allowed folders" line. Nothing else is checked here: normalizing and the scope rules run per call (D3).

`validity.ts`: a new `InvalidReason` `{ kind: 'bad-folder-field'; field }`, checked right after the frontmatter (before `tools`), so the field cannot be silently widened by a later reason being fixed first. `ValidAgentNote` and the candidate carry `folders` (the raw entries), **not** `AgentDefinition`: the definition is what Copilot gets, and the Kinetic fields never reach it. `PickableAgent` gets `folders` for note agents.

Texts (`settings.ts` `reasonText`): `` `kinetic-write` is not a list of folders `` (same shape for `kinetic-read`). Fallback reason for a conversation whose agent became invalid this way: the existing `onAgentFallback` path with `'bad-folder-field'` (no new UI).

### D2. Q3 — the flat-line fallback (**Accepted**)

Accepted by Christoph on 2026-12-10: "a" (18:08:07Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5PCnUkR3YjBfzRXAGWTFSzE`), the note is invalid (unreadable frontmatter).

Decision: **a frontmatter that does not parse as YAML and whose flat lines hold a `kinetic-` key is unreadable** (reason `unreadable-frontmatter`). The fallback reads no list today, and reading `kinetic-write: Wiki/test/pages` as one folder would accept some lines and not others (`- Wiki/a` block items). Treating the note as before (fields ignored with a warning) would fail open: the agent would run with the global folders. The flat-line parser itself gets no new parsing; `flatLines` only records that a `kinetic-` key was seen.

Alternatives: read the fields in the fallback as one folder per line (more parsing for a broken note, and still not block lists); ignore them as before (widens).

### D3. The agent scope (vault-tools)

In `scope.ts`, next to the two existing scopes:

```ts
export interface AgentFolderEntries { name: string; read: readonly string[] | null; write: readonly string[] | null }
export type AgentIgnoredReason = IgnoredReason | 'outside the allowed folders' | 'outside the writable folders' | "outside the agent's read folders";
export interface AgentFolders {
  name: string;
  /** null: no narrowing; [] with entries: nothing. */
  read: string[] | null;
  write: string[] | null;
  ignored: { field: 'kinetic-read' | 'kinetic-write'; entry: string; reason: AgentIgnoredReason }[];
}
export function effectiveAgentFolders(agent: AgentFolderEntries, scope: ScopeContext, writable: WritableFolders): AgentFolders;
```

- A read entry goes through `checkLocation` like an allowed entry and is kept only when `checkPath(entry, 'folder', scope)` gives `access: 'full'`, else ignored as "outside the allowed folders" (this covers the Kinetic folder, ADR 0042).
- A write entry is located the same way, then kept only when (a) the global write scope opens it fully (`writable.folders === null` → the read scope's check; else inside a writable folder) — else "outside the writable folders"; and (b) it lies inside an agent read folder when `read` is not null — else "outside the agent's read folders".
- Present field, every entry ignored → `[]` (fail closed). Kept entries normalized, listed once.

`ScopeContext` gets an optional `agent?: AgentFolders`. `checkPath` applies a new last rule **`agent read`** after every existing rule passed: with `agent.read` not null, a note must lie in an agent read folder; a folder is `full` inside one, `pass-through` on the way to one, else refused. `isOnTheWay` and the listing's child filter read the same rule, so listings and search candidates (`search.ts` filters with `checkPath`) narrow with no change in those files beyond passing the scope they already pass. `checkWritable` gets the agent too and applies **`agent write`** after `writable`.

### D4. Q1 — how the tools get the session's scope (**Accepted**)

Accepted by Christoph on 2026-12-10: "A" (18:03:39Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5Xuw5zpYgUJBBmdoWMqpXCH`), tools built per session.

Decision: **tools built per session**. `VaultTools.tools(agent?: AgentFolderEntries)` returns a new frozen set built on `{ ...this.ctx, agent }` when `agent` has any field, else the shared set (so "Chat" and agents without fields keep today's objects). The queue, journal and review set stay shared. `scopeOf(ctx)` computes `effectiveAgentFolders` per call from the live settings when `ctx.agent` is set. `canReadNote` and `opensKineticFolder` keep the global scope (pick 7: the open-note chip, and the instructions' intro line). A `[[` link in the message is no attachment (ADR 0034, 0038): the agent reads it with a vault tool, so the agent scope applies.

The manager's `tools` option becomes `tools?: (agent?: AgentFolderEntries) => readonly PluginTool[]`; `sessionOptions` passes the resolved selected agent's entries (from `PickableAgent.folders`), `limitAgentTools` then hands those same objects to every sub-agent — that is how the Notes Explorer and delegated agents get the selected agent's folders (pick 6) with no session lookup. `chat-view.ts:117` passes the argument through.

Alternatives: one shared set that looks up the session by the invocation's session id (needs a global session → agent map in core and a session id on every `PluginTool` call; a missed lookup would fail open to the global scope).

### D5. Q2 — rules, texts, CSS, log lines (**Accepted**)

Accepted as proposed, gate P 2026-12-10, naming not put to Christoph.

- Rules: new `ScopeRule`s **`agent read`** and **`agent write`**, so the block row reads "refused: agent read" / "refused: agent write" and logs tell them from `allowed` / `writable`.
- Read refusal: `` <link> is outside the folders the agent `wiki-curator` reads: `Wiki/test`. The user can change them in the agent note's `kinetic-read` `` — no ASK_WHERE (as for read refusals today).
- Write refusal: `` <link> is outside the folders the agent `wiki-curator` changes, so nothing was written; you can still read it. Its write folders: `Wiki/test/pages`. The user can change them in the agent note's `kinetic-write`. `` + `ASK_WHERE`. A create from a link uses the existing hint shape with the agent's first write folder and `ASK_WHERE_NAMED`.
- All ignored: `` every folder in the agent `wiki-curator`'s `kinetic-read` is ignored, so it can read no note `` (write: "… `kinetic-write` … so it can change no note, nothing was written. " + `ASK_WHERE`).
- Agents section, per valid agent (texts in `custom-agents/settings.ts`): `read: Wiki/test` or `read: all allowed folders`; `write: Wiki/test/pages` or `write: all writable folders`; `ignored folders: Archive (outside the allowed folders)`; warning (`mod-warning`) `` every `kinetic-read` folder is ignored: it can read no note `` / `` … `kinetic-write` … it can change no note ``. Section description gains: "An agent's `kinetic-read` and `kinetic-write` folders apply while it is the conversation's selected agent, and it then gets exactly the tools it lists." One new class `kinetic-agent-folders` for the folder line (ADR 0040). The section redraws on the `vaultTools` settings subscription too.
- Log lines: see Log points.

### D6. Q4 — the tool-list denial (**Accepted**, changed)

Accepted by Christoph on 2026-12-10: "a'" (18:07:03Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5Tnzp1XhaabeojRdhMbEwDm`), follow Copilot: the agent's mapped list is exact, with no always-on tool. ADR 0046 accepted with this change (D7).

Decision: a new core class **`AgentToolLimit`** in `src/core/permissions/agent-tools.ts`, one per chat session with a selected note agent: `check(name): 'allowed' | 'outside-agent'`. Allowed are exactly the agent's mapped tools (the definition's `tools` after `limitAgentTools`); **nothing is always on**. `sql`, `update_todo`, `task`, `read_agent`, `list_agents`, `write_agent` are allowed only when the mapped list holds them, as in Copilot's agent files. The sub-agents a selected agent starts (the Notes Explorer, delegated note agents) are limited to the same list: the hook cannot tell their calls from the agent's own (the SDK names no agent on a call, pick 6), so a sub-agent never gets a tool its own list names but the selected agent's does not.

In the SDK adapter, `newToolCheck` builds the limit from `options.selectedAgent` and the matching entry of `options.agents` (no new `SessionOptions` field), and `createPreToolUseHook` asks it **first**, before the `task` ask and `HOOK_ALLOWED`: an outside tool is denied with `` `<tool>` is not one of the selected agent `<name>`'s tools in this plugin. `` (`agentToolDeniedFeedback`, in `core/permissions/feedback.ts`), noted to the broker as `'outside-agent'` (new `HookDenyReason`). So a selected agent that lists neither `agent` nor `task` asking to start a sub-agent is denied by the list, without a card. After a resume the adapter selects the agent with `rpc.agent.select`; the limit follows `options.selectedAgent` either way. If the hook throws, a name the limit does not allow is denied (fail closed), as for unknown names.

**New tool-map aliases** (`COPILOT_TOOL_ALIASES`, `src/core/vault-tools/agent-tool-map.ts`), so an agent note can name delegation and the todo list as Copilot does:

- `agent` and `custom-agent` → `task`, `list_agents`, `read_agent`, `write_agent`.
- `todo` → `sql`, the CLI's todo tool set as checked below.

**The CLI's todo tool set (checked 2026-12-10, CLI 1.0.124, SDK as on the branch).** A probe script against the installed CLI, with no model turn (no premium request): (1) `client.rpc.tools.list({ model })` for each of the 17 models `listModels()` returns lists no todo tool (it lists only the server-level built-ins); (2) for each of those models, a chat session created through `SdkCopilotRuntime` with the tool filter removed (`tools: {}`), then `rpc.tools.initializeAndValidate()` and `rpc.tools.getCurrentMetadata()`: the only built-in matching `todo` or `sql` is **`sql`**, in every model; no session offers `update_todo`. The chat's todo panel reads the same store (`rpc.plan.readSqlTodosWithDependencies`, `tests-integration/turn-events.test.cjs` case 2). So `todo` maps to `sql` alone; `update_todo` is not part of the alias.

**How the map learns the todo tools (gate P finding 6).** `mapAgentTools` keeps a built-in only when it is in `CHAT_BUILTIN_TOOL_NAMES` (derived from `CHAT_AVAILABLE_TOOLS`). `sql`, `task`, `list_agents`, `read_agent` and `write_agent` are all on that list, so both aliases map with no change to what the map is given, and "an agent never gets a tool its session does not offer" holds unchanged. `update_todo` is not on it and is not offered by the CLI (above).

**The hook's own todo tool is `sql` alone (gate P after UPDATE-1, finding 1; follows from Christoph's Q4 a′).** `HOOK_ALLOWED` becomes `['sql']`, so `update_todo` also leaves `chatStaticToolNames` and `KnownTools`: a call of it would now be denied as a tool the plugin does not know (ADR 0041), for "Chat" and a selected agent alike. No session can reach that denial, because no session offers `update_todo` (probe above), so "Chat" is not narrowed in anything it can run. If a later CLI offers a todo tool by another name, it goes on `CHAT_AVAILABLE_TOOLS`, into the `todo` alias and into `HOOK_ALLOWED` in the same change, after the AGENTS.md re-check.

Consequences: MCP tools cannot be listed in an agent note (`server/tool` and `server/*` stay dropped by the tool map, ADR 0043; a later change), so a selected note agent gets no MCP tool. The integration case records whether the CLI offered any to it before (risk below). A selected agent that should delegate lists `agent` (or `task`); one that should keep the chat's todo list lists `todo`. **A selected agent that does not list `todo` cannot keep the chat's todo list**: its `sql` calls are denied, so the todo panel stays empty for that conversation; there is no new UI for it, and the Agents section's line says that a selected agent gets exactly its listed tools (D5).

Alternatives: an always-on todo tool (the proposal's first pick; not Copilot's behaviour, and a todo tool that is the whole session database would widen every agent); only stop allowing `sql` in `HOOK_ALLOWED` for selected agents (fixes the symptom; a future built-in the CLI allows without the hook would escape again); put the check in `KnownTools` (mixes "the plugin knows it" with "this agent may use it", and its warn line would be wrong).

### D7. ADR 0046 (Accepted)

Accepted by Christoph on 2026-12-10: "yes" (18:14:45Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5T5tRS7ZooT6VA9EVt33XFU`) to "Accept ADR 0046 with that change?" (the Q4 change, D6). [ADR 0046](../../../docs/adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md): a selected agent's folders and tools narrow the session's scope, never widen it; checked in the same core functions per call; Kinetic fields in agent notes take the `kinetic-` prefix and never reach Copilot; a wrong type makes the agent invalid. Amends ADR 0043 (fields; the tool map gains `agent` / `custom-agent` and `todo`) and ADR 0045 Decision 5 (made concrete). Constrains A10 `agent-search-scopes`, A11 `agent-runs` and every later vault tool.

## Libraries considered

None. Nothing new is needed; YAML comes from the vault port as today.

## Log points

| Source | Level | What | Redaction | Where |
| --- | --- | --- | --- | --- |
| `vault-tools` | warn | `Path refused (agent read): <tool> <path> (agent <name>)` / `(agent write)` | path, tool and agent name only; never note text or arguments | `checkScoped` / `checkWritableScoped` in `context.ts` |
| `vault-tools` | debug | `Agent folders ignored` `{ agent, field, entry, reason }`, once per tool set and changed result | entries are folder names | `scopeOf` in `context.ts` (memo per tool set) |
| `custom-agents` | warn | `Agent note is invalid` `{ path, reason: 'bad-folder-field', field }` — the existing line, once per note version | field name only, never its value | `registry.ts` (`reasonDetails`) |
| `chat-session` | info / debug | `Session resumed` (info) and `Session created` (debug) add `agentFolders: { read: <n or 'all'>, write: <n or 'all'> }` for a selected note agent | counts only | `session-manager.ts` (`register`, resume line) |
| `tool-permissions` | warn | `Denied a tool outside the selected agent's list: <tool> (agent <name>)`, once per tool and session; again at debug | names only, no arguments | `AgentToolLimit` in `src/core/permissions/agent-tools.ts` |

## Evidence (tests first)

| Requirement touched | Today | Planned | Test |
| --- | --- | --- | --- |
| Agent file format: unknown fields warn | `src/core/custom-agents/agent-note.ts:44`, `:104` | same file, `KNOWN_FIELDS`, `folderField` | `tests/custom-agents-parser.test.cjs` |
| Flat-line fallback | `agent-note.ts:63` | `flatLines` records `kinetic-` keys | `tests/custom-agents-parser.test.cjs` |
| Invalid notes never reach Copilot | `src/core/custom-agents/validity.ts:27`, `:82` | `bad-folder-field` | `tests/custom-agents-validity.test.cjs`, `tests/custom-agents-registry.test.cjs` |
| Agents section lists notes | `src/ui/settings/agents-section.ts:35` | folder lines, redraw on `vaultTools` | `tests/settings-tab.test.cjs` |
| Allowed folders narrow reads | `src/core/vault-tools/scope.ts:198` | `checkPath` rule `agent read` | `tests/vault-scope.test.cjs`, `tests/vault-read-tools.test.cjs` |
| Writable folders narrow writes | `scope.ts:150`, `:180`; `context.ts:44` | `effectiveAgentFolders`, rule `agent write` | `tests/vault-scope.test.cjs`, `tests/vault-write-tools.test.cjs` |
| Kinetic folder hidden unless opened | `scope.ts:198` | read entry kept only where `checkPath` is `full` | `tests/vault-scope.test.cjs` |
| Sub-agents use the session's tools | `src/core/chat-session/session-manager.ts` `limitAgentTools`; `src/ui/chat/chat-view.ts:117` | `tools(agent)` per session | `tests/chat-session-manager.test.cjs`, `tests/vault-tools-service.test.cjs` |
| A note agent's tool list does not widen the filter | `session-manager.ts` `limitAgentTools` | unchanged | `tests/chat-session-manager.test.cjs`; `tests-integration/tool-permissions.test.cjs` |
| Copilot tool names map (aliases) | `src/core/vault-tools/agent-tool-map.ts:14` (`COPILOT_TOOL_ALIASES`) | `agent`, `custom-agent`, `todo` | `tests/agent-tool-map.test.cjs` |
| The hook's todo tool (`HOOK_ALLOWED`) | `src/adapters/sdk/permissions.ts:82` (`['sql', 'update_todo']`) | `['sql']`; `update_todo` leaves `chatStaticToolNames` | `tests/sdk-permissions.test.cjs` |
| Unknown tools denied (ADR 0041) | `src/adapters/sdk/permissions.ts:254`, `:261`; `src/core/permissions/known-tools.ts` | `AgentToolLimit` checked first | `tests/sdk-permissions.test.cjs`, `tests/known-tools.test.cjs`, new `tests/agent-tool-limit.test.cjs` |
| The open-note chip keeps the global scope (a `[[` link does not: it is read with a vault tool) | `src/core/vault-tools/service.ts:92` (`canReadNote`) | unchanged | `tests/vault-tools-service.test.cjs` |

## Risks / Trade-offs

- [Sub-agent calls cannot be told apart] → a delegated note agent runs with the selected agent's folders and tools, never its own; the section and the spec say so. A `parentToolCallId` probe is a later change.
- [A selected agent loses `sql`, `task`, the todo list or MCP tools it did not list] → intended (the list is the agent's tools, exact as in Copilot); the integration case records the CLI's behaviour, and the denial names the agent so the user knows to add the tool. A selected agent that needs to delegate lists `agent` (or `task`); one that keeps the todo list lists `todo`.
- [`todo` maps to the whole session database (`sql`)] → that is the CLI's todo tool today (D6); an agent that lists `todo` can run any `sql` on the session database, as "Chat" can.
- [Tools built per session] → a few closures per session; the queue and journal stay shared, so write ordering and reviews are unchanged.
- [An open session keeps its entries after a note edit] → known gap unchanged; the global lists stay live.
- [The CLI's "The user rejected this tool call" prefix] → applies to the new refusals and the denial too (known gap, CLI behaviour).

## Migration Plan

None: no setting, no stored data. Agent notes without the fields behave as before. Rollback is reverting the change.

## Open Questions

None. Q1–Q4 and ADR 0046 were decided at gate P (2026-12-10); see D2, D4, D5, D6 and D7.
