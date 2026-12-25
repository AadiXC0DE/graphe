/** The one window: the reference to it, what is sent into it, and what its page
 *  may do.
 *
 * Everything about it is a security choice rather than a preference: context
 * isolation on, Node off, sandbox on, navigation nailed to our own origin. It
 * shows somebody else's HTML, and a renderer with Node in it is one `require`
 * away from the user's home directory. */

import {
  app,
  BrowserWindow,
  type IpcMainInvokeEvent,
  nativeImage,
  nativeTheme,
  screen,
  session,
  shell,
} from 'electron';
import { readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentEvent } from '../../src/agent/types';
import { readAppearance, type Appearance } from '../../src/design/appearance';
import { surfacesFrom } from '../../src/design/palette-oklch';
import { writeAtomicallySync } from '../../src/lib/atomic';
import { batcher } from '../../src/lib/batching';
import { CHANNEL, type ShowProgress } from '../../src/lib/ipc';
import { DEV_SERVER, here, isDev } from './launch';

export let mainWindow: BrowserWindow | null = null;

export function setMainWindow(next: BrowserWindow | null): void {
  mainWindow = next;
}

/** Every event carries the folder and the conversation it belongs to. A reply
 *  that was still arriving when somebody switched belongs where it started, and
 *  this is what lets the window put it there — see `AgentNotice`. */
/**
 * One trip across the wire per frame, rather than one per token.
 *
 * Sixty tokens a second was sixty `webContents.send` calls and sixty
 * synchronous handlers in the window. Runs of text are welded; anything that
 * gates the screen goes at once and takes everything queued before it, so the
 * order a conversation is read in never changes.
 */
export const wire = batcher((frames) => {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.events, frames);
});

export function send(project: string | null, event: AgentEvent, conversation?: string): void {
  // Watched before the window is consulted: a canvas block's turn has to be
  // counted whether or not there is a window to draw it in.
  if (conversation !== undefined) {
    for (const hear of streamWatchers) hear(conversation, event);
  }
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  wire.push({ project, conversation: conversation ?? null, event });
}

/** Everything reading the stream as it happens, for a reason of its own. Only
 *  the canvas, so far: its blocks are counted from the events of their own
 *  turn rather than from what the conversation ends up holding. */
export const streamWatchers = new Set<(conversation: string, event: AgentEvent) => void>();

export function tell(progress: ShowProgress): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.showProgress, progress);
}

/** Ours, or somebody else's? Everything not served by our own dev server or
 *  loaded off our own disk is somebody else's, including a link the agent wrote
 *  into a page. Those open in the user's real browser, where they belong. */
function isOurs(target: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (isDev && url.origin === new URL(DEV_SERVER).origin) return true;
  if (url.protocol !== 'file:') return false;
  return fileURLToPath(url).startsWith(resolve(here, '..', 'dist') + sep);
}

export function guardNavigation(contents: Electron.WebContents): void {
  contents.on('will-navigate', (event, target) => {
    if (!isOurs(target)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    // Never a second Electron window. A link is a link: hand it to the browser
    // the person already trusts, and only if it is the kind of link a browser
    // understands.
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}

/**
 * What the window is allowed to load, enforced by the browser engine rather than
 * by us remembering.
 *
 * Only in a shipped app. Vite's dev server needs inline scripts and eval for
 * hot reloading, and a policy loose enough for that is not a policy — better an
 * honest absence in development and a real one in the build people actually run.
 * `connect-src 'self'` is the load-bearing line: the agent's own network calls
 * happen in this process, over Node, and nothing the renderer displays has any
 * business reaching the internet.
 */
export function applyContentPolicy(): void {
  if (isDev) return;
  session.defaultSession.webRequest.onHeadersReceived((details, respond) => {
    respond({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          [
            "default-src 'self'",
            "script-src 'self'",
            // Vite inlines the stylesheet as a <style> tag in the built page.
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            "connect-src 'self'",
            "object-src 'none'",
            "frame-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join('; '),
        ],
      },
    });
  });
}

/**
 * What the window is allowed to ask this computer for.
 *
 * The microphone, because saying a change out loud is easier than writing one,
 * and putting something on the clipboard, because that is what Copy is.
 * Everything else — camera, location, reading the clipboard, notifications from
 * the page, anything added to the web platform after this was written — is
 * refused without being asked about, which is the reason the list in
 * electron-builder.yml was pinned in the first place: nothing acquires
 * something quietly by turning up as a dependency.
 */
export function applyPermissionPolicy(): void {
  // Writing to the clipboard is how every Copy button in the window works, and
  // refusing it made them all fail in silence — the button never said Copied and
  // the clipboard kept whatever was in it, which reads as copying the wrong
  // thing. Writing only, and sanitized: reading the clipboard is somebody's
  // passwords, and nothing here ever needs it. This is the window's own store —
  // a page being previewed has its own, and is granted none of it.
  // Reading the installed font families is how the font picker offers what is
  // actually on the machine instead of asking for a family name spelled exactly.
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'local-fonts']);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, decide) => {
    decide(allowed.has(permission));
  });
  // Asked for by anything that checks before requesting, and answered the same
  // way — two answers that disagree is how a control ends up dead on press.
  session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
    allowed.has(permission),
  );
}

/** The dev server may not be listening yet — `npm run app` starts Vite and
 *  Electron at the same time. Retrying quietly for a few seconds is nicer than
 *  either a race or a blank window. */
