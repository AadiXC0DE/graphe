/** Finished work: what each entry changed, and what was decided about it. */

import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Checkout } from '../../src/history/checkouts';
import { sharedBase } from '../../src/history/worktree';
import { writeAtomically } from '../../src/lib/atomic';
import type { ReviewEntry, Trouble, Where } from '../../src/lib/ipc';
import type { Workspace } from '../../src/projects/workspaces';
import {
  type Arriving,
  type Entry as ReviewQueued,
  type FileTally,
  type FileVerdict,
  queueFrom,
  reviewedAgain,
  type ReviewSnapshot,
  reviewWords,
  type TreeEntry,
  treeReading,
  type Verdict as ReviewVerdict,
} from '../../src/work/reviewqueue';
import { Readings } from '../services/readings';
import { readReviewIndex, type ReviewIndex, reviewIndexText } from '../services/review-record';
import { awayDesks } from './away-desk';
import { childRepoFor, reopenCheckout } from './checkouts';
import { gitRun, gitRunHereFor } from './git';
import { showWhatIsWaiting } from './notify';
import type { Held } from './projects';
import { send } from './window';

/** Where a project's review queue is written down. One file per project, hashed
 *  the same way the checkout index is, so two projects sharing an install can
 *  never read each other's. */
function reviewIndexFile(project: string): string {
  const key = createHash('sha256').update(resolve(project)).digest('hex');
  return join(app.getPath('userData'), 'review-queue', `${key}.json`);
}

/** One project's queue, read back off disk. A file that will not parse is an
 *  empty queue rather than a throw — see `readReviewIndex`. */
export async function readReviewQueue(project: string): Promise<ReviewIndex> {
  const text = await readFile(reviewIndexFile(project), 'utf8').catch(() => null);
  return text === null ? { entries: [], mirroring: [] } : readReviewIndex(text);
}

export async function saveReviewQueue(project: string, held: Held): Promise<void> {
  const file = reviewIndexFile(project);
  // The one place the queue changes, so the one place the dock has to be told.
  showWhatIsWaiting();
  await mkdir(dirname(file), { recursive: true });
  await writeAtomically(
    file,
    reviewIndexText({ entries: held.review, mirroring: held.mirroringLegacy }),
  );
}

/** How many lines a file has, for a tally. Capped: a generated bundle is not
 *  something anybody counts, and reading one to count it costs the settle. */
const TOO_BIG_TO_COUNT = 400_000;

async function linesIn(file: string): Promise<number> {
  const about = await stat(file).catch(() => null);
  if (about === null || about.size > TOO_BIG_TO_COUNT) return 0;
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null || text === '') return 0;
  return text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;
}

/** Every file a checkout changed against where it started, with its counts.
 *
 * Always asked for with `-z`: git quotes any path that is not plain ASCII, and
 * a quoted name points at no file on disk.
 */
