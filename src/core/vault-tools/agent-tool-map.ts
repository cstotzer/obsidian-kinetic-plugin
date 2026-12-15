// Copilot tool names to the plugin's tools for an agent note (custom-agents, design.md Q6, pick 3; ADR 0043).
// The only way a Copilot tool name becomes a tool in a chat session: aliases map, vault tool names and the
// chat filter's built-ins are kept, everything else is dropped with its name reported. A mapped name is
// always one the pre-tool hook knows (ADR 0041), so no list can bring in a tool the hook would deny.

import { APPEND_NOTE, CREATE_NOTE, EDIT_NOTE, MOVE_NOTE } from './plan';
import { LIST_FOLDER, READ_NOTE } from './read-tools';
import { RELATED_NOTES } from './related';
import { SEARCH_NOTES } from './search';

/** The vault tools an agent may list by name. */
export const VAULT_TOOL_NAMES: readonly string[] = Object.freeze([READ_NOTE, LIST_FOLDER, SEARCH_NOTES, RELATED_NOTES, CREATE_NOTE, EDIT_NOTE, APPEND_NOTE, MOVE_NOTE]);

/** The CLI's sub-agent tools, as Copilot's `agent` alias stands for them. */
const SUBAGENT_TOOLS: readonly string[] = Object.freeze(['task', 'list_agents', 'read_agent', 'write_agent']);

/** Copilot's tool aliases and the tools they stand for here. Exact, lower-case names. */
export const COPILOT_TOOL_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  read: Object.freeze([READ_NOTE, LIST_FOLDER]),
  view: Object.freeze([READ_NOTE, LIST_FOLDER]),
  search: Object.freeze([SEARCH_NOTES, RELATED_NOTES]),
  edit: Object.freeze([CREATE_NOTE, EDIT_NOTE, APPEND_NOTE, MOVE_NOTE]),
  web: Object.freeze(['web_fetch']),
  fetch: Object.freeze(['web_fetch']),
  agent: SUBAGENT_TOOLS,
  'custom-agent': SUBAGENT_TOOLS,
  // The CLI's todo tool is the session database (agent-scopes, design.md D6).
  todo: Object.freeze(['sql']),
});

export interface MappedAgentTools {
  /** The plugin's tool names, each once, in the order they first appear. */
  tools: string[];
  /** Names that map to nothing, as typed, in order, each once. */
  dropped: string[];
}

/**
 * @param names the `tools` list of an agent note, as typed
 * @param builtinTools the built-ins the chat filter offers by name (`CHAT_BUILTIN_TOOL_NAMES`), passed in so core imports no adapter
 */
export function mapAgentTools(names: readonly string[], builtinTools: ReadonlySet<string>): MappedAgentTools {
  const known = (name: string) => VAULT_TOOL_NAMES.includes(name) || builtinTools.has(name);
  const tools: string[] = [];
  const dropped: string[] = [];
  for (const name of names) {
    const alias = Object.prototype.hasOwnProperty.call(COPILOT_TOOL_ALIASES, name) ? COPILOT_TOOL_ALIASES[name] : undefined;
    const mapped = (alias ?? [name]).filter(known);
    if (mapped.length === 0) {
      if (!dropped.includes(name)) dropped.push(name);
      continue;
    }
    for (const tool of mapped) if (!tools.includes(tool)) tools.push(tool);
  }
  return { tools, dropped };
}
