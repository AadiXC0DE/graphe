/** The files of a project, read for the panel. */

import { readdir, realpath, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { containsPath, isCredentialPath } from '../../src/agent/guard/paths';
import { cannotOpen, type Found } from '../../src/files/listing';
import type { Trouble } from '../../src/lib/ipc';
import { Readings } from '../services/readings';

/** Folders a page never lives in, skipped before they are opened — a project
 *  with node_modules in it is otherwise most of a minute of reading. */
const NOT_WORTH_WALKING = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.svelte-kit',
  'coverage',
  '.cache',
]);

/** Six levels is deeper than any route anybody nests, and it bounds the walk on
 *  a folder that turns out to be somebody's home directory. */
const DEPTH = 6;

const MOST_FILES = 4000;

/** Every file under a folder, relative to it. Unreadable folders are skipped
 *  rather than fatal: a project with one locked directory still has pages. */
export async function filesUnder(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string, prefix: string, depth: number): Promise<void> => {
    if (depth > DEPTH || found.length >= MOST_FILES) return;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= MOST_FILES) return;
      const name = entry.name;
      if (name.startsWith('.') && name !== '.') continue;
      if (entry.isDirectory()) {
        if (NOT_WORTH_WALKING.has(name)) continue;
        await walk(join(folder, name), `${prefix}${name}/`, depth + 1);
      } else if (entry.isFile()) {
        found.push(`${prefix}${name}`);
      }
    }
  };
  await walk(root, '', 0);
  return found;
}

/** One folder, read. Anything that will not open is an empty answer: a project
 *  with one locked folder in it still has the rest of itself. */
export async function insideFolder(where: string): Promise<readonly Found[]> {
  let entries;
  try {
    entries = await readdir(where, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: Found[] = [];
  for (const entry of entries) {
    // A link can point anywhere, and following one is how a walk leaves the
    // folder it was given.
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      found.push({ name: entry.name, kind: 'folder', size: 0 });
      continue;
    }
    if (!entry.isFile()) continue;
    const size = (await stat(join(where, entry.name)).catch(() => null))?.size ?? 0;
    found.push({ name: entry.name, kind: 'file', size });
  }
  return found;
}

/**
 * What each listing and each file was last read at.
 *
 * Kept so an answer can say whether the folder has moved since the window last
 * looked: a panel drawn from memory is the thing that goes stale, and this is
 * the record it is checked against. Nothing here is a cache — every read goes
 * to disk — so the worst a wrong entry can do is make a caller read again.
 */
export const listingReadings = new Readings();

export const fileReadings = new Readings();

/** Where a file the window asked for really is, or why it is not somewhere we
 *  will read from. Checked as written and again as resolved, so a link out of
 *  the project is refused rather than followed. */
export async function fileInProject(
  root: string,
  asked: string,
): Promise<{ full: string; because?: undefined } | { full?: undefined; because: string }> {
  const check = containsPath(root, asked);
  if (!check.inside || check.resolved === null) {
    return { because: check.reason ?? cannotOpen.outside };
  }
  if (isCredentialPath(check.resolved)) return { because: cannotOpen.secret };
  const [real, realRoot] = await Promise.all([
    realpath(check.resolved).catch(() => null),
    realpath(root).catch(() => root),
  ]);
  if (real === null) return { because: cannotOpen.gone };
  if (!containsPath(realRoot, real).inside) return { because: cannotOpen.outside };
  return { full: real };
}

/** A file that cannot be shown. One sentence, and nothing about machinery. */
export function cannotShowFile(because: string): Trouble {
  return { what: 'I could not open that file.', because, actionLabel: 'Got it' };
}

/** One path inside a project, or null when it tries to leave. */
export function inside(root: string, file: string): string | null {
  const full = resolve(root, file);
  return full === root || full.startsWith(root + sep) ? full : null;
}

/** The served address, pointed at one page of it. */
export function atPage(address: string, at: unknown): string {
  if (typeof at !== 'string' || !at.startsWith('/')) return address;
  return `${address.replace(/\/$/, '')}${at}`;
}
