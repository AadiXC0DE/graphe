/** The few things a test has to spell differently per system. */

import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { lineShell } from '../../src/platform/program';

export const windows = process.platform === 'win32';

/** A shell that reads one line, as a runner is given it. */
export const SH = ((): { shell: string; args: readonly string[] } => {
  const found = lineShell('');
  return { shell: found.command, args: found.args.slice(0, -1) };
})();

/** This node, safe to put in a command line: its folder has a space on Windows. */
export const NODE = windows ? `"${process.execPath.replaceAll('\\', '/')}"` : process.execPath;

/** What Enter sends. A Windows console ignores a bare newline. */
export const ENTER = windows ? '\r' : '\n';

/** A file as something `import` accepts: a drive letter reads as a URL scheme. */
export const importable = (path: string): string => pathToFileURL(path).href;

/** Whether this account may link to a file. Windows keeps that for developer
 *  mode; a link to a folder is a junction and always works. */
export const linksFiles = ((): boolean => {
  if (!windows) return true;
  const folder = mkdtempSync(join(tmpdir(), 'graphe-link-'));
  try {
    writeFileSync(join(folder, 'a'), '');
    symlinkSync(join(folder, 'a'), join(folder, 'b'));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  }
})();
