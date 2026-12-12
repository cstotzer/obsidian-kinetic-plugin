// The one line that tells a selected note agent its folders (agent-folders-hint, design.md D2).

import type { AgentFolders } from '../vault-tools/scope';

const TAIL = '. A read or change outside the folders named for it is refused; if the work needs another folder, tell the user.';

const paths = (folders: readonly string[]): string => folders.map((folder) => `\`${folder}\``).join(', ');

/**
 * Where the agent reads and where it creates and changes notes, from its effective folders (`null`: not narrowed,
 * so nothing is said; `[]`: every entry is ignored). No write part without a write tool. Null when there is nothing to say.
 */
export function agentFoldersLine(folders: AgentFolders, canWrite: boolean): string | null {
  const parts: string[] = [];
  const { read, write } = folders;
  if (read !== null) {
    parts.push(read.length > 0 ? `you read notes only in ${paths(read)}` : 'you can read no note, because none of the folders in your kinetic-read is open in this vault');
  }
  if (write !== null && canWrite) {
    parts.push(write.length > 0 ? `you create and change notes only in ${paths(write)}` : 'you can change no note, because none of the folders in your kinetic-write is writable in this vault');
  }
  return parts.length > 0 ? `Your folders: ${parts.join('; ')}${TAIL}` : null;
}
