/** The commands and events the child session speaks, against the installed
 *  Pi's own documentation.
 *
 * Pi is pre-1.0 and has shipped three SDK-breaking changes in six weeks. The
 * child session is a client of Pi's RPC mode written against `docs/rpc.md`, and
 * the failure this prevents is the quiet one: Pi renames a command, the child
 * answers `success: false`, and a conversation stops being steerable — or a
 * dialog stops arriving — with nothing in the window saying why.
 *
 * So the names are asserted against the installed types and documents rather
 * than from memory. A Pi bump that moves one of them fails here first, by name, before it
 * reaches a person. `tests/pinned-runtime.test.ts` holds the pin itself; this is
 * the half that says what the pin has to keep.
 *
 * It also starts one real child and asks it the commands that have no side
 * effect on a fresh session, so a command that is documented and *not served*
 * is caught too — documentation alone cannot say that.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startRuntime, type ChildRuntime } from '../electron/services/runtime-supervisor';
import { argsFor } from '../src/agent/pi/child-session';
import type { CreateSessionOptions } from '../src/agent/pi/adapter';

/* -------------------------------------------------------------------------- */
/* The document the child session is written against                           */
/* -------------------------------------------------------------------------- */

const PI = '@earendil-works/pi-coding-agent';
const appRoot = fileURLToPath(new URL('..', import.meta.url));

/** Every command `child-session.ts` sends. Read as a list rather than scraped
 *  out of the source: a test that derived the list from the code would agree
 *  with the code whatever either of them said. */
const COMMANDS = [
  'prompt',
  'steer',
  'abort',
  'get_state',
  'set_model',
  'set_thinking_level',
] as const;

/** Every event `child-session.ts` reads a field out of, and the fields that code
 *  touches off the record. */
const EVENTS = [
  { name: 'agent_start', fields: [] },
  { name: 'message_update', fields: ['assistantMessageEvent'] },
  { name: 'tool_execution_start', fields: ['toolCallId', 'toolName', 'args'] },
  { name: 'tool_execution_end', fields: ['toolCallId', 'toolName', 'result', 'isError'] },
  { name: 'agent_end', fields: ['messages', 'willRetry'] },
  { name: 'agent_settled', fields: [] },
] as const;

/** Pi's own protocol types, as installed: what the other side compiles to. */
let types = '';
let commands = '';
let events = '';
let framing = '';

beforeAll(async () => {
  const pi = join(appRoot, 'node_modules', PI);
  const read = (...parts: string[]): Promise<string> => readFile(join(pi, ...parts), 'utf8');
  [types, commands, events, framing] = await Promise.all([
    read('dist', 'modes', 'rpc', 'rpc-types.d.ts'),
    read('docs', 'rpc-commands.md'),
    read('docs', 'json.md'),
    read('docs', 'rpc.md'),
  ]);
}, 30_000);

/** The members declared beside `type: "name"`, up to the end of that shape. */
function shapeOf(name: string): string {
  const from = types.indexOf(`type: "${name}";`);
  return from === -1 ? '' : types.slice(types.lastIndexOf('{', from), types.indexOf('}', from));
}

describe('the commands the child session speaks', () => {
  it('are the ones the installed Pi takes, by name', () => {
    for (const command of COMMANDS) {
      expect(types, `${command} is not a command any more`).toContain(`type: "${command}";`);
    }
  });

  it('carry what this side sends', () => {
    for (const field of ['message: string', 'images?:', 'streamingBehavior?:']) {
      expect(shapeOf('prompt')).toContain(field);
    }
    expect(shapeOf('steer')).toContain('message: string');
    expect(shapeOf('set_model')).toContain('provider: string');
    expect(shapeOf('set_model')).toContain('modelId: string');
    expect(shapeOf('set_thinking_level')).toContain('level:');
    expect(commands).toContain('"mimeType": "image/png"');
    expect(commands).toContain('`"followUp"`');
  });

  it('are answered with the fields the child session reads', () => {
    expect(types).toContain('type: "response";');
    expect(types).toContain('success: true;');
    for (const field of ['sessionFile', 'sessionName', 'thinkingLevel']) {
      expect(commands, `get_state no longer answers with ${field}`).toContain(`"${field}":`);
    }
    for (const level of ['off', 'minimal', 'low', 'medium', 'high']) {
      expect(commands, `${level} is not a documented thinking level`).toContain(`"${level}"`);
    }
  });
});

