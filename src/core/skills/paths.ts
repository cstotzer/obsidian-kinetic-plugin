// Where skill notes live and what they are called (vault-skills, design.md D1 and D2; ADR 0047). Pure path rules:
// no vault access.

/** The folder inside the Kinetic folder that holds skill notes. */
export const SKILLS_FOLDER = 'skills';

/** `<Kinetic folder>/skills`. */
export const skillsFolderOf = (folder: string): string => `${folder}/${SKILLS_FOLDER}`;

/** The path below `skills/` split in its parts, or null for a path outside the folder. */
function partsBelow(path: string, folder: string): string[] | null {
  const prefix = `${skillsFolderOf(folder)}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length).split('/') : null;
}

/**
 * Whether `path` is a skill note: a Markdown note (any case of `.md`) directly in `<folder>/skills/`, or a note
 * named `SKILL.md` (any case) in a folder directly in it. Other notes of a skill folder (`reference.md`,
 * scripts, deeper notes) are not.
 */
export function isSkillPath(path: string, folder: string): boolean {
  const parts = partsBelow(path, folder);
  if (!parts) return false;
  if (parts.length === 1) return parts[0]!.length > '.md'.length && /\.md$/i.test(parts[0]!);
  return parts.length === 2 && parts[0] !== '' && /^skill\.md$/i.test(parts[1]!);
}

/** The note's title as the skill's default name: the folder's name for `<name>/SKILL.md`, else the file name without `.md`. */
export function skillTitleOf(path: string): string {
  const parts = path.split('/');
  const file = parts[parts.length - 1]!;
  // A `SKILL.md` directly in `skills/` is a `<name>.md` note titled `SKILL`.
  if (/^skill\.md$/i.test(file) && parts.length >= 3 && parts[parts.length - 3] === SKILLS_FOLDER) return parts[parts.length - 2]!;
  return file.replace(/\.md$/i, '');
}

/**
 * The path of a new skill note: `<folder>/skills/New skill.md`, else `New skill 1.md`, `New skill 2.md`, …
 * the first one `exists` does not name. `exists` decides what counts as taken (any case).
 */
export function newSkillNotePath(folder: string, exists: (path: string) => boolean): string {
  const base = skillsFolderOf(folder);
  let path = `${base}/New skill.md`;
  for (let n = 1; exists(path); n++) path = `${base}/New skill ${n}.md`;
  return path;
}
