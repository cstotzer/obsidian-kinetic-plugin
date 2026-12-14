# Design: skill-tool

## Context

vault-skills (`0.7.0`, ADR 0047) gives every chat session its skills through the SDK's skill provider: the catalog (`listSkills`) is the selected agent's valid skills (`kinetic-skills`), the text (`readSkill`) is read from the note on each call. The CLI's built-in skills are switched off with `disabledSkills`. A skill runs only when the user types `/name` (the adapter runs it through `rpc.commands.invoke`).

What exists on `main` (e66b445, 0.13.1) that this change builds on:

- `CHAT_AVAILABLE_TOOLS` (`src/adapters/sdk/permissions.ts:27`) is an allowlist without `builtin:skill`, so the model has no `skill` tool. `CHAT_BUILTIN_TOOL_NAMES` (`:99`) and `chatStaticToolNames` (`:108`) derive from it; the tool map of agent notes keeps exactly those built-ins (`mapAgentTools`, `src/core/vault-tools/agent-tool-map.ts:42`).
- The pre-tool hook (`createPreToolUseHook`, `permissions.ts:268`) denies a tool outside the selected agent's list first (`AgentToolLimit`, `src/core/permissions/agent-tools.ts`), then asks for `task`, allows `sql` (`HOOK_ALLOWED`, `:91`), denies a tool the plugin does not know (`KnownTools`) and leaves the rest to the permission path. Its denials reach the broker's `noteHookDecision` (`src/core/permissions/broker.ts:214`), which logs the decision and ends the call's row.
- The provider descriptor already passes `disableModelInvocation` (`toSkillDescriptor`, `src/adapters/sdk/copilot-runtime.ts:672`); the session's list comes from `sessionSkills` (`src/core/skills/session-skills.ts:43`), read live per call.
- SDK 2.0.6 emits `skill.invoked` (`SkillInvokedData`: `name`, `path`, `trigger` `user-invoked` / `agent-invoked` / `context-load`, `content`, `arguments`, `allowedTools`, `disableModelInvocation`; no tool call id), which `src/adapters/sdk/session.ts` drops today (`mapBody`, `:38`).
- `SkillRegistry.pass` (`src/core/skills/registry.ts:128`) calls every listener after every pass (`:167`); listeners are the chat views' session reloads (`SessionManager`, debounced by `SKILL_RELOAD_DEBOUNCE_MS`), the agents and skills settings sections, and the skill commands. The Skills settings section asks for a pass when it opens (`src/main.ts:1172`), so opening it reloads every open session.

Overlap: `fix/note-name-check` (PR 31, 0.13.2) is open as a draft; it touches `src/core/vault-tools/` names checks only. No file is touched by both. No other Kinetic branch is open.

## Goals / Non-Goals

**Goals:** the model loads a session's skill without a card; it never reaches a skill the session does not list or one not for the model; one compact row per load; no session reload when the skills did not change.

**Non-Goals:** see proposal.md, Out of scope (a card per load, `allowed-tools`, preload, delegation per agent, built-in skills, A5, A6, `skill-command`).

## Accepted picks

