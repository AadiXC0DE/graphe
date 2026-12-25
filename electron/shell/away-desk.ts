/** The board: what is running with nobody watching, and the notes that survive a quit. */

import { app } from 'electron';
import { join } from 'node:path';
import type { GrapheSession } from '../../src/agent/pi/adapter';
import type { Money } from '../../src/agent/types';
import { SpendRecorder } from '../../src/cost/recorder';
import { type PieceOfWork, Workbench } from '../../src/history/attempts';
import { ProjectHistory } from '../../src/history/repo';
import { type Away, type AwayAfter, type AwayPiece, CHANNEL } from '../../src/lib/ipc';
import { afterWords, Following } from '../../src/work/after';
import { AT_A_TIME, waysNumbering } from '../../src/work/board';
import { keyFor, Notebook } from '../../src/work/notebook';
import { saysWhileAway, Unattended } from '../../src/work/unattended';
import { noteOf, type Owner, writtenWords } from '../../src/work/written';
import { projectAt } from './projects';
import { mainWindow } from './window';

/**
 * ## The whole shape of it
 *
 * Nothing here runs in a data centre. Every piece of work is a copy of the
 * project on this disk, made by the same `Workbench` the board already uses, and
 * the only thing that ever leaves the machine is the model call that was always
 * going to. What comes back is what a designer can read: a picture, a sentence
 * and what it cost, filed on the contact sheet with a way to keep it or let it
 * go.
 *
 * ## The rule that matters
 *
 * A run with nobody watching cannot answer its own questions. `Unattended` holds
 * them, and the only thing that resolves one is a person pressing a button — see
 * src/work/unattended.ts, where that is one small class with one guarded exit.
 * When a run stops on a question it says so, on the board and on screen, and it
 * waits for however long that takes.
 */

/** Where copies of a project live while work carries on in them. Per project,
 *  so letting one project's work go can never reach another's — and beside the
 *  rest of what this app keeps rather than in a temporary folder, because work
 *  that is meant to outlive a quit cannot live somewhere the machine tidies. */
export function awayFolder(path: string): string {
  return join(app.getPath('userData'), 'copies', keyFor(path));
}

/** Which run of the app this is, so a note left by an earlier one is told apart
 *  from a note we wrote ourselves a moment ago. */
export const us: Owner = { pid: process.pid, since: Date.now() };

/** The notes about work in flight, so it is all still here next launch. */
let notebook: Notebook | null = null;

export function notes(): Notebook {
  notebook ??= new Notebook(join(app.getPath('userData'), 'work'));
  return notebook;
}

/** One piece of work in flight, and the questions it has left standing. */
export type Run = {
  /** Nothing in here answers a question. It only remembers them. */
  held: Unattended;
  session: GrapheSession | null;
  /** What it said, kept for the sentence beside its picture. */
  said: string;
};

/** Everything one project has going whether or not anybody is looking. Kept
 *  apart from `workspaces` on purpose: a repeat coming round for a project that
 *  is not in front must not quietly change which project is in front. */
export type AwayDesk = {
  path: string;
  name: string;
  history: ProjectHistory;
  bench: Workbench;
  /** What is waiting for something else to finish before it starts. Nothing in
   *  here is on the board yet, and nothing in here has a copy of the project. */
  chain: Following;
  /** What each piece of work was asked to come after, kept once it has started
   *  so its card still says what the plan was. */
  after: Map<string, string>;
  /** How many have been asked for here, so no two are ever given one name. */
  asked: number;
  runs: Map<string, Run>;
  spend: SpendRecorder;
  /** What each piece of work has cost on its own, kept past the end of the run
   *  so a board read back off the disk still says what it cost. */
  costs: Map<string, Money>;
  /** The last sentence each one said, for the same reason. */
  saids: Map<string, string>;
  /** True once something has landed that nobody has been shown yet. */
  unseen: boolean;
  /** True while copies are being made. Two runs finishing at the same moment
   *  would otherwise both look at the queue before either had taken from it,
   *  and the piece at the front would be started twice. */
  starting: boolean;
  /** A slot freed up while that was happening. Look again when it ends, or the
   *  piece at the front of the queue waits for a turn that never comes. */
  again: boolean;
  /** Pieces started as "until it's done" — full access, no questions, and a
   *  wall-clock ceiling so a stuck loop cannot burn a night. */
  goals: Set<string>;
};