export async function talliesFor(folder: string, base: string): Promise<readonly FileTally[]> {
  const tallies = new Map<string, FileTally>();
  const counted = await gitRun(folder, ['diff', '--numstat', '-z', '--no-renames', base]);
  if (counted.code === 0) {
    const parts = (counted.out ?? '').split('\0').filter((part) => part !== '');
    for (let at = 0; at + 1 < parts.length; at += 2) {
      const [added = '', removed = ''] = (parts[at] ?? '').split('\t');
      const path = parts[at + 1] ?? '';
      if (path === '' || path === '.') continue;
      tallies.set(path, {
        path,
        added: Number.parseInt(added, 10) || 0,
        removed: Number.parseInt(removed, 10) || 0,
      });
    }
  }
  const others = await gitRun(folder, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (others.code === 0) {
    for (const path of (others.out ?? '').split('\0').filter((part) => part !== '')) {
      if (tallies.has(path) || path === '.') continue;
      tallies.set(path, { path, added: await linesIn(resolve(folder, path)), removed: 0 });
    }
  }
  return [...tallies.values()].sort((one, other) => one.path.localeCompare(other.path));
}

/** A file git has never seen, written as a patch the viewer can read. */
function patchForNew(path: string, text: string): string {
  const lines = text.split('\n');
  const ended = lines.length > 0 && lines[lines.length - 1] === '';
  if (ended) lines.pop();
  const body = lines.map((line) => `+${line}`);
  if (!ended && lines.length > 0) body.push('\\ No newline at end of file');
  return [
    `diff --git a/${path} b/${path}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${path}`,
    `@@ -0,0 +1,${String(lines.length)} @@`,
    ...body,
    '',
  ].join('\n');
}

/** Everything a checkout changed, as one unified diff. Untracked files are
 *  written out by hand because git has nothing to diff them against. */
export async function reviewDiff(folder: string, base: string): Promise<string> {
  const changed = await gitRun(folder, ['diff', '--no-ext-diff', '--no-renames', base]);
  const others = await gitRun(folder, ['ls-files', '--others', '--exclude-standard', '-z']);
  const extras: string[] = [];
  for (const path of (others.out ?? '').split('\0').filter((part) => part !== '')) {
    const whole = resolve(folder, path);
    const about = await stat(whole).catch(() => null);
    if (about === null || about.size > TOO_BIG_TO_COUNT) continue;
    const text = await readFile(whole, 'utf8').catch(() => null);
    if (text === null) continue;
    extras.push(patchForNew(path, text));
  }
  return [(changed.out ?? '').trim(), ...extras].filter((part) => part !== '').join('\n');
}

/**
 * What a review of this copy is read against, so a decision can be checked
 * before it is carried out.
 *
 * The copy's own state is its revision plus its working tree — a copy's work is
 * usually uncommitted, so the revision alone would call two different states
 * the same — and each path in that tree is read for its content, not just for
 * its name and status. The target is the revision of the workspace the work
 * would land in, because that is the other side somebody is deciding against.
 * Null when either cannot be read: a decision nobody can check is not one to
 * carry out.
 */
export async function reviewSnapshotOf(folder: string, repo: string): Promise<ReviewSnapshot | null> {
  const [head, status, target] = await Promise.all([
    gitRun(folder, ['rev-parse', 'HEAD']),
    gitRun(folder, ['status', '--porcelain', '-z', '--untracked-files=all']),
    gitRun(repo, ['rev-parse', 'HEAD']),
  ]);
  if (head.code !== 0 || status.code !== 0 || target.code !== 0) return null;
  const done = (one: { out?: string }): string => (one.out ?? '').trim();
  return { source: treeReading(done(head), await treeEntries(folder, status.out ?? '')), target: done(target) };
}

/**
 * Every path the tree reports as moved, with what is behind it.
 *
 * Read one at a time on purpose: a folder with a thousand changed files should
 * not have a thousand of them open at once just to say whether a decision is
 * still about what is on disk.
 */
async function treeEntries(folder: string, porcelain: string): Promise<readonly TreeEntry[]> {
  const fields = porcelain.split('\0').filter((one) => one !== '');
  const entries: TreeEntry[] = [];
  for (let at = 0; at < fields.length; at += 1) {
    const one = fields[at] ?? '';
    const state = one.slice(0, 2);
    const path = one.slice(3);
    // A rename or a copy carries the path it came from in the field after this
    // one; what is on disk to read is the name in this one.
    if (state.startsWith('R') || state.startsWith('C')) at += 1;
    entries.push({ state, path, hash: await contentOf(resolve(folder, path)) });
  }
  return entries;
}

/** What one path holds, for comparison: the hash of its bytes, its size when it
 *  is too big to read, or the fact that it is not there. */
async function contentOf(where: string): Promise<string> {
  const about = await stat(where).catch(() => null);
  if (about === null) return 'gone';
  if (about.size > TOO_BIG_TO_COUNT) return `size ${String(about.size)}`;
  const bytes = await readFile(where).catch(() => null);
  return bytes === null ? 'unreadable' : createHash('sha256').update(bytes).digest('hex');
}

/**
 * An entry for what this conversation's checkout is holding, put on the list.
 *
 * `queueFrom` keeps whatever a person has already done to an entry with the
 * same id, so a conversation settling four times in a row refreshes one card
 * rather than reopening a review somebody was halfway through. A card that is
 * mirroring is marked read as it arrives: its files are already in the folder,
 * so counting it as something waiting would be untrue.
 */
export async function noteForReview(
  project: string,
  held: Held,
  address: string,
  checkout: Checkout,
  from: Arriving['from'] = 'conversation',
  called?: string,
): Promise<void> {
  // A pull request review runs in a checkout of somebody else's branch. It is
  // read-only, and there is nothing in it anybody would land here.
  if (checkout.branch.startsWith('graphe/pr-')) return;
  const base = await sharedBase(gitRunHereFor(), checkout.folder, project);
  if (base === null) return;
  const snapshot = await reviewSnapshotOf(checkout.folder, project);
  if (snapshot === null) return;
  const files = await talliesFor(checkout.folder, base);
  if (files.length === 0) return;
  const named = called ?? held.sessions.find(address)?.name;
  const arriving: Arriving = {
    id: address,
    from,
    // A conversation nobody has named is recorded under its transcript.
    title:
      named === undefined || named.trim() === '' || named.endsWith('.jsonl')
        ? checkout.branch.replace(/^graphe\//, '')
        : named,
    address,
    files,
    at: Date.now(),
    snapshot,
  };
  const before = held.review.length;
  held.review = queueFrom(held.review, [arriving]);
  await saveReviewQueue(project, held).catch(() => undefined);
  // Said once, the first time work waits here instead of arriving. Without it
  // the change reads as the work having gone missing.
  if (before === 0 && !toldAboutReview.has(project)) {
    toldAboutReview.add(project);
    await rememberToldAboutReview();
    send(project, { type: 'notice', what: reviewWords.firstTime }, address === '' ? undefined : address);
  }
}

/** Projects whose first review entry has been explained. On disk, because the
 *  sentence is worth saying once and not once per launch. */
const toldAboutReview = new Set<string>();

function toldFile(): string {
  return join(app.getPath('userData'), 'told-about-review.json');
}

async function rememberToldAboutReview(): Promise<void> {
  await writeAtomically(toldFile(), JSON.stringify([...toldAboutReview])).catch(() => undefined);
}

export function readToldAboutReview(): void {
  try {
    const raw = JSON.parse(readFileSync(toldFile(), 'utf8')) as unknown;
    if (Array.isArray(raw)) for (const one of raw) if (typeof one === 'string') toldAboutReview.add(one);
  } catch {
    // Never told anybody yet, which is the state a first launch is in.
  }
}

/**
 * The checkout an entry's work is in, spread back out if it was put away.
 *
 * A copy is given back whenever nobody is in it, so a row whose folder is not
 * on disk is an ordinary row rather than a broken one. Reading it as broken is
 * how a review of work that is perfectly safe reports the work as gone.
 */
export async function checkoutForReview(
  project: string,
  held: Held,
  address: string,
): Promise<Checkout | null> {
  const one = held.checkouts.get(address);
  if (one !== undefined) {
    if (existsSync(one.folder)) return one;
    return reopenCheckout(project, one);
  }
  // A board piece keeps its copy on the board rather than in the index, and
  // that copy is detached, so it has a folder and no branch.
  const piece = awayDesks.get(project)?.bench.pieces.find((other) => other.id === address);
  if (piece?.folder == null || !existsSync(piece.folder)) return null;
  return { folder: piece.folder, branch: '' };
}

/** The queue as the window draws it: the entries plus the two facts only the
 *  shell knows — the branch behind each, and whether it is mirroring. */
export function reviewRows(held: Held): readonly ReviewEntry[] {
  return held.review.map((one) => ({
    ...one,
    branch: held.checkouts.get(one.address)?.branch ?? '',
  }));
}

/**
 * A decision about files that have moved since they were read.
 *
 * Nothing is carried out, and the entry goes back to the list unread and
 * undecided, so what somebody looks at next is what is on disk now rather than
 * the answer they gave about something else.
 */
export async function staleTrouble(
  open: Workspace<Held>,
  entry: ReviewQueued,
  now: ReviewSnapshot | null,
): Promise<Trouble> {
  if (now !== null) {
    open.held.review = open.held.review.map((one) =>
      one.id === entry.id ? reviewedAgain(one, now) : one,
    );
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
  }
  return {
    what: reviewWords.stale(entry.title),
    because:
      now === null
        ? 'I could not read the work behind it just now, so I did not carry anything over.'
        : 'Open it again and you will be looking at the files as they are now.',
    actionLabel: 'Got it',
  };
}

export function isFileVerdict(value: unknown): value is FileVerdict {
  return value === 'take theirs' || value === 'keep mine';
}

export function isReviewVerdict(value: unknown): value is ReviewVerdict {
  return value === 'take it' || value === 'keep mine' || value === 'ask again' || value === 'drop it';
}

/** One path under a folder, or null when it points anywhere else. Every path in
 *  a review arrives off the wire, so nothing here may resolve outside. */
export function insideProject(folder: string, path: string): string | null {
  if (path === '' || path.includes('\u0000')) return null;
  const root = resolve(folder);
  const whole = resolve(root, path);
  return whole === root || whole.startsWith(`${root}${sep}`) ? whole : null;
}

/** The project a review lands into: a named child, or the folder itself. Never
 *  the checkout's own folder, which would merge a branch into itself. */
export function reviewRepo(open: Workspace<Held>, where: Where): string {
  return childRepoFor(open, where)?.path ?? open.path;
}

/** One per copy and base: what the diff on screen was read from. */
export const reviewDiffReadings = new Readings();
