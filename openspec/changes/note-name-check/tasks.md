# Tasks

Known gaps: fixes no register row (issue #87, found in use; the WRAP-UP task adds it as fixed). Touches vault-tools/chat-session "A bare `Ideas#Goals` (no brackets) refused by `vault_create_note` … shows in the tool row as written" (note-link-create S1): the bare form is now refused as an invalid name; the row still shows the argument as written; status unchanged (open). APPLY and VERIFY add any find here; the register is updated after the merge.

Every group ends with `npm test` and `npm run build:release` passing; `npm run lint` and `npm run typecheck` where code changed. No setting, no migration, `SETTINGS_VERSION` unchanged. Release-worthy (`main.js`): gate V cuts a BRAT beta of the next patch, ARCHIVE bumps (not a task here). Run each command on its own from the repo root, no `cd … &&` chains. Q1 to Q3 (design.md D2, D4, D5) were accepted by Christoph on 2026-12-13 (gate P). Core tests use the fake vault port and the recording log already used by `tests/vault-write-plan.test.cjs` and `tests/vault-write-tools.test.cjs`.

## 1. The name check

- [x] 1.1 Live check in the dev Obsidian (AGENTS.md, Manual checks; dev instance, `browser_evaluate` on `app.vault` in the dev vault only, created test files deleted afterwards): which of `* " \ / < > : | ? # ^ [ ]`, a leading dot, a trailing space or dot, `CON`, and a 256-byte name `app.vault.create` and `app.vault.createFolder` reject on macOS, and their error text; and whether `app.metadataCache.getFirstLinkpathDest` strips `#` or `|` from bare text (`Plan|v2`, `C# notes` with notes `Plan.md` and `C.md` present). Record both here. A rule that Obsidian accepts stays (design.md: same rules everywhere); a rejection the rules miss is recorded as a known-gap candidate, not added. Verify: the table is recorded.

  **Recorded (APPLY-1, 2026-12-13; dev Obsidian 1.15.1, macOS, vault `data-engineering-wiki-main`; `browser_evaluate` on `app.vault` in a scratch folder `zz-name-check`, deleted afterwards).**

  | Input | `vault.create` (note `<name>.md`) | `vault.createFolder` |
  | --- | --- | --- |
  | `* " < > \| ? # ^ [ ]` | accepted | accepted |
  | `:` | rejected: "File name cannot contain any of the following characters: \ / :" | rejected, same text |
  | `\` | rejected: ENOENT (read as a folder separator) | accepted, not indexed |
  | `/` | accepted as a note in a subfolder | "Folder already exists." (the subfolder) |
  | leading dot | rejected: "Cannot read properties of null (reading 'path')", **after the file is written to disk** | accepted, not indexed |
  | trailing space, trailing dot | accepted | accepted |
  | `CON` | accepted | accepted |
  | 256 bytes | rejected: ENAMETOOLONG | rejected: ENAMETOOLONG |
  | 253 bytes (+`.md` = 256) | rejected: ENAMETOOLONG | accepted |

  `metadataCache.getFirstLinkpathDest` with `zzPlan.md` and `zzC.md` present: `zzPlan\|v2`, `zzC# notes`, `zzPlan#` and `zz-name-check/zzPlan\|v2` resolve to nothing (`zzPlan` resolves): it strips neither `#` nor `|`.

  Obsidian rejects nothing the rules miss. The rules refuse more than macOS Obsidian does (`* " < > \| ? # ^ [ ]`, trailing space or dot, `CON`), as decided (same rules on every OS).

- [x] 1.2 Baseline first (AGENTS.md: tests before changing covered code): against today's code, in `tests/vault-note-ref.test.cjs` and `tests/vault-write-plan.test.cjs`, pin what stays: `[[Plan|v2]]` creates `Plan.md`, `[[Ideas#Goals]]` is refused "link with heading", a path argument with `\` is normalized to a folder, the scope refusals of a create keep their text. Verify: `npm test` passes before any other change.
- [x] 1.3 `src/core/vault-tools/note-name.ts` (design.md D0, D1, D3, D5): `checkNoteName(segment, kind)` and `suggestName(segment)`. Tests (new `tests/vault-note-name.test.cjs`): each refused character, several characters named once each in order, leading dot, trailing space, trailing dot, each reserved family with and without an extension and in any case, 255 bytes with `.md` counted for a note and not for a folder (a multi-byte name over the limit), the suggestion (spaces collapse, ends trimmed, leading dots dropped), no suggestion for an empty, reserved or too-long result, and every suggestion passes `checkNoteName`. Verify: `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.

## 2. The create tool

- [ ] 2.1 `checkCreate` (`src/core/vault-tools/plan.ts`, design.md D2, D3): after the scope and existence checks, the note name, then each absent folder without a case twin from the root down; refusal through `refuse(…, 'invalid name', …)` with the text of D3 and the whole cleaned link. Tests, one per spec scenario that a path or link reaches here: "A note name with refused characters", "The suggested link is accepted", "A link-breaking character", "A new folder with a refused name", "An existing folder is not checked" (the folder `Ideas [old]`), "A leading dot and a trailing dot or space", "A Windows reserved name", "A name that is too long"; plus: a name outside the allowed folders gets the scope refusal, not the name refusal (Q2); an existing `C#.md` gets "note exists"; a create under a dot folder that the fake port reports absent is refused for the leading dot (design.md D2). Verify: `npm test`, `npm run lint`, `npm run typecheck` pass.
- [ ] 2.2 `placeNewNote` (`src/core/vault-tools/note-ref.ts`, design.md D4): bare text kept whole; `[[C#]]` refused for `#` with `[[C]]`; the heading refusal's added sentence and link; a `\` in a wrapped link refused; the dropped display text carried in `NewNoteArg`. `parseNoteArg` for the read and edit tools unchanged (the existing read cases stay green). Tests: "Bare link text with a bar", "An empty heading in a create link", "An empty heading on a link that names a note" (`[[C#]]` when `[[C]]` names a note gets the "names a note" refusal), "A hash meant as part of the name", bare text reaches `resolveLink` whole (`Plan|v2`, `C# notes`), bare `C# notes` refused for `#`, `[[A\B]]` refused for `\`, `vault_read_note` of `Plan|v2` still reads `Plan`. Verify: `npm test`, `npm run lint`, `npm run typecheck` pass.
- [ ] 2.3 The create result (`src/core/vault-tools/write-tools.ts`, design.md D4): "The display text `v2` was dropped." after the created link for a bracketed link with display text; no change for other creates. Test: "A bracketed link with display text". Verify: `npm test` and `npm run build:release` pass.
- [ ] 2.4 Log points (design.md D7): recording-Log tests that a refused name logs one `vault-tools` warn line `Write refused (invalid name): vault_create_note <path>` (and the link form for a placement refusal), no error line, no note text ("The refusal is logged once at warn"); a create whose `createIfAbsent` throws still logs at error and returns the write failure. Verify: `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.

## 3. Docs and checks

- [ ] 3.1 Docs: `docs/architecture.md`, the vault tools entry: the name check in `note-name.ts`, run by `checkCreate` on the note and the folders it makes, for any later tool that names a new note (rename, move). AGENTS.md unchanged (no new command, pitfall or workflow). Verify: `npm test` and `npm run build:release` pass.
- [ ] 3.2 Manual check in the dev Obsidian (AGENTS.md, Manual checks; VERIFY runs it): `npm run dev:obsidian -- status` (start if needed), `npm run build`, `npm run dev:obsidian -- reload`, "Agents can change notes" on. In a new "Chat" conversation send: "Create a note named `Plan: v2?` in the folder `Scratch` with the text `hello`." Expected: the first `vault_create_note` row reads "refused: invalid name"; the agent retries with the suggested `[[Scratch/Plan v2]]` and the note `Scratch/Plan v2.md` exists with `hello` (screenshots `.ui-checks/note-name-check-3.2-refused.png`, `.ui-checks/note-name-check-3.2-created.png`). Then "Create a note `[[C#]]` with the text `x`": refused for `#`, the agent offers or creates `[[C]]`. `browser_console_messages` shows no error; the plugin log has the warn line from 2.4 and no error line. Delete the test notes afterwards. Record steps, results and screenshot paths here.
