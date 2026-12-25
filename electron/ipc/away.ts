/** The board of background work. */

import type { Decision } from '../../src/agent/pi/adapter';
import { bothChanged, nothingToTake } from '../../src/history/attempts';
import { type Away, CHANNEL, whereIn } from '../../src/lib/ipc';
import { afterWords } from '../../src/work/after';
import { saysCannotKeep } from '../../src/work/board';
import { keepGoing, runWhatCan, saysHeldWork, stopWhatFollows } from '../shell/away';
import { type AwayDesk, awayDesks, awayNow, forgetNote, noteDown } from '../shell/away-desk';
import { projectAt } from '../shell/projects';
import {
  couldNotSay,
  DID_NOT_HEAR,
  done,
  fail,
  filesMovedIn,
  historyTrouble,
  NOT_GOING_ANY_MORE,
  NOTHING_OPEN,
} from '../shell/words';
import type { Handle } from './handle';

/** Stop what is working in one copy, and wait for it to actually be stopped.
 *
 *  Its own step of the way for one reason: the copy is about to be deleted,
 *  and an agent still mid-tool-call writes into a folder that has gone. The
 *  board bookkeeping is deliberately left out — that happens after the work
 *  has landed, and this has to happen before. */
async function stopWorkIn(desk: AwayDesk, id: string): Promise<void> {
  const run = desk.runs.get(id);
  if (run === undefined) return;
  run.held.stop();
  await run.session?.stop().catch(() => undefined);
  run.session?.dispose();
  desk.runs.delete(id);
}

/** End one run and everything hanging off it. The same five things throwing
 *  a piece away does, so a piece ended any other way is not left half-ended. */
function letGoOfRun(desk: AwayDesk, id: string, because: string): void {
  const run = desk.runs.get(id);
  run?.held.stop();
  void run?.session?.stop();
  run?.session?.dispose();
  desk.runs.delete(id);
  desk.chain.take(id);
  forgetNote(desk, id);
  stopWhatFollows(desk, id, because);
}

export function registerAway(handle: Handle): void {
  handle<Away>(CHANNEL.away, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    // Asking is coming back to it, so whatever was waiting has now been seen.
    const answer = awayNow(open.path);
    const desk = awayDesks.get(open.path);
    if (desk !== undefined) desk.unseen = false;
    return done(answer);
  });

  handle<Away>(CHANNEL.keepGoing, async (_event, args) => {
    const [text, untilDone] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof text !== 'string' || text.trim() === '') return done(awayNow(open.path));
    await keepGoing(open.path, open.name, text, null, untilDone === true);
    return done(awayNow(open.path));
  });

  handle<Away>(CHANNEL.stopAway, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const desk = awayDesks.get(open.path);
    if (desk === undefined || typeof id !== 'string') return done(awayNow(open.path));
    const run = desk.runs.get(id);
    // Turned down rather than left hanging, and only ever down.
    run?.held.stop();
    void run?.session?.stop();
    run?.session?.dispose();
    desk.runs.delete(id);
    desk.chain.take(id);
    await desk.bench.drop(id);
    forgetNote(desk, id);
    // Nothing that was waiting for this one can happen now, so it says so rather
    // than sitting on the board waiting for something that will never come.
    stopWhatFollows(desk, id, afterWords.thrownAway);
    await runWhatCan(desk);
    return done(awayNow(open.path));
  });

  handle<Away>(CHANNEL.keepAway, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const desk = awayDesks.get(open.path);
    if (desk === undefined || typeof id !== 'string') return done(awayNow(open.path));
    const piece = desk.bench.pieces.find((one) => one.id === id);
    if (piece === undefined) return done(awayNow(open.path));
    // Nothing to hand over until it has finished, and saying which of the two
    // reasons it is matters: "it changed nothing" about work still going is a
    // lie about work somebody was just watching.
    const cannot = saysCannotKeep(piece.doing, piece.state);
    if (cannot !== null) return fail(cannot);
    try {
      // Anything unfinished in the folder becomes a version first, the same way
      // going back does, so keeping this can never write over it.
      await open.held.timeline?.snapshot({ boundary: 'turn-ended' }).catch(() => null);
      const kept = await desk.bench.keep(id, saysHeldWork(piece.doing), {
        lettingGo: async (ids) => {
          for (const one of ids) await stopWorkIn(desk, one);
        },
      });
      // Finished without changing a file — an answer rather than an edit. There
      // is nothing to take, and saying so is better than a press that appears
      // to do nothing while quietly losing the piece.
      if (kept === null) return fail(nothingToTake(piece.doing));
      // A file two pieces both changed is the one case somebody has to look at.
      // The piece stays on the board, so the work is still there to open.
      if (kept.version === null) return fail(bothChanged(kept.conflicted));
      filesMovedIn(open);
      // The other goes at the same thing went with the decision. Their copies
      // are already gone, so their agents have to be ended too — otherwise they
      // carry on writing into a folder that is not there, spending against the
      // ceiling with nothing left to stop them.
      for (const other of kept.insteadOf ?? []) letGoOfRun(desk, other, afterWords.thrownAway);
      desk.runs.delete(id);
      desk.chain.take(id);
      forgetNote(desk, id);
      await runWhatCan(desk);
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
    return done(awayNow(open.path));
  });

  /**
   * A person answering a question one of those runs stopped on.
   *
   * The only door. Everything else about an unattended run either records a
   * question or turns it down; nothing else can say yes, and this cannot say
   * yes without a person having pressed the button that sends it.
   */
  handle<Away>(CHANNEL.answerAway, async (_event, args) => {
    const [id, callId, decision] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (
      typeof id !== 'string' ||
      typeof callId !== 'string' ||
      (decision !== 'yes' && decision !== 'no')
    ) {
      return done(awayNow(open.path));
    }
    const desk = awayDesks.get(open.path);
    const run = desk?.runs.get(id);
    const piece = desk?.bench.pieces.find((one) => one.id === id);
    if (run === undefined || desk === undefined || piece === undefined) {
      return done(awayNow(open.path));
    }
    run.held.answer(callId, decision as Decision);
    if (!run.held.isWaiting && piece.state === 'needs-you') piece.state = 'running';
    noteDown(desk, id);
    return done(awayNow(open.path));
  });

  /**
   * Say something to a piece of work without stopping it.
   *
   * The whole point is that it does not interrupt: the agent hears this between
   * one step and the next, so nothing half-done is thrown away. A piece that has
   * already finished has nothing left to hear, and says so rather than swallowing
   * the sentence.
   */
  handle<Away>(CHANNEL.sayToAway, async (_event, args) => {
    const [id, text] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || typeof text !== 'string' || text.trim() === '') {
      return done(awayNow(open.path));
    }
    const desk = awayDesks.get(open.path);
    const run = desk?.runs.get(id);
    if (desk === undefined || run?.session == null) return fail(NOT_GOING_ANY_MORE);
    // Asked of the session rather than the card: the board paints "Going" from
    // the moment a turn settles until the copy has been read and put away,
    // which is seconds in which nothing is listening.
    if (!run.session.listening) return fail(DID_NOT_HEAR);
    try {
      await run.session.steer(text.trim());
    } catch (cause) {
      return fail(couldNotSay(cause));
    }
    noteDown(desk, id);
    return done(awayNow(open.path));
  });
}
