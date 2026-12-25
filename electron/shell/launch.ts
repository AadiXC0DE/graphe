/** What has to be true of this process before anything else in the shell runs. */

import { app } from 'electron';
import { execFile } from 'node:child_process';
import { delimiter, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { notePackagedApp } from '../../src/agent/pi/adapter';
import { letChildrenRunAsNode } from '../../src/agent/pi/childenv';
import { patchWorkerThreads } from '../../src/agent/pi/node-shim';
import { mark } from '../../src/lib/marks';
import { usualPlaces } from '../../src/platform/path';
import { personalShell } from '../../src/platform/program';

export const execFileAsync = promisify(execFile);

/**
 * One missing function in Electron's Node, patched before anything can miss it
 * (and, in the helper processes the `task` tool spawns, patched there too).
 *
 * Electron 33 ships Node 20.18 without `worker_threads.markAsUncloneable`.
 * undici — which Pi depends on for every network call it makes — reads that
 * function at import time, and gets `undefined`. The result is that
 * `import('@earendil-works/pi-coding-agent')` throws inside Electron and works
 * everywhere else, so the whole agent is unreachable from the desktop app and
 * perfectly fine from the tests. The patch lives in src/agent/pi/node-shim.ts
 * with the full story; here it just has to run first. Remove the moment
 * Electron ships a Node that has it.
 */
// The first moment this process has any say in.
mark('launch');

patchWorkerThreads();

/**
 * And one more thing an add-on cannot know: `process.execPath` here is Electron,
 * not node. An add-on that spawns "the runtime I am running under" — which is
 * the obvious way to start a fresh agent — gets a second Electron application
 * that never opens a window and never says anything. That is what "the subagent
 * produced no output" was. See src/agent/pi/childenv.ts for why this is a patch
 * on the spawn rather than a variable on the environment.
 */
letChildrenRunAsNode();

/**
 * The PATH a Finder-launched app inherits is `/usr/bin:/bin:/usr/sbin:/sbin`,
 * which holds `git` and almost nothing else somebody installed — no Homebrew,
 * no nvm, no mise. Everything spawned by name needs more than that: `npm` to
 * add a package, `gh` to read the pull requests.
 *
 * Two goes at it, and the order matters. The places these things are actually
 * installed are added first and always, because that costs nothing and cannot
 * fail. Then the login shell is asked, which finds the ones nobody could have
 * guessed — and that is allowed to be slow or to fail, because by then the
 * common case already works.
 *
 * It used to be only the second half, on a four-second timer, at the moment the
 * app has most to do. When the shell did not answer in time the whole thing was
 * abandoned and PATH stayed narrow, so `gh` could not be started — and the next
 * launch, where the timer happened to win, worked. That is the intermittency
 * somebody reported as "restarting sometimes fixes it".
 *
 * Asking is slow, and it used to be asked for here, on the import line, with
 * everything else waiting: an interactive login shell sources the file people
 * keep nvm and starship in, which is a second or more of somebody's launch
 * spent before the window is even asked for. So the question is now sent and
 * not waited on. Whoever needs the answer waits — `pathIsWide` below — and by
 * the time anything can, it has come back.
 */
function widenPath(): void {
  const add = (places: readonly string[]): void => {
    const already = (process.env['PATH'] ?? '').split(delimiter).filter((one) => one !== '');
    const more = places.filter((one) => isAbsolute(one) && !already.includes(one));
    if (more.length > 0) process.env['PATH'] = [...already, ...new Set(more)].join(delimiter);
  };

  add(usualPlaces());
  // An app started from Explorer inherits the PATH a terminal would have.
  if (process.platform === 'win32') return;

  const shell = personalShell();
  const ask = (how: readonly string[]): Promise<void> =>
    execFileAsync(shell, [...how, 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 10_000 })
      .then(({ stdout }) => {
        const found = stdout.trim();
        if (found === '' || !found.includes('/')) return;
        add(found.split(delimiter));
      })
      .catch(() => {
        // The list above is the part that had to work, and it already has.
      });

  // Two questions rather than one, because they cost wildly different amounts.
  // A login shell reads .zprofile and answers in about a sixth of a second. An
  // interactive one also reads .zshrc — where nvm, mise and the prompt live —
  // and takes a second and a half. Whoever is waiting waits for the first; the
  // second widens PATH again whenever it gets round to it.
  asking = ask(['-lc']);
  void ask(['-lic']);
}

/** The shell's answer, once it comes. */
let asking: Promise<void> | null = null;

/** Waited on by everything that starts a program by name.
 *
 *  Almost always already settled: the shell answers in about a second and the
 *  window is not ready to be pressed for longer than that. When it is not, this
 *  waits exactly as long as the old code made everybody wait, and no longer. */
export function pathIsWide(): Promise<void> {
  return asking ?? Promise.resolve();
}

widenPath();

export const here = fileURLToPath(new URL('.', import.meta.url));

/** Vite in development, the built files in a shipped app. */
export const DEV_SERVER = process.env['GRAPHE_DEV_SERVER_URL'] ?? 'http://localhost:5273';

/** A packaged app always loads its own built files. Unpackaged, it loads the dev
 *  server — unless you ask for the build, which is the only way to see the
 *  shipped window (and its content policy) without packaging first:
 *  `npm run build && GRAPHE_LOAD=build npx electron .` */
export const isDev = !app.isPackaged && process.env['GRAPHE_LOAD'] !== 'build';

/* Only the shell knows how this copy was built, and the adapter needs it: the
   scripted model a test run may ask for is refused in a shipped app. Said here
   rather than read there, because importing Electron to ask would take the
   adapter out of every test that loads it. */
notePackagedApp(app.isPackaged);
