import { useEffect, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Whether this person has asked for less movement.
 *
 * Most of the app answers that question in CSS, which is the right place for it.
 * This exists for the one thing a stylesheet cannot reach: scrolling that is
 * done in JavaScript. `UI-DESIGN.md` says every animation ships with its
 * reduced-motion counterpart and means it — including the ones a media query
 * would never see.
 *
 * It listens rather than reading once, because the setting can change while the
 * window is open and somebody who turns it on mid-session is asking for it now,
 * not next launch.
 */
export function usePrefersReducedMotion(): boolean {
  return useMatches(QUERY);
}

/** Whether a media query holds now, for a decision a stylesheet cannot make. */
export function useMatches(query: string): boolean {
  const [holds, setHolds] = useState(() => globalThis.matchMedia?.(query).matches ?? false);

  useEffect(() => {
    const media = globalThis.matchMedia?.(query);
    if (media === undefined) return;
    const update = () => setHolds(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);

  return holds;
}
