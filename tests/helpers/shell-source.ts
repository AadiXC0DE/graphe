/** The desktop shell as text, for what only its source can prove.
 *
 * It needs an Electron process to import, so a test that a door is wired reads
 * it instead. `shellSource` is for "the wiring exists"; `shellFile` is for
 * "this module does it". */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const electron = join(process.cwd(), 'electron');

/** One file of the shell, by its path under `electron/`. */
export const shellFile = (path: string): string => readFileSync(join(electron, path), 'utf8');

/** main.ts and every module it is made of. */
export function shellSource(): string {
  const modules = ['shell', 'ipc'].flatMap((folder) =>
    existsSync(join(electron, folder))
      ? readdirSync(join(electron, folder))
          .filter((name) => name.endsWith('.ts'))
          .sort()
          .map((name) => `${folder}/${name}`)
      : [],
  );
  return ['main.ts', ...modules].map(shellFile).join('\n');
}
