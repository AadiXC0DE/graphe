/** Every event a session raises, on its way to the window. */

import { existsSync } from 'node:fs';
import type { AgentEvent } from '../../src/agent/types';
import { fleet } from '../../src/cost/fleet';
import { filesWrittenBy } from '../../src/diff/changed';
import { movedByWork, workEventOf } from '../../src/domain/conversations';
import { drainStarted, withoutOurs } from '../../src/lib/queue';
import { keyOf } from '../../src/work/owner';
import { plainMessage } from '../plainly';
import { sayIfCeilingIsBlind } from './ceiling';
import { syncCheckoutBranch } from './checkouts';
import { continuations, holdForAnswer, ours } from './continuations';
import { clearNotesOnPage, showTheWorkOnPage } from './page';
import { recents } from './preferences';
import { type Held, named, states } from './projects';
import { noteForReview } from './review';
import { send } from './window';

/** Which conversation a relay is speaking for. Filled the moment the session
 *  exists, which is before anything it says can arrive. */
export type Speaking = { address: string | null };

export function forwardTo(path: string, held: Held, from: Speaking): (event: AgentEvent) => void {
  return (event) => {
    // Failures are the one kind of event that can arrive in somebody else's
    // words — see the note at the top of plainly.ts. Everything else in the
    // stream was written by us or by the Guard and goes through untouched.
    /* How heavy the system prompt got, kept for the diagnostics rather than
       shown in the window. It is a number with no unit and nothing to press —
       useless beside a switch, and the first thing worth knowing when somebody
       asks why a small model stopped coping. */
    if (event.type === 'prompt-size') promptSizes.set(keyOf(path, from.address ?? ''), event.characters);
    const said: AgentEvent = enrichForTheWindow(path, from.address ?? '', event);
    send(path, said, from.address ?? undefined);

    /* Where this conversation's runtime is, taken from the adapter's own account
       of the turn rather than guessed from the shape of the window. `busy` on is
       a run beginning and `busy` off is the last one ending, which is the only
       pair of moments that says a turn really is in flight. */
    if (said.type === 'busy' && from.address !== null) {
      states.move(named(from.address), said.on ? 'running' : 'idle', Date.now());
    }

    /* The two things a run stops being `running` for without ending: a question
       on screen, and Pi's own tidying of a long conversation. Neither is visible
       from the shell otherwise, so they are read off the events that say them —
       and both are cleared by the event that says the wait is over, so nothing
       is left waiting for a person who has already answered. */
    const work = workEventOf(said);
    if (work !== null && from.address !== null) {
      const conversation = named(from.address);
      const moved = movedByWork(
        states.stateOf(conversation),
        work,
        held.sessions.find(from.address)?.held.working === true,
      );
      if (moved !== null) states.move(conversation, moved, Date.now());
    }

    // Which files a turn wrote, collected as it goes. Read off the same stream
    // the conversation is drawn from rather than by asking the folder
    // afterwards: the folder cannot say what this turn did, only what is
    // different from the last saved version, and the two stop being the same
    // thing the moment anything is saved mid-turn.
    if (said.type === 'tool-start') {
      for (const file of filesWrittenBy(said.call)) held.looking.files.add(file);
    }
    // Everything has stopped. The right moment for a picture, and the only one
    // where taking it cannot slow anything down.
    // A conversation's work runs in its own checkout; the one in front is the
    // one the folder the window reads belongs to, so when its turn settles the
    // work is carried home (Apply) before the screenshots take it in. A tab
    // running in the background is NOT brought back — that is what keeps two
    // parallel tabs from silently overwriting each other's files.
    if (said.type === 'settled') {
      /* One decision, once, for every reason there might be to carry on. Taken
         before the housekeeping below, because whether the job is over is what
         decides whether the housekeeping runs at all. */
      const how = said.how ?? 'finished';
      void continuations
        .settled(path, from.address ?? '', how)
        .catch(() => undefined)
        .then(() => {
          /* The checkout's work is noted on the review list and "always do this
             at the end" runs when the JOB rests — not at the end of every round
             of a loop working a list down. On a large repository each of those
             is seconds, and doing them per round is how a twelve-step list
             spent longer on housekeeping than on work. */
          if (!continuations.resting(path, from.address ?? '')) return;
          if (how !== 'finished' && how !== 'failed') return;
          settleUpTheJob(path, held, from);
        });
      // A ceiling notice and the page's own bookkeeping are cheap and belong to
      // every settle, not only to the last one.
      if (from.address !== null) void syncCheckoutBranch(path, held, from.address);
      sayIfCeilingIsBlind(path, from.address ?? undefined);
      clearNotesOnPage();
      showTheWorkOnPage();
    }

    /* Anything on screen waiting on a person holds the loop back. A plan card
       counts: it is a card somebody is reading and about to answer, and the app
       used to send the next step out underneath it. Cleared not by the settle —
       these cards outlive the turn that drew them — but by the person saying
       something, which is what answering one does. */
    if (
      said.type === 'needs-confirmation' ||
      said.type === 'asked-first' ||
      (said.type === 'planned' && said.steps.length > 0)
    ) {
      holdForAnswer(path, from.address ?? '', true);
    }
    // A card taken back off the screen is a card nobody is going to answer.
    if (said.type === 'questions-withdrawn' || said.type === 'asking-withdrawn') {
      holdForAnswer(path, from.address ?? '', false);
    }

    /* An add-on started a turn of its own. It has already begun, so this is not
       permission being asked for: it is counted against the same budget as
       every other reason to carry on, and named when the run stops. */
    if (said.type === 'extension-turn') {
      continuations.extensionAsked(path, from.address ?? '', said.from, said.text);
    }

    // Against the ceiling as well as into the ledger. This is the conversation
    // somebody is sitting in front of, so it is never registered as something
    // the ceiling may stop — it finishes and is saved, and what is refused is
    // the next thing asked for.
    if (said.type === 'spend') fleet.spent(null, said.amount);

    // Recorded whether or not there is a window to tell: a reload must not lose
    // money that was already spent.
    for (const also of held.spend.observe(said)) {
      send(path, also, from.address ?? undefined);
      // What a sitting came to is worth keeping beside the project's name, so
      // opening it again is not the first time anybody finds out.
      if (also.type === 'spend-summary') {
        void recents().then((list) => list.recordSpend(path, also.summary.total));
      }
    }
  };
}

