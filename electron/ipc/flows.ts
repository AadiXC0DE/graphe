/** Canvas flows, and running one. */

import { app } from 'electron';
import { newRunId } from '../../src/domain/identity';
import { CHANNEL, whereIn } from '../../src/lib/ipc';
import { FlowFile, FlowFileUnreadable } from '../../src/projects/flows';
import {
  canStart,
  type Flow as CanvasFlow,
  readFlowStrict,
  type Run as CanvasRun,
  type Standing,
  withFlow,
  withoutFlow,
} from '../../src/work/canvas';
import { continued, drive, LANE_0, resumed, stopped } from '../services/flow-runner';
import { runnerPortFor, standingAt } from '../shell/canvas-lanes';
import {
  beginRun,
  clearStartingFlowRun,
  driverGate,
  drivingFlowRuns,
  invalidatedFlowRuns,
  keepStoppedOnDisk,
  liveRunKey,
  liveRuns,
  nextFlowRunGeneration,
  NOT_RUNNING,
  pushFlow,
  RUNNING_ALREADY,
  settledRun,
  startingFlowRuns,
  stoppingBarrier,
  stoppingFlowRuns,
  withRunFor,
} from '../shell/canvas-runs';
import { log } from '../shell/log';
import { projectAt } from '../shell/projects';
import { localWorkspaceFor, recordedWorkspace } from '../shell/registry';
import { done, fail, NO_SUCH_ENTRY, NOTHING_OPEN } from '../shell/words';
import type { Handle } from './handle';

