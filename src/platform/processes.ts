/** Listing what is running, ending all of it, and asking what it listens on. */

import { execFile, spawn, spawnSync } from 'node:child_process';

import { join } from 'node:path';

import { onWindows } from './path';
import { gitBash } from './program';

export type Running = { pid: number; ppid: number; command: string };

function asked(tool: string, args: readonly string[], patience: number): Promise<string> {
  return new Promise((answer) => {
    try {
      execFile(
        tool,
        [...args],
        { timeout: patience, maxBuffer: 32 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
        (bad, out) => answer(bad === null ? out : ''),
      );
    } catch {
      answer('');
    }
  });
}

/** `pid ppid command`, one to a line, as `ps` says it. Lines that do not parse
 *  are left out: one we cannot read is not a licence to end a program. */
export function readProcesses(text: string): readonly Running[] {
  const all: Running[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s*(.*?)\s*$/.exec(line);
    if (match === null || Number(match[1]) <= 0) continue;
    all.push({ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] ?? '' });
  }
  return all;
}

/**
 * Put back the parents Git's own shell loses on Windows.
 *
 * It starts a program by copying itself and letting the copy become the
 * program, which Windows sees as a parent that has gone. So `npm run dev` is an
 * orphan the moment it starts, and ending the shell leaves the server running
 * for good. The shell keeps a table of its own, and that still has the link.
 */
export function rejoin(all: readonly Running[], table: string): readonly Running[] {
  const rows = new Map<number, { parent: number; real: number }>();
  for (const line of table.split(/\r?\n/)) {
    const match = /^\s*(?:[A-Z]\s+)?(\d+)\s+(\d+)\s+\d+\s+(\d+)\s/.exec(line);
    if (match !== null) rows.set(Number(match[1]), { parent: Number(match[2]), real: Number(match[3]) });
  }
  const here = new Set(all.map((one) => one.pid));
  const adopted = new Map<number, number>();
  for (const { parent, real } of rows.values()) {
    const by = rows.get(parent)?.real;
    if (by !== undefined && by !== real && here.has(by)) adopted.set(real, by);
  }
  return all.map((one) =>
    here.has(one.ppid) || !adopted.has(one.pid) ? one : { ...one, ppid: adopted.get(one.pid) as number },
  );
}

const WINDOWS_LIST =
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' +
  'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine,Name | ForEach-Object {' +
  "'{0} {1} {2}' -f $_.ProcessId,$_.ParentProcessId,$(if($_.CommandLine){$_.CommandLine -replace '\\s+',' '}else{$_.Name})}";

const SHELL_TABLE = '-- shell --';

/** Both lists in one go: starting PowerShell is most of what either costs. */
function windowsList(): readonly string[] {
  const bash = gitBash();
  const table =
    bash === null ? '' : `;'${SHELL_TABLE}';& '${join(bash, '..', '..', 'usr', 'bin', 'ps.exe').replaceAll("'", "''")}' -a`;
  return ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LIST + table];
}

function readWindows(text: string): readonly Running[] {
  // The last one: this listing's own command line is in the list as well.
  const cut = text.lastIndexOf(SHELL_TABLE);
  return cut === -1 ? readProcesses(text) : rejoin(readProcesses(text.slice(0, cut)), text.slice(cut));
}

/** Everything running, or nothing where the machine will not say. */
export async function listProcesses(): Promise<readonly Running[]> {
  if (onWindows) return readWindows(await asked('powershell.exe', windowsList(), 15_000));
  return readProcesses(await asked('ps', ['-A', '-o', 'pid=,ppid=,args='], 4_000));
}

/** The same without waiting, for a quit. Held for a moment, because a quit ends
 *  several things one after another. */
