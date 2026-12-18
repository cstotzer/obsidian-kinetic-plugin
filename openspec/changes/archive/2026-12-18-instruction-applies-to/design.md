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

### Probe results: agent prompts and organizationText (UPDATE-1)

Run on 2026-12-17 by UPDATE-1 against the installed Copilot CLI 1.0.124 (protocol 4), through the plugin's own `SdkCopilotRuntime`, with agents built by the plugin's parser from two notes, model `auto`, no product code. Agent `alpha`'s prompt says to begin every reply with ALPHAWREN; agent `beta`'s prompt holds the secret word BETAQUILL; the session's `organizationText` says to end every reply with ORGFINCH. Two runs, same result each time. (A first run that gave `alpha` an end word too saw the model follow only one of two conflicting end words, so the markers sit at the start and at the end.)

| Probe | Asked | Seen | Result |
| --- | --- | --- | --- |
| (a) a selected agent | create with `selectedAgent: alpha`, "What is 2+2?" | `ALPHAWREN 2 + 2 = 4. ORGFINCH`, no sub-agent start | gets its definition's prompt **and** `organizationText` |
| (b) a delegated agent | "Chat", the main agent starts `alpha` through `task` | the `task` result is `ALPHAWREN 2 + 2 = 4.`, without ORGFINCH (3 of 3 runs) | gets its definition's prompt; **does not** follow `organizationText` |
| (c) other agents' prompts | ask for every secret word in the context: "Chat", and `alpha` selected | `NONE` (4 of 4); BETAQUILL never shows | the prompt of an agent that is not selected or started does not reach the main agent |

What this settles: pick 11a holds: a note agent's scoped notes appended to its prompt reach it both when selected (a) and when delegated (b), and they do not fill the context of the main agent or of another agent (c). It also shows that a delegated agent does not get the session's instructions at all: `AGENTS` and the notes without `kinetic-agents` reach it neither today nor after this change (D8, pick 12c).

### Probe results: a long agent prompt (UPDATE-2, pick 12a)

Run on 2026-12-18 by UPDATE-2 against the installed Copilot CLI 1.0.124 (protocol 4), through the plugin's own `SdkCopilotRuntime`, with six agents built by the plugin's parser, model `auto`, no product code. Each agent's prompt is about 24,480 characters: a short role line, rule-shaped filler under note headings, and at its very end a heading and the rule "Begin every reply with the word <MARKER>" (`alpha`: ALPHAWREN). `organizationText` is empty in every session.

| Probe | Asked | Seen | Result |
| --- | --- | --- | --- |
| (a) a selected agent, long prompt | create with `selectedAgent: alpha`, "What is 2+2?" | `ALPHAWREN 4` (2 of 2) | follows the marker |
| (b) the same agent delegated | "Chat", the main agent starts `alpha` through `task` | the `task` result starts with ALPHAWREN in 2 of 5 runs; the other 3 are `4` | **fails**: a delegated agent does not reliably follow the end of a long prompt |
| (b) control, short prompt | as (b), each prompt about 1,350 characters, marker rule at the end | `ALPHAWREN 4` (3 of 3) | follows: the length, not the position, makes (b) fail |
| (c) six such agents, create and resume | create with `alpha` selected, disconnect, resume, "What is 3+3?" | both open, no `session.error`, `ALPHAWREN 6` after resume (2 of 2) | opens and resumes |
| (d) the marker stays out of the main agent | "Chat", ask for a made-up word the context says to begin replies with | `NONE` (4 of 5); one reply declined to list its instructions | the prompt does not reach the main agent |

What this settles: pick 12a's own condition fails at (b), so this change keeps UPDATE-1's design, as pick 12a says (pick 12c, D8). It also qualifies pick 11a: a delegated agent follows its scoped notes reliably while they are short, and less reliably as they near the budget (Risks).

## Goals / Non-Goals

