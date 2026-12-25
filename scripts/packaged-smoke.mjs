// Starts the packaged app the way a stranger's machine would.
//
//   node scripts/packaged-smoke.mjs [--without-git] [--keep]
//
// `verify-package.mjs` reads the bundle; this runs it, on a home and a profile
// that are thrown away afterwards and a PATH holding nothing but the system's
// own folders. It opens a project and types into the terminal, because no
// reading of a bundle can say whether its native parts load.
//
// `--without-git` puts a `git` that fails in front of the real one and asserts
// the window says so. Not on Windows, where a script cannot stand in for one.

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { _electron as electron } from 'playwright';

import { builtBundles } from './bundles.mjs';
import { root } from './tools.mjs';

const PI = '@earendil-works/pi-coding-agent';
const WINDOWS = process.platform === 'win32';
const keep = process.argv.includes('--keep');
const withoutGit = process.argv.includes('--without-git') && !WINDOWS;

const problems = [];
const pass = (says) => console.log(`  ✓ ${says}`);
// An annotation is the part of a failed run anybody can read without signing in.
const annotate = (says) => process.env.GITHUB_ACTIONS && console.log(`::error::${says}`);
const note = (says) => {
  console.log(`  note: ${says}`);
  annotate(says);
};
function fault(says) {
  problems.push(says);
  console.log(`  ✗ ${says}`);
  annotate(says);
}

const bundle = builtBundles().find((one) => one.runsHere);
if (bundle === undefined) {
  console.error('\nNothing in release/ runs on this machine. Build it first: npm run package -- --dir\n');
  process.exit(1);
}
console.log(`\n${bundle.binary}\n`);

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'graphe-packaged-')));
const profile = join(home, 'profile');
const project = join(home, 'a folder to work in');

mkdirSync(project, { recursive: true });
mkdirSync(profile, { recursive: true });
// Every Windows account has these two, and Chromium will not start without them.
if (WINDOWS) for (const name of ['Roaming', 'Local']) mkdirSync(join(home, 'AppData', name), { recursive: true });
writeFileSync(join(project, 'README.md'), '# a folder to work in\n');
for (const args of [
  ['-c', 'init.defaultBranch=main', 'init', '-q'],
  ['add', '-A'],
  ['-c', 'user.email=smoke@example.invalid', '-c', 'user.name=smoke', 'commit', '-qm', 'first'],
]) {
  spawnSync('git', args, { cwd: project });
}
// Remembered as the last project, so there is a row to press.
writeFileSync(
  join(profile, 'projects.json'),
  JSON.stringify({
    version: 1,
    projects: [{ path: project, name: 'a folder to work in', lastOpenedAt: Date.now(), lastSpend: null }],
  }),
);

