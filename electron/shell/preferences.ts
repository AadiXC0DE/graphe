/** What this person has chosen, and what this computer has to offer them. */

import { app } from 'electron';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { GuardFacts } from '../../src/agent/guard/policy';
import type { Preferences, RecentProject } from '../../src/lib/ipc';
import { isTrusted } from '../../src/projects/carried';
import { keepsLogins, usesMyChrome } from '../../src/projects/logins';
import { asCustomAgents, asHeldBack, asPaths, PreferenceFile } from '../../src/projects/preferences';
import { Recents } from '../../src/projects/recents';
import { chosenFrom, type Editor, findEditors, findTerminals } from '../../src/shell/editors';
import type { ComputerUse } from '../../src/work/computeruse';
import { asTelling } from '../../src/work/notify';
import { gitRun } from './git';
import { workspaces } from './projects';

/**
 * The list of projects this computer remembers.
 *
 * Opened on demand rather than at module scope because `app.getPath` is not
 * answerable before the app is ready, and this file is imported long before it
 * is. One promise, so two calls in the same tick cannot make two readers of the
 * same file.
 */
let recentsPromise: Promise<Recents> | null = null;

export function recents(): Promise<Recents> {
  recentsPromise ??= Recents.open(join(app.getPath('userData'), 'projects.json'));
  return recentsPromise;
}

/**
 * What this person has chosen about the app itself, and what this machine has
 * to offer them.
 *
 * Both are opened once and held, for the same reason `recents` is: `app.getPath`
 * cannot be asked before the app is ready, and looking through every
 * Applications folder on every click would be a search for an answer that
 * cannot change while the app is open.
 */
let preferencesPromise: Promise<PreferenceFile> | null = null;

/** The same file, once it is open, for the few readers that cannot wait — a
 *  tool being built has to answer now or not at all. */
export let preferencesNow: PreferenceFile | null = null;

export function preferences(): Promise<PreferenceFile> {
  preferencesPromise ??= PreferenceFile.open(join(app.getPath('userData'), 'preferences.json')).then(
    (file) => {
      preferencesNow = file;
      return file;
    },
  );
  return preferencesPromise;
}

type ComputerUseFacts = NonNullable<GuardFacts['computerUse']>;

/** The enrolment as the Guard reads it: plain values, copied out of prefs so
 *  nothing later can rewrite what a sitting was judged against. */
export async function computerUseFacts(): Promise<ComputerUseFacts> {
  return factsFrom((await preferences()).all().computerUse);
}

export function factsFrom(use: ComputerUse): ComputerUseFacts {
  return {
    anyApp: use.anyApp,
    browser: use.browser,
    excel: use.excel,
    lockedUse: use.lockedUse,
    allowedApps: [...use.allowedApps],
    browserSites: [...use.browserSites],
  };
}

/** Hand new enrolment to every live conversation, so the switch takes effect
 *  on the next tool call and not on the next session. */
export function syncComputerUse(use: ComputerUseFacts): void {
  for (const one of workspaces.open) {
    for (const session of one.held.sessions.open) {
      session.held.setComputerUse(use);
    }
  }
}

let editorsPromise: Promise<readonly Editor[]> | null = null;

let terminalsPromise: Promise<readonly Editor[]> | null = null;

export function editorsHere(): Promise<readonly Editor[]> {
  editorsPromise ??= findEditors().catch(() => []);
  return editorsPromise;
}

export function terminalsHere(): Promise<readonly Editor[]> {
  terminalsPromise ??= findTerminals().catch(() => []);
  return terminalsPromise;
}

/** The editor to open in: what somebody chose while it is still installed,
 *  else the first found. A machine with two always gave the same one. */
export async function editor(): Promise<Editor | null> {
  const prefs = await preferences();
  return chosenFrom(await editorsHere(), prefs.all().editor);
}

/** The remembered list, with "is that folder still there?" answered now rather
 *  than stored. A folder can go away while the app is not looking, and a picker
 *  that only finds out when you click it is a picker that greets you with a
 *  failure. */
export async function rememberedProjects(): Promise<readonly RecentProject[]> {
  const list = (await recents()).list();
  return Promise.all(
    list.map(async (one) => {
      const found = await stat(one.path).catch(() => null);
      const missing = found === null || !found.isDirectory();
      const named = missing
        ? null
        : await gitRun(one.path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
      const branch = named?.code === 0 ? (named.out ?? '').trim() : '';
      return { ...one, missing, branch: branch === '' || branch === 'HEAD' ? null : branch };
    }),
  );
}

/** Which of a project's own extensions somebody has said yes to. Read at the
 *  moment a session is built, so a decision taken a minute ago counts. */
export async function trustsIn(path: string): Promise<(id: string) => boolean> {
  const { trusted } = (await preferences()).all();
  return (id: string) => isTrusted(trusted, path, id);
}

/** One row on Behaviour or Notifications, narrowed to what it is allowed to
 *  hold. Null for anything this does not recognise, which the caller reads as
 *  "leave the preferences alone". */
export function onePreference(which: unknown, value: unknown): Partial<Preferences> | null {
  if (which === 'whenRunFinishes' || which === 'whenSomethingNeedsYou') {
    return { [which]: asTelling(value) };
  }
  if (which === 'replyLanguage') {
    return typeof value === 'string' ? { replyLanguage: value } : null;
  }
  if (
    which === 'nameConversations' ||
    which === 'snapBeforeApply' ||
    which === 'notifySound' ||
    which === 'badgeDock'
  ) {
    return typeof value === 'boolean' ? { [which]: value } : null;
  }
  if (which === 'pinnedChats') return { pinnedChats: asPaths(value) };
  if (which === 'myChrome') return { myChrome: asHeldBack(value) };
  if (which === 'customAgents') return { customAgents: asCustomAgents(value) };
  return null;
}

/** Which browser a project's agent drives, read when it is about to. */
export function whichBrowser(project: string): { logins: boolean; mine: boolean } {
  const all = preferencesNow?.all();
  return {
    logins: keepsLogins(all?.keptLogins ?? {}, project),
    mine: usesMyChrome(all?.myChrome ?? {}, project),
  };
}
