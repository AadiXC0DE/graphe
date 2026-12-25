/** Signing in: the sealed store, and what a provider's login asks the window. */

import { app, safeStorage, shell } from 'electron';
import { join } from 'node:path';
import type { OurAuthInteraction } from '../../src/agent/pi/adapter';
import { signInThrough } from '../../src/agent/pi/mcp';
import { CHANNEL, type ConnectStep } from '../../src/lib/ipc';
import { SecretFile, writeProviderAuth } from '../../src/projects/secrets';
import { mainWindow } from './window';

/**
 * The sign-ins this computer holds for tool servers that ask for one.
 *
 * One file beside the app's other data, locked with the login keychain and
 * never written in the clear — `SecretFile` refuses rather than fall back, and
 * that refusal is the right one for somebody's account. When the lock is not
 * available the panel simply does not offer to sign in.
 *
 * The browser is opened by the shell because only the shell can. Everything
 * else about the flow is in src/agent/pi/mcpauth.ts, where it can be read
 * without a running app.
 */
export async function openTheSignIns(): Promise<void> {
  try {
    const keeps = await SecretFile.open(join(app.getPath('userData'), 'signins.json'), {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (sealed) => safeStorage.decryptString(sealed),
    });
    signInThrough({ keeps, opens: (url) => void shell.openExternal(url.href) });
    // The same store holds the credentials the app itself needs — the Figma
    // token most of all, which used to work only for somebody who launched from
    // a terminal.
    kept_secrets = keeps;
    /* Provider credentials live in Pi's own `auth.json` — mode 0600, but a
       plain file holding OAuth tokens and an API key. Anything mirrored into
       the keychain is written back out to a file under this app's data folder
       and handed to Pi as its `authPath`, so the keychain is the store and the
       file is a copy Pi can read. */
    providerAuthPath = await writeProviderAuth(app.getPath('userData'), keeps).catch(() => null);
  } catch {
    // No store, no signing in. A server that wants one says so when it is
    // pressed, which is better than an app that will not start.
  }
}

/** The window hears about every step of a connection as it happens. */
function sendConnectStep(step: ConnectStep): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.connectStep, step);
}

/** One question asked while connecting, waiting on the window's answer. */
type PendingPrompt = {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
};

export const pendingPrompts = new Map<string, PendingPrompt>();

/**
 * The bridge between Pi's login flow and this window.
 *
 * `auth_url` and `device_code` are told to the window *and* opened here, so
 * the browser appears even if the window is busy; the window's paste field is
 * the fallback for when the redirect never makes it back. Every prompt is
 * parked until the window answers with `connectAnswer`.
 */
export function dialogueFor(controller: AbortController): OurAuthInteraction {
  let serial = 0;
  return {
    signal: controller.signal,
    prompt: (prompt) =>
      new Promise<string>((resolve, reject) => {
        const promptId = `prompt-${++serial}`;
        const pending: PendingPrompt = { resolve, reject };
        pendingPrompts.set(promptId, pending);

        // A prompt Pi races against something else (a callback server) comes
        // with its own signal; when it fires, the prompt is over and the race
        // has been decided elsewhere. "Cancelled" either way, and the login
        // continues without this branch.
        let detach: (() => void) | undefined;
        const cancel = () => reject(new Error('Login cancelled'));
        if (prompt.signal !== undefined) {
          if (prompt.signal.aborted) {
            pendingPrompts.delete(promptId);
            cancel();
            return;
          }
          prompt.signal.addEventListener('abort', cancel, { once: true });
          detach = () => prompt.signal?.removeEventListener('abort', cancel);
        }
        // The resolution path owns the cleanup, whichever side it came from.
        pendingPrompts.set(promptId, {
          resolve: (value) => {
            detach?.();
            pendingPrompts.delete(promptId);
            resolve(value);
          },
          reject: (error) => {
            detach?.();
            pendingPrompts.delete(promptId);
            reject(error);
          },
        });

        sendConnectStep({
          type: 'prompt',
          promptId,
          kind: prompt.type,
          message: prompt.message,
          ...(prompt.type === 'select' || prompt.placeholder === undefined
            ? {}
            : { placeholder: prompt.placeholder }),
          ...(prompt.type === 'select'
            ? { options: prompt.options.map((one) => ({ id: one.id, label: one.label })) }
            : {}),
        });
      }),
    notify: (event) => {
      if (event.type === 'auth_url') {
        sendConnectStep({ type: 'auth-url', url: event.url, ...(event.instructions === undefined ? {} : { instructions: event.instructions }) });
        void shell.openExternal(event.url);
      } else if (event.type === 'device_code') {
        sendConnectStep({
          type: 'device-code',
          userCode: event.userCode,
          verificationUri: event.verificationUri,
          ...(event.expiresInSeconds === undefined ? {} : { expiresInSeconds: event.expiresInSeconds }),
        });
        void shell.openExternal(event.verificationUri);
      } else if (event.type === 'info' || event.type === 'progress') {
        sendConnectStep({ type: 'progress', message: event.message });
      }
    },
  };
}

/** Every open question is answered no when a connection ends, whichever way
 *  it ended. An unanswered prompt must never outlive the attempt. */
export function abandonPrompts(): void {
  for (const { reject } of pendingPrompts.values()) reject(new Error('Login cancelled'));
  pendingPrompts.clear();
}

/**
 * The Figma token, from the keychain first and the environment second.
 *
 * It used to be read from `process.env` alone, and `widenPath` widens PATH and
 * nothing else — so an app launched from the Dock inherits launchd's
 * environment, which has neither variable in it, and Figma worked only for
 * somebody who started the app from a terminal. Connect → Figma puts it in the
 * keychain; the environment stays as an override for anybody who prefers it.
 */
export function figmaCredential(): string {
  const kept = kept_secrets?.get(FIGMA_SECRET) ?? null;
  if (kept !== null && kept.trim() !== '') return kept.trim();
  return (process.env['FIGMA_TOKEN'] ?? process.env['FIGMA_ACCESS_TOKEN'] ?? '').trim();
}

/** What the Figma token is filed under. */
export const FIGMA_SECRET = 'figma';

/** The keychain-backed store, once the app is ready. Null until then, and null
 *  on a machine whose keychain will not answer — in which case nothing is kept
 *  and the panel says so rather than writing a token in the clear. */
export let kept_secrets: SecretFile | null = null;

/** Where Pi is told to read provider credentials from, when the keychain is
 *  holding any. Null when it holds none, because handing Pi an empty file reads
 *  as being signed out of everything. */
export let providerAuthPath: string | null = null;
