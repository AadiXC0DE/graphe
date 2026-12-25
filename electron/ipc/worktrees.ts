/** Making a worktree, landing it, and letting it go. */

import { app } from 'electron';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { chooseSetupFiles, installDependencies, installPlanAt } from '../../src/history/seeding';
import { Timeline } from '../../src/history/timeline';
import {
  blockingChanges,
  bringBack,
  bringBackWords,
  dropWorktree,
  holdsWork,
  landWorktree,
  sameRepository,
  sharedBase,
  worktreeWords,
} from '../../src/history/worktree';
import {
  CHANNEL,
  type OpenedProject,
  type Result,
  type SetupHere,
  type SetupState,
  type Trouble,
  type Where,
  whereIn,
  type WorktreePlan,
} from '../../src/lib/ipc';
import type { Workspace } from '../../src/projects/workspaces';
import { type WorkspaceFacts, workspaceWords } from '../../src/work/workspaces';
import { canonical } from '../services/workspace-registry';
import {
  checkoutEntryFor,
  childRepoFor,
  dependenciesIn,
  folderFor,
  installs,
  planForNewWorktree,
  putAwayCheckoutAt,
  putDownCopyConversation,
  reopenCheckout,
  runInstall,
  saveCheckouts,
  setupHereOf,
  stopCopyConversation,
} from '../shell/checkouts';
import { openedFrom, startInNewWorktree } from '../shell/conversations';
import { copiesOfProject } from '../shell/copies';
import { gitRun, gitRunHereFor, mergeTrouble, worktreeTrouble } from '../shell/git';
import { type Held, projectAt, stillWriting } from '../shell/projects';
import { checkoutForReview, reviewDiff, reviewRepo } from '../shell/review';
import {
  done,
  fail,
  NO_CHECKOUT_HERE,
  NOTHING_OPEN,
  NOTHING_TO_INSTALL,
  SEVERAL_PROJECTS,
} from '../shell/words';
import type { Handle } from './handle';

/**
 * Merge one conversation's copy into a target workspace and give the copy
 * back.
 *
 * Named apart from the handler because two presses reach it: the one in the
 * conversation that owns the copy, and the one on that copy's card in the
 * panel, which names a conversation that need not be in front. Both sides are
 * named in what it says, because "merge the worktree back" never told anybody
 * which folder the work would land in.
 */
async function landTheCopy(
  open: Workspace<Held>,
  where: Where,
  entry: { address: string; folder: string; branch: string },
): Promise<Result<null>> {
  // Reviews run in a pr worktree — they are read-only and must not be landed.
  if (entry.branch.startsWith('graphe/pr-')) {
    return fail({
      what: 'This is a pull request review checkout.',
      because: 'Reviews are read-only. Close the tab when you are done: it will be dropped, not merged into the project.',
      actionLabel: 'Got it',
    });
  }
  // Per-child when a repo is named: folder and timeline come from there.
  // A folder holding several projects has no folder-level history to land into
  // — unless where.repo names one child, then that child's timeline is used.
  // Must not use folderFor() or timelineFor() here: both prefer the checkout's
  // own folder (entry.folder), which would make bringBack(worktree, worktree)
  // and snapshot the worktree then delete it — landed files would sit
  // uncommitted with no restore point. Use the real project (or named child).
  const child = childRepoFor(open as unknown as Workspace<Held>, where);
  const repo = child?.path ?? open.path;
  const source = basename(entry.folder);
  const target = basename(repo);
  if (!existsSync(entry.folder)) return fail(mergeTrouble(source, target, worktreeWords.gone));
  // Checked before the conversation is put down: a folder holding another
  // repository is not this copy's work, and nothing may be moved into it.
  if (!(await sameRepository(gitRunHereFor(), repo, entry.folder))) {
    return fail(mergeTrouble(source, target, worktreeWords.otherRepo));
  }
  /* A destination with work of its own in it blocks the merge, and the files
     are named: a squash merge stages what it brings, and somebody told to
     "save your work first" has to go looking for which of it. */
  const blocked = await blockingChanges(gitRunHereFor(), repo);
  if (blocked.length > 0) {
    return fail(
      mergeTrouble(
        source,
        target,
        `${worktreeWords.dirtyAbout(blocked)} Nothing has been merged, and the copy is still there.`,
      ),
    );
  }
  let history: Timeline | null = null;
  if (child !== null) {
    const existing = open.held.childTimelines.get(child.path);
    if (existing !== undefined) {
      try {
        history = await existing;
      } catch {
        history = null;
      }
    } else {
      try {
        const created = Timeline.open(child.path);
        open.held.childTimelines.set(child.path, created);
        history = await created;
      } catch {
        history = null;
      }
    }
  } else {
    history = open.held.timeline;
  }
  if (history === null) return fail(SEVERAL_PROJECTS);
  await stopCopyConversation(open, entry.address);
  if ((await reopenCheckout(repo, entry)) === null) {
    return fail(mergeTrouble(source, target, worktreeWords.gone));
  }
  /* Work this copy has not saved is not on any branch, so git has nothing to
     merge. Either the copy's own saves are the whole of it and git's merge
     carries them, or the writing is still in the folder and the files are
     carried over as they are — never both, which would apply the same work
     twice and fight over the same paths. */
  const unsaved = await blockingChanges(gitRunHereFor(), entry.folder);
  if (unsaved.length > 0) {
    // Committed and uncommitted alike, diffed against where the copy started.
    const applied = await bringBack(gitRunHereFor(), repo, entry.folder);
    if (!applied.ok) return fail(mergeTrouble(source, target, applied.because));
    if (applied.value.conflicted.length > 0) {
      return fail(
        mergeTrouble(source, target, bringBackWords.heldBack(applied.value.conflicted)),
      );
    }
    const dropped = await dropWorktree(gitRunHereFor(), repo, entry.folder);
    if (!dropped.ok) return fail(mergeTrouble(source, target, dropped.because));
  } else {
    // All of it is on the branch, so this is git's own merge into the target
    // workspace: one commit as the person, and the copy given back with it.
    const landed = await landWorktree(gitRunHereFor(), repo, entry.folder);
    if (!landed.ok) {
      return fail(
        mergeTrouble(
          source,
          target,
          landed.paths === undefined
            ? landed.because
            : `${worktreeWords.dirtyAbout(landed.paths)} Nothing has been merged.`,
        ),
      );
    }
  }
  try {
    await history.snapshot({ boundary: 'turn-ended' });
  } catch (cause) {
    return fail(
      mergeTrouble(
        source,
        target,
        cause instanceof Error ? cause.message : 'The project could not be saved.',
      ),
    );
  }
  await putDownCopyConversation(open, entry.address);
  open.held.checkouts.delete(entry.address);
  await saveCheckouts(open.path, open.held).catch(() => undefined);
  return done(null);
}

