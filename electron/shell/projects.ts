/** The projects that are open, the conversations in them, and what state each is in. */

import { app } from 'electron';
import type { GrapheSession } from '../../src/agent/pi/adapter';
import { Running } from '../../src/agent/running';
import { SpendRecorder } from '../../src/cost/recorder';
import { inFlight, Sessions } from '../../src/domain/conversations';
import { asConversationId, type ConversationId } from '../../src/domain/identity';
import type { Checkout } from '../../src/history/checkouts';
import { Timeline } from '../../src/history/timeline';
import type { Where } from '../../src/lib/ipc';
import type { Serving } from '../../src/preview/serve';
import { addressed, type Workspace, Workspaces } from '../../src/projects/workspaces';
import type { Entry as ReviewQueued } from '../../src/work/reviewqueue';
import type { DetectedRepo } from '../childRepos';
import {
  interruptedWords,
  readRunNotes,
  tookRunNoteAway,
  wroteRunNote,
} from '../services/run-record';
import { canonical } from '../services/workspace-registry';
import { log } from './log';

/**
 * Everything the shell holds for one project.
 *
 * All of it per project, none of it shared. The ledger especially: this process
 * is the one that sees every spend, so it keeps the book — and a book kept per
 * window rather than per folder would have quietly billed one project for
 * another's afternoon the first time somebody switched.
 */
/**
 * The files this project's turns have written.
 *
 * Per project, like everything else on a `Held`: what one folder's agent
 * touched says nothing about another's. Read by the artifacts panel and by the
 * handoff a continued conversation starts from.
 */
type Looking = {
  /** Everything written this sitting. A set, because an agent that edits one
   *  file six times has changed one file. */
  files: Set<string>;
};

export function nothingSeenYet(): Looking {
  return { files: new Set() };
}

export type Held = {
  /** The project's saved work, or null when this folder is a plain folder
   *  holding several projects beside each other — there is no folder-level
   *  repository to keep, and inventing one would write into somebody's working
   *  directory. Each child keeps its own; the parent simply has none. */
  timeline: Timeline | null;
  /** The child repositories found when this folder was opened, one level deep.
   *  Empty for every folder that is itself one project — the ordinary case,
   *  which nothing here may disturb. */
  childRepos: readonly DetectedRepo[];
  /** Each child project's own saved work, opened the first time somebody asks
   *  it for anything and kept afterwards. Empty for an ordinary folder. */
  childTimelines: Map<string, Promise<Timeline>>;
  spend: SpendRecorder;
  /** The conversations live in this project, in front first. Empty only for the
   *  moment between the timeline opening and the first session starting, which
   *  is the window in which that session can fail. */
  sessions: Workspaces<GrapheSession>;
  /** Servers and watchers belong to the project, not to whichever conversation
   *  happened to start them. A conversation can be rebuilt or evicted while a
   *  page the project is using must stay reachable. */
  running: Running;
  /** The finished site being looked at, if "See it" has been pressed here. */
  serving: Serving | null;
  /** The files this project's turns have written. */
  looking: Looking;
  /** Conversations being explicitly landed or discarded. Their stop emits a
   *  synthetic settle, but that settle must not start the ordinary asynchronous
   *  bring-back while the checkout is being merged or removed. */
  suppressCarry: Set<string>;
  /** What was last said to have stayed behind, so an overlap that persists —
   *  and it does persist until somebody resolves it — is mentioned once rather
   *  than at the end of every turn from then on. */
  saidHeldBack: string;
  /** Conversations whose job has already had a version put down before its
   *  first apply. One per job: a version before every round would be a rail of
   *  identical entries. */
  snappedBeforeApply: Set<string>;
  /** How many parallel checkouts this project has ever opened. Only ever
   *  increases: naming one after how many are open right now gives the same
   *  name to two live conversations the moment an earlier one is closed. */
  checkoutsMade: number;
  /** Finished work waiting to be looked at, before any of it touches the
   *  person's folder. Newest first, as the queue keeps it. */
  review: readonly ReviewQueued[];
  /** Addresses that had live mirror on when this profile was last written by a
   *  version that had it. Kept so an old setting is not lost, never applied:
   *  a finished turn does not move files into anybody's folder any more. */
  mirroringLegacy: readonly string[];
  /** A conversation's own checkout, by its address. Present only for the ones
   *  running isolated in a worktree — the primary conversation works directly
   *  on the project folder. The branch is the durable half: the folder is put
   *  away when nobody is in it and spread out again from the branch. */
  checkouts: Map<string, Checkout>;
  /** True while something is being sent off this computer, so a second press
   *  cannot start a second one. */
  sending: boolean;
  /** True while Plan Mode is on — writes withheld until explicit Do it / Exit. */
  planMode: boolean;
};

