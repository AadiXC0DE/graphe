/** Connecting an account or a tool server, and the credentials kept for them. */

import {
  connectToProvider,
  defaultAgentDir,
  disconnectProvider,
  discoveredAccounts,
  type FoundAccount,
  importAccount,
} from '../../src/agent/pi/adapter';
import {
  checkServer,
  forgetSignIn,
  inProject,
  mcpFile,
  readMcpConfig,
  savingFrom,
  writeMcpConfig,
} from '../../src/agent/pi/mcp';
import {
  CHANNEL,
  type ConnectedHealth,
  type ConnectedState,
  type ConnectionState,
  type ConnectOutcome,
  modelKey,
  whereIn,
} from '../../src/lib/ipc';
import { plainTrouble } from '../plainly';
import { sameRuntime } from '../services/answering';
import {
  abandonPrompts,
  dialogueFor,
  FIGMA_SECRET,
  kept_secrets,
  pendingPrompts,
} from '../shell/accounts';
import { chooseAModelIfNoneIs, whoCanAnswer } from '../shell/answers';
import { preferences } from '../shell/preferences';
import { conversationAt, projectAt } from '../shell/projects';
import { chosenHere } from '../shell/registry';
import { done, fail, NOTHING_OPEN } from '../shell/words';
import type { Handle } from './handle';

/** A window-typed `FoundAccount` checked at the door: only a handful of
 *  fields, each of them a short string from a closed set. The one field a
 *  person could mistype is `providerId`, and a wrong one simply finds no
 *  credential to carry. */
function isFoundAccount(value: unknown): value is FoundAccount {
  if (typeof value !== 'object' || value === null) return false;
  const one = value as Record<string, unknown>;
  return (
    typeof one.providerId === 'string' &&
    one.providerId !== '' &&
    typeof one.name === 'string' &&
    one.name.length <= 40 &&
    (one.kind === 'api-key' || one.kind === 'sign-in') &&
    (one.source === 'opencode' || one.source === 'codex')
  );
}

/** Everything this project has going, as the window draws it. */
async function connectedNow(path: string): Promise<ConnectedState> {
  const config = await readMcpConfig(path);
  return {
    tools: config.servers.map((one) => ({
      name: one.name,
      command: one.command,
      args: one.args === undefined ? [] : [...one.args],
      ...(one.address === undefined ? {} : { address: one.address }),
    })),
    file: mcpFile(path),
    trouble: config.trouble ?? null,
    skipped: config.skipped === undefined ? [] : [...config.skipped],
  };
}

/** The connection in progress, if any. One at a time: two browser sign-ins
 *  would be two windows nobody is watching. */
let connecting: AbortController | null = null;