export async function load(win: BrowserWindow): Promise<void> {
  if (!isDev) {
    await win.loadFile(resolve(here, '..', 'dist', 'index.html'));
    return;
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      await win.loadURL(DEV_SERVER);
      return;
    } catch {
      await new Promise((wake) => setTimeout(wake, 250));
    }
  }
  await win.loadURL(DEV_SERVER);
}

/** Where the window was last, and how big. Always the same 1100×780 before
 *  this, so somebody who sized it once sized it every launch. */
function windowBoundsFile(): string {
  return join(app.getPath('userData'), 'window.json');
}

type Bounds = { x?: number; y?: number; width: number; height: number; fullScreen?: boolean };

export function readWindowBounds(): Bounds | null {
  try {
    const raw = JSON.parse(readFileSync(windowBoundsFile(), 'utf8')) as Record<string, unknown>;
    const width = typeof raw['width'] === 'number' ? raw['width'] : 0;
    const height = typeof raw['height'] === 'number' ? raw['height'] : 0;
    if (width < 620 || height < 520) return null;
    /* Clamped to a display that is actually here. A window remembered on a
       second monitor that has been unplugged is a window off screen. */
    const on = screen.getDisplayMatching({
      x: typeof raw['x'] === 'number' ? raw['x'] : 0,
      y: typeof raw['y'] === 'number' ? raw['y'] : 0,
      width,
      height,
    }).workArea;
    const x = typeof raw['x'] === 'number' ? Math.max(on.x, Math.min(raw['x'], on.x + on.width - 200)) : undefined;
    const y = typeof raw['y'] === 'number' ? Math.max(on.y, Math.min(raw['y'], on.y + on.height - 100)) : undefined;
    return {
      width: Math.min(width, on.width),
      height: Math.min(height, on.height),
      ...(x === undefined ? {} : { x }),
      ...(y === undefined ? {} : { y }),
      fullScreen: raw['fullScreen'] === true,
    };
  } catch {
    return null;
  }
}

export function rememberWindowBounds(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  try {
    const where = win.getNormalBounds();
    writeAtomicallySync(
      windowBoundsFile(),
      JSON.stringify({ ...where, fullScreen: win.isFullScreen() }),
    );
  } catch {
    // Where the window was is not worth failing a quit over.
  }
}

/** How tall the strip along the top is, which the window's buttons sit in. */
const STRIP = 38;

/** The page's own colours, read off the file: the window is painted before
 *  anything that holds the preferences open is awake. */
function savedColours(): { ground: string; ink: string } {
  let held: Record<string, unknown> = {};
  try {
    const raw: unknown = JSON.parse(readFileSync(join(app.getPath('userData'), 'preferences.json'), 'utf8'));
    held = (raw as { preferences?: Record<string, unknown> }).preferences ?? {};
  } catch {
    // Never saved, so the defaults are what the page wears.
  }
  return coloursOf(readAppearance(held['appearance'], held['theme']));
}

function coloursOf(one: Appearance): { ground: string; ink: string } {
  const base = one.base === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : one.base;
  const made = surfacesFrom(one.accent, one.tone, one.contrast, base, one.ground, one.ink);
  return { ground: made.bg, ink: made.textMuted };
}

/** The window's own frame. A Mac keeps its buttons on the left; Windows and
 *  Linux draw theirs over the page, in the page's colours. */
export function frameFor(system = process.platform): Electron.BrowserWindowConstructorOptions {
  const { ground, ink } = savedColours();
  if (system === 'darwin') {
    return { backgroundColor: ground, titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 20 } };
  }
  return {
    backgroundColor: ground,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: ground, symbolColor: ink, height: STRIP },
    ...(system === 'linux' ? { icon: join(app.isPackaged ? process.resourcesPath : join(here, '..', 'build'), 'icon.png') } : {}),
  };
}

/** Follow the page when its colours change. */
export function repaintFrame(appearance?: Appearance): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  const { ground, ink } = appearance === undefined ? savedColours() : coloursOf(appearance);
  mainWindow.setBackgroundColor(ground);
  if (process.platform !== 'darwin') {
    mainWindow.setTitleBarOverlay({ color: ground, symbolColor: ink, height: STRIP });
  }
}

/** The icon asking for a person: the Dock on macOS, the taskbar elsewhere. */
export function bounceTheDock(): void {
  try {
    if (app.dock !== undefined) app.dock.bounce('informational');
    else if (mainWindow !== null && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  } catch {
    // A dock that will not bounce is not worth a word to anybody.
  }
}

export function makeANoise(): void {
  try {
    shell.beep();
  } catch {
    // Same.
  }
}

/** The dot Windows draws over a taskbar icon. It takes a picture, not a number. */
let dot: Electron.NativeImage | null = null;

export function waitingDot(): Electron.NativeImage {
  if (dot !== null) return dot;
  const size = 32;
  const pixels = Buffer.alloc(size * size * 4);
  for (let at = 0; at < size * size; at += 1) {
    const x = (at % size) - size / 2 + 0.5;
    const y = Math.floor(at / size) - size / 2 + 0.5;
    const edge = Math.max(0, Math.min(1, size / 2 - 1 - Math.hypot(x, y)));
    // Premultiplied BGRA, which is the order a bitmap is read in here.
    pixels.set([0x2e, 0x5c, 0xe8, 0xff].map((one) => Math.round(one * edge)), at * 4);
  }
  dot = nativeImage.createFromBitmap(pixels, { width: size, height: size });
  return dot;
}

/** Only the window we made. A handler that answers anyone is a handler that
 *  answers an iframe. */
export function fromOurWindow(event: IpcMainInvokeEvent): boolean {
  return mainWindow !== null && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents;
}
