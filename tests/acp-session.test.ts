/** A conversation answered by another agent, over a real process. */

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { SessionManager } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { customAgent, providerOf, type Agent } from '../src/agent/acp/agents';
import { AcpError } from '../src/agent/acp/connection';
import { agentOf, openAcpSession, type AcpSession, type Timing } from '../src/agent/acp/session';
import { listAllConversations, readTranscript, type CreateSessionOptions } from '../src/agent/pi/adapter';
import type { AgentEvent } from '../src/agent/types';
import type { Timeline } from '../src/history/timeline';
import { windows } from './helpers/system';

vi.setConfig({ testTimeout: 40_000, hookTimeout: 40_000 });

const SCRIPT = join(import.meta.dirname, 'fixtures', 'acp-agent.mjs');

let home = '';
let project = '';
let state = '';
let shelf = '';
let open: AcpSession[] = [];
let events: AgentEvent[] = [];
let saved: string[] = [];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'graphe-acp-'));
  [project, state, shelf] = ['project', 'state', 'shelf'].map((name) => {
    const folder = join(home, name);
    mkdirSync(folder);
    return folder;
  }) as [string, string, string];
  open = [];
  events = [];
  saved = [];
});

afterEach(async () => {
  for (const session of open) {
    await session.unload();
    session.dispose();
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** The scripted agent, with modes the way a real one has them. */
function scripted(...flags: readonly string[]): Agent {
  return {
    ...customAgent({ name: 'Scripted', command: process.execPath, args: [SCRIPT, state, ...flags] }),
    asks: ['careful'],
  };
}

const timeline = {
  snapshot: async ({ instruction }: { instruction: string }) => {
    saved.push(instruction);
  },
} as unknown as Timeline;

async function start(
  agent: Agent = scripted(),
  options: Partial<CreateSessionOptions> = {},
  timing: Partial<Timing> = {},
): Promise<AcpSession> {
  const session = await openAcpSession(
    {
      projectRoot: project,
      sessionDir: shelf,
      agentDir: join(home, 'pi'),
      timeline,
      onEvent: (event) => events.push(event),
      ...options,
    },
    agent,
    { hold: 100, ...timing },
  );
  open.push(session);
  return session;
}

type Heard = { what: string; id?: string; text?: string; sessionId?: string; outcome?: { optionId?: string; outcome: string } };

const heard = (what?: string): readonly Heard[] => {
  const file = join(state, 'heard.jsonl');
  if (!existsSync(file)) return [];
  const all = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Heard);
  return what === undefined ? all : all.filter((one) => one.what === what);
};
const of = <Type extends AgentEvent['type']>(type: Type) =>
  events.filter((one): one is Extract<AgentEvent, { type: Type }> => one.type === type);
const spoken = (): string => of('message-delta').map((one) => one.text).join('');
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 15_000, interval: 10 });
const settledHow = () => of('settled').map((one) => one.how);