| # | Pick | Status |
| --- | --- | --- |
| 1 | Loading a skill shows **no card**: the hook allows `skill` (or the broker approves its request by a rule, if the probe shows the CLI raises one). Every tool the skill then uses asks as today. A skill's `allowed-tools` / `allowedTools` never approves anything. | **Accepted** (a), Christoph "Go", 2026-12-13 18:56:56Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5B5XxevPYfdsu8KGkXQggor` (answer to "Picks ok?", relayed by the coordinator) |
| 2 | Every chat session with at least one skill the model may load gets the `skill` tool; `kinetic-skills: []` turns it off; a selected agent need not list it (ADR 0046 exemption); a `skill` entry in an agent's `tools` is accepted without a warning. | **Accepted** (a), same message |
| 3 | A compact row in the tool-row style, "Loaded skill [[wiki-ingest]]", linking to the skill note; no skill text; only for `agent-invoked` loads. | **Accepted** (a), same message |
| 4 | `disable-model-invocation`: the probe checks the CLI keeps such a skill from the model; the plugin keeps it out in any case (D3, Q2). | Recommended by the BRIEF, not objected to |
| 5 | A session with no model-loadable skill: the hook denies `skill` with a reason (Q1). | Recommended by the BRIEF, not objected to |
| 6 | A skill name the session does not list: the plugin never widens the catalog; the probe records the CLI's answer; the hook denies it too (D3). | Recommended by the BRIEF, not objected to |
| 7 | The registry notifies only on a real change; `read()` stays live. | Recommended by the BRIEF, not objected to |
| 8 | The row is a transcript item like a tool row: saved, survives reload, dropped with its turn on Edit/Regenerate; inside a sub-agent it shows in that sub-agent's group. | Recommended by the BRIEF, not objected to |
| 9 | Amend ADR 0047; amendment notes on ADR 0021, 0041 and 0046; no new ADR. | Recommended by the BRIEF, not objected to |

## Decisions

### D1. Probe first (task 1.2)

Before the filter changes, signed-in cases in `tests-integration/vault-skills.test.cjs` and `tests-integration/tool-permissions.test.cjs` (both stay, run after every CLI or SDK update) record on the installed CLI, in a `coding-agent` chat session built like the plugin's (provider skill, `disabledSkills`, the hook, `builtin:skill` in `availableTools`), with a prompt that asks for the skill's job without `/name`:

- (a) whether the model calls `skill`; what the CLI raises for it: a pre-tool hook call (with `toolName` and the argument that names the skill), a permission request (which kind), or neither;
- (b) the events and their order: `tool.execution_start` / `tool.execution_complete` for `skill` (and what `result.content` holds), `skill.invoked` with `trigger: agent-invoked`; inside a sub-agent, the `agentId` of each;
- (c) a skill with `disableModelInvocation: true`: not offered to the model; what the CLI answers when the model asks for it by name (with the hook not denying);
- (d) a name the provider does not list: the CLI's answer;
- (e) `readSkill` is called once per load;
- (f) the CLI's built-in skills stay unloadable with `disabledSkills`;
- (g) a `/name` run (`commands.invoke`): whether it raises a `skill` tool call (expected: no; `skill.invoked` with `user-invoked`).

The CLI version is recorded in the test file and `tasks.md`. **Stop for Christoph** if (a) shows a request the plugin cannot answer without a card, or if (c) fails and neither the hook nor the provider can keep the skill from the model. If (b) shows no `skill` tool call (only `skill.invoked`), D5 does not hold: APPLY stops and reports (an UPDATE).

### D2. `skill` joins the filter; its decision is in core

