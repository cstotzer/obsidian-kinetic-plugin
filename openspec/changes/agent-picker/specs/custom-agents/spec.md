## ADDED Requirements

### Requirement: A conversation has one selected agent
Each conversation SHALL have one selected agent: "Chat", Copilot's main agent with the plugin's system message, or one valid agent note, also one with `infer: false`. A conversation without a stored choice SHALL be "Chat". The selected agent SHALL answer the conversation's messages itself, without a sub-agent card; it SHALL get no tool its session does not offer; and "Chat" SHALL keep today's tools and system message.

#### Scenario: A note agent answers
- **GIVEN** a valid agent note `Kinetic/agents/Wiki curator.md` whose prompt asks it to end every reply with "HERON"
- **WHEN** the user selects `Wiki curator` and sends "Say hello"
- **THEN** the reply ends with "HERON", and no card asks to start a sub-agent

#### Scenario: An older conversation
- **GIVEN** a conversation saved before agents could be selected
- **WHEN** the user opens it and sends a message
- **THEN** it runs with "Chat", as it did before

#### Scenario: `infer: false` can be selected
- **GIVEN** a valid agent note with `infer: false`
- **WHEN** the user opens the agent menu
- **THEN** the agent is listed and can be selected

#### Scenario: The selected agent's tools stay within the session's
- **GIVEN** a valid agent note with `tools: [view, bash, shell]`
- **WHEN** the user selects it and asks it to run a shell command
- **THEN** no shell or file built-in starts

#### Scenario: "Chat" can still delegate
- **GIVEN** "Chat" is selected and a valid note agent `researcher` fits the request
- **WHEN** the main agent starts `researcher`
- **THEN** a card asks to start the sub-agent first, as before

### Requirement: The chat shows the selected agent and lets the user switch
A button left of the model picker SHALL show the conversation's selected agent by its icon and its display name next to the icon, with "Agent: <display name>" as tooltip and accessible name. Clicking it SHALL open a menu with "Chat" first, then the valid agent notes by display name, the selected one checked; invalid notes SHALL NOT be listed. The button SHALL be disabled while a turn runs.

#### Scenario: The menu
- **GIVEN** valid agent notes `Researcher.agent.md` and `Wiki curator.md`, an invalid `Draft.md`, and "Chat" selected
- **WHEN** the user clicks the agent button
- **THEN** the menu lists "Chat" (checked), "Researcher" and "Wiki curator", and not "Draft"

#### Scenario: The button names the agent
- **GIVEN** the conversation's selected agent is `Researcher`
- **WHEN** the user hovers over the agent button
- **THEN** the tooltip reads "Agent: Researcher", and the button's accessible name says the same

#### Scenario: The button shows the agent's name next to its icon
- **GIVEN** the conversation's selected agent is `Researcher`
- **WHEN** the chat view is shown
- **THEN** the agent button shows the note agents' icon and "Researcher" next to it
- **AND WHEN** the user selects "Chat"
- **THEN** the button shows the "Chat" icon and "Chat" next to it

#### Scenario: A long name is shortened
- **GIVEN** the selected agent's display name is too long for the button
- **WHEN** the chat view is shown
- **THEN** the button shows the start of the name ending in an ellipsis, on one line, and the tooltip and accessible name carry the full name

#### Scenario: A narrow chat view
- **GIVEN** the chat view is narrower than the width the design names
- **WHEN** the chat view is shown
- **THEN** the button shows only the agent's icon, and the tooltip and accessible name carry the full name

#### Scenario: During a turn
- **WHEN** a reply is streaming
- **THEN** the agent button cannot be clicked until the turn has ended, and it still shows the agent's icon and name

#### Scenario: Another conversation
- **GIVEN** conversation A has `Researcher` selected and conversation B "Chat"
- **WHEN** the user switches from A to B in the history
- **THEN** the button shows the "Chat" icon and "Chat"

### Requirement: Switching the agent keeps the conversation
Selecting another agent SHALL store it with the conversation. In a conversation with messages it SHALL keep the transcript, add a line naming the new agent, and make the next message continue the conversation with the new agent, with the earlier turns known and the current agent notes. The line SHALL be saved and shown again, and SHALL NOT be sent to the model. In an empty conversation only the choice SHALL change.

