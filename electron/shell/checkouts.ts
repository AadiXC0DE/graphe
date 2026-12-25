/** The worktrees conversations work in: making one, finding one, putting one away. */

import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { type Checkout, readCheckoutIndex } from '../../src/history/checkouts';
import { renameTo } from '../../src/history/naming';
import {
  installPlanAt,
  readSetupChoices,
  type RunCommand,
  seedingCandidates,
} from '../../src/history/seeding';
import { Timeline } from '../../src/history/timeline';
import {
  branchNames,
  nextCheckoutName,
  putAwayWorktree,
  renameCheckoutBranch,
  reopenWorktree,
  type Rescue,
  worktreeWords,
} from '../../src/history/worktree';
import { writeAtomically } from '../../src/lib/atomic';
import type { SetupHere, Where, WorktreePlan } from '../../src/lib/ipc';
import { type Dependencies, dependenciesNotStarted, setupFilesIn } from '../../src/projects/setup';
import type { Workspace } from '../../src/projects/workspaces';
import { runHelper } from '../../src/share/run';
import { copiesFolder } from '../../src/work/copies';
import { type Rescued, rescuedCopies, rescueWords, writesAside } from '../../src/work/rescue';
import { childNamed, type DetectedRepo } from '../childRepos';
import { canonical } from '../services/workspace-registry';
import { gitRun, gitRunHereFor, headSha } from './git';
import { log } from './log';
import { preferencesNow } from './preferences';
import { conversationAt, type Held, putDown } from './projects';
import { projectIdFor, recordedFolderNow } from './registry';
import { send } from './window';

/** Where every project's conversations are kept. */
export function sessionsFolder(): string {
  return join(app.getPath('userData'), 'sessions');
}

/**
 * A name no live conversation is already using, and the folder it names.
 *
 * The deciding is in `nextCheckoutName`, where it can be tested without a disk;
 * this is only the two things it needs to know — what this project has already
 * handed out, and what an earlier sitting left behind.
 */
export function freshCheckout(held: Held, project: string): { name: string; folder: string } {
  const mine = new Set([...held.checkouts.values()].map((one) => one.folder));
  const chosen = nextCheckoutName(held.checkoutsMade, (name) => {
    const folder = join(worktreesFolder(project), name);
    return mine.has(folder) || existsSync(folder);
  });
  held.checkoutsMade = chosen.made;
  return { name: chosen.name, folder: join(worktreesFolder(project), chosen.name) };
}

/**
 * Name a conversation's branch after the first thing it was asked to do.
 *
 * A checkout is made before anybody has said anything, so its branch starts
 * neutral. The first request is the first subject there is, and the branch
 * takes it — once, and only while the branch is still one of ours, still on its
 * neutral name and tracking nothing anyone else can already fetch.
 */
export async function nameBranchAfter(
  open: Workspace<Held>,
  address: string,
  request: string,
): Promise<void> {
  const checkout = open.held.checkouts.get(address);
  if (checkout === undefined || checkout.named === true) return;
  if (preferencesNow?.all().nameConversations === false) return;
  const run = gitRunHereFor();
  const taken = await branchNames(run, open.path);
  const wanted = renameTo(checkout, request, (name) => taken.has(name));
  if (wanted === null) return;
  const renamed = await renameCheckoutBranch(run, checkout.folder, checkout.branch, wanted);
  // Marked either way. A refused rename is git saying the branch is not ours to
  // move, and asking again every turn is how a name starts wandering.
  open.held.checkouts.set(address, {
    ...checkout,
    ...(renamed ? { branch: wanted } : {}),
    named: true,
  });
  await saveCheckouts(open.path, open.held).catch(() => undefined);
}

/**
 * The checkout belonging to the conversation being asked about.
 *
 * Never "whichever one git lists first": with a second conversation open, or
 * background work in flight, that is somebody else's branch — and one of the two
 * callers deletes what it is given.
 */