/** What this system gives an app started from its launcher, and no more. */
function environment() {
  const mine = { GRAPHE_PROFILE: profile, PI_CODING_AGENT_DIR: join(profile, 'agent') };
  if (WINDOWS) {
    const system = process.env.SystemRoot ?? 'C:\\Windows';
    const kept = ['SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'windir'];
    return {
      ...Object.fromEntries(kept.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
      PATH: [join(system, 'System32'), system, join(system, 'System32', 'WindowsPowerShell', 'v1.0')].join(delimiter),
      USERPROFILE: home,
      APPDATA: join(home, 'AppData', 'Roaming'),
      LOCALAPPDATA: join(home, 'AppData', 'Local'),
      TEMP: tmpdir(),
      TMP: tmpdir(),
      ...mine,
    };
  }
  let path = '/usr/bin:/bin';
  if (withoutGit) {
    const shim = join(home, 'no-git');
    mkdirSync(shim);
    writeFileSync(join(shim, 'git'), '#!/bin/sh\nexit 127\n');
    chmodSync(join(shim, 'git'), 0o755);
    path = `${shim}:${path}`;
  }
  const display = ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];
  return {
    ...Object.fromEntries(display.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
    PATH: path,
    HOME: home,
    TMPDIR: tmpdir(),
    SHELL: '/bin/sh',
    LANG: 'en_US.UTF-8',
    ...mine,
  };
}

const app = await electron.launch({
  executablePath: bundle.binary,
  args: [`--profile=${profile}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  cwd: home,
  env: environment(),
  timeout: 60_000,
});

try {
  const window = await app.firstWindow({ timeout: 60_000 });
  await window.waitForLoadState('domcontentloaded');

  const said = await app.evaluate(({ app: running }) => ({
    packaged: running.isPackaged,
    where: running.getAppPath(),
  }));
  if (said.packaged) pass(`the packaged app is running, from ${said.where}`);
  else fault('the app is running unpackaged, so this proves nothing about the bundle');

  if (withoutGit) {
    const shown = window.getByText('does not have git', { exact: false }).first();
    if (await shown.waitFor({ timeout: 20_000 }).then(() => true, () => false)) pass('the window says git is missing');
    else fault('git does not work here and the window never says so');
  }

  await window.locator('.pickerrow__open').first().click({ timeout: 60_000 });
  await window.locator('.composer__input').first().waitFor({ timeout: 60_000 });
  const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((one) => one.isVisible()));
  if (visible) pass('its window is visible and a project opens');
  else fault('it has no visible window');

  await window.getByRole('button', { name: 'Commands and terminal' }).click();
  await window.locator('.commands__tab', { hasText: 'Terminal' }).first().click({ timeout: 30_000 });
  // Drawn only once there is a process to type at.
  await window.locator('.termpane__where').waitFor({ timeout: 30_000 });
  // A first PowerShell on a new account is slow to its prompt, and what is
  // typed before that can be lost.
  const pane = () => window.locator('.termpane .xterm-rows').innerText().catch(() => '');
  const patience = Date.now() + 90_000;
  for (let was = null, now = ''; (now === '' || now !== was) && Date.now() < patience; ) {
    was = now;
    await window.waitForTimeout(750);
    now = (await pane()).trim();
  }
  await window.locator('.termpane .xterm-helper-textarea').focus();
  await window.keyboard.type('echo graphe-pty-ok\n');
  // Twice: the first is the shell echoing what was typed.
  const ran = await window
    .waitForFunction(
      () => (document.querySelector('.termpane .xterm-rows')?.textContent ?? '').split('graphe-pty-ok').length > 2,
      undefined,
      { timeout: 60_000 },
    )
    .then(() => true, () => false);
  if (ran) pass('a real shell answers in the terminal');
  else {
    fault('the terminal never ran a command');
    note(`the pane says: ${(await window.locator('.termpane').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
  if (keep) await window.screenshot({ path: join(home, 'window.png') });
} catch (cause) {
  fault(String(cause?.message ?? cause).split('\n').slice(0, 3).join(' '));
} finally {
  await app.close().catch(() => undefined);
}

const logFile = join(profile, 'logs', 'graphe.log');
const lines = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : [];
const started = lines.find((one) => /^\S+ info\s+started /.test(one));
const pinned = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies[PI].replace(/^\D*/, '');
const runtime = /\sruntime=(\S*)/.exec(started ?? '')?.[1];
if (runtime === pinned) pass(`it loaded the pinned runtime, ${pinned}`);
else fault(`package.json pins runtime ${pinned}, the log says ${runtime ?? 'nothing'}`);

for (const file of ['workspaces.json']) {
  if (existsSync(join(profile, file))) pass(`${file} was written to the profile`);
  else fault(`no ${file} in the profile`);
}
const errors = lines.filter((one) => /^\S+ error /.test(one));
if (errors.length === 0) pass('the log has no errors');
else fault(`the log has ${String(errors.length)} errors, the first: ${errors[0]}`);
if (existsSync(join(home, '.pi'))) fault('something was written outside the profile, in ~/.pi');

if (problems.length > 0) {
  console.error(`\n${String(problems.length)} problem(s). Left at ${home} to look at.`);
  process.exit(1);
}
console.log('\nThe packaged app starts and works on a machine with nothing on it.');
if (keep) console.log(`Left at ${home}`);
else rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
