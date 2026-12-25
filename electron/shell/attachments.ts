/** What came with a message, checked before the agent sees it. */

import { attachedPaper, readPdfPages } from '../../src/agent/pi/pdf';
import type { ImageCard } from '../../src/agent/types';
import type { PromptAttachment } from '../../src/lib/ipc';
import { copyOf, type Incoming } from '../services/attachment-store';

/**
 * What arrived over the wire as attachments, checked into the picture cards the
 * session knows. Anything that does not look like a real image is let go rather
 * than refused: one odd entry should cost the whole message nothing.
 */
export function imageCards(value: unknown): readonly ImageCard[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cards: ImageCard[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue;
    const picture = entry as Record<string, unknown>;
    if (picture['kind'] !== 'image') continue;
    const bytes = picture['bytes'];
    const mimeType = picture['mimeType'];
    if (typeof bytes !== 'string' || bytes === '' || typeof mimeType !== 'string' || mimeType === '') {
      continue;
    }
    cards.push({ bytes, mimeType });
  }
  return cards.length === 0 ? undefined : cards;
}

/**
 * What arrived over the wire, as the store takes it.
 *
 * The same shape `imageCards` and `paperWords` read, normalised once more for
 * the profile: name, kind, type, and the bytes decoded out of base64. Entries
 * that do not look like an attachment are let go rather than refused, so one
 * odd entry costs the message nothing.
 */
export function whatWasAttached(value: unknown): readonly Incoming[] {
  if (!Array.isArray(value)) return [];
  const files: Incoming[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue;
    const attached = entry as Record<string, unknown>;
    const kind = attached['kind'];
    const name = attached['name'];
    const mimeType = attached['mimeType'];
    const bytes = attached['bytes'];
    if (
      (kind !== 'image' && kind !== 'document') ||
      typeof mimeType !== 'string' ||
      mimeType === '' ||
      typeof bytes !== 'string' ||
      bytes === ''
    ) {
      continue;
    }
    files.push({
      name: typeof name === 'string' && name !== '' ? name : 'attachment',
      kind,
      mimeType,
      bytes: Buffer.from(bytes, 'base64'),
    });
  }
  return files;
}

/**
 * What arrived as documents, read into the words that go with the message.
 *
 * A PDF cannot travel to the model as a PDF — the session carries text and
 * pictures — so it is read here, where `webfetch` already reads papers off an
 * address. A PDF that will not open still says so in the message: a paper that
 * arrives and then means nothing reads as the app having lost it.
 */
export async function paperWords(value: unknown): Promise<string> {
  if (!Array.isArray(value)) return '';
  const blocks: string[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue;
    const paper = entry as Record<string, unknown>;
    if (paper['kind'] !== 'document') continue;
    const bytes = paper['bytes'];
    if (typeof bytes !== 'string' || bytes === '') continue;
    const name = typeof paper['name'] === 'string' ? paper['name'] : 'attachment.pdf';
    try {
      // A plain Uint8Array, not the Buffer decoding hands back: the reader
      // refuses one outright.
      const { pages } = await readPdfPages(new Uint8Array(Buffer.from(bytes, 'base64')));
      blocks.push(attachedPaper(name, pages));
    } catch {
      blocks.push(attachedPaper(name, []));
    }
  }
  return blocks.join('\n\n');
}

/** Resolve a canvas block's content ids through the same store used by chats.
 * Documents become extracted words, while images keep their original bytes. */
export async function promptAttachments(
  userData: string,
  ids: readonly string[],
): Promise<{ files: readonly PromptAttachment[]; missing: readonly string[] }> {
  const files: PromptAttachment[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const kept = await copyOf(userData, id).catch(() => null);
    if (kept === null) {
      missing.push(id);
      continue;
    }
    files.push({ kind: kept.kind, name: kept.name, mimeType: kept.mimeType, bytes: kept.bytes });
  }
  return { files, missing };
}
