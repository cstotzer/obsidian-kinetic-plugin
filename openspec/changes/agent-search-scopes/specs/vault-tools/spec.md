## ADDED Requirements

### Requirement: A selected agent with search scopes searches inside one of them
While the selected agent has search scopes, the search tool SHALL take an optional scope argument whose description lists them. With one scope, a call with a query and without a scope SHALL use it; with several, such a call SHALL be refused with the list. A search by meaning in a scope SHALL return only notes inside both the scope and the session's read scope, with the folder and tag arguments still applied, and its first line SHALL name the scope.

#### Scenario: One scope is the default
- **GIVEN** Latent is ready, a scope `wiki pages` in Latent's settings covers `Wiki/pages`, and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the search runs by meaning in `wiki pages`, its first line names the scope, and every hit is inside `Wiki/pages`

#### Scenario: Several scopes and none chosen
- **GIVEN** the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the call is refused, the refusal says to choose a scope and lists `wiki pages` and `wiki sources`, and nothing is searched

#### Scenario: Several scopes and Latent not installed
- **GIVEN** Latent is not installed and the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the call is refused and lists both scopes, as when Latent is ready

#### Scenario: A chosen scope
- **GIVEN** Latent is ready, scopes `wiki pages` and `wiki sources` exist in Latent's settings, and the selected agent lists both
- **WHEN** the agent searches for "delta lake" in the scope `wiki sources`
- **THEN** the search runs by meaning in `wiki sources` only

#### Scenario: A scope never widens the read scope
- **GIVEN** Latent is ready, a scope `everything` in Latent's settings covers the whole vault, and the selected agent has `kinetic-read: [Wiki]` and `kinetic-search: [everything]`
- **WHEN** the agent searches for "salary"
- **THEN** every hit is inside `Wiki`

#### Scenario: The tool lists the scopes
- **GIVEN** the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** a session is created for the conversation
- **THEN** the search tool's scope argument offers exactly `wiki pages` and `wiki sources`, and its description says a scope must be chosen

#### Scenario: A scope name in another case
- **GIVEN** Latent is ready, a scope `wiki pages` exists, and the selected agent lists `wiki pages`
- **WHEN** the agent searches for "delta lake" in the scope `Wiki Pages`
- **THEN** the search runs in `wiki pages`

### Requirement: A search scope the agent cannot use is refused with the agent's scopes
A call SHALL be refused, and nothing searched, when it names a scope the agent does not list, or when it has a query and Latent is there but lacks the scope or cannot use it. The refusal SHALL list the agent's scopes (only those Latent can use, when the fault is Latent's) and SHALL NOT name any other of Latent's scopes. For a scope Latent lacks or cannot use, it SHALL tell the agent to have the user check it in Latent's settings.

#### Scenario: A scope the agent does not list
- **GIVEN** the selected agent has `kinetic-search: [wiki pages]`, and Latent also has a scope `private`
- **WHEN** the agent searches for "salary" in the scope `private`
- **THEN** the call is refused, the refusal lists only `wiki pages`, and `private` is searched for nothing

#### Scenario: A listed scope Latent does not have
- **GIVEN** Latent is ready with the scopes `wiki pages` and `private`, and the selected agent has `kinetic-search: [wiki pages, wiki drafts]`
- **WHEN** the agent searches for "delta lake" in the scope `wiki drafts`
- **THEN** the call is refused, the refusal says Latent has no usable scope by that name, lists `wiki pages`, tells the agent to tell the user, and does not name `private`

#### Scenario: A listed scope Latent cannot use
- **GIVEN** Latent is ready and its scope `wiki pages` needs fixing in its settings, and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake"
- **THEN** the call is refused, the refusal says the agent has no usable scope and tells the agent to tell the user to check the scope in Latent's settings

### Requirement: A search scope that cannot be applied falls back to the text search and says so
When a call of an agent with search scopes has no query, or its scope cannot be searched by meaning (Latent absent, off, not ready, unable to search by meaning, without search scopes or failing), the tool SHALL run today's text search inside the session's read scope, and the result's first line SHALL say that the scope could not be applied and why. A call without a query SHALL NOT be refused for naming no scope, also with several; its line then SHALL name no scope.

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed and the selected agent has `kinetic-read: [Wiki]` and `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake"
- **THEN** the text search runs inside `Wiki`, and the first line says the scope `wiki pages` could not be applied because Latent is not installed

#### Scenario: Latent still indexing
- **GIVEN** Latent is installed and indexing, 1,234 of 5,000 notes done, and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for "delta lake"
- **THEN** the text search runs, and the first line says it is a text search and the scope could not be applied because Latent is still indexing, with 1,234 of 5,000

#### Scenario: Latent's search fails
- **GIVEN** Latent is ready, lists `wiki pages` as usable, the selected agent lists it, and Latent's search fails
- **WHEN** the agent searches for "delta lake"
- **THEN** the text search runs, and the first line says the scope could not be applied because Latent's search failed

#### Scenario: A tag without a query
- **GIVEN** Latent is ready and the selected agent has `kinetic-search: [wiki pages]`
- **WHEN** the agent searches for the tag `#topic` with no query
- **THEN** the tag search runs inside the read scope, and the first line says the search scopes could not be applied because a search in a scope needs a query

#### Scenario: A tag without a query and several scopes
- **GIVEN** the selected agent has `kinetic-search: [wiki pages, wiki sources]`
- **WHEN** the agent searches for the tag `#topic` with no query and no scope
- **THEN** the tag search runs inside the read scope, and the first line says the search scopes could not be applied because a search in a scope needs a query

### Requirement: Chat and agents without search scopes keep the search tool as it is
The search tool of "Chat", of a selected agent without search scopes, and of a note agent started by delegation from "Chat" SHALL have no scope argument, and its description, results and log lines SHALL be the same as without this capability.

#### Scenario: "Chat"
- **GIVEN** "Chat" is selected and Latent has the scopes `wiki pages` and `private`
- **WHEN** a session is created
- **THEN** the search tool has no scope argument and its description names no scope

#### Scenario: A scope given to a tool without scopes
- **GIVEN** "Chat" is selected
- **WHEN** the agent calls the search tool with a scope argument anyway
- **THEN** the search runs as it does without that argument, and no scope is passed to Latent

### Requirement: A scoped search logs its scope outcome
A search by a selected agent with search scopes SHALL add to its `vault-tools` debug line the number of the agent's scopes and the scope outcome: used by default, chosen, or not applied and why. A refused scope SHALL be logged at debug with the kind of refusal. No such line SHALL contain a scope name, the query, an excerpt or a note path.

#### Scenario: A scoped search at debug
- **GIVEN** "Log level" is debug, Latent is ready, and the selected agent has the search scopes `wiki pages` and `wiki sources`
- **WHEN** the agent searches for "delta lake" in the scope `wiki pages`
- **THEN** the `vault-tools` line says the search ran by meaning, that the agent has 2 scopes and that the scope was chosen, and neither `wiki pages` nor the query appears in a log line

#### Scenario: A refused scope at debug
- **GIVEN** "Log level" is debug and the selected agent has the search scopes `wiki pages` and `wiki sources`
- **WHEN** the agent searches for "delta lake" without a scope
- **THEN** the log has a `vault-tools` debug line saying the scope was refused because none was chosen, with no scope name
