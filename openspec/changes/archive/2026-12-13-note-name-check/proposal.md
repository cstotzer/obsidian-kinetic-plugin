# Proposal: note-name-check

## Why

In daily use (Christoph, 2026-12-13) the agent asked `vault_create_note` for a note whose name Obsidian cannot create. Obsidian threw, and the agent got the generic "failed inside the plugin … do not retry", so it gave up instead of picking a valid name. The plugin never checks a new note's name before it writes, so a mistake the agent could fix in one retry ends the task.

## What Changes

- The create tool checks the new note's name and the name of every folder the create would make, once the note's final path is known, and refuses a name Obsidian cannot create or that breaks links, on every OS alike:
  - the characters `* " \ / < > : | ?` and the link-breaking `# ^ [ ]`;
  - a leading dot, a trailing space or dot;
  - a Windows reserved name (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), with or without an extension;
  - a name longer than 255 bytes.
  An existing folder on the path is left alone.
- The refusal is the plugin's ("Not a user decision: …"), its row reads "refused: invalid name", and it names the character(s) or the rule, says whether the note name or a folder holds it, and suggests a valid link (each refused character becomes a space, spaces collapse, the ends are trimmed). Nothing is written. A real write failure keeps today's message.
- Bare link text in a create argument (no brackets, no `.md`) is taken whole as the note's name: `Plan|v2` is refused for its `|` instead of quietly creating `Plan` (Q1, accepted by Christoph at gate P, design.md D4).
- A `#` in a bracketed create link: `[[C#]]` (empty heading) is refused for the `#` instead of quietly creating `C`, unless `[[C]]` already names a note, which gets today's "names a note" refusal; the refusal of a link with a heading (`[[C# notes]]`) also says that `#` cannot be part of a note name and suggests a link without it.
- A bracketed link with display text (`[[Plan|v2]]`) keeps creating `Plan`; the result now says the display text was dropped (Q1).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-tools`: one new requirement, the create tool's name check and its refusal. "A create link places the note as Obsidian does" now ignores display text only in a bracketed link, says in the result that it was dropped, and takes bare link text whole as the note's name. "A create link that names a note or a heading is refused" adds the `#` sentence and two scenarios (`[[C#]]` when `[[C]]` names a note, a `#` meant as part of the name).

## Out of scope

- Renaming or moving notes (no such tool yet).
- Checking the names of notes the user creates.
- The read and edit tools' link parsing (`Plan|v2` still reads `Plan`).
- Unicode normalization or case folding beyond today's checks.
- A setting for the rules: there is none.

## Settings and log output

- No setting is added or changed (plugin-settings untouched).
- Log output (diagnostics-logging): a refused name logs one `vault-tools` warn line, `Write refused (invalid name): vault_create_note <path>`, through the existing refusal path; no new source, no note content. The error line for a real write failure stays as it is.

## Known gaps

- Fixes no row in the register: the bug was found in use and reported as issue #87; the WRAP-UP task adds it as fixed.
- Touches vault-tools/chat-session "A bare `Ideas#Goals` (no brackets) refused by `vault_create_note` … shows in the tool row as written" (note-link-create S1): the bare form is now refused as an invalid name instead of a link with a heading; the row still shows the argument as written. Status unchanged (open).
- Finds none so far; APPLY and VERIFY add any find to `tasks.md`.

## Release

Release-worthy (it changes `main.js`): a fix, next patch (`0.13.2` as of `main` at `e66b445`). Gate V cuts the BRAT beta, ARCHIVE bumps.

## Impact

- `src/core/vault-tools/`: a new pure name check (rules and suggestion), called from `checkCreate` (`plan.ts`); `placeNewNote` (`note-ref.ts`) keeps bare text whole and refuses `#` in a create link; the create result in `write-tools.ts`.
- No adapter change, no new port, no new dependency.
- Tests: `tests/vault-write-plan.test.cjs`, `tests/vault-note-ref.test.cjs`, `tests/vault-write-tools.test.cjs`.
