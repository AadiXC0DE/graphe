/** One conversation answered by an agent installed on this computer.
 *
 * The same `GrapheSession` Pi's conversations are, so the window and the shell
 * cannot tell them apart. The Guard, the restore points and the record stay in
 * this process; only the agent is elsewhere.
 */

import type {
  ContentBlock,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionModeState,
  SessionNotification,
  SessionUpdate,
} from '@agentclientprotocol/sdk';

import { describeCall } from '../../lib/describe';
import { AGENT_DEFAULT, type ModelChoice, type ThinkingLevel } from '../../lib/ipc';
import { admit } from '../../work/admission';
import type { Answers } from '../asking';
import type { GuardFacts, HowFar } from '../guard/policy';
import {
  AdapterError,
  guardFor,
  type Carried,
  type CreateSessionOptions,
  type Decision,
  type GrapheSession,
  type Guarded,
  type Moment,
  type Room,
  type TakenBack,
} from '../pi/adapter';
import { openRecord, type AgentRecord } from '../pi/agent-record';
import type { AddonCommand } from '../pi/commands';
import type { ExtensionReport } from '../pi/extension-states';
import type { Overrun } from '../pi/hook-budget';
import { DEFAULT_SPEND_LABEL } from '../pi/spend';
import { Purse } from '../pi/usage';
import { parseProposal } from '../plan';
import type { RunningPiece } from '../running';
import type { AgentEvent, ImageCard, ToolCall } from '../types';
import { providerOf, type Agent } from './agents';
import { AcpConnection, AcpError, PATIENCE, type Patience } from './connection';
import {
  NOTHING_HEARD,
  NO_CHOICES,
  choicesFrom,
  commandsFrom,
  drawnCall,
  guardedCall,
  hear,
  levelOf,
  merged,
  outcomeOf,
  planFrom,
  proposedPlan,
  usageFrom,
  withMode,
  withOptions,
  type CallState,
  type Choices,
  type Hearing,
  type Option,
  type Pick,
  type PlanStep,
} from './events';
import { handover, type Spoken } from './handover';

export { agentOf } from '../pi/agent-record';

export type Timing = Patience & {
  /** Open at once and start the agent behind it, telling this when it is up.
   *  A first start fetches the adapter, which is a minute nobody should spend
   *  looking at a chat that has not opened. */
  ready: ((session: AcpSession) => void) | null;
  /** How long a start may take before the conversation says it is starting. */
  slow: number;
  /** How long a stop waits for the agent before its process is ended. */
  stop: number;
  /** How long a call is held back in case a permission request is behind it,
   *  so nobody reads "running" about something still being asked. */
  hold: number;
};

const TIMING: Timing = { ...PATIENCE, ready: null, slow: 4_000, stop: 5_000, hold: 400 };

/** Joins a line to a turn already running. Agents that take one say so. */
const STEER = '_session/steering';

const LOOK_FIRST =
  'Before doing any of this: look through the project and answer with a short numbered list of the steps you would take. Change nothing yet. If something you cannot settle from the project would change that list, finish with a line reading "Questions:" and at most three of them, one per line.';

/** Said when a start takes long enough to look like nothing. */
export const startingWords = (name: string): string =>
  `Starting ${name}. The first time takes a minute, while what connects it to Graphe is fetched.`;

const NOT_OPEN = 'That project is no longer open.';

type Waiting = {
  text: string;
  images: readonly ImageCard[];
  lookFirst: boolean;
  /** Tells whoever sent it that its turn is over. */
  done: () => void;
};

export async function openAcpSession(
  options: CreateSessionOptions,
  agent: Agent,
  timing: Partial<Timing> = {},
): Promise<AcpSession> {
  let session: AcpSession | null = null;
  const guard = await guardFor(options, { deliver: (event) => session?.say(event) });
  const record = await openRecord(options, agent.id, () =>
    options.onEvent({
      type: 'notice',
      what: 'This conversation could not be saved to disk, so it will not be here next time.',
    }),
  );
  session = new AcpSession(options, agent, guard, record, { ...TIMING, ...timing });
  // Whatever goes wrong here goes wrong again for the first message, which is
  // where somebody is waiting to be told.
  if (timing.ready != null) {
    void session.connect().catch(() => undefined);
    return session;
  }
  try {
    await session.connect();
  } catch (cause) {
    session.dispose();
    throw cause;
  }
  return session;
}

export class AcpSession implements GrapheSession {
  private closed = false;
  private connection: AcpConnection | null = null;
  private sessionId: string | null = null;
  /** The agent's session the record already names. */
  private linked: string | null = null;
  private linkedCost = 0;
  /** What was said here that the agent has not heard. */
  private missed: readonly Spoken[] = [];
  private replaying = false;

