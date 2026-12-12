## ADDED Requirements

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
