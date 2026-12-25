/** What Electron starts, and why it is not the shell itself.
 *
 *  Each of these fails silently: a shell loaded before its profile is settled
 *  writes to the wrong one, and a top-level wait on ready prints nothing. Read
 *  as source, because no other test can reach Electron's entry.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(new URL('../electron/boot.ts', import.meta.url), 'utf8');
/** The code, without the prose. The comment above it names the mistakes it is
 *  avoiding, so a search over the whole file finds them being described. */
const BOOT = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const BUILD = readFileSync(new URL('../scripts/build-electron.mjs', import.meta.url), 'utf8');
const MANIFEST = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  main: string;
};

describe('the file Electron starts', () => {
  it('is the shim, not the shell', () => {
    expect(MANIFEST.main).toBe('dist-electron/boot.mjs');
    expect(BUILD).toContain('electron/boot.ts');
    expect(BUILD).toContain('dist-electron/boot.mjs');
  });

  it('settles the profile before it reaches the shell', () => {
    expect(BOOT.indexOf('applyProfile(app)')).toBeGreaterThan(-1);
    expect(BOOT.indexOf('applyProfile(app)')).toBeLessThan(BOOT.indexOf('await import('));
  });

  it('reaches the shell through a specifier the bundler cannot follow', () => {
    // A literal would be inlined, and run before the line above it.
    expect(BOOT).not.toMatch(/import\(['"]\.\/main\.mjs['"]\)/);
    expect(BOOT).toContain("new URL('./main.mjs', import.meta.url)");
  });

  it('keeps no compile cache, which is written while the app is trying to quit', () => {
    expect(BOOT).not.toContain('enableCompileCache');
  });

  it('never waits on ready at the top level', () => {
    // Electron's ESM loader does not drain the module graph before it fires
    // ready, so this deadlocks with nothing printed.
    expect(BOOT).not.toMatch(/await\s+app\.whenReady\(\)/);
  });
});

describe('the model the meaning engine downloads', () => {
  const MEMORY = readFileSync(new URL('../src/agent/memory.ts', import.meta.url), 'utf8');
  const ADAPTER = readFileSync(new URL('../src/agent/pi/adapter.ts', import.meta.url), 'utf8');

  it('is kept somewhere the app can actually write', () => {
    // Left alone it goes in a folder inside the package, which in a shipped app
    // is a read-only archive — so it is downloaded again on every launch, and
    // nothing says so, because every embedding failure is the word path.
    expect(MEMORY).toContain('env.cacheDir = cacheDir');
    expect(ADAPTER).toContain("defaultEmbedder(join(agentDir, 'model')");
  });
});