  private going = false;
  private stopping = false;
  private atRest: Promise<void> = Promise.resolve();
  private askedAt: number | null = null;
  private steering: Waiting[] = [];
  private followUps: Waiting[] = [];

  private hearing: Hearing = NOTHING_HEARD;
  /** Calls held back, on the way to being announced. */
  private readonly holding = new Map<string, NodeJS.Timeout>();
  private readonly shown = new Set<string>();
  private readonly judging = new Set<string>();
  private readonly refused = new Set<string>();
  /** The latest account of each call this turn, kept until the turn is over. */
  private readonly calls = new Map<string, CallState>();
  private doing = DEFAULT_SPEND_LABEL;
  private saidThisTurn = '';

  private choices: Choices = NO_CHOICES;
  private wanted: { model: string | null; thinking: ThinkingLevel | null };
  private planMode: boolean;
  /** What the agent's modes were last set to from here. */
  private set: 'plan' | 'ask' | null = null;
  /** It may change files without asking, so nothing is saved step by step. */
  private unasked = false;

  private used: { used: number; total: number } | null = null;
  private shortened = 0;
  private billed = 0;
  private purse: Purse | null = null;
  private offered: readonly AddonCommand[] = [];
  private steps: readonly PlanStep[] = [];
  private activation: string | null = null;

  constructor(
    private readonly options: CreateSessionOptions,
    readonly agent: Agent,
    private readonly guard: Guarded,
    private readonly record: AgentRecord,
    private readonly timing: Timing,
  ) {
    const chosen = options.model;
    this.wanted = {
      model: chosen != null && chosen.providerId === providerOf(agent) ? chosen.modelId : null,
      thinking: options.thinking ?? null,
    };
    this.planMode = options.planMode === true;
  }

  /* -- reaching the agent -------------------------------------------------- */

