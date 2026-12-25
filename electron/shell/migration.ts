/** Moving an older profile's folders into the workspace index, once. */

import { app } from 'electron';
import { constants, existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomically } from '../../src/lib/atomic';
import type { MigrationNow } from '../../src/lib/ipc';
import { readoutOf } from '../services/migration-readout';
import {
  commit,
  discover,
  LOCK_FILE,
  MARKER_FILE,
  MIGRATION_LOCK_STALE_MS,
  readMarker,
  staleMigrationLock,
} from '../services/migration-service';
import { checkoutIndexFile, worktreesFolder } from './checkouts';
import { gitRun } from './git';
import { log } from './log';
import { rememberedProjects } from './preferences';
import {
  loadWorkspaceIndex,
  saveWorkspaceIndex,
  setWorkspaceIndex,
  workspaceIndex,
  workspaceIndexFile,
  workspaceIndexTooNew,
} from './registry';

/**
 * Write down where the conversations saved before the registry were working.
 *
 * Once, under a lock, with the legacy files copied aside first. It never moves,
 * renames or deletes anything: it reads what earlier versions wrote, asks the
 * disk what is actually there, and records the answer. A run that is
 * interrupted resumes from its own marker, and a profile that has already been
 * migrated is not asked twice.
 */
export async function migrateWorkspacesOnce(): Promise<void> {
  const dir = app.getPath('userData');
  const markerFile = join(dir, MARKER_FILE);
  const already = await readFile(markerFile, 'utf8').catch(() => null);
  if (already !== null && readMarker(already) !== null) return;
  await runWorkspaceMigration();
}

/**
 * The move itself, for a profile that has not been through it or somebody who
 * asked for the check again.
 *
 * Safe to run twice: what it writes is decided by what is on the disk rather
 * than by what it did last time, and a copy is never written over one that is
 * already there. Running it on a migrated profile therefore re-reads the same
 * folders and reports the same counts.
 */
