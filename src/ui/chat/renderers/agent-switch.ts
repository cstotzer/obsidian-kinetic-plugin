// The line a switch of the conversation's agent leaves in the transcript (agent-picker, design.md Q2): "Agent: Researcher"
// with the agent's glyph, muted. Saved with the conversation, never sent to the model, no actions.

import type { AgentSwitchItem } from '../../../core/chat/transcript/items';
import { CHAT_AGENT_NAME } from '../../../core/custom-agents/selection';
import type { RenderContext } from '../context';
import type { EntryView } from '../keyed-list';

/** The glyph of an agent: "Chat" and the note agents (one shared glyph; design.md Q3). */
export const agentIcon = (name: string): string => (name === CHAT_AGENT_NAME ? 'message-square' : 'bot');

export class AgentSwitchView implements EntryView<AgentSwitchItem> {
  private readonly label: HTMLElement;

  constructor(el: HTMLElement, item: AgentSwitchItem, ctx: RenderContext) {
    el.addClass('kinetic-agent-switch');
    const row = el.createDiv({ cls: 'kinetic-transcript-row' });
    ctx.setIcon(row.createSpan({ cls: 'kinetic-transcript-dot' }), agentIcon(item.to));
    this.label = row.createSpan({ cls: 'kinetic-transcript-summary' });
    this.update(item);
  }

  update(item: AgentSwitchItem): void {
    this.label.setText(`Agent: ${item.toLabel}`);
  }

  destroy(): void {}
}
