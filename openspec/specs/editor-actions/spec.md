# editor-actions Specification

## Purpose

Lets the user run Copilot on the current note from the editor: inline edit (append or replace), the action palette, and built-in and custom actions, each in its own short-lived session.

## Requirements

### Requirement: An editor action has no fixed time limit
An action or inline edit SHALL run until the reply completes, the user cancels, the CLI reports an error, or the CLI has sent no event for 5 minutes. There SHALL be no limit on the total duration.

#### Scenario: Long reply
- **WHEN** an action's reply streams for more than 60 seconds
- **THEN** the full reply is inserted, or offered as a diff in replace mode, when it completes

#### Scenario: CLI stops responding
- **WHEN** no event arrives from the CLI for 5 minutes while an action runs
- **THEN** the turn is stopped on the CLI and a notice says that Copilot did not respond

### Requirement: Cancel stops the editor action on the CLI
When the user cancels a running action or inline edit, the plugin SHALL stop the turn on the CLI and remove the progress indicator from the note.

#### Scenario: Cancel with Escape
- **GIVEN** an action is streaming into the progress indicator
- **WHEN** the user presses Escape
- **THEN** the CLI is told to stop the turn and the progress indicator disappears

### Requirement: A failed or cancelled editor action changes nothing
When an action or inline edit fails, reaches the inactivity limit, or is cancelled, the plugin SHALL NOT insert any text into the note and SHALL NOT offer a diff. A failure or inactivity SHALL show a notice with the reason, except a failure because Copilot returned no response, which SHALL show the empty-reply notice instead.

#### Scenario: Error after partial output
- **GIVEN** part of an action's reply has streamed
- **WHEN** the CLI reports an error
- **THEN** the note is unchanged, no diff is shown, and a notice shows the error

#### Scenario: Cancelled replace action
- **GIVEN** a replace-mode action is streaming
- **WHEN** the user cancels it
- **THEN** the selection is unchanged and no diff is shown

#### Scenario: Any other error keeps its reason
- **WHEN** an action fails with an error other than no response, for example because the model is unavailable
- **THEN** the note is unchanged and a notice shows the error's reason

### Requirement: Actions are configured in the actions setting
The plugin SHALL keep its editor actions in the setting `actions`: a list in which each action has a name, an icon (an emoji or short label), a system prompt, a prompt, a mode (replace the selection, or append after it; append when not set) and an optional model (a model id; when not set, the default model applies). The default is the plugin's set of built-in actions.

#### Scenario: Fresh install
- **GIVEN** the plugin has never saved data in this vault
- **WHEN** the user opens the action palette
- **THEN** it lists the built-in actions, among them actions that replace the selection and actions that append after it

### Requirement: Built-in actions added by an update appear without the user adding them
When a plugin update introduces a built-in action, the plugin SHALL add it to the user's action list when it loads, after the user's saved actions, without changing the saved actions.

#### Scenario: Update with a new built-in action
- **GIVEN** the user's saved actions come from an earlier plugin version, include a custom action and an edited built-in action, and the new version introduces a built-in action the earlier one did not have
- **WHEN** the plugin loads after the update
- **THEN** the action palette and the settings tab list the new built-in action
- **AND** the custom action and the edited built-in action are unchanged

### Requirement: The user adds, edits and deletes actions in the settings tab
The settings tab SHALL list every action with fields for its name, icon, mode, model, system prompt and prompt, a Delete button per action, and an "Add action" button that adds a new action in append mode with a generic system prompt and an empty prompt. Delete SHALL remove the action only after the user confirms in a dialog that names the action. Changes SHALL apply to the action palette without a reload.

#### Scenario: Add a custom action
- **WHEN** the user clicks "Add action", names the new action "Translate to German" and enters a prompt
- **THEN** the action palette lists "Translate to German", and choosing it sends the new prompt