- `builtin:skill` joins `CHAT_AVAILABLE_TOOLS`. `CHAT_BUILTIN_TOOL_NAMES` then has `skill`, so `KnownTools` knows it (ADR 0041) and `mapAgentTools` keeps a `skill` entry of an agent's `tools` without dropping or warning (pick 2; task 2.2 adds the case). The filter stays static for every chat session (Q1).
- New core module `src/core/permissions/skill-calls.ts`: `SKILL_TOOL = 'skill'`, `skillNameOf(args)` (reads the argument the probe names, expected `skill`, else the first string value; null when none), and `SkillCalls` (one per chat session, built from the session's `SessionSkillSource` and the `tool-permissions` log) with `check(args)` returning `{ decision: 'allow', name }` or `{ decision: 'deny', name, reason: 'no-skills' | 'not-listed' | 'not-for-model', feedback }`. It reads `list()` at each call, so a reload applies at once (custom-agents "Open chat sessions get changed skills").
- The hook (`permissions.ts`): after the agent-limit check, `toolName === SKILL_TOOL` goes to `SkillCalls.check(toolArgs)`: allow → `permissionDecision: 'allow'`; deny → `'deny'` with the feedback as `permissionDecisionReason`, and `broker.noteHookDecision('skill', 'deny', toolCallId, 'skill-not-available', feedback)`. A session without a skill source (none passed) denies `no-skills`. If the hook throws for `skill`, it denies (fail closed: a load the plugin could not check never runs), like `task`.
- If the probe shows the CLI also raises a permission request for `skill` after the hook's allow, the broker approves it by a rule in core (`policy.ts`, a `skill-load` rule matching that request kind and `toolName: 'skill'`), logged by the existing decision line; nothing in the adapter decides. If it raises none, the hook's allow is the whole decision, as for `sql`.
- A skill's `allowedTools` is never read (the adapter does not map it; a test asserts that a tool the skill names still asks).

### D3. The model reaches only the session's skills for the model

`SkillCalls.check` denies, in this order: the session lists no skill with `disableModelInvocation: false` → `no-skills`; no name, or a name not in `list()` → `not-listed`; a listed skill with `disableModelInvocation: true` → `not-for-model`. This holds whatever the CLI does (probe (c), (d)); the provider's list is unchanged, so the `/` menu keeps showing a `disable-model-invocation` skill and `/name` runs it (it goes through `commands.invoke`, not the `skill` tool). Sub-agents run in the session and get the same decision.

### D4. The selected agent's tool list does not limit `skill` (ADR 0046 amendment)

`AgentToolLimit.allows(SKILL_TOOL)` is true for every agent, so the hook never denies `skill` as outside the agent's list and never logs that warning for it; the agent's `kinetic-skills` (through the session's list, D3) is what limits it. Everything else in the list stays exact.

### D5. The row comes from the `skill` tool call (Q3)

- The `skill` call's `tool-start` / `tool-complete` already create a `ToolItem` with its tool call id, status, ending and sub-agent placement (`agentId`). A new core helper `isSkillLoad(item)` (`src/core/chat/transcript/skill-row.ts`) marks a tool item named `skill`; the reducer (`tool-start`, `reducer.ts:265`) sets its `mainArg` to `skillNameOf(arguments)` and keeps no `argsText`; on `tool-complete` (`:292`) and `tool-output` it keeps no `output` and no `detail` (the result holds the skill's text). `saved.ts` therefore saves only name, status, ending and times. No new item kind, no saved-format change, no migration; Edit and Regenerate drop it with its turn like any tool row.
- `skill.invoked` is mapped to `activity` by the SDK adapter, which logs it at debug (D8). A `user-invoked` or `context-load` event shows nothing; a `/name` run itself raises no `skill` call (probe (g)), so the run shows no row. The model may load the skill again after the run (seen once on CLI 1.0.124, `tasks.md` 5.4); that is a load by the model and shows its own row (Christoph, 2026-12-13, VERIFY-1 W2).
- The UI (`ToolView`, `src/ui/chat/renderers/blocks.ts:173`) renders a skill load as one compact line in the tool-row style: succeeded "Loaded skill wiki-ingest", running "Loading skill wiki-ingest", failed or refused "Could not load skill wiki-ingest" with the row's short reason, expandable to the full reason only (no arguments, no output). The name is a link to the skill note when the skill registry has a valid skill of that name now (a resolver `skillNotePath(name)` from the registry's snapshot, passed in the view context); clicking it opens the note; a skill gone since shows the bare name. Several loads in a row do not fold.

### D6. The registry notifies only on a real change

`SkillRegistry.pass` builds a signature of the resolved snapshot: per note in path order, the path, status, name, description, argument hint, `userInvocable`, `disableModelInvocation`, for a valid note the names of its ignored fields (`warnings[].field`, not their values) and, for an invalid note, its reason as JSON. The ignored fields are in it because the Skills section shows them as warnings (Christoph, 2026-12-13, VERIFY-1 W1); the cost is one debounced reload of the open sessions when an ignored field is added or removed. It notifies listeners only when the signature differs from the last pass's; the first pass compares with the empty snapshot (a vault without skill notes notifies nothing). The debug line "Skill notes reloaded" gains `changed: true|false`. `read()` stays live, so a body edit needs no notify. `snapshot()` is still replaced after every pass.

