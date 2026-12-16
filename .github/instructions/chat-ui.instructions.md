---
applyTo: "src/ui/**,src/core/chat/**,src/core/commands/**,styles.css"
paths:
  - "src/ui/**"
  - "src/core/chat/**"
  - "src/core/commands/**"
  - "styles.css"
---

# Chat UI

- **One completion in the chat input:** the input has one `autocompletion()`. Add a source to `inputCompletion` (`src/ui/chat/input-completion.ts`), never a second `autocompletion`: its `override` has no merge rule and the editor throws "Config merge conflict for field override". Commands register in a `CommandRegistry` (`src/core/commands/`), never straight into the menu.
- **CSS names:** every class, custom property and keyframe the plugin owns starts with `kinetic-` ([ADR 0040](../../docs/adr/0040-the-plugins-css-names-start-with-kinetic.md)); `tests/css-prefix.test.cjs` fails on a `copilot-` name in `styles.css` or `src/`; a non-CSS `copilot-` token in `src/` goes on its allow list with a comment.
- **Chat Markdown:** render chat text (replies, command blocks, the user's message, diffs, any new surface) only through `RenderContext.renderMarkdown`, the guard of [ADR 0051](../../docs/adr/0051-text-in-the-chat-is-untrusted-when-it-is-rendered.md) (`src/ui/chat/safe-render.ts`, `src/core/chat/safe-markdown.ts`). Only `safe-render.ts` imports `MarkdownRenderer` (ESLint). Its first post processor is registered with the lowest `sortOrder` and acts on its own targets only; a render in which it did not run fails closed. A formula is drawn only if `isKnownFormula` (`src/core/chat/safe-formula.ts`) accepts its source, and the lists name only commands that define nothing, load nothing and take no attribute, with no list of refused names. After every Obsidian update: `docs/cli-sdk-update-checklist.md`.
- **Text into the editor:** what an editor action, inline edit or Insert puts into a note goes through `planInsertion` (`src/core/vault-tools/insertion.ts`, [ADR 0052](../../docs/adr/0052-agent-writes-add-nothing-remote-to-a-note.md)) and one `replaceRange`; a new way to put the agent's text into an editor does the same. Copy stays as written.