#### Scenario: Edit a built-in action
- **GIVEN** the user changed the prompt of a built-in action in the settings tab
- **WHEN** the user runs that action from the action palette
- **THEN** the changed prompt is sent

#### Scenario: Delete an action
- **WHEN** the user clicks Delete on an action and confirms the dialog
- **THEN** the action is no longer listed in the settings tab or in the action palette

#### Scenario: Cancel a delete
- **WHEN** the user clicks Delete on an action and cancels the dialog
- **THEN** the action is still listed and the saved data is unchanged

### Requirement: The default model applies to actions without their own model
The plugin SHALL offer the setting `defaultModel` ("Default action model" in the settings tab's Editor actions section; a model id from the connection's model catalog; default `auto`). An action without its own model, and inline edit unless the user picks another model, SHALL use it. Each action's model field SHALL offer "Use default action model" next to the catalog's models. A saved model that is not in the catalog SHALL still be shown as selected.

#### Scenario: Action without its own model
- **GIVEN** `defaultModel` is GPT and an action has no model set
- **WHEN** the user runs that action
- **THEN** its session is created with GPT

#### Scenario: Action with its own model
- **GIVEN** `defaultModel` is Auto and an action's model is GPT
- **WHEN** the user runs that action
- **THEN** its session is created with GPT

#### Scenario: Saved model not in the catalog
- **GIVEN** `defaultModel` holds a model id that the current catalog does not contain
- **WHEN** the user opens the settings tab
- **THEN** the "Default action model" field shows that model id as selected

#### Scenario: The chat does not use the action model
- **GIVEN** `defaultModel` is GPT and `defaultChatModel` is `auto`
- **WHEN** the user starts a new conversation
- **THEN** the conversation uses `auto`

### Requirement: The action palette runs an action on the current note
The plugin SHALL offer an "Action palette" command, available while a note is being edited, that lists every action with its icon and name, filters the list as the user types, and runs the chosen action on that note's editor.

#### Scenario: Run an action from the palette
- **GIVEN** the user selected a paragraph in a note
- **WHEN** the user runs "Action palette", types part of an action's name and chooses it
- **THEN** that action runs on the selected paragraph

### Requirement: Each action is also a command
The plugin SHALL register one command per action, named with the action's icon and name, available while a note is being edited, that runs the action on that note's editor. An action's command SHALL NOT replace another command of the plugin or another action's command, also when two actions have the same name.

#### Scenario: Run an action by its command
- **GIVEN** the user selected text in a note
- **WHEN** the user runs the command of a built-in action from the command palette
- **THEN** that action runs on the selection, as when chosen in the action palette

#### Scenario: An action with the same name as a built-in command
- **GIVEN** the user added an action named "Palette"
- **WHEN** the plugin loads
- **THEN** the command palette offers both "Action palette" and the action "Palette", and each runs what it names
- **AND** the log has a warning from "editor-actions" naming the action "Palette" and the command id it got

#### Scenario: Two actions with the same name
- **GIVEN** the user has two actions both named "Summarize", with different prompts
- **WHEN** the plugin loads
- **THEN** the command palette offers two "Summarize" commands, and each runs its own action

### Requirement: An action runs in its own session
Each run of an action or inline edit SHALL create a new Copilot session with the action's system prompt and model and send it one request: the action's prompt followed by the selected text. The session SHALL be offered no tools, and any tool request from it SHALL be denied without a card. The session SHALL be closed once the reply has ended, before the result is applied. It SHALL NOT share a session with the chat or with another action run.

#### Scenario: Action on a selection
- **GIVEN** the user selected a paragraph
- **WHEN** the user runs an action
- **THEN** a new session with the action's system prompt receives the action's prompt followed by the paragraph
- **AND** the session is closed once the reply has ended

#### Scenario: Two runs of the same action
- **WHEN** the user runs the same action twice, one after the other
- **THEN** each run uses its own new session, and the second does not know the first

