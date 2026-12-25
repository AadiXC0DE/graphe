/** Finding a program by name, and starting it without a shell. */

import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

import { onWindows, searchPath } from './path';

const EXTENSIONS = ['.exe', '.cmd', '.bat', '.com'];

/** Where a program is, or null. Nothing is run. */
export function whereIs(name: string, path: string = searchPath()): string | null {
  const names =
    onWindows && !/\.[a-z]{2,4}$/i.test(name) ? EXTENSIONS.map((end) => `${name}${end}`) : [name];
  const folders = isAbsolute(name) ? [''] : path.split(delimiter);
  for (const folder of folders) {
    if (folder === '' && !isAbsolute(name)) continue;
    for (const one of names) {
      const full = folder === '' ? one : join(folder, one);
      try {
        if (!statSync(full).isFile()) continue;
        if (!onWindows) accessSync(full, constants.X_OK);
        return full;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export type Startable = {
  command: string;
  args: string[];
  /** Spread into the spawn options: a `.cmd` needs its line passed untouched. */
  extra: { windowsVerbatimArguments?: true };
};

/* cmd.exe reads its own metacharacters before the script reads its quotes, so
   each argument is quoted for the program and then escaped for cmd, twice for
   an npm shim, which re-parses its arguments. */
const META = /([()\][%!^"`<>&|;, *?])/g;

function forCmd(argument: string, twice: boolean): string {
  let said = argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  said = `"${said}"`.replace(META, '^$1');
  return twice ? said.replace(META, '^$1') : said;
}

/**
 * A program and its arguments, in the form this system can actually start.
 *
 * `npm`, `npx` and everything installed with them are `.cmd` files on Windows,
 * which CreateProcess will not run and Node refuses to without a shell.
 */
export function startable(tool: string, args: readonly string[], path?: string): Startable {
  if (!onWindows) return { command: tool, args: [...args], extra: {} };
  const found = whereIs(tool, path) ?? tool;
  if (!/\.(cmd|bat)$/i.test(found)) return { command: found, args: [...args], extra: {} };
  const shim = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(found);
  const line = [found.replace(META, '^$1'), ...args.map((one) => forCmd(one, shim))].join(' ');
  return {
    command: process.env['ComSpec'] ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    extra: { windowsVerbatimArguments: true },
  };
}

let bash: string | null | undefined;

/** Git's own bash. Never the one in System32, which is the door into WSL and
 *  would run the command on a different machine's files. */
export function gitBash(): string | null {
  if (bash !== undefined) return bash;
  const git = whereIs('git');
  const roots = [
    process.env['ProgramFiles'],
    process.env['ProgramFiles(x86)'],
    process.env['LOCALAPPDATA'] === undefined ? undefined : join(process.env['LOCALAPPDATA'], 'Programs'),
  ].flatMap((one) => (one === undefined ? [] : [join(one, 'Git')]));
  if (git !== null) roots.unshift(dirname(dirname(git)), dirname(dirname(dirname(git))));
  bash = roots.map((one) => join(one, 'bin', 'bash.exe')).find((one) => existsSync(one)) ?? null;
  return bash;
}

/**
 * The same command, run by a shell that stays to see it out.
 *
 * Bash turns itself into the last thing it is asked to run. On Windows that
 * leaves nobody with a link to what is running, so the server outlives every
 * attempt to stop it. With something left to do afterwards, it stays.
 */
export function seenOut(shell: string, command: string): string {
  return onWindows && /bash(?:\.exe)?$/i.test(shell) ? `${command}\n\nexit $?` : command;
}

/** The shell a one-line project command is written for, and how to hand it one.
 *  Falls back to cmd on a Windows machine with no Git for Windows. */
export function lineShell(line: string): Startable {
  if (!onWindows) return { command: '/bin/sh', args: ['-c', line], extra: {} };
  const found = gitBash();
  if (found !== null) return { command: found, args: ['-c', seenOut(found, line)], extra: {} };
  return {
    command: process.env['ComSpec'] ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    extra: { windowsVerbatimArguments: true },
  };
}

/** The person's own shell, for a terminal and for full-access commands. */
export function personalShell(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env['SHELL']?.trim();
  if (chosen !== undefined && chosen !== '' && (!onWindows || existsSync(chosen))) return chosen;
  if (onWindows) return gitBash() ?? env['ComSpec'] ?? 'cmd.exe';
  return process.platform === 'darwin' ? '/bin/zsh' : existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
}

/** What a terminal tab opens. PowerShell on Windows, where that is the shell. */
export function terminalShell(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env['SHELL']?.trim();
  if (!onWindows || (chosen !== undefined && chosen !== '' && existsSync(chosen))) return personalShell(env);
  return whereIs('pwsh') ?? whereIs('powershell') ?? env['ComSpec'] ?? 'cmd.exe';
}

