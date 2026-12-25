/** The one thing allowed to send a message nobody typed. */

import { app } from 'electron';
import { readdir } from 'node:fs/promises';
import { CHANNEL, type Where } from '../../src/lib/ipc';
import { GoalFile } from '../../src/projects/goals';
import type { Workspace } from '../../src/projects/workspaces';
import { notHere, runHelper } from '../../src/share/run';
import { nextOf, progress } from '../../src/work/buildplan';
import { goalWords, listForGoal, verifyGoal, withElapsed } from '../../src/work/goal';
import { keyOf } from '../../src/work/owner';
import { continuationOwner } from '../continuation-owner';
import { folderFor } from './checkouts';
import { layOutThePlan, listAddress, listNow } from './plans';
import { type Held, projectAt, sessionAt } from './projects';
import { mainWindow, send } from './window';

/**
 * The one thing allowed to send a message nobody typed.
 *
 * There used to be three — a carry-on loop in the window, a goal loop beside it
 * keyed three different ways, and whatever an add-on decided on its own. Each
 * fired on the same settle and none knew the other two existed.
 */
export const continuations = continuationOwner({
  send: (project, address, text, why) => {
    // A round toward the goal is what a round is counted for. Counting them on
    // the settle counted the ones that never went out.
    if (why === 'goal') void countGoalRound(project, address);
    void sendOnTheirBehalf(project, address, text);
  },
  say: (project, address, text) => {
    if (text === '') return;
    const at = address === '' ? undefined : address;
    send(project, { type: 'message-delta', text: `\n\n${text}` }, at);
    send(project, { type: 'message-end' }, at);
  },
  halt: (project, address) => {
    const open = projectAt({ project });
    if (open === null) return;
    const session = sessionAt(open, address === '' ? {} : { conversation: address });
    void session?.stop().catch(() => undefined);
  },
  tell: (one) => {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(CHANNEL.continuation, one);
    /* A goal whose job has come to rest is not working any more, whatever the
       last verdict said. Left active it kept the panel reading Working with a
       clock still counting long after everything had stopped. */
    if (one.resting) void restGoal(one.project, one.address);
  },
  list: async (project, address) => {
    const stored = await listNow(project, address);
    if (stored === null) return null;
    const how = progress(stored.tasks);
    return {
      done: how.done,
      total: how.total,
      next: nextOf(stored.tasks)?.title ?? null,
      finished: stored.finished,
    };
  },
  goal: async (project, address) => {
    const goal = await GoalFile.read(project, app.getPath('userData'), address).catch(() => null);
    if (goal === null || goal.status !== 'active') return null;
    const stored = await listNow(project, address);
    /* Round 0 of a goal writes its own list. If the model could not, the app
       writes one of one step so the loop has something to check against —
       a goal that stood down for want of a checklist is a goal that did
       nothing. */
    if (stored === null || stored.tasks.length === 0) {
      await layOutThePlan(project, address, listForGoal(goal.objective), 'replace');
      return { met: false, reason: goalWords.noStepsEither, objective: goal.objective };
    }
    const how = progress(stored.tasks);
    const plan = { done: how.done, total: how.total, next: nextOf(stored.tasks)?.title ?? null };
    // The checks only matter once the list is settled, and they are slow, so
    // they are not run on every round to be thrown away.
    const checks = how.done < how.total ? null : await runProjectChecks(project, address);
    const verdict = verifyGoal(plan, checks, goal.objective);
    // Met is a change worth writing. Not met is the same goal it was: the round
    // is counted where the round is sent.
    if (verdict.met) {
      await GoalFile.write(
        project,
        app.getPath('userData'),
        { ...withElapsed(goal), status: 'done' },
        address,
      );
    }
    return { ...verdict, objective: goal.objective };
  },
});

/** Which conversations have a card on screen nobody has answered yet.
 *
 * The authority holds the same fact for its own budget and keeps it private.
 * This is the readable half, so the panel can put a copy stopped on a question
 * above the ones quietly getting on with it. */
