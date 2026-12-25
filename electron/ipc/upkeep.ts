/** The app looking after itself: storage, trash, backups, diagnostics and helpers. */

import { app, shell } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchHelper } from '../../src/agent/pi/helper';
import { REACHABLE } from '../../src/agent/pi/reach';
import {
  type AppNotice,
  CHANNEL,
  type MigrationNow,
  type StorageNow,
  type TrashView,
} from '../../src/lib/ipc';
import {
  canClear,
  folderNamed,
  measureFolders,
  saysStorage,
  sweep,
  whatToSweep,
} from '../../src/work/storage';
import { plainTrouble } from '../plainly';
import { MARKER_FILE, readMarker } from '../services/migration-service';
import { emptyTrash, listTrash, restoreFromTrash, TRASH_RULE } from '../services/trash';
import { sessionsFolder } from '../shell/checkouts';
import { whatIsLyingAround } from '../shell/copies';
import { diagnosticsNow } from '../shell/health';
import { log } from '../shell/log';
import { whatIsMissing } from '../shell/machine';
import { migrationNow, runWorkspaceMigration } from '../shell/migration';
import { detailsOf, done, fail } from '../shell/words';
import type { Handle } from './handle';

export function registerUpkeep(handle: Handle): void {
  /* The piece a tool needs inside another app. Fetched, checked against the
     version we meant, unpacked, and then shown in Finder — because the step
     after this one is a file chooser in somebody else's menu, and the kindest
     thing to do is have the file already sitting under their cursor. */
  handle<string>(CHANNEL.getHelper, async (_event, args) => {
    const [id] = args;
    const reach = REACHABLE.find((one) => one.id === id);
    if (reach?.helper === undefined) return fail(plainTrouble('There is nothing to fetch for that one.'));
    try {
      const where = await fetchHelper(app.getPath('userData'), reach.helper);
      shell.showItemInFolder(where);
      return done(where);
    } catch (cause) {
      return fail(plainTrouble(cause instanceof Error ? cause.message : 'I could not fetch it.'));
    }
  });

  /** What is in the trash, and the rule it is kept under. The rule travels with
   *  the list so the screen states it rather than guessing at it: nothing is
   *  emptied on its own, and emptying happens when somebody asks. */
  handle<TrashView>(CHANNEL.trashList, async () => {
    try {
      return done({ items: await listTrash(app.getPath('userData')), rule: TRASH_RULE });
    } catch (cause) {
      return fail({
        what: 'I could not read the trash.',
        because: 'The folder the deleted conversations are kept in did not answer. Nothing has been changed.',
        actionLabel: 'Try again',
        details: detailsOf(cause),
      });
    }
  });

  /** Put one conversation back where the shell lists conversations from, under
   *  its own name. Nothing is written over: a name that is taken leaves the
   *  kept copy exactly where it is. */
  handle<string | null>(CHANNEL.trashRestore, async (_event, args) => {
    const [name] = args;
    const back = await restoreFromTrash(
      typeof name === 'string' ? name : '',
      app.getPath('userData'),
      sessionsFolder(),
    );
    if (back === null) {
      return fail({
        what: 'I could not put that conversation back.',
        because:
          'Either it is not in the trash any more, or a conversation with that name is open already. Nothing has been changed, and anything still in the trash is still there.',
        actionLabel: 'Got it',
      });
    }
    return done(back);
  });

  /** Delete exactly the kept conversations named — never the rest of the trash,
   *  and never anything a person did not point at. What comes back is what
   *  actually went, so the count on screen is the count that happened. */
  handle<readonly string[]>(CHANNEL.trashEmpty, async (_event, args) => {
    const [names] = args;
    const asked = (Array.isArray(names) ? names : []).filter(
      (one): one is string => typeof one === 'string' && one !== '',
    );
    return done(await emptyTrash(app.getPath('userData'), asked));
  });

  handle<string>(CHANNEL.diagnostics, async () => done(await diagnosticsNow()));

  handle<string>(CHANNEL.appVersion, async () => done(app.getVersion()));

  /**
   * What this machine is missing, so a window with nothing open can say it.
   *
   * Asked rather than only pushed: this is found out while the window is still
   * loading, and a notice sent into a renderer that has not subscribed is a
   * notice nobody ever sees. The answer is the same list the push carries.
   */
  handle<readonly AppNotice[]>(CHANNEL.appNotices, async () => done(await whatIsMissing()));

  /* What a model was actually measured doing on a long job. Written by
     `scripts/long-horizon-bench.mjs`, read here, said in the model chip — so a
     model known to stop early says so before somebody starts a night's work on
     it rather than after. */
  handle<string | null>(CHANNEL.longJobs, async (_event, args) => {
    const [providerId, modelId] = args;
    if (typeof providerId !== 'string' || typeof modelId !== 'string') return done(null);
    const id = `${providerId}--${modelId}`.replace(/[^a-zA-Z0-9._-]+/g, '-');
    const raw = await readFile(
      join(app.getPath('userData'), 'models', `${id}.json`),
      'utf8',
    ).catch(() => null);
    if (raw === null) return done(null);
    try {
      const held = JSON.parse(raw) as { longHorizon?: { says?: unknown } };
      const says = held.longHorizon?.says;
      return done(typeof says === 'string' ? says : null);
    } catch {
      return done(null);
    }
  });

  handle<StorageNow>(CHANNEL.storage, async () => {
    const folders = await measureFolders(app.getPath('userData'));
    const { sweep: could, because } = whatToSweep(await whatIsLyingAround(), Date.now());
    return done({
      says: saysStorage(folders),
      couldClear: could.length,
      because,
      // A sentence naming six folders is a sentence nobody reads. The rows are
      // the same reading, each with its own size and its own way out.
      rows: folders.map((one) => ({
        name: one.name,
        bytes: one.bytes,
        files: one.files,
        clearable: canClear(one.name),
      })),
    });
  });

  /** Empty one row outright. Only the rows that never hold anybody's work. */
  handle<StorageNow>(CHANNEL.clearFolder, async (_event, args) => {
    const [name] = args;
    const userData = app.getPath('userData');
    const where = typeof name === 'string' && canClear(name) ? folderNamed(userData, name) : null;
    if (where !== null) {
      await rm(where, { recursive: true, force: true }).catch(() => undefined);
      await mkdir(where, { recursive: true }).catch(() => undefined);
    }
    const folders = await measureFolders(userData);
    const { sweep: could, because } = whatToSweep(await whatIsLyingAround(), Date.now());
    return done({
      says: saysStorage(folders),
      couldClear: could.length,
      because,
      rows: folders.map((one) => ({
        name: one.name,
        bytes: one.bytes,
        files: one.files,
        clearable: canClear(one.name),
      })),
    });
  });

  handle<{ removed: number; freed: number; says: string }>(
    CHANNEL.clearFinishedWork,
    async () => {
      const { sweep: picked } = whatToSweep(await whatIsLyingAround(), Date.now());
      const gone = await sweep(picked);
      log.line('info', 'cleared finished work', gone);
      return done({
        ...gone,
        says: saysStorage(await measureFolders(app.getPath('userData'))),
      });
    },
  );

  /* What the one-time move found. The record was written by the run itself and
     only ever reached the log; this is the same reading, in front of somebody
     who might need it. */
  handle<MigrationNow>(CHANNEL.migration, async () => done(await migrationNow()));

  /**
   * The check again, on somebody's word.
   *
   * The same run the app does at launch, so it can only ever find the same
   * folders and write the same counts. It is offered because "check again" is
   * the first thing anybody does with a number they do not like, and a press
   * that answers with the same number is an answer.
   */
  handle<MigrationNow>(CHANNEL.migrationCheck, async () => {
    await runWorkspaceMigration();
    return done(await migrationNow());
  });

  /** The copies the move kept, in the Finder, so a recovery is one press rather
   *  than a path somebody has to find by hand. */
  handle<null>(CHANNEL.showBackups, async () => {
    const dir = app.getPath('userData');
    const marker = await readFile(join(dir, MARKER_FILE), 'utf8').catch(() => null);
    const named = marker === null ? null : readMarker(marker);
    // The files themselves, when there are any: opening the profile folder and
    // leaving somebody to guess which of forty files is the copy is not a way
    // back. Nothing named means the folder is still the honest place.
    const first = named?.backups?.[0];
    if (first !== undefined && existsSync(`${first}.bak`)) {
      shell.showItemInFolder(`${first}.bak`);
      return done(null);
    }
    const trouble = await shell.openPath(dir);
    if (trouble !== '') {
      return fail({
        what: 'I could not open that folder.',
        because: 'This computer would not show it to me just now.',
        actionLabel: 'Got it',
        details: trouble,
      });
    }
    return done(null);
  });
}
