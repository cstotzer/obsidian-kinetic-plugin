# Design: vault-append-note

## Context

See proposal.md (Why). The write tools today are `vault_create_note` and `vault_edit_note` (`src/core/vault-tools/write-tools.ts`). Every write runs inside the per-note `NoteWriteQueue` (`note-queue.ts`) as one read-and-write step on the note's current text (`VaultPort.transform`, Obsidian's `vault.process`), then goes into the `UndoJournal` (`journal.ts`), which opens the note's review (`review.ts`: Changed notes, the editor marks of `highlights.ts`, Decline by three-way merge in `three-way.ts`; ADR 0036). Checks run before the queue: `refuseWriteWhenOff`, the read scope through `resolveNoteArg`/`checkScoped`, then the write scope through `checkWritableScoped` (`context.ts`, ADR 0045, ADR 0046). Refusals are failure results built by `refused()` (`results.ts`), never thrown (ADR 0022).

`vault_read_note` reads a section through `VaultPort.headingSection`/`headingsOf` (`src/adapters/obsidian/vault.ts`), which use Obsidian's metadata cache and `resolveSubpath`. The cache is updated some time after a write, so a section looked up there right after the plugin's own write can be stale.

Plugin tools reach chat sessions through `custom:*` in `CHAT_AVAILABLE_TOOLS` and are known to the pre-tool hook because `chatStaticToolNames` (`src/adapters/sdk/permissions.ts:110`) takes the session's plugin tool names; agent notes reach them through `VAULT_TOOL_NAMES` and `COPILOT_TOOL_ALIASES` (`agent-tool-map.ts`).

## Goals / Non-Goals

**Goals:** one new write tool that appends at the end of a note or a section, found on the note's current text, with the same checks, queue, journal and review as an edit; a pure heading parser in core with its own tests.

**Non-Goals:** a new port method; any change in `src/ui/` (the tool block, Changed notes and the marks work on any journaled write); changing how `vault_read_note` finds a section; a Markdown library.

## Decisions

### Accepted picks (Christoph, 2026-12-14)

