// What travels inside a shipped Graphe, and what does not.
//
// The window and the shell are both bundled — Vite writes dist/, esbuild writes
// dist-electron/ — so almost every dependency is already inside those bundles by
// the time anything is packaged. electron-builder does not know that. Left to
// itself it copies the whole production dependency tree in as well, and the app
// ships two of everything: react-icons twice, mermaid twice, shiki twice.
//
// A handful of packages genuinely cannot be bundled and must arrive as files:
// the ones scripts/build-electron.mjs leaves external. Those, and the tree under
// them, are the list. Everything else is dropped from the bundle, not from the
// app — the code is still there, compiled in.
//
// This is computed rather than written down because Pi's dependencies change
// with every release of it, and a hand-kept list would be wrong within a month
// and wrong silently.

import { readdir, readFile, realpath, rm } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './tools.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

/** What the shell leaves for the runtime to resolve, rather than bundling.
 *
 *  esbuild reads this as its externals; packaging reads it as the roots of the
 *  tree that has to be copied. One list, because they are the same claim: a
 *  package that is not compiled in has to be on disk, or it is not there at all. */
export const RUNTIME = [
  // Supplied by the process itself; never bundled and never copied.
  'electron',
  // A large Node package with its own binaries and lazy paths, reached through a
  // dynamic import so that nothing about it loads until somebody opens a folder.
  '@earendil-works/pi-coding-agent',
  // Reads its wasm from beside itself, which bundling would move out of reach.
  'sql.js',
  // Carries a native onnx runtime. We force the wasm backend at load time
  // (src/agent/memory.ts), but esbuild must not try to bundle either one.
  '@huggingface/transformers',
  'onnxruntime-node',
  // A native pty for the terminal pane, loaded lazily at runtime. Its prebuilt
  // .node file and its spawn-helper cannot be read from inside an archive, so it
  // travels unpacked.
  'node-pty',
];

/** In the tree, but never loaded, and large enough to be worth saying so.
 *
 *  The meaning engine sets `env.backends.onnx.backend = 'web'` before it asks
 *  for anything, so the native runtime's platform binaries are dead weight — and
 *  sharp comes along behind it to decode images the app never hands it, because
 *  the only thing it embeds is text. Both are dependencies of
 *  @huggingface/transformers rather than of ours; neither can be dropped by
 *  asking npm not to install it.
 *
 *  Matched as a prefix, because sharp's binaries arrive as a scope of
 *  per-platform packages rather than one folder. */
export const NEVER_LOADED = ['onnxruntime-node', 'sharp', '@img/'];

/** Files inside a package that is otherwise carried.
 *
 *  Two dependencies ship every build they have ever made — asm.js beside wasm,
 *  debug beside release, unminified beside minified — and between them that is
 *  most of what is left in the archive. Each `keep` says which of those builds
 *  the package's own `exports` actually points at; everything else beside it
 *  goes. Worked out against the folder on disk rather than written down, so a
 *  version that renames a file drops the new names and not the wrong ones. */
const BUILDS_WE_DO_NOT_LOAD = {
  // `import initSqlJs from 'sql.js'` resolves to dist/sql-wasm.js, which reads
  // dist/sql-wasm.wasm from beside itself. The asm.js and debug builds, the
  // web-worker variants and the source zips are nobody's import.
  'sql.js': { dir: 'dist', keep: (name) => name === 'sql-wasm.js' || name === 'sql-wasm.wasm' },
  // Whatever the meaning engine downloaded on the machine that did the
  // packaging. It is 23MB of somebody's afternoon, not part of the release, and
  // its presence is the difference between a build here and a build in CI.
  '@huggingface/transformers': { dir: '.cache', keep: () => false },
  // Every target in its `exports` map is a `.min.` build; the plain ones beside
  // them are for reading. The wasm binaries are four alternative CPU backends,
  // and none is opened: transformers points `wasm.wasmPaths` at a CDN, so the
  // copies on disk have never been the ones that ran.
  'onnxruntime-web': {
    dir: 'dist',
    keep: (name) => name.startsWith('ort-wasm-simd-threaded.') && name.endsWith('.mjs'),
    alsoKeep: (name) => name.includes('.min.'),
  },
};

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

