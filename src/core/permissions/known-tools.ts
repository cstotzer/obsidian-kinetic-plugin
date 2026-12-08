// Which tools the plugin knows (block-unknown-cli-tools, ADR 0041): the
// pre-tool hook denies every other tool before it runs. Known are the names
// the plugin can tell without the session (the filter's built-ins, the hook's
// todo tools, its own tools) and the tools the session's tool list shows with
// an MCP server. Decided here; the SDK adapter reads the list and maps the
// hook's answer.

import type { Log } from '../diagnostics/logger';

/** One entry of the session's tool list, as far as the decision needs it. */
export interface OfferedTool {
  name: string;
  /** The MCP server the tool comes from; absent for a CLI built-in or a plugin tool. */
  mcpServer?: string;
}

/** Reads the session's tool list; null when it can't be read. */
export type OfferedToolsReader = () => Promise<readonly OfferedTool[] | null>;

/** `statics` are known without the list; the list adds only its MCP tools, matched on `name`. */
export function isKnownTool(name: string, statics: ReadonlySet<string>, offered: readonly OfferedTool[] | null): boolean {
  if (statics.has(name)) return true;
  return offered?.some((tool) => tool.name === name && Boolean(tool.mcpServer)) ?? false;
}

export interface KnownToolsOptions {
  /** The names known without the tool list. */
  statics: ReadonlySet<string>;
  read: OfferedToolsReader;
  /** The `tool-permissions` log. */
  log: Log;
}

/**
 * One per chat session. The list is read only for a name that is not static,
 * cached, and read once more when a name is missing from it (an MCP server can
 * connect late). A list that can't be read is not cached and makes nothing
 * known (fail closed).
 */
export class KnownTools {
  private offered: readonly OfferedTool[] | null = null;
  /** Unknown names already warned about in this session. */
  private readonly warned = new Set<string>();

  constructor(private readonly options: KnownToolsOptions) {}

  /** Known without the tool list: what a failing check may still let through. */
  isStatic(name: string): boolean {
    return this.options.statics.has(name);
  }

  async check(name: string): Promise<'known' | 'unknown'> {
    if (this.isStatic(name)) return 'known';
    if (this.offered && isKnownTool(name, this.options.statics, this.offered)) return 'known';
    const fresh = await this.readOffered();
    if (fresh) this.offered = fresh;
    if (isKnownTool(name, this.options.statics, fresh)) return 'known';
    this.noteUnknown(name);
    return 'unknown';
  }

  private async readOffered(): Promise<readonly OfferedTool[] | null> {
    try {
      return await this.options.read();
    } catch {
      // The reader logs its own failures; here a throw only means "unreadable".
      return null;
    }
  }

  private noteUnknown(name: string): void {
    if (this.warned.has(name)) {
      this.options.log.debug(`Denied a tool the plugin does not know again: ${name}`);
      return;
    }
    this.warned.add(name);
    this.options.log.warn(`Denied a tool the plugin does not know: ${name}`);
  }
}
