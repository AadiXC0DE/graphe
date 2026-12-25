/** The boundary the computer itself holds around anything we spawn.
 *
 *  Three claims, and they fail differently. The rules are text, so they are
 *  read here and checked line by line. Whether this machine can hold them is a
 *  fact about the machine, so it is proved by trying to escape rather than by
 *  a clean exit code. And a boundary that could not be applied has to arrive as
 *  something a caller cannot use by accident and cannot fail to notice — that
 *  last one is the whole point of the feature, so most of this file is about it.
 */

import { execFile } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { mkdtemp, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { boundaryHere, hold, lastHeld, lookAgain } from '../src/agent/sandbox';
import {
  bubblewrapArgs,
  privatePlaces,
  programFolder,
  readablePlaces,
  seatbeltProfile,
  usableFolder,
  type Bounds,
} from '../src/agent/sandbox/profile';
import { boundaryNote } from '../src/agent/pi/tools';

const PROJECT = '/Users/mira/Projects/portfolio';

function bounds(over: Partial<Bounds> = {}): Bounds {
  return { writable: [PROJECT], reach: 'nothing', private: ['/Users/mira/.ssh'], ...over };
}

const made: string[] = [];

async function newFolder(): Promise<string> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'graphe-bound-')));
  made.push(folder);
  return folder;
}

afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

function run(command: string, args: readonly string[]): Promise<number> {
  return new Promise((done) => {
    execFile(command, [...args], { timeout: 20_000 }, (problem) => done(problem === null ? 0 : 1));
  });
}

/* ========================================================================== */
/* The rules, as text                                                          */
/* ========================================================================== */

