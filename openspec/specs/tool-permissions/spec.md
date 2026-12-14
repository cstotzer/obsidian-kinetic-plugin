# tool-permissions Specification

## Purpose

Decides whether a tool call that a Copilot agent requests may run, so that no tool acts on the user's machine or vault without the user's consent.

## Requirements

### Requirement: A tool call that needs approval shows an approval card
When the policy asks the user about a tool call, the chat SHALL show an approval card right below that call's block, with a marker on the reply's line. The card SHALL show the tool's title and name and, for an MCP tool, its server and whether the server calls the tool read-only. It SHALL show the call's arguments, the main argument first, and the agent's stated reason when it gives one. The tool call SHALL NOT run until the card is answered.

#### Scenario: A web fetch
- **WHEN** the agent asks to fetch `https://example.com`
- **THEN** the reply shows the fetch's block and, below it, a card naming the web fetch tool with `https://example.com` as its first line
- **AND** nothing is fetched while the card waits

#### Scenario: An MCP tool the server marks read-only
- **WHEN** the agent calls an MCP tool whose server marks it as read-only
- **THEN** the card shows the server's name and a "read-only (server says)" label, and still waits for an answer

#### Scenario: A sub-agent's tool call
- **WHEN** a sub-agent's tool call needs approval
- **THEN** the card shows inside the sub-agent's block, below that call

### Requirement: The user allows once, allows for the session, or denies
An approval card SHALL offer Allow once, Deny and, when the policy allows it, Allow for this session. Allow once SHALL run this call only. Allow for this session SHALL run this call and every later call of the same scope in this conversation's session without a card, and SHALL name that scope. With the focus in the card, Enter SHALL allow once and Escape SHALL deny.

#### Scenario: Allow once
- **GIVEN** a card for a fetch of `https://example.com` is open
- **WHEN** the user clicks Allow once
- **THEN** the page is fetched, and a later fetch from the same site shows a new card

#### Scenario: Allow for this session
- **GIVEN** a card for a fetch of `https://example.com` is open
- **WHEN** the user clicks "Allow for this session" (example.com)
- **THEN** the page is fetched, and a later fetch from example.com in the same conversation runs without a card

#### Scenario: Keyboard
- **GIVEN** a card is open and the focus is in it
- **WHEN** the user presses Enter
- **THEN** the call is allowed once
- **AND** pressing Escape on another open card denies that call

### Requirement: A denial tells the agent why
A card SHALL offer an optional comment field. Deny SHALL send the comment to the agent with the denial. Without a comment the agent SHALL be told that the user denied the call. The denied call SHALL NOT run, and the turn SHALL go on.

#### Scenario: Deny with a comment
- **GIVEN** a card for a web fetch is open
- **WHEN** the user types "use the note instead" and clicks Deny
- **THEN** nothing is fetched, the call shows as denied, and the agent receives "use the note instead" as the reason

#### Scenario: Deny without a comment
- **WHEN** the user denies a call without a comment
- **THEN** the agent is told that the user denied the call, and the reply continues

### Requirement: An answered card shrinks to one line
Once a card is answered, or denied because the turn ended, it SHALL shrink to one line that names the tool and the outcome in the words its call's block uses. Its marker SHALL follow the call's ending, as the block's does. A saved reply SHALL keep only that line, without the call's arguments.

#### Scenario: The outcomes a line names
- **WHEN** a card is answered or denied on the user's behalf
- **THEN** its line reads allowed once, allowed for this session (with its scope), denied by you (with the comment), cancelled (with why: the turn was stopped, the chat was closed, or the conversation was left), or failed because the card could not be shown

#### Scenario: After Allow once
- **WHEN** the user allows a card once
- **THEN** the card becomes one line saying the tool was allowed once

#### Scenario: After Stop
- **GIVEN** a card is open
- **WHEN** the user presses Stop
- **THEN** the card becomes the line "Cancelled: <tool>", and the call's block reads "cancelled: turn stopped"
- **AND** the line shows the muted marker, not the denied icon

#### Scenario: After a restart
- **GIVEN** a reply with an answered card was saved
- **WHEN** the chat shows that reply after a restart
- **THEN** the card shows as its one line, without its arguments

### Requirement: A call a session approval covers shows one line
A call that runs without a card because an earlier "Allow for this session" covers it SHALL show one line below its call's block, in the style of an answered card. The line SHALL name the tool and the approval's scope. A saved reply SHALL keep that line. Calls allowed by a plugin rule SHALL show no such line.

#### Scenario: A later fetch from an approved site
- **GIVEN** the user allowed fetches from en.wikipedia.org for this session
- **WHEN** the agent fetches another page from en.wikipedia.org
- **THEN** no card opens, and one line below the fetch's block reads "Allowed by session approval (en.wikipedia.org): web_fetch"

### Requirement: Several approval cards can be open at once
When the agent requests several calls that need approval at the same time, the chat SHALL show one card per call, each below its own call's block. Each card's answer SHALL apply only to its own call.

