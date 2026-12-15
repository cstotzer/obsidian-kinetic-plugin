# Chat commands

The chat's slash commands. The menu, the runner and the command block in the UI are in [chat-view.md](chat-view.md). What it does: [spec](../../openspec/specs/chat-commands/spec.md). Overview, layers and ports: [architecture.md](../architecture.md).

## Source files

### `src/core/commands/`

- The chat's commands (chat-commands, [ADR 0039](../adr/0039-the-plugin-owns-the-slash-menu-and-sources-register-commands.md)), pure:
  - `registry.ts`:
    - the types `Command`, `CommandSource`, `CommandResult` (`none`, `block`, `turn`), `CommandState`, `Availability`, `WhileBusy`, and `CommandRegistry`:
      - sources registered in the fixed order plugin, skills, cli, `find(name)` by name or alias ignoring case, the first of a name wins a clash, a rebuild on a source's `onChange` with the debug line "Command registry rebuilt" and the count per source
    - `commandAvailability(command, state)`, the one rule the menu, the send path and `/help` read: a command whose `whileBusy` is `unavailable` is unavailable "after the reply" while a turn runs, else the source's answer
    - a `queue` command's message waits in the queue
    - `sendsAsMessage` marks a command whose run is the typed text sent as a message
  - `skill-commands.ts` (`skillCommandSource`: one command per user-invocable skill of the shown conversation's agent)
  - `parse.ts` (`parseCommandLine(raw)`: leading blank lines skipped, `/` in column 0 and a first word of the name shape `[A-Za-z][A-Za-z0-9_-]*`, else null so the text is sent; `commandQueryAt(doc, caret)` for the menu)
  - `match.ts` (`matchCommands`: prefix of a name or alias first, then names, aliases and descriptions that contain the text, source order then name inside each group, at most 10 rows, each with its availability)
  - `plugin-commands.ts` (`pluginCommandSource(actions, registry)` for `/new`, `/help`, `/history` and `/rename [title]` over the `PluginCommandActions` port the chat view implements; `helpMarkdown` groups the commands that can run now by source; `SOURCE_TAGS`, `SOURCE_HEADINGS`).
- Nothing here calls the SDK; a Copilot CLI source of a later change registers through the same `CommandSource`.
