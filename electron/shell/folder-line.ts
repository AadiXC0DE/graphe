/** One run per folder, and the line of runs waiting for it. */

import type { WaitingSend } from '../../src/agent/types';
import type { Where } from '../../src/lib/ipc';
import type { Workspace } from '../../src/projects/workspaces';
import { keyOf } from '../../src/work/owner';
import { type Live, type LiveWriter, writingIn } from '../services/workspace-live';
import { WorkspaceLocks } from '../services/workspace-locks';
import { addressOf, type Held, sessionAt, workspaces } from './projects';
import { send } from './window';

/**
 * Who is working in a folder right now, as the sweep asks it.
 *
 * Two facts, and they cover different moments. A conversation open in a
 * checkout of its own is somebody about to write there, and that is the folder
 * the copy is spread out in — the front conversation works in the project
 * folder itself, which is never under the sweep's root. A lease is a run
 * writing this minute, which is the one that matters when somebody presses
 * Clear mid-turn: a run takes its folder for its whole length, every tool and
 * the pause for an answer included.
 *
 * A run the app died in the middle of is not one of these, and deliberately so:
 * by the time a launch sweeps, that run is over — its note was read and
 * answered on the way up — so nothing is in flight and no folder is anybody's.
 * A turn nobody is waiting for is not restarted, and its folder is an ordinary
 * stray on the same clock as every other.
 *
 * The name is what a person recognises, in the order they would recognise it:
 * what the conversation is called, then the branch it is on without our prefix.
 * The shelf falls back to the conversation's own id, which is opaque, so that is
 * never used — a folder left behind under an id is one nobody can account for.
 *
 * Read at each question rather than once, because the window opens the last
 * project while this launch is still sweeping: a list taken before that would
 * call a folder somebody has just started working in an abandoned one.
 */
export async function liveWriters(): Promise<Live> {
  const open: LiveWriter[] = [];
  for (const one of workspaces.open) {
    for (const [address, checkout] of one.held.checkouts) {
      const named = one.held.sessions.find(address)?.name ?? '';
      const said = named === address ? '' : named.trim();
      open.push({
        folder: checkout.folder,
        who: said === '' ? checkout.branch.replace(/^graphe\//, '') : said,
      });
    }
  }
  return writingIn({ leases: workspaceLocks, open });
}

/**
 * One run per folder.
 *
 * Two chats may work in the same workspace; they may not write it at the same
 * minute. A run holds its folder for its whole length — every tool, every child
 * and the pause for an answer — and the next one waits in arrival order.
 */
export const workspaceLocks = new WorkspaceLocks();

/** The run each conversation currently has going, so a second message from the
 *  same chat joins its own run rather than queueing behind it. */
export const runsHere = new Map<string, { key: string; runId: string }>();

/** The runs waiting for the folder, kept by conversation in arrival order, so
 *  taking the line back can actually stop them: the words are not in Pi's
 *  queue, so Pi cannot. Each carries the folder it was queued for as it was at
 *  send time — cancelling asks the lock for that, not for whatever the chat is
 *  pointed at now. */
export const waitingForTheFolder = new Map<string, readonly WaitingSend[]>();

/**
 * Take the messages waiting for the folder out of the queue.
 *
 * The words belong to the window until the run has actually started, so taking
 * them back has to cancel the wait itself: resolving the ticket as cancelled is
 * what stops the send, and returning the words is what puts them in the box.
 * Everything this conversation has waiting comes back, in the order it was
 * asked for. Empty when this conversation is not the one waiting.
 */
export function takeBackFromTheFolder(open: Workspace<Held>, where: Where): readonly string[] {
  const session = sessionAt(open, where);
  if (session === null) return [];
  const whose = keyOf(open.path, addressOf(open.held, session));
  const waiting = waitingForTheFolder.get(whose) ?? [];
  waitingForTheFolder.delete(whose);
  for (const one of waiting) workspaceLocks.cancel(one.workspace, one.id);
  return waiting.map((one) => one.text);
}

/**
 * What is waiting for this folder, said to the window whole, every time it
 * changes.
 *
 * The shell holds these, so the shell is the one that can describe the line. A
 * window adding one event and removing another would have to pair them by the
 * words in them, and two sends of the same sentence cannot be told apart that
 * way.
 */
export function tellTheFolderLine(
  open: Workspace<Held>,
  address: string,
  waiting: readonly WaitingSend[],
): void {
  send(open.path, { type: 'queued-for-folder', waiting }, address);
}
