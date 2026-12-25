/** The project's own page, held in a view beside the conversation. */

import { ipcMain, session, WebContentsView } from 'electron';
import { resolve } from 'node:path';
import { holdPage } from '../../src/agent/pi/tools';
import type { ImageCard, LivePage, PageAct, PageDone, PageReading } from '../../src/agent/types';
import { CHANNEL, type Where } from '../../src/lib/ipc';
import { type Pointed, POINTER_SCRIPT } from '../../src/preview/point';
import { sayPointed } from './browser';
import { here } from './launch';
import { PAGE_SCRIPT, PAGE_WORLD } from './page-script';
import { projectAt, workspaces } from './projects';
import { mainWindow } from './window';

/**
 * The page beside the conversation.
 *
 * A native view rather than a `<webview>`: that tag is off in this app on
 * purpose and stays off. It paints *above* the window's own contents, so
 * anything that would sit over it — a sheet, a menu, a modal — has to hide it
 * first, and the window says when.
 *
 * Its own store, so a site the person visits here can never see, set or reuse
 * anything belonging to the app itself.
 */
export let pageView: WebContentsView | null = null;

/** Which project the page belongs to, so a click in it is read against the
 *  right folder. */
export let pageProject: string | null = null;

export function setPageProject(next: string | null): void {
  pageProject = next;
}

function pageStore(): Electron.Session {
  return session.fromPartition('persist:graphe-page');
}

/** Run once per document, however the page got here. A page we served already
 *  carries the script, and a second copy would put a second button on it. */
const POINTER_ONCE = `if (!window.__graphePointer) { ${POINTER_SCRIPT} }`;

/** Notes are questions about work that has not happened yet, so they come off
 *  the page when it has. Guarded: the page may have navigated since. */
const POINTER_CLEAR = 'try { window.__graphePointer && window.__graphePointer.clear(); } catch (e) {}';

export function clearNotesOnPage(): void {
  const view = pageView;
  if (view === null) return;
  void view.webContents.executeJavaScript(POINTER_CLEAR, true).catch(() => undefined);
}

/**
 * Show the work, once it is work and not a step on the way to it.
 *
 * A turn is many tool calls and the page is worth seeing after all of them, not
 * between each one: reloading mid-run throws away the scroll position and the
 * state somebody was looking at, over and over, to show them a page that is
 * half-changed. A project with its own dev server reloads itself and this
 * changes nothing for it; one being served as files does not, and this is the
 * only moment it should.
 */
export function showTheWorkOnPage(): void {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) return;
  if (view.webContents.getURL() === '') return;
  view.webContents.reload();
}

export function makePageView(): WebContentsView | null {
  if (mainWindow === null || mainWindow.isDestroyed()) return null;
  if (pageView !== null) return pageView;
  const view = new WebContentsView({
    webPreferences: {
      session: pageStore(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      // Carries a click back out. It exposes nothing: the page can say what was
      // clicked and cannot ask for anything.
      preload: resolve(here, 'pagepreload.cjs'),
    },
  });
  // Nothing the page does opens a second window, and nothing it links to takes
  // the app somewhere. It is somebody's own site, not a browser.
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  /* The pane has a keyboard of its own and swallows what lands in it, so Escape
     pressed while it holds focus never reached the window — and a menu that
     will not close traps the hand. Escape belongs to the window around it. */
  view.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    event.preventDefault();
    if (mainWindow !== null && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(CHANNEL.paneKey, { key: 'Escape' });
    }
  });
  // Every document, because the page is somebody's own site and they navigate
  // around it. Inert until the button it puts on the page is pressed.
  view.webContents.on('dom-ready', () => {
    void view.webContents.executeJavaScript(POINTER_ONCE, true).catch(() => undefined);
  });
  // What the page complains about, kept as it happens: by the time anybody
  // thinks to ask, the message has already been printed and gone.
  view.webContents.on('console-message', (_event, level, message, line, source) => {
    const where = source === '' ? '' : ` (${source}${line > 0 ? `:${String(line)}` : ''})`;
    pageSaid = noteTrouble(pageSaid, `${LEVELS[level] ?? 'a note'}: ${message}${where}`);
  });
  // A new page starts with nothing against it. Only the main frame counts —
  // an advert in a frame changing has nothing to do with the work.
  view.webContents.on('did-navigate', () => {
    forgetTrouble();
  });
  watchPageRequests(pageStore());
  mainWindow.contentView.addChildView(view);
  pageView = view;
  return view;
}

export function dropPageView(): void {
  const view = pageView;
  pageView = null;
  pageProject = null;
  if (view === null) return;
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    mainWindow.contentView.removeChildView(view);
  }
  view.webContents.close();
}

/**
 * The project a page command names, or null when the call is about a page this
 * shell is not the one for.
 *
 * One view and one watcher are shared by the whole window, so a call that names
 * a project other than the one the page belongs to — or names nothing at all —
 * is a call about a page that is not this one: pointing, hiding or recording it
 * would reach somebody else's page. Naming a project while no page is up is
 * what starts one, and answers with that project's own path.
 */
export function pageNamed(where: Where): string | null {
  if (where.project === undefined) return null;
  const open = projectAt(where);
  if (open === null) return null;
  if (pageProject !== null && pageProject !== open.path) {
    /* The project the page belongs to may have been closed while its page was
       up. A view nobody owns any more must not hold the page hostage: it goes,
       and this call is then about a page that is not up yet. Nothing else would
       ever drop it — the one call that could is the one being refused. */
    if (!workspaces.open.some((one) => one.path === pageProject)) dropPageView();
    else return null;
  }
  return open.path;
}

