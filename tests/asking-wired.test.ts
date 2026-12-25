/** The question that must never become a wait.
 *
 * Asking before starting is the one feature in Graphe whose failure mode is
 * silence: a run that parks on a form nobody is looking at does not crash, does
 * not warn, and does not finish. Everything it touches — background work, the
 * helpers, the queue, the eviction of an idle conversation, Stop — has to stay
 * exactly as it was, and the only proof of that is the join.
 *
 * So nothing here tests the wording or the tidying of a model's questions;
 * those are covered in asking.test.ts and asked-first.test.ts where they live.
 * Everything here fails when a join comes apart: the tool being built where
 * nobody is watching, a helper getting it, the gate staying open after work has
 * begun, a follow-up reopening it mid-run, a promise nobody resolves, a
 * conversation parked on a question being put down underneath somebody, or an
 * answer from one conversation landing in another.
 *
 * A closure inside `createSession` cannot be reached without a live account, so
 * where that is the case the join is asserted from the source the way
 * gate-wired.test.ts and settling-up.test.ts do. A wiring test that fails when
 * the join comes apart is worth more than nothing.
 *
 *  Source text, not behaviour: the joins inside createSession's closure and in electron/main.ts, which need a live account to reach; the pipes the window itself drives are run for real below.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { Asking, Confirmations, createGuardInterceptor, guardFor } from '../src/agent/pi/adapter';
import { EventRelay } from '../src/agent/pi/events';
import { ROLES } from '../src/agent/pi/child';
import { grapheTools } from '../src/agent/pi/tools';
import { changesAnything } from '../src/agent/guard/policy';
import { readOnlyTools, withheldWhilePlanning } from '../src/agent/plan';
import { askWords, cannotAsk, saysAnswers, tidyQuestions } from '../src/agent/asking';
import { applyEvent, askingYou, type Turn } from '../src/lib/thread';
import type { AgentEvent, ToolCall } from '../src/agent/types';
import type { GuardFacts } from '../src/agent/guard/policy';
import { shellSource } from './helpers/shell-source';

const source = (path: string): string =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const adapter = source('src/agent/pi/adapter.ts');
const shell = shellSource();
const helper = source('src/agent/pi/subagent-runner.ts');

const ROOT = '/Users/mira/Projects/portfolio';
const facts: GuardFacts = { projectRoot: ROOT };

const call = (name: string, input: Record<string, unknown> = {}): ToolCall => ({
  id: 'call-1',
  name,
  input,
});

const named = (list: readonly { name: string }[]): readonly string[] =>
  list.map((one) => one.name);

/** One question, already through the tidying, for the thread cases below. */
const QUESTIONS = tidyQuestions([
  {
    question: 'Which header should I keep?',
    header: 'Header',
    choices: [
      { label: 'The tall one', note: 'More room.' },
      { label: 'The compact one', note: 'Fits above the fold.' },
    ],
  },
]);

const fold = (events: readonly AgentEvent[]): readonly Turn[] =>
  events.reduce<readonly Turn[]>((turns, event) => applyEvent(turns, event), []);

/* ========================================================================== */
/* Nobody there to answer means no tool at all                                 */
/* ========================================================================== */

