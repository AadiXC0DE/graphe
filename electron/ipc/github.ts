/** Issues and pull requests. */

import type { GrapheSession } from '../../src/agent/pi/adapter';
import { Timeline } from '../../src/history/timeline';
import {
  CHANNEL,
  type OpenedProject,
  type PullCheck,
  type PullComment,
  type RepoLook,
  whereIn,
} from '../../src/lib/ipc';
import type { Workspace } from '../../src/projects/workspaces';
import { knownTrouble, plainTrouble } from '../plainly';
import { preparePrWorktree } from '../prWorktree';
import { figmaCredential } from '../shell/accounts';
import { answering, thinkingFor } from '../shell/answers';
import { childRepoFor, folderFor, saveCheckouts, sessionsFolder } from '../shell/checkouts';
import { forwardTo, type Speaking } from '../shell/forwarding';
import {
  GH_WORDS,
  ghComment,
  ghJSON,
  ghText,
  githubRepo,
  NOT_GITHUB,
  pullCheck,
  readChecks,
  readPullComments,
  readRepo,
  whereThisFolderIs,
} from '../shell/github';
import { computerUseFacts, preferences, preferencesNow, trustsIn } from '../shell/preferences';
import { type Held, keepConversation, named, projectAt, states } from '../shell/projects';
import { addressFor } from '../shell/registry';
import { noteServers } from '../shell/servers';
import { detailsOf, done, fail, noAccountConnected, NOTHING_OPEN } from '../shell/words';
import type { Handle } from './handle';

