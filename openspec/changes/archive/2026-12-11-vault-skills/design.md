# Design: vault-skills

## Context

See proposal.md for why. What exists on `main` at `a4be979` (0.6.0):

- **The Kinetic folder** (`src/core/kinetic-folder/`, ADR 0042) holds `instructions/` and `agents/`; the vault tools cannot see it. The plugin reads it through `VaultPort` and watches it through `VaultWatchPort`.
- **Agent notes** (`src/core/custom-agents/`, ADR 0043): `agent-note.ts` parses with the vault port's strict YAML (`frontmatter`) and a flat-line fallback (`flatLines`, `agent-note.ts:79`); `validity.ts` evaluates one note (`evaluateAgentNote`, `validity.ts:86`) and settles names across notes in code-point path order (`resolveAgents`, `validity.ts:132`); `registry.ts` subscribes to the watcher, runs full passes, reuses unchanged notes by an FNV-1a hash, warns once per note version and notifies listeners (`registry.ts:62`). `plugin.agents` (`main.ts:246`) is the only way in. The Kinetic fields `kinetic-read`/`kinetic-write` (ADR 0046) are read by `folderField` (`agent-note.ts:124`); a wrong type makes the agent invalid (`bad-folder-field`).
- **The selected agent** (`selection.ts`, ADR 0044) resolves per session open; a switch closes the session, so anything derived from the selected agent is fixed per session.
- **Sessions** get `SessionOptions` (`src/core/ports/copilot-runtime.ts:68`) from `ChatSessionManager.sessionOptions` (`session-manager.ts:410`); the SDK adapter maps them (`copilot-runtime.ts:589` instructions, `copilot-runtime.ts:606` agents) and runs in `mode: 'coding-agent'` (`copilot-runtime.ts:270`). Nothing passes `skills` today, so the CLI's built-in skills (`customize-cloud-agent`, `github-pr-media`, `pr-stack` on CLI 1.0.123) are listed in chat sessions (`tests-integration/user-config-probe.test.cjs` records them).
- **The `/` menu** (ADR 0039): one `CommandRegistry` per chat view (`chat-view.ts:237`) with sources in `SOURCE_ORDER` `plugin`, `skills`, `cli` (`commands/registry.ts:8`); the tags exist (`SOURCE_TAGS`, `plugin-commands.ts:28`), but no skills source is registered. `send-flow.ts:99` hands a parsed `/name` to `CommandRunner`, which runs a command outside the message path; a `turn` result is "not supported yet" (`command-runner.ts:88`), and `commandAvailability` refuses every non-`run` command while busy (`commands/registry.ts:74`). Messages typed during a turn already queue (`send-flow.ts:138`, chat-queue).
- **SDK 2.0.6** offers `skills.provider` (experimental; `listSkills` → `SkillProviderDescriptor` with `name`, `description`, `userInvocable`, `disableModelInvocation`, `argumentHint`, `directory`; `readSkill(name)` → SKILL.md text or null; each call within 30 s; errors never shown to the model; "pass it again when resuming"), `skills.includedBuiltinSkills` ("in `mode: \"empty\"`, omitting this excludes all runtime-bundled skills"; the plugin runs `coding-agent`), `skills.disabledSkills`, `skills.enabled`, `rpc.skills.reload()`, `rpc.commands.list()` and `rpc.commands.invoke({ name, input })` → `SlashCommandInvocationResult` (`agent-prompt` with `prompt`/`displayPrompt`, `text`, `completed`, …). The probe of 2026-12-02 (CLI 1.0.117, not signed in) showed `readSkill` is lazy, `skills.reload()` lists again, and a provider skill is listed by `rpc.commands.list()` as `kind: skill`. Not known: whether a plain `send` of `/name input` runs the skill.
- **The prompt's order** (`src/core/vault-context/prompt.ts:56`, `buildPrompt`): with any context item the prompt is the framing line, the context blocks and then `User question: <text>`; without one it is the text alone. The active-note chip is on by default, so most messages carry an item; vault-context's main spec puts the items "ahead of the user's text". `context.ts:65` (`prepareContext().build`) is the only caller.

## Goals / Non-Goals

