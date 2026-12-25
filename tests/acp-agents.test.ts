/** Which agents are on this computer, and how each one is started. */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { agentById, agentIn, agentsHere, customAgent, launchOf, providerOf } from '../src/agent/acp/agents';
import { windows } from './helpers/system';

let path = '';

/** A program that is there to be found and never run. */
function installed(...names: readonly string[]): void {
  for (const name of names) {
    const file = join(path, windows ? `${name}.cmd` : name);
    writeFileSync(file, windows ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n');
    chmodSync(file, 0o755);
  }
}

beforeEach(() => {
  path = join(mkdtempSync(join(tmpdir(), 'graphe-agents-')), 'a folder');
  mkdirSync(path);
});
afterEach(() => rmSync(join(path, '..'), { recursive: true, force: true }));

describe('finding them', () => {
  it('lists every agent, and which are here', () => {
    installed('codex', 'gemini');
    const here = agentsHere([], path);
    expect(here.map((one) => one.id)).toEqual([
      'claude-code',
      'codex',
      'opencode',
      'gemini',
      'github-copilot',
      'cursor',
    ]);
    expect(here.filter((one) => one.installed).map((one) => one.id)).toEqual(['codex', 'gemini']);
    expect(here.find((one) => one.id === 'codex')?.program?.startsWith(path)).toBe(true);
    expect(here.filter((one) => one.asksFirst).map((one) => one.id)).toEqual(['claude-code', 'codex', 'gemini']);
    expect(here.every((one) => one.page !== null && one.signIn !== null)).toBe(true);
  });

  it('takes one somebody added by hand', () => {
    installed('my-agent');
    const mine = { name: 'My Agent', command: 'my-agent', args: ['serve', '--acp'] };
    const found = agentsHere([mine], path).find((one) => one.custom);
    expect(found).toMatchObject({ id: 'custom-my-agent', name: 'My Agent', installed: true });
    expect(agentById('custom-my-agent', [mine])).toEqual(customAgent(mine));
    expect(agentById('custom-my-agent')).toBeNull();
  });
});

describe('starting them', () => {
  const launch = (id: string) => launchOf(agentById(id)!, path);

  it('starts an agent with a mode of its own directly', () => {
    installed('gemini');
    expect(launch('gemini')).toMatchObject({ args: ['--acp'] });
  });

  it('starts an adapter at the version it was tested with', () => {
    installed('claude', 'npx');
    const started = launch('claude-code');
    if ('missing' in started) throw new Error('it is there');
    expect(started.command).toMatch(/npx/);
    expect(started.args[1]).toMatch(/@\d+\.\d+\.\d+$/);
  });

  it('names what is missing', () => {
    expect(launch('codex')).toEqual({ missing: 'Codex' });
    installed('codex');
    expect(launch('codex')).toEqual({ missing: 'Node.js' });
  });
});

it('keeps its models apart from Pi’s own providers', () => {
  expect(agentIn(providerOf({ id: 'opencode' }))).toBe('opencode');
  expect(agentIn('opencode')).toBeNull();
});
