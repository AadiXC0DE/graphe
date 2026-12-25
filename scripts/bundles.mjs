/** Where electron-builder leaves an unpacked app, on each system. */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { root } from './tools.mjs';

const LAYOUTS = [
  { platform: 'darwin', arch: 'x64', dir: 'mac' },
  { platform: 'darwin', arch: 'arm64', dir: 'mac-arm64' },
  { platform: 'win32', arch: 'x64', dir: 'win-unpacked' },
  { platform: 'win32', arch: 'arm64', dir: 'win-arm64-unpacked' },
  { platform: 'linux', arch: 'x64', dir: 'linux-unpacked' },
  { platform: 'linux', arch: 'arm64', dir: 'linux-arm64-unpacked' },
];

/** Every bundle in release/, with the paths a check needs. */
export function builtBundles() {
  return LAYOUTS.map(({ platform, arch, dir }) => {
    const out = join(root, 'release', dir);
    const mac = platform === 'darwin';
    const at = mac ? join(out, 'Graphe.app') : out;
    return {
      platform,
      arch,
      at,
      resources: mac ? join(at, 'Contents/Resources') : join(at, 'resources'),
      binary: mac
        ? join(at, 'Contents/MacOS/Graphe')
        : join(at, platform === 'win32' ? 'Graphe.exe' : 'graphe'),
      runsHere: platform === process.platform && arch === process.arch,
    };
  }).filter((one) => existsSync(one.binary));
}