**Goals:**
- A downloaded skill folder works unchanged; a hand-written skill note works with only a description and a body.
- Skills reach the CLI only as data the plugin read (ADR 0024); the CLI never gets a vault path, not even the skill's folder.
- One list per session (the selected agent's), shared by the provider and the `/` menu.
- Running a skill is a message, so the queue, chips, Edit, Regenerate and the transcript work as they do.

**Non-Goals:**
- The model choosing a skill (`skill-tool`); a "loaded skill" line in the transcript.
- Reading a skill's bundled files; trust state per skill (A6).
- Restarting a session when an agent note's `kinetic-skills` changes (the known gap "An open conversation keeps the agents it started with" stays as it is; skill notes themselves are live).

## Accepted picks (from the runs file, 2026-12-10)

| # | Pick | Status |
|---|---|---|
| 1 | Split: `vault-skills` (notes, provider, reload, `/` menu, invalid listed, "New skill", per-agent list) now; `skill-tool` (model loads skills itself, load shown in chat) after it | **Accepted**, Christoph "ok", 2026-12-10 23:16:45Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5Eud5NgzGmBwyFg7DPvqpDj` |
| 2 | An agent note without a skills field sees all skills, like "Chat"; `[]` = none; a listed name that matches no valid skill warns, the agent stays valid | **Accepted**, Christoph "ok", 2026-12-10 23:17:04Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5Ebe2fdrSM4wBmECDkZmcPM` |
| 3 | The field is `kinetic-skills`, a filter only (skills still load lazily); Copilot's `skills` (preload) warns `field-ignored` as today | **Accepted**, Christoph "ok", 2026-12-10 23:18:04Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5VsKx1mgmtnA9aR5uGA2DRU` |
| 4 | Hide all of the CLI's built-in skills in chat sessions | **Accepted**, Christoph "ok", 2026-12-10 23:18:36Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5SGerT323WJKc6sBJz1wyRf` |
| 5 | File forms `<Kinetic folder>/skills/<name>.md` and `<Kinetic folder>/skills/<name>/SKILL.md` (folder dropped in unchanged; Kinetic never writes into it) | **Accepted** 2026-12-09 (agent-config pick 1) |
| 6 | Skill name from the note title (or the folder name for `SKILL.md`); `name` overrides | **Accepted** 2026-12-09 (agent-config pick 2) |
| 7 | Parsing through the vault port, strict YAML then a `name`/`description` fallback; known fields `name`, `description`, `argument-hint`, `user-invocable`, `disable-model-invocation`; others warn and are ignored | **Accepted** as proposed at gate P (D3), Christoph "yes", 2026-12-10 23:47:48Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5XAP5i2hQLsopCfQ3mh5Lyo` |
| 8 | Validity: no description, a name clash (two skills, a skill and a plugin built-in command), a name the CLI cannot take → invalid with its reason; invalid skills never reach Copilot | Recommended by the BRIEF, not objected to (D4) |
| 9 | `readSkill` reads the note live on every call and returns the body without frontmatter | **Accepted** 2026-12-09 (with the draft, section 5) |
| 10 | Reload: a change in `<Kinetic folder>/skills/` or of "Kinetic folder" calls `skills.reload()` on open chat sessions, debounced, using the existing watcher | **Accepted** as proposed at gate P (D8), Christoph "yes", 2026-12-10 23:47:48Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5XAP5i2hQLsopCfQ3mh5Lyo` |
| 11 | The provider lists the selected note agent's `kinetic-skills` ∩ the valid skills; "Chat" and agents without the field list all; sub-agents see the session's list; the `/` menu shows the same list | **Accepted** 2026-12-09 (wiki decision 11, section 5.3) plus picks 2 and 3 |
| 12 | `/` menu skills source (tag "Skill", `user-invocable: false` hidden, argument hint shown); `/name input` runs by the path the probe shows works; the user block shows `/name input`; while a reply runs it queues like a message | D9 recommended by the BRIEF, not objected to; the run path (D10, Q1) **Accepted** at gate P: option (a), the `/name input` line first and the context blocks after it, Christoph "a", 2026-12-10 23:44:27Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5KxwTcyMj56XKxm4y9Qpheg` |
| 13 | A "Skills" settings section listing valid and invalid skills; the Agents section shows each agent's skills and unknown names; command "New skill" from an Obsidian-valid template | **Accepted** 2026-12-09 (agent-config pick 4) |
| 14 | ADR 0047 | **Accepted** at gate P with Q1 (a) folded in (D13), Christoph "yes", 2026-12-10 23:49:14Z, `cmsg_01JFeYtwwdns7gBVg3jASaW58hgLpSMam3sKPbcqbiLJbb` |

No pick in the runs file differs from the brief. Gate P (UPDATE-1, 2026-12-11) accepted D2, D3, D8, D10, D12 and ADR 0047; the side answer of 2026-12-10 23:48:55Z keeps the user's `~/.copilot/` skills out of plugin sessions as today (ADR 0024, `user-config-probe`), no change.

## Decisions

### D1. Placement (ADR 0011)

- **New `src/core/skills/`** for everything about skill notes: `paths.ts` (folder, which paths are skills, title, new-note path), `skill-note.ts` (parser), `validity.ts` (evaluation, name settling, reasons), `registry.ts` (`SkillRegistry`), `session-skills.ts` (the session's list for a selected agent, the provider callbacks), `template.ts` ("New skill"), `settings.ts` (the section's place and texts). A sibling rather than more files in `src/core/custom-agents/`: skills have their own registry, file forms and reasons, `custom-agents/` already holds seven files, and later skill changes (`skill-tool`, A5, A6) grow here. It is under `src/core/`, so the existing core rule block in `eslint.config.mjs` covers it; no new block.
- **Shared frontmatter helpers** move from `custom-agents/agent-note.ts` to `src/core/kinetic-folder/note-fields.ts`: `unquote`, `stringField`, `nameListField` (a list of names or one text as one name), and a `topLevelLines(raw, keys, { folded })` reader. Both parsers import them; the agent parser's behaviour does not change (baseline tests first).
- `kinetic-skills` is an agent field: it lives in `custom-agents/agent-note.ts` and `validity.ts`. `session-skills.ts` combines the two registries; it imports types from `custom-agents/` and nothing from adapters.
- The skills command source is `src/core/commands/skill-commands.ts`; the provider mapping is in `src/adapters/sdk/copilot-runtime.ts`, the reload call in `src/adapters/sdk/session.ts`; the settings renderer is `src/ui/settings/skills-section.ts`; menu and send changes are in `src/ui/chat/`; `main.ts` wires `plugin.skills`, the command, the section and the chat view's source.
- Ports used: `VaultPort` (`notes`, `readNote`, `frontmatter`, `withoutFrontmatter`, create for "New skill"), `VaultWatchPort`, `CopilotSession` (new `reloadSkills()`), `SessionOptions` (new `skills`). No new port.

### D2. Q2 — skill paths and names (**Accepted**)

Accepted by Christoph on 2026-12-10 as proposed: "yes" (23:47:48Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5XAP5i2hQLsopCfQ3mh5Lyo`) to "Ok to keep Q2–Q5 as proposed?"; both file forms count, this decision settles what does not count and the name rules.


