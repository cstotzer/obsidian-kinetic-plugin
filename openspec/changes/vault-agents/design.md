# Design

## Context

See proposal.md (Why). Today, on `main` at `f832b3a` (0.2.1):

- `AgentDefinition` (`src/core/ports/copilot-runtime.ts:56`) has `name`, `displayName`, `description`, `prompt`, `tools`; `SessionOptions.agents` and `.hiddenBuiltinAgents` (`:84`, `:86`). The SDK adapter's `agentsConfig` (`src/adapters/sdk/copilot-runtime.ts:568`) maps them to `agents.definitions` (no `model`, so an agent inherits the chat's model) and `agents.excludedBuiltinAgents`, chat sessions only.
- The SDK's `CustomAgentConfig` (`node_modules/@microsoft/copilot-sdk/dist/types.d.ts:1826`) has `model` (with a fallback to the session model unless `modelPolicy` is `"required"`), `modelPolicy` (default `"preferred"`), `infer` (default `true`), and `tools: string[] | null` (`null` means all tools: never sent, ADR 0024).
- The only sub-agent is `NOTES_EXPLORER` (`src/core/vault-tools/notes-explorer.ts:11`), returned by `VaultTools.agents()` (`src/core/vault-tools/service.ts:107`) and read per session through the chat view's `agents: () => host.vaultTools()?.agents() ?? []` (`src/ui/chat/chat-view.ts:114`). `ChatSessionManager.sessionOptions()` reads `options.agents?.()` per session (`src/core/chat-session/session-manager.ts:277`) and hides `CHAT_HIDDEN_BUILTIN_AGENTS = ['explore']` (`:92`); `register()` logs "Session created" with the agent names (`:293`). `openSession()` already awaits the instruction notes before it builds the options (`:223`).
- Tool names: `READ_NOTE`, `LIST_FOLDER` (`src/core/vault-tools/read-tools.ts`), `SEARCH_NOTES` (`search.ts`), the write tools in `write-tools.ts`. The chat filter `CHAT_AVAILABLE_TOOLS` (`src/adapters/sdk/permissions.ts:26`) offers the built-ins `web_fetch`, `task`, `read_agent`, `list_agents`, `write_agent`, `sql` by name; `chatStaticToolNames()` (`:91`) gives the names `KnownTools` (`src/core/permissions/known-tools.ts`) knows without the tool list.
- The Kinetic folder: `plugin.kineticFolder()` (`src/main.ts:257`), `instructionsFolderOf` and `newInstructionsNotePath` (`src/core/kinetic-folder/folder.ts`); the scope rule `kinetic folder` (`src/core/vault-tools/scope.ts:152`) already refuses `Kinetic/agents/…` (tested at `tests/vault-read-tools.test.cjs:476`).
- `VaultWatchPort.watch(filter, listener)` (`src/core/ports/vault-watch.ts`), implemented by `ObsidianVaultWatcher` (`src/adapters/obsidian/vault-watcher.ts`): per-subscriber filter read per change, 300 ms debounce, a rename passes on its old or new path. instruction-notes design Q5 built it for this change; `tests/vault-watcher.test.cjs:119` already has a second subscriber standing in for `Kinetic/agents/`.
- `VaultPort.withoutFrontmatter` (`src/core/ports/vault.ts`, adapter `src/adapters/obsidian/vault.ts:42` on `getFrontMatterInfo`), `readNote` (cached read), `createIfAbsent` (creates folders).
- Settings sections: `TabSectionInfo` orders 100, 200, 225, 240 (Kinetic folder, which already has its one call-to-action "New instructions note"), 250, 300, 900.
- The lint block `src/core/**/*.ts` (`eslint.config.mjs:70`) covers any new folder under `src/core/`, and `tests/architecture-rules.test.cjs:72` already proves it for a nested folder; no new block is needed.

### Evidence: baseline requirements touched (tests first)

