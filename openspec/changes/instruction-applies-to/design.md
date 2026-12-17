# Design: instruction-applies-to

## Context

See proposal.md (Why). Today `readInstructionNotes` (`src/core/chat-session/instruction-notes.ts:81`) reads the root `AGENTS` note and every Markdown note in `<Kinetic folder>/instructions/`, in code-point path order, and fills one budget of 24,000 characters. `ChatSessionManager.openSession` reads them before it resolves the conversation's agent (`session-manager.ts:377` before `:385`), so the read cannot know the agent. The chat's row draws the session's notes or a preview read without an agent (`chat-view.ts:516`), and the Kinetic folder section draws the same preview with one budget line (`kinetic-folder-section.ts:80`). The watcher marks notes the session "got" (`instruction-changes.ts:116`).

The selected agent already narrows the session's skills: `kinetic-skills` is read with `nameListField` (`src/core/kinetic-folder/note-fields.ts:67`), kebab-cased (`agent-note.ts:163`) and matched against skill names (ADR 0047). This change follows that pattern for instruction notes.

### Probe results

Run on 2026-12-17 by this PROPOSE in the dev Obsidian (1.15.1), dev vault `data-engineering-wiki-main`, through the plugin's own `vaultPort.frontmatter` (the path agent notes use) and Obsidian's `fileManager.processFrontMatter` (the path the Properties panel uses), on one throwaway note that was moved to the trash afterwards. No product code.

| Frontmatter | `vaultPort.frontmatter` gives |
| --- | --- |
| `kinetic-agents: Chat` | the text `"Chat"` |
| `kinetic-agents: [Wiki curator, Chat]` | the list `["Wiki curator", "Chat"]` |
| block list `- Wiki curator` / `- chat` | the list `["Wiki curator", "chat"]` |
| `kinetic-agents:` (no value) | `null` |
| `kinetic-agents: []` | the empty list |
| `kinetic-agents: 3` | the number `3` |
| `kinetic-agents: [a, 3]` | a list with a number |
| `kinetic-agents: [a, b` (YAML broken) | `error`, with the raw text |

| Written with `processFrontMatter` | Saved as |
| --- | --- |
| `[]` | `kinetic-agents: []` |
| `["Wiki curator"]` | a block list with one item |
| `"Wiki curator"` | `kinetic-agents: Wiki curator` |

What this settles: `nameListField` already gives the right three outcomes (absent or `null`, a list of names, `wrong`), so no new reader is needed (Q4). A value without anything after the colon is "no property", as for `kinetic-skills`. A broken frontmatter needs its own rule (D4). A frontmatter-only edit is an ordinary file save, so the watcher's `modify` covers it (D6).

## Goals / Non-Goals

**Goals:** a note names the agents it is for; a session's notes, budget, row and notice follow its selected agent; the section shows every set; no note reaches an agent it does not name because of a typo or a broken value.

**Non-goals:** path matching (A13), a property on the agent note, sub-agents with their own set, a different budget.

## Decisions

### Accepted (Christoph)

Christoph, 2026-12-17 22:32 UTC (`cmsg_01JFeYtwwdns7gBVg3jASaW57wEBP9U2jdoVEe7LUpXPzo`): "picks ok".

- **Pick 1a:** the property is `kinetic-agents` on the instruction note (a list, or one text as one name; `Chat` for plain chat).
- **Pick 2a:** plain Chat gets notes without the property, plus notes that list `Chat`.
- **Pick 3a:** no folder patterns; path matching stays with A13.
- **Pick 4a:** the row lists only the conversation's notes; the section shows each note's agents and one budget line per set.

Everything below is **Proposed**.

### D1. Name matching (Q1, Proposed)

A name in `kinetic-agents` is trimmed and kebab-cased with `kebabName` (`src/core/custom-agents/kebab-name.ts`), the rule the picker, `task` and `kinetic-skills` use, then compared with the valid agents' names; `Chat` in any case is `chat`, the reserved name of plain chat (`selection.ts:15`, `validity.ts:19`). So `Wiki curator`, `wiki-curator` and `WIKI CURATOR` all name `wiki-curator`. Each name counts once.

Reasons: one rule for every place a user names an agent; a user who copies the name from the picker or the file name matches. Alternative: exact match on the note's `name` field; rejected because the picker shows the title and users type either.

