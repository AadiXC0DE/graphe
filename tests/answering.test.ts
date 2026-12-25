/** Who answers a conversation, and what is offered when somebody chooses. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { Answering, choiceFor, readLearned, sameRuntime } from '../electron/services/answering';
import { AGENT_DEFAULT } from '../src/lib/ipc';
import { asCustomAgents } from '../src/projects/preferences';

const folder = mkdtempSync(join(tmpdir(), 'graphe-answering-'));
afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

const pi = { providerId: 'anthropic', modelId: 'claude-sonnet' };
const agent = { providerId: 'acp:claude-code', modelId: AGENT_DEFAULT };

describe('moving between two models', () => {
  it('is a setting inside one runtime and a new session between two', () => {
    expect(sameRuntime(pi, { providerId: 'openai', modelId: 'gpt' })).toBe(true);
    expect(sameRuntime(agent, { ...agent, modelId: 'opus' })).toBe(true);
    expect(sameRuntime(null, pi)).toBe(true);
    expect(sameRuntime(pi, agent)).toBe(false);
    expect(sameRuntime(agent, { providerId: 'acp:codex', modelId: AGENT_DEFAULT })).toBe(false);
  });
});

describe('what a conversation opens with', () => {
  it('is what it chose, whatever new ones get', async () => {
    expect(await choiceFor(null, agent, pi)).toEqual(agent);
    expect(await choiceFor(null, null, pi)).toEqual(pi);
    expect(await choiceFor(null, null, agent)).toEqual(agent);
  });

  it('leaves an old conversation with Pi when an agent became the default since', async () => {
    const transcript = join(folder, 'old.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'session', version: 3, id: 'a', timestamp: '2026-01-01T00:00:00.000Z', cwd: folder })}\n`);
    expect(await choiceFor(transcript, null, agent)).toBeNull();
    expect(await choiceFor(transcript, null, pi)).toEqual(pi);
  });
});

describe('the agents on offer', () => {
  it('puts the ones that are here first, and names what the rest need', async () => {
    const answering = new Answering(
      join(folder, 'agents.json'),
      () => [{ name: 'Mine', command: process.execPath, args: ['--version'] }],
      () => undefined,
    );
    const offered = await answering.providers();
    const here = offered.map((one) => one.connected);
    expect(here).toEqual([...here].sort((a, b) => Number(b) - Number(a)));

    const mine = offered.find((one) => one.name === 'Mine');
    expect(mine?.connected).toBe(true);
    expect(mine?.models.map((one) => one.id)).toEqual([AGENT_DEFAULT]);
    // Nothing is known about what it asks, and the choice says so.
    expect(mine?.agent?.asksFirst).toBe(false);

    const claude = offered.find((one) => one.providerId === 'acp:claude-code');
    expect(claude?.agent).toEqual({
      asksFirst: true,
      signIn: 'claude auth login',
      page: 'https://claude.com/product/claude-code',
    });
    for (const one of offered) for (const model of one.models) expect(model.available).toBe(one.connected);
  });

  it('offers what an agent said it had last time', async () => {
    const file = join(folder, 'known.json');
    writeFileSync(
      file,
      JSON.stringify({
        'claude-code': {
          models: [{ id: 'default', label: 'Default (recommended)' }, { id: 'opus', label: 'Opus' }],
          thinking: ['low', 'high'],
        },
      }),
    );
    const offered = await new Answering(file, () => [], () => undefined).providers();
    const claude = offered.find((one) => one.providerId === 'acp:claude-code');
    expect(claude?.models.map((one) => one.label)).toEqual(['Claude Code', 'Opus']);
    expect(claude?.models[1]?.thinking).toEqual(['low', 'high']);
  });

  it('reads anything at all off the disk without failing', () => {
    for (const text of ['', '{', 'null', '[]', '{"a":null}', '{"a":{"models":"x"}}']) {
      expect(readLearned(text)).toEqual({});
    }
    expect(readLearned('{"a":{"models":[{"id":1},{"id":"x","label":"X"}]}}')).toEqual({
      a: { models: [{ id: 'x', label: 'X' }], thinking: [] },
    });
  });
});

describe('an agent added by hand', () => {
  it('is a name and a program, or it is not kept', () => {
    expect(asCustomAgents('nonsense')).toEqual([]);
    expect(
      asCustomAgents([
        { name: ' Goose ', command: 'goose', args: ['acp', 7] },
        { name: '', command: 'x' },
        { name: 'No program' },
        null,
      ]),
    ).toEqual([{ name: 'Goose', command: 'goose', args: ['acp'] }]);
  });
});
