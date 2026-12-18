// Settings tab section of plugin-settings for the Kinetic folder (instruction-notes,
// design.md Q2 and Q6; ADR 0014): the folder setting with its invalid line, the
// instruction notes a new session would get with their size and status, the budget
// line, the line for a missing folder, and the one call-to-action button "New
// instructions note". The notes come from the same preview read as the chat's row.
// Every line sits in a setting's description, so inside its card (VERIFY-3, 6.7), and
// text between backticks shows as inline code.

import { Setting } from 'obsidian';
import { INSTRUCTIONS_BUDGET, formatCount, type InstructionStatus } from '../../core/chat-session/instruction-notes';
import type { OverviewNote, OverviewSet } from '../../core/chat-session/instruction-overview';
import { instructionsFolderOf, type EffectiveKineticFolder } from '../../core/kinetic-folder/folder';
import { KINETIC_FOLDER_DEFAULT, kineticFolderTabSection } from '../../core/kinetic-folder/settings';
import type { SettingsTabSection } from './context';
import { appendInlineCode } from './inline-code';

export const KINETIC_FOLDER_DESCRIPTION =
  'The folder that holds your agent configuration: instruction notes in its `instructions` folder. '
  + 'The vault tools cannot see it unless "Allowed folders" names it or a folder inside it.';

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Outside the vault: `Kinetic` applies.", or null when the typed value is usable. */
export function invalidKineticFolderText(effective: EffectiveKineticFolder): string | null {
  if (!effective.invalid) return null;
  return `${capitalized(effective.invalid.reason)}: \`${KINETIC_FOLDER_DEFAULT}\` applies.`;
}

export const missingFolderText = (folder: string): string => `\`${instructionsFolderOf(folder)}/\` does not exist yet.`;
export const budgetLineText = (used: number): string => `${formatCount(used)} of ${formatCount(INSTRUCTIONS_BUDGET)} characters used`;

const STATUS_TEXT: Record<InstructionStatus, string> = {
  used: 'used',
  'left-out': 'left out (over budget)',
  unreadable: 'unreadable',
  empty: 'empty',
};

/** "1,200 characters, used", "empty", "unreadable". */
export function noteStatusText(note: { size: number; status: InstructionStatus | null }): string {
  if (note.status === null) return '';
  const size = note.status === 'used' || note.status === 'left-out' ? `${formatCount(note.size)} characters, ` : '';
  return `${size}${STATUS_TEXT[note.status]}`;
}

/** "Chat, Researcher: 9,800 of 24,000 characters used", with the left-out notes named. */
export function setLineText(set: OverviewSet, nameOfNote: (path: string) => string, single = false): string {
  const left = set.leftOut.length > 0 ? `; left out: ${set.leftOut.map((note) => nameOfNote(note.path)).join(', ')}` : '';
  return `${single ? '' : `${set.labels.join(', ')}: `}${budgetLineText(set.used)}${left}`;
}

export const DELEGATION_TEXT =
  'An agent started by delegation gets only the notes that name it, not `AGENTS` or the notes for all agents. A note shared by several agents lists each of them.';

const nameOf = (path: string): string => path.split('/').pop()?.replace(/\.md$/i, '') ?? path;

/** "all agents" or the agents, after the status when there is one. */
const noteLine = (note: OverviewNote): string => (note.status === null ? note.agents : `${noteStatusText(note)}, ${note.agents}`);

export const kineticFolderSettingsSection: SettingsTabSection = {
  info: kineticFolderTabSection,
  render(containerEl, context, tab) {
    const settings = context.store.get('kineticFolder');
    const kinetic = context.kineticFolder;

    let typed = settings.kineticFolder;
    const folderSetting = new Setting(containerEl)
      .setName('Kinetic folder')
      .addText((text) => {
        text.setPlaceholder(KINETIC_FOLDER_DEFAULT).setValue(typed).onChange((value) => {
          typed = value;
          showInvalid();
        });
        // Saved when the field loses focus, so a half-typed path is not stored; the notes are then read again.
        text.inputEl.addEventListener('blur', () => {
          if (typed === settings.kineticFolder) return;
          settings.kineticFolder = typed;
          void context.store.save('kineticFolder').then(() => tab.redraw()).catch((error: unknown) => context.log.error('Saving "Kinetic folder" failed', error));
        });
      });

    appendInlineCode(folderSetting.descEl, KINETIC_FOLDER_DESCRIPTION);
    const invalidEl = folderSetting.descEl.createDiv({ cls: 'kinetic-kinetic-folder-invalid' });
    const showInvalid = () => {
      invalidEl.empty();
      const line = invalidKineticFolderText(kinetic.check(typed));
      if (line) appendInlineCode(invalidEl.createDiv({ cls: 'mod-warning' }), line);
    };
    showInvalid();

    // The notes a new session would get: read once per render, drawn when the read returns.
    const notesEl = new Setting(containerEl).setName('Instruction notes').descEl.createDiv({ cls: 'kinetic-instruction-notes' });
    void kinetic.previewOverview().then((result) => {
      notesEl.empty();
      for (const note of result.notes) {
        const item = notesEl.createDiv({ cls: 'kinetic-instruction-note-item' });
        const link = item.createEl('a', { cls: 'internal-link', text: nameOf(note.path), attr: { href: note.path } });
        link.addEventListener('click', (event) => {
          event.preventDefault();
          kinetic.openNote(note.path);
        });
        item.createSpan({ text: ` ${noteLine(note)}` });
        for (const warning of note.warnings) appendInlineCode(notesEl.createDiv({ cls: 'kinetic-instruction-note-warning mod-warning' }), warning);
      }
      for (const set of result.sets) notesEl.createDiv({ cls: 'kinetic-instruction-budget', text: setLineText(set, nameOf, result.sets.length === 1 && set.labels.length === 1) });
      if (result.notes.length > 0) appendInlineCode(notesEl.createDiv({ cls: 'kinetic-instruction-delegation' }), DELEGATION_TEXT);
      if (!kinetic.instructionsFolderExists()) appendInlineCode(notesEl.createDiv(), missingFolderText(kinetic.check(settings.kineticFolder).folder));
    }).catch((error: unknown) => context.log.error('The instruction notes could not be listed', error));

    new Setting(containerEl)
      .setName('New instructions note')
      .setDesc('Creates a note in the instructions folder and opens it.')
      .addButton((button) =>
        button.setButtonText('New instructions note').setCta().onClick(() => {
          void kinetic.newInstructionsNote().then(() => tab.redraw()).catch((error: unknown) => context.log.error('A new instructions note could not be created', error));
        }),
      );
  },
};
