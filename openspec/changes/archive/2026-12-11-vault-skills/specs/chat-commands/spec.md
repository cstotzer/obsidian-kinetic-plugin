## ADDED Requirements

### Requirement: The conversation's skills appear in the / menu
The `/` menu SHALL list the skills the conversation's session gets, with the source tag "Skill", their description and their argument hint, after the plugin's commands as the menu orders sources. A skill with `user-invocable: false` SHALL NOT be listed and SHALL NOT run as a command. The list SHALL follow skill note changes and agent switches while the chat is open. The Copilot CLI's built-in skills SHALL NOT be listed.

#### Scenario: A skill row
- **GIVEN** a valid skill `wiki-ingest` with the description "Turns a raw note into wiki pages" and `argument-hint: "[note]"`
- **WHEN** the user types `/wi`
- **THEN** the menu lists /wiki-ingest with that description, the hint `[note]` and the tag "Skill"

#### Scenario: A skill the user cannot run
- **GIVEN** a valid skill `wiki-internals` with `user-invocable: false`
- **WHEN** the user types `/wiki`
- **THEN** the menu does not list /wiki-internals, and sending `/wiki-internals` gives the unknown-command notice

#### Scenario: The selected agent's skills
- **GIVEN** valid skills `wiki-ingest` and `weekly-review`, and the selected agent has `kinetic-skills: [wiki-ingest]`
- **WHEN** the user types `/`
- **THEN** the menu lists /wiki-ingest and not /weekly-review

#### Scenario: A skill added while the chat is open
- **GIVEN** the chat view is open
- **WHEN** the user creates a valid `Kinetic/skills/Lint links.md` and then types `/li`
- **THEN** the menu lists /lint-links

#### Scenario: /help lists the skills
- **GIVEN** a valid skill `wiki-ingest`
- **WHEN** the user sends `/help`
- **THEN** the block lists /wiki-ingest with its hint and description under the heading "Skills"

### Requirement: Sending /name of a skill runs it as a message
When the first line, ignoring leading blank lines, starts with `/` and the name of a skill the menu lists, the plugin SHALL send the text as a message that runs the skill with the rest of the text as its input. The message SHALL show the text as typed, take the context chips as any message does, wait in the queue while a turn runs, and offer Edit and Regenerate as any message does.

#### Scenario: Running a skill
- **GIVEN** a valid skill `wiki-ingest` whose body says how to turn a raw note into wiki pages
- **WHEN** the user sends `/wiki-ingest [[Raw/Kafka talk]]`
- **THEN** the conversation shows the user message `/wiki-ingest [[Raw/Kafka talk]]` and the reply follows the skill's instructions for that note

#### Scenario: Context chips go along
- **GIVEN** a selection chip is shown above the input
- **WHEN** the user sends `/wiki-ingest`
- **THEN** the selection goes with that message and the chip is gone

#### Scenario: While a reply runs
- **GIVEN** a reply is streaming
- **WHEN** the user sends `/wiki-ingest [[Raw/Kafka talk]]`
- **THEN** it shows as a queued message and is sent after the reply has completed

#### Scenario: Logged without input
- **WHEN** the user sends `/wiki-ingest [[Raw/Kafka talk]]`
- **THEN** the log has one `chat-commands` info line naming `wiki-ingest`, the source `skills` and the result `message`, without the input

## MODIFIED Requirements

### Requirement: Sending /name runs the command instead of a message
When the user sends text whose first line, ignoring leading blank lines, starts with `/` and the name or alias of a command that is not a skill, the plugin SHALL run it with the rest of the text as its input instead of sending a message, also while a turn runs, SHALL clear the input, and SHALL let Up recall the text until Obsidian restarts. A command that cannot run now SHALL NOT run; a notice SHALL give its reason and the text SHALL stay. Context chips SHALL stay for the next message.

#### Scenario: /rename with a title
- **WHEN** the user sends `/rename Q4 plan`
- **THEN** the conversation is titled "Q4 plan", the input is empty and no message appears in the conversation

#### Scenario: Up recalls a command
- **GIVEN** the user sent `/rename Q4 plan`
- **WHEN** the user presses Up in the empty input
- **THEN** the input holds `/rename Q4 plan`

#### Scenario: /rename without a title
- **WHEN** the user sends `/rename`
- **THEN** the rename dialog opens with the current title

#### Scenario: /history
- **WHEN** the user sends `/history`
- **THEN** the conversation picker opens

#### Scenario: /new while a reply runs
- **GIVEN** a reply is streaming
- **WHEN** the user sends `/new`
- **THEN** the turn is cancelled as with the New conversation button, and the new conversation starts empty

#### Scenario: An alias
- **GIVEN** a command registers the alias "ls"
- **WHEN** the user sends `/ls`
- **THEN** that command runs

#### Scenario: The selection stays
- **GIVEN** a selection chip is shown above the input
- **WHEN** the user sends `/help`
- **THEN** the selection chip is still shown and goes with the next message

#### Scenario: A command that cannot run now
- **GIVEN** a source registers a command that cannot run now, with the reason "after the reply"
- **WHEN** the user sends it
- **THEN** a notice says it cannot run now, with that reason, and the input keeps the text