#### Scenario: Switch mid-conversation
- **GIVEN** a conversation with "Chat" whose first message said "My word is Heron"
- **WHEN** the user selects `Researcher` and asks which word was given
- **THEN** the transcript still shows the earlier messages, then a line "Agent: Researcher", and `researcher` answers "Heron"

#### Scenario: Back to "Chat"
- **GIVEN** a conversation with `Researcher` selected and messages
- **WHEN** the user selects "Chat" and sends a message
- **THEN** the main agent answers, and a line "Agent: Chat" is shown before the message

#### Scenario: The line after a restart
- **GIVEN** the user switched to `Researcher` in a conversation
- **WHEN** the user restarts Obsidian and opens that conversation
- **THEN** the line "Agent: Researcher" is shown where it was, and `Researcher` is still selected

#### Scenario: An empty conversation
- **GIVEN** a new conversation without messages
- **WHEN** the user selects `Researcher`
- **THEN** no line is added, and the first message runs with `researcher`

#### Scenario: A switch brings the current notes
- **GIVEN** an open conversation with "Chat", and the note `Researcher.agent.md` changed to `tools: [read]` since its session opened
- **WHEN** the user selects `Researcher` and sends a message
- **THEN** `researcher` has only the read tools

#### Scenario: Selecting the agent that is already selected
- **WHEN** the user selects the agent that is checked
- **THEN** nothing changes and no line is added

### Requirement: A selected agent that is gone falls back to "Chat"
When a conversation's selected agent is no valid agent note when its session is created or resumed, the conversation SHALL switch to "Chat", save it, show one notice naming the agent and saying the conversation now uses "Chat", and run the message with "Chat".

#### Scenario: The note was deleted
- **GIVEN** a conversation with `Researcher` selected, and `Researcher.agent.md` deleted
- **WHEN** the user sends a message
- **THEN** a notice says that the agent "Researcher" is no longer available and the conversation now uses "Chat"
- **AND** the message runs with "Chat", and the agent button shows "Chat"

#### Scenario: The note became invalid
- **GIVEN** a conversation with `Researcher` selected, and the note edited so it has no `tools` list
- **WHEN** the user sends a message
- **THEN** the conversation falls back to "Chat" with the notice

### Requirement: A selected agent's offered model sets and locks the conversation's model
While the selected agent note has a `model` that the model catalog offers, the conversation SHALL run on that model, and the model picker SHALL show it and SHALL NOT let the user change it, with a tooltip saying that the agent sets the model. Selecting an agent without a `model`, or "Chat", SHALL let the user change the model again; the conversation SHALL keep the model it had last.

#### Scenario: An offered model
- **GIVEN** a conversation using Auto and a valid note `Reviewer.md` with `model: gpt-5` that the catalog offers
- **WHEN** the user selects `Reviewer`
- **THEN** the model picker shows GPT-5 and the next message runs with it

#### Scenario: The model picker is locked
- **GIVEN** `Reviewer` (`model: gpt-5`) is selected and the conversation uses GPT-5
- **WHEN** the user hovers over the model picker and tries to open it
- **THEN** the picker cannot be opened, and its tooltip says that the agent `Reviewer` sets the model

#### Scenario: Unlocking
- **GIVEN** `Reviewer` (`model: gpt-5`) is selected and the conversation uses GPT-5
- **WHEN** the user selects "Chat"
- **THEN** the model picker can be changed again and still shows GPT-5, and the next message runs with GPT-5

### Requirement: An agent's model that is not offered leaves the model free
When the selected agent's `model` is not offered by the model catalog, the model picker SHALL stay changeable, the conversation SHALL keep its model, one notice SHALL say that the agent's model is not offered, and the agent SHALL run without that model.

#### Scenario: A model that is not offered
- **GIVEN** a valid note `Odd.md` with `model: not-a-model`
- **WHEN** the user selects `Odd`
- **THEN** the conversation keeps its model, the model picker can still be changed, and a notice says that `not-a-model` is not offered

### Requirement: Selecting an agent is logged by name
The plugin SHALL log from `custom-agents` at info each agent the user selects (conversation, from, to), at warn each fallback to "Chat" (conversation, agent, reason) and each agent model that is not offered (agent, model). Session lines SHALL name the selected agent. No line SHALL hold a prompt or a description.

