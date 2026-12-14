## ADDED Requirements

### Requirement: The model loads a skill without a card
Chat sessions, and the sub-agents they start, SHALL be offered the Copilot CLI's `skill` tool. A load of a skill the session lists for the model SHALL run without a card. Every tool the skill then uses SHALL ask or run as it would without the skill; a skill's `allowed-tools` SHALL NOT approve anything. Any other load SHALL be denied before it runs, without a card, telling the agent why. If the decision fails, the load SHALL be denied.

#### Scenario: The model loads a listed skill
- **GIVEN** a conversation whose session lists the skill `wiki-ingest` for the model
- **WHEN** the user writes "ingest [[Inbox/Raw note]] into the wiki" and the model loads `wiki-ingest`
- **THEN** no card is shown, the skill's instructions reach the model, and the decision is logged with the tool's name and no arguments

#### Scenario: A tool the skill uses still asks
- **GIVEN** the model loaded a skill whose note has `allowed-tools: web_fetch`
- **WHEN** the model then fetches a web page
- **THEN** the fetch shows its approval card, as without the skill

#### Scenario: No skill for the model
- **GIVEN** a selected agent with `kinetic-skills: []`
- **WHEN** the model calls the `skill` tool
- **THEN** nothing is loaded, no card is shown, the agent is told that no skill is available in this conversation, and the call's row shows as failed

#### Scenario: A name the session does not list
- **GIVEN** a session that lists `wiki-ingest` only
- **WHEN** the model asks to load `weekly-review`
- **THEN** nothing is loaded, no card is shown, and the agent is told that `weekly-review` is not one of this conversation's skills

#### Scenario: The decision fails
- **WHEN** deciding a `skill` call throws an error
- **THEN** nothing is loaded and an error is logged

#### Scenario: Denials are logged once per skill and session
- **WHEN** the model asks twice in one session for a skill the session does not list
- **THEN** the log has one `tool-permissions` warning naming the skill and the reason, and no other argument of either call

## MODIFIED Requirements

### Requirement: A selected agent cannot call a tool outside its own list
While a note agent is selected, a call of a tool outside its mapped tool list SHALL be denied before it runs, without a card, telling the agent the tool is not in the selected agent's tools; only `skill` is allowed outside the list (`kinetic-skills` limits it). Calls of the sub-agents it starts SHALL be limited to the selected agent's list. This SHALL only narrow: a tool the chat does not offer or the plugin does not know stays denied. "Chat" SHALL not be narrowed.

#### Scenario: `sql` outside the agent's list
- **GIVEN** a selected agent with `tools: [read]`
- **WHEN** the agent calls `sql`
- **THEN** the tool does not run, no card is shown, the agent is told that `sql` is not one of the selected agent's tools, and the call's block shows as failed

#### Scenario: A tool in the agent's list
- **GIVEN** a selected agent with `tools: [read, web]`
- **WHEN** the agent reads a note and fetches a web page
- **THEN** the read runs without a card and the web fetch shows its card, as before

#### Scenario: "Chat" keeps every offered tool
- **GIVEN** "Chat" is selected
- **WHEN** the agent calls `sql`
- **THEN** the call runs, as before

#### Scenario: Inside a sub-agent of the selected agent
- **GIVEN** a selected agent with `tools: [read, search, agent]` and the user allowed a sub-agent start
- **WHEN** the Notes Explorer calls `vault_search_notes` and then `sql`
- **THEN** the search runs and `sql` is denied

#### Scenario: A selected agent without the sub-agent tools
- **GIVEN** a selected agent with `tools: [read, search]`, listing neither `agent` nor `task`
- **WHEN** the agent asks to start a sub-agent
- **THEN** the start is denied by the list, no card is shown, and the agent is told that `task` is not one of the selected agent's tools

#### Scenario: The denial is logged once per tool and session
- **WHEN** a selected agent calls the same tool outside its list twice in one session
- **THEN** the log has one `tool-permissions` warning naming the tool and the agent, and no arguments of either call

#### Scenario: A skill load without `skill` in the agent's list
- **GIVEN** a selected agent with `tools: [read]` and `kinetic-skills: [wiki-ingest]`
- **WHEN** the agent loads `wiki-ingest`
- **THEN** the skill loads without a card, and no warning about the agent's tool list is logged
