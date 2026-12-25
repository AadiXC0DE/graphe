/** An agent that does what the last line of the message says.
 *
 * Plain node over the protocol's own agent side, so a test speaks to a real
 * process. Everything it is asked is written to `<state>/heard.jsonl`, and the
 * sessions it knows are files beside it.
 *
 *   node acp-agent.mjs <state folder> [--resume] [--no-load] [--signed-out]
 *                      [--silent] [--steers] [--modes-only]
 *                      [--plans-apart]
 */

import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';

import { RequestError, agent, ndJsonStream } from '@agentclientprotocol/sdk';

const [state, ...flags] = process.argv.slice(2);
const on = (flag) => flags.includes(flag);
const heard = (what, more = {}) =>
  appendFileSync(join(state, 'heard.jsonl'), `${JSON.stringify({ what, ...more })}\n`);
const fileOf = (sessionId) => join(state, `${sessionId}.session`);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whoever is waiting to hear that the turn was cancelled. */
let cancelled = () => undefined;
let current = { model: 'big', effort: 'medium', mode: 'free', together: 'default' };

const modes = [
  { id: 'free', name: 'Free' },
  { id: 'careful', name: 'Careful' },
  ...(on('--plans-apart') ? [] : [{ id: 'plan', name: 'Plan' }]),
];
const select = (id, category, now, options) => ({
  id,
  name: id,
  category,
  type: 'select',
  currentValue: now,
  options: options.map((value) => ({ value, name: value })),
});
const configOptions = () => [
  select('model', 'model', current.model, ['big', 'small']),
  select('effort', 'thought_level', current.effort, ['default', 'low', 'medium', 'high']),
  ...(on('--plans-apart') ? [select('together', 'collaboration_mode', current.together, ['default', 'plan'])] : []),
  ...(on('--modes-only') ? [] : [select('mode', 'mode', current.mode, modes.map((one) => one.id))]),
];
const choices = () => ({
  configOptions: configOptions(),
  ...(on('--modes-only') ? { modes: { currentModeId: current.mode, availableModes: modes } } : {}),
});

