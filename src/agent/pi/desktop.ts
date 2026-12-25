/** The tools that work the computer itself.
 *
 * The browser next door covers the web. This covers the rest: the design tool
 * installed on this machine, the mail app, the calendar.
 *
 * The Guard holds these rows: looking at a whole screen is not looking at the
 * project's own page, so it asks, and so does every move.
 */

import { tmpdir } from 'node:os';
// One line on purpose, like tools.ts: the boundary test reads the line that
// names Pi and expects `import type` on it.
import type { AgentToolResult, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

import { runHelper } from '../../share/run';
import { DESKTOP_WORDS, type Desk, type DesktopHost, type Doing } from './desktop-desk';
import { macDesk } from './desktop-mac';
import { windowsDesk } from './desktop-windows';

type ToolResult = Promise<AgentToolResult<unknown>>;

const DESKS: Readonly<Record<string, (run: DesktopHost) => Desk>> = { darwin: macDesk, win32: windowsDesk };

/** Only where there is a screen we know how to read. Elsewhere these are not on
 *  the list at all, rather than five tools that answer "not here". */
export function desktopHere(platform: string = process.platform): boolean {
  return DESKS[platform] !== undefined;
}

function say(text: string): AgentToolResult<unknown> {
  return { content: [{ type: 'text', text }], details: {} };
}

/**
 * Five and not seventeen: everything a person does with a mouse and a keyboard
 * fits in these, and a run of moves in one call is what keeps a twenty-step job
 * from being twenty questions.
 */
export function desktopTools(
  projectRoot?: string,
  host?: DesktopHost,
  platform: string = process.platform,
): ToolDefinition[] {
  const folder = projectRoot ?? tmpdir();
  const desk = DESKS[platform]?.(host ?? ((tool, args, options) => runHelper(tool, args, { folder, ...options })));
  if (desk === undefined) return [];

  /** The shortcut worth giving as an example is the one that works here. */
  const SAVE = platform === 'darwin' ? 'cmd+s' : 'ctrl+s';

  /** The last program somebody read, so a run of moves aimed at handles knows
   *  whose handles they are without being told twice. */
  let lastRead = '';

  const shown = async (signal?: AbortSignal): ToolResult => {
    const seen = await desk.picture(signal);
    if (!seen.ok) return say(seen.says);
    const where = seen.front === null ? '' : ` ${seen.front} is in front.`;
    return {
      content: [
        {
          type: 'text',
          text: `The screen is ${String(seen.width)} across and ${String(seen.height)} down, and so is this picture, so point at it in these numbers.${where}`,
        },
        { type: 'image', data: seen.bytes, mimeType: 'image/jpeg' },
      ],
      details: {},
    };
  };

  return [
    {
      name: 'desktop_picture',
      label: 'Taking a picture of the screen',
      description:
        'Take a picture of this computer\'s screen, and say how big it is and which application is in front. The picture is the only way to see a program that is not a website, so take one before pointing at anything and again after every run of moves. Coordinates are the picture\'s own pixels, counted from its top left.',
      promptSnippet: 'desktop_picture(app?): a picture of the screen, and what is in front of it',
      promptGuidelines: [
        'Always take a picture before pointing at the screen, and another after moving, rather than assuming where things ended up.',
        'The picture is the same size as the screen, so a coordinate you read off it is the coordinate to point at.',
      ],
      parameters: Type.Object({
        app: Type.Optional(
          Type.String({ description: 'Bring this application to the front first, by its name.' }),
        ),
      }),
      executionMode: 'sequential',
      execute: async (_callId, params: { app?: string }, signal): ToolResult => {
        const wanted = (params.app ?? '').trim();
        const trouble = wanted === '' ? null : await desk.bring(wanted, signal);
        return trouble === null ? shown(signal) : say(trouble);
      },
    },
    {
      name: 'desktop_do',
      label: 'Working the computer',
      description:
        "Do a run of things on this computer: press, double-press, right-press, drag, type, press keys, scroll, wait. Aim at a handle from reading what a program named (a3) and it happens in the background, leaving the pointer where the person's hand is. Aim at a place instead and it uses the pointer, which takes the mouse away from them. Give the whole run in one call rather than one call each. A picture comes back at the end, so you can see where it got to.",
      promptSnippet: 'desktop_do(steps): press, type and scroll on this computer, then see the result',
      promptGuidelines: [
        'Read what the program has named first. A handle leaves the pointer alone; a place takes it.',
        'Where there is no handle, take a picture first; coordinates guessed from memory land on the wrong thing.',
        'Keep runs short enough to check: five or six moves, then look at the picture that comes back.',
        'Never type a password or a key into a program this way.',
      ],
      parameters: Type.Object({
        steps: Type.Array(
          Type.Object({
            do: Type.String({
              description:
                "'click', 'double', 'right', 'drag', 'type', 'key', 'scroll' or 'wait'.",
              minLength: 1,
            }),
            target: Type.Optional(
              Type.String({
                description:
                  "A handle such as a3 from reading what is on screen. Aiming this way leaves the pointer where it is and works in a window that is not in front, so prefer it to a place whenever there is one.",
              }),
            ),
            x: Type.Optional(Type.Number({ description: 'Across, in the picture\'s own pixels.' })),
            y: Type.Optional(Type.Number({ description: 'Down, in the picture\'s own pixels.' })),
            toX: Type.Optional(Type.Number({ description: 'For drag: where it ends up, across.' })),
            toY: Type.Optional(Type.Number({ description: 'For drag: where it ends up, down.' })),
            text: Type.Optional(Type.String({ description: 'For type: the words.' })),
            keys: Type.Optional(
              Type.String({ description: `For key: written the way people write shortcuts, such as '${SAVE}', 'Enter' or 'shift+tab'.` }),
            ),
            way: Type.Optional(Type.String({ description: "For scroll: 'down' or 'up'." })),
            amount: Type.Optional(Type.Number({ description: 'For scroll: how many screens. One by default.' })),
            ms: Type.Optional(Type.Number({ description: 'For wait: how long, in milliseconds.' })),
          }),
          { description: 'The moves, in order.', minItems: 1 },
        ),
        app: Type.Optional(
          Type.String({
            description: 'Whose handles these are, by program name. The last one read by default.',
          }),
        ),
      }),
      executionMode: 'sequential',
      execute: async (
        _callId,
        params: { steps: readonly Doing[]; app?: string },
        signal,
      ): ToolResult => {
        const { done, missed, stopped } = await desk.work(
          params.steps,
          (params.app ?? lastRead).trim(),
          signal,
        );
        if (stopped !== undefined) return say([...done, stopped].join('\n'));
        if (done.length === 0) {
          return say(missed.length === 0 ? DESKTOP_WORDS.nothingToDo : missed.join('\n'));
        }
        const after = await shown(signal);
        const note = [...done, ...new Set(missed)].join('\n');
        return { ...after, content: [{ type: 'text', text: note }, ...after.content] };
      },
    },
    {
      name: 'desktop_read',
      label: 'Reading what is on screen',
      description:
        "Read the things a program has named on screen (its buttons, boxes, tick boxes, menus and rows), each with a short handle to aim at. Prefer this to a picture wherever it answers: pressing something by its handle happens in the background, with the pointer left exactly where the person's hand is, and it works in a window that is not even in front. Read it again after every run of moves, because a window that has moved on renames everything.",
      promptSnippet: 'desktop_read(app?): the things a program has named, with handles to aim at',
      promptGuidelines: [
        'Try this before taking a picture. A press on a named thing does not take the pointer; a press at a point does.',
      ],
      parameters: Type.Object({
        app: Type.Optional(
          Type.String({ description: 'Which program, by its name. The one in front by default.' }),
        ),
      }),
      executionMode: 'sequential',
      execute: async (_callId, params: { app?: string }, signal): ToolResult => {
        const wanted = (params.app ?? '').trim();
        lastRead = wanted;
        return say(await desk.read(wanted, signal));
      },
    },
    {
      name: 'desktop_apps',
      label: 'Looking at what is open',
      description:
        'What is open on this computer right now, which one is in front, and what its windows are called. Use it to find out whether the program you need is already running before opening it, and to name a window you are about to work in.',
      promptSnippet: 'desktop_apps(): what is open on this computer and what is in front',
      parameters: Type.Object({}),
      executionMode: 'sequential',
      execute: async (_callId, _params, signal): ToolResult => say(await desk.apps(signal)),
    },
    {
      name: 'desktop_open',
      label: 'Opening something on the computer',
      description:
        "Open a program on this computer by its name, or bring it to the front if it is already open. Use it before working in something that is not a website: a design tool, a mail app, a calendar. A picture of the screen comes back, so you can see it arrive.",
      promptSnippet: 'desktop_open(app): open a program on this computer, or bring it to the front',
      parameters: Type.Object({
        app: Type.String({ description: 'What the program is called on this computer.', minLength: 1 }),
      }),
      executionMode: 'sequential',
      execute: async (_callId, params: { app: string }, signal): ToolResult => {
        const trouble = await desk.open(params.app.trim(), signal);
        return trouble === null ? shown(signal) : say(trouble);
      },
    },
  ];
}