describe('the events the child session reads', () => {
  it('are documented, with every field it reads off them', () => {
    for (const event of EVENTS) {
      expect(events, `${event.name} is not an event any more`).toContain(event.name);
      for (const field of event.fields) {
        expect(events, `${event.name} no longer documents ${field}`).toContain(field);
      }
    }
  });

  it('says the framing is LF and only LF, which is what the reader assumes', () => {
    // The one place a mistake is silent rather than loud: `readline` splits on
    // U+2028 and U+2029 as well, and both are legal inside a JSON string.
    expect(framing).toContain('split records only on LF');
    expect(framing).toContain('`readline` also splits on `U+2028` and `U+2029`');
  });

  it('asks for a dialog in the shapes this side draws, and takes its answers', () => {
    for (const method of ['select', 'confirm', 'input', 'editor']) {
      expect(types, `${method} is not a dialog any more`).toContain(`method: "${method}";`);
    }
    expect(types).toContain('type: "extension_ui_request";');
    expect(types).toContain('type: "extension_ui_response";');
    expect(types).toContain('cancelled: true;');
  });
});

describe('the version this contract was read off', () => {
  it('is the pinned one, so a Pi bump fails here first', async () => {
    const manifest = JSON.parse(await readFile(join(appRoot, 'package.json'), 'utf8')) as Record<string, unknown>;
    const pinned = (manifest['dependencies'] as Record<string, string>)[PI];
    const installed = JSON.parse(
      await readFile(join(appRoot, 'node_modules', PI, 'package.json'), 'utf8'),
    ) as Record<string, unknown>;
    /* The document these names were taken from is the one belonging to the
       version on disk. A bump that changes `docs/rpc.md` without changing the
       command names still shows up here, as a version mismatch beside the
       document this file asserts against — which is what "fails here first"
       has to mean for a pre-1.0 dependency. */
    expect(installed['version']).toBe(pinned);
    expect(inspected).toBe(pinned);
  });
});

/** The Pi version whose `docs/rpc.md` this file asserts against. Bump it in the
 *  same commit as the dependency, having read what moved. */
const inspected = '1.11.0';

/* -------------------------------------------------------------------------- */
/* One real child, so "documented" and "served" are both true                  */
/* -------------------------------------------------------------------------- */

const USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

let root = '';
let project = '';
let sessions = '';
let agentDir = '';
let program = '';
let runtime: ChildRuntime | null = null;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'graphe-rpc-contract-'));
  project = join(root, 'project');
  sessions = join(root, 'sessions');
  agentDir = join(root, 'agent');
  await mkdir(project, { recursive: true });
  await mkdir(sessions, { recursive: true });
  await mkdir(join(agentDir, 'extensions'), { recursive: true });
  await writeFile(join(project, 'README.md'), '# a project\n', 'utf8');

  const provider = await scripted();
  await writeFile(
    join(agentDir, 'extensions', 'scripted-provider.mjs'),
    `export default function provider(pi) {
  pi.registerProvider('graphe-scripted', {
    name: 'Scripted test model',
    baseUrl: ${JSON.stringify(provider)},
    api: 'pi-messages',
    apiKey: 'scripted',
    models: [{
      id: 'scripted',
      name: 'Scripted replies',
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 200000,
      maxTokens: 8192,
    }],
  });
}
`,
    'utf8',
  );

  program = join(root, 'runtime-child.mjs');
  await build({
    entryPoints: [fileURLToPath(new URL('../src/agent/pi/runtime-child.ts', import.meta.url))],
    outfile: program,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    minify: false,
    logLevel: 'silent',
    external: [PI],
    banner: {
      js: [
        "import { createRequire as __createRequire } from 'node:module';",
        'const require = __createRequire(import.meta.url);',
      ].join('\n'),
    },
  });
  process.env['GRAPHE_RUNTIME_CHILD'] = program;

  // The same arguments `argsFor` builds for a real conversation, so what is
  // being tested is the call the app really makes rather than one a test
  // invented.
  const options: CreateSessionOptions = {
    projectRoot: project,
    agentDir,
    sessionDir: sessions,
    fresh: true,
    model: { providerId: 'graphe-scripted', modelId: 'scripted' },
    onEvent: () => undefined,
  };
  runtime = await startRuntime({
    cwd: project,
    agentDir,
    args: await argsFor(options, agentDir),
    judge: () => Promise.resolve({ block: false }),
  });
}, 180_000);

