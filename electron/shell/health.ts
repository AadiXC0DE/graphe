/** When something goes wrong on our side: the card, the diagnostics, and the menu. */

import { app, clipboard, shell } from 'electron';
import { basename } from 'node:path';
import { CHANNEL } from '../../src/lib/ipc';
import { report, saysMarks } from '../../src/lib/marks';
import { saysWhyStopped } from '../../src/lib/showme';
import { keyOf } from '../../src/work/owner';
import { gather, saysDiagnostics } from '../diagnostics';
import { MENU_IDS, type MenuItem } from '../menu';
import { plainMessage } from '../plainly';
import { continuations } from './continuations';
import { promptSizes } from './forwarding';
import { log } from './log';
import { workspaces } from './projects';
import { mainWindow, send } from './window';

/** One calm card, and something to send. Said as a notice rather than an error
 *  on a conversation: nothing the person asked for went wrong. */
export function sayWentWrong(message: string): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  send(null, {
    type: 'notice',
    what: WENT_WRONG,
    because: plainMessage(message),
    actions: [{ id: 'copy-diagnostics', label: 'Copy diagnostics' }],
  });
}

const WENT_WRONG = 'Something went wrong on my side. Nothing you asked for was lost.';

/** Everything the diagnostics bundle needs from this process. */
export async function diagnosticsNow(): Promise<string> {
  return saysDiagnostics(
    await gather({
      version: app.getVersion(),
      userData: app.getPath('userData'),
      versions: {
        electron: process.versions.electron,
        node: process.versions.node,
        chromium: process.versions.chrome,
      },
      extensions: [],
      whyStopped: whyStopped(),
      recent: log.recent,
    }),
  );
}

/**
 * Why the last job stopped, on one screen.
 *
 * The last continuation decision, how the run ended, what the add-ons are, and
 * anything that ran past its hook budget. When a friend says "it stopped", this
 * is the thing worth sending.
 */
function whyStopped(): string {
  const screens: string[] = [saysMarks(report())];
  for (const one of workspaces.open) {
    for (const conversation of one.held.sessions.open) {
      const address = conversation.path;
      const last = continuations.lastMove(one.path, address);
      if (last === null) continue;
      screens.push(
        `${basename(one.path)} · ${address}`,
        saysWhyStopped({
          decided: {
            kind: last.move.kind,
            why: last.move.kind === 'send' ? last.move.why : null,
            said: last.move.kind === 'rest' ? (last.move.said ?? '') : last.move.said,
          },
          endedHow: null,
          list: null,
          rounds: { sent: last.move.state.rounds, stuck: last.move.state.stuckRounds },
          blockedStreak: null,
          promptCharacters: promptSizes.get(keyOf(one.path, address)) ?? null,
          addons: conversation.held.addons.map((addon) => ({
            name: addon.name,
            says: addon.says,
            policy: addon.policy,
          })),
          overruns: conversation.held.hookOverruns,
        }),
      );
    }
  }
  return screens.length <= 1
    ? `${screens[0] ?? ''}\n\nNothing has stopped yet this sitting.`.trim()
    : screens.join('\n\n');
}

/** The menu is data; the presses are here. Attached by id so the template stays
 *  something a test can read without Electron. */
export function withMenuClicks(template: readonly MenuItem[]): readonly MenuItem[] {
  const press = (id: string): (() => void) | undefined => {
    if (id === MENU_IDS.openFolder) {
      return () => {
        if (mainWindow !== null && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(CHANNEL.fromMenu, { id });
        }
      };
    }
    if (id === MENU_IDS.newConversation) {
      return () => {
        if (mainWindow !== null && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(CHANNEL.fromMenu, { id });
        }
      };
    }
    if (id === MENU_IDS.diagnostics) {
      return () => {
        void diagnosticsNow().then((text) => clipboard.writeText(text));
      };
    }
    if (id === MENU_IDS.releaseNotes) {
      return () => {
        void shell.openExternal(RELEASE_NOTES);
      };
    }
    return undefined;
  };
  const walk = (items: readonly MenuItem[]): MenuItem[] =>
    items.map((one) => {
      const click = one.id === undefined ? undefined : press(one.id);
      return {
        ...one,
        ...(click === undefined ? {} : { click }),
        ...(one.submenu === undefined ? {} : { submenu: walk(one.submenu) }),
      } as MenuItem;
    });
  return walk(template);
}

const RELEASE_NOTES = 'https://github.com/AadiXC0DE/graphe/releases';
