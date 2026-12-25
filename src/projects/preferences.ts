/** The handful of things this computer remembers about how somebody likes to
 *  work.
 *
 * Next to `recents.ts` because it is the same kind of thing — a small file the
 * app keeps about a person, which that person could open and read — and it
 * follows the same three rules: read once at startup, written whole and
 * atomically, and never a source of errors. A preferences file that cannot be
 * read is the defaults, and a preferences file that cannot be written is a
 * setting that will not survive the quit. Neither is worth a sentence in front
 * of anybody.
 */

import { defaultAppearance, readAppearance } from '../design/appearance';
import type { Money } from '../agent/types';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { asAdvisor, asAdvisorThinking } from '../agent/advisor';
import type { Preferences as Shown, ThinkingLevel } from '../lib/ipc';
import { writeAtomically } from '../lib/atomic';
import { asComputerUse, defaultComputerUse } from '../work/computeruse';
import { asTelling } from '../work/notify';
import { asTrusted, type Trusted } from './carried';
import { asKept } from './kept';

export { keeping } from './kept';

/** Everything the window is told, and the one thing it is not. */
export type Preferences = Shown & {
  /** Extensions a project brought with it that somebody said yes to, by folder.
   *  The id carries a fingerprint of the code, so a yes stops covering it as
   *  soon as it changes. */
  trusted: Trusted;
};

/** Both gates off unless the file says otherwise, and anything unreadable is
 *  off too: a gate that turns itself on because a file was half-written is the
 *  failure this exists to stop. */
function asGates(raw: unknown): { completionGate: boolean; loopGate: boolean } {
  if (typeof raw !== 'object' || raw === null) return { completionGate: false, loopGate: false };
  const one = raw as Record<string, unknown>;
  return { completionGate: one['completionGate'] === true, loopGate: one['loopGate'] === true };
}

export const defaultPreferences: Preferences = {
  showMe: false,
  model: null,
  advisor: null,
  advisorThinking: null,
  advisorGates: { completionGate: false, loopGate: false },
  addons: 'on',
  editor: null,
  terminal: null,
  appearance: defaultAppearance,
  thinking: {},
  kept: {},
  trusted: {},
  keptLogins: {},
  myChrome: {},
  pinnedChats: [],
  ceiling: null,
  theme: 'system',
  nameConversations: true,
  snapBeforeApply: true,
  replyLanguage: '',
  whenRunFinishes: 'system',
  whenSomethingNeedsYou: 'system',
  notifySound: false,
  badgeDock: true,
  computerUse: { ...defaultComputerUse },
  customAgents: [],
};

type Stored = { version: 1; preferences: Preferences };

function asPreferences(value: unknown): Preferences {
  if (typeof value !== 'object' || value === null) return { ...defaultPreferences };
  const raw = (value as { preferences?: unknown }).preferences;
  if (typeof raw !== 'object' || raw === null) return { ...defaultPreferences };
  const record = raw as Record<string, unknown>;
  // The theme was a system of its own until the presets became appearances; an
  // old one names the preset it is now, once.
  const appearance = readAppearance(record['appearance'], record['theme']);
  const showMe = record['showMe'];
  const model = record['model'];
  const rawThinking = record['thinking'];
  const thinking: Record<string, ThinkingLevel> = {};
  const levels = new Set<ThinkingLevel>(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  if (typeof rawThinking === 'object' && rawThinking !== null && !Array.isArray(rawThinking)) {
    for (const [key, level] of Object.entries(rawThinking)) {
      if (typeof level === 'string' && levels.has(level as ThinkingLevel)) {
        thinking[key] = level as ThinkingLevel;
      }
    }
  }
  return {
    showMe: showMe === true,
    model:
      typeof model === 'object' &&
      model !== null &&
      typeof (model as Record<string, unknown>)['providerId'] === 'string' &&
      typeof (model as Record<string, unknown>)['modelId'] === 'string'
        ? {
            providerId: (model as Record<string, unknown>)['providerId'] as string,
            modelId: (model as Record<string, unknown>)['modelId'] as string,
          }
        : null,
    advisor: asAdvisor(record['advisor']),
    advisorThinking: asAdvisorThinking(record['advisorThinking']),
    advisorGates: asGates(record['advisorGates']),
    addons:
      record['addons'] === 'tools-only' || record['addons'] === 'off'
        ? record['addons']
        : 'on',
    editor: typeof record['editor'] === 'string' ? record['editor'] : null,
    terminal: typeof record['terminal'] === 'string' ? record['terminal'] : null,
    appearance,
    thinking,
    kept: asKept(record['kept']),
    trusted: asTrusted(record['trusted']),
    keptLogins: asHeldBack(record['keptLogins']),
    myChrome: asHeldBack(record['myChrome']),
    pinnedChats: asPaths(record['pinnedChats']),
    ceiling: asCeiling(record['ceiling']),
    theme: appearance.base,
    nameConversations: record['nameConversations'] !== false,
    snapBeforeApply: record['snapBeforeApply'] !== false,
    replyLanguage: asLanguage(record['replyLanguage']),
    whenRunFinishes: asTelling(record['whenRunFinishes']),
    whenSomethingNeedsYou: asTelling(record['whenSomethingNeedsYou']),
    notifySound: record['notifySound'] === true,
    badgeDock: record['badgeDock'] !== false,
    computerUse: asComputerUse(record['computerUse']),
    customAgents: asCustomAgents(record['customAgents']),
  };
}

/** Agents somebody added by hand. Each one is a program this app will start,
 *  so a row that does not read as exactly that is dropped. */
export function asCustomAgents(value: unknown): Preferences['customAgents'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one: unknown) => {
    if (typeof one !== 'object' || one === null) return [];
    const { name, command, args } = one as Record<string, unknown>;
    if (typeof name !== 'string' || typeof command !== 'string') return [];
    if (name.trim() === '' || command.trim() === '') return [];
    const rest = Array.isArray(args) ? args.filter((arg): arg is string => typeof arg === 'string') : [];
    return [{ name: name.trim().slice(0, 60), command: command.trim(), args: rest }];
  });
}

