// Where agent notes live and what they are called (custom-agents, design.md Q1 and Q5; ADR 0043).
// Pure path rules: no vault access.

/** The folder inside the Kinetic folder that holds agent notes. */
export const AGENTS_FOLDER = 'agents';

/** `<Kinetic folder>/agents`. */
export const agentsFolderOf = (folder: string): string => `${folder}/${AGENTS_FOLDER}`;

/**
 * Whether `path` is an agent note: a Markdown note (any case of `.md`) anywhere below `<folder>/agents/`.
 * `Kinetic/agents.md`, `Kinetic/agentsX/A.md`, other file types and notes outside the folder are not.
 */
export function isAgentPath(path: string, folder: string): boolean {
  const prefix = `${agentsFolderOf(folder)}/`;
  if (!path.startsWith(prefix)) return false;
  const rest = path.slice(prefix.length);
  return rest.length > '.md'.length && !rest.endsWith('/') && /\.md$/i.test(rest);
}

/**
 * The note's title as the agent's default name: the file name without `.md` and without a final `.agent`
 * (`Reviewer.agent.md` gives `Reviewer`). A name that would be empty keeps its `.agent`.
 */
export function agentTitleOf(path: string): string {
  const file = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  const without = file.replace(/\.agent$/i, '');
  return without === '' ? file : without;
}

/**
 * The path of a new agent note: `<folder>/agents/New agent.md`, else `New agent 1.md`, `New agent 2.md`, …
 * the first one `exists` does not name. `exists` decides what counts as taken (any case).
 */
export function newAgentNotePath(folder: string, exists: (path: string) => boolean): string {
  const base = agentsFolderOf(folder);
  let path = `${base}/New agent.md`;
  for (let n = 1; exists(path); n++) path = `${base}/New agent ${n}.md`;
  return path;
}