  /** Start the agent and open its side of this conversation. Asked for twice
   *  while it is starting, it is started once. */
  connect(): Promise<void> {
    this.connecting ??= this.reach().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private connecting: Promise<void> | null = null;

  private async reach(): Promise<void> {
    if (this.closed) throw new AdapterError(NOT_OPEN);
    const connection = this.connection?.alive === true ? this.connection : this.begin();
    try {
      if (connection !== this.connection) {
        this.connection = connection;
        this.sessionId = null;
        await connection.initialize('1');
      }
      if (this.sessionId === null) await this.enter(connection);
    } catch (cause) {
      // Not left running half open: the next try may follow a sign-in, which
      // only a new process reads.
      await connection.dispose();
      if (this.connection === connection) this.connection = null;
      throw cause;
    }
    await this.settle();
    // Put down while it was starting.
    if (this.closed) await connection.dispose();
    else this.timing.ready?.(this);
  }

  private begin(): AcpConnection {
    const connection: AcpConnection = new AcpConnection(
      this.agent,
      this.options.projectRoot,
      {
        update: (said) => this.updated(said),
        permit: (asked, withdrawn) => this.permit(asked, withdrawn),
        gone: () => {
          // The next message starts another; a turn in hand hears it by itself.
          if (this.connection === connection) this.connection = null;
        },
      },
      this.timing,
    );
    return connection;
  }

  private async enter(connection: AcpConnection): Promise<void> {
    const cwd = this.options.projectRoot;
    const link = this.record.linked();
    if (link !== null) {
      const again = { sessionId: link.session, cwd, mcpServers: [] };
      try {
        const answer =
          connection.capabilities.sessionCapabilities?.resume != null
            ? await connection.ask('session/resume', again, this.timing.session)
            : connection.capabilities.loadSession === true
              ? await this.replayed(() => connection.ask('session/load', again, this.timing.session))
              : null;
        if (answer !== null) {
          this.entered(link.session, answer);
          this.linked = link.session;
          this.billed = link.cost;
          this.linkedCost = link.cost;
          this.missed = link.missed;
          return;
        }
      } catch (cause) {
        // Forgotten on the agent's side is ordinary: it is told the story again.
        if (!(cause instanceof AcpError) || cause.kind !== 'refused') throw cause;
      }
    }
    const made = await connection.ask('session/new', { cwd, mcpServers: [] }, this.timing.session);
    this.entered(made.sessionId, made);
    this.linked = null;
    this.billed = 0;
    this.missed = this.record.spoken();
  }

  /** Loading says the whole conversation again. It is already on screen. */
  private async replayed<T>(load: () => Promise<T>): Promise<T> {
    this.replaying = true;
    try {
      return await load();
    } finally {
      this.replaying = false;
    }
  }

  private entered(
    sessionId: string,
    said: { modes?: SessionModeState | null; configOptions?: SessionConfigOption[] | null },
  ): void {
    this.sessionId = sessionId;
    this.choices = choicesFrom(said);
    this.set = null;
  }

  /** Bring the agent's own settings to what was asked for here. */
  private async settle(): Promise<void> {
    const { model, thinking } = this.wanted;
    if (model !== null) await this.choose(this.choices.model, model);
    if (thinking !== null) await this.chooseThinking(thinking);
    const next = this.planMode || this.guard.planning() ? 'plan' : 'ask';
    if (next === this.set) return;
    const { plan, mode } = this.choices;
    // Planning is one of its modes for some agents and a choice beside them for
    // others, which still have to be told to ask.
    const isMode = plan !== null && plan.pick.config === mode?.config;
    if (next === 'plan' && plan !== null) await this.choose(plan.pick, plan.on);
    else if (plan !== null && !isMode && plan.pick.now === plan.on) {
      const off = plan.pick.options.find((one) => one.id !== plan.on);
      if (off !== undefined) await this.choose(plan.pick, off.id);
    }
    if (next === 'ask' || !isMode) await this.askFirst();
    this.set = next;
  }

  private async askFirst(): Promise<void> {
    const { mode, plan } = this.choices;
    const asks = this.agent.asks.find((id) => mode?.options.some((one) => one.id === id));
    if (asks !== undefined && (await this.choose(mode, asks))) {
      this.unasked = false;
      return;
    }
    this.unasked = true;
    // Out of its plan mode at least, or it would go on only looking.
    const out = mode?.options.find((one) => one.id !== plan?.on);
    if (plan !== null && mode?.now === plan.on && out !== undefined) await this.choose(mode, out.id);
    if (this.agent.asks.length > 0) {
      this.say({
        type: 'notice',
        what: `${this.agent.name} would not switch to asking first, so it may change files without asking.`,
      });
    }
  }

  /** False when it is not on offer, or the agent would not take it. */
  private async choose(pick: Pick | null, value: string): Promise<boolean> {
    if (pick === null || !pick.options.some((one) => one.id === value)) return false;
    if (pick.now === value) return true;
    const { connection, sessionId } = this;
    if (connection === null || sessionId === null) return false;
    try {
      if (pick.config === null) {
        await connection.ask('session/set_mode', { sessionId, modeId: value }, this.timing.setting);
        this.choices = withMode(this.choices, value);
      } else {
        const answer = await connection.ask(
          'session/set_config_option',
          { sessionId, configId: pick.config, value },
          this.timing.setting,
        );
        this.choices = withOptions(this.choices, answer.configOptions);
      }
      return true;
    } catch {
      return false;
    }
  }

  private async chooseThinking(level: ThinkingLevel): Promise<void> {
    const option = this.choices.thinking?.options.find((one) => levelOf(one.id) === level);
    if (option !== undefined) await this.choose(this.choices.thinking, option.id);
  }

  /* -- what the agent says ------------------------------------------------- */

  private updated({ sessionId, update }: SessionNotification): void {
    if (this.sessionId !== null && sessionId !== this.sessionId) return;
    this.beside(update);
    if (this.replaying || !this.going) return;

    const { now, events } = hear(this.hearing, update);
    this.hearing = now;
    if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      this.calls.set(update.toolCallId, merged(this.calls.get(update.toolCallId), update));
    }
    for (const event of events) {
      if (event.type === 'tool-start') this.hold(event.call.id);
      else if (event.type === 'tool-end') this.ended(event.id);
      else if (event.type === 'tool-progress') {
        if (this.shown.has(event.id)) this.say(event);
      } else {
        if (event.type === 'message-delta') for (const id of [...this.holding.keys()]) this.announce(id);
        if (event.type === 'tidied' && event.ok) this.shortened += 1;
        this.say(event);
      }
    }
  }

  /** Everything that is about the conversation rather than in it. */
  private beside(update: SessionUpdate): void {
    const steps = planFrom(update);
    if (steps !== null) this.steps = steps;
    const commands = commandsFrom(update, this.agent.name);
    if (commands !== null) this.offered = commands;
    if (update.sessionUpdate === 'current_mode_update') {
      this.choices = withMode(this.choices, update.currentModeId);
    }
    if (update.sessionUpdate === 'config_option_update') {
      this.choices = withOptions(this.choices, update.configOptions);
    }
    const usage = usageFrom(update);
    if (usage === null) return;
    if (usage.total > 0) this.used = { used: usage.used, total: usage.total };
    if (usage.cost !== null) this.spent(usage.cost);
  }