describe('the tool exists only where somebody is watching', () => {
  it('is not built when the session was never given a way to ask', () => {
    // The default. Every caller that does not hand one in — a test, a helper
    // process, anything holding tools without a window — gets no `ask_first`.
    expect(named(grapheTools('/tmp/agent'))).not.toContain('ask_first');
    expect(
      named(grapheTools('/tmp/agent', null, null, undefined, '/tmp/project', undefined, undefined, null)),
    ).not.toContain('ask_first');
  });

  it('is built when there is', () => {
    const built = grapheTools(
      '/tmp/agent',
      null,
      null,
      undefined,
      '/tmp/project',
      undefined,
      undefined,
      () => Promise.resolve('anything'),
    );
    expect(named(built)).toContain('ask_first');
  });

  it('is withheld from a run nobody is watching, by the session and not by the tool', () => {
    // The tool cannot see whether anybody is there, so the decision is made
    // once, at the seam, and the tool is simply absent for background work —
    // which the two cases above already show of `grapheTools` itself.
    expect(adapter).toContain('options.unattended === true ? null : guard.askFirst,');
  });

  it('has the board hand background work that flag', () => {
    // A piece running on the board is the night-long run this feature must
    // never be able to park. Without this line it would be given the tool.
    expect(shell).toContain('unattended: true,');
    const at = shell.indexOf('unattended: true,');
    // Every session is opened by `answering.open`, whichever process hosts it.
    const started = shell.lastIndexOf('await answering.open({', at);
    expect(started).toBeGreaterThan(-1);
    expect(at - started).toBeLessThan(600);
  });

  it('never reaches a helper, whatever role it was sent as', () => {
    for (const role of Object.values(ROLES)) {
      expect(role.tools, `${role.name} may run ask_first`).not.toContain('ask_first');
    }
    // Two locks, and the second is the one that matters: the child builds its
    // own list from two web tools and filters it through the role's names, so
    // a tool added to `grapheTools` cannot arrive in that process by accident.
    expect(helper).toContain('const helperTools = [websearchTool, webfetchTool];');
    expect(helper).toContain('tools: [...spec.tools],');
    expect(helper).toContain("customTools: helperTools.filter((tool) => spec.tools.includes(tool.name)),");
  });

  it('stops the turn on a person rather than running beside other calls', () => {
    // Parallel, a batch beside it would keep working against an answer that
    // has not arrived — which is the same as not having asked.
    const asked = grapheTools(
      '/tmp/agent',
      null,
      null,
      undefined,
      '/tmp/project',
      undefined,
      undefined,
      () => Promise.resolve('anything'),
    ).find((one) => one.name === 'ask_first');
    expect(asked?.executionMode).toBe('sequential');
  });

  it('hands back whatever the session said, as ordinary text', async () => {
    const tool = grapheTools(
      '/tmp/agent',
      null,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      () => Promise.resolve(cannotAsk.started),
    ).find((one) => one.name === 'ask_first');
    expect(tool).toBeDefined();
    const result = await tool?.execute(
      'call-1',
      { questions: [] } as never,
      undefined,
      undefined,
      undefined as never,
    );
    expect(result?.content).toEqual([{ type: 'text', text: cannotAsk.started }]);
  });
});

/* ========================================================================== */
/* The Guard knows this tool, and reads it as a read                           */
/* ========================================================================== */

describe('asking is not itself a change', () => {
  it('never puts a permission question in front of the question', () => {
    // Unlisted, it fell to the deny-by-default floor and every ask would have
    // opened with "run an instruction I do not fully recognise?" about our own
    // tool — a second card in front of the first.
    const events: AgentEvent[] = [];
    const review = createGuardInterceptor({
      facts,
      relay: new EventRelay((event) => events.push(event)),
      confirmations: new Confirmations(),
    });
    return review(call('ask_first', { questions: [] })).then((outcome) => {
      expect(outcome).toBeUndefined();
      expect(events.map((one) => one.type)).toEqual(['tool-start']);
    });
  });

  it('does not close its own gate', () => {
    // The gate closes on the first *changing* call. If asking counted as one,
    // the tool would shut the door behind itself and a model that asked twice
    // would be told work had already begun when nothing had happened.
    expect(changesAnything(call('ask_first', { questions: [] }), facts)).toBe(false);
  });

  it('survives the look-around pass, which is where the plan is asked for', () => {
    // Planning withholds everything that is not read-only. `ask_first` has to
    // come through it, because the instructions for a plan tell the model to
    // use it before the list.
    expect(readOnlyTools(['ask_first'])).toEqual(['ask_first']);
    expect(withheldWhilePlanning(call('ask_first', { questions: [] }))).toBe(false);
    expect(adapter).toContain('if (planning?.() === true && withheldWhilePlanning(call))');
  });
});

/* ========================================================================== */
/* The gate: one stop, at the top, or none                                     */
/* ========================================================================== */

