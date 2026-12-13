# semantic-context Specification

## Purpose

Gives the plugin semantic search over the vault through the Latent plugin, when it is installed, without depending on it: Kinetic works the same without Latent, and no query or note content reaches the log.

## Requirements

### Requirement: Semantic context comes from Latent
The plugin SHALL reach semantic search, related notes, section reads, a note's links and waiting for written notes only through the Latent plugin's documented in-process API (version 1), and through no other plugin's internals and no MCP endpoint. It SHALL ask Latent for its API each time it needs it instead of keeping an API object, and SHALL check that Latent offers a feature added after version 1.0 before using it.

#### Scenario: Latent is installed and ready
- **WHEN** Latent is enabled and serves API version 1, and a part of the plugin searches the semantic index
- **THEN** the search is answered by Latent, with the hits, whether the index is still partial and which search mode ran

#### Scenario: Latent was reloaded since the last call
- **WHEN** Latent was disabled and enabled again (or updated) after an earlier call, and a part of the plugin searches again
- **THEN** the search reaches the reloaded Latent and is answered, without restarting Kinetic

#### Scenario: A feature the installed Latent does not offer
- **WHEN** the installed Latent does not offer waiting for written notes (or a note's links), and a part of the plugin asks for it
- **THEN** the answer says the feature is not supported, and nothing is sent to Latent

### Requirement: Kinetic works unchanged without Latent
The plugin SHALL load, start Copilot and run chats and actions the same way whether Latent is installed, disabled, still loading or not ready. It SHALL NOT wait for Latent while it loads, and SHALL NOT show a notice or an error for a missing Latent. A semantic request made while Latent is not available SHALL get an answer that says so, never an error that escapes to the caller.

#### Scenario: Latent is not installed
- **WHEN** the plugin loads in a vault without Latent
- **THEN** it finishes loading without waiting, shows no notice about Latent, and a semantic request answers "unavailable"

#### Scenario: Latent is still starting
- **WHEN** Latent is enabled but has not finished starting, and a part of the plugin searches
- **THEN** the answer says Latent is not ready and why (for example, starting), and nothing throws

#### Scenario: Latent appears after Kinetic
- **WHEN** Latent loads after Kinetic and announces its API
- **THEN** the next semantic request is answered by Latent, without reloading Kinetic

#### Scenario: Latent refuses or fails a call
- **WHEN** Latent answers a call with one of its errors (not found, excluded, aborted, invalid argument, the model failed, or a code Kinetic does not know)
- **THEN** the caller gets an answer naming that kind of failure, and the plugin keeps running

### Requirement: The log says whether Latent is there
The plugin SHALL log at debug level, under the source `semantic-context`, whether Latent is there when the workspace is ready, again each time Latent announces its API (it appeared or reloaded), and when a later check or call finds it gone. It SHALL log each semantic call at debug level with its method, duration and result counts, and a failed call as a warning with its method and Latent's error code. No log line SHALL contain a query, note text, a snippet or a note path.

#### Scenario: Start without Latent
- **WHEN** the workspace becomes ready in a vault without Latent, with the log level at debug
- **THEN** the log has one `semantic-context` line saying Latent is not there, and no further line about it until that changes

#### Scenario: Latent appears later
- **WHEN** Latent announces its API after Kinetic logged that it is not there
- **THEN** the log has one `semantic-context` line saying Latent was found, with its API version

#### Scenario: A failed call
- **WHEN** a search fails because Latent's embedding model could not answer
- **THEN** the log has one `semantic-context` warning with the method and the code `backend-failed`, and the query appears in no log line

### Requirement: Semantic hits stay inside the session's read scope
Every hit from Latent that an agent sees SHALL pass the same read-scope check the vault tools apply to a note path: "Allowed folders", the Kinetic folder, the config folder, `.trash`, Markdown only, and the selected agent's read folders. A hit that fails the check SHALL be left out without being named, also when Latent returned it.

#### Scenario: Allowed folders
- **GIVEN** "Allowed folders" is `Projects`, Latent is ready and indexes the whole vault, and `Private/Salary.md` matches the query best
- **WHEN** the agent searches by meaning
- **THEN** every hit is inside `Projects`, and `Private/Salary` appears nowhere in the result

#### Scenario: The Kinetic folder
- **GIVEN** "Allowed folders" is empty, the Kinetic folder is `Kinetic`, and Latent indexes `Kinetic/agents/Curator.md`
- **WHEN** the agent searches by meaning for words from that note
- **THEN** no hit is inside `Kinetic`

#### Scenario: A selected agent's read folders
- **GIVEN** the selected agent has `kinetic-read: [Wiki]` and Latent is ready
- **WHEN** that agent searches by meaning
- **THEN** every hit is inside `Wiki`

#### Scenario: A hit the filter let through
- **GIVEN** Latent returns a hit outside the read scope (for example, because the scope changed while the search ran)
- **WHEN** the agent searches by meaning
- **THEN** that hit is left out, it is not named in the result, and the other hits are shown

### Requirement: Hits outside the scope do not use up the result limit
The plugin SHALL ask Latent only for notes inside the session's read scope wherever that scope can be expressed as Latent's filter, so that the hits it returns up to the limit are hits the agent may see.

#### Scenario: A narrow agent in a large vault
- **GIVEN** the selected agent has `kinetic-read: [Wiki]`, and twenty notes outside `Wiki` match the query better than any note inside it
- **WHEN** that agent searches by meaning with a limit of 10
- **THEN** it gets hits from inside `Wiki`, not an empty result

### Requirement: A semantic search that cannot run falls back to the text search
When Latent is installed but not ready, cannot search by meaning, or answers a search with a refusal or a failure (including going away during the search), the agent's search SHALL run as a text search and give its results, with a line saying why. The agent SHALL NOT get an error for it.

#### Scenario: Latent fails during the search
- **GIVEN** Latent is ready, and its search fails because its model could not answer
- **WHEN** the agent searches for "quarterly review"
- **THEN** the agent gets the text search's results, with a line saying Latent's search failed

#### Scenario: Latent goes away
- **GIVEN** Latent was ready when the search began and is disabled before it answers
- **WHEN** the agent searches for "quarterly review"
- **THEN** the agent gets the text search's results and no error

### Requirement: A search scope reaches Latent together with the read scope
A semantic search or related-notes request MAY name one of the user's Latent search scopes. The plugin SHALL pass the scope to Latent together with the read-scope filter it passes today, so that Latent returns only notes inside both, and every hit SHALL still pass the read-scope check before an agent sees it. A scope SHALL only narrow a request; it SHALL never let a note outside the session's read scope through. A request without a scope SHALL reach Latent as it does today.

#### Scenario: Scope and read folders
- **GIVEN** Latent is ready, its scope `wiki` covers `Wiki`, and the selected agent has `kinetic-read: [Wiki/pages]`
- **WHEN** a search by meaning runs in the scope `wiki`
- **THEN** Latent is asked with the scope `wiki` and the filter for `Wiki/pages`, and every hit is inside `Wiki/pages`

#### Scenario: A hit outside the read scope
- **GIVEN** Latent returns a hit in the scope that is outside the session's read scope (for example, because the scope changed while the search ran)
- **WHEN** a search by meaning runs in a scope
- **THEN** that hit is left out without being named, and the other hits are shown

#### Scenario: No scope
- **WHEN** a search by meaning runs without a scope
- **THEN** Latent is asked without one, as before

### Requirement: Latent's search scopes are listed by name and usability
The plugin SHALL be able to ask Latent for the user's search scopes, each with its name and whether Latent can use it now, after checking that the installed Latent offers search scopes; the same check SHALL come before passing a scope. The answer SHALL never throw, and SHALL name the kind of failure instead. These calls SHALL be logged like every other semantic call, with counts only and never a scope's name.

#### Scenario: Scopes listed
- **GIVEN** Latent offers search scopes and the user defined `wiki pages` (usable) and `drafts` (needs fixing)
- **WHEN** the plugin asks for the scopes
- **THEN** the answer lists `wiki pages` as usable and `drafts` as not usable, in Latent's order

#### Scenario: A Latent without search scopes
- **GIVEN** the installed Latent does not offer search scopes
- **WHEN** the plugin asks for the scopes, or searches with a scope
- **THEN** the answer says search scopes are not supported, and nothing is sent to Latent

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed
- **WHEN** the plugin asks for the scopes
- **THEN** the answer says Latent is unavailable, and nothing throws

#### Scenario: A scope Latent rejects
- **GIVEN** Latent is ready, and a search names a scope Latent does not have
- **WHEN** Latent rejects the search as an invalid argument
- **THEN** the caller gets an answer naming an invalid argument, and the plugin keeps running

#### Scenario: Counts only in the log
- **GIVEN** "Log level" is debug and Latent lists two scopes, one usable
- **WHEN** the plugin asks for the scopes and then searches in one
- **THEN** the `semantic-context` lines give the method, the duration, 2 scopes, 1 usable and that a scope was given, and no scope name appears in any log line

### Requirement: Related notes come from Latent inside the read scope
The plugin SHALL ask Latent for related notes only through its documented API, with the session's read scope as Latent's filter wherever the scope can be expressed as one, and with the agent's search scope when one applies. A note target SHALL reach Latent as the note, a section target and a passage as text. Every hit SHALL pass the read-scope check before an agent sees it, and the hits outside the scope SHALL NOT use up the result limit.

#### Scenario: A note target with read folders
- **GIVEN** Latent is ready and the selected agent has `kinetic-read: [Wiki]`
- **WHEN** the agent asks for notes related to `[[Wiki/Delta Lake]]`
- **THEN** Latent is asked for notes related to the note `Wiki/Delta Lake.md` with the filter for `Wiki`, and every hit shown is inside `Wiki`

#### Scenario: A narrow agent in a large vault
- **GIVEN** the selected agent has `kinetic-read: [Wiki]`, and twenty notes outside `Wiki` are closer to the target than any note inside it
- **WHEN** that agent asks for 10 related notes
- **THEN** it gets notes from inside `Wiki`, not an empty result

#### Scenario: A note Latent has not indexed yet
- **GIVEN** Latent is ready but answers that a note inside the read scope is not in its index
- **WHEN** the agent asks for notes related to that note
- **THEN** Latent is asked once more with the note's text, and the agent gets related notes, not an error

#### Scenario: A note the user excluded from Latent
- **GIVEN** Latent answers that the target note is excluded from its index
- **WHEN** the agent asks for notes related to that note
- **THEN** the answer says Latent does not index the note and suggests giving a passage as text, and the note's text is not sent to Latent
