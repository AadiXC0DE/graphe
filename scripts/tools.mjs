/** What every script here needs to work the same on all three systems. */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));

/** Whether this file is the one node was asked to run. */
export function isMain(url) {
  const asked = process.argv[1];
  return asked !== undefined && pathToFileURL(asked).href === url;
}

/** A package's own command, run by this node. `npx` is a `.cmd` on Windows,
 *  which cannot be started without a shell.
 *
 *    spawn(...tool('vite', ['build']), options)
 */
export function tool(name, args = [], pkg = name) {
  const manifest = join(root, 'node_modules', pkg, 'package.json');
  const { bin } = JSON.parse(readFileSync(manifest, 'utf8'));
  const file = typeof bin === 'string' ? bin : bin[name];
  return [process.execPath, [join(dirname(manifest), file), ...args]];
}
