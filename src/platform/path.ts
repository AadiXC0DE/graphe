/** Paths and the search path, for whichever system this is. */

import { homedir } from 'node:os';
import { delimiter, join, relative, isAbsolute } from 'node:path';

export const onWindows = process.platform === 'win32';
export const onMac = process.platform === 'darwin';

/** Where installers put programs that a desktop app's own PATH leaves out. */
export function usualPlaces(
  platform: string = process.platform,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): readonly string[] {
  const own = [
    join(home, '.volta', 'bin'),
    join(home, '.local', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.cargo', 'bin'),
  ];
  if (platform === 'win32') {
    const roaming = env['APPDATA'] ?? join(home, 'AppData', 'Roaming');
    const local = env['LOCALAPPDATA'] ?? join(home, 'AppData', 'Local');
    const programs = env['ProgramFiles'] ?? 'C:\\Program Files';
    return [
      join(roaming, 'npm'),
      join(programs, 'nodejs'),
      join(programs, 'Git', 'cmd'),
      join(programs, 'GitHub CLI'),
      join(local, 'Microsoft', 'WinGet', 'Links'),
      join(local, 'Volta', 'bin'),
      join(local, 'pnpm'),
      join(home, 'scoop', 'shims'),
      ...own,
    ];
  }
  const shared = ['/usr/local/bin', join(home, '.npm-global', 'bin'), ...own];
  return platform === 'darwin'
    ? ['/opt/homebrew/bin', '/opt/homebrew/sbin', ...shared]
    : [...shared, '/home/linuxbrew/.linuxbrew/bin', '/snap/bin'];
}

/** What a child is started with: the PATH we have, then the usual places. */
export function searchPath(): string {
  const already = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean);
  return [...new Set([...already, ...usualPlaces()])].join(delimiter);
}

/** Whether `path` is `folder` or sits under it. A prefix test would call
 *  `/work/site-2` inside `/work/site`, and miss Windows separators entirely. */
export function isWithin(folder: string, path: string): boolean {
  const between = relative(folder, path);
  return between === '' || (!isAbsolute(between) && between !== '..' && !/^\.\.[\\/]/.test(between));
}