/** Resolve a package the way Node resolves it: up through node_modules folders
 *  from the dependent, not from the project root. Null when it is not installed,
 *  which is legitimate for an optional dependency belonging to another platform. */
async function resolveFrom(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    const manifest = await readJson(join(candidate, 'package.json'));
    if (manifest !== null) return { dir: candidate, manifest };
    const parent = dirname(dir);
    if (parent === dir || !`${dir}${sep}`.startsWith(root)) return null;
    dir = parent;
  }
}

/** Every package reachable from `roots`, walking runtime and optional
 *  dependencies. Optional ones count: they are installed and they are copied.
 *
 *  Two answers, because packaging needs both. The **names** are what the runtime
 *  has to be able to resolve; the **folders** are where the project's own
 *  node_modules keeps them, which is what an exclusion is written against.
 *  They are not the same set: electron-builder 26 hoists a package nested under
 *  another one up to the archive's top level, so `cross-spawn` — installed
 *  inside `@earendil-works/pi-coding-agent` and nowhere else — has no folder of
 *  its own here and still has to ship. */
async function closureOf(roots) {
  const seen = new Set();
  const names = new Set();
  const folders = new Set();
  const queue = roots.map((name) => ({ name, from: root }));
  while (queue.length > 0) {
    const { name, from } = queue.pop();
    const resolved = await resolveFrom(name, from);
    if (resolved === null) continue;
    const at = await realpath(resolved.dir);
    if (seen.has(at)) continue;
    seen.add(at);
    names.add(resolved.manifest.name);
    folders.add(topLevelName(at));
    const deps = {
      ...(resolved.manifest.dependencies ?? {}),
      ...(resolved.manifest.optionalDependencies ?? {}),
    };
    for (const dep of Object.keys(deps)) queue.push({ name: dep, from: resolved.dir });
  }
  folders.delete(null);
  return { names, folders };
}

/** The folder directly under the project's own node_modules that a resolved
 *  package lives in — `@scope/name` for a scoped one. Null for anything nested
 *  under another package, which that package's own copy ships with. */
