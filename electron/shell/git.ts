/** What git says about a folder. */

import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { artifactsAmong } from '../../src/design/artifacts';
import { Timeline, type Version } from '../../src/history/timeline';
import type { RunGit } from '../../src/history/worktree';
import { parseBranches } from '../../src/lib/branches';
import { parseGitStatus, parseNumstat } from '../../src/lib/gitstatus';
import type {
  Artifact,
  GitBranch,
  GitSnapshot,
  RepoOverview,
  SavedVersion,
  Trouble,
} from '../../src/lib/ipc';
import type { Serving } from '../../src/preview/serve';
import type { DetectedRepo } from '../childRepos';
import { execFileAsync } from './launch';

/** What the window is told about a version. */
function asSaved(version: Version, currentId: string | null): SavedVersion {
  return {
    id: version.id,
    shortId: version.shortId,
    at: version.at,
    title: version.title,
    by: version.by,
    named: version.named,
    current: version.id === currentId,
    parents: version.parents,
    refs: version.refs,
    wentBackTo: version.wentBackTo,
  };
}

/** The whole timeline of the project in front, newest first. No project open is
 *  an empty list rather than a failure: the rail simply has nothing to draw, and
 *  a card saying so would be a card about us. */
export async function versionsOf(timeline: Timeline | null): Promise<readonly SavedVersion[]> {
  // A folder holding several projects has no folder-level history to list;
  // empty is the true answer, and the rail draws nothing.
  if (timeline === null) return [];
  const [versions, current] = await Promise.all([timeline.versions(), timeline.currentVersion()]);
  return versions.map((version) => asSaved(version, current?.id ?? null));
}

/**
 * The folder's saved state, in the window's words.
 *
 * The overview panel lives or dies on this being a folder fact, not a process
 * fact: a folder that is not a repository, or a machine without git, is "git:
 * null" — a fact about the folder, shown as an empty history rather than a
 * failure. Read with a short timeout so a folder that will not answer (a
 * network drive, a locked machine) costs the panel the section, not the window.
 */
/** A git runner, for the worktree work. The working directory comes with each call. */
export function gitRunHereFor(): RunGit {
  return (args, options) => gitRun(options.cwd, args);
}

/** Run git in a folder and say whether it worked, with what it said. */
export async function gitRun(cwd: string, args: string[]): Promise<{ code: number; out?: string; err?: string }> {
  try {
    const made = await execFileAsync('git', args, { cwd, encoding: 'utf8' });
    return { code: 0, out: made.stdout };
  } catch (cause) {
    const failed = cause as { code?: number; stdout?: string; stderr?: string };
    // `out` stays empty: a caller reading a failure's output as an answer is a bug.
    return {
      code: typeof failed.code === 'number' ? failed.code : 1,
      out: '',
      err: `${failed.stdout ?? ''}${failed.stderr ?? ''}`,
    };
  }
}

/** A mistake to hold the window by, in the shape a reading makes. */
export function worktreeTrouble(because: string): Trouble {
  return { what: 'This conversation needs its own checkout.', because, actionLabel: 'Got it' };
}

/** A refused merge, with both sides named. The two workspaces are the whole
 *  point of the action, and neither was ever said out loud. */
export function mergeTrouble(copy: string, target: string, because: string): Trouble {
  return { what: `I could not merge ${copy} into ${target}.`, because, actionLabel: 'Got it' };
}

export function readGitStatus(cwd: string): Promise<GitSnapshot | null> {
  return new Promise((resolve) => {
    const child = spawn('git', ['status', '--porcelain=v2', '--branch'], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    // stderr is drained and thrown away: a folder that is not a repository
    // answers on the exit code, and the error text belongs to git, not to the
    // window.
    child.stderr.setEncoding('utf8');
    child.stderr.resume();
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(null);
    }, 4000);
    child.on('error', () => {
      clearTimeout(timeout);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        resolve(null);
        return;
      }
      resolve(parseGitStatus(out));
    });
  });
}

/**
 * A status with its line totals filled in.
 *
 * Two calls rather than one, because git's porcelain format carries no line
 * counts and "3 files" and "+734 −7" answer two different questions. A folder
 * with nothing changed skips the second call entirely.
 */
export async function readGitStatusWithLines(cwd: string): Promise<GitSnapshot | null> {
  const git = await readGitStatus(cwd);
  if (git === null || !git.dirty) return git;
  const counted = await gitRun(cwd, ['diff', '--numstat', 'HEAD']);
  if (counted.code !== 0 || counted.out === undefined) return git;
  return { ...git, ...parseNumstat(counted.out) };
}

