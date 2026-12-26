/** What the browser preview says, so every kind of row can be looked at without
 *  a model or a folder behind it. */

import type { AgentEvent } from '../agent/types';
import type { PullCheck, RepoItem, RepoLook } from './ipc';

type Step = { name: string; input: Record<string, unknown>; detail?: string; ms?: number; ok?: boolean };

let steps = 0;
function ran({ name, input, detail, ms = 400, ok = true }: Step): readonly AgentEvent[] {
  steps += 1;
  const id = `preview-${String(steps)}`;
  return [
    { type: 'tool-start', call: { id, name, input } },
    { type: 'tool-end', id, ok, ms, ...(detail === undefined ? {} : { detail }) },
  ];
}

const said = (text: string): readonly AgentEvent[] => [
  { type: 'message-delta', text },
  { type: 'message-end' },
];

/** The conversation the first project left behind. */
export const PREVIEW_HISTORY: readonly AgentEvent[] = [
  { type: 'user-said', text: 'The pricing page falls apart on a phone. Can you fix the layout?' },
  ...ran({ name: 'read', input: { path: 'src/pages/pricing.tsx' }, ms: 40 }),
  ...ran({ name: 'read', input: { path: 'src/styles/tokens.css' }, ms: 30 }),
  ...ran({ name: 'search', input: { pattern: 'grid-template-columns', path: 'src' }, detail: '4 matches', ms: 60 }),
  ...said(
    'The three plans sit in a fixed `repeat(3, 1fr)` grid, so under 720px each one is squeezed to about 110px. I’ll let the grid wrap at a minimum card width, and move the comparison table into a list below that size.',
  ),
  ...ran({
    name: 'edit',
    input: {
      path: 'src/pages/pricing.tsx',
      oldText: 'className="plans plans--fixed"',
      newText: 'className="plans"',
    },
    ms: 90,
  }),
  ...ran({
    name: 'edit',
    input: {
      path: 'src/styles/tokens.css',
      oldText: 'repeat(3, 1fr)',
      newText: 'repeat(auto-fit, minmax(260px, 1fr))',
    },
    ms: 70,
  }),
  ...ran({ name: 'bash', input: { command: 'npm test -- pricing' }, detail: '12 passed', ms: 3200 }),
  ...said(
    [
      'Fixed. The plans now stack on a phone and sit side by side once there is room.',
      '',
      '- **Cards** keep a 260px minimum, so two fit on a small tablet and three on a laptop.',
      '- **The comparison table** becomes a list under 720px instead of scrolling sideways.',
      '- **Tap targets** on the buttons went from 36px to 44px.',
      '',
      '```css',
      '.plans {',
      '  display: grid;',
      '  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));',
      '  gap: var(--space-5);',
      '}',
      '```',
      '',
      'The pricing tests pass. I did not touch the copy.',
    ].join('\n'),
  ),
  { type: 'settled' },
];

/** The rest of the first project's conversations, by the path that opens each. */
export const PREVIEW_CHATS: Readonly<Record<string, readonly AgentEvent[]>> = {
  a: PREVIEW_HISTORY,
  b: [
    { type: 'user-said', text: 'Rebuild the hero from the Figma frame. Keep our Button and the spacing tokens.' },
    ...ran({ name: 'read', input: { path: 'src/components/Hero.tsx' }, ms: 40 }),
    ...ran({ name: 'read', input: { path: 'src/components/Button.tsx' }, ms: 30 }),
    ...ran({ name: 'read', input: { path: 'src/styles/tokens.css' }, ms: 30 }),
    ...said(
      'The frame puts the words on the left and a plate on the right. `Button` already has the large size it uses, and every gap in it is one of your tokens except the title, which I’ll add as `--hero-title`.',
    ),
    ...ran({
      name: 'edit',
      input: {
        path: 'src/components/Hero.tsx',
        oldText: '<section className="hero hero--centred">',
        newText: '<section className="hero" aria-labelledby="hero-title">',
      },
      ms: 80,
    }),
    ...ran({
      name: 'edit',
      input: { path: 'src/styles/tokens.css', oldText: '--hero-title: 48px;', newText: '--hero-title: clamp(2.25rem, 6vw, 4rem);' },
      ms: 60,
    }),
    ...ran({ name: 'write', input: { path: 'src/components/Hero.test.tsx' }, ms: 60 }),
    ...ran({ name: 'bash', input: { command: 'npm test -- Hero' }, detail: '1 passed', ms: 2100 }),
    ...said('The hero matches the frame, and its test passes. It is on `feat/hero`, waiting for you in Review.'),
    { type: 'settled' },
  ],
  c: [
    { type: 'user-said', text: 'Why is the build slow? It used to take ten seconds.' },
    ...ran({ name: 'bash', input: { command: 'npm run build -- --profile' }, detail: 'built in 41.2s', ms: 41_200 }),
    ...ran({ name: 'search', input: { pattern: 'from "lodash"', path: 'src' }, detail: '7 matches', ms: 70 }),
    ...said(
      [
        'Two things account for most of the 41 seconds:',
        '',
        '1. **Source maps for the vendor bundle**, 19 seconds. Nothing reads them in production.',
        '2. **`lodash` imported whole in seven files**, 9 seconds. Three functions are used.',
        '',
        'Turning off vendor maps is one line in `vite.config.ts`. Shall I do both?',
      ].join('\n'),
    ),
    { type: 'settled' },
  ],
  d: [
    { type: 'user-said', text: 'Same hero, but try it with the shop photo full width behind the title.' },
    ...ran({ name: 'read', input: { path: 'src/components/Hero.tsx' }, ms: 40 }),
    ...ran({
      name: 'edit',
      input: { path: 'src/components/Hero.tsx', oldText: 'className="hero__plate"', newText: 'className="hero__plate hero__plate--full"' },
      ms: 70,
    }),
    ...said(
      'Done, in its own worktree so the other version is untouched. White on the photo is 3.1 to 1 where the window is, which is too low for the lead. I put a dark band behind the words, and it reads at 8.4 to 1.',
    ),
    { type: 'settled' },
  ],
  e: [
    { type: 'user-said', text: 'Write tests for the checkout form. The card field broke twice last month.' },
    ...ran({ name: 'read', input: { path: 'src/components/CheckoutForm.tsx' }, ms: 50 }),
    ...ran({ name: 'write', input: { path: 'src/components/CheckoutForm.test.tsx' }, ms: 90 }),
    ...ran({ name: 'bash', input: { command: 'npm test -- CheckoutForm' }, detail: '1 failed, 8 passed', ms: 3400, ok: false }),
    ...said(
      'Eight pass and one fails, and the failure is real: pasting a card number with spaces drops the last digit, because the length is checked before the spaces are removed.',
    ),
    ...ran({
      name: 'edit',
      input: {
        path: 'src/components/CheckoutForm.tsx',
        oldText: 'digits(value.slice(0, 16))',
        newText: 'digits(value).slice(0, 16)',
      },
      ms: 60,
    }),
    ...ran({ name: 'bash', input: { command: 'npm test -- CheckoutForm' }, detail: '9 passed', ms: 3300 }),
    ...said('Fixed, and all nine pass.'),
    { type: 'settled' },
  ],
};

