## ADDED Requirements

### Requirement: A skill the model loads shows as one row
Each skill the model loads SHALL show as one compact row in the tool-row style, "Loaded skill <name>", linking the name to the skill note while a valid skill of that name exists; a failed or refused load SHALL show "Could not load skill <name>" with its short reason. The row SHALL never show the skill's text or the call's arguments, and SHALL be saved and dropped like a tool row. A `/name` run SHALL itself show no row; a later load by the model SHALL show one.

#### Scenario: A load by the model
- **WHEN** the model loads the skill `wiki-ingest`
- **THEN** the reply shows one row "Loaded skill wiki-ingest" in the tool-row style, without a card
- **AND** clicking `wiki-ingest` opens the skill note

#### Scenario: Expanding the row
- **GIVEN** a reply with the row "Loaded skill wiki-ingest"
- **WHEN** the user expands it
- **THEN** it shows neither the skill's instructions nor the call's arguments

#### Scenario: A refused load
- **WHEN** the model asks for a skill the session does not list
- **THEN** the reply shows "Could not load skill <name>" as failed, with "skill not available" on its row and the reason when expanded

#### Scenario: Inside a sub-agent
- **WHEN** a sub-agent loads `wiki-ingest`
- **THEN** the row shows inside that sub-agent's block

#### Scenario: Saved, reloaded and edited
- **GIVEN** a reply with the row "Loaded skill wiki-ingest"
- **WHEN** the user reopens the conversation after a restart
- **THEN** the row is shown again, without the skill's text
- **AND** when the user edits the message of that turn, the row goes with the turn's reply

#### Scenario: A skill gone since
- **GIVEN** a saved reply with the row "Loaded skill wiki-ingest" and the skill note deleted since
- **WHEN** the user opens the conversation
- **THEN** the row shows `wiki-ingest` as plain text, without a link

#### Scenario: A `/name` run
- **WHEN** the user runs `/wiki-ingest`
- **THEN** the run itself shows no "Loaded skill" row
- **AND** if the model loads `wiki-ingest` again during the reply, that load shows its own row
