/** What an add-on will do, found out by running it against a stub.
 *
 * The point of the probe is that nothing is keyed to a package name, so these
 * are three fixtures with no names anybody would recognise: one that only adds
 * tools, one that drives, and one that falls over.
 */

import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { cachedProbe, probe, saysCard } from '../src/agent/pi/extension-probe';

const at = (name: string): string =>
  fileURLToPath(new URL(`./fixtures/extensions/${name}/index.mjs`, import.meta.url));

const made: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'graphe-cards-'));
  made.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

describe('an add-on that only adds tools', () => {
  it('is written down as exactly what it registered', async () => {
    const card = await probe(at('plain'));
    expect(card).not.toBeNull();
    expect(card?.id).toBe('plain');
    expect(card?.tools).toEqual(['count_words', 'spell_check']);
    expect(card?.commands).toEqual(['spell']);
    expect(card?.hooks).toEqual([]);
  });

  it('does none of the things that make an add-on a second driver', async () => {
    const card = await probe(at('plain'));
    expect(card?.startsTurns).toBe(false);
    expect(card?.runsBackgroundWork).toBe(false);
    expect(card?.rewritesSystemPrompt).toBe(false);
    expect(card?.orchestrating).toBe(false);
  });

  it('says what it adds, since there is nothing to warn about', async () => {
    const card = await probe(at('plain'));
    expect(card === null ? '' : saysCard(card)).toBe('adds 2 tools · adds one command');
  });
});

describe('an add-on that drives', () => {
  it('is caught taking the end of a turn and asking for another', async () => {
    const card = await probe(at('orchestrating'));
    expect(card?.hooks).toContain('agent_end');
    expect(card?.hooks).toContain('before_agent_start');
    expect(card?.startsTurns).toBe(true);
    expect(card?.rewritesSystemPrompt).toBe(true);
    expect(card?.runsBackgroundWork).toBe(true);
    expect(card?.orchestrating).toBe(true);
  });

  it('counts what its tool costs every prompt, in bytes rather than adjectives', async () => {
    const card = await probe(at('orchestrating'));
    expect(card?.toolPromptBytes).toBeGreaterThan(6 * 1024);
  });

  it('says all three things it will do, in the order they matter', async () => {
    const card = await probe(at('orchestrating'));
    expect(card === null ? '' : saysCard(card)).toBe(
      'starts turns on its own · runs work in the background · changes the system prompt · 6.2k of every prompt',
    );
  });
});

describe('an add-on that says its tools stand on their own', () => {
  it('records the declaration off the module it loaded', async () => {
    const card = await probe(at('tools-alone'));
    expect(card?.toolsOnly).toBe(true);
    // It is still an add-on that drives: the declaration is about its tools,
    // not about what it does with the ends of turns.
    expect(card?.orchestrating).toBe(true);
  });

  it('is silent on the subject unless it says so', async () => {
    const card = await probe(at('orchestrating'));
    expect(card?.toolsOnly).toBe(false);
  });
});

describe('an add-on that falls over', () => {
  it('comes back as nothing rather than as a failure somebody has to handle', async () => {
    await expect(probe(at('throws'))).resolves.toBeNull();
    await expect(probe(at('not-installed-at-all'))).resolves.toBeNull();
  });
});

describe('the same answer without running anybody’s code twice', () => {
  it('remembers a card and hands the same one back', async () => {
    const dir = await scratch();
    const first = await cachedProbe(at('orchestrating'), dir);
    const again = await cachedProbe(at('orchestrating'), dir);
    expect(again).toEqual(first);

    const held: unknown = JSON.parse(await readFile(join(dir, 'cards.json'), 'utf8'));
    const one = (held as Record<string, { card: { orchestrating: boolean } }>)[
      at('orchestrating')
    ];
    expect(one?.card.orchestrating).toBe(true);
  });

  it('asks again when a file it imported changed, not just the entry file', async () => {
    const dir = await scratch();
    const where = join(await scratch(), 'plain');
    await mkdir(where, { recursive: true });
    await copyFile(
      fileURLToPath(new URL('./fixtures/extensions/plain/index.mjs', import.meta.url)),
      join(where, 'index.mjs'),
    );
    const first = await cachedProbe(join(where, 'index.mjs'), dir);
    expect(first?.tools).toEqual(['count_words', 'spell_check']);

    // A module the entry does not name in its own bytes: the fingerprint is of
    // the folder, so this is a different extension now.
    await writeFile(join(where, 'extra.mjs'), 'export const extra = 1;\n');
    const after = await cachedProbe(join(where, 'index.mjs'), dir);
    expect(after).not.toBeNull();
    // Same answer, because the code that runs is the same; what matters is
    // that it was asked rather than assumed. The stored fingerprint moved.
    const held: unknown = JSON.parse(await readFile(join(dir, 'cards.json'), 'utf8'));
    const row = (held as Record<string, { fingerprint: string }>)[join(where, 'index.mjs')];
    expect(row?.fingerprint).toContain('unknown');
  });

  it('survives a cache file somebody truncated', async () => {
    const dir = await scratch();
    await writeFile(join(dir, 'cards.json'), '{ half a');
    await expect(cachedProbe(at('plain'), dir)).resolves.toMatchObject({ });
    // And it writes a whole one back.
    const held: unknown = JSON.parse(await readFile(join(dir, 'cards.json'), 'utf8'));
    expect(Object.keys(held as Record<string, unknown>)).toEqual([at('plain')]);
  });

  it('remembers that an add-on could not be read, too', async () => {
    const dir = await scratch();
    await expect(cachedProbe(at('throws'), dir)).resolves.toBeNull();
    await expect(cachedProbe(at('throws'), dir)).resolves.toBeNull();
  });
});