export const awayDesks = new Map<string, AwayDesk>();

/** Whether the folder this board belongs to is being held read-only. A board
 *  outlives the window that opened it, and a folder nobody has open is a folder
 *  nobody has put in Plan. */
export function planHeldOn(path: string): boolean {
  return projectAt({ project: path })?.held.planMode === true;
}

export function deskFor(path: string, name: string): AwayDesk {
  const already = awayDesks.get(path);
  if (already !== undefined) return already;
  const history = new ProjectHistory(path);
  // Board work now always gets the full sheet (4 at a time) — every piece
  // asked to run in parallel starts in parallel, like "gets on with it" mode.
  // The old roomHere/pressure gate throttled 4 → 1 on 8–16 GB machines and is
  // what made "Waiting its turn" fill the board.
  const bench = new Workbench({ history, under: awayFolder(path), atOnce: AT_A_TIME });
  const desk: AwayDesk = {
    path,
    name,
    history,
    bench,
    chain: new Following({
      ask: (doing, where) => {
        bench.ask(doing, where);
      },
      stopped: (id, trouble) => {
        bench.stopped(id, trouble);
      },
      stateOf: (id) => bench.pieces.find((one) => one.id === id)?.state ?? null,
    }),
    after: new Map(),
    asked: 0,
    runs: new Map(),
    spend: new SpendRecorder(),
    costs: new Map(),
    saids: new Map(),
    unseen: false,
    starting: false,
    again: false,
    goals: new Set(),
  };
  awayDesks.set(path, desk);
  return desk;
}

/** One line about what a piece of work did, out of what it actually said. */
export function saidBriefly(text: string): string | null {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one === '') return null;
  const stop = one.search(/[.!?](\s|$)/);
  const sentence = stop === -1 ? one : one.slice(0, stop + 1);
  return sentence.length > 160 ? `${sentence.slice(0, 159)}…` : sentence;
}

/** The last thing one said, whether it is still going or was read back off the
 *  disk after a quit. */
function lastSaidBy(desk: AwayDesk, id: string): string {
  const live = desk.runs.get(id)?.said ?? '';
  return live === '' ? desk.saids.get(id) ?? '' : live;
}

/** One piece of work, whether it is on the board or still waiting for another to
 *  finish. One waiting has no copy and no result, which is exactly a piece of
 *  work that has not had its turn. */
export function pieceFor(desk: AwayDesk, id: string): PieceOfWork | null {
  const on = desk.bench.pieces.find((one) => one.id === id);
  if (on !== undefined) return on;
  const held = desk.chain.one(id);
  if (held === null) return null;
  return {
    id: held.id,
    doing: held.doing,
    state: 'waiting',
    folder: null,
    version: null,
    picture: null,
    at: held.at,
    trouble: null,
  };
}

/** Write down where one piece of work stands. Called wherever it moves, so the
 *  note on the disk is never behind the board on the screen by more than the
 *  write itself. */
export function noteDown(desk: AwayDesk, id: string): void {
  const piece = pieceFor(desk, id);
  if (piece === null) return;
  void notes().note(
    noteOf(piece, {
      project: desk.path,
      name: desk.name,
      owner: us,
      says: saidBriefly(lastSaidBy(desk, id)),
      spent: desk.costs.get(id) ?? null,
      after: desk.after.get(id) ?? null,
    }),
  );
}

export function noteEveryone(desk: AwayDesk): void {
  for (const piece of desk.bench.pieces) noteDown(desk, piece.id);
  for (const held of desk.chain.waiting) noteDown(desk, held.id);
}

export function forgetNote(desk: AwayDesk, id: string): void {
  desk.costs.delete(id);
  desk.saids.delete(id);
  desk.after.delete(id);
  void notes().forget(desk.path, id);
}

/** A name nothing else here has, on the board or waiting behind it. */
export function nextName(desk: AwayDesk): string {
  const taken = new Set<string>([
    ...desk.bench.pieces.map((one) => one.id),
    ...desk.chain.waiting.map((one) => one.id),
  ]);
  let number = desk.asked;
  let name = '';
  do {
    number += 1;
    name = `work-${String(number)}`;
  } while (taken.has(name));
  desk.asked = number;
  return name;
}

