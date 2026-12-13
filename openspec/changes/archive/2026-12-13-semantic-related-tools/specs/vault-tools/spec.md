## ADDED Requirements

### Requirement: Chat agents find notes related to a note, a section or a text
The related-notes tool SHALL take exactly one target: a note as a link or vault path, one section as a heading link, or a passage of at most 10,000 characters. It SHALL list the notes closest in meaning (or notes and sections, when asked), one per line as a wikilink with a short excerpt, never a path or a score, at most the limit (10 by default, 50 at most). The target note SHALL never be in the result. No target, both targets or a block link SHALL be refused with a reason.

#### Scenario: Related to a note
- **GIVEN** Latent is ready, and `Wiki/Delta Lake.md` and `Wiki/Iceberg.md` are both about table formats
- **WHEN** the agent asks for notes related to `[[Wiki/Delta Lake]]`
- **THEN** `[[Wiki/Iceberg]]` is among the result's lines, with an excerpt, and `[[Wiki/Delta Lake]]` is not

#### Scenario: Related to a section
- **GIVEN** Latent is ready, and the section "History" of `Wiki/Delta Lake.md` is about the project's origins
- **WHEN** the agent asks for notes related to `[[Wiki/Delta Lake#History]]`
- **THEN** the result lists notes close in meaning to that section, and no line names `Wiki/Delta Lake`

#### Scenario: Related to a passage of text
- **GIVEN** Latent is ready
- **WHEN** the agent asks for notes related to a passage it is about to write
- **THEN** the result lists the notes closest in meaning to the passage

#### Scenario: Sections asked for
- **GIVEN** Latent is ready and finds the section "Goals" of `Projects/Plan.md` close to the target
- **WHEN** the agent asks for related sections
- **THEN** the line names it `[[Projects/Plan#Goals]]`, and a section whose heading repeats an earlier heading of the same name is named by the note's link

#### Scenario: Both targets given
- **WHEN** the agent calls the tool with a note and a text
- **THEN** the call is refused with a reason saying to give exactly one of them, and Latent is not asked

#### Scenario: A heading the note does not have
- **WHEN** the agent asks for notes related to `[[Projects/Plan#Nowhere]]`
- **THEN** the call is refused as reading that link is refused, naming the note's headings

### Requirement: The related-notes tool is offered only while Latent is installed
A chat session created while Latent is installed and turned on SHALL offer the related-notes tool, whatever state Latent's index is in, also when asking Latent for its status fails. A chat session created while Latent is not installed or not turned on SHALL NOT offer it, and every other tool SHALL be offered as before. A session SHALL keep the tools it was created with.

#### Scenario: Latent indexing
- **GIVEN** Latent is installed and still indexing
- **WHEN** a chat session is created
- **THEN** the agent is offered the related-notes tool

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed
- **WHEN** a chat session is created
- **THEN** the related-notes tool is not among the tools the agent is offered, and the read, list and search tools are

#### Scenario: An agent note lists the tool without Latent
- **GIVEN** Latent is not installed, and the selected agent's note lists `vault_related_notes`
- **WHEN** a chat session is created for that agent
- **THEN** the agent does not get the related-notes tool

### Requirement: A related-notes call that Latent cannot run says why
While Latent's index is not ready (starting, indexing, in error, unable to search by meaning), when Latent cannot be reached or its answer fails, and when Latent was turned off after the session started, a related-notes call SHALL answer in one line why, with the indexing progress when Latent gives it, and SHALL tell the agent to use the search tool instead. It SHALL NOT fail with an error.

#### Scenario: Still indexing
- **GIVEN** the session offers the related-notes tool and Latent is indexing, 1,234 of 5,000 notes done
- **WHEN** the agent asks for notes related to a note
- **THEN** the answer is one line saying Latent's index is not ready because it is still indexing, with 1,234 of 5,000, and to use the search tool instead

#### Scenario: The index becomes ready during the session
- **GIVEN** the session was created while Latent was indexing, and Latent is ready now
- **WHEN** the agent asks for notes related to a note
- **THEN** the answer lists related notes

#### Scenario: Latent turned off during the session
- **GIVEN** the session offers the related-notes tool, and the user turned Latent off afterwards
- **WHEN** the agent asks for notes related to a note
- **THEN** the answer says Latent is not installed or not turned on now and to use the search tool instead, and nothing throws

### Requirement: Related notes stay inside the read scope
A related-notes call whose target note is outside the session's read scope SHALL be refused as reading that note is refused, before Latent is asked. Every note in a related-notes result SHALL be inside the session's read scope, and a hit outside it SHALL be left out without being named.

#### Scenario: A target outside the allowed folders
- **GIVEN** "Allowed folders" is `Projects`
- **WHEN** the agent asks for notes related to `[[Private/Salary]]`
- **THEN** the call is refused naming the allowed folders, and Latent is not asked

#### Scenario: Hits outside the agent's read folders
- **GIVEN** the selected agent has `kinetic-read: [Wiki]`, and Latent returns a hit in `Sources`
- **WHEN** the agent asks for notes related to a passage of text
- **THEN** every line is inside `Wiki`, and the `Sources` note is named nowhere in the result

### Requirement: Related notes are candidates, handled like a search by meaning
A related-notes result SHALL begin with a line saying the notes were found by meaning through Latent and are candidates to read before relying on them, or that none was found, and SHALL say when the index does not hold every note yet. Like a search by meaning, it SHALL first wait briefly for notes agents just wrote and say when that wait failed, and SHALL ask once more without the cutoff when the cutoff dropped every candidate, calling those weaker matches, never a third time.

