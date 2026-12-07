#!/usr/bin/env node
// Helpers for .github/workflows/bump-review.yml. No dependencies: runs without `npm ci`.
//
//   node .github/scripts/bump-review.mjs evidence <out-dir>
//     Compares package-lock.json of HEAD^1 (the PR's base) and HEAD. When a watched
//     package changed version, writes the package diff, release notes and a summary to
//     <out-dir> and sets the step output `bumps=true`. Packages are downloaded with
//     `npm pack` and never installed; the extracted files are removed again, so only
//     the diffs and notes are left for the reviewer.
//
//   node .github/scripts/bump-review.mjs comment <out-file>
//     Turns the reviewer's JSON (env REVIEW) into the PR comment body.

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const WATCHED = ['@microsoft/copilot-sdk', 'obsidian'];
export const MARKER = '<!-- bump-review -->';
const RATINGS = ['none', 'check', 'action needed'];
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
const MAX_DIFF = 4_000_000;

export function findBumps(baseLock, headLock) {
  const versionIn = (lock, name) => lock.packages?.[`node_modules/${name}`]?.version;
  return WATCHED.flatMap((name) => {
    const from = versionIn(baseLock, name);
    const to = versionIn(headLock, name);
    if (!from || !to || from === to) return [];
    for (const v of [from, to]) {
      if (!VERSION.test(v)) throw new Error(`Unexpected version of ${name}: ${JSON.stringify(v)}`);
    }
    return [{ name, from, to }];
  });
}

function compare(a, b) {
  const [x, y] = [a, b].map((v) => VERSION.exec(v).slice(1, 4).map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Stable releases newer than `after`, up to `upTo` when given, oldest first. */
export function releasesBetween(releases, after, upTo) {
  return releases
    .map((r) => ({ version: String(r.tag_name).replace(/^v/, ''), body: r.body ?? '' }))
    .filter((r) => VERSION.test(r.version) && !r.version.includes('-'))
    .filter((r) => compare(r.version, after) > 0 && (!upTo || compare(r.version, upTo) <= 0))
    .sort((a, b) => compare(a.version, b.version));
}

export function cliVersionIn(text) {
  return /COPILOT_CLI_VERSION\s*=\s*["']([^"']+)["']/.exec(text)?.[1] ?? null;
}

/** The parts of a `git diff` that touch types, package.json or the pinned CLI version. */
export function typesOnly(diff) {
  return diff
    .split(/^(?=diff --git )/m)
    .filter((part) => /(\.d\.ts|\/package\.json|\/cliVersion\.js)$/.test(part.split('\n', 1)[0]))
    .join('');
}

export function commentBody(review) {
  const { rating, comment } = JSON.parse(review || '{}');
  if (!RATINGS.includes(rating) || typeof comment !== 'string') {
    throw new Error('The review has no valid rating and comment');
  }
  // The text is derived from third-party packages: never post a token, load an image
  // or notify someone from it.
  if (/sk-ant-/i.test(comment)) throw new Error('The review looks like it contains a token');
  const safe = comment
    .slice(0, 50_000)
    .replace(/!\[/g, '[')
    .replace(/<(?=\/?[a-z!])/gi, '&lt;')
    .replace(/(^|[^\w`/])@(?=[A-Za-z0-9])/g, '$1@​');
  return `${MARKER}\n## Dependency bump review: ${rating}\n\n${safe}\n\n---\n_Written by Claude from the package diff and release notes. It is advice, not a check: CI and the integration tests still decide._\n`;
}

function packageDiff({ name, from, to }) {
  const work = mkdtempSync(join(tmpdir(), 'bump-'));
  try {
    for (const [dir, version] of [['old', from], ['new', to]]) {
      mkdirSync(join(work, dir));
      const file = execFileSync('npm', ['pack', `${name}@${version}`, '--ignore-scripts', '--silent'], {
        cwd: work,
        encoding: 'utf8',
      }).trim();
      execFileSync('tar', ['-xzf', file, '-C', dir, '--strip-components=1'], { cwd: work });
    }
    const diff = spawnSync('git', ['diff', '--no-index', '--no-color', 'old', 'new'], {
      cwd: work,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
    if (diff.error || diff.status > 1) throw new Error(`git diff failed: ${diff.error ?? diff.stderr}`);
    const cli = ['old', 'new'].map((dir) => {
      const path = join(work, dir, 'dist', 'cliVersion.js');
      return existsSync(path) ? cliVersionIn(readFileSync(path, 'utf8')) : null;
    });
    return { diff: diff.stdout, cliFrom: cli[0], cliTo: cli[1] };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function releases(repo) {
  const headers = { accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const all = [];
  for (let page = 1; page <= 3; page++) {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error(`Release notes of ${repo}: HTTP ${res.status}`);
    all.push(...(await res.json()));
  }
  return all;
}

const notes = (list) => list.map((r) => `## ${r.version}\n\n${r.body}\n`).join('\n') || 'No release notes found.\n';

async function evidence(out) {
  const baseLock = JSON.parse(execFileSync('git', ['show', 'HEAD^1:package-lock.json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const headLock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const bumps = findBumps(baseLock, headLock);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `bumps=${bumps.length > 0}\n`);
  if (!bumps.length) return console.log(`No version change of ${WATCHED.join(' or ')}.`);

  mkdirSync(out, { recursive: true });
  const summary = ['# Version changes', ''];
  const write = (file, text) => {
    writeFileSync(join(out, file), text);
    summary.push(`- \`${out}/${file}\``);
  };
  for (const bump of bumps) {
    const slug = bump.name.split('/').pop();
    const { diff, cliFrom, cliTo } = packageDiff(bump);
    summary.push(`## ${bump.name} ${bump.from} → ${bump.to}`, '');
    write(`${slug}-types.diff`, typesOnly(diff).slice(0, MAX_DIFF));
    write(`${slug}-full.diff`, diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n[cut off]\n` : diff);
    if (bump.name === '@microsoft/copilot-sdk') {
      write(`${slug}-releases.md`, notes(releasesBetween(await releases('github/copilot-sdk'), bump.from, bump.to)));
      summary.push(`- Minimum Copilot CLI version: ${cliFrom ?? 'unknown'} → ${cliTo ?? 'unknown'}`);
      // Users install the CLI themselves, so everything after the old minimum counts.
      if (cliFrom) write('copilot-cli-releases.md', notes(releasesBetween(await releases('github/copilot-cli'), cliFrom)));
    }
    summary.push('');
  }
  writeFileSync(join(out, 'summary.md'), `${summary.join('\n')}\n`);
  console.log(summary.join('\n'));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, target] = process.argv.slice(2);
  if (command === 'evidence' && target) await evidence(target);
  else if (command === 'comment' && target) writeFileSync(target, commentBody(process.env.REVIEW));
  else {
    console.error('Usage: bump-review.mjs evidence <out-dir> | comment <out-file>');
    process.exit(1);
  }
}
