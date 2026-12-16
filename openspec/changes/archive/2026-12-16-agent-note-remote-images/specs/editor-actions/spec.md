# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
