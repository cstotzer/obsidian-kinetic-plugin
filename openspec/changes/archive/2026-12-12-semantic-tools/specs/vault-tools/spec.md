## MODIFIED Requirements

### Requirement: Chat agents search notes inside the scope
A chat agent SHALL be able to search the Markdown notes inside the scope by text, by tag, or both, optionally inside one folder. A text search SHALL match the note's path and its content, with path matches first, except when it runs by meaning through Latent. A tag search SHALL match the tag and its nested tags. A search SHALL run without an approval card.

#### Scenario: Search by text
- **GIVEN** Latent is not installed, and `Projects/Plan.md` and `Notes/Review.md` contain "quarterly review"
- **WHEN** the agent searches for "quarterly review"
- **THEN** it gets both notes, as `[[Projects/Plan]]` and `[[Notes/Review]]`

#### Scenario: Search by tag
- **GIVEN** one note has the tag `#project/alpha` and another `#project`
- **WHEN** the agent searches for the tag `#project`
- **THEN** both notes are found

#### Scenario: No query and no tag
- **WHEN** the agent searches with neither a text nor a tag
- **THEN** the call fails and the agent is told to give a text, a tag or both

### Requirement: Search results are short and bounded
Each search result SHALL name the note by its link from the vault root, not by its vault path, and give a short one-line excerpt: for a text match, around the first match; for a search by meaning, the passage Latent found. A result SHALL NOT show a score. The number of results SHALL be limited. A text search that stops early because of its time limit SHALL say how many notes it searched.

#### Scenario: Excerpts
- **WHEN** a text search matches the content of `Projects/Plan.md`
- **THEN** the result gives `[[Projects/Plan]]` and a one-line excerpt around the match, and does not contain `Projects/Plan.md`

#### Scenario: Excerpts by meaning
- **GIVEN** Latent is ready and finds `Projects/Plan.md`
- **WHEN** the agent searches by meaning
- **THEN** the hit names `[[Projects/Plan]]` (or a section of it) with a one-line excerpt, and the result contains no vault path and no score

#### Scenario: A large vault
- **GIVEN** Latent is not installed, and a vault whose notes take longer to scan than the search's time limit
- **WHEN** the agent searches for a text
- **THEN** it gets the results found so far and is told how many of the notes were searched

## ADDED Requirements

### Requirement: A search with a text runs by meaning when Latent is ready
When the Latent plugin is installed, its index is ready and it can search by meaning, a search with a text SHALL search by meaning through Latent, with the tag and the folder as filters, and its result SHALL begin with a line saying so. A search by tag alone SHALL stay a tag search.

#### Scenario: Search by meaning
- **GIVEN** Latent is ready, and `Projects/Lakehouse.md` is about table formats but does not contain the word "trade-offs"
- **WHEN** the agent searches for "lakehouse trade-offs"
- **THEN** the result begins with a line saying it is a search by meaning, and `[[Projects/Lakehouse]]` (or one of its sections) is among the hits

#### Scenario: Tag and folder narrow a search by meaning
- **GIVEN** Latent is ready
- **WHEN** the agent searches for "budget" with the tag `#finance` inside the folder `Projects`
- **THEN** every hit is a note inside `Projects` with the tag `#finance` or one of its nested tags

#### Scenario: Search by tag alone
- **GIVEN** Latent is ready, one note has the tag `#project/alpha` and another `#project`
- **WHEN** the agent searches for the tag `#project` with no text
- **THEN** both notes are found by the tag search, and the result has no line about Latent

### Requirement: A text search says why it did not run by meaning
While Latent is installed but starting, still indexing, in error, unable to search by meaning or cannot be reached, a search with a text SHALL run as a text search, and its result SHALL begin with a line saying so and why, with the indexing progress when Latent gives it. When Latent is not installed or not enabled, the result SHALL have no line about Latent.

#### Scenario: Latent still indexing
- **GIVEN** Latent is installed and indexing, 1,234 of 5,000 notes done
- **WHEN** the agent searches for "quarterly review"
- **THEN** the result begins with a line saying a text search ran because Latent is still indexing, with 1,234 of 5,000, followed by the text search's results

#### Scenario: Latent installed but cannot be reached
- **GIVEN** Latent is installed, but asking it for its status fails
- **WHEN** the agent searches for "quarterly review"
- **THEN** the result begins with a line saying a text search ran because Latent could not be reached, followed by the text search's results

#### Scenario: Latent not installed
- **GIVEN** Latent is not installed
- **WHEN** the agent searches for "quarterly review"
- **THEN** the result is the text search's results with no line about Latent

### Requirement: A hit by meaning names its section
A hit by meaning that is a section SHALL be named by a heading link to that section (`[[Folder/Note#Heading]]`). A whole-note hit, a hit before the note's first heading, and a section whose heading repeats an earlier heading of the same name in the note SHALL be named by the note's link.

