// Builds an installable Graphe for the system it runs on.
//
//   node scripts/package-app.mjs            what a release needs from this system
//   node scripts/package-app.mjs --quick    one installer, this architecture
//   node scripts/package-app.mjs --dir      the unpacked app only
//
// electron-builder packages whatever is on disk, so everything is rebuilt first
// and the finished bundle is opened and checked afterwards.

import { execFile, spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { root, tool } from './tools.mjs';

const run = promisify(execFile);
const args = process.argv.slice(2);
const unpackedOnly = args.includes('--dir');
const quick = args.includes('--quick');

function step(name, [command, argv], env = {}) {
  return new Promise((done, fail) => {
    console.log(`\n→ ${name}`);
    const child = spawn(command, argv, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
    child.on('error', fail);
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${name} failed (exit ${code})`))));
  });
}

const script = (file) => [process.execPath, [join('scripts', file)]];

await step('type-checking', tool('tsc', ['--noEmit'], 'typescript'));
await step('building the window', tool('vite', ['build']));
await step('building the shell', script('build-electron.mjs'));
await step('collecting licences', script('third-party-licenses.mjs'));

/** Disk images an interrupted macOS build left attached; hdiutil cannot resize
 *  one that still is. Only ours: release/ and electron-builder's temporary one. */
async function letGoOfOldImages() {
  const { stdout } = await run('hdiutil', ['info']).catch(() => ({ stdout: '' }));
  const temp = realpathSync(tmpdir());
  let image = null;
  for (const line of stdout.split('\n')) {
    const named = /^image-path\s*:\s*(.*)$/.exec(line.trim());
    if (named) {
      image = resolve(named[1].trim());
      continue;
    }
    const device = /^(\/dev\/disk\d+)\s/.exec(line)?.[1];
    if (device === undefined || image === null) continue;
    const ours =
      image.startsWith(join(root, 'release')) ||
      (image.startsWith(`${temp}/`) && /\/t-[A-Za-z0-9]+\/\d+\.dmg$/.test(image));
    if (ours) await run('hdiutil', ['detach', device, '-force']).catch(() => undefined);
    image = null;
  }
}

/** One architecture per call. node-pty has no prebuilt Linux binary, so a Linux
 *  build can only carry the one compiled for the machine it runs on. */
const system = { darwin: '--mac', win32: '--win', linux: '--linux' }[process.platform];
const here = `--${process.arch}`;
const QUICK = { darwin: ['-c.mac.target=dmg'], win32: ['-c.win.target=nsis'], linux: ['-c.linux.target=AppImage'] };

const targets = unpackedOnly
  ? [['--dir', here]]
  : quick
    ? [[here, ...QUICK[process.platform]]]
    : process.platform === 'linux'
      ? [[here]]
      : [['--arm64'], ['--x64']];

/** hdiutil answers "resource temporarily unavailable" about one run in three,
 *  with nothing wrong with the build, so macOS gets a second and third go. */
async function packageOne(target) {
  const tries = process.platform === 'darwin' ? 3 : 1;
  for (let attempt = 1; ; attempt += 1) {
    if (process.platform === 'darwin') await letGoOfOldImages();
    try {
      await step(
        `packaging ${target.join(' ')}`,
        tool('electron-builder', [system, ...target, '--publish', 'never']),
        // Never sign with whatever certificate happens to be on this machine.
        { CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
      );
      return;
    } catch (cause) {
      if (attempt >= tries) throw cause;
      await new Promise((wake) => setTimeout(wake, 4000));
    }
  }
}

for (const target of targets) await packageOne(target);
await step('verifying', [process.execPath, [join('scripts', 'verify-package.mjs'), ...(unpackedOnly ? ['--dir'] : [])]]);

console.log('\nDone. Artifacts are in release/. Next steps: RELEASING.md');
