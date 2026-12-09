// The note "New agent" creates (custom-agents, design.md Q4): valid as an agent note and as Obsidian
// properties (quoted text, block list). `name` is left out so the note's title is the name.

export const NEW_AGENT_TEMPLATE = `---
description: "What this agent does and when the main agent should use it."
tools:
  - read
  - search
---

You are a … Describe how the agent works, what it may and may not do, and how it answers.
`;