/** The copy a card names. Read straight off the index rather than through the
 *  open conversations, so a card still works when its conversation is not. */
function copyNamed(
  open: Workspace<Held>,
  address: unknown,
): { address: string; folder: string; branch: string } | null {
  if (typeof address !== 'string' || address === '') return null;
  const one = open.held.checkouts.get(address);
  return one === undefined ? null : { address, folder: one.folder, branch: one.branch };
}

const HOLDS_WRITING: Trouble = {
  what: 'This copy is keeping its folder.',
  because: `${workspaceWords.holds} Land it, or open the conversation and deal with what is in it.`,
  actionLabel: 'Got it',
};

export function registerWorktrees(handle: Handle): void {
  /* One conversation, its own checkout. These run the front project's own git,
     so a technical user can keep parallel work in its own branch and merge it
     back — and the guards (never flatten a dirty checkout) are the same ones
     the parallel-session wiring will lean on. */

  /**
   * What a New worktree would make, before anybody commits to it.
   *
   * Read only: no folder, no branch and no counter is spent, so asking twice
   * gives the same answer and a dialog can be opened and closed for free.
   */
  handle<WorktreePlan>(CHANNEL.worktreePlan, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    return done(await planForNewWorktree(open));
  });

  /**
   * What this project carries into a checkout, and what one would still need.
   *
   * The same reading the plan carries, on its own so the flow can re-ask after
   * somebody changes their mind without planning a copy again.
   */
  handle<SetupHere>(CHANNEL.setupFiles, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    return done(await setupHereOf(open.path));
  });

  /**
   * Write down which files this project carries.
   *
   * Answered with the reading as it is now, so the flow draws what is true
   * rather than what it hoped, and a file somebody edited by hand between the
   * two is dropped rather than copied.
   */
  handle<SetupHere>(CHANNEL.setupChoose, async (_event, args) => {
    const [files] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const wanted = Array.isArray(files) ? files.filter((one) => typeof one === 'string') : [];
    try {
      await chooseSetupFiles(app.getPath('userData'), open.path, wanted);
    } catch {
      return fail({
        what: 'I could not write down which files to carry.',
        because: `Your choices are kept beside the rest of what this app remembers, and that file could not be written. The copy would otherwise carry the wrong files, so nothing has been made.`,
        actionLabel: 'Got it',
      });
    }
    return done(await setupHereOf(open.path));
  });

  /**
   * Install what this checkout needs.
   *
   * Its own operation rather than part of making a checkout: it takes minutes,
   * it fails for reasons that have nothing to do with git, and what it leaves
   * behind is an install rather than a copy. Where it got to is kept for
   * whoever asks next, and a checkout created a moment ago has not run it.
   */
  handle<SetupState>(CHANNEL.setupInstall, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const folder = folderFor(open, where);
    const plan = await installPlanAt(folder);
    if (plan === null) return fail(NOTHING_TO_INSTALL);
    const state = await installDependencies(runInstall, folder, plan, (one) => {
      installs.set(canonical(folder), one);
    });
    installs.set(canonical(folder), state);
    return done({ state, plan });
  });

  /** Where that install stands, for a window that was not there when it ran. */
  handle<SetupState>(CHANNEL.setupState, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const folder = folderFor(open, where);
    return done({ state: dependenciesIn(folder), plan: await installPlanAt(folder) });
  });

  /**
   * Make the copy, and start a conversation in it.
   *
   * The only thing in the app that makes a checkout without being asked to
   * bring one back, and it makes one because somebody pressed this.
   */
  handle<OpenedProject>(CHANNEL.worktreeNew, async (_event, args) => {
    const [base] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const started = await startInNewWorktree(open, {
      base: typeof base === 'string' && base.trim() !== '' ? base : null,
    });
    if (!started.ok) return started;
    return done(openedFrom(open, started.value));
  });

  handle<null>(CHANNEL.worktreeLand, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const entry = checkoutEntryFor(open, where);
    if (entry === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    return landTheCopy(open, where, entry);
  });

  handle<null>(CHANNEL.worktreeDrop, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    // The same rule as landing, and it matters more here: this one deletes.
    const entry = checkoutEntryFor(open, where);
    if (entry === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    const repo = (childRepoFor(open as unknown as Workspace<Held>, where)?.path ?? open.path);
    await stopCopyConversation(open, entry.address);
    await reopenCheckout(repo, entry);
    const dropped = await dropWorktree(gitRunHereFor(), repo, entry.folder);
    if (dropped.ok) {
      await putDownCopyConversation(open, entry.address);
      open.held.checkouts.delete(entry.address);
      await saveCheckouts(open.path, open.held).catch(() => undefined);
    }
    return dropped.ok ? done(null) : fail(worktreeTrouble(dropped.because));
  });

  handle<readonly WorkspaceFacts[]>(CHANNEL.checkouts, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return done<readonly WorkspaceFacts[]>([]);
    return done(await copiesOfProject(open));
  });

  /**
   * Put the project folder itself on that conversation's branch.
   *
   * A branch is only ever spread out in one place, so the copy is given back
   * first. A copy holding writing its branch does not carry keeps its folder,
   * and this says so rather than moving anything.
   */
  handle<readonly WorkspaceFacts[]>(CHANNEL.checkoutFront, async (_event, args) => {
    const [address] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const one = copyNamed(open, address);
    if (one === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    if (stillWriting(open.held)) {
      return fail({
        what: 'Not yet. This is still being written.',
        because: 'Let it finish, then bring that copy to the front.',
        actionLabel: 'Got it',
      });
    }
    if (existsSync(one.folder) && (await holdsWork(gitRunHereFor(), one.folder))) {
      return fail(HOLDS_WRITING);
    }
    const history = open.held.timeline;
    if (history === null) return fail(SEVERAL_PROJECTS);
    await history.snapshot({ boundary: 'before-going-back' }).catch(() => null);
    await putDownCopyConversation(open, one.address);
    await putAwayCheckoutAt(open.path, open.held, one.address);
    if (existsSync(one.folder)) return fail(HOLDS_WRITING);
    const switched = await gitRun(open.path, ['checkout', one.branch]);
    if (switched.code !== 0) {
      return fail({
        what: 'I could not move onto that line of work.',
        because: 'git refused the switch. Check that nothing here holds the files open.',
        actionLabel: 'Got it',
      });
    }
    return done(await copiesOfProject(open));
  });

  /** What one copy changed, against where it started. The same reading the
   *  review queue opens, so one change is never two different diffs. */
  handle<string>(CHANNEL.checkoutLook, async (_event, args) => {
    const [address] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof address !== 'string' || address === '') {
      return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    }
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, address);
    if (checkout === null) return fail(worktreeTrouble(worktreeWords.gone));
    const base = await sharedBase(gitRunHereFor(), checkout.folder, repo);
    return done(base === null ? '' : await reviewDiff(checkout.folder, base));
  });

  handle<readonly WorkspaceFacts[]>(CHANNEL.checkoutLand, async (_event, args) => {
    const [address] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const one = copyNamed(open, address);
    if (one === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    const landed = await landTheCopy(open, where, one);
    return landed.ok ? done(await copiesOfProject(open)) : fail(landed.trouble);
  });

  /**
   * Give one copy's folder back and keep its branch.
   *
   * This is the whole of what the card offers to remove: the folder. The branch
   * stays, and a copy holding writing no branch is carrying keeps its folder
   * too, so there is no press here that can lose work.
   */
  handle<readonly WorkspaceFacts[]>(CHANNEL.checkoutPutAway, async (_event, args) => {
    const [address] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const one = copyNamed(open, address);
    if (one === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    if (!existsSync(one.folder)) return done(await copiesOfProject(open));
    if (await holdsWork(gitRunHereFor(), one.folder)) return fail(HOLDS_WRITING);
    await putDownCopyConversation(open, one.address);
    await putAwayCheckoutAt(open.path, open.held, one.address);
    if (existsSync(one.folder)) return fail(HOLDS_WRITING);
    return done(await copiesOfProject(open));
  });
}
