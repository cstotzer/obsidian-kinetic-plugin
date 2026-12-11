# Proposal: vault-skills

## Why

The wiki setup (wiki requirement K-4, phase W2) runs its jobs as reusable instructions: `wiki-ingest` turns a raw note into wiki pages, a lint pass checks links. Today such instructions must be pasted into the chat each time or written into an agent's prompt. Copilot's answer is skills (VS Code deprecates prompt files in favour of them), and people download skill folders they do not want to edit. Kinetic already keeps agents and instructions as notes in the Kinetic folder (0.2.0 to 0.6.0); skills are the third piece. An agent should see only the skills meant for it, so the wiki curator gets `wiki-ingest` and a general chat does not get the curator's internals.

This is the first change of phase W2's skills track. `skill-tool` (the model loads a skill itself and the chat shows which), A5 (the header card) and A6 (import) build on it. Until `skill-tool`, a skill runs only when the user types `/name`.

## What Changes

- **Skill notes** in `<Kinetic folder>/skills/`: a `<name>.md` note, or a `<name>/SKILL.md` folder dropped in unchanged (Kinetic never writes into such a folder). The name comes from the note's title or the folder's name; `name` in the frontmatter overrides it; the name is kebab-cased as agent names are.
- Read through the vault port, strict YAML first, then a fallback that reads only the top-level `name:` and `description:` lines (folded lines included), so a downloaded skill whose YAML Obsidian rejects still loads. Known fields: `name`, `description`, `argument-hint`, `user-invocable`, `disable-model-invocation`; every other field (`allowed-tools`, `hooks`, `metadata`, …) is ignored with a warning and never widens anything.
- A skill note with no description, a description over 1,024 characters, a name that is empty or over 64 characters, a name or alias reserved by a plugin `/` command or a Copilot CLI command, or a name taken by a skill earlier in path order is **invalid with its reason** and never reaches Copilot.
- Valid skills reach chat sessions through the SDK's `skills.provider` (experimental), on create and on resume: `listSkills` gives name, description, argument hint and the two flags; `readSkill` reads the note live and returns its body without frontmatter, so an edit applies to the next run. A change in the skills folder (or of "Kinetic folder") calls `skills.reload()` on every open chat session, debounced. The skill's `directory` is never set, so the CLI gets no path into the vault.
- **The CLI's built-in skills are hidden** in chat sessions (fixes a known gap).
- **Per-agent skills:** an agent note's new Kinetic field `kinetic-skills` (a list of names, or one text as one name) limits the session's skills to those names while that agent is selected. No field, and "Chat", give all valid skills; `[]` gives none; a name that matches no valid skill is a warning, the agent stays valid; a value of the wrong type makes the agent invalid. Sub-agents of the session see the session's list. Copilot's own `skills` field (preload) is still ignored with a warning.
- **The `/` menu** gets a skills source with the tag "Skill": the conversation's skills, without those with `user-invocable: false`, with their argument hint. Sending `/name input` sends the line as a message: the user block shows `/name input`, context chips go along, and while a reply runs it waits in the queue like a message. Such a message's prompt starts with the `/name input` line and the context blocks follow it (an exception to vault-context's "context ahead of the user's text"), so the CLI reads the skill's command first. A signed-in probe (first task) checks that a plain send runs it; `commands.invoke` is the fallback only if it does not. The probe showed a plain send runs no skill on CLI 1.0.124, so the skill runs through `commands.invoke`: Copilot receives the CLI's expanded skill prompt first and the context blocks after it.
- **Settings:** a new "Skills" section after "Agents" lists valid skills (link, name, description, flags) and invalid ones with reasons and warnings; the Agents section shows each agent's skills ("all skills", the names, or "none") and unknown names as a warning. The command and section button **"New skill"** creates `<Kinetic folder>/skills/New skill.md` from a template Obsidian shows as valid properties, and opens it.
- Log lines name skills, agents and paths, never skill text or command input (source `custom-agents`).
- **ADR 0047** (Accepted at gate P): skills reach the CLI only through the provider, read as data through the vault port; a session's skills are the selected agent's; the CLI's built-in skills are hidden; a skill run is a message whose first line is `/name input`, the context blocks after it (run through `commands.invoke`, the probed fallback). Amends ADR 0043 (skill notes share the agent notes' format rules) and ADR 0046 (`kinetic-skills` is a Kinetic field that narrows, never widens).

