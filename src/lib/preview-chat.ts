/** What the browser preview says, so every kind of row can be looked at without
 *  a model or a folder behind it. */

import type { AgentEvent } from '../agent/types';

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