/** The first project on GitHub. The links go to GitHub's own front page, since
 *  there is no such repository. */
export function previewRepo(now: number): RepoLook {
  const item = (more: Pick<RepoItem, 'number' | 'title' | 'description' | 'author'> & Partial<RepoItem>, hours: number): RepoItem => ({
    kind: 'pr',
    state: 'OPEN',
    url: 'https://github.com/',
    updatedAt: new Date(now - hours * 3_600_000).toISOString(),
    baseRef: 'main',
    headRef: null,
    headSha: null,
    draft: false,
    ...more,
  });
  return {
    full: 'you/paper-street',
    owner: 'you',
    name: 'paper-street',
    url: 'https://github.com/',
    here: { branch: 'main', sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' },
    trouble: null,
    prs: [
      item(
        {
          number: 24,
          title: 'Hero with a title that scales',
          description: 'Puts the words beside the plate, names the section for screen readers, and lets the title scale from a phone up.\n\nCloses #19.',
          author: 'mira',
          headRef: 'hero-scale',
          headSha: 'e4f5a6b7c8d90123456789abcdef0123456789ab',
        },
        2,
      ),
      item({ number: 23, title: 'Cache the issue covers', description: 'Still measuring. Do not merge yet.', author: 'tomas', headRef: 'cover-cache', draft: true }, 20),
      item({ number: 21, title: 'Move prices into one file', description: null, author: 'mira', headRef: 'prices', state: 'MERGED' }, 70),
    ],
    issues: [
      item(
        { number: 19, kind: 'issue', title: 'Title overflows on small phones', description: 'At 320px the last word of the hero title runs off the side.', author: 'tomas', baseRef: null },
        30,
      ),
    ],
  };
}

export const PREVIEW_CHECKS: readonly PullCheck[] = [
  { name: 'test', state: 'passed', link: null },
  { name: 'build', state: 'passed', link: null },
];

/** What a skill says, for reading one without a disk. */
export const previewSkillText = (name: string, description: string): string =>
  [
    `# ${name}`,
    '',
    description,
    '',
    '## How to work',
    '',
    '1. Read the project’s own components and tokens first.',
    '2. Say the direction in one sentence before writing any code.',
    '3. Reuse what is there. Add a token only when nothing fits.',
    '4. Look at the result at phone and desktop widths before calling it done.',
  ].join('\n');

/** What it does when somebody asks it something, before the words of the
 *  answer arrive. */
export const PREVIEW_STEPS: readonly (readonly AgentEvent[])[] = [
  ran({ name: 'read', input: { path: 'src/components/Hero.tsx' }, ms: 40 }),
  ran({
    name: 'edit',
    input: { path: 'src/components/Hero.tsx', oldText: '48px', newText: 'clamp(2.25rem, 6vw, 4rem)' },
    ms: 80,
  }),
  ran({ name: 'bash', input: { command: 'npm run build' }, detail: 'built in 1.9s', ms: 1900 }),
];