No new setting, no migration, no new library.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `custom-agents`: skill notes (location, format, validity, sessions, built-ins hidden, the Skills section, "New skill", logging); the agent note's `kinetic-skills` field and the invalid reason for a Kinetic field of the wrong type; the Agents section shows each agent's skills.
- `chat-commands`: skills appear in the `/` menu; `/name input` of a skill is sent as a message, also while a reply runs.
- `plugin-settings`: the settings tab's fixed section order gains "Skills" after "Agents".
- `vault-context`: a message that runs a skill starts with the user's text, and its context items follow it.

Settings (`plugin-settings`): no setting is added or changed; one section is added. Log output (`diagnostics-logging`): new `custom-agents` lines for skill notes, the session's skills, `readSkill`, reloads and provider errors; the `chat-session` session lines add the skills (design.md, Log points). No new log source.

## Out of scope

- The model loading a skill itself, the `skill` built-in in the chat filter and a "loaded skill" line in the chat (`skill-tool`, next).
- The header card in the editor (A5).
- "Import skill…", the read-only card for downloaded skills, bundled reference files readable by the model, trust on/off per skill (A6; agent-config picks 6–8 still open).
- Scripts in a skill folder (never run; the chat has no shell tool).
- Preloading skills into an agent (Copilot's `skills` field).
- Per-agent skills for an agent reached by delegation (wiki decision 11: sub-agents see the session's list).
- The Copilot CLI's own `/` commands as a menu source (`slash-cli-commands`).
- A setting for the skills folder (it is `<Kinetic folder>/skills/`).

## Known gaps

- **Fixes:** "The Copilot CLI's built-in skills (`customize-cloud-agent`, `github-pr-media`, `pr-stack` on CLI 1.0.123) are listed in plugin chat sessions" (custom-agents; assigned to A2, pick 4) → fixed (vault-skills).
- **Finds, open:** "The model can't load a skill itself": until `skill-tool`, a skill runs only by `/name`; the `skill` built-in is not in the chat filter.
- **Unchanged, open:** "An open conversation keeps the agents it started with" (custom-agents, chat-session): an edited `kinetic-skills` reaches the next created or resumed session, as an agent's other fields do. Skill notes themselves are live (reload).
- APPLY and VERIFY add any further finds to tasks.md.

## Impact

- New `src/core/skills/` (skill notes: paths, parser, validity, registry, the session's list, template, section texts); shared frontmatter helpers move from `src/core/custom-agents/agent-note.ts` to `src/core/kinetic-folder/note-fields.ts`.
- `src/core/custom-agents/` (`agent-note.ts`, `validity.ts`, `settings.ts`): `kinetic-skills`, its invalid reason, the Agents section texts.
- `src/core/ports/copilot-runtime.ts` (`SessionOptions.skills`), `src/core/ports/copilot-session.ts` (`reloadSkills`), `src/core/chat-session/session-manager.ts` (the session's skills, reload on change, session lines).
- `src/adapters/sdk/copilot-runtime.ts` and `session.ts`: the provider mapping, hidden built-ins, `skills.reload()`.
- `src/core/vault-context/` (`prompt.ts`, `context.ts`): the command-first prompt of a skill message.
- `src/core/commands/` (new `skill-commands.ts`, `registry.ts` queueing), `src/ui/chat/` (`chat-view.ts`, `command-runner.ts`, `send-flow.ts`).
- `src/ui/settings/` (new `skills-section.ts`, `agents-section.ts`, `context.ts`), `src/main.ts` (`plugin.skills`, "New skill", the section), `styles.css` (`kinetic-` classes).
- Tests in `tests/`; new opt-in `tests-integration/vault-skills.test.cjs`.
- Docs: ADR 0047 (new, Accepted at gate P), `docs/architecture.md`, `AGENTS.md`.
- Release-worthy (changes `main.js`): feature → 0.7.0 at ARCHIVE.
