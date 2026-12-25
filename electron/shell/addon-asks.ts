/** Questions add-ons have asked, waiting for an answer. */

import { CHANNEL, type ExtensionAnswer, type ExtensionAsk, type Where } from '../../src/lib/ipc';
import type { Speaking } from './forwarding';
import { mainWindow } from './window';

/** An answer off the wire, or null when it is not one. */
export function readAnswer(value: unknown): ExtensionAnswer | null {
  const one = value as { kind?: unknown; value?: unknown } | null;
  if (one === null || typeof one !== 'object') return null;
  if (one.kind === 'confirm') return { kind: 'confirm', value: one.value === true };
  if (one.kind === 'select' || one.kind === 'input' || one.kind === 'editor') {
    const text = typeof one.value === 'string' ? one.value : null;
    return { kind: one.kind, value: text };
  }
  return null;
}

/**
 * Questions add-ons have asked, waiting for an answer.
 *
 * Keyed by a request id that only ever goes up, so an answer that arrives twice
 * settles once and an answer to a question that has gone comes back harmless
 * rather than granting something. A stop, a close or a window going away
 * settles what is left as cancelled: nothing is ever left waiting for a screen
 * that is not there.
 */
export const addonAsks = new Map<
  string,
  { settle: (answer: ExtensionAnswer) => void; cancel: () => void; where: Where }
>();

let addonAsksSoFar = 0;

/** The answer an add-on gets when its question cannot be put to anybody. */
function nothingToAsk(ask: ExtensionAsk): ExtensionAnswer {
  if (ask.kind === 'confirm') return { kind: 'confirm', value: false };
  if (ask.kind === 'select') return { kind: 'select', value: null };
  if (ask.kind === 'editor') return { kind: 'editor', value: null };
  return { kind: 'input', value: null };
}

/** Settle every question that belongs to a conversation, as cancelled. Used
 *  when its run stops and when the project closes. */
export function withdrawAsks(where: Where): void {
  for (const one of [...addonAsks.values()]) {
    if (where.project !== undefined && one.where.project !== where.project) continue;
    if (where.conversation !== undefined && one.where.conversation !== where.conversation) continue;
    one.cancel();
  }
}

/**
 * Put an add-on's question to the window and wait for the answer.
 *
 * The window is the only thing that can answer: with none, or with a request
 * the window never answers, the result is a cancellation in the shape of the
 * question. A timeout the add-on asked for is honoured here rather than trusted
 * to the renderer.
 */
export function askTheWindowFor(
  open: { path: string },
  from: Speaking,
): (ask: ExtensionAsk, requestIdFromRuntime?: string) => Promise<ExtensionAnswer> {
  return (ask: ExtensionAsk, requestIdFromRuntime?: string) =>
    new Promise<ExtensionAnswer>((resolve) => {
      const win = mainWindow;
      if (win === null || win.isDestroyed()) {
        resolve(nothingToAsk(ask));
        return;
      }
      addonAsksSoFar += 1;
      const requestId = requestIdFromRuntime ?? `addon-${String(addonAsksSoFar)}`;
      const where: Where = {
        project: open.path,
        ...(from.address === null ? {} : { conversation: from.address }),
      };
      let bell: ReturnType<typeof setTimeout> | undefined;
      const settle = (answer: ExtensionAnswer): void => {
        if (!addonAsks.has(requestId)) return;
        addonAsks.delete(requestId);
        if (bell !== undefined) clearTimeout(bell);
        resolve(answer);
      };
      const cancel = (): void => settle(nothingToAsk(ask));
      addonAsks.set(requestId, { settle, cancel, where });
      const patience = ask.kind === 'editor' ? null : ask.timeoutMs;
      if (patience !== null) {
        bell = setTimeout(() => settle(nothingToAsk(ask)), patience);
        (bell as unknown as { unref?: () => void }).unref?.();
      }
      win.webContents.send(CHANNEL.extensionAsk, {
        ...ask,
        requestId,
        project: open.path,
        conversation: from.address,
      });
    });
}

/** Cancel exactly one child-originated renderer request. */
export function cancelAddonAsk(requestId: string): void {
  addonAsks.get(requestId)?.cancel();
}
