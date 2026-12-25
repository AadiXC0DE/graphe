/** The one place that knows which system this is.
 *
 * What can be decided from text is tested for every system on every system;
 * what has to start something is tested on the one it is running on.
 */

import { execFile, execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { isWithin, usualPlaces } from '../src/platform/path';
import {
  endTree,
  endTreeNow,
  familyOf,
  listProcesses,
  listeningPort,
  readNetstat,
  readProcesses,
  readSs,
  rejoin,
} from '../src/platform/processes';
import { lineShell, startable, whereIs } from '../src/platform/program';
import { runHelper, runLine } from '../src/share/run';
import { whichServersAreStray } from '../src/work/strays';
import { NODE, windows } from './helpers/system';

const folder = mkdtempSync(join(tmpdir(), 'graphe platform '));
afterAll(() => rm(folder, { recursive: true, force: true, maxRetries: 40, retryDelay: 100 }));

describe('where a path is', () => {
  it('is inside a folder only when it really is', () => {
    const root = join(folder, 'site');
    expect(isWithin(root, root)).toBe(true);
    expect(isWithin(root, join(root, 'src', 'a.ts'))).toBe(true);
    expect(isWithin(root, join(root, '..config'))).toBe(true);
    expect(isWithin(root, join(folder, 'site-2', 'a.ts'))).toBe(false);
    expect(isWithin(root, folder)).toBe(false);
  });

  it('knows where each system keeps programs', () => {
    expect(usualPlaces('darwin', '/Users/me', {})).toContain('/opt/homebrew/bin');
    expect(usualPlaces('linux', '/home/me', {})).toContain('/snap/bin');
    const onWindows = usualPlaces('win32', 'C:\\Users\\me', { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' });
    expect(onWindows).toContain(join('C:\\Users\\me\\AppData\\Roaming', 'npm'));
    expect(onWindows.some((one) => one.startsWith('/opt'))).toBe(false);
  });
});

describe('what is running', () => {
  it('reads a list whichever system wrote it, and skips what it cannot', () => {
    const said = '  10 1 /sbin/launchd -x\r\n20 10 \n  nonsense\n0 0 [System Process]\n30 20 node a b';
    expect(readProcesses(said)).toEqual([
      { pid: 10, ppid: 1, command: '/sbin/launchd -x' },
      { pid: 20, ppid: 10, command: '' },
      { pid: 30, ppid: 20, command: 'node a b' },
    ]);
  });

  it('finds a whole family, and is not lost in a circle', () => {
    const all = readProcesses('10 1 a\n20 10 b\n30 20 c\n40 1 d\n10 30 e');
    expect(familyOf(10, all)).toEqual([10, 20, 30]);
    expect(familyOf(99, all)).toEqual([99]);
  });

  it('reads who is listening, in any language Windows speaks', () => {
    const said = [
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1284',
      '  TCP    127.0.0.1:5173         0.0.0.0:0              ABHÖREN         4242',
      '  TCP    127.0.0.1:52000        127.0.0.1:5173         ESTABLISHED     5000',
      '  TCP    [::1]:3000             [::]:0                 LISTENING       77',
    ].join('\r\n');
    expect([...readNetstat(said)]).toEqual([[1284, 135], [4242, 5173], [77, 3000]]);
  });

  it('reads the same from Linux', () => {
    const said =
      'LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=4242,fd=20))\n' +
      'LISTEN 0 128 [::]:22 [::]:* users:(("sshd",pid=9,fd=4),("sshd",pid=8,fd=4))';
    expect([...readSs(said)]).toEqual([[4242, 5173], [9, 22], [8, 22]]);
  });

  it('finds a server whose own parent went away with the app', () => {
    const running = readProcesses('501 400 bash -c npm run dev\n502 501 node vite\n600 400 bash -c other');
    expect(whichServersAreStray([{ pid: 400, command: 'npm run dev' }], running)).toEqual([501]);
    // The number belongs to somebody else now.
    expect(whichServersAreStray([{ pid: 400, command: 'npm run dev' }], [...running, { pid: 400, ppid: 1, command: 'mail' }])).toEqual([]);
  });
});

describe('starting something', () => {
  it('finds a program on the path, and says null rather than guessing', () => {
    expect(whereIs('git')).not.toBeNull();
    expect(whereIs('no-such-program-anywhere')).toBeNull();
  });

  it('hands every argument over exactly as it was given', async () => {
    const script = join(folder, windows ? 'say it.cmd' : 'say it');
    writeFileSync(join(folder, 'say.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)))');
    writeFileSync(
      script,
      windows
        ? `@"${process.execPath}" "%~dp0say.mjs" %*\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/say.mjs" "$@"\n`,
      { mode: 0o755 },
    );
    const given = ['plain', 'two words', '"quoted"', 'a&b|c>d<e', '^caret^', '%PATH%', 'C:\\dir\\', '!bang!', '(x)', ''];
    const start = startable(script, given);
    const said = await new Promise<string>((resolve, reject) => {
      execFile(start.command, start.args, { ...start.extra }, (bad, out) => (bad === null ? resolve(out) : reject(bad)));
    });
    expect(JSON.parse(said)).toEqual(given);
  });

  it('runs npm, which is not a program on Windows', async () => {
    const ran = await runHelper('npm', ['--version'], { folder });
    expect(ran.code).toBe(0);
    expect(ran.out.trim()).toMatch(/^\d+\./);
  }, 60_000);

  it('runs a line the way a project writes one', async () => {
    const ran = await runLine(`${NODE} -e "console.log(6*7)" && echo done`, { folder });
    expect(ran.said).toMatch(/42[\s\S]*done/);
    expect((await runLine('exit 3', { folder })).code).toBe(3);
  });
});

describe('ending something', () => {
  it('takes what it started with it, and knows the port while it is up', async () => {
    writeFileSync(
      join(folder, 'server.mjs'),
      "import { createServer } from 'node:http';\n" +
        "const s = createServer((_q, r) => r.end()).listen(0, '127.0.0.1', () => console.log(process.pid, s.address().port));\n",
    );
    const line = lineShell(`${NODE} server.mjs; echo over`);
    const child = spawn(line.command, line.args, {
      ...line.extra,
      cwd: folder,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      detached: !windows,
    });
    const [server, port] = await new Promise<number[]>((resolve) => {
      child.stdout.once('data', (said: Buffer) => resolve(said.toString().trim().split(' ').map(Number)));
    });
    expect(server).not.toBe(child.pid);
    expect(familyOf(child.pid!, await listProcesses())).toContain(server);
    expect(await listeningPort(child.pid!)).toBe(port);

    endTree({ pid: child.pid!, since: null });
    await vi.waitFor(() => expect(() => process.kill(server!, 0)).toThrow(), { timeout: 5_000 });
  }, 60_000);

  it('never touches this process, or anything that is not a number', () => {
    for (const pid of [0, 1, -1, Number.NaN, process.pid]) endTree({ pid, since: null });
    expect(true).toBe(true);
  });
});

describe('what a Windows shell leaves behind', () => {
  it('gives a program back the parent its shell stopped being', () => {
    const all = [
      { pid: 10, ppid: 1, command: 'bash -c' },
      { pid: 30, ppid: 20, command: 'npm run dev' },
      { pid: 40, ppid: 30, command: 'node server.mjs' },
    ];
    const table = [
      '      PID    PPID    PGID     WINPID   TTY         UID    STIME COMMAND',
      '      501       1     501         10  ?         197609 08:34:09 /usr/bin/bash',
      '      502     501     501         30  ?         197609 08:34:10 /usr/bin/bash',
    ].join('\n');
    expect(familyOf(10, all)).toEqual([10]);
    expect(familyOf(10, rejoin(all, table))).toEqual([10, 30, 40]);
    // One whose parent is still here keeps it.
    expect(rejoin(all, table)[2]).toEqual(all[2]);
  });

  it.runIf(process.platform === 'win32')('ends a server a package script started, not only the shell', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'graphe-tree-'));
    const name = `server-${String(process.pid)}.mjs`;
    writeFileSync(join(folder, name), "import { createServer } from 'node:http'; createServer(() => {}).listen(0);");
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'x', scripts: { dev: `node ${name}` } }));
    const start = lineShell('npm run dev');
    const child = spawn(start.command, start.args, { ...start.extra, cwd: folder, stdio: 'ignore' });
    const running = async (): Promise<boolean> =>
      (await listProcesses()).some((one) => one.command.startsWith('node') && one.command.includes(name));

    await vi.waitFor(async () => expect(await running()).toBe(true), { timeout: 20_000, interval: 300 });
    endTreeNow({ pid: child.pid as number, since: null });
    await vi.waitFor(async () => expect(await running()).toBe(false), { timeout: 30_000, interval: 300 });
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 60_000);

  it.runIf(process.platform === 'win32')('ends what a program left behind, and nothing older that had its id', async () => {
    // A parent that starts one and goes, so the child names an id nothing has.
    const starts =
      "const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' }); c.unref(); console.log(c.pid, process.pid);";
    const orphan = (): { child: number; parent: number } => {
      const [child, parent] = execFileSync(process.execPath, ['-e', starts], { encoding: 'utf8' }).split(' ').map(Number);
      return { child: child as number, parent: parent as number };
    };
    const before = Date.now();
    const [left, older] = [orphan(), orphan()];
    const here = (pid: number): boolean => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    try {
      // Named twice, as a server that is in two registers is.
      const ours = { pid: left.parent, since: before };
      endTreeNow(ours, ours, { pid: older.parent, since: Date.now() + 5_000 });
      await vi.waitFor(() => expect(here(left.child)).toBe(false), { timeout: 30_000, interval: 200 });
      expect(here(older.child)).toBe(true);
    } finally {
      for (const pid of [left.child, older.child]) if (here(pid)) process.kill(pid);
    }
  }, 60_000);

  it.runIf(process.platform === 'win32')('leaves a program alone that has the id of one started long before it', async () => {
    const start = (): ReturnType<typeof spawn> =>
      spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true });
    const [ours, stranger] = [start(), start()];
    const gone = new Promise((done) => ours.once('exit', done));
    try {
      endTreeNow(
        { pid: stranger.pid as number, since: Date.now() - 3_600_000 },
        { pid: ours.pid as number, since: Date.now() },
      );
      await gone;
      expect(stranger.exitCode).toBeNull();
    } finally {
      stranger.kill();
    }
  }, 60_000);
});

describe('a helper that leaves something running', () => {
  it('still answers when its time is up, though its output is held open', async () => {
    const script =
      "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { detached: true, stdio: 'inherit' }).unref()";
    const began = Date.now();
    await runHelper(process.execPath, ['-e', script], { folder: tmpdir(), patience: 2_000 });
    expect(Date.now() - began).toBeLessThan(15_000);
  }, 60_000);
});
