// Settings tab section of vault-tools (design.md of vault-read-tools,
// Decision 7, and of vault-write-toggle, Decision 2): the read-only "Semantic
// search" status (semantic-tools, D7), "Agents can change notes"
// and "Allowed folders", and "Writable folders" (writable-folders, ADR 0045). The ignored
// entries and, when every entry is ignored, a warning show under each field
// and update while the user types in either; a list saves when its field loses focus.
// They sit in the field's description, so inside its card (instruction-notes 6.7).

import { Setting } from 'obsidian';
import type { SemanticStatus } from '../../core/ports/semantic-index';
import { folderEntries, vaultToolsTabSection } from '../../core/vault-tools/settings';
import type { EffectiveFolders, WritableFolders } from '../../core/vault-tools/scope';
import type { SettingsTabSection } from './context';
import { appendInlineCode } from './inline-code';

export const VAULT_WRITE_TOGGLE_DESCRIPTION =
  'Agents in the chat always read, list and search your notes, only within "Allowed folders". '
  + 'Turn this on to let them also create, edit, append to and move notes: changes apply at once, without asking. '
  + 'Review them under "Changed notes" above the chat input, where you can decline them. '
  + 'New conversations get the write tools; in open conversations, changes are refused while this is off.';
export const ALLOWED_FOLDERS_DESCRIPTION =
  'One folder per line. Empty: the whole vault apart from the Kinetic folder. The config folder and .trash are never available. '
  + 'A folder inside the Kinetic folder opens that part, in addition to the rest.';
export const WRITABLE_FOLDERS_DESCRIPTION =
  'One folder per line, inside "Allowed folders". Agents create, edit, append to and move notes only there; they still read every allowed folder. '
  + 'Empty: the same as "Allowed folders". Applies only while "Agents can change notes" is on.';
export const NO_WRITABLE_WARNING =
  'No folder is writable: every entry is ignored. Agents can\'t create or change any note until you fix or clear this list.';
export const NO_FOLDER_WARNING =
  'No folder is available to vault tools: every entry is ignored. Agents can\'t read any note until you fix or clear this list.';

/** "Ignored: ../outside (outside the vault), .obsidian (config folder)", or null when nothing is ignored. */
export function ignoredText(folders: Pick<EffectiveFolders | WritableFolders, 'ignored'>): string | null {
  if (folders.ignored.length === 0) return null;
  return `Ignored: ${folders.ignored.map(({ entry, reason }) => `${entry} (${reason})`).join(', ')}`;
}

/** "Opens part of the Kinetic folder: `Kinetic/instructions`. The rest of the vault is unchanged.", or null without such an entry. */
export function kineticEntriesText(folders: EffectiveFolders): string | null {
  if (folders.kinetic.length === 0) return null;
  return `Opens part of the Kinetic folder: ${folders.kinetic.map((f) => `\`${f}\``).join(', ')}. The rest of the vault is unchanged.`;
}

/** What the "Semantic search" line says for Latent's status (semantic-tools, design.md D7). */
export function semanticStatusText(status: SemanticStatus, locale?: string): string {
  const byText = 'Agents search your notes by text.';
  if (!status.available) {
    return status.reason === 'failed' ? `Latent could not be reached. ${byText}` : `Latent is not installed or not enabled. ${byText}`;
  }
  const untilReady = 'Agents search your notes by text until it is ready.';
  const n = (value: number) => value.toLocaleString(locale);
  switch (status.state) {
    case 'starting': return `Latent is starting. ${untilReady}`;
    case 'indexing': {
      const { progress } = status;
      return `Latent is indexing${progress ? ` (${n(progress.done)} of ${n(progress.total)} notes)` : ''}. ${untilReady}`;
    }
    case 'ready':
      if (status.semantic) return `Latent is ready (${n(status.counts.notes)} notes). Agents search your notes by meaning.`;
  }
  return `Latent can't search by meaning right now. ${byText}`;
}

const linesOf = (text: string) => folderEntries(text.split(/\r?\n/));

export const vaultToolsSettingsSection: SettingsTabSection = {
  info: vaultToolsTabSection,
  render(containerEl, context) {
    const vaultTools = context.store.get('vaultTools');

    // Read when the section renders; reopening the tab refreshes it.
    new Setting(containerEl).setName('Semantic search').setDesc(semanticStatusText(context.semanticStatus()));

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

    let typedWritable = vaultTools.vaultWritableFolders.join('\n');
    const writableSetting = new Setting(containerEl)
      .setName('Writable folders')
      .setDesc(WRITABLE_FOLDERS_DESCRIPTION)
      .addTextArea((area) => {
        area.setPlaceholder('Wiki/data-platform/pages\nWiki/data-platform/meta').setValue(typedWritable).onChange((value) => {
          typedWritable = value;
          showNotes();
        });
        area.inputEl.rows = 3;
        // Saved when the field loses focus, only when the entries changed.
        area.inputEl.addEventListener('blur', () => {
          const entries = linesOf(typedWritable);
          if (JSON.stringify(entries) === JSON.stringify(vaultTools.vaultWritableFolders)) return;
          vaultTools.vaultWritableFolders = entries;
          void context.store.save('vaultTools').catch((error: unknown) => context.log.error('Saving "Writable folders" failed', error));
        });
      });

    // Under each field: the ignored entries, and the warning when nothing is left. Both follow what is typed in either field.
    const notes = foldersSetting.descEl.createDiv({ cls: 'kinetic-vault-tools-folder-notes' });
    const writableNotes = writableSetting.descEl.createDiv({ cls: 'kinetic-vault-tools-folder-notes' });
    const showNotes = () => {
      notes.empty();
      const folders = context.checkFolders(linesOf(typed));
      const ignored = ignoredText(folders);
      if (ignored) notes.createDiv({ text: ignored });
      const opens = kineticEntriesText(folders);
      if (opens) appendInlineCode(notes.createDiv(), opens);
      if (folders.hadEntries && folders.folders.length === 0 && folders.kinetic.length === 0) notes.createDiv({ cls: 'mod-warning', text: NO_FOLDER_WARNING });

      writableNotes.empty();
      const writable = context.checkWritableFolders(linesOf(typedWritable), linesOf(typed));
      const writableIgnored = ignoredText(writable);
      if (writableIgnored) writableNotes.createDiv({ text: writableIgnored });
      if (writable.hadEntries && writable.folders?.length === 0) writableNotes.createDiv({ cls: 'mod-warning', text: NO_WRITABLE_WARNING });
    };
    showNotes();
  },
};
