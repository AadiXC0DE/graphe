/** The canvas runs that are going, and what of them is kept on disk. */

import { app } from 'electron';
import { runOwner } from '../../src/domain/events';
import { asConversationId } from '../../src/domain/identity';
import { CHANNEL, type Trouble } from '../../src/lib/ipc';
import { FlowFile } from '../../src/projects/flows';
import {
  type Flow as CanvasFlow,
  type Run as CanvasRun,
  withFlow,
  withRun,
} from '../../src/work/canvas';
import { drive, type RunnerPort, stopped } from '../services/flow-runner';
import { tookRunNoteAway, wroteRunNote } from '../services/run-record';
import { canonical } from '../services/workspace-registry';
import { runnerPortFor } from './canvas-lanes';
import { log } from './log';
import { mainWindow } from './window';

/** Every run this shell is driving, by flow. A stop, a continue and a resume
 *  are presses about a run that is already going, so each finds the live one
 *  rather than working it out again from a file the runner owns. */
type LiveCanvasRun = {
  project: string;
  flow: CanvasFlow;
  run: CanvasRun;
  port: RunnerPort;
  generation: number;
  driverDone: Promise<void>;
};

export const liveRuns = new Map<string, LiveCanvasRun>();

export const startingFlowRuns = new Map<string, number>();

/** A live run may have one driver only; Continue and a late Start response
 *  must not advance the same gate/wave twice. */
export const drivingFlowRuns = new Set<string>();

/** Owner-qualified run keys prevent an id from one project controlling another. */
export const liveRunKey = (project: string, flow: string): string => `${canonical(project)}\u0000${flow}`;

/** A deleted flow invalidates callbacks already queued by its runner. */
export const invalidatedFlowRuns = new Set<string>();

/** A Stop/Delete may return the run's stopped snapshot before its driver has
 * drained. Keep the owner blocked until that driver is genuinely finished. */
export const stoppingFlowRuns = new Map<string, Promise<void>>();

/** Monotonic in-process generations reject callbacks from an older execution
 * even after a later Start clears its invalidation marker. */
const flowRunGenerations = new Map<string, number>();

export function nextFlowRunGeneration(key: string): number {
  const next = (flowRunGenerations.get(key) ?? 0) + 1;
  flowRunGenerations.set(key, next);
  return next;
}

export function clearStartingFlowRun(key: string, generation: number): void {
  if (startingFlowRuns.get(key) === generation) startingFlowRuns.delete(key);
}

function canvasRunNote(project: string, flow: string, generation: number, run: string): string {
  return `canvas-run:${JSON.stringify([canonical(project), flow, generation, run])}`;
}

export function stoppingBarrier(key: string, live: LiveCanvasRun): Promise<void> {
  const prior = stoppingFlowRuns.get(key);
  if (prior !== undefined) return prior;
  invalidatedFlowRuns.add(key);
  const barrier = live.driverDone.finally(() => {
    if (stoppingFlowRuns.get(key) === barrier) stoppingFlowRuns.delete(key);
  });
  stoppingFlowRuns.set(key, barrier);
  return barrier;
}

