## ADDED Requirements

### Requirement: A session opens with the conversation's selected agent
A new session SHALL start with the conversation's selected agent. A resumed session SHALL run with the conversation's selected agent, also when it last ran with another one. When a resumed session cannot be set to its agent, the plugin SHALL start a new session instead, as for a session that cannot be resumed.

#### Scenario: A new conversation with an agent
- **GIVEN** a new conversation with `Researcher` selected
- **WHEN** the user sends the first message
- **THEN** a new session is created and `researcher` answers

#### Scenario: A switch resumes the session with the new agent
- **GIVEN** a conversation with "Chat", a session and earlier turns that mention "Heron"
- **WHEN** the user selects `Researcher` and asks which word was mentioned
- **THEN** the message runs in the conversation's resumed session with `researcher`, so the reply can name "Heron"

#### Scenario: The resumed session cannot take the agent
- **GIVEN** a conversation with `Researcher` selected whose last session Copilot resumes but refuses to set to `researcher`
- **WHEN** the user sends a message
- **THEN** the message runs in a new session with `researcher`, and the reply says that the earlier turns were not resumed

### Requirement: A "Chat" conversation asks Copilot about agents only after a note agent
A conversation with "Chat" whose session has never run with a note agent SHALL resume without any request to Copilot to select or deselect an agent. One whose session has run with a note agent SHALL be set back to "Chat" when it resumes. Resuming for an edit SHALL follow the same rules.

#### Scenario: A plain chat resumes without an agent request
- **GIVEN** a conversation that has only ever used "Chat", with a closed session
- **WHEN** the user sends a message
- **THEN** the session is resumed and the main agent answers, and the plugin asks Copilot neither to select nor to deselect an agent

#### Scenario: Back to "Chat" after a note agent
- **GIVEN** a conversation whose session ran with `researcher`, and the user selected "Chat" since
- **WHEN** the user sends a message
- **THEN** the session is resumed and set back to the main agent, and the main agent answers

### Requirement: Switching the agent closes the conversation's session
Selecting another agent in a conversation with an open session SHALL deny the session's open approval cards and close the session, as a model change does, so the next message opens it again with the new agent. The agent can only be switched while no turn runs.

#### Scenario: Close on switch
- **GIVEN** a conversation with an open session
- **WHEN** the user selects another agent
- **THEN** the session is closed, and the next message resumes it

#### Scenario: Another view's conversation
- **GIVEN** two chat views show different conversations, each with an open session
- **WHEN** the user switches the agent in the first view
- **THEN** only the first view's session is closed

### Requirement: A new conversation starts with the default agent
The plugin SHALL offer the setting `defaultAgent` ("Default agent" in the Chat section, under "Default chat model"; `chat` for "Chat" or the name of a valid agent note; default `chat`), stored with the plugin options. A new conversation SHALL start with it when it names a valid agent, else with "Chat". The field SHALL list "Chat" and the valid agents; a saved agent that is not valid SHALL show as selected with "(missing)".

#### Scenario: Fresh install
- **GIVEN** no plugin data has been saved
- **WHEN** the chat creates its first conversation
- **THEN** the conversation's agent is "Chat"

#### Scenario: Change the default agent
- **GIVEN** the chat shows a conversation with "Chat"
- **WHEN** the user sets "Default agent" to `Researcher` and starts a new conversation
- **THEN** the new conversation has `Researcher` selected, without a restart, and the earlier one keeps "Chat"

#### Scenario: The default agent is gone
- **GIVEN** "Default agent" is `researcher` and its note was deleted
- **WHEN** the user opens the settings tab and then starts a new conversation
- **THEN** the field shows "researcher (missing)", and the new conversation starts with "Chat" without a notice

#### Scenario: A default agent with a model
- **GIVEN** "Default agent" is `Reviewer` with `model: gpt-5`, which the catalog offers, and "Default chat model" is Auto
- **WHEN** the user starts a new conversation
- **THEN** the conversation has `Reviewer` selected and uses GPT-5, and the model picker shows GPT-5 and cannot be changed while `Reviewer` is selected

### Requirement: Sessions are logged with their selected agent
The "Session created" and "Session resumed" lines SHALL name the conversation's selected agent (`chat` for "Chat"). A resumed session that cannot be set to its agent SHALL be logged at error with the conversation, the session and the agent.

#### Scenario: A resumed session's line
- **GIVEN** "Log level" is debug and a conversation with `researcher` selected
- **WHEN** its session is resumed
- **THEN** the "Session resumed" line names `researcher`, and no line holds the agent's prompt or description
