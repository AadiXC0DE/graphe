/** The first screen: a room, not a card.
 *
 * Everything here is read off the source, because the screen is a layout and a
 * few exact numbers rather than a function anybody can call. The one piece with
 * behaviour of its own — the colour a project gets — is a function, and it is
 * tested as one.
 *
 *  Source text, not behaviour: the picker's sizes, stylesheet rules and key handling, and the drop handler App owns; no behavioural test can reach it — jsdom computes no rule, and no test mounts App or the shell.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hueOf, SAYS } from '../src/components/ProjectPicker';

const read = (name: string): string =>
  readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

const tsx = read('components/ProjectPicker.tsx');
const css = read('components/ProjectPicker.css');

describe('a colour per project', () => {
  it('gives the same name the same hue every time', () => {
    expect(hueOf('paper-street')).toBe(hueOf('paper-street'));
  });

  it('gives different names different hues', () => {
    const hues = new Set(['paper-street', 'atlas-studio', 'field-notes'].map(hueOf));
    expect(hues.size).toBe(3);
  });

  it('stays inside the circle, whatever the name', () => {
    for (const name of ['', 'a', 'a-very-long-project-name-indeed', '🌱 seeds']) {
      const hue = hueOf(name);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
    }
  });

  /* Two hand-written pairs behind a media query got it wrong the moment
     somebody derived a palette of their own: the tile came out of the dark pair
     on a light ground and the letter was barely there. Mixed against the ground
     and the ink that are actually on, there is one rule and no wrong pair. */
  it('paints the tile from that hue, against whatever palette is on', () => {
    expect(css).toContain(
      'background: color-mix(in oklab, oklch(0.62 0.16 var(--tile-hue, 0)) 16%, var(--bg-raised))',
    );
    expect(css).toContain(
      'color: color-mix(in oklab, oklch(0.55 0.19 var(--tile-hue, 0)) 62%, var(--text))',
    );
    expect(css).not.toContain('prefers-color-scheme');
  });
});

describe('the ground', () => {
  it('is a dot grid, masked to nothing at the edges', () => {
    expect(css).toContain(
      'background-image: radial-gradient(circle at 1px 1px, var(--border) 1px, transparent 0)',
    );
    expect(css).toContain('background-size: 24px 24px');
    expect(css).toContain(
      'mask-image: radial-gradient(ellipse 60% 55% at 50% 40%, black 30%, transparent 100%)',
    );
  });

  /* A list of places is not an event, and a ground that breathes is a ground
     you keep noticing. */
  it('never moves', () => {
    expect(css).not.toMatch(/\.picker[^{]*::before\s*\{[^}]*animation/);
    expect(css).not.toContain('@keyframes');
  });
});

describe('the rows', () => {
  it('are 56px with a 28px tile', () => {
    expect(css).toMatch(/\.pickerrow__open\s*\{[^}]*height:\s*56px/);
    expect(css).toMatch(/\.pickerrow__tile\s*\{[^}]*width:\s*28px/);
  });

  it('put the branch and the time on the second line', () => {
    expect(tsx).toContain('`${project.branch} · ${when}`');
  });

  it('take the cost out of the row and leave it in the title', () => {
    expect(tsx).toContain('title={titleOf(project)}');
    expect(tsx).not.toMatch(/\{formatMoney\([^)]*\)\}\s*last time/);
  });

  it('strike a folder that is not where it was, and always offer the way out', () => {
    expect(css).toMatch(/\.pickerrow--missing \.pickerrow__name\s*\{[^}]*line-through/);
    expect(css).toMatch(/\.pickerrow--missing \.pickerrow__forget\s*\{[^}]*opacity:\s*1/);
  });
});

describe('the keyboard', () => {
  it('says what the arrows do, once, under the list', () => {
    expect(SAYS.keys).toBe('↑↓ to choose, Enter to open');
    expect(tsx).toContain('className="picker__hint"');
  });

  it('moves with the arrows and opens the nth row with a number', () => {
    expect(tsx).toContain("event.key === 'ArrowDown'");
    expect(tsx).toContain("event.key === 'ArrowUp'");
    expect(tsx).toContain('nth < 1 || nth > MOST_SHOWN');
  });

  it('browses with the same key the button draws', () => {
    expect(tsx).toContain("event.key.toLowerCase() === 'o'");
    expect(tsx).toContain("keyed('mod+o')");
  });

  /* Nothing is chosen when the screen appears: a focused row reads as a folder
     already picked, and this screen is the question. The keys belong to the
     screen rather than to whichever row holds focus, so a click on the
     background does not take them away. */
  it('chooses nothing on arrival, and still answers the arrows after a click away', () => {
    expect(tsx).not.toContain('rows.current[0]?.focus()');
    expect(tsx).toContain('const [at, setAt] = useState(-1);');
    expect(tsx).toContain("if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {");
    expect(tsx).toContain("if (event.key === 'Enter') {");
    expect(tsx).toContain('window.addEventListener(\'keydown\', onKey);');
    // Down from nothing takes the first, up takes the last.
    expect(tsx).toContain('was < 0 ? (step === 1 ? 0 : shown.length - 1) : was + step');
  });
});

describe('what is said', () => {
  it('asks where we were on a return and what to open on a first run', () => {
    expect(SAYS.returning).toBe('Where were we?');
    expect(SAYS.first).toBe('Open a project folder to start.');
  });

  it('keeps the privacy line to one line', () => {
    expect(SAYS.privacy.length).toBeLessThan(120);
    expect(SAYS.privacy).toContain('stay on this computer');
  });

  /* Three cards of features for somebody who has not opened a folder yet is a
     brochure inside a tool. */
  it('makes no promises on a first run', () => {
    expect(tsx).not.toContain('picker__promises');
    expect(css).not.toContain('picker__promises');
  });
});

describe('a folder dropped on the window', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

  it('opens it rather than trying to attach it', () => {
    expect(app).toContain('webkitGetAsEntry()?.isDirectory === true');
    expect(app).toContain('bridge.pathOf(file)');
  });

  it('is one handler, taken before the composer sees it', () => {
    expect(app).toContain('window.addEventListener("drop", drop, true)');
    expect(app.match(/window\.addEventListener\("drop"/g)?.length).toBe(1);
  });
});

describe('the branch comes with the list', () => {
  it('is part of a remembered project', () => {
    expect(read('lib/ipc.ts')).toMatch(/missing: boolean;[\s\S]{0,200}branch: string \| null;/);
  });

  it('is read where the shell answers for the list', () => {
    const main = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');
    const remembered = /async function rememberedProjects\(\)[\s\S]*?\n\}/.exec(main)?.[0] ?? '';
    expect(remembered).toContain("'rev-parse', '--abbrev-ref', 'HEAD'");
    expect(remembered).toContain('branch');
  });
});
