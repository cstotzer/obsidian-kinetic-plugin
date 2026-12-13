## ADDED Requirements

### Requirement: A create with a name Obsidian cannot use is refused with a valid link
The create tool SHALL refuse, before writing, a new note or new folder whose name holds `* " \ / < > : | ? # ^ [ ]`, starts with a dot, ends with a space or dot, is a Windows reserved name, or is over 255 bytes, on every OS alike. Existing folders SHALL be left alone. The plugin's refusal SHALL show "refused: invalid name", name each refused character once or the rule and where it is, and suggest a valid link.

#### Scenario: A note name with refused characters
- **WHEN** the agent creates `[[Projects/Plan: v2?]]`
- **THEN** nothing is written, the block's row reads "refused: invalid name", and the message starts with "Not a user decision: the plugin refused this call because"
- **AND** it names `:` and `?` once each, says the note name holds them, and suggests `[[Projects/Plan v2]]`

#### Scenario: The suggested link is accepted
- **GIVEN** the agent's create of `[[Projects/Plan: v2?]]` was refused
- **WHEN** the agent creates the suggested `[[Projects/Plan v2]]`
- **THEN** the note `Projects/Plan v2.md` exists with the agent's text

#### Scenario: A link-breaking character
- **WHEN** the agent creates `Notes/Topic [draft]^1.md`
- **THEN** nothing is written, the refusal names `[`, `]` and `^`, and suggests `[[Notes/Topic draft 1]]`, without `.md`

#### Scenario: A new folder with a refused name
- **GIVEN** no folder `Q1:Q2` exists
- **WHEN** the agent creates `Q1:Q2/Plan.md`
- **THEN** nothing is written, the refusal names `:`, says the folder `Q1:Q2` holds it, and suggests `[[Q1 Q2/Plan]]`

#### Scenario: An existing folder is not checked
- **GIVEN** the folder `Ideas [old]` was made by the user and exists in the vault
- **WHEN** the agent creates `Ideas [old]/Plan.md`
- **THEN** the folder's name is not refused, and the note is created if the scope allows it

#### Scenario: A leading dot and a trailing dot or space
- **WHEN** the agent creates `[[Projects/.secret]]`, `[[Projects/Plan.]]` or `Drafts /Plan.md` (the folder `Drafts ` does not exist)
- **THEN** nothing is written, and the refusal names the rule (a leading dot, a trailing dot, a trailing space) and where it is, and suggests `[[Projects/secret]]`, `[[Projects/Plan]]` or `[[Drafts/Plan]]`

#### Scenario: A Windows reserved name
- **WHEN** the agent creates `[[Devices/con]]` or `[[Devices/LPT1.backup]]`
- **THEN** nothing is written and the refusal says the name is reserved on Windows, with no suggested link

#### Scenario: A name that is too long
- **WHEN** the agent creates a note whose name with `.md` is over 255 bytes in UTF-8
- **THEN** nothing is written and the refusal says the name is too long and gives the limit, with no suggested link

#### Scenario: Bare link text with a bar
- **WHEN** the agent creates `Plan|v2`, without brackets and without `.md`
- **THEN** nothing is written, the refusal names `|` in the note name and suggests `[[Plan v2]]`, and no note `Plan` is created

#### Scenario: An empty heading in a create link
- **GIVEN** no note resolves from `[[C]]`
- **WHEN** the agent creates `[[C#]]`
- **THEN** nothing is written, the refusal names `#` in the note name and suggests `[[C]]`, and no note `C` is created

#### Scenario: The refusal is logged once at warn
- **WHEN** the agent creates `[[Projects/Plan: v2?]]` with some text
- **THEN** the log has one `vault-tools` warn line naming `invalid name`, `vault_create_note` and the path, no error line, and no line holds the note's text

## MODIFIED Requirements

### Requirement: A create link places the note as Obsidian does
The create tool SHALL place a note given as a link where Obsidian creates the note for an unresolved link followed from no note: a link with a folder part at that path from the vault root; a link without a folder in the folder "Default location for new notes" gives, where a click on that link in the chat creates it. A bracketed link's display text SHALL be ignored and the result SHALL say so; bare link text SHALL be the whole note name. The scope rules SHALL be checked on the resulting path.

#### Scenario: A link without a folder
- **GIVEN** "Default location for new notes" is the folder `Inbox`, and the vault has no note named "Ideas"
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** the note `Inbox/Ideas.md` exists with the agent's text, and the agent is told that `[[Inbox/Ideas]]` was created

#### Scenario: A link without a folder lands where a click in the chat creates it
- **GIVEN** the vault has no note named "Ideas", whatever "Default location for new notes" is
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** the note is created in the folder where a click on an unresolved `[[Ideas]]` in a reply would create it

#### Scenario: A link with a folder
- **GIVEN** the vault has no folder `Some Folder` and no note named "Scratch"
- **WHEN** the agent creates `[[Some Folder/Scratch]]`
- **THEN** the folder `Some Folder` and the note `Some Folder/Scratch.md` exist, whatever "Default location for new notes" is

#### Scenario: A link without a folder outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, and "Default location for new notes" is the vault root
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** no card opens and nothing is written
- **AND** the agent is told that `[[Ideas]]` is outside the folders the user allows, that new notes without a folder go to the vault root, and to give a link with a folder inside them, such as `[[Projects/Ideas]]`

#### Scenario: A bracketed link with display text
- **GIVEN** no note resolves from `[[Plan]]`, and "Default location for new notes" is the vault root
- **WHEN** the agent creates `[[Plan|v2]]`
- **THEN** the note `Plan.md` is created, and the agent is told that `[[Plan]]` was created and that the display text `v2` was dropped

### Requirement: A create link that names a note or a heading is refused
The create tool SHALL refuse a link that already names a note, as Obsidian would open that note instead of creating one, without naming a note outside the scope; and a link with a heading or block part. The refusal of a link with a heading SHALL also say that `#` cannot be part of a note name and suggest a link without it.

#### Scenario: A link that already names a note
- **GIVEN** the vault has `Projects/Ideas.md`, and Obsidian resolves `[[Ideas]]` to it
- **WHEN** the agent creates `[[Ideas]]`
- **THEN** no card opens, nothing is written, and the agent is told that `[[Ideas]]` already names `[[Projects/Ideas]]` and to use the edit tool

#### Scenario: A link that names a note outside the allowed folders
- **GIVEN** "Allowed folders" holds `Projects`, and Obsidian resolves `[[Diary]]` to `Journal/Diary.md`
- **WHEN** the agent creates `[[Diary]]`
- **THEN** no card opens and nothing is written
- **AND** the agent is told that `[[Diary]]` already names a note outside the folders the user allows, without `Journal/Diary.md` or `[[Journal/Diary]]`

#### Scenario: A link with a heading
- **WHEN** the agent creates `[[Ideas#Goals]]`
- **THEN** no card opens, nothing is written, and the agent is told that a new note's link takes no heading or block

#### Scenario: An empty heading on a link that names a note
- **GIVEN** Obsidian resolves `[[C]]` to `Projects/C.md`
- **WHEN** the agent creates `[[C#]]`
- **THEN** nothing is written, and the agent is told that `[[C]]` already names `[[Projects/C]]` and to use the edit tool, not that `#` is refused

#### Scenario: A hash meant as part of the name
- **WHEN** the agent creates `[[C# notes]]`
- **THEN** nothing is written, the agent is told that a new note's link takes no heading, that `#` cannot be part of a note name, and is given `[[C notes]]` as a link without it
