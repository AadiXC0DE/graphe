/** A plan somebody argued with, actually reaching the agent.
 *
 * The card can be rearranged, struck, annotated and answered — and every one of
 * those is lost unless the message that goes back carries it. A card that reads
 * as an argument while the agent receives the original plan is worse than no
 * argument at all: the person believes they changed the work and they did not.
 *
 * The second claim guarded here is about the default. "Get on with it" answers
 * an unanswered plan the moment it lands, which is right for a plan nobody was
 * waiting on — and wrong for one that asked a question, because answering your
 * own question is not asking one.
 *
 *  Source text, not behaviour: the window's plan-answer joins and the shell's plan gate; no behavioural test can reach them — neither App.tsx nor electron/main.ts loads in a test.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { PLAN_WORDS, decidedMessage, type PlanDecision } from '../src/agent/plan';
import { applyEvent, planned, type Turn } from '../src/lib/thread';

const STEPS = ['Read the tokens', 'Rebuild the header', 'Check every width'];

function decision(over: Partial<PlanDecision> = {}): PlanDecision {
  return {
    kept: STEPS.map((step) => ({ step })),
    dropped: [],
    reordered: false,
    answers: [],
    ...over,
  } as PlanDecision;
}

describe('what travels back when a plan was argued with', () => {
  /** The common case. Somebody read it, agreed, pressed — their own sentence
   *  goes as they typed it, with nothing appended explaining itself. */
  it('says nothing extra when the plan was agreed as proposed', () => {
    expect(decidedMessage(decision())).toBeNull();
  });

  it('names what to leave out when a step was struck', () => {
    const said = decidedMessage(decision({ dropped: ['Check every width'] }));
    expect(said).not.toBeNull();
    expect(said).toContain('Check every width');
  });

  /** Moving a step is a change to the work even though every step survives.
   *  A message that only lists what to do loses it entirely. */
  it('says so when the steps were put in a different order', () => {
    expect(decidedMessage(decision({ reordered: true }))).not.toBeNull();
  });

  it('carries what was said about a step', () => {
    const said = decidedMessage(
      decision({ kept: [{ step: STEPS[0] as string, note: 'Use the new scale' }] }),
    );
    expect(said).toContain('Use the new scale');
  });
});

describe('a plan that asked something', () => {
  it('keeps the questions on the turn, where the card can draw them', () => {
    const turn = planned('rebuild the header', {
      steps: STEPS,
      caveats: [],
      questions: ['Which header — the site or the app?'],
    });
    expect(turn.kind).toBe('plan');
    if (turn.kind !== 'plan') return;
    expect(turn.questions).toEqual(['Which header — the site or the app?']);
  });

  /** A plan with no questions is the ordinary one, and must stay ordinary —
   *  an empty list rather than an absent field, so nothing has to guess. */
  it('is an empty list when nothing was asked', () => {
    const turn = planned('x', { steps: STEPS, caveats: [] });
    if (turn.kind !== 'plan') return;
    expect(turn.questions).toEqual([]);
  });
});

/* ========================================================================== */
/* Nothing readable came back                                                  */
/* ========================================================================== */

/**
 * Plan mode's dead end.
 *
 * A reply the parser could read no list out of used to add no card at all, so
 * plan mode ended with prose on screen, the writes still held back, and nothing
 * to press. The card is the way forward: it says so, and offers the one press
 * that asks for the same plan as a list.
 */
describe('a plan with nothing in it', () => {
  const nothingRead = { type: 'planned', steps: [], caveats: [], questions: [] } as const;

  function afterLooking(): readonly Turn[] {
    return applyEvent(applyEvent([], { type: 'planning' }), nothingRead);
  }

  it('still puts a card in the conversation', () => {
    const card = afterLooking().find((turn) => turn.kind === 'plan');
    expect(card).toBeDefined();
    expect(card).toMatchObject({ steps: [], answered: null });
  });

  it('closes the looking-around line either way', () => {
    const looking = afterLooking().find((turn) => turn.kind === 'did');
    expect(looking).toMatchObject({ state: 'done' });
  });

  it('has the words for it, and a press that asks again', () => {
    expect(PLAN_WORDS.noSteps).not.toBe('');
    expect(PLAN_WORDS.askAgain).not.toBe('');
    // The press sends the same instruction the looking-around pass carries, so
    // a second try is the same request rather than a new one.
    expect(PLAN_WORDS.asked).toContain('numbered list');
  });

  /* A pass that was stopped or broke has already said why. */
  it('says nothing more where the run had already gone wrong', () => {
    const broken = applyEvent(applyEvent([], { type: 'planning' }), {
      type: 'error',
      message: 'The service stopped.',
    });
    const after = applyEvent(broken, nothingRead);
    expect(after.some((turn) => turn.kind === 'plan')).toBe(false);
  });

  it('keeps whatever it did say alongside, rather than replacing it', () => {
    const turns = applyEvent(
      applyEvent(applyEvent([], { type: 'planning' }), {
        type: 'message-delta',
        text: 'I had a look and it is mostly fine.',
      }),
      nothingRead,
    );
    expect(turns.some((turn) => turn.kind === 'said')).toBe(true);
    expect(turns.some((turn) => turn.kind === 'plan')).toBe(true);
  });
});

