/** The desktop shell: when the app starts, what it wires together, how it ends.
 *
 * `shell/` holds what the app knows, each file owning its own state. `ipc/`
 * holds what the window may ask for, and every answer there is a `Result`:
 * an exception crossing IPC arrives as "Error invoking remote method", which is
 * not a sentence to show anyone.
 *
 * The agent session lives on this side because Pi is Node-only and the renderer
 * is not allowed to know Pi exists.
 */

// First, because it patches the runtime and widens PATH as it loads.
import { pathIsWide } from './shell/launch';

import { app, BrowserWindow, Menu } from 'electron';
import { join } from 'node:path';
import { warmUp } from '../src/agent/pi/adapter';
import { skillsShippedWith } from '../src/agent/pi/skills';
import { sweep, whatToSweep } from '../src/work/storage';
import { endStrays } from '../src/work/strays';
import { registerAccounts } from './ipc/accounts';
import { registerAddons } from './ipc/addons';
import { registerAway } from './ipc/away';
import { registerConversations } from './ipc/conversations';
import { registerFlows } from './ipc/flows';
import { registerGitHub } from './ipc/github';
import { handle } from './ipc/handle';
import { registerHistory } from './ipc/history';
import { registerModels } from './ipc/models';
import { registerPage } from './ipc/page';
import { registerPlans } from './ipc/plans';
import { registerProjects } from './ipc/projects';
import { registerReview } from './ipc/review';
import { registerSettings } from './ipc/settings';
import { registerTerminals } from './ipc/terminals';
import { registerTurns } from './ipc/turns';
import { registerUpkeep } from './ipc/upkeep';
import { registerWorktrees } from './ipc/worktrees';
import { menuTemplate } from './menu';
import { openTheSignIns } from './shell/accounts';
import { pickUpWhereWeLeftOff } from './shell/away';
import { stillGoing, stopEverythingAway, writeDownWhatWasGoing } from './shell/away-desk';
import { watchTheCeiling } from './shell/ceiling';
import { sweepStrayCheckouts, whatIsLyingAround } from './shell/copies';
import { sayWentWrong, withMenuClicks } from './shell/health';
import { log, spawned } from './shell/log';
import {
  npmInReach,
  runtimeVersion,
  sayAppWide,
  sayIfTheRuntimeIsNotThePinnedOne,
  watchForANewerOne,
  whatIsMissing,
} from './shell/machine';
import { migrateWorkspacesOnce } from './shell/migration';
import { createWindow } from './shell/open-window';
import { closeSession, readWhatWasRunning, workspaces } from './shell/projects';
import { readToldAboutReview } from './shell/review';
import { endStrayServers } from './shell/servers';
import { sweepScratch } from './shell/standing';
import { terminals } from './shell/terminals';
import {
  applyContentPolicy,
  applyPermissionPolicy,
  guardNavigation,
  mainWindow,
  wire,
} from './shell/window';

/** The window is reloaded once after it stops, never in a loop. */
let reloadedAlready = false;

function register(): void {
  registerProjects(handle);
  registerHistory(handle);
  registerGitHub(handle);
  registerSettings(handle);
  registerModels(handle);
  registerAccounts(handle);
  registerConversations(handle);
  registerTurns(handle);
  registerPlans(handle);
  registerAway(handle);
  registerTerminals(handle);
  registerWorktrees(handle);
  registerReview(handle);
  registerAddons(handle);
  registerPage(handle);
  registerFlows(handle);
  registerUpkeep(handle);
}

/* -------------------------------------------------------------------------- */
/* Start                                                                       */
/* -------------------------------------------------------------------------- */

