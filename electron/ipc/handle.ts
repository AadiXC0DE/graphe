/** The one door from the window: who may knock, and what a failure looks like. */

import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { CHANNEL, type Result, type Trouble } from '../../src/lib/ipc';
import { pathIsWide } from '../shell/launch';
import { fromOurWindow } from '../shell/window';
import { detailsOf, fail } from '../shell/words';

const IGNORED: Trouble = {
  what: 'I ignored that.',
  because: 'It did not come from this window.',
  actionLabel: 'Got it',
};

/**
 * Channels that never start a program, so they never wait for the login shell.
 *
 * Widening PATH asks `$SHELL -lc`, which can take up to ten seconds on a shell
 * with a slow profile — and every call went through it, so the first thing
 * somebody did after launch stalled for no reason. Only what spawns waits.
 */
const NEEDS_NO_PROGRAMS = new Set<string>([
  CHANNEL.preferences,
  CHANNEL.setShowMe,
  CHANNEL.setTheme,
  CHANNEL.setThinking,
  CHANNEL.setAdvisorThinking,
  CHANNEL.setAdvisorGate,
  CHANNEL.setAddons,
  CHANNEL.appVersion,
  CHANNEL.diagnostics,
  CHANNEL.credentialsKept,
  CHANNEL.keepCredential,
  CHANNEL.buildPlan,
  CHANNEL.buildSave,
  CHANNEL.buildAdvance,
  CHANNEL.buildCancel,
  CHANNEL.continuationStop,
  CHANNEL.goalLoad,
  CHANNEL.goalSave,
  CHANNEL.goalClear,
  // Neither reaches for a program: reading the record, and showing a folder.
  CHANNEL.migration,
  CHANNEL.showBackups,
]);

export function handle<T>(channel: string, run: (event: IpcMainInvokeEvent, args: unknown[]) => Promise<Result<T>>): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<Result<T>> => {
    if (!fromOurWindow(event)) return fail<T>(IGNORED);
    try {
      // Nothing anybody presses should reach for `gh` before we know where it
      // is — but a preference does not reach for anything, and used to wait
      // just the same.
      if (!NEEDS_NO_PROGRAMS.has(channel)) await pathIsWide();
      return await run(event, args);
    } catch (cause) {
      // Nothing below is expected to throw. If one does, the window still gets a
      // sentence rather than a rejected promise it has no way to describe — and
      // the sentence says what is true, which is that this stopped somewhere
      // unknown rather than that the world is unchanged.
      return fail<T>({
        what: 'Something went wrong on my side, and this did not finish.',
        because:
          'Part of it may have gone through already, and I cannot tell from here how much did. Check how things stand before trying again.',
        actionLabel: 'Got it',
        details: detailsOf(cause),
      });
    }
  });
}

export type Handle = typeof handle;
