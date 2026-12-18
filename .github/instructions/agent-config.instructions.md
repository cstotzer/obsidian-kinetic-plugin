---
applyTo: "src/core/kinetic-folder/**,src/core/custom-agents/**,src/core/skills/**,src/core/chat-session/**,src/core/vault-tools/agent-tool-map.ts,src/core/vault-tools/scope.ts,src/ui/chat/agent-picker.ts,src/ui/settings/agents-section.ts,src/ui/settings/skills-section.ts,src/ui/settings/kinetic-folder-section.ts"
paths:
  - "src/core/kinetic-folder/**"
  - "src/core/custom-agents/**"
  - "src/core/skills/**"
  - "src/core/chat-session/**"
  - "src/core/vault-tools/agent-tool-map.ts"
  - "src/core/vault-tools/scope.ts"
  - "src/ui/chat/agent-picker.ts"
  - "src/ui/settings/agents-section.ts"
  - "src/ui/settings/skills-section.ts"
  - "src/ui/settings/kinetic-folder-section.ts"
---

# Kinetic folder, agents and skills

- **Kinetic folder:** the setting "Kinetic folder" (default `Kinetic`, `src/core/kinetic-folder/`) holds the user's agent configuration (instruction notes in `<folder>/instructions/`, agent notes in `<folder>/agents/`; skills later). The vault tools and the picker cannot see it (scope rule `kinetic folder`) and the chip of an open note there marks it not readable, unless an "Allowed folders" entry opens part of it; the plugin's own reads go through the vault port ([ADR 0042](../../docs/adr/0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md)). New capabilities that read it use `plugin.kineticFolder()` and the `VaultWatchPort`, never their own folder setting or watcher.
- **Custom agents:** notes in `<Kinetic folder>/agents/` reach sessions only through `plugin.agents` (`AgentRegistry`, `src/core/custom-agents/`), never by reading the folder in a new place. A Copilot tool name becomes a plugin tool only through `mapAgentTools` (`src/core/vault-tools/agent-tool-map.ts`); never pass `tools: null`, and the session's tools stay the ceiling (`limitAgentTools`). New CLI built-in sub-agent names go on `CLI_BUILTIN_AGENT_NAMES` (`validity.ts`), and the reserved names are not usable by a note ([ADR 0043](../../docs/adr/0043-agent-notes-format-validity-and-tool-names.md)). A conversation's selected agent ("Chat" = `chat`, reserved, or a note agent) goes through `src/core/custom-agents/selection.ts` (`resolveSelection`, `switchAgent`) and reaches a session as `SessionOptions.selectedAgent` / `deselectAgent`; a switch closes the session ([ADR 0044](../../docs/adr/0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md)). The selected agent's `kinetic-read`/`kinetic-write` folders and tool list narrow the session's scope; Kinetic's own fields take the `kinetic-` prefix and never reach Copilot, and a new vault tool checks the session's scope, never the global one directly ([ADR 0046](../../docs/adr/0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md)). Skill notes in `<Kinetic folder>/skills/` reach sessions only through `plugin.skills` (`SkillRegistry`) and the provider, never `skills.directories` or a descriptor `directory`; `kinetic-skills` narrows a selected agent's skills, and the CLI's built-in skills stay hidden ([ADR 0047](../../docs/adr/0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md)).
- **Instruction notes per agent:** `kinetic-agents` on an instruction note narrows it to agents (`src/core/chat-session/instruction-agents.ts`); a value that cannot be read never widens (the note reaches no session). The session reads the notes after the agent is resolved, so a fall back to Chat gets Chat's set; a note agent's own notes travel in its agent definition, `AGENTS` and the unscoped notes only in `organizationText` (a delegated agent gets neither).