/**
 * What a job that has come to rest leaves behind.
 *
 * Once per job. Work that happened in a conversation's own checkout arrives on
 * the review list rather than in the person's folder. A tab running in the
 * background is NOT brought back — that is what keeps two parallel tabs from
 * silently overwriting each other's files.
 */
function settleUpTheJob(path: string, held: Held, from: Speaking): void {
  const address = from.address;
  const known =
    address === null || held.suppressCarry.has(address)
      ? null
      : held.checkouts.get(address) ?? null;
  const holding = known !== null && existsSync(known.folder) ? known : null;

  /* A finished turn does not move files into anybody's folder. Work that
     happened in a copy arrives on the review list, and putting it into the
     project is a press that says which line it came from. Live mirror, which
     used to do it automatically, is gone: it wrote to the person's files
     because a conversation settled, which is not a decision anybody made. */
  if (holding !== null && address !== null) {
    void noteForReview(path, held, address, holding).catch(() => undefined);
  }
}

/** How heavy the system prompt was on the last call of each conversation. Read
 *  by the diagnostics, drawn nowhere. */
export const promptSizes = new Map<string, number>();

/**
 * One event on its way to the window, said in the window's terms.
 *
 * Two things: a failure arrives in somebody else's words and is made plain, and
 * the waiting line has this app's own messages taken out of it. Carrying a list
 * on puts a message behind the run — which is right, and which Pi reports as a
 * queued message like any other. Drawn, it reads as something the person typed
 * and is waiting for, and it is neither.
 */
function enrichForTheWindow(project: string, address: string, event: AgentEvent): AgentEvent {
  if (event.type === 'error') return { type: 'error', message: plainMessage(event.message) };
  if (event.type === 'queued') {
    const mine = ours.get(keyOf(project, address)) ?? [];
    if (mine.length === 0) return event;
    return {
      type: 'queued',
      steering: withoutOurs(event.steering, mine),
      followUp: withoutOurs(event.followUp, mine),
    };
  }
  // And once one of ours has begun, it is not waiting any more.
  if (event.type === 'message-started') {
    const key = keyOf(project, address);
    const mine = ours.get(key);
    if (mine !== undefined) ours.set(key, drainStarted(mine, event.text));
  }
  return event;
}
