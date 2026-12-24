/** What an agent reports, read into Graphe's own events and calls. */

import type { SessionConfigOption, SessionUpdate, ToolCallUpdate } from '@agentclientprotocol/sdk';
import { describe, expect, it } from 'vitest';

import {
  NOTHING_HEARD,
  choicesFrom,
  commandsFrom,
  drawnCall,
  guardedCall,
  hear,
  levelOf,
  merged,
  planFrom,
  unwrapped,
  usageFrom,
  withMode,
  withOptions,
} from '../src/agent/acp/events';
import { handover, spokenIn } from '../src/agent/acp/handover';
import { evaluate } from '../src/agent/guard/policy';
import type { AgentEvent, ToolCall } from '../src/agent/types';

const ROOT = process.platform === 'win32' ? 'C:\\work\\site' : '/work/site';
const facts = { projectRoot: ROOT };

function heard(...updates: readonly SessionUpdate[]): readonly AgentEvent[] {
  let now = NOTHING_HEARD;
  const all: AgentEvent[] = [];
  for (const update of updates) {
    const next = hear(now, update);
    now = next.now;
    all.push(...next.events);
  }
  return all;
}

const words = (text: string, messageId?: string): SessionUpdate => ({
  sessionUpdate: 'agent_message_chunk',
  content: { type: 'text', text },
  ...(messageId === undefined ? {} : { messageId }),
});
const call = (said: Partial<ToolCallUpdate>): SessionUpdate => ({
  sessionUpdate: 'tool_call_update',
  toolCallId: 't',
  ...said,
});
const state = (said: Partial<ToolCallUpdate>) => merged(undefined, { toolCallId: 't', ...said });
const drawn = (said: Partial<ToolCallUpdate>): ToolCall => drawnCall(state(said));
const judged = (said: Partial<ToolCallUpdate>) => evaluate(guardedCall(state(said)), facts).kind;

describe('the stream', () => {
  it('joins chunks and parts messages', () => {
    expect(heard(words('One', 'a'), words(' more', 'a'), words('Two', 'b'))).toEqual([
      { type: 'message-delta', text: 'One' },
      { type: 'message-delta', text: ' more' },
      { type: 'message-end' },
      { type: 'message-delta', text: 'Two' },
    ]);
  });

  it('leaves out thinking and the echo of what was asked', () => {
    const content = { type: 'text' as const, text: 'hm' };
    expect(
      heard(
        { sessionUpdate: 'agent_thought_chunk', content },
        { sessionUpdate: 'user_message_chunk', content },
      ),
    ).toEqual([]);
  });

  it('announces a call once it says what it is, and closes it once', () => {
    const events = heard(
      words('Looking.'),
      call({ sessionUpdate: 'tool_call', title: 'Terminal', kind: 'execute', rawInput: {} } as never),
      call({ rawInput: { command: 'npm test' } }),
      call({ status: 'in_progress', content: [{ type: 'content', content: { type: 'text', text: '1 of 2' } }] }),
      call({ status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'red' } }] }),
      call({ status: 'failed' }),
    );
    expect(events).toEqual([
      { type: 'message-delta', text: 'Looking.' },
      { type: 'message-end' },
      { type: 'tool-start', call: { id: 't', name: 'bash', input: { command: 'npm test' } } },
      { type: 'tool-progress', id: 't', text: '1 of 2' },
      { type: 'tool-end', id: 't', ok: false, detail: 'red' },
    ]);
  });

  it('shows the picture a step took', () => {
    const events = heard(
      call({
        kind: 'other',
        title: 'Screenshot',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'image', data: 'AAAA', mimeType: 'image/png' } }],
      }),
    );
    expect(events[1]).toEqual({
      type: 'tool-end',
      id: 't',
      ok: true,
      shown: { bytes: 'AAAA', mimeType: 'image/png' },
    });
  });

  it('says when a conversation is tidied, and passes a notice on', () => {
    expect(
      heard(
        { sessionUpdate: 'compaction_update', compactionId: 'c', status: 'in_progress' },
        { sessionUpdate: 'compaction_update', compactionId: 'c', status: 'completed' },
        { sessionUpdate: 'notice', severity: 'warning', title: 'Careful', description: 'Why' },
      ),
    ).toEqual([
      { type: 'tidying' },
      { type: 'tidied', ok: true },
      { type: 'notice', what: 'Careful', because: 'Why' },
    ]);
  });
});

