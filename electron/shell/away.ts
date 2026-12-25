/** Background work: starting a piece, following it, picking it up again. */

import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { GrapheSession } from '../../src/agent/pi/adapter';
import type { AgentEvent } from '../../src/agent/types';
import { fleet } from '../../src/cost/fleet';
import { capture } from '../../src/diff/capture';
import { holdWords, type PieceOfWork } from '../../src/history/attempts';
import { getReady } from '../../src/history/newcopy';
import { Timeline } from '../../src/history/timeline';
import { afterWords } from '../../src/work/after';
import { awayWords, saysNotice, Unattended } from '../../src/work/unattended';
import { addSpend, asPiece, noteOf, onComingBack, type Written } from '../../src/work/written';
import { plainMessage } from '../plainly';
import { figmaCredential } from './accounts';
import { answering, thinkingFor } from './answers';
import {
  type AwayDesk,
  awayDesks,
  awayFolder,
  deskFor,
  nextName,
  noteDown,
  noteEveryone,
  notes,
  pieceFor,
  planHeldOn,
  pushAway,
  type Run,
  saidBriefly,
  us,
} from './away-desk';
import { continuations, holdForAnswer } from './continuations';
import { tellThemAbout } from './notify';
import { makeSureThereIsAWindow, quitIfNothingIsLeft } from './open-window';
import { computerUseFacts, preferences, preferencesNow, recents } from './preferences';
import { projectAt, sessionAt } from './projects';
import { noteForReview } from './review';
import { noteServers } from './servers';
import { send } from './window';

/** One line for the version a held piece of work ends at. Their own words, so
 *  the timeline reads the same whether work was checked first or not. */
export function saysHeldWork(doing: string): string {
  const one = doing.replace(/\s+/g, ' ').trim();
  return one === '' ? holdWords.label : one.length > 72 ? `${one.slice(0, 71)}…` : one;
}

/** Pieces the conversation has already been told are parked. Once each: a
 *  piece that asks twice is one question, not two. */
const saidItIsWaiting = new Set<string>();

/**
 * A piece on the board is waiting on a person.
 *
 * Correct behaviour on the board's part — a question is always asked before the
 * thing it is about happens — but the conversation that set it going never
 * heard, so it read as work that had gone quiet. Said once, as a notice rather
 * than an error: nothing failed.
 */
function sayThePieceIsWaiting(project: string, id: string, doing: string): void {
  if (saidItIsWaiting.has(id)) return;
  saidItIsWaiting.add(id);
  const open = projectAt({ project });
  const at = open?.held.sessions.current?.path;
  send(
    project,
    {
      type: 'notice',
      what: `“${doing}” is waiting for your answer on the board.`,
      because: 'It has stopped where it is until you say. Nothing else has changed.',
    },
    at,
  );
  // And the loop stands down: somebody is being asked, which is holding rather
  // than stalling.
  if (at !== undefined) holdForAnswer(project, at, true);
}

/** Four hours is long enough for a real overnight job and short enough that a
 *  stuck loop cannot empty an account. Goal runs get this wall clock; ordinary
 *  background work keeps the ordinary command ceilings. */
const GOAL_WALL_MS = 4 * 60 * 60 * 1000;

/**
 * One piece of work, from its own copy of the project to its picture.
 *
 * The session is in memory only: an unattended run has no business writing into
 * the conversation somebody left open, and nothing it says belongs in a
 * transcript they did not ask for.
 */
