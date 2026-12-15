# 0014. Settings tab: one section per capability in a fixed order, and one button-style rule

- Status: Accepted; the call-to-action rule is amended, see "Amendment (main action)" below
- Date: 2026-11-29
- Capabilities: plugin-settings; every capability with settings in the tab (runtime-connection, chat-session, editor-actions, diagnostics-logging and later ones)

## Context

FR-15 asks for a settings tab with one section per capability, hidden when the capability doesn't apply. The product spec gives `plugin-settings` the tab structure, and each capability its own section. ADR 0012 already makes each capability declare its stored settings as a data section and list it in `main.ts`. The tab needs the same kind of rule for its sections. Every later capability with settings will add one, starting with `diagnostics-logging`, and they must not each decide where they go.

The inherited tab also mixes button styles with no rule: Reconnect and "+ Add action" are call-to-action (purple), Delete is red text from a plugin class, and everything else is default. Each new section would add to that.

## Decision

- **A tab section per capability.**
  - A capability defines its tab section in two parts.
    - Core metadata in its `src/core/` module: `TabSectionInfo` with id, heading and order.
    - A renderer in `src/ui/settings/<section>.ts` that implements `SettingsTabSection` (`info`, optional `applies()`, `render(containerEl, context)`).
  - `main.ts` lists the sections, as it lists the data sections.
  - The shell (`src/ui/settings/settings-tab.ts`) sorts them with core's `orderTabSections()`, leaves out those whose `applies()` returns false, and renders each under its heading.
  - A section reaches plugin services only through a `SettingsTabContext` passed in by `main.ts`: the settings store, the model catalog, Retry and Reconnect. Sections never import `main.ts`.
- **A fixed order by number.**
  - Sections are sorted by `order`, ascending, with ties broken by id.
  - The numbers leave gaps for later capabilities: Copilot CLI (runtime-connection) 100, Chat (chat-session) 200, Editor actions (editor-actions) 300, and diagnostics and advanced sections from 900.
  - The connection comes first because the model lists in later sections depend on it. The action list comes last because it is long.
- **One button-style rule.**
  - *Call to action* (`setCta()`): at most one per section, only for the button that applies pending changes. Today that is Reconnect.
  - *Warning*: buttons that delete or discard something (an action's Delete, Restore default actions). This is Obsidian's destructive style, `setDestructive()`. Obsidian 1.13 deprecated `setWarning()`, which there renders as a filled call-to-action button; it is only the fallback for older Obsidian versions (`styleDestructive()` in `src/ui/settings/button-styles.ts`). Such a button asks for confirmation in a dialog first. The dialog's confirm button is destructive and call to action (the dialog's primary action, as Obsidian recommends), and Cancel uses the default style.
  - *Default*: everything else, such as Browse, Retry and Add action.
  - A button that runs an operation shows that it is running ("Loading…", disabled) until it ends, and the setting's description reports the result.

## Alternatives considered

- **One render function per capability, called in a hard-coded order from the tab.** Simple, but there is no single place that says what the order is or how a section hides, so each change edits the tab class.
- **Order by registration order in `main.ts`.** The order would be implicit, and moving a line in `main.ts` would change the UI.
- **Call to action for every "do something" button (Reconnect, Retry, Add action).** This is close to today. With three purple buttons in a view nothing stands out, and "Add action" doesn't apply anything.
- **Notices only for operation results.** A notice disappears after a few seconds and isn't next to the button. The description stays visible where the user clicked.

## Consequences

- A capability adds a tab section with one core metadata entry, one UI module and one line in `main.ts`. `diagnostics-logging` is the next one.
- A section that doesn't apply (for example `semantic-context` without Smart Connections) returns false from `applies()`. Its settings stay stored; only the section is hidden.
- New buttons follow the rule. A second call-to-action button in a section needs a new decision. Every new button that deletes or discards something comes with a confirmation dialog.
- The tab redraws as a whole after structural changes (adding or deleting an action), as today. State that must survive a redraw, such as the last Retry result, lives in the tab shell, not in the DOM.

## Amendment (main action, 2026-12-15)

Accepted by Christoph on 2026-12-15.

The *Call to action* rule of the Decision now reads:

- *Call to action* (`setCta()`): at most one per section, for the section's one main action, whether it applies changes (Reconnect) or creates something (New instructions note, New agent, New skill). When the main action depends on the state, the style moves with it: while Copilot is signed out, Check again has it and Reconnect does not. A section without a main action has no such button; Add action keeps the default style.

This replaces "only for the button that applies pending changes". The *Warning* and *Default* rules stay as they are.
