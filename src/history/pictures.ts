/** Both versions of a changed picture, found by git's name for their content. */

import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { pictureKind, type PictureNames, type PictureSides } from '../diff/pictures';
import { isWithin } from '../platform/path';

/** Past this a window is slower to draw it than somebody is to open the file. */
const MOST_BYTES = 12 * 1024 * 1024;

const NAME = /^[0-9a-f]{4,64}$/;

function git(folder: string, args: readonly string[]): Promise<Buffer | null> {
  return new Promise((answer) => {
    execFile(
      'git',
      [...args],
      { cwd: folder, encoding: 'buffer', maxBuffer: MOST_BYTES, windowsHide: true },
      (bad, bytes) => answer(bad === null ? bytes : null),
    );
  });
}

/** One not committed yet is only on disk, in whichever checkout holds it. */
async function onDisk(folder: string, path: string, name: string): Promise<Buffer | null> {
  const listed = String((await git(folder, ['worktree', 'list', '--porcelain'])) ?? '');
  const checkouts = [...listed.matchAll(/^worktree (.+)$/gm)].map((one) => (one[1] ?? '').trim());
  for (const checkout of checkouts.length === 0 ? [folder] : checkouts) {
    const file = join(checkout, path);
    if (!isWithin(checkout, file)) continue;
    const size = (await stat(file).catch(() => null))?.size ?? Infinity;
    if (size > MOST_BYTES) continue;
    const named = String((await git(checkout, ['hash-object', '--', file])) ?? '').trim();
    if (named.startsWith(name)) return readFile(file).catch(() => null);
  }
  return null;
}

export async function pictureSides(folder: string, asked: PictureNames): Promise<PictureSides> {
  const kind = pictureKind(asked.path);
  const side = async (name: string | null): Promise<string | null> => {
    if (kind === null || name === null || !NAME.test(name)) return null;
    const bytes = (await git(folder, ['cat-file', 'blob', name])) ?? (await onDisk(folder, asked.path, name));
    return bytes === null ? null : `data:${kind};base64,${bytes.toString('base64')}`;
  };
  const [before, after] = await Promise.all([side(asked.before), side(asked.after)]);
  return { before, after };
}
