/** One agent's process, and the protocol spoken over its stdio. */

import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { Readable, Writable } from 'node:stream';

import {
  PROTOCOL_VERSION,
  RequestError,
  client,
  methods,
  ndJsonStream,
  type AgentCapabilities,
  type AgentRequestMethod,
  type AgentRequestParamsByMethod,
  type AgentRequestResponsesByMethod,
  type AuthMethod,
  type ClientConnection,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionNotification,
} from '@agentclientprotocol/sdk';

import { onWindows, searchPath } from '../../platform/path';
import { endTree } from '../../platform/processes';
import { startable } from '../../platform/program';
import * as noted from '../../share/spawned';
import { AdapterError } from '../pi/adapter';
import { mask } from '../pi/redact';
import { launchOf, type Agent } from './agents';

export type TroubleKind = 'missing' | 'sign-in' | 'exited' | 'silent' | 'refused';

/** One plain sentence, and what the agent itself said underneath it. */
export class AcpError extends AdapterError {
  constructor(
    readonly kind: TroubleKind,
    message: string,
    readonly detail: string,
  ) {
    super(message, detail === '' ? undefined : { cause: detail });
    this.name = 'AcpError';
  }
}

export type AcpHandlers = {
  update: (said: SessionNotification) => void;
  permit: (
    asked: RequestPermissionRequest,
    withdrawn: AbortSignal,
  ) => Promise<RequestPermissionResponse>;
  /** The process is gone and this side did not end it. */
  gone: (trouble: AcpError) => void;
};

export type Patience = {
  /** Minutes, because the first start of an adapter downloads it. */
  start: number;
  session: number;
  /** For settings: a mode, a model, a line pushed into a turn. */
  setting: number;
};

export const PATIENCE: Patience = { start: 240_000, session: 90_000, setting: 15_000 };

/** How much of its error output is kept, for the detail under the sentence. */
const MOST_CHATTER = 4_000;
/** How long the last of its output is waited for once the process has ended. */
const LAST_WORDS_MS = 300;
const POLITE_MS = 2_000;
/** Windows lists what is running before it can end any of it. */
const WINDOWS_MS = 15_000;

const AUTH_REQUIRED = -32000;
/** Agents that report a missing sign-in as an ordinary failure. */
const SAYS_SIGN_IN =
  /not (logged|signed) in|authentication (is )?required|please (run \S+ )?(log|sign)\s?in|\/login\b/i;

/** Its environment is this app's, with the wider search path and nothing that
 *  would make it think it is running inside something else. */
function environmentFor(agent: Agent): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: searchPath(), NO_COLOR: '1' };
  for (const name of [...agent.without, 'ELECTRON_RUN_AS_NODE']) delete env[name];
  return env;
}

export class AcpConnection {
  capabilities: AgentCapabilities = {};
  authMethods: readonly AuthMethod[] = [];
  /** What it calls itself, for the diagnostics. */
  calls: { name: string; version: string } | null = null;
  /** Whether a line can join a turn already running. */
  steers = false;

  private readonly child: ChildProcessByStdio<Writable, Readable, Readable>;
  private readonly wire: ClientConnection;
  private readonly since: number;
  private chatter = '';
  private ending = false;
  private over: AcpError | null = null;
  private readonly exited: Promise<void>;

  /** Starts the process. Throws when there is no program to start. */
  constructor(
    private readonly agent: Agent,
    folder: string,
    handlers: AcpHandlers,
    private readonly patience: Patience = PATIENCE,
  ) {
    const launch = launchOf(agent);
    if ('missing' in launch) {
      throw new AcpError(
        'missing',
        launch.missing === agent.name
          ? `${agent.name} is not installed on this computer.`
          : `${agent.name} needs ${launch.missing}, which is not installed on this computer.`,
        '',
      );
    }
    const start = startable(launch.command, launch.args);
    this.child = spawn(start.command, start.args, {
      ...start.extra,
      cwd: folder,
      env: environmentFor(agent),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      // Its own group, so ending it ends what it started.
      detached: !onWindows,
    });
    const pid = this.child.pid;
    this.since = Date.now();
    noted.started({ pid, what: agent.name, kind: 'other', project: folder });

    this.child.stdin.on('error', () => undefined);
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (text: string) => {
      this.chatter = `${this.chatter}${text}`.slice(-MOST_CHATTER);
    });

    const { promise, resolve } = Promise.withResolvers<void>();
    this.exited = promise;
    const finished = (how: string): void => {
      if (this.over !== null) return;
      this.over = new AcpError(
        'exited',
        `${agent.name} stopped before it finished.`,
        [how, this.said()].filter((part) => part !== '').join('\n'),
      );
      noted.ended(pid);
      // Anything it left behind in its group goes with it.
      if (pid !== undefined && !onWindows) endTree({ pid, since: this.since }, 'SIGKILL');
      this.wire.close(this.over);
      resolve();
      if (!this.ending) handlers.gone(this.over);
    };
    this.child.once('error', (cause) => finished(cause.message));
    this.child.once('exit', (code, signal) => {
      const how = signal === null ? `It ended with code ${String(code)}.` : `It ended on ${signal}.`;
      const last = setTimeout(() => finished(how), LAST_WORDS_MS);
      this.child.once('close', () => {
        clearTimeout(last);
        finished(how);
      });
    });

