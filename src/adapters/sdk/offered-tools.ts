// The session's tool list for the known-tool check (block-unknown-cli-tools,
// design.md Q1; ADR 0041). The pre-tool hook is part of the session config, so
// it is built before the session exists: the holder is created with the config
// and gets the session once the SDK returns it. `getCurrentMetadata()` is
// experimental in the SDK: re-check it after every CLI or SDK update
// (tests-integration/unknown-tools-probe.test.cjs).

import type { CopilotSession as SdkSessionHandle } from '@microsoft/copilot-sdk';
import type { Log } from '../../core/diagnostics/logger';
import type { OfferedTool } from '../../core/permissions/known-tools';

const UNREADABLE = 'The offered tools could not be read';

/** What the holder reads from the SDK session. */
export type ToolMetadataSource = Pick<SdkSessionHandle, 'rpc'>;

export class SessionToolMetadata {
  private session: ToolMetadataSource | null = null;
  private failed = false;

  /** `log` is the `tool-permissions` log. */
  constructor(private readonly log: Log) {}

  attach(session: ToolMetadataSource): void {
    this.session = session;
  }

  /** Null before `attach` and when the list can't be read. Never rejects. */
  async read(): Promise<OfferedTool[] | null> {
    if (!this.session) return null;
    try {
      const { tools } = await this.session.rpc.tools.getCurrentMetadata();
      if (!tools) return this.unreadable();
      const offered = tools.map(({ name, mcpServerName }) => (mcpServerName ? { name, mcpServer: mcpServerName } : { name }));
      this.log.debug(`Offered tools read: ${offered.length} tools, ${offered.filter((tool) => tool.mcpServer).length} MCP tools`);
      return offered;
    } catch (error) {
      return this.unreadable(error);
    }
  }

  /** The first failure of the session is a warning, later ones debug. */
  private unreadable(error?: unknown): null {
    const details = error === undefined ? [] : [error];
    if (this.failed) this.log.debug(UNREADABLE, ...details);
    else this.log.warn(UNREADABLE, ...details);
    this.failed = true;
    return null;
  }
}