Christoph answered "Picks ok?" (`cmsg_01JFeYtwwdns7gBVg3jASaW55sJkAdsKfgTxtbKJd1LpuD`) with "picks ok! go" (2026-12-14 20:01:01Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5Pz8BUQg2ijusv8wEYjicyA`). Every pick is accepted as recommended in `runs/vault-append-note.md` (PM repo):

| # | Pick | Accepted |
| --- | --- | --- |
| 1 | The section is named by the note's link with a heading, `[[Wiki/x/meta/index#Concepts]]`, as `vault_read_note` takes it; no heading = end of the note; no separate `heading` argument | Accepted |
| 2 | End of a section = after its last line including subsections, before the next heading of the same or higher level; the section's trailing blank lines stay after the appended text | Accepted |
| 3 | The section is found in the note's current text inside the per-note write queue, by a small heading parser in core that skips frontmatter and fenced code; `vault_read_note` keeps the cache | Accepted |
| 4 | Missing section: refused, nothing written, the note's headings listed. Missing note: refused, points to `vault_create_note`. Block links refused. Two headings with the same text: the first | Accepted |
| 5 | The appended text starts on its own line (one `\n` added when the note or section does not end with one); nothing else added; empty text refused; text written as given | Accepted (see Q4 for the two cases it leaves open) |
| 6 | An append is an edit like any other: queue, journal, Changed notes, marks, Decline (three-way); checks "Agents can change notes", read scope, write scope; logs path and line count, never content | Accepted |
| 7 | Offered wherever `vault_edit_note` is: chat sessions, sub-agents, known tools, the agent tool map's `edit` | Accepted |
| 8 | `vault_append_note`'s description: logs and lists that grow at the end; `vault_edit_note`'s description points to it | Accepted |
| 9 | No ADR: the tool follows ADR 0036 (review) and ADR 0045 (write scope) | Accepted; none drafted (nothing here constrains later write tools beyond those ADRs) |
| 10 | About 10 tasks, no split | Accepted: 10 tasks; 13 after UPDATE-2 (5.1, 5.2, and 5.3 Proposed), no split |

### Q1. Arguments (Accepted)

Accepted (Christoph, 2026-12-14: "yes" at 20:13:53Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5RmKuAxUg6RLH86KCVYKCcj`, to "Accept Q1 to Q4 and go to UPDATE-1?", `cmsg_01JFeYtwwdns7gBVg3jASaW59uA7VZfTpFaMyM6E85tt9j`).

`path` and `content`, both required, like `vault_create_note`:

- `path`: "The note: its link, e.g. `[[Wiki/log]]`, or `[[Wiki/index#Concepts]]` to add at the end of that section; or its vault path (end of the note)." A vault path has no heading, so it always appends at the end.
- `content`: `minLength: 1`, `maxLength: NEW_TEXT_MAX_CHARS` (200,000, as `new_text`): "The text to add, in Obsidian Flavored Markdown, not wrapped in a code fence. It starts on a new line; begin it with an empty line for a blank line before it."

No `heading` argument (pick 1). Why `content` and not `new_text`: the text is a whole entry, not a replacement, and the create tool's parameter for a whole text is `content`. Alternative: `text` — rejected, a third name for the same kind of argument.

### Q2. Heading parser rules (Accepted)

Accepted with Q1 (Christoph, 2026-12-14, same answer).

A pure function in `src/core/vault-tools/append.ts`, `headingsIn(text)`, returns each heading with its level, its text and its line; `sectionEnd(text, subpath)` finds where an append goes.

- **Which headings count:** ATX headings, `#` to `######` after at most three spaces, followed by a space, a tab or the line end; a closing run of `#` (with a space before it) is dropped, the text trimmed. Setext headings: a one-line paragraph followed by a line of only `=` (level 1) or `-` (level 2) with no space or tab before or after it; not after a paragraph of two or more lines, a list item or its lazy line; counted after a lazy quote line. Not counted: lines inside the frontmatter (a `---` block that starts on line 1 and ends with `---` or `...`), inside fenced code (a run of three or more `` ` `` or `~`, closed by a run of the same character at least as long; unclosed to the note's end), in indented code, inside a `%%` comment block, a `<!-- -->` block, an HTML block (`<div>` … to the next blank line) or a `$$` math block, and inside blockquotes and callouts (`> ## X`). Obsidian's own cache is the reference for each of these; see "Checked against Obsidian" below. (UPDATE-2, W1: brought in line with the probe, tasks.md "1.2 record", which found setext headings counted and comment, HTML and math blocks skipped.)
- **Matching a link's heading:** both sides are normalised as Obsidian's documented `stripHeading` does (every character of ``!"#$%&()*+,.:;<=>?@^`{|}~/[]\`` and every line break become a space, runs of spaces collapse, trimmed), then compared ignoring case. The first heading that matches wins (pick 4).
- **Nested link headings:** `[[Note#A#B]]` names the first heading `B` that follows a heading `A` and lies inside `A`'s section, as Obsidian resolves such links; each further `#` narrows once more.
- **A section at the end of the note** ends at the note's end.
- **The insert point:** after the last line of the section that is not blank (only spaces or tabs); for a heading with an empty section, right after the heading line. The whole note's end for a link without a heading, after any trailing blank lines (pick 2 speaks of a section's blank lines only; at the note's end the agent controls blank lines).

**Checked against Obsidian:** the first task records, with read-only `obsidian eval` (or `browser_evaluate` in the dev instance) in the dev vault, what `resolveSubpath` and the metadata cache do for one probe note (case, punctuation, a duplicate heading, a heading in a code fence, in the frontmatter, in a callout, a setext heading, `#A#B`). The parser's tests encode what it records. Where Obsidian differs from the rules above, the parser follows Obsidian, and the task records the difference in `tasks.md`; a difference that changes a spec scenario stops APPLY for an UPDATE.

Why not the metadata cache (pick 3): it lags behind the plugin's own write of a moment ago, so a second append in the same step could land in a stale place. Why not a port method that calls Obsidian's `stripHeading`: core stays testable without Obsidian, and the rule is short and documented; the probe guards the difference.

### Q3. Names and messages (Accepted)

Accepted with Q1 (Christoph, 2026-12-14, same answer).

The tool `vault_append_note` (constant `APPEND_NOTE` in `plan.ts`; `WriteToolName` gains it, so the journal and the review accept it).

Description:

> Add text at the end of a note in the user's Obsidian vault, in Obsidian Flavored Markdown. Use it for logs and lists that grow at the end. Give the note as its link, e.g. `[[Wiki/log]]` to add at the end of the note, or `[[Wiki/index#Concepts]]` to add at the end of that section, after its subsections; a vault path works too. No need to read the note first. It never creates a note or a section: use vault_create_note for a new note. The change applies at once; the user reviews the agent's changes afterwards.

`vault_edit_note`'s description gets: "To add text at the end of a note or a section, use vault_append_note."

The chat's system message with note changes on (`session-manager.ts:67`) names "vault_create_note, vault_edit_note and vault_append_note".

Results (success): `Appended 2 lines to [[Wiki/index#Concepts]] (1,234 → 1,301 characters).` and `Appended 1 line to the end of [[Wiki/log]] (…).`; with the ambiguity clause of a link as for an edit. The heading appears in the result (it is the model's own link), never in a log line.

Refusals (reason in the row as "refused: <reason>"; message after "Not a user decision: the plugin refused this call because "):

| Reason | Message |
| --- | --- |
| `heading not found` | `` `[[Plan#Budget]]` is not a heading in [[Projects/Plan]] as it is now, so nothing was written. Its headings: ## Goals, ## Risks `` (at most `HEADINGS_MAX`, "and N more"; "It has no headings." when none). Built from the same list as `headingNotFound`, as a refusal |
| `note missing` | `no note found for [[X]]. An append never creates a note: use vault_create_note for a new note, or vault_search_notes to find it` (also for a path, and for a note that vanished before the write) |
| `block link` | `` block links (`#^id`) cannot be appended to; give a heading link or the note's link to add at its end `` |
| `nothing to append` | `content is empty, so there is nothing to append` |
| `too large` | `the note would be larger than 1,000,000 characters` |
| `invalid arguments` | as the other write tools (content not a text, longer than 200,000 characters) |

The scope refusals (`note changes off`, `allowed`, `kinetic folder`, `agent read`, `writable`, `agent write`) are the shared ones, with the "ask the user" ending for a folder refusal (`askBeforeElsewhere`).

### Q4. Line breaks pick 5 leaves open (Accepted)

Accepted with Q1 (Christoph, 2026-12-14, same answer).

- **Text followed by more of the note:** when the insert point is not the note's end (a section followed by blank lines or the next heading) and the text does not end with a line break, one is added after it, else the next line would join the text's last line.
- **The note's end** (amended in UPDATE-2, P2): when the note ended with a line break and the text does not, one is added after the text, so the note keeps its final line break; a note without a final line break stays without one. Why: an append that drops the note's final line break leaves a stray blank line when the user declines the earlier of two appends (the three-way revert restores that line break as a line of its own; VERIFY-1, tasks.md "4.2 record" (d)).
- **An underlined heading next** (added in UPDATE-2, P1): when the line right after the insert point is the text line of a setext heading (an empty section, or one ending with a fence, table, HTML or math block, followed directly by `Next` and `----`), one blank line is added after the text, after its own final line break. Why: without it the heading's text line would join the text's paragraph or list item, and the heading would turn into plain text. Nothing is added before an ATX heading, which no preceding line can absorb.

Christoph answered the VERIFY-1 report (`cmsg_01JFeYtwwdns7gBVg3jASaW5YaMadCUGmdHigqYooX5Kki`), which proposed both amendments, with "fix P1 and P2" (2026-12-14 20:39:40Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5KqYSR6RsVzPXfLzqxGKLS1`): both are Accepted.
- **Windows line endings:** in a note that holds `\r\n`, every `\n` the plugin adds is `\r\n`, and the text's own `\n` become `\r\n`, as `replaceOnce` does for an edit's new text. The text is otherwise written as given.

### Order of checks and the write step

1. `refuseWriteWhenOff`.
2. Arguments: `content` a non-empty text up to 200,000 characters.
3. `resolveNoteArg` (read scope, link resolution; a link that resolves to nothing → `note missing`), then `checkWritableScoped` (write scope and the selected agent's write folders), as `checkEdit` (`plan.ts:149`) does; a folder → `is a folder`; no note → `note missing`.
4. A block link → `block link` (after the scope checks, so a refused folder is never hinted at).
5. In the queue, one `transform`: parse the current text, find the insert point (or record `heading not found` with the current headings and write nothing), build the new text, check `NOTE_MAX_CHARS`. The record of the last run is the one that wrote, as for an edit.
6. Journal, info line, result.

`checkAppend` sits in `plan.ts` next to `checkEdit`, sharing its pieces; the pure part (`appendAt(text, subpath, content)` returning `{ type: 'appended', after, lines, where } | { type: 'heading not found', headings } | { type: 'too-large' }`) and the parser in `append.ts`; the handler and tool in `write-tools.ts`. `service.ts` builds the tool next to the edit tool; `writeRules()` adds its write rule; `VAULT_TOOL_NAMES` and the `edit` alias gain it.

### Placement (ADR 0011)

All in `src/core/vault-tools/` and `src/core/chat-session/session-manager.ts`. No new port and no port method: `VaultPort.transform` gives the current text. No adapter and no `src/ui/` change: the tool block names the note from the `path` argument like any tool, and the review shows any journaled write.

## Libraries considered

| Option | Verdict |
| --- | --- |
| None: a heading parser of a few dozen lines in core | **Chosen**: only ATX and setext headings, frontmatter, fences, indented code, comment, HTML and math blocks and blockquotes matter here |
| A Markdown parser (`markdown-it`, `micromark`, `mdast-util-from-markdown`) | Rejected: a production dependency of tens of kilobytes for one heading scan, and it still would not match Obsidian's own rules (callouts, `%%`) |
| Obsidian's metadata cache / `stripHeading` through a port | Rejected for finding the section (pick 3: stale right after a write); `stripHeading`'s documented rule is reproduced instead (Q2) |

## Log points

All from `vault-tools` (`ctx.log`), no new source, each with a recording-Log test (source, level, text, no content):

| Level | Where | Text |
| --- | --- | --- |
| info | `write-tools.ts`, the append handler after the journal entry | `Write applied: vault_append_note <path> (section, 2 lines, 1,234 → 1,301 characters)` or `(end of note, …)`; never the heading or the text |
| warn | `plan.ts`, `refuseWrite` | `Write refused (<reason>): vault_append_note <path>` for `heading not found`, `note missing`, `block link`, `nothing to append`, `too large`, `invalid arguments`; never the heading, the heading list or the text |
| warn / debug | `context.ts` (unchanged) | `Path refused (<rule>): vault_append_note <path or link → path>`, `Write called while note changes are off: vault_append_note` |
| error | `write-tools.ts` | `Writing <path> failed`, with the error as detail, as for an edit |
| debug | `journal.ts` (unchanged) | `Journal: recorded vault_append_note <path>; …` |

A link's heading never reaches a log line: the warn line names the resolved path, as an edit by link does; the "Path refused" line names the link without its heading (`resolveNoteArg` logs the link's note part).

## Evidence table

| Requirement (spec) | Today | Planned | Test |
| --- | --- | --- | --- |
| Appends at the end of a note or section | — | `append.ts` (`headingsIn`, `appendAt`), `write-tools.ts` append handler | new `tests/vault-append.test.cjs` (parser, insert point), `tests/vault-write-tools.test.cjs` |
| Line breaks (incl. the note's final line break and a setext heading next, UPDATE-2) | `plan.ts` `replaceOnce` (CRLF fallback) | `append.ts` `appendAt` | `tests/vault-append.test.cjs` (task 5.1) |
| Refusals | `plan.ts` `editRefusal`, `noteMissing`; `results.ts` `headingNotFound` | `plan.ts` `checkAppend`, `appendRefusal` | `tests/vault-write-plan.test.cjs`, `tests/vault-write-tools.test.cjs` |
| Several appends in one step | `write-tools.ts:90` `editNote` in `queue.run` | append handler in `queue.run` | `tests/vault-write-tools.test.cjs` (started without awaiting, as the edit test at line 127) |
| Checked and reviewed like an edit (setting, scopes) | `context.ts:100` `refuseWriteWhenOff`, `context.ts:74` `checkWritableScoped`, `plan.ts:149` `checkEdit` | `checkAppend` | baseline: `tests/vault-write-tools.test.cjs` lines 84, 72, 558, 525, 480; new append cases |
| Review, Decline, marks | `write-tools.ts:122` `journal.record`, `journal.ts:21`, `review.ts:32` (`WriteToolName`) | `WriteToolName` gains `vault_append_note` | baseline: `tests/vault-journal.test.cjs`, `tests/vault-write-tools.test.cjs:62`, `:370`; new: an append's Decline in `tests/vault-journal.test.cjs` or the review tests; Decline of the first of two appends, exact text, also with a user edit above (task 5.1, W2) |
| Sub-agents | `service.ts:136` (one tool set per session; sub-agents share it) | append tool built there | baseline: the sub-agent write test (confirmed or added in task 1.1); new append case |
| Logging | `write-tools.ts` info line, `plan.ts` `refuseWrite` | append info and refusal lines | `tests/vault-write-tools.test.cjs:271`, `:679` and new append cases |
| Descriptions (OFM, apply at once, when to use) | `write-tools.ts` `EDIT_DESCRIPTION`, `session-manager.ts:67` | `APPEND_DESCRIPTION`, edit's pointer line, system message | `tests/vault-write-tools.test.cjs:357`, `:455`; `tests/chat-session-manager.test.cjs` |
| Offered where edit is; `edit` alias | `agent-tool-map.ts:12`, `:22`; `service.ts:151` `writeRules` | append in `VAULT_TOOL_NAMES`, `edit` alias, `writeRules` | `tests/agent-tool-map.test.cjs:12`, `:58` (known by the hook through `chatStaticToolNames`), `tests/vault-tools-service.test.cjs`, `tests/sdk-permissions.test.cjs` (`custom:*` passes it) |
| Session log tool count | `session-manager.ts` "Session created" | count 6 with note changes on | `tests/chat-session-manager.test.cjs` |

## Overlap

Draft PR 31 `fix/note-name-check` (0.13.2) touches `src/core/vault-tools/write-tools.ts`, `plan.ts`, `note-ref.ts`, `tests/vault-write-tools.test.cjs` and `tests/vault-write-plan.test.cjs`, which this change also touches (not `note-ref.ts`). Whichever merges second rebases on `main` (straight history) and takes the next version. Keeping the append's code in its own file (`append.ts`) and its own test file keeps the conflict to the tool list, the type union and a few test cases.

## Risks / Trade-offs

- [The parser and Obsidian disagree on a heading] → the probe in task 1 encodes Obsidian's behaviour in tests; the UI check appends to a heading `vault_read_note` reads, so both tools are seen to agree.
- [The cache and the parser disagree, so `vault_read_note` and the append see a section differently] → only for headings Obsidian itself does not count the same; the read tool keeps the cache (out of scope), and the difference is recorded.
- [The first of two equal headings is not the one the agent meant] → as Obsidian links resolve; the result names the section, and Decline takes it back.
- [A model keeps using `vault_edit_note` for appends] → the edit description's pointer and the append description; checked in the manual run.
- [Overlap with PR 31] → see Overlap.

## Migration Plan

None: a new tool, no setting, no stored data. Rollback is reverting the change.

## Post-archive note: HTML comment end

CodeQL (`js/bad-tag-filter`) flagged the HTML block that opens with `<!--`: it closed only at `-->`. It now also closes at `--!>`, which browsers accept as a comment end. No spec or behaviour change for CommonMark input; `tests/vault-append.test.cjs` covers the new end.
