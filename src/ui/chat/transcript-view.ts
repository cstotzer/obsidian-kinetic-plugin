// One reply's transcript in the chat (chat-transcript design.md Decision 5;
// ADR 0019). Items are kept by id and rendered by kind; an item is updated
// only when its object changed (the reducer's state is immutable). Calls in a
// row of the same MCP tool fold into one row. A renderer that throws shows an
// error line in its place; the rest of the reply keeps working.

import { foldItems } from '../../core/chat/transcript/fold';
import type { TranscriptItem } from '../../core/chat/transcript/items';
import type { RenderContext } from './context';
import { KeyedList, type Entry, type EntryView } from './keyed-list';
import { FoldView, SubagentView, ToolView, type FoldValue, type ListRenderer } from './renderers/blocks';
import { AgentSwitchView } from './renderers/agent-switch';
import { CommandBlockView } from './renderers/command-block';
import { PermissionView } from './renderers/permission';
import { HiddenView, NoticeView, ReasoningView, TextView, UserView } from './renderers/simple';

type Value = TranscriptItem | FoldValue;

export class TranscriptView {
  private readonly root: { update(items: readonly TranscriptItem[]): void; destroy(): void };
  private items: readonly TranscriptItem[] = [];

  constructor(container: HTMLElement, private readonly ctx: RenderContext) {
    container.addClass('kinetic-transcript');
    this.root = this.renderList(container, []);
  }

  /** Shows `items` (the reply's tree: sub-agent items hold their own items). */
  render(items: readonly TranscriptItem[]): void {
    this.items = items;
    this.root.update(items);
  }

  /** Verbose or compact: everything is built again with the new mode. */
  setVerbose(verbose: boolean): void {
    this.ctx.verbose = verbose;
    this.root.destroy();
    this.root.update(this.items);
  }

  destroy(): void {
    this.root.destroy();
  }

  private readonly renderList: ListRenderer = (container, initial, options = {}) => {
    const list = new KeyedList<Value>(container, this.ctx.log, undefined, this.ctx.setIcon);
    const fold = options.fold !== false;
    const update = (items: readonly TranscriptItem[]) => {
      const segments = fold ? foldItems(items) : items.map((item) => ({ kind: 'item' as const, item }));
      const entries: Entry<Value>[] = segments.map((segment) =>
        segment.kind === 'fold'
          ? { key: segment.id, value: segment, describe: 'folded tool calls', create: (el, value) => new FoldView(el, value as FoldValue, this.ctx, this.renderList) as EntryView<Value> }
          // The kind is part of the key: the `task` call's tool block becomes a sub-agent block with the same id.
          : { key: `${segment.item.kind}:${segment.item.id}`, value: segment.item, describe: segment.item.kind, create: (el, value) => this.createView(el, value as TranscriptItem) },
      );
      list.sync(entries);
    };
    update(initial);
    return { update, destroy: () => list.clear() };
  };

  private createView(el: HTMLElement, item: TranscriptItem): EntryView<Value> {
    switch (item.kind) {
      case 'text': return new TextView(el, item, this.ctx) as EntryView<Value>;
      case 'reasoning': return new ReasoningView(el, item, this.ctx) as EntryView<Value>;
      case 'tool': return new ToolView(el, item, this.ctx) as EntryView<Value>;
      case 'subagent': return new SubagentView(el, item, this.ctx, this.renderList) as EntryView<Value>;
      case 'notice': return new NoticeView(el, item, this.ctx) as EntryView<Value>;
      case 'user': return new UserView(el, item, this.ctx) as EntryView<Value>;
      case 'permission': return new PermissionView(el, item, this.ctx) as EntryView<Value>;
      case 'command': return new CommandBlockView(el, item, this.ctx) as EntryView<Value>;
      case 'agent': return new AgentSwitchView(el, item, this.ctx) as EntryView<Value>;
      default: return new HiddenView(el) as EntryView<Value>;
    }
  }
}
