// Opens every bundle in release/ and checks it is the thing we meant to build.
//
//   node scripts/verify-package.mjs [--dir]
//
// A bad bundle breaks on a stranger's machine in a sentence they cannot act on,
// so what matters is asserted on the real artifacts: the agent runtime and its
// whole tree came along and import, the memory store opens, the terminal's
// native parts are there, and a Mac build carries a valid signature.

import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { promisify } from 'node:util';

import * as asar from '@electron/asar';

import { builtBundles } from './bundles.mjs';
import { root } from './tools.mjs';

const run = promisify(execFile);
const releaseDir = join(root, 'release');
const unpackedOnly = process.argv.includes('--dir');

const PI = '@earendil-works/pi-coding-agent';

const problems = [];
function fault(message) {
  problems.push(message);
  console.error(`  ✗ ${message}`);
}
function pass(message) {
  console.log(`  ✓ ${message}`);
}

const exists = async (path) => (await stat(path).catch(() => null)) !== null;
const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;

async function sizeOf(dir) {
  let total = 0;
  for (const one of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (one.isFile()) total += (await stat(join(one.parentPath, one.name))).size;
  }
  return total;
}

/** Every package reachable from `roots` inside an asar, and anything declared
 *  but not found. Node's own rule: the nearest `node_modules` at or above the
 *  dependent, so a copy hoisted to the top satisfies a nested dependency. */
async function reachableIn(archive, roots) {
  const members = new Set(asar.listPackage(archive).map((one) => one.replaceAll('\\', '/')));
  const manifestAt = (dir) => {
    try {
      // `extractFile` splits on this system's own separator.
      const file = join(...posix.join(dir, 'package.json').split('/').filter(Boolean));
      return JSON.parse(asar.extractFile(archive, file).toString('utf8'));
    } catch {
      return null;
    }
  };

  const found = new Set();
  const missing = new Set();
  const queue = roots.map((name) => ({ name, from: '', required: true }));
  while (queue.length > 0) {
    const { name, from, required } = queue.pop();
    let at = null;
    for (let dir = from; ; ) {
      const candidate = `${dir}/node_modules/${name}`;
      if (members.has(candidate)) {
        at = candidate;
        break;
      }
      if (dir === '') break;
      const cut = dir.lastIndexOf('/node_modules');
      dir = cut === -1 ? '' : dir.slice(0, cut);
    }
    if (at === null) {
      // An optional dependency may be another system's binary.
      if (required) missing.add(name);
      continue;
    }
    if (found.has(at)) continue;
    found.add(at);
    const manifest = manifestAt(at);
    for (const dep of Object.keys(manifest?.dependencies ?? {})) queue.push({ name: dep, from: at, required: true });
    for (const dep of Object.keys(manifest?.optionalDependencies ?? {})) {
      queue.push({ name: dep, from: at, required: false });
    }
  }
  return { found, missing };
}

/** The files the terminal cannot start without. */
function terminalParts({ platform, arch }) {
  const prebuilt = `prebuilds/${platform}-${arch}`;
  if (platform === 'darwin') return { files: [`${prebuilt}/pty.node`], runs: `${prebuilt}/spawn-helper` };
  if (platform === 'win32') {
    return { files: ['conpty.node', 'conpty/conpty.dll', 'conpty/OpenConsole.exe'].map((file) => `${prebuilt}/${file}`) };
  }
  return { files: ['build/Release/pty.node'] };
}

/** Run a line of script with the app's own binary standing in for node. */
async function inside(binary, script) {
  const { stdout } = await run(binary, ['-e', script], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: 60_000,
  });
  return stdout;
}

const moduleAt = (path) => `import(require('node:url').pathToFileURL(${JSON.stringify(path)}).href)`;
const orDie = '.catch((e) => { console.error(e); process.exit(1); })';
const firstLine = (cause) => String(cause).split('\n').slice(0, 2).join(' ');

// A folder left from another system's build is not what was just made.
const bundles = builtBundles().filter((one) => one.platform === process.platform);
if (bundles.length === 0) fault('no unpacked app was found in release/');

