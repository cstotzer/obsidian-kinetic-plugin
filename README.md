# Kinetic

![Build](https://github.com/cstotzer/obsidian-kinetic-plugin/actions/workflows/ci.yml/badge.svg)
![Latest Release](https://img.shields.io/github/v/release/cstotzer/obsidian-kinetic-plugin)
![Obsidian Downloads](https://img.shields.io/badge/dynamic/json?logo=obsidian&color=%23483699&label=downloads&query=%24%5B%22kinetic%22%5D.downloads&url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json)
![License](https://img.shields.io/github/license/cstotzer/obsidian-kinetic-plugin)

Kinetic runs GitHub Copilot agents in your Obsidian vault. Its sister plugin **Latent** builds the semantic index: Latent is the index, Kinetic the agent.

Kinetic is an independent project, not affiliated with GitHub or Microsoft.

## What it does

- **Chat with your vault.** The agent reads, lists and searches notes in the folders you allow, and links the notes it names. The active note or a selection goes with your message; type `[[` to link a note.
- **Approval cards.** Starting a sub-agent and every MCP tool call ask first: allow once, allow for the session, or deny. The CLI's built-in shell and file tools are not offered.
- **Review agent changes.** With "Agents can change notes" on, the agent creates and edits notes. The changes apply at once and are listed per note in Changed notes, where you accept or decline them. The editor highlights the changed lines.
- **Edit and regenerate.** Edit an earlier message or regenerate the last reply. Type while a reply runs to queue messages, or stop the reply. Type `/` for commands such as New, History and Rename.
- **Conversation history.** Conversations are saved on this device. Find, rename and delete them, with an optional retention limit.
- **Editor actions.** An action palette, inline edit at the selection, built-in actions and your own, each also a command. Append the result below the selection or replace it.
- **Instructions per agent.** Notes in `<Kinetic folder>/instructions/` give every chat standing instructions, up to 24,000 characters. Give a note the property `kinetic-agents` (a list of agent names, or one name) and only those agents get it; `Chat` names plain chat. To give each wiki's agents their own notes, list that wiki's agents in its notes. To share one note between several wikis' agents, list every agent, or leave the property out (then plain Chat gets it too). `AGENTS` at the vault root stays for every chat. A wrong type, an unreadable value or an empty list gives the note to no one, and the settings tab shows why. An agent started by delegation gets only the notes that name it, not `AGENTS` or the notes for all agents: list each agent in a note it should get when delegated, and select the wiki agent for `AGENTS` and long rules.
- **MCP servers.** Servers you add to the Copilot CLI (`copilot mcp add`) are available in chat.

## Requirements

- Obsidian desktop 1.11.4 or newer, on Windows, macOS or Linux.
- GitHub Copilot CLI 1.0.119 or newer. <!-- the SDK's COPILOT_CLI_VERSION, build.js --> To install or update it, see [GitHub's install guide](https://docs.github.com/copilot/how-tos/set-up/install-copilot-cli).
- An active GitHub Copilot subscription.
- Signed in to the CLI with `copilot login`.

## Install

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. In BRAT, add `cstotzer/obsidian-kinetic-plugin` with pre-releases on. The first release is `0.1.0-beta.1`.
3. Enable Kinetic in Settings → Community plugins.

Kinetic will come to the community plugin directory later.

## Privacy and data

### Network

- The Copilot CLI sends your messages to GitHub Copilot. It also sends the note or selection that goes with a message or an editor action, the note text the agent reads, and tool results. It loads the model list and checks your sign-in.
- MCP servers set up in the CLI, including the CLI's built-in GitHub server, may contact other services. Every MCP tool asks first, unless you allowed it for this session.
- The agent can also fetch web pages. Each fetch asks first, unless you allowed that site for this session.
- The plugin itself makes no network request and sends no telemetry.
- The chat loads nothing from outside your vault by itself. A reply, the command results, your own messages and a diff show an image from a web address as a link that names its host (hover shows the full address); the browser opens it only when you click. Images, audio and video from your vault and `data:` images still show. Notes embedded in a reply show as a link to the note. HTML in a reply shows as text, except a few formatting tags such as `<br>` and `<sub>`.
- A note the agent writes loads nothing from outside your vault because of that write. Images from a web address become a link that names the host, embeds of bases become links, and HTML, formulas, Mermaid diagrams and `base` blocks that could load something are written as text or code. The same holds for the text an editor action, inline edit or Insert puts into your note. Copy gives the reply as the agent wrote it. What was in your note before stays as it is. Limits: other plugins' code blocks, web addresses in properties that a base view of yours shows, and what a note you embed loads by itself.
- Code in the chat is shown, never run. Code blocks of other plugins, Dataview and Tasks queries, `query` and `base` blocks, and Mermaid diagrams show as code (they work as before in your notes). Other plugins are not given the chat's external links, so a plugin that adds a site icon or a preview to links does not do so in the chat.

### Account

A GitHub Copilot subscription is required. The plugin stores no GitHub credentials.

### Processes

- The plugin starts the Copilot CLI as a separate process, one per vault, and stops it when the plugin unloads.
- It runs `copilot --version` after each start.
- On macOS and Linux it runs your login shell once per CLI start to read the environment. The shell is ended after 10 seconds.
- On Windows it reads `PATH` with `reg query`.
- It looks for a CLI that an earlier Obsidian left behind and may end it (`ps` on macOS and Linux; `tasklist` and `taskkill` on Windows).

### Files outside the vault

| What | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Working folder of the CLI (empty) | `~/Library/Application Support/kinetic/workspace` | `%LOCALAPPDATA%\kinetic\workspace` | `~/.local/state/kinetic/workspace` |
| Log folder | `~/Library/Logs/kinetic/` | `%LOCALAPPDATA%\kinetic\logs\` | `~/.local/state/kinetic/logs/` |
| List of CLI processes the plugin started | `<vault>-<id>.cli-pids.json` in the log folder | same | same |

On Linux, `$XDG_STATE_HOME` replaces `~/.local/state` if it is set.

- The log folder holds one file per vault, `<vault>-<id>.log`, rotated at 5 MB with 3 old files. You can change the path in Settings → Diagnostics. The log holds no message text, note content or tokens.
- The plugin reads the CLI's `permissions-config.json` at each CLI start, to warn you about approvals saved for its working folder. It never writes the file. The file is in `~/.copilot` (`%USERPROFILE%\.copilot` on Windows), or in `COPILOT_HOME` if you set it.
- `~/.copilot` (`%USERPROFILE%\.copilot` on Windows) is the Copilot CLI's own folder, with its sessions and its configuration, such as MCP servers. The plugin does not write there. When you delete a conversation, the plugin has the CLI delete that conversation's sessions.

### In your vault

- Conversations are saved in `.obsidian/plugins/kinetic/conversations/`. Obsidian Sync does not copy them.
- CLI environment variables you set in Settings → Copilot CLI are kept in Obsidian's secret storage, not in `data.json`. They are never logged.

## CSS snippets

The plugin's class names start with `kinetic-`. They were renamed from `copilot-`, so snippets that target `copilot-*` need updating.

## History

Kinetic 0.1.0 continues Copilot Agents 1.5.0-dev.9, developed in [cstotzer/obsidian-github-copilot-integration](https://github.com/cstotzer/obsidian-github-copilot-integration) (archived; earlier PRs and releases are there).

## Development

1. Clone this repository.
2. Copy `copy-to-obsidian.sh.sample` to `copy-to-obsidian.sh` and point it at `<vault>/.obsidian/plugins/kinetic`.
3. Run `npm install`.
4. Run `npm run build` to build the plugin and copy it into the vault, or `npm run dev` to watch for changes.

See [AGENTS.md](AGENTS.md) for the commands and rules, and [docs/ui-checks.md](docs/ui-checks.md) for checks in Obsidian. How the code is built: [docs/architecture.md](docs/architecture.md), with the details per area in [docs/architecture/](docs/architecture/).

## Credits

Kinetic is built on [GitHub Copilot Integration](https://github.com/Go2Engle/obsidian-github-copilot-integration), written by Chris Engle ([@Go2Engle](https://github.com/Go2Engle)). His plugin is the foundation of this one: the Copilot SDK integration, the streaming chat sidebar with saved conversations, inline edit, send to chat, and the action palette with its built-in actions all come from it. Thank you, Chris, for building it and releasing it under the MIT licence.

The original plugin was, in its author's words, vibe coded using GitHub Copilot.

Please report issues with Kinetic in [this repository](https://github.com/cstotzer/obsidian-kinetic-plugin/issues), not in the original one.

## License

[MIT](LICENSE). Copyright (c) 2026 go2engle (the original plugin) and Copyright (c) 2026 Christoph Stotzer (changes in this fork).