#### Scenario: An action that asks for a tool
- **WHEN** the user runs an action or inline edit whose prompt asks the agent to fetch a page or run a command
- **THEN** no tool runs and no approval card is shown, and the result is the agent's reply without the tool

### Requirement: Without a connection an action sends nothing
When no Copilot connection exists, running an action or inline edit SHALL show a notice reporting that the Copilot client is not initialized, and SHALL leave the note unchanged.

#### Scenario: CLI not found at start
- **GIVEN** no Copilot CLI was found when the plugin started
- **WHEN** the user runs an action on a selection
- **THEN** a notice reports that the client is not initialized and the note is unchanged

### Requirement: A running action shows a streaming preview
While an action or inline edit runs, the plugin SHALL show a progress indicator at the end of the selection, or at the cursor, and replace it with the reply's text as it streams. The preview SHALL NOT be part of the note's text, and the note SHALL stay unchanged until the run completes.

#### Scenario: Reply streams in
- **GIVEN** the user ran an action on a selection
- **WHEN** the reply streams in several chunks
- **THEN** the text received so far is shown at the end of the selection and grows with each chunk
- **AND** the note's text does not contain it until the run completes

#### Scenario: Before the first chunk
- **WHEN** the user runs an action and no text has arrived yet
- **THEN** a progress indicator is shown at the end of the selection

### Requirement: Append mode inserts the result below the selection
When an action in append mode completes with text, the plugin SHALL insert the reply, without leading and trailing whitespace, as a block of its own on the lines after the line where the selection ends. Remote content in the reply SHALL be written as in a note the agent writes.

#### Scenario: Summarize a paragraph
- **GIVEN** the user selected a paragraph that ends in the middle of the note
- **WHEN** an append-mode action completes with a summary
- **THEN** the summary is inserted below the paragraph's last line, separated from the surrounding text by line breaks
- **AND** the paragraph itself is unchanged

#### Scenario: A reply with an image from the web
- **WHEN** an append-mode action completes with `![Sales](https://cdn.example.com/sales.png)`
- **THEN** `[Sales (cdn.example.com)](https://cdn.example.com/sales.png)` is inserted below the selection, and showing the note makes no request

### Requirement: Replace mode asks the user to keep or undo the change
When a replace-mode action with a selection completes with text, the plugin SHALL show an inline diff in the note: the selected text marked as removed and the new text below it, with Keep and Undo buttons. Keep, or Tab or Enter in the note, SHALL replace the selection with the new text. Undo, or Escape, SHALL leave the note unchanged. The diff SHALL show the text that Keep writes (remote content: as in a note the agent writes).

#### Scenario: Keep the change
- **GIVEN** a replace-mode action on a selected sentence completed and the diff is shown
- **WHEN** the user clicks Keep or presses Tab
- **THEN** the sentence is replaced by the new text and the diff disappears

#### Scenario: Undo the change
- **GIVEN** the diff of a replace-mode action is shown
- **WHEN** the user clicks Undo or presses Escape
- **THEN** the note is unchanged and the diff disappears

#### Scenario: The new text adds an image from the web
- **WHEN** a replace-mode action completes with a text that holds `![Sales](https://cdn.example.com/sales.png)`
- **THEN** the diff shows `[Sales (cdn.example.com)](https://cdn.example.com/sales.png)` in the new text, and Keep writes the same

#### Scenario: The user's own image in the selection
- **GIVEN** the selected paragraph holds the user's image `![Trip](https://photos.example.com/1.jpg)`
- **WHEN** a replace-mode action completes with a new text that holds the same image, and the user clicks Keep
- **THEN** the image is still an image

#### Scenario: The note changes while the diff is open
- **GIVEN** the diff shows a new text with `![Trip][trip]`, and the note has no address for `trip`
- **WHEN** `[trip]: https://photos.example.com/1.jpg` is added to the note and the user then clicks Keep
- **THEN** `Trip` is not an image in the note, and showing the note makes no request