export function checkoutEntryFor(
  open: Workspace<Held>,
  where: Where,
): { address: string; folder: string; branch: string } | null {
  // Only ever the conversation actually named. Left out, `conversationAt` hands
  // back whichever is in front — and one of the two callers deletes what it is
  // given, so a call that forgot to say which would delete somebody's work.
  if (where.conversation === undefined) return null;
  const found = conversationAt(open.held, where);
  if (found === null) return null;
  // `found.path` is the address the checkout was filed under. Not
  // `held.conversation`: that is null until the conversation's first write and
  // a transcript path afterwards, so it matches the key exactly never.
  const one = open.held.checkouts.get(found.path);
  return one === undefined ? null : { address: found.path, ...one };
}

/**
 * The child project a call names, in a folder that holds several.
 *
 * Matched against what was actually found on disk rather than joined onto the
 * folder, so a name off the wire can only ever be one of the projects already
 * there — there is no path arithmetic here to get wrong.
 */
export function childRepoFor(open: Workspace<Held>, where: Where): DetectedRepo | null {
  return childNamed(open.held.childRepos, where.repo);
}

/** The folder a call means, in the order it means them: a conversation's own
 *  copy, one of the projects inside a folder that holds several, the folder the
 *  registry wrote down for the conversation, then the folder itself.
 *
 * The registry is the part that stops a call about a conversation nobody has
 * open — put down, evicted, or asked about before it was resumed — from being
 * answered with whichever folder happens to be in front. */
export function folderFor(open: Workspace<Held>, where: Where): string {
  return (
    checkoutEntryFor(open, where)?.folder ??
    childRepoFor(open, where)?.path ??
    recordedFolderNow(open, where) ??
    open.path
  );
}

/** The saved work behind that folder. A child project's is opened the first
 *  time it is asked for and kept, so its versions are its own. */
export async function timelineFor(open: Workspace<Held>, where: Where): Promise<Timeline | null> {
  const entry = checkoutEntryFor(open, where);
  if (entry !== null) return Timeline.open(entry.folder);
  const child = childRepoFor(open, where);
  if (child === null) return open.held.timeline;
  // The promise, not the timeline: two calls arriving together would otherwise
  // both open one, and the second would replace the first.
  const already = open.held.childTimelines.get(child.path);
  if (already !== undefined) return already;
  const made = Timeline.open(child.path).catch((cause: unknown) => {
    open.held.childTimelines.delete(child.path);
    throw cause;
  });
  open.held.childTimelines.set(child.path, made);
  return made;
}

/**
 * Where this project's conversation checkouts live.
 *
 * Flattening every awkward character to a dash maps `/x/a-b`, `/x/a.b` and
 * `/x/a b` onto one folder, so two projects could share a root and one
 * conversation's checkout could land on another's. The shared derivation adds a
 * digest of the real path, which breaks the tie.
 *
 * A folder already there under the old name is still the one used: renaming it
 * would orphan work somebody has not taken in, which is the one thing this must
 * never do.
 */
