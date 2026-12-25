/** What a sitting may cost, and what happens when it is reached. */

import { resolve } from 'node:path';
import type { AgentEvent } from '../../src/agent/types';
import { fleet, readCeiling } from '../../src/cost/fleet';
import { createLimit } from '../../src/cost/limits';
import { limitReached } from '../../src/cost/phrasing';
import { awayDesks, pushAway } from './away-desk';
import { tellThem } from './notify';
import { preferences } from './preferences';
import { workspaces } from './projects';
import { send } from './window';

/**
 * Tell somebody once when their ceiling cannot see what is being spent.
 *
 * A limit set in one currency while the account bills in another measures
 * nothing, and there is no exchange rate anywhere in this app to make it
 * measure something. Believing you are capped when you are not is the version
 * of this that costs money, so it is said out loud rather than left to be
 * discovered on a bill.
 */
export function sayIfCeilingIsBlind(project: string, at: string | undefined): void {
  const says = fleet.takeCannotBind();
  if (says === null) return;
  send(project, { type: 'message-delta', text: `\n\n${says}` }, at);
  send(project, { type: 'message-end' }, at);
}

/**
 * A limit that binds, rather than one that counts.
 *
 * Every run that can spend on its own registers with `fleet` — a helper in its
 * own process, a piece of work carrying on unwatched — and this is where the
 * shell hands it what it needs: what has been spent, and somewhere for the
 * answer to land. Three things follow from it and nothing else in this file
 * decides them:
 *
 *  - Nothing new starts once the remainder cannot cover a run's share.
 *  - What is going is stopped, and only what loses nothing by stopping.
 *  - Money a helper spent in its own process reaches the ledger the meter
 *    reads, so a fan-out to six of them is not six numbers nobody saw.
 *
 * The ceiling is whatever was set on the meter last time, and `GRAPHE_SPEND_LIMIT`
 * ("20 USD") sets one for a run without touching what is remembered — the same
 * setting reached two ways, which is what every control here owes both
 * audiences.
 */
export function watchTheCeiling(): void {
  const fromTheEnvironment = readCeiling(process.env['GRAPHE_SPEND_LIMIT'] ?? '');
  if (fromTheEnvironment !== null) fleet.hold(fromTheEnvironment);
  else {
    void preferences().then((file) => {
      const remembered = file.all().ceiling;
      if (remembered !== null) fleet.hold(createLimit(remembered, 'session'));
    });
  }

  // A helper is a separate process, so its spend has been seen by nothing: not
  // the ledger the meter reads, not the project's own total. Filed under the
  // folder it ran in, which is the project that asked for it.
  fleet.onUnseenSpend((spend) => {
    const event: AgentEvent = {
      type: 'spend',
      amount: spend.amount,
      label: spend.label,
      reason: spend.reason,
    };
    const open = workspaces.find(resolve(spend.project));
    if (open !== null) {
      send(open.path, event);
      for (const also of open.held.spend.observe(event)) send(open.path, also);
      return;
    }
    // A run that carries on unwatched works in a copy, so the folder is the
    // copy's rather than the project's.
    for (const desk of awayDesks.values()) {
      if (!desk.bench.pieces.some((piece) => piece.folder === spend.project)) continue;
      desk.spend.observe(event);
      pushAway(desk.path);
      return;
    }
    // A helper is told which folder to work in and does not always say. Filed
    // where the person is working rather than dropped: it is their money either
    // way, and a number nobody is shown is the thing being fixed here.
    const here = workspaces.current;
    if (here === null) return;
    send(here.path, event);
    for (const also of here.held.spend.observe(event)) send(here.path, also);
  });

  // Said once, when it is first reached, and after everything has actually been
  // stopped. The window may be shut — this is exactly the case where somebody
  // has left something running — so it goes to the screen rather than into a
  // conversation nobody is looking at.
  fleet.onReached((status) => {
    const said = limitReached(status);
    for (const desk of awayDesks.values()) pushAway(desk.path);
    const open = workspaces.current;
    /* A notice, not an error. The ceiling is the app's own housekeeping, and
       an error paints the conversation red and marks every step it was running
       as failed — for something the conversation did not do. */
    if (open !== null) send(open.path, { type: 'notice', what: said.title, because: said.body });
    const where = open?.path ?? [...awayDesks.keys()][0] ?? null;
    if (where !== null) tellThem(said.title, said.body, where);
  });
}
