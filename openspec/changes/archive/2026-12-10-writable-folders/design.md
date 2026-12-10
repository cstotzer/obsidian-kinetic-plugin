# Design

## Context

See proposal.md (Why). Today, on `main` at `da39fb7` (0.3.0):

- **The scope.** `checkLocation` (`src/core/vault-tools/scope.ts:70`, rules absolute, parent, config, trash), `effectiveFolders` (`:99`, "Allowed folders" → `EffectiveFolders { folders, kinetic, ignored, hadEntries, hadOthers }`), `checkPath` (`:131`, the one scope check of every tool; rule `kinetic folder` before `allowed`), `listedFolders` (`:96`). `ScopeRule` (`:8`) and `IgnoredReason` (`:11`).
- **The tools' context.** `scopeOf(ctx)` (`src/core/vault-tools/context.ts:25`) computes the scope from the live settings on each call (ADR 0012); `refuseWriteWhenOff` (`:32`) refuses a write while "Agents can change notes" is off, with a warn line; `checkScoped` (`:39`) checks a path and logs a refusal as `Path refused (<rule>): <tool> <path>` at warn (debug for the Kinetic folder).
- **The write checks.** `checkEdit` (`src/core/vault-tools/plan.ts:140`) resolves the path or link through `resolveNoteArg` with the read scope (`:158`), then checks the note exists (`:169`). `checkCreate` (`:205`) places the note (`placeNewNote`, ADR 0035, `:216`), checks the final path against the read scope (`:226` for a path, `createScopeRefusal` `:181` for a link, which adds where new notes go and a suggested link when "Allowed folders" refuses a link without a folder, `:190`–`:196`), then exists, case and parent folders. The write handlers (`src/core/vault-tools/write-tools.ts:90`, `:130`) call `refuseWriteWhenOff` first, then these checks, then write inside the note's queue.
- **Refusals.** `refused(reason, message)` (`src/core/vault-tools/results.ts:25`) builds every plugin refusal ("Not a user decision: …", row "refused: <reason>"); `scopeRefused` (`:29`).
- **Settings.** `VaultToolsSettings { vaultWriteToolsEnabled, vaultToolsFolders }` (`src/core/vault-tools/settings.ts:8`), section keys (`:26`), `folderEntries` (`:21`). The tab section (`src/ui/settings/vault-tools-section.ts:39`) renders the toggle, then "Allowed folders" as a text area saved on blur (`:54`–`:71`) with its notes block `kinetic-vault-tools-folder-notes` inside the description (`:74`–`:84`), fed by the context's `checkFolders` (`src/ui/settings/context.ts:70`, bound in `src/main.ts:1045`).
- **Sub-agents.** `ChatSessionManager.limitAgentTools` (`src/core/chat-session/session-manager.ts:323`) gives each note agent the intersection of its tools and the session's `PluginTool` objects, so a note agent reached by delegation calls the same handlers as the chat. The Notes Explorer has the read tools only (`src/core/vault-tools/notes-explorer.ts:21`).
- **Logging.** The read scope logs no summary of the effective folders when a session's tools are built, so the write scope adds none either (brief, log point 2: "otherwise none").
- **Decline** (`src/core/vault-tools/review.ts`) does not read the scope or the settings.

### Evidence: baseline requirements touched (tests first)