/** A language somebody typed, on one line and bounded. It is pasted into the
 *  system prompt, where a paragraph would be somebody else's instructions. */
function asLanguage(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** Read back defensively: a file edited by hand must not become a ceiling of
 *  NaN, which would hold nobody to anything. */
function asCeiling(value: unknown): Money | null {
  if (typeof value !== 'object' || value === null) return null;
  const money = value as Record<string, unknown>;
  const minor = money['minor'];
  const currency = money['currency'];
  if (typeof minor !== 'number' || !Number.isFinite(minor) || minor <= 0) return null;
  if (typeof currency !== 'string' || currency === '') return null;
  return { minor: Math.round(minor), currency };
}


/** A held-back map from whatever a file held. Both answers are kept: a `false`
 *  is somebody having turned it off, and dropping it would turn it back on at
 *  the next launch. Anything that is not a folder-name/boolean pair is dropped
 *  rather than refused — a preference that will not load is worse than one that
 *  loads short. */
/** A list of paths, each once. */
export function asPaths(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((one): one is string => typeof one === 'string' && one !== ''))];
}

export function asHeldBack(value: unknown): Readonly<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const [path, on] of Object.entries(value)) {
      if (path !== '' && typeof on === 'boolean') out[path] = on;
    }
  }
  return out;
}

export class PreferenceFile {
  #preferences: Preferences = { ...defaultPreferences };

  private constructor(private readonly file: string) {}

  static async open(file: string): Promise<PreferenceFile> {
    const preferences = new PreferenceFile(resolve(file));
    await preferences.#read();
    return preferences;
  }

  /** A copy, so nothing outside can change what is about to be written. */
  all(): Preferences {
    return { ...this.#preferences };
  }

  /** Change some of them and keep the rest. Returns the whole set, because the
   *  caller is about to send it to the window and a partial answer would mean
   *  the window has to remember what it did not ask about. */
  async change(some: Partial<Preferences>): Promise<Preferences> {
    const next: Preferences = { ...this.#preferences, ...some };
    if (isDeepStrictEqual(next, this.#preferences)) return this.all();
    this.#preferences = next;
    await this.#write();
    return this.all();
  }

  async #read(): Promise<void> {
    try {
      this.#preferences = asPreferences(JSON.parse(await readFile(this.file, 'utf8')));
    } catch {
      this.#preferences = { ...defaultPreferences };
    }
  }

  async #write(): Promise<void> {
    const stored: Stored = { version: 1, preferences: this.#preferences };
    try {
      await writeAtomically(this.file, `${JSON.stringify(stored, null, 2)}\n`);
    } catch {
      // The setting will not survive the quit, and nothing else changes.
    }
  }
}
