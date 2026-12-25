/** Working a Windows computer: UI Automation for the things a program has named,
 *  synthetic input for a place on screen. One script does all of it, see
 *  `desktop-windows-script.ts`. */

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DESKTOP_WORDS,
  PATIENCE_MS,
  PICTURE_QUALITY,
  handleNumber,
  place,
  saysNamed,
  type Desk,
  type DesktopHost,
  type Doing,
} from './desktop-desk';
import { WINDOWS_DESK } from './desktop-windows-script';

/** Virtual key codes, for the keys that are not a letter or a digit. */
const KEYS: Readonly<Record<string, number>> = {
  enter: 0x0d, return: 0x0d, tab: 0x09, space: 0x20, backspace: 0x08, delete: 0x2e, forwarddelete: 0x2e,
  escape: 0x1b, esc: 0x1b, left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, insert: 0x2d,
  ';': 0xba, '=': 0xbb, ',': 0xbc, '-': 0xbd, '.': 0xbe, '/': 0xbf, '`': 0xc0, '[': 0xdb, '\\': 0xdc, ']': 0xdd, "'": 0xde,
};

/** A shortcut written for a Mac means Ctrl here: "cmd+s" is still "save". */
const HELD: Readonly<Record<string, number>> = {
  ctrl: 0x11, control: 0x11, cmd: 0x11, command: 0x11, alt: 0x12, option: 0x12, shift: 0x10, win: 0x5b, windows: 0x5b, meta: 0x5b,
};

/** One key press, written the way people write shortcuts. Null when the words
 *  name no key. */
export function keysFor(written: string): { vk: number; held: readonly number[] } | null {
  const parts = written.trim().toLowerCase().split('+').map((part) => part.trim());
  // "ctrl++" is Ctrl and the plus key.
  if (parts.length > 1 && parts.at(-1) === '' && parts.at(-2) === '') parts.splice(-2, 2, '=');
  const last = parts.at(-1) ?? '';
  const held = parts.slice(0, -1).map((part) => HELD[part]);
  if (last === '' || held.some((one) => one === undefined)) return null;
  const f = /^f([1-9]|1[0-2])$/.exec(last);
  const vk =
    KEYS[last] ??
    HELD[last] ??
    (f === null ? undefined : 0x6f + Number(f[1])) ??
    (/^[a-z0-9]$/.test(last) ? last.toUpperCase().charCodeAt(0) : undefined);
  return vk === undefined ? null : { vk, held: held as number[] };
}

type Step = Readonly<Record<string, unknown>> & { kind: string };

/** One step as the script reads it, with what to say once it is done, or why
 *  it cannot be done at all. */
