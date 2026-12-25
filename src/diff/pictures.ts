/** The two versions of a picture a change is about. */

import type { FileChange } from './hunks';

/** Git's own name for each version's content, or null where there was none. */
export type PictureNames = { path: string; before: string | null; after: string | null };

/** Both versions as addresses a window can draw. Null for one not to be had. */
export type PictureSides = { before: string | null; after: string | null };

const KINDS: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

export function pictureKind(path: string): string | null {
  return KINDS[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? null;
}

const INDEX = /^index ([0-9a-f]+)\.\.([0-9a-f]+)/m;

/** What to ask for to draw this file, or null when it is not a picture. */
export function picturesIn(file: Pick<FileChange, 'path' | 'binary' | 'header'>): PictureNames | null {
  const names = INDEX.exec(file.header);
  if (!file.binary || names === null || pictureKind(file.path) === null) return null;
  const side = (name = ''): string | null => (/^0*$/.test(name) ? null : name);
  return { path: file.path, before: side(names[1]), after: side(names[2]) };
}