#### Scenario: Two parallel calls
- **WHEN** the agent starts two MCP calls at once and both need approval
- **THEN** two cards are open
- **AND** allowing the first runs only the first call, and the second card still waits

### Requirement: Session approvals end with the session
An approval for the session SHALL hold only for the session of the conversation it was given in. It SHALL end when that session ends: the chat view closes, the plugin unloads, the model changes, Copilot reconnects, or a new conversation starts. It SHALL NOT be saved, and SHALL NOT be stored in the Copilot CLI.

#### Scenario: Another conversation
- **GIVEN** the user allowed an MCP tool for the session in one conversation
- **WHEN** the agent calls that tool in another conversation
- **THEN** a card asks again

#### Scenario: After a restart
- **GIVEN** the user allowed a web fetch from example.com for the session
- **WHEN** Obsidian restarts and the agent fetches from example.com in the same conversation
- **THEN** a card asks again

### Requirement: Built-in shell and file tools are not offered
Chat sessions, and the sub-agents they start, SHALL NOT be offered the CLI's built-in tools for running shell commands or reading, searching and writing files. A request for such a tool that arrives anyway SHALL be denied without a card.

#### Scenario: Ask for a shell command
- **WHEN** the user asks the agent in chat to run `ls /`
- **THEN** no command runs, no card asks to run the command, and the agent replies that it cannot run commands

#### Scenario: Through a sub-agent
- **WHEN** the agent starts a sub-agent to run a shell command
- **THEN** the sub-agent has no shell tool and no command runs

### Requirement: Starting a sub-agent asks first
Each start of a sub-agent SHALL show a card naming the sub-agent's task, unless the user allowed sub-agent starts for the session. The card SHALL offer Allow once, Allow for this session and Deny. A denied start SHALL start no sub-agent.

#### Scenario: A delegated task
- **WHEN** the agent wants to start a sub-agent
- **THEN** a card shows the sub-agent's description, with its prompt in the card's arguments, and no sub-agent runs before the user allows it

#### Scenario: Denied
- **WHEN** the user denies a sub-agent start
- **THEN** no sub-agent block appears, and the tool call shows as denied

#### Scenario: Allowed for the session
- **GIVEN** the user allowed sub-agent starts for the session
- **WHEN** the agent starts another sub-agent in the same conversation
- **THEN** it starts without a card

### Requirement: MCP tools ask first
Every call of an MCP tool in a chat session SHALL show a card, also when the server marks the tool as read-only, unless the user allowed that tool for the session. This SHALL hold for the MCP servers built into the Copilot CLI, such as its GitHub server, as for servers the user configured, and for calls made by sub-agents. Allow for this session SHALL cover that one tool of that server. Each call SHALL ask at most once.

#### Scenario: Allowed for the session
- **GIVEN** the user allowed the MCP tool `get_time` of server `time` for the session
- **WHEN** the agent calls `get_time` again
- **THEN** it runs without a card
- **AND** a call of another tool of server `time` shows a card

#### Scenario: A read of the built-in GitHub server
- **WHEN** the agent reads a file from a GitHub repository with the GitHub server's `get_file_contents` tool
- **THEN** a card shows the GitHub server's name, the tool's title, the main argument and a "read-only (server says)" label
- **AND** nothing is read from GitHub while the card waits

#### Scenario: A GitHub read is denied
- **GIVEN** a card for the GitHub server's `get_file_contents` is open
- **WHEN** the user clicks Deny
- **THEN** the call does not run, no file content reaches the agent, and the agent is told that the user denied the call

#### Scenario: A GitHub tool allowed for the session
- **GIVEN** the user clicked "Allow for this session" on a card for the GitHub server's `get_file_contents`
- **WHEN** the agent calls `get_file_contents` again in the same conversation
- **THEN** it runs without a card, with the line for a call a session approval covers
- **AND** a call of the GitHub server's `search_code` shows a card

#### Scenario: A GitHub read in a sub-agent
- **GIVEN** the user allowed a sub-agent to start
- **WHEN** that sub-agent, or a follow-up task the agent sends to it, reads a file with the GitHub server's `get_file_contents`
- **THEN** a card for that call shows inside the sub-agent's block, and the call does not run before the user answers

#### Scenario: A user server's tool asks once
- **WHEN** the agent calls a tool of an MCP server the user configured
- **THEN** exactly one card shows for that call, and after Allow once the tool runs once

### Requirement: Requests the plugin does not know are denied
A permission request of a kind the plugin does not know, or for a plugin tool without a registered rule, SHALL be denied without a card, and the agent SHALL be told that the tool is not available in this plugin.

#### Scenario: A new kind of request
- **WHEN** the CLI sends a permission request of a kind the plugin does not know
- **THEN** the request is denied, no card is shown, and a warning is logged