| Requirement | Today | Planned | Test |
| --- | --- | --- | --- |
| vault-tools: every chat session offers the Notes Explorer; `explore` is hidden (unchanged) | `notes-explorer.ts:11`, `service.ts:107`, `session-manager.ts:92`, `:277` | Notes Explorer first, then the registry's valid agents | `tests/chat-session-manager.test.cjs:758`–`:775`; task 1.1 adds "the Notes Explorer stays first and alone without agent notes" |
| chat-session: "Session created" logged by kind (MODIFIED) | `session-manager.ts:293`–`:300` | same line, `invalidAgents` and `agentToolsRemoved` fields | `tests/chat-session-manager.test.cjs:786`, `:799`; task 4.2 |
| tool-permissions / ADR 0024: an agent's tools never widen the filter (unchanged) | CLI filter; `tests-integration/tool-permissions.test.cjs:516` | plus the session filter in core (Q6) and a note agent case | task 4.3 |
| tool-permissions: unknown tools denied (unchanged) | `known-tools.ts`, `permissions.ts:91` | mapped names come only from the vault tools and `chatStaticToolNames` built-ins | task 2.3 (unit), 4.3 (integration) |
| vault-tools: the `kinetic folder` rule refuses `Kinetic/agents/…` (unchanged) | `scope.ts:152` | — | `tests/vault-read-tools.test.cjs:476`; task 1.1 adds list and search of `Kinetic/agents` if missing |
| SDK mapping of sub-agents (ADR 0024) | `copilot-runtime.ts:568` | adds `model`, `infer`; still no `modelPolicy`, never `null` tools | `tests/sdk-copilot-runtime.test.cjs:960`–`:1004`; task 4.1 |
| plugin-settings: sections in a fixed order (MODIFIED) | `main.ts:94`, `tab-sections.ts` | new section at order 245 | `tests/settings-tab-sections.test.cjs`; task 5.1 |
| custom-agents: `infer: false` passes the agent with delegation turned off (new) | the SDK documents `infer` (default `true`); what CLI 1.0.123 does with `false` is not observed | `agentsConfig` maps `infer: false` | task 4.3 records, signed in, whether the CLI then leaves the agent out of what the main agent may delegate to (gate P F4) |

### Evidence: the `~/.copilot/` probe (pick 2), run during PROPOSE

