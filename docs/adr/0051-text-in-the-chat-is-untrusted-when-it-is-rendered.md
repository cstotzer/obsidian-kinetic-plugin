# 0051. Text in the chat is untrusted when it is rendered

- Status: Accepted (Christoph, 2026-12-15, gate P of safe-reply-rendering, cmsg_01JFeYtwwdns7gBVg3jASaW5CJwmrxkqDJ96FHsuQCKNwE, "Picks ok"; proposed by safe-reply-rendering PROPOSE)
- Related: [0021](0021-tool-permission-policy-filter-and-approval-card.md), [0033](0033-replies-show-vault-paths-as-note-links.md), [0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md), [0041](0041-chat-denies-tools-the-plugin-does-not-know.md)
- Date: 2026-12-15
- Capabilities: chat-session; constrains chat-commands, editor-actions and every later change that renders agent text as Markdown

## Context

The permission policy (ADR 0021, ADR 0041) decides what the agent's tools may do. The agent's text was not covered: it went to Obsidian's `MarkdownRenderer` as it came. That renderer loads remote images and frames while it builds the elements, loads embedded notes with their images, and runs the post processors of every installed plugin on the result. So text that a hidden instruction steered could send note content to a server, or run as code, without a tool call and without a card. Changing the result after the render is too late for both.

## Decision

1. **Text the chat renders is untrusted**, whoever wrote it: replies, command results, tool output, and the user's own messages, which often hold pasted text.
2. **Nothing loads from outside the vault without a click.** Files Obsidian finds in the vault (images, audio, video) and `data:` images may show. Everything else becomes a link or text.
3. **No code in the text runs.** Code is shown and highlighted, and no plugin's code block processor sees it, Obsidian's own live blocks included. A diagram is drawn only by a renderer that can load nothing remote.
4. **Other plugins are not given the text's external links**, ordinary ones or those made from remote images, while it is rendered. A plugin that fetches something per link would contact a host the text chose, and a host name can carry note content.
5. **An embedded note is a link**, because its content would be rendered without this rule.
6. **Allow, not block.** The guard lets a short list of known forms through and turns the rest into text. It never relies on a list of bad tags or addresses.
7. **One place.** All Markdown goes through one guard behind `RenderContext.renderMarkdown`. Only that module may use `MarkdownRenderer`; lint enforces it.
8. **Fail closed.** When the guard cannot do its work, the text shows as plain text, never through the unguarded renderer.

## Alternatives considered

- Clean the elements after the render: the request has left and the plugins have run.
- A list of dangerous tags and attributes: one missed form is a leak.
- A setting to allow hosts or plugins: more to explain, and off is the only safe default. Can come later.
- A "Load image" button: possible later; a link to the browser needs no new trust.
- Rules for replies only: pasted text in the user's message carries the same risk.

## Consequences

- Dataview, Tasks and similar blocks, and Mermaid diagrams, show as code in the chat. They work as before in notes.
- Plugins that decorate external links (site icons, previews) do not do so in the chat.
- Formulas in the chat are drawn by the guard, not by Obsidian's processor. A plugin that acts on formulas, or on the link `\href` makes in one, does not see those in the chat.
- A formula is drawn only if its source holds known commands and environments (`core/chat/safe-formula.ts`); one with a command the plugin does not know shows as its source, since MathJax can load an image while it draws.
- Accepted limit: a plugin can still act on the chat's plain words, or watch the page after the render. That is the behaviour of a plugin the user installed, and this rule does not cover it.
- A later surface that renders agent text uses the guard, or plain text.
- The guard depends on the order in which Obsidian calls post processors. It checks on every render that it ran, and the dev-vault probe is repeated after an Obsidian update.
- Notes the agent writes are shown by Obsidian without this rule. [ADR 0052](0052-agent-writes-add-nothing-remote-to-a-note.md) covers remote images and other remote content in them.