async function runOne(desk: AwayDesk, piece: PieceOfWork): Promise<void> {
  const folder = piece.folder;
  if (folder === null) return;

  let session: GrapheSession | null = null;
  // The one way this run can ever be answered, and it takes the decision as an
  // argument. `Unattended` never calls it of its own accord.
  const held = new Unattended((callId, decision) => session?.answer(callId, decision) ?? false);
  const run: Run = { held, session: null, said: '' };
  desk.runs.set(piece.id, run);

  // Its share of the ceiling, taken before there is a session to spend
  // anything. Stopping one of these loses nothing: it works in its own copy of
  // the project and whatever it reached is saved on the way out.
  let stopped = false;
  const admitted = fleet.begin({
    id: piece.id,
    kind: 'away',
    stop: () => {
      stopped = true;
      held.stop();
      void run.session?.stop();
    },
  });
  if (!admitted.ok) {
    desk.bench.stopped(piece.id, awayWords.overTheLimit);
    desk.runs.delete(piece.id);
    noteDown(desk, piece.id);
    stopWhatFollows(desk, piece.id, afterWords.broke);
    pushAway(desk.path);
    return;
  }

  const hear = (event: AgentEvent): void => {
    held.heard(event, Date.now());
    if (event.type === 'message-delta') run.said = `${run.said}${event.text}`.slice(0, 2000);

    // Two different things: whether the card moved, and whether anything worth
    // writing down changed. What it has cost is the second without the first.
    let moved = false;
    let changed = false;
    if (event.type === 'needs-confirmation') {
      piece.state = 'needs-you';
      desk.unseen = true;
      moved = true;
      // A question needs a person, and a person needs a window. Made if there
      // is none; never pulled in front of one somebody is already using.
      makeSureThereIsAWindow();
      const notice = saysNotice(desk.name, { doing: piece.doing, state: 'needs-you' });
      tellThemAbout('needs-you', notice.title, notice.body, desk.path);
      /* And the conversation that started it hears once. Only the board knew a
         piece was parked, so a conversation waiting on work that was itself
         waiting on a person looked stalled with nothing said. */
      sayThePieceIsWaiting(desk.path, piece.id, piece.doing);
    }
    if ((event.type === 'tool-start' || event.type === 'blocked') && piece.state === 'needs-you') {
      if (!held.isWaiting) {
        piece.state = 'running';
        moved = true;
        // Answered, so the conversation is no longer waiting on anybody, and
        // the next time this piece asks is a new question.
        saidItIsWaiting.delete(piece.id);
        const at = projectAt({ project: desk.path })?.held.sessions.current?.path;
        if (at !== undefined) holdForAnswer(desk.path, at, false);
      }
    }

    if (event.type === 'spend') {
      fleet.spent(piece.id, event.amount);
      const running = addSpend(desk.costs.get(piece.id) ?? null, event.amount);
      if (running !== null) desk.costs.set(piece.id, running);
      changed = true;
    }
    for (const also of desk.spend.observe(event)) {
      if (also.type === 'spend-summary') {
        void recents().then((list) => list.recordSpend(desk.path, also.summary.total));
      }
    }
    if (moved || changed || event.type === 'error' || event.type === 'settled') {
      noteDown(desk, piece.id);
      pushAway(desk.path);
    }
  };

  // A copy with no pieces in it fails on the first test command, which reads as
  // the work being wrong rather than the copy being empty. Stopped properly, so
  // it does not sit on the board claiming to be running.
  const fresh = await getReady(desk.path, folder);
  if (!fresh.ready) {
    desk.bench.stopped(piece.id, fresh.trouble ?? 'I could not get the copy ready.');
    fleet.ended(piece.id);
    noteDown(desk, piece.id);
    stopWhatFollows(desk, piece.id, afterWords.broke);
    pushAway(desk.path);
    return;
  }

  // Outside the try, and cleared in the finally. Declared inside it, a throw
  // from the turn jumped straight past the line that cleared it and left a
  // four-hour timer pointing at a disposed session — which fired long after,
  // announced a stop for a piece that had already failed, and repainted the
  // board with it.
  let goalTimer: ReturnType<typeof setTimeout> | undefined;

  try {
    session = await answering.open({
      projectRoot: folder,
      guard: { computerUse: await computerUseFacts() },
      browserSites: () => preferencesNow?.all().computerUse.browserSites ?? [],
      // A piece on the board is not a conversation. Four of them each loading
      // an add-on that starts turns of its own is four loops nobody asked for.
      sessionKind: 'board',
      // Nobody is sitting in front of this, so it is never given the tool that
      // stops to ask. A run that waited for an answer nobody is there to give
      // would be a night spent on a question.
      unattended: true,
      // Nobody is watching this one, and several copies really do run the same
      // start command at once, so it takes a preview address of its own.
      ownPort: true,
      onEvent: hear,
      timeline: await Timeline.open(folder),
      model: (await preferences()).all().model,
      advisor: (await preferences()).all().advisor,
      advisorThinking: (await preferences()).all().advisorThinking,
      advisorGates: (await preferences()).all().advisorGates,
      thinking: thinkingFor((await preferences()).all()),
      // The board is held before a piece gets this far, so this only catches
      // Plan arriving while the copy was being made.
      planMode: planHeldOn(desk.path),
      // A block on the canvas can name its own; everything else takes the one
      // the window is set to.
      ...(piece.model == null ? {} : { model: piece.model }),
      noteServers,
      // Background work gets the same way into Figma as the conversation does:
      // "match this to the design" is exactly the kind of thing left running.
      figmaToken: figmaCredential(),
    });
    run.session = session;
    // Every board run now gets full access like "Until it's done" — no questions,
    // no "Run an instruction I do not fully recognise?" park. The wall clock
    // stays only for true overnight goals.
    const untilDone = desk.goals.has(piece.id);
    session.goAsFarAs('doing');
    if (untilDone) {
      goalTimer = setTimeout(() => {
        held.stop();
        void session?.stop();
        desk.bench.stopped(
          piece.id,
          'I stopped after four hours so a stuck loop could not keep going overnight.',
        );
        pushAway(desk.path);
      }, GOAL_WALL_MS);
    }
    // The ceiling can be reached while this was being built, when there was no
    // session yet for it to stop.
    if (stopped) await session.stop();
    else {
      await session.prompt(piece.doing);
      // Goal timer may already have marked it stopped; only settle a live run.
      const still = desk.bench.pieces.find((one) => one.id === piece.id);
      if (still?.state === 'running') {
        await desk.bench.settle(piece.id, saysHeldWork(piece.doing));
      }
    }
  } catch (cause) {
    const raw = cause instanceof Error ? cause.message : String(cause);
    desk.bench.stopped(piece.id, plainMessage(raw));
  } finally {
    if (goalTimer !== undefined) clearTimeout(goalTimer);
    desk.goals.delete(piece.id);
    // Whatever happened, nothing is left parked on a question nobody can reach.
    // Turned down, never up: the run ending is not a person saying yes.
    held.stop();
    // A sitting nobody watched is the one whose notes would otherwise be lost
    // entirely. Awaited: the copy it learned from goes away right after this.
    if (session !== null) await session.settleUp().catch(() => false);
    session?.dispose();
    run.session = null;
    // Kept past the run itself, so the sentence beside the picture is still
    // there on a board read back off the disk.
    desk.saids.set(piece.id, run.said);
    // What it did not use goes back to whatever runs next.
    fleet.ended(piece.id);
    noteDown(desk, piece.id);
  }

  // What it made, as a picture. Quiet when it cannot be taken — a project that
  // will not build is what half of these runs are about.
  try {
    const taken = await capture({ folder, id: `away-${piece.id}` });
    if (taken !== null) desk.bench.showPicture(piece.id, taken.thumbnail);
  } catch {
    // The sentence is still true without it.
  }

  // Only if it is still on the board. One somebody stopped on their way past
  // does not get a notice saying it landed.
  const landed = desk.bench.pieces.find((one) => one.id === piece.id);
  if (landed !== undefined) {
    desk.unseen = true;
    const notice = saysNotice(
      desk.name,
      { doing: landed.doing, state: landed.state },
      saidBriefly(run.said),
    );
    tellThemAbout('finished', notice.title, notice.body, desk.path);
    tellTheConversation(desk, landed);
  }
  noteDown(desk, piece.id);
  whatFollows(desk, piece.id);
  pushAway(desk.path);

  await runWhatCan(desk);
  quitIfNothingIsLeft();
}

