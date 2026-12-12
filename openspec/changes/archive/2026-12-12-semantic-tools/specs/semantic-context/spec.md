## ADDED Requirements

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