export function driverGate(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

export const RUNNING_ALREADY: Trouble = {
  what: 'This canvas is already going.',
  because: 'Stop it first if you want to start it again. Nothing of the run so far has been lost.',
  actionLabel: 'Got it',
};

export const NOT_RUNNING: Trouble = {
  what: 'That canvas is not going any more.',
  because: 'It finished, or it was stopped, so there is nothing left to press about. Start it again and it will begin from the top.',
  actionLabel: 'Got it',
};

/** Write a flow back, replacing it by id and keeping the rest of the file. */
async function keepFlows(projectId: string, userData: string, flow: CanvasFlow): Promise<void> {
  await FlowFile.transact(projectId, userData, null, (held) => withFlow(held, flow));
}

/**
 * Start driving a run, and tell the window every change it makes.
 *
 * The run is registered before the first wave so a Stop pressed while a turn is
 * out finds it — that is the only moment Stop is worth pressing — and its note
 * goes on disk so a launch after a crash reports the run it cut off rather than
 * pretending it finished.
 */
export async function beginRun(
  project: string,
  projectId: string,
  userData: string,
  flow: CanvasFlow,
  run: CanvasRun,
  generation: number,
  originWorkspaceId: string | null = null,
): Promise<CanvasRun> {
  const held = await FlowFile.read(projectId, userData);
  // The runs the runner already owns come from the file, never from the copy
  // the window sent: a save is a drawing, and the record of what ran is not.
  const starting = {
    ...flow,
    runs: held.find((one) => one.id === flow.id)?.runs ?? flow.runs,
    updatedAt: Date.now(),
  };
  const driver = driverGate();
  const driverDone = driver.promise;
  const port = runnerPortFor(project, starting, (moved) => {
    const key = liveRunKey(project, flow.id);
    if (invalidatedFlowRuns.has(key) || flowRunGenerations.get(key) !== generation) return;
    const live = liveRuns.get(key);
    if (live === undefined || live.generation !== generation) return;
    live.run = moved;
    // Written on every step and pushed on every step: a card that says Running
    // while the file says otherwise is a card somebody stops trusting.
    void keepFlowsOnDisk(project, projectId, userData, starting, moved, generation)
      .then(() => {
        const current = liveRuns.get(key);
        if (!invalidatedFlowRuns.has(key) && flowRunGenerations.get(key) === generation && current?.generation === generation) {
          pushFlow(project, withRunFor(starting, moved));
        }
      })
      .catch(() => {
        // A persistence failure must not become an unhandled rejection or leave
        // the UI claiming that a run is still live. Invalidate later callbacks,
        // publish a truthful terminal snapshot, and release the run's leases.
        const current = liveRuns.get(key);
        if (current === undefined || current.generation !== generation || current.run.state === 'failed') return;
        invalidatedFlowRuns.add(key);
        const was = current.run;
        const failed: CanvasRun = { ...was, state: 'failed', endedAt: Date.now() };
        current.run = failed;
        pushFlow(project, withRunFor(starting, failed));
        void (async () => {
          // A persistence failure is a run failure, but stopping the runner is
          // still required: otherwise a provider can keep sending turns after
          // the UI has already drawn Failed and leases have been released.
          const barrier = stoppingBarrier(key, current);
          const over = await stopped(starting, was, current.port);
          await barrier;
          if (liveRuns.get(key) === current) await settledRun(current, over);
        })().catch(() => undefined);
      });
  }, `flow-${run.id}`, originWorkspaceId);
  const key = liveRunKey(project, flow.id);
  liveRuns.set(key, { project, flow: starting, run, port, generation, driverDone });
  const failSetup = async (): Promise<CanvasRun> => {
    const failed: CanvasRun = { ...run, state: 'failed', endedAt: Date.now() };
    liveRuns.delete(key);
    await port.release?.().catch(() => undefined);
    await keepFlowsOnDisk(project, projectId, userData, starting, failed, generation).catch(() => undefined);
    pushFlow(project, withRunFor(starting, failed));
    await finishRun(canvasRunNote(project, flow.id, generation, run.id)).catch((cause) => {
      reportRunNoteFailure(project, flow.id, cause);
    });
    driver.resolve();
    return failed;
  };
  try {
    // Lane admission belongs to the runner's current wave. Admitting every
    // persisted lane up front can consume the board before the first wave and
    // deadlock a resumed flow with more lanes than the machine allows.
    await keepFlows(projectId, userData, withRunFor(starting, run));
    pushFlow(project, withRunFor(starting, run));
    await wroteRunNote(
      userData,
      {
        conversationId: asConversationId(canvasRunNote(project, flow.id, generation, run.id)),
        workspaceId: null,
        status: 'running',
        ownerId: runOwner(run.id),
        runtimeEpoch: null,
        writtenAt: Date.now(),
      },
      project,
    );
  } catch {
    return failSetup();
  }
  // Setup is the only phase that needs the Start reservation. Once the run
  // is admitted and its note is durable, Delete/Stop must be allowed to cancel
  // the active driver through the live-run barrier.
  clearStartingFlowRun(key, generation);
  drivingFlowRuns.add(key);
  let driven: CanvasRun;
  try {
    // The runner admits a board-sized wave; completed lanes release their
    // board slot through the port, so later waves can make progress.
    driven = await drive(starting, run, port);
  } catch {
    // A port/stream failure outside the runner's block boundary must still
    // become a terminal run. Otherwise the live map and in-flight note strand
    // a canvas as Running forever and a later Start is refused indefinitely.
    const failed: CanvasRun = {
      ...run,
      state: 'failed',
      endedAt: Date.now(),
    };
    const live = liveRuns.get(key);
    if (live !== undefined) live.run = failed;
    if (!invalidatedFlowRuns.has(key)) {
      await keepFlowsOnDisk(project, projectId, userData, starting, failed, generation).catch(() => undefined);
      pushFlow(project, withRunFor(starting, failed));
    }
    liveRuns.delete(key);
    await port.release?.().catch(() => undefined);
    await finishRun(canvasRunNote(project, flow.id, generation, run.id)).catch((cause) => {
      reportRunNoteFailure(project, flow.id, cause);
    });
    driver.resolve();
    return failed;
  } finally {
    drivingFlowRuns.delete(key);
  }
  const live = liveRuns.get(key);
  if (live !== undefined) live.run = driven;
  /* Pushed once more, from the run the machine came back with. Every tick has
     already pushed its own step, and the window folds them in order — but the
     last one is the one that says `done`, and a run must not be left on screen
     saying it is working when the file says it finished. */
  if (!invalidatedFlowRuns.has(key)) pushFlow(project, withRunFor(starting, driven));
  if (live !== undefined) {
    const answer = await settledRun(live, driven);
    driver.resolve();
    return answer;
  }
  await finishRun(canvasRunNote(project, flow.id, generation, run.id)).catch((cause) => {
    reportRunNoteFailure(project, flow.id, cause);
  });
  driver.resolve();
  return driven;
}

/** The flow with one run on it, written down and pushed. */
export function withRunFor(flow: CanvasFlow, run: CanvasRun): CanvasFlow {
  return { ...withRun(flow, run), updatedAt: Date.now() };
}

/** A run's latest state, into the flow's own file. Read fresh each time, because
 *  the drawings and the runs live in one document and the window may have
 *  written a drawing in between. */
async function keepFlowsOnDisk(
  project: string,
  projectId: string,
  userData: string,
  flow: CanvasFlow,
  run: CanvasRun,
  generation: number,
): Promise<void> {
  await FlowFile.transact(projectId, userData, null, (held) => {
    const key = liveRunKey(project, flow.id);
    if (invalidatedFlowRuns.has(key) || flowRunGenerations.get(key) !== generation) return held;
    const known = held.find((one) => one.id === flow.id);
    if (known === undefined) return held;
    return withFlow(held, withRunFor(known, run));
  });
}

/** Persist a terminal Stop snapshot after its generation has been invalidated.
 * Ordinary callbacks are blocked once stopping starts, but Stop still needs a
 * durable stopped record rather than letting recovery reinterpret it as stale
 * running work. */
export async function keepStoppedOnDisk(
  project: string,
  projectId: string,
  userData: string,
  flow: CanvasFlow,
  run: CanvasRun,
  generation: number,
): Promise<void> {
  await FlowFile.transact(projectId, userData, null, (held) => {
    const key = liveRunKey(project, flow.id);
    if (flowRunGenerations.get(key) !== generation) return held;
    const known = held.find((one) => one.id === flow.id);
    return known === undefined ? held : withFlow(held, withRunFor(known, run));
  });
}

/** Everything a press has to say once a drive has come back. */
export async function settledRun(
  live: LiveCanvasRun,
  run: CanvasRun,
): Promise<CanvasRun> {
  live.run = run;
  if (run.state === 'running' || run.state === 'needs-you') return run;
  const key = liveRunKey(live.project, live.flow.id);
  liveRuns.delete(key);
  drivingFlowRuns.delete(key);
  await live.port.release?.().catch(() => undefined);
  await finishRun(canvasRunNote(live.project, live.flow.id, live.generation, live.run.id)).catch((cause) => {
    reportRunNoteFailure(live.project, live.flow.id, cause);
  });
  return run;
}

/** A run that has ended: its note comes off disk, so the next launch reports
 *  nothing about a run that finished. */
async function finishRun(noteId: string): Promise<void> {
  await tookRunNoteAway(app.getPath('userData'), noteId);
}

function reportRunNoteFailure(project: string, flow: string, cause: unknown): void {
  log.line('warn', 'could not clear canvas run note', {
    project,
    flow,
    cause: cause instanceof Error ? cause.message : String(cause),
  });
}

/** Every run change, to the window. One place, so the push and the file never
 *  disagree about what happened. */
export function pushFlow(project: string, flow: CanvasFlow): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.flowChanged, { project, flow });
}