/**
 * What was waiting for this one.
 *
 * It landed, so what comes next is asked for — asked for, not started: it goes
 * on the board as waiting and takes its turn behind everything else, which is
 * what keeps a plan from being a way round the ceiling or round the number that
 * can go at once.
 *
 * It did not land, so nothing behind it does either. Carrying on would mean
 * working against a project that was never changed and reporting on it as
 * though it had been, which is the one answer worse than stopping.
 */
function whatFollows(desk: AwayDesk, id: string): void {
  const moved = desk.chain.finished(id);
  for (const one of [...moved.started, ...moved.stopped]) noteDown(desk, one);
}

/**
 * The conversation that asked for this piece hears that it landed.
 *
 * Through the authority rather than around it, so it is counted against the
 * same budget as every other reason to send, named in the line under the reply,
 * and left out of the waiting line. A conversation with nothing running has no
 * settle coming, so this is its settle.
 */
function tellTheConversation(desk: AwayDesk, piece: PieceOfWork): void {
  const open = projectAt({ project: desk.path });
  if (open === null) return;
  const address = piece.startedBy ?? open.held.sessions.current?.path ?? '';
  continuations.landed(desk.path, address, { id: piece.id, title: piece.doing });
  // And onto the review list. With the queue as the default there is nowhere
  // else a finished piece would be seen.
  const checkout = open.held.checkouts.get(piece.id);
  if (checkout !== undefined) {
    void noteForReview(desk.path, open.held, piece.id, checkout, 'board', piece.doing).catch(
      () => undefined,
    );
  }
  const session = sessionAt(open, address === '' ? {} : { conversation: address });
  if (session === null || session.working) return;
  void continuations.settled(desk.path, address, 'finished');
}