let lately: { at: number; all: readonly Running[] } | null = null;
function listNow(): readonly Running[] {
  if (lately !== null && Date.now() - lately.at < 1_500) return lately.all;
  const said = spawnSync('powershell.exe', [...windowsList()], {
    windowsHide: true,
    timeout: 8_000,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  lately = { at: Date.now(), all: readWindows(said.stdout ?? '') };
  return lately.all;
}

const killing = (pid: number, all: readonly Running[]): string[] => [
  '/T',
  '/F',
  ...familyOf(pid, all).flatMap((one) => ['/PID', String(one)]),
];

/** Every process under this one, itself first. */
export function familyOf(pid: number, all: readonly Running[]): readonly number[] {
  const kids = new Map<number, number[]>();
  for (const one of all) kids.set(one.ppid, [...(kids.get(one.ppid) ?? []), one.pid]);
  const seen = new Set<number>([pid]);
  for (const one of seen) for (const kid of kids.get(one) ?? []) seen.add(kid);
  return [...seen];
}

/**
 * End a process and everything it started.
 *
 * On macOS and Linux a child we started leads its own group, so the group is
 * signalled. Windows has no groups and no polite signal a console program can
 * be relied on to hear: the tree is walked and ended, whichever was asked for.
 */
export function endTree(pid: number, signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): void {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
  if (onWindows) {
    void listProcesses().then((all) => {
      // Detached, because Windows takes an ordinary child down with us and this
      // one may be the last thing we ask for.
      const ending = spawn('taskkill', killing(pid, all), { windowsHide: true, detached: true, stdio: 'ignore' });
      ending.on('error', () => undefined);
      ending.unref();
    });
    return;
  }
  try {
    process.kill(-pid, signal);
    return;
  } catch {
    // Not a group leader, so an ordinary child.
  }
  try {
    process.kill(pid, signal);
  } catch {
    // Already gone.
  }
}

/** The same with nothing left to wait on: a quit handler. */
export function endTreeNow(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
  if (onWindows) {
    spawnSync('taskkill', killing(pid, listNow()), { windowsHide: true, timeout: 5_000 });
    return;
  }
  endTree(pid, 'SIGTERM');
  endTree(pid, 'SIGKILL');
}

/** The first port each owner listens on, from `netstat -ano -p TCP`. */
export function readNetstat(text: string): ReadonlyMap<number, number> {
  const ports = new Map<number, number>();
  for (const line of text.split(/\r?\n/)) {
    // The state column is translated on a localised Windows; the foreign
    // address of a listener is always port 0.
    const match = /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+\S+\s+(\d+)\s*$/.exec(line);
    if (match === null) continue;
    const pid = Number(match[2]);
    if (!ports.has(pid)) ports.set(pid, Number(match[1]));
  }
  return ports;
}

/** The first port each owner listens on, from `ss -Hltnp`. */
export function readSs(text: string): ReadonlyMap<number, number> {
  const ports = new Map<number, number>();
  for (const line of text.split('\n')) {
    const port = /\s\S+:(\d+)\s+\S+:\*/.exec(line);
    if (port === null) continue;
    for (const owner of line.matchAll(/pid=(\d+)/g)) {
      if (!ports.has(Number(owner[1]))) ports.set(Number(owner[1]), Number(port[1]));
    }
  }
  return ports;
}

/** The port this process, or anything it started, is listening on. */
export async function listeningPort(pid: number): Promise<number | null> {
  if (process.platform === 'darwin') {
    const out = await asked('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-g', String(pid), '-Fn'], 4_000);
    const found = /^n.*:(\d{2,5})$/m.exec(out);
    return found === null ? null : Number(found[1]);
  }
  const ports = onWindows
    ? readNetstat(await asked('netstat', ['-ano', '-p', 'TCP'], 5_000))
    : readSs(await asked('ss', ['-Hltnp'], 4_000));
  if (ports.size === 0) return null;
  for (const one of familyOf(pid, await listProcesses())) {
    const port = ports.get(one);
    if (port !== undefined) return port;
  }
  return null;
}
