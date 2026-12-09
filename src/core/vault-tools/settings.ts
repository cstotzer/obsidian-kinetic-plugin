// Settings of vault-tools (design.md of vault-read-tools, Decision 7, and of
// vault-write-toggle, Decision 2). "Agents can change notes" was stored
// under another key until settings version 4 (migration step 3 → 4).

import { readBoolean, readList, type SettingsSection } from '../settings/section';
import type { TabSectionInfo } from '../settings/tab-sections';

export interface VaultToolsSettings {
  /** "Agents can change notes": the write tools; the read tools are always on. Default off. */
  vaultWriteToolsEnabled: boolean;
  /**
   * "Allowed folders": vault folders as typed (trimmed, no empty entries); empty means the whole vault apart
   * from the Kinetic folder, which only an entry in it opens (instruction-notes, ADR 0042).
   */
  vaultToolsFolders: string[];
}

const isString = (value: unknown): value is string => typeof value === 'string';

/** The entries of the "Allowed folders" text: one per line, trimmed, empty lines dropped. */
export function folderEntries(lines: readonly string[]): string[] {
  return lines.map((line) => line.trim()).filter((line) => line !== '');
}

export const vaultToolsSection: SettingsSection<VaultToolsSettings> = {
  keys: ['vaultWriteToolsEnabled', 'vaultToolsFolders'],
  read: (data) => ({
    vaultWriteToolsEnabled: readBoolean(data.vaultWriteToolsEnabled, false),
    // Entries are validated by the scope, not here: an invalid entry stays stored and visible.
    vaultToolsFolders: folderEntries(readList(data.vaultToolsFolders, isString, () => [])),
  }),
  write: (value) => ({ vaultWriteToolsEnabled: value.vaultWriteToolsEnabled, vaultToolsFolders: [...value.vaultToolsFolders] }),
};

export const vaultToolsTabSection: TabSectionInfo = { id: 'vault-tools', heading: 'Vault tools', order: 250 };
