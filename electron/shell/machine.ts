/** What this machine has, and what is newer than it. */

import { app } from 'electron';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type AppNotice, CHANNEL } from '../../src/lib/ipc';
import { notHere, runHelper } from '../../src/share/run';
import { npmOnPath } from '../../src/work/storage';
import { appWideFor } from '../appwide';
import { log } from './log';
import { mainWindow, send } from './window';

/** Whether `npm` is on the path. Add-ons install through Pi's package manager,
 *  which shells out to it; helpers do not need it. Null until asked. */
let npmIsHere: boolean | null = null;

/**
 * Whether git is here at all.
 *
 * A fresh Mac has no command line tools, and the first `git init` puts Apple's
 * installer dialog on screen from inside "open folder" — where it reads as the
 * app failing. Asked once, at launch, with a short patience: a `git` that does
 * not answer in three seconds is one to say something about, not to wait on.
 */
let gitIsHere: boolean | null = null;

/** Whether npm is here, asked once. The same answer the add-on shelf uses. */
export async function npmInReach(): Promise<boolean> {
  npmIsHere ??= await npmOnPath();
  return npmIsHere;
}

async function probeGit(): Promise<boolean> {
  if (gitIsHere !== null) return gitIsHere;
  const ran = await runHelper('git', ['--version'], { folder: homedir(), patience: 3_000 }).catch(
    () => null,
  );
  gitIsHere = ran !== null && !notHere(ran) && ran.code === 0;
  log.line('info', 'git', { here: gitIsHere });
  return gitIsHere;
}

/**
 * Everything true of this machine rather than of one conversation, kept so the
 * window can ask for it as well as be told.
 *
 * Told once, at launch, into nothing: a window that is still loading misses the
 * push, and on a first launch there is no conversation for it to land in
 * either. Kept here, and asked for by the window when it is up.
 */
const appWide: AppNotice[] = [];

export function sayAppWide(one: AppNotice): void {
  if (!appWide.some((each) => each.id === one.id)) appWide.push(one);
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.appNotice, one);
}

/** What is missing, probed now and remembered. Both probes answer from what
 *  they found the first time, so asking again costs nothing. */
export async function whatIsMissing(): Promise<readonly AppNotice[]> {
  const said = appWideFor({ git: await probeGit(), npm: await npmInReach() });
  for (const one of said) if (!appWide.some((each) => each.id === one.id)) appWide.push(one);
  return said;
}

/** Once a day, and never in the way. A failure is silent: whether somebody is
 *  on the newest build is not worth an error card. */
const LOOK_FOR_A_NEWER_ONE_EVERY = 24 * 60 * 60 * 1000;

async function newerRelease(): Promise<string | null> {
  try {
    const answer = await fetch('https://api.github.com/repos/AadiXC0DE/graphe/releases/latest', {
      signal: AbortSignal.timeout(5_000),
      headers: { accept: 'application/vnd.github+json' },
    });
    if (!answer.ok) return null;
    const body = (await answer.json()) as { tag_name?: unknown };
    const tag = typeof body.tag_name === 'string' ? body.tag_name.replace(/^v/, '') : '';
    if (tag === '' || tag === app.getVersion()) return null;
    return isNewer(tag, app.getVersion()) ? tag : null;
  } catch {
    return null;
  }
}

/** Plain three-number comparison. Anything it cannot read is not newer, which
 *  is the safe way round for a banner. */
function isNewer(candidate: string, mine: string): boolean {
  const parts = (one: string): number[] =>
    one.split('.').map((piece) => Number.parseInt(piece, 10) || 0);
  const [a, b] = [parts(candidate), parts(mine)];
  for (let at = 0; at < 3; at += 1) {
    const left = a[at] ?? 0;
    const right = b[at] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

/** How somebody on this build gets the next one: the one command where there is
 *  one, and the download everywhere else. */
const UPGRADE = process.platform === 'darwin' ? 'brew upgrade --cask graphe' : null;

export function watchForANewerOne(): void {
  const look = (): void => {
    void newerRelease().then((tag) => {
      if (tag === null) return;
      // A row of its own, not a line in whichever conversation happens to be
      // open. With no project open the thread line went nowhere at all.
      if (mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(CHANNEL.newerVersion, { version: tag, upgrade: UPGRADE });
      }
      send(null, {
        type: 'notice',
        what: `${tag} is out.`,
        because: UPGRADE === null ? 'The installer is on the release page.' : `Upgrade with ${UPGRADE}.`,
        actions: [{ id: 'release-notes', label: UPGRADE === null ? 'Download' : 'What changed' }],
      });
    });
  };
  look();
  setInterval(look, LOOK_FOR_A_NEWER_ONE_EVERY).unref();
}

/**
 * Which agent runtime is actually here.
 *
 * The whole product is a layer over it, and it is pre-1.0 with no semver
 * promise — three SDK-breaking changes in six weeks. The pin says which one
 * this was built against; this says which one is running, so a mismatch is a
 * line in the log rather than a Tuesday spent on a bug that was an upgrade.
 */
export async function runtimeVersion(): Promise<string | null> {
  const raw = await readFile(
    join(app.getAppPath(), 'node_modules', '@earendil-works', 'pi-coding-agent', 'package.json'),
    'utf8',
  ).catch(() => null);
  if (raw === null) return null;
  try {
    const held = JSON.parse(raw) as { version?: unknown };
    return typeof held.version === 'string' ? held.version : null;
  } catch {
    return null;
  }
}

export async function sayIfTheRuntimeIsNotThePinnedOne(): Promise<void> {
  const raw = await readFile(join(app.getAppPath(), 'package.json'), 'utf8').catch(() => null);
  if (raw === null) return;
  let pinned: string | null = null;
  try {
    const held = JSON.parse(raw) as { dependencies?: Record<string, string> };
    pinned = held.dependencies?.['@earendil-works/pi-coding-agent'] ?? null;
  } catch {
    pinned = null;
  }
  const here = await runtimeVersion();
  if (pinned === null || here === null || pinned === here) return;
  log.line('warn', 'the agent runtime is not the pinned one', { pinned, here });
  send(null, {
    type: 'notice',
    what: `This is running agent runtime ${here}, and it was built against ${pinned}.`,
    because: 'Worth knowing if something behaves oddly: it is the layer everything here sits on.',
  });
}
