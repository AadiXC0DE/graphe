/** The servers this app started, written down so a crash cannot strand them. */

import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomicallySync } from '../../src/lib/atomic';
import { endTreeNow } from '../../src/platform/processes';
import { listRunningPrograms, type NotedServer, whichServersAreStray } from '../../src/work/strays';

/** Where the note of what this app started is kept. Outside every project, like
 *  everything else of ours. */
function serversNoted(): string {
  return join(app.getPath('userData'), 'servers-running.json');
}

/** What the note says right now. Unreadable or absent is an empty list: a note
 *  we cannot read is not a licence to end anything. */
function readNotedServers(): NotedServer[] {
  try {
    const raw = JSON.parse(readFileSync(serversNoted(), 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((one) => {
      if (typeof one !== 'object' || one === null) return [];
      const row = one as { pid?: unknown; command?: unknown };
      if (typeof row.pid !== 'number' || !Number.isInteger(row.pid) || row.pid <= 0) return [];
      if (typeof row.command !== 'string' || row.command.trim() === '') return [];
      return [{ pid: row.pid, command: row.command }];
    });
  } catch {
    return [];
  }
}

function writeNotedServers(all: readonly NotedServer[]): void {
  try {
    writeAtomicallySync(serversNoted(), JSON.stringify(all));
  } catch {
    // A note we cannot write costs a port after a crash, which is worth far
    // less than the turn this would otherwise interrupt.
  }
}

/** Told by the register when a server starts and when it ends. */
export const noteServers = {
  began: (pid: number, command: string): void => {
    const all = readNotedServers().filter((one) => one.pid !== pid);
    writeNotedServers([...all, { pid, command }]);
  },
  ended: (pid: number): void => {
    writeNotedServers(readNotedServers().filter((one) => one.pid !== pid));
  },
};

/**
 * End servers a copy of the app left holding a port.
 *
 * A helper can be recognised by its own filename; a server is whatever somebody
 * asked to be started, so it has to have been written down at the time. The
 * number alone is not enough to act on — the machine may have handed it to
 * somebody else since — so the command has to still match too.
 */
export async function endStrayServers(): Promise<number> {
  const noted = readNotedServers();
  if (noted.length === 0) return 0;
  const stray = whichServersAreStray(noted, await listRunningPrograms());
  const ended = new Set(stray);
  endTreeNow(...stray.map((pid) => ({ pid, since: null })));
  // Only the ones ended. Clearing the whole note would forget a server started
  // by this copy of the app while the machine was being asked what is running.
  writeNotedServers(readNotedServers().filter((one) => !ended.has(one.pid)));
  return stray.length;
}
