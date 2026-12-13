# Design: note-name-check

## Context

See proposal.md (Why). Today, on `main` at `e66b445`:

- `checkCreate` (`src/core/vault-tools/plan.ts`) checks the arguments, places the note (`placeNewNote`, `note-ref.ts`), runs the read scope (`checkScoped` or `createScopeRefusal`) and the write scope (`checkWritableScoped`), refuses an existing note or a case twin, then walks the parent folders (a non-folder or a case twin is refused). It never looks at the characters of a name.
- `createNote` (`write-tools.ts`) then calls `VaultPort.createIfAbsent`; the Obsidian adapter (`src/adapters/obsidian/vault.ts`) creates each missing folder and the note. When Obsidian throws (its own check, "File name cannot contain any of the following characters: …", lists the characters the current OS forbids), `createNote` logs an error and returns `writeFailed`: "Writing [[…]] failed inside the plugin; nothing may have been written. Tell the user; do not retry."
- Paths are normalized with Obsidian's `normalizePath` (`ctx.normalize`), which turns `\` into `/`: a backslash in a **path** argument is already a folder separator, as today.

The two link-parsing cases the issue found, confirmed against the code:

| Argument | `parseNoteArg` / `placeNewNote` today | After this change |
| --- | --- | --- |
| `Plan\|v2` (bare, no `.md`) | not wrapped, no `.md`, no location rule → `parseLink`: the first `\|` ends the target, `linkpath` `Plan`; creates `Plan.md` silently | taken whole as the note's name `Plan\|v2`; refused for `\|`, suggests `[[Plan v2]]` (Q1) |
| `[[C#]]` | `parseLink`: `linkpath` `C`, the rest after `#` is empty, so `subpath` is `null`: creates `C.md` silently | if `[[C]]` names a note: today's "link names a note" refusal; otherwise refused, reason `invalid name`, names `#`, suggests `[[C]]` (D4) |
| `[[C# notes]]` | `subpath` heading `notes`: refused "link with heading" ("a new note's link takes no heading or block; give [[C]] and write the heading into the content") | still "link with heading"; the message adds that `#` cannot be part of a note name and offers `[[C notes]]` |
| bare `C# notes` | `parseLink`: heading `notes`, refused "link with heading" | taken whole: refused `invalid name` for `#`, suggests `[[C notes]]` |
| `[[Plan\|v2]]` | display text ignored, creates `Plan.md` | unchanged; the result adds "the display text `v2` was dropped" (Q1) |

## Goals / Non-Goals

**Goals:** one pure name check in core, run on the final path of every create; a refusal the agent can act on in one retry; the two silent link cases above refused.

**Non-Goals:** the adapter, the read and edit tools' parsing, names the user creates, Unicode normalization (see proposal.md, Out of scope).

## Christoph's pick (runs file, pick 1)

> **Also `# ^ [ ]`**, Christoph 2026-12-13 15:59 UTC (card, relayed by the coordinator)

Refused, besides the OS-unsafe set: `#`, `^`, `[`, `]`.

## Christoph's answers at gate P

Q1 (D4), Q2 (D2) and Q3 (D5) were accepted as proposed by Christoph on 2026-12-13 (gate P, 16:13Z).

## Decided by the BRIEF (no user-visible choice)

- The check is in core only (`src/core/vault-tools/`), not in the adapter.
- The same rules on every OS: a vault syncs between them.
- `# ^ [ ]` are refused (Christoph, 2026-12-13).
- The refusal is a plugin refusal through `refuseWrite`; error level only for real write failures.
- No setting.

## Decisions

### D0. Placement (ADR 0011)

A new pure module `src/core/vault-tools/note-name.ts`: `checkNoteName(segment, kind)` returns `ok` or the problem (the refused characters in order of first appearance, or one rule: `leading dot`, `trailing dot`, `trailing space`, `reserved`, `too long`, `empty`), and `suggestName(segment)` returns the cleaned name or `null`. No port, no Obsidian import. `plan.ts` calls it; `note-ref.ts` changes only its parsing for a create.

### D1. The rules

Per segment, in this order, the first failing rule wins (so the message stays short), except that every refused character is listed:

1. Refused characters: `* " \ / < > : | ? # ^ [ ]` (a `/` is always a folder separator, so it never reaches a segment; listed because the spec lists it). Each named once, in order of first appearance.
2. Leading dot (`.secret`). Obsidian hides dot entries, and `.obsidian` / `.trash` are already location rules.
3. Trailing space, then trailing dot (Windows strips both).
4. Windows reserved: the part before the first dot, case-insensitive, is `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9` or `LPT1`–`LPT9` (`con`, `LPT1.backup`, `nul.md`).
5. Too long: over 255 bytes in UTF-8 (Q3).