  /** The agent reports a running total, so what is new is the difference. One
   *  that went down was started again. */
  private spent({ amount, currency }: { amount: number; currency: string }): void {
    if (!Number.isFinite(amount)) return;
    const more = amount >= this.billed ? amount - this.billed : amount;
    this.billed = amount;
    if (this.replaying) return;
    try {
      if (this.purse?.currency !== currency.trim().toUpperCase()) this.purse = new Purse(currency);
      const paid = this.purse?.take(more, 'work') ?? null;
      if (paid !== null) this.say({ type: 'spend', amount: paid, label: this.doing, reason: 'work' });
    } catch {
      // Not a currency anybody knows, so not money this can report.
    }
  }

  private hold(id: string): void {
    if (this.shown.has(id) || this.judging.has(id) || this.holding.has(id)) return;
    this.holding.set(id, setTimeout(() => this.announce(id), this.timing.hold));
  }

  private letGo(id: string): void {
    clearTimeout(this.holding.get(id));
    this.holding.delete(id);
  }

  /** The agent went ahead without asking, so the step is simply shown. */
  private announce(id: string): void {
    this.letGo(id);
    const state = this.calls.get(id);
    if (state === undefined || this.shown.has(id) || this.judging.has(id) || this.refused.has(id)) return;
    this.guard.forgetChecks(guardedCall(state));
    this.guard.relay.started(drawnCall(state));
  }

  private ended(id: string): void {
    const state = this.calls.get(id);
    if (state === undefined || this.refused.has(id)) return;
    // In the order they were begun, whichever finished first.
    for (const one of [...this.holding.keys()]) {
      this.announce(one);
      if (one === id) break;
    }
    this.announce(id);
    const { ok, text, pictures } = outcomeOf(state);
    this.shown.delete(id);
    this.record.ended(id, { ok, text, pictures });
    this.guard.relay.fromPi({
      type: 'tool_execution_end',
      toolCallId: id,
      isError: !ok,
      result: {
        content: [
          ...(text === '' ? [] : [{ type: 'text', text }]),
          ...pictures.map(({ bytes, mimeType }) => ({ type: 'image', data: bytes, mimeType })),
        ],
      },
    });
  }

  /** Everything the window hears goes past here, and what belongs in the
   *  record is written on the way. */
  say(event: AgentEvent): void {
    let said = event;
    if (event.type === 'message-delta') {
      this.saidThisTurn += event.text;
      this.record.text(event.text);
    } else if (
      event.type === 'tool-start' ||
      event.type === 'blocked' ||
      event.type === 'needs-confirmation'
    ) {
      // The Guard judges the call in its own words; the window draws it in the
      // ones it already knows.
      const state = this.calls.get(event.call.id);
      const call: ToolCall = state === undefined ? event.call : drawnCall(state);
      said = { ...event, call };
      if (event.type === 'tool-start') {
        if (this.shown.has(call.id)) return;
        this.shown.add(call.id);
        this.doing = describeCall(call).label;
        this.record.began(call);
      }
    }
    if (!this.closed) this.options.onEvent(said);
  }

  /* -- what the agent asks -------------------------------------------------- */

  private async permit(
    asked: RequestPermissionRequest,
    withdrawn: AbortSignal,
  ): Promise<RequestPermissionResponse> {
    const cancelled: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };
    const over = (): boolean => this.closed || this.stopping || !this.going || withdrawn.aborted;
    if (asked.sessionId !== this.sessionId || over()) return cancelled;
    const pick = (kind: string): RequestPermissionResponse | null => {
      const option = asked.options.find((one) => one.kind === kind);
      return option === undefined
        ? null
        : { outcome: { outcome: 'selected', optionId: option.optionId } };
    };
    const no = pick('reject_once') ?? cancelled;

    const id = asked.toolCall.toolCallId;
    const state = merged(this.calls.get(id), asked.toolCall);
    this.calls.set(id, state);
    this.judging.add(id);
    this.letGo(id);

    const plan = proposedPlan(state);
    if (plan !== null) this.sayPlan(plan);
    if (plan !== null && (this.planMode || this.guard.planning())) {
      // Leaving a plan is the person's press here, not an answer to a card.
      this.refused.add(id);
      this.judging.delete(id);
      return no;
    }

