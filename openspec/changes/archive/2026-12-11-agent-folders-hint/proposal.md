# Proposal: agent-folders-hint

## Why

Since `agent-scopes` (0.6.0) a selected note agent with `kinetic-read` or `kinetic-write` works only inside its folders, but it is never told which they are. It learns them from search results that leave notes out and from refusals after a call. An agent with narrowed folders therefore wastes calls on notes it may not read or change, and can plan work that is then refused, such as a new page in the wrong folder. The wiki curator is the case: it should know from its first turn that it reads `Wiki/<name>` and writes only `Wiki/<name>/pages`. Accepted by Christoph on 2026-12-10 (Kinetic A15, kinetic-changes #82).

## What Changes

- When a chat session is created or resumed with a **selected** note agent whose note sets a non-empty `kinetic-read` or `kinetic-write`, the agent is told its folders in one line: the folders it reads in and the folders it creates and changes notes in, each part only for a field the note sets.
- The line names the **effective** folders (after the intersection with "Allowed folders" and "Writable folders", as the tools check them), never an ignored entry. A field whose every entry is ignored says the agent can read no note, or change no note.
- No write part when the session offers the agent no write tool ("Agents can change notes" off, or the agent's tool list has none).
- No line for "Chat", for a note agent without either field, for a note agent started by delegation from "Chat", or for the selected agent's own sub-agents (the Notes Explorer included).
- The line is set when the session opens, not per turn. A settings or note change mid-session reaches it with the next session; the tools' checks on every call stay the authority, and refusal texts stay as they are.
- The existing `chat-session` debug line of a created or resumed session says whether the line was added (a boolean), never its text.

No new setting, no migration, no new library, no new ADR (it follows ADR 0044 and ADR 0046).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `custom-agents`: a selected note agent is told its effective folders when its session opens.

Settings (`plugin-settings`): no setting is added or changed. Log output (`diagnostics-logging`): one boolean field on the existing `chat-session` debug line "Session created" (design.md, Log points); no new line or source.

## Out of scope

- Updating the line per turn or when settings change during a session.
- Telling sub-agents (the Notes Explorer, delegated note agents) their folders.
- Telling "Chat" the global "Allowed folders" or "Writable folders".
- Telling an agent its `kinetic-skills` or its tool list.
- Any UI, setting or migration; any change to refusal texts.

## Known gaps

None fixed, partly fixed or found.
