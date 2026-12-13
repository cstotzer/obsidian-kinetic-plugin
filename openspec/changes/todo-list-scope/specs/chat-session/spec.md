## MODIFIED Requirements

### Requirement: The chat shows the agent's todo list
When the agent keeps a todo list in a conversation, the chat SHALL show it as a checklist above the status line, with each item's title and status (pending, in progress or done), and SHALL update it when the agent changes the list. When a new prompt starts or the conversation's Copilot session reopens, and every item shown is done, the chat SHALL hide those items for the rest of that session. When the list cannot be read, the chat SHALL hide the checklist for that session and go on without it.

#### Scenario: A three-step task
- **WHEN** the agent creates a todo list with three items and later marks them done
- **THEN** the checklist shows the three items, first unchecked, then checked

#### Scenario: A finished list stays until the next prompt
- **GIVEN** the agent marked every item of its todo list done and the reply ended
- **THEN** the checklist still shows the items, all checked

#### Scenario: A finished list is hidden at the next prompt and the new list shows alone
- **GIVEN** the checklist shows three items, all checked, in a conversation with "Chat" or a note agent
- **WHEN** the user sends the next prompt
- **THEN** the checklist is hidden
- **AND WHEN** the agent then creates a todo list with two items
- **THEN** the checklist shows only those two items

#### Scenario: A half-done list keeps showing at the next prompt
- **GIVEN** the checklist shows three items, two checked and one pending
- **WHEN** the user sends the next prompt
- **THEN** the checklist still shows all three items

#### Scenario: A hidden item taken up again
- **GIVEN** a finished list was hidden at the user's last prompt
- **WHEN** the agent sets one of its items back to in progress
- **THEN** the checklist shows that item, and not the other hidden items

#### Scenario: A reopened conversation whose list is finished
- **GIVEN** a conversation whose agent finished its todo list, and whose Copilot session was closed (for example after a restart)
- **WHEN** the user sends a message in the conversation and its session is resumed
- **THEN** the finished list is not shown, and items the agent adds in that turn show on their own

#### Scenario: The list cannot be read
- **WHEN** reading the todo list fails
- **THEN** no checklist is shown for the rest of that session, the reply is not affected, and the failure is logged
