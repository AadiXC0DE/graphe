/** The launch budget's own measurement, on builds made up for it.
 *
 * CI holds the real build to the budget with `npm run test:perf`. This proves
 * the script it uses answers correctly: a chunk is counted when the page reaches
 * it through its own tags or a static import, and not when it is only named.
 */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const made: string[] = [];

afterAll(async () => {
  await Promise.all(made.map((folder) => rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })));
});

const spawn = promisify(execFile);

async function scratch(prefix: string): Promise<string> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  made.push(folder);
  return folder;
}

/** What the report prints, and what it exited with. */
async function report(dist: string): Promise<{ said: string; code: number }> {
  try {
    const { stdout, stderr } = await spawn('node', ['scripts/perf-report.mjs', '--check', `--dist=${dist}`], {
      cwd: process.cwd(),
      maxBuffer: 16 * 1024 * 1024,
    });
    return { said: `${stdout}\n${stderr}`, code: 0 };
  } catch (cause) {
    const failed = cause as { stdout?: string; stderr?: string; code?: number };
    return { said: `${failed.stdout ?? ''}\n${failed.stderr ?? ''}`, code: failed.code ?? 1 };
  }
}

/** A chunk of the size asked for, whose real content is `says`: the padding is
 *  a comment, so a build can be a size without being that size in code. */
function padded(kb: number, says = ''): string {
  const filler = Math.max(0, Math.round(kb * 1024) - says.length - 6);
  return `${says}\n/*${'x'.repeat(filler)}*/\n`;
}

/** A build output, without building: the chunks, one of which `index-` names as
 *  the page's entry. What `named` holds is put in the page's own tags as well;
 *  everything else waits to be imported. */
async function fakeBuild(files: Record<string, string>, named: readonly string[] = []): Promise<string> {
  const dist = await scratch('graphe-ops-perf-');
  await mkdir(join(dist, 'assets'), { recursive: true });
  for (const [name, body] of Object.entries(files)) await writeFile(join(dist, 'assets', name), body);
  const main = Object.keys(files).find((one) => one.startsWith('index-')) ?? '';
  const scripts = [main, ...named]
    .map((name) => `<script type="module" crossorigin src="./assets/${name}"></script>`)
    .join('');
  await writeFile(
    join(dist, 'index.html'),
    `<!doctype html><html><head>${scripts}<link rel="modulepreload" crossorigin href="./assets/${main}"></head></html>`,
  );
  return dist;
}

/** The numbers the report prints, as numbers. */
function sizesIn(said: string): { main: number; launch: number; onDemand: number } {
  const read = (label: string): number => {
    const found = new RegExp(`${label}\\s+([\\d.]+) KB`).exec(said);
    return found === null ? Number.NaN : Number(found[1]);
  };
  return { main: read('main'), launch: read('launch'), onDemand: read('on demand') };
}

/** How the report's own table classifies one chunk: main, launch, on demand. */
function whenFor(said: string, name: string): string | null {
  for (const line of said.split('\n')) {
    const found = /^(\S+)\s+[\d.]+ KB\s+[\d.]+ KB\s+(.+?)\s*$/.exec(line);
    if (found !== null && found[1] === name) return found[2] ?? null;
  }
  return null;
}

/* ========================================================================== */

describe('the measurement itself', () => {
  it('passes a build that keeps the heavy libraries out of the launch', async () => {
    const dist = await fakeBuild({
      'index-Synthetic.js': padded(100),
      'mermaid.core-Synthetic.js': padded(700),
    });
    const { said, code } = await report(dist);

    expect(code, said).toBe(0);
    expect(sizesIn(said).main).toBeCloseTo(100, 0);
    // The heavy chunk is there and is fetched on demand, which is the whole
    // point of the table.
    expect(whenFor(said, 'mermaid.core-Synthetic.js')).toBe('on demand');
  });

  it('counts the chunks a launch reaches through static imports', async () => {
    // What index.html names is the entry. What the entry imports is read before
    // the first frame too, however little the page says about it — and the build
    // writes that edge in all three shapes: a clause, a side effect, and an
    // export handed on.
    const dist = await fakeBuild({
      'index-Synthetic.js': padded(80, `import { r as one } from './dep-A-Synthetic.js';`),
      'dep-A-Synthetic.js': padded(20, "import './dep-B-Synthetic.js';"),
      'dep-B-Synthetic.js': padded(10, "export { three } from './dep-C-Synthetic.js';"),
      'dep-C-Synthetic.js': padded(5, 'export const three = 3;'),
      'lazy-Synthetic.js': padded(400, 'export const lazy = 4;'),
      'mermaid.core-Synthetic.js': padded(300, 'export const diagram = 5;'),
    });
    const { said, code } = await report(dist);

    expect(code, said).toBe(0);
    expect(whenFor(said, 'dep-A-Synthetic.js')).toBe('launch');
    expect(whenFor(said, 'dep-B-Synthetic.js')).toBe('launch');
    expect(whenFor(said, 'dep-C-Synthetic.js')).toBe('launch');
    // Nothing reaches these two: one waits behind an import() the entry never
    // runs, and the other is only in the build.
    expect(whenFor(said, 'lazy-Synthetic.js')).toBe('on demand');
    expect(whenFor(said, 'mermaid.core-Synthetic.js')).toBe('on demand');
    expect(sizesIn(said).launch).toBeCloseTo(115, 0);
  });

  it('does not read a chunk out of text, however the text is written', async () => {
    // The build writes every lazy chunk's name into the entry as an array of
    // strings, and copied source travels as strings and templates of its own.
    // None of that is a dependency, and a measurement that counted it would
    // call the whole on-demand half of the build eager.
    const says = [
      `const mapDeps = ['./lazy-Synthetic.js', './mermaid.core-Synthetic.js'];`,
      `const copied = "import './lazy-Synthetic.js';";`,
      "const example = `import './mermaid.core-Synthetic.js';`;",
    ].join('\n');
    const dist = await fakeBuild({
      'index-Synthetic.js': padded(60, says),
      'lazy-Synthetic.js': padded(200),
      'mermaid.core-Synthetic.js': padded(300),
    });
    const { said, code } = await report(dist);

    expect(code, said).toBe(0);
    expect(whenFor(said, 'lazy-Synthetic.js')).toBe('on demand');
    expect(whenFor(said, 'mermaid.core-Synthetic.js')).toBe('on demand');
    expect(sizesIn(said).launch).toBeCloseTo(60, 0);
  });

  it('fails a main chunk over the budget, and says which line is over', async () => {
    const dist = await fakeBuild({ 'index-Synthetic.js': padded(500) });
    const { said, code } = await report(dist);

    expect(code).toBe(1);
    expect(said).toContain('over the 450 KB');
  });

  it('fails when a library meant to be on demand is imported at launch', async () => {
    const dist = await fakeBuild({
      'index-Synthetic.js': padded(100, "import mermaid from './mermaid.core-Synthetic.js';"),
      'mermaid.core-Synthetic.js': padded(10),
    });

    const { said, code } = await report(dist);
    expect(code).toBe(1);
    expect(said).toContain('read at launch');
  });

  it('says what to do when there is nothing built yet, rather than reporting zero', async () => {
    const dist = await scratch('graphe-ops-perf-empty-');
    const { said, code } = await report(dist);

    expect(code).toBe(1);
    expect(said).toContain('npm run build');
  });
});