/** Everything behind this one, however far back, on the board saying why it will
 *  never start. */
export function stopWhatFollows(desk: AwayDesk, id: string, because: string): void {
  for (const one of desk.chain.stopFollowing(id, because)) noteDown(desk, one);
}

/** Start as many as there is room for. Called when one is asked for and again
 *  whenever one finishes. */
export async function runWhatCan(desk: AwayDesk): Promise<void> {
  if (desk.starting) {
    desk.again = true;
    return;
  }
  // Nothing new starts at the ceiling, and nothing is copied for it either.
  // What is waiting stays waiting: a limit is not a reason to throw away what
  // somebody asked for.
  if (!fleet.allowsNewWork) return;
  // Nor while the folder is in Plan. A piece is exactly the work the model is
  // refused for asking about — its own copy, its own money, its changes there
  // to be taken afterwards — so who put it on the board cannot be what decides
  // it. What is already going finishes; stopping it part way would lose it.
  if (planHeldOn(desk.path)) return;
  desk.starting = true;
  let began: readonly PieceOfWork[];
  try {
    // Work starts from a version. Anything unfinished becomes one first,
    // silently and without a question, exactly as going back does.
    if (await desk.history.hasUnsavedChanges()) {
      await desk.history.snapshot('Saved before working on its own');
    }
    // Board runs are now fully parallel and fully autonomous — never gated by
    // memory pressure. The sheet itself caps at AT_A_TIME (4), which is the
    // only limit; "Waiting its turn" is queue order, not a throttle.
    began = await desk.bench.begin(undefined);
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause);
    const stopped: string[] = [];
    for (const piece of desk.bench.pieces) {
      if (piece.state !== 'waiting') continue;
      desk.bench.stopped(piece.id, plainMessage(why));
      stopped.push(piece.id);
    }
    for (const id of stopped) stopWhatFollows(desk, id, afterWords.broke);
    noteEveryone(desk);
    pushAway(desk.path);
    return;
  } finally {
    desk.starting = false;
  }
  if (began.length > 0) {
    noteEveryone(desk);
    pushAway(desk.path);
  }
  for (const piece of began) void runOne(desk, piece);
  if (desk.again) {
    desk.again = false;
    await runWhatCan(desk);
  }
}

/**
 * Ask for a piece of work that carries on whether or not anybody is looking.
 *
 * With something to come after, the answer can be a refusal — asked to wait for
 * something that is waiting for it, there would be nothing left to start. Said
 * as a sentence rather than thrown: it is a decision, not a failure.
 */
/** What came of asking for one piece of background work: the name it went on
 *  the board under, or the sentence saying why it did not. The name matters
 *  because a second piece can be asked to wait for this one. */
type WentOn = { ok: true; id: string } | { ok: false; because: string };

export async function keepGoing(
  path: string,
  name: string,
  doing: string,
  after: string | null = null,
  untilDone = false,
  ways: string | null = null,
  /** Which model runs it. Null takes whatever is answering, which is every
   *  route but a block on the canvas that named one. */
  model: { providerId: string; modelId: string } | null = null,
  /** The conversation that asked. Null where nobody did: the canvas, a plan
   *  picked up off the disk, a piece asked for from the board itself. */
  startedBy: string | null = null,
): Promise<WentOn> {
  const desk = deskFor(path, name);
  const id = nextName(desk);
  const at = Date.now();
  if (untilDone) desk.goals.add(id);

  if (after !== null) {
    const asked = desk.chain.hold({ id, doing, at, after, startedBy });
    if (!asked.ok) return { ok: false, because: asked.because };
    desk.after.set(id, after);
    if (asked.waits) {
      // Written down straight away, so a quit leaves the whole plan behind and
      // not only the half of it that had already started.
      const held = pieceFor(desk, id);
      if (held !== null) {
        await notes().note(noteOf(held, { project: path, name, owner: us, after }));
      }
      pushAway(path);
      return { ok: true, id };
    }
  }

  const piece = desk.bench.ask(doing, { id, at, ways, model, startedBy });
  // Written down before it starts, so a machine that loses power between the
  // asking and the first word still comes back to something waiting its turn.
  await notes().note(
    noteOf(piece, { project: path, name, owner: us, after: desk.after.get(id) ?? null }),
  );
  pushAway(path);
  await runWhatCan(desk);
  return { ok: true, id };
}

