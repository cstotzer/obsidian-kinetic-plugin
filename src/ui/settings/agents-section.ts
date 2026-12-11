// Settings tab section of custom-agents (design.md Q4; ADR 0014): the agent notes of
// `<Kinetic folder>/agents/` as a new chat session would get them, valid and invalid
// mixed in path order, each as a link with what matters, and a line for a missing
// folder. Read again each time the section is shown and redrawn when the notes
// change while the tab is open. The section stores no setting. Texts come from core;
// text between backticks shows as inline code.

import { Setting } from 'obsidian';
import {
  AGENTS_DESCRIPTION,
  allIgnoredWarnings,
  customAgentsTabSection,
  foldersText,
  ignoredFoldersText,
  ignoredText,
  missingAgentsFolderText,
  NEW_AGENT_DESCRIPTION,
  modelText,
  NO_AGENT_NOTES_TEXT,
  reasonText,
  toolsText,
} from '../../core/custom-agents/settings';
import type { ResolvedAgentNote } from '../../core/custom-agents/validity';
import { skillsFor } from '../../core/skills/session-skills';
import { agentSkillsText, unknownSkillsText } from '../../core/skills/settings';
import type { ValidSkill } from '../../core/skills/validity';
import type { SettingsTabContext, SettingsTabSection } from './context';
import { appendInlineCode } from './inline-code';

type Agents = SettingsTabContext['agents'];

/** The note as an internal link with its shortest unique label; a click opens it. */
function appendNoteLink(parent: HTMLElement, agents: Agents, path: string): void {
  const link = parent.createEl('a', { cls: 'internal-link', text: agents.label(path), attr: { href: path } });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    agents.openNote(path);
  });
}

function drawNote(list: HTMLElement, agents: Agents, note: ResolvedAgentNote, validSkills: readonly ValidSkill[]): void {
  if (note.status === 'invalid') {
    const item = list.createDiv({ cls: 'kinetic-agent-item kinetic-agent-invalid' });
    appendNoteLink(item, agents, note.path);
    const reason = reasonText(note.reason);
    const warning = item.createSpan({ cls: 'mod-warning' });
    warning.appendText(' invalid: ');
    appendInlineCode(warning, reason.text);
    if (reason.link !== undefined) appendNoteLink(warning, agents, reason.link);
    return;
  }
  const item = list.createDiv({ cls: 'kinetic-agent-item' });
  appendNoteLink(item, agents, note.path);
  item.appendText(' ');
  item.createEl('code', { text: note.definition.name });
  item.createSpan({ text: ` ${toolsText(note.definition.tools)}` });
  const model = modelText(note.definition.model, agents.models());
  if (model !== null) item.createSpan({ text: ` ${model}` });
  drawSkills(item, note.skills, validSkills);
  drawFolders(item, agents.folders(note));
  const ignored = ignoredText(note);
  if (ignored !== null) item.createDiv({ cls: 'kinetic-agent-ignored', text: ignored });
}

/** The skills the agent's conversation gets, and the names it lists that no valid skill has (vault-skills). */
function drawSkills(item: HTMLElement, listed: readonly string[] | null | undefined, validSkills: readonly ValidSkill[]): void {
  const { skills, unknown } = skillsFor({ skills: listed ? [...listed] : null }, validSkills);
  item.createDiv({ cls: 'kinetic-agent-skills', text: agentSkillsText(listed, skills.map((skill) => skill.name)) });
  if (unknown.length > 0) item.createDiv({ cls: 'mod-warning', text: unknownSkillsText(unknown) });
}

/** The agent's folders as the live scopes leave them, the ignored entries and the all-ignored warnings (agent-scopes). */
function drawFolders(item: HTMLElement, folders: ReturnType<Agents['folders']>): void {
  item.createDiv({ cls: 'kinetic-agent-folders', text: foldersText(folders) });
  const ignored = ignoredFoldersText(folders);
  if (ignored !== null) item.createDiv({ cls: 'kinetic-agent-ignored', text: ignored });
  for (const warning of allIgnoredWarnings(folders)) appendInlineCode(item.createDiv({ cls: 'mod-warning' }), warning);
}

export const agentsSettingsSection: SettingsTabSection = {
  info: customAgentsTabSection,
  render(containerEl, context, tab) {
    const agents = context.agents;
    const notes = new Setting(containerEl).setName('Agent notes');
    appendInlineCode(notes.descEl, AGENTS_DESCRIPTION);
    const list = notes.descEl.createDiv({ cls: 'kinetic-agent-list' });

    const draw = () => {
      list.empty();
      const all = agents.snapshot().all;
      const validSkills = context.skills.snapshot().valid;
      for (const note of all) drawNote(list, agents, note, validSkills);
      if (!agents.folderExists()) appendInlineCode(list.createDiv(), missingAgentsFolderText(agents.kineticFolder()));
      else if (all.length === 0) list.createDiv({ text: NO_AGENT_NOTES_TEXT });
    };
    // Read again now, drawn when the pass is done; later passes (a note edited while the tab is open) draw again.
    void agents.refresh().then(draw).catch((error: unknown) => context.log.error('The agent notes could not be listed', error));
    tab.onCleanup(agents.onChange(draw));
    tab.onCleanup(context.skills.onChange(draw));

    new Setting(containerEl)
      .setName('New agent')
      .setDesc(NEW_AGENT_DESCRIPTION)
      .addButton((button) =>
        button.setButtonText('New agent').setCta().onClick(() => {
          void agents.newAgentNote().then(() => tab.redraw()).catch((error: unknown) => context.log.error('A new agent note could not be created', error));
        }),
      );
  },
};
