## ADDED Requirements

### Requirement: A selected agent cannot call a tool outside its own list
While a note agent is a conversation's selected agent, a call of a tool outside its mapped tool list SHALL be denied before it runs, without a card, telling the agent the tool is not in the selected agent's tools; no tool is allowed outside the list. Calls of the sub-agents it starts SHALL be limited to the selected agent's list, not their own. This SHALL only narrow: a tool the chat does not offer or the plugin does not know stays denied. "Chat" SHALL not be narrowed.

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
