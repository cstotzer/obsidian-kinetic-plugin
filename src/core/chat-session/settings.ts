// Settings of chat-session: the model and the agent new conversations start with. Stored at
// the top level as `defaultChatModel` (moved out of the chat data in settings
// version 2).

import { readNonEmptyString, type SettingsSection } from '../settings/section';
import type { TabSectionInfo } from '../settings/tab-sections';

export interface ChatSessionSettings {
  /** "Default chat model": model id for new conversations; default `auto`. */
  defaultChatModel: string;
  /** "Default agent" (agent-picker): `chat` for "Chat", or a valid agent note's name; default `chat`. */
  defaultAgent: string;
}

export const chatSessionSection: SettingsSection<ChatSessionSettings> = {
  keys: ['defaultChatModel', 'defaultAgent'],
  read: (data) => ({ defaultChatModel: readNonEmptyString(data.defaultChatModel, 'auto'), defaultAgent: readNonEmptyString(data.defaultAgent, 'chat') }),
  write: (value) => ({ defaultChatModel: value.defaultChatModel, defaultAgent: value.defaultAgent }),
};

export const chatSessionTabSection: TabSectionInfo = { id: 'chat-session', heading: 'Chat', order: 200 };
