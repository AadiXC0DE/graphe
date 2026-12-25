/** The terminals in the panel. */

import { CHANNEL } from '../../src/lib/ipc';
import { Terminals } from '../services/terminal';
import { mainWindow } from './window';

/**
 * Every terminal this app has open.
 *
 * Output is forwarded to the window as it arrives, chunk by chunk: a terminal
 * is a stream, not a document, and buffering it until something asks would make
 * a build log arrive in one lump at the end.
 */
export const terminals = new Terminals(
  (chunk) => {
    const win = mainWindow;
    if (win === null || win.isDestroyed()) return;
    win.webContents.send(CHANNEL.terminalData, chunk);
  },
  (exit) => {
    const win = mainWindow;
    if (win === null || win.isDestroyed()) return;
    win.webContents.send(CHANNEL.terminalExit, exit);
  },
);
