/** Who can answer, and which model a conversation gets. */

import { app } from 'electron';
import { join } from 'node:path';
import { connection as readConnection, defaultAgentDir } from '../../src/agent/pi/adapter';
import {
  CHANNEL,
  modelKey,
  type Preferences,
  type ProviderAuth,
  type ThinkingLevel,
} from '../../src/lib/ipc';
import { Answering } from '../services/answering';
import { pathIsWide } from './launch';
import { preferences, preferencesNow } from './preferences';
import { workspaces } from './projects';
import { mainWindow } from './window';

/**
 * After connecting: make sure something is actually chosen to think with.
 *
 * Pi binds a model when the session is made and will not pick one later, so an
 * account connected with no model chosen leaves the agent with nothing — and
 * the failure it raises then is "no model selected", which reads to everybody
 * as the account not having worked. Connecting is somebody saying "use this";
 * picking the first thing it offers is what they meant.
 *
 * Only ever fills a blank. A choice already made is never overwritten, and a
 * choice whose provider is still offering it is a choice already made.
 */
export function thinkingFor(preferences: Preferences): ThinkingLevel | undefined {
  const choice = preferences.model;
  return choice === null ? undefined : preferences.thinking[modelKey(choice)];
}

/** The one a catalogue calls its default, or its balanced tier — never the top
 *  of the list, which is as often the priciest as it is the sensible one. */
function balancedModel(
  models: readonly { id: string; available: boolean; tier?: string; recommended?: boolean }[],
): { id: string } | undefined {
  const here = models.filter((one) => one.available);
  return (
    here.find((one) => one.recommended === true) ??
    here.find((one) => one.tier === 'balanced' || one.tier === 'default') ??
    undefined
  );
}

/** Who can answer: the accounts Pi has, and the agents on this computer. */
export const answering = new Answering(
  join(app.getPath('userData'), 'agents.json'),
  () => preferencesNow?.all().customAgents ?? [],
  () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(CHANNEL.connectionChanged);
  },
);

setInterval(() => void answering.rest(), 60_000).unref();

/** Everybody who can answer, Pi's own accounts first. */
export async function whoCanAnswer(options: { fresh?: boolean } = {}): Promise<readonly ProviderAuth[]> {
  await pathIsWide();
  const [accounts, agents] = await Promise.all([
    readConnection(await defaultAgentDir(), options),
    answering.providers(),
  ]);
  return [...accounts, ...agents];
}

export async function chooseAModelIfNoneIs(): Promise<void> {
  const prefs = await preferences();
  const providers = await whoCanAnswer();

  const chosen = prefs.all().model;
  const stillGood =
    chosen !== null &&
    providers.some(
      (provider) =>
        provider.providerId === chosen.providerId &&
        provider.connected &&
        provider.models.some((model) => model.id === chosen.modelId && model.available),
    );
  if (stillGood) return;

  for (const provider of providers) {
    if (!provider.connected) continue;
    /* Not simply the first model this provider lists — that can be the most
       expensive one, and picking it for somebody who has never chosen is a
       decision nobody made. A model the catalogue marks as the balanced or
       default one, where there is one; the first available otherwise. */
    const first = balancedModel(provider.models) ?? provider.models.find((model) => model.available);
    if (first === undefined) continue;
    await prefs.change({ model: { providerId: provider.providerId, modelId: first.id } });
    // Every conversation live in the project in front, not only the one on
    // screen: a model chosen once is the model chosen for all of them.
    for (const one of workspaces.current?.held.sessions.open ?? []) {
      await one.held.useModel({ providerId: provider.providerId, modelId: first.id });
    }
    return;
  }
}
