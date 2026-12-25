/** Which model answers, and how hard it thinks. */

import { connection as readConnection, defaultAgentDir } from '../../src/agent/pi/adapter';
import {
  CHANNEL,
  type ModelChoice,
  modelKey,
  type Preferences,
  type ThinkingLevel,
  whereIn,
} from '../../src/lib/ipc';
import { whoCanAnswer } from '../shell/answers';
import { answerWith } from '../shell/conversations';
import { preferences } from '../shell/preferences';
import { conversationAt, projectAt, sessionAt } from '../shell/projects';
import { done, fail } from '../shell/words';
import type { Handle } from './handle';

export function registerModels(handle: Handle): void {
  handle<Preferences>(CHANNEL.selectModel, async (_event, args) => {
    const [providerId, modelId] = args;
    const prefs = await preferences();
    if (typeof providerId !== 'string' || typeof modelId !== 'string') return done(prefs.all());
    // A model that does not exist is not a preference. The list the window
    // drew is the list the shell reads, so a stray id means a stale window.
    const model = (await whoCanAnswer())
      .find((provider) => provider.providerId === providerId)
      ?.models.find((one) => one.id === modelId);
    if (model === undefined) return done(prefs.all());
    const choice = { providerId, modelId };
    const levels = model.thinking ?? ['off'];
    const current = prefs.all();
    const remembered = current.thinking[modelKey(choice)];
    const level =
      remembered !== undefined && levels.includes(remembered) ? remembered : (levels[0] ?? 'off');

    // The conversation in front first: a choice it cannot take is said, and is
    // not then what every new conversation starts with.
    const where = whereIn(args);
    const open = projectAt(where);
    const here = open === null ? null : conversationAt(open.held, where);
    if (open !== null && here !== null) {
      const moved = await answerWith(open, here, choice, level);
      if (!moved.ok) return fail(moved.trouble);
    }
    return done(
      await prefs.change({
        model: choice,
        thinking: { ...current.thinking, [modelKey(choice)]: level },
      }),
    );
  });

  handle<Preferences>(CHANNEL.selectAdvisor, async (_event, args) => {
    const [providerId, modelId] = args;
    const prefs = await preferences();
    const off = providerId === null || modelId === null;
    if (!off && (typeof providerId !== 'string' || typeof modelId !== 'string')) {
      return done(prefs.all());
    }
    // A model the window drew from a stale list is not a preference. Turning it
    // off needs no such check — nobody has to exist for nobody to be asked.
    let choice: ModelChoice | null = null;
    if (!off) {
      const providers = await readConnection(await defaultAgentDir());
      const known = providers.some(
        (provider) =>
          provider.providerId === providerId &&
          provider.models.some((model) => model.id === modelId),
      );
      if (!known) return done(prefs.all());
      choice = { providerId: providerId as string, modelId: modelId as string };
    }
    const saved = await prefs.change({ advisor: choice });
    // On the conversations already open, not only the next one: one press is
    // the whole promise of the control.
    const open = projectAt(whereIn(args));
    for (const one of open?.held.sessions.open ?? []) {
      await one.held.useAdvisor(choice, saved.advisorThinking ?? undefined);
    }
    return done(saved);
  });

  /* Not keyed by model like `setThinking`: the same model can be doing the work
     in one place and advising in another, and the two are different answers. */
  handle<Preferences>(CHANNEL.setAdvisorThinking, async (_event, args) => {
    const [level] = args;
    const prefs = await preferences();
    if (!['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level as string)) {
      return done(prefs.all());
    }
    const saved = await prefs.change({ advisorThinking: level as ThinkingLevel });
    const open = projectAt(whereIn(args));
    for (const one of open?.held.sessions.open ?? []) {
      await one.held.useAdvisor(saved.advisor, level as ThinkingLevel);
    }
    return done(saved);
  });

  /* Both off unless somebody says otherwise. Turning one on rewrites the
     advisor's own settings file for every conversation, which is the only place
     that gate is actually read. */
  handle<Preferences>(CHANNEL.setAdvisorGate, async (_event, args) => {
    const [which, on] = args;
    const prefs = await preferences();
    if (which !== 'completionGate' && which !== 'loopGate') return done(prefs.all());
    const gates = { ...prefs.all().advisorGates, [which]: on === true };
    const saved = await prefs.change({ advisorGates: gates });
    const open = projectAt(whereIn(args));
    for (const one of open?.held.sessions.open ?? []) {
      await one.held.useAdvisor(saved.advisor, saved.advisorThinking ?? undefined);
    }
    return done(saved);
  });

  handle<Preferences>(CHANNEL.setThinking, async (_event, args) => {
    const [providerId, modelId, level] = args;
    const prefs = await preferences();
    if (
      typeof providerId !== 'string' ||
      typeof modelId !== 'string' ||
      !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level as string)
    ) {
      return done(prefs.all());
    }
    const choice = { providerId, modelId };
    const model = (await whoCanAnswer())
      .find((provider) => provider.providerId === providerId)
      ?.models.find((one) => one.id === modelId);
    if (model?.thinking?.includes(level as ThinkingLevel) !== true) return done(prefs.all());
    const saved = await prefs.change({
      thinking: { ...prefs.all().thinking, [modelKey(choice)]: level as ThinkingLevel },
    });
    const where = whereIn(args);
    const open = projectAt(where);
    const session = open === null ? null : sessionAt(open, where);
    if (session?.model?.providerId === providerId && session.model.modelId === modelId) {
      session.setThinking(level as ThinkingLevel);
    }
    return done(saved);
  });
}