/** Every line of work the project keeps, from git's own listing. The format
 *  stays on one line per branch with NUL separators, so a branch name or a
 *  message that contains spaces cannot break the parse. */
export async function readBranches(cwd: string): Promise<readonly GitBranch[]> {
  const FORMAT = '%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(objectname:short)%00%(subject)';
  const [refs, head] = await Promise.all([
    gitRun(cwd, ['for-each-ref', `--format=${FORMAT}`, 'refs/heads']),
    gitRun(cwd, ['symbolic-ref', '--short', 'HEAD']),
  ]);
  if (refs.code !== 0 || refs.out === undefined) return [];
  const current = head.code === 0 && head.out !== undefined ? head.out.trim() : null;
  return parseBranches(refs.out, current);
}

/** One child project's saved-state summary, read in its own folder. Null when
 *  the child is not a repository after all — folders move. */
export async function readRepoOverview(one: DetectedRepo): Promise<RepoOverview | null> {
  const git = await readGitStatus(one.path);
  if (git === null) return null;
  return { name: one.rel, path: one.path, git: { ...git, branches: await readBranches(one.path) } };
}

/**
 * The things a turn made that are in this folder.
 *
 * A relative path is spelled from the folder the agent was working in, so it is
 * read from the folder this answer is about. A file that is not there — one
 * written in another conversation's copy, or in the project while this chat
 * works in its own checkout — is not this panel's to show, and is left out
 * rather than offered as something it never wrote.
 */
export async function artifactsIn(folder: string, files: Iterable<string>): Promise<readonly Artifact[]> {
  const made = artifactsAmong([...files]);
  const there = await Promise.all(
    made.map(async (one) => {
      const found = await stat(resolve(folder, one.path)).catch(() => null);
      return found !== null && found.isFile() ? one : null;
    }),
  );
  return there.filter((one): one is Artifact => one !== null);
}

/**
 * The preview address a panel may show for the folder it is about.
 *
 * Nothing served there is nothing to show: a preview of another conversation's
 * own copy, or of some other project, is not this panel's page to open. A folder
 * that holds several projects is the one case where the answer is not the
 * folder's own: the repositories it names below are where a preview of it can be
 * served from, and each of those is identified by name.
 */
export function previewForPanel(
  serving: Serving | null,
  folder: string,
  named: readonly RepoOverview[] | undefined,
): string | null {
  if (serving === null) return null;
  if (serving.folder === folder) return serving.address;
  return (named ?? []).some((one) => one.path === serving.folder) ? serving.address : null;
}

/** What the agent is told about a folder holding several projects: the names,
 *  and where each one stands, because a command run from the parent lands in
 *  no repository at all and the agent has no other way of knowing that. */
export async function childRepoNotes(children: readonly DetectedRepo[]): Promise<readonly string[]> {
  const parts = await Promise.all(
    children.map(async (one) => {
      const git = await readGitStatus(one.path);
      return git?.branch == null ? one.rel : `${one.rel} (on "${git.branch}")`;
    }),
  );
  return [
    `This folder itself is not a repository. It holds ${parts.length} projects beside each other: ${parts.join(', ')}.`,
    'Run git and package commands inside the project folder they belong to, for example `git -C backend status`, never from this folder.',
  ];
}

/** The commit a checkout is being made from, written down so the copy can say
 *  what it started at even after the branch has moved on. */
export async function headSha(folder: string): Promise<string | null> {
  const found = await gitRun(folder, ['rev-parse', 'HEAD']).catch(() => null);
  const sha = found?.code === 0 ? (found.out ?? '').trim() : '';
  return sha === '' ? null : sha;
}

/** The commit a copy's branch and the project last had in common. Asked of the
 *  branch rather than the folder, so a copy already given back still counts. */
export async function baseOfBranch(repo: string, branch: string): Promise<string | null> {
  const { code, out } = await gitRun(repo, ['merge-base', branch, 'HEAD']);
  const found = (out ?? '').trim();
  return code === 0 && found !== '' ? found : null;
}

/** `git merge-file`, keeping what it printed.
 *
 * It exits with the number of clashes it left in, so a non-zero code here is
 * the ordinary answer rather than a failure — and the merged text with the
 * markers in it is on stdout either way. The shared runner throws that away.
 */
export async function mergeFileText(cwd: string, args: string[]): Promise<string | null> {
  try {
    const made = await execFileAsync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    return made.stdout;
  } catch (cause) {
    const failed = cause as { stdout?: string; code?: number };
    if (typeof failed.stdout !== 'string') return null;
    return typeof failed.code === 'number' && failed.code >= 0 ? failed.stdout : null;
  }
}