The note's segment is its name without `.md`; rule 5 counts the file name with `.md` (Q3).

### D2. Which segments, and where the check runs (Q2, accepted by Christoph on 2026-12-13 (gate P))

The check runs on the final, normalized path: the note's name and each folder segment that `createIfAbsent` would make, i.e. each parent that `ctx.port.stat` reports absent and that has no case twin (an existing folder, or one refused as a case twin, is never name-checked: the user made it).

A dot folder (`.hidden/`) is invisible to the vault: Obsidian does not index it, so `ctx.port.stat` (`getAbstractFileByPath`) reports it absent even when it exists on disk. A create under one is therefore name-checked and refused for the leading dot. That is right: the vault tools cannot see it, and `createIfAbsent` would throw creating a folder that exists on disk.

**Pick:** after the read and write scope checks and after the "note exists" / "note exists with other case" checks, in the parent-folder walk: the note name first, then each absent folder from the root down; the first failing segment is refused.

- A scope refusal wins over a name refusal. A name outside the scope is refused by the scope first: that refusal may need the user ("ask the user where"), and fixing the name first would only lead to the scope refusal on the retry. It also keeps every existing refusal word for word.
- An existing note wins too: `[[C#]]` can never exist after this change, but a note `C#.md` the user made does; the agent is told to edit it, which is what it can do.
- Alternative: check the name right after placement, before the scope. Rejected: the agent might fix the name, then hit the scope; and it would refuse names under folders the agent may not even see.

