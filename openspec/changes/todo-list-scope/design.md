# Design: todo-list-scope

## Context

See proposal.md, Why. Today (`main` at `48caaec`):

- The adapter reads the CLI's session todo table with the experimental `rpc.plan.readSqlTodosWithDependencies()` and `readTodoRows` (`src/adapters/sdk/session.ts`) keeps every row as a `TodoItem` (`id`, `title`, `status`; `description` and `createdAt` dropped). The SDK's `PlanSqlTodosRow` says rows come ordered by creation time; `createdAt` is optional, second resolution, UTC.
- `TodoTracker` (`src/core/chat-session/todos.ts`, chat-transcript Decision 8) reads through the `CopilotSession` port, one read in flight and at most one queued, and hands the whole list to `onChange`. The first failure turns the list off for the session (warn line).
- `ChatSessionManager` (`src/core/chat-session/session-manager.ts`) builds a new tracker per opened session in `register()`, reads at each `todos-changed` event during a turn, once more at turn end when the list changed, after a resume in `openSession()` (conversation-resume Decision 7) and after the rewind resume in `resumeForRewind()`. `todos(threadId)` gives the last list; `onTodos` pushes changes. `forget()`, `dropSession()` and `forgetAllSessions()` drop the tracker.
- The view (`src/ui/chat/chat-view.ts`, `showTodos`, `renderTodos`; `src/ui/chat/todo-list.ts`) draws exactly what it is given; an empty list hides the checklist.

## Goals / Non-Goals

**Goals:** the hiding rule of the spec delta, decided in core; the view and the adapter unchanged; one debug line per hide and the counts on "Todos read".

**Non-Goals:** clearing the CLI's table; keeping what was hidden across a plugin restart (D4); a setting; showing dependencies; any change to the port.

## Accepted pick (from the runs file, `runs/todo-list-scope.md`)

- **Pick 1, Christoph 2026-12-13 10:07 UTC:** "**Hide it at the next prompt:** when a new turn starts or a session reopens, a list whose items are all done is hidden; half-done lists keep showing; a finished list stays ticked until then."

## Accepted at gate P (Christoph, 2026-12-13 11:23Z, "Yes" to "accept Q1–Q3 as proposed")

- **Q1 (D3):** hidden rows remembered by row id; the adapter unchanged. Accepted by Christoph on 2026-12-13 (gate P).
- **Q2 (D4):** the hidden ids kept in memory per conversation and Copilot session; lost on a plugin restart, the found gap stays. Accepted by Christoph on 2026-12-13 (gate P).
- **Q3 (D5):** a hidden item taken up again shows again. Accepted by Christoph on 2026-12-13 (gate P).

## Decided by the BRIEF (no user-visible choice)

- The rule runs at the next prompt (turn start) and at reopen (a resumed session) only, never at turn end.
- The same rule for "Chat" and note agents.
- No setting.
- The rule lives in core (`src/core/chat-session/`); the adapter only maps, the view only renders.

## Decisions

### D0. Placement (ADR 0011)

All of it is in `src/core/chat-session/`: `todos.ts` holds the rule (hide, filter, log), `session-manager.ts` says when it runs and keeps what was hidden per conversation. No new port, no new folder; the `CopilotSession` port and `TodoItem` stay as they are. Nothing in `src/ui/` or `src/adapters/` changes: the view keeps rendering `todos(threadId)` and `onTodos`, which now give the shown items.

### D1. The rule: a sweep

A **sweep** looks at the items currently shown (the rows read minus those already hidden). If there is at least one and every one is `done`, their ids join the hidden set, one debug line is logged (D7) and `onChange` gets the shown list, now empty, so the view hides the checklist. Otherwise the sweep does nothing and logs nothing. Every read after that hands `onChange` the rows minus the hidden ones (Q3 aside), and `current` returns the same. The tracker's status checks only `done`; unknown statuses are already read as `pending` by the adapter, so they count as not done.

### D2. When the sweep runs, and a read in flight

- **Turn start:** `sendMessage()` asks the tracker for a sweep (reason `turn-start`) after `openSession()` and before `runTurn()`, so before the turn's first `todos-changed` read.
- **Reopen:** `register()` for a resumed session (both paths: `openSession()` and `resumeForRewind()`) creates the tracker with a sweep pending (reason `reopen`); the read both paths already start right after the resume carries it. A created (not resumed) session has a new, empty table: no sweep.

