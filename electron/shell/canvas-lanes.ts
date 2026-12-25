/** What a canvas run does with the project: a lane, a turn in it, its checks and
 *  its review. */

import { app } from 'electron';
import { readFile } from 'node:fs/promises';
import { evaluate } from '../../src/agent/guard/policy';
import { checksBrief, projectChecks, usualChecks } from '../../src/agent/pi/checks';
import { openingFor, openingIn } from '../../src/agent/pi/conversations';
import { parseReview, trimDiff } from '../../src/agent/pi/review';
import type { AgentEvent, Money } from '../../src/agent/types';
import { ProjectHistory } from '../../src/history/repo';
import { createWorktree, dropWorktree } from '../../src/history/worktree';
import { runLine } from '../../src/share/run';
import { alwaysFile, alwaysFrom, commandFor } from '../../src/work/always';
import type { Flow as CanvasFlow, Lane, Run as CanvasRun, Standing } from '../../src/work/canvas';
import { capsNow } from '../../src/work/capacity';
import { LANE_0, type RunnerPort, type Settled, type TurnOptions } from '../services/flow-runner';
import {
  canonical,
  markDeleted,
  workspaceById,
  type WorkspaceRecord,
} from '../services/workspace-registry';
import { imageCards, paperWords, promptAttachments } from './attachments';
import { folderFor, freshCheckout } from './checkouts';
import { startConversation, type Started } from './conversations';
import { workspaceLocks } from './folder-line';
import { gitRun, gitRunHereFor, headSha, readGitStatus } from './git';
import { ghJSON } from './github';
import { conversationAt, projectAt, putDown } from './projects';
import {
  loadWorkspaceIndex,
  localWorkspaceFor,
  nameConversation,
  noteConversationWorkspace,
  recordedWorkspace,
  rememberLineage,
  saveWorkspaceIndex,
  setWorkspaceIndex,
  workspaceIndex,
  worktreeWorkspaceFor,
} from './registry';
import { streamWatchers } from './window';

let activeFlowWorktreeLanes = 0;

/** Process-wide worktree admission. A run may have more ready branches than
 * the board can hold; opens wait here and are woken when another run releases
 * a lane, rather than leaving a canvas permanently in Waiting for room. */
type FlowWorktreeWaiter = { resolve: () => void; stopped: () => boolean };

const flowWorktreeRoomWaiters = new Set<FlowWorktreeWaiter>();

function wakeFlowWorktreeRoomWaiters(force = false): void {
  if (force) {
    for (const next of flowWorktreeRoomWaiters) {
      if (!next.stopped()) continue;
      flowWorktreeRoomWaiters.delete(next);
      next.resolve();
    }
    return;
  }
  let room = Math.max(0, capsNow().board - activeFlowWorktreeLanes);
  while (room > 0 && flowWorktreeRoomWaiters.size > 0) {
    const next = flowWorktreeRoomWaiters.values().next().value as FlowWorktreeWaiter | undefined;
    if (next === undefined) break;
    flowWorktreeRoomWaiters.delete(next);
    room -= 1;
    next.resolve();
  }
}

async function reserveFlowWorktreeLane(stopped: () => boolean): Promise<void> {
  if (capsNow().board <= 0) throw new Error('No worktree capacity is available on this machine.');
  while (activeFlowWorktreeLanes >= capsNow().board) {
    if (stopped()) throw new Error('This flow has stopped.');
    await new Promise<void>((resolve) => {
      const waiter: FlowWorktreeWaiter = { resolve, stopped };
      flowWorktreeRoomWaiters.add(waiter);
    });
  }
  if (stopped()) throw new Error('This flow has stopped.');
  activeFlowWorktreeLanes += 1;
}

async function waitForFlowWorktreeRoom(stopped: () => boolean): Promise<void> {
  while (capsNow().board > 0 && activeFlowWorktreeLanes >= capsNow().board) {
    if (stopped()) return;
    await new Promise<void>((resolve) => {
      flowWorktreeRoomWaiters.add({ resolve, stopped });
    });
  }
}

function releaseFlowWorktreeLane(): void {
  activeFlowWorktreeLanes = Math.max(0, activeFlowWorktreeLanes - 1);
  wakeFlowWorktreeRoomWaiters();
}