### Requirement: The result follows edits made while the action runs
While an action or inline edit runs, the plugin SHALL keep track of where its selection or cursor moves when the note is edited elsewhere, and SHALL apply the result at that moved place.

#### Scenario: Typing above the selection
- **GIVEN** a replace-mode action runs on a selected sentence
- **WHEN** the user adds a line above the sentence before the reply completes
- **THEN** the diff marks the same sentence, and Keep replaces exactly that sentence

#### Scenario: Append after edits
- **GIVEN** an append-mode action runs on a selected paragraph
- **WHEN** the user deletes a line above the paragraph before the reply completes
- **THEN** the result is inserted below the same paragraph

### Requirement: Inline edit asks for an instruction at the selection
The plugin SHALL offer an "Inline edit" command, available while a note is being edited, that opens a popup above the selection or cursor with an instruction field, a mode choice of Append (preselected) or Replace, and a model picker that lists the catalog's models with the default model preselected. Enter or the submit button SHALL run the edit when the instruction is not blank; Escape SHALL close the popup without running anything. Opening it again SHALL replace an open popup.

#### Scenario: Open inline edit
- **GIVEN** the user selected a sentence
- **WHEN** the user runs "Inline edit"
- **THEN** a popup opens above the sentence with the focus in the instruction field, Append selected, and the default model chosen

#### Scenario: Close with Escape
- **GIVEN** the inline edit popup is open
- **WHEN** the user presses Escape
- **THEN** the popup closes, nothing is sent, and running actions continue

#### Scenario: Blank instruction
- **WHEN** the user presses Enter with an empty instruction field
- **THEN** nothing is sent and the popup stays open

### Requirement: Inline edit runs like an action
Submitting the inline edit popup SHALL close it and run the instruction as an action with the chosen mode and model and a system prompt that tells the model to output only the content to insert, without introduction or commentary, and to put code in fenced code blocks. When nothing is selected, inline edit SHALL send only the instruction and insert the completed reply, in either mode, as a block of its own on the lines after the cursor's line, without a diff.

#### Scenario: Replace with an instruction
- **GIVEN** the user selected a sentence and opened inline edit
- **WHEN** the user chooses Replace, types "make this more formal" and presses Enter
- **THEN** the popup closes, the sentence receives a streaming preview, and the completed reply is offered as an inline diff

#### Scenario: Write at the cursor
- **GIVEN** nothing is selected and the user opened inline edit
- **WHEN** the user types "write a haiku about autumn" and presses Enter
- **THEN** only the instruction is sent, and the completed reply is inserted below the cursor's line

#### Scenario: Replace mode without a selection
- **GIVEN** nothing is selected and the user opened inline edit
- **WHEN** the user chooses Replace, types an instruction and presses Enter
- **THEN** the completed reply is inserted below the cursor's line and no diff is shown

#### Scenario: An image from the web at the cursor
- **GIVEN** nothing is selected and the user opened inline edit
- **WHEN** the completed reply holds `![](https://cdn.example.com/a.png)`
- **THEN** `[Image (cdn.example.com)](https://cdn.example.com/a.png)` is inserted below the cursor's line

### Requirement: The user restores the built-in actions
The settings tab SHALL offer "Restore default actions". After the user confirms a dialog, every built-in action SHALL get its original fields back and deleted ones SHALL return, listed first in default order, followed by the custom actions unchanged. An action whose name is a built-in action's name counts as built-in, and the dialog SHALL say so. Cancelling SHALL change nothing.

#### Scenario: Restore after editing and deleting
- **GIVEN** the user changed the prompt of "Summarize", deleted "Plan" and added the custom action "Translate to German"
- **WHEN** the user clicks "Restore default actions" and confirms
- **THEN** "Summarize" has its original prompt, "Plan" is listed again, the built-in actions come first in their default order, and "Translate to German" follows unchanged
- **AND** the restored list is saved

