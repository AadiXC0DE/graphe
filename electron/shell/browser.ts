/** The picture of the browser the agent drives, and what somebody pointed at. */

import { browserFrame, sessionFor } from '../../src/agent/pi/computer';
import { CHANNEL } from '../../src/lib/ipc';
import type { Pointed } from '../../src/preview/point';
import { mainWindow } from './window';

/** Who is watching which browser, so a second press or a closed project ends
 *  the right one. */
const watching = new Map<string, { stop: boolean }>();

/** The epoch each preview's pictures are in: one more each time the window asks
 *  to look again. A picture taken before a reload, or by a browser that has been
 *  started over, is in an earlier one, and the window drops it rather than
 *  drawing it as the picture now. */
const previewEpochs = new Map<string, number>();

/**
 * What the pictures of one project's browser are of.
 *
 * The preview's own name is the browsing session's, which is the same for as
 * long as this folder is the one being looked at, and a different folder is a
 * different preview. The epoch is one more than the last time the window looked.
 */
export function previewOf(project: string): { preview: string; epoch: number } {
  const preview = sessionFor(project);
  const epoch = (previewEpochs.get(preview) ?? 0) + 1;
  previewEpochs.set(preview, epoch);
  return { preview, epoch };
}

export function stopWatching(project: string): void {
  const going = watching.get(project);
  if (going !== undefined) going.stop = true;
  watching.delete(project);
}

/**
 * Take a picture of the browser every second or so and send it to the window.
 *
 * One at a time rather than on a timer: a picture that takes longer than the
 * gap would otherwise pile up behind itself until there is nothing left to
 * take a picture with. Every picture says which preview it is of.
 */
export function watchTheBrowser(
  project: string,
  folder: string,
  keeps: string | null,
  of: { preview: string; epoch: number },
): void {
  // Asking again replaces what was running: two loops would send pictures of
  // two different pages, with no way to tell which is which.
  stopWatching(project);
  const mine = { stop: false };
  watching.set(project, mine);
  void (async () => {
    while (!mine.stop) {
      // A window that has gone is one nothing can be drawn in, and a picture
      // nobody can be shown is a browser composited and encoded for nobody.
      // Ends here rather than at the next quit: a window closed mid-watch left
      // the loop running for the rest of the session.
      if (mainWindow === null || mainWindow.isDestroyed()) {
        if (watching.get(project) === mine) stopWatching(project);
        return;
      }
      /* Photographed in `folder` — the browser the conversation's own tools are
         driving — and sent under `project`, which is what the window subscribed
         with. The two are the same folder until a chat works in a copy. */
      const bytes = await browserFrame(folder, undefined, keeps).catch(() => null);
      if (mine.stop) return;
      if (bytes !== null && mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(CHANNEL.browserFrame, { ...of, project, bytes });
      }
      const bide = Promise.withResolvers<void>();
      setTimeout(bide.resolve, bytes === null ? 2000 : 700);
      await bide.promise;
    }
  })();
}

export function sayPointed(pointed: Pointed): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.pointed, pointed);
}
