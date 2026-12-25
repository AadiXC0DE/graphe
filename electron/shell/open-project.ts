/** Opening a project, and how many conversations it may hold at once. */

import { app } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { GrapheSession } from '../../src/agent/pi/adapter';
import { openingFor } from '../../src/agent/pi/conversations';
import { Running } from '../../src/agent/running';
import { SpendRecorder } from '../../src/cost/recorder';
import { checkoutWords, validateCheckouts } from '../../src/history/checkouts';
import { sizeOf, TOO_MANY_BYTES, TOO_MANY_FILES, verdictFor } from '../../src/history/opening';
import { Timeline } from '../../src/history/timeline';
import { type OpenedProject, type Result, setDownWords } from '../../src/lib/ipc';
import { mark } from '../../src/lib/marks';
import { Workspaces } from '../../src/projects/workspaces';
import { readStored } from '../../src/work/buildplan';
import { childRepos, SEVERAL_CHILDREN } from '../childRepos';
import { keepOutOfCommits, RUNTIME_SCRATCH } from '../excludes';
import { canonical } from '../services/workspace-registry';
import { chooseAModelIfNoneIs } from './answers';
import { putAwayCheckoutAt, readCheckouts } from './checkouts';
import { startConversation, withNote } from './conversations';
import { gitRunHereFor } from './git';
import { showWhatIsWaiting } from './notify';
import { buildPlanFile } from './plans';
import { preferences, recents } from './preferences';
import { type Held, nothingSeenYet, workspaces } from './projects';
import { readReviewQueue } from './review';
import { send } from './window';
import { done, fail, movedOrGone, noSafetyNet, NOT_A_FOLDER } from './words';

/**
 * How many conversations one project may have live at once.
 *
 * Each one is a whole context window sitting in memory, so this is a product
 * decision rather than a detail. Three was as many as anybody holds in their
 * head at once — but a conversation working a checklist down is not one
 * somebody is holding in their head, it is one they walked away from, and three
 * meant a fourth tab silently put away the idle one that was mid-list. Putting
 * one down loses nothing — it is written down, and opening it again carries
 * on — but it must never be one with work still owed.
 */
const CONVERSATIONS = 6;

/** Every conversation in one project, with the one that has waited longest put
 *  down when there are too many — and said out loud where it was happening. */
function conversationsIn(project: string): Workspaces<GrapheSession> {
  return new Workspaces<GrapheSession>({
    limit: CONVERSATIONS,
    // The limit is a memory preference, not permission to abort a turn. If all
    // older conversations are active, keep them until a later adoption finds
    // one idle rather than making a new tab stop an old stuck-looking one.
    /* A conversation with work still owed is never the one put down. The limit
       is a memory preference, not permission to abandon a list mid-way — and a
       list is exactly what a conversation somebody walked away from is holding.
       If every older one is busy or owes work, `adopt` keeps them all rather
       than picking one to close. */
    mayEvict: (session) =>
      !session.working &&
      !session.listening &&
      session.awaitingAnswer.length === 0 &&
      !owesWork(project, session),
    close: (session) => session.dispose(),
    evicted: (one) => {
      // Which was put down, and why. It used to be one line about no
      // conversation in particular.
      send(project, { type: 'message-delta', text: setDownWords.said }, one.path);
      send(project, { type: 'message-end' }, one.path);
      const held = workspaces.find(project)?.held;
      if (held !== undefined) void putAwayCheckoutAt(project, held, one.path);
    },
  });
}

/**
 * Whether a conversation is holding a list with steps still open.
 *
 * Read from the file rather than kept in memory, so it is right after a restart
 * too. Synchronous on purpose: the eviction decision is taken inside
 * `Workspaces.adopt`, which has no room to await, and the file is small.
 */
function owesWork(project: string, session: GrapheSession): boolean {
  const address = session.conversation;
  if (address === null) return false;
  try {
    const raw = readFileSync(buildPlanFile(project, address), 'utf8');
    const stored = readStored(JSON.parse(raw));
    return stored !== null && stored.tasks.length > 0 && !stored.finished;
  } catch {
    return false;
  }
}

/** Opens asked for and not yet answered, by folder. Two requests for the same
 *  folder inside the window between the "already open" check and `adopt` would
 *  build two sessions appending to one transcript; the second caller waits for
 *  the first instead. */
const opening = new Map<string, Promise<Result<OpenedProject>>>();

export function openProject(folder: string): Promise<Result<OpenedProject>> {
  // The durable registry follows symlinks, so live workspace lookup must use
  // the same identity. Otherwise opening a project once by its real path and
  // once through a link creates two sessions writing one folder.
  const path = canonical(folder);
  const already = opening.get(path);
  if (already !== undefined) return already;
  const attempt = openTheProject(path).finally(() => opening.delete(path));
  opening.set(path, attempt);
  return attempt;
}

