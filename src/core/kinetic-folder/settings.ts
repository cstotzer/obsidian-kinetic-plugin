// The setting "Kinetic folder" (instruction-notes, design.md Q2; ADR 0042): the
// vault folder that holds the user's agent configuration. Instruction notes
// live in its `instructions` folder; agents, skills and agent scopes get their
// own folders later and read the same setting.

import { readNonEmptyString, type SettingsSection } from '../settings/section';
import type { TabSectionInfo } from '../settings/tab-sections';

export const KINETIC_FOLDER_DEFAULT = 'Kinetic';

export interface KineticFolderSettings {
  /** "Kinetic folder" as typed; an invalid value stays stored and the default applies (see `effectiveKineticFolder`). */
  kineticFolder: string;
}

/** Stored at the top level as `kineticFolder`; a value of the wrong type reads as the default. */
export const kineticFolderSection: SettingsSection<KineticFolderSettings> = {
  keys: ['kineticFolder'],
  read: (data) => ({ kineticFolder: readNonEmptyString(data.kineticFolder, KINETIC_FOLDER_DEFAULT) }),
  write: (value) => ({ kineticFolder: value.kineticFolder }),
};

/** Between "Conversations" and "Vault tools": the vault tools section talks about this folder, so it comes first. */
export const kineticFolderTabSection: TabSectionInfo = { id: 'plugin-settings', heading: 'Kinetic folder', order: 240 };
