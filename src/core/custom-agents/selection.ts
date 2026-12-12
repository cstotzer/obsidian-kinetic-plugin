// The conversation's selected agent (custom-agents, agent-picker design.md Q1, Q5, Q6; ADR 0044): the built-in
// "Chat" entry, which agents can be picked, how a stored name resolves (with its fallback), how input matches an
// agent, the agent's model rule and the switch itself. Pure: the chat view and the session manager call it.

import type { ChatMessage, ChatThread } from '../chat/types';
import { ownMessages } from '../chat/types';
import type { AgentSwitchItem } from '../chat/transcript/items';
import type { Log } from '../diagnostics/logger';
import type { AgentDefinition } from '../ports/copilot-runtime';
import type { AgentFolderLists } from './agent-note';
import type { AgentSnapshot } from './registry';
import { kebabName, type InvalidReason } from './validity';

/** The name of the built-in "Chat" agent; no note can take it (reserved in validity.ts). */
export const CHAT_AGENT_NAME = 'chat';

/** One row of the agent menu: "Chat", or a valid agent note. */
export interface PickableAgent {
  /** The agent's name; `chat` for "Chat". */
  name: string;
  displayName: string;
  /** The definition of a note agent; absent for "Chat". */
  definition?: AgentDefinition;
  /** A note agent's Kinetic folder fields; absent for "Chat". */
  folders?: AgentFolderLists;
  /** A note agent's `kinetic-skills`, null when it gives none; absent for "Chat". Both mean all skills. */
  skills?: string[] | null;
  /** A note agent's `kinetic-search`, null when it gives none; absent for "Chat". Both mean no search scopes. */
  search?: string[] | null;
}

/** The part of the registry's snapshot the selection reads. */
export type SelectionSnapshot = Pick<AgentSnapshot, 'valid' | 'invalid'>;

export function chatAgentEntry(): PickableAgent {
  return { name: CHAT_AGENT_NAME, displayName: 'Chat' };
}

/** "Chat" first, then the valid agents in the registry's order; `infer: false` agents included, invalid notes never. */
export function pickableAgents(snapshot: Pick<AgentSnapshot, 'valid'>): PickableAgent[] {
  return [chatAgentEntry(), ...snapshot.valid.map(({ definition, folders, skills, search }) => ({ name: definition.name, displayName: definition.displayName, definition, folders, skills, search }))];
}

/** The agent the text names: by name or display name, any case; null when none matches. */
export function findAgentByInput(text: string, pickable: readonly PickableAgent[]): PickableAgent | null {
  const wanted = text.trim().toLowerCase();
  if (wanted === '') return null;
  const wantedName = kebabName(text);
  return pickable.find((agent) => agent.name === wanted || agent.displayName.toLowerCase() === wanted || (wantedName !== '' && agent.name === wantedName)) ?? null;
}

/** Why a stored agent no longer resolves: no note by that name, or the note's invalid reason. */
export type FallbackReason = 'missing' | InvalidReason['kind'];

export interface Resolution {
  agent: PickableAgent;
  /** Set when the stored name did not resolve and "Chat" was used instead. */
  fallback?: FallbackReason;
}

/** A conversation's stored agent (absent or `chat` = "Chat") against the agents now; a gone or invalid one resolves to "Chat". */
export function resolveSelection(name: string | undefined, snapshot: SelectionSnapshot): Resolution {
  if (name === undefined || name === CHAT_AGENT_NAME) return { agent: chatAgentEntry() };
  const found = pickableAgents(snapshot).find((agent) => agent.name === name && agent.definition);
  if (found) return { agent: found };
  const invalid = snapshot.invalid.find((note) => kebabName(note.title) === name);
  return { agent: chatAgentEntry(), fallback: invalid ? invalid.reason.kind : 'missing' };
}

/**
 * What an agent's `model` means for the conversation (Q6): `locked` when the catalog offers it, `notOffered` when
 * the catalog is known and does not, nothing (free) without a `model` or while the catalog is unknown.
 */
export type AgentModelRule = { locked: string } | { notOffered: string } | Record<string, never>;

export function agentModel(agent: Pick<AgentDefinition, 'model'> | undefined, catalogIds: readonly string[] | null): AgentModelRule {
  const model = agent?.model;
  if (model === undefined || catalogIds === null) return {};
  return catalogIds.includes(model) ? { locked: model } : { notOffered: model };
}

export interface SwitchDeps {
  snapshot(): SelectionSnapshot;
  /** The model catalog's ids; null while unknown. */
  models(): readonly string[] | null;
  /** The `custom-agents` log. */
  log: Log;
  now(): number;
  /** A fresh item id. */
  newId(): string;
  via: 'menu' | 'command';
}

export interface SwitchResult {
  /** False when the agent was already selected: nothing changed. */
  changed: boolean;
  /** The agent's `model` is not offered: the conversation kept its model. */
  notOffered?: { agent: string; model: string };
  /** The message added to the transcript, when the conversation has messages. */
  line?: ChatMessage;
}

/**
 * Selects `to` for the conversation: sets the field, applies the agent's model rule (an offered `model` becomes
 * the conversation's model), adds the transcript line when the conversation has messages, and logs the switch.
 * The caller closes the session and saves.
 */
export function switchAgent(thread: ChatThread, to: PickableAgent, deps: SwitchDeps): SwitchResult {
  const from = thread.agent ?? CHAT_AGENT_NAME;
  if (from === to.name) return { changed: false };
  if (to.name === CHAT_AGENT_NAME) delete thread.agent;
  else thread.agent = to.name;
  const rule = agentModel(to.definition, deps.models());
  const result: SwitchResult = { changed: true };
  if ('locked' in rule) thread.model = rule.locked;
  else if ('notOffered' in rule) {
    deps.log.warn('Agent model not offered', { agent: to.name, model: rule.notOffered });
    result.notOffered = { agent: to.name, model: rule.notOffered };
  }
  if (ownMessages(thread).length > 0) {
    const at = deps.now();
    const id = deps.newId();
    const item: AgentSwitchItem = { kind: 'agent', id, from, to: to.name, toLabel: to.displayName, at };
    const line: ChatMessage = { id, role: 'system', content: `Agent: ${to.displayName}`, timestamp: at, items: [item] };
    thread.messages.push(line);
    result.line = line;
  }
  deps.log.info('Agent selected', { conversation: thread.id, from, to: to.name, via: deps.via });
  return result;
}