export const askingSomebody = new Set<string>();

/** Hold the loop back for an answer, and remember that it is held. Both halves
 *  in one call: they were the same fact told twice and drifted apart. */
export function holdForAnswer(project: string, address: string, on: boolean): void {
  continuations.waiting(project, address, on);
  const key = keyOf(project, address);
  if (on) askingSomebody.add(key);
  else askingSomebody.delete(key);
}

/**
 * The goal, when its job comes to rest.
 *
 * Done when the list it was working through is finished, paused when it is not:
 * either way it stops being active, which is what stops its clock.
 */
async function restGoal(project: string, address: string): Promise<void> {
  const userData = app.getPath('userData');
  const goal = await GoalFile.read(project, userData, address).catch(() => null);
  if (goal === null || goal.status !== 'active') return;
  const stored = await listNow(project, address).catch(() => null);
  const how = stored === null ? null : progress(stored.tasks);
  const finished = how !== null && how.total > 0 && how.done >= how.total;
  await GoalFile.write(
    project,
    userData,
    { ...withElapsed(goal), status: finished ? 'done' : 'paused' },
    address,
  ).catch(() => undefined);
}

/** One more round toward the goal, written down so a restart keeps the count. */
async function countGoalRound(project: string, address: string): Promise<void> {
  const userData = app.getPath('userData');
  const goal = await GoalFile.read(project, userData, address).catch(() => null);
  if (goal === null || goal.status !== 'active') return;
  await GoalFile.write(
    project,
    userData,
    { ...withElapsed(goal), iterations: goal.iterations + 1 },
    address,
  ).catch(() => undefined);
}

/**
 * The one path a message the person did not type goes out by.
 *
 * Everything the screen depends on happens here and nowhere else: the job is
 * set so the tab keeps spinning, the words are recorded as the app's own so the
 * waiting line leaves them out, and it goes in behind whatever is running
 * rather than interrupting it.
 */
async function sendOnTheirBehalf(project: string, address: string, text: string): Promise<void> {
  const open = projectAt({ project });
  if (open === null) return;
  const where = address === '' ? {} : { conversation: address };
  const session = sessionAt(open, where);
  if (session === null) return;
  ours.set(keyOf(project, address), [...(ours.get(keyOf(project, address)) ?? []), text]);
  try {
    await session.prompt(text, [], { queue: 'followUp' });
  } catch {
    // A conversation that will not take another message is a conversation that
    // has ended. The line said out loud before this is the answer either way.
  }
}

/** Messages this app queued for itself, per conversation. Drawn in the waiting
 *  line they read as something somebody typed and is waiting for, and they are
 *  neither. */
export const ours = new Map<string, readonly string[]>();

/**
 * The project's own checks, for a goal to be measured against.
 *
 * What the project already says about itself: `run_checks` where there is a
 * checks file, its typecheck where there is a tsconfig, and an honest "no
 * checks" where there is neither. A check that did not run is never a check
 * that passed.
 */
async function runProjectChecks(
  project: string,
  address: string,
): Promise<{ passed: boolean; reason: string } | null> {
  const open = projectAt({ project });
  if (open === null) return null;
  const folder = folderFor(open, address === '' ? {} : { conversation: address });
  const entries = await readdir(folder).catch(() => [] as string[]);
  const hasTs = entries.includes('tsconfig.json') || entries.includes('tsconfig.base.json');
  if (!hasTs) return null;
  const ran = await runHelper('npx', ['--no-install', 'tsc', '--noEmit'], {
    folder,
    patience: 90_000,
  });
  if (notHere(ran)) return null;
  if (ran.code === 0) return { passed: true, reason: 'the typecheck passed.' };
  return { passed: false, reason: ran.said.trim().slice(0, 2000) || 'the typecheck failed.' };
}

/** A card has been answered, so the loop is no longer held back by it. A
 *  click is an answer; before this only typing counted as one. */
export function answered(open: Workspace<Held>, where: Where): void {
  holdForAnswer(open.path, listAddress(open, where) ?? '', false);
}