Two name refusals run in placement instead, before the scope, like today's heading refusal (D4): a `\` in a wrapped link (`[[A\B]]`, checked on the link text before placement could turn it into a separator) and the empty heading of `[[C#]]`. The second runs after link resolution, so a `[[C]]` that names a note gets today's "link names a note" refusal, never a suggestion that would only meet it on the retry. Bare link text is not refused in placement: it reaches the name check in the folder walk, in the order above. In a path argument a `\` stays a separator, as today.

### D3. The refusal

Built with `refuse(ctx, CREATE_NOTE, path, 'invalid name', text)` (one warn line, row "refused: invalid name"). The text, for the model:

- characters: `` the note name `Plan: v2?` holds `:` and `?`, which a note name cannot contain. Use [[Projects/Plan v2]] instead ``
- folder: `` the folder `Q1:Q2` holds `:`, which a folder name cannot contain. Use [[Q1 Q2/Plan]] instead ``
- rules: `` the note name `.secret` starts with a dot `` / `` ends with a dot `` / `` ends with a space `` / `` `con` is a name Windows reserves `` / `` the note name is longer than 255 bytes; use a shorter name ``

The suggestion: each refused character becomes a space, runs of spaces collapse to one, then leading dots and trailing dots and spaces are trimmed, then leading and trailing spaces. The suggested link is the whole path from the vault root with the cleaned segment(s), every failing segment cleaned at once (so the retry passes), without `.md` (ADR 0034, `noteLink`). No suggestion when a cleaned segment is empty, reserved or still too long: only the rule is given. The segment is shown in backticks as written (it is a name, not a note link).

### D4. Parsing a create argument (Q1, accepted by Christoph on 2026-12-13 (gate P))

`placeNewNote` gets its own parse instead of the shared `parseNoteArg` split for bare text:

- **Bare text** (not wrapped, no `.md`, no location rule): the whole trimmed text is the link path; `|` and `#` are not split. It goes to `resolveLink` whole (`Plan|v2`, `C# notes`), and, if nothing resolves, is placed and reaches the name check (D2), refused for `|` / `#`. Task 1.1 records whether Obsidian's `getFirstLinkpathDest` strips `#` or `|` from such text.
- **Wrapped `[[…]]`**: parsed as today (`parseLink`), in this order: a heading or block (today's refusal; its text gains `` `#` cannot be part of a note name; if it was meant as part of the name, give [[C notes]] ``, the cleaned link path plus the heading); a `\` in the target (other than the table escape before `|`, already dropped) is refused for `\`; the link is resolved and a link that names a note gets today's refusal; then a `#` with an empty rest (`[[C#]]`) is a name refusal for `#` (suggest `[[C]]`), not a silent drop. All of these run before the scope checks (D2).
- Display text in a wrapped link stays ignored (spec "Note tools take a vault path or a note link"); the result says it was dropped: `Created [[Plan]] (12 characters). The display text \`v2\` was dropped.` `NewNoteArg` carries the dropped text to `createNote`.

**Pick (accepted by Christoph on 2026-12-13 (gate P)):** refuse the bare form, keep the bracketed form and add the success note. Alternative: refuse display text in both forms. Rejected: a bracketed link with display text is a valid Obsidian link and the read tools accept it; refusing it only for create would be a second rule for the same syntax. The spec's "A create link places the note as Obsidian does" is modified to match.

### D5. Q3: the byte limit (accepted by Christoph on 2026-12-13 (gate P))

**Pick:** 255 bytes per segment in UTF-8 (ext4, APFS, NTFS all limit a name to 255 bytes or UTF-16 units; UTF-8 bytes is the stricter of the two for most text), and the note's file name counts with its `.md` (so the name itself may have at most 252 bytes): the file system sees `Name.md`. Folder segments count as written. Alternative: count characters. Rejected: an emoji-heavy or CJK name passes a character count and still fails the file system.

### D6. What does not change

The adapter (`createIfAbsent`) and its error path stay: a write that throws for any other reason (disk full, permissions, a name some OS rejects that the rules miss) is still a real failure, logged at error, `writeFailed`. The read and edit tools still use `parseNoteArg` unchanged. The tool descriptions stay as they are: the refusal teaches the rule when it matters (no extra tokens on every turn).

### D7. Log points (ADR 0015)

| Source | Level | When | Text | Redaction |
| --- | --- | --- | --- | --- |
| `vault-tools` | warn | a create refused for its name (D3, D4) | `Write refused (invalid name): vault_create_note <path or link>` (the existing `refuseWrite` line; for a refusal in placement the link's note part, as other placement refusals) | no note text; the name is the path, logged as every write refusal logs it |
| `vault-tools` | warn (changed text only) | heading refusal | unchanged line `Write refused (link with heading): …` | as today |
| `vault-tools` | error | real write failure | unchanged `Writing <path> failed` | as today |

No new source, no second line per refusal, no `console.*`. Each point gets a recording-Log test (source, level, text, no content).

### D8. Libraries considered

| Library | What it does | Why not |
| --- | --- | --- |
| `sanitize-filename` | Replaces OS-unsafe characters and reserved names | Sanitizes silently (we refuse and suggest); does not know `# ^ [ ]`; a production dependency for ~20 lines |
| `filenamify` | Same, ESM-only, configurable replacement | Same reasons; ESM-only adds test friction (`node-diff3` precedent) |
| `valid-filename` | Boolean check | No reason, no suggestion |

None taken: a short rule list in core.

### D9. No ADR

The rules are local to the create tool; they constrain no other capability. If a rename or move tool comes later, it should reuse `note-name.ts`; tasks.md notes that in `docs/architecture.md`.

## Evidence

| Claim | Source |
| --- | --- |
| `checkCreate` never checks characters | `src/core/vault-tools/plan.ts` 229–289 on `e66b445` |
| A throw in `createIfAbsent` becomes `writeFailed` ("do not retry") | `write-tools.ts` 136–144, `results.ts` 99–106 |
| `Plan\|v2` creates `Plan`; `[[C#]]` creates `C` | `note-ref.ts` `parseLink` (first `\|` ends the target; an empty rest after `#` gives `subpath: null`) and `placeNewNote` |
| `\` becomes `/` in a path | `normalizePath` via `ctx.normalize` (`src/adapters/obsidian/vault.ts` 25) |
| Obsidian's own error lists the current OS's forbidden characters | Obsidian forum reports of "File name cannot contain any of the following characters" (e.g. `\ / :` on macOS); APPLY confirms live in the dev vault (task 1.1) |
| `# ^ [ ] \|` break links | Obsidian file explorer warning on rename; Christoph's pick 1 |

## Risks / Trade-offs

- [The rules refuse a name the user's OS would accept, e.g. `Plan?` on macOS] → by decision (same rules everywhere, a vault syncs); the suggestion makes the retry cheap.
- [A model loops on a name it keeps getting wrong] → the suggested link always passes the name check (the suggestion is checked before it is offered; no suggestion when it would not). The retry can still meet a scope refusal or an existing note for a placement refusal (`[[A\B]]`), as for any create; `[[C#]]` is resolved first, so its suggestion never names an existing note.
- [Bare text with `#` meant as a heading (`Ideas#Goals`) now gets "invalid name" instead of "link with heading"] → the message names `#` and gives a valid link; the wrapped form keeps the heading wording.
- [Obsidian rejects something the rules miss] → still a real failure at error, as today; APPLY's live check (task 1.1) lists what Obsidian rejects so the gap is known.

## Migration Plan

None: no setting, no stored data. Rollback is reverting the change.
