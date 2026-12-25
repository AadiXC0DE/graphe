/** Every copy this app has made: a card each, and the sweep of the ones left behind. */

import { app } from 'electron';
import { existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { holdsWork, sweepCheckouts } from '../../src/history/worktree';
import { parseNumstat } from '../../src/lib/gitstatus';
import type { Workspace } from '../../src/projects/workspaces';
import { keyOf } from '../../src/work/owner';
import type { FileTally } from '../../src/work/reviewqueue';
import type { Sweepable } from '../../src/work/storage';
import type { WorkspaceFacts } from '../../src/work/workspaces';
import { keepAside, sessionsFolder, worktreesFolder } from './checkouts';
import { askingSomebody } from './continuations';
import { liveWriters } from './folder-line';
import { baseOfBranch, gitRun, gitRunHereFor, readGitStatus } from './git';
import { rememberedProjects } from './preferences';
import type { Held } from './projects';
import { projectIdFor } from './registry';
import { talliesFor } from './review';

/** Every checkout left spread out on disk when the app last went away. What a
 *  conversation owns is its branch, and the index keeps that, so one somebody
 *  returns to is spread out again. A folder holding work, and one somebody is
 *  writing in this minute, are both left alone. */
export async function sweepStrayCheckouts(): Promise<number> {
  const projects = await rememberedProjects().catch(() => []);
  let given = 0;
  for (const project of projects) {
    const root = worktreesFolder(project.path);
    if (!existsSync(root)) continue;
    // The project itself is gone. Nothing here can be opened again and there is
    // no repository left to ask about it, so the folder is all there is to give
    // back — unless another project answers to the same folder, in which case
    // what is in it is still somebody's.
    if (!existsSync(project.path)) {
      const alsoHere = projects.some(
        (other) => other.path !== project.path && worktreesFolder(other.path) === root,
      );
      if (!alsoHere) await rm(root, { recursive: true, force: true }).catch(() => undefined);
      continue;
    }
    const found = await readdir(root, { withFileTypes: true }).catch(() => []);
    const folders = found.filter((one) => one.isDirectory()).map((one) => join(root, one.name));
    if (folders.length === 0) continue;
    const projectId = await projectIdFor(project.path);
    const live = await liveWriters();
    const released = await sweepCheckouts(gitRunHereFor(), project.path, folders, {
      // Never a folder somebody is writing in, whatever its age: a run holds
      // its folder from the first tool to the last, and what it has written is
      // in no save and no version.
      inUse: (folder) => live.who(folder) !== null,
      rescue: (folder, files) => keepAside(project.path, projectId, basename(folder))(folder, files),
      /* A copy whose branch already landed and that nothing has touched in a
         fortnight is what a gigabyte of `node_modules` is sitting in. Never
         one holding work, which `sweepCheckouts` checks first. */
      settledAfter: {
        days: SETTLED_DAYS,
        base: 'HEAD',
        touched: async (folder) => (await stat(folder).catch(() => null))?.mtimeMs ?? null,
      },
    }).catch(() => []);
    given += released.length;
  }
  return given;
}

type CopyTally = { changed: number; added: number; removed: number };

const NOTHING_TALLIED: CopyTally = { changed: 0, added: 0, removed: 0 };

function tallyOf(files: readonly FileTally[]): CopyTally {
  return files.reduce<CopyTally>(
    (sum, one) => ({
      changed: sum.changed + 1,
      added: sum.added + one.added,
      removed: sum.removed + one.removed,
    }),
    NOTHING_TALLIED,
  );
}

/** What a copy whose folder has been given back is holding. The branch is all
 *  that is left of it, so the branch is what gets counted. */
async function tallyOnBranch(repo: string, base: string, branch: string): Promise<CopyTally> {
  const counted = await gitRun(repo, ['diff', '--numstat', '--no-renames', base, branch]);
  if (counted.code !== 0) return NOTHING_TALLIED;
  const rows = (counted.out ?? '').split('\n').filter((line) => line.trim() !== '');
  return { changed: rows.length, ...parseNumstat(counted.out ?? '') };
}

/** Whether this copy's branch has already arrived in the line the project is
 *  on. A branch that has committed nothing of its own sits exactly where it
 *  started, and reading that as landed hides a copy somebody is working in. */
async function alreadyLanded(repo: string, branch: string, base: string | null): Promise<boolean> {
  if (base === null) return false;
  const tip = await gitRun(repo, ['rev-parse', branch]);
  if (tip.code !== 0 || (tip.out ?? '').trim() === base) return false;
  const { code } = await gitRun(repo, ['merge-base', '--is-ancestor', branch, 'HEAD']);
  return code === 0;
}

/** When this copy last moved: the newest of what its branch carries and what
 *  its folder was last written in. Zero where git can say neither. */
async function lastMoved(repo: string, branch: string, folder: string | null): Promise<number> {
  const tip = await gitRun(repo, ['log', '-1', '--format=%ct', branch]);
  const at = tip.code === 0 ? Number.parseInt((tip.out ?? '').trim(), 10) * 1000 : 0;
  const written = folder === null ? 0 : ((await stat(folder).catch(() => null))?.mtimeMs ?? 0);
  return Math.max(Number.isFinite(at) ? at : 0, written);
}

/**
 * Every conversation with a copy of this project, as the facts one card is made
 * of. The cards themselves are `cardsFrom`, in the window, where the ordering
 * and the words live.
 *
 * A copy that has been given back is still a card. Its work is on its branch,
 * and leaving it out is how somebody decides a conversation's work has gone.
 */
export async function copiesOfProject(open: Workspace<Held>): Promise<readonly WorkspaceFacts[]> {
  const repo = open.path;
  const git = await readGitStatus(repo);
  const on = git?.branch ?? 'the project';
  const facts: WorkspaceFacts[] = [];
  for (const [address, one] of open.held.checkouts) {
    const here = existsSync(one.folder);
    const base = await baseOfBranch(repo, one.branch);
    const tally =
      base === null
        ? NOTHING_TALLIED
        : here
          ? tallyOf(await talliesFor(one.folder, base))
          : await tallyOnBranch(repo, base, one.branch);
    const session = open.held.sessions.find(address);
    facts.push({
      address,
      title: session?.name ?? '',
      branch: one.branch,
      base: on,
      changed: tally.changed,
      added: tally.added,
      removed: tally.removed,
      lastAt: await lastMoved(repo, one.branch, here ? one.folder : null),
      cost: null,
      run: askingSomebody.has(keyOf(repo, address))
        ? 'asking'
        : session?.held.working === true
          ? 'running'
          : 'settled',
      landed: await alreadyLanded(repo, one.branch, base),
      away: !here,
      holdsWork: here && (await holdsWork(gitRunHereFor(), one.folder)),
    });
  }
  return facts;
}

/** And how long a copy whose branch has already landed is. */
const SETTLED_DAYS = 14;

/**
 * Everything under the app's own folder that could be swept, and whether it is
 * holding work.
 *
 * Nothing pruned this before: on the machine this was written on the folder had
 * grown to 3.4 GB — worktrees 1.7, board copies 1.5 — and the only sweep that
 * existed removed checkouts of projects that no longer exist. A checkout with
 * unlanded work in it is never swept, whatever its age.
 */
export async function whatIsLyingAround(): Promise<readonly Sweepable[]> {
  const userData = app.getPath('userData');
  const live = await liveWriters();
  const all: Sweepable[] = [];
  const walk = async (folder: string, kind: Sweepable['kind']): Promise<void> => {
    const names = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const one of names) {
      const path = join(folder, one.name);
      const when = await stat(path).catch(() => null);
      if (when === null) continue;
      all.push({
        path,
        kind,
        at: when.mtimeMs,
        holdsWork: await holdsWorkIn(path, kind),
        // A folder with a run writing in it is not finished with, whatever its
        // age: what it is making is in no save and no version.
        inUse: live.who(path),
      });
    }
  };
  // Worktrees are two deep — one folder per project, one per conversation.
  const projects = await readdir(join(userData, 'worktrees'), { withFileTypes: true }).catch(
    () => [],
  );
  for (const one of projects) {
    if (one.isDirectory()) await walk(join(join(userData, 'worktrees'), one.name), 'checkout');
  }
  await walk(join(userData, 'copies'), 'copy');
  await walk(join(userData, 'kept-aside'), 'kept-aside');
  await walk(sessionsFolder(), 'transcript');
  await walk(join(userData, 'builds'), 'build');
  return all;
}

/** Whether anything under this folder is work nobody has taken in yet. Asked of
 *  git for a checkout; a copy or a kept-aside folder is work by definition
 *  until somebody has looked at it. */
async function holdsWorkIn(path: string, kind: Sweepable['kind']): Promise<boolean> {
  if (kind === 'transcript' || kind === 'build') return false;
  if (kind === 'kept-aside') return true;
  if (!existsSync(join(path, '.git'))) return false;
  const ran = await gitRunHereFor()(['status', '--porcelain'], { cwd: path }).catch(() => null);
  return ran !== null && ran.code === 0 && (ran.out ?? '').trim() !== '';
}