export function windowsMove(step: Doing): { step: Step; said: string; target: string } | { because: string } {
  const kind = (step.do ?? '').trim().toLowerCase();
  const target = (step.target ?? '').trim();
  const at = handleNumber(step.target);
  const spot = place(step);
  const go = (one: Step, said: string): { step: Step; said: string; target: string } => ({ step: one, said, target });

  // A misread handle is not leave to type into whatever is in front.
  if (target !== '' && at === 0 && spot === null) return { because: DESKTOP_WORDS.didNotPress(target) };

  if (at > 0) {
    if (kind === 'type' || kind === 'set' || kind === 'fill') {
      return go({ kind: 'named', at, doing: 'set', text: step.text ?? '' }, `Put the words into ${target}`);
    }
    if (kind === 'focus') return go({ kind: 'named', at, doing: 'focus' }, `Moved to ${target}`);
    if (kind === 'click' || kind === 'press') return go({ kind: 'named', at, doing: 'press' }, `Pressed ${target}`);
    if (spot === null && (kind === 'double' || kind === 'right')) {
      return { because: DESKTOP_WORDS.needsAPlace(kind, target) };
    }
  }

  const presses: Readonly<Record<string, readonly [string, string]>> = {
    click: ['once', 'Pressed'], press: ['once', 'Pressed'],
    double: ['double', 'Double-pressed'], doubleclick: ['double', 'Double-pressed'],
    right: ['right', 'Right-pressed'], rightclick: ['right', 'Right-pressed'],
  };
  const press = presses[kind];
  if (press !== undefined && spot !== null) {
    return go({ kind: 'click', how: press[0], ...spot }, `${press[1]} ${String(spot.x)}, ${String(spot.y)}`);
  }
  if ((kind === 'move' || kind === 'hover') && spot !== null) {
    return go({ kind: 'move', ...spot }, `Moved to ${String(spot.x)}, ${String(spot.y)}`);
  }
  if (kind === 'drag' && spot !== null) {
    const to = place({ do: kind, ...(step.toX === undefined ? {} : { x: step.toX }), ...(step.toY === undefined ? {} : { y: step.toY }) });
    if (to !== null) {
      return go(
        { kind: 'drag', ...spot, toX: to.x, toY: to.y },
        `Dragged ${String(spot.x)}, ${String(spot.y)} to ${String(to.x)}, ${String(to.y)}`,
      );
    }
  }
  if (kind === 'type' && (step.text ?? '') !== '') return go({ kind: 'type', text: step.text }, 'Typed it');
  if (kind === 'key' || kind === 'keys') {
    const written = (step.keys ?? step.text ?? '').trim();
    const keys = keysFor(written);
    if (keys !== null) return go({ kind: 'key', ...keys }, `Pressed ${written}`);
  }
  if (kind === 'scroll') {
    const up = (step.way ?? 'down').trim().toLowerCase() === 'up';
    const amount = Math.min(Math.max(Math.round(Number(step.amount ?? 1)) || 1, 1), 20);
    return go(
      { kind: 'scroll', way: up ? 1 : -1, amount, ...(spot ?? {}) },
      `Scrolled ${up ? 'up' : 'down'} ${String(amount)} screen${amount === 1 ? '' : 's'}`,
    );
  }
  if (kind === 'wait') {
    const ms = Math.min(Math.max(Math.round(Number(step.ms ?? 500)) || 500, 50), 10_000);
    return go({ kind: 'wait', ms }, `Waited ${String(ms)}ms`);
  }
  return { because: DESKTOP_WORDS.notAMove };
}

const PLAINLY: Readonly<Record<string, string>> = {
  Button: 'button', SplitButton: 'button', Edit: 'box', Document: 'text', CheckBox: 'tick box', RadioButton: 'choice',
  ComboBox: 'menu', MenuItem: 'menu', Hyperlink: 'link', TabItem: 'tab', ListItem: 'row', DataItem: 'row', TreeItem: 'row',
};

/** The script on disk, once per version of itself: it is longer than a command
 *  line is allowed to be. */
let written: Promise<string> | null = null;
function scriptFile(): Promise<string> {
  written ??= (async () => {
    const folder = join(tmpdir(), 'graphe-desktop');
    const file = join(folder, `${createHash('sha256').update(WINDOWS_DESK).digest('hex').slice(0, 16)}.ps1`);
    await mkdir(folder, { recursive: true });
    // The mark tells Windows PowerShell the file is UTF-8.
    await writeFile(file, `${String.fromCharCode(0xfeff)}${WINDOWS_DESK}`, 'utf8');
    return file;
  })();
  written.catch(() => {
    written = null;
  });
  return written;
}

type Answer = Readonly<Record<string, unknown>>;