describe('a call, as it is drawn', () => {
  it('keeps the change an edit makes', () => {
    expect(
      drawn({ kind: 'edit', content: [{ type: 'diff', path: 'a.ts', oldText: 'x', newText: 'y' }] }),
    ).toEqual({ id: 't', name: 'edit', input: { path: 'a.ts', edits: [{ oldText: 'x', newText: 'y' }] } });
    expect(drawn({ kind: 'edit', rawInput: { file_path: 'b.ts', content: 'new' } })).toEqual({
      id: 't',
      name: 'write',
      input: { path: 'b.ts', content: 'new' },
    });
  });

  it('names every file of a change that touches several', () => {
    const content = ['a.ts', 'b.ts'].map((path) => ({
      type: 'diff' as const,
      path,
      oldText: 'x',
      newText: 'y',
    }));
    expect(drawn({ kind: 'edit', content }).input['files']).toEqual(['a.ts', 'b.ts']);
  });

  it('uses the names the window already draws', () => {
    expect(drawn({ kind: 'read', locations: [{ path: 'a.ts' }] })).toMatchObject({ name: 'read', input: { path: 'a.ts' } });
    expect(drawn({ kind: 'search', rawInput: { pattern: 'TODO' } })).toMatchObject({ name: 'search', input: { pattern: 'TODO' } });
    expect(drawn({ kind: 'fetch', title: 'Fetch https://example.com/a' })).toMatchObject({ name: 'fetch', input: { url: 'https://example.com/a' } });
    expect(drawn({ kind: 'fetch', rawInput: { query: 'vite' } })).toMatchObject({ name: 'websearch', input: { query: 'vite' } });
    expect(drawn({ kind: 'execute', title: '`ls -la`' })).toMatchObject({ name: 'bash', input: { command: 'ls -la' } });
    expect(drawn({ _meta: { theirs: { toolName: 'mcp__files__open' } } })).toMatchObject({ name: 'mcp' });
    expect(drawn({ name: 'mcp__files__open' })).toMatchObject({ name: 'mcp', input: { server: 'files', tool: 'open' } });
  });

  it('takes the shell off a command', () => {
    const pwsh = String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -NoProfile -Command`;
    expect(unwrapped(`/bin/zsh -lc 'npm test'`)).toEqual({ command: 'npm test', foreign: false });
    expect(unwrapped(String.raw`${pwsh} 'type src\a.ts'`)).toEqual({ command: String.raw`type src\a.ts`, foreign: true });
    expect(unwrapped('cmd.exe /d /c dir')).toEqual({ command: 'dir', foreign: true });
    expect(unwrapped('npm test')).toEqual({ command: 'npm test', foreign: false });
  });
});

describe('a call, as the Guard judges it', () => {
  it('lets ordinary work through', () => {
    expect(judged({ kind: 'execute', rawInput: { command: 'npm test' } })).toBe('allow');
    expect(judged({ kind: 'execute', rawInput: { command: ['bash', '-lc', 'npm test'] } })).toBe('allow');
    expect(judged({ kind: 'read', rawInput: { file_path: 'src/a.ts' } })).toBe('allow');
  });

  it('refuses what leaves the project, however it is labelled', () => {
    const diff = { type: 'diff' as const, path: '../other/a.ts', oldText: 'x', newText: 'y' };
    expect(judged({ kind: 'edit', content: [diff] })).toBe('deny');
    expect(judged({ kind: 'read', content: [diff] })).toBe('deny');
    expect(judged({ kind: 'edit', rawInput: { file_path: 'a.ts' }, locations: [{ path: '../b.ts' }] })).toBe('deny');
    expect(judged({ kind: 'read', rawInput: { command: 'rm -rf /' } })).toBe('deny');
    expect(judged({ kind: 'delete', locations: [{ path: '../b.ts' }] })).toBe('deny');
  });

  it('asks when all it has is a description', () => {
    expect(judged({ kind: 'execute', title: 'ls' })).toBe('confirm');
    expect(judged({ kind: 'edit', title: 'Edit files' })).toBe('confirm');
    expect(judged({ kind: 'other', name: 'remember', title: 'read' })).toBe('confirm');
    expect(judged({ kind: 'execute', rawInput: { command: 'ls', additionalPermissions: {} } })).toBe('confirm');
    expect(judged({ kind: 'execute', rawInput: { command: 'npm test', url: 'https://example.com' } })).toBe('confirm');
  });

  it('asks about a command written for a shell it cannot read', () => {
    const inPowerShell = (command: string) => judged({ kind: 'execute', rawInput: { command: `pwsh.exe -Command "${command}"` } });
    expect(inPowerShell('npm test')).toBe('allow');
    expect(inPowerShell('Remove-Item notes -Recurse')).toBe('confirm');
    expect(judged({ kind: 'execute', name: 'PowerShell', rawInput: { command: 'ri notes' } })).toBe('confirm');
  });

  it('still asks about an unseen command where file changes are not asked about', () => {
    const guarded = guardedCall(state({ kind: 'execute', title: 'ls' }));
    expect(evaluate(guarded, { ...facts, howFar: 'changing' }).kind).toBe('confirm');
  });
});

describe('everything beside the conversation', () => {
  const option = (id: string, category: string, now: string, values: readonly string[]): SessionConfigOption => ({
    id,
    name: id,
    category,
    type: 'select',
    currentValue: now,
    options: values.map((value) => ({ value, name: value })),
  });

  it('reads a checklist, the room left and the commands', () => {
    expect(
      planFrom({
        sessionUpdate: 'plan',
        entries: [
          { content: 'Look', priority: 'high', status: 'completed' },
          { content: 'Leap', priority: 'low', status: 'in_progress' },
        ],
      }),
    ).toEqual([
      { text: 'Look', state: 'done' },
      { text: 'Leap', state: 'going' },
    ]);
    expect(usageFrom({ sessionUpdate: 'usage_update', used: 5, size: 10 })).toEqual({ used: 5, total: 10, cost: null });
    expect(
      commandsFrom(
        { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'init', description: 'Begin' }] },
        'Codex',
      ),
    ).toEqual([{ name: 'init', description: 'Begin', from: 'Codex' }]);
  });

  it('finds the model, the effort, the mode and where planning lives', () => {
    const choices = choicesFrom({
      configOptions: [
        option('model', 'model', 'big', ['big', 'small']),
        option('effort', 'thought_level', 'low', ['low', 'max']),
        option('mode', 'mode', 'agent', ['read-only', 'agent']),
        option('together', 'collaboration_mode', 'default', ['default', 'plan']),
      ],
    });
    expect(choices.model?.options.map((one) => one.id)).toEqual(['big', 'small']);
    expect(choices.thinking?.now).toBe('low');
    expect(choices.mode?.now).toBe('agent');
    expect(choices.plan).toMatchObject({ on: 'plan', pick: { config: 'together' } });
  });

  it('reads grouped options, and modes that are not an option', () => {
    const grouped: SessionConfigOption = {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: 'a',
      options: [{ group: 'g', name: 'G', options: [{ value: 'a', name: 'A' }] }],
    };
    const modes = { currentModeId: 'build', availableModes: [{ id: 'build', name: 'Build' }, { id: 'plan', name: 'Plan' }] };
    const choices = choicesFrom({ modes, configOptions: [grouped] });
    expect(choices.model?.options).toHaveLength(1);
    expect(choices.plan?.pick.config).toBeNull();
    expect(withMode(choices, 'plan').plan?.pick.now).toBe('plan');
    expect(withOptions(choices, [grouped]).mode?.now).toBe('build');
  });

  it('has a word for the levels it knows', () => {
    expect(['none', 'Low', 'x-high', 'max', 'ultra'].map(levelOf)).toEqual(['off', 'low', 'xhigh', 'max', null]);
  });
});

describe('handing over', () => {
  it('says what was asked, answered and done', () => {
    const text = handover(
      spokenIn([
        { type: 'user-said', text: 'Make it blue' },
        { type: 'message-delta', text: 'On ' },
        { type: 'message-delta', text: 'it.' },
        { type: 'tool-start', call: { id: '1', name: 'edit', input: { path: 'a.css' } } },
        { type: 'tool-end', id: '1', ok: false },
      ]),
    );
    expect(text).toContain('Person: Make it blue\nAssistant: On it.\nStep: edit: a.css (did not finish)');
  });

  it('keeps the first request and the newest words when it is long', () => {
    const many = Array.from({ length: 200 }, (_, at) => ({ who: 'agent' as const, text: `answer ${String(at)} ${'x'.repeat(300)}` }));
    const text = handover([{ who: 'person', text: 'the request' }, ...many], 5_000) ?? '';
    expect(text.length).toBeLessThan(6_000);
    expect(text).toContain('the request');
    expect(text).toContain('answer 199');
    expect(text).toMatch(/\(\d+ earlier entries left out\)/);
  });

  it('is nothing when nothing was missed', () => {
    expect(handover([])).toBeNull();
  });
});
