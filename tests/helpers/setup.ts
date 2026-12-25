/** The same git for every run, whatever this computer has configured. */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = join(tmpdir(), 'graphe-tests');
const config = join(folder, 'gitconfig');
if (!existsSync(config)) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    config,
    [
      '[user]\n\tname = Graphe tests\n\temail = tests@graphe.local',
      '[core]\n\tautocrlf = false\n\tlongpaths = true',
      '[init]\n\tdefaultBranch = main',
      '[commit]\n\tgpgsign = false',
      '',
    ].join('\n'),
  );
}
process.env['GIT_CONFIG_GLOBAL'] = config;
process.env['GIT_CONFIG_NOSYSTEM'] = '1';