### D2. The root `AGENTS` note (Q2, Proposed)

`AGENTS` stays vault-wide: `kinetic-agents` on it is ignored, the section shows it with a warning, and the log has one warn line per read with a log. Reasons: the spec promises it to every chat ("A note named AGENTS at the vault root gives every chat its instructions"), and a user who wants a scoped note has the instructions folder. Alternative: honour it; rejected because it would make the vault-wide note silently not vault-wide.

### D3. Where the filter sits (Q3, Proposed)

Pure core, in two steps:

1. `readInstructionCandidates(vault, kineticFolder, { log? })` in `instruction-notes.ts` reads every note once, in today's order: path, text (or unreadable or empty) and its `agents` value: `all` (no property, or `AGENTS`), a list of kebab names, or `invalid`.
2. `instructionSet(candidates, { agent, validAgents, kineticFolder, toolsCanRead, log? })` picks the notes for `agent` (`chat` or a valid agent's name) and fills the budget exactly as today. It returns today's `InstructionNotes` (`text`, `notes`, `used`) plus `otherAgents`: the paths of notes left out because they are for other agents.

`readInstructionNotes` stays as the one call a session makes: candidates, then the set. The matcher (`appliesTo(agents, agent)` and the unknown-name check) lives in a new `src/core/chat-session/instruction-agents.ts`; it imports nothing from Obsidian. The section reads the candidates once and asks for each set, so a section with ten agents reads each note once.

`ChatSessionManager.openSession` resolves the agent before it reads the instructions (settle agents, resolve, then read), so a conversation that falls back to Chat gets Chat's set. The `instructions` option becomes `instructions(agent: string)`; the valid names come from the same agent snapshot `resolveAgent` uses.

Reasons: no second reader, the budget code is not duplicated, and the order, intro line and notice stay byte for byte for notes without the property.

### D4. Reading the property (Q4, Proposed)

The same frontmatter path agent notes use: `vault.frontmatter` and `nameListField`, no new library. Outcomes:

| Value | Applies to |
| --- | --- |
| no property, or no value after the colon | every agent and Chat |
| one text, or a list of texts | the names that match a valid agent or `Chat`; others are warnings |
| empty list, or only blank texts | no session |
| any other value (a number, a list with a number, a map) | no session; shown as invalid |
| frontmatter that does not parse, with a top-level `kinetic-agents` line in its raw text | no session; shown as invalid |
| frontmatter that does not parse, without such a line | every agent and Chat, as today |

The broken-YAML rule follows agent-scopes D2: a `kinetic-` field that cannot be read never widens. A note whose every name is unknown reaches no session either: its list names no valid agent.

### D5. Section layout with many agents (Q5, Proposed)

Under "Instruction notes", each note keeps its line (link, size, status) and gains its agents: "all agents", the names as typed, "no session" for an empty list, or "invalid kinetic-agents". Unknown names and a property on `AGENTS` show as a warning line under the note. Then one budget line per set: "Chat: 9,800 of 24,000 characters used", then each valid agent in the picker's order; agents whose set equals another's share one line ("Chat, Researcher: …"). A set with left-out notes names them on its line. One sentence at the end says that an agent started by delegation gets the instructions of the conversation's selected agent.

Reasons: with three wikis of two agents each the section shows at most seven lines, and a vault without the property shows one line, as today. The status of each note line stays the status for Chat, so the list reads as before when nothing is scoped.

### D6. Changes while a session is open (Q6, Proposed)

The watcher stays path-based and reads nothing. A session's record holds only its set: an edit of a note in the set, its property included, marks it `changed`; a removed note `removed`; a new note in the folder `added`, whatever its property, because its property is read at the next session. An edit of a note outside the set gives no marker, also when the edit adds the session's agent: the open session keeps its instructions anyway, and the row lists only the set. The preview behind the row (no open session) reads again on every batch, as today, so it is always right.

Alternative: read the changed note's property in the watcher to mark a note that joins or leaves the set. Rejected for now: a read per change and per open session for a marker that only says "a new conversation would differ".

### D7. The row without a session

The preview read takes the conversation's selected agent (`chat` when none), through `host.previewInstructionNotes(agent)`. It reads again when the conversation's agent changes (`afterAgentChange`), when the agent notes change (registry) and on the existing triggers.

### D8. Sub-agents

The session's instructions are one `organizationText` for the session (ADR 0024); a sub-agent runs inside it. So an agent started by delegation from Chat gets Chat's set. The spec states it, the section's last line says it, and WRAP-UP files it as a known-gap candidate.

### Placement (ADR 0011)

- `src/core/chat-session/instruction-agents.ts` (new): the matcher and the per-note value, pure.
- `src/core/chat-session/instruction-notes.ts`: candidates and set.
- `src/core/chat-session/session-manager.ts`, `instruction-changes.ts`: order and record.
- `src/ui/chat/chat-view.ts`, `src/ui/settings/kinetic-folder-section.ts`: what shows.
- `main.ts`: the agent and the valid names into the reads. No new port.

### ADR

None. The change follows ADR 0047's pattern (a Kinetic field narrows by the selected agent, fixed per session, switching reopens the session per ADR 0044) and does not constrain A13, which scopes by path with another name. If gate P sees the "never widens" rule for every `kinetic-` field as a cross-capability decision, it can become an amendment of ADR 0046.

## Platform differences

None: paths are vault paths, names are kebab-cased the same way on every OS.

## Libraries considered

None. `vault.frontmatter` (Obsidian's YAML) and `nameListField` already read the property (probe above).

## Log points

Source `chat-session`, never a note's text, only when the read has a log (a session create or resume, not a preview):

| Level | When | Line | Details |
| --- | --- | --- | --- |
| debug | "Session created" and "Session resumed" (existing) | new field | `otherAgents`: the paths of notes left out because they are for other agents |
| warn | a name matches no valid agent, once per note and name in one read | `Instruction note names an unknown agent` | `{ note, agent }` (the name as typed) |
| warn | an invalid value, once per note in one read | `Instruction note has an invalid kinetic-agents; it reaches no session` | `{ note }` |
| warn | the property on `AGENTS`, once per read | `kinetic-agents on AGENTS is ignored` | `{ note }` |

The existing left-out warning stays, computed on the session's set. Nothing new at info.

## Evidence table

| Requirement | Today | Test |
| --- | --- | --- |
| Notes in the instructions folder give every chat further instructions | `instruction-notes.ts:67`, `:81` | `tests/instruction-notes.test.cjs` |
| Instruction notes share one budget | `instruction-notes.ts:108` | `tests/instruction-notes.test.cjs` |
| The chat shows which instruction notes the conversation got | `chat-view.ts:516`, `instructions-view.ts:27` | `tests/instructions-row.test.cjs` |
| The row marks instruction notes changed | `instruction-changes.ts:98` | `tests/instruction-changes.test.cjs` |
| The Kinetic folder section lists the instruction notes | `kinetic-folder-section.ts:78` | `tests/settings-tab.test.cjs`, `tests/instruction-notes.test.cjs` |
| A selected agent's kinetic-skills limits the session's skills (the pattern) | `agent-note.ts:145`, `:163` | `tests/custom-agents-parser.test.cjs` |
| The agent is resolved before a session opens | `session-manager.ts:385`, `:442` | `tests/chat-session-manager.test.cjs` |
| New: kinetic-agents (all four requirements) | new `instruction-agents.ts` | new `tests/instruction-agents.test.cjs`, plus the files above |

## Risks / Trade-offs

- A typo in a name leaves a wiki agent without its notes. Mitigation: the warning in the section and the log, and the row shows the set.
- A note added during an open session shows `added` even when it is for another agent (D6). It is a hint, and the preview after the session is right.
- A delegated note agent does not get its own set (D8).

## Migration Plan

None: no setting, no stored data. A vault without `kinetic-agents` behaves exactly as before.

## Open questions for Christoph

Each has a pick above; none blocks APPLY if he takes the picks.

1. Name matching: kebab-cased, as the picker and `kinetic-skills` (D1).
2. `AGENTS` with the property: ignored, with a warning (D2).
3. The filter in pure core, candidates read once, a set per agent (D3).
4. The property read with the agent notes' path; a broken frontmatter naming `kinetic-agents` reaches no session (D4).
5. Section: one budget line per distinct set, Chat first, equal sets share a line (D5).
6. No marker when a note outside the session's set is edited (D6).
