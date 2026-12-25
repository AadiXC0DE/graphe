/** The checklist and the goal a conversation is working toward. */

import { app, dialog } from 'electron';
import { readdir, readFile, rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { CHANNEL, whereIn } from '../../src/lib/ipc';
import { GoalFile } from '../../src/projects/goals';
import { notHere, runHelper } from '../../src/share/run';
import { addTasks, replaceKeepingTicks } from '../../src/work/buildplan';
import { type Goal, readStoredGoal } from '../../src/work/goal';
import { folderFor } from '../shell/checkouts';
import {
  buildPlanFile,
  listAddress,
  onePlanAtATime,
  pushBuildPlan,
  readBuildPlan,
  readStoredPlan,
  writeBuildPlan,
} from '../shell/plans';
import { projectAt } from '../shell/projects';
import { mainWindow } from '../shell/window';
import { done, fail, NOTHING_OPEN, PICKER_FAILED } from '../shell/words';
import type { Handle } from './handle';

export function registerPlans(handle: Handle): void {
  handle<import('../../src/lib/ipc').BuildPlan | null>(CHANNEL.buildPlan, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    return done(address === null ? null : await readBuildPlan(open.path, address));
  });

  handle<{ name: string; text: string } | null>(CHANNEL.chooseDocument, async (_event, _args) => {
    if (mainWindow === null || mainWindow.isDestroyed()) return fail(PICKER_FAILED);
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Which requirements document?',
      buttonLabel: 'Build from this',
      properties: ['openFile'],
      filters: [
        { name: 'Documents', extensions: ['md', 'txt', 'markdown', 'rst', 'html'] },
      ],
    });
    const file = picked.filePaths[0];
    if (picked.canceled || file === undefined) return done(null);
    const text = await readFile(file, 'utf8').catch(() => '');
    if (text === '') return fail({ what: 'I could not read that document.', because: 'It may be empty or not plain text.', actionLabel: 'Got it' });
    return done({ name: basename(file), text });
  });

  handle<import('../../src/lib/ipc').BuildPlan>(CHANNEL.buildStart, async (_event, args) => {
    const [sourceRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    return onePlanAtATime(open.path, address, async () => {
      if (typeof sourceRaw !== 'object' || sourceRaw === null) return fail(NOTHING_OPEN);
      const source = sourceRaw as { name?: unknown; text?: unknown; instruction?: unknown };
      const name = typeof source.name === 'string' ? source.name : 'A document';
      if (typeof source.text !== 'string') return fail(NOTHING_OPEN);
      // Start the plan empty — the planning turn that fills it runs in the
      // conversation, where its steps show themselves before anything changes.
      // Empty is a list being worked out, not the absence of one, which is why
      // it now reads back rather than looking like nothing.
      await writeBuildPlan(open.path, address, name, []);
      const read = await readBuildPlan(open.path, address);
      return done(
        read ?? {
          source: name,
          tasks: [],
          next: null,
          done: 0,
          total: 0,
          finished: false,
          address,
          elsewhere: 0,
        },
      );
    });
  });

  handle<import('../../src/lib/ipc').BuildPlan | null>(CHANNEL.buildSave, async (_event, args) => {
    const [stepsRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    return onePlanAtATime(open.path, address, async () => {
      // A document-to-build brings its own plan; a plan approved in the
      // conversation creates one of its own when there is none yet — a normal
      // long task gets the same checklist above the box.
      const prior = await readStoredPlan(open.path, address);
      const source = prior?.source ?? 'The plan';
      const steps = Array.isArray(stepsRaw)
        ? (stepsRaw as { title?: unknown }[])
        : [];
      const titles = steps
        .map((one) => (typeof one.title === 'string' ? one.title : ''))
        .filter((one) => one.trim() !== '');
      if (titles.length === 0) return done(await readBuildPlan(open.path, address));
      // A step whose words survive keeps its tick; one that failed comes back as
      // still to do, because a failure is work owed.
      const tasks = replaceKeepingTicks(prior?.tasks ?? [], titles);
      await writeBuildPlan(open.path, address, source, tasks);
      pushBuildPlan(open.path, address, await readBuildPlan(open.path, address));
      return done(await readBuildPlan(open.path, address));
    });
  });

  /* Steps found while building. The only thing left of the old tracker: the
     window never closes a step any more — the model says which one moved, and
     `step_done` is the one hand on the list. */
  handle<import('../../src/lib/ipc').BuildPlan | null>(CHANNEL.buildAdvance, async (_event, args) => {
    const [opRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    return onePlanAtATime(open.path, address, async () => {
      const stored = await readStoredPlan(open.path, address);
      if (stored === null) return fail(NOTHING_OPEN);
      const op = opRaw as import('../../src/lib/ipc').BuildAdvance | null;
      if (op === null || typeof op !== 'object' || op.kind !== 'add' || !Array.isArray(op.titles)) {
        return done(await readBuildPlan(open.path, address));
      }
      const tasks = addTasks(
        stored.tasks,
        op.titles.filter((one) => typeof one === 'string'),
      );
      await writeBuildPlan(open.path, address, stored.source, tasks);
      pushBuildPlan(open.path, address, await readBuildPlan(open.path, address));
      return done(await readBuildPlan(open.path, address));
    });
  });

  handle<null>(CHANNEL.buildCancel, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    if (address === null) return done(null);
    return onePlanAtATime(open.path, address, async () => {
      await rm(buildPlanFile(open.path, address), { force: true }).catch(() => undefined);
      pushBuildPlan(open.path, address, null);
      return done(null);
    });
  });

  handle<Goal | null>(CHANNEL.goalLoad, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    if (address === null) return done(null);
    const userData = app.getPath('userData');
    const found = await GoalFile.read(open.path, userData, address);
    if (found !== null) return done(found);
    // A goal written when there was one per project belongs to whichever
    // conversation asks for it first, and only once.
    const older = await GoalFile.read(open.path, userData);
    if (older === null) return done(null);
    await GoalFile.write(open.path, userData, older, address);
    await GoalFile.clear(open.path, userData);
    return done(older);
  });

  handle<null>(CHANNEL.goalSave, async (_event, args) => {
    const [raw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    // Read the same way it is read back, so nothing half-shaped reaches disk.
    const goal = readStoredGoal(raw);
    if (goal === null) return fail(NOTHING_OPEN);
    await GoalFile.write(open.path, app.getPath('userData'), goal, address);
    return done(null);
  });

  handle<null>(CHANNEL.goalClear, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    if (address === null) return done(null);
    await GoalFile.clear(open.path, app.getPath('userData'), address);
    return done(null);
  });

  handle<{ passed: boolean; reason: string }>(CHANNEL.goalVerify, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    // A check that did not run is not a check that passed: a goal must never
    // be marked met on the strength of verification that never happened.
    if (open === null) return done({ passed: false, reason: 'No project open to check.' });
    const folder = folderFor(open, where);
    const entries = await readdir(folder).catch(() => [] as string[]);
    const hasTs = entries.includes('tsconfig.json') || entries.includes('tsconfig.base.json');
    if (!hasTs) return done({ passed: false, reason: 'No typecheck config in this project, so the check did not run.' });
    const ran = await runHelper('npx', ['--no-install', 'tsc', '--noEmit'], { folder, patience: 90_000 });
    if (notHere(ran)) return done({ passed: false, reason: 'TypeScript is not installed here, so the check did not run.' });
    if (ran.code === 0) return done({ passed: true, reason: 'typecheck passed.' });
    const reason = ran.said.trim().slice(0, 2000) || 'typecheck failed';
    return done({ passed: false, reason });
  });
}
