// The one dialog a Decline shows when the user edited notes the agent changed
// (change-sets, design.md D5): the notes by label, what each choice does, and
// "Keep my edits" (the safe primary), "Overwrite my edits" (destructive) and
// Cancel. Escape or closing the dialog counts as Cancel.

import { Modal, Setting, type App } from 'obsidian';
import { styleDestructive } from '../settings/button-styles';

export type EditsChoice = 'keep' | 'overwrite' | 'cancel';

class DeclineDialog extends Modal {
  private choice: EditsChoice = 'cancel';

  constructor(app: App, private readonly labels: readonly string[], private readonly done: (choice: EditsChoice) => void) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.labels.length === 1 ? 'You edited a note the agent changed' : 'You edited notes the agent changed');
    this.contentEl.createEl('p', { text: 'You changed lines the agent wrote in:' });
    const list = this.contentEl.createEl('ul');
    for (const label of this.labels) list.createEl('li', { text: label });
    this.contentEl.createEl('p', {
      text: "Keep my edits: your lines stay, and a note the agent created that you edited stays. Overwrite my edits: the agent's changes are taken back also where you changed them, and such a note goes to the trash.",
    });
    const pick = (choice: EditsChoice) => () => {
      this.choice = choice;
      this.close();
    };
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((button) => button.setButtonText('Keep my edits').setCta().onClick(pick('keep')))
      .addButton((button) => styleDestructive(button.setButtonText('Overwrite my edits')).onClick(pick('overwrite')));
  }

  onClose(): void {
    this.contentEl.empty();
    this.done(this.choice);
  }
}

export function askAboutEdits(app: App, labels: readonly string[]): Promise<EditsChoice> {
  return new Promise((resolve) => new DeclineDialog(app, labels, resolve).open());
}
