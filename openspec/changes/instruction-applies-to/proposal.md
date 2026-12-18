# Proposal: instruction-applies-to

## Why

Christoph keeps several Kinetic wikis in one vault (data platform, tech, closing), each with its own instruction notes and its own curator and linter agents. Today every note in `<Kinetic folder>/instructions/` reaches every chat session, whatever agent is selected. Together the notes pass the 24,000-character budget, so notes are left out, and each agent reads rules meant for another wiki (issue kinetic-changes #93).

A wiki's notes are only needed by that wiki's agents. A switch of the agent already opens the session again with the current configuration (ADR 0044), and the selected agent already limits the session's skills with `kinetic-skills` (ADR 0047). Instruction notes can follow the selected agent the same way.

Earlier work: A13 `instruction-notes-apply-to` (PM drafts, picks accepted 2026-12-09, not briefed) scopes notes **by note path** with Copilot's `applyTo`. This change scopes **by agent** and does not take the name `applyTo`; the two can live side by side.

## What Changes

- **A new property `kinetic-agents` on an instruction note** (pick 1a): a list of agent names, or one text as one name. `Chat` stands for plain chat. A note without the property applies to every agent and to Chat, as today.
- **Matching** as `kinetic-skills` matches skill names: each name is kebab-cased (`Wiki curator` is `wiki-curator`) and compared with the agent's name as the picker uses it (design.md, Q1).
- **Plain Chat** (pick 2a) gets only notes without the property and notes that list `Chat`.
- **A session gets only the notes for its selected agent.** The budget, the order, whole notes only and the left-out notice work on that set, as A8 has them. A switch of the agent, or a fallback to Chat, brings the other agent's set at the next create or resume.
- **The root `AGENTS` note** stays vault-wide; `kinetic-agents` on it is ignored, with a warning in the section and the log (Q2).
- **Unknown and invalid values:** a name that matches no valid agent is a warning, and the note still applies to the names that match. A value that is neither text nor a list of texts, and a property that cannot be read because the frontmatter does not parse, make the note reach no session, shown as invalid. An empty list reaches no session, as `kinetic-skills: []` gives no skills.
- **The chat's "Instructions:" row** (pick 4a) lists only the notes of the conversation's set. Without an open session it shows what a new session with the selected agent would get, and it reads again when the agent changes.
- **The Kinetic folder section** (pick 4a) shows each note's agents (or "all agents"), and one budget line per set: Chat first, then each valid agent whose set differs; agents with the same set as another share its line (Q5). A set over the budget names its left-out notes.
- **Changes while a session is open:** an edit of a note of the session's set, its property included, marks it changed in the row, as any edit does today. A note outside the set gets no marker when it is edited (Q6).
- **A note agent's own notes travel with it** (pick 11a): the notes that name a note agent are appended to its agent definition's prompt, so it gets them when selected and when started by delegation. The session's instructions hold `AGENTS`, the notes without the property and, for Chat, the notes that name `Chat`. The budget stays per set. A delegated agent gets only its own notes, not `AGENTS` or the shared notes, because the CLI does not pass the session's instructions to sub-agents (probe in design.md). A note shared by several wikis' agents travels with each agent it lists (pick 12c); the spec, the section text and the README say so.
- **README** (Kinetic folder): how to give each wiki's agents their own notes, and how to share one note between several wikis' agents (list each agent, or leave the property out, and then plain Chat gets it too).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `custom-agents`: new requirements: "An instruction note can name the agents it is for", "A session gets the instruction notes of its selected agent", "A note agent's notes travel with the agent", "An unknown or invalid kinetic-agents is shown and never widens", "kinetic-agents is logged by path and name, never by text".
- `chat-session`: changed: "Notes in the instructions folder give every chat further instructions" (the notes of the selected agent), "Instruction notes share one budget of 24,000 characters, whole notes only" (per set), "The chat shows which instruction notes the conversation got" (the preview follows the selected agent), "The row marks instruction notes changed since the session started" (notes outside the set).
- `plugin-settings`: changed: "The Kinetic folder section lists the instruction notes" (each note shows its agents); new: "The Kinetic folder section shows each set of instruction notes" (agents, warnings, one budget line per set, the delegation sentence).

Checked, not changed: "A note named AGENTS at the vault root gives every chat its instructions" (still every chat), "Only chat sessions get the instructions note", "The instructions note is an ordinary note", "Instruction notes are logged by path and size, never by text" (the existing lines stay; the new ones are in custom-agents), "A conversation has one selected agent", "Switching the agent keeps the conversation" (it already brings the current configuration), "A selected agent that is gone falls back to \"Chat\"", "A selected agent's kinetic-skills limits the session's skills" (the pattern followed), "Selecting an agent is logged by name".

Settings (`plugin-settings`): none added or changed; the section only shows more. Log output (`diagnostics-logging`): three new `chat-session` warn lines and one new field in the debug line "Session created"; no rule changed.

## Out of scope

- Folder or path matching: A13 `instruction-notes-apply-to` (pick 3a).
- A property on the agent note (`kinetic-instructions`) as a second way.
- `AGENTS` and the notes for all agents for a delegated agent (design.md D8, pick 12c: designed behaviour; a shared note lists each agent it is for).
- A larger or configurable budget.

## Known gaps

- Fixes none in the register.
- Finds none from the plan. A delegated agent gets neither `AGENTS` nor the notes for all agents, today as after this change (UPDATE-1's probe); with pick 12c this is designed behaviour, stated in the spec, the section and the README, and no gap is filed.

## Impact

- `src/core/chat-session/instruction-notes.ts` (read once, then a set per agent), `src/core/kinetic-folder/note-fields.ts` (reused), a new pure matcher in `src/core/chat-session/instruction-agents.ts`, `session-manager.ts` (the agent is resolved before the instructions are read; each agent's notes appended to its prompt), `instruction-changes.ts` (the record holds the set), `src/ui/chat/chat-view.ts` (preview with the selected agent), `src/ui/settings/kinetic-folder-section.ts`, `main.ts` (wiring).
- Tests in `tests/`, two cases in `tests-integration/vault-instructions.test.cjs` (a switch, a delegation).
- No new dependency, no setting, no migration. Release-worthy (`main.js`): a feature, the next minor.