The spec names them "the Copilot CLI's user agents folder" and "user skills folder" (gate P F3); they are `~/.copilot/agents/` and `~/.copilot/skills/` on macOS and Linux, `%USERPROFILE%\.copilot\agents\` and `%USERPROFILE%\.copilot\skills\` on Windows. `tests-integration/user-config-probe.test.cjs` (committed with this proposal) writes `~/.copilot/agents/kinetic-probe-<token>.agent.md` and `~/.copilot/skills/kinetic-probe-skill-<token>/SKILL.md`, starts the CLI through `SdkCopilotRuntime` with the plugin's own session config, lists `rpc.agent.list({ includeBuiltInAgents: true })` and `rpc.skills.list()`, and removes both files. No prompt is sent.

| When | CLI | Result |
| --- | --- | --- |
| 2026-12-09, macOS, signed in | 1.0.123, protocol 4, SDK 2.0.6 | **Neither reaches the session.** Agents: `general-purpose`, `rubber-duck`, `code-review`, `research`, `security-review` (all `builtin`) and `notes-explorer`; the probe agent is absent. Skills: `customize-cloud-agent`, `github-pr-media`, `pr-stack` (all `builtin`); the probe skill is absent. |

Why: the SDK's `enableConfigDiscovery` defaults to `false` (`types.d.ts:2384`) and the plugin does not set it. So pick 2's open question does not arise. The case stays in `tests-integration/` and goes on the AGENTS.md re-check list (task 4.3): a CLI or SDK that turns discovery on by default would bring the user's own agents into chat, around this change's validity and tool map. The built-in skills reaching the session are a known-gap candidate for A2 (proposal.md), not changed here. The list of built-in agents feeds the reserved names (Q1).

## Goals / Non-Goals

**Goals:**

- The user writes an agent as a note in the format Copilot users know; the plugin turns it into a sub-agent that can do no more than the chat can.
- What is wrong with a note is visible in one place (the settings section) and in the log, without breaking any chat.
- Core decides (parse, map, validity, names, which agents a session gets); adapters only read YAML, watch the vault and map to the SDK; the UI only shows.
- A2 (skills) reuses the parser, the watcher subscriber pattern and the registry shape.

**Non-Goals:**

- Picking an agent for a conversation (A4); restarting or marking open sessions when a note changes.
- Any meaning for the ignored fields; per-agent scopes (A9).

## Decisions

### Accepted picks (Christoph, 2026-12-09)

All fourteen picks of the BRIEF (`runs/vault-agents.md`, "Picks", refreshed 2026-12-09) were accepted as recommended: Christoph, 2026-12-09 17:24Z, "Accepted" (message `cmsg_01JFeYtwwdns7gBVg3jASaW56Z2s3KqxWznY6HebvDsCfh`). No pick in the runs file differs from the brief.

- **P1. Location. Accepted.** `<Kinetic folder>/agents/**`, `*.md` (`*.agent.md` included; the name drops `.agent`); read through `plugin.kineticFolder()` and the vault port; no folder setting, no new scope rule (ADR 0042 Decisions 1, 3, 4).
- **P2. Probe. Accepted.** Run in PROPOSE, result above: nothing reaches a plugin session, so no open question.
- **P3. Tool names. Accepted.** The map in Q6 and `agent-tool-map.ts`; only names `KnownTools` knows.
- **P4. Validity. Accepted.** The list in the spec; `tools: []` valid; `description` optional with a warning.
- **P5. Fields and prompt. Accepted.** `name`, `description`, `tools`, `model` (text, SDK default policy "preferred"; a model not in the catalog is a warning), `infer`; prompt = body without frontmatter, trimmed, plus `CHAT_NOTE_LINKS_INSTRUCTION`; ignored fields warn once per note; never `null` tools.
- **P6. When agents apply. Accepted.** Registry rebuilt on watcher batches; new and resumed sessions get the current valid agents; open sessions are not changed by this change (known gap "An open conversation keeps its agents after a note changes, with no marker", not a rule: gate P F1); reached by delegation through the `task` card until A4; `infer: false` passed with delegation turned off.
- **P7. Settings and command. Accepted.** Section "Agents" after "Kinetic folder", read-only, one call-to-action "New agent", command "New agent", template in Q4; no stored setting.
- **P8. Parser and watcher. Accepted.** Pure parser in core; `VaultPort.frontmatter(text)`; flat-line fallback; a new `watch(isAgentPath, …)` subscriber, no watcher change.
- **P9. Libraries. Accepted.** None (below).
- **P10. Logging. Accepted.** Log points table below.
- **P11. ADR and spec. Accepted.** ADR 0043 (Proposed in PROPOSE, accepted by Christoph on 2026-12-09 (gate P)); new spec `custom-agents` (with the Agents section and "New agent", gate P F2); `plugin-settings` delta for the section order only, and the `chat-session` delta.
- **P12. Size. Accepted.** One change, 14 tasks (tasks.md; 5.3 added in UPDATE-2), so no split.
- **P13. Checks. Accepted.** Integration in task 4.3, UI checks in task 6.2.
- **P14. Known gaps. Accepted.** proposal.md, Known gaps.

### Q1. Name rules — Accepted

Option A, accepted by Christoph on 2026-12-09 (gate P): Christoph, 17:43:47Z, "Q1 A" (message `cmsg_01JFeYtwwdns7gBVg3jASaW55bGuksaYqKVEbujFTU8ibi`).

- **Source.** `name` from the frontmatter when it is a non-empty string, else the note's title: the file name without `.md`, and without a final `.agent` (`Reviewer.agent.md` → `Reviewer`).
- **Display name.** The `name` as typed, else the title (`Wiki keeper`).
- **Kebab-casing** (the agent name the CLI and the `task` tool see): Unicode NFKD, combining marks removed, lower case, every run of characters other than `a`–`z` and `0`–`9` becomes one `-`, leading and trailing `-` removed (`Wiki keeper` → `wiki-keeper`, `Übersicht 2` → `ubersicht-2`). An empty result (`日本語`, `---`) makes the note invalid: "no usable name". ASCII only, because the CLI's agent names and the `task` tool's `agent_type` are plain identifiers in every built-in, and a name the model must type should not depend on Unicode handling.
- **Reserved names**, checked after kebab-casing: `notes-explorer` and `CLI_BUILTIN_AGENT_NAMES` = `explore`, `general-purpose`, `rubber-duck`, `code-review`, `research`, `security-review` (the probe's list plus the hidden `explore`), a core constant next to `CHAT_HIDDEN_BUILTIN_AGENTS` and re-checked with it after every CLI update (AGENTS.md). Reserved is checked before clashes, so a reserved name never claims a slot.
- **Clash order.** Among the notes left, the first path in code-point order keeps the name; every later note with the same name is invalid with a reason that links the first. Code-point order is stable across platforms and matches the instruction notes' order.

Why not let the CLI decide clashes: a duplicate in `agents.definitions` has no documented outcome, and the user would not see which note lost.

### Q2. Registry shape — Accepted

As proposed, accepted by Christoph on 2026-12-09 (gate P): Christoph asked to go through the important decisions only (17:41:23Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5SpJhN65yNsWBDnA5EA4Cja`); the review named Q2–Q5 to be accepted as proposed unless he objected, and he did not.

`AgentRegistry` (`src/core/custom-agents/registry.ts`), one per plugin, built in `main.ts`:

- **Input**: the vault port (`notes`, `readNote`, `frontmatter`, `withoutFrontmatter`, `stat`), `kineticFolder: () => string`, `builtinTools: ReadonlySet<string>` (Q6), `models: () => readonly string[] | null` (the catalog's ids; null while unknown), the `custom-agents` log.
- **State**: per path an entry `{ path, version, result }`, where `version` is a 32-bit FNV-1a hash of the note's text (cheap, no crypto import in core) and `result` is `{ kind: 'valid', definition, warnings } | { kind: 'invalid', reason }` before clashes; plus the last snapshot `{ valid: AgentDefinition[], invalid: InvalidAgentNote[], entries }` after names and clashes. Entries hold no note text.
- **Reload**: a full pass over every agent note on each watcher batch, on a "Kinetic folder", `models` or `section` change and once at layout-ready. The notes are few and `readNote` is Obsidian's cached read, so a full pass is simpler than patching, and clashes depend on all notes anyway. A note whose `(path, version)` is unchanged reuses its parse result and logs nothing; a new version is parsed and its warnings and invalid reason are logged (that is "once per note version"). A deleted path drops its entry, so a note that comes back warns again. Reloads run one at a time; a batch that arrives during a reload starts one more pass after it.
- **Output**: `snapshot()` (sync), `settled(): Promise<void>` (resolves when no reload is running or queued), `onChange(listener)` (the settings section and tests). Reload errors never reject: a read error makes that note invalid ("could not be read") and logs once.
- **Sessions wait**: `openSession()` and the rewind resume await `settled()` next to the instruction read, so a session opened after a note change has been read (the pass is queued by then) or right after load still gets the current agents. A session opened inside the watcher's 300 ms debounce, before the change reaches the registry, can still miss that edit. The wait ends on abort like the instruction read.

### Q3. Where the session's agent fields go — Accepted

As proposed, accepted by Christoph on 2026-12-09 (gate P) (as Q2).

The `chat-session` "Session created" line (`session-manager.ts` `register()`), as the spec delta says:

- `agents`: every sub-agent name the session got, Notes Explorer first (as today).
- `invalidAgents`: the number of invalid agent notes at the moment the session opened (`0` included). Invalid notes are not named here: the registry already warned with path and reason once per version, and a count tells a reader of the session line to look there.
- `agentToolsRemoved`: `{ <agent>: [<tool>, …] }` for agents whose mapped tools this session's filter removed (Q6); left out when empty.

The registry's own lines carry paths and reasons; the session line carries names and counts only.

### Q4. The section's content — Accepted

As proposed, accepted by Christoph on 2026-12-09 (gate P) (as Q2).

`src/ui/settings/agents-section.ts`, heading "Agents", order 245:

- Description (in the first setting's description): "Sub-agents defined as notes in `<folder>/agents/`. A new or continued conversation gets the valid ones; starting one always asks."
- One row per note, in code-point path order, valid and invalid mixed so a clash is next to its winner:
  - valid: the note as a link (the agent label below; click opens it), then `` `wiki-keeper` ``, then "tools: vault_read_note, vault_search_notes" (or "tools: none"), then "model: gpt-5" when set, with " (not in the model list)" when the catalog is known and lacks it; ignored fields and dropped tools as a muted line "ignored: execute, handoffs".
  - invalid: the link, then "invalid:" and the reason, in the warning colour. Reason texts:
    - "the frontmatter could not be read"
    - "no `tools` list"
    - "none of its tools can run in chat (execute, shell)"
    - "no prompt: the note has no text below its properties"
    - "no usable name"
    - "the name `writer` is reserved"
    - "the name `writer` is taken by [[Kinetic/agents/a/Writer|Writer]]" (a link to the winner, with the agent label below)
    - "the note could not be read"
- **Agent label** (accepted by Christoph on 2026-12-09 (VERIFY-2), option A): every agent-note link the section draws, valid and invalid rows and the clash reason's link to the winner, shows the note's shortest unique label (ADR 0032, `NoteNameIndex.identity`) with a final `.agent` (any case) dropped, unless the shortened label equals another note's shortest unique label in the vault (compared without case); then the full label stays. Examples: `Kinetic/agents/Researcher.agent.md` → `Researcher`; with a second `Researcher.agent.md` elsewhere, `Kinetic/agents/a/Researcher.agent.md` (label `a/Researcher.agent`) → `a/Researcher`; `Researcher.md` next to `Researcher.agent.md` → `Researcher` and `Researcher.agent`; a vault note `Projects/Researcher.md` keeps `Researcher.agent`. Never a path or `.md`. It lives in a pure helper `agentLabelOf(label, isTaken)` in `src/core/custom-agents/paths.ts` next to `agentTitleOf`, fed the note's shortest unique label and a lookup that says whether another note has a given label (case-insensitive); the section's `label` in the `main.ts` wiring calls it with `NoteNameIndex`. Why: dropping `.agent` alone can give two notes one label, and a link whose label names another note misleads.
- No notes and the folder exists: "No agent notes yet." The folder missing: "`Kinetic/agents/` does not exist yet." (as instruction-notes' line).
- Button row "New agent", description "Creates an agent note in the agents folder and opens it.", call-to-action style (the section's only button, ADR 0014).
- The section reads `registry.snapshot()` after `settled()` on each render and redraws on `onChange` while the tab is open.

**Template** (`NEW_AGENT_TEMPLATE`, `src/core/custom-agents/template.ts`), valid as an agent note and as Obsidian properties (quoted text, block list):

```
---
description: "What this agent does and when the main agent should use it."
tools:
  - read
  - search
---

You are a … Describe how the agent works, what it may and may not do, and how it answers.
```

`name` is left out so the note's title is the name: renaming the note renames the agent. `newAgentNotePath(folder, exists)` gives `New agent.md`, else `New agent 1.md`, `New agent 2.md`, … as `newInstructionsNotePath` does.

### Q5. Names — Accepted

As proposed, accepted by Christoph on 2026-12-09 (gate P) (as Q2).

| Kind | Name |
| --- | --- |
| Core folder | `src/core/custom-agents/` |
| Paths and names | `paths.ts`: `AGENTS_FOLDER = 'agents'`, `agentsFolderOf(folder)`, `isAgentPath(path, folder)`, `agentTitleOf(path)`, `newAgentNotePath(folder, exists)` |
| Parser | `agent-note.ts`: `parseAgentNote(text, ctx) → ParsedAgentNote` (fields, body, warnings, or the unreadable result) |
| Names and validity | `validity.ts`: `kebabName(text)`, `CLI_BUILTIN_AGENT_NAMES`, `RESERVED_AGENT_NAMES`, `resolveAgents(parsed[]) → { valid, invalid }` |
| Registry | `registry.ts`: `AgentRegistry`, `AgentNoteEntry`, `InvalidAgentNote` |
| Template | `template.ts`: `NEW_AGENT_TEMPLATE` |
| Tool map (next to the vault tool names) | `src/core/vault-tools/agent-tool-map.ts`: `COPILOT_TOOL_ALIASES`, `mapAgentTools(names, builtinTools) → { tools, dropped }` |
| Port | `VaultPort.frontmatter(text): { found: false } \| { found: true, data: Record<string, unknown> } \| { found: true, error: true, raw: string }` |
| Adapter export | `CHAT_BUILTIN_TOOL_NAMES` from `src/adapters/sdk/permissions.ts` (the `builtin:` names of `CHAT_AVAILABLE_TOOLS` without the prefix; `chatStaticToolNames` uses it) |
| UI | `src/ui/settings/agents-section.ts`: `agentsSettingsSection`; core `customAgentsTabSection = { id: 'custom-agents', heading: 'Agents', order: 245 }` |
| CSS | `kinetic-agent-list`, `kinetic-agent-item`, `kinetic-agent-invalid`, `kinetic-agent-ignored` |
| Command | id `new-agent`, name "New agent" |
| Plugin | `plugin.agents` (`AgentRegistry`), `plugin.newAgentNote()` |
| Log source | `custom-agents` |

### Q6. The session filter for an agent's tools — Accepted

Option A, accepted by Christoph on 2026-12-09 (gate P): Christoph, 17:42:38Z, "Q6 A" (message `cmsg_01JFeYtwwdns7gBVg3jASaW53udcRxLCpHP5nMPbdBddG4`).

Pick 3 says an agent's list is "never wider than the session filter". The tool map works without a session: its result is the vault tool names it maps to plus the built-in names it keeps (from `CHAT_BUILTIN_TOOL_NAMES`, passed in from `main.ts` so core does not import the adapter). Then, per session, `sessionOptions()` intersects each note agent's tools with what that session offers: its plugin tool names (without the write tools while "Agents can change notes" is off) and the built-in names. What the intersection removes goes into the session line (Q3). An agent left with no tools in that session is still passed with `tools: []` (it can still answer from its prompt), never dropped and never with `null`.

Why in core and not only the CLI: ADR 0024 relies on the CLI's ceiling and keeps the plugin filter as a fallback; here the plugin already knows the exact list, the step is a set intersection, and it keeps a mapped write tool from appearing in `agent.list` and in the model's view of the agent when writes are off. Validity ("every tool dropped") is decided by the map alone, so a note does not flip between valid and invalid with the setting.

Copilot's `todo` alias is not in pick 3's map, so it is dropped with a warning like every other name not listed. The chat's own todo tools (`sql`, `update_todo`) stay with the main agent.

### Parser in detail

1. `vault.frontmatter(text)`: the adapter takes `getFrontMatterInfo(text)`; no frontmatter → `{ found: false }`; else `parseYaml(frontmatter)` → a plain object gives `{ found: true, data }`; a throw or a non-object gives `{ found: true, error: true, raw }`.
2. On an error, the flat fallback reads `raw` line by line: a line without leading space of the form `key: value`; the value unquoted when it is wrapped in `"…"` or `'…'`; `tools` as `[a, b]` or `a, b`; block lists are not read. If none of `name`, `description`, `tools` is found, the note is unreadable.
3. Field checks: `name`, `description`, `model` must be strings; `infer` a boolean; `tools` an array of strings (a string value is split on commas, as Copilot accepts). A field of the wrong type is ignored with a warning (`tools` of the wrong type counts as missing).
4. Body: `vault.withoutFrontmatter(text).trim()`; empty → invalid. The prompt is `body + '\n\n' + CHAT_NOTE_LINKS_INSTRUCTION`.
5. Known ignored fields (`mcp-servers`, `hooks`, `handoffs`, `skills`, `target`, `argument-hint`) and unknown fields warn once per note version, by name only.

### Placement (ADR 0011)

- `src/core/custom-agents/` (new): paths, parser, validity, registry, template. Imports `Log`, the vault port types, `VaultWatchPort` types, `CHAT_NOTE_LINKS_INSTRUCTION`, the tool map. Nothing from Obsidian, the SDK, CodeMirror or Node (the existing `src/core/**` lint block applies).
- `src/core/vault-tools/agent-tool-map.ts` (new), next to `read-tools.ts`, `search.ts`, `write-tools.ts`.
- `src/core/ports/vault.ts` + `src/adapters/obsidian/vault.ts`: `frontmatter()`.
- `src/core/ports/copilot-runtime.ts`: `AgentDefinition.model?`, `.infer?`; `src/adapters/sdk/copilot-runtime.ts` maps them; `src/adapters/sdk/permissions.ts` exports `CHAT_BUILTIN_TOOL_NAMES`.
- `src/core/chat-session/session-manager.ts`: `agents` option unchanged in shape; a new option `agentsSettled?: () => Promise<{ invalid: number }>`; the per-session intersection; log fields.
- `src/ui/settings/agents-section.ts`; `main.ts` wires the registry (watcher subscriber `watch((p) => isAgentPath(p, this.kineticFolder()), …)`, a `kineticFolder` settings subscription, layout-ready load), the chat view's `agents` (Notes Explorer + registry), the section and the command. The chat view and its tests get the registry through `ChatViewHost` (new imports listed in the tests' `mocks` per AGENTS.md).

Platforms: nothing differs by OS. Paths are vault paths with `/`; the code-point order is the same on Windows, macOS and Linux.

### ADR

[ADR 0043](../../../docs/adr/0043-agent-notes-format-validity-and-tool-names.md) "Agent notes: format, validity and tool names" — **Accepted**, accepted by Christoph on 2026-12-09 (gate P): Christoph, 17:44:28Z, "ADR A" (message `cmsg_01JFeYtwwdns7gBVg3jASaW5GWEfK911TaVbatEnRsurWa`), with Decision 7 reworded as gate P F1 asked (this change gives the agents to new and resumed sessions and does not change open ones; not a rule that open sessions keep theirs). It extends ADR 0024 (as data, tool ceiling, never `null`) and ADR 0042 (the folder). The names, the reserved list and the reason texts stay in this design; the ADR holds what A2, A4, A5 and A9 must keep.

### Libraries considered

None new (pick 9). Obsidian's `parseYaml` and `getFrontMatterInfo` through the vault port, vault events through `VaultWatchPort`. Rejected: `gray-matter` and `js-yaml` (Obsidian already parses YAML, and a second parser could read a note differently from Obsidian's properties view), `zod` (about ten fields, checked by hand).

### Log points (ADR 0015)

| Source | Level | What | Redaction | Where |
| --- | --- | --- | --- | --- |
| `custom-agents` | debug | "Agent notes reloaded": the trigger (`load`, `batch` with each change's event and path, `kinetic folder`, `models`, `section`), valid and invalid counts | paths only | `registry.ts`, at the end of a pass |
| `custom-agents` | warn | "Agent note is invalid": path, reason (the reason's kind and, for a clash, the winning path), once per note version | no text | `registry.ts`, where validity is decided |
| `custom-agents` | warn | "Agent note tool dropped": path, the tool name as typed; "Agent note field ignored": path, field name; "Agent note has no description": path; "Agent note model not offered": path, model id — once per note version | names only, never values except the model id | `agent-note.ts` / `agent-tool-map.ts` produce the warnings, the registry logs them for a new version |
| `custom-agents` | error | "Agent note could not be read": path, the error as details | redaction sees the error's keys | `registry.ts`, where the read error is translated |
| `chat-session` | debug | "Session created": `agents`, `invalidAgents`, `agentToolsRemoved` added (Q3) | names and counts | `session-manager.ts` `register()` |
| `custom-agents` | info | "Agent note created": path | path only | `main.ts` `newAgentNote()`, as "New instructions note" (logs through `logger.forSource('custom-agents')`, gate P F2) |
| `custom-agents` | error | "A new agent note could not be created": folder, the error as details; a Notice for the user | — | `main.ts` `newAgentNote()` |

No line holds a note's body, prompt or description. Each gets a recording-Log test (tasks 2.2, 3.2, 4.2, 5.2).

## Open Questions

None left. Q1 and Q6 and ADR 0043 were accepted by Christoph at gate P, and Q2–Q5 as proposed (2026-12-09).

## Risks / Trade-offs

- [The CLI handles an inline agent's `model` differently from the SDK docs (rejects an unknown model, or ignores it)] → the integration case in task 4.3 starts a note agent with `model` set to a listed model and one to an unknown id; the result goes into tasks.md; a rejection becomes a VERIFY finding, not a silent fallback.
- [A newer CLI adds a built-in sub-agent with a name a user already uses] → the reserved list is re-checked with `CHAT_HIDDEN_BUILTIN_AGENTS` after every CLI update (AGENTS.md); until then a duplicate goes to the CLI, whose handling is unknown. The probe case prints the list.
- [A newer CLI or SDK turns config discovery on] → the probe case fails and the AGENTS.md re-check list names it.
- [Delegation by description only] → known gap; A4 brings the picker.
- [An open conversation keeps stale agents with no marker] → known gap; the settings list is current.
- [The flat fallback reads a value differently from Obsidian] → it is used only when Obsidian's parser fails, and it reads only flat lines; the settings list shows what was read.

## Migration Plan

No stored setting, no migration. A vault without `Kinetic/agents/` behaves as today (Notes Explorer only). Rollback: revert the change; agent notes stay as ordinary notes in the hidden folder.

## Integration result

Done in PROPOSE: the probe (above). Planned for APPLY (task 4.3), signed in: in `tests-integration/tool-permissions.test.cjs`, "a note agent's tool list does not widen the chat filter" (an agent built by the registry from a note with `tools: [view, bash, read]` starts through the `task` card, starts no file or shell built-in, and its `vault_read_note` call is not denied as unknown; the file's `afterEach` already fails on any unknown-tool warning); in a new `tests-integration/vault-agents.test.cjs`, "a note agent with `model` starts" (listed model and unknown id, recorded) and "a note agent with `infer: false`" (recorded: whether the CLI leaves it out of what the main agent may delegate to); the probe case kept.