export function registerAccounts(handle: Handle): void {
  /* The other tools a project has plugged in. Reading the list is free; asking
     whether one works starts a real process, so it happens once, on a press. */
  handle<ConnectedState>(CHANNEL.connectedLook, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    return done(await connectedNow(open.path));
  });

  handle<ConnectedHealth>(CHANNEL.connectedCheck, async (_event, args) => {
    const [name] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof name !== 'string' || name.trim() === '') return done({ state: 'unknown' });
    const config = inProject(await readMcpConfig(open.path), open.path);
    const server = config.servers.find((one: { name: string }) => one.name === name);
    if (server === undefined) return done({ state: 'unknown' });
    return done(await checkServer(server));
  });

  handle<ConnectedState>(CHANNEL.connectedSave, async (_event, args) => {
    const [tools] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (!Array.isArray(tools)) return done(await connectedNow(open.path));
    const wanted: { name: string; command: string; args?: readonly string[]; address?: string }[] = [];
    for (const entry of tools) {
      if (entry === null || typeof entry !== 'object') continue;
      const one = entry as Record<string, unknown>;
      if (typeof one.name !== 'string' || one.name.trim() === '') continue;
      const command = typeof one.command === 'string' ? one.command.trim() : '';
      const address = typeof one.address === 'string' ? one.address.trim() : '';
      // One or the other is enough: a tool we start, or one already listening.
      // Insisting on a command dropped every listening tool on the floor.
      if (command === '' && address === '') continue;
      wanted.push({
        name: one.name.trim(),
        command,
        ...(address === '' ? {} : { address }),
        args: Array.isArray(one.args) ? (one.args as string[]).filter((x) => typeof x === 'string') : undefined,
      });
    }
    try {
      // The file as it stands, not the aimed copy: keys and folders never go out
      // to the window, so they are carried over from here. Aiming it first would
      // write a folder into the file that nobody put there. A file that would
      // not read has nothing to carry across, and is refused rather than
      // replaced — whatever any window offered.
      const current = await readMcpConfig(open.path);
      const saving = savingFrom(wanted, current);
      if (!saving.ok) return fail(saving.refused);
      await writeMcpConfig(open.path, saving.servers);
      // A server nobody has any more is a sign-in nobody needs. Keeping one is
      // keeping a key to a door that has been taken off the list.
      const kept = new Set(saving.servers.map((one) => one.address?.trim() ?? ''));
      for (const gone of current.servers) {
        const address = gone.address?.trim() ?? '';
        if (address !== '' && !kept.has(address)) await forgetSignIn(address);
      }
    } catch (cause) {
      return fail(plainTrouble(cause instanceof Error ? cause.message : 'The list could not be saved.'));
    }
    return done(await connectedNow(open.path));
  });

  handle<{ ok: boolean; why?: string }>(CHANNEL.keepCredential, async (_event, args) => {
    const [name, value] = args;
    if (typeof name !== 'string' || typeof value !== 'string') return fail(NOTHING_OPEN);
    if (kept_secrets === null) {
      return done({ ok: false, why: 'This machine will not let me keep a credential.' });
    }
    const kept = await kept_secrets.keep(name, value);
    return done(kept.ok ? { ok: true } : { ok: false, why: kept.why });
  });

  handle<{ canKeep: boolean; held: readonly string[] }>(CHANNEL.credentialsKept, async () => {
    if (kept_secrets === null) return done({ canKeep: false, held: [] });
    const held = [FIGMA_SECRET].filter((one) => kept_secrets?.has(one) === true);
    return done({ canKeep: kept_secrets.canKeep(), held });
  });

  handle<ConnectionState>(CHANNEL.connection, async (_event, args) => {
    // `fresh` is somebody pressing refresh: read the catalogue off disk again
    // rather than the copy this app loaded when it started.
    const fresh = args[0] === true;
    const [providers, prefs] = await Promise.all([whoCanAnswer({ fresh }), preferences()]);
    const all = prefs.all();
    const where = whereIn(args);
    const open = projectAt(where);
    const here = open === null ? null : conversationAt(open.held, where);
    const kept = chosenHere(here?.path);
    // The conversation in front answers with what it was given, whatever new
    // ones have been set to since.
    const live = here?.held.model ?? null;
    const selected = kept ?? (here !== null && !sameRuntime(live, all.model) ? live : all.model);
    const model =
      selected === null
        ? null
        : providers
            .find((provider) => provider.providerId === selected.providerId)
            ?.models.find((one) => one.id === selected.modelId) ?? null;
    const chosenThinking =
      selected === null
        ? 'off'
        : all.thinking[modelKey(selected)] ?? model?.thinking?.[0] ?? 'off';
    return done({ providers, chosen: selected, chosenThinking });
  });

  handle<ConnectOutcome>(CHANNEL.connect, async (_event, args) => {
    const [providerId, method] = args;
    if (typeof providerId !== 'string' || providerId.trim() === '') {
      return done({ kind: 'failed', because: 'I could not tell which provider you meant.' });
    }
    if (method !== 'oauth' && method !== 'api-key') {
      return done({ kind: 'failed', because: 'I could not tell how you wanted to connect.' });
    }
    if (connecting !== null) {
      return done({ kind: 'failed', because: 'A connection is already in progress.' });
    }

    const controller = new AbortController();
    connecting = controller;
    try {
      await connectToProvider(await defaultAgentDir(), providerId, method, dialogueFor(controller));
      await chooseAModelIfNoneIs();
      return done({ kind: 'connected' });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (cause instanceof Error && (cause.name === 'AbortError' || message === 'Login cancelled')) {
        return done({ kind: 'cancelled' });
      }
      return done({ kind: 'failed', because: message });
    } finally {
      connecting = null;
      abandonPrompts();
    }
  });

  handle<null>(CHANNEL.connectAnswer, async (_event, args) => {
    const [promptId, value] = args;
    const pending =
      typeof promptId === 'string' && promptId !== '' ? pendingPrompts.get(promptId) : undefined;
    if (pending === undefined) return done(null);
    if (typeof value === 'string' && value.trim() !== '') pending.resolve(value);
    else pending.reject(new Error('Login cancelled'));
    return done(null);
  });

  handle<null>(CHANNEL.cancelConnect, async () => {
    connecting?.abort();
    return done(null);
  });

  handle<null>(CHANNEL.disconnect, async (_event, args) => {
    const [providerId] = args;
    if (typeof providerId === 'string' && providerId.trim() !== '') {
      try {
        await disconnectProvider(await defaultAgentDir(), providerId);
      } catch {
        // Forgetting an account that was already gone is not worth a sentence.
      }
      const prefs = await preferences();
      if (prefs.all().model?.providerId === providerId) {
        await prefs.change({ model: null });
      }
    }
    return done(null);
  });

  handle<readonly FoundAccount[]>(CHANNEL.discoveredAccounts, async () => {
    try {
      return done(await discoveredAccounts(await defaultAgentDir()));
    } catch {
      // A machine without opencode or Codex is not a failure — it is a list of
      // nothing. Only a broken Pi runtime would get here, and that is better
      // left unspoken than announced as if the person had done something.
      return done([]);
    }
  });

  handle<null>(CHANNEL.importAccount, async (_event, args) => {
    const [raw] = args;
    const account = isFoundAccount(raw) ? raw : null;
    if (account === null) {
      return fail({
        what: 'I could not tell which account you meant.',
        because: 'The window asked for an account that does not make sense, so I left it alone.',
        actionLabel: 'Got it',
      });
    }
    try {
      await importAccount(await defaultAgentDir(), account);
      await chooseAModelIfNoneIs();
      return done(null);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return fail({
        what: 'I could not bring that account over.',
        because: message,
        actionLabel: 'Got it',
      });
    }
  });
}