export async function runWorkspaceMigration(): Promise<void> {
  const dir = app.getPath('userData');
  const markerFile = join(dir, MARKER_FILE);
  const lock = join(dir, LOCK_FILE);
  const ownerFile = join(lock, 'owner.json');
  // A move that already happened keeps the moment it happened. Asking for the
  // check again re-reads the same folders; it does not make the move newer.
  const before = await readFile(markerFile, 'utf8').catch(() => null);
  const wasAt = before === null ? null : readMarker(before)?.completedAt ?? null;
  // Somebody else is doing it, or did it a moment ago. A second writer here
  // would decide the same ids and fight over the same file.
  const mine = await ownWorkspaceMigrationLock(lock, ownerFile);
  if (!mine) return;
  try {
    const index = await loadWorkspaceIndex();
    // A newer app's profile is not this build's to migrate: the run would write
    // a marker and an index over something it cannot read.
    if (workspaceIndexTooNew) return;
    const remembered = await rememberedProjects().catch(() => []);
    const projects = await Promise.all(
      remembered.map(async (one) => {
        const checkoutFile = checkoutIndexFile(one.path);
        const raw = await readFile(checkoutFile, 'utf8').catch(() => null);
        let checkouts: unknown;
        if (raw !== null) {
          try {
            checkouts = JSON.parse(raw) as unknown;
          } catch {
            // Keep the unreadable source in the manifest as a quarantined
            // non-map rather than aborting every other project's migration.
            checkouts = { __unreadable_source__: raw };
          }
        }
        return {
          path: one.path,
          checkoutFile,
          // The whole file, not the filtered map: a row whose folder is outside
          // the managed root is exactly what has to be seen and marked, not
          // quietly dropped on the way in.
          ...(raw === null ? {} : { checkouts }),
          managedRoot: worktreesFolder(one.path),
        };
      }),
    );
    const manifest = discover({
      projects,
      recentsFile: join(dir, 'projects.json'),
      exists: (path: string) => existsSync(path),
    });
    const migrationOptions = {
      probe: {
        exists: async (path: string) => existsSync(path),
        isRepo: async (path: string) =>
          (await gitRun(path, ['rev-parse', '--is-inside-work-tree']).catch(() => null))?.code === 0,
        branchOf: async (path: string) => {
          const named = await gitRun(path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
          const branch = (named?.out ?? '').trim();
          return named?.code === 0 && branch !== '' && branch !== 'HEAD' ? branch : null;
        },
        worktreeList: async (repo: string) => {
          const listed = await gitRun(repo, ['worktree', 'list', '--porcelain']).catch(() => null);
          return (listed?.out ?? '')
            .split('\n')
            .filter((line) => line.startsWith('worktree '))
            .map((line) => line.slice('worktree '.length).trim())
            .filter((one) => one !== '');
        },
      },
      now: Date.now(),
      indexFile: workspaceIndexFile(),
    };
    // Discovery can take a while (git probes and legacy reads). If a normal
    // operation changes the registry during that time, never assign the
    // migration result computed from the old object over it. Rebase the pure
    // migration decision on the latest in-memory index; after three changes we
    // leave the index untouched and let the next explicit check retry.
    let migrationBase = index;
    let run = await commit(manifest, { ...migrationOptions, index: migrationBase });
    for (let attempt = 0; workspaceIndex !== migrationBase && attempt < 3; attempt += 1) {
      migrationBase = workspaceIndex;
      run = await commit(manifest, { ...migrationOptions, index: migrationBase });
    }
    if (workspaceIndex !== migrationBase) {
      log.line('warn', 'workspace migration deferred after concurrent registry updates');
      return;
    }
    // The copies first: a migration that rewrote the index and then failed to
    // keep the old files would have nothing to go back to. Exclusive, so a
    // check run after this one cannot replace the pre-migration state it kept
    // with the migrated one.
    const kept: string[] = [];
    for (const one of run.backups) {
      await copyFile(one.path, one.backup, constants.COPYFILE_EXCL).catch(() => undefined);
      // A copy that was already there is the one from the first run, and it is
      // still the way back, so a second run reports it too. The source path is
      // what is written down: the copy is that path with `.bak` after it.
      if (existsSync(one.backup)) kept.push(one.path);
    }
    // Backup I/O above yields to normal registry operations too. Re-check
    // immediately before the synchronous assignment, and rebase once more if
    // needed; otherwise a view/conversation saved during a slow copy could be
    // overwritten even though the earlier check saw a stable index.
    for (let attempt = 0; workspaceIndex !== migrationBase && attempt < 3; attempt += 1) {
      migrationBase = workspaceIndex;
      run = await commit(manifest, { ...migrationOptions, index: migrationBase });
    }
    if (workspaceIndex !== migrationBase) {
      log.line('warn', 'workspace migration deferred after concurrent registry updates');
      return;
    }
    setWorkspaceIndex(run.index);
    await saveWorkspaceIndex();
    await writeAtomically(
      markerFile,
      `${JSON.stringify(
        {
          ...run.marker,
          completedAt: wasAt ?? run.marker.completedAt,
          unlinked: run.unlinked,
          quarantined: run.quarantined,
          // What was really kept, which is not the same list as what was about
          // to be: a copy already there is the one from the first run.
          backups: kept,
        },
        null,
        2,
      )}\n`,
    );
    log.line('info', 'workspaces migrated', {
      sources: run.marker.sources,
      verdicts: run.marker.verdicts,
      unlinked: run.unlinked.length,
      quarantined: run.quarantined.length,
      collisions: run.collisions.length,
    });
  } finally {
    await rm(lock, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Claim the migration directory, recovering only a lock whose owner is dead.
 * A process can be killed between mkdir and writing owner.json, so an old
 * owner-less directory is recoverable by age; an active owner is never removed
 * merely because the migration is taking a while. */
async function ownWorkspaceMigrationLock(lock: string, ownerFile: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await mkdir(lock, { recursive: false });
      try {
        await writeFile(ownerFile, `${JSON.stringify({ pid: process.pid, startedAt: Date.now() })}\n`, { encoding: 'utf8', flag: 'wx' });
      } catch {
        await rm(lock, { recursive: true, force: true }).catch(() => undefined);
        return false;
      }
      return true;
    } catch {
      if (attempt !== 0) return false;
      const owner = await readFile(ownerFile, 'utf8').catch(() => null);
      let recover = false;
      let ownerAlive = false;
      if (owner !== null) {
        try {
          const parsed = JSON.parse(owner) as { pid?: unknown };
          const pid = typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null;
          if (pid === process.pid) {
            ownerAlive = true;
          } else if (pid !== null) {
            try {
              process.kill(pid, 0);
              ownerAlive = true;
            } catch (cause) {
              // ESRCH means the owner died. EPERM means it is alive but this
              // process cannot signal it, so retaining the lock is safer.
              recover = typeof cause === 'object' && cause !== null && 'code' in cause
                ? cause.code === 'ESRCH'
                : false;
              ownerAlive = !recover;
            }
          }
        } catch {
          // A killed writer may leave a partial owner file. Age is the safe
          // fallback for that case, just as it is for an owner-less lock.
        }
      }
      if (!recover && !ownerAlive) {
        const details = await stat(lock).catch(() => null);
        recover = details !== null && staleMigrationLock(details.mtimeMs, Date.now(), MIGRATION_LOCK_STALE_MS);
      }
      if (!recover) return false;
      await rm(lock, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return false;
}

/**
 * What the move found, for the Storage page.
 *
 * The record is the whole answer except for two things it cannot know about
 * itself: whether this profile is from a newer app, and how many of the copies
 * it names are still there. Both are asked here rather than stored twice.
 */
export async function migrationNow(): Promise<MigrationNow> {
  // Reading the index is what notices a newer profile, and the page can be the
  // first thing opened in a session.
  await loadWorkspaceIndex();
  const dir = app.getPath('userData');
  const marker = await readFile(join(dir, MARKER_FILE), 'utf8').catch(() => null);
  return readoutOf({
    marker,
    newer: workspaceIndexTooNew,
    backupFolder: dir,
    keptBackups: (paths) => paths.filter((one) => existsSync(one)).length,
  });
}