/**
 * Listen to one conversation's events as they are sent to the window.
 *
 * A canvas block's turn has to be counted in its own terms — what it said, how
 * many rounds, what it cost — and the only place those exist is the stream the
 * session already produces. Tapping it here rather than reading the thread back
 * afterwards means a turn that failed still reports what it managed to say.
 */
function watchSession(conversation: string, hear: (event: AgentEvent) => void): () => void {
  const mine = (at: string, event: AgentEvent): void => {
    if (at === conversation) hear(event);
  };
  streamWatchers.add(mine);
  return () => {
    streamWatchers.delete(mine);
  };
}

/** What the shell has to say here, because it is the one that decided. */
const CANVAS_WORDS = {
  noProject: 'That canvas belongs to a project that is not open.',
  noConversation: 'That lane had no conversation to send into.',
  noRoom: 'That lane could not be opened.',
  noVerdict:
    'That turn did not come back with a verdict. A review ends with a review block naming ships, needs-work or do-not-land.',
  noUrl: 'The turn finished but github did not answer with a url.',
  refusedCheck: (name: string): string =>
    `“${name}” is not something I will run on my own, so this check did not run.`,
} as const;

/** How long one of the project's own checks is given. A check that hangs must
 *  not hold a run nobody is watching for the rest of the afternoon. */
const CHECK_PATIENCE = 10 * 60_000;

/** Where a conversation is in front of a person, so a flow's review knows what
 *  the lane has changed since the run began. Filled when a lane opens. */
const laneHeads = new Map<string, string>();

/** Whether the project is on its own default branch, which is the one fact
 *  `canStart` cannot work out for itself. A pull request off the default branch
 *  is not a pull request, and the block says so. */
