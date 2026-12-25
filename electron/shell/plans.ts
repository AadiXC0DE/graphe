/** The checklist: one stored list per conversation, and every way it moves. */

import { app } from 'electron';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { writeAtomically } from '../../src/lib/atomic';
import { CHANNEL, type Where } from '../../src/lib/ipc';
import type { Workspace } from '../../src/projects/workspaces';
import {
  addTasks,
  dropStep,
  failStep,
  insertStep,
  type Moved,
  needsWhich,
  nextOf,
  progress,
  readStored,
  replaceKeepingTicks,
  skipStep,
  startStep,
  type StoredPlan,
  type Task,
  tickStep,
  unfinished,
} from '../../src/work/buildplan';
import { keyOf } from '../../src/work/owner';
import { addressOf, conversationAt, type Held } from './projects';
import { mainWindow } from './window';

/** Where a project's build plan lives, so it survives the window closing.
 *
 *  The readable key is not enough on its own: flattening every non-alphanumeric
 *  to a dash maps `/x/a-b`, `/x/a.b` and `/x/a b` to one file, and finishing one
 *  project's checklist would take another's down with it. A short digest of the
 *  real path breaks the ties. */
export function buildPlanFile(project: string, address: string): string {
  const key = project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
  const digest = createHash('sha256')
    .update(`${resolve(project)}\u0000${address}`)
    .digest('hex')
    .slice(0, 8);
  return join(app.getPath('userData'), 'builds', `${key}-${digest}.json`);
}

/** Where a project's one shared list used to live. A project has as many
 *  conversations as it has tabs, and one list between them was advanced from
 *  whichever happened to settle; the old file is read into the conversation in
 *  front once, then left alone. */
function oldBuildPlanFile(project: string): string {
  const key = project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
  const digest = createHash('sha256').update(resolve(project)).digest('hex').slice(0, 8);
  return join(app.getPath('userData'), 'builds', `${key}-${digest}.json`);
}

/** Every list this project is holding, so the panel can say how many other
 *  conversations have one. */
async function buildPlanFilesFor(project: string): Promise<readonly string[]> {
  const key = project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
  const folder = join(app.getPath('userData'), 'builds');
  const names = await readdir(folder).catch(() => [] as string[]);
  return names.filter((one) => one.startsWith(`${key}-`) && one.endsWith('.json'));
}

/** One step of the model's own hand on its list, by number. `n` is null only
 *  when a single step is still open — anything else and the model is asked
 *  which it means rather than the app picking one. */
export type StepMove = {
  kind: 'done' | 'started' | 'failed' | 'skipped' | 'dropped' | 'inserted';
  n: number | null;
  why?: string;
  title?: string;
};

/** What a list the model wrote for itself is called at the top of the panel. */
const WHAT_THE_MODEL_CALLED_IT = 'What this needs';

const NO_LIST_TO_TICK =
  'There is no checklist on screen for this conversation, so there was nothing to move. Carry on.';

/* The document that started a build, kept so a resumed session knows what it
   was building, and the checklist that turns it into steps. Stored outside the
   project so nothing it contains appears in the folder the person watches.

   One list per conversation, not per project: every tab runs in its own
   checkout, and a list shared between them was advanced by whichever tab
   happened to settle. */

/** How many of this project's other conversations are holding a list. */
async function otherListsIn(project: string, address: string): Promise<number> {
  const mine = basename(buildPlanFile(project, address));
  const all = await buildPlanFilesFor(project);
  return all.filter((one) => one !== mine).length;
}

/** The stored list, whole, with the one-per-project file read in once for a
 *  conversation that has none of its own. */
