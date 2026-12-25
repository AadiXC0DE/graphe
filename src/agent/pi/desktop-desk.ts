/** What the tools that work this computer need from it, whichever system it is.
 *  `desktop-mac.ts` and `desktop-windows.ts` are the two that have one. */

import type { Ran } from '../../share/run';

/** One call out to the computer. Injected, so every sentence is testable
 *  without a screen. */
export type DesktopHost = (
  tool: string,
  args: readonly string[],
  options: { patience?: number; signal?: AbortSignal; input?: string },
) => Promise<Ran>;

/** Short: these are single system calls, and a wedged one holds up a turn. */
export const PATIENCE_MS = 30_000;

/** A picture is paid for in every later turn that carries it, so it goes back
 *  at a size worth reading and no more. */
export const PICTURE_QUALITY = 60;

/** A picture in the grid every position is in, or why there is not one. */
export type Seen =
  | { ok: true; bytes: string; width: number; height: number; front: string | null }
  | { ok: false; says: string };

export type Desk = {
  picture(signal?: AbortSignal): Promise<Seen>;
  /** Put a program in front. What went wrong, or null. */
  bring(app: string, signal?: AbortSignal): Promise<string | null>;
  /** Open a program, or bring it to the front. What went wrong, or null. */
  open(app: string, signal?: AbortSignal): Promise<string | null>;
  /** What is open and what is in front, in words. */
  apps(signal?: AbortSignal): Promise<string>;
  /** The things one program has named, in words. The one in front when `app`
   *  is empty. */
  read(app: string, signal?: AbortSignal): Promise<string>;
  /** Make a run of moves. `stopped` is said on its own: nothing after it ran. */
  work(
    steps: readonly Doing[],
    app: string,
    signal?: AbortSignal,
  ): Promise<{ done: readonly string[]; missed: readonly string[]; stopped?: string }>;
};

export const DESKTOP_WORDS = {
  cannotSee:
    'This computer has not been given permission to let me see the screen. I have opened the setting for you. Switch Graphe on under the list for seeing the screen, then ask me again.',
  cannotPoint:
    'This computer has not been given permission to let me point at things on screen. I have opened the setting for you. Switch Graphe on under the list for controlling the computer, then ask me again.',
  noPicture:
    'I could not get a picture of the screen, so I have not tried to do anything to it.',
  noSize:
    'I could not work out how big this screen is, and without that a picture of it would send every press to the wrong place. I have not tried to do anything to it.',
  noDrag:
    'Dragging something across the screen needs a small helper this computer does not have, so I have left that step undone. Everything else here works without it.',
  blocked:
    'Windows would not take a press or a key for the program in front. It is running as administrator, so I cannot work it from here.',
  secret: (target: string): string => `${target} is a password box, so I have left it for you to fill in.`,
  cannotPress: (target: string): string =>
    `${target} does not answer to being pressed by name, so it needs a place on screen instead.`,
  nothingToDo: 'None of those is a move I can make, so I have done nothing.',
  needsAPlace: (kind: string, target: string): string =>
    `A ${kind === 'double' ? 'double press' : 'right press'} is not something a program can be asked to do to itself, so ${target} needs a place on screen to press instead. I have left that step out.`,
  offScreen: (app: string): string =>
    `${app} has no window on the desktop you are looking at. Bring its window over to this one and ask me again.`,
  notOpen: (app: string): string => `There is nothing called ${app} open on this computer.`,
  nothingNamed: (app: string): string =>
    `${app} has not named anything on screen, so there is nothing here to aim at by name. A picture and a place to press is the way into this one.`,
  didNotPress: (what: string): string =>
    `${what} is not there any more. Read what is on screen again, because a window that has moved on renames everything.`,
  notFound: (app: string): string => `I could not find a program called ${app} on this computer.`,
  notAMove: 'One of those is not a move I can make, so I left it out.',
} as const;

/** One thing to do to the screen. */
export type Doing = {
  do: string;
  /** A handle from reading what a program has named, such as `a3`. */
  target?: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  text?: string;
  keys?: string;
  way?: string;
  amount?: number;
  ms?: number;
};

export function place(step: Doing): { x: number; y: number } | null {
  const x = Math.round(Number(step.x));
  const y = Math.round(Number(step.y));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/** What a walk of a window's named things came back with. */
export type Named = { handle: string; role: string; name: string };

/** How a walk reads, for somebody deciding what to press. */
export function saysNamed(app: string, things: readonly Named[]): string {
  if (things.length === 0) return DESKTOP_WORDS.nothingNamed(app);
  const rows = things.map((one) => `${one.handle}  ${one.role}  ${one.name}`).join('\n');
  return `${app}: ${String(things.length)} things it has named:\n${rows}`;
}

/** The handle a step is aimed at, as the number the walk gave it. Zero when the
 *  step names no handle at all. */
export function handleNumber(target: string | undefined): number {
  const found = /^@?a(\d+)$/.exec((target ?? '').trim());
  return found === null ? 0 : Number(found[1]);
}