const once = [
  { optionId: 'always', name: 'Always', kind: 'allow_always' },
  { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
  { optionId: 'no', name: 'No', kind: 'reject_once' },
];

async function turn(client, sessionId, text) {
  const tell = (update) => client.notify('session/update', { sessionId, update });
  const speak = (words) =>
    tell({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
  const said = text.split('\n').pop().trim();
  const [verb, ...rest] = said.split(' ');
  const about = rest.join(' ');

  /** One step that asks first, the way the real adapters do. */
  const ask = async (call, options = once) => {
    await tell({ sessionUpdate: 'tool_call', status: 'pending', title: 'A step', ...call });
    const answer = await client.request('session/request_permission', {
      sessionId,
      toolCall: { title: 'A step', ...call },
      options,
    });
    heard('answered', { outcome: answer.outcome });
    const ran = answer.outcome.outcome === 'selected' && answer.outcome.optionId === 'yes';
    await tell({
      sessionUpdate: 'tool_call_update',
      toolCallId: call.toolCallId,
      status: ran ? 'completed' : 'failed',
      content: [{ type: 'content', content: { type: 'text', text: ran ? 'it ran' : 'refused' } }],
    });
    return ran;
  };

  switch (verb) {
    case 'command': {
      await speak('Let me see. ');
      const ran = await ask({ toolCallId: 'c1', kind: 'execute', rawInput: { command: about } });
      await speak(ran ? 'Done.' : 'Left alone.');
      break;
    }
    case 'write':
      await ask({
        toolCallId: 'w1',
        kind: 'edit',
        rawInput: { file_path: about },
        content: [{ type: 'diff', path: about, oldText: 'a', newText: 'b' }],
      });
      break;
    case 'forever':
      await ask({ toolCallId: 'f1', kind: 'execute', rawInput: { command: 'npm test' } }, [once[0], once[2]]);
      break;
    case 'propose':
      await ask({ toolCallId: 'p1', kind: 'switch_mode', rawInput: { plan: '1. Look\n2. Leap' } });
      break;
    case 'look':
      await tell({
        sessionUpdate: 'tool_call',
        toolCallId: 'r1',
        kind: 'read',
        status: 'completed',
        title: 'Read',
        rawInput: { file_path: about },
        rawOutput: 'the contents',
      });
      await speak('Read it.');
      break;
    case 'overlap':
      for (const id of ['a', 'b']) {
        await tell({
          sessionUpdate: 'tool_call',
          toolCallId: id,
          kind: 'execute',
          status: 'in_progress',
          title: id,
          rawInput: { command: `echo ${id}` },
        });
      }
      await pause(60);
      for (const id of ['b', 'a']) {
        await tell({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: id });
      }
      break;
    case 'cost':
      await tell({
        sessionUpdate: 'usage_update',
        used: 500,
        size: 1000,
        cost: { amount: Number(about), currency: 'USD' },
      });
      await speak('Counted.');
      break;
    case 'wait': {
      const over = new Promise((resolve) => {
        cancelled = resolve;
      });
      await speak('Waiting.');
      await over;
      return { stopReason: 'cancelled' };
    }
    case 'deaf':
      await speak('Going on.');
      await tell({
        sessionUpdate: 'tool_call',
        toolCallId: 'd1',
        kind: 'execute',
        status: 'in_progress',
        title: 'a long one',
        rawInput: { command: 'npm run build' },
      });
      await new Promise(() => undefined);
      break;
    case 'die':
      await speak('About to');
      await pause(30);
      process.stderr.write('the floor gave way\n');
      process.exit(3);
      break;
    case 'slow':
      await speak('Slowly. ');
      await pause(150);
      await speak('There.');
      break;
    default:
      await speak('Hello ');
      await speak('there.');
  }
  return { stopReason: 'end_turn' };
}

agent({ name: 'scripted' })
  .onRequest('initialize', async () => {
    if (on('--silent')) await new Promise(() => undefined);
    return {
      protocolVersion: 1,
      agentInfo: { name: 'scripted', version: '1.0.0' },
      agentCapabilities: {
        loadSession: !on('--no-load'),
        promptCapabilities: {},
        sessionCapabilities: on('--resume') ? { resume: {} } : {},
      },
      ...(on('--steers') ? { _meta: { steering: { supported: true } } } : {}),
    };
  })
  .onRequest('session/new', async ({ params, client }) => {
    if (on('--signed-out')) throw RequestError.authRequired();
    const sessionId = `s-${process.pid}-${Date.now()}`;
    writeFileSync(fileOf(sessionId), '');
    heard('new', { sessionId, cwd: params.cwd });
    setTimeout(() => {
      void client.notify('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'available_commands_update',
          availableCommands: [{ name: 'compact', description: 'Make it shorter' }],
        },
      });
    }, 0);
    return { sessionId, ...choices() };
  })
  .onRequest('session/load', async ({ params: { sessionId }, client }) => {
    heard('load', { sessionId });
    if (!existsSync(fileOf(sessionId))) throw RequestError.resourceNotFound(sessionId);
    await client.notify('session/update', {
      sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'REPLAYED' } },
    });
    return choices();
  })
  .onRequest('session/resume', async ({ params: { sessionId } }) => {
    heard('resume', { sessionId });
    if (!existsSync(fileOf(sessionId))) throw RequestError.resourceNotFound(sessionId);
    return choices();
  })
  .onRequest('session/set_mode', async ({ params }) => {
    heard('mode', { id: params.modeId });
    current.mode = params.modeId;
    return {};
  })
  .onRequest('session/set_config_option', async ({ params }) => {
    heard(params.configId, { id: params.value });
    current = { ...current, [params.configId]: params.value };
    return { configOptions: configOptions() };
  })
  .onRequest('session/prompt', async ({ params: { sessionId, prompt }, client }) => {
    const text = prompt.map((one) => one.text ?? `[${one.type}]`).join('');
    heard('prompt', { sessionId, text });
    return turn(client, sessionId, text);
  })
  .onRequest('_session/steering', (params) => params, async ({ params }) => {
    heard('steer', { text: params.prompt[0].text });
    return { outcome: 'injected' };
  })
  .onNotification('session/cancel', () => {
    heard('cancel');
    cancelled();
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
