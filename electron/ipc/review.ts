/** Deciding about finished work. */

import type { PictureNames, PictureSides } from '../../src/diff/pictures';
import { pictureSides } from '../../src/history/pictures';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { conflictWords, readConflict } from '../../src/diff/conflict';
import {
  beforeBringingWorkIn,
  bringBack,
  type Landing as HowItLands,
  landingWords,
  landWorktree,
  sharedBase,
  uncommittedWork,
} from '../../src/history/worktree';
import { writeAtomically } from '../../src/lib/atomic';
import {
  CHANNEL,
  type ReviewClash,
  type ReviewDecided,
  type ReviewEntry,
  type ReviewOpened,
  whereIn,
} from '../../src/lib/ipc';
import {
  chooseFile,
  decide,
  filesToTake,
  landsAsOneCommit,
  markRead,
  reviewWords,
  staleDecision,
  withoutEntry,
} from '../../src/work/reviewqueue';
import { diffKey } from '../services/readings';
import {
  putDownCopyConversation,
  saveCheckouts,
  stopCopyConversation,
  timelineFor,
  folderFor,
} from '../shell/checkouts';
import { gitRun, gitRunHereFor, mergeFileText, mergeTrouble, worktreeTrouble } from '../shell/git';
import { ghOpenPr } from '../shell/github';
import { projectAt } from '../shell/projects';
import {
  checkoutForReview,
  insideProject,
  isFileVerdict,
  isReviewVerdict,
  reviewDiff,
  reviewDiffReadings,
  reviewRepo,
  reviewRows,
  reviewSnapshotOf,
  saveReviewQueue,
  staleTrouble,
} from '../shell/review';
import { done, fail, NO_SUCH_ENTRY, NOTHING_OPEN, REVIEW_WORK_GONE } from '../shell/words';
import type { Handle } from './handle';

