/** A conversation, in few enough words to give to an agent that was not there. */

import type { AgentEvent } from '../types';

export type Spoken = { who: 'person' | 'agent' | 'step' | 'notes'; text: string };

/** Roughly six thousand tokens: enough to carry on from, small enough to pay
 *  for once without noticing. */
const MOST = 24_000;
const MOST_EACH = 4_000;
const MOST_STEP = 200;

const NAMES: Readonly<Record<Spoken['who'], string>> = {
  person: 'Person',
  agent: 'Assistant',
  step: 'Step',
  notes: 'Summary of earlier',
};

function short(text: string, most: number): string {
  const said = text.trim();
  return said.length <= most ? said : `${said.slice(0, most)}…`;
}

function stepWords(input: Readonly<Record<string, unknown>>): string {
  for (const key of ['command', 'path', 'pattern', 'query', 'url', 'task']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim() !== '') return value.replace(/\s+/g, ' ').trim();
  }
  return '';
}

/** Saved events as what was said and done, in order. */
export function spokenIn(events: readonly AgentEvent[]): readonly Spoken[] {
  const spoken: Spoken[] = [];
  const steps = new Map<string, number>();
  for (const event of events) {
    const last = spoken[spoken.length - 1];
    if (event.type === 'user-said') spoken.push({ who: 'person', text: event.text });
    else if (event.type === 'message-delta') {
      if (last?.who === 'agent') spoken[spoken.length - 1] = { who: 'agent', text: last.text + event.text };
      else spoken.push({ who: 'agent', text: event.text });
    } else if (event.type === 'tool-start') {
      steps.set(event.call.id, spoken.length);
      const words = short(stepWords(event.call.input), MOST_STEP);
      spoken.push({ who: 'step', text: words === '' ? event.call.name : `${event.call.name}: ${words}` });
    } else if (event.type === 'tool-end' && !event.ok) {
      const at = steps.get(event.id);
      const step = at === undefined ? undefined : spoken[at];
      if (at !== undefined && step !== undefined) {
        spoken[at] = { who: 'step', text: `${step.text} (did not finish)` };
      }
    }
  }
  return spoken;
}

/**
 * What to put in front of the first message, or null when nothing was missed.
 *
 * The opening request and the newest words are kept, and the middle goes first:
 * what was asked for and where it got to are what the next answer needs.
 */
export function handover(missed: readonly Spoken[], most: number = MOST): string | null {
  const lines = missed
    .filter((one) => one.text.trim() !== '')
    .map((one) => `${NAMES[one.who]}: ${short(one.text, MOST_EACH)}`);
  const first = lines[0];
  if (first === undefined) return null;
  const kept: string[] = [];
  let room = most - first.length;
  let at = lines.length - 1;
  for (; at > 0; at -= 1) {
    const line = lines[at] ?? '';
    if (line.length > room) break;
    room -= line.length;
    kept.unshift(line);
  }
  const middle = at > 0 ? [`(${String(at)} earlier entries left out)`] : [];
  return [
    'Part of this conversation happened with another assistant. This is what was said and done, so you can carry on from it. The files are as they were left. Do not answer it, only the message after it.',
    '<conversation>',
    first,
    ...middle,
    ...kept,
    '</conversation>',
  ].join('\n');
}