/** Kept per page, thrown away when it goes somewhere else. Capped because a
 *  page in a loop prints thousands, and the last few are the ones worth
 *  reading. */
const MOST_TROUBLE = 60;

const LEVELS = ['a note', 'a note', 'a warning', 'a problem'];

export let pageSaid: string[] = [];

let pageUnanswered: string[] = [];

/** The store is per partition and outlives any one view, so its listeners are
 *  hung once rather than on every open. */
let watchingRequests = false;

function noteTrouble(kept: string[], line: string): string[] {
  kept.push(line);
  return kept.length > MOST_TROUBLE ? kept.slice(kept.length - MOST_TROUBLE) : kept;
}

function forgetTrouble(): void {
  pageSaid = [];
  pageUnanswered = [];
}

function watchPageRequests(store: Electron.Session): void {
  if (watchingRequests) return;
  watchingRequests = true;
  store.webRequest.onCompleted((details) => {
    if (details.statusCode < 400) return;
    pageUnanswered = noteTrouble(
      pageUnanswered,
      `${String(details.statusCode)} · ${details.method} ${details.url}`,
    );
  });
  store.webRequest.onErrorOccurred((details) => {
    pageUnanswered = noteTrouble(pageUnanswered, `${details.method} ${details.url} · ${details.error}`);
  });
}

/** Everything that happens in the page happens in our own world there. A page
 *  that has gone, or one that refuses the script, answers null rather than
 *  throwing: the tools turn that into a sentence. */
async function inPage<T>(expression: string): Promise<T | null> {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) return null;
  try {
    const answer: unknown = await view.webContents.executeJavaScriptInIsolatedWorld(PAGE_WORLD, [
      { code: `${PAGE_SCRIPT}\nwindow.__graphePage.${expression}` },
    ]);
    return answer as T;
  } catch {
    return null;
  }
}

/** An argument on its way into the page. JSON is already valid there, apart
 *  from the two separators JSON allows raw inside a string and JavaScript does
 *  not. */
function asArgument(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

async function readPage(): Promise<PageReading | null> {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) return null;
  const address = view.webContents.getURL();
  if (address === '' || address === 'about:blank') return null;
  const outline = await inPage<string>('read()');
  if (outline === null) return null;
  return { address, title: view.webContents.getTitle(), outline };
}

/** A press is worth nothing until the page has answered it. Long enough for
 *  the ordinary case, and a hard ceiling so a page that never settles cannot
 *  hold a turn open. */
const PAGE_SETTLES_MS = 350;

const PAGE_WAITS_MS = 8_000;

async function pageSettles(view: WebContentsView): Promise<void> {
  await new Promise((wake) => setTimeout(wake, PAGE_SETTLES_MS));
  if (view.webContents.isDestroyed() || !view.webContents.isLoading()) return;
  await new Promise<void>((wake) => {
    const done = (): void => {
      clearTimeout(timer);
      view.webContents.removeListener('did-stop-loading', done);
      wake();
    };
    const timer = setTimeout(done, PAGE_WAITS_MS);
    view.webContents.on('did-stop-loading', done);
  });
}

async function actOnPage(what: PageAct): Promise<PageDone> {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) {
    return { ok: false, because: 'The page beside the conversation has closed, so nothing was done to it.' };
  }
  const done = await inPage<{ ok: boolean; did?: string; because?: string }>(
    `act(${asArgument(what)})`,
  );
  if (done === null) {
    return { ok: false, because: 'The page did not answer, so nothing was done to it. It may still be loading.' };
  }
  if (!done.ok) return { ok: false, because: done.because ?? 'The page would not do that, and did not say why.' };
  await pageSettles(view);
  const now = await readPage();
  if (now === null) {
    return { ok: false, because: `${done.did ?? 'Done.'} The page then went blank, so there is nothing on it to read.` };
  }
  return { ok: true, did: done.did ?? 'Done.', now };
}

/**
 * The page beside the conversation, handed to the agent's tools.
 *
 * Registered once, at start, and it looks the view up every time rather than
 * holding one: the pane opens and closes with a press, and a held view would be
 * a stale answer the moment somebody closed it. Five answers, all plain data —
 * the tools never get the view, so nothing the model says reaches past here.
 */
holdPage({
  open: () => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return null;
    return { project: pageProject, address: view.webContents.getURL() };
  },
  read: () => readPage(),
  act: (what) => actOnPage(what),
  trouble: () => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return Promise.resolve(null);
    return Promise.resolve({ said: [...pageSaid], unanswered: [...pageUnanswered] });
  },
  picture: async (): Promise<ImageCard | null> => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return null;
    if (view.webContents.getURL() === '') return null;
    const shot = await view.webContents.capturePage().catch(() => null);
    if (shot === null || shot.isEmpty()) return null;
    // A pane picture is read once and then paid for in every later turn that
    // carries it, so it goes back at a size worth reading and no more.
    const sized = shot.getSize().width > 1000 ? shot.resize({ width: 1000 }) : shot;
    return { mimeType: 'image/jpeg', bytes: sized.toJPEG(80).toString('base64') };
  },
} satisfies LivePage);

/** A click in the page beside the conversation. It arrives from the page's own
 *  world, so it is only listened to while that view is the one that sent it. */
ipcMain.on(CHANNEL.pagePointed, (event, pointed: Pointed) => {
  if (pageView === null || event.sender !== pageView.webContents) return;
  if (pageProject === null) return;
  sayPointed(pointed);
});
