// The selected agent's tool list as a limit (agent-scopes, design.md D6; ADR 0046): while a note agent is the
// conversation's selected agent, the pre-tool hook denies every tool outside its mapped list. The list is
// exact, as in Copilot's agent files: no tool is always on. The hook cannot tell a sub-agent's call from the
// agent's own, so the sub-agents it starts are limited to the same list. It only narrows. `skill` is the one
// built-in the list does not limit: the agent's `kinetic-skills` limits what it can load (skill-tool, ADR 0046).

import type { Log } from '../diagnostics/logger';
import { SKILL_TOOL } from './skill-calls';

export interface AgentToolLimitOptions {
  /** The selected agent's name. */
  agent: string;
  /** Its mapped tool list, as the session got it. */
  tools: readonly string[];
  /** The `tool-permissions` log. */
  log: Log;
}

/** One per chat session with a selected note agent. */
export class AgentToolLimit {
  private readonly tools: ReadonlySet<string>;
  /** Names already warned about in this session. */
  private readonly warned = new Set<string>();

  constructor(private readonly options: AgentToolLimitOptions) {
    this.tools = new Set(options.tools);
  }

  get agent(): string {
    return this.options.agent;
  }

  /** The decision without a log line: what a failing check may still let through. */
  allows(name: string): boolean {
    return name === SKILL_TOOL || this.tools.has(name);
  }

  check(name: string): 'allowed' | 'outside-agent' {
    if (this.allows(name)) return 'allowed';
    const line = `Denied a tool outside the selected agent's list: ${name} (agent ${this.agent})`;
    if (this.warned.has(name)) this.options.log.debug(line);
    else {
      this.warned.add(name);
      this.options.log.warn(line);
    }
    return 'outside-agent';
  }
}