describe('the gate closes the moment work begins', () => {
  it('is closed by a call that actually runs, not by one that was refused', async () => {
    // Only a changing call closes it, and only once that call has passed
    // everything. A refused call changes nothing, so it must not spend the one
    // question a turn is allowed. Read off the Guard itself, which is where the
    // gate lives now, rather than off the text that used to hold it.
    const agentDir = mkdtempSync(join(tmpdir(), 'graphe-gate-agent-'));

    const quiet = await guardFor(
      { projectRoot: ROOT, agentDir, onEvent: () => {} },
      { deliver: () => {} },
    );
    // A reading call leaves the gate open.
    quiet.workBegan(call('read', { path: `${ROOT}/src/App.tsx` }));
    expect(quiet.gate()).toBe('open');
    // A changing one closes it, and the conversation is over for asking.
    quiet.workBegan(call('write', { path: `${ROOT}/src/App.tsx`, content: 'x' }));
    expect(quiet.gate()).toBe('started');

    // Work on a screen somebody is sitting in front of is the exception: it
    // only happens while they are there, and the question worth asking is one
    // nothing could have asked before it looked.
    const screened = await guardFor(
      { projectRoot: ROOT, agentDir, onEvent: () => {} },
      { deliver: () => {} },
    );
    screened.workBegan(call('browserclick', { selector: '#go' }));
    expect(screened.gate()).toBe('open');
    rmSync(agentDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });

  it('is closed on every road a call takes to actually running', () => {
    // Two: the ordinary one, and the full-access rung that skips the questions.
    const body = adapter.slice(adapter.indexOf('return async function review(call: ToolCall)'));
    expect(body.match(/workBegan\?\.\(call\);/g)?.length).toBe(2);
    // Immediately before the call is announced as started, both times.
    for (const at of [...body.matchAll(/workBegan\?\.\(call\);/g)]) {
      expect(body.slice(at.index, at.index + 90)).toContain('relay.started(call);');
    }
  });

  it('reads a call the way the gate needs it read', () => {
    // Looking around first is the ordinary opening of a big job and must not
    // count as starting; anything that touches the project must.
    for (const harmless of [
      call('read', { path: `${ROOT}/src/App.tsx` }),
      call('grep', { pattern: 'header', path: ROOT }),
      call('ls', { path: ROOT }),
      call('read_map', { path: ROOT }),
    ]) {
      expect(changesAnything(harmless, facts), `${harmless.name} closed the gate`).toBe(false);
    }
    for (const real of [
      call('write', { path: `${ROOT}/src/App.tsx`, content: 'x' }),
      call('edit', { path: `${ROOT}/src/App.tsx`, old: 'a', new: 'b' }),
      call('bash', { command: 'npm install left-pad' }),
    ]) {
      expect(changesAnything(real, facts), `${real.name} left the gate open`).toBe(true);
    }
  });

  it('is asked for exactly once, and the flag is set before the wait', async () => {
    // Set after the await, a second call landing while the first was parked
    // would have found the gate open and put up a second card. Driven through
    // the Guard rather than read out of the text that used to hold it.
    const agentDir = mkdtempSync(join(tmpdir(), 'graphe-ask-agent-'));
    const events: AgentEvent[] = [];
    const guard = await guardFor(
      { projectRoot: ROOT, agentDir, onEvent: () => {} },
      { deliver: (event) => events.push(event) },
    );

    // A batch where nothing survived the tidying is not an ask: it must not
    // spend the one stop, so the gate is still open afterwards.
    expect(await guard.askFirst([])).toBe(cannotAsk.nothingWorthAsking);
    expect(guard.gate()).toBe('open');

    // One real set of questions parks on the card, and the gate is spent
    // before anything waits — a second arrival finds it closed.
    const first = guard.askFirst([
      { question: 'Which header?', choices: [{ label: 'Tall' }, { label: 'Compact' }] },
    ]);
    expect(guard.gate()).toBe('asked');
    expect(await guard.askFirst([])).toBe(cannotAsk.already);
    expect(events.some((one) => one.type === 'asked-first')).toBe(true);
    guard.asking.abandonAll();
    expect(await first).toBe(askWords.skipped);
    rmSync(agentDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });

  it('reopens for a new request and never for a message landing mid-run', () => {
    // A follow-up is somebody adding to work already going. Stopping that to
    // put a form up is the exact thing this feature must never do.
    expect(adapter).toContain('guard.reopenGate();');
    const at = adapter.indexOf('guard.reopenGate();');
    expect(adapter.indexOf('activePrompts += 1;', at) - at).toBeLessThan(400);
    // Nothing else in the file may open it.
    const opens = adapter.split('\n').filter((line) => /\breopenGate\(\);/.test(line));
    expect(opens).toHaveLength(1);
  });

  it('never opens the gate again just because a turn ended', async () => {
    // `releaseEverything` lets go of anything waiting, but it must not hand the
    // next tool call of the same turn a fresh question.
    const agentDir = mkdtempSync(join(tmpdir(), 'graphe-gate2-agent-'));
    const guard = await guardFor(
      { projectRoot: ROOT, agentDir, onEvent: () => {} },
      { deliver: () => {} },
    );
    guard.workBegan(call('write', { path: `${ROOT}/src/App.tsx`, content: 'x' }));
    expect(guard.gate()).toBe('started');
    guard.releaseEverything();
    expect(guard.gate()).toBe('started');
    // Only a new request opens it, which is what `reopenGate` is for.
    guard.reopenGate();
    expect(guard.gate()).toBe('open');
    // And there is exactly one place the session opens it.
    const opens = adapter.split('\n').filter((line) => /reopenGate\(\);/.test(line));
    expect(opens).toHaveLength(1);
    rmSync(agentDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });
});

/* ========================================================================== */
/* Every sentence back to the model ends with "carry on"                       */
/* ========================================================================== */

describe('a moment it may not ask is never a reason to stop', () => {
  it('tells the model to decide and keep going, every time', () => {
    for (const [name, sentence] of Object.entries(cannotAsk)) {
      expect(sentence, `${name} does not tell it to carry on`).toMatch(/carry on/i);
      expect(sentence, `${name} does not ask it to say what it settled`).toMatch(/settled/i);
    }
    // The same for somebody who waved it through, which arrives by a different
    // path and would otherwise be the one silence left.
    expect(askWords.skipped).toMatch(/get on with it/i);
    expect(askWords.skipped).toMatch(/settled/i);
  });

  it('says something even when every answer was empty', () => {
    // An empty form read back as an empty string would be a tool result with
    // nothing in it, which is a model with nothing to go on.
    expect(saysAnswers(QUESTIONS, {})).toBe(cannotAsk.nothingWorthAsking);
    expect(saysAnswers([], {}).trim()).not.toBe('');
  });
});

/* ========================================================================== */
/* Nothing is ever left waiting                                                */
/* ========================================================================== */

describe('every question has an ending', () => {
  it('lets go of everything waiting, with a real answer rather than a hang', async () => {
    const asking = new Asking();
    const first = asking.ask('ask-1');
    const second = asking.ask('ask-2');
    expect(asking.pending).toEqual(['ask-1', 'ask-2']);

    expect(asking.abandonAll()).toEqual(['ask-1', 'ask-2']);
    expect(asking.pending).toEqual([]);
    // Null, not left hanging: a promise nobody resolves holds the agent loop
    // for the rest of the sitting, and the run reads as still working.
    expect(await first).toBeNull();
    expect(await second).toBeNull();
  });

  it('resolves the first question when a second arrives on the same id', async () => {
    const asking = new Asking();
    const first = asking.ask('ask-1');
    const second = asking.ask('ask-1');
    expect(await first).toBeNull();
    expect(asking.pending).toEqual(['ask-1']);
    asking.answer('ask-1', { 'Which header?': ['The tall one'] });
    expect(await second).toEqual({ 'Which header?': ['The tall one'] });
  });

  it('says no rather than throwing when the answer has nowhere to go', async () => {
    const asking = new Asking();
    expect(asking.answer('never-asked', null)).toBe(false);

    const waiting = asking.ask('ask-1');
    expect(asking.answer('ask-1', null)).toBe(true);
    await waiting;
    // Twice, and after it was let go: the window can answer a card that the
    // shell has already closed, and both have to be a quiet false.
    expect(asking.answer('ask-1', null)).toBe(false);
    asking.ask('ask-2');
    asking.abandonAll();
    expect(asking.answer('ask-2', null)).toBe(false);
  });

  it('treats "just decide for me" as an answer, not a failure', async () => {
    const asking = new Asking();
    const waiting = asking.ask('ask-1');
    expect(asking.answer('ask-1', null)).toBe(true);
    expect(await waiting).toBeNull();
    // And null is what the session turns into a plain instruction.
    expect(adapter).toContain('if (answers === null) {');
    expect(adapter).toContain('return askWords.skipped;');
  });

  it('is let go on settle, on stop, and on close, through one path', async () => {
    // Three endings, and a question outliving any one of them is a form that
    // reads as "still working" for the rest of the sitting. All three share
    // `releaseEverything`, so what is asserted is that it really settles them —
    // and that each of the three callers goes through it.
    const agentDir = mkdtempSync(join(tmpdir(), 'graphe-release-agent-'));
    const guard = await guardFor(
      { projectRoot: ROOT, agentDir, onEvent: () => {} },
      { deliver: () => {} },
    );
    const asked = guard.asking.ask('ask-1');
    const confirmed = guard.confirmations.ask(call('write', { path: `${ROOT}/a.txt` }));
    const released = guard.releaseEverything();
    expect(released.askedIds).toEqual(['ask-1']);
    expect(released.callIds).toEqual(['call-1']);
    // Null is "decide for me" and no is "you said no": both real answers, and
    // neither leaves the agent loop parked.
    expect(await asked).toBeNull();
    expect(await confirmed).toBe('no');
    expect(guard.asking.pending).toEqual([]);
    expect(guard.confirmations.pending).toEqual([]);

    for (const site of ['async stop(): Promise<void> {', 'dispose(): void {']) {
      const body = adapter.slice(adapter.indexOf(site));
      expect(body.slice(0, body.indexOf('\n  },')), `${site} does not let questions go`).toContain(
        'guard.releaseEverything()',
      );
    }
    rmSync(agentDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });

  it('says out loud that the card has been taken away', () => {
    // Only the window can close a card, so a question let go in the session
    // and not announced leaves a form on screen whose answer goes nowhere.
    expect(adapter).toContain("options.onEvent({ type: 'asking-withdrawn', ids: open.askedIds });");
    expect(adapter).toContain("say({ type: 'asking-withdrawn', ids: open.askedIds });");
  });
});

/* ========================================================================== */
/* The rest of Graphe carries on around it                                     */
/* ========================================================================== */

describe('a conversation parked on a question is not put down', () => {
  it('counts an open question as waiting on a person, both kinds', () => {
    const awaiting = adapter.slice(adapter.indexOf('get awaitingAnswer(): readonly string[] {'));
    expect(awaiting.slice(0, awaiting.indexOf('},'))).toContain(
      'return [...confirmations.pending, ...asking.pending];',
    );
  });

  it('has the shell refuse to evict one', () => {
    // The limit is a memory preference, not permission to answer for somebody.
    const at = shell.indexOf('function conversationsIn(project: string)');
    expect(at).toBeGreaterThan(-1);
    const body = shell.slice(at, shell.indexOf('\n}', at));
    expect(body).toContain('session.awaitingAnswer.length === 0');
    expect(body).toContain('mayEvict: (session) =>');
  });

  it('is what the pending list is actually made of', () => {
    // The getter is only as good as the thing it reads: a question asked and
    // not yet answered has to appear, and disappear the moment it is.
    const asking = new Asking();
    expect(asking.pending).toEqual([]);
    void asking.ask('ask-1');
    expect(asking.pending).toEqual(['ask-1']);
    asking.answer('ask-1', null);
    expect(asking.pending).toEqual([]);
  });
});

describe('the window knows it is waiting on somebody', () => {
  it('reads an open card as the conversation asking, not as one working', () => {
    const turns = fold([
      { type: 'user-said', text: 'redo the header' },
      { type: 'asked-first', id: 'ask-1', questions: QUESTIONS },
    ]);
    expect(askingYou(turns)).toBe(true);
    // Which is what the tab band reads to say a conversation wants somebody.
    expect(source('src/App.tsx')).toMatch(/askingYou\(turns\)[\s\S]{0,60}'asking'/);
  });

  it('stops asking the moment the card is closed, however it closed', () => {
    const asked: AgentEvent = { type: 'asked-first', id: 'ask-1', questions: QUESTIONS };
    expect(askingYou(fold([asked, { type: 'asking-withdrawn', ids: ['ask-1'] }]))).toBe(false);
    expect(askingYou(fold([asked, { type: 'settled' }]))).toBe(false);
    expect(askingYou(fold([asked, { type: 'error', message: 'the stream died' }]))).toBe(false);
  });

  it('never rewrites a card somebody already answered', () => {
    // The window closes the card itself when somebody presses, and the shell
    // says "withdrawn" a moment later for the same id. The second must not
    // overwrite the first, or every answer would read as taken away.
    const answered = fold([{ type: 'asked-first', id: 'ask-1', questions: QUESTIONS }]).map((turn) =>
      turn.kind === 'asked-first' ? { ...turn, answered: 'answered' as const } : turn,
    );
    const after = applyEvent(answered, { type: 'asking-withdrawn', ids: ['ask-1'] });
    const card = after.find((one) => one.kind === 'asked-first');
    expect(card?.kind === 'asked-first' ? card.answered : null).toBe('answered');

    const settled = applyEvent(answered, { type: 'settled' });
    const same = settled.find((one) => one.kind === 'asked-first');
    expect(same?.kind === 'asked-first' ? same.answered : null).toBe('answered');
  });

  it('is still busy while it waits, so a second thought joins the line', () => {
    // The card goes up behind a running tool call, and the composer works out
    // it is busy from that. Both have to be true or a message typed underneath
    // would go out as a fresh request and race the answer.
    const turns = fold([
      { type: 'tool-start', call: { id: 'call-1', name: 'ask_first', input: { questions: [] } } },
      { type: 'asked-first', id: 'ask-1', questions: QUESTIONS },
    ]);
    expect(turns.some((one) => one.kind === 'did' && one.state === 'running')).toBe(true);
    expect(askingYou(turns)).toBe(true);

    const app = source('src/App.tsx');
    expect(app).toMatch(/frontBusy \?[\s\S]{0,30}'followUp'/);
    expect(app).toMatch(/deliver\([\s\S]{0,60}queue: 'followUp'/);
  });
});

describe('two conversations at once', () => {
  it('cannot answer one from the other', () => {
    // Ids are counted per session, so both conversations reach `ask-1`. The
    // only thing keeping them apart is that each has its own set of questions.
    const one = new Asking();
    const other = new Asking();
    void one.ask('ask-1');
    void other.ask('ask-1');

    expect(one.answer('ask-1', { q: ['a'] })).toBe(true);
    expect(one.pending).toEqual([]);
    // Untouched: the other conversation is still waiting on its own person.
    expect(other.pending).toEqual(['ask-1']);
  });

  it('has the shell find the session before it answers anything', () => {
    const at = shell.indexOf('handle<boolean>(CHANNEL.answerAsked');
    expect(at).toBeGreaterThan(-1);
    const body = shell.slice(at, shell.indexOf('\n  });', at));
    // Project and conversation, in that order, and no session found is a
    // quiet false rather than an answer landing somewhere else.
    expect(body).toContain('const where = whereIn(args);');
    expect(body).toContain('if (open === null) return done(false);');
    expect(body).toContain('sessionAt(open, where)?.answerAsked(id, picked) ?? false');
    // A blank id never reaches a session at all.
    expect(body).toContain("if (typeof id !== 'string' || id === '') return done(false);");
  });

  it('names the ids per session in the session itself', () => {
    expect(adapter).toContain('const id = `ask-${String(++askedSoFar)}`;');
    expect(adapter).toContain('let askedSoFar = 0;');
  });
});

/* ========================================================================== */
/* What the window sends back                                                  */
/* ========================================================================== */

/**
 * `asAnswers` is private to the shell's handler and there is no export to reach
 * it by. Rather than reimplementing it — a copy passes while the original
 * rots — the real one is lifted out of `electron/main.ts` and run. The lift
 * fails loudly if it is renamed or moved, which is the point.
 */
function liftFromShell(opening: string): string {
  const at = shell.indexOf(opening);
  if (at === -1) throw new Error(`${opening} is no longer in the shell`);
  let depth = 0;
  for (let index = shell.indexOf('{', at); index < shell.length; index += 1) {
    const letter = shell[index];
    if (letter === '{') depth += 1;
    else if (letter === '}') {
      depth -= 1;
      if (depth === 0) return shell.slice(at, index + 1);
    }
  }
  throw new Error(`${opening} has no end`);
}

const asAnswers = ((): ((raw: unknown) => Record<string, readonly string[]> | null) => {
  const written = liftFromShell('const asAnswers = (raw: unknown)');
  const plain = ts.transpileModule(`${written};\nreturn asAnswers;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return new Function(plain)() as (raw: unknown) => Record<string, readonly string[]> | null;
})();

describe('answers arriving from a window that cannot be trusted', () => {
  it('takes an ordinary set of picks', () => {
    expect(asAnswers({ 'Which header?': ['The tall one'] })).toEqual({
      'Which header?': ['The tall one'],
    });
  });

  it('reads anything that is not a set of questions as no answer at all', () => {
    for (const rubbish of [null, undefined, 'answers', 42, true, [], [['q', ['a']]]]) {
      expect(asAnswers(rubbish), `${JSON.stringify(rubbish) ?? 'undefined'} got through`).toBeNull();
    }
  });

  it('drops anything that is not words against a question', () => {
    expect(
      asAnswers({
        '': ['dropped, no question'],
        '   ': ['dropped, still no question'],
        nested: { label: 'not an array' },
        notAnArray: 'a string',
        empties: ['', '   '],
        mixed: [1, null, { label: 'x' }, 'kept'],
      }),
    ).toEqual({ mixed: ['kept'] });
  });

  it('is not made enormous by somebody sending something enormous', () => {
    const answers = asAnswers({
      ['q'.repeat(5000)]: ['a'.repeat(5000)],
      many: Array.from({ length: 500 }, (_, at) => `pick ${String(at)}`),
    });
    expect(answers).not.toBeNull();
    const keys = Object.keys(answers ?? {});
    expect(keys.every((one) => one.length <= 400)).toBe(true);
    expect((answers?.[keys[0] ?? ''] ?? [])[0]?.length).toBe(400);
    expect(answers?.['many']).toHaveLength(8);
  });

  it('never throws, whatever it is handed', () => {
    const nasty: unknown[] = [
      JSON.parse('{"__proto__": ["polluted"]}'),
      JSON.parse('{"constructor": ["polluted"]}'),
      { toString: ['x'] },
      Object.create(null) as unknown,
      new Map([['q', ['a']]]),
      { q: Array.from({ length: 10_000 }, () => 'a'.repeat(1000)) },
      { q: [Symbol('a') as unknown] },
    ];
    for (const one of nasty) expect(() => asAnswers(one)).not.toThrow();
  });

  /** A key named `__proto__` is refused outright, and what is built has no
   *  prototype to reach through in the first place. Both, because the answers
   *  are read back by name: left alone it assigned through the setter, and the
   *  model would have read `length` and `map` off an array as though somebody
   *  had picked them. */
  it('files no answer against a key that is not one, and pollutes nothing', () => {
    const answers = asAnswers(JSON.parse('{"__proto__": ["polluted"], "real question": ["kept"]}'));
    expect(Object.keys(answers ?? {})).toEqual(['real question']);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty('0');
    expect(asAnswers(JSON.parse('{"__proto__": ["polluted"]}'))).toBeNull();
    // Nothing inherited: reading a name nobody answered finds nothing at all.
    expect(Object.getPrototypeOf(answers)).toBeNull();
    expect((answers as Record<string, unknown>)['map']).toBeUndefined();
  });

  it('reads a form nobody filled in as "decide for me" rather than as a failure', () => {
    // Null all the way down: an empty result is the same instruction as the
    // plain "just decide for me" button, and the run is told so rather than
    // being left waiting for something better.
    expect(asAnswers({})).toBeNull();
    expect(asAnswers({ q: [] })).toBeNull();
    const asking = new Asking();
    const waiting = asking.ask('ask-1');
    expect(asking.answer('ask-1', asAnswers({ q: [] }))).toBe(true);
    return expect(waiting).resolves.toBeNull();
  });
});
