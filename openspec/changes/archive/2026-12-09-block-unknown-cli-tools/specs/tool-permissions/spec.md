## ADDED Requirements

### Requirement: Tools the plugin does not know are denied
In a chat session, and in the sub-agents it starts, a call of a tool the plugin does not know SHALL be denied before it runs, without a card or notice, and the agent SHALL be told that the tool is not available in this plugin. The plugin knows the built-in tools it offers, its own tools and the tools of MCP servers. When the session's tool list cannot be read, MCP tools SHALL be denied and the other known tools SHALL keep working.

#### Scenario: A new CLI tool passes the filter
- **GIVEN** a newer Copilot CLI offers the chat a tool of its own that the plugin has not reviewed
- **WHEN** the agent calls that tool
- **THEN** the tool does not run, no card is shown, the agent is told that the tool is not available in this plugin, and the call's block shows as failed

#### Scenario: Inside a sub-agent
- **GIVEN** the user allowed a sub-agent to start
- **WHEN** the sub-agent calls a tool the plugin does not know
- **THEN** the tool does not run and no card is shown

#### Scenario: A warning names the tool once per session
- **WHEN** the agent calls the same unknown tool twice in one chat session
- **THEN** the log has one `tool-permissions` warning naming the tool, and no arguments of either call

#### Scenario: A tool of an MCP server the user configured
- **WHEN** the agent calls a tool of an MCP server the user configured
- **THEN** a card shows for that call, as before, and no warning about an unknown tool is logged

#### Scenario: A read of the built-in GitHub server
- **WHEN** the agent reads a file with the GitHub server's `get_file_contents` tool
- **THEN** a card shows for that call, as before

#### Scenario: Plugin tools and web fetch work as before
- **WHEN** the agent reads a note with a vault tool and fetches a web page
- **THEN** the vault read runs without a card and the web fetch shows its card, as before

#### Scenario: The tool list cannot be read
- **GIVEN** the session's tool list cannot be read
- **WHEN** the agent calls an MCP tool, fetches a web page and reads a note with a vault tool
- **THEN** the MCP tool is denied without a card, the web fetch shows its card, the vault read runs, and a warning that the offered tools could not be read is logged