/**
 * Everything that was going last time, back on its board.
 *
 * Read once, before anything is started, and the decision for each note is
 * src/work/written.ts. The two that matter: something that never got its turn
 * simply takes it now, and something that was mid-thought when the app went
 * away says so and keeps its copy — the thinking was never on the disk, and
 * pretending it can be resumed would be worse than saying it stopped.
 *
 * Everything is put back on the board before any of it is wired up again, so a
 * plan reads the same whichever order its notes came off the disk.
 */
export async function pickUpWhereWeLeftOff(): Promise<void> {
  let byProject: ReadonlyMap<string, readonly Written[]>;
  try {
    byProject = await notes().everything();
  } catch {
    return;
  }

  for (const [path, written] of byProject) {
    if (!existsSync(path)) {
      // The project itself has been moved or thrown away. Its notes go with it.
      for (const one of written) await notes().forget(path, one.id);
      continue;
    }
    const desk = deskFor(path, written[0]?.name ?? basename(path));
    let start = false;
    for (const one of written) {
      // Nothing else is looking after these. One copy of the app runs at a
      // time, so at this moment every note that is not ours is left over.
      const next = onComingBack(one, {
        ours: us,
        alive: () => false,
        copyThere: (folder) => existsSync(folder),
      });
      if (next.do === 'leave' || next.do === 'carry-on') continue;

      const piece = desk.bench.ask(one.doing, { id: one.id, at: one.at, ways: one.ways ?? null, startedBy: one.startedBy ?? null });
      Object.assign(piece, asPiece(one));
      if (one.spent !== null) desk.costs.set(piece.id, one.spent);
      if (one.says !== null) desk.saids.set(piece.id, one.says);
      if (next.do === 'pick-up') {
        piece.state = 'waiting';
        piece.folder = null;
        start = true;
      }
      if (next.do === 'cut-short') {
        piece.state = 'failed';
        piece.trouble = next.trouble;
      }
      if (one.after !== null) desk.after.set(piece.id, one.after);
      noteDown(desk, piece.id);
    }
    putPlansBack(desk, written);
    await letGoOfCopiesNobodyClaims(desk);
    if (desk.bench.pieces.length === 0 && desk.chain.waiting.length === 0) {
      awayDesks.delete(path);
      continue;
    }
    desk.unseen = true;
    pushAway(path);
    if (start) await runWhatCan(desk);
  }
}

/**
 * The waits between them, put back once they are all on the board.
 *
 * Only work that never got its turn can still be waiting for something: one
 * that was going when the app closed has already been dealt with. The one it
 * was waiting for may have landed while it sat there, in which case it is
 * simply next; may have gone; or may never have run, and then this never runs
 * either and says so.
 */
function putPlansBack(desk: AwayDesk, written: readonly Written[]): void {
  for (const one of written) {
    if (one.after === null) continue;
    const piece = desk.bench.pieces.find((on) => on.id === one.id);
    if (piece === undefined || piece.state !== 'waiting') continue;

    const asked = desk.chain.hold({ id: one.id, doing: one.doing, at: one.at, after: one.after, startedBy: one.startedBy ?? null });
    if (asked.ok && !asked.waits) continue;
    if (!asked.ok) {
      desk.bench.stopped(one.id, afterWords.broke);
      noteDown(desk, one.id);
      continue;
    }
    // Held rather than queued: it must not take a copy of the project until the
    // one in front of it has landed.
    void desk.bench.drop(one.id);
    noteDown(desk, one.id);
  }
}

/**
 * Copies of a project with nothing on the board pointing at them.
 *
 * A whole checkout each, so a handful of these is somebody's disk. Only ever
 * from inside the room this project's copies are made in, and only ever ones no
 * piece of work claims — which at this moment means ones whose notes did not
 * survive whatever ended the last run.
 */
async function letGoOfCopiesNobodyClaims(desk: AwayDesk): Promise<void> {
  const room = awayFolder(desk.path);
  const claimed = new Set(desk.bench.pieces.map((one) => one.folder));
  let there: string[];
  try {
    there = await readdir(room);
  } catch {
    return;
  }
  for (const name of there) {
    const folder = join(room, name);
    if (claimed.has(folder)) continue;
    await desk.history.removeWorkspace(folder).catch(() => undefined);
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