export function registerGitHub(handle: Handle): void {
  handle<RepoLook>(CHANNEL.repoLook, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    try {
      return done(await readRepo({ path: folderFor(open, where) }));
    } catch (cause) {
      return fail(plainTrouble(
        'I could not read the github folder.',
        detailsOf(cause),
      ));
    }
  });

  handle<null>(CHANNEL.repoComment, async (_event, args) => {
    const [number, body] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0 || typeof body !== 'string' || body.trim() === '') {
      return fail(plainTrouble('There was nothing to post.'));
    }
    const folder = folderFor(open, whereIn(args));
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble('This folder does not look like a github repository.'));
    const exit = await ghComment(folder, full, number, body);
    return exit === 0 ? done(null) : fail(plainTrouble('The comment did not reach github.'));
  });

  /* The pull request screen's own reads. Each one resolves the repository first,
     because a folder with no github remote is a different answer from a `gh`
     that would not talk, and only one of the two is worth retrying. */

  handle<string>(CHANNEL.prDiff, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await ghText(folder, ['pr', 'diff', String(number), '-R', full]);
    if (!asked.ok) return fail(plainTrouble('I could not read this pull request.', asked.because));
    return done(String(asked.value));
  });

  handle<readonly PullCheck[]>(CHANNEL.prChecks, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await readChecks(folder, full, number);
    if (!asked.ok) return fail(plainTrouble('I could not read the checks.', asked.because));
    if (!Array.isArray(asked.value)) return done([]);
    return done((asked.value as Record<string, unknown>[]).map(pullCheck));
  });

  handle<string>(CHANNEL.prCheckout, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await ghText(folder, ['pr', 'checkout', String(number), '-R', full]);
    if (!asked.ok) {
      return fail(plainTrouble('I could not check out this pull request.', asked.because));
    }
    const at = await whereThisFolderIs(folder);
    return done(
      at?.branch == null
        ? `This folder is now on pull request #${String(number)}.`
        : `This folder is now on ${at.branch}.`,
    );
  });

  handle<readonly PullComment[]>(CHANNEL.prComments, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await readPullComments(folder, full, number);
    if (!asked.ok) return fail(plainTrouble('I could not read the comments.', asked.because));
    return done(asked.value);
  });

  handle<readonly PullComment[]>(CHANNEL.prComment, async (_event, args) => {
    const [number, body, path, line] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    if (typeof body !== 'string' || body.trim() === '') {
      return fail(plainTrouble('There was nothing to post.'));
    }
    if (typeof path !== 'string' || path === '' || typeof line !== 'number' || line <= 0) {
      return fail(plainTrouble('I could not tell which line you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    // github wants the commit the comment is against, and it has to be the head
    // of the pull request or the comment lands on nothing.
    const head = await ghJSON(folder, ['pr', 'view', String(number), '-R', full], 'headRefOid');
    const sha =
      head.ok && typeof (head.value as Record<string, unknown>)['headRefOid'] === 'string'
        ? String((head.value as Record<string, unknown>)['headRefOid'])
        : null;
    if (sha === null) {
      const why = head.ok ? GH_WORDS.unreadable : head.because;
      return fail(plainTrouble('I could not find the commit to comment on.', why));
    }
    const posted = await ghText(folder, [
      'api',
      '--method',
      'POST',
      `repos/${full}/pulls/${String(number)}/comments`,
      '-f',
      `body=${body}`,
      '-f',
      `commit_id=${sha}`,
      '-f',
      `path=${path}`,
      '-F',
      `line=${String(line)}`,
      '-f',
      'side=RIGHT',
    ]);
    if (!posted.ok) return fail(plainTrouble('The comment did not reach github.', posted.because));
    const after = await readPullComments(folder, full, number);
    return done(after.ok ? after.value : []);
  });

  handle<string>(CHANNEL.prWorktreePrepare, async (_event, args) => {
    const [prRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const prNumber = typeof prRaw === 'number' ? prRaw : Number(prRaw);
    if (!Number.isFinite(prNumber) || prNumber <= 0) {
      return fail({ what: 'I could not tell which pull request you meant.', because: 'The number was missing or not a number.', actionLabel: 'Got it' });
    }
    const project = (childRepoFor(open as unknown as Workspace<Held>, where)?.path ?? open.path);
    try {
      const { folder } = await preparePrWorktree(project, prNumber);
      return done(folder);
    } catch (cause) {
      const details = detailsOf(cause);
      return fail({
        what: 'I could not prepare the pull request checkout.',
        because: cause instanceof Error ? cause.message : 'Something went wrong fetching it.',
        actionLabel: 'Got it',
        ...(details === undefined ? {} : { details }),
      });
    }
  });

  // Root a PR review in its own checkout: the session's project is the PR
  // worktree, so the model reads the right code by construction rather than
  // by instruction (#12). Events still flow to the open project's desk, and
  // the conversation registers as an own-copy so landing/put-away behave.
  handle<{ folder: string; opened: OpenedProject }>(CHANNEL.prReviewOpen, async (_event, args) => {
    const [prRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const prNumber = typeof prRaw === 'number' ? prRaw : Number(prRaw);
    if (!Number.isFinite(prNumber) || prNumber <= 0) {
      return fail({ what: 'I could not tell which pull request you meant.', because: 'The number was missing or not a number.', actionLabel: 'Got it' });
    }
    const project = (childRepoFor(open as unknown as Workspace<Held>, where)?.path ?? open.path);
    let folder: string;
    let branch = '';
    try {
      const made = await preparePrWorktree(project, prNumber);
      folder = made.folder;
      // The branch carries the fetched head, so a review is pinned to the
      // commit it was opened at rather than to whatever the PR is now.
      branch = made.branch;
    } catch (cause) {
      const details = detailsOf(cause);
      return fail({
        what: 'I could not prepare the pull request checkout.',
        because: cause instanceof Error ? cause.message : 'Something went wrong fetching it.',
        actionLabel: 'Got it',
        ...(details === undefined ? {} : { details }),
      });
    }
    const prefs = (await preferences()).all();
    const from: Speaking = { address: null };
    let session: GrapheSession;
    try {
      session = await answering.open({
          onRuntimeUnloaded: () => {
          if (from.address !== null) states.move(named(from.address), 'unloaded', Date.now());
        },
        projectRoot: folder,
        guard: { computerUse: await computerUseFacts() },
        browserSites: () => preferencesNow?.all().computerUse.browserSites ?? [],
        onEvent: forwardTo(open.path, open.held, from),
        timeline: await Timeline.open(folder),
        model: prefs.model,
        advisor: prefs.advisor,
      advisorThinking: prefs.advisorThinking,
      advisorGates: prefs.advisorGates,
      addonsChosen: prefs.addons,
        thinking: thinkingFor(prefs),
        trusts: await trustsIn(open.path),
        running: open.held.running,
        noteServers,
        figmaToken: figmaCredential(),
        planMode: open.held.planMode,
        sessionDir: sessionsFolder(),
        fresh: true,
      });
    } catch (cause) {
      const chain = detailsOf(cause);
      return fail(knownTrouble(chain ?? '', chain) ?? noAccountConnected(cause));
    }
    const address = addressFor(session);
    from.address = address;
    open.held.checkouts.set(address, { folder, branch });
    await saveCheckouts(open.path, open.held).catch(() => undefined);
    keepConversation(open.held, address, session);
    return done({
      folder,
      opened: {
        path: open.path,
        name: open.name,
        history: session.history,
        conversation: session.conversation,
        address,
        howFar: session.howFar,
        // Derived, not fixed: this conversation works in the PR checkout, so
        // it is an own-copy exactly when that checkout is registered.
        ownCopy: open.held.checkouts.has(address),
      },
    });
  });
}