describe('a turn', () => {
  it('says the answer, shows the step and comes to rest', async () => {
    const session = await start();
    await session.prompt('command npm test');

    expect(spoken()).toBe('Let me see. Done.');
    expect(of('tool-start').map((one) => one.call)).toEqual([
      { id: 'c1', name: 'bash', input: { command: 'npm test' } },
    ]);
    expect(of('tool-end')).toMatchObject([{ id: 'c1', ok: true }]);
    expect(settledHow()).toEqual(['finished']);
    expect(of('busy').map((one) => one.on)).toEqual([true, false]);
    // By itself, and only ever for this one time.
    expect(heard('answered')[0]?.outcome).toEqual({ outcome: 'selected', optionId: 'yes' });
    expect(session.working).toBe(false);
  });

  it('shows a step it took without asking', async () => {
    const session = await start();
    await session.prompt('look src/a.ts');
    const kinds = events.map((one) => one.type);
    expect(kinds.indexOf('tool-start')).toBeLessThan(kinds.indexOf('tool-end'));
    expect(of('tool-start')[0]?.call).toMatchObject({ name: 'read', input: { path: 'src/a.ts' } });
  });

  it('takes a second message behind the first, and gives the line back', async () => {
    const session = await start();
    const first = session.prompt('slow');
    await until(() => spoken() !== '');
    expect(session.listening).toBe(true);
    const second = session.prompt('hello', [], { queue: 'followUp' });
    await session.steer('look b.ts');
    expect(of('queued').at(-1)).toEqual({ type: 'queued', steering: ['look b.ts'], followUp: ['hello'] });
    await Promise.all([first, second]);
    expect(heard('prompt').map((one) => one.text)).toEqual(['slow', 'look b.ts', 'hello']);
    expect(settledHow()).toEqual(['finished']);
    expect(session.listening).toBe(false);
    await expect(session.steer('too late')).rejects.toThrow(/Nothing is running/);

    const third = session.prompt('slow');
    await until(() => session.listening);
    const fourth = session.prompt('hello');
    expect(session.takeBackQueue()).toEqual({ ok: true, steering: [], followUp: ['hello'] });
    await Promise.all([third, fourth]);
    expect(heard('prompt')).toHaveLength(4);
  });

  it('puts a line into the turn where the agent takes one', async () => {
    const session = await start(scripted('--steers'));
    const turn = session.prompt('slow');
    await until(() => spoken() !== '');
    await session.steer('and quickly');
    expect(heard('steer').map((one) => one.text)).toEqual(['and quickly']);
    await turn;
    expect(heard('prompt')).toHaveLength(1);
    expect(session.moments.map((one) => one.said)).toEqual(['slow', 'and quickly']);
  });

  it('says the words went alone when it cannot look at a picture', async () => {
    const session = await start();
    await session.prompt('hello', [{ bytes: 'AAAA', mimeType: 'image/png' }]);
    expect(of('notice')[0]?.what).toMatch(/cannot look at pictures/);
  });

  it('counts the room and what is new of the cost', async () => {
    const session = await start();
    await session.prompt('cost 0.10');
    await session.prompt('cost 0.25');
    expect(session.room).toMatchObject({ used: 500, total: 1000, part: 0.5 });
    expect(of('spend').map((one) => one.amount)).toEqual([
      { minor: 10, currency: 'USD' },
      { minor: 15, currency: 'USD' },
    ]);
  });
});

describe('permission', () => {
  it('is refused by the Guard for a file outside the project', async () => {
    const session = await start();
    await session.prompt(`write ${join(home, 'elsewhere.txt')}`);
    expect(of('blocked')).toHaveLength(1);
    expect(of('blocked')[0]?.call.name).toBe('edit');
    expect(of('tool-start')).toHaveLength(0);
    expect(of('tool-end')).toHaveLength(0);
    expect(heard('answered')[0]?.outcome).toEqual({ outcome: 'selected', optionId: 'no' });
  });

  it.each([
    ['yes', 'yes', 1],
    ['no', 'no', 0],
  ] as const)('asks, and %s is what the agent hears', async (decision, option, ran) => {
    const session = await start();
    const turn = session.prompt('command npm install left-pad');
    await until(() => of('needs-confirmation').length === 1);
    expect(session.awaitingAnswer).toEqual(['c1']);
    expect(heard('answered')).toHaveLength(0);
    expect(of('tool-start')).toHaveLength(0);
    expect(session.answer('c1', decision)).toBe(true);
    await turn;
    expect(heard('answered')[0]?.outcome).toEqual({ outcome: 'selected', optionId: option });
    expect(of('tool-start')).toHaveLength(ran);
    expect(of('blocked')).toHaveLength(1 - ran);
  });

  it('saves a restore point before a change that needs one', async () => {
    const session = await start();
    await session.prompt('command rm notes.txt');
    expect(saved).toHaveLength(1);
    expect(heard('answered')[0]?.outcome?.optionId).toBe('yes');
  });

  it('saves once before the turn of an agent that cannot be told to ask', async () => {
    const session = await start({ ...scripted(), asks: [] });
    await session.prompt('look a.ts');
    expect(saved).toEqual(['Saved before Scripted started']);
  });

  it('never says yes for good', async () => {
    const session = await start();
    await session.prompt('forever');
    expect(heard('answered')[0]?.outcome?.optionId).toBe('no');
    expect(of('blocked')[0]?.reason).toMatch(/only offered to allow this for good/);
  });

  it('keeps a plan to looking, and shows it', async () => {
    const session = await start(scripted(), { planMode: true });
    expect(heard('mode').map((one) => one.id)).toEqual(['plan']);
    await session.prompt('propose');
    expect(spoken()).toBe('1. Look\n2. Leap');
    expect(heard('answered')[0]?.outcome?.optionId).toBe('no');
    session.setPlanMode(false);
    await session.prompt('hello');
    expect(heard('mode').map((one) => one.id)).toEqual(['plan', 'careful']);
  });
});