function topLevelName(at) {
  const rel = relative(join(root, 'node_modules'), at);
  if (rel.startsWith('..') || rel.includes(`node_modules${sep}`)) return null;
  const parts = rel.split(sep);
  return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** The packages electron-builder would copy: the production tree of package.json. */
async function everythingItWouldCopy() {
  const manifest = await readJson(join(root, 'package.json'));
  const { names } = await closureOf(Object.keys(manifest?.dependencies ?? {}));
  return names;
}

/** Drop anything on the never-loaded list, by name or by scope. */
function withoutTheDeadWeight(carried) {
  for (const name of [...carried]) {
    if (NEVER_LOADED.some((dead) => name === dead || name.startsWith(dead))) carried.delete(name);
  }
  return carried;
}

/** Exclusions for the spare builds inside packages we do carry. */
async function trimmings() {
  const out = [];
  for (const [pkg, { dir, keep, alsoKeep }] of Object.entries(BUILDS_WE_DO_NOT_LOAD)) {
    const at = join(root, 'node_modules', pkg, dir);
    const names = await readdir(at).catch(() => []);
    for (const name of names) {
      if (keep(name) || (alsoKeep?.(name) ?? false)) continue;
      out.push(`!node_modules/${pkg}/${dir}/${name}`);
    }
  }
  return out.sort();
}

/** electron-builder `files` entries that leave out everything already compiled
 *  into dist/ and dist-electron/.
 *
 *  Exclusions rather than an allowlist on purpose. A pattern that says what to
 *  drop can only ever drop too little — the app still works and the download is
 *  bigger than it needed to be. One that says what to keep can drop too much,
 *  and the symptom of that arrives on somebody else's laptop.
 *
 *  Keyed by name, not by where the project's node_modules happens to keep a
 *  package: an exclusion is written as a name, and electron-builder 26 gives a
 *  package it hoists the top-level copy of the name. Matching by folder dropped
 *  the hoisted copy of everything installed only under another package. */
export async function leaveOut() {
  const { names } = await closureOf(RUNTIME.filter((name) => name !== 'electron'));
  const carried = withoutTheDeadWeight(names);
  const all = await everythingItWouldCopy();
  const whole = [...all]
    .filter((name) => !carried.has(name))
    .sort()
    .flatMap((name) => [`!node_modules/${name}`, `!node_modules/${name}/**/*`]);
  return [...whole, ...(await trimmings())];
}

/** What is left in, for anything that wants to check the sums. */
export async function carriedAlong() {
  const { names } = await closureOf(RUNTIME.filter((name) => name !== 'electron'));
  return [...withoutTheDeadWeight(names)].sort();
}

/**
 * The packages that must sit outside the archive beside the unpacked ones.
 *
 * A module unpacked to disk resolves `node_modules` by walking up from its own
 * real path, so it can never reach a dependency that is inside the asar. Pi is
 * unpacked on purpose — its entry is imported dynamically and its prebuilt
 * binaries cannot load from the archive at all — so everything in its runtime
 * closure has to be unpacked with it, or the import dies on the first missing
 * package name rather than on anything that looks like our mistake.
 *
 * The whole carried set rather than Pi's dependencies read off its manifest:
 * the tree is hoisted, so the package that actually needs `partial-json` may
 * not be the one that declares it. Naming every one is a bigger download than
 * naming the three that happen to be missing today, and it is the version that
 * cannot rot when somebody else's manifest changes.
 */
export async function unpackedAlong() {
  const carried = await carriedAlong();
  // node-pty is in the carried set and unpacks with the rest; it is named here
  // as well because its prebuilt .node files cannot be loaded from an archive
  // at all, so a day when it falls out of the closure is a day the terminal
  // stops working in the bundle.
  return [...new Set([...carried, 'node-pty'])].sort();
}

/** electron-builder `asarUnpack` entries, from the same list. */
export async function unpackRules() {
  const names = await unpackedAlong();
  return names.flatMap((name) => [`node_modules/${name}`, `node_modules/${name}/**/*`]);
}

/** Chromium's own interface, in 55 languages.
 *
 *  40MB of translations behind an app whose every word is written in English —
 *  the only thing they reach is the webview's right-click menu, which a
 *  non-English machine will now read in English like the rest of it.
 *
 *  Done here rather than with electron-builder's `electronLanguages`, which on
 *  macOS only clears the empty folders beside the app and never opens the
 *  framework where the translations actually are. Runs before the ad-hoc
 *  signature is applied, because it changes bytes the signature covers. */
export async function leaveOutTheLanguages(context) {
  const mac = context.electronPlatformName === 'darwin';
  const at = mac
    ? join(
        context.appOutDir,
        `${context.packager.appInfo.productFilename}.app`,
        'Contents/Frameworks/Electron Framework.framework/Versions/A/Resources',
      )
    : join(context.appOutDir, 'locales');
  const isOne = (name) => name.endsWith(mac ? '.lproj' : '.pak');
  // Chromium will not start without the language it falls back to.
  const kept = mac ? 'en.lproj' : 'en-US.pak';
  let gone = 0;
  for (const name of await readdir(at)) {
    if (!isOne(name) || name === kept) continue;
    await rm(join(at, name), { recursive: true, force: true });
    gone += 1;
  }
  console.log(`  • left out ${gone} translations of Chromium's own interface`);
}

/** Terminal binaries for the systems this build is not for. */
export async function leaveOutOtherSystems(context) {
  const resources =
    context.electronPlatformName === 'darwin'
      ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents/Resources')
      : join(context.appOutDir, 'resources');
  const at = join(resources, 'app.asar.unpacked/node_modules/node-pty/prebuilds');
  // electron-builder numbers architectures: 1 is x64, 3 is arm64.
  const kept = `${context.electronPlatformName}-${context.arch === 3 ? 'arm64' : 'x64'}`;
  for (const name of await readdir(at).catch(() => [])) {
    if (name !== kept) await rm(join(at, name), { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  const carried = await carriedAlong();
  const dropped = await leaveOut();
  console.log(`carried (${carried.length}):\n  ${carried.join('\n  ')}`);
  console.log(`\nleft behind: ${dropped.length} packages`);
}