### Requirement: Nothing is approved without the user or a rule
A tool call SHALL run only when the user allowed it, the user allowed its scope for the session, or a rule of the plugin allows it. If deciding a request fails, the request SHALL be denied. A card that cannot be shown SHALL deny its call, and the rest of the reply SHALL keep working.

#### Scenario: The decision fails
- **WHEN** deciding a permission request throws an error
- **THEN** the call is denied and an error is logged

#### Scenario: The card fails to render
- **WHEN** showing an approval card throws an error
- **THEN** the call is denied, an error line shows in the card's place, and the chat keeps accepting messages

### Requirement: Permission decisions are logged without arguments
Each decision SHALL be logged from `tool-permissions` at info. The line SHALL give the request's kind, the tool, the MCP server, the outcome, who decided (the user, a session approval, a rule or the hook) and how long the request waited. It SHALL NOT contain arguments or note text. Arguments MAY be logged at debug, redacted and cut to 500 characters, except those of a plugin tool, which SHALL be logged as `[plugin tool: not logged]`.

#### Scenario: A denied fetch at info
- **GIVEN** "Log level" is info
- **WHEN** the user denies a web fetch after 4 seconds
- **THEN** the log has a `tool-permissions` line with kind `url`, the outcome denied, decided by the user, and about 4000 ms
- **AND** the line holds neither the URL nor the comment

#### Scenario: A call covered by a session approval
- **GIVEN** the user allowed an MCP tool for the session
- **WHEN** the agent calls that tool again
- **THEN** the log has a `tool-permissions` line for that call with the outcome allowed, decided by a session approval

#### Scenario: A plugin write's arguments at debug
- **GIVEN** "Log level" is debug
- **WHEN** the agent edits a note with the vault edit tool
- **THEN** the `tool-permissions` debug line for the request names the kind and the tool and holds `[plugin tool: not logged]`, and no text of the passage or the new text

#### Scenario: A plugin write allowed by rule
- **WHEN** the agent creates a note with the vault create tool
- **THEN** the `tool-permissions` decision line names kind `custom-tool` and `vault_create_note`, reads allowed by rule, and holds neither the path nor the note's text

#### Scenario: A plugin write refused before its card
- **GIVEN** "Allowed folders" holds `Projects`
- **WHEN** the agent edits `Journal/Today.md`, which the write tool refuses (a write has no card, so nothing is refused before one)
- **THEN** the `tool-permissions` decision line reads allowed by rule, and holds neither the path nor the reason

### Requirement: Plugin read tools run without a card
A call of a plugin tool registered as a read tool SHALL run without an approval card and without a one-line approval below its block. It SHALL show as a tool block like any other call. If a permission request for such a call arrives anyway, the plugin SHALL allow it by rule without a card.

#### Scenario: A vault read
- **WHEN** the agent reads a note with the vault read tool
- **THEN** no card opens, no "Allowed …" line shows, and the reply shows the call's block

#### Scenario: A request for a read tool arrives anyway
- **WHEN** the CLI sends a permission request for a plugin read tool
- **THEN** the call is allowed by rule without a card, and a `tool-permissions` line logs it as allowed by rule

### Requirement: A card from a sub-agent names the sub-agent
An approval card for a call that a sub-agent made SHALL name that sub-agent, open and in its one line, besides showing inside the sub-agent's block. A saved reply SHALL keep the name in the one line.

#### Scenario: A sub-agent's write
- **GIVEN** the user allowed a sub-agent "Tidy notes" to start, and "Agents can change notes" is on
- **WHEN** that sub-agent edits a note
- **THEN** no card opens: the write's block shows inside the sub-agent's block, which names "Tidy notes"

#### Scenario: A sub-agent's MCP call
- **GIVEN** the user allowed a sub-agent "Tidy notes" to start
- **WHEN** that sub-agent calls an MCP tool that asks
- **THEN** the call's card shows inside the sub-agent's block and names "Tidy notes"
- **AND** after Allow once, its one line still names "Tidy notes"

### Requirement: Plugin write tools run without a card
A call of a plugin tool registered as a write tool, in a chat session or one of its sub-agents, SHALL be allowed by rule without an approval card and without a one-line approval below its block; the user reviews its result afterwards (vault-tools). It SHALL show as a tool block like any other call. In an editor action or inline edit, such a request SHALL be denied. Nothing SHALL offer "Allow for this session" for a write.

#### Scenario: A vault edit
- **GIVEN** "Agents can change notes" is on
- **WHEN** the agent edits a note with the vault edit tool
- **THEN** no card opens, no "Allowed …" line shows, and the reply shows the call's block
- **AND** a `tool-permissions` line logs the request as allowed by rule

#### Scenario: A sub-agent's write
- **GIVEN** the user allowed a sub-agent to start, and "Agents can change notes" is on
- **WHEN** the sub-agent creates a note with the vault create tool
- **THEN** no card opens, and the call's block shows inside the sub-agent's block

#### Scenario: An action session
- **WHEN** a permission request for a plugin write tool arrives from an editor action's session
- **THEN** it is denied without a card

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
