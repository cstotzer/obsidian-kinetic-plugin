// Settings tab section of chat-session: the default chat model.

import { Setting } from 'obsidian';
import { chatSessionTabSection } from '../../core/chat-session/settings';
import type { SettingsTabSection } from './context';
import { addModelDropdown } from './model-dropdown';
import { CHAT_AGENT_NAME, pickableAgents } from '../../core/custom-agents/selection';

export const chatSettingsSection: SettingsTabSection = {
  info: chatSessionTabSection,
  render(containerEl, context) {
    const chatSession = context.store.get('chatSession');
    const setting = new Setting(containerEl)
      .setName('Default chat model')
      .setDesc('Model for new conversations. A conversation keeps its model; change it in the chat\'s model picker.');
    addModelDropdown(setting, context.models(), chatSession.defaultChatModel, null, async (value) => {
      chatSession.defaultChatModel = value || 'auto';
      await context.store.save('chatSession');
    });

    // "Default agent" (agent-picker): "Chat" and the valid agents; a stored one that is not valid shows as missing.
    const agentSetting = new Setting(containerEl)
      .setName('Default agent')
      .setDesc('Agent for new conversations: Chat, or one of your agent notes. A conversation keeps its agent; change it with the agent button in the chat.');
    agentSetting.addDropdown((dropdown) => {
      const agents = pickableAgents(context.agents.snapshot());
      for (const agent of agents) dropdown.addOption(agent.name, agent.displayName);
      if (!agents.some((agent) => agent.name === chatSession.defaultAgent)) dropdown.addOption(chatSession.defaultAgent, `${chatSession.defaultAgent} (missing)`);
      dropdown.setValue(chatSession.defaultAgent);
      dropdown.onChange(async (value) => {
        chatSession.defaultAgent = value || CHAT_AGENT_NAME;
        await context.store.save('chatSession');
      });
    });
  },
};
