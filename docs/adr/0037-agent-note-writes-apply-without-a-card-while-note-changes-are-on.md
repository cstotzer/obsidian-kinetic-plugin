# 0037. Agent note writes apply without a card while note changes are on

- Status: Accepted (Christoph, 2026-12-05, gate P of write-without-card)
- Date: 2026-12-05
- Capabilities: tool-permissions, vault-tools; constrains every later plugin write tool
- Amended by [0045](0045-writes-have-their-own-folder-scope-inside-the-read-scope.md): Decision 2, "Allowed folders" and then "Writable folders" are checked in the handler on every call

## Context

ADR 0021 says that plugin write tools always ask, without a session option. ADR 0022 says how: a write rule's `prepare` plans the change before the card, the card shows it as a diff, and the handler writes the approved plan only if the note still holds the plan's "before" text.

Two things changed:

- **Reviews after the write exist.** Since ADR 0036 (`turn-review`), every applied agent write joins the note's open review in the Changed notes block. Decline there reverts the agent's changes and keeps the user's own edits. Saying no no longer needs a card before the write.
- **The plan breaks several edits in one step.** When the model sends several `vault_edit_note` calls for one note in one step, each is planned against the same original text. The first allowed edit is written. Every later one fails as "note changed", because the plugin's own first write counts as a change, and the agent proposes them again, with more cards (bug report of 2026-12-04, PM repo).

Christoph accepted the model on 2026-12-05 (draft "agent writes apply at once and are reviewed in the note", PM repo): no card for writes while "Agents can change notes" is on; edits apply to the note's current text; the review is the place to say no.

## Decision

1. **Plugin write tools are allowed by rule in chat sessions** and their sub-agents, as read tools are. They show no card and offer no session option. Editor actions and inline edits still get no tools, and a request from one is denied. The permission request still reaches the broker and is logged as "allowed by rule". Write tools do not get the SDK's `skipPermission`.
2. **"Agents can change notes" is the one switch** for writes. The policy does not read settings: the toggle decides whether new sessions get the write tools, and the write handlers refuse every call while it is off. "Allowed folders" is checked in the handler on every call.
3. **A write applies to the note as it is when the handler runs**, in one read-and-write step (`vault.process`, through `VaultPort.transform`). An edit's passage must occur exactly once in that text, or nothing is written and the agent is told to read the note again. A create fails when a note is at the path. The journal records the text before and after the step that wrote. The plugin runs its own writes to one note one after another, through a per-note queue in core, so it does not rely on how Obsidian orders simultaneous `vault.process` calls.
4. **No plan before the write.** Write rules have no `prepare` or `release`, and the broker has no prepare path. A later write tool (delete, rename, move, frontmatter) checks and applies its change in its handler in the same way, and its result joins the review set.

## Supersedes in part

- **ADR 0021**, Decision: "Plugin tools register a rule: read tools are allowed, write tools always ask and never offer a session option." From now on, write tools are allowed too; nothing offers a session option for a write. And, under Consequences: "The change that brings its first writes adds the diff to the card's reserved detail section, built from the before/after text the rule supplies." There is no write card any more.
- **ADR 0022**, Decision: "A write is prepared before its card" and "A write runs only against the approved plan", and "Plans are cleaned up with their card and turn", in full. "Its write cards show inside its block and name it" under "Sub-agents get the plugin tools too". In "Handlers never throw", the refusals "note changed" and "no approved plan" go; the rule itself stays. Under Alternatives, "Recompute the change in the handler" is now the decision, and the reason given against it (the write could differ from what the card showed) no longer applies, because there is no card. Under Consequences: "Every write tool in M3 … provides `prepare`, and the card shows its plan" and "The broker's `handle` awaits the rule's `prepare` for write tools."
- Everything else in ADR 0021 and 0022 stands: plugin tools as core definitions passed per session, handlers that never throw, "Not a user decision" refusals, the filter and the approval card for every other kind of request.

## Alternatives considered

- **Keep the card and fix the plan.** Group the cards of one note, or re-plan on top of the plugin's own writes (options B and C in the bug report). It keeps the clicks the user who turned writes on does not want, and the review already gives a better "no".
- **Check the toggle in the policy.** The policy would need the live settings and stop being a pure function of the request and the rules. The handler already refuses while the toggle is off, and a session created while it was off has no write tools.
- **Give write tools `skipPermission`.** One round trip less per call, but writes would no longer reach the broker: no "allowed by rule" line, and no fail-closed denial if deciding fails.

## Consequences

- A note or web page the agent reads can make it write before the user has seen anything, and Obsidian Sync picks up text the user has not reviewed. The safety net is the toggle (default off), "Allowed folders", the Changed notes block with Decline, and the editor highlights of `change-highlights`. The setting's description says that changes apply at once and where to review them.
- Several edits to one note in one step all apply, one after the other.
- The approval card keeps serving URL fetches, MCP tools and sub-agent starts. Answered write cards in saved conversations still show as their one line; the diff was never saved.
- ADR 0021 and 0022 get a "Superseded in part by 0037" line in their status (write-without-card, task 5.1).
