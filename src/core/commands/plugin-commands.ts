// The plugin's own commands (chat-commands, slash-menu design.md Decisions 1 and
// 5): /new, /help, /history, /rename and /agent. Each does what the matching button or
// Obsidian command does, through the actions the chat view gives. Pure core.

import type { Command, CommandRegistry, CommandSource, CommandSourceId, CommandState } from './registry';
import { SOURCE_ORDER, commandAvailability } from './registry';
import { kebabName } from '../custom-agents/validity';

/** What the plugin's commands need from the chat view (implemented in src/ui/chat/). */
export interface PluginCommandActions {
  /** The toolbar's New conversation. */
  newConversation(): void;
  /** Opens the conversation picker. */
  openHistory(): void;
  /** Renames the current conversation. */
  renameTo(title: string): void;
  /** Opens the rename dialog. */
  openRename(): void;
  /** `/agent <name>`: selects the agent by name or display name (agent-picker); false when none matches. */
  selectAgent(input: string): boolean;
  /** `/agent` alone: opens the agent menu. */
  openAgentMenu(): void;
  /** The agents `/agent` offers: name and display name, "Chat" first. */
  agentChoices(): readonly { name: string; displayName: string }[];
}

/** The source's tag in the menu: none for the plugin's own. */
export const SOURCE_TAGS: Record<CommandSourceId, string> = { plugin: '', skills: 'Skill', cli: 'Copilot CLI' };
/** The heading of a source's commands in /help. */
export const SOURCE_HEADINGS: Record<CommandSourceId, string> = { plugin: 'Plugin', skills: 'Skills', cli: 'Copilot CLI' };

const ok = { ok: true } as const;

export function pluginCommandSource(actions: PluginCommandActions, registry: () => CommandRegistry): CommandSource {
  const base = { aliases: [] as string[], source: 'plugin' as const, whileBusy: 'run' as const, available: () => ok };
  const commands: Command[] = [
    {
      ...base, name: 'new', description: 'Start a new conversation', input: 'none',
      run: async () => { actions.newConversation(); return { kind: 'none' }; },
    },
    {
      ...base, name: 'help', description: 'Show the commands', input: 'none',
      run: async (_input, ctx) => ({ kind: 'block', markdown: helpMarkdown(registry(), ctx.state) }),
    },
    {
      ...base, name: 'history', description: 'Open the conversation history', input: 'none',
      run: async () => { actions.openHistory(); return { kind: 'none' }; },
    },
    {
      ...base, name: 'rename', description: 'Rename this conversation', inputHint: '[title]', input: 'optional',
      run: async (input) => {
        if (input === '') actions.openRename();
        else actions.renameTo(input);
        return { kind: 'none' };
      },
    },
    {
      ...base, name: 'agent', description: 'Select the agent of this conversation', inputHint: '[name]', input: 'optional', whileBusy: 'unavailable',
      available: () => ok,
      refuse: (input) => (input === '' || actions.agentChoices().some((agent) => matchesAgent(agent, input)) ? null : `There is no agent \`${input}\`.`),
      argumentCompletions: (partial) => {
        const wanted = partial.trim().toLowerCase();
        return actions.agentChoices()
          .filter((agent) => wanted === '' || agent.name.includes(wanted) || agent.displayName.toLowerCase().includes(wanted))
          .map((agent) => ({ value: agent.name, label: agent.displayName }));
      },
      run: async (input) => {
        if (input === '') actions.openAgentMenu();
        else actions.selectAgent(input);
        return { kind: 'none' };
      },
    },
  ];
  return { id: 'plugin', commands: () => commands };
}

/** The names and aliases of the plugin's own commands, read from its source: no skill note can take one (vault-skills, D2). */
export function pluginCommandNames(): string[] {
  const none = () => {};
  const source = pluginCommandSource(
    { newConversation: none, openHistory: none, renameTo: none, openRename: none, selectAgent: () => false, openAgentMenu: none, agentChoices: () => [] },
    () => { throw new Error('never run'); },
  );
  return source.commands().flatMap((command) => [command.name, ...command.aliases]);
}

/** Whether `input` names the agent: its name or display name, any case. */
function matchesAgent(agent: { name: string; displayName: string }, input: string): boolean {
  const wanted = input.trim().toLowerCase();
  return agent.name === wanted || agent.displayName.toLowerCase() === wanted || (kebabName(input) !== '' && agent.name === kebabName(input));
}

/** The text of /help: the commands that can run now, grouped by source under its heading. */
export function helpMarkdown(registry: CommandRegistry, state: CommandState): string {
  const parts: string[] = [];
  for (const id of SOURCE_ORDER) {
    const lines = registry.list()
      .filter((command) => command.source === id && commandAvailability(command, state).ok)
      .map((command) => `- \`/${command.name}${command.inputHint ? ` ${command.inputHint}` : ''}\`: ${command.description}`);
    if (lines.length > 0) parts.push(`### ${SOURCE_HEADINGS[id]}\n\n${lines.join('\n')}`);
  }
  return parts.join('\n\n');
}
