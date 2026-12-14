# Proposal: skill-tool

## Why

Since vault-skills (`0.7.0`) a skill note runs only when the user types `/name`. The wiki setup (phase W2, wiki requirement K-4) needs the curator agent to pick `wiki-ingest` or a lint skill by itself when the user just says "ingest this note". That is how Copilot uses skills everywhere else: the model reads the skill catalog and loads a skill when it fits. The agent's `kinetic-skills` already says which skills it may use (ADR 0047), so the model choosing among them adds no new reach. Phase W2's gate ("`wiki-ingest` runs as a skill") is met only when the model can load it.

A smaller problem rides along (vault-skills VERIFY-1 suggestion): the skill registry tells every listener after every pass, also when nothing changed, so opening the Skills settings section reloads the skills of every open chat session.

## What Changes

- **The model loads a skill itself.** The Copilot CLI's `skill` built-in joins the chat tool filter (`builtin:skill`), after a signed-in probe of what the CLI raises for it. Loading a skill shows **no card** (pick 1): the pre-tool hook allows the call, decided in core. Every tool the skill then uses asks or runs exactly as today. A skill's `allowed-tools` never approves anything.
- **Who gets it** (pick 2): every chat session with at least one skill the model may load. A selected agent need not list `skill` in its `tools`: `skill` is the one built-in the agent's tool list does not limit, because `kinetic-skills` already limits what it can load. `kinetic-skills: []` turns it off. A `skill` entry in an agent's `tools` is accepted without a warning.
- **The model reaches only the session's skills:** the hook denies, with a reason the model sees, a load when the session has no skill for the model, a name the session does not list, and a skill marked `disable-model-invocation: true` (pick 4); such a skill still runs by `/name`. The CLI's built-in skills stay hidden.
- **One row in the chat** (picks 3 and 8): a skill the model loads shows as a compact row "Loaded skill wiki-ingest", the name a link to the skill note; never the skill's text. A failed load shows as failed with its reason. The row is kept in the conversation like a tool row, shows inside a sub-agent's block when a sub-agent loaded it, and goes with its turn on Edit and Regenerate. A `/name` run itself shows no row; a load the model makes afterwards shows its own.
- **The skill registry notifies only on a real change** (pick 7): a pass that leaves the skills' names, paths, descriptions, argument hints, flags, ignored fields and invalid reasons as they were tells no listener. Opening the Skills settings section no longer reloads open sessions. A body edit still applies at the next use, because the text is read on every load.
- **ADR amendments** (pick 9, drafted as Proposed): ADR 0047 (the model may load a listed skill; no card; `allowed-tools` ignored), notes on ADR 0021 (`skill` offered), ADR 0041 (`skill` known) and ADR 0046 (`skill` not limited by an agent's tool list).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `tool-permissions`: the `skill` built-in is offered and runs without a card, only for the session's skills for the model; the selected agent's tool list does not limit it.
- `custom-agents`: the model may load a listed skill; a skill not for the model stays out of its reach; skill notes reload open sessions only on a real change.
- `chat-session`: a skill the model loads shows as one row.

## Out of scope

- A card per skill load (pick 1 (b), not chosen).
- Honouring a skill's `allowed-tools` (the CLI's `allowedTools`).
- Preloading skills into an agent (Copilot's agent `skills` field).
- Per-agent skills for an agent reached by delegation (a sub-agent sees the session's skills, as today).
- The CLI's built-in skills (stay hidden).
- Bundled skill files and import (A6); the header card (A5); listing skills in the chat (`skill-command`).

## Settings and log output

- **Settings (plugin-settings):** none added or changed; no migration, `SETTINGS_VERSION` unchanged.
- **Log output (diagnostics-logging):** a new `chat-session` debug line per skill load the CLI reports (name, trigger, sub-agent; never the skill's text or arguments); the hook's decision on `skill` through the existing `tool-permissions` lines, and a `tool-permissions` warning (then debug) for a denied load; the `custom-agents` debug line "Skill notes reloaded" gains `changed`. No new source (design.md, Log points).

## Known gaps

- Fixes none in the register: `known-gaps.md` has no row "the model can't load a skill itself" (the custom-agents and tool-permissions rows were checked on 2026-12-13). The registry's needless reloads were a vault-skills VERIFY-1 suggestion, not a register row; this change fixes them.
- Partly fixes none. Found by the plan: none. APPLY and VERIFY add any find to `tasks.md`.

## Release

Release-worthy (`main.js` changes): a feature, next minor (`0.14.0`). Gate V cuts `0.14.0-beta.N`; ARCHIVE bumps.