describe('what the rules say', () => {
  it('refuses everything it has not allowed', () => {
    const { text } = seatbeltProfile(bounds());
    expect(text.startsWith('(version 1)\n(deny default)')).toBe(true);
  });

  it('binds writing to the folders it was given and nowhere else', () => {
    const { text, params } = seatbeltProfile(bounds({ writable: [PROJECT, '/Users/mira/copies/one'] }));
    expect(params).toContainEqual(['WRITE0', PROJECT]);
    expect(params).toContainEqual(['WRITE1', '/Users/mira/copies/one']);
    const write = text.split('\n').find((line) => line.startsWith('(allow file-write*')) ?? '';
    expect(write).toContain('(subpath (param "WRITE0"))');
    expect(write).toContain('(subpath (param "WRITE1"))');
    // Only the harmless devices come free with it.
    expect(write).not.toContain('/Users');
    expect(text).not.toContain('(allow file-write* (subpath "/"))');
  });

  it('never lets a folder name become a rule', () => {
    const nasty = '/Users/mira/proj") (allow file-write* (subpath "/tmp';
    const { text, params } = seatbeltProfile(bounds({ writable: [nasty] }));
    expect(params).toContainEqual(['WRITE0', nasty]);
    expect(text).not.toContain(nasty);
    expect(text.match(/allow file-write\*/g)).toHaveLength(1);
  });

  it('shuts the disk to reading before it opens anything', () => {
    const { text } = seatbeltProfile(bounds());
    const lines = text.split('\n');
    const shut = lines.findIndex((line) => line === '(deny file-read* (subpath "/"))');
    const system = lines.findIndex((line) => line.includes('(subpath "/usr/lib")'));
    expect(shut).toBeGreaterThan(-1);
    // Last rule wins in this language, so the order is the whole meaning.
    expect(system).toBeGreaterThan(shut);
    // The disk is shut, not the whole idea of a name: a folder cannot be walked
    // into without its own entry.
    expect(lines.indexOf('(allow file-read-metadata)')).toBeGreaterThan(shut);
  });

  it('opens the folder it was given, and no other folder of theirs', () => {
    const { text, params } = seatbeltProfile(bounds());
    expect(params).toContainEqual(['READ0', PROJECT]);
    const reads = text.split('\n').filter((line) => line.startsWith('(allow file-read*'));
    expect(reads.join(' ')).toContain('(subpath (param "READ0"))');
    // Nowhere in the rules is a home folder opened whole.
    expect(text).not.toContain('(subpath "/Users/mira")');
    expect(text).not.toContain('(allow file-read*)');
  });

  it('lets a run name extra folders without opening the rest', () => {
    const { params } = seatbeltProfile(bounds({ readable: ['/Users/mira/reference'] }));
    expect(params).toContainEqual(['READ1', '/Users/mira/reference']);
  });

  it('turns down the places keys live, after the reading it allows', () => {
    const { text } = seatbeltProfile(bounds());
    const lines = text.split('\n');
    const reading = lines.findIndex((line) => line.startsWith('(allow file-read* (subpath (param "READ0")'));
    const refusing = lines.findIndex((line) => line.startsWith('(deny file-read* (subpath (param "PRIVATE0")'));
    expect(reading).toBeGreaterThan(-1);
    expect(refusing).toBeGreaterThan(reading);
    expect(text).toContain(String.raw`(deny file-read* (regex #"/\.env($|\.)"))`);
    expect(text).toContain('pem|key');
  });

  it('knows where the other coding tools keep their logins', () => {
    const places = privatePlaces('/Users/mira');
    expect(places).toContain('/Users/mira/.codex');
    expect(places).toContain('/Users/mira/.local/share/opencode');
  });

  it('keeps the runtimes readable and the rest of home shut', () => {
    const places = readablePlaces('/Users/mira');
    expect(places).toContain('/Users/mira/.nvm');
    expect(places).toContain('/Users/mira/.gitconfig');
    expect(places).not.toContain('/Users/mira');
    expect(places.some((place) => place.startsWith('/Users/mira/Desktop'))).toBe(false);
  });

  it('never names the root as the folder the program lives in', () => {
    expect(programFolder('/bin/node')).toBe('/bin');
    expect(programFolder('/usr/local/bin/node')).toBe('/usr/local');
    expect(programFolder('/node')).toBe(null);
  });

  it('still opens the certificates a secure address is checked against', () => {
    const lines = seatbeltProfile(bounds()).text.split('\n');
    const byName = lines.findIndex((line) => line.includes('pem|key'));
    const certificates = lines.findIndex((line) => line.startsWith('(allow file-read* (regex #"/(cacert'));
    const places = lines.findIndex((line) => line.startsWith('(deny file-read* (subpath (param "PRIVATE0")'));
    // Named like a key, public as anything, and nothing reaches an https
    // address without them.
    expect(certificates).toBeGreaterThan(byName);
    // A key kept in one of the private folders is still refused, whatever it is
    // called — so those come last.
    expect(places).toBeGreaterThan(certificates);
  });

  it('knows where keys live without being told', () => {
    const places = privatePlaces('/Users/mira');
    expect(places).toContain('/Users/mira/.ssh');
    expect(places).toContain('/Users/mira/.aws');
    expect(places).toContain('/Users/mira/Library/Keychains');
  });

  it('lets nothing out unless asked, and then only secure addresses', () => {
    expect(seatbeltProfile(bounds({ reach: 'nothing' })).text).not.toContain('network-outbound');
    const open = seatbeltProfile(bounds({ reach: 'secure' })).text;
    expect(open).toContain('(allow network-outbound (remote tcp "*:443") (remote unix-socket))');
    expect(open).not.toContain('*:*');
    expect(open).not.toContain('network-inbound');
    expect(open).not.toContain('network-bind');
  });

  it('will not name a folder it cannot make sense of', () => {
    expect(usableFolder('relative/thing')).toBe(null);
    expect(usableFolder('')).toBe(null);
    expect(usableFolder('/Users/mira/pro ject')).toBe(null);
    expect(usableFolder('/Users/mira/project/')).toBe('/Users/mira/project');
  });

  it('drops a folder it cannot name rather than binding something else', () => {
    const { text, params } = seatbeltProfile(bounds({ writable: ['nonsense'] }));
    expect(params.some(([name]) => name.startsWith('WRITE'))).toBe(false);
    expect(text).not.toContain('WRITE0');
    // Nothing writable is the safe direction: work fails, nothing escapes.
    expect(text).toContain('(allow file-write* (literal "/dev/null")');
  });
});

describe('the same rules on Linux', () => {
  it('reads the system, writes only its folder, and drops the network', () => {
    const args = bubblewrapArgs(bounds(), '/bin/echo', ['hello'], {
      home: '/Users/mira',
      at: () => 'folder',
      keysIn: () => [],
    });
    expect(args.join(' ')).toContain('--ro-bind / /');
    expect(args.join(' ')).toContain(`--bind ${PROJECT} ${PROJECT}`);
    expect(args).toContain('--unshare-net');
    expect(args.join(' ')).toContain('--tmpfs /Users/mira/.ssh');
    expect(args.slice(args.indexOf('--'))).toEqual(['--', '/bin/echo', 'hello']);
  });

  it('keeps the network when the work needs it', () => {
    expect(bubblewrapArgs(bounds({ reach: 'secure' }), '/bin/echo', [])).not.toContain('--unshare-net');
  });
});

/* ========================================================================== */
/* Whether this machine holds them                                             */
/* ========================================================================== */