export const workspaces = new Workspaces<Held>({
  /**
   * A project with work going is never the one dropped off the end.
   *
   * The same rule conversations have had, missing one level up: closing a
   * project closes every conversation in it, and closing a conversation kills
   * the helpers it sent. So opening a fifth project used to end whatever the
   * oldest one was doing, silently and with nothing said. If every project is
   * busy, `adopt` keeps them all rather than picking one to end.
   */
  mayEvict: (held) =>
    // Everything a project can have going, not only its conversations.
    held.running.list().length === 0 &&
    held.sessions.open.every(
      (one) =>
        !one.held.working && !one.held.listening && one.held.awaitingAnswer.length === 0,
    ),
  close: (held) => {
    for (const one of held.sessions.open) putDown(held, one.path);
    held.running.stopAll();
    void held.serving?.stop();
  },
});

/** The name a conversation's runtime answers to. The shell addresses one by the
 *  transcript it is written in, or by the name it has until it has one; the
 *  state of things is keyed by that same string, so a conversation cannot be
 *  running under one name and idle under another. */
export function named(address: string): ConversationId {
  return asConversationId(address);
}

/** The project folder a conversation belongs to, or null when nothing holds it.
 *  An address is only meaningful inside a project, and the note a run leaves
 *  has to say which one it was in. */
function projectHolding(address: string): string | null {
  for (const one of workspaces.open) {
    if (one.held.sessions.find(address) !== null) return one.path;
  }
  return null;
}

/**
 * Where every conversation's runtime is, and the note it leaves behind.
 *
 * The note goes on disk as it changes, so a launch after a crash reads back the
 * runs that were still going. Nothing here starts anything: a note is answered
 * by being read, never by being reissued.
 */
export const states = new Sessions({
  wrote: (facts) => {
    const project = projectHolding(facts.conversationId);
    if (project === null) return;
    // Not awaited: nothing downstream waits on the file, and the note is
    // answered by the next launch reading it rather than by this call.
    void wroteRunNote(app.getPath('userData'), facts, project).catch((cause) => {
      log.line('warn', 'could not save run note', { cause: String(cause), project });
    });
  },
});

/**
 * Runs a launch found unfinished, by conversation, until each is said once.
 *
 * Read at launch from the profile, and said the first time somebody looks at
 * the conversation it belongs to. It is memory rather than a second file: what
 * survives is the fact that the run was cut off, and one sentence is enough to
 * carry that.
 */
const interruptedRuns = new Map<string, string>();

/**
 * Say what a restart found, and take the note away.
 *
 * Once per conversation per launch. What was interrupted is not restarted: the
 * turn was somebody's, they are not waiting for it any more, and picking it up
 * would spend their money on work they have not asked for.
 *
 * The note comes off the disk here rather than at launch, so it survives a
 * second crash: what a launch may not do is answer for somebody who has not
 * looked yet, and a note taken away before it is said is a run the app will
 * never account for at all.
 */
export function tookInterruptedNote(address: string): string | null {
  const said = interruptedRuns.get(address);
  if (said === undefined) return null;
  interruptedRuns.delete(address);
  void tookRunNoteAway(app.getPath('userData'), address).catch((cause) => {
    log.line('warn', 'could not clear interrupted run note', { cause: String(cause), address });
  });
  return said;
}

