/** Telling somebody who is not looking. */

import { app, Notification } from 'electron';
import { asTelling, badgeFor, type Because, howToTell, makesASound } from '../../src/work/notify';
import { waiting as waitingToBeSeen } from '../../src/work/reviewqueue';
import { pushAway } from './away-desk';
import { showTheWindow } from './open-window';
import { preferencesNow } from './preferences';
import { workspaces } from './projects';
import { bounceTheDock, mainWindow, makeANoise, send, waitingDot } from './window';

/**
 * The way this person asked to hear about one thing that happened.
 *
 * What to do is `work/notify.ts`; this only does it. Nothing here may throw:
 * being told is the least important thing happening at this moment, and a run
 * that fell over on a dock that does not exist would be absurd.
 */
export function tellThemAbout(because: Because, title: string, body: string, path: string): void {
  const prefs = preferencesNow?.all() ?? null;
  const told = howToTell(because, {
    finished: asTelling(prefs?.whenRunFinishes),
    needsYou: asTelling(prefs?.whenSomethingNeedsYou),
    inFront: mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.isFocused(),
  });
  if (told === 'nothing') return;
  const sound = makesASound(told, prefs?.notifySound === true);
  if (told === 'bounce') {
    bounceTheDock();
    if (sound) makeANoise();
    return;
  }
  tellThem(title, body, path, sound);
}

/**
 * How many pieces are waiting to be looked at, on the app's icon.
 *
 * Every open project's queue counted together, because the icon is one icon.
 * Cleared at zero: a badge saying 0 is a badge saying there is something.
 */
export function showWhatIsWaiting(): void {
  try {
    const on = preferencesNow?.all().badgeDock !== false;
    let count = 0;
    for (const one of workspaces.open) count += waitingToBeSeen(one.held.review);
    const badge = badgeFor(count, on);
    if (app.dock !== undefined) app.dock.setBadge(badge);
    else if (process.platform === 'win32') {
      mainWindow?.setOverlayIcon(badge === '' ? null : waitingDot(), badge === '' ? '' : `${badge} waiting`);
    } else app.setBadgeCount(badge === '' ? 0 : count);
  } catch {
    // Nothing about a badge is worth failing anything else over.
  }
}

/** One sentence on somebody's screen. Pressing it brings them back to the thing
 *  it is about. Silent where the system has no way to show one. */
export function tellThem(title: string, body: string, path: string, sound = false): void {
  if (!Notification.isSupported()) {
    sayNotificationsAreOff(title, body);
    return;
  }
  try {
    const notice = new Notification({ title, body, silent: !sound });
    notice.on('click', () => {
      showTheWindow();
      pushAway(path);
    });
    notice.show();
  } catch {
    // A machine that will not show one is not a reason to stop the work — but
    // somebody who walked away expecting to be told deserves to know they were
    // not going to be.
    sayNotificationsAreOff(title, body);
  }
}

/** Once a sitting. macOS may refuse to deliver a notification from a bundle it
 *  has not been told to trust, and silence reads as nothing having happened. */
let saidNotificationsAreOff = false;

function sayNotificationsAreOff(title: string, body: string): void {
  if (saidNotificationsAreOff) return;
  saidNotificationsAreOff = true;
  send(null, {
    type: 'notice',
    what: `${title} ${body}`,
    because:
      process.platform === 'darwin'
        ? 'This Mac is not letting me send notifications, so I said it here instead. System Settings → Notifications turns them on.'
        : 'This computer is not letting me send notifications, so I said it here instead. Its notification settings turn them on.',
  });
}