    const withdraw = (): void => {
      if (this.guard.confirmations.answer(id, 'no')) {
        this.say({ type: 'questions-withdrawn', callIds: [id] });
      }
    };
    withdrawn.addEventListener('abort', withdraw, { once: true });
    try {
      const decided = await this.guard.review(guardedCall(state));
      if (over()) return cancelled;
      if (decided !== undefined) {
        this.refuse(id, decided.reason);
        return no;
      }
      // Only ever this once. A standing yes would be one the Guard never sees.
      const yes = pick('allow_once');
      if (yes !== null) return yes;
      this.refuse(id, '');
      this.guard.relay.blocked(
        drawnCall(state),
        `${this.agent.name} only offered to allow this for good, so I left it alone.`,
      );
      return no;
    } finally {
      withdrawn.removeEventListener('abort', withdraw);
      this.judging.delete(id);
    }
  }

  private refuse(id: string, reason: string): void {
    const state = this.calls.get(id);
    this.refused.add(id);
    if (state !== undefined && !this.shown.has(id)) this.record.began(drawnCall(state));
    this.shown.delete(id);
    this.record.ended(id, { ok: false, text: reason, pictures: [] });
  }

  /** Some agents write the plan as an answer as well as asking about it. */
  private sayPlan(plan: string): void {
    const words = plan.trim();
    if (this.saidThisTurn.includes(words.slice(0, 200))) return;
    this.say({ type: 'message-delta', text: words });
    this.say({ type: 'message-end' });
  }

  /* -- saying something ----------------------------------------------------- */

  async prompt(
    text: string,
    images: readonly ImageCard[] = [],
    options?: { lookFirst?: boolean; queue?: 'followUp' },
  ): Promise<void> {
    if (this.closed) throw new AdapterError(NOT_OPEN);
    const admission = admit({ origin: 'user' }, { going: this.going });
    if (admission.verdict === 'refused') throw new AdapterError(admission.said);
    this.askedAt = Date.now();
    const { promise, resolve } = Promise.withResolvers<void>();
    const asked = { text, images, lookFirst: options?.lookFirst === true, done: resolve };
    if (this.going) {
      this.followUps.push(asked);
      this.sayQueue();
      return promise;
    }
    await this.run(asked);
  }

  /** One message, and whatever was put in line behind it. */
  private async run(first: Waiting): Promise<void> {
    const rest = Promise.withResolvers<void>();
    this.atRest = rest.promise;
    this.going = true;
    this.stopping = false;
    this.guard.facts.screenSaidYes = false;
    this.guard.reopenGate();
    this.say({ type: 'busy', on: true });
    let how: 'finished' | 'stopped' | 'failed' = 'finished';
    let trouble: AdapterError | null = null;
    let now: Waiting | undefined = first;
    try {
      while (now !== undefined) {
        how = await this.turn(now);
        now.done();
        now = how === 'finished' && !this.closed ? this.nextInLine() : undefined;
      }
    } catch (cause) {
      how = 'failed';
      const said =
        cause instanceof AdapterError
          ? cause
          : new AdapterError(cause instanceof Error ? cause.message : String(cause), { cause });
      this.say({ type: 'error', message: said.message });
      // One further down the line failing is not this message failing.
      if (now === first) trouble = said;
      now?.done();
    } finally {
      this.going = false;
      this.stopping = false;
      // Still in line, still on screen, and still there to be taken back. Only
      // whoever is waiting on them is let go.
      for (const one of [...this.steering, ...this.followUps]) one.done();
      this.say({ type: 'settled', how });
      this.say({ type: 'busy', on: false });
      rest.resolve();
    }
    if (trouble !== null) throw trouble;
  }

  private nextInLine(): Waiting | undefined {
    const next = this.steering.shift() ?? this.followUps.shift();
    if (next !== undefined) this.sayQueue();
    return next;
  }

  private sayQueue(): void {
    const words = (all: readonly Waiting[]): string[] => all.map((one) => one.text);
    this.say({ type: 'queued', steering: words(this.steering), followUp: words(this.followUps) });
  }

  private async turn(message: Waiting): Promise<'finished' | 'stopped' | 'failed'> {
    const { text, images } = message;
    const looking = message.lookFirst && !this.isCommand(text);
    this.beginTurn();
    this.say({ type: 'message-started', text });
    if (looking) {
      this.guard.setPlanning(true);
      this.say({ type: 'planning' });
    }
    let end: { how: 'finished' | 'stopped' | 'failed'; because?: string } = { how: 'finished' };
    try {
      const slow = setTimeout(
        () => this.say({ type: 'notice', what: startingWords(this.agent.name) }),
        this.timing.slow,
      );
      try {
        await this.connect();
      } finally {
        clearTimeout(slow);
        // After, or it would be told about this message as well as sent it;
        // whatever happens, because the words are the person's.
        this.record.person(text, images);
      }
      const { connection, sessionId } = this;
      if (connection === null || sessionId === null) throw new AdapterError(NOT_OPEN);
      await this.saveFirst();
      if (this.stopping) return (end = { how: 'stopped' }).how;
      if (this.linked !== sessionId) this.noteLink(sessionId);
      this.record.model = this.choices.model?.now ?? '';
      const before = this.isCommand(text) ? null : handover(this.missed);
      const answer = await connection.ask('session/prompt', {
        sessionId,
        prompt: this.blocks(
          [before, looking ? `${text}\n\n${LOOK_FIRST}` : text].filter((part) => part !== null).join('\n\n'),
          images,
        ),
      });
      if (before !== null) this.missed = [];
      end = this.ending(answer.stopReason);
    } catch (cause) {
      if (this.stopping || this.closed) end = { how: 'stopped' };
      else {
        end = { how: 'failed', because: cause instanceof Error ? cause.message : String(cause) };
        throw cause;
      }
    } finally {
      this.endTurn(end);
      if (looking) {
        this.guard.setPlanning(false);
        this.say({ type: 'planned', ...parseProposal(this.saidThisTurn) });
      }
    }
    return end.how;
  }

  /** One restore point for the whole turn, where the Guard will not see the
   *  steps to take one before each. */
  private async saveFirst(): Promise<void> {
    const timeline = this.options.timeline;
    if (!this.unasked || timeline === undefined) return;
    try {
      await timeline.snapshot({
        boundary: 'before-risky-change',
        instruction: `Saved before ${this.agent.name} started`,
      });
    } catch (cause) {
      throw new AdapterError('I could not save a restore point first, so nothing was sent.', { cause });
    }
  }

  private ending(reason: string): { how: 'finished' | 'stopped' | 'failed'; because?: string } {
    if (reason === 'cancelled' || this.stopping) return { how: 'stopped' };
    if (reason === 'refusal') {
      const because = `${this.agent.name} would not answer that.`;
      this.say({ type: 'error', message: because });
      return { how: 'failed', because };
    }
    if (reason === 'max_tokens' || reason === 'max_turn_requests') {
      this.say({ type: 'notice', what: `${this.agent.name} reached its limit for one turn and stopped there.` });
    }
    return { how: 'finished' };
  }

  private beginTurn(): void {
    this.hearing = NOTHING_HEARD;
    this.calls.clear();
    this.refused.clear();
    this.shown.clear();
    this.judging.clear();
    this.saidThisTurn = '';
    this.doing = DEFAULT_SPEND_LABEL;
  }

  /** Nothing is left open: a step still running on screen reads as work. */
  private endTurn(end: { how: 'finished' | 'stopped' | 'failed'; because?: string }): void {
    for (const id of [...this.holding.keys()]) this.letGo(id);
    this.withdrawAll();
    if (this.hearing.speaking) this.say({ type: 'message-end' });
    for (const id of this.shown) {
      this.say({
        type: 'tool-end',
        id,
        ok: false,
        ending: end.how === 'stopped' ? 'stopped' : 'interrupted',
      });
    }
    this.shown.clear();
    this.record.finish(end);
    if (this.linked !== null && this.billed !== this.linkedCost) this.noteLink(this.linked);
  }

  private noteLink(sessionId: string): void {
    this.record.link(sessionId, this.billed);
    this.linked = sessionId;
    this.linkedCost = this.billed;
  }

  private blocks(text: string, images: readonly ImageCard[]): ContentBlock[] {
    const takes = this.connection?.capabilities.promptCapabilities?.image === true;
    if (images.length > 0 && !takes) {
      this.say({
        type: 'notice',
        what: `${this.agent.name} cannot look at pictures, so only the words were sent.`,
      });
    }
    return [
      { type: 'text', text },
      ...(takes
        ? images.map(({ bytes, mimeType }) => ({ type: 'image' as const, data: bytes, mimeType }))
        : []),
    ];
  }

  private isCommand(text: string): boolean {
    const word = /^\/(\S+)/.exec(text)?.[1];
    return word !== undefined && this.offered.some((one) => one.name === word);
  }

  /** Into the turn itself where the agent takes that, and otherwise the very
   *  next thing it hears. */
  async steer(text: string, images: readonly ImageCard[] = []): Promise<void> {
    if (this.closed) throw new AdapterError(NOT_OPEN);
    const admission = admit({ origin: 'steer' }, { going: this.listening });
    if (admission.verdict === 'refused') throw new AdapterError(admission.said);
    const { connection, sessionId } = this;
    if (connection?.steers === true && sessionId !== null) {
      const answer = await connection
        .askExtra(
          STEER,
          {
            sessionId,
            prompt: this.blocks(text, images),
            _meta: { steering: { idleBehavior: 'promptRequired' } },
          },
          this.timing.setting,
        )
        .catch(() => null);
      if ((answer as { outcome?: unknown } | null)?.outcome === 'injected') {
        this.record.person(text, images);
        this.say({ type: 'message-started', text });
        return;
      }
    }
    // The run may have ended while it was being asked.
    if (!this.listening) return this.prompt(text, images);
    this.steering.push({ text, images, lookFirst: false, done: () => undefined });
    this.sayQueue();
  }

  async stop(): Promise<void> {
    const wasGoing = this.going;
    this.stopping = wasGoing;
    // A held turn is let go first: stopping a turn that waits must end it.
    this.guard.paused.hold(false);
    this.withdrawAll();
    if (!wasGoing) {
      this.say({ type: 'settled', how: 'stopped' });
      this.say({ type: 'busy', on: false });
      return;
    }
    const { connection, sessionId, atRest } = this;
    if (connection !== null && sessionId !== null) connection.cancel(sessionId);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => {
      // Still starting: there is no turn for it to cancel.
      timer = setTimeout(() => resolve('late'), sessionId === null ? 0 : this.timing.stop);
    });
    const ended = await Promise.race([atRest, late]);
    clearTimeout(timer);
    // One that will not stop is no longer safe to talk to. The next message
    // starts it again.
    if (ended === 'late') {
      await this.connection?.dispose();
      this.connection = null;
    }
    await atRest;
  }

  private withdrawAll(): void {
    const open = this.guard.releaseEverything();
    if (open.callIds.length > 0) this.say({ type: 'questions-withdrawn', callIds: open.callIds });
    if (open.askedIds.length > 0) this.say({ type: 'asking-withdrawn', ids: open.askedIds });
  }

  takeBackQueue(): TakenBack {
    const steering = this.steering.map((one) => one.text);
    const followUp = this.followUps.map((one) => one.text);
    for (const one of [...this.steering, ...this.followUps]) one.done();
    this.steering = [];
    this.followUps = [];
    if (steering.length + followUp.length > 0) this.sayQueue();
    return { ok: true, steering, followUp };
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.guard.paused.hold(false);
    this.guard.releaseEverything();
    this.takeBackQueue();
    void this.connection?.dispose();
  }

  /* -- giving the process back ---------------------------------------------- */

  /** What an eviction registry asks before taking a quiet conversation's
   *  process. The next message starts it again. */
  busy(): boolean {
    return this.closed || this.going || this.guard.paused.on || this.awaitingAnswer.length > 0;
  }

  /** Closed for good, rather than resting. */
  get over(): boolean {
    return this.closed;
  }

  readonly openedAt = Date.now();

  activeAt(): number | null {
    return this.askedAt;
  }

  async unload(): Promise<boolean> {
    const connection = this.connection;
    if (this.busy() || connection === null) return false;
    this.connection = null;
    this.sessionId = null;
    await connection.dispose();
    this.options.onRuntimeUnloaded?.();
    return true;
  }

  /* -- who is answering ----------------------------------------------------- */

  /** The models this agent offers, in its own names. */
  get models(): readonly Option[] {
    return this.choices.model?.options ?? [];
  }

  /** The agent's own checklist for the turn in hand. */
  get checklist(): readonly PlanStep[] {
    return this.steps;
  }

  get model(): { providerId: string; modelId: string } {
    // Before it has started, what it will be asked for.
    const now = this.choices.model?.now ?? this.wanted.model ?? AGENT_DEFAULT;
    return { providerId: providerOf(this.agent), modelId: now };
  }

  async useModel(choice: { providerId: string; modelId: string } | null): Promise<boolean> {
    if (this.closed) return false;
    if (choice === null) {
      this.wanted.model = null;
      return true;
    }
    if (choice.providerId !== providerOf(this.agent)) return false;
    // Its own choice, said before it has told us what that is.
    if (choice.modelId === AGENT_DEFAULT && !this.models.some((one) => one.id === AGENT_DEFAULT)) {
      this.wanted.model = null;
      return true;
    }
    // Still starting, so there is no list to check it against yet.
    if (this.models.length === 0) {
      this.wanted.model = choice.modelId;
      return true;
    }
    if (!this.models.some((one) => one.id === choice.modelId)) return false;
    if (this.connection === null) this.assume('model', choice.modelId);
    else if (!(await this.choose(this.choices.model, choice.modelId))) return false;
    this.wanted.model = choice.modelId;
    return true;
  }

  async useAdvisor(_choice: ModelChoice | null): Promise<void> {
    // The advisor is an addition to Pi. This agent has no tool to turn on.
  }

  get thinking(): ThinkingLevel {
    return levelOf(this.choices.thinking?.now ?? '') ?? 'off';
  }

  get thinkingLevels(): readonly ThinkingLevel[] {
    const levels = (this.choices.thinking?.options ?? []).flatMap((one) => levelOf(one.id) ?? []);
    return levels.length === 0 ? ['off'] : [...new Set(levels)];
  }

  setThinking(level: ThinkingLevel): ThinkingLevel {
    if (this.choices.thinking === null && this.sessionId === null && !this.closed) {
      this.wanted.thinking = level;
      return level;
    }
    if (this.closed || !this.thinkingLevels.includes(level) || this.choices.thinking === null) {
      return this.thinking;
    }
    this.wanted.thinking = level;
    if (this.connection !== null) void this.chooseThinking(level);
    else {
      const option = this.choices.thinking.options.find((one) => levelOf(one.id) === level);
      if (option !== undefined) this.assume('thinking', option.id);
    }
    return level;
  }

  /** Shown now, and set when the agent is next started. */
  private assume(which: 'model' | 'thinking', id: string): void {
    const pick = this.choices[which];
    if (pick !== null) this.choices = { ...this.choices, [which]: { ...pick, now: id } };
  }

  /* -- holding and listening ------------------------------------------------ */

  /** Holds the next step the agent asks about. One it takes without asking is
   *  its own to take. */
  holdOn(on: boolean): void {
    this.guard.paused.hold(on);
    if (!on) this.say({ type: 'waiting-for-you', on: false });
  }

  get held(): boolean {
    return this.guard.paused.on;
  }

  /** True while there is a run for a line to land in: it is heard during the
   *  turn or directly after it, and never lost. */
  get listening(): boolean {
    return !this.closed && this.going && !this.stopping;
  }

  get working(): boolean {
    return !this.closed && this.going;
  }

  /* -- the Guard, as the window reaches it ---------------------------------- */

  forgetChecks(): void {
    this.guard.desk.forget();
  }

  answer(callId: string, decision: Decision): boolean {
    return this.guard.confirmations.answer(callId, decision);
  }

  answerAsked(id: string, answers: Answers | null): boolean {
    return this.guard.asking.answer(id, answers);
  }

  get awaitingAnswer(): readonly string[] {
    return [...this.guard.confirmations.pending, ...this.guard.asking.pending];
  }

  stopAsking(on: boolean): void {
    this.guard.facts.stopAsking = on;
  }

  get quiet(): boolean {
    return this.guard.facts.stopAsking === true;
  }

  goAsFarAs(howFar: HowFar): void {
    this.guard.facts.howFar = howFar;
  }

  get howFar(): HowFar {
    return this.guard.facts.howFar ?? 'asking';
  }

  setComputerUse(use: NonNullable<GuardFacts['computerUse']>): void {
    this.guard.facts.computerUse = {
      ...use,
      allowedApps: [...use.allowedApps],
      browserSites: [...use.browserSites],
    };
  }

  /** The Guard holds from this moment; the agent is told now if a turn is
   *  running, and otherwise with the next message. */
  setPlanMode(on: boolean): void {
    this.planMode = on;
    this.guard.setPlanMode(on);
    if (this.going && this.sessionId !== null) void this.settle();
  }

  /* -- what this kind of session does not have ------------------------------ */

  get addons(): GrapheSession['addons'] {
    return [];
  }

  get hookOverruns(): readonly Overrun[] {
    return [];
  }

  get activationPending(): string | null {
    return this.activation;
  }

  markActivationPending(says: string): void {
    this.activation = says;
  }

  async recall(): Promise<readonly { content: string }[]> {
    return [];
  }

  async tidyNow(): Promise<boolean> {
    return false;
  }

  async settleUp(): Promise<boolean> {
    return false;
  }

  get running(): readonly RunningPiece[] {
    return [];
  }

  runningSaid(): string {
    return '';
  }

  async stopRunning(): Promise<boolean> {
    return false;
  }

  get carried(): readonly Carried[] {
    return [];
  }

  commands(): readonly AddonCommand[] {
    return this.offered;
  }

  extensions(): readonly ExtensionReport[] {
    return [];
  }

  /* -- the conversation ----------------------------------------------------- */

  get room(): Room | null {
    if (this.used === null) return null;
    const { used, total } = this.used;
    return { used, total, part: Math.min(1, Math.max(0, used / total)), shortened: this.shortened };
  }

  get history(): readonly AgentEvent[] {
    return this.record.history;
  }

  get conversation(): string | null {
    return this.record.file;
  }

  get name(): string | null {
    return this.record.name;
  }

  rename(name: string): boolean {
    return !this.closed && this.record.rename(name);
  }

  get moments(): readonly Moment[] {
    return this.record.moments;
  }

  mark(momentId: string, note: string): boolean {
    return !this.closed && this.record.mark(momentId, note);
  }

  forkAfter(said: number): string | null {
    return this.closed ? null : this.record.forkAfter(said);
  }

  async tryAnotherDirection(momentId: string): Promise<string | null> {
    if (this.closed || this.going) return null;
    const said = this.record.backTo(momentId);
    // The agent remembers the direction being left, so it starts a new session
    // and is told only the part that was kept.
    if (said !== null && this.sessionId !== null) {
      const { connection, sessionId } = this;
      this.sessionId = null;
      if (connection?.capabilities.sessionCapabilities?.close != null) {
        void connection.ask('session/close', { sessionId }, this.timing.setting).catch(() => undefined);
      }
    }
    return said;
  }
}