export function worktreesFolder(project: string): string {
  const base = join(app.getPath('userData'), 'worktrees');
  const before = join(base, project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-'));
  if (existsSync(before)) return before;
  return copiesFolder(app.getPath('userData'), 'worktrees', project);
}

/** Carry a copy's own writing out before the copy is given back, and say where
 *  it went.
 *
 * Those files are in no save and no version, so this is the only copy of them —
 * and the folders holding them are named out loud, because the new root is not
 * where an earlier version put them and a path is the only way to the files.
 */
export function keepAside(project: string, projectId: string, whose: string): Rescue {
  const where: Rescued = { base: app.getPath('userData'), project, projectId };
  const rescue = writesAside(where, whose);
  return async (folder, files) => {
    if (!(await rescue(folder, files))) return false;
    const kept = await rescuedCopies(where, whose);
    log.line('info', 'writing set aside', { project, whose, files: files.length, kept });
    send(project, { type: 'notice', what: rescueWords.setAside(kept) });
    return true;
  };
}

/**
 * What a project carries into a checkout, and what one would still need.
 *
 * Read from disk every time rather than cached: the ticks are a person's and
 * can be changed in the flow, and the gitignored files change whenever somebody
 * edits `.gitignore`.
 */
export async function setupHereOf(project: string): Promise<SetupHere> {
  const chosen = setupFilesIn(await readSetupChoices(app.getPath('userData')), project);
  return {
    candidates: await seedingCandidates(gitRunHereFor(), project, chosen),
    plan: await installPlanAt(project),
  };
}

/** How far the install in each checkout has got, as this run knows it.
 *
 * In memory, deliberately: an install is a fact about a folder, and a "done"
 * read back from a file written before somebody emptied `node_modules` is worse
 * than not knowing. A fresh launch says "not yet", which is the cautious answer
 * and the one that gets checked again. */
export const installs = new Map<string, Dependencies>();

export function dependenciesIn(folder: string): Dependencies {
  return installs.get(canonical(folder)) ?? dependenciesNotStarted;
}

/** What installing runs, said in the shell's own terms: the same helper runner
 *  everything else goes through, and no credentials in what it says back. */
export const runInstall: RunCommand = async (command, args, options) => {
  const ran = await runHelper(command, args, {
    folder: options.folder,
    ...(options.patience === undefined ? {} : { patience: options.patience }),
  });
  return { code: ran.code, said: ran.said };
};

/**
 * What a New worktree would do here, read and not done.
 *
 * The folder it would use, the commit it would start from, and the files that
 * are changed here and would not come with it — a copy starts from a commit,
 * and somebody deciding whether to make one deserves to know that before it
 * exists rather than after.
 */
export async function planForNewWorktree(
  open: { path: string; held: Held },
): Promise<WorktreePlan> {
  const run = gitRunHereFor();
  // What the copy would be given and what it would still need, read even when
  // the copy cannot be made: it is the same answer either way, and it costs one
  // git command that the folder listing already paid for.
  const setup = await setupHereOf(open.path);
  const empty: Pick<WorktreePlan, 'folder' | 'baseBranch' | 'baseSha' | 'leftBehind'> = {
    folder: '',
    baseBranch: null,
    baseSha: null,
    leftBehind: [],
  };
  const inside = await run(['rev-parse', '--is-inside-work-tree'], { cwd: open.path }).catch(
    () => null,
  );
  if (inside === null || inside.code !== 0) {
    return { ...empty, setup, possible: false, because: worktreeWords.notRepo };
  }
  const sha = await headSha(open.path);
  if (sha === null) {
    return {
      ...empty,
      setup,
      possible: false,
      because: 'This repository has nothing committed yet, so a copy would have nowhere to start from.',
    };
  }
  const named = await gitRun(open.path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
  const branch = (named?.out ?? '').trim();
  const status = await gitRun(open.path, ['status', '--porcelain']).catch(() => null);
  const leftBehind = (status?.out ?? '')
    .split('\n')
    .map((line) => line.slice(3).trim())
    .filter((one) => one !== '')
    .slice(0, 50);
  return {
    possible: true,
    because: null,
    folder: freshCheckoutName(open.held, open.path),
    baseBranch: branch === '' || branch === 'HEAD' ? null : branch,
    baseSha: sha,
    leftBehind,
    setup,
  };
}

/** The folder a new checkout would get, without spending the counter that
 *  names it: a plan is not a decision. */
function freshCheckoutName(held: Held, project: string): string {
  const chosen = nextCheckoutName(
    held.checkoutsMade,
    (name) => existsSync(join(worktreesFolder(project), name)),
  );
  return join(worktreesFolder(project), chosen.name);
}

/** The address→checkout ownership survives an app restart. Without this, the
 * transcript comes back but its isolated files become an anonymous folder and
 * the resumed agent starts changing the main project instead. One file per
 * project avoids cross-project write races. */
export function checkoutIndexFile(project: string): string {
  const key = createHash('sha256').update(resolve(project)).digest('hex');
  return join(app.getPath('userData'), 'conversation-checkouts', `${key}.json`);
}

export async function readCheckouts(project: string): Promise<Map<string, Checkout>> {
  try {
    const parsed = JSON.parse(await readFile(checkoutIndexFile(project), 'utf8')) as unknown;
    const root = `${resolve(worktreesFolder(project))}${sep}`;
    // A folder not on disk is a checkout put away, not a lost one. Dropping it
    // here would hand the conversation a fresh branch and orphan its work.
    return readCheckoutIndex(parsed, (folder) => resolve(folder).startsWith(root));
  } catch {
    return new Map();
  }
}

export async function saveCheckouts(project: string, held: Held): Promise<void> {
  const file = checkoutIndexFile(project);
  await mkdir(dirname(file), { recursive: true });
  const rows = Object.fromEntries([...held.checkouts]);
  // Beside it and moved into place: a half-written index orphans every
  // checkout of the project, and there is nothing left that knows where the
  // work was.
  await writeAtomically(file, JSON.stringify(rows));
}

/** Put a conversation's checkout away, and remember where it went. Quiet: a
 *  checkout still holding work simply stays. */
export async function putAwayCheckoutAt(project: string, held: Held, address: string): Promise<void> {
  const one = held.checkouts.get(address);
  if (one === undefined || !existsSync(one.folder)) return;
  const away = await putAwayWorktree(gitRunHereFor(), project, one.folder, {
    rescue: keepAside(project, await projectIdFor(project), basename(one.folder)),
  }).catch(() => ({ put: false }));
  if (!away.put) return;
  await saveCheckouts(project, held).catch(() => undefined);
}

/** Spread a checkout back out if it was put away. Null when its work is gone,
 *  so the caller can start the conversation somewhere rather than not at all. */
export async function reopenCheckout(
  project: string,
  one: Checkout,
): Promise<Checkout | null> {
  if (existsSync(one.folder)) return one;
  const back = await reopenWorktree(gitRunHereFor(), project, one.branch, one.folder).catch(
    () => null,
  );
  return back !== null && back.ok ? one : null;
}

/**
 * Keep the durable checkout row on the branch the agent actually selected.
 *
 * Branches can be changed by the panel or by `git switch` in the agent's shell.
 * The row is what recreates a put-away checkout, so stale metadata is not merely
 * stale UI: it would reopen the conversation on the wrong work.
 */
export async function syncCheckoutBranch(project: string, held: Held, address: string): Promise<void> {
  const one = held.checkouts.get(address);
  if (one === undefined || !existsSync(one.folder)) return;
  const found = await gitRun(one.folder, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
  const branch = found?.code === 0 ? (found.out ?? '').trim() : '';
  if (branch === '' || branch === 'HEAD' || branch === one.branch) return;
  one.branch = branch;
  await saveCheckouts(project, held).catch(() => undefined);
}

/**
 * Put down the conversation that lives in a copy, before the copy goes.
 *
 * Its session is rooted in that folder: left open, the next thing it was
 * asked to do would run somewhere that no longer exists. The same order the
 * board uses when it throws a piece of work away — stop first, delete after.
 */
export async function putDownCopyConversation(open: Workspace<Held>, address: string): Promise<void> {
  const found = open.held.sessions.open.find((one) => one.path === address);
  if (found === undefined) return;
  open.held.suppressCarry.add(address);
  try {
    await found.held.stop().catch(() => undefined);
    putDown(open.held, address);
  } finally {
    open.held.suppressCarry.delete(address);
  }
}

/** Stop writes before touching a copy, while retaining the session until the
 *  destructive operation has actually succeeded. A failed merge/drop must
 *  leave its conversation reopenable beside the still-owned checkout. */
export async function stopCopyConversation(open: Workspace<Held>, address: string): Promise<void> {
  const found = open.held.sessions.open.find((one) => one.path === address);
  if (found === undefined) return;
  open.held.suppressCarry.add(address);
  try {
    await found.held.stop().catch(() => undefined);
  } finally {
    open.held.suppressCarry.delete(address);
  }
}