for (const bundle of bundles) {
  const { platform, arch, at, resources, binary } = bundle;
  console.log(`\nGraphe for ${platform} ${arch}, ${megabytes(await sizeOf(at))}`);

  const archive = join(resources, 'app.asar');
  const unpacked = join(resources, 'app.asar.unpacked/node_modules');

  const manifest = join(unpacked, PI, 'package.json');
  if (await exists(manifest)) {
    pass(`${PI} ${JSON.parse(await readFile(manifest, 'utf8')).version} is in the bundle`);
    const { found, missing } = await reachableIn(archive, [PI]);
    if (missing.size > 0) fault(`Pi cannot resolve ${[...missing].join(', ')} inside the bundle`);
    else pass(`its dependency tree came with it, ${found.size} packages`);
  } else {
    fault(`${PI} is not in the bundle, so the app cannot think`);
  }

  const terminal = terminalParts(bundle);
  const lost = [];
  for (const file of [...terminal.files, ...(terminal.runs === undefined ? [] : [terminal.runs])]) {
    if (!(await exists(join(unpacked, 'node-pty', file)))) lost.push(file);
  }
  if (lost.length > 0) fault(`the terminal is missing ${lost.join(', ')}`);
  // npm can install the helper without its execute bit, and then no shell opens.
  else if (
    terminal.runs !== undefined &&
    ((await stat(join(unpacked, 'node-pty', terminal.runs))).mode & 0o111) === 0
  ) {
    fault('node-pty spawn-helper is not executable, so the terminal will not start');
  } else pass('the terminal has its native parts');

  for (const needed of ['LICENSE', 'THIRD-PARTY-LICENSES.md', 'THIRD-PARTY-NOTICES.md', 'skills']) {
    if (!(await exists(join(resources, needed)))) fault(`${needed} is missing from the resources`);
  }

  // Apple Silicon kills an unsigned app without a word.
  if (platform === 'darwin' && process.platform === 'darwin') {
    try {
      const verified = await run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', at]);
      const shown = await run('codesign', ['--display', '--verbose=2', at]);
      if (/Signature=adhoc/.test(shown.stderr + verified.stderr)) pass('ad-hoc signed, and the signature verifies');
      else fault('signed, but not ad-hoc: check who signed this before publishing it');
    } catch (cause) {
      fault(`the bundle is not validly signed: ${firstLine(cause)}`);
    }
  }

  if (!bundle.runsHere) continue;

  try {
    const entry = join(archive, 'node_modules', PI, 'dist/index.js');
    const said = await inside(binary, `${moduleAt(entry)}.then((m) => console.log('exports:' + Object.keys(m).length))${orDie}`);
    const count = Number(/exports:(\d+)/.exec(said)?.[1] ?? '0');
    if (count > 10) pass(`the runtime imports inside the bundle, ${count} exports`);
    else fault(`the runtime imported but looks empty, ${count} exports`);
  } catch (cause) {
    fault(`the runtime does not import inside the bundle: ${firstLine(cause)}`);
  }

  try {
    const entry = join(archive, 'node_modules/sql.js/dist/sql-wasm.js');
    const said = await inside(
      binary,
      `${moduleAt(entry)}.then((m) => (m.default ?? m)()).then((SQL) => { const db = new SQL.Database(); db.run('create table t (a)'); console.log('rows:' + db.exec('select count(*) from t')[0].values[0][0]); })${orDie}`,
    );
    if (/rows:0/.test(said)) pass('the memory store opens inside the bundle');
    else fault(`the memory store opened but answered oddly: ${said.trim()}`);
  } catch (cause) {
    fault(`the memory store does not open inside the bundle: ${firstLine(cause)}`);
  }
}

if (!unpackedOnly) {
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const artifacts = (await readdir(releaseDir).catch(() => [])).filter(
    (name) => name.startsWith(`Graphe-${version}-`) && /\.(?:dmg|zip|exe|AppImage|deb)$/.test(name),
  );
  if (artifacts.length === 0) fault('no installer was produced');
  else console.log('\nDistributables');
  for (const name of artifacts.sort()) {
    console.log(`  ${name}, ${megabytes((await stat(join(releaseDir, name))).size)}`);
  }

  // A disk image without the Applications link mounts, looks right and cannot
  // be installed from.
  for (const name of process.platform === 'darwin' ? artifacts.filter((one) => one.endsWith('.dmg')) : []) {
    const mountpoint = join('/tmp', `graphe-verify-${name.replace(/\W+/g, '-')}`);
    try {
      await run('hdiutil', ['attach', join(releaseDir, name), '-nobrowse', '-readonly', '-mountpoint', mountpoint]);
    } catch (cause) {
      fault(`${name} will not mount: ${firstLine(cause)}`);
      continue;
    }
    try {
      const held = await readdir(mountpoint);
      if (!held.includes('Graphe.app')) fault(`${name} does not contain Graphe.app`);
      else if (!held.includes('Applications')) fault(`${name} has no link to /Applications`);
      else pass(`${name} opens onto Graphe.app and a link to /Applications`);
    } finally {
      await run('hdiutil', ['detach', mountpoint, '-quiet']).catch(() => {});
    }
  }
}

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s). This build should not be released.`);
  process.exit(1);
}
console.log('\nThe bundle is what it claims to be.');