export async function readStoredPlan(project: string, address: string): Promise<StoredPlan | null> {
  const file = buildPlanFile(project, address);
  const raw = await readFile(file, 'utf8').catch(() => null);
  if (raw !== null) {
    try {
      return readStored(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  // Nothing of this conversation's own. The one list the project used to
  // share moves into whichever conversation asks for it first, once.
  const old = oldBuildPlanFile(project);
  if (old === file) return null;
  const before = await readFile(old, 'utf8').catch(() => null);
  if (before === null) return null;
  let stored: StoredPlan | null = null;
  try {
    stored = readStored(JSON.parse(before));
  } catch {
    stored = null;
  }
  if (stored === null) return null;
  await writeBuildPlan(project, address, stored.source, stored.tasks);
  await rm(old, { force: true }).catch(() => undefined);
  return stored;
}

/** The list as the window draws it. A finished list comes back finished
 *  rather than as nothing: it stays on screen, saying so, until somebody
 *  clears it. */
export async function readBuildPlan(
  project: string,
  address: string,
): Promise<import('../../src/lib/ipc').BuildPlan | null> {
  const stored = await readStoredPlan(project, address);
  if (stored === null) return null;
  const how = progress(stored.tasks);
  return {
    source: stored.source,
    tasks: stored.tasks.map(toWindowTask),
    next: nextOf(stored.tasks)?.n ?? null,
    done: how.done,
    total: how.total,
    finished: stored.finished,
    address,
    elsewhere: await otherListsIn(project, address),
  };
}

/** One at a time, per conversation.
 *
 *  Several of these handlers read the list, change it and write it back, and
 *  the model can call two step tools in one batch. Last write wins is how one
 *  tick undoes another, so they queue instead. */
const planQueue = new Map<string, Promise<unknown>>();

export function onePlanAtATime<T>(project: string, address: string, work: () => Promise<T>): Promise<T> {
  const key = keyOf(project, address);
  const after = (planQueue.get(key) ?? Promise.resolve()).then(work, work);
  // Never left holding a rejection: the next caller waits on the turn, not on
  // whether the last one succeeded.
  planQueue.set(
    key,
    after.then(
      () => undefined,
      () => undefined,
    ),
  );
  return after;
}

/**
 * Every way the model moves its own list.
 *
 * The one hand on the checklist. The app never guesses which step a reply was
 * for — a turn that read three files and wrote a paragraph used to tick one,
 * and a failing test used to fail one. Everything it needs to know comes back
 * in the sentence, because a tool that answers "ok" teaches the model nothing
 * about the list it is working through.
 */
async function moveTheList(
  project: string,
  address: string,
  move: (plan: readonly Task[]) => Moved,
): Promise<string> {
  return onePlanAtATime(project, address, async () => {
    const stored = await readStoredPlan(project, address);
    if (stored === null) return NO_LIST_TO_TICK;
    const { plan, said } = move(stored.tasks);
    if (plan === stored.tasks) return said;
    await writeBuildPlan(project, address, stored.source, plan);
    pushBuildPlan(project, address, await readBuildPlan(project, address));
    return said;
  });
}

/** Which step, when the model did not say. One still owed can only be that
 *  one; two or more and a bare call is a guess the app must not make. */
function whichStep(plan: readonly Task[], n: number | null): number | null {
  if (n !== null) return n;
  if (needsWhich(plan)) return null;
  return nextOf(plan)?.n ?? null;
}

function mustSayWhich(plan: readonly Task[]): string {
  const owed = unfinished(plan)
    .map((one) => `${String(one.n)}. ${one.title}`)
    .join(' · ');
  return `Say which step. Still open: ${owed}.`;
}

/** The list as it stands, for the standing block the system prompt carries. */
export const listNow = async (project: string, address: string): Promise<StoredPlan | null> =>
  readStoredPlan(project, address);

export const stepMoved = async (project: string, address: string, op: StepMove): Promise<string> =>
  moveTheList(project, address, (plan) => {
    const n = whichStep(plan, op.n);
    if (n === null) return { plan, said: mustSayWhich(plan) };
    switch (op.kind) {
      case 'done':
        return tickStep(plan, n, op.why ?? null);
      case 'started':
        return startStep(plan, n);
      case 'failed':
        return failStep(plan, n, op.why ?? '');
      case 'skipped':
        return skipStep(plan, n, op.why ?? '');
      case 'dropped':
        return dropStep(plan, n, op.why ?? '');
      case 'inserted':
        return insertStep(plan, n, op.title ?? '');
    }
  });

/**
 * Write the checklist, or add to the one already there.
 *
 * Same queue as every other change, and the same file — so a list the model
 * wrote is the list the person sees, ticks off and resumes from, with nothing
 * to reconcile. `replace` keeps the ticks of any step whose title survives.
 */
export const layOutThePlan = async (
  project: string,
  address: string,
  titles: readonly string[],
  mode: 'append' | 'replace',
): Promise<string> =>
  onePlanAtATime(project, address, async () => {
    const wanted = titles.map((one) => one.trim()).filter((one) => one !== '');
    if (wanted.length === 0) return 'A checklist needs at least one step.';
    const stored = await readStoredPlan(project, address);
    const source = stored?.source ?? WHAT_THE_MODEL_CALLED_IT;
    const before = stored?.tasks ?? [];
    const tasks =
      mode === 'replace' || before.length === 0
        ? replaceKeepingTicks(before, wanted)
        : addTasks(before, wanted);
    await writeBuildPlan(project, address, source, tasks);
    pushBuildPlan(project, address, await readBuildPlan(project, address));
    const first = nextOf(tasks);
    return `The checklist has ${String(tasks.length)} steps${
      first === null ? '' : `, starting with ${String(first.n)}. “${first.title}”`
    }. Tick each one off with step_done as it lands.`;
  });

/** Cancel the checklist. Through the same queue as every other change: a bare
 *  delete beside an in-flight tick would race the write that follows it and
 *  the list would walk back onto the screen mid-cancel. Says plainly when
 *  there was nothing to cancel rather than claiming a success. */
export const cancelThePlan = async (project: string, address: string): Promise<string> =>
  onePlanAtATime(project, address, async () => {
    const stored = await readStoredPlan(project, address);
    if (stored === null) return NO_LIST_TO_TICK;
    await rm(buildPlanFile(project, address), { force: true }).catch(() => undefined);
    pushBuildPlan(project, address, null);
    return `The checklist “${stored.source}” is cancelled and gone from the screen.`;
  });

/** Say the checklist moved, so it moves on screen while the reply is still
 *  going rather than catching up once nobody is watching. */
export function pushBuildPlan(
  project: string,
  address: string,
  plan: import('../../src/lib/ipc').BuildPlan | null,
): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.buildPlanChanged, { project, address, plan });
}

export async function writeBuildPlan(
  project: string,
  address: string,
  source: string,
  tasks: readonly Task[],
): Promise<void> {
  const file = buildPlanFile(project, address);
  await mkdir(dirname(file), { recursive: true });
  await writeAtomically(file, `${JSON.stringify({ source, tasks }, null, 2)}\n`);
}

function toWindowTask(one: Task): import('../../src/lib/ipc').BuildTask {
  return {
    n: one.n,
    title: one.title,
    acceptance: one.acceptance,
    test: one.test,
    status: one.status,
    note: one.note,
  };
}

/** Which conversation's list. A project has as many as it has tabs, so a
 *  request that names none means the one in front. */
export function listAddress(open: Workspace<Held>, where: Where): string | null {
  const found = conversationAt(open.held, where);
  return found === null ? null : addressOf(open.held, found.held);
}