### D7. ADR

ADR 0047 gains an amendment section (the model may load a skill the session lists and that is for the model; no card; `allowed-tools` ignored; the row). ADR 0021 (`skill` offered and allowed by the hook), ADR 0041 (`skill` known as a filter built-in) and ADR 0046 (`skill` not limited by an agent's tool list) get an amendment note in their status line and a short "Amendment (skill-tool)" paragraph. All drafted as **Proposed** in this change; gate P accepts or changes them. No new ADR: the decision extends ADR 0047's catalog rule and is fully described by the amendments.

### D8. Log points

No new source. Each point gets a recording-Log test (source, level, text, redaction).

| Source | Level | What | Redaction | Where |
| --- | --- | --- | --- | --- |
| `chat-session` | debug | "Skill loaded" `{ name, trigger, agent? }` for every `skill.invoked` the CLI sends | never `content`, `arguments`, `allowedTools`, `path` | SDK adapter (`src/adapters/sdk/session.ts`), where the event is mapped |
| `tool-permissions` | info | existing "Decision: hook skill → allowed by hook" / "→ denied by hook" | name only, no arguments | `broker.noteHookDecision` |
| `tool-permissions` | debug | existing "Hook: skill → allow/deny" | name only | the hook (`permissions.ts`) |
| `tool-permissions` | warn, then debug per session and name | "Denied a skill load: <name> (<reason>)" (`no-skills`, `not-listed`, `not-for-model`) | the skill name only; the model's other arguments never | `SkillCalls.check` (core) |
| `tool-permissions` | info | existing decision line for the `skill-load` rule, only if the probe shows a permission request (D2) | as the existing lines | broker |
| `custom-agents` | debug | "Skill notes reloaded" gains `changed: true|false` | unchanged (counts, paths of changes) | `SkillRegistry.pass` |

## Open design questions (Proposed)

- **Q1. A session with no model-loadable skill. Proposed:** `builtin:skill` stays in the static filter for every chat session; the hook denies a call with `no-skills`. Reasons: the session's list changes on reload (D6) while the filter is fixed per session; a per-session filter would need a new session when the first skill appears, and a resumed session would get a filter that differs from its first. With the hook reading the list per call, a resumed or reloaded session is right at its next call. The probe records whether the CLI offers `skill` at all with an empty catalog (if it does not, the deny is never reached).
- **Q2. `disable-model-invocation` if the CLI does not keep it. Proposed:** the hook denies (`not-for-model`), always, not only when the probe shows the CLI fails; the provider's list stays as it is, so the `/` menu and `/name` are unchanged. Hiding the skill from the provider's list would also hide it from `/name`, which the provider cannot tell apart.
- **Q3. The row's source. Proposed:** the `skill` tool call (D5): it has the call id, start and end, failure, the hook's ending and the sub-agent's `agentId`, and reuses the tool row's storage, Edit and Regenerate. `skill.invoked` carries no call id and arrives only on success. A failed load (unknown name, not for the model, read failure) shows "Could not load skill <name>" with the reason; a refused one names the hook's reason.
- **Q4. Texts. Proposed:**
  - Row: "Loading skill <name>", "Loaded skill <name>", "Could not load skill <name>"; the short reason "skill not available" for the hook's denials.
  - Hook reasons to the model (`REFUSAL_PREFIX` style is not used: the CLI shows hook reasons as given):
    - `no-skills`: "No skill is available in this conversation. Continue without one."
    - `not-listed`: "`<name>` is not one of this conversation's skills. Use one of the skills you were given, or continue without one."
    - `not-for-model`: "The skill `<name>` runs only when the user types `/<name>`. Continue without it, and tell the user they can run it."
  - Log lines: D8.
  - CSS: `kinetic-skill-row`, `kinetic-skill-row-name` (ADR 0040).
  - Ending: `skillNotAvailable(detail)` in `ending.ts` (ending `failed`, reason "skill not available"), reason code `skill-not-available`; `HookDenyReason` gains `skill-not-available`.

## Libraries considered

None. The SDK already has the `skill` built-in, `skill.invoked` and the descriptor flag; a snapshot signature is a few lines. No new dependency.

## Placement (ADR 0011)

- `src/core/permissions/skill-calls.ts` (new): the decision on `skill`, the deny texts (in `feedback.ts`) and the deny log; `agent-tools.ts`: the exemption; `broker.ts`: the new deny reason; `policy.ts`: the `skill-load` rule only if the probe needs it.
- `src/adapters/sdk/permissions.ts`: the filter entry and the hook wiring; `copilot-runtime.ts`: builds `SkillCalls` from `options.skills` for chat sessions and passes it to the hook.
- `src/adapters/sdk/session.ts`: `skill.invoked` → debug log, `activity`.
- `src/core/chat/transcript/skill-row.ts` (new), `reducer.ts`, `ending.ts`: the row's data.
- `src/ui/chat/renderers/blocks.ts`: the row; `styles.css`: its classes; the resolver from the skill registry wired where the view context is built (`src/ui/chat/`).
- `src/core/skills/registry.ts`: the signature and `changed`.
- Platform differences: none (no transport, path or process change).

## Evidence (tests first for touched baseline requirements)

| Requirement | Today | Planned | Test |
| --- | --- | --- | --- |
| tool-permissions "Built-in shell and file tools are not offered" (the chat filter's offered tools) | `src/adapters/sdk/permissions.ts:27` | same list plus `builtin:skill` | `tests/sdk-permissions.test.cjs:172` (exact list, updated in 2.2); `tests-integration/tool-permissions.test.cjs:221` re-run |
| tool-permissions "Starting a sub-agent asks first" (`task` asks; `sql` runs) | `permissions.ts:276-279` | unchanged, `skill` branch after the limit | `tests/sdk-permissions.test.cjs:219` |
| tool-permissions "Tools the plugin does not know are denied" | `permissions.ts:280`, `known-tools.ts:52` | `skill` static via `CHAT_BUILTIN_TOOL_NAMES` | `tests/sdk-permissions.test.cjs:266`, `:283`; `tests/known-tools.test.cjs` |
| tool-permissions "A selected agent cannot call a tool outside its own list" | `permissions.ts:273`, `agent-tools.ts:32` | `agent-tools.ts` exemption for `skill` | `tests/sdk-permissions.test.cjs:356`; `tests/agent-tool-limit.test.cjs` |
| custom-agents tool map (ADR 0043) | `agent-tool-map.ts:42` | unchanged code; `skill` kept | `tests/agent-tool-map.test.cjs:22` |
| custom-agents "A skill note follows Copilot's skill file format" (descriptor carries `disableModelInvocation`) | `copilot-runtime.ts:672` | unchanged | `tests/sdk-copilot-runtime.test.cjs:1303-1320` |
| custom-agents "Open chat sessions get changed skills" (registry notifies after a pass) | `registry.ts:167` | `registry.ts` notify on change only | `tests/skills-registry.test.cjs:60` |
| custom-agents "The Skills section lists the skill notes" (updated on change; ignored fields as warnings) | `registry.ts` `signatureOf` | the signature holds ignored field names | `tests/skills-registry.test.cjs` (task 5.5) |
| chat-session "Tool calls show as compact blocks that expand" (tool rows in the reducer) | `reducer.ts:265`, `:292` | skill branch in both cases | `tests/transcript-reducer.test.cjs:44`, `:102`; `tests/transcript-saved.test.cjs` |

Task 1.1 adds only the cases these tests do not already pin (the hook's throw path for a static name, the registry notifying its listeners after a pass that changed a skill, a tool row's saved output), against today's code, before any other change.
