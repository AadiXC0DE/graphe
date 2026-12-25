/** Which computer the window is on, for the words that differ. */

import { saysChord, type Chord } from './keys';

/** `mac`, `windows` or `linux`. Guarded because this is read in tests and in a
 *  plain Node import, where there is no navigator worth asking. */
export const SYSTEM: 'mac' | 'windows' | 'linux' = ((): 'mac' | 'windows' | 'linux' => {
  const said = typeof navigator === 'undefined' ? '' : `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  if (/mac/i.test(said)) return 'mac';
  return /win/i.test(said) ? 'windows' : 'linux';
})();

/** Whether ⌘ or Ctrl is the key this machine reaches for. Only ever used to
 *  draw a chord: what a press means is decided from the event itself. */
export const ON_MAC = SYSTEM === 'mac';

/** A chord as this machine writes it. */
export const keyed = (chord: Chord): string => saysChord(chord, ON_MAC);

/** The last part of a path, whichever way its separators lean. */
export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}