// One copy of the app, so two windows cannot hold sessions on the same folder.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  // Belt and braces: the rules in guardNavigation are applied to every web
  // contents that ever exists, not only the one we remembered to wire up.
  app.on('web-contents-created', (_event, contents) => guardNavigation(contents));

  /**
   * Something went wrong on our side.
   *
   * There were no handlers at all before this, and thirty-four fire-and-forget
   * promises in this file, so a rejection in any of them was an unhandled
   * rejection and a crash nobody could report. Nothing here quits: the window
   * stays, the log gets a line, and the person gets one calm card with
   * something they can send.
   */
  process.on('uncaughtException', (cause: unknown) => {
    const said = cause instanceof Error ? cause.message : String(cause);
    log.line('error', 'uncaught', { because: said });
    sayWentWrong(said);
  });
  process.on('unhandledRejection', (cause: unknown) => {
    const said = cause instanceof Error ? cause.message : String(cause);
    log.line('error', 'unhandled rejection', { because: said });
    sayWentWrong(said);
  });
  app.on('render-process-gone', (_event, _contents, details) => {
    log.line('error', 'the window stopped', { reason: details.reason });
    // Once. A window that reloads itself in a loop is worse than one that is
    // gone, because it never settles long enough to be read.
    if (reloadedAlready) return;
    reloadedAlready = true;
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.reload();
  });
  app.on('child-process-gone', (_event, details) => {
    log.line('warn', 'a child process stopped', { kind: details.type, reason: details.reason });
  });

  void app.whenReady().then(async () => {
    log.line('info', 'started', {
      version: app.getVersion(),
      electron: process.versions.electron,
      node: process.versions.node,
      runtime: await runtimeVersion(),
    });
    await sayIfTheRuntimeIsNotThePinnedOne();
    /* Graphe's own menu. Electron's default ships View → Reload, and ⌘R
       reloads the window mid-run: the run carries on in this process and the
       window comes back showing steps that will never close. */
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        withMenuClicks(
          menuTemplate({
            appName: app.getName(),
            version: app.getVersion(),
            debug: process.env['GRAPHE_DEBUG'] === '1',
            onMac: process.platform === 'darwin',
          }),
        ) as Electron.MenuItemConstructorOptions[],
      ),
    );
    // The skills the app brought with it. A checkout has them beside the source;
    // a packaged app has them beside the licences.
    // Signing in to a tool that lives on somebody else's computer. The keychain
    // and the browser both belong here, so this is where they are handed over —
    // see src/agent/pi/mcpauth.ts for what is done with them.
    await openTheSignIns();
    skillsShippedWith(
      app.isPackaged ? join(process.resourcesPath, 'skills') : join(app.getAppPath(), 'skills'),
    );
    applyContentPolicy();
    applyPermissionPolicy();
    watchTheCeiling();
    // Before the window can open anything: what the last launch was in the
    // middle of. Nothing it finds is started again.
    readWhatWasRunning();
    register();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
    // Before anything of ours starts: helpers left running by a copy of the app
    // that went away. Nothing above them to report to, nothing to stop them, and
    // they spend until they are done.
    await endStrays().catch(() => 0);
    // And the shells this app started: they are the person's, but they are
    // children of this process, and leaving them orphaned is not tidying up.
    terminals.closeAll();
    // And servers. A helper is known by its filename; a server is whatever
    // somebody asked for, so it is known only because we wrote it down.
    await endStrayServers().catch(() => 0);
    // Where every conversation's files are, written down from the copies this
    // app already kept. Runs once, on the profile that predates the registry.
    await migrateWorkspacesOnce().catch((cause: unknown) => {
      log.line('warn', 'workspace migration did not finish', { cause: String(cause) });
    });
    // And the copies of the project those conversations were working in.
    await sweepStrayCheckouts().catch(() => 0);
    /* And everything else this app leaves behind. Only the safe categories,
       only past their keep-days, and never a copy still holding work. */
    void whatIsLyingAround()
      .then((all) => sweep(whatToSweep(all, Date.now()).sweep))
      .then((gone) => {
        if (gone.removed > 0) log.line('info', 'swept', gone);
      })
      .catch(() => undefined);
    // Add-ons install through Pi's package manager, which shells out to npm.
    // Saying so on the page beats failing on the press.
    void npmInReach().then((here) => {
      log.line('info', 'npm', { here });
    });
    // Work that was going when this last closed, back on its board. It starts
    // programs by name like anything else, so it waits for the shell first.
    await pathIsWide();
    await pickUpWhereWeLeftOff().catch(() => undefined);
    /* The agent runtime is 810ms of import, and it used to be paid by whoever
       opened the first project — so the slowest thing the app does was the
       first thing anybody asked of it. The window is up by now and nothing is
       being asked of the machine. */
    setImmediate(() => warmUp());
    /* A fresh Mac has no git, and finding that out inside "open folder" reads
       as the app failing rather than as one thing missing. Said app-wide rather
       than into a conversation: on that machine there is no conversation yet,
       and the window is the one that draws the sentence. */
    for (const one of await whatIsMissing()) sayAppWide(one);
    readToldAboutReview();
    void sweepScratch();
    watchForANewerOne();
  });

  /**
   * The last window has gone.
   *
   * Work that was asked to carry on carries on: closing the window is not the
   * same as changing your mind, and stopping a run half-way would leave a copy
   * of somebody's project behind with nothing to show for it. When it lands they
   * are told, and pressing that brings the window back.
   *
   * Nothing here is ever an app you cannot end. Quitting is never prevented,
   * anywhere; and off macOS, where a windowless app is not a thing people
   * expect, the moment the work is done the app lets itself go.
   */
  app.on('window-all-closed', () => {
    if (stillGoing()) return;
    closeSession();
    if (process.platform !== 'darwin') app.quit();
  });

  // Quitting is allowed at any moment, and this is what it costs: anything
  // still waiting on an answer is turned down, which changes nothing, because a
  // question is always asked before the thing it is about happens.
  app.on('before-quit', () => {
    writeDownWhatWasGoing();
    stopEverythingAway();
    closeSession();
    // Last, and not politely: whatever is still serving has to be gone before
    // this process is, or it outlives the app that started it with nobody left
    // who can stop it. The ordinary stop leans on a timer there is no time for.
    for (const one of workspaces.open) one.held.running.stopAllNow();
    // Whatever is still waiting for its frame goes now, or the last thing said
    // is lost between the tick and the quit.
    wire.flush();
    // Everything else this app started — helpers, checks, language servers,
    // browsers, the servers an add-on's tool spawned. None of them used to be
    // written down anywhere, and none of them died with the app.
    spawned.killAllNow();
    log.line('info', 'quit');
    log.close();
  });
}
