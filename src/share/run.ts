/** Running somebody else's helper, without ever throwing at the caller.
 *
 * The one impure thing the landing features share. Every call comes back as an
 * exit code and two streams — a helper that is not installed is a code, not an
 * exception — so the modules above can decide what an absence means instead of
 * catching things.
 */

import * as noted from './spawned';
import { execFile, type ChildProcess } from 'node:child_process';

import { onWindows, searchPath } from '../platform/path';
import { endTreeNow } from '../platform/processes';
import { lineShell, startable, type Startable } from '../platform/program';

export type Ran = {
  /** 127 when the helper is not on this computer at all. */
  code: number;
  out: string;
  errors: string;
  /** Both streams, for the sentence-deciding above and the disclosure below. */
  said: string;
};

/** True when nothing of that name could be found to run. */
export function notHere(ran: Ran): boolean {
  return ran.code === NOT_HERE;
}

const NOT_HERE = 127;

/** Long enough for a cold project to be got ready and sent; short enough that a
 *  wedged helper does not hold a button down all afternoon. */
const PATIENCE = 8 * 60_000;

/** Only ever waited out by something that will not go. */
const END_WAIT = 15_000;

/* Re-exported so a probe that asks "is npm here?" and the child that later
   runs npm search the same places. */
export { searchPath };

export type RunOptions = {
  folder: string;
  patience?: number;
  /** Extra environment for this one call. */
  also?: Readonly<Record<string, string>>;
  /** Stop it early. A stopped helper is a code, like every other ending. */
  signal?: AbortSignal;
  /** Handed to the helper on its own input, for anything too long or too
   *  punctuated to survive being an argument. */
  input?: string;
  /** What this is, in the ledger. An outside command unless the caller knows
   *  better — the browser tools start a browser through this same door. */
  kind?: noted.Kind;
};

/** One line written for a shell, the way a project writes its checks. */
export function runLine(line: string, options: RunOptions): Promise<Ran> {
  return execute(lineShell(line), options);
}

/** One helper, once. Never throws — a failure is a code and some words. */
export function runHelper(
  tool: string,
  args: readonly string[],
  options: RunOptions,
): Promise<Ran> {
  return execute(startable(tool, args), options, tool);
}

function execute(start: Startable, options: RunOptions, tool = start.command): Promise<Ran> {
  return new Promise<Ran>((finished) => {
    const patience = options.patience ?? PATIENCE;
    const child = execFile(
      start.command,
      start.args,
      {
        ...start.extra,
        cwd: options.folder,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        // On Windows these end the first process alone, so `endWhole` does it.
        ...(onWindows ? {} : { timeout: patience }),
        ...(onWindows || options.signal === undefined ? {} : { signal: options.signal }),
        env: {
          ...process.env,
          ...options.also,
          PATH: searchPath(),
          NO_COLOR: '1',
          // Nothing here can answer a question, so never let one be asked.
          CI: '1',
          GIT_TERMINAL_PROMPT: '0',
        },
      },
      (problem, out, errors) => {
        const said = [out, errors].filter((part) => part.trim() !== '').join('\n');
        if (problem === null) {
          finished({ code: 0, out, errors, said });
          return;
        }
        const failure = problem as NodeJS.ErrnoException & { code?: number | string };
        const code =
          failure.code === 'ENOENT'
            ? NOT_HERE
            : typeof failure.code === 'number'
              ? failure.code
              : 1;
        finished({ code, out, errors, said });
      },
    );
    if (onWindows) endWhole(child, patience, options.signal);
    // Written down while it runs, so quitting can take it with it. A helper
    // that outlives the app spends until it is done with nobody watching.
    noted.started({ pid: child.pid, what: tool, kind: options.kind ?? 'tool' });
    child.once('exit', () => noted.ended(child.pid));
    if (options.input !== undefined) {
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(options.input);
    }
  });
}

/** Stopped or out of time, the helper goes with all it started. It answers when
 *  the last of that has gone, so nothing is still writing after a stop. */
function endWhole(child: ChildProcess, patience: number, signal?: AbortSignal): void {
  const since = Date.now();
  let harder: ReturnType<typeof setTimeout> | undefined;
  // What it left running can hold its output open for good.
  const letGo = (): void => {
    child.kill();
    child.stdout?.destroy();
    child.stderr?.destroy();
  };
  const end = (): void => {
    if (child.pid === undefined || harder !== undefined) return;
    if (child.exitCode !== null) return letGo();
    endTreeNow({ pid: child.pid, since });
    harder = setTimeout(letGo, END_WAIT);
  };
  const late = setTimeout(end, patience);
  if (signal?.aborted === true) end();
  else signal?.addEventListener('abort', end, { once: true });
  const settled = (): void => {
    clearTimeout(late);
    clearTimeout(harder);
    signal?.removeEventListener('abort', end);
  };
  child.once('close', settled);
  child.once('error', settled);
}