/** What the last launch was in the middle of, read before anything can open. */
export function readWhatWasRunning(): void {
  const userData = app.getPath('userData');
  const notes = readRunNotes(userData);
  for (const note of notes) {
    const conversation = note.conversationId;
    // The facts as the process that died wrote them, then what a launch makes
    // of them. Nothing is reissued: the turn was somebody's, they are not
    // waiting for it any more, and starting it again would spend their money on
    // work nobody asked for.
    states.remembered(note);
    states.recovered(conversation);
    interruptedRuns.set(conversation, interruptedWords(note));
    // The note stays on disk until the sentence is said over the conversation
    // it belongs to. A run that is written down and never accounted for is one
    // the next launch has to answer for, and it is the only record of a turn
    // nobody finished.
  }
  if (notes.length > 0) log.line('info', 'runs interrupted by a stop', { count: notes.length });
}

/** The project named, or the one in front. Never the nearest one: a project that
 *  is not open is nothing, the same way `Workspaces.find` says it. */
export function projectAt(where: Where): Workspace<Held> | null {
  // The live list and durable registry must use the same identity. `openProject`
  // stores the canonical real path, so resolving a symlink alias here would miss
  // the already-open project and make every scoped IPC call report "not open".
  return addressed(workspaces, where.project === undefined ? undefined : canonical(where.project));
}

/** The conversation named, or the one in front of this project. */
export function conversationAt(held: Held, where: Where): Workspace<GrapheSession> | null {
  return addressed(held.sessions, where.conversation, (session) => session.conversation);
}

export function sessionAt(open: Workspace<Held>, where: Where): GrapheSession | null {
  return conversationAt(open.held, where)?.held ?? null;
}

/** The same one, counted as the one being worked in — so the conversation
 *  somebody keeps coming back to is never the one put down. */
export function workingAt(open: Workspace<Held>, where: Where): GrapheSession | null {
  const found = conversationAt(open.held, where);
  if (found === null) return null;
  open.held.sessions.resume(found.path);
  return found.held;
}

/**
 * What a conversation is called, by the session holding it.
 *
 * Found rather than made: a call that is only asking the name of a live
 * conversation must not mint a second identity for it. A session nobody has
 * adopted has no name of its own yet, and its transcript is the honest answer.
 */
export function addressOf(held: Held, session: GrapheSession): string {
  return held.sessions.open.find((one) => one.held === session)?.path ?? session.conversation ?? '';
}

/** Put a conversation in front of its project. Whatever it is called on the
 *  shelf, so the sentence about one being put down names a thing, not an id. */
export function keepConversation(held: Held, address: string, session: GrapheSession): void {
  held.sessions.adopt({ path: address, name: session.name ?? address, held: session });
}

/**
 * Put a conversation's runtime down.
 *
 * The state follows the runtime: nothing is holding the conversation any more,
 * so it is `unloaded` rather than idle, and its note comes off the disk with it.
 * A conversation with a run in flight is not one of these — ending a run is
 * Stop's job, and a caller that has not stopped it must not put it down.
 */
export function putDown(held: Held, address: string): void {
  held.sessions.close(address);
  const conversation = named(address);
  // A runtime dropped with something in flight leaves an attempt that never
  // finished, which is what `interrupted` means; `unloaded` is for one that was
  // quiet when it was put down.
  const was = states.stateOf(conversation);
  states.move(conversation, inFlight(was) ? 'interrupted' : 'unloaded', Date.now());
}

export function closeSession(): void {
  workspaces.closeAll();
}

/* One conversation, its own checkout. These run the front project's own git,
   so a technical user can keep parallel work in its own branch and merge it
   back — and the guards (never flatten a dirty checkout) are the same ones
   the parallel-session wiring will lean on. */

/** True while something is still being written into the project. The one
 *  real reason not to move it: files are mid-change, and moving out from under
 *  them loses what was being written. */
export function stillWriting(held: Held): boolean {
  return held.sessions.open.some((one) => one.held.working || one.held.listening);
}