- **Which notes.** `isSkillPath(path, folder)`: a Markdown note directly in `<folder>/skills/` (any case of `.md`), or a note named exactly `SKILL.md` (any case) in a folder directly in it. Deeper notes and other notes of a skill folder are not skills: a downloaded folder carries `reference.md`, `examples/…` and scripts, and the agents' "any subfolder" rule would turn those into skills. A `SKILL.md` directly in `skills/` is a `<name>.md` note titled `SKILL`.
- **Title.** `skillTitleOf(path)`: the file name without `.md`, or the folder's name for `<name>/SKILL.md`.
- **Name.** `name` as typed, else the title, normalized with the agents' `kebabName` (`custom-agents/validity.ts:22`): NFKD, marks removed, lower case, every run of other characters one `-`, no edge dashes. "Wiki Ingest" becomes `wiki-ingest` without a hint to add `name:`, as for agents (ADR 0043 decision 6); a downloaded skill's `name` is already kebab-case and stays as it is. The Agent Skills spec's form (lowercase letters, digits, single hyphens, at most 64 characters) is what `kebabName` produces, plus two checks: the name must start with a letter, because the chat's command parser reads only such names as commands (`commands/parse.ts`, chat-commands "An unknown command is not sent"; `/2026-review` would be sent as text), and it must be at most 64 characters (the runtime validates descriptor limits, and one invalid descriptor could cost the whole list).
- **Clashes.** Two skills: the first in code-point path order keeps the name, later ones are invalid naming it (as `resolveAgents`). A plugin `/` command's name or alias (`new`, `help`, `history`, `rename`, `agent`; read from the plugin command source, not a copied list) is reserved: such a skill would never be reachable from the menu, whose first source wins (`CommandRegistry.rebuild`). Agent names do not clash: `/agent wiki-ingest` takes the agent as an argument, so a skill and an agent may share a name. The CLI's own `/` commands (`model`, `compact`, …) are not offered in this plugin's menu yet (`slash-cli-commands`); the probe (task 1.1, item f) records whether a provider skill named like one is reachable, and if the CLI's command wins, its names join the reserved list in that task. It did on CLI 1.0.124 (`/compact` runs the CLI's command, the provider skill is not listed), so the CLI's 40 command names and aliases are reserved too (`CLI_COMMAND_NAMES`, `src/core/skills/validity.ts`, task 2.2), re-checked after every CLI update (AGENTS.md).

### D3. Q3 — the parser (**Accepted**)

Accepted by Christoph on 2026-12-10 as proposed ("yes", 23:47:48Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5XAP5i2hQLsopCfQ3mh5Lyo`).


`parseSkillNote(text, { path, vault })` in `skills/skill-note.ts`, pure, never throws:

1. `vault.frontmatter(text)`: no frontmatter → no fields (the note has no description, so it is invalid with that reason; a body alone is not a skill). Parsed YAML → its data.
2. YAML error → **fallback**: `topLevelLines(raw, ['name', 'description'], { folded: true })`. A top-level line `name: value` or `description: value` gives the value as text (quotes removed). A value that is empty, `>`, `>-`, `|` or `|-` takes the following lines indented deeper than the key, trimmed, joined by one space (folded and literal both joined, since a description is one paragraph); the block ends at the first line that is not indented. Every other key is skipped, so a broken `metadata:` or `hooks:` block cannot hide the description. No `kinetic-` rule as for agents: a skill has no Kinetic fields, so reading part of the frontmatter cannot widen anything. This is the draft's measured case (`implement-enhancement`: ` #` inside an unquoted folded description).
3. Fields: `name`, `description`, `argument-hint` through `stringField` (text; another type warns `field-ignored` and counts as absent); `user-invocable` and `disable-model-invocation` booleans (another type warns and counts as absent, so the defaults `true` and `false` apply, as the SDK's descriptor defaults). Every other key warns `field-ignored` once; nothing it says reaches the descriptor (`allowed-tools` included: the descriptor field exists in the SDK, but ADR 0021 decides tools, not a skill).
4. `body`: `vault.withoutFrontmatter(text)`, trimmed. An empty body is allowed (pick 8 names no such reason; the descriptor carries the description, and a skill that says nothing is the user's choice).

Why a separate parser rather than one shared reader: the two formats differ in fields, fallback keys, the `kinetic-` rule and the outcome of a broken frontmatter; one reader with options would be harder to read than two short parsers that share `note-fields.ts`.

### D4. Validity and reasons

`evaluateSkillNote(path, parsed)` then `resolveSkills(evaluations, reserved)`, as for agents. Reasons in order (the first that fails):

| Reason | When |
|---|---|
| `unreadable-note` | the read failed (registry) |
| `no-description` | no description from YAML or fallback |
| `description-too-long` | over 1,024 characters (the Agent Skills spec's limit) |
| `no-name` | `kebabName` gives an empty name |
| `name-too-long` | over 64 characters |
| `name-not-command` | does not start with a letter |
| `reserved` | a plugin `/` command's name or alias (`by: 'plugin'`), or a Copilot CLI command's (`by: 'cli'`, `CLI_COMMAND_NAMES`) |
| `name-taken` | an earlier note in code-point path order holds it (names the winner) |

A valid skill keeps `{ path, title, name, displayTitle, description, argumentHint?, userInvocable, disableModelInvocation, warnings }` — never the body. Warnings are `field-ignored` only.

### D5. The skill registry

`SkillRegistry` (`skills/registry.ts`) mirrors `AgentRegistry`: options `{ vault, watch, kineticFolder(), reservedNames(), log }`; a watcher subscriber on `isSkillPath`; triggers `load`, `kinetic folder`, `section`, `batch`; one pass at a time, one queued; FNV-1a reuse (the agents' `fnv1a`, imported); invalid notes warned once per version; `snapshot()` `{ all, valid, invalid }`; `settled()`; `onChange(listener)`; `dispose()`. It adds `read(name): Promise<string | null>`: finds the valid skill by name in the current snapshot, reads its note live through the vault port and returns `withoutFrontmatter(text).trim()`; a skill that is gone gives `null`; a failed read logs at error and gives `null` (the place the vault error is translated). `plugin.skills` (`main.ts`, built on first use, reloads on "Kinetic folder" change and on layout ready) is the only way in; no other code reads `<Kinetic folder>/skills/`.

A watcher batch that touches a skill folder's `reference.md` matches no skill path and starts no pass; a rename of a skill folder reaches the watcher as changes of its `SKILL.md` (the vault watch adapter reports renames per file today; the registry test covers a folder rename).

### D6. The session's list and `kinetic-skills`

- **The field** (custom-agents, ADR 0046 amended): `kinetic-skills` joins `KNOWN_FIELDS`. `nameListField`: absent or null → `null` (no narrowing); a list of texts or one text (one name, no comma split, as `kinetic-read`) → the trimmed non-blank names, kebab-cased so `Wiki Ingest` matches `wiki-ingest`; any other value → the agent is **invalid** with `bad-kinetic-field` (the existing `bad-folder-field` reason is renamed to `bad-kinetic-field { field }` and covers all three fields; its text names the field and what it expects). Ignoring a wrong value would widen the agent to all skills. The flat-line fallback already makes a note with any `kinetic-` key unreadable (agent-scopes D2); that holds for `kinetic-skills` too. The field stays on `ValidAgentNote` and `PickableAgent` (`skills: string[] | null`), never on `AgentDefinition`.
- **The list** (`skills/session-skills.ts`): `skillsFor(agent: PickableAgent, valid: readonly ValidSkill[])` → `{ skills, unknown }`: "Chat" or `skills === null` → all valid; else the valid skills whose names are listed, in the registry's order, and the listed names that match none.
- **Fixed filter, live skills (Q4).** The session manager takes the selected agent's names when the session opens (a switch closes the session, ADR 0044) and builds `SessionOptions.skills = { list, read }`: `list()` applies that filter to `plugin.skills` **as it is at the call**, so a reload brings added, removed or changed skills; `read(name)` refuses a name outside the current list (`null`) and otherwise calls `SkillRegistry.read`. Both never reject: anything thrown is logged at error (`Skill provider call failed`, name) and gives `[]` / `null`. Sub-agents run in the same session and see the same catalog (pick 11).
- **The menu** uses the same function: the chat view resolves the conversation's selected agent (`resolveSelection`) and calls `skillsFor` with the current snapshot, so the menu and the session agree without the menu waiting for a session.

### D7. The provider and the CLI's built-in skills

Core describes skills as plain data and callbacks (ADR 0024): `SessionOptions.skills?: { list(): readonly SessionSkill[]; read(name: string): Promise<string | null> }` with `SessionSkill = { name, description, argumentHint?, userInvocable, disableModelInvocation }`. Chat sessions only; an action session ignores it, as `agents`.

The SDK adapter maps it on **create and resume** (the provider is not persisted; resuming without it removes the skills): `skills: { provider: { listSkills: () => list().map(toDescriptor), readSkill: (name) => read(name) }, disabledSkills: CLI_BUILTIN_SKILL_NAMES }`. `toDescriptor` sets `name`, `description`, `userInvocable`, `disableModelInvocation`, and `argumentHint` when present; never `directory`. `skills.enabled` is left to the SDK default ("supplying a provider enables skills") unless the probe shows `coding-agent` needs `true`. The adapter wraps both callbacks in a last `try`/`catch` (a core bug must not reach the CLI) that logs at error on the runtime's log and returns `[]` / `null`.

**Hiding the built-ins (pick 4).** First choice `includedBuiltinSkills: []`. The SDK documents its effect only for `mode: "empty"`; the probe (task 1.1, item b) checks `coding-agent`. If it does not hide them, the fallback is `disabledSkills: CLI_BUILTIN_SKILL_NAMES` (a constant in `src/adapters/sdk/permissions.ts` next to `CHAT_HIDDEN_BUILTIN_AGENTS`, filled from the probe and re-checked after every CLI update, AGENTS.md); task 1.1 records which one applies and task 4.1 implements it. If neither hides them, APPLY stops (a stop for Christoph, brief item 1).

**The fallback is the chosen option** (VERIFY-1, task 7.2, commit 97251c9). The probe (task 1.1 b) showed the first choice hides the built-ins in `coding-agent`, and APPLY-1 used it; VERIFY-1 then found that on CLI 1.0.124 a chat session created with `includedBuiltinSkills: []` and closed without a turn (a resumed session never sent to, a turn stopped before its send) makes every later turn of that CLI process hang until restart, chat and editor actions alike (the cause of APPLY-1's ~180 s probe cases). `disabledSkills: CLI_BUILTIN_SKILL_NAMES` hides them from the `/` menu and `rpc.commands.list()` (`rpc.skills.list()` still lists them as `enabled: false`, `userInvocable: false`) and does not hang. The plugin never sends `includedBuiltinSkills: []` (AGENTS.md keeps the warning; `tests-integration/vault-skills.test.cjs` has the case "a session closed without a turn leaves later turns running").

### D8. Q4 — reload (**Accepted**)

Accepted by Christoph on 2026-12-10 as proposed ("yes", 23:47:48Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5XAP5i2hQLsopCfQ3mh5Lyo`), with gate P finding 5 (the deferred reload runs before the queue's next message) folded in.


- `CopilotSession.reloadSkills(): Promise<void>` (port); the SDK adapter calls `session.rpc.skills.reload()`. Experimental: a CLI without it rejects, which is a failed reload.
- The session manager subscribes to `SkillRegistry.onChange` (passed as `skillsChanged(listener)`) and debounces **500 ms**: a save in the editor fires several vault events, and one pass per burst is enough; 500 ms keeps "within a second" in the spec. After the debounce it calls `reloadSkills()` on every open chat session, logged at debug (`Skills reloaded in sessions`, sessions, cause).
- A session whose turn runs gets its reload after that turn ends, not during it: what the CLI does with a catalog change mid-turn is not documented, and a user who edits a skill while it runs expects the next run to change, not this one. The spec says so (custom-agents "Open chat sessions get changed skills", split out of "Chat sessions get the valid skills and read them when used" to keep each requirement short).
- **Before the next message.** The deferred reload must reach the CLI before the queue sends its next message: the menu already lists a skill added during the turn, so a `/new-skill` queued then would otherwise reach the CLI before the CLI knows it. The session manager marks such a session `reloadPending`; when the turn ends it starts the reload and keeps its promise, and the next turn on that session (the queue's next message, a typed one, a Regenerate) awaits that promise before it sends. A failed deferred reload is logged as below and the turn sends anyway.
- A failed reload logs a warning (conversation, session, error) and leaves the session as it was; the next change tries again. An agent's skill that disappears is gone from the next `list()`; a run of it after that is an unknown command in the menu and `read` gives `null` to the CLI.
- An agent note change does not reload: the filter is fixed per session (known gap unchanged).

### D9. The `/` menu source

`skillCommandSource(deps)` (`commands/skill-commands.ts`) with `deps = { skills(): readonly SessionSkill[]; onChange(listener) }`. Each skill with `userInvocable` becomes a `Command` `{ name, aliases: [], description, inputHint: argumentHint, input: 'optional', source: 'skills', whileBusy: 'queue', sendsAsMessage: true, available: () => ok }`. The chat view registers it with `skills()` = `skillsFor(selected agent of the conversation on screen, plugin.skills.snapshot().valid)` and calls the registry's rebuild on skill registry changes, on an agent switch and when the view shows another conversation. The menu already orders sources and tags rows (`SOURCE_TAGS.skills` = "Skill"), and `/help` already groups by source ("Skills"). One `autocompletion()` stays (AGENTS.md): only a source is added.

`commandAvailability` changes for `whileBusy: 'queue'`: available while busy (the message queue exists since chat-queue); the stale "queueing is not built yet" comment goes. No other source uses `queue` today.

### D10. Q1 — running `/name input` (**Accepted**)

Accepted by Christoph on 2026-12-10: option (a), "a" (23:44:27Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5KxwTcyMj56XKxm4y9Qpheg`), after the review's explanation (`cmsg_01JFeYtwwdns7gBVg3jASaW5PwA2oSh67yKNuyWe9os99q`): the `/name input` line comes first and the context blocks after it; a plain send of that prompt is the default, `commands.invoke` only the fallback if the probe shows a plain send does not run the skill.

**The fallback is in use** (APPLY-1, task 1.1 a, CLI 1.0.124): a plain `session.send` runs no skill in any shape (bare `/probe-echo hello`, `buildPrompt`'s and the command-first one: `readSkill` not called, no `skill.invoked`, the reply ignores the skill), while `rpc.commands.invoke` returns `agent-prompt` with the CLI's expanded skill prompt, and sending that with the context part appended runs the skill, with Edit's rewind points still matching. The plugin still builds the skill message command first (`buildCommandPrompt`) and shows the text as typed; the adapter runs the skill through `commands.invoke`, so Copilot receives the CLI's expanded skill prompt first and the context blocks after it, not the typed `/name input` line. Christoph's answer (a), command first and context after, holds under the fallback. The paragraph "Default" below records the plan as accepted.


**Default: the line is sent as an ordinary message.** `Command.sendsAsMessage` (new, optional) marks a command whose run is a message. `send-flow.ts` asks the runner first; for such a command the runner only logs (`Command run`, name, source `skills`, result `message`, duration 0; the input at debug as today) and returns it, and the send flow continues with its normal path: the selection chip is taken, the input clears, the text is queued while busy, and the turn sends the text as typed. The CLI resolves the slash command against the session's catalog and calls `readSkill`. **No port call** is added; the transcript's user block shows the text as typed (chat-session "The user's message keeps the text as typed"), and Edit and Regenerate work as for any message. Picked because the SDK says `readSkill` runs "when a user runs `/skill-name`" and the 2026-12-02 probe saw provider skills in the CLI's command list, and because every other path (queue, chips, edit rewind, link reminder, ADR 0034's `user.message` as typed) then needs nothing new.

**Fallback, if the probe (task 1.1, item a) shows a plain send does not run the skill:** the same send path, with `CopilotSession.send({ prompt, skill: { name, input } })`. Core sets `skill` when the message's first line starts with `/` and a listed skill's name; the SDK adapter then calls `session.rpc.commands.invoke({ name, input })` and, on `kind: 'agent-prompt'`, sends `result.prompt` followed by the context part of the command-first prompt; any other kind, or a rejection, fails the turn with "Copilot could not run the skill /name." (logged at error in the adapter, where the result is translated, with the name and the result kind). The user block still shows the text as typed; the CLI's `user.message` then holds the expanded prompt, and the probe checks that Edit's rewind points still match (ADR 0028). If neither path runs the skill, APPLY stops and reports (an UPDATE). This is the path in use (see above).

**Command first (vault-context exception).** `buildPrompt` puts the context blocks before `User question: <text>` (Context), so a skill message with the active-note chip on would reach the CLI starting with the framing line, not `/name`. A skill message's prompt therefore starts with the user's text as typed, and the context follows it: `buildCommandPrompt(items, userText)` in `src/core/vault-context/prompt.ts` returns `<text>\n\n<FRAMING_LINE>\n\n<blocks>` (no `User question:` label; the text alone when there is no item). `PreparedContext.build(userText, session, { commandFirst })` (`context.ts`) picks it. The send flow sets `commandFirst` when the turn's prompt is built, from the text itself: its first line, ignoring leading blank lines, starts with `/name` of a skill the conversation's `/` menu lists. Deciding it from the text at that moment means a queued message, a Regenerate and an edited message get the same order. The context items, their delivery, the labels and the sent-notes record are unchanged; only their place in the prompt moves. The vault-context spec gets the exception: ADDED "A message that runs a skill starts with its command", and the three requirements that put context ahead of the user's text (MODIFIED "The active note goes with a chat message", "The selection chip goes with the next message", "Note content is marked as content the user shared") name it. The probe (task 1.1, item a) sends both shapes, `buildPrompt`'s and the command-first one, and records which the CLI runs; if only `buildPrompt`'s runs the skill, the exception is dropped by an UPDATE. Neither shape runs it by a plain send (task 1.1 a); under the fallback the command-first prompt is split at its first line: the line goes to `commands.invoke`, the context part follows the CLI's expanded prompt, so the exception holds.

Failure reporting either way: a turn that fails shows the error as any failed turn (chat-session "A failed chat turn shows the error and stays final").

### D11. Settings and "New skill"

- **Skills section** (`customAgentsSkillsTabSection = { id: 'custom-agents-skills', heading: 'Skills', order: 247 }`, between "Agents" 245 and "Vault tools" 250), data in `skills/settings.ts`, renderer `src/ui/settings/skills-section.ts`, both registered in `main.ts`. It reads `plugin.skills.snapshot()` after a `section` pass and redraws on `onChange`. Rows: valid skill → link (label: the title, so a `SKILL.md` note shows its folder's name), `name`, description (one line, cut at 120 characters with "…"; the description is the user's own text and is shown, never logged), `argument-hint`, flags; invalid → link and reason; warnings `mod-warning`. One button, "New skill", call-to-action style (ADR 0014).
- **Agents section**: per valid agent one `kinetic-agent-skills` line, and a `mod-warning` line for unknown names (computed with `skillsFor` against the current skill snapshot; redrawn on skill registry changes too).
- **"New skill"** (command and button, same function as "New agent", `main.ts`): `newSkillNotePath(folder, exists)` → `<folder>/skills/New skill.md`, else `New skill 1.md`, …; creates the folders, writes `NEW_SKILL_TEMPLATE`, opens the note, logs info with the path; a failure logs error (folder, error) and shows a notice.

### D12. Q5 — texts, names, CSS, log lines (**Accepted**)

Accepted by Christoph on 2026-12-10 as proposed ("yes", 23:47:48Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5XAP5i2hQLsopCfQ3mh5Lyo`).


- **Reasons** (`skillReasonText`): `the note could not be read`; ``no `description` ``; `the description is longer than 1,024 characters`; `no usable name`; `the name is longer than 64 characters`; ``the name `2026-review` must start with a letter``; ``the name `help` is reserved for a plugin command``; ``the name `model` is reserved for a Copilot command``; ``the name `wiki-ingest` is taken by `` + link to the winner.
- **Agent reason** (renamed): ``the `kinetic-read` field is not a list of folders`` / ``…`kinetic-write`…`` (unchanged wording) and ``the `kinetic-skills` field is not a list of skill names``.
- **Section**: description "Skills defined as notes in `<folder>/skills/`, as `<name>.md` or a `<name>/SKILL.md` folder. Run one with `/name` in the chat. A selected agent's `kinetic-skills` limits the skills its conversation gets."; "No skill notes yet."; "`Kinetic/skills/` does not exist yet."; flags "not in the / menu" (`user-invocable: false`) and "not for the model" (`disable-model-invocation: true`); warnings "ignored: allowed-tools, hooks"; hint "input: [note]".
- **Agents section**: "skills: all skills" / "skills: wiki-ingest, lint-links" / "skills: none"; "unknown skills: nope (no valid skill by that name)"; `AGENTS_DESCRIPTION` gains "its skills" in the sentence on what a selected agent gets.
- **Template**:
  ```
  ---
  description: "What this skill does and when to use it."
  argument-hint: "[note]"
  user-invocable: true
  ---

  Describe the steps Copilot follows when the user runs this skill with /new-skill. The text after the command is its input.
  ```
- **CSS** (ADR 0040): `kinetic-skill-row`, `kinetic-skill-meta`, `kinetic-skill-flags`, `kinetic-agent-skills`.
- **Log lines**: see Log points.

### D13. ADR 0047 (Accepted)

[ADR 0047](../../../docs/adr/0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md): skills reach the CLI only through `skills.provider`, as data read through the vault port (never `skills.directories` or a descriptor `directory` into the vault); a session's skills are the selected agent's `kinetic-skills` ∩ the valid skills; the CLI's built-in skills are hidden in chat sessions; skill notes share ADR 0043's format rules (location, parser with fallback, validity with reasons, ignored fields); `kinetic-skills` is a Kinetic field that narrows (ADR 0046); a skill run is sent as a message whose first line is `/name input`, the context blocks after it (the vault-context exception, D10), `commands.invoke` only as the probed fallback. Constrains `skill-tool`, A5 and A6. Accepted by Christoph on 2026-12-10 with Q1 (a) folded in: "yes" (23:49:14Z, `cmsg_01JFeYtwwdns7gBVg3jASaW58hgLpSMam3sKPbcqbiLJbb`) to "Accept it?" (`cmsg_01JFeYtwwdns7gBVg3jASaW5WR24LKyRFUSP5vpN5Y3gaG`). Task 6.2 adds its README row and "Amended by 0047" on ADR 0043 and 0046.

## Libraries considered

None new. The YAML parser is Obsidian's `parseYaml` behind `VaultPort.frontmatter` (the adapter in `src/adapters/obsidian/`), which the agent parser already uses; reused. `metadataCache` is not used (it shows no frontmatter for YAML it rejects, the case the fallback exists for). Debounce: a plain timer in the session manager (the runtime manager already uses timers through its options), no lodash.

## Log points

| Source | Level | What | Redaction | Where |
|---|---|---|---|---|
| `custom-agents` | debug | `Skill notes reloaded` (trigger, changes event/path, valid, invalid) | paths only | `skills/registry.ts` pass |
| `custom-agents` | warn | `Skill note is invalid` (path, reason, name/winner) once per version | no description | `skills/registry.ts` |
| `custom-agents` | warn | `Skill note field ignored` (path, field) | field name only | `skills/registry.ts` |
| `custom-agents` | error | `Skill note could not be read` (path, error) on a pass | — | `skills/registry.ts` pass |
| `custom-agents` | debug | `Skill read` (name, length) | never the text | `SkillRegistry.read` |
| `custom-agents` | error | `Skill note could not be read for Copilot` (name, path, error) | — | `SkillRegistry.read` |
| `custom-agents` | error | `Skill provider call failed` (call, name, error) | — | `session-skills.ts` wrappers |
| `custom-agents` | warn | `Agent note is invalid` reason `bad-kinetic-field` (path, field) | no value | `custom-agents/registry.ts` (renamed reason) |
| `custom-agents` | warn | `Agent skill not found` (agent, skill) per unknown name at each session open | names only | `session-manager.ts` |
| `custom-agents` | info / error | `Skill note created` (path) / `Skill note could not be created` (folder, error) | — | `main.ts` "New skill" |
| `chat-session` | debug | `Session created` adds `skills` (names) | names only | `session-manager.ts:457` |
| `chat-session` | info | `Session resumed` adds `skills` (count) | count only | `session-manager.ts:298` |
| `chat-session` | debug | `Skills reloaded in sessions` (sessions, cause) | — | `session-manager.ts` |
| `chat-session` | warn | `Skills reload failed` (conversation, session, error) | — | `session-manager.ts` |
| `chat-commands` | info | `Command run` with source `skills`, result `message` | never the input (debug `Command input` as today) | `command-runner.ts` |
| `runtime-connection` | error | `Skill provider callback threw` (call) — defensive only | — | `copilot-runtime.ts` |
| `chat-session` | error | (fallback only) `Skill command failed` (name, kind) | — | `src/adapters/sdk/session.ts` |

Source: `custom-agents`, not a new `skills` source: log sources are capability names (ADR 0015, `openspec/config.yaml`), and skill notes belong to `custom-agents`. Session lines stay in `chat-session`, where they are today.

## Evidence (tests first)

| Requirement touched | Today | Planned | Test |
|---|---|---|---|
| Unknown agent fields warn and are ignored | `agent-note.ts:145` | `agent-note.ts` with `note-fields.ts` | `tests/custom-agents-parser.test.cjs` (exists; baseline for `skills` and `kinetic-skills` today: both `field-ignored`) |
| Invalid agent notes never reach Copilot | `validity.ts:86`, `registry.ts:84` | `validity.ts` (`bad-kinetic-field`) | `tests/custom-agents-validity.test.cjs`, `tests/custom-agents-registry.test.cjs` (exist; baseline: `bad-folder-field` reason and text) |
| The Agents section lists notes with reasons | `src/ui/settings/agents-section.ts`, `custom-agents/settings.ts:57` | + skills line | `tests/settings-tab.test.cjs` (exists) |
| `/` menu ordering and tags across sources | `commands/registry.ts:119`, `plugin-commands.ts:28` | + `skill-commands.ts` | `tests/command-registry.test.cjs`, `tests/command-menu.test.cjs` (exist; add a baseline with a fake `skills` source) |
| A non-`run` command is refused while busy | `commands/registry.ts:74` | `queue` available while busy | `tests/command-registry.test.cjs` (baseline first) |
| An unknown `/x` is not sent | `command-runner.ts:56` | unchanged | `tests/send-flow.test.cjs` (exists) |
| Session options on create and resume (agents, instructions) | `session-manager.ts:410`, `copilot-runtime.ts:589`, `:606` | + `skills` | `tests/chat-session-manager.test.cjs`, `tests/sdk-copilot-runtime.test.cjs` (exist; baseline: no `skills` key today) |
| The Kinetic folder is hidden from the vault tools | `vault-tools/scope.ts:286` | unchanged | `tests/vault-scope.test.cjs` (add a case for `Kinetic/skills/…`) |
| The CLI's `~/.copilot/` agents and skills stay out | — (CLI behaviour) | + built-ins hidden | `tests-integration/user-config-probe.test.cjs` (exists; extended in task 1.1) |
| The user's message keeps the text as typed | `send-flow.ts:224` | unchanged for skills | `tests/send-flow.test.cjs` (add a skill case) |
| Context items come ahead of the user's text | `prompt.ts:56` (`buildPrompt`), `context.ts:65` | + `buildCommandPrompt`, `build(…, { commandFirst })` for a skill message | `tests/vault-context-items.test.cjs` (exists; covers `buildPrompt` today) |

## Risks / Trade-offs

- [`skills.provider`, `skills.reload` and `commands.invoke` are experimental] → one opt-in integration test (`tests-integration/vault-skills.test.cjs`) covers them and joins the AGENTS.md re-check list; a failed reload or provider call is logged and leaves the session usable.
- [A plain send of `/name input` might not run the skill] → probe first; the fallback (D10) keeps core and UI the same; neither path → stop. The probe showed it does not; the fallback is in use.
- [Context after the command line changes the prompt's shape for skill messages only] → the framing line still marks the blocks as note content; the probe checks that the CLI runs the skill with the blocks after it.
- [`includedBuiltinSkills: []` may not apply in `coding-agent` mode] → probe; `disabledSkills` fallback with a re-checked constant. The fallback is in use: on CLI 1.0.124 the empty list hangs later turns after a session closed without a turn (D7).
- [One invalid descriptor might fail the whole catalog] → the plugin validates the spec's limits before listing (D4); the probe lists a skill at the limits.
- [A skill is prompt injection by design (downloaded text)] → nothing in it widens tools or folders (`allowed-tools` and `hooks` ignored, every call through the broker); scripts never run; trust on/off is A6.
- [A skill's description is the user's text and shows in the settings tab] → shown, never logged.
- [A skill run is a message, so a skill named like a later CLI command could change meaning] → reserved names re-checked with the probe.
- [Renaming `bad-folder-field` to `bad-kinetic-field`] → internal only; the fallback reason a conversation stores is not persisted (`resolveSelection` computes it), and the stored agent name is unchanged.

## Migration Plan

No setting, no migration, `SETTINGS_VERSION` unchanged. Release-worthy: gate V cuts `0.7.0-beta.N` from the branch; ARCHIVE bumps to `0.7.0`. Rollback: revert the PR; skill notes stay in the vault as ordinary notes.

## Open Questions

None. D2, D3, D8, D10 and D12 and ADR 0047 were accepted at gate P (2026-12-10, see each decision). The probe (task 1.1) settled D10 on its `commands.invoke` fallback; VERIFY-1 (task 7.2) settled D7 on its `disabledSkills` fallback.