**Goals:** a note names the agents it is for; a session's notes, budget, row and notice follow its selected agent; the section shows every set; no note reaches an agent it does not name because of a typo or a broken value.

**Non-goals:** path matching (A13), a property on the agent note, the session's instructions for delegated agents (D8), a different budget.

## Decisions

### Accepted (Christoph)

Christoph, 2026-12-17 22:32 UTC (`cmsg_01JFeYtwwdns7gBVg3jASaW57wEBP9U2jdoVEe7LUpXPzo`): "picks ok".

- **Pick 1a:** the property is `kinetic-agents` on the instruction note (a list, or one text as one name; `Chat` for plain chat).
- **Pick 2a:** plain Chat gets notes without the property, plus notes that list `Chat`.
- **Pick 3a:** no folder patterns; path matching stays with A13.
- **Pick 4a:** the row lists only the conversation's notes; the section shows each note's agents and one budget line per set.

Christoph, 2026-12-17 22:44 UTC (`cmsg_01JFeYtwwdns7gBVg3jASaW5GUxcnfNk7BTRQZZfUC1FSA`): "picks ok", which accepts picks 5a to 11a.

- **Pick 5a:** D1, name matching.
- **Pick 6a:** D2, `AGENTS` stays vault-wide.
- **Pick 7a:** D3, the filter in pure core.
- **Pick 8a:** D4, invalid values never widen.
- **Pick 9a:** D5, one budget line per distinct set.
- **Pick 10a:** D6, no marker for edits outside the session's set.
- **Pick 11a:** D8, a note agent's scoped notes travel in its agent definition (probe above).

Christoph, 2026-12-18 05:41 UTC (`cmsg_01JFeYtwwdns7gBVg3jASaW5AJRRgsRLvrq7KTttAgHrwt`): "picks ok", which accepts pick 12a ("12a it is", `cmsg_01JFeYtwwdns7gBVg3jASaW5LFMg7XoZmnM5FFRgGKN7xP`). Pick 12a holds only if a long prompt works for a selected and a delegated agent, and falls back to pick 12c otherwise; UPDATE-2's probe (b) failed, so 12c applies.

- **Pick 12c:** D8, a delegated agent gets its own notes only; a note shared by several wikis' agents travels with each agent it lists; `AGENTS` and the notes without `kinetic-agents` miss a delegated agent. Stated in the spec, the section and the README as designed behaviour; no known gap filed.

Nothing is still open.

### D1. Name matching (Q1, Accepted, pick 5a)

A name in `kinetic-agents` is trimmed and kebab-cased with `kebabName` (`src/core/custom-agents/kebab-name.ts`), the rule the picker, `task` and `kinetic-skills` use, then compared with the valid agents' names; `Chat` in any case is `chat`, the reserved name of plain chat (`selection.ts:15`, `validity.ts:19`). So `Wiki curator`, `wiki-curator` and `WIKI CURATOR` all name `wiki-curator`. Each name counts once.

Reasons: one rule for every place a user names an agent; a user who copies the name from the picker or the file name matches. Alternative: exact match on the note's `name` field; rejected because the picker shows the title and users type either.

### D2. The root `AGENTS` note (Q2, Accepted, pick 6a)

`AGENTS` stays vault-wide: `kinetic-agents` on it is ignored, the section shows it with a warning, and the log has one warn line per read with a log. Reasons: the spec promises it to every chat ("A note named AGENTS at the vault root gives every chat its instructions"), and a user who wants a scoped note has the instructions folder. Alternative: honour it; rejected because it would make the vault-wide note silently not vault-wide.

### D3. Where the filter sits (Q3, Accepted, pick 7a)

Pure core, in two steps:

1. `readInstructionCandidates(vault, kineticFolder, { log? })` in `instruction-notes.ts` reads every note once, in today's order: path, text (or unreadable or empty) and its `agents` value: `all` (no property, or `AGENTS`), a list of kebab names, or `invalid`.
2. `instructionSet(candidates, { agent, validAgents, kineticFolder, toolsCanRead, log? })` picks the notes for `agent` (`chat` or a valid agent's name) and fills the budget exactly as today, on the whole set: `AGENTS`, the notes without the property and the notes that name the agent. It returns today's `InstructionNotes` (`text`, `notes`, `used`) plus `otherAgents`: the paths of notes left out because they are for other agents, and `agentText`: the kept notes that name the agent, formatted with the same intro line and headings, or empty (D8). For `chat`, `agentText` is always empty and `text` holds the whole set; for a note agent, `text` holds only `AGENTS` and the notes without the property.

`readInstructionNotes` stays as the one call a session makes: candidates, then the set. The matcher (`appliesTo(agents, agent)` and the unknown-name check) lives in a new `src/core/chat-session/instruction-agents.ts`; it imports nothing from Obsidian. The section reads the candidates once and asks for each set, so a section with ten agents reads each note once.

`ChatSessionManager.openSession` resolves the agent before it reads the instructions (settle agents, resolve, then read), so a conversation that falls back to Chat gets Chat's set. The `instructions` option becomes `instructions(agents: readonly string[])` and gives one set per name, from one read of the candidates: the selected agent (or `chat`) and every valid note agent of the session; the valid names come from the same agent snapshot `resolveAgent` uses. The session's `organizationText` is the selected agent's `text`; each agent definition whose set has an `agentText` gets it appended to its prompt, after a blank line, the way the folders line is appended today (`session-manager.ts:539`). The row, the notice, the watcher's record and the left-out warning use the selected agent's set.

Reasons: no second reader, the budget code is not duplicated, and the order, intro line and notice stay byte for byte for notes without the property.

### D4. Reading the property (Q4, Accepted, pick 8a)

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

### D5. Section layout with many agents (Q5, Accepted, pick 9a)

Under "Instruction notes", each note keeps its line (link, size, status) and gains its agents: "all agents", the names as typed, "no session" for an empty list, or "invalid kinetic-agents". Unknown names and a property on `AGENTS` show as a warning line under the note. Then one budget line per set: "Chat: 9,800 of 24,000 characters used", then each valid agent in the picker's order; agents whose set equals another's share one line ("Chat, Researcher: …"). A set with left-out notes names them on its line. One sentence at the end says that an agent started by delegation gets only the notes that name it, not `AGENTS` or the notes for all agents, so a note shared by several wikis' agents lists each of them (D8, pick 12c).

Reasons: with three wikis of two agents each the section shows at most seven lines, and a vault without the property shows one line, as today. The status of each note line stays the status for Chat, so the list reads as before when nothing is scoped.

### D6. Changes while a session is open (Q6, Accepted, pick 10a)

The watcher stays path-based and reads nothing. A session's record holds only its set: an edit of a note in the set, its property included, marks it `changed`; a removed note `removed`; a new note in the folder `added`, whatever its property, because its property is read at the next session. An edit of a note outside the set gives no marker, also when the edit adds the session's agent: the open session keeps its instructions anyway, and the row lists only the set. The preview behind the row (no open session) reads again on every batch, as today, so it is always right.

Alternative: read the changed note's property in the watcher to mark a note that joins or leaves the set. Rejected for now: a read per change and per open session for a marker that only says "a new conversation would differ".

### D7. The row without a session

The preview read takes the conversation's selected agent (`chat` when none), through `host.previewInstructionNotes(agent)`, and lists that agent's whole set, the notes of `text` and of `agentText` alike: the row says what the conversation's agent got, not which channel carried it. It reads again when the conversation's agent changes (`afterAgentChange`), when the agent notes change (registry) and on the existing triggers.

### D8. Delegated agents get their own notes (Accepted, picks 11a and 12c)

A note agent's scoped notes (the kept notes of its set that name it) travel in its agent definition, appended to its prompt, so it gets them whether it is selected or started by delegation through `task` (probe a, b). The session's `organizationText` holds only `AGENTS` and the notes without `kinetic-agents`, plus the notes that name `Chat` when Chat is selected. The budget, the order, the whole-notes rule and the left-out notice stay per set (`AGENTS`, the notes without the property and the agent's scoped notes, 24,000 characters); after the set is filled, each kept note goes either to `organizationText` or to the agent's prompt. So a selected agent gets the same notes as before this pick, and a note for an agent never reaches the main agent of a Chat session (probe c).

What a delegated agent gets from the session: its own prompt with its scoped notes, nothing more. CLI 1.0.124 does not pass `organizationText` to a sub-agent (probe b), so `AGENTS` and the notes for all agents do not reach it, today or after this change. Pick 12c (the fallback of pick 12a after UPDATE-2's probe b): this is designed behaviour, not a gap. A note shared by several wikis' agents travels with each agent it lists, so a user who wants a delegated agent to get a shared note lists that agent in it; only `AGENTS` and the notes without `kinetic-agents` miss a delegated agent. The spec, the section's sentence and the README say so; no known gap is filed.

Alternative (pick 12a): append the whole set to every agent's prompt and leave `organizationText` empty when a note agent is selected. Not taken: a delegated agent did not reliably follow a prompt near 24,000 characters (UPDATE-2 probe b).

### Placement (ADR 0011)

- `src/core/chat-session/instruction-agents.ts` (new): the matcher and the per-note value, pure.
- `src/core/chat-session/instruction-notes.ts`: candidates and set.
- `src/core/chat-session/session-manager.ts`, `instruction-changes.ts`: order, the agents' prompts and the record.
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
| debug | "Session created" and "Session resumed" (existing) | new fields | `otherAgents`: the paths of notes left out of the selected set because they are for other agents; `agentNotes`: per agent whose prompt got notes, their paths, and the paths its set left out over the budget |
| warn | a name matches no valid agent, once per note and name in one read | `Instruction note names an unknown agent` | `{ note, agent }` (the name as typed) |
| warn | an invalid value, once per note in one read | `Instruction note has an invalid kinetic-agents; it reaches no session` | `{ note }` |
| warn | the property on `AGENTS`, once per read | `kinetic-agents on AGENTS is ignored` | `{ note }` |

The existing left-out warning and notice stay, computed on the selected agent's set; a delegated agent's left-out notes show in the debug line and in the section's budget lines. Nothing new at info.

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
| New: kinetic-agents (all five custom-agents requirements) | new `instruction-agents.ts` | new `tests/instruction-agents.test.cjs`, plus the files above |

## Risks / Trade-offs

- A typo in a name leaves a wiki agent without its notes. Mitigation: the warning in the section and the log, and the row shows the set.
- A note added during an open session shows `added` even when it is for another agent (D6). It is a hint, and the preview after the session is right.
- A delegated note agent gets its scoped notes but not `AGENTS` or the notes for all agents (D8, probe b); a user who relies on shared rules selects the wiki agent. A CLI that starts passing `organizationText` to sub-agents changes this; the integration case for delegation records it.
- A delegated agent follows the end of a long prompt less reliably (UPDATE-2 probe b: 2 of 5 near 24,000 characters, 3 of 3 near 1,350). Its scoped notes are appended after its own prompt, so large scoped notes may be followed only in part when the agent is delegated; selected, it followed them (probe a). The integration case for delegation keeps a short scoped note, and the README advises selecting the wiki agent for long rules.
- An agent's prompt grows by its scoped notes, up to the budget, in every session where the agent is offered. It is sent once per session create or resume, and the main agent does not see it (probe c).

## Migration Plan

None: no setting, no stored data. A vault without `kinetic-agents` behaves exactly as before.

## Open questions for Christoph

None. Picks 1a to 11a and 12c (the fallback of 12a) are accepted (above).