| Requirement | Today | Planned | Test (today → planned) |
| --- | --- | --- | --- |
| vault-tools: The user limits vault tools to allowed folders (an entry narrows reads and writes; ignored entries listed; all ignored = empty) | `scope.ts:99`, `:131`; `vault-tools-section.ts:74`–`:84` | unchanged; the write scope is computed from its result | `tests/vault-scope.test.cjs:88`, `:102`; `tests/vault-write-tools.test.cjs:72`; `tests/settings-tab.test.cjs:711` → kept green, task 1.1 adds an all-ignored write case |
| vault-tools: The Kinetic folder is hidden … unless Allowed folders opens it | `scope.ts:151`–`:156` | a writable entry there counts only where it passes `checkPath` with full access | `tests/vault-scope.test.cjs:165`, `:188`; `tests/vault-write-tools.test.cjs:480` → task 2.2 |
| vault-tools: The user turns note changes on and off | `context.ts:32`; `write-tools.ts:92`, `:132` | unchanged, still checked first | `tests/vault-write-tools.test.cjs:84`, `:338` → task 2.4 adds "off wins over writable" |
| vault-tools: Sub-agents use the vault tools like the agent that started them (MODIFIED) | `session-manager.ts:323` | unchanged code; the write scope lives in the shared handlers | `tests/chat-session-manager.test.cjs:1772` → task 1.1 adds "a note agent's write tool is the session's tool object", task 2.5 the refusal |
| vault-tools: Vault writes are logged without note content (MODIFIED) | `plan.ts:96`, `context.ts:48` | new warn line `Path refused (writable): …` | `tests/vault-write-tools.test.cjs:101`, `:271` → task 2.4 |
| vault-tools: A create link places the note as Obsidian does (create outside the scope gets the hint) | `plan.ts:181`–`:198` | the same hint for the write scope | `tests/vault-write-tools.test.cjs:423`; `tests/vault-write-plan.test.cjs` → task 2.4 |
| vault-tools: Decline does not depend on the scope or the note-changes setting (MODIFIED) | `review.ts` (no scope read) | unchanged | task 1.1 adds the case against today's code (scope narrowed after the write), task 2.5 the writable variant |
| plugin-settings: The settings tab has one section per capability (MODIFIED) | `vault-tools-section.ts:39` | third setting under "Vault tools" | `tests/settings-tab.test.cjs:131` → task 3.2 |
| plugin-settings: Plugin options start from their defaults; an invalid saved option falls back | `settings.ts:27`–`:31` | new list, default `[]` | `tests/settings-sections.test.cjs` → task 2.1 |

## Goals / Non-Goals

**Goals:**

- Raw sources and reference notes stay readable and cannot be changed by an agent, across several wikis, with plain folders.
- One place decides the write scope (core, next to `effectiveFolders`), and every write tool, now and later, calls it.
- Nothing changes for a user who leaves the field empty.

**Non-Goals:**

- Wildcards, per-agent folders (A9), a read-only marker in the chat or on chips, new write tools (V13), any change to Decline, telling the agent the folders up front.

## Decisions

### Accepted picks (runs file, 2026-12-09)