/** What one is waiting for, as its card reads it. Null once the one it followed
 *  has been let go — there is nothing left to point at. */
function afterFor(desk: AwayDesk, id: string): AwayAfter | null {
  const which = desk.after.get(id);
  if (which === undefined) return null;
  const doing = pieceFor(desk, which)?.doing;
  if (doing === undefined) return null;
  return { id: which, doing, says: afterWords.waits(doing) };
}

function awayPieces(desk: AwayDesk): readonly AwayPiece[] {
  // One numbering for the whole board, so every piece is called the same thing.
  const numbering = waysNumbering(desk.bench.pieces);

  const on: AwayPiece[] = desk.bench.pieces.map((piece) => {
    const run = desk.runs.get(piece.id);
    const asked = run?.held.first ?? null;
    return {
      id: piece.id,
      doing: piece.doing,
      state: piece.state,
      at: piece.at,
      picture: piece.picture,
      says: saidBriefly(lastSaidBy(desk, piece.id)),
      trouble: piece.trouble,
      spent: desk.costs.get(piece.id) ?? null,
      // What it changed, so two pieces meeting on one file can be said before
      // a set goes in rather than discovered part way through it.
      touches: piece.touches ?? null,
      question:
        asked === null
          ? null
          : {
              callId: asked.callId,
              question: asked.question,
              detail: asked.detail,
              consequence: asked.consequence,
            },
      after: afterFor(desk, piece.id),
      oneOf: numbering.get(piece.id) ?? null,
    };
  });
  // Waiting for another is waiting, so it is drawn in the same band as anything
  // else that has not had its turn — with the one line saying what it is for.
  for (const held of desk.chain.waiting) {
    on.push({
      id: held.id,
      doing: held.doing,
      state: 'waiting',
      at: held.at,
      picture: null,
      says: null,
      trouble: null,
      spent: null,
      question: null,
      after: afterFor(desk, held.id),
    });
  }
  return on;
}

export function awayNow(path: string): Away {
  const desk = awayDesks.get(path);
  if (desk === undefined) {
    return { pieces: [], atOnce: AT_A_TIME, spent: null, sinceYouWere: null };
  }
  const pieces = awayPieces(desk);
  return {
    pieces,
    atOnce: desk.bench.atOnce,
    spent: desk.spend.ledger?.total() ?? null,
    sinceYouWere: desk.unseen ? saysWhileAway(pieces) : null,
  };
}

export function pushAway(path: string): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.awayChanged, { project: path, away: awayNow(path) });
}

/** On the way out, every run still going is written down as cut short. The next
 *  launch would work this out from the number the machine gave us, but numbers
 *  come round again and a note that says so plainly cannot be misread. */
export function writeDownWhatWasGoing(): void {
  if (notebook === null) return;
  for (const desk of awayDesks.values()) {
    for (const piece of desk.bench.pieces) {
      if (piece.state !== 'running' && piece.state !== 'needs-you') continue;
      notebook.noteNow(
        noteOf(
          { ...piece, state: 'failed', trouble: writtenWords.cutShort },
          {
            project: desk.path,
            name: desk.name,
            owner: us,
            says: saidBriefly(lastSaidBy(desk, piece.id)),
            spent: desk.costs.get(piece.id) ?? null,
            after: desk.after.get(piece.id) ?? null,
          },
        ),
      );
    }
  }
}

/** True while something is actually in flight. One stopped on a question is
 *  deliberately not counted: it is not going anywhere, and the window it needs
 *  has already been opened for it. */
export function stillGoing(): boolean {
  for (const desk of awayDesks.values()) {
    if (desk.bench.pieces.some((one) => one.state === 'running' || one.state === 'waiting')) {
      return true;
    }
  }
  return false;
}

/** Everything in flight, let go. Every question still standing is turned down —
 *  which changes nothing, because a question is asked before the thing happens. */
export function stopEverythingAway(): void {
  for (const desk of awayDesks.values()) {
    for (const run of desk.runs.values()) {
      run.held.stop();
      void run.session?.stop();
      run.session?.dispose();
      run.session = null;
    }
  }
}
