## ADDED Requirements

### Requirement: The model may load a listed skill
In a chat session, the model SHALL be able to load any skill the session lists that is not marked `disable-model-invocation: true`, without the user typing `/name`; its instructions SHALL be read from the note at that moment. A selected agent SHALL NOT need to list `skill` in its `tools`; a `skill` entry there SHALL be accepted without a warning. The model SHALL never reach a skill the session does not list.

#### Scenario: The curator picks its skill
- **GIVEN** the selected agent `wiki-curator` with `kinetic-skills: [wiki-ingest, lint-links]` and `tools: [read, edit]`
- **WHEN** the user writes "ingest [[Inbox/Raw note]] into the wiki"
- **THEN** the model can load `wiki-ingest`, and it follows the note's body as it is now

#### Scenario: `skill` in an agent's tools
- **GIVEN** an agent note with `tools: [read, skill]`
- **WHEN** the agents are read
- **THEN** the agent is valid and no warning names `skill`

#### Scenario: A skill outside the agent's list
- **GIVEN** valid skills `wiki-ingest` and `weekly-review`, and the selected agent with `kinetic-skills: [wiki-ingest]`
- **WHEN** the model asks to load `weekly-review`
- **THEN** nothing is loaded and the agent is told that `weekly-review` is not one of this conversation's skills

#### Scenario: A sub-agent loads a skill
- **GIVEN** a session that lists `wiki-ingest`, and a sub-agent it started
- **WHEN** the sub-agent loads `wiki-ingest`
- **THEN** the skill loads without a card

### Requirement: A skill not for the model stays out of its reach
A skill whose note has `disable-model-invocation: true` SHALL NOT be loaded by the model; a request for it SHALL be denied, telling the agent that the user runs it with `/name`. The user SHALL still be able to run it with `/name`, and it SHALL stay in the `/` menu.

#### Scenario: The model asks for a user-only skill
- **GIVEN** the valid skill `weekly-review` with `disable-model-invocation: true`
- **WHEN** the model asks to load `weekly-review`
- **THEN** nothing is loaded, no card is shown, and the agent is told that `weekly-review` runs only when the user types `/weekly-review`

#### Scenario: The user runs it
- **GIVEN** the same skill
- **WHEN** the user runs `/weekly-review`
- **THEN** the skill runs as before

### Requirement: Skill notes reload sessions only on a real change
Open chat sessions, the settings sections and the `/` menu SHALL get a new skill list only when a skill's name, note, description, argument hint, flags or ignored fields changed, a skill appeared or went away, or a note became valid or invalid or changed its reason. An edit of a skill's body alone, or of an ignored field's value alone, SHALL NOT reload anything; the next load SHALL use the edited body.

#### Scenario: Opening the settings
- **GIVEN** an open conversation with the skill `wiki-ingest` and no change to any skill note
- **WHEN** the user opens the plugin's settings
- **THEN** the conversation's session does not reload its skills, and the debug line "Skill notes reloaded" says `changed: false`

#### Scenario: A body edit
- **GIVEN** an open conversation with the skill `wiki-ingest`
- **WHEN** the user edits only the body of its note and the model then loads `wiki-ingest`
- **THEN** no reload happens, and the load uses the edited body

#### Scenario: A description edit
- **GIVEN** an open conversation with the skill `wiki-ingest`
- **WHEN** the user changes its `description`
- **THEN** the conversation's session gets the new description within a second, and the debug line says `changed: true`

#### Scenario: An ignored field added while the settings are open
- **GIVEN** the settings tab open and a valid skill `wiki-ingest` without ignored fields
- **WHEN** the user adds `hooks: x` to its frontmatter
- **THEN** the Skills section shows the warning that `hooks` is ignored, and the debug line says `changed: true`
