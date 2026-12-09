// The agent button of the chat's model row and its menu (custom-agents, agent-picker design.md Q3, Q6; ADR 0044): a glyph
// left of the model select that shows the conversation's selected agent and opens a pop-up menu with "Chat" first and the
// valid agent notes. A pick runs the core switch, closes the conversation's session like a model change does, saves, and
// tells the view to refresh the model select (locked while the agent's offered `model` is in force). The selection rules
// live in core (`src/core/custom-agents/selection.ts`).

import { Menu } from 'obsidian';
import type { ChatMessage, ChatThread } from '../../core/chat/types';
import type { AgentRegistrySnapshot } from './chat-view-host';
import {
  CHAT_AGENT_NAME, agentModel, findAgentByInput, pickableAgents, resolveSelection, switchAgent, type PickableAgent, type SwitchResult,
} from '../../core/custom-agents/selection';
import type { Log } from '../../core/diagnostics/logger';
import type { RenderContext } from './context';
import { agentIcon } from './renderers/agent-switch';

export interface AgentPickerDeps {
  /** The agent notes: the snapshot and its change events; null without them (only "Chat" is pickable). */
  agents(): { snapshot(): AgentRegistrySnapshot; onChange(listener: () => void): () => void } | null;
  /** The model catalog's ids; null while unknown. */
  models(): readonly string[] | null;
  modelName(id: string): string;
  /** The `custom-agents` log. */
  log: Log;
  thread(): ChatThread | null;
  /** A turn runs (the button is disabled). */
  busy(): boolean;
  closeSession(id: string): Promise<void>;
  save(id: string): Promise<void>;
  /** Shows the switch line in the transcript. */
  showLine(message: ChatMessage): void;
  /** The conversation's model or lock changed: the view refreshes its model select, idle status and context. */
  changed(): void;
  notice(text: string): void;
  now(): number;
}

/** What the model select shows while the selected agent's `model` is in force (Q6). */
export interface ModelLock {
  agent: string;
  model: string;
}

const EMPTY: AgentRegistrySnapshot = { all: [], valid: [], invalid: [] };

export class AgentPicker {
  private readonly button: HTMLButtonElement;
  /** Display names seen so far, so a notice can name an agent whose note is gone. */
  private readonly labels = new Map<string, string>();
  private sequence = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(row: HTMLElement, private readonly ctx: Pick<RenderContext, 'setIcon'>, private readonly deps: AgentPickerDeps) {
    this.button = row.createEl('button', { cls: 'clickable-icon kinetic-agent-picker' });
    this.button.addEventListener('click', (event) => this.openMenu(event));
    this.unsubscribe = deps.agents()?.onChange(() => this.refresh()) ?? null;
    this.refresh();
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private snapshot(): AgentRegistrySnapshot {
    const snapshot = this.deps.agents()?.snapshot() ?? EMPTY;
    for (const note of snapshot.valid) this.labels.set(note.definition.name, note.definition.displayName);
    return snapshot;
  }

  /** The menu's rows: "Chat" first, then the valid agents. */
  pickable(): PickableAgent[] {
    return pickableAgents(this.snapshot());
  }

  /** The name the conversation's agent shows under: its display name while it is valid, else the stored name. */
  displayName(name: string | undefined): string {
    if (name === undefined || name === CHAT_AGENT_NAME) return 'Chat';
    return this.labels.get(name) ?? name;
  }

  /** The display name an agent had when last seen (for the fallback notice). */
  labelOf(name: string): string {
    return this.labels.get(name) ?? name;
  }

  /** The lock of the current conversation's model select, or null (Q6): the selected agent has a `model` the catalog offers. */
  lock(): ModelLock | null {
    const thread = this.deps.thread();
    if (!thread?.agent) return null;
    const resolved = resolveSelection(thread.agent, this.snapshot());
    const rule = agentModel(resolved.agent.definition, this.deps.models());
    return 'locked' in rule ? { agent: resolved.agent.displayName, model: rule.locked } : null;
  }

  /** Redraws the button for the current conversation: icon, name label, tooltip, accessible name, disabled while a turn runs. */
  refresh(busy: boolean = this.deps.busy()): void {
    const thread = this.deps.thread();
    const name = thread?.agent ?? CHAT_AGENT_NAME;
    this.snapshot(); // first: it refreshes the display names a rename changed
    const display = this.displayName(thread?.agent);
    const label = `Agent: ${display}`;
    this.button.empty();
    this.ctx.setIcon(this.button, agentIcon(name));
    // The name beside the icon (design.md Q7); the tooltip and accessible name stay as they are.
    this.button.createSpan({ cls: 'kinetic-agent-picker-label', text: display });
    this.button.setAttribute('aria-label', label);
    this.button.setAttribute('title', label);
    this.button.disabled = busy;
  }

  private openMenu(event: MouseEvent): void {
    if (this.deps.busy()) return;
    const current = this.deps.thread()?.agent ?? CHAT_AGENT_NAME;
    const menu = new Menu();
    for (const agent of this.pickable()) {
      menu.addItem((item) => item
        .setTitle(agent.displayName)
        .setIcon(agentIcon(agent.name))
        .setChecked(agent.name === current)
        .onClick(() => { this.pick(agent, 'menu'); }));
    }
    menu.showAtMouseEvent(event);
  }

  /** Opens the menu below the button, for `/agent` without a name. */
  openMenuAtButton(): void {
    if (this.deps.busy()) return;
    const rect = this.button.getBoundingClientRect();
    const current = this.deps.thread()?.agent ?? CHAT_AGENT_NAME;
    const menu = new Menu();
    for (const agent of this.pickable()) {
      menu.addItem((item) => item
        .setTitle(agent.displayName)
        .setIcon(agentIcon(agent.name))
        .setChecked(agent.name === current)
        .onClick(() => { this.pick(agent, 'command'); }));
    }
    menu.showAtPosition({ x: rect.left, y: rect.top });
  }

  /** `/agent <name>`: selects the agent by name or display name; false when no agent matches. */
  selectByInput(text: string): boolean {
    const agent = findAgentByInput(text, this.pickable());
    if (!agent) return false;
    this.pick(agent, 'command');
    return true;
  }

  /** Selects `agent` for the current conversation: the core switch, then the session closes, the conversation saves and the view refreshes. */
  pick(agent: PickableAgent, via: 'menu' | 'command'): SwitchResult | null {
    const thread = this.deps.thread();
    if (!thread || this.deps.busy()) return null;
    const result = switchAgent(thread, agent, {
      snapshot: () => this.snapshot(),
      models: () => this.deps.models(),
      log: this.deps.log,
      now: () => this.deps.now(),
      newId: () => `agent-${this.deps.now()}-${++this.sequence}`,
      via,
    });
    if (!result.changed) return result;
    if (result.line) this.deps.showLine(result.line);
    if (result.notOffered) this.deps.notice(`${result.notOffered.model} is not offered; this conversation keeps ${this.deps.modelName(thread.model)}.`);
    void this.deps.closeSession(thread.id);
    void this.deps.save(thread.id);
    this.refresh();
    this.deps.changed();
    return result;
  }
}
