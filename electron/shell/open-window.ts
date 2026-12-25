/** Making the window, and bringing it back. */

import { app, BrowserWindow } from 'electron';
import { resolve } from 'node:path';
import { CHANNEL } from '../../src/lib/ipc';
import { stillGoing } from './away-desk';
import { here } from './launch';
import { closeSession } from './projects';
import {
  guardNavigation,
  load,
  mainWindow,
  readWindowBounds,
  rememberWindowBounds,
  savedFinish,
  setMainWindow,
} from './window';

export function createWindow(): void {
  const was = readWindowBounds();
  const glass = savedFinish() === 'glass';
  const win = new BrowserWindow({
    width: was?.width ?? 1100,
    height: was?.height ?? 780,
    ...(was?.x === undefined ? {} : { x: was.x }),
    ...(was?.y === undefined ? {} : { y: was.y }),
    minWidth: 620,
    minHeight: 520,
    // The window is painted before React is, and a white flash on a dark desktop
    // is the first impression. Matches --bg in src/styles/tokens.css.
    backgroundColor: glass ? '#00000000' : '#131312',
    ...(glass ? { vibrancy: 'under-window' as const, visualEffectState: 'active' as const } : {}),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 18, y: 20 } : undefined,
    show: false,
    webPreferences: {
      preload: resolve(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });

  setMainWindow(win);
  guardNavigation(win.webContents);
  win.once('ready-to-show', () => win.show());

  // In full screen macOS takes the traffic lights away, so the room reserved
  // for them is room wasted. The window says which it is and the stylesheet
  // does the rest.
  const sayHowItSits = (): void => {
    if (win.isDestroyed()) return;
    win.webContents.send(CHANNEL.windowState, { fullScreen: win.isFullScreen() });
  };
  win.on('enter-full-screen', sayHowItSits);
  win.on('leave-full-screen', sayHowItSits);
  if (was?.fullScreen === true) win.setFullScreen(true);
  // Written down as it moves rather than only on quit, so a crash does not cost
  // somebody the window they arranged.
  win.on('resize', () => rememberWindowBounds(win));
  win.on('move', () => rememberWindowBounds(win));
  win.webContents.on('did-finish-load', sayHowItSits);
  win.on('closed', () => {
    if (mainWindow === win) setMainWindow(null);
    // Only when there is nothing left going. A run holding a copy of somebody's
    // project open must not lose its session because a window was shut.
    if (!stillGoing()) closeSession();
  });

  void load(win);
}

/** Bring the window back, making one if it has been closed. Somebody already
 *  looking at it is left alone — taking focus from a person mid-sentence is not
 *  bringing them to anything. */
export function showTheWindow(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  createWindow();
}

/** There is a window to be answered in. Made only when there is not. */
export function makeSureThereIsAWindow(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) return;
  createWindow();
}

/** Called when a piece of work finishes. With no window and nothing left to do,
 *  the app lets itself go rather than sitting there invisibly. */
export function quitIfNothingIsLeft(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) return;
  if (stillGoing()) return;
  closeSession();
  if (process.platform !== 'darwin') app.quit();
}
