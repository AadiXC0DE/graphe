/** Who answers a conversation: Pi with one of its models, or an agent already
 *  installed on this computer.
 *
 * An agent is offered beside the accounts, as one more thing to choose a model
 * from. What it can do is only known once it has been started, so what it said
 * last time is kept and offered until it says something else.
 */

import { readFile } from 'node:fs/promises';

import {
  agentById,
  agentIn,
  agentsHere,
  providerOf,
  type AgentHere,
  type CustomAgent,
} from '../../src/agent/acp/agents';
import { agentOf, openAcpSession, type AcpSession } from '../../src/agent/acp/session';
import type { CreateSessionOptions, GrapheSession } from '../../src/agent/pi/adapter';
import { AdapterError, createSession } from '../../src/agent/pi/adapter';
import { writeAtomically } from '../../src/lib/atomic';
import {
  AGENT_DEFAULT,
  type ModelChoice,
  type ModelOption,
  type ProviderAuth,
  type ThinkingLevel,
} from '../../src/lib/ipc';

type Learned = { models: readonly { id: string; label: string }[]; thinking: readonly ThinkingLevel[] };

/** Whether two choices are answered by the same runtime, so that moving between
 *  them is a setting rather than a different session. */
export function sameRuntime(one: ModelChoice | null, other: ModelChoice | null): boolean {
  const runtime = (choice: ModelChoice | null): string | null =>
    choice === null ? null : agentIn(choice.providerId);
  return runtime(one) === runtime(other);
}

/** What a saved conversation should be answered by: what it chose, else the
 *  agent that answered it last, else what new conversations get. */
export async function choiceFor(
  transcript: string | null,
  chosen: ModelChoice | null,
  otherwise: ModelChoice | null,
): Promise<ModelChoice | null> {
  if (chosen !== null) return chosen;
  if (transcript === null) return otherwise;
  const id = await agentOf(transcript).catch(() => null);
  if (id !== null) return { providerId: providerOf({ id }), modelId: AGENT_DEFAULT };
  // Pi's own, so an agent chosen for new conversations since is not moved in.
  return otherwise !== null && agentIn(otherwise.providerId) !== null ? null : otherwise;
}

/** Long enough that switching tabs costs nothing. */
const QUIET_MS = 10 * 60_000;

export class Answering {
  private learned: Record<string, Learned> | null = null;
  /** Every agent conversation opened, so a quiet one's process can be given
   *  back: each holds a few hundred megabytes whether or not it is asked. */
  private readonly agents = new Set<AcpSession>();

  constructor(
    private readonly file: string,
    private readonly custom: () => readonly CustomAgent[],
    private readonly changed: () => void,
  ) {}

  /** Every agent on this computer, in the shape an account is offered in. The
   *  ones that are not here follow, so they can be found and installed. */
  async providers(): Promise<readonly ProviderAuth[]> {
    // Only what is added by hand: a test run must not find the agents of
    // whoever is sitting at the machine.
    const listed = process.env['GRAPHE_AGENTS'] === 'added'
      ? agentsHere(this.custom()).filter((one) => one.custom)
      : agentsHere(this.custom());
    const known = await this.known();
    return [...listed]
      .sort((a, b) => Number(b.installed) - Number(a.installed))
      .map((agent) => offered(agent, known[agent.id]));
  }

  /** Open a conversation with whoever its model belongs to. */
  async open(options: CreateSessionOptions): Promise<GrapheSession> {
    const id = options.model == null ? null : agentIn(options.model.providerId);
    if (id === null) return createSession(options);
    const agent = agentById(id, this.custom());
    if (agent === null) throw new AdapterError('That agent is not on the list any more. Choose another model.');
    const session = await openAcpSession(options, agent, { ready: (one) => void this.learn(one) });
    this.agents.add(session);
    return session;
  }

  /** Give back the process of every conversation nobody has asked anything of
   *  for a while. It is started again by the next message. */
  async rest(now = Date.now(), quietFor = QUIET_MS): Promise<number> {
    let rested = 0;
    for (const session of this.agents) {
      if (session.over) this.agents.delete(session);
      else if (now - (session.activeAt() ?? session.openedAt) >= quietFor && (await session.unload())) rested += 1;
    }
    return rested;
  }

  private async learn(session: AcpSession): Promise<void> {
    if (session.models.length === 0) return;
    const now: Learned = {
      models: session.models.map((one) => ({ id: one.id, label: one.name })),
      thinking: session.thinkingLevels,
    };
    const known = await this.known();
    if (JSON.stringify(known[session.agent.id]) === JSON.stringify(now)) return;
    this.learned = { ...known, [session.agent.id]: now };
    await writeAtomically(this.file, `${JSON.stringify(this.learned, null, 2)}\n`).catch(() => undefined);
    this.changed();
  }

  private async known(): Promise<Record<string, Learned>> {
    if (this.learned !== null) return this.learned;
    const text = await readFile(this.file, 'utf8').catch(() => '{}');
    this.learned = readLearned(text);
    return this.learned;
  }
}

/** Off a disk, where anything can have happened to it. */
export function readLearned(text: string): Record<string, Learned> {
  let held: unknown;
  try {
    held = JSON.parse(text);
  } catch {
    return {};
  }
  if (typeof held !== 'object' || held === null) return {};
  const kept: Record<string, Learned> = {};
  for (const [id, one] of Object.entries(held as Record<string, Partial<Learned> | null>)) {
    if (!Array.isArray(one?.models)) continue;
    const models = one.models.filter(
      (model: unknown): model is { id: string; label: string } =>
        typeof (model as { id?: unknown } | null)?.id === 'string' &&
        typeof (model as { label?: unknown }).label === 'string',
    );
    kept[id] = { models, thinking: Array.isArray(one.thinking) ? one.thinking : [] };
  }
  return kept;
}

function offered(agent: AgentHere, known: Learned | undefined): ProviderAuth {
  const option = (id: string, label: string): ModelOption => ({
    id,
    label,
    available: agent.installed,
    rates: null,
    contextWindow: null,
    takesImages: null,
    thinking: known === undefined || known.thinking.length === 0 ? ['off'] : known.thinking,
  });
  const models = (known?.models ?? []).map((one) =>
    one.id === AGENT_DEFAULT ? option(one.id, agent.name) : option(one.id, one.label),
  );
  return {
    providerId: providerOf(agent),
    name: agent.name,
    methods: [],
    oauthLabel: null,
    apiKeyLabel: null,
    connected: agent.installed,
    available: agent.installed,
    subscription: true,
    models: models.some((one) => one.id === AGENT_DEFAULT)
      ? models
      : [option(AGENT_DEFAULT, agent.name), ...models],
    agent: {
      asksFirst: agent.asksFirst,
      signIn: agent.signIn === null ? null : [agent.signIn.command, ...agent.signIn.args].join(' '),
      page: agent.page,
    },
  };
}