#### Scenario: A switch is logged
- **WHEN** the user switches a conversation from "Chat" to `Researcher`
- **THEN** the log has one `custom-agents` info line with the conversation's id, `chat` and `researcher`

#### Scenario: A fallback is logged
- **WHEN** a conversation falls back from a deleted `researcher` to "Chat"
- **THEN** the log has one `custom-agents` warning with the conversation's id, `researcher` and the reason

## MODIFIED Requirements

### Requirement: An invalid agent note is never passed to Copilot
An agent note SHALL be invalid, and never passed to Copilot, when its frontmatter and its flat lines cannot be read, it has no `tools` list, every listed tool was dropped, its body is empty, it has no usable name, or its name is `chat`, is taken by `notes-explorer`, a Copilot CLI built-in sub-agent, or a note earlier in code-point path order. `tools: []` SHALL be valid. Each invalid note SHALL keep its reason.

#### Scenario: Missing tools
- **GIVEN** a note with `description` and a body but no `tools`
- **WHEN** a chat session is created
- **THEN** the session is not offered the agent, and the note's reason says it has no `tools` list

#### Scenario: Every tool dropped
- **GIVEN** a note with `tools: [execute, shell]`
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason names the dropped tools

#### Scenario: An agent without tools
- **GIVEN** a note with `tools: []` and a body
- **WHEN** a chat session is created
- **THEN** the session is offered the agent with an empty tool list, never with all tools

#### Scenario: Empty body
- **GIVEN** a note with valid frontmatter and no text below it
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says it has no prompt

#### Scenario: Name clash between notes
- **GIVEN** `Kinetic/agents/a/Writer.md` and `Kinetic/agents/b/Writer.agent.md`, both otherwise valid
- **WHEN** the agents are read
- **THEN** `Kinetic/agents/a/Writer.md` is offered as `writer`, and the other note is invalid with a reason that links the first

#### Scenario: Reserved names
- **GIVEN** notes named `notes-explorer`, `general-purpose` and `explore`
- **WHEN** the agents are read
- **THEN** all three are invalid, each with a reason that its name is reserved

#### Scenario: The name of "Chat"
- **GIVEN** a note `Kinetic/agents/Chat.md`, otherwise valid
- **WHEN** the agents are read
- **THEN** the note is invalid with a reason that its name is reserved, and the agent menu lists only the built-in "Chat"

#### Scenario: Unreadable frontmatter
- **GIVEN** a note whose frontmatter neither parses as YAML nor has a readable flat `name`, `description` or `tools` line
- **WHEN** the agents are read
- **THEN** the note is invalid, and its reason says the frontmatter could not be read

### Requirement: Each new or resumed chat session gets the current valid agents
Every chat session created or resumed SHALL be offered the Notes Explorer and the valid agent notes as they are when it opens, after any change to the notes or to "Kinetic folder" has been read, and SHALL run with the conversation's selected agent. Starting any other agent SHALL ask first through the sub-agent card.

#### Scenario: A new note reaches the next session
- **GIVEN** an open conversation and a new valid note `Kinetic/agents/Writer.md`
- **WHEN** the user starts a new conversation and sends a message
- **THEN** its session is offered `writer`

#### Scenario: A resumed session
- **GIVEN** a conversation whose session was closed, and the note `Writer.md` edited to `tools: [read]` meanwhile
- **WHEN** the user continues the conversation
- **THEN** the resumed session's `writer` has only the read tools

#### Scenario: A resumed session runs with the selected agent
- **GIVEN** a conversation whose session ran with `writer`, and the user selected `Researcher` since
- **WHEN** the user continues the conversation after a restart
- **THEN** the resumed session runs with `researcher`, not `writer`

#### Scenario: A deleted note
- **GIVEN** the note `Writer.md` was deleted
- **WHEN** the next chat session is created
- **THEN** it is not offered `writer`

#### Scenario: Delegation asks first
- **GIVEN** a valid note agent `researcher` whose description fits the user's request
- **WHEN** the main agent starts it
- **THEN** a card asks to start the sub-agent, and nothing runs before the user allows it
