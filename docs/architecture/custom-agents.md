# Custom agents

Sub-agents, instruction notes, agent notes and skill notes, and the Kinetic folder they live in. What it does: [spec](../../openspec/specs/custom-agents/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Plugin sub-agents

- **Plugin sub-agents** ([ADR 0024](../adr/0024-agents-skills-and-instructions-reach-the-cli-as-data.md)):
  - `SessionOptions.agents` (core `AgentDefinition`s: name, display name, description, prompt, an explicit tool list) and `SessionOptions.hiddenBuiltinAgents`.
  - `ChatSessionManager` asks its `agents` provider (`plugin.vaultTools.agents()`: the Notes Explorer in every chat session) per new chat session and always hides `CHAT_HIDDEN_BUILTIN_AGENTS` (`explore`, which has no tool the chat filter offers).
  - The SDK adapter maps them to `agents.definitions` and `agents.excludedBuiltinAgents` for chat sessions only, each left out when empty.
  - `infer` is `true` unless the agent sets it, and `model` is passed only when the agent has one ([ADR 0044](../adr/0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md)). The Notes Explorer sets neither, so it runs on the chat's model.
  - The session's tool filter also limits a sub-agent's tool list (the CLI enforces it; `tests-integration/tool-permissions.test.cjs` re-checks it).
  - "Session created" logs the agent names and hidden built-ins at debug, never prompts.

## Source files

### `src/core/chat-session/instruction-notes.ts`

- instruction-notes ([ADR 0042](../adr/0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md), [ADR 0024](../adr/0024-agents-skills-and-instructions-reach-the-cli-as-data.md)):
  - `readInstructionNotes(vault, kineticFolder, { log?, toolsCanRead })` reads the root `AGENTS` note (else a root note of that name in another case), then every Markdown note in `<Kinetic folder>/instructions/` and below in code-point order, through the `VaultPort`.
- Frontmatter is stripped and the text trimmed; an empty note has status `empty`.
- All notes share one budget, `INSTRUCTIONS_BUDGET` (24,000 characters, counted as they reach Copilot: intro line, `## [[link]]` headings and texts); a note that does not fit is `left-out` whole and later notes are still tried; a read that throws is `unreadable`.
- The result is `InstructionNotes { text, notes, used, agentText?, agentPaths?, otherAgents? }`; it never rejects, and a preview read (no `log`) logs nothing.
- instruction-applies-to ([ADR 0044](../adr/0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md), [ADR 0047](../adr/0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md) as the pattern):
  - `instruction-agents.ts` reads `kinetic-agents` (`noteAgentsOf`: `all`, `invalid` or a list of kebab names; a broken frontmatter with a top-level `kinetic-agents` line is `invalid`, never widens) and matches a name (`appliesTo`); pure.
  - `readInstructionCandidates` reads every note once; `instructionSet(candidates, { agent, validAgents, … })` picks the notes for `chat` or a note agent and fills the budget on the whole set (a part's intro counts once for each part).
  - For a note agent the kept notes that name it go to `agentText` (appended to its agent definition's prompt, so a delegated agent gets them too); `text` (organizationText) holds `AGENTS`, the notes without the property and, for Chat, the notes that name `Chat`.
  - `readInstructionSets` gives the selected agent's set and one per valid note agent from one read, and logs the warnings (unknown name, invalid value, the property on `AGENTS`) once per read; `instruction-overview.ts` builds the section's note lines and one budget line per distinct set.
  - A delegated agent gets neither `AGENTS` nor the notes without the property (the CLI passes no organizationText to sub-agents).
- `instructionsLeftOutNoticeParts(notes)` is the notice.
- `plugin.instructionSets()`, `plugin.previewInstructionNotes(agent)` and `plugin.previewInstructionOverview()` in `main.ts` bind it for the chat views (`ChatViewHost`) and the settings section.
- The SDK adapter maps the text to `instructions.organizationText` for chat sessions only, on create and resume.
- `ChatSessionManager` keeps each open session's note list (`instructionNotesOf(threadId)`), calls `onInstructionsLeftOut` and `onInstructionNotes` once per created or resumed session, and logs `instructionNotes: [{ path, size, status }]` in "Session created".

### `src/core/chat-session/instruction-changes.ts`, `src/core/chat-session/instructions-view.ts`

- `InstructionChanges`: one record per open session (the notes it got) and the markers `changed`, `added`, `removed` that the vault watcher reported since; paths only, never text; `begin`/`end` from the session manager, `changesOf`, `onChange` (a session's markers changed) and `onBatch` (any watched change, for the preview).
- `instructionsView(source, notes, changes)` is the value of the chat's row.

### `src/ui/chat/instructions-row.ts`

- instruction-notes: `InstructionsRow` under the chat header, "Instructions:" and each note as a link with its shortest label; a left-out or unreadable note is marked with a tooltip, a note changed since the session started gets a marker.
- The preview is read for the conversation's selected agent and again after a switch, a fallback and an agent-note change.
- The chat view draws it from the open session's notes and `InstructionChanges`, else from a preview read taken on view open, conversation switch, a watcher batch and a "Kinetic folder" change only.

### `src/core/custom-agents/`

- custom-agents ([ADR 0043](../adr/0043-agent-notes-format-validity-and-tool-names.md), [ADR 0024](../adr/0024-agents-skills-and-instructions-reach-the-cli-as-data.md)): notes in `<Kinetic folder>/agents/` become sub-agents of chat sessions.
- `paths.ts` (`agentsFolderOf`, `isAgentPath`, `agentTitleOf`, `newAgentNotePath`)
- `agent-note.ts` (`parseAgentNote`: YAML through `VaultPort.frontmatter(text)`, else the flat fallback)
- `validity.ts`:
  - `ValidAgentNote` carries the note's Kinetic fields ([ADR 0046](../adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)): the `kinetic-read`/`kinetic-write` folder lists, `kinetic-skills` ([ADR 0047](../adr/0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md)) and `kinetic-search` (agent-search-scopes), which names Latent search scopes and travels with the selected agent (`PickableAgent.search`, `AgentFolderEntries.search`) into its own tool set
  - a Kinetic field of another type is `bad-kinetic-field`
  - `CLI_BUILTIN_AGENT_NAMES` and the reserved `notes-explorer`, the validity reasons, and `resolveAgents`, which settles name clashes
- `registry.ts`:
  - `AgentRegistry`: reads the folder on load, on a "Kinetic folder" change, when the model catalog arrives, when the settings section is shown and on every watcher batch, as the second `VaultWatchPort` subscriber after the instruction notes
  - one pass at a time with one queued, a per-note FNV-1a hash so unchanged notes are not parsed again, `settled()` for a session to wait on known passes, `onChange()`
  - log source `custom-agents`
- `template.ts` (`NEW_AGENT_TEMPLATE`)
- `settings.ts` (tab section "Agents" and its texts).
- The Copilot tool names of a note go through `core/vault-tools/agent-tool-map.ts` (`mapAgentTools`) and nowhere else.
- `ChatSessionManager` waits for `agentsSettled`, then intersects every agent's tools with the session's plugin tools plus the built-in tools (`limitAgentTools`); the SDK adapter maps `model` as a preference and `infer` to the SDK's `CustomAgentConfig`.
- `selection.ts` (agent-picker, [ADR 0044](../adr/0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md)):
  - `CHAT_AGENT_NAME` (`chat`), `pickableAgents`, `resolveSelection` (falls back to Chat), `agentModel` (the model that locks the picker) and `switchAgent`.
- `folders-line.ts` (`agentFoldersLine`, agent-folders-hint): the one line that tells a selected note agent its effective `kinetic-read`/`kinetic-write` folders; `ChatSessionManager.sessionOptions` appends it to that agent's prompt only, from `VaultTools.agentFolders`, when a session is created or resumed.
- The selection reaches the session as `SessionOptions.selectedAgent` (new session: `agents.selected`; resume: the adapter calls `rpc.agent.select`) and `deselectAgent` (a Chat resume after a note agent, marked by `ChatThread.agentSession`).
- The agent button (`src/ui/chat/agent-picker.ts`) sits in the model row; `/agent [name]` completes its argument through `Command.argumentCompletions` in the one input completion.
- The section (`src/ui/settings/agents-section.ts`) lists valid and invalid notes with their reasons and holds the one button "New agent" (`plugin.newAgentNote()`, also the command `new-agent`).

### `src/core/skills/`

- vault-skills ([ADR 0047](../adr/0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md)): notes in `<Kinetic folder>/skills/` (`<name>.md` or `<name>/SKILL.md`) become the skills of chat sessions.
- `paths.ts` (which paths are skills, titles, `newSkillNotePath`)
- `skill-note.ts` (`parseSkillNote`)
- `validity.ts` (reasons, name settling, the reserved plugin and CLI command names)
- `registry.ts` (`SkillRegistry`, `plugin.skills`: the only reader of the folder; passes like the agent registry; `read(name)` reads the note's text live)
- `session-skills.ts` (`skillsFor`, the selected agent's skills; `sessionSkills` is the session's `SessionOptions.skills` list and read)
- `template.ts` ("New skill")
- `settings.ts` (tab section "Skills").
- `ChatSessionManager` waits for the registry before a session opens, reloads the open sessions' skills 500 ms after a change (a running turn's session when the turn ends).
- The transcript shows a load by the model as a compact row (`core/chat/transcript/skill-row.ts`: only the skill's name is kept; `ToolView` links the name to the skill note), and `skill.invoked` is only logged.
- The section is `src/ui/settings/skills-section.ts`.

### `src/core/kinetic-folder/`

- the "Kinetic folder" setting (`settings.ts`: key `kineticFolder`, default `Kinetic`, tab section `plugin-settings`) and `folder.ts`:
  - `effectiveKineticFolder(raw, ctx)` checks the typed value with the vault tools' own location rules (`checkLocation`) and gives the folder, or the default with the reason (`empty`, `vault root`, `outside the vault`, `config folder`, `.trash`)
- `KineticFolder` reads it live and warns once per distinct invalid value
- `instructionsFolderOf`, `newInstructionsNotePath`.
- `note-fields.ts` holds the frontmatter helpers the agent and skill parsers share.
- Custom agents (`agents/`), skills (`skills/`) and agent scopes read the same setting.

### `src/core/ports/vault-watch.ts`, `src/adapters/obsidian/vault-watcher.ts`

- `VaultWatchPort.watch(filter, listener)`: debounced batches (300 ms) of Markdown `create`/`modify`/`delete`/`rename` events, one watcher with a filter per subscriber; `ObsidianVaultWatcher` registers on `app.vault` through the plugin.
- The instruction notes are its first subscriber; later changes (agents, skills) add filters instead of a second watcher.
