## ADDED Requirements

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
