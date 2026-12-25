/** Everything the window can be told to do, written down once.
 *
 * There were three lists and they did not agree. The key handler in `App.tsx`
 * knew the chords, the palette knew the names and printed chords of its own,
 * and the menus knew a third thing — so `⌘⇧N` opened a new conversation
 * according to the palette and jumped to whatever was waiting according to the
 * keyboard, and `⌘⇧F` was printed next to an action nothing had ever bound.
 *
 * One list fixes that by construction: a name, where it can be reached from,
 * and the chord it ships with. What a chord *is* stays in `lib/keys.ts`, which
 * already knows how to spell one, read a saved one back and find two on top of
 * each other.
 *
 * Pure. Nothing here runs an action — the window supplies the doing.
 */

import { chordOf, clashes, readBindings, type Chord, type Clash, type Press } from './keys';
import { matches, type Command } from './commands';

export type { Chord, Clash } from './keys';

/** How far in you have to be for an action to mean anything. A conversation is
 *  inside a project, so the three nest. */
export type Where = 'anywhere' | 'in a project' | 'in a conversation';

export type Action = {
  id: string;
  /** What it is called, in the words the palette and the menu both show. */
  says: string;
  where: Where;
  /** The chord it ships with, or null for an action with no key of its own. */
  chord: Chord | null;
  /** Other chords that also fire it. Two keys for one action is a habit worth
   *  keeping, not a clash. */
  also?: readonly string[];
};

export const ACTION_WORDS = {
  name: 'Keyboard',
  note: 'Press a shortcut to change it.',
  where: {
    anywhere: 'Anywhere',
    'in a project': 'In a project',
    'in a conversation': 'In a conversation',
  },
  unbound: 'No key',
  clash: 'Two actions on one key.',
  nothing: 'No action matches that.',
} as const;

/* -------------------------------------------------------------------------- */
/* The list                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Every action the window has, in the order a person meets them.
 *
 * The chords are what the window actually does today, not what it printed.
 */
export const ACTIONS: readonly Action[] = [
  { id: 'ask', says: 'Find anything', where: 'anywhere', chord: 'mod+k' },
  { id: 'palette', says: 'Command palette', where: 'anywhere', chord: 'mod+shift+p' },
  { id: 'open', says: 'Open project', where: 'anywhere', chord: 'mod+o', also: ['mod+shift+t'] },
  { id: 'skills', says: 'Skills', where: 'anywhere', chord: null },
  { id: 'connected', says: 'Connected tools', where: 'anywhere', chord: null },
  { id: 'more', says: 'Browse add-ons', where: 'anywhere', chord: null },
  { id: 'model', says: 'Change model', where: 'anywhere', chord: null },
  { id: 'usage', says: 'Usage', where: 'anywhere', chord: null },
  { id: 'settings', says: 'Settings', where: 'anywhere', chord: null },

  { id: 'new', says: 'New conversation', where: 'in a project', chord: 'mod+t' },
  { id: 'close', says: 'Close conversation', where: 'in a project', chord: 'mod+w' },
  { id: 'next', says: 'Next conversation', where: 'in a project', chord: 'mod+shift+}' },
  { id: 'previous', says: 'Previous conversation', where: 'in a project', chord: 'mod+shift+{' },
  { id: 'needs-you', says: 'Go to what needs you', where: 'in a project', chord: 'mod+shift+n' },
  // One row rather than nine: ⌘1 to ⌘9 are the same action counting.
  {
    id: 'go-nth',
    says: 'Conversation by number',
    where: 'in a project',
    chord: 'mod+1',
    also: ['mod+2', 'mod+3', 'mod+4', 'mod+5', 'mod+6', 'mod+7', 'mod+8', 'mod+9'],
  },
  { id: 'shelf', says: 'Toggle sidebar', where: 'in a project', chord: 'mod+b' },
  { id: 'files', says: 'Project files', where: 'in a project', chord: 'mod+shift+f' },
  { id: 'panel', says: 'Toggle panel', where: 'in a project', chord: 'mod+shift+b' },
  { id: 'changes', says: 'Changes', where: 'in a project', chord: null },
  { id: 'history', says: 'History', where: 'in a project', chord: null },
  { id: 'reviews', says: 'Pull requests', where: 'in a project', chord: null },
  /* No key of its own, deliberately: a canvas is somewhere somebody goes, not
     something to fire off by habit, and this is the one name a person can bind
     themselves in Settings. */
  { id: 'canvas', says: 'Canvas', where: 'in a project', chord: null },
  { id: 'commands', says: 'Commands and terminal', where: 'in a project', chord: 'mod+`' },

  { id: 'send', says: 'Send', where: 'in a conversation', chord: 'enter', also: ['mod+enter'] },
  { id: 'stop', says: 'Stop', where: 'in a conversation', chord: 'escape' },
  { id: 'page', says: 'Toggle preview', where: 'in a conversation', chord: 'mod+j' },
  { id: 'find', says: 'Find in conversation', where: 'in a conversation', chord: 'mod+f' },
  { id: 'copy', says: 'Copy conversation', where: 'in a conversation', chord: null },
  { id: 'tidy', says: 'Compact the context', where: 'in a conversation', chord: null },
];

