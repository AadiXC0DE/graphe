/** The page and the browser beside the conversation. */

import { shell } from 'electron';
import { defaultAgentDir } from '../../src/agent/pi/adapter';
import { browserFolder } from '../../src/agent/pi/computer';
import { CHANNEL, whereIn } from '../../src/lib/ipc';
import { asAddress, type Said, saidFrom } from '../../src/preview/tabs';
import { keepsLogins } from '../../src/projects/logins';
import { previewOf, stopWatching, watchTheBrowser } from '../shell/browser';
import { folderFor } from '../shell/checkouts';
import {
  dropPageView,
  makePageView,
  pageNamed,
  pageSaid,
  pageView,
  setPageProject,
} from '../shell/page';
import { preferencesNow } from '../shell/preferences';
import { projectAt } from '../shell/projects';
import { done, fail, NOT_THIS_PAGE } from '../shell/words';
import type { Handle } from './handle';

export function registerPage(handle: Handle): void {
  /* The shell keeps one flat line per message; `saidFrom` reads them back into
     the console model, so repeats collapse and the ceiling is the model's. */
  handle<readonly Said[]>(CHANNEL.pageSaid, () => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return Promise.resolve(done([]));
    return Promise.resolve(done(saidFrom(pageSaid)));
  });

  handle<boolean>(CHANNEL.watchBrowser, async (_event, args) => {
    const [on] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof on !== 'boolean') return done(false);
    /* The folder the conversation works in: a chat in a copy drives that copy's
       browser, and the pictures are of the browser it drives. They are sent to
       the window under the project it asked about, which is what it subscribed
       with — the two are the same folder until a chat works in a copy. */
    const folder = folderFor(open, where);
    stopWatching(folder);
    if (!on) return done(false);
    const keeps = keepsLogins(preferencesNow?.all().keptLogins ?? {}, open.path)
      ? browserFolder(await defaultAgentDir(), folder)
      : null;
    watchTheBrowser(open.path, folder, keeps, previewOf(folder));
    return done(true);
  });

  /* Where the window has drawn its placeholder, in window coordinates. The
     native view is glued to it: nothing here guesses the rectangle, because a
     view that drifts from the space kept for it is worse than none. */
  handle<null>(CHANNEL.pageAt, async (_event, args) => {
    const [address, bounds] = args;
    const again = args[2] === true;
    const box = bounds as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
    /* One view for the whole window, so the call says which project's page this
       is. A call that names another one, or none, is about a page that is not
       this one — refused rather than pointed at whichever page happens to be
       up. */
    const named = pageNamed(whereIn(args));
    if (named === null) return fail(NOT_THIS_PAGE);
    // No box and no press means there is nowhere to draw it, which is how the
    // pane says it has closed. No box *with* a press means "the same place,
    // again" — the one thing the reload button asks for.
    if (typeof address !== 'string' || address.trim() === '' || (box === null && !again)) {
      dropPageView();
      return done(null);
    }
    if (
      box !== null &&
      (typeof box.x !== 'number' ||
        typeof box.y !== 'number' ||
        typeof box.width !== 'number' ||
        typeof box.height !== 'number')
    ) {
      return done(null);
    }
    /* The address rule, at the one place that would load it. The window's address
       bar hands over what somebody typed, and this view is not a way to read
       this machine's own files: anything the rule turns down leaves the pane
       empty rather than loading. */
    if (asAddress(address) === null) {
      dropPageView();
      return done(null);
    }
    const view = makePageView();
    if (view === null) return done(null);
    setPageProject(named);
    if (box !== null) {
      view.setBounds({
        x: Math.round(box.x as number),
        y: Math.round(box.y as number),
        width: Math.max(0, Math.round(box.width as number)),
        height: Math.max(0, Math.round(box.height as number)),
      });
    }
    // Moving the page is not reloading it. The box is reported every time the
    // window changes shape — which a turn full of tool calls does over and over
    // — and reloading on each of those threw the page away while somebody was
    // reading it. Only a press asks for it again.
    if (view.webContents.getURL() !== address) {
      await view.webContents.loadURL(address).catch(() => undefined);
    } else if (again) {
      view.webContents.reload();
    }
    return done(null);
  });

  /* A sheet, a menu or a modal would be painted under a native view, so the
     window says when one is open and the page steps out of the way. The call
     names the project whose page it is: a call about another project's page is
     refused rather than hiding the one on screen. */
  handle<null>(CHANNEL.pageHidden, (_event, args) => {
    const [hidden] = args;
    if (pageNamed(whereIn(args)) === null) return Promise.resolve(fail(NOT_THIS_PAGE));
    pageView?.setVisible(hidden !== true);
    return Promise.resolve(done(null));
  });

  handle<null>(CHANNEL.openLink, async (_event, args) => {
    const [url] = args;
    // Locked addresses, and this machine. This window must never become
    // somebody's browser: the only two things it may open are a link a person
    // asked for, and something they are running here — which is plain http and
    // would otherwise be dropped without a word.
    const allowed =
      typeof url === 'string' &&
      (/^https:\/\//.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?(\/|$)/.test(url));
    if (!allowed) return done(null);
    await shell.openExternal(url);
    return done(null);
  });
}