export function registerReview(handle: Handle): void {
  handle<PictureSides>(CHANNEL.diffPictures, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const { path, before, after } = (args[0] ?? {}) as Partial<Record<keyof PictureNames, unknown>>;
    if (typeof path !== 'string') return fail(NO_SUCH_ENTRY);
    const name = (one: unknown): string | null => (typeof one === 'string' ? one : null);
    return done(await pictureSides(folderFor(open, where), { path, before: name(before), after: name(after) }));
  });

  handle<readonly ReviewEntry[]>(CHANNEL.reviewQueue, (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return Promise.resolve(done<readonly ReviewEntry[]>([]));
    return Promise.resolve(done(reviewRows(open.held)));
  });

  /** Open one to read it. Opening is reading, and reading is not agreeing: the
   *  entry stops counting as waiting and nothing else about it changes. */
  handle<ReviewOpened>(CHANNEL.reviewOpen, async (_event, args) => {
    const [id] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string') return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);

    open.held.review = markRead(open.held.review, id);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);

    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, entry.address);
    if (checkout === null) return done({ entries: reviewRows(open.held), diff: '', revision: null, changed: false });
    const base = await sharedBase(gitRunHereFor(), checkout.folder, repo);
    if (base === null) {
      return done({ entries: reviewRows(open.held), diff: '', revision: null, changed: false });
    }
    /* What this diff is of, read the same way a decision is checked: the copy's
       revision and its working tree together, since a copy's work is usually
       uncommitted. A second look at the same entry compares, and one that has
       moved is reported as moved rather than drawn as the change somebody
       already read. */
    const now = await reviewSnapshotOf(checkout.folder, repo);
    const diff = await reviewDiff(checkout.folder, base);
    if (now === null) {
      return done({ entries: reviewRows(open.held), diff, revision: null, changed: false });
    }
    const read = reviewDiffReadings.note(diffKey(checkout.folder, base), now.source);
    return done({
      entries: reviewRows(open.held),
      diff,
      revision: now.source,
      changed: read.changed && entry.snapshot !== undefined && entry.snapshot.source !== now.source,
    });
  });

  handle<readonly ReviewEntry[]>(CHANNEL.reviewChoose, async (_event, args) => {
    const [id, path, choice] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || typeof path !== 'string') return fail(NO_SUCH_ENTRY);
    if (choice !== null && !isFileVerdict(choice)) return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);
    // Deciding one file is deciding about the files that were read, so the same
    // check as the whole entry's: a tick against a state that has moved is not
    // an answer about what is there now.
    if (choice !== null) {
      const repo = reviewRepo(open, where);
      const checkout = await checkoutForReview(repo, open.held, entry.address);
      if (checkout === null) return fail(REVIEW_WORK_GONE);
      const now = await reviewSnapshotOf(checkout.folder, repo);
      if (staleDecision(entry, now)) return fail(await staleTrouble(open, entry, now));
    }
    open.held.review = chooseFile(open.held.review, id, path, choice);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done(reviewRows(open.held));
  });

  /**
   * Answer a whole entry, and carry whatever it says to carry.
   *
   * The files arrive uncommitted, which is what makes a review reversible: a
   * version is put down first, so the moment before somebody's folder changed
   * is one press away. A file this folder has also changed is left exactly as
   * it is and named back, for the resolver to settle place by place.
   */
  handle<ReviewDecided>(CHANNEL.reviewDecide, async (_event, args) => {
    const [id, verdict] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || !isReviewVerdict(verdict)) return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);

    const repo = reviewRepo(open, where);
    const taking = filesToTake(entry, verdict);
    let clashes: readonly string[] = [];
    if (taking.length > 0) {
      const checkout = await checkoutForReview(repo, open.held, entry.address);
      if (checkout === null) return fail(REVIEW_WORK_GONE);
      /* The files somebody agreed to are the files they were shown. Read again
         here, and refuse when either side has moved since: carrying a decision
         out against a state nobody saw is how the wrong version wins. */
      const now = await reviewSnapshotOf(checkout.folder, repo);
      if (staleDecision(entry, now)) return fail(await staleTrouble(open, entry, now));
      await (await timelineFor(open, { ...where, conversation: undefined }))
        ?.snapshot({ name: beforeBringingWorkIn, boundary: 'turn-ended' })
        .catch(() => undefined);
      const carried = await bringBack(gitRunHereFor(), repo, checkout.folder, taking);
      if (!carried.ok) return fail(worktreeTrouble(carried.because));
      clashes = carried.value.conflicted;
    }

    const after = decide(open.held.review, id, verdict);
    open.held.review = after.entries;
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done({
      entries: reviewRows(open.held),
      did: clashes.length === 0 ? after.did : `${after.did} ${reviewWords.clashed(clashes)}`,
      clashes,
      address: entry.address,
    });
  });

  /**
   * The same yes, committed.
   *
   * One commit as the person, with their hooks and their signing, unless they
   * asked for the conversation's own saves. Once any file is held back there is
   * no branch to bring across, only a subset of one, so a partial landing is
   * always the single commit and says so on the control.
   */
  handle<ReviewDecided>(CHANNEL.reviewLand, async (_event, args) => {
    const [id, asked] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string') return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, entry.address);
    if (checkout === null) return fail(REVIEW_WORK_GONE);
    // Landed against the state it was reviewed at, or not at all: a branch
    // merged after the copy moved on carries work nobody agreed to.
    const now = await reviewSnapshotOf(checkout.folder, repo);
    if (staleDecision(entry, now)) return fail(await staleTrouble(open, entry, now));

    const said = asked === null || typeof asked !== 'object' ? {} : (asked as Record<string, unknown>);
    const message = typeof said['message'] === 'string' ? said['message'] : '';
    const everyVersion = said['how'] === 'every-version' && !landsAsOneCommit(entry);
    const landing: HowItLands = {
      how: everyVersion ? 'every-version' : 'squash',
      ...(message.trim() === '' ? {} : { message }),
    };

    const taking = filesToTake(entry, 'take it');
    if (taking.length === 0) {
      return fail({
        what: reviewWords.nothingChosen,
        because: 'Take at least one file, or keep your own version and let this go.',
        actionLabel: 'Got it',
      });
    }

    let clashes: readonly string[] = [];
    // A branch merge cannot carry source working-tree edits. In that case use
    // the same file-by-file path as a partial review: tracked and untracked
    // files shown in the entry are copied into the project, while ignored
    // notes/checkpoints remain in the checkout rather than being force-dropped.
    let sourceChanges = await uncommittedWork(gitRunHereFor(), checkout.folder);
    if (sourceChanges.length > 0) {
      // Stop a live source before taking byte-level snapshots. Otherwise the
      // runtime can write another checkpoint between reviewSnapshotOf and
      // bringBack, and the decision would land a state nobody approved.
      await stopCopyConversation(open, entry.address);
      const stopped = await reviewSnapshotOf(checkout.folder, repo);
      if (staleDecision(entry, stopped)) return fail(await staleTrouble(open, entry, stopped));
      sourceChanges = await uncommittedWork(gitRunHereFor(), checkout.folder);
    }
    const canMergeBranch =
      taking.length === entry.files.length && checkout.branch !== '' && sourceChanges.length === 0;
    if (canMergeBranch) {
      // Nothing held back, so the branch itself goes in and the copy is given
      // back. Its conversation is put down first: the session is rooted in that
      // folder, and left open the next thing it was asked to do would run
      // somewhere that no longer exists.
      await stopCopyConversation(open, entry.address);
      const landed = await landWorktree(gitRunHereFor(), repo, checkout.folder, landing);
      if (!landed.ok) {
        return fail(mergeTrouble(basename(checkout.folder), basename(repo), landed.because));
      }
      await putDownCopyConversation(open, entry.address);
      open.held.checkouts.delete(entry.address);
      await saveCheckouts(open.path, open.held).catch(() => undefined);
    } else {
      const carried = await bringBack(gitRunHereFor(), repo, checkout.folder, taking);
      if (!carried.ok) return fail(worktreeTrouble(carried.because));
      clashes = carried.value.conflicted;
      const paths = [...carried.value.applied];
      if (paths.length > 0) {
        await gitRun(repo, ['add', '--', ...paths]);
        const text =
          message.trim() === ''
            ? landingWords.message(checkout.branch === '' ? entry.title : checkout.branch)
            : message;
        const committed = await gitRun(repo, ['commit', '--cleanup=verbatim', '--message', text, '--', ...paths]);
        if (committed.code !== 0) return fail(worktreeTrouble(landingWords.failed));
      }
    }

    open.held.review = withoutEntry(open.held.review, id);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done({
      entries: reviewRows(open.held),
      did: clashes.length === 0 ? reviewWords.landed(entry.title) : `${reviewWords.landed(entry.title)} ${reviewWords.clashed(clashes)}`,
      clashes,
      address: entry.address,
    });
  });

  /** Send the branch and open a pull request from it, with what the
   *  conversation said it did as the description. */
  handle<{ url: string; entries: readonly ReviewEntry[] }>(CHANNEL.reviewPr, async (_event, args) => {
    const [id, summary] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string') return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, entry.address);
    if (checkout === null) return fail(REVIEW_WORK_GONE);
    if (checkout.branch === '') {
      return fail({
        what: 'This work is not on a branch.',
        because: 'A piece from the board works in a detached copy, so there is nothing to push. Take it in first, then open a pull request from your own branch.',
        actionLabel: 'Got it',
      });
    }

    const sent = await gitRun(checkout.folder, [
      'push',
      '--set-upstream',
      'origin',
      `${checkout.branch}:${checkout.branch}`,
    ]);
    if (sent.code !== 0) {
      return fail({
        what: 'I could not send that branch to github.',
        because: 'The project may have no github remote, or this computer is not allowed to write to it.',
        actionLabel: 'Got it',
      });
    }
    const made = await ghOpenPr(
      repo,
      checkout.branch,
      entry.title,
      typeof summary === 'string' && summary.trim() !== '' ? summary : entry.title,
    );
    if (!('url' in made)) {
      return fail({ what: 'I could not open the pull request.', because: made.because, actionLabel: 'Got it' });
    }
    open.held.review = withoutEntry(open.held.review, id);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done({ url: made.url, entries: reviewRows(open.held) });
  });

  /**
   * One file both sides changed, written out with markers to decide over.
   *
   * Nothing on disk is touched to make it: the three versions are read, git is
   * asked to put them together in memory, and what comes back is the text the
   * resolver reads. So a clash somebody never settles leaves the project
   * exactly as it was.
   */
  handle<ReviewClash>(CHANNEL.conflictLook, async (_event, args) => {
    const [address, path] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof address !== 'string' || typeof path !== 'string') return fail(NO_SUCH_ENTRY);
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, address);
    if (checkout === null) return fail(REVIEW_WORK_GONE);
    const mine = insideProject(repo, path);
    const theirs = insideProject(checkout.folder, path);
    if (mine === null || theirs === null) return fail(NO_SUCH_ENTRY);

    const base = await sharedBase(gitRunHereFor(), checkout.folder, repo);
    const started = base === null ? { code: 1, out: '' } : await gitRun(repo, ['show', `${base}:${path}`]);
    const three = join(tmpdir(), `graphe-clash-${String(Date.now())}`);
    await mkdir(three, { recursive: true });
    try {
      const files = {
        mine: join(three, 'mine'),
        base: join(three, 'base'),
        theirs: join(three, 'theirs'),
      };
      await writeAtomically(files.mine, await readFile(mine, 'utf8').catch(() => ''));
      await writeAtomically(files.base, started.code === 0 ? (started.out ?? '') : '');
      await writeAtomically(files.theirs, await readFile(theirs, 'utf8').catch(() => ''));
      const text = await mergeFileText(repo, [
        'merge-file',
        '-p',
        '--diff3',
        '-L',
        conflictWords.mine,
        '-L',
        conflictWords.base,
        '-L',
        conflictWords.theirs,
        files.mine,
        files.base,
        files.theirs,
      ]);
      if (text === null) {
        return fail({
          what: 'I could not read that file’s two versions.',
          because: conflictWords.unreadable,
          actionLabel: 'Got it',
        });
      }
      return done({ path, text });
    } finally {
      await rm(three, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  /** Write the decided version of one file into the project. Refused while it
   *  still carries markers: a half-decided file is not a file. */
  handle<null>(CHANNEL.conflictSettle, async (_event, args) => {
    const [address, path, text] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof address !== 'string' || typeof path !== 'string' || typeof text !== 'string') {
      return fail(NO_SUCH_ENTRY);
    }
    const target = insideProject(reviewRepo(open, where), path);
    if (target === null) return fail(NO_SUCH_ENTRY);
    const read = readConflict(text);
    if (!read.ok || read.clashes > 0) {
      return fail({
        what: 'I have left that file alone.',
        because: read.ok ? conflictWords.stillOpen(read.clashes) : conflictWords.unreadable,
        actionLabel: 'Got it',
      });
    }
    await (await timelineFor(open, { ...where, conversation: undefined }))
      ?.snapshot({ name: beforeBringingWorkIn, boundary: 'turn-ended' })
      .catch(() => undefined);
    await mkdir(dirname(target), { recursive: true });
    await writeAtomically(target, text);
    return done(null);
  });
}
