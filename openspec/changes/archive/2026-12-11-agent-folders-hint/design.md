# Design: agent-folders-hint

## Context

A selected note agent's `kinetic-read` / `kinetic-write` narrow its session's scope (ADR 0046). `ChatSessionManager.sessionOptions` (`src/core/chat-session/session-manager.ts`) builds the options of every created or resumed session; it already knows the selected agent's entries (`AgentAtOpen.folders`, from `resolveAgent`) and passes them to `options.tools(entries)`, whose tools compute the effective folders on every call (`scopeOf` → `effectiveAgentFolders`, `src/core/vault-tools/`). The SDK adapter sends each agent's `prompt` in `agents.definitions` on create **and** resume (`agentsConfig`, `src/adapters/sdk/copilot-runtime.ts`), and selects the note agent with `agents.selected` on create and the experimental `rpc.agent.select` after a resume (ADR 0044).

## Goals / Non-Goals

**Goals:** the selected note agent knows its effective folders from its first turn, in one line, set once per session.

**Non-Goals:** everything listed under Out of scope in the proposal.

## Decisions

### D1. The line goes at the end of the selected agent's prompt (Accepted by Christoph 2026-12-11)

`sessionOptions` appends the line, after a blank line, to the `prompt` of the selected agent's definition in the session's `agents`, the same way it already drops that definition's `model` (`stripModel`). Only the selected agent's definition changes; the Notes Explorer and the other note agents keep their prompts.

Evidence that the selected agent receives it, also after a resume: the integration cases in `tests-integration/agent-picker.test.cjs` put a canary word in each agent note's prompt (`ALPHAWREN`, `BETAFINCH`). "selectedAgent at create" finds the selected agent's canary in its reply; "a resume with another agent runs it…" finds the newly selected agent's canary after `resumeSession` (definitions resent) and `rpc.agent.select`. The custom-agents scenario "A resumed session" (an edited note's tools reach the resumed session) shows definitions are re-read on resume. What is not yet proven is a resume with the **same** selected agent and a **changed** prompt; task 2.2 adds that integration case.

Delegated sub-agents need nothing: each runs on its own definition's prompt (the Notes Explorer's is `NOTES_EXPLORER`; a delegated note agent's is its body), so a line on the selected agent's prompt never reaches them. They share the session's scope and learn it from refusals (BRIEF scope 6).

Alternative rejected: the session's system message. It is shared by the whole session, is built before the selected agent is known (`options.systemMessage()`), and nothing proves the CLI shows it to a selected custom agent (the CLI may run the agent's prompt in its place); "Chat" would also need a no-line branch there.

### D2. Wording (Accepted by Christoph 2026-12-11)

A pure function `agentFoldersLine(folders: AgentFolders, canWrite: boolean): string | null` in new `src/core/custom-agents/folders-line.ts`. Folders are vault paths in backticks, joined with `, `, in the note's order (`effectiveAgentFolders` keeps it). Parts, each only when its field is non-null in `AgentFolders`:

- read, folders kept: ``you read notes only in `Wiki/test` ``
- read, every entry ignored (`[]`): `you can read no note, because none of the folders in your kinetic-read is open in this vault`
- write (only with `canWrite`), folders kept: ``you create and change notes only in `Wiki/test/pages` ``
- write, every entry ignored: `you can change no note, because none of the folders in your kinetic-write is writable in this vault`

The line: `Your folders: <parts joined with "; ">. A read or change outside the folders named for it is refused; if the work needs another folder, tell the user.` The tail claims nothing about a field the note does not set: with only `kinetic-write`, reads follow "Allowed folders" alone, so the line says nothing about where the agent reads. No part → `null` (no line). Example: ``Your folders: you read notes only in `Wiki/test`; you create and change notes only in `Wiki/test/pages`. A read or change outside the folders named for it is refused; if the work needs another folder, tell the user.``

### D3. When there is a line (recommended by the BRIEF)

Only when the session's selected agent is a note agent (`AgentAtOpen.name` set) and its entries have a non-empty `read` or `write` (the same test as `VaultToolsService.tools`). The folders are the effective ones, computed when the session opens through a new optional `ChatSessionManager` option `agentFolders?: (entries: AgentFolderEntries) => AgentFolders`, bound in `chat-view.ts` to a new `VaultToolsService.agentFolders(entries)` that returns `scopeOf({ ...ctx, agent: entries }).agent` (the tools' own computation; core, no new port). Without the option (no VaultTools) there is no line.

`canWrite`: the selected agent's definition, after `limitAgentTools`, lists a session tool whose `access` is `'write'`. "Agents can change notes" off already removes the write tools from the session (`tools()`), so it gives `false` too.

Set at create and resume only (`sessionOptions` runs for `openSession` and `resumeForRewind`), never per turn: the tools' per-call checks stay the authority (ADR 0046).

### D4. Folders: vault paths, nothing shown (recommended by the BRIEF)

The line goes to the agent only. Nothing new in the chat, the Agents section or the settings.

## Architecture

- New: `src/core/custom-agents/folders-line.ts` (pure, core).
- Changed: `src/core/chat-session/session-manager.ts` (option `agentFolders`, the prompt line, the log field), `src/core/vault-tools/service.ts` (`agentFolders(entries)`), `src/ui/chat/chat-view.ts` (wiring). No port, adapter or SDK change. `docs/architecture.md` gets one line. No platform difference.

## Libraries

None considered; plain string building.

## Log points

| Source | Level | Line | Change | Redaction |
| --- | --- | --- | --- | --- |
| `chat-session` | debug | `Session created` (also for a resume) | gains `agentFoldersLine: true \| false`, present only when a note agent is selected | never the line's text or any folder; the existing `agentFolders` counts stay |

No other log point.

## Evidence: baseline requirements touched

| Requirement (spec) | Touched how | Test before change (task 1.1) |
| --- | --- | --- |
| custom-agents "Each new or resumed chat session gets the current valid agents" | the selected agent's definition gets a line | a selected agent without folders, and every non-selected agent, pass their prompt unchanged on create and resume (`tests/chat-session-manager.test.cjs`) |
| custom-agents "A selected agent's folders narrow the session's scope", scenario "The session lines count the folders" | the same debug line gains a field | the `Session created` line of a selected agent with folders carries the counts and no folder text (existing, check it stays) |
| chat-session "A new chat session's system message is logged by its kind, not its text" | system message unchanged | the system message of a session with a selected agent with folders equals the one without (`tests/chat-session-manager.test.cjs`) |

## Risks

- A CLI that stops sending the selected agent's prompt on resume, or keeps an old one, drops the line or leaves it stale; the integration case of task 2.2 goes on the AGENTS.md re-check list with the other agent-picker cases.
- A settings change mid-session makes the line stale until the next session; the tools still refuse correctly.

## Open Questions

None (D1 and D2 accepted by Christoph 2026-12-11).