afterAll(async () => {
  await runtime?.stop().catch(() => undefined);
  delete process.env['GRAPHE_RUNTIME_CHILD'];
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
}, 60_000);

/** A model that answers Pi's own message protocol, so the child really boots
 *  with a model it can name. Without one there is no catalogue for `get_state`
 *  or `set_model` to answer about. */
async function scripted(): Promise<string> {
  const server: Server = createServer((request, response) => {
    void (async () => {
      for await (const _ of request) {
        // Nothing here reads the prompt: this file is about the shapes.
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (event: unknown): void => {
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      send({ type: 'start' });
      send({ type: 'text_start', contentIndex: 0 });
      send({ type: 'text_delta', contentIndex: 0, delta: 'ok' });
      send({ type: 'text_end', contentIndex: 0, content: 'ok' });
      send({ type: 'done', reason: 'stop', usage: USAGE });
      response.end();
    })().catch(() => response.destroy());
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', () => listening.resolve());
  await listening.promise;
  const at = server.address() as AddressInfo | null;
  if (at === null) throw new Error('the scripted model has no port');
  return `http://127.0.0.1:${String(at.port)}`;
}

describe('one real child, served rather than merely documented', () => {
  it('answers get_state with the fields the session reads off it', async () => {
    expect(runtime).not.toBeNull();
    if (runtime === null) return;
    const answer = await runtime.send({ type: 'get_state' });
    expect(answer['success']).toBe(true);
    expect(answer['command']).toBe('get_state');
    const data = answer['data'];
    expect(data).toBeTypeOf('object');
    const state = data as Record<string, unknown>;
    // Exactly the fields `Hosted` reads: the file the transcript is at, the
    // name on the shelf, how deep the model is thinking, and the room left.
    expect(state['sessionFile']).toBeTypeOf('string');
    expect(state['sessionFile']).toContain(sessions);
    expect(state['thinkingLevel']).toBeTypeOf('string');
    expect(state['model']).toBeTypeOf('object');
    const model = state['model'] as Record<string, unknown>;
    expect(model['provider']).toBe('graphe-scripted');
    expect(model['id']).toBe('scripted');
  }, 120_000);

  it('serves every command the child session sends', async () => {
    expect(runtime).not.toBeNull();
    if (runtime === null) return;
    // Only the ones with no side effect on a fresh session, and each is
    // asserted to be answered *as that command* — a name Pi moved would come
    // back as a failure, which is the whole failure this catches.
    for (const [command, body] of [
      ['set_thinking_level', { level: 'low' }],
      ['set_model', { provider: 'graphe-scripted', modelId: 'scripted' }],
      ['steer', { message: 'this goes nowhere yet' }],
    ] as const) {
      const answer = await runtime.send({ type: command, ...body });
      expect(answer['command'], `${command} was not answered as itself`).toBe(command);
      expect(answer['success'], `${command} was refused by the installed Pi`).toBe(true);
    }
  }, 120_000);

  it('answers abort as itself with nothing in flight', async () => {
    expect(runtime).not.toBeNull();
    if (runtime === null) return;
    const answer = await runtime.send({ type: 'abort' });
    expect(answer['command']).toBe('abort');
    expect(answer['success']).toBe(true);
  }, 120_000);

  it('streams the events the child session reads, in the document’s own names', async () => {
    expect(runtime).not.toBeNull();
    if (runtime === null) return;
    const seen: string[] = [];
    /** Pi's own `agent_settled`, which the session waits for. Resolved by the
     *  listener rather than by a clock, so the wait ends when the child ends it. */
    const settled = Promise.withResolvers<void>();
    const drop = runtime.onEvent((event) => {
      const type = event['type'];
      if (typeof type === 'string') seen.push(type);
      if (type === 'agent_settled') settled.resolve();
    });

    await runtime.send({ type: 'prompt', message: 'say something', streamingBehavior: 'followUp' });
    // The test's own patience is the only deadline here: a child that never
    // settles fails on it with every event it did send still in hand.
    await settled.promise;
    drop();

    for (const event of ['agent_start', 'message_update', 'agent_end', 'agent_settled'] as const) {
      expect(seen, `${event} never arrived from the installed Pi`).toContain(event);
    }
    expect(seen.length).toBeGreaterThan(3);
  }, 150_000);
});