it('still asks first where planning is a choice beside the modes', async () => {
  const session = await start(scripted('--plans-apart'), { planMode: true });
  expect(heard('together').map((one) => one.id)).toEqual(['plan']);
  expect(heard('mode').map((one) => one.id)).toEqual(['careful']);
  session.setPlanMode(false);
  await session.prompt('hello');
  expect(heard('together').map((one) => one.id)).toEqual(['plan', 'default']);
});

describe('stopping', () => {
  it('ends a turn the agent agrees to end', async () => {
    const session = await start();
    const turn = session.prompt('wait');
    await until(() => spoken() !== '');
    await session.stop();
    await turn;
    expect(heard('cancel')).toHaveLength(1);
    expect(settledHow()).toEqual(['stopped']);
  });

  it('ends one the agent ignores, and carries on afterwards', async () => {
    const session = await start(scripted('--resume'), {}, { stop: 200 });
    const turn = session.prompt('deaf');
    await until(() => of('tool-start').length === 1);
    const began = Date.now();
    await session.stop();
    expect(Date.now() - began).toBeLessThan(8_000);
    await turn;
    expect(of('tool-end')).toMatchObject([{ id: 'd1', ok: false, ending: 'stopped' }]);
    expect(settledHow()).toEqual(['stopped']);
    expect(of('error')).toHaveLength(0);

    await session.prompt('hello');
    expect(heard('resume')).toHaveLength(1);
    expect(spoken()).toBe('Going on.Hello there.');
  });

  it('takes an open question off the screen', async () => {
    const session = await start();
    const turn = session.prompt('command npm install left-pad');
    await until(() => session.awaitingAnswer.length === 1);
    await session.stop();
    await turn;
    expect(of('questions-withdrawn')[0]?.callIds).toEqual(['c1']);
    expect(heard('answered')[0]?.outcome).toEqual({ outcome: 'cancelled' });
  });
});

describe('an agent that goes away', () => {
  it('is said in one sentence, and the next message starts it again', async () => {
    const session = await start(scripted('--resume'));
    const failure = await session.prompt('die').catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(AcpError);
    expect((failure as AcpError).message).toBe('Scripted stopped before it finished.');
    expect((failure as AcpError).detail).toContain('the floor gave way');
    expect(of('error')).toHaveLength(1);
    expect(settledHow()).toEqual(['failed']);
    expect(session.working).toBe(false);

    await session.prompt('hello');
    expect(settledHow()).toEqual(['failed', 'finished']);
  });

  it('says when it is not signed in, not installed, or silent', async () => {
    await expect(start(scripted('--signed-out'))).rejects.toMatchObject({
      kind: 'sign-in',
      message: 'Scripted is not signed in on this computer.',
    });
    await expect(start(customAgent({ name: 'Ghost', command: 'graphe-no-such-agent', args: [] }))).rejects.toMatchObject({
      kind: 'missing',
      message: 'Ghost is not installed on this computer.',
    });
    await expect(start(scripted('--silent'), {}, { start: 300 })).rejects.toMatchObject({
      kind: 'silent',
      message: 'Scripted did not answer in time.',
    });
  });
});

describe('who is answering', () => {
  it('lists the agent’s own models and levels, and sets them', async () => {
    const agent = scripted();
    const providerId = providerOf(agent);
    const session = await start(agent, { model: { providerId, modelId: 'small' }, thinking: 'high' });
    expect(session.models.map((one) => one.id)).toEqual(['big', 'small']);
    expect(session.model).toEqual({ providerId, modelId: 'small' });
    expect(session.thinking).toBe('high');
    expect(session.thinkingLevels).toEqual(['low', 'medium', 'high']);
    expect(await session.useModel({ providerId, modelId: 'big' })).toBe(true);
    expect(session.model?.modelId).toBe('big');
    expect(await session.useModel({ providerId, modelId: 'gone' })).toBe(false);
    expect(await session.useModel({ providerId: 'anthropic', modelId: 'big' })).toBe(false);
    expect(session.setThinking('max')).toBe('high');
    expect(session.setThinking('low')).toBe('low');
    await until(() => heard('effort').length === 2);
    await until(() => session.commands().length === 1);
    expect(session.commands()[0]).toMatchObject({ name: 'compact', from: 'Scripted' });
  });

  it('asks an agent that only has modes in its own way', async () => {
    const session = await start(scripted('--modes-only'));
    expect(heard('mode').map((one) => one.id)).toEqual(['careful']);
    const providerId = providerOf(session.agent);
    await session.useModel({ providerId, modelId: 'small' });
    session.setPlanMode(true);
    await session.prompt('hello');
    expect(heard('mode').map((one) => one.id)).toEqual(['careful', 'plan']);
  });

  it('answers what it does not have with nothing', async () => {
    const session = await start();
    expect(session.addons).toEqual([]);
    expect(session.running).toEqual([]);
    expect(await session.recall()).toEqual([]);
    expect(await session.tidyNow()).toBe(false);
    expect(await session.settleUp()).toBe(false);
    expect(await session.stopRunning()).toBe(false);
    await session.useAdvisor(null);
  });
});

