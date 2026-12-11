// The note "New skill" creates (vault-skills, design.md D12): valid as a skill note and as Obsidian properties
// (quoted text). `name` is left out so the note's title is the name.

export const NEW_SKILL_TEMPLATE = `---
description: "What this skill does and when to use it."
argument-hint: "[note]"
user-invocable: true
---

Describe the steps Copilot follows when the user runs this skill with /new-skill. The text after the command is its input.
`;