A sweep applies to **the list as of the moment it is asked for**:

- no read running and a list read: the sweep runs on it at once;
- a read running (for example the read right after a resume, or a late read from the previous turn): the sweep is kept pending and runs on **the read in flight only**, on its result when it lands, before `onChange` is called, so the old list never shows again; any queued read is only filtered, never swept, whether it was queued after the sweep was asked for (the turn's own `todos-changed`) or before it (the previous turn's last `todos-changed` or its turn-end read, queued behind the running read). The tracker coalesces queued reads into one flag and cannot tell the two apart; filtering both means the turn's new items are never hidden even if the agent finishes them within the turn (the cost is in Risks);
- nothing read yet and no read running: at reopen the sweep stays pending for the read about to start; at turn start it does nothing, because a session not read by then is a new one whose agent has not written a list yet, and a pending sweep would hide the turn's own list.

A pending sweep asked for twice (a resume followed at once by the turn start) runs once and keeps the reason `reopen`, so there is one debug line. A read that started before the sweep cannot hold rows the agent writes in the new turn: the prompt is sent after the sweep is asked for, and the agent writes rows only after the model answered. A failed read disables the list as today and drops a pending sweep.

### D3. Q1: how hidden rows are remembered (row ids; the adapter stays as it is; accepted by Christoph on 2026-12-13, gate P)

**Pick:** a set of row ids. The id is the key of the CLI's todo table, the agent uses it to update a row, and the port already carries it. `createdAt` stays dropped in the adapter.