/** The tests above prove the pure side. They do NOT prove the window uses it —
 *  deleting the call in `App.tsx` leaves every one of them passing, which is
 *  exactly the shape of vacuous test this repo has already shipped. `App.tsx`
 *  cannot be rendered here (no React testing library), so the join is checked
 *  the same way the stale-folder rule is: on the source. */
describe('the window actually sends what was decided', () => {
  const APP = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  /** One row of the conversation, drawn. The card that shows a plan's questions
   *  lives here now, because the window draws two transcripts. */
  const ROW = readFileSync(new URL('../src/components/Turnstile.tsx', import.meta.url), 'utf8');

  it('hands the decision to the message rather than dropping it', () => {
    expect(APP).toMatch(/decidedMessage\(chosen\.decision\)/);
  });

  it('takes the kept steps in the order they were left in', () => {
    // Reading `steps` here instead would send the proposed order however the
    // person rearranged it, and nothing on screen would say so.
    expect(APP).toMatch(/const agreed = chosen\?\.kept \?\? steps;/);
  });

  it('never lets a plan that asked something answer itself', () => {
    expect(APP).toMatch(/if \(waiting\.questions\.length > 0\) return;/);
  });

  it('still passes the questions to the card that draws them', () => {
    expect(ROW).toMatch(/questions=\{turn\.questions\}/);
  });
});

/* ========================================================================== */
/* The gate reaches every session, not only the one in front                   */
/* ========================================================================== */

/**
 * Plan is a gate, and a gate with a door beside it is not one.
 *
 * A session is built in three places — the conversation, a pull request's own
 * checkout, and a piece on the board. Each was opened without the gate at some
 * point, so with Plan on, the very message it was holding ran with every tool
 * the session started with. What this asserts is not a wording: it is that a
 * fourth session, added later, cannot quietly be the third hole.
 */
describe('every session Plan has to reach', () => {
  const SHELL = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');

  /** Every `answering.open({ … })` in the shell, as the text of its arguments.
   *
   * The shell goes through `answering.open`, which picks the process a
   * conversation's agent is hosted in and builds the same options either way,
   * so every place a session is opened is a call of that name. Scanning for
   * the two implementations behind it would miss the whole point: a fourth
   * call site would be a hole nobody looked at. */
  function sessionsBuilt(): readonly string[] {
    const built: string[] = [];
    const opener = 'answering.open({';
    for (let at = SHELL.indexOf(opener); at !== -1; at = SHELL.indexOf(opener, at + 1)) {
      let depth = 0;
      let end = at + opener.length - 1;
      for (; end < SHELL.length; end += 1) {
        const letter = SHELL[end];
        if (letter === '{') depth += 1;
        if (letter === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      built.push(SHELL.slice(at, end + 1));
    }
    return built;
  }

  it('finds every place a session is opened', () => {
    // Three today. A fourth is not a failure — it is a prompt to say whether
    // the gate belongs in it, which is exactly what the next case asks.
    expect(sessionsBuilt().length).toBeGreaterThanOrEqual(3);
  });

  it('opens none of them without saying whether Plan is on', () => {
    const ungated = sessionsBuilt().filter((one) => !one.includes('planMode:'));
    expect(ungated, `a session opened outside the gate: ${String(ungated.length)}`).toEqual([]);
  });

  it('holds the board while the folder is in Plan', () => {
    // A piece on the board is the work the model is refused for asking about,
    // so who put it there cannot be what decides it.
    expect(SHELL).toContain('if (planHeldOn(desk.path)) return;');
  });

  it('lets the board go again when Plan is left', () => {
    // Held pieces are only waiting; without this they wait for a turn that
    // never comes.
    expect(SHELL).toMatch(/if \(!on\) \{[\s\S]{0,200}runWhatCan\(desk\)/);
  });

  it('reads Plan off the folder, so a board nobody has open is not held', () => {
    expect(SHELL).toContain("return projectAt({ project: path })?.held.planMode === true;");
  });
});