Pick 1 was answered by Christoph in the BRIEF thread: "a" (2026-12-09 22:10:29Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5WTtxXNixRemTnoPMdXRoDM`). Pick 2 rests on Christoph's earlier discussion of #67 against "Agents can change notes" (fine with it as long as several wikis are possible, coordinator's relay). Picks 2 to 12 are recommended by the BRIEF, not objected to. No pick in the runs file differs from the brief.

- **P1. Several wikis as plain folders. Accepted (Christoph: "a").** One folder per line, like "Allowed folders"; no `*`. A later change if asked for.
- **P2. "Agents can change notes" stays the switch. Accepted (recommended).** "Writable folders" only narrows while it is on; off still refuses every write with "note changes off", checked first.
- **P3. Empty = "Allowed folders". Accepted (recommended).** No migration; existing setups unchanged.
- **P4. Entries outside the read scope are ignored. Accepted (recommended).** Same rules as an allowed entry (absolute, `..`, config folder, `.trash`), plus "outside the allowed folders"; a Kinetic-folder entry counts only where "Allowed folders" opens that part (ADR 0042).
- **P5. Every entry ignored: nothing writable. Accepted (recommended).** A warning under the field.
- **P6. The refusal. Accepted (recommended).** Both write tools check after the read scope and before writing (a create on the place it would be put, ADR 0035); a "Not a user decision" refusal with the rule `writable` that names the writable folders and tells the agent not to write the content elsewhere but to ask the user (UPDATE-1, D4). Tool descriptions stay as they are.
- **P7. Sub-agents share the session's write scope. Accepted (recommended).** A test.
- **P8. Logging: one warn line per write-scope refusal. Accepted (recommended).**
- **P9. Size: about 11 tasks, split past 15. Accepted (recommended).** 12 tasks; no split.
- **P10. ADR 0045, Proposed until gate P. Accepted (recommended).**
- **P11. Decline unchanged. Accepted (recommended).**
- **P12. Known gaps as in proposal.md. Accepted (recommended).**

### D1. The stored setting

`VaultToolsSettings.vaultWritableFolders: string[]`, default `[]`, read with `readList(…, isString)` and `folderEntries` like `vaultToolsFolders`; an invalid entry stays stored and visible (the scope ignores it). Added to the section's `keys` and `write`. A new setting with a default: no migration, no `SETTINGS_VERSION` raise (ADR 0013).

### D2. The effective write folders (core, `scope.ts`)

```ts
export type WritableIgnoredReason = IgnoredReason | 'outside the allowed folders';
export interface WritableFolders {
  /** null: no entry, the write scope is the read scope. [] with entries: nothing is writable. */
  folders: string[] | null;
  ignored: { entry: string; reason: WritableIgnoredReason }[];
  hadEntries: boolean;
}
export function effectiveWritableFolders(entries: readonly string[], scope: ScopeContext): WritableFolders;
export function checkWritable(path: string, writable: WritableFolders):
  | { ok: true } | { ok: false; rule: 'writable'; message: string };
```

Each trimmed, non-empty entry goes through `checkLocation` (ignored as "outside the vault", "config folder" or ".trash", exactly as in `effectiveFolders`; the root is "outside the vault"), then through `checkPath(entry, 'folder', scope)`: only `ok` with `access: 'full'` keeps it. Anything else, including a pass-through ancestor of an allowed folder and a Kinetic-folder entry that "Allowed folders" does not open, is ignored as "outside the allowed folders". Kept entries are normalized and deduplicated. `checkWritable` runs on a path that already passed the read scope: `folders === null` passes, `[]` refuses with the "nothing writable" message, otherwise the path must be within one folder. `ScopeRule` gains `'writable'`, so `scopeRefused` builds the refusal.

`checkPath` and `ScopeContext` are unchanged: reads never compute the write scope. `context.ts` adds `writableOf(ctx, scope)` (reads `vaultWritableFolders` live, ADR 0012) and `checkWritableScoped(ctx, scope, tool, path, { link?, placement? })`, which logs the refusal (log points below), builds the create-from-link hint and returns the `ToolFailure`.

### D3. Where the write tools check it

- **Edit:** in `checkEdit`, right after `resolveNoteArg` returns the path and before the note's `stat`. A link is resolved with the read scope, so a link to a raw source resolves and is then refused as `writable`, not as "not found".
- **Create:** in `checkCreate`, after the read-scope check of the final path (both branches) and before the exists, case and parent-folder checks.
- `refuseWriteWhenOff` stays first in both handlers. Every later write tool (V13 append, move, frontmatter) calls `checkWritableScoped` after its read-scope check (ADR 0045).

### D4. Texts

- Row reason: `refused: writable`.
- A note outside the writable folders (edit, create by path or by a link with a folder): `<[[link]]> is outside the folders the user lets agents change, so nothing was written; you can still read it. Writable folders: \`Wiki/test/pages\`, \`Wiki/test/meta\`. Do not create or change another note instead; tell the user and ask where it should go` (after "Not a user decision: the plugin refused this call because "; full stop added by `refusal()`).
- Every entry ignored: `no folder is writable: every entry in "Writable folders" is ignored, so nothing was written. Do not create or change another note instead; tell the user and ask where it should go`.
- Create from a link without a folder (Q1): `[[Ideas]] is outside the folders the user lets agents change: \`Wiki/test/pages\`. New notes without a folder go to the vault root; give a link with a folder inside them, e.g. [[Wiki/test/pages/Ideas]]. If the user named a folder for the note, do not put it in another one; tell the user and ask where it should go`, built like today's `createScopeRefusal` hint. The hint stays: it supplies a missing folder, not a different place.
- **Do not write elsewhere (UPDATE-1, accepted by Christoph on 2026-12-10).** At gate V, with beta 0.5.0-beta.1, the agent answered a `writable` refusal by creating the note in another folder: the refusal listed the writable folders without saying they are not an alternative. Christoph chose to fold the fix into this change (route 1, 2026-12-10 16:54:29Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5VRxv1HDt9C2VuPVUANuDeN`). So each `writable` refusal ends with the instruction above: the two "outside" texts and the "nothing writable" text with "Do not create or change another note instead; tell the user and ask where it should go", the create-from-link text with its narrower form, which keeps the hint but forbids a folder other than the one the user named. The "Not a user decision" prefix, the `writable` rule and the row stay. - **The same for a write refused by the read scope (UPDATE-1, accepted by Christoph on 2026-12-10, message `cmsg_01JFeYtwwdns7gBVg3jASaW5RkRhuw8pytoxEMswkYGJWR`: "Can we include this as well?").** When `vault_create_note` or `vault_edit_note` is refused with the rule `allowed` or `kinetic folder` (an edit's path or link, a create by path, a create from a link), the message also ends with "Do not create or change another note instead; tell the user and ask where it should go"; the "Allowed folders" create-from-link hint (`createScopeRefusal`) ends with the narrower form, as for `writable`. The sentence is added where the write tools turn a read-scope refusal into their result (`plan.ts`: `checkEdit` after `resolveNoteArg`, `checkCreate` after `checkScoped`, `createScopeRefusal`), never in `checkPath`: the read tools' refusals and texts stay unchanged. Other refusals of a bad path (outside the vault, config folder, not Markdown) are unchanged. Examples: `[[Archive/Plan]] is outside the folders the user allows: \`Wiki\`. Do not create or change another note instead; tell the user and ask where it should go`; `\`Kinetic\` holds the user's agent configuration and is not available to vault tools; the user can open it by adding it, or a folder inside it, to "Allowed folders". Do not create or change another note instead; tell the user and ask where it should go`.
- Notes are named by their full-folder link (ADR 0034), folders in inline code; never `.md`.

### D5. The settings field (`src/ui/settings/`)

- **"Writable folders"**, a text area right after "Allowed folders" (rows 3), placeholder `Wiki/data-platform/pages` / `Wiki/data-platform/meta`, saved on blur when the entries changed, a failed save logged as `Saving "Writable folders" failed` (as for "Allowed folders").
- Description (`WRITABLE_FOLDERS_DESCRIPTION`): `One folder per line, inside "Allowed folders". Agents create and edit notes only there; they still read every allowed folder. Empty: the same as "Allowed folders". Applies only while "Agents can change notes" is on.`
- Notes under the field, inside its description, in a div with the existing class `kinetic-vault-tools-folder-notes` (no new CSS): `Ignored: Archive (outside the allowed folders), ../x (outside the vault)` (`ignoredText` generalised to both reasons), and when entries exist and none is kept, a `mod-warning` line `NO_WRITABLE_WARNING`: `No folder is writable: every entry is ignored. Agents can't create or change any note until you fix or clear this list.`
- The notes update while the user types in either field: the section keeps the typed "Allowed folders" text and redraws both note blocks from it. New context method `checkWritableFolders(writable: readonly string[], allowed: readonly string[]): WritableFolders`, bound in `main.ts` next to `checkFolders` (same normalize, config folder and Kinetic folder).
- "Agents can change notes" and its description are unchanged.

### D6. Sub-agents

No code: the write scope is read inside the shared handlers, which `limitAgentTools` hands to note agents as the session's own objects. Tests pin both halves (the object identity, task 1.1; the refusal through a note agent's tool, task 2.5).

### Open design questions (Proposed)

- **Q1. Create placement. Proposed: refuse and suggest a link in the first writable folder.** A create from a link without a folder that Obsidian's new-note location puts outside the writable folders gets the same kind of hint `createScopeRefusal` gives today for "Allowed folders": where such notes go and an example link inside the first writable folder. The agent can retry at once; the brief's default (refuse, name the folders) is contained in it. When nothing is writable, the plain "nothing writable" message.
- **Q2. Kinetic-folder entries. Proposed: confirm.** A writable entry in the Kinetic folder counts only where an allowed entry opens that part; otherwise it is ignored as "outside the allowed folders" (the same reason as any other entry outside the read scope, no separate Kinetic message). This falls out of D2's `checkPath` test and keeps ADR 0042's rule in one place.
- **Q3. Names. Proposed:** setting key `vaultWritableFolders`; label "Writable folders"; rule and row `writable` / `refused: writable`; texts as in D4 and D5; no new CSS class (reuse `kinetic-vault-tools-folder-notes` and `mod-warning`); log line as below.
- **Q4 (new). An entry wider than the allowed folders. Proposed: ignore it.** With "Allowed folders" `Wiki/a/pages` and "Writable folders" `Wiki`, `Wiki` is ignored ("outside the allowed folders") rather than clipped to `Wiki/a/pages`. Clipping would make the field say more than it does; the ignored line shows the user what to fix. The other way (clip to the intersection) is one more rule in `effectiveWritableFolders`, if Christoph prefers it.

### ADR

[ADR 0045](../../../docs/adr/0045-writes-have-their-own-folder-scope-inside-the-read-scope.md), **Proposed**: writes have their own folder scope inside the read scope; "Agents can change notes" stays the switch; every later write tool checks it; per-agent scopes (A9) only narrow it. It amends ADR 0037 Decision 2. ADR 0037 gets an "Amended by 0045" line and `docs/adr/README.md` a row once gate P accepts it (task 4.1).

### Libraries considered

None. The scope is a few path comparisons on the existing `checkLocation` and `checkPath`.

### Log points

| Source | Level | What | Redaction | Where |
| --- | --- | --- | --- | --- |
| `vault-tools` | warn | `Path refused (writable): <tool> <path>`; for a create from a link `<tool> <link> → <path>` (as today's create line) | paths and the link's note part only; never note text, `old_text`, `new_text` or `content` | `checkWritableScoped` in `src/core/vault-tools/context.ts` |
| `vault-tools` | — | No summary of the effective write folders when a session's tools are built: the read scope logs none either | — | — |
| `vault-tools` (settings tab) | error | `Saving "Writable folders" failed` with the error as detail | no entry values in the text | `src/ui/settings/vault-tools-section.ts` |

### Overlap with `agent-picker` (in VERIFY on `feat/agent-picker`)

Both touch `src/main.ts` (different places: the settings context here, the chat wiring there), `tests/settings-tab.test.cjs`, `tests/settings-sections.test.cjs`, `tests/chat-session-manager.test.cjs`, `docs/architecture.md`, `AGENTS.md` and `docs/adr/README.md` (0044 there, 0045 here). **Both MODIFY the plugin-settings requirement "The settings tab has one section per capability, in a fixed order"**: agent-picker adds "Default agent" under "Chat", this change "Writable folders" under "Vault tools". Whichever merges second rebases on `main` (straight history), re-copies that requirement from the then-current main spec with both lines, re-runs `openspec validate --strict`, and takes the next minor. No vault-tools code overlaps.

### Platform

None: paths go through the port's `normalize` and `checkLocation`, which already refuses Windows absolute paths and backslash `..`.

## Risks / Trade-offs

- **A link to a raw source still resolves for an edit** and is refused as `writable`: the agent learns the note exists. Intended: it may read it anyway.
- **The refusal teaches the folders only after a failed call.** One wasted call per conversation at most; tool descriptions stay stable per session (P6).
- **An ignored entry silently narrows nothing** until the user reads the line under the field; the all-ignored case fails closed with a warning.
- **The CLI's "The user rejected this tool call" prefix** may still precede the refusal (known gap, unchanged).
