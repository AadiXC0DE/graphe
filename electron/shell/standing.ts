/** What every turn is told about the job it belongs to, and its scratch folder. */

import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { scratchUnder } from '../../src/agent/pi/childenv';
import { MOST_ROWS, standingBlock } from '../../src/agent/pi/standing';
import { GoalFile } from '../../src/projects/goals';
import { progress, toMarkdown } from '../../src/work/buildplan';
import { folderFor } from './checkouts';
import { listNow } from './plans';
import { preferences } from './preferences';
import { projectAt, sessionAt } from './projects';

/**
 * Graphe's own block, built fresh for the turn that is about to run.
 *
 * The checklist as it stands, the goal it is working toward, the rules that
 * hold whatever else is installed, and the two notes most worth carrying. Never
 * captured once and reused: the list moves during a turn, and a block captured
 * when the conversation opened is wrong by the second reply.
 */
export async function standingBlockFor(project: string, address: string): Promise<string | null> {
  /* Said in the block and set as `TMPDIR` for every child started in this
     conversation's folder, so the two cannot say different places. */
  const scratch = scratchFor(project, address);
  const open = projectAt({ project });
  if (open !== null) {
    scratchUnder(folderFor(open, address === '' ? {} : { conversation: address }), scratch);
  }
  const stored = await listNow(project, address).catch(() => null);
  const goal = await GoalFile.read(project, app.getPath('userData'), address).catch(() => null);
  const how = stored === null ? null : progress(stored.tasks);
  return standingBlock({
    list:
      stored === null || how === null || how.total === 0
        ? null
        : {
            markdown: toMarkdown(stored.tasks.slice(0, MOST_ROWS)),
            done: how.done,
            total: how.total,
            rows: stored.tasks.length,
          },
    goal: goal !== null && goal.status === 'active' ? goal.objective : null,
    /* The two notes most worth carrying. They used to be prepended to the first
       message of a sitting and nothing else, so after the conversation was
       tidied up they were gone — and a long job is exactly the one that gets
       tidied. Bounded on purpose: memory is not the job. */
    notes: await notesFor(project, address),
    scratch: scratch,
    /* Only ever said when somebody asked for a language other than the
       request's own. The default costs the prompt nothing. */
    language: (await preferences().catch(() => null))?.all().replyLanguage ?? null,
  });
}

/**
 * A folder each conversation may write anything temporary into.
 *
 * Nothing gave a run a place, so the model picked `/tmp`, named folders after
 * itself and nothing ever removed them: twenty-two gigabytes in a day on this
 * machine. This is a real path, said in the standing block and set as `TMPDIR`
 * for every child, and it goes when the conversation does.
 */
function scratchFor(project: string, address: string): string {
  const leaf = (one: string): string =>
    (one.split(/[\\/]+/).filter((part) => part !== '').pop() ?? 'graphe')
      .replace(/[^a-zA-Z0-9_.-]/g, '-')
      .slice(0, 60);
  const where = join(app.getPath('userData'), 'scratch', leaf(project), leaf(address || 'shared'));
  try {
    mkdirSync(where, { recursive: true });
  } catch {
    // A folder that cannot be made is a folder nothing writes to; the child
    // falls back to the machine's own temporary folder.
  }
  return where;
}

/** How long a scratch folder nobody has touched is kept. */
const SCRATCH_DAYS = 7;

/** Everything under `scratch` that nothing has written to in a week. Run on the
 *  way in, where a sweep costs nobody anything. */
export async function sweepScratch(): Promise<void> {
  // A cache earlier versions kept.
  await rm(join(app.getPath('userData'), 'compiled'), { recursive: true, force: true }).catch(() => undefined);
  const root = join(app.getPath('userData'), 'scratch');
  const cut = Date.now() - SCRATCH_DAYS * 24 * 60 * 60 * 1000;
  const projects = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const one of projects) {
    if (!one.isDirectory()) continue;
    const inside = join(root, one.name);
    const each = await readdir(inside, { withFileTypes: true }).catch(() => []);
    for (const other of each) {
      const where = join(inside, other.name);
      const when = await stat(where).catch(() => null);
      if (when === null || when.mtimeMs >= cut) continue;
      await rm(where, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** What this conversation would find worth remembering, for the standing block.
 *  Two at most, and never a reason to fail a turn. */
async function notesFor(project: string, address: string): Promise<readonly string[]> {
  const open = projectAt({ project });
  const session = open === null ? null : sessionAt(open, address === '' ? {} : { conversation: address });
  if (session === null) return [];
  try {
    return (await session.recall('', 2)).map((one) => one.content);
  } catch {
    // A memory that will not answer is a memory not worth a sentence.
    return [];
  }
}