    this.wire = client({ name: 'graphe' })
      .onNotification(methods.client.session.update, ({ params }) => handlers.update(params))
      .onRequest(methods.client.session.requestPermission, ({ params, signal }) =>
        handlers.permit(params, signal),
      )
      .connect(
        ndJsonStream(
          Writable.toWeb(this.child.stdin) as WritableStream<Uint8Array>,
          Readable.toWeb(this.child.stdout) as unknown as ReadableStream<Uint8Array>,
        ),
      );
  }

  /** Agree on a version and learn what it can do. Files and terminals are not
   *  offered: the agent uses its own, and asks before it does. */
  async initialize(version: string): Promise<void> {
    const answer = await this.ask(
      methods.agent.initialize,
      {
        protocolVersion: PROTOCOL_VERSION,
        clientInfo: { name: 'graphe', title: 'Graphe', version },
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          session: { compaction: {}, notices: {} },
        },
      },
      this.patience.start,
    );
    if (answer.protocolVersion !== PROTOCOL_VERSION) {
      throw new AcpError(
        'refused',
        `This version of ${this.agent.name} does not work with Graphe. Update it and try again.`,
        `It speaks version ${String(answer.protocolVersion)} of the protocol; Graphe speaks ${String(PROTOCOL_VERSION)}.`,
      );
    }
    this.capabilities = answer.agentCapabilities ?? {};
    this.authMethods = answer.authMethods ?? [];
    this.calls =
      answer.agentInfo == null
        ? null
        : { name: answer.agentInfo.name, version: answer.agentInfo.version };
    const steering = answer._meta?.['steering'];
    this.steers =
      typeof steering === 'object' &&
      steering !== null &&
      (steering as { supported?: unknown }).supported === true;
  }

  /** One request. Without a patience it waits for as long as the process lives. */
  async ask<Method extends AgentRequestMethod>(
    method: Method,
    params: AgentRequestParamsByMethod[Method],
    patience?: number,
  ): Promise<AgentRequestResponsesByMethod[Method]> {
    return this.bounded(this.wire.agent.request(method, params), patience);
  }

  /** The same for a method the protocol leaves to the agents. */
  async askExtra(method: string, params: unknown, patience: number): Promise<unknown> {
    return this.bounded(this.wire.agent.request<unknown, unknown>(method, params), patience);
  }

  cancel(sessionId: string): void {
    void this.wire.agent.notify(methods.agent.session.cancel, { sessionId }).catch(() => undefined);
  }

  get alive(): boolean {
    return this.over === null && !this.ending;
  }

  /** End it and everything it started. Resolves once it has gone. */
  async dispose(): Promise<void> {
    this.ending = true;
    this.wire.close(new Error('closed'));
    const pid = this.child.pid;
    if (this.over !== null || pid === undefined) return;
    const root = { pid, since: this.since };
    endTree(root, 'SIGTERM');
    const harder = setTimeout(
      () => (onWindows ? this.child.kill() : endTree(root, 'SIGKILL')),
      onWindows ? WINDOWS_MS : POLITE_MS,
    );
    await this.exited;
    clearTimeout(harder);
  }

  private async bounded<T>(asked: Promise<T>, patience?: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      if (patience === undefined) return await asked;
      const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(new AcpError('silent', `${this.agent.name} did not answer in time.`, this.said())),
          patience,
        );
      });
      return await Promise.race([asked, late]);
    } catch (cause) {
      throw await this.explained(cause);
    } finally {
      clearTimeout(timer);
    }
  }

  private async explained(cause: unknown): Promise<AcpError> {
    if (cause instanceof AcpError) return cause;
    if (!(cause instanceof RequestError)) {
      // The pipe closes a moment before the exit is known, and the exit is the reason.
      await Promise.race([
        this.exited,
        new Promise((resolve) => setTimeout(resolve, LAST_WORDS_MS * 2)),
      ]);
      if (this.over !== null) return this.over;
    }
    const message = cause instanceof Error ? cause.message : String(cause);
    const data = cause instanceof RequestError ? wordsIn(cause.data) : '';
    const detail = mask([message, data, this.said()].filter((part) => part !== '').join('\n'));
    if (
      (cause instanceof RequestError && cause.code === AUTH_REQUIRED) ||
      SAYS_SIGN_IN.test(`${message}\n${data}`)
    ) {
      return new AcpError('sign-in', `${this.agent.name} is not signed in on this computer.`, detail);
    }
    return new AcpError('refused', `${this.agent.name} could not do that: ${mask(message)}`, detail);
  }

  private said(): string {
    return mask(this.chatter.trim());
  }
}

function wordsIn(data: unknown): string {
  if (data === undefined || data === null) return '';
  if (typeof data === 'string') return data;
  try {
    return JSON.stringify(data);
  } catch {
    return '';
  }
}