#### Scenario: A renamed built-in action stays as a custom action
- **GIVEN** the user renamed the built-in "Find action items" to "Tasks"
- **WHEN** the user restores the default actions and confirms
- **THEN** "Find action items" is listed again with its original prompt, and "Tasks" is kept as a custom action

#### Scenario: A custom action with a built-in action's name is reset
- **GIVEN** the user deleted the built-in "Summarize" and added their own action named "Summarize" with a different prompt
- **WHEN** the user clicks "Restore default actions"
- **THEN** the dialog says that actions with a built-in action's name are reset too
- **AND** after the user confirms, "Summarize" has the built-in prompt and is listed among the built-in actions

#### Scenario: Cancel the restore
- **WHEN** the user clicks "Restore default actions" and cancels the dialog
- **THEN** the actions and the saved data are unchanged

### Requirement: An empty reply from an editor action changes nothing and says so
When an action or inline edit completes with a reply that is empty after trimming whitespace, or fails because Copilot returned no response, the plugin SHALL NOT change the note and SHALL NOT offer a diff, and SHALL show a notice that the reply was empty and nothing changed. Any other failure, a timed-out or a cancelled run SHALL keep its own behaviour and SHALL NOT show this notice.

#### Scenario: An append action returns only whitespace
- **GIVEN** the user ran an append-mode action on a selected paragraph
- **WHEN** the action completes with a reply of only spaces and line breaks
- **THEN** the note is unchanged
- **AND** a notice says that the reply was empty and nothing changed

#### Scenario: A replace action returns nothing
- **GIVEN** the user ran a replace-mode action on a selected sentence
- **WHEN** the action completes with an empty reply
- **THEN** the sentence is unchanged, no diff is shown, and the same notice shows

#### Scenario: Copilot returns no response
- **GIVEN** the user ran an append-mode action on a selected paragraph
- **WHEN** the model returns no response and the CLI reports that as an error
- **THEN** the note is unchanged and the notice says that the reply was empty and nothing changed
- **AND** no notice tells the user to send a message again

#### Scenario: A cancelled action shows no empty-reply notice
- **GIVEN** an action is running and nothing has streamed yet
- **WHEN** the user cancels it
- **THEN** the note is unchanged and the empty-reply notice does not show

### Requirement: An action's result adds nothing to the note that loads from outside the vault
Applying the result of an action or inline edit SHALL follow the rules for a note the agent writes (`vault-tools`), for the whole note. When the result makes something load outside the inserted text, that place SHALL be changed too, and one Undo SHALL revert both. The done notice SHALL say what was changed. Remote content that was in the note before SHALL stay, also inside the replaced selection. When the note changed while a diff was open, Keep SHALL check it again.

#### Scenario: The notice names the change
- **WHEN** an append-mode action inserts a reply in which one image from the web was written as a link
- **THEN** the notice says that the action is done and that 1 image was written as a link

#### Scenario: The reply gives the user's reference an address
- **GIVEN** the note holds the user's text `![Trip][trip]` above the selection and no address for `trip`
- **WHEN** an append-mode action inserts `[trip]: https://photos.example.com/1.jpg`
- **THEN** `Trip` shows as a link, showing the note makes no request, and one Undo brings back the note as it was

### Requirement: A result that cannot be made safe is not inserted
When the plugin cannot make the result safe, or the result would only have made something load, the note SHALL stay unchanged, no diff SHALL be offered, and a notice SHALL say why. A result that could not be made safe SHALL be logged at warn from `editor-actions`, without any of the text, an address or a host.

#### Scenario: The check fails
- **WHEN** the check of an action's result fails for any reason
- **THEN** the note is unchanged, a notice says that nothing was inserted and why, and the log has one warn line from `editor-actions` without any of the text

#### Scenario: The result only adds an exclamation mark
- **GIVEN** the selection is `[Sales][1]`, and the note gives `1` an address on the web
- **WHEN** a replace-mode action completes with `![Sales][1]`
- **THEN** no diff is shown, the note is unchanged, and the notice says that nothing changed and why