async function openTheProject(path: string): Promise<Result<OpenedProject>> {
  const name = basename(path) === '' ? path : basename(path);

  const found = await stat(path).catch(() => null);
  if (found === null || !found.isDirectory()) {
    // Only a project we already knew about gets the "take it off the list"
    // wording — for anything else, being handed a path that is not a folder is
    // an ordinary mistake and not a list to be tidied.
    const known = (await recents()).list().some((one) => one.path === path);
    return fail(known ? movedOrGone(name) : NOT_A_FOLDER);
  }

  // Already open: come straight back to it. The session, the ledger and the
  // history are all exactly where they were left, which is the whole of B2.
  const resumed = workspaces.resume(path);
  if (resumed !== null) {
    await (await recents()).remember({ path, name });
    const front = resumed.held.sessions.current;
    return done({
      path,
      name,
      history: front?.held.history ?? [],
      conversation: front?.held.conversation ?? null,
      ...(front === null ? {} : { address: front.path, howFar: front.held.howFar }),
    });
  }

  // Children first: a folder holding several projects gets no folder-level
  // history at all. Opening it used to run `git init` right here and leave a
  // .gitignore behind — writing into somebody's working directory to pretend
  // their folder was one project. With two or more child repositories the
  // parent keeps its hands off, and each child is read where it lives.
  const children = await childRepos(path);

  /* And a folder that is not a project at all. Somebody opening their Desktop —
     the most natural thing for this audience to do — used to get `git init` and
     a first turn that committed everything on it. A folder that is already a
     repository opens as it always did, whatever it is. */
  const verdict = await verdictFor(path, {
    home: app.getPath('home'),
    isRepo: existsSync(join(path, '.git')),
    count: () => sizeOf(path, { files: TOO_MANY_FILES, bytes: TOO_MANY_BYTES }),
  });
  if (verdict.kind === 'refuse') {
    return fail({ what: verdict.because, because: verdict.offer, actionLabel: 'Got it' });
  }

  let timeline: Timeline | null = null;
  if (children.length < SEVERAL_CHILDREN) {
    try {
      timeline = await Timeline.open(path);
    } catch (cause) {
      return fail(noSafetyNet(cause));
    }
  }

  /* And whether the copies it names are still there. A project that was moved
     re-creates worktrees against a repository that is no longer at that path,
     and the rows for them read as work waiting rather than as work put away. */
  const checked = await validateCheckouts(path, await readCheckouts(path), gitRunHereFor());
  const restoredCheckouts = checked.rows;
  // Work waiting to be looked at outlives the sitting that made it. Quitting
  // with a review half read must not be the same as answering it.
  const restoredReview = await readReviewQueue(path);
  mark('project-open');
  if (checked.putAway.length > 0) {
    send(path, { type: 'notice', what: checkoutWords.putAway(checked.putAway.length) });
  }
  const held: Held = {
    timeline,
    childRepos: children,
    childTimelines: new Map(),
    spend: new SpendRecorder(),
    sessions: conversationsIn(path),
    running: new Running(),
    serving: null,
    looking: nothingSeenYet(),
    suppressCarry: new Set(),
    saidHeldBack: '',
    snappedBeforeApply: new Set<string>(),
    checkoutsMade: restoredCheckouts.size,
    checkouts: restoredCheckouts,
    review: restoredReview.entries,
    mirroringLegacy: restoredReview.mirroring,
    sending: false,
    planMode: false,
  };

  // Before the first session exists, so nothing a helper or a checkout writes
  // is ever stageable in this project.
  await keepOutOfCommits(path, RUNTIME_SCRATCH);

  // A folder opened with nothing chosen is the first-run case, and Pi will not
  // pick later — so pick now, before the session is made and binds it.
  if ((await preferences()).all().model === null) await chooseAModelIfNoneIs();

  // Opening a project carries on its most recent conversation (BACKLOG B1.1).
  const started = await startConversation({ path, held }, openingFor(null));
  if (!started.ok) return started;

  workspaces.adopt({ path, name, held });
  // What was left waiting last sitting counts on the dock this one.
  showWhatIsWaiting();
  await (await recents()).remember({ path, name });

  // The conversation this folder left behind, if there is one — the window
  // turns it back into the desk it was (BACKLOG B1.1).
  return done({
    path,
    name,
    history: withNote(started.value.session.history, started.value.note),
    conversation: started.value.session.conversation,
    address: started.value.address,
    howFar: started.value.session.howFar,
  });
}
