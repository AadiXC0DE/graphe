/** Things that keep running after the turn that started them.
 *
 * A command the agent runs ordinarily is a question and an answer: it starts, it
 * finishes, its output is the reply. A server is not that. It answers by staying
 * up, and everything useful about it happens afterwards — which is why running
 * one through the ordinary path could only ever end two ways: the turn hangs
 * waiting for a command that never returns, or the command is let go of and dies
 * with the shell that held it.
 *
 * So a server is kept here instead. Started once, held for as long as the
 * project is open, its output collected while nobody is reading, and stopped by
 * name — by the agent, by the person, or by the project closing.
 *
 * ## The boundary is still on
 *
 * These run inside the same kernel boundary as every other command, with the two
 * things a server needs added by name: `reach: 'serving'` lets a process bind a
 * port on this machine, and lets it reach the network the way it would from a
 * terminal — its own database, its own API (see sandbox/profile.ts). Writes are
 * bound to the same folders, the private places are still refused, and nothing
 * outside this machine can reach the port it binds.
 *
 * Pure enough to test: everything that decides — what to call a piece, which
 * address came out of its output, what to keep of it — is a function here, and
 * only `start` and `stop` touch a process.
 */

import * as noted from '../share/spawned';
import { spawn, type ChildProcess } from 'node:child_process';

import { endTree, endTreeNow, groupLives, listeningPort } from '../platform/processes';
import { onWindows } from '../platform/path';
import { seenOut } from '../platform/program';
import { portEnv } from '../work/ports';
import { capsNow } from '../work/capacity';
import { worthShowing, type Answered } from '../lib/showable';
import { hold } from './sandbox';
import type { Bounds } from './sandbox/profile';
import type { RunningPiece } from './types';

export type { RunningPiece } from './types';

/** How much of a server's talking to keep. Enough to see why it would not
 *  start; far short of a log file. */
const KEEP = 16_000;

/** How long to wait for a server to say where it is before answering anyway.
 *  Vite takes about a second; something building from cold takes longer and is
 *  reported as still starting rather than as broken. */
export const SETTLE = 4_000;


/* -------------------------------------------------------------------------- */
/* Reading what it says                                                        */
/* -------------------------------------------------------------------------- */

/** Every shape a server uses to say where it is. `0.0.0.0` and `[::]` mean "any
 *  address on this machine", which for somebody looking at it means localhost. */
/** Any local host, including the LAN address Flask and Django print. The path
 *  stops before the punctuation a banner wraps it in: python's own line ends
 *  `(http://[::]:8000/) ...`, and taking the bracket with it produced an
 *  address that looked right in a log and would not load. */
