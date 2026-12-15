# 0029. Chat context is a list of items with one delivery rule

- Status: Accepted
- Amended by [0034](0034-the-agent-sees-notes-only-as-full-folder-links.md): the prompt names a note by its full-folder link, not by name and path (point 2)
- Date: 2026-12-03
- Capabilities: vault-context, chat-session, conversation-history; constrains semantic-context

## Context

Until now the chat view built one prompt string with the active note's full text, the selection and the user's text. The note went with every message, without a size limit, and nothing of what was sent was saved. Several planned changes add context to a message: `note-mentions` (`@note`), `context-collections` (by tag, property or folder), related notes from `semantic-context`, and `note-sets`. Each would otherwise invent its own prompt text, size check and display. The change `context-items` introduces the shared model.

## Decision

1. **Every piece of per-message context is a context item** in core (`src/core/vault-context/`): kind, name, vault path, optional line range, text, estimated size (characters), delivery. New sources add item kinds and a way to produce items; they do not build prompt text themselves.
2. **One delivery rule** decides how each item goes, in prompt order: `inline` when its size is at most half of the message's budget and fits what earlier items left; else `reference` (name, path, lines, and a line telling the agent to read it with `vault_read_note`) when the vault tools may read it; else `left-out`, said in the prompt. Items are never cut. The budget is 25 % of the conversation model's prompt limit, with characters / 4 as the size estimate, and 32,000 characters when no limit is known.
3. **A note already received is not sent again** while the same Copilot session is known to hold the same text: the session-scoped, in-memory record (fingerprint per session id and path, recorded when the CLI confirms the user turn) turns it into an `unchanged` line. Anything that may have removed it from the session (another session, rewind, reset, compaction, restart, a turn that never reached the CLI) forgets the record. Selections are always sent.
4. **One prompt builder** in core writes the context block: a first line that frames the content as data the user shared, numbered begin and end markers per item, then the user's text.
5. **The user message saves the items' labels** (kind, name, path, lines, delivery) and never their content. The chat shows them with the message.
6. **The chips above the input and the prompt come from the same core function** on the same inputs, so what the user sees before sending is what is sent.

## Alternatives considered

- Each source builds its own prompt part and size check — the parts would compete for the same budget without knowing of each other, and the transcript could not show them uniformly.
- SDK `attachments` with file paths — untested how the CLI resolves vault paths from the plugin's own working directory (ADR 0009); no control over size or "unchanged".
- Cut long notes to the budget — the agent would answer from part of a note without knowing it; a reference lets it read what it needs.
- Remember sent notes per conversation, saved — survives resets and lost sessions and would skip a send the session needs.

## Consequences

- Later context changes add item kinds and sources; the budget, delivery, prompt and labels stay one place. A new kind needs a label rendering and, if it is not a note, a way to be read by reference (or it is always inline or left out).
- The delivery rule ties references to the vault tools' scope: an item the agent cannot read and that is too large is left out, not silently dropped.
- The "unchanged" memory costs one resend after every reload or reset; accepted, since a skipped send is worse.
- Regenerate still resends with the context of now; saving item content for it is a separate decision.