/** The chords as shipped, which is what a saved file is laid over. */
export const DEFAULT_BINDINGS: Readonly<Record<string, Chord | null>> = Object.fromEntries(
  ACTIONS.map((one) => [one.id, one.chord]),
);

export type Bindings = Record<string, Chord | null>;

/** A saved `keybindings.json`, read the forgiving way: a line nobody can parse
 *  leaves the shipped chord standing. */
export function readActions(raw: unknown): Bindings {
  return readBindings(raw, { ...DEFAULT_BINDINGS });
}

/* -------------------------------------------------------------------------- */
/* Asking the list                                                             */
/* -------------------------------------------------------------------------- */

const REACH: Readonly<Record<Where, readonly Where[]>> = {
  anywhere: ['anywhere'],
  'in a project': ['anywhere', 'in a project'],
  'in a conversation': ['anywhere', 'in a project', 'in a conversation'],
};

/** What can be done from here, each carrying the chord it answers to now. */
export function actionsFor(where: Where, bindings: Bindings = {}): readonly Action[] {
  const reachable = REACH[where];
  return ACTIONS.filter((one) => reachable.includes(one.where)).map((one) => ({
    ...one,
    chord: chordFor(one.id, bindings),
  }));
}

/** The chord for one action: what was bound, or what shipped. */
export function chordFor(id: string, bindings: Bindings = {}): Chord | null {
  if (Object.prototype.hasOwnProperty.call(bindings, id)) return bindings[id] ?? null;
  return DEFAULT_BINDINGS[id] ?? null;
}

/** The action a press means here, or nothing. */
export function actionAt(press: Press, onMac: boolean, where: Where, bindings: Bindings = {}): Action | null {
  const pressed = chordOf(press, onMac);
  if (pressed === '') return null;
  for (const one of actionsFor(where, bindings)) {
    if (one.chord === pressed) return one;
    if (one.also?.includes(pressed) === true) return one;
  }
  return null;
}

/**
 * Chords more than one action answers to.
 *
 * The extra chords count too — `⌘⇧T` is as much a way to open a project as
 * `⌘O`, and a clash on it is as confusing. They are folded into one record so
 * `keys.ts` can do the finding, then folded back out so a clash names actions
 * rather than the trick used to look for it.
 */
export function clashesIn(bindings: Bindings = {}): readonly Clash[] {
  const spread: Record<string, Chord | null> = {};
  for (const one of ACTIONS) {
    spread[one.id] = chordFor(one.id, bindings);
    (one.also ?? []).forEach((chord, at) => {
      spread[`${one.id} ${String(at)}`] = chord;
    });
  }
  return clashes(spread)
    .map((found) => ({
      chord: found.chord,
      ids: [...new Set(found.ids.map((id) => id.split(' ')[0] ?? id))],
    }))
    .filter((found) => found.ids.length > 1);
}

/** The actions a typed word means, best first. The palette's ranking, borrowed
 *  rather than written twice. */
export function matching(query: string, actions: readonly Action[]): readonly Action[] {
  const asCommands: Command[] = actions.map((one) => ({
    id: one.id,
    name: one.says,
    where: ACTION_WORDS.where[one.where],
    run: () => undefined,
  }));
  const byId = new Map(actions.map((one) => [one.id, one]));
  return matches(asCommands, query)
    .map((one) => byId.get(one.id))
    .filter((one): one is Action => one !== undefined);
}