const ADDRESS =
  /https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\d{1,3}(?:\.\d{1,3}){3}|\[::1?\]|\[::\]):(\d{2,5})(\/[^\s"'`)\],;]*)?/gi;

const ANYWHERE = new Set(['0.0.0.0', '[::]', '[::1]']);

/**
 * The address a server has announced, or null if it has not yet.
 *
 * The last one wins. A dev server prints its own address after the banner it
 * printed first, and tools that proxy print the one they are proxying to before
 * the one to actually open.
 */
export function addressIn(output: string): string | null {
  let found: string | null = null;
  for (const match of output.matchAll(ADDRESS)) {
    const host = (match[1] ?? '').toLowerCase();
    const port = match[2] ?? '';
    const path = match[3] ?? '';
    const where = ANYWHERE.has(host) || host === '127.0.0.1' ? 'localhost' : host;
    found = `http://${where}:${port}${path === '/' ? '' : path}`;
  }
  return found;
}

/**
 * Ask an address what it answers with, once.
 *
 * A HEAD first, because a page can be large and nothing here needs the body;
 * some servers refuse HEAD, so a GET follows. Short timeout: this decides
 * whether to open a frame, and a slow answer is not worth holding anything up
 * for.
 */
export async function whatItAnswers(address: string): Promise<Answered> {
  const ask = async (method: 'HEAD' | 'GET'): Promise<Answered | null> => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 2500);
    try {
      const said = await fetch(address, { method, signal: stop.signal, redirect: 'follow' });
      return { status: said.status, type: said.headers.get('content-type') };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  return (await ask('HEAD')) ?? (await ask('GET')) ?? { status: null, type: null };
}

/** What to call this in a sentence, when nobody said. The program's own name,
 *  which is what somebody would call it anyway: "vite", "npm run dev". */
export function labelFor(command: string): string {
  const line = command.replace(/\s+/g, ' ').trim();
  const withoutCd = line.replace(/^cd\s+\S+\s*&&\s*/, '');
  const words = withoutCd.split(' ').filter((word) => !word.startsWith('-'));
  const first = words.slice(0, 3).join(' ');
  return first === '' ? 'something' : first;
}

/* -------------------------------------------------------------------------- */
/* The register                                                                */
/* -------------------------------------------------------------------------- */
type Entry = {
  piece: RunningPiece;
  child: ChildProcess | null;
  said: string;
  /** Resolves on the process's exit, not when a signal was merely sent. Stop
   *  waits on this so its button never claims success while the port is held. */
  ended: Promise<void>;
  resolveEnded: () => void;
  /** How much of `said` has already been handed back, so a reader gets what is
   *  new rather than the whole thing again. */
  read: number;
};

export type StartOptions = {
  command: string;
  folder: string;
  /** Told the process id and the command of everything started here, and told
   *  again when it ends. A server is whatever somebody asked for, so the only
   *  way to recognise one after a crash is to have written it down at the
   *  time. Left out, nothing is written and a crash leaves it holding its port. */
  noted?: { began: (pid: number, command: string) => void; ended: (pid: number) => void };
  /** What the person or the agent calls it. Left out, the command names itself. */
  label?: string;
  /** The shell to run it through, as the sandbox already resolves one. */
  parts: { shell: string; args: readonly string[] };
  /** Where it may write. The reach is always `serving` — that is what this is. */
  writable: readonly string[];
  /** The door this copy of the project owns. Told to the process so whatever
   *  it runs picks it up, instead of four copies all asking for the same one. */
  port?: number | null;
  /** The turn that asked for it. Stopping that turn while startup is in flight
   *  must not let a server appear afterwards. */
  signal?: AbortSignal;
  /** How long to wait for it to say where it is. */
  settle?: number;
  /** Told whenever a piece changes, so a window can redraw without asking. */
  onChange?: () => void;
};

/** As many servers as one project has a use for. A development server holds most
 *  of a gigabyte, and the way people find out this number was missing is the
 *  machine running out of memory. */
export const MOST_RUNNING = capsNow().running;

/** The same command asked for twice. Whitespace only — anything cleverer would
 *  start claiming `npm run dev` and `npm run dev -- --host` are one thing. */
export function sameCommand(one: string, other: string): boolean {
  return one.replace(/\s+/g, ' ').trim() === other.replace(/\s+/g, ' ').trim();
}

/** Still up, or still coming up. A stopped one is not in the way of anything. */
function isLive(piece: RunningPiece): boolean {
  return piece.state === 'starting' || piece.state === 'running';
}

/**
 * Everything this project has running.
 *
 * One per project, held by whoever holds the project. Nothing in here survives
 * the project closing: `stopAll` is called then, and a process group is ended
 * rather than a process, so a shell's children go with it.
 */
export class Running {
  #entries = new Map<string, Entry>();
  #next = 0;
  #closed = false;

  /** What is running, oldest first. Safe to hand anywhere: a copy, not the
   *  thing the register is keeping. */
  list(): readonly RunningPiece[] {
    return [...this.#entries.values()].map((entry) => ({ ...entry.piece }));
  }

  at(id: string): RunningPiece | null {
    const entry = this.#entries.get(id);
    return entry === undefined ? null : { ...entry.piece };
  }

  /** The live piece already running this exact command here, if there is one. */
  same(command: string, folder: string): RunningPiece | null {
    for (const entry of this.#entries.values()) {
      if (!isLive(entry.piece)) continue;
      if (entry.piece.folder !== folder) continue;
      if (sameCommand(entry.piece.command, command)) return { ...entry.piece };
    }
    return null;
  }

  /** What it has said since the last time somebody asked. `all` for the lot. */
  said(id: string, options: { all?: boolean } = {}): string {
    const entry = this.#entries.get(id);
    if (entry === undefined) return '';
    if (options.all === true) return entry.said;
    const fresh = entry.said.slice(entry.read);
    entry.read = entry.said.length;
    return fresh;
  }

  /**
   * Start something and hand it back once it has said where it is — or once it
   * is clear it is not going to say soon, which is not the same as broken.
   */
  async start(options: StartOptions): Promise<RunningPiece> {
    const wasAborted = (): boolean => options.signal?.aborted === true;
    if (this.#closed) throw new Error('That project is no longer open.');
    if (wasAborted()) throw new Error('Starting that was stopped.');

    /* Already up. Told not to start a second copy, a model still does — a new
       conversation has never seen the first one — and every extra copy is a
       whole development server's worth of memory for a port that is already
       taken. So this is a rule here rather than a sentence in a description. */
    const already = this.same(options.command, options.folder);
    if (already !== null) return already;

    /* And a ceiling, because dedup only catches the same command twice. Four
       different ones left running all afternoon fills the machine just as
       well, and the person finds out when something else dies. */
    const live = this.list().filter(isLive);
    if (live.length >= MOST_RUNNING) {
      throw new Error(
        `${String(live.length)} things are already running here, which is as many as I keep up at once: ${live
          .map((one) => one.label)
          .join(', ')}. Stop one with stop_running before starting another.`,
      );
    }

    const id = `run-${String(++this.#next)}`;
    const bounds: Bounds = { writable: [...options.writable], reach: 'serving' };
    const bound = await hold(options.parts.shell, [...options.parts.args, options.command], bounds);
    // The project may have closed while the operating-system boundary was being
    // prepared. Never spawn after its owner has gone away.
    if (this.#closed) throw new Error('That project is no longer open.');
    if (wasAborted()) throw new Error('Starting that was stopped.');

    const piece: RunningPiece = {
      id,
      label: options.label?.trim() || labelFor(options.command),
      command: options.command,
      folder: options.folder,
      address: null,
      state: 'starting',
      since: Date.now(),
      exitCode: null,
    };
    let resolveEnded = (): void => undefined;
    const ended = new Promise<void>((resolve) => {
      resolveEnded = resolve;
    });
    const entry: Entry = { piece, child: null, said: '', ended, resolveEnded, read: 0 };
    this.#entries.set(id, entry);

    const [program, ...args] = bound.held
      ? [bound.command, ...bound.args]
      : [options.parts.shell, ...options.parts.args, seenOut(options.parts.shell, options.command)];
    if (!bound.held) {
      entry.said = `${bound.sentence}\n`;
    }

    const child = spawn(program ?? options.parts.shell, args, {
      cwd: options.folder,
      env: {
        ...process.env,
        FORCE_COLOR: '0',
        NO_COLOR: '1',
        ...(options.port == null ? {} : portEnv(options.port)),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // Its own group, so stopping it stops what it started. A dev server is
      // almost always a script that spawns the real thing.
      detached: process.platform !== 'win32',
    });
    entry.child = child;
    // A server outlives the turn that started it by design, so it is the one
    // most worth writing down: quitting has to take it with it.
    noted.started({ pid: child.pid, what: options.command, kind: 'server' });
    child.once('exit', () => noted.ended(child.pid));
    if (child.pid !== undefined) options.noted?.began(child.pid, options.command);
    const abort = (): void => end(child, entry.piece.since, entry.ended);
    if (wasAborted()) abort();
    else options.signal?.addEventListener('abort', abort, { once: true });

    const heard = (chunk: Buffer): void => {
      entry.said = `${entry.said}${chunk.toString('utf8')}`.slice(-KEEP);
      entry.read = Math.min(entry.read, entry.said.length);
      const address = addressIn(entry.said);
      if (address !== null && entry.piece.address !== address) {
        entry.piece.address = address;
        entry.piece.state = 'running';
        options.onChange?.();
      }
    };
    child.stdout?.on('data', heard);
    child.stderr?.on('data', heard);

    child.once('error', (cause: NodeJS.ErrnoException) => {
      entry.said = `${entry.said}${cause.message}\n`.slice(-KEEP);
      entry.piece.state = 'stopped';
      entry.piece.exitCode = null;
      entry.child = null;
      options.signal?.removeEventListener('abort', abort);
      entry.resolveEnded();
      options.onChange?.();
    });
    // Both, because they are different questions. `exit` is the process going;
    // `close` also waits for every pipe it handed on, and something that
    // double-forked out of the group keeps those open for as long as it lives —
    // so waiting only for `close` left the band saying "running" forever and the
    // note of it never cleared.
    const markEnded = (code: number | null): void => {
      if (entry.piece.state !== 'stopped') {
        entry.piece.state = 'stopped';
        entry.piece.exitCode = code;
        if (child.pid !== undefined) options.noted?.ended(child.pid);
        entry.child = null;
        options.onChange?.();
      }
      options.signal?.removeEventListener('abort', abort);
      entry.resolveEnded();
    };
    child.once('exit', (code) => markEnded(code));
    child.once('close', (code) => markEnded(code));

    await settled(entry, options.settle ?? SETTLE);

    // Nothing printed, but something may well be listening: a banner that was
    // buffered, or a server that never had one. Ask the computer before giving
    // up on an address, because without one there is nothing to open and the
    // piece reads as a job with no result.
    if (entry.piece.address === null && entry.piece.state !== 'stopped' && child.pid !== undefined) {
      const port = await listeningPort(child.pid);
      if (port !== null) entry.piece.address = `http://localhost:${String(port)}`;
    }

    // Holding a port says nothing about whether there is anything to look at.
    // An API answers in JSON, a worker answers nothing at all, and putting
    // either in a frame shows somebody a wall of braces where their work should
    // be. Asked once, of the address itself, so a server nobody has thought of
    // yet is judged by what it actually answers with.
    if (entry.piece.address !== null && entry.piece.state !== 'stopped') {
      entry.piece.showsAPage = worthShowing(await whatItAnswers(entry.piece.address));
    }

    // Still up and saying nothing about an address is ordinary: a background
    // worker, a watcher, an API that prints nothing. Running is what it is.
    if (entry.piece.state === 'starting') entry.piece.state = 'running';
    options.onChange?.();
    return { ...entry.piece };
  }

  /** Stop one. Ends its whole group and does not answer until the process has
   *  actually gone (or the hard-stop window has elapsed). */
  async stop(id: string): Promise<boolean> {
    const entry = this.#entries.get(id);
    if (entry === undefined) return false;
    if (entry.piece.state === 'stopped' || entry.child === null) return true;
    const { pid } = entry.child;
    const until = Date.now() + STOP_WAIT_MS;
    end(entry.child, entry.piece.since, entry.ended);
    await Promise.race([
      entry.ended,
      new Promise<void>((resolve) => setTimeout(resolve, STOP_WAIT_MS)),
    ]);
    // The shell can go at once and leave a server that will not.
    while (pid !== undefined && groupLives(pid) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    // A process that never delivered an exit event is no reason to leave the UI
    // claiming it is alive after both TERM and KILL have been sent.
    const latest = this.#entries.get(id);
    if (latest !== undefined && latest.piece.state !== 'stopped') {
      latest.piece.state = 'stopped';
      latest.piece.exitCode = null;
      if (onWindows) latest.child?.kill();
      latest.child = null;
      latest.resolveEnded();
    }
    return true;
  }

  /** Stop everything and forget it. The project is closing. */
  stopAll(): void {
    // Windows has no polite way, and one request for all of them is quicker.
    if (onWindows) return this.stopAllNow();
    this.#closed = true;
    for (const id of [...this.#entries.keys()]) void this.stop(id);
    this.#entries.clear();
  }

  /**
   * Stop everything before this process can exit, with nothing left waiting on
   * a timer.
   *
   * The ordinary stop is polite: it asks, then insists half a second later. On
   * quit there is no half second — the app goes, the timer never fires, and
   * what was asked politely to stop carries on running with nobody left who
   * knows it is there. Somebody finds it when the machine runs out of memory.
   */
  stopAllNow(): void {
    this.#closed = true;
    endTreeNow(
      ...[...this.#entries.values()].flatMap((entry) =>
        entry.child?.pid === undefined ? [] : [{ pid: entry.child.pid, since: entry.piece.since }],
      ),
    );
    for (const entry of this.#entries.values()) {
      entry.child = null;
      entry.piece.state = 'stopped';
      entry.resolveEnded();
    }
    this.#entries.clear();
  }

  /** Drop the ones that have ended, so a list somebody reads is about now. Kept
   *  separate from stopping: a piece that fell over stays visible until asked
   *  about, or nobody would ever learn that it had. */
  forgetStopped(): void {
    for (const [id, entry] of this.#entries) {
      if (entry.piece.state === 'stopped') this.#entries.delete(id);
    }
  }
}

/** Wait for an address, for the thing to fall over, or for the patience to run
 *  out — whichever comes first. */
function settled(entry: Entry, patience: number): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now();
    const look = setInterval(() => {
      const done =
        entry.piece.address !== null ||
        entry.piece.state === 'stopped' ||
        Date.now() - started >= patience;
      if (!done) return;
      clearInterval(look);
      resolve();
    }, 60);
    look.unref?.();
  });
}
/** A polite server should be gone almost immediately. Half a second still gives
 * cleanup hooks time to run, while keeping Stop perceptibly instant. */
const FORCE_AFTER_MS = 500;
/** Only ever waited out by something that will not go. Windows has to be asked
 *  what a server started before any of it can be ended. */
const STOP_WAIT_MS = onWindows ? 10_000 : 1500;

/** End it and everything it started, politely and then not. Killing the shell
 *  alone leaves the server behind, which is how a port stays busy. */
function end(child: ChildProcess | null, since: number, ended?: Promise<void>): void {
  const pid = child?.pid;
  if (pid === undefined) return;
  endTree({ pid, since }, 'SIGTERM');
  // There is no polite way on Windows, so the first was already the last.
  if (onWindows) return;
  const hard = setTimeout(() => endTree({ pid, since }, 'SIGKILL'), FORCE_AFTER_MS);
  hard.unref?.();
  void ended?.then(() => {
    if (!groupLives(pid)) clearTimeout(hard);
  });
}
