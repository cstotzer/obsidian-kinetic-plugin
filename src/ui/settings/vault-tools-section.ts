// Settings tab section of vault-tools (design.md of vault-read-tools,
// Decision 7, and of vault-write-toggle, Decision 2): "Agents can change notes"
// and "Allowed folders". The ignored
// entries and, when every entry is ignored, a warning show under the field
// and update while the user types; the list saves when the field loses focus.
// They sit in the field's description, so inside its card (instruction-notes 6.7).

import { Setting } from 'obsidian';
import { folderEntries, vaultToolsTabSection } from '../../core/vault-tools/settings';
import type { EffectiveFolders } from '../../core/vault-tools/scope';
import type { SettingsTabSection } from './context';
import { appendInlineCode } from './inline-code';

export const VAULT_WRITE_TOGGLE_DESCRIPTION =
  'Agents in the chat always read, list and search your notes, only within "Allowed folders". '
  + 'Turn this on to let them also create and edit notes: changes apply at once, without asking. '
  + 'Review them under "Changed notes" above the chat input, where you can decline them. '
  + 'New conversations get the write tools; in open conversations, changes are refused while this is off.';
export const ALLOWED_FOLDERS_DESCRIPTION =
  'One folder per line. Empty: the whole vault apart from the Kinetic folder. The config folder and .trash are never available. '
  + 'A folder inside the Kinetic folder opens that part, in addition to the rest.';
export const NO_FOLDER_WARNING =
  'No folder is available to vault tools: every entry is ignored. Agents can\'t read any note until you fix or clear this list.';

/** "Ignored: ../outside (outside the vault), .obsidian (config folder)", or null when nothing is ignored. */
export function ignoredText(folders: EffectiveFolders): string | null {
  if (folders.ignored.length === 0) return null;
  return `Ignored: ${folders.ignored.map(({ entry, reason }) => `${entry} (${reason})`).join(', ')}`;
}

/** "Opens part of the Kinetic folder: `Kinetic/instructions`. The rest of the vault is unchanged.", or null without such an entry. */
export function kineticEntriesText(folders: EffectiveFolders): string | null {
  if (folders.kinetic.length === 0) return null;
  return `Opens part of the Kinetic folder: ${folders.kinetic.map((f) => `\`${f}\``).join(', ')}. The rest of the vault is unchanged.`;
}

const linesOf = (text: string) => folderEntries(text.split(/\r?\n/));

export const vaultToolsSettingsSection: SettingsTabSection = {
  info: vaultToolsTabSection,
  render(containerEl, context) {
    const vaultTools = context.store.get('vaultTools');

    new Setting(containerEl)
      .setName('Agents can change notes')
      .setDesc(VAULT_WRITE_TOGGLE_DESCRIPTION)
      .addToggle((toggle) => {
        toggle.setValue(vaultTools.vaultWriteToolsEnabled).onChange(async (value) => {
          vaultTools.vaultWriteToolsEnabled = value;
          await context.store.save('vaultTools');
        });
      });

    let typed = vaultTools.vaultToolsFolders.join('\n');
    const foldersSetting = new Setting(containerEl)
      .setName('Allowed folders')
      .setDesc(ALLOWED_FOLDERS_DESCRIPTION)
      .addTextArea((area) => {
        area.setPlaceholder('Projects\nJournal/2026').setValue(typed).onChange((value) => {
          typed = value;
          showNotes();
        });
        area.inputEl.rows = 3;
        // Saved when the field loses focus, so a half-typed path is not stored.
        area.inputEl.addEventListener('blur', () => {
          const entries = linesOf(typed);
          if (JSON.stringify(entries) === JSON.stringify(vaultTools.vaultToolsFolders)) return;
          vaultTools.vaultToolsFolders = entries;
          void context.store.save('vaultTools').catch((error: unknown) => context.log.error('Saving "Allowed folders" failed', error));
        });
      });

    // Under the field: the ignored entries, and the warning when nothing is left.
    const notes = foldersSetting.descEl.createDiv({ cls: 'kinetic-vault-tools-folder-notes' });
    const showNotes = () => {
      notes.empty();
      const folders = context.checkFolders(linesOf(typed));
      const ignored = ignoredText(folders);
      if (ignored) notes.createDiv({ text: ignored });
      const opens = kineticEntriesText(folders);
      if (opens) appendInlineCode(notes.createDiv(), opens);
      if (folders.hadEntries && folders.folders.length === 0 && folders.kinetic.length === 0) notes.createDiv({ cls: 'mod-warning', text: NO_FOLDER_WARNING });
    };
    showNotes();
  },
};
