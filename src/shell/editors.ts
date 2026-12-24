/** Which code editors and terminals are on this computer, and how to open one.
 *
 * macOS is asked for application bundles rather than commands: an app started
 * from the Dock has almost no PATH, so `code` is missing on machines that
 * plainly have VS Code. Windows and Linux are asked for the program itself, in
 * the folders installers use and then on the search path.
 *
 * Whatever is found first wins, and the button takes that editor's own name.
 */

import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, posix, win32 } from 'node:path';

import { searchPath } from '../platform/path';
import { startable } from '../platform/program';

export type Editor = {
  /** What the button says. The editor's own name, spelled its own way. */
  name: string;
  /** Absolute path to the application bundle, or to the program. */
  bundle: string;
};

type Known = {
  name: string;
  /** The application bundle on macOS. */
  mac?: string;
  /** Where Windows installers put it, under a programs folder. */
  windows?: readonly string[];
  /** What it is called on the search path. */
  command?: string;
  /** How it is told which folder to start in. An editor takes the path alone. */
  inFolder?: (folder: string) => readonly string[];
};

/** In the order they are preferred. */
const EDITORS: readonly Known[] = [
  { name: 'VS Code', mac: 'Visual Studio Code.app', windows: ['Microsoft VS Code\\Code.exe'], command: 'code' },
  { name: 'Cursor', mac: 'Cursor.app', windows: ['cursor\\Cursor.exe'], command: 'cursor' },
  { name: 'Windsurf', mac: 'Windsurf.app', windows: ['Windsurf\\Windsurf.exe'], command: 'windsurf' },
  { name: 'Zed', mac: 'Zed.app', windows: ['Zed\\Zed.exe'], command: 'zed' },
  { name: 'Sublime Text', mac: 'Sublime Text.app', windows: ['Sublime Text\\sublime_text.exe'], command: 'subl' },
  { name: 'Nova', mac: 'Nova.app' },
  { name: 'WebStorm', mac: 'WebStorm.app', windows: ['WebStorm\\bin\\webstorm64.exe'], command: 'webstorm' },
  { name: 'VSCodium', mac: 'VSCodium.app', windows: ['VSCodium\\VSCodium.exe'], command: 'codium' },
  { name: 'BBEdit', mac: 'BBEdit.app' },
  { name: 'TextMate', mac: 'TextMate.app' },
  { name: 'Notepad++', windows: ['Notepad++\\notepad++.exe'] },
  { name: 'Kate', command: 'kate' },
];

const TERMINALS: readonly Known[] = [
  { name: 'Terminal', mac: 'Terminal.app' },
  { name: 'iTerm', mac: 'iTerm.app' },
  { name: 'Windows Terminal', command: 'wt', inFolder: (folder) => ['-d', folder] },
  { name: 'Warp', mac: 'Warp.app', windows: ['Warp\\Warp.exe'] },
  { name: 'Ghostty', mac: 'Ghostty.app', command: 'ghostty', inFolder: (folder) => [`--working-directory=${folder}`] },
  { name: 'kitty', mac: 'kitty.app', command: 'kitty', inFolder: (folder) => ['-d', folder] },
  { name: 'WezTerm', mac: 'WezTerm.app', command: 'wezterm', inFolder: (folder) => ['start', '--cwd', folder] },
  { name: 'Alacritty', mac: 'Alacritty.app', command: 'alacritty', inFolder: (folder) => ['--working-directory', folder] },
  { name: 'GNOME Terminal', command: 'gnome-terminal', inFolder: (folder) => [`--working-directory=${folder}`] },
  { name: 'Konsole', command: 'konsole', inFolder: (folder) => ['--workdir', folder] },
];

/** Everywhere macOS puts applications, including the two places people forget:
 *  a per-user Applications folder, and Setapp's. */
export function applicationFolders(home: string = homedir()): readonly string[] {
  return [
    '/Applications',
    posix.join(home, 'Applications'),
    '/Applications/Setapp',
    posix.join(home, 'Applications', 'Setapp'),
    '/System/Applications',
  ];
}

/** Per-user first, because that is where most of these install themselves. */
function programFolders(env: NodeJS.ProcessEnv): readonly string[] {
  const local = env['LOCALAPPDATA'];
  return [
    ...(local === undefined ? [] : [win32.join(local, 'Programs'), local]),
    env['ProgramFiles'] ?? 'C:\\Program Files',
    env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
  ];
}