export async function standingAt(project: string): Promise<Standing> {
  const git = await readGitStatus(project);
  if (git === null || git.branch === null) return 'default-branch';
  // The remote's own HEAD is the one answer git keeps; a project with no remote
  // falls back to the two names a first branch is given.
  const head = await gitRun(project, [
    'symbolic-ref',
    '--quiet',
    '--short',
    'refs/remotes/origin/HEAD',
  ]);
  const trunk = head.code === 0 ? (head.out ?? '').trim().replace(/^origin\//, '') : '';
  if (trunk !== '') return git.branch === trunk ? 'default-branch' : 'branch';
  return git.branch === 'main' || git.branch === 'master' ? 'default-branch' : 'branch';
}

/** One block's turn, in the terms the machine counts: what it said, how many
 *  rounds the model answered, and what those rounds cost. */
type Turned = { said: string; turns: number; spent: Money | null };

function addCanvasSpend(one: Money | null, other: Money | null): Money | null {
  if (one === null) return other;
  if (other === null || one.currency !== other.currency) return one;
  return { minor: one.minor + other.minor, currency: one.currency };
}

/**
 * Send one turn into a lane's conversation and settle when it has finished.
 *
 * The session's own stream is watched from just before the prompt to just after
 * it returns, so what counts against this block is this block's turn and not
 * whatever the conversation said earlier. `prompt` itself resolves at the
 * settle — retries, continuations and tidying included — so there is no second
 * clock to keep in step with Pi's own.
 */
async function turnInLane(
  project: string,
  lane: Lane,
  text: string,
  options: TurnOptions,
): Promise<Turned | { failure: string }> {
  const home = projectAt({ project });
  if (home === null) return { failure: CANVAS_WORDS.noProject };
  if (lane.conversationId === null) return { failure: CANVAS_WORDS.noConversation };
  const found = conversationAt(home.held, { conversation: lane.conversationId });
  if (found === null) return { failure: CANVAS_WORDS.noConversation };
  const session = found.held;

  let said = '';
  let turns = 0;
  let spent: Money | null = null;
  let failure: string | null = null;
  const hearing = watchSession(lane.conversationId, (event) => {
    if (event.type === 'message-delta') said += event.text;
    // One round of the model answering is what a card counts as a turn.
    if (event.type === 'message-end') turns += 1;
    if (event.type === 'spend') spent = addCanvasSpend(spent, event.amount);
    if (event.type === 'error') failure = event.message;
  });

  const before = session.model;
  const beforeThinking = session.thinking;
  try {
    if (options.model !== null && !(await session.useModel(options.model))) {
      return { failure: 'That model could not be brought into this conversation.' };
    }
    if (options.thinking !== null) session.setThinking(options.thinking);
    session.goAsFarAs(options.howFar);
    const attachments = await promptAttachments(app.getPath('userData'), options.attachments);
    if (attachments.missing.length > 0) {
      return { failure: `I could not find ${String(attachments.missing.length)} attachment${attachments.missing.length === 1 ? '' : 's'} for this block.` };
    }
    const papers = await paperWords(attachments.files);
    const asked = [text, papers].filter((one) => one !== '').join('\n\n');
    await session.prompt(asked, imageCards(attachments.files), {
      lookFirst: options.lookFirst,
    });
  } catch (cause) {
    return { failure: cause instanceof Error ? cause.message : CANVAS_WORDS.noConversation };
  } finally {
    hearing();
    // The model goes back, so the next block — or the person typing in this
    // conversation — gets the model it was in rather than this block's choice.
    if (options.model !== null) await session.useModel(before).catch(() => false);
    if (options.thinking !== null) session.setThinking(beforeThinking);
  }
  if (failure !== null) return { failure };
  return { said: said.trim(), turns, spent };
}

/**
 * The project's own checks, run.
 *
 * The same commands the "things this project always does" feature runs when a
 * job finishes — that file is the project's own list, and a checks block that
 * invented a different one would be reporting on a standard nobody wrote down.
 * A command the Guard would refuse is not run and does not pass: a check that
 * did not happen is not a check that came out clear.
 */
async function runTheChecks(folder: string): Promise<{ passed: boolean; report: string }> {
  const text = await readFile(alwaysFile(folder), 'utf8').catch(() => null);
  const wanted = alwaysFrom(text).all.whenItFinishes;
  const trouble: string[] = [];
  for (const one of wanted) {
    const command = commandFor(one, []);
    const allowed = evaluate({ id: `flow-check-${one.name}`, name: 'bash', input: { command } }, {
      projectRoot: folder,
    });
    if (allowed.kind !== 'allow') {
      trouble.push(CANVAS_WORDS.refusedCheck(one.name));
      continue;
    }
    const ran = await runLine(command, {
      folder,
      patience: CHECK_PATIENCE,
    }).catch(() => null);
    if (ran === null || ran.code !== 0) {
      const output = (ran?.said ?? '').trim();
      trouble.push(`“${one.name}”\n${output}`);
    }
  }
  // Four thousand characters, because the report lands on a card and in a
  // conversation: a failing suite's whole output is a wall nobody reads.
  return { passed: trouble.length === 0, report: trouble.join('\n\n').slice(0, 4000) };
}

/**
 * What one lane's change comes to, as the three words the machine works in.
 *
 * The verdict card in this app is drawn from a review block the model writes,
 * and the parsing for it already exists — so this asks the lane's own agent for
 * a review in one ordinary turn and reads the answer back. Nothing new judges
 * the change; the same reviewer a person would get does.
 */
async function reviewInLane(
  project: string,
  lane: Lane,
  change: string,
  options: TurnOptions,
): Promise<{ verdict: 'ships' | 'needs-work' | 'do-not-land'; line: string; turns?: number; spent?: Money | null }> {
  const folder = (await laneFolderAt(project, lane)) ?? project;
  const own = await projectChecks(folder);
  const checks = own.length > 0 ? own : usualChecks();
  const asked = [
    'Check the change below before it ships.',
    checksBrief(checks, own.length > 0),
    'Finish with a plain summary and then a fenced review block: a JSON object with the verdict ("ships", "needs-work" or "do-not-land"), one summary sentence, and the findings.',
    change === '' ? 'Nothing has changed in this lane yet.' : trimDiff(change),
  ].join('\n\n');
  const turned = await turnInLane(project, lane, asked, { ...options, lookFirst: false });
  if ('failure' in turned) return { verdict: 'needs-work', line: turned.failure };
  const parsed = parseReview(turned.said);
  if (parsed === null) return { verdict: 'needs-work', line: CANVAS_WORDS.noVerdict, turns: turned.turns, spent: turned.spent };
  return { verdict: parsed.kind, line: parsed.summary, turns: turned.turns, spent: turned.spent };
}

/**
 * The port one running flow is driven through.
 *
 * Everything in it is what the shell already has. A lane is a conversation —
 * the flow's own folder for the first, a worktree and then a conversation for
 * every other — checks are the project's own file, review is one turn and the
 * verdict parser, and a pull request is one turn and what `gh` answers after it.
 */
export function runnerPortFor(
  project: string,
  flow: CanvasFlow,
  onChanged: (run: CanvasRun) => void,
  runId = `flow-${flow.id}`,
  originWorkspaceId: string | null = null,
): RunnerPort {
  const leases = new Map<string, { key: string; newlyHeld: boolean }>();
  const reserved = new Set<string>();
  const queued = new Map<string, string>();
  const stoppedLanes = new Set<string>();
  let released = false;

  async function lease(lane: Lane, folder: string): Promise<void> {
    if (released || stoppedLanes.size > 0) throw new Error('This flow has stopped.');
    const key = canonical(folder);
    const prior = leases.get(lane.id);
    if (prior !== undefined) return;
    const admission = workspaceLocks.request({
      key,
      runId,
      label: `${flow.name} · ${lane.id}`,
    });
    if (!admission.granted) {
      queued.set(lane.id, key);
      const outcome = await admission.when;
      queued.delete(lane.id);
      if (outcome !== 'granted' || released || stoppedLanes.size > 0) {
        // A queued ticket can be admitted in the same turn that Stop/Delete
        // marks this port released. In that case the lock is now ours and must
        // be handed on immediately; otherwise the next run waits forever.
        if (outcome === 'granted') workspaceLocks.release(key, runId);
        throw new Error('This flow has stopped.');
      }
      leases.set(lane.id, { key, newlyHeld: true });
      return;
    }
    leases.set(lane.id, { key, newlyHeld: admission.newlyHeld });
  }
  function changed(run: CanvasRun): void {
    onChanged(run);
  }

  async function folderOf(lane: Lane): Promise<string> {
    const home = projectAt({ project });
    if (home === null) return project;
    return folderFor(home, {
      project: home.path,
      ...(lane.conversationId === null ? {} : { conversation: lane.conversationId }),
    });
  }

  async function acquireLane(lane: Lane): Promise<Lane> {
    if (lane.conversationId === null) {
      if (lane.id !== LANE_0 && !reserved.has(lane.id)) {
        await reserveFlowWorktreeLane(() => released || stoppedLanes.size > 0);
        reserved.add(lane.id);
      }
      return lane;
    }
    const home = projectAt({ project });
    if (home === null) throw new Error(CANVAS_WORDS.noProject);
    const open = { path: home.path, held: home.held };
    const index = await loadWorkspaceIndex();
    const recorded = workspaceById(index, lane.workspaceId) ?? await recordedWorkspace(lane.conversationId);
    const local = await localWorkspaceFor(home.path);
    const target = recorded !== null && recorded.projectId === local.projectId && recorded.state !== 'deleted' && recorded.state !== 'deleting'
      ? recorded
      : null;
    if (target === null && conversationAt(open.held, { conversation: lane.conversationId }) === null) {
      throw new Error(CANVAS_WORDS.noConversation);
    }
    const folder = target?.cwd ?? folderFor(home, { conversation: lane.conversationId });
    const tookSlot = lane.id !== LANE_0 && !reserved.has(lane.id);
    if (tookSlot) {
      await reserveFlowWorktreeLane(() => released || stoppedLanes.size > 0);
      reserved.add(lane.id);
    }
    if (released || stoppedLanes.size > 0) {
      if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
      throw new Error('This flow has stopped.');
    }
    let started: Started | null = null;
    try {
      // A persisted lane is only an address. Its Pi runtime may have been
      // evicted or may not exist after relaunch, so leasing the folder alone
      // leaves the subsequent turn with no session to receive it.
      const result = await startConversation(open, openingFor(lane.conversationId));
      if (!result.ok) throw new Error(result.trouble.because);
      started = result.value;
      if (released || stoppedLanes.size > 0) throw new Error('This flow has stopped.');
      await lease(lane, folder);
      const headKey = `${project}\u0000${lane.id}`;
      if (!laneHeads.has(headKey)) laneHeads.set(headKey, (await headSha(folder)) ?? '');
      return {
        ...lane,
        conversationId: started.address,
        ...(target === null ? {} : { workspaceId: target.workspaceId, branch: target.branch }),
      };
    } catch (cause) {
      if (started !== null) {
        await started.session.stop().catch(() => undefined);
        putDown(open.held, started.address);
      }
      if (tookSlot && reserved.has(lane.id)) {
        reserved.delete(lane.id);
        releaseFlowWorktreeLane();
      }
      throw cause;
    }
  }

  return {
    async openLane(lane: Lane): Promise<Lane> {
      const home = projectAt({ project });
      if (home === null) throw new Error(CANVAS_WORDS.noProject);
      const open = { path: home.path, held: home.held };
      if (lane.conversationId !== null) {
        return acquireLane(lane);
      }
      if (lane.id === LANE_0) {
        // Start in the workspace captured at the Start press. Falling back to
        // the local workspace is only for callers without a focused chat (and
        // for old persisted runs whose lane had no workspace id).
        const local = await localWorkspaceFor(home.path);
        const index = await loadWorkspaceIndex();
        const captured = workspaceById(index, lane.workspaceId) ??
          (originWorkspaceId === null ? null : workspaceById(index, originWorkspaceId));
        const target = captured !== null && captured.projectId === local.projectId && captured.state !== 'deleted' && captured.state !== 'deleting'
          ? captured
          : local.workspace;
        const started = await startConversation(open, openingIn(target.workspaceId));
        if (!started.ok) throw new Error(started.trouble.because);
        await noteConversationWorkspace(started.value.address, target.workspaceId);
        await lease(lane, target.cwd);
        laneHeads.set(`${project}\u0000${lane.id}`, (await headSha(target.cwd)) ?? '');
        return { ...lane, workspaceId: target.workspaceId, conversationId: started.value.address, branch: target.branch };
      }
      // The same copy the New worktree press makes, by the same call, so a
      // canvas branch is an ordinary branch and lands through Review.
      if (!reserved.has(lane.id)) {
        await acquireLane(lane);
      }
      if (released || stoppedLanes.size > 0) {
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        throw new Error('This flow has stopped.');
      }
      const named = freshCheckout(open.held, open.path);
      const made = await createWorktree(gitRunHereFor(), open.path, named.name, null, {
        folder: named.folder,
      });
      if (!made.ok || made.value === null) {
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        throw new Error(made.ok ? CANVAS_WORDS.noRoom : made.because);
      }
      if (released || stoppedLanes.size > 0) {
        const dropped = await dropWorktree(gitRunHereFor(), open.path, made.value.folder).catch(() => null);
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        if (dropped?.ok !== true) throw new Error('This flow stopped before its worktree could be cleaned up.');
        throw new Error('This flow has stopped.');
      }
      let workspace: WorkspaceRecord | null = null;
      let started: Started | null = null;
      try {
        workspace = await worktreeWorkspaceFor(
          open.path,
          made.value.folder,
          made.value.branch,
          await headSha(open.path),
        );
        const result = await startConversation(open, openingIn(workspace.workspaceId));
        if (!result.ok) throw new Error(result.trouble.because);
        started = result.value;
        await noteConversationWorkspace(started.address, workspace.workspaceId);
        await lease(lane, made.value.folder);
        await nameConversation(started.address, `${flow.name} · ${made.value.branch}`);
        await rememberLineage(started.address, { from: flow.id, kind: 'flow' });
        laneHeads.set(`${project}\u0000${lane.id}`, (await headSha(made.value.folder)) ?? '');
        return { ...lane, conversationId: started.address, branch: made.value.branch };
      } catch (cause) {
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        // Setup has not sent a turn yet, so the newly-created conversation can
        // be stopped and closed without discarding user work. If the physical
        // cleanup refuses, keep its registry records so recovery can reopen the
        // branch/folder instead of silently losing ownership.
        if (started !== null) {
          await started.session.stop().catch(() => undefined);
          putDown(open.held, started.address);
        }
        let dropped: Awaited<ReturnType<typeof dropWorktree>> | null = null;
        let cleanupFailure: string | null = null;
        try {
          dropped = await dropWorktree(gitRunHereFor(), open.path, made.value.folder);
        } catch (cleanup) {
          cleanupFailure = cleanup instanceof Error ? cleanup.message : String(cleanup);
        }
        if (dropped?.ok === true) {
          if (workspace !== null) {
            setWorkspaceIndex(markDeleted(workspaceIndex, workspace.workspaceId));
            await saveWorkspaceIndex().catch(() => undefined);
          }
        }
        const original = cause instanceof Error ? cause.message : String(cause);
        if (dropped?.ok !== true) {
          throw new Error(
            `${original} Cleanup was incomplete: ${cleanupFailure ?? dropped?.because ?? 'the worktree could not be removed.'}`,
          );
        }
        throw cause;
      }
    },

    async acquireLane(lane) {
      return acquireLane(lane);
    },

    async waitForRoom() {
      const stopped = () => released || stoppedLanes.size > 0;
      await waitForFlowWorktreeRoom(stopped);
      if (stopped()) throw new Error('This flow has stopped.');
    },

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the port's shape
    async send(lane, _block, text, options): Promise<Settled> {
      const turned = await turnInLane(project, lane, text, options);
      if ('failure' in turned) return { ok: false, failure: turned.failure };
      return { ok: true, said: turned.said, turns: turned.turns, spent: turned.spent };
    },

    async checks(lane) {
      return runTheChecks(await folderOf(lane));
    },

    async review(lane, options) {
      const folder = await folderOf(lane);
      const since = laneHeads.get(`${project}\u0000${lane.id}`) ?? '';
      const working = await new ProjectHistory(folder)
        .diffFor({ kind: 'working' })
        .catch(() => '');
      // Both halves, because a lane commits as it works: since the run began,
      // rather than since the last commit in it.
      const reached = since === '' ? '' : ((await gitRun(folder, ['diff', since])).out ?? '');
      const verdict = await reviewInLane(project, lane, `${reached}\n${working}`.trim(), {
        model: options?.model ?? flow.model ?? null,
        thinking: options?.thinking ?? flow.thinking ?? null,
        lookFirst: false,
        attachments: [],
        howFar: flow.howFar,
      });
      return verdict;
    },

    async pullRequest(lane, options) {
      const branch = lane.branch;
      if (branch === null && (await standingAt(project)) === 'default-branch') {
        return { failure: 'A pull request needs a branch. Run this block in a worktree or switch the project to a branch first.' };
      }
      const asked =
        branch === null
          ? 'Open a pull request for the work in this folder with the `gh` command you already have.'
          : `Open a pull request from the branch ${branch} with the \`gh\` command you already have.`;
      const turned = await turnInLane(project, lane, asked, {
        model: options?.model ?? flow.model ?? null,
        thinking: options?.thinking ?? flow.thinking ?? null,
        lookFirst: false,
        attachments: [],
        howFar: flow.howFar,
      });
      if ('failure' in turned) return { failure: turned.failure };
      const folder = await folderOf(lane);
      const found = await ghJSON(folder, ['pr', 'view'], 'url');
      if (!found.ok) return { failure: found.because, turns: turned.turns, spent: turned.spent };
      const url = (found.value as Record<string, unknown>)['url'];
      return typeof url === 'string' && url !== ''
        ? { url, turns: turned.turns, spent: turned.spent }
        : { failure: CANVAS_WORDS.noUrl, turns: turned.turns, spent: turned.spent };
    },

    async stop(lane) {
      stoppedLanes.add(lane.id);
      // A lane can be blocked before its conversation exists, waiting for the
      // process-wide worktree slot. Wake that admission so Stop can drain the
      // driver rather than waiting for a lane that has been cancelled.
      wakeFlowWorktreeRoomWaiters(true);
      const waiting = queued.get(lane.id);
      if (waiting !== undefined) workspaceLocks.cancel(waiting, runId);
      const home = projectAt({ project });
      if (home === null || lane.conversationId === null) return;
      const found = conversationAt(home.held, { conversation: lane.conversationId });
      await found?.held.stop().catch(() => undefined);
    },

    async releaseLane(lane) {
      if (lane.id === LANE_0) return;
      if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
    },

    async release() {
      if (released) return;
      released = true;
      // A lane may be waiting for the global board slot. Wake it so its
      // stopped check can observe cancellation instead of retaining a promise
      // forever after Stop/Delete.
      wakeFlowWorktreeRoomWaiters(true);
      for (const key of queued.values()) workspaceLocks.cancel(key, runId);
      queued.clear();
      for (const held of leases.values()) {
        if (held.newlyHeld) workspaceLocks.release(held.key, runId);
      }
      leases.clear();
      for (let index = 0; index < reserved.size; index += 1) releaseFlowWorktreeLane();
      reserved.clear();
    },

    changed,

    now() {
      return Date.now();
    },
  };
}

/** The folder one lane works in, which is what `canStart` and the queue's
 *  branch line both need before a run has opened anything. */
async function laneFolderAt(project: string, lane: Lane): Promise<string | null> {
  const home = projectAt({ project });
  if (home === null) return null;
  return folderFor(home, {
    project: home.path,
    ...(lane.conversationId === null ? {} : { conversation: lane.conversationId }),
  });
}