Alternatives:
- A `createdAt` watermark (hide rows created before the newest finished row's time). Rejected: second resolution, so a new list written in the same second as the last row of the old one is hidden with it; it needs a port change (`TodoItem.createdAt`) and an adapter change for a field the SDK marks optional; and it cannot express Q3.
- Hide by position (the first n rows). Rejected: it relies on the row order the SDK documents but does not promise, and breaks when the agent deletes a row.

### D4. Q2: what survives a closed session or a plugin restart (in memory, per conversation and Copilot session; accepted by Christoph on 2026-12-13, gate P)

**Pick:** the session manager keeps the hidden ids in memory per conversation, tagged with the Copilot session id they belong to (`Map<threadId, { sessionId, ids }>`). A new tracker in `register()` starts from that set when the session id matches, and from an empty set otherwise (a new session after an edit's reset or a failed resume has a new table, whose ids may repeat old ones). The set outlives `closeSession()`, `dropSession()`, a settings restart and an agent switch, so a conversation reopened in the same plugin run hides exactly what it hid before. It goes with the plugin (restart, reload); the manager has no delete hook, so a deleted conversation's entry (a few ids) stays until then and is never read again. After a restart the reopen sweep (D2) runs again, which keeps the spec's reopen scenario true: a finished list is hidden.

What the pick leaves: after a plugin restart, a session holding a finished older list and a half-done newer one shows the older rows again at reopen, as it does today (proposal, Known gaps, found). `forgetAllSessions()` (the CLI stopped) keeps the sets too: the sessions resume after the restart of the CLI.

Alternatives:
- Keep the ids with the conversation (a new optional field `hiddenTodos` on the stored conversation, no migration). Rejected for now: it closes the restart case, but adds a stored field, a save on every hide, and ids that go stale when a session is replaced; the case is rare (a restart while a list is half done on top of a finished one). It can come later without a migration.
- Derive it at reopen from row order or `createdAt` (hide every done row before the first not-done row). Rejected: a half-done list whose first items are done would lose them; it needs `createdAt` or the order guarantee (D3).

### D5. Q3: a hidden item taken up again (show it again; accepted by Christoph on 2026-12-13, gate P)

**Pick:** a hidden id whose status is no longer `done` shows again and leaves the hidden set; its old finished siblings stay hidden. The agent working on an item again is current work, and hiding it would hide what the agent is doing. The spec delta's requirement ("or a hidden item it takes up again, show") and its scenario "A hidden item taken up again" follow this pick.

Alternative: keep it hidden. Rejected: an in-progress item would be invisible, the opposite of what the list is for. A row the agent rewrites under an old id with a new title shows as it is now (it is no longer `done`, or it is `done` and stays hidden like any finished row).

### D6. The rewind path and the edit gap

An edit resumes the session for the rewind (`resumeForRewind()`, reopen sweep) and then sends the edited message (`sendMessage()`, turn-start sweep). A Regenerate takes the same path: it rewinds through the step an edit shares (`forgetFrom`, so `resumeForRewind()`) and sends the message again (`sendMessage()`). The CLI does not rewind its todo table (message-edit, probe P9), so a finished list from the removed turns is hidden; a half-done one still shows, which is why the chat-controls gap is only partly fixed.

### D7. Log points (ADR 0015)

All through the tracker's existing `log` (source `chat-session`); no new source, never `console.*`.

| Source | Level | Where | Text / details | Redacted |
| --- | --- | --- | --- | --- |
| `chat-session` | debug | `todos.ts`, a sweep that hides (new) | `Finished todo list hidden` `{ rows, reason: 'turn-start' \| 'reopen' }` | no titles, no ids |
| `chat-session` | debug | `todos.ts`, each read (changed) | `Todos read` `{ rows, shown, hidden, ms }` (`rows` = rows read, as today) | no titles, no ids |
| `chat-session` | warn | `todos.ts`, a failed read (unchanged) | `Todo list unavailable for this session` with the error | as today |

Each line gets a recording-Log test (source, level, text, no title in the details).

### D8. Libraries considered

| Need | Library | Decision |
| --- | --- | --- |
| A set of hidden ids per conversation | none (`Map`, `Set`) | no library |

### D9. No ADR

The rule stays inside chat-session's todo list and follows chat-transcript Decision 8 (the tracker) and conversation-resume Decision 7 (a read after resume), which it narrows: the list that comes back after a resume is now the unfinished one. It constrains no other capability. No ADR drafted.

## Evidence

| Claim | Where checked |
| --- | --- |
| The adapter keeps id, title, status and drops `createdAt` | `src/adapters/sdk/session.ts`, `readTodoRows` |
| Rows are ordered by creation time; `createdAt` optional, second resolution, UTC | `node_modules/@microsoft/copilot-sdk/dist/generated/rpc.d.ts`, `PlanSqlTodosRow` |
| A new tracker per session, reads at `todos-changed`, turn end, both resumes | `src/core/chat-session/session-manager.ts`, `register()`, `sendMessage()`, `openSession()`, `resumeForRewind()` |
| The view renders what it is given; empty hides | `src/ui/chat/todo-list.ts`, `src/ui/chat/chat-view.ts` (`showTodos`, `renderTodos`) |
| The CLI does not rewind its todo table | known gap chat-controls (message-edit, PR #32, probe P9) |
| An edit resumes for the rewind, then sends | `src/ui/chat/message-edit.ts`, `src/ui/chat/send-flow.ts` |
| A Regenerate rewinds through the same step (`forgetFrom`), then sends | `src/ui/chat/message-regenerate.ts`, `src/ui/chat/send-flow.ts` |
| The opt-in test already reads rows after a todo task | `tests-integration/turn-events.test.cjs`, case 2 |

## Risks / Trade-offs

- [The CLI reuses an id for a new list's row and leaves it `done`] → it stays hidden like any finished row; a new row that is pending shows (Q3). Task 2.3's opt-in case records what CLI 1.0.124 does with ids across two lists.
- [A plugin restart forgets the hidden set] → the reopen sweep covers the finished case; the half-done case is a found gap (D4).
- [A read hangs at turn start] → the sweep never waits for a read; it stays pending and the turn runs as today.
- [An agent finishes a list within one turn, then the next turn's first read is still the old one] → that read was started before the sweep and is swept when it lands (D2).
- [The previous turn's last tick reaches the chat only through a read queued before the sweep (a read was still running at turn end)] → that queued read is filtered, not swept (D2), so the finished list stays shown until the following prompt. It needs the next prompt sent within a read's few milliseconds after turn end; accepted as rare, no waiting added.

## Migration Plan

None: no stored data, no setting. Rollback is reverting the change.