describe('keeping the conversation', () => {
  it('is on the shelf, and reads back as it happened', async () => {
    const session = await start();
    await session.prompt('command npm test');
    await session.prompt('overlap');
    const file = session.conversation ?? '';
    expect(await agentOf(file)).toBe(session.agent.id);

    const listed = await listAllConversations(shelf);
    expect(listed.ok && listed.value).toMatchObject([{ path: file, title: 'command npm test', cwd: project }]);
    const read = await readTranscript(file);
    expect(read.ok && read.value).toEqual(session.history);
    expect(
      session.history.map((one) => {
        if (one.type === 'user-said' || one.type === 'message-delta') return one.text;
        if (one.type === 'tool-start') return `start ${one.call.id}`;
        if (one.type === 'tool-end') return `end ${one.id} ${String(one.ok)}`;
        return one.type;
      }),
    ).toEqual([
      'command npm test',
      'Let me see. ',
      'start c1',
      'message-end',
      'end c1 true',
      'Done.',
      'message-end',
      'overlap',
      'start a',
      'end a true',
      'start b',
      'end b true',
    ]);
    expect(session.rename('  The tests ')).toBe(true);
    expect(session.name).toBe('The tests');
  });

  it.each([
    ['resume', ['--resume']],
    ['load', []],
  ] as const)('is picked up again by %s, and nothing is said twice', async (how, flags) => {
    const first = await start(scripted(...flags));
    await first.prompt('hello');
    const sessionPath = first.conversation ?? '';
    const said = first.history;
    await first.unload();
    first.dispose();

    events = [];
    const again = await start(scripted(...flags), { sessionPath });
    expect(heard(how).map((one) => one.sessionId)).toEqual([heard('new')[0]?.sessionId]);
    expect(again.history).toEqual(said);
    expect(spoken()).toBe('');
    await again.prompt('hello');
    expect(heard('prompt').at(-1)?.text).toBe('hello');
    expect(heard('new')).toHaveLength(1);
  });

  it('is told again to an agent that cannot pick it up', async () => {
    const first = await start(scripted('--no-load'));
    await first.prompt('hello');
    const sessionPath = first.conversation ?? '';
    first.dispose();
    const again = await start(scripted('--no-load'), { sessionPath });
    await again.prompt('look a.ts');
    const told = heard('prompt').at(-1)?.text ?? '';
    expect(told).toContain('Person: hello\nAssistant: Hello there.');
    expect(told.endsWith('\n\nlook a.ts')).toBe(true);
    // Only once, and not as something the person said.
    await again.prompt('hello');
    expect(heard('prompt').at(-1)?.text).toBe('hello');
    expect(again.moments.map((one) => one.said)).toEqual(['hello', 'look a.ts', 'hello']);
  });

  it('starts another when the agent has forgotten it', async () => {
    const first = await start();
    await first.prompt('hello');
    const sessionPath = first.conversation ?? '';
    first.dispose();
    rmSync(join(state, `${heard('new')[0]?.sessionId ?? ''}.session`));
    const again = await start(scripted(), { sessionPath });
    await again.prompt('look a.ts');
    expect(heard('new')).toHaveLength(2);
    expect(heard('prompt').at(-1)?.text).toContain('Assistant: Hello there.');
  });

  /** An answer from Pi, as Pi writes one. */
  const answerFromPi = (manager: SessionManager, asked: string, text: string): void => {
    manager.appendMessage({ role: 'user', content: asked, timestamp: Date.now() });
    manager.appendMessage({
      role: 'assistant',
      content: [{ type: 'text', text }],
      api: 'anthropic-messages',
      provider: 'anthropic',
      model: 'claude',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'stop',
      timestamp: Date.now(),
    });
  };

  it('passes from Pi to the agent, back to Pi, and to the agent again', async () => {
    const pi = SessionManager.create(project, shelf);
    answerFromPi(pi, 'Make it blue', 'It is blue.');
    const sessionPath = pi.getSessionFile() ?? '';
    expect(await agentOf(sessionPath)).toBeNull();

    const session = await start(scripted(), { sessionPath });
    expect(session.history).toHaveLength(3);
    await session.prompt('command npm test');
    expect(heard('prompt')[0]?.text).toContain('Person: Make it blue\nAssistant: It is blue.');
    expect(await agentOf(sessionPath)).toBe(session.agent.id);
    session.dispose();

    // What Pi would send a model: every call directly followed by its result.
    const back = SessionManager.open(sessionPath);
    const messages = back.buildSessionContext().messages;
    expect(messages.map((one) => one.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'toolResult',
      'assistant',
    ]);
    answerFromPi(back, 'Now green', 'It is green.');
    expect(await agentOf(sessionPath)).toBeNull();

    const third = await start(scripted(), { sessionPath });
    await third.prompt('hello');
    const told = heard('prompt').at(-1)?.text ?? '';
    expect(heard('load')).toHaveLength(1);
    expect(told).toContain('Person: Now green\nAssistant: It is green.');
    expect(told).not.toContain('Make it blue');
  });

  it('forks into a conversation the original is not disturbed by', async () => {
    const session = await start();
    await session.prompt('hello');
    await session.prompt('look a.ts');
    const file = session.conversation;
    const copy = session.forkAfter(1) ?? '';
    expect(session.conversation).toBe(file);
    expect(session.moments).toHaveLength(2);

    const fork = await start(scripted(), { sessionPath: copy });
    expect(fork.moments.map((one) => one.said)).toEqual(['hello']);
    await fork.prompt('hello');
    // The agent's own session belongs to the original, so this is another.
    expect(heard('load')).toHaveLength(0);
    expect(heard('new')).toHaveLength(2);
    expect(heard('prompt').at(-1)?.text).toContain('Assistant: Hello there.');
  });

  it('goes back to a moment and forgets what came after', async () => {
    const session = await start();
    await session.prompt('hello');
    await session.prompt('look a.ts');
    const second = session.moments[1];
    expect(session.mark(second?.id ?? '', 'here')).toBe(true);
    expect(await session.tryAnotherDirection(second?.id ?? '')).toBe('look a.ts');
    expect(session.moments.map((one) => one.said)).toEqual(['hello']);
    await session.prompt('look b.ts');
    const told = heard('prompt').at(-1);
    expect(told?.sessionId).not.toBe(heard('new')[0]?.sessionId);
    expect(told?.text).toContain('Person: hello');
    expect(told?.text).not.toContain('a.ts');
  });
});

