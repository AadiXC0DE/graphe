/** What this app writes down about itself, and every process it starts. */

import { app } from 'electron';
import { join } from 'node:path';
import { watchWhatWeStart } from '../../src/share/spawned';
import { openLog } from '../log';
import { ledger } from '../processes';

/** Everything this app writes down about itself. Secrets masked before a line
 *  reaches disk; never a transcript, never a key. */
export const log = openLog(join(app.getPath('userData'), 'logs'));

/** Every process this app starts, so quitting takes them with it. Helpers,
 *  servers, checks, language servers, browsers and the children an add-on's
 *  tool spawned — none of them appeared anywhere before, and none of them died
 *  with the app. */
export const spawned = ledger();

watchWhatWeStart({
  started: (one) => spawned.note({ ...one, at: Date.now() }),
  ended: (pid) => spawned.gone(pid),
});
