// Settings tab section of vault-skills (design.md D11; ADR 0014): the skill notes of
// `<Kinetic folder>/skills/`, valid and invalid mixed in path order, each as a link with
// what matters, and a line for a missing folder. Read again each time the section is
// shown and redrawn when the notes change while the tab is open. The section stores no
// setting. Texts come from core; text between backticks shows as inline code.

import { Setting } from 'obsidian';
import {
  customAgentsSkillsTabSection,
  hintText,
  ignoredSkillText,
  missingSkillsFolderText,
  NEW_SKILL_DESCRIPTION,
  NO_SKILL_NOTES_TEXT,
  shortDescription,
  skillFlags,
  skillReasonText,
  SKILLS_DESCRIPTION,
} from '../../core/skills/settings';
import type { ResolvedSkill } from '../../core/skills/validity';
import type { SettingsTabContext, SettingsTabSection } from './context';
import { appendInlineCode } from './inline-code';

type Skills = SettingsTabContext['skills'];

/** The note as an internal link labelled by the skill's title (a `SKILL.md` note's folder), never a path or `.md`. */
function appendNoteLink(parent: HTMLElement, skills: Skills, path: string, label: string): void {
  const link = parent.createEl('a', { cls: 'internal-link', text: label, attr: { href: path } });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    skills.openNote(path);
  });
}

function drawSkill(list: HTMLElement, skills: Skills, skill: ResolvedSkill, titleOf: (path: string) => string): void {
  if (skill.status === 'invalid') {
    const row = list.createDiv({ cls: 'kinetic-skill-row' });
    appendNoteLink(row, skills, skill.path, skill.title);
    const reason = skillReasonText(skill.reason);
    const warning = row.createSpan({ cls: 'mod-warning' });
    warning.appendText(' invalid: ');
    appendInlineCode(warning, reason.text);
    if (reason.link !== undefined) appendNoteLink(warning, skills, reason.link, titleOf(reason.link));
    return;
  }
  const row = list.createDiv({ cls: 'kinetic-skill-row' });
  appendNoteLink(row, skills, skill.path, skill.title);
  row.appendText(' ');
  row.createEl('code', { text: skill.name });
  row.createSpan({ text: ` ${shortDescription(skill.description)}` });
  const hint = hintText(skill.argumentHint);
  if (hint !== null) row.createDiv({ cls: 'kinetic-skill-meta', text: hint });
  const flags = skillFlags(skill);
  if (flags.length > 0) row.createDiv({ cls: 'kinetic-skill-flags', text: flags.join(', ') });
  const ignored = ignoredSkillText(skill);
  if (ignored !== null) row.createDiv({ cls: 'mod-warning', text: ignored });
}

export const skillsSettingsSection: SettingsTabSection = {
  info: customAgentsSkillsTabSection,
  render(containerEl, context, tab) {
    const skills = context.skills;
    const notes = new Setting(containerEl).setName('Skill notes');
    appendInlineCode(notes.descEl, SKILLS_DESCRIPTION);
    const list = notes.descEl.createDiv({ cls: 'kinetic-agent-list' });

    const draw = () => {
      list.empty();
      const all = skills.snapshot().all;
      const titles = new Map(all.map((skill) => [skill.path, skill.title]));
      for (const skill of all) drawSkill(list, skills, skill, (path) => titles.get(path) ?? '');
      if (!skills.folderExists()) appendInlineCode(list.createDiv(), missingSkillsFolderText(skills.kineticFolder()));
      else if (all.length === 0) list.createDiv({ text: NO_SKILL_NOTES_TEXT });
    };
    // Read again now, drawn when the pass is done; later passes (a note edited while the tab is open) draw again.
    void skills.refresh().then(draw).catch((error: unknown) => context.log.error('The skill notes could not be listed', error));
    tab.onCleanup(skills.onChange(draw));

    new Setting(containerEl)
      .setName('New skill')
      .setDesc(NEW_SKILL_DESCRIPTION)
      .addButton((button) =>
        button.setButtonText('New skill').setCta().onClick(() => {
          void skills.newSkillNote().then(() => tab.redraw()).catch((error: unknown) => context.log.error('A new skill note could not be created', error));
        }),
      );
  },
};
