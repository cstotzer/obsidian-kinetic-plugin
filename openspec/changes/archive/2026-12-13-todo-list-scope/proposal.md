# Proposal: todo-list-scope

## Why

Christoph saw it in daily use (2026-12-13): after a task is done, the next prompt's todo list appears under the old one, all ticked, and the checklist grows with every task. The CLI's todo table for a session keeps every row the agent ever wrote, and the chat shows all of them. A finished list should go away once the user moves on to the next prompt.

## What Changes

- **A finished todo list is hidden at the next prompt (Christoph's pick, 2026-12-13).** When a new turn starts in a conversation, or its Copilot session reopens (a resume, also the one an edit does before it rewinds), and every item the checklist shows is done, those items are hidden. Items the agent adds after that show on their own.
- A checklist with any item pending or in progress keeps showing in full at the next prompt.
- A finished checklist stays visible, ticked, until that next prompt; nothing changes at turn end.
- A hidden item the agent takes up again (set back to pending or in progress) shows again (design.md Q3, accepted by Christoph on 2026-12-13, gate P).
- A list that cannot be read is hidden as today.
- The same for "Chat" and note agents; no setting.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-session`: the requirement "The chat shows the agent's todo list" gains the hiding rule and its scenarios.

## Out of scope

- Clearing the CLI's todo table: the SDK has no call for it.
- A button to hide or show old lists.
- Showing todo dependencies.
- The chat-controls gap "after editing a message, the agent's todo list from the removed turns stays", beyond what the rule covers (see Known gaps).
- Keeping what was hidden across a plugin restart (design.md Q2, accepted by Christoph on 2026-12-13, gate P).

## Settings and log output

- **Settings (plugin-settings):** none added or changed; no migration.
- **Log output (diagnostics-logging):** under the existing `chat-session` source, one new debug line when a finished list is hidden (row count and why: turn start or reopen), and the existing "Todos read" debug line gains the shown and hidden counts. No todo titles at any level, no todo ids. The warn line for an unreadable list stays (design.md, Log points).

## Known gaps

- **Partly fixes** chat-controls "After editing a message, the agent's todo list from the removed turns stays …": the edit's re-sent message starts a new turn, so a finished list from the removed turns is hidden then; a half-done one still shows. The same holds after a Regenerate, which rewinds and sends again the same way. New status: partly fixed (todo-list-scope).
- chat-session "After a reload, the status line shows no context use and the chat shows no todo list until the next turn …": unchanged by this change (the list still comes back from a resumed session, now without a finished list).
- **Found by the plan:** after a plugin restart, a conversation whose session holds a finished older list and a half-done newer one shows the older finished rows again at reopen, because what was hidden is kept in memory only (design.md Q2). New row, chat-session, open.

## Release

Release-worthy (`main.js` changes): a fix, next patch (`0.13.1` as of now). Gate V cuts the BRAT beta; ARCHIVE bumps.

## Impact

- Code: `src/core/chat-session/todos.ts` (`TodoTracker`), `src/core/chat-session/session-manager.ts`; tests in `tests/chat-session-manager.test.cjs`, an opt-in case in `tests-integration/turn-events.test.cjs`. No change to the `CopilotSession` port, the SDK adapter or `src/ui/`.
- Dependencies: none.
- Docs: `docs/architecture.md` (the session manager's entry).
