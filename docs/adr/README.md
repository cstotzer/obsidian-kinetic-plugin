# Architecture Decision Records

Decisions that span more than one capability or constrain future changes. Per-change decisions stay in the OpenSpec change's `design.md`; when one of them qualifies, it becomes an ADR here and `design.md` links to it.

- Copy `template.md` to `NNNN-short-title.md` with the next number.
- Status: Proposed → Accepted, later possibly Deprecated or Superseded by NNNN. Never delete or rewrite an accepted ADR; supersede it.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-copilot-via-sdk-and-cli-only.md) | Reach Copilot only through the SDK and the Copilot CLI | Accepted |
| [0003](0003-build-on-go2engle-plugin.md) | Build on go2engle's GitHub Copilot Integration plugin | Accepted |
| [0004](0004-openspec-for-specs-and-changes.md) | Use OpenSpec for specs and changes | Accepted |
| [0005](0005-smart-connections-in-process-adapter.md) | Integrate Smart Connections in-process through one adapter | Superseded by 0048 |
| [0006](0006-use-user-installed-copilot-cli.md) | Use the user-installed Copilot CLI | Accepted |
| [0007](0007-sign-in-via-copilot-cli-login.md) | Sign in through the Copilot CLI's login | Accepted |
| [0008](0008-log-location-rotation-and-cli-level.md) | Log outside the vault, rotate by size, CLI follows the plugin level | Accepted; file name superseded by 0016 |
| [0009](0009-deny-tools-and-own-working-directory.md) | Deny all tool requests until approval exists, and run sessions in a plugin-owned directory | Accepted; deny-by-default superseded by 0021 |
| [0010](0010-use-the-users-copilot-cli-configuration.md) | Use the user's Copilot CLI configuration, no isolation | Accepted |
| [0011](0011-hexagonal-light-architecture.md) | Hexagonal-light architecture: core, ports, adapters, UI | Accepted |
| [0012](0012-settings-sections-and-change-events.md) | Settings are sections owned by capabilities, with typed change events per section | Accepted |
| [0013](0013-settings-versions-and-newer-data.md) | One settings version, forward migrations, and no writes over data the plugin cannot handle | Accepted |
| [0014](0014-settings-tab-sections-and-button-styles.md) | Settings tab: one section per capability in a fixed order, and one button-style rule | Accepted; amended 2026-12-15 (call to action) |
| [0015](0015-one-logger-with-named-sources.md) | One logger with named sources, redaction in core, no direct console use | Accepted |
| [0016](0016-log-file-name-with-vault-path-id.md) | The default log file name carries a short id of the vault's path | Accepted |
| [0017](0017-cli-environment-policy.md) | The Copilot CLI gets the environment a terminal would give it | Accepted |
| [0018](0018-end-only-processes-the-plugin-can-prove-it-started.md) | The plugin ends only processes it can prove it started | Accepted |
| [0019](0019-chat-transcript-as-a-timeline-of-typed-items.md) | The chat transcript is a timeline of typed items, built in core from core turn events | Accepted |
| [0020](0020-the-chat-transcript-is-one-column-on-a-line-of-markers.md) | The chat transcript is one column on a line of markers | Accepted |
| [0021](0021-tool-permission-policy-filter-and-approval-card.md) | Tool requests go through a policy in core, a tool filter per session kind and an approval card | Accepted; superseded in part by 0037 and 0041; amended by 0046 |
| [0022](0022-plugin-tools-and-writes-against-an-approved-plan.md) | Plugin tools are core definitions passed per session, and a write runs only against the plan the user approved | Accepted; superseded in part by 0037 |
| [0023](0023-a-tool-block-ending-is-set-where-it-is-known.md) | A tool block's ending is set where it is known, not inferred from the CLI's error code | Accepted |
| [0024](0024-agents-skills-and-instructions-reach-the-cli-as-data.md) | Agents, skills and instructions reach the CLI as data, never as vault paths | Accepted |
| [0025](0025-conversations-are-stored-outside-the-plugin-data-file.md) | Conversations are stored outside the plugin data file | Accepted |
| [0026](0026-a-conversation-resumes-its-last-copilot-session.md) | A conversation resumes its last Copilot session | Accepted |
| [0027](0027-a-deleted-conversations-sessions-are-deleted-now-or-at-the-next-start.md) | A deleted conversation's Copilot sessions are deleted, now or at the next start | Accepted |
| [0028](0028-editing-a-message-rewinds-the-conversations-copilot-session-in-place.md) | Editing a message rewinds the conversation's Copilot session in place | Accepted |
| [0029](0029-chat-context-is-a-list-of-items-with-one-delivery-rule.md) | Chat context is a list of items with one delivery rule | Accepted; amended by 0034 |
| [0030](0030-the-chat-input-is-a-codemirror-editor-on-obsidians-instances.md) | The chat input is a CodeMirror 6 editor on Obsidian's instances | Accepted |
| [0031](0031-note-tools-take-a-path-or-a-note-link.md) | Note tools take a vault path or a note link, and name notes by both | Accepted; amended by 0033, 0034, 0035 and 0037 |
| [0032](0032-a-note-has-one-canonical-link-and-is-shown-by-its-shortest-unique-label.md) | A note has one canonical link and is shown by its shortest unique label | Accepted |
| [0033](0033-replies-show-vault-paths-as-note-links.md) | Replies show vault paths as note links | Accepted; amended by 0035 |
| [0034](0034-the-agent-sees-notes-only-as-full-folder-links.md) | The agent sees notes only as full-folder links | Accepted; amended by 0035 and 0036 |
| [0035](0035-the-create-tool-takes-a-note-link-and-places-it-as-obsidian-does.md) | The create tool takes a note link and places it as Obsidian does | Accepted; amended by 0037 |
| [0036](0036-agent-note-writes-are-reviewed-per-note-after-they-are-written.md) | Agent note writes are reviewed per note, after they are written | Accepted; amended by 0049 |
| [0037](0037-agent-note-writes-apply-without-a-card-while-note-changes-are-on.md) | Agent note writes apply without a card while note changes are on | Accepted; amended by 0045 |
| [0038](0038-the-chat-input-holds-only-its-text.md) | The chat input holds only its text | Accepted |
| [0039](0039-the-plugin-owns-the-slash-menu-and-sources-register-commands.md) | The plugin owns the `/` menu; sources register commands | Accepted |
| [0040](0040-the-plugins-css-names-start-with-kinetic.md) | The plugin's CSS names start with `kinetic-` | Accepted |
| [0041](0041-chat-denies-tools-the-plugin-does-not-know.md) | Chat denies tools the plugin does not know | Accepted; amended by 0046 |
| [0042](0042-the-kinetic-folder-holds-agent-config-and-is-hidden-from-the-vault-tools.md) | The Kinetic folder holds agent config and is hidden from the vault tools | Accepted |
| [0043](0043-agent-notes-format-validity-and-tool-names.md) | Agent notes: format, validity and tool names | Accepted; amended by 0044, 0046 and 0047 |
| [0044](0044-a-conversation-has-one-selected-agent-switching-restarts-its-session.md) | A conversation has one selected agent; switching restarts its session | Accepted |
| [0045](0045-writes-have-their-own-folder-scope-inside-the-read-scope.md) | Writes have their own folder scope inside the read scope | Accepted; amended by 0046 |
| [0046](0046-a-selected-agents-folders-and-tools-narrow-the-sessions-scope.md) | A selected agent's folders and tools narrow the session's scope | Accepted; amended by 0047 |
| [0047](0047-skill-notes-reach-sessions-through-the-provider-filtered-by-the-selected-agent.md) | Skill notes reach sessions through the provider, filtered by the selected agent | Accepted |
| [0048](0048-semantic-context-comes-from-latent-through-one-adapter.md) | Semantic context comes from Latent through one adapter | Accepted |
| [0049](0049-a-replys-note-changes-are-accepted-and-declined-as-one-change-set.md) | A reply's note changes are accepted and declined as one change set | Accepted |
| [0050](0050-agent-moves-go-through-obsidians-rename-and-are-reviewed-like-writes.md) | Agent moves go through Obsidian's rename and are reviewed like writes | Accepted |
| [0051](0051-text-in-the-chat-is-untrusted-when-it-is-rendered.md) | Text in the chat is untrusted when it is rendered | Accepted |
| [0052](0052-agent-writes-add-nothing-remote-to-a-note.md) | Agent writes add nothing remote to a note | Proposed |