#### Scenario: A section hit
- **GIVEN** Latent is ready and finds the section "Goals" of `Projects/Plan.md`
- **WHEN** the agent searches by meaning
- **THEN** the hit is `[[Projects/Plan#Goals]]`

#### Scenario: A repeated heading
- **GIVEN** Latent finds the second section titled "Notes" in `Projects/Plan.md`
- **WHEN** the agent searches by meaning
- **THEN** the hit is `[[Projects/Plan]]`, not a heading link

### Requirement: A partial index is named in the result
A search by meaning over an index that does not yet hold every note SHALL say so in one line of its result.

#### Scenario: A partial index
- **GIVEN** Latent is ready but answers that its index does not hold every note yet
- **WHEN** the agent searches by meaning
- **THEN** the result has a line saying the index does not hold every note yet

### Requirement: Hits by meaning are candidates
The search tool's description and every result of a search by meaning SHALL tell the agent to treat the hits as candidates, to read a note before relying on it, and to tell the user the answer is not in their notes when none answers the question. A search by meaning that ends with no hits SHALL tell the agent to say the answer is not in the user's notes.

#### Scenario: Hits with the candidates line
- **GIVEN** Latent is ready and finds hits
- **WHEN** the agent searches by meaning
- **THEN** the result's first line says the hits are candidates to read before relying on them, and to tell the user when none answers the question

#### Scenario: No hits
- **GIVEN** Latent is ready, answers no hits and reports no candidates dropped by its cutoff
- **WHEN** the agent searches by meaning
- **THEN** Latent is asked once, and the result says no notes were found and tells the agent to say the answer is not in the user's notes

### Requirement: A search by meaning retries once without the cutoff
When Latent answers a search by meaning with no hits but says its cutoff dropped candidates, the tool SHALL search once more without the cutoff and, if that finds hits, SHALL say they are weaker matches. It SHALL NOT search a third time.

#### Scenario: Weaker matches found
- **GIVEN** Latent answers no hits with candidates dropped by its cutoff, and has hits without the cutoff
- **WHEN** the agent searches by meaning
- **THEN** the tool searches once more without the cutoff, shows those hits, and says they are weaker matches

#### Scenario: Nothing at all
- **GIVEN** Latent answers no hits with candidates dropped, and no hits without the cutoff either
- **WHEN** the agent searches by meaning
- **THEN** Latent is asked exactly twice, and the result says no notes were found

### Requirement: A search by meaning first waits briefly for notes agents just wrote
Before each search by meaning, the tool SHALL ask Latent to index the notes the plugin's agents wrote in the last minutes, waiting at most about two seconds, and SHALL NOT wait when no agent wrote a note in that time. When the wait times out or fails, the search SHALL still run and its result SHALL say that notes changed in the last minutes may not be found yet.

#### Scenario: A note written in this turn
- **GIVEN** Latent is ready and the agent created `Wiki/Delta Lake.md` a moment ago
- **WHEN** the agent searches by meaning for "delta lake"
- **THEN** Latent is asked to index `Wiki/Delta Lake.md` before the search, and the note can be among the hits

#### Scenario: The wait times out
- **GIVEN** Latent is ready, an agent wrote a note a minute ago, and Latent has not indexed it within the wait
- **WHEN** the agent searches by meaning
- **THEN** the search runs after at most about two seconds, and the result says notes changed in the last minutes may not be found yet

#### Scenario: Nothing written
- **GIVEN** Latent is ready and no agent wrote a note in the last minutes
- **WHEN** the agent searches by meaning
- **THEN** the search runs without asking Latent to wait

### Requirement: A search logs which search ran
Each search SHALL be logged from `vault-tools` at debug with which search ran and any reason shown; a search by meaning also with Latent's hit count, how many were outside the scope, whether it retried, and the wait for written notes. A failed Latent search replaced by the text search SHALL be logged at warn with the kind of failure. No such line SHALL contain the query, an excerpt or a note path.

#### Scenario: A search by meaning at debug
- **GIVEN** "Log level" is debug, Latent is ready and returns 5 hits, 2 of them outside the allowed folders
- **WHEN** the agent searches for "salary review"
- **THEN** the log has a `vault-tools` line saying the search ran by meaning, with 3 results of 5 hits, 2 outside the scope, whether it retried and the wait for written notes, and neither the query nor any excerpt appears in a log line

#### Scenario: A failed Latent search at warn
- **GIVEN** Latent is ready but its search fails inside Latent
- **WHEN** the agent searches for "salary review"
- **THEN** the log has a `vault-tools` warn line saying the Latent search failed and the text search ran