async function isThere(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

type Look = {
  platform?: string;
  /** Application or programs folders. */
  folders?: readonly string[];
  /** Folders on the search path. */
  path?: readonly string[];
  exists?: (path: string) => Promise<boolean>;
};

function* placesFor(one: Known, look: Look): Generator<string> {
  const platform = look.platform ?? process.platform;
  if (platform === 'darwin') {
    if (one.mac === undefined) return;
    for (const folder of look.folders ?? applicationFolders()) yield posix.join(folder, one.mac);
    return;
  }
  const windows = platform === 'win32';
  if (windows) {
    for (const folder of look.folders ?? programFolders(process.env)) {
      for (const at of one.windows ?? []) yield win32.join(folder, at);
    }
  }
  if (one.command === undefined) return;
  for (const folder of look.path ?? searchPath().split(delimiter)) {
    if (folder === '') continue;
    if (!windows) yield posix.join(folder, one.command);
    else for (const end of ['.exe', '.cmd']) yield win32.join(folder, `${one.command}${end}`);
  }
}

async function installed(known: readonly Known[], look: Look): Promise<readonly Editor[]> {
  const exists = look.exists ?? isThere;
  const found: Editor[] = [];
  for (const one of known) {
    for (const bundle of placesFor(one, look)) {
      if (!(await exists(bundle))) continue;
      found.push({ name: one.name, bundle });
      break;
    }
  }
  return found;
}

/** Every known editor on this machine, in the order they are preferred. */
export function findEditors(look: Look = {}): Promise<readonly Editor[]> {
  return installed(EDITORS, look);
}

/** Every terminal on this machine, the same way. */
export function findTerminals(look: Look = {}): Promise<readonly Editor[]> {
  return installed(TERMINALS, look);
}

/** The one to use: what somebody chose, while it is still installed, else the
 *  first found. A machine with VS Code and Cursor always gave VS Code. */
export function chosenFrom(found: readonly Editor[], wanted: string | null): Editor | null {
  if (wanted !== null) {
    const asked = found.find((one) => one.name === wanted);
    if (asked !== undefined) return asked;
  }
  return found[0] ?? null;
}

/** The first known editor installed on this machine, or null. */
export async function findEditor(look: Look = {}): Promise<Editor | null> {
  return (await findEditors(look))[0] ?? null;
}

/** What the button says. Null means there is no editor to offer, and the
 *  interface shows only "Show the folder" rather than a button that opens
 *  nothing. */
export function openInLabel(editor: Editor | null): string | null {
  return editor === null ? null : `Open in ${editor.name}`;
}

/** What opening `target` with this comes to on the command line. */
export function openingLine(
  app: Editor,
  target: string,
  platform: string = process.platform,
): { tool: string; args: readonly string[] } {
  if (platform === 'darwin') return { tool: 'open', args: ['-a', app.bundle, target] };
  const known = TERMINALS.find((one) => one.name === app.name);
  return { tool: app.bundle, args: known?.inFolder?.(target) ?? [target] };
}

/** How long a program that failed to start takes to say so. */
const STARTED_AFTER_MS = 1_500;

/** Open a file or folder with this editor or terminal. Resolves once it has
 *  started: on macOS `open` answers and exits, everywhere else the program is
 *  the thing that keeps running. */
export function openWith(app: Editor, target: string, folder?: string): Promise<void> {
  const { tool, args } = openingLine(app, target);
  const start = startable(tool, args);
  return new Promise((resolve, reject) => {
    const child = spawn(start.command, start.args, {
      ...start.extra,
      ...(folder === undefined ? {} : { cwd: folder }),
      stdio: 'ignore',
      detached: process.platform !== 'darwin',
      windowsHide: true,
    });
    const settled = setTimeout(() => {
      child.unref();
      resolve();
    }, STARTED_AFTER_MS);
    child.once('error', (cause) => {
      clearTimeout(settled);
      reject(cause);
    });
    child.once('exit', (code) => {
      clearTimeout(settled);
      if (code === 0) resolve();
      else reject(new Error(`${app.name} exited with ${String(code)}`));
    });
  });
}