export function registerFlows(handle: Handle): void {
  /** The canvases of one project, newest first.
   *
   * Read on every ask rather than cached: the runner writes this file on every
   * step of a run, and a window holding a copy of its own would draw a card
   * that stopped moving. */
  handle<readonly CanvasFlow[]>(CHANNEL.flowList, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return done<readonly CanvasFlow[]>([]);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    try {
      const held = await FlowFile.read(projectId, userData, open.path);
      const now = Date.now();
      const recovered = held.map((flow) => {
        const last = flow.runs[0];
        const key = liveRunKey(open.path, flow.id);
        if ((last?.state !== 'running' && last?.state !== 'needs-you') || liveRuns.has(key) || startingFlowRuns.has(key)) return flow;
        return {
          ...flow,
          runs: [{ ...last, state: 'interrupted' as const, endedAt: now }, ...flow.runs.slice(1)],
          updatedAt: now,
        };
      });
      if (recovered.some((flow, index) => flow !== held[index])) {
        await FlowFile.transact(projectId, userData, open.path, (current) => current.map((flow) => {
          const last = flow.runs[0];
          const key = liveRunKey(open.path, flow.id);
          if ((last?.state !== 'running' && last?.state !== 'needs-you') || liveRuns.has(key) || startingFlowRuns.has(key)) return flow;
          return { ...flow, runs: [{ ...last, state: 'interrupted' as const, endedAt: now }, ...flow.runs.slice(1)], updatedAt: now };
        }));
      }
      return done(recovered);
    } catch (cause) {
      if (cause instanceof FlowFileUnreadable) {
        return fail({ what: 'I could not read these canvases.', because: 'The canvas file was kept unchanged. Move it aside or restore a valid copy, then try again.', actionLabel: 'Try again' });
      }
      throw cause;
    }
  });

  /**
   * Write one canvas back.
   *
   * The runs are the runner's, so a save from the window never carries them:
   * a drawing changes what a flow *would* do, and the record of what it did is
   * replaced only by the thing that did it. The answer is the flow as kept,
   * runs included, so the window draws the same one the shell holds.
   */
  handle<CanvasFlow>(CHANNEL.flowSave, async (_event, args) => {
    const [raw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const wanted = readFlowStrict(raw);
    if (wanted === null) {
      return fail(NO_SUCH_ENTRY);
    }
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const key = liveRunKey(open.path, wanted.id);
    if (liveRuns.has(key) || startingFlowRuns.has(key) || stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    let kept: CanvasFlow | null = null;
    await FlowFile.transact(projectId, userData, open.path, (held) => {
      const known = held.find((one) => one.id === wanted.id);
      kept = {
        ...wanted,
        runs: known?.runs ?? [],
        createdAt: known?.createdAt ?? wanted.createdAt,
        updatedAt: Date.now(),
      };
      return withFlow(held, kept);
    });
    if (kept === null) return fail(NO_SUCH_ENTRY);
    return done(kept);
  });

  handle<null>(CHANNEL.flowDelete, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    // A run that is going is stopped first: a canvas somebody threw away must
    // not still be sending turns into a conversation nobody can see.
    const key = liveRunKey(open.path, id);
    if (startingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    if (stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    invalidatedFlowRuns.add(key);
    const live = liveRuns.get(key);
    const barrier = live === undefined
      ? (stoppingFlowRuns.get(key) ?? Promise.resolve())
      : stoppingBarrier(key, live);
    // Keep this generation invalidated for the rest of the sitting. A late
    // callback must not repopulate a just-deleted flow after the barrier.
    const deletion = (async () => {
      // This await is inside the reserved operation: Start/Delete cannot slip
      // through while stopped() is still asking the provider to cancel.
      if (live !== undefined) await stopped(live.flow, live.run, live.port).catch(() => undefined);
      await barrier;
      if (live !== undefined && liveRuns.get(key) === live) {
        await settledRun(live, { ...live.run, state: 'stopped', endedAt: Date.now() });
      }
      await FlowFile.transact(projectId, userData, open.path, (current) => withoutFlow(current, id));
    })();
    stoppingFlowRuns.set(key, deletion);
    try {
      await deletion;
    } finally {
      if (stoppingFlowRuns.get(key) === deletion) stoppingFlowRuns.delete(key);
    }
    return done(null);
  });

  /**
   * Start a run.
   *
   * The whole of what a canvas is: a record with a run id, driven by the shell
   * and advanced on the settle of the turns it sent. The window is told every
   * change and is not what moves any of it. */
  handle<CanvasRun>(CHANNEL.flowStart, async (_event, args) => {
    const [id] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const origin = where.conversation === undefined ? null : await recordedWorkspace(where.conversation);
    const originWorkspaceId = origin !== null && origin.projectId === projectId ? origin.workspaceId : null;
    const held = await FlowFile.read(projectId, userData, open.path);
    const flow = held.find((one) => one.id === id);
    if (flow === undefined) return fail(NO_SUCH_ENTRY);
    const key = liveRunKey(open.path, id);
    if (liveRuns.has(key) || startingFlowRuns.has(key) || stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    invalidatedFlowRuns.delete(key);
    const generation = nextFlowRunGeneration(key);
    startingFlowRuns.set(key, generation);
    let standing: Standing;
    try {
      standing = await standingAt(origin?.projectId === projectId ? origin.cwd : open.path);
    } catch {
      clearStartingFlowRun(key, generation);
      return fail({ what: 'I could not read this branch.', because: 'Git did not answer, so the canvas was not started.', actionLabel: 'Try again' });
    }
    const may = canStart(flow, standing);
    if (!may.ok) {
      clearStartingFlowRun(key, generation);
      return fail({ what: 'This canvas cannot start yet.', because: may.because, actionLabel: 'Got it' });
    }
    const run: CanvasRun = {
      id: newRunId(),
      state: 'running',
      startedAt: Date.now(),
      endedAt: null,
      lanes: [{ id: LANE_0, workspaceId: '', conversationId: null, branch: null }],
      blocks: {},
      spent: null,
    };
    try {
      return done(await beginRun(open.path, projectId, userData, flow, run, generation, originWorkspaceId));
    } finally {
      clearStartingFlowRun(key, generation);
    }
  });

  handle<CanvasRun>(CHANNEL.flowStop, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const key = liveRunKey(open.path, id);
    const live = liveRuns.get(key);
    if (live === undefined) return fail(NOT_RUNNING);
    if (stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    const barrier = stoppingBarrier(key, live);
    let over = live.run;
    let persistenceFailure: unknown = null;
    const stopping = (async () => {
      over = await stopped(live.flow, live.run, live.port);
      await barrier;
      try {
        await keepStoppedOnDisk(open.path, projectId, userData, live.flow, over, live.generation);
      } catch (cause) {
        persistenceFailure = cause;
        log.line('warn', 'could not persist stopped canvas', {
          project: open.path,
          flow: id,
          cause: cause instanceof Error ? cause.message : String(cause),
        });
      } finally {
        if (liveRuns.get(key) === live) await settledRun(live, over);
      }
    })();
    // Keep Start blocked through the terminal stopped write and lease cleanup,
    // not merely through the driver's own promise.
    stoppingFlowRuns.set(key, stopping);
    try {
      await stopping;
    } finally {
      if (stoppingFlowRuns.get(key) === stopping) stoppingFlowRuns.delete(key);
    }
    // The normal runner callback is generation-invalidated during Stop, so
    // publish the terminal snapshot explicitly after its persistence attempt;
    // this also keeps the renderer truthful when that persistence attempt fails.
    pushFlow(open.path, withRunFor(live.flow, over));
    if (persistenceFailure !== null) {
      return fail({
        what: 'The canvas stopped, but its final state was not saved.',
        because: persistenceFailure instanceof Error ? persistenceFailure.message : String(persistenceFailure),
        actionLabel: 'Try again',
      });
    }
    return done(over);
  });

  handle<CanvasRun>(CHANNEL.flowContinue, async (_event, args) => {
    const [id, block] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || typeof block !== 'string') return fail(NO_SUCH_ENTRY);
    const key = liveRunKey(open.path, id);
    const live = liveRuns.get(key);
    if (live === undefined) return fail(NOT_RUNNING);
    if (stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    if (drivingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    const driver = driverGate();
    live.driverDone = driver.promise;
    // The gate opens in the live run, which `changed` has already written and
    // pushed, so the wave below starts from where the run really is.
    let over: CanvasRun;
    try {
      over = continued(live.flow, live.run, live.port, block);
    } catch (cause) {
      driver.resolve();
      throw cause;
    }
    live.run = over;
    if (over.state !== 'running') {
      driver.resolve();
      return done(over);
    }
    drivingFlowRuns.add(key);
    try {
      return done(
        await drive(live.flow, over, live.port).then((run) => settledRun(live, run)),
      );
    } finally {
      driver.resolve();
      drivingFlowRuns.delete(key);
    }
  });

  /**
   * Carry on a run the app did not finish.
   *
   * The lanes are kept, so every conversation — and every worktree branch — is
   * the one the run was already working in. What did not finish runs again from
   * its beginning, which is the only honest thing to do with a turn nobody is
   * waiting on any more. */
  handle<CanvasRun>(CHANNEL.flowResume, async (_event, args) => {
    const [id] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const held = await FlowFile.read(projectId, userData, open.path);
    const flow = held.find((one) => one.id === id);
    if (flow === undefined) return fail(NO_SUCH_ENTRY);
    const last = flow.runs[0];
    if (last === undefined) return fail(NOT_RUNNING);
    const key = liveRunKey(open.path, id);
    if (liveRuns.has(key) || startingFlowRuns.has(key) || stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    invalidatedFlowRuns.delete(key);
    const generation = nextFlowRunGeneration(key);
    startingFlowRuns.set(key, generation);
    // Everything that did not finish is cleared so it runs again from its own
    // beginning: a turn nobody was waiting on any more is not half done.
    const carried = { ...flow, runs: flow.runs.slice(1) };
    const port = runnerPortFor(open.path, carried, () => undefined, last.id);
    const recoverable = last.state === 'running'
      ? { ...last, state: 'interrupted' as const, endedAt: Date.now() }
      : last;
    const going = resumed(recoverable, port);
    try {
      return done(await beginRun(open.path, projectId, userData, carried, going, generation));
    } finally {
      clearStartingFlowRun(key, generation);
    }
  });
}
