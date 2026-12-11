// Running a typed `/name input` (chat-commands, slash-menu design.md Decisions 3
// and 5): the checks (unknown, cannot run now), the clearing and recall of the
// input, the run with its timing and logging, and a command block for a result.
// A plain class the chat view builds; it reaches the input, the conversation
// and the notices through its deps, so tests need no Obsidian.

import type { ChatMessage, ChatThread } from '../../core/chat/types';
import type { CommandItem } from '../../core/chat/transcript/items';
import type { ParsedCommand } from '../../core/commands/parse';
import { commandAvailability, type Command, type CommandRegistry, type CommandState } from '../../core/commands/registry';
import type { Log } from '../../core/diagnostics/logger';
import type { ChatInput } from './chat-input';

/** Shown for a first word in the name shape that no command registers (the draft's text, S3). */
export const unknownCommandNotice = (name: string): string =>
  `Unknown command /${name}. Type / to see the commands; start with a space to send it as text.`;
export const cannotRunNotice = (name: string, reason: string): string => `/${name} can't run now: ${reason}.`;
export const failedNotice = (name: string): string => `/${name} failed. See the log.`;

export interface CommandRunnerDeps {
  registry: CommandRegistry;
  /** What decides whether a command can run now, read per call. */
  state(): CommandState;
  input(): ChatInput | null;
  /** Ends a walk through the recalled prompts. */
  endWalk(): void;
  /** The command text is recalled with Up until Obsidian restarts. */
  recordPrompt(text: string): void;
  /** The conversation on screen. */
  currentThread(): ChatThread | null;
  /** Adds a message to the shown conversation. */
  show(message: ChatMessage): void;
  scrollToBottom(force?: boolean): void;
  refreshRegenerate(): void;
  save(id: string): Promise<void>;
  notice(text: string): void;
  /** The `chat-commands` log. */
  log: Log;
  now?(): number;
}

export class CommandRunner {
  private sequence = 0;

  constructor(private readonly deps: CommandRunnerDeps) {}

  /**
   * Runs `parsed`, read from the input text `raw`. An unknown command and one that cannot run
   * now give a notice and leave the text; any other clears the input, ends the prompt walk,
   * records the text for recall and runs. A command whose run is a message (a skill) is only
   * logged and answered with 'message': the caller sends the text as typed. Never rejects.
   */
  async run(parsed: ParsedCommand, raw: string): Promise<'message' | void> {
    const { deps } = this;
    const { name } = parsed;
    const command = deps.registry.find(name);
    if (!command) {
      deps.log.debug('Unknown command', { name });
      deps.notice(unknownCommandNotice(name));
      return;
    }
    const availability = commandAvailability(command, deps.state());
    if (!availability.ok) {
      deps.log.info('Command run', { name: command.name, source: command.source, result: 'unavailable', durationMs: 0 });
      deps.notice(cannotRunNotice(name, availability.reason));
      return;
    }

    // Input the command cannot take: a notice, and the text stays (agent-picker: /agent with an unknown name).
    const refused = command.refuse?.(parsed.input) ?? null;
    if (refused !== null) {
      deps.log.info('Command run', { name: command.name, source: command.source, result: 'refused', durationMs: 0 });
      deps.notice(refused);
      return;
    }

    if (command.sendsAsMessage) {
      deps.log.debug('Command input', { name: command.name, input: parsed.input });
      deps.log.info('Command run', { name: command.name, source: command.source, result: 'message', durationMs: 0 });
      return 'message';
    }

    // Not a message: no chip is taken, the text only clears and is recalled.
    deps.endWalk();
    deps.input()?.clear();
    deps.recordPrompt(raw.trim());

    const thread = deps.currentThread();
    const now = deps.now ?? Date.now;
    const started = now();
    // The input is a detail, so the logger's redaction sees it; never at info.
    deps.log.debug('Command input', { name: command.name, input: parsed.input });
    try {
      const result = await command.run(parsed.input, { state: deps.state() });
      if (result.kind === 'turn') {
        // Change 2 and 3 add the handling of a turn result (Decision 7).
        deps.log.error('Command failed', { name: command.name, source: command.source }, new Error('A command that sends a turn is not supported yet'));
        deps.notice(failedNotice(name));
        return;
      }
      if (result.kind === 'block' && thread) this.addBlock(thread, command, parsed, result.markdown, now());
      deps.log.info('Command run', { name: command.name, source: command.source, result: result.kind, durationMs: now() - started });
    } catch (error) {
      deps.log.error('Command failed', { name: command.name, source: command.source }, error);
      deps.notice(failedNotice(name));
    }
  }

  /** Appends a command block to `thread` (a `system` message with one `command` item) and saves it. */
  private addBlock(thread: ChatThread, command: Command, parsed: ParsedCommand, markdown: string, at: number): void {
    const { deps } = this;
    const id = `cmd-${at}-${++this.sequence}`;
    const firstLine = parsed.input.split('\n')[0].trim();
    const item: CommandItem = {
      kind: 'command', id, name: command.name, source: command.source,
      typed: `/${parsed.name}${firstLine ? ` ${firstLine}` : ''}`, markdown, at,
    };
    const message: ChatMessage = { id, role: 'system', content: markdown, timestamp: at, items: [item] };
    thread.messages.push(message);
    if (deps.currentThread()?.id === thread.id) {
      deps.show(message);
      deps.refreshRegenerate();
      deps.scrollToBottom(true);
    }
    void deps.save(thread.id);
  }
}
