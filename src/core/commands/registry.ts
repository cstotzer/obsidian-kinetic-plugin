// The command registry (chat-commands, slash-menu design.md Decision 1, ADR 0039):
// sources register their commands here, in a fixed order, and the menu, the send
// path and /help read one list. Pure core: no Obsidian, SDK, CodeMirror or Node.

import type { Log } from '../diagnostics/logger';

/** The sources, in menu order: the plugin's own commands first, then skills, then the Copilot CLI's. */
export type CommandSourceId = 'plugin' | 'skills' | 'cli';
export const SOURCE_ORDER: readonly CommandSourceId[] = ['plugin', 'skills', 'cli'];

/** Whether a command takes text after its name. */
export type CommandInput = 'none' | 'optional' | 'required';

/** What a command does while a turn runs: runs at once, waits in the message queue, or cannot run. */
export type WhileBusy = 'run' | 'queue' | 'unavailable';

/** What decides whether a command can run now. */
export interface CommandState {
  /** A turn runs or a regenerate waits. */
  busy: boolean;
  /** The view shows a conversation. */
  hasConversation: boolean;
}

export type Availability = { ok: true } | { ok: false; reason: string };

export interface CommandContext {
  state: CommandState;
}

/** What a run gives back: it acted, a block for the conversation, or a prompt to send as a turn. */
export type CommandResult =
  | { kind: 'none' }
  | { kind: 'block'; markdown: string }
  | { kind: 'turn'; prompt: string; display: string };

/** One row of a command's argument completions. */
export interface ArgumentCompletion {
  /** What replaces the typed argument. */
  value: string;
  /** What the row shows next to it, e.g. a display name. */
  label: string;
}

export interface Command {
  /** Without the slash. */
  name: string;
  aliases: readonly string[];
  description: string;
  /** Shown after the name when the command takes input, e.g. `[title]`. */
  inputHint?: string;
  input: CommandInput;
  source: CommandSourceId;
  whileBusy: WhileBusy;
  /** The command's run is a message: the typed text is sent as it is, and `run` is not called (vault-skills, D10). */
  sendsAsMessage?: boolean;
  available(state: CommandState): Availability;
  /** A notice for input the command cannot take; the runner then shows it and leaves the typed text (agent-picker). Null: fine. */
  refuse?(input: string): string | null;
  /**
   * Rows offered while the caret is after `/<name> ` on the first line (agent-picker): the values the argument can
   * take that match what is typed, each with a label the row shows. Absent: the command offers none.
   */
  argumentCompletions?(partial: string): readonly ArgumentCompletion[];
  run(input: string, ctx: CommandContext): Promise<CommandResult>;
}

/** The reason a command that cannot run during a turn gives while one runs. */
export const AFTER_THE_REPLY = 'after the reply';

/**
 * Whether `command` can run now: none whose `whileBusy` is 'unavailable' while a turn runs
 * (a 'queue' command's message waits in the queue), else the source's own answer. The menu, the
 * send path and /help all read this, so a dimmed row and the notice always agree.
 */
export function commandAvailability(command: Command, state: CommandState): Availability {
  if (state.busy && command.whileBusy === 'unavailable') return { ok: false, reason: AFTER_THE_REPLY };
  return command.available(state);
}

export interface CommandSource {
  id: CommandSourceId;
  commands(): readonly Command[];
  /** Reports that `commands()` changed; returns the way to stop listening. */
  onChange?(listener: () => void): () => void;
}

export class CommandRegistry {
  private readonly sources: CommandSource[] = [];
  private readonly stops = new Map<CommandSource, () => void>();
  private commandList: Command[] = [];

  constructor(private readonly log: Log) {}

  /** Adds a source; the list is rebuilt now and again whenever the source reports a change. */
  register(source: CommandSource): void {
    this.sources.push(source);
    this.sources.sort((a, b) => SOURCE_ORDER.indexOf(a.id) - SOURCE_ORDER.indexOf(b.id));
    const stop = source.onChange?.(() => this.rebuild());
    if (stop) this.stops.set(source, stop);
    this.rebuild();
  }

  /** Stops listening to every source. */
  destroy(): void {
    for (const stop of this.stops.values()) stop();
    this.stops.clear();
  }

  /** Every command, sources in their fixed order; the first of a name or alias wins a clash. */
  list(): readonly Command[] {
    return this.commandList;
  }

  /** The command with this name or alias, ignoring case. */
  find(name: string): Command | undefined {
    const wanted = name.toLowerCase();
    return this.commandList.find((command) => command.name.toLowerCase() === wanted || command.aliases.some((alias) => alias.toLowerCase() === wanted));
  }

  /** Rebuilds the list: for a change no source reports itself (the view shows another conversation or agent). */
  rebuild(): void {
    const taken = new Set<string>();
    const list: Command[] = [];
    const counts: Record<string, number> = {};
    for (const source of this.sources) {
      counts[source.id] = 0;
      for (const command of source.commands()) {
        const names = [command.name, ...command.aliases].map((n) => n.toLowerCase());
        if (names.some((n) => taken.has(n))) continue;
        names.forEach((n) => taken.add(n));
        list.push(command);
        counts[source.id]++;
      }
    }
    this.commandList = list;
    this.log.debug('Command registry rebuilt', counts);
  }
}