export function windowsDesk(run: DesktopHost): Desk {
  const ask = async (what: Answer, signal?: AbortSignal, patience = PATIENCE_MS): Promise<Answer | string> => {
    const ran = await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', await scriptFile()],
      { patience, input: JSON.stringify(what), ...(signal === undefined ? {} : { signal }) },
    );
    try {
      const answer: unknown = JSON.parse(ran.out);
      if (typeof answer === 'object' && answer !== null) return answer as Answer;
    } catch {
      // What it printed instead is the reason.
    }
    return ran.said.trim() || DESKTOP_WORDS.noPicture;
  };
  const text = (raw: unknown): string => (typeof raw === 'string' ? raw : '');
  const rows = (raw: unknown): readonly Answer[] => (Array.isArray(raw) ? (raw as Answer[]) : []);

  /** The next picture's program, so bringing it forward costs no call of its own. */
  let wanted = '';

  return {
    async picture(signal) {
      const app = wanted;
      wanted = '';
      const seen = await ask({ mode: 'picture', app, quality: PICTURE_QUALITY }, signal);
      if (typeof seen === 'string') return { ok: false, says: seen };
      if (seen['state'] === 'NOAPP') return { ok: false, says: DESKTOP_WORDS.notOpen(app) };
      const width = Number(seen['width']);
      const height = Number(seen['height']);
      if (seen['state'] !== 'DID' || !(width > 0) || !(height > 0)) {
        return { ok: false, says: DESKTOP_WORDS.noPicture };
      }
      return { ok: true, bytes: text(seen['bytes']), width, height, front: text(seen['front']) || null };
    },

    bring(app) {
      wanted = app;
      return Promise.resolve(null);
    },

    async open(app, signal) {
      const opened = await ask({ mode: 'open', app }, signal);
      if (typeof opened === 'string') return opened;
      return opened['state'] === 'DID' ? null : DESKTOP_WORDS.notFound(app);
    },

    async apps(signal) {
      const here = await ask({ mode: 'apps' }, signal);
      if (typeof here === 'string') return here;
      const open = rows(here['open']).map((one) => `${text(one['name'])} (${text(one['title'])})`);
      const front = text(here['front']);
      return [
        open.length === 0 ? 'Nothing is open.' : `Open:\n${open.join('\n')}`,
        ...(front === '' ? [] : [`In front: ${front}`]),
      ].join('\n');
    },

    async read(app, signal) {
      const seen = await ask({ mode: 'read', app }, signal);
      if (typeof seen === 'string') return seen;
      if (seen['state'] !== 'DID') return DESKTOP_WORDS.notOpen(app === '' ? 'anything' : app);
      const things = rows(seen['things']).map((one, at) => ({
        handle: `a${String(at + 1)}`,
        role: PLAINLY[text(one['role'])] ?? 'thing',
        name: text(one['name']).slice(0, 160),
      }));
      return saysNamed(text(seen['app']) || app, things);
    },

    async work(steps, app, signal) {
      const done: string[] = [];
      const missed: string[] = [];
      const moves = steps.map(windowsMove).flatMap((move) => {
        if ('because' in move) {
          missed.push(move.because);
          return [];
        }
        return [move];
      });
      if (moves.length === 0) return { done, missed };
      const waiting = steps.reduce((sum, step) => sum + (Number(step.ms) || 0), 0);
      const went = await ask({ mode: 'do', app, steps: moves.map((one) => one.step) }, signal, PATIENCE_MS + waiting);
      if (typeof went === 'string') return { done, missed, stopped: went };
      const states: readonly unknown[] = Array.isArray(went['states']) ? went['states'] : [went['states']];
      moves.forEach((move, at) => {
        const state = states[at];
        if (state === 'DID') done.push(move.said);
        else if (state === 'BLOCKED') missed.push(DESKTOP_WORDS.blocked);
        else if (state === 'SECRET') missed.push(DESKTOP_WORDS.secret(move.target));
        else if (state === 'NOACTION') missed.push(DESKTOP_WORDS.cannotPress(move.target || 'That'));
        else if (state === 'NOAPP') missed.push(DESKTOP_WORDS.notOpen(app));
        else missed.push(DESKTOP_WORDS.didNotPress(move.target || 'That'));
      });
      return { done, missed };
    },
  };
}