describe('what this machine can do', () => {
  it('answers the same way twice', async () => {
    const first = await boundaryHere();
    const second = await boundaryHere();
    expect(second).toBe(first);
  });

  it('holds a command inside a folder, or says why not', async () => {
    lookAgain();
    const folder = await newFolder();
    const bound = await hold('/bin/sh', ['-c', 'true'], { writable: [folder], reach: 'nothing' });
    const look = await boundaryHere();
    expect(bound.held).toBe(look.ok);
    if (bound.held) {
      expect(bound.args).toContain('/bin/sh');
      // The kernel matches real paths, so the folder is resolved before it is
      // named — a temporary folder on macOS is reached through a shortcut.
      expect(bound.args.join(' ')).toContain(folder);
    } else {
      expect(bound.sentence.length).toBeGreaterThan(20);
    }
    expect(lastHeld()).toEqual(bound);
  });
});

/* ========================================================================== */
/* A failure that cannot be swallowed                                          */
/* ========================================================================== */

describe('when it cannot be applied', () => {
  it('hands back no command at all, so running anyway has to be written down', async () => {
    process.env['GRAPHE_SANDBOX'] = 'off';
    try {
      const bound = await hold('/bin/sh', ['-c', 'true'], { writable: ['/'], reach: 'nothing' });
      expect(bound.held).toBe(false);
      if (bound.held) return;
      expect(bound.why).toBe('turned-off');
      expect('command' in bound).toBe(false);
      expect('args' in bound).toBe(false);
      expect(bound.sentence).toContain('Guard');
    } finally {
      delete process.env['GRAPHE_SANDBOX'];
    }
  });

  it('says so in words a person can read, never in machinery', async () => {
    process.env['GRAPHE_SANDBOX'] = 'off';
    try {
      const bound = await hold('/bin/sh', [], { writable: ['/'], reach: 'nothing' });
      if (bound.held) return;
      for (const word of ['sandbox', 'seatbelt', 'bubblewrap', 'kernel', 'syscall', 'profile']) {
        expect(bound.sentence.toLowerCase()).not.toContain(word);
      }
      // The machinery still exists, for the log and for "Show me".
      expect(bound.detail).toContain('GRAPHE_SANDBOX');
    } finally {
      delete process.env['GRAPHE_SANDBOX'];
    }
  });

  it.skipIf(process.platform === 'win32')('refuses to pretend when there is nowhere to bind', async () => {
    const bound = await hold('/bin/sh', [], { writable: ['/no/such/folder/anywhere'], reach: 'nothing' });
    expect(bound.held).toBe(false);
    if (bound.held) return;
    expect(bound.why).toBe('nowhere-to-bind');
  });

  it('tells the person alongside the answer, however the run went', () => {
    expect(boundaryNote({ asked: true, observed: true, because: null })).toBe(null);
    expect(boundaryNote({ asked: false, observed: true, because: 'ignored' })).toBe(null);

    const missing = boundaryNote({ asked: false, observed: false, because: 'Only the Guard is watching.' });
    expect(missing).toBe('Only the Guard is watching.');

    // The case a clean start hides: we asked, it started, and it was never held.
    const broken = boundaryNote({ asked: true, observed: false, because: null });
    expect(broken).not.toBe(null);
    expect(broken).toContain('only the Guard');
  });
});

/* ========================================================================== */
/* The proof: an escape that is actually refused                               */
/* ========================================================================== */

describe('a real refusal', () => {
  it('will not let a bound command write outside its folder', async () => {
    lookAgain();
    const look = await boundaryHere();
    if (!look.ok) {
      // Nothing to prove on a machine with no boundary; the reason is the test.
      expect(look.why).toMatch(/no-boundary-here|piece-missing|not-holding/);
      return;
    }

    const folder = await newFolder();
    const outside = join(homedir(), `.graphe-boundary-proof-${String(process.pid)}`);
    rmSync(outside, { force: true });

    const escape = await hold('/bin/sh', ['-c', ': > "$0"', outside], {
      writable: [folder],
      reach: 'nothing',
    });
    expect(escape.held).toBe(true);
    if (!escape.held) return;
    expect(await run(escape.command, escape.args)).not.toBe(0);
    expect(existsSync(outside)).toBe(false);

    const inside = join(folder, 'allowed.txt');
    const ordinary = await hold('/bin/sh', ['-c', ': > "$0"', inside], {
      writable: [folder],
      reach: 'nothing',
    });
    if (!ordinary.held) return;
    expect(await run(ordinary.command, ordinary.args)).toBe(0);
    expect(existsSync(inside)).toBe(true);
  }, 60_000);
});