it('gives its process back when it is quiet, and starts it again', async () => {
  const session = await start(scripted('--resume'));
  await session.prompt('hello');
  expect(session.busy()).toBe(false);
  expect(await session.unload()).toBe(true);
  const providerId = providerOf(session.agent);
  expect(await session.useModel({ providerId, modelId: 'small' })).toBe(true);
  await session.prompt('hello');
  expect(heard('resume')).toHaveLength(1);
  expect(heard('model').map((one) => one.id)).toEqual(['small']);
});

it('starts a program that is installed as a script', async () => {
  const folder = join(home, 'a bin');
  mkdirSync(folder);
  const file = join(folder, windows ? 'scripted-agent.cmd' : 'scripted-agent');
  writeFileSync(
    file,
    windows
      ? `@"${process.execPath}" "${SCRIPT}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${SCRIPT}" "$@"\n`,
  );
  chmodSync(file, 0o755);
  const before = process.env['PATH'];
  process.env['PATH'] = `${folder}${delimiter}${before ?? ''}`;
  try {
    const session = await start(customAgent({ name: 'Installed', command: 'scripted-agent', args: [state] }));
    await session.prompt('hello');
    expect(spoken()).toBe('Hello there.');
  } finally {
    process.env['PATH'] = before;
  }
});
