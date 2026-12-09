## ADDED Requirements

### Requirement: A conversation keeps its selected agent
A conversation SHALL save its selected agent by name with its other fields, and SHALL have it again after a restart and in every chat view. A conversation saved without one, or with a value that is not text, SHALL load as "Chat" and SHALL otherwise load unchanged. The agent switch lines SHALL be saved with the conversation, SHALL NOT count as activity and SHALL NOT give it its title.

#### Scenario: After a restart
- **GIVEN** a conversation with `Researcher` selected
- **WHEN** the user restarts Obsidian and opens it from the history
- **THEN** `Researcher` is still selected

#### Scenario: A conversation saved by an earlier version
- **GIVEN** a conversation file saved before agents could be selected
- **WHEN** the plugin loads it
- **THEN** it shows its messages and has "Chat" selected

#### Scenario: A malformed value
- **GIVEN** a saved conversation whose agent field is the number `3`
- **WHEN** the plugin loads it
- **THEN** it loads with "Chat" and its messages

#### Scenario: A new conversation with only a switch
- **GIVEN** a new conversation without messages
- **WHEN** the user selects `Researcher` and sends nothing
- **THEN** the conversation is still empty, and is removed at the next load like any empty conversation