#### Scenario: Candidates
- **GIVEN** Latent is ready and finds related notes
- **WHEN** the agent asks for notes related to a note
- **THEN** the result's first line says these are related notes by meaning from Latent, candidates to read before relying on them

#### Scenario: Weaker matches
- **GIVEN** Latent answers no notes with candidates dropped by its cutoff, and has notes without the cutoff
- **WHEN** the agent asks for notes related to a note
- **THEN** Latent is asked exactly twice, and the result shows those notes as weaker matches

#### Scenario: A page written a moment ago
- **GIVEN** Latent is ready and the agent created `Wiki/Hudi.md` in this turn
- **WHEN** the agent asks for notes related to `[[Wiki/Hudi]]`
- **THEN** Latent is asked to index `Wiki/Hudi.md` before the related notes are looked up, and the result lists related notes

#### Scenario: A partial index
- **GIVEN** Latent answers that its index does not hold every note yet
- **WHEN** the agent asks for related notes
- **THEN** the result has a line saying a note may be missing

### Requirement: A selected agent with search scopes finds related notes inside one of them
For a selected agent with search scopes, the related-notes tool SHALL take a `scope` argument with the search tool's choices, default and refusals, never naming Latent's other scopes, and its first line SHALL name the scope. When Latent cannot apply the scope, the call SHALL answer in one line why and point to the search tool, without looking up related notes outside the scope. Chat and agents without search scopes SHALL get no `scope` argument.

#### Scenario: One scope is the default
- **GIVEN** Latent is ready with a usable scope `wiki pages`, and the selected agent lists only `wiki pages`
- **WHEN** the agent asks for notes related to a note without naming a scope
- **THEN** Latent is asked within `wiki pages` and the agent's read scope, and the first line names `wiki pages`

#### Scenario: Several scopes and none chosen
- **GIVEN** the selected agent lists `wiki pages` and `wiki sources`
- **WHEN** the agent asks for related notes without naming a scope
- **THEN** the call is refused, listing `wiki pages` and `wiki sources`, and Latent is not asked for related notes

#### Scenario: A Latent without search scopes
- **GIVEN** Latent is ready but offers no search scopes, and the selected agent lists `wiki pages`
- **WHEN** the agent asks for related notes
- **THEN** the answer says the scope `wiki pages` was not applied and why, and to use the search tool, and Latent is not asked for related notes

#### Scenario: Chat
- **WHEN** a chat session for "Chat" offers the related-notes tool
- **THEN** the tool has no `scope` argument

### Requirement: Related-notes calls are logged without note content
Each related-notes call SHALL be logged from `vault-tools` at debug with the target kind, whether Latent answered or why not, the hit counts (shown, outside the scope, from the target note), the retry, the wait for written notes, the scope outcome and the duration. A Latent failure turned into an answer SHALL be logged at warn with its kind. No line SHALL contain the target's text, an excerpt, a scope name or note text, nor a note path above debug.

#### Scenario: A call at debug
- **GIVEN** "Log level" is debug, Latent is ready and returns 6 hits for a passage of text, 2 outside the allowed folders
- **WHEN** the agent asks for notes related to that passage
- **THEN** the log has one `vault-tools` line saying the target was a text, Latent answered with 4 results of 6 hits, 2 outside the scope, and the passage appears in no log line

#### Scenario: A failed call at warn
- **GIVEN** Latent is ready but its related lookup fails inside Latent
- **WHEN** the agent asks for related notes
- **THEN** the agent gets one line saying Latent's lookup failed and to use the search tool, and the log has a `vault-tools` warn line naming the kind of failure

## MODIFIED Requirements

### Requirement: Every chat session offers the Notes Explorer for note research
Every chat session SHALL offer a "Notes Explorer" sub-agent, whatever "Agents can change notes" says, with only the vault tools that read, list and search notes (and the related-notes tool when the session offers it), on the conversation's model, linking the notes it used as wikilinks. The agent SHALL be able to pick it unnamed. No session SHALL offer the built-in `explore` sub-agent. Starting it SHALL ask first, like every sub-agent start.

#### Scenario: Offered with note changes on or off
- **WHEN** a chat session is created, with "Agents can change notes" on or off
- **THEN** the agent is offered the Notes Explorer sub-agent, whose only tools are the vault tools that read a note, list a folder and search notes, and the related-notes tool when the session offers it

#### Scenario: The Notes Explorer with and without Latent
- **GIVEN** Latent is installed in one vault and not installed in another
- **WHEN** a chat session is created in each
- **THEN** the Notes Explorer's tools include the related-notes tool in the first vault and not in the second

#### Scenario: The Notes Explorer cannot write
- **GIVEN** the user allowed the start of a Notes Explorer sub-agent
- **WHEN** it is asked to change a note
- **THEN** it has no tool that creates or edits a note, no write card appears, and the note is unchanged

#### Scenario: `explore` is not offered
- **WHEN** a chat session is created, with "Agents can change notes" on or off
- **THEN** the built-in `explore` sub-agent is not among the sub-agents the agent is offered

#### Scenario: A sub-agent asked about notes reads them through the vault tools
- **GIVEN** `Projects/Plan.md` mentions a code word
- **WHEN** the user asks the agent to use a sub-agent to find which note mentions the code word, without naming a sub-agent
- **THEN** a card asks to start the sub-agent
- **AND** after the user allows it, the reply shows a "Notes Explorer" sub-agent block with vault tool calls inside it and no card for them
- **AND** the reply names the note as `[[Projects/Plan]]`
