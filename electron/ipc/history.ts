/** Saved versions, branches and what has changed since. */

import { commitEverything } from '../../src/history/commit';
import { ProjectHistory } from '../../src/history/repo';
import {
  CHANNEL,
  type Fetched,
  type Preferences,
  type PutBack,
  type SavedVersion,
  whereIn,
} from '../../src/lib/ipc';
import { keeping } from '../../src/projects/preferences';
import { plainTrouble } from '../plainly';
import { checkoutEntryFor, folderFor, saveCheckouts, timelineFor } from '../shell/checkouts';
import { gitRun, gitRunHereFor, readGitStatus, versionsOf } from '../shell/git';
import { preferences } from '../shell/preferences';
import { projectAt, stillWriting } from '../shell/projects';
import {
  detailsOf,
  done,
  fail,
  filesMovedIn,
  historyTrouble,
  NO_SUCH_VERSION,
  NOTHING_OPEN,
  SEVERAL_PROJECTS,
} from '../shell/words';
import type { Handle } from './handle';

export function registerHistory(handle: Handle): void {
  handle<readonly SavedVersion[]>(CHANNEL.versions, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done([]);
    try {
      return done(await versionsOf(await timelineFor(open, where)));
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<PutBack>(CHANNEL.putBack, async (_event, args) => {
    const [versionId] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof versionId !== 'string' || versionId.trim() === '') return fail(NO_SUCH_VERSION);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      const restored = await timeline.restoreTo(versionId);
      filesMovedIn(open);
      return done({
        title: restored.wentBackTo.title,
        at: restored.wentBackTo.at,
        undoTo: restored.undoTo,
        versions: await versionsOf(timeline),
      });
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<readonly SavedVersion[]>(CHANNEL.nameVersion, async (_event, args) => {
    const [versionId, name] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof versionId !== 'string' || typeof name !== 'string') return fail(NO_SUCH_VERSION);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      await timeline.nameVersion(versionId, name);
      return done(await versionsOf(timeline));
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  /** Against the project in front, so the window never has to name a folder to
   *  keep something in it. Nothing open means nothing to keep, said by leaving
   *  the preferences as they were. */
  handle<Preferences>(CHANNEL.keepVersion, async (_event, args) => {
    const [versionId, keep] = args;
    const prefs = await preferences();
    const open = projectAt(whereIn(args));
    if (open === null || typeof versionId !== 'string' || typeof keep !== 'boolean') {
      return done(prefs.all());
    }
    return done(await prefs.change({ kept: keeping(prefs.all().kept, open.path, versionId, keep) }));
  });

  handle<readonly SavedVersion[]>(CHANNEL.commitChanges, async (_event, args) => {
    const [message] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      const made = await commitEverything(
        gitRunHereFor(),
        folderFor(open, where),
        typeof message === 'string' ? message : '',
      );
      if (!made.ok) {
        return fail({
          what: 'I could not commit that.',
          because: made.because,
          actionLabel: 'Got it',
          ...(made.details === undefined ? {} : { details: made.details }),
        });
      }
      return done(await versionsOf(timeline));
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause);
      return fail(plainTrouble(raw, detailsOf(cause)));
    }
  });

  handle<string>(CHANNEL.changesLook, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    try {
      return done(
        await new ProjectHistory(folderFor(open, where)).diffFor({ kind: 'working' }),
      );
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<string>(CHANNEL.changesWider, async (_event, args) => {
    const [file, context] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof file !== 'string' || typeof context !== 'number') return done('');
    try {
      return done(await new ProjectHistory(folderFor(open, where)).diffWider(file, context));
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<null>(CHANNEL.changesDrop, async (_event, args) => {
    const [patch] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof patch !== 'string') return done(null);
    try {
      // A version first, so taking part of a change back out is one press from
      // undone like everything else here — and if that cannot be done, neither
      // is this. Swallowed, the sentence above became untrue in the one case it
      // was written for, and nothing said so. The agent's own path has refused
      // on this since it was written; this is the same rule for the press.
      const saved = await (await timelineFor(open, where))
        ?.snapshot({ boundary: 'before-risky-change' })
        .then(() => true)
        .catch(() => false);
      if (!saved) {
        return fail({
          what: 'I have left that change alone.',
          because:
            'I could not save the moment before taking part of it out, and doing that is only safe because it can be undone. Nothing has changed.',
          actionLabel: 'Got it',
        });
      }
      const answer = await new ProjectHistory(folderFor(open, where)).dropChanges(patch);
      if (!answer.ok) return fail(plainTrouble(answer.because));
      return done(null);
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  /** Move the project onto another of its lines of work. The one rule is the
   *  same as going back to an older version: work that is not saved yet is
   *  saved first, never left behind. Only work still being written stops it. */
  handle<null>(CHANNEL.branchSwitch, async (_event, args) => {
    const [name] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof name !== 'string' || name.trim() === '') {
      return fail(NOTHING_OPEN);
    }
    const entry = checkoutEntryFor(open, where);
    const cwd = folderFor(open, where);
    const git = await readGitStatus(cwd);
    if (git === null || git.branch === null) {
      return fail({ what: 'There is nothing to switch between yet.', because: 'This project has no saved work, so it has no lines of work.', actionLabel: 'Got it' });
    }
    if (stillWriting(open.held)) {
      return fail({ what: 'Not yet. This is still being written.', because: 'Let it finish and switch then. A line of work is only moved when nothing is still changing the files.', actionLabel: 'Got it' });
    }
    // Saved, not refused. Refusing on anything unsaved made this impossible to
    // come back from: moving to a line without a folder leaves that folder
    // behind untouched, which counts as unsaved, which blocks the way back.
    // A folder holding several projects has no line of its own to move: the
    // call has to say which project, and it does when the row it came from is
    // that project's own.
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    await timeline.snapshot({ boundary: 'before-going-back' }).catch(() => null);
    const switched = await gitRun(cwd, ['checkout', name]);
    if (switched.code !== 0) {
      return fail({ what: 'I could not move onto that line of work.', because: 'git refused the switch. Check the name, and that nothing here holds the files open.', actionLabel: 'Got it' });
    }
    if (entry !== null) {
      const remembered = open.held.checkouts.get(entry.address);
      if (remembered !== undefined) {
        remembered.branch = name;
        await saveCheckouts(open.path, open.held).catch(() => undefined);
      }
    }
    return done(null);
  });

  /** Fetch from origin. Nothing in the folder moves — this only brings the
   *  remote-tracking branches up to date and answers with where that leaves
   *  the branch, up to date included. */
  handle<Fetched>(CHANNEL.fetchOrigin, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      return done(await new ProjectHistory(folderFor(open, where)).fetchShared());
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  /** Fast-forward the branch onto its upstream. Refuses a dirty tree and a
   *  branch that has diverged: both want a decision, and this is not one. */
  handle<Fetched>(CHANNEL.fastForward, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    if (stillWriting(open.held)) {
      return fail({
        what: 'Not yet. This is still being written.',
        because: 'Let it finish and fast-forward then, so nothing lands under files that are still changing.',
        actionLabel: 'Got it',
      });
    }
    try {
      return done(await new ProjectHistory(folderFor(open, where)).fastForward());
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  /** Start a new line of work and move the project onto it. A name is checked
   *  before it is used: spaces and leading dashes are the mistakes that make a
   *  name mean something other than what it says. */
  handle<null>(CHANNEL.branchCreate, async (_event, args) => {
    const [name] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof name !== 'string') return fail(NOTHING_OPEN);
    const clean = name.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(clean)) {
      return fail({ what: 'That is not a usable name for a line of work.', because: 'Letters, numbers, dots, dashes and slashes, and it cannot start with a dash.', actionLabel: 'Got it' });
    }
    if (stillWriting(open.held)) {
      return fail({ what: 'Not yet. This is still being written.', because: 'Let it finish, then start the new line.', actionLabel: 'Got it' });
    }
    const entry = checkoutEntryFor(open, where);
    const cwd = folderFor(open, where);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    await timeline.snapshot({ boundary: 'before-going-back' }).catch(() => null);
    const made = await gitRun(cwd, ['checkout', '-b', clean]);
    if (made.code !== 0) {
      return fail({ what: 'I could not start that line of work.', because: 'git refused the new branch. The name may already exist.', actionLabel: 'Got it' });
    }
    if (entry !== null) {
      const remembered = open.held.checkouts.get(entry.address);
      if (remembered !== undefined) {
        remembered.branch = clean;
        await saveCheckouts(open.path, open.held).catch(() => undefined);
      }
    }
    return done(null);
  });
}
