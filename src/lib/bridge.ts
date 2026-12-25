/** The window's end of the bridge.
 *
 * Every call the interface makes to the desktop shell goes through here, and
 * nothing in `src/components` or `src/App.tsx` ever touches `window.graphe`
 * directly. Two reasons, and the second is the one that matters day to day:
 *
 *  1. `window.graphe` is absent whenever the app is opened in an ordinary
 *     browser tab — `npm run dev`, the screenshot harness, a designer poking at
 *     the CSS. The interface must not know or care. A missing bridge is not an
 *     error state to render; it is a Tuesday.
 *
 *  2. Nothing in this file mentions Pi, sessions, IPC or channels. The renderer
 *     is not allowed to know Pi exists (notes/strategy/ARCHITECTURE.md), and the
 *     easiest way to keep a rule like that is to make the alternative
 *     unavailable rather than discouraged.
 *
 * The browser fallback below answers honestly rather than pretending. It says
 * what it is, and it says it in a real streamed reply so the conversation view
 * is a real conversation view when it is screenshotted, instead of a mock that
 * drifts away from the thing it is standing in for.
 */

import { readAppearance, type Appearance } from '../design/appearance';
import type { AgentEvent, RunningPiece } from '../agent/types';
import { themeFrom } from './theme';
import { pagesIn, type Page } from '../preview/pages';
import type { Said } from '../preview/tabs';
import { keeping } from '../projects/kept';
import { asComputerUse, defaultComputerUse, type ComputerUse } from '../work/computeruse';
import {
  LANE_0,
  isGate,
  latestRun,
  nextUp,
  readFlows,
  withFlow,
  withRun,
  withoutFlow,
  type BlockRun,
} from '../work/canvas';
import { newRunId } from '../domain/identity';
import { PREVIEW_HISTORY, PREVIEW_STEPS } from './preview-chat';
import { Ledger } from '../cost/ledger';
import { createLimit } from '../cost/limits';
import { daysFromUsage, type TokenUsageView } from '../lib/token-days';
import { money } from '../cost/money';
import {
  AGENT_DEFAULT,
  type ProviderAuth,
  showWords,
  modelKey,
  type AgentNotice,
  type Away,
  type Connected,
  type ConnectedHealth,
  type ConnectedState,
  type AwayPiece,
  type PullCheck,
  type PullComment,
  type ConnectOutcome,
  type ConnectStep,
  type ComputerStatus,
  type Conversation,
  type AppNotice,
  type ConnectionState,
  type Decision,
  type Fetched,
  type FileEntry,
  type FilesRead,
  type TextRead,
  type FoundAccount,
  type GrapheApi,
  type Hatches,
  type ModelChoice,
  type OpenedProject,
  type TerminalSession,
  type SetupHere,
  type SetupState,
  type WorktreePlan,
  type Overview,
  type Pack,
  type PlainPreference,
  type Preferences,
  type PromptAttachment,
  type ProviderMethod,
  type PutBack,
  type RepoLook,
  type RecentProject,
  type AddonReport,
  type AttachmentCopy,
  type KeptAttachments,
  type TrashView,
  type StoppedAddition,
  type CarriedExtension,
  type Result,
  type Room,
  type WorkspaceFacts,
  type Skill,
  type AlwaysDoes,
  type Workflow,
  type BuildPlan,
  type BuildAdvance,
  type SavedVersion,
  type ShowOutcome,
  type StyleToken,
  type Flow,
  type Run,
  type HowFar,
  type Money,
  type ShowProgress,
  type Where,
  type ViewShown,
  type SpendLimit,
  type SpendSummary,
  type ThinkingLevel,
  type ReviewClash,
  type ReviewDecided,
  type ReviewEntry,
  type ReviewOpened,
  type StorageNow,
  type MigrationNow,
} from './ipc';

declare global {
  interface Window {
    graphe?: GrapheApi;
  }
}

export type Bridge = GrapheApi & {
  /** True when the desktop shell is underneath. False in a browser tab, where
   *  nothing can actually be built and the interface should not offer to. */
  readonly desktop: boolean;
};

function done<T>(value: T): Result<T> {
  return { ok: true, value };
}

/** Nothing to say: no move has ever run against this window. */
const nothingMoved: MigrationNow = {
  completedAt: null,
  sources: 0,
  verdicts: { verified: 0, missing: 0, gone: 0, foreign: 0 },
  connected: 0,
  unlinked: 0,
  unreadable: 0,
  backups: null,
  backupFolder: '',
  newer: false,
};

/** A browser tab cannot make a checkout; say so the way every real reading does. */
function previewFail<T>(): Result<T> {
  return {
    ok: false,
    trouble: {
      what: 'A conversation needs its own checkout.',
      because: 'This is Graphe in a browser tab, so there is no folder underneath to branch from.',
      actionLabel: 'Got it',
    },
  };
}

/* -------------------------------------------------------------------------- */
/* A browser tab, with nothing underneath it                                   */
/* -------------------------------------------------------------------------- */

const PREVIEW_REPLY = `This is Graphe running in a browser tab, so there are no files here for me to open and nothing I can build for you yet.

**What is real on this page**

- the conversation, streamed the way the desktop app streams it
- the questions I ask before I change anything, and the answers you give
- the meter in the corner, with the same arithmetic behind it

What is not real is anything that would reach a folder. In the app, this is where the work itself would arrive, written in your own tokens, with a version saved before it, so putting it back is one click:

\`\`\`css
.hero__title {
  font-size: var(--text-2xl);
  letter-spacing: -0.02em;
  margin-block: var(--space-5) var(--space-3);
}
\`\`\`

Open the desktop app and I will get to work. If you came to look at the interface rather than to use it, add \`?gallery\` to the address: every piece of it is on one page there, in both themes.`;

/**
 * A couple of words at a time, so the streaming path is genuinely exercised
 * rather than one delta pretending to be many.
 *
 * Small pieces matter more than they look. They are how the formatting gets
 * tested against the state it is nearly always in: a list with one and a half
 * bullets, a code fence that has been opened and not yet closed, a sentence
 * that ends in the middle of a word. Whatever renders a reply has to hold all
 * of those without flinching, and a preview that arrived in one lump would
 * never have shown us.
 */
function inPieces(text: string): string[] {
  const words = text.split(/(?<=\s)/);
  const pieces: string[] = [];
  for (let index = 0; index < words.length; index += 2) {
    pieces.push(words.slice(index, index + 2).join(''));
  }
  return pieces;
}

/**
 * A sitting's worth of spend, for a tab with no shell under it.
 *
 * The numbers are invented — there is no account here and nothing has been
 * billed — but everything about how they travel is real: the same `spend`
 * events the adapter emits, priced in the same currency Pi prices in, recorded
 * in the same `Ledger` the desktop shell uses, and summarised by the same
 * `summary()` call. So the meter in a screenshot is the real meter with real
 * arithmetic behind it, rather than a mock that drifts away from the thing it
 * stands in for.
 *
 * The split is the point of it: a fifth of this went on an attempt that did not
 * work, which is the one number in the product nobody else can print.
 */
const PREVIEW_SPEND: readonly { minor: number; label: string; reason: 'work' | 'retry-after-failure' }[] =
  [
    { minor: 21, label: 'Looking through your files', reason: 'work' },
    { minor: 18, label: 'Changing contact.html', reason: 'work' },
    { minor: 12, label: 'Changing contact.html', reason: 'retry-after-failure' },
    { minor: 11, label: 'Writing styles.css', reason: 'work' },
  ];

const PREVIEW_CURRENCY = 'USD';

/** A few things somebody could add, so the screen can be seen in a browser. */
const PREVIEW_PACKS: readonly Pack[] = [
  { id: 'pi-web-access', name: 'Web access', kind: 'extension', summary: 'Read pages on the web while working.', downloads: 222_000, version: '1.4.0', installed: true, curated: true },
  { id: 'pi-lens', name: 'Lens', kind: 'extension', summary: 'Tells the agent when code it wrote does not compile.', downloads: 40_900, version: '2.1.0', installed: false, curated: true },
  { id: 'pi-subagents', name: 'Helpers', kind: 'mixed', summary: 'Send parts of a job to helpers working at once.', downloads: 214_000, version: '3.0.1', installed: false, curated: true },
  { id: 'pi-schedule', name: 'Schedule', kind: 'skill', summary: 'Run something on a timer.', downloads: 9_100, version: '0.4.2', installed: false, curated: false },
];

/* -------------------------------------------------------------------------- */
/* Two projects and their versions, so the picker and the rail have something  */
/* to be                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * A browser tab has no folders in it, and the two regions that appear only when
 * there is something to say — the project picker and the version rail — would
 * therefore never appear at all. That would make them unreviewable: the only
 * acceptance test that counts for an interface is looking at it.
 *
 * So the preview has two projects with different histories. Different on
 * purpose: switching between them is how you see, in one glance, that a project
 * carries its own versions and its own spend rather than the window's.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const started = Date.now();


const PREVIEW_REVIEW: readonly ReviewEntry[] = [
  {
    id: 'r1',
    from: 'conversation',
    title: '/Users/you/Library/Application Support/graphe/sessions/2026-09-04T08-19-16-936Z.jsonl',
    address: 'conversation-71',
    branch: 'feat/computer-use-settings',
    at: Date.now() - 7 * MINUTE,
    read: false,
    files: [
      { path: 'src/agent/guard/policy.ts', added: 130, removed: 11 },
      { path: 'src/work/computeruse.ts', added: 246, removed: 0 },
      { path: 'src/components/ComputerUse.tsx', added: 306, removed: 0 },
    ],
  },
] as unknown as readonly ReviewEntry[];

/** What a browser tab says a project carries, so the New worktree flow has
 *  something honest to draw: a candidate, a tick, and an install. */
const PREVIEW_SETUP: SetupHere = {
  candidates: [
    { path: '.env.local', chosen: true },
    { path: '.env', chosen: false },
  ],
  plan: { manager: 'npm', command: 'npm', args: ['install'] },
};

/** The panes a browser tab is showing. In memory only: a tab has no profile to
 *  write a view record into, and this is what the split press reads. */
const previewViews: ViewShown[] = [];

const PREVIEW_DIFF = [
  'diff --git a/src/agent/guard/policy.ts b/src/agent/guard/policy.ts',
  '--- a/src/agent/guard/policy.ts',
  '+++ b/src/agent/guard/policy.ts',
  '@@ -140,7 +140,18 @@ export type GuardFacts = GuardContext & {',
  '   rowCounts?: Readonly<Record<string, number>>;',
  '   knownSecretValues?: readonly string[];',
  '+  /** Computer-use enrolment, from Settings > Computer use. */',
  '+  computerUse?: {',
  '+    anyApp: boolean;',
  '+    browser: boolean;',
  '+    excel: boolean;',
  '+    lockedUse: boolean;',
  '+    allowedApps: readonly string[];',
  '+    browserSites: readonly string[];',
  '+  };',
  '+  /** Nobody is sitting in front of this one: a board piece, a helper. */',
  '+  unattended?: boolean;',
  ' };',
  ' ',
  ' /** Five files changed at once stops being an edit and starts being a sweep. */',
  ' const A_SWEEP = 5;',
  '@@ -280,6 +291,9 @@ const SAY = {',
  '   computerSites:',
  "     'This browser is held to a few named sites, and that address is not one of them.',",
  '+  lockedOff:',
  "+    'This is running in the background with nobody in front of it, and working the computer unattended is switched off.',",
  ' } as const;',
  ' ',
  ' function computerOff(ctx: GuardFacts): string | null {',
  'diff --git a/src/work/computeruse.ts b/src/work/computeruse.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/work/computeruse.ts',
  '@@ -0,0 +1,9 @@',
  '+/** Whether a site is reachable under the held list. Empty is the open web. */',
  '+export function siteReachable(host: string, use: Pick<ComputerUse, sites>): boolean {',
  '+  if (use.browserSites.length === 0) return true;',
  '+  const cleaned = cleanSite(host);',
  '+  if (cleaned === null) return false;',
  '+  return use.browserSites.some(',
  '+    (held) => cleaned === held || cleaned.endsWith(dotted(held)),',
  '+  );',
  '+}',
].join('\n');


const PREVIEW_SKILLS: readonly Skill[] = [
  {
    id: 'brandkit',
    name: 'brandkit',
    handle: 'brandkit',
    description:
      'Premium brand-kit image generation skill for creating high-end brand-guidelines boards, logo systems, identity decks, and visual-world presentations. Trained for minimalist, cinematic, editorial, dark-tech and luxury brand systems.',
    source: 'global',
    path: '~/.graphe/skills/brandkit',
  },
  {
    id: 'design-taste-frontend',
    name: 'design-taste-frontend',
    handle: 'design-taste-frontend',
    description:
      'Anti-slop frontend skill for landing pages, portfolios, and redesigns. The agent reads the brief, infers the right design direction, and ships interfaces that do not look templated.',
    source: 'global',
    path: '~/.graphe/skills/design-taste-frontend',
  },
  {
    id: 'emil-design-eng',
    name: 'emil-design-eng',
    handle: 'emil-design-eng',
    description:
      "This skill encodes Emil Kowalski's philosophy on UI polish, component design, animation decisions, and the invisible details that make software feel great.",
    source: 'global',
    path: '~/.graphe/skills/emil-design-eng',
  },
  {
    id: 'minimalist-ui',
    name: 'minimalist-ui',
    handle: 'minimalist-ui',
    description:
      'Clean editorial-style interfaces. Warm monochrome palette, typographic contrast, flat bento grids, muted pastels. No gradients, no heavy shadows.',
    source: 'project',
    path: '.graphe/skills/minimalist-ui',
  },
];

const PREVIEW_PROJECTS: readonly {
  path: string;
  name: string;
  ago: number;
  spent: number | null;
  branch: string | null;
}[] = [
  { path: '/Users/you/Sites/paper-street', name: 'paper-street', ago: 12 * MINUTE, spent: 62, branch: 'feat/pricing-page' },
  { path: '/Users/you/Sites/atlas-studio', name: 'atlas-studio', ago: 26 * HOUR, spent: 214, branch: 'main' },
  { path: '/Users/you/Sites/field-notes', name: 'field-notes', ago: 5 * 24 * HOUR, spent: null, branch: null },
];

type PreviewVersion = {
  title: string;
  ago: number;
  by: 'you' | 'graphe';
  named?: boolean;
  /** Which of the others this one came after, by position in the list. Left
   *  off, it came after the one below it — a straight line. Two of them is a
   *  join, which is the state the graph exists to draw. */
  after?: readonly number[];
  /** Names pointing at it. */
  refs?: readonly string[];
};

const PREVIEW_VERSIONS: Readonly<Record<string, readonly PreviewVersion[]>> = {
  '/Users/you/Sites/paper-street': [
    {
      title: 'Hero rebuilt from your Figma frame',
      ago: 2 * MINUTE,
      by: 'graphe',
      after: [1, 2],
      refs: ['main'],
    },
    { title: 'Spacing matched to your scale', ago: 18 * MINUTE, by: 'graphe', after: [3] },
    {
      title: 'Tried a wider grid',
      ago: 40 * MINUTE,
      by: 'graphe',
      after: [4],
      refs: ['wider-grid'],
    },
    { title: 'before I broke the nav', ago: 55 * MINUTE, by: 'you', named: true },
    { title: 'Cards moved onto the grid', ago: 3 * HOUR, by: 'graphe' },
    { title: 'First pass at the landing page', ago: 26 * HOUR, by: 'graphe', after: [] },
  ],
  '/Users/you/Sites/atlas-studio': [
    { title: 'Made the header sticky', ago: 26 * HOUR, by: 'graphe', refs: ['main'] },
    { title: 'Added the case study page', ago: 2 * 24 * HOUR, by: 'graphe', after: [] },
  ],
  '/Users/you/Sites/field-notes': [
    { title: 'Started the project', ago: 5 * 24 * HOUR, by: 'you', refs: ['main'], after: [] },
  ],
};

/** Something that looks like the short id a terminal would print. Made up, but
 *  made up the same way every launch. */
function previewShortId(path: string, index: number): string {
  let hash = 2166136261;
  for (const letter of `${path}#${String(index)}`) {
    hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, '0').slice(0, 7);
}

function previewVersions(path: string): SavedVersion[] {
  const list = PREVIEW_VERSIONS[path] ?? [];
  const idOf = (index: number): string => `${path}#${String(index)}`;
  return list.map((one, index) => ({
    id: idOf(index),
    shortId: previewShortId(path, index),
    at: started - one.ago,
    title: one.title,
    by: one.by,
    named: one.named ?? false,
    current: index === 0,
    parents: (one.after ?? (index + 1 < list.length ? [index + 1] : [])).map(idOf),
    refs: one.refs ?? [],
    wentBackTo: null,
  }));
}

/* -------------------------------------------------------------------------- */
/* A project's own files, for a tab with no project behind it                  */
/* -------------------------------------------------------------------------- */

/** What this made-up project has changed since its last version. Written once
 *  and used twice — by the overview and by the file panel — because the two
 *  disagreeing about which files moved is exactly the sort of thing nobody
 *  notices until it is on a screenshot. */
const PREVIEW_CHANGED: readonly string[] = [
  'src/components/Hero.tsx',
  'src/styles/tokens.css',
  'src/pages/pricing.tsx',
  'public/hero-bg.svg',
];

/**
 * Everything the made-up project holds.
 *
 * Enough of it to be a real tree: folders inside folders, a couple of things
 * beginning with a dot and a lock file nobody wrote, so "Every file" has
 * something to reveal rather than being a chip that does nothing here.
 */
const PREVIEW_FILES: readonly FileEntry[] = [
  { path: 'README.md', size: 2_310 },
  { path: 'package.json', size: 1_842 },
  { path: 'package-lock.json', size: 214_006 },
  { path: '.gitignore', size: 128 },
  { path: '.prettierrc', size: 64 },
  { path: 'public/hero-bg.svg', size: 4_820 },
  { path: 'public/favicon.ico', size: 15_086 },
  { path: 'public/fonts/soehne-buch.woff2', size: 41_204 },
  { path: 'src/app/page.tsx', size: 3_140 },
  { path: 'src/app/about/page.tsx', size: 1_980 },
  { path: 'src/app/pricing/page.tsx', size: 2_640 },
  { path: 'src/app/(marketing)/case-studies/page.tsx', size: 3_912 },
  { path: 'src/app/work/[slug]/page.tsx', size: 2_204 },
  { path: 'src/components/Hero.tsx', size: 1_664 },
  { path: 'src/components/Nav.tsx', size: 1_120 },
  { path: 'src/components/Footer.tsx', size: 890 },
  { path: 'src/pages/pricing.tsx', size: 2_512 },
  { path: 'src/styles/tokens.css', size: 3_408 },
  { path: 'src/styles/palette.css', size: 1_206 },
].map((one) => (PREVIEW_CHANGED.includes(one.path) ? { ...one, changed: true } : one));

/** A few of them, written out, so opening one shows a file rather than a
 *  sentence about there not being one. */
const PREVIEW_TEXT: Readonly<Record<string, string>> = {
  'src/components/Hero.tsx': `import './Hero.css';

type Props = {
  title: string;
  blurb: string;
};


export default function Hero({ title, blurb }: Props) {
  return (
    <section className="hero">
      <h1 className="hero__title">{title}</h1>
      <p className="hero__blurb">{blurb}</p>
      <a className="hero__cta" href="/pricing">
        See what it costs
      </a>
    </section>
  );
}
`,
  'src/styles/tokens.css': `:root {
  --space-4: 16px;
  --radius-md: 10px;
  --accent: #b8492c;
  --text: #1a1a19;
  --bg: #fbfbfa;
}

.hero__cta {
  background: #bd4b2f;
  padding: 15px;
}
`,
  'README.md': `# paper-street

A small site, made in Graphe.

Everything in here is ordinary: a folder of pages, a folder of components and
one stylesheet holding the values the rest of it borrows from.
`,
};

/* -------------------------------------------------------------------------- */
/* A before and after, for a tab with no folder behind it                      */
/* -------------------------------------------------------------------------- */

/**
 * Two pictures of a page, drawn rather than photographed.
 *
 * The desktop app photographs the user's own site. A browser tab has no site,
 * and the alternative to this would be the strip never appearing at all — which
 * would make the one component in the product with a gesture in it the one
 * component nobody can review. So the preview draws a plain page twice, with one
 * real difference between them: the button is 8px lower and wearing the accent
 * colour, which is the exact example DIFFERENTIATORS §5 uses.
 *
 * Drawn as pictures rather than mocked as markup on purpose. Everything
 * downstream — the wipe, the outlines, the piece-lifting in "just what changed"
 * — treats these as opaque images, so what gets reviewed here is the real
 * component doing its real job on a real pair.
 */
function samplePage(moved: boolean): string {
  const buttonY = moved ? 268 : 260;
  const buttonFill = moved ? '#b8492c' : '#3d3d3a';
  const page = `<svg xmlns="http://www.w3.org/2000/svg" width="1180" height="820" viewBox="0 0 1180 820">
<rect width="1180" height="820" fill="#ffffff"/>
<rect x="0" y="0" width="1180" height="64" fill="#fbfbfa"/>
<rect x="0" y="63" width="1180" height="1" fill="#e4e4e1"/>
<rect x="64" y="26" width="92" height="12" rx="3" fill="#1a1a19"/>
<rect x="820" y="28" width="60" height="8" rx="3" fill="#9a9a93"/>
<rect x="906" y="28" width="60" height="8" rx="3" fill="#9a9a93"/>
<rect x="992" y="28" width="60" height="8" rx="3" fill="#9a9a93"/>
<rect x="1078" y="22" width="38" height="20" rx="6" fill="#e4e4e1"/>
<rect x="64" y="150" width="520" height="26" rx="4" fill="#1a1a19"/>
<rect x="64" y="188" width="420" height="26" rx="4" fill="#1a1a19"/>
<rect x="64" y="232" width="470" height="9" rx="3" fill="#9a9a93"/>
<rect x="64" y="${String(buttonY)}" width="168" height="44" rx="8" fill="${buttonFill}"/>
<rect x="92" y="${String(buttonY + 18)}" width="88" height="8" rx="3" fill="#ffffff"/>
<rect x="660" y="140" width="456" height="248" rx="12" fill="#f2f2f0"/>
<rect x="64" y="470" width="336" height="180" rx="12" fill="#fbfbfa" stroke="#e4e4e1"/>
<rect x="422" y="470" width="336" height="180" rx="12" fill="#fbfbfa" stroke="#e4e4e1"/>
<rect x="780" y="470" width="336" height="180" rx="12" fill="#fbfbfa" stroke="#e4e4e1"/>
<rect x="96" y="504" width="130" height="11" rx="3" fill="#1a1a19"/>
<rect x="454" y="504" width="150" height="11" rx="3" fill="#1a1a19"/>
<rect x="812" y="504" width="118" height="11" rx="3" fill="#1a1a19"/>
<rect x="96" y="534" width="252" height="8" rx="3" fill="#9a9a93"/>
<rect x="454" y="534" width="252" height="8" rx="3" fill="#9a9a93"/>
<rect x="812" y="534" width="252" height="8" rx="3" fill="#9a9a93"/>
<rect x="96" y="556" width="200" height="8" rx="3" fill="#9a9a93"/>
<rect x="454" y="556" width="220" height="8" rx="3" fill="#9a9a93"/>
<rect x="812" y="556" width="180" height="8" rx="3" fill="#9a9a93"/>
<rect x="0" y="720" width="1180" height="100" fill="#f2f2f0"/>
<rect x="64" y="756" width="150" height="8" rx="3" fill="#9a9a93"/>
</svg>`;
  // Base64 rather than percent-encoding: the same string is used as a CSS
  // `url()` in "just what changed", and raw SVG in a url() is a quoting
  // argument nobody wins.
  return `data:image/svg+xml;base64,${globalThis.btoa(page)}`;
}

/**
 * Work carrying on without anybody, for a tab where nothing carries on at all.
 *
 * Three pieces on purpose, because the three states that matter look completely
 * different: one stopped on a question it will not answer for itself, one
 * finished with a picture of what it made, and one still going. A browser tab
 * would otherwise only ever draw the empty one.
 */
function previewAway(): Away {
  const pieces: readonly AwayPiece[] = [
    {
      id: 'away-1',
      doing: 'Add the pricing table to the home page',
      state: 'needs-you',
      at: started - 4 * MINUTE,
      picture: null,
      says: 'I need one more thing before I can carry on.',
      trouble: null,
      question: {
        callId: 'call-1',
        question: 'Add “stripe” to your project?',
        detail:
          'This comes from the internet, and pieces like this are allowed to run their own setup steps the moment they arrive.',
        consequence: 'That setup can read and change files in your project.',
      },
    },
    {
      id: 'away-2',
      doing: 'Check the site still builds',
      state: 'done',
      at: started - 22 * MINUTE,
      picture: samplePage(true),
      says: 'It builds, and nothing looks different from yesterday.',
      trouble: null,
      question: null,
    },
    {
      id: 'away-3',
      doing: 'Match the case study page to the new spacing',
      state: 'running',
      at: started - MINUTE,
      picture: null,
      says: null,
      trouble: null,
      question: null,
    },
    /* Two goes at one job, so the comparison has something to open onto. */
    {
      id: 'away-w1',
      doing: 'Rework the hero: one big line, everything else out of the way',
      state: 'done',
      at: started - 14 * MINUTE,
      picture: null,
      says: 'One big line, everything else out of the way.',
      trouble: null,
      question: null,
      oneOf: { of: 2, at: 1, named: 'the hero' },
    },
    {
      id: 'away-w2',
      doing: 'Rework the hero: the photograph doing the work',
      state: 'done',
      at: started - 12 * MINUTE,
      picture: null,
      says: 'The photograph full width with the words over it.',
      trouble: null,
      question: null,
      oneOf: { of: 2, at: 2, named: 'the hero' },
    },
    {
      id: 'away-4',
      doing: 'Run the checks once the spacing is in',
      state: 'waiting',
      at: started - MINUTE / 2,
      picture: null,
      says: null,
      trouble: null,
      question: null,
      after: {
        id: 'away-3',
        doing: 'Match the case study page to the new spacing',
        says: 'After “Match the case study page to the new spacing”',
      },
    },
  ];
  return {
    pieces,
    atOnce: 4,
    spent: money(37, PREVIEW_CURRENCY),
    sinceYouWere: 'One thing waiting on you, one thing ready to look at, one thing still going.',
  };
}

/** What a mock turn says when it is done. One sentence for every block, because
 *  a card with nothing in it reads as broken rather than as unfinished. */
const PREVIEW_SAID = 'Done. Nothing actually ran: this is a browser tab.';

/** How long one step of a mock run takes. Long enough to watch a card change
 *  state, short enough that nobody waits for a flow to finish. */
const PREVIEW_STEP_MS = 320;

/** A project's canvases, kept where its goal is kept and for the same reason:
 *  a browser tab has no profile to write a file into. Guarded on the way in
 *  because a test can import this module with no window at all, and guarded on
 *  the way out because storage is refused in a private tab. */
function previewFlowsIn(project: string): readonly Flow[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`graphe:flows:${project}`);
    return raw === null ? [] : readFlows(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

function previewFlowsOut(project: string, flows: readonly Flow[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`graphe:flows:${project}`, JSON.stringify(flows));
  } catch { /* quota or private mode: nothing else is keeping them either */ }
}

function previewBridge(): Bridge {
  const listeners = new Set<(notice: AgentNotice) => void>();
  const watching = new Set<(progress: ShowProgress) => void>();
  const connecting = new Set<(step: ConnectStep) => void>();
  const flowWatch = new Set<(notice: { project: string; flow: Flow }) => void>();

  /** What is going on without anybody. Real state, for as long as the tab is
   *  open, so the band can be pressed rather than only looked at. */
  let atWork: Away = previewAway();

  /** Whatever project the tab has open. Every event is stamped with it, the way
   *  the shell stamps its own — the window's routing is then exercised here
   *  rather than only in the app. */
  let openPath: string | null = null;
  /** Grows as the conversation does, so the ring beside the box moves and the
   *  tidy button has something to undo. */
  let previewRoom: Room = { used: 36_000, total: 200_000, part: 0.18 };
  let previewQuiet = false;
  /** What the mock bridge pretends is running, so the band can be looked at
 *  without a real server anywhere. */
let previewRunning: readonly RunningPiece[] = [
  {
    id: 'run-1',
    label: 'npm run dev',
    command: 'npm run dev',
    folder: '/a',
    address: 'http://localhost:5173',
    state: 'running',
    since: Date.now(),
    exitCode: null,
  },
];

/** What that made-up server has said so far. */
let previewSaid = 'VITE v6.0.0  ready in 412 ms\n\n  ➜  Local:   http://localhost:5173/\n';

/** Lines of work the tab can actually move between, so the switcher is a
 *  control somebody can try rather than a picture of one. */
let previewLine = 'main';
/** Uncommitted changes in the made-up project. Real state, because it is what
 *  decides whether a fast-forward is offered: commit, and the press appears. */
let previewDirty = true;
let previewLines: { name: string; current: boolean; upstream: string | null; ahead: number; behind: number; message: string }[] = [
  { name: 'main', current: true, upstream: 'origin/main', ahead: 0, behind: 2, message: 'The preview line' },
  { name: 'pricing-page', current: false, upstream: 'origin/pricing-page', ahead: 3, behind: 0, message: 'Pricing table, second pass' },
  { name: 'hero-rework', current: false, upstream: null, ahead: 1, behind: 0, message: 'One big line for the hero' },
];

/** Where the made-up project stands against origin, read off the same branch
 *  list the switcher draws so the two can never disagree. */
function previewStandsOn(): Fetched {
  const line = previewLines.find((one) => one.name === previewLine);
  const upstream = line?.upstream ?? null;
  const ahead = line?.ahead ?? 0;
  const behind = line?.behind ?? 0;
  const state: Fetched['state'] =
    upstream === null
      ? 'no-upstream'
      : behind > 0 && ahead > 0
        ? 'diverged'
        : behind > 0
          ? 'behind'
          : ahead > 0
            ? 'ahead'
            : 'up-to-date';
  return { branch: previewLine, upstream, ahead, behind, dirty: previewDirty, moved: 0, state };
}

let previewHowFar: HowFar = 'asking';
let previewPlanMode = false;
  let previewCeiling: SpendLimit | null = null;
  let previewMade = 0;
  /** Which press made which conversation, so a retry answers the same way the
   *  shell does rather than looking like a second press. */
  const previewPresses = new Map<string, string>();
  let previewCarried: readonly CarriedExtension[] = [
    {
      id: 'storybook-tools@1a2b3c4d5e6f7a8b',
      name: 'storybook-tools',
      where: '.pi/extensions/storybook-tools/index.ts',
      trusted: false,
    },
    {
      id: 'house-lint@9f8e7d6c5b4a3210',
      name: 'house-lint',
      where: '.pi/extensions/house-lint/index.ts',
      trusted: true,
    },
  ];

  /** The preview's own copy of what a person has chosen. Real state, so the
   *  switch in the project menu can be turned on and its effect looked at. */
  /** `showFiles` starts on here and nowhere else, for the same reason the
   *  version rail has versions: a region that has to be asked for is a region
   *  a browser tab would never draw, and one nobody could look at. */
  let preferred: Preferences = {
    showMe: false,
    model: null,
    advisor: null,
    advisorThinking: null,
    advisorGates: { completionGate: false, loopGate: false },
    customAgents: [],
    addons: 'on',
    editor: null,
    terminal: null,
    appearance: readAppearance(
      null,
      typeof localStorage === 'undefined' ? null : localStorage.getItem('graphe:theme'),
    ),
    thinking: {},
    kept: {},
    showFiles: true,
    keptLogins: {},
    ceiling: null,
    // There is no preferences file in a browser tab, so the choice lives where
    // it always did — local storage. Seeding from it here means the first
    // answer agrees with what painted, instead of a fresh 'system' clobbering
    // the choice back on every reload.
    theme: themeFrom(typeof localStorage === 'undefined' ? null : localStorage.getItem('graphe:theme')),
    nameConversations: true,
    snapBeforeApply: true,
    replyLanguage: '',
    whenRunFinishes: 'system',
    whenSomethingNeedsYou: 'system',
    notifySound: false,
    badgeDock: true,
    computerUse: { ...defaultComputerUse },
  };

  /** The conversation in front, by its address: what is said belongs to it. */
  let front: string | null = null;
  const send = (event: AgentEvent, conversation = front): void => {
    for (const listener of listeners) {
      listener({ project: openPath, ...(conversation === null ? {} : { conversation }), event });
    }
  };

  const versions = new Map<string, SavedVersion[]>();
  const versionsFor = (path: string): SavedVersion[] => {
    const already = versions.get(path);
    if (already !== undefined) return already;
    const made = previewVersions(path);
    versions.set(path, made);
    return made;
  };

  const forgotten = new Set<string>();
  const remembered = (): readonly RecentProject[] =>
    PREVIEW_PROJECTS.filter((one) => !forgotten.has(one.path)).map((one) => ({
      path: one.path,
      name: one.name,
      lastOpenedAt: started - one.ago,
      lastSpend: one.spent === null ? null : money(one.spent, PREVIEW_CURRENCY),
      // One of them has gone missing, because "a folder that is not there any
      // more" is a state the picker has to draw and nobody would ever see it by
      // accident.
      missing: one.path === '/Users/you/Sites/field-notes',
      branch: one.branch,
    }));

  /** Once, shortly after the interface starts listening. It is the one thing a
   *  browser tab cannot show by waiting for it to happen: money is spent by an
   *  agent doing work, and there is no agent here. Everything else in this
   *  preview waits to be asked for. */
  let spendAnnounced = false;
  let split: SpendSummary | null = null;
  const announceSpend = (): void => {
    if (spendAnnounced) return;
    spendAnnounced = true;

    const ledger = new Ledger(PREVIEW_CURRENCY);
    // Entry by entry, as it arrives from the shell, then the split once
    // everything has settled — the same two things, in the same order.
    for (const entry of PREVIEW_SPEND) {
      const amount = money(entry.minor, PREVIEW_CURRENCY);
      ledger.record({ amount, reason: entry.reason, label: entry.label });
      send({ type: 'spend', amount, label: entry.label, reason: entry.reason });
    }
    send({ type: 'settled' });
    split = ledger.summary();
    send({ type: 'spend-summary', summary: split });
  };

  /* A canvas somebody can press Start on. The shell's runner is not here and no
     model is either, so this walks the blocks itself — each one running, then
     done a beat later — which is enough to draw every state a card has. A gate
     is honoured rather than skipped, because a Continue with nothing under it
     would be a dead button. Each flow walks on its own timer, so two canvases
     started in one tab do not stop each other. */
  const flowTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The block whose turn it is, so the second half of a step knows which card
   *  it is finishing. A flow mid-step has an entry here. */
  const flowGoing = new Map<string, string>();

  const projectOf = (where?: Where): string => where?.project ?? '';

  const halt = (id: string): void => {
    clearTimeout(flowTimers.get(id));
    flowTimers.delete(id);
    flowGoing.delete(id);
  };

  const later = (id: string, where: Where | undefined): void => {
    flowTimers.set(id, setTimeout(() => walk(id, where), PREVIEW_STEP_MS));
  };

  /** Store the change and push it. Every step of a mock run goes through here,
   *  which is what makes the window hear about all of them. */
  const written = (project: string, flow: Flow): void => {
    const kept: Flow = { ...flow, updatedAt: Date.now() };
    previewFlowsOut(project, withFlow(previewFlowsIn(project), kept));
    for (const listener of flowWatch) listener({ project, flow: kept });
  };

  /** One step: the block whose turn it is, or the next one, marked. A gate stops
   *  the walk where a real run stops it, and Continue sets it going again. */
  const walk = (id: string, where: Where | undefined): void => {
    flowTimers.delete(id);
    const project = projectOf(where);
    const flow = previewFlowsIn(project).find((one) => one.id === id);
    const run = flow === undefined ? null : latestRun(flow);
    if (flow === undefined || run === null || run.state !== 'running') return halt(id);

    const held = flowGoing.get(id);
    if (held !== undefined) {
      const block = flow.blocks.find((one) => one.id === held);
      const was = run.blocks[held];
      if (block === undefined || was === undefined) return halt(id);
      if (isGate(block)) {
        // Nothing goes on behind a gate: the run waits for the person, which is
        // the one thing a gate is for.
        flowGoing.delete(id);
        return written(project, withRun(flow, {
          ...run,
          state: 'needs-you',
          blocks: { ...run.blocks, [held]: { ...was, state: 'needs-you' } },
        }));
      }
      flowGoing.delete(id);
      written(project, withRun(flow, {
        ...run,
        blocks: {
          ...run.blocks,
          [held]: { ...was, state: 'done', endedAt: Date.now(), said: PREVIEW_SAID },
        },
      }));
      return later(id, where);
    }

    const block = nextUp(flow);
    if (block === null) {
      written(project, withRun(flow, { ...run, state: 'done', endedAt: Date.now() }));
      return halt(id);
    }
    flowGoing.set(id, block.id);
    written(project, withRun(flow, {
      ...run,
      blocks: {
        ...run.blocks,
        [block.id]: {
          state: 'running',
          lane: run.lanes[0]?.id ?? LANE_0,
          startedAt: Date.now(),
          endedAt: null,
          said: null,
          turns: 1,
          spent: null,
          rounds: 0,
          result: null,
          failure: null,
        },
      },
    }));
    later(id, where);
  };

  /** The run a fake Start puts on the flow: the flow's own lane, and no folders
   *  under it, because a browser tab has none. */
  const minted = (): Run => ({
    id: newRunId(),
    state: 'running',
    startedAt: Date.now(),
    endedAt: null,
    lanes: [{ id: LANE_0, workspaceId: 'preview', conversationId: null, branch: null }],
    blocks: {},
    spent: null,
  });

  return {
    desktop: false,

    /** No shell to ask, so a dropped folder cannot be named here. */
    pathOf: (): string => '',

    openProject(path: string): Promise<Result<OpenedProject>> {
      const known = PREVIEW_PROJECTS.find((one) => one.path === path);
      const name = known?.name ?? path.split('/').filter(Boolean).pop() ?? path;
      openPath = path;
      front = `first-${name}`;
      // There is no disk in a browser tab, so a folder is greeted as a new one.
      return Promise.resolve(done({ path, name, history: [], conversation: null, address: front }));
    },

    async prompt(
      _text: string,
      _attachments?: readonly PromptAttachment[],
    ): Promise<Result<null>> {
      const to = front;
      send({ type: 'busy', on: true }, to);
      for (const step of PREVIEW_STEPS) {
        for (const event of step) {
          send(event, to);
          await new Promise((wake) => setTimeout(wake, 260));
        }
      }
      for (const piece of inPieces(PREVIEW_REPLY)) {
        await new Promise((wake) => setTimeout(wake, 40));
        send({ type: 'message-delta', text: piece }, to);
      }
      send({ type: 'message-end' }, to);
      send({ type: 'busy', on: false }, to);
      // A conversation fills up as it goes, so the ring beside the box moves
      // the way it would in the app rather than sitting at one figure.
      const used = Math.min(previewRoom.total, (previewRoom.used ?? 0) + 21_000);
      previewRoom = { used, total: previewRoom.total, part: used / previewRoom.total };
      send({ type: 'settled' }, to);
      return done(null);
    },

    stop(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    waitForMe(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    // No live agent in the preview, so steering is a no-op that still answers.
    steer(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    answer(_callId: string, _decision: Decision): Promise<Result<boolean>> {
      return Promise.resolve(done(true));
    },

    answerAsked(
      _id: string,
      _answers: Readonly<Record<string, readonly string[]>> | null,
    ): Promise<Result<boolean>> {
      return Promise.resolve(done(true));
    },

    /** The third project, as though somebody had gone and found it. A browser
     *  tab has no folder picker to open, and answering "you closed it" would
     *  leave the one control on the empty picker doing nothing at all. */
    chooseFolder(): Promise<Result<string | null>> {
      const unopened = PREVIEW_PROJECTS.find((one) => one.path !== openPath);
      return Promise.resolve(done(unopened?.path ?? null));
    },

    recentProjects(): Promise<Result<readonly RecentProject[]>> {
      return Promise.resolve(done(remembered()));
    },

  /** The preview's folder is a folder somebody made up, but its git is real
   *  enough to draw the section: a branch, an uncommitted change, something
   *  waiting on the other side. Nothing is being served for it, so there is no
   *  preview to offer — a button that opens nothing is worse than no button. */
  overview(): Promise<Result<Overview>> {
    return Promise.resolve(
      done({
        git: {
          branch: previewLine,
          dirty: previewDirty,
          added: previewDirty ? 18 : 0,
          removed: previewDirty ? 4 : 0,
          unstaged: previewDirty ? 2 : 0,
          staged: previewDirty ? 1 : 0,
          untracked: previewDirty ? 1 : 0,
          changedPaths: previewDirty ? PREVIEW_CHANGED.length : 0,
          ahead: previewStandsOn().ahead,
          behind: previewStandsOn().behind,
          branches: previewLines.map((one) => ({ ...one, current: one.name === previewLine })),
          files: previewDirty
            ? PREVIEW_CHANGED.map((path) => ({
                path,
                kind: path.startsWith('public/') ? ('new' as const) : ('changed' as const),
              }))
            : [],
        },
        preview: null,
        artifacts: [
          { path: 'public/hero-bg.svg', name: 'hero-bg.svg', kind: 'vector', note: 'SVG · a drawing' },
          { path: 'src/styles/palette.css', name: 'palette.css', kind: 'palette', note: 'your colour tokens' },
        ],
        swatches: [
          { name: 'brand', value: '#b8492c' },
          { name: 'ink', value: '#1a1a19' },
          { name: 'paper', value: '#fbfbfa' },
          { name: 'edge', value: '#e4e4e1' },
        ],
        styles: {
          file: 'src/styles/tokens.css',
          tokens: [
            { name: '--space-4', value: '16px', kind: 'space', line: 42, steps: ['4px', '8px', '12px', '16px', '24px', '32px'] },
            { name: '--radius-md', value: '10px', kind: 'radius', line: 49, steps: ['4px', '6px', '10px', '14px'] },
            { name: '--accent', value: '#b8492c', kind: 'colour', line: 95, steps: [] },
            // Named the way a project names things, so the readability band has
            // real pairings: the muted grey is too pale on either surface.
            { name: '--text', value: '#1a1a19', kind: 'colour', line: 96, steps: [] },
            { name: '--text-muted', value: '#a3a3a0', kind: 'colour', line: 97, steps: [] },
            { name: '--bg', value: '#fbfbfa', kind: 'colour', line: 98, steps: [] },
            { name: '--bg-sunken', value: '#f1f1ee', kind: 'colour', line: 99, steps: [] },
          ],
          // Two near-misses on purpose, so the drift band has something to say
          // in the preview: a hair off the accent, and a hair off --space-4.
          text: [
            ':root {',
            '  --space-4: 16px;',
            '  --radius-md: 10px;',
            '  --accent: #b8492c;',
            '}',
            '.hero__cta { background: #bd4b2f; padding: 15px; }',
          ].join('\n'),
        },
      }),
    );
  },

    forgetProject(path: string): Promise<Result<readonly RecentProject[]>> {
      forgotten.add(path);
      return Promise.resolve(done(remembered()));
    },

    versions(): Promise<Result<readonly SavedVersion[]>> {
      return Promise.resolve(done(openPath === null ? [] : versionsFor(openPath)));
    },

    repoLook(): Promise<Result<RepoLook>> {
      // The preview has no github behind it; a repository with nothing in it is
      // the honest answer.
      return Promise.resolve(done(null));
    },

    repoComment(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    prDiff(): Promise<Result<string>> {
      return Promise.resolve(previewFail<string>());
    },

    prChecks(): Promise<Result<readonly PullCheck[]>> {
      return Promise.resolve(done([]));
    },

    prCheckout(): Promise<Result<string>> {
      return Promise.resolve(previewFail<string>());
    },

    prComments(): Promise<Result<readonly PullComment[]>> {
      return Promise.resolve(done([]));
    },

    prComment(): Promise<Result<readonly PullComment[]>> {
      return Promise.resolve(previewFail<readonly PullComment[]>());
    },

    putBack(versionId: string): Promise<Result<PutBack>> {
      if (openPath === null) return Promise.resolve(done(emptyPutBack()));
      const list = versionsFor(openPath);
      const target = list.find((one) => one.id === versionId) ?? list[0];
      if (target === undefined) return Promise.resolve(done(emptyPutBack()));

      // Going back is itself a version, exactly as it is in the app.
      const wentBack: SavedVersion = {
        id: `${openPath}#back-${list.length}`,
        shortId: previewShortId(openPath, list.length),
        at: Date.now(),
        title: `Went back to “${target.title}”`,
        by: 'you',
        named: false,
        current: true,
        parents: list[0] === undefined ? [] : [list[0].id],
        refs: ['main'],
        wentBackTo: target.id,
      };
      const next = [wentBack, ...list.map((one) => ({ ...one, current: false }))];
      versions.set(openPath, next);
      return Promise.resolve(
        done({
          title: target.title,
          at: target.at,
          undoTo: list[0]?.id ?? target.id,
          versions: next,
        }),
      );
    },

    nameVersion(versionId: string, name: string): Promise<Result<readonly SavedVersion[]>> {
      if (openPath === null) return Promise.resolve(done([]));
      const named = versionsFor(openPath).map((one) =>
        one.id === versionId ? { ...one, title: name.trim() || one.title, named: true } : one,
      );
      versions.set(openPath, named);
      return Promise.resolve(done(named));
    },

    /** Remembered for as long as the tab is open, and no longer. A browser tab
     *  has nowhere of its own to keep a preference, and writing one into
     *  somebody's browser storage from a preview would be a surprise. */
    preferences(): Promise<Result<Preferences>> {
      return Promise.resolve(done({ ...preferred }));
    },

    setShowMe(on: boolean): Promise<Result<Preferences>> {
      preferred = { ...preferred, showMe: on };
      return Promise.resolve(done({ ...preferred }));
    },

    setShowFiles(on: boolean): Promise<Result<Preferences>> {
      preferred = { ...preferred, showFiles: on };
      return Promise.resolve(done({ ...preferred }));
    },

    setTheme(theme: unknown): Promise<Result<Preferences>> {
      const base = themeFrom(theme);
      preferred = { ...preferred, theme: base, appearance: { ...preferred.appearance, base } };
      return Promise.resolve(done({ ...preferred }));
    },

    setAppearance(appearance: Appearance): Promise<Result<Preferences>> {
      preferred = { ...preferred, appearance, theme: appearance.base };
      return Promise.resolve(done({ ...preferred }));
    },

    ownStyles(): Promise<Result<{ css: string; file: string }>> {
      return Promise.resolve(done({ css: '', file: '' }));
    },

    /** A browser tab has no project folder, so no sheet of its own is read and
     *  the band is absent rather than empty. */
    tokensRead(): Promise<Result<{ tokens: StyleToken[]; sheets: number } | null>> {
      return Promise.resolve(done(null));
    },

    /* Kept in memory for the life of the tab. A browser tab has no profile to
       write a view record into, and the split press is what a person is looking
       at when they want it back. */
    viewsLook(): Promise<Result<readonly ViewShown[]>> {
      return Promise.resolve(done([...previewViews]));
    },
    viewsNote(shown: readonly ViewShown[]): Promise<Result<null>> {
      previewViews.length = 0;
      previewViews.push(...shown);
      return Promise.resolve(done(null));
    },

    /* A canvas in a browser tab: whole enough to draw every state a card has,
       and honest about it — nothing underneath is running. */
    flowList(where?: Where): Promise<Result<readonly Flow[]>> {
      const held = [...previewFlowsIn(projectOf(where))].sort((one, other) => other.updatedAt - one.updatedAt);
      return Promise.resolve(done(held));
    },

    flowSave(flow: Flow, where?: Where): Promise<Result<Flow>> {
      const project = projectOf(where);
      // Nothing here owns a run: what the window hands over is the whole of
      // what this project has drawn and what it has run.
      previewFlowsOut(project, withFlow(previewFlowsIn(project), flow));
      return Promise.resolve(done(flow));
    },

    flowDelete(id: string, where?: Where): Promise<Result<null>> {
      const project = projectOf(where);
      const held = previewFlowsIn(project);
      if (!held.some((one) => one.id === id)) return Promise.resolve(previewFail<null>());
      halt(id);
      previewFlowsOut(project, withoutFlow(held, id));
      return Promise.resolve(done(null));
    },

    flowStart(id: string, where?: Where): Promise<Result<Run>> {
      const project = projectOf(where);
      const flow = previewFlowsIn(project).find((one) => one.id === id);
      if (flow === undefined) return Promise.resolve(previewFail<Run>());
      halt(id);
      const run = minted();
      written(project, withRun(flow, run));
      later(id, where);
      return Promise.resolve(done(run));
    },

    flowStop(id: string, where?: Where): Promise<Result<Run>> {
      const project = projectOf(where);
      const flow = previewFlowsIn(project).find((one) => one.id === id);
      const run = flow === undefined ? null : latestRun(flow);
      if (flow === undefined || run === null) return Promise.resolve(previewFail<Run>());
      halt(id);
      const at = Date.now();
      const blocks: Record<string, BlockRun> = {};
      for (const [was, one] of Object.entries(run.blocks)) {
        // What finished stays finished, the way a real Stop leaves it: stopping
        // is to keep the work, not to lose the report of it.
        blocks[was] =
          one.state === 'running' || one.state === 'needs-you'
            ? { ...one, state: 'stopped', endedAt: at }
            : one;
      }
      const over: Run = { ...run, state: 'stopped', endedAt: at, blocks };
      written(project, withRun(flow, over));
      return Promise.resolve(done(over));
    },

    flowContinue(id: string, block: string, where?: Where): Promise<Result<Run>> {
      const project = projectOf(where);
      const flow = previewFlowsIn(project).find((one) => one.id === id);
      const run = flow === undefined ? null : latestRun(flow);
      const gate = flow?.blocks.find((one) => one.id === block);
      const was = run?.blocks[block];
      if (flow === undefined || run === null || gate === undefined || !isGate(gate) || was === undefined) {
        return Promise.resolve(previewFail<Run>());
      }
      const over: Run = {
        ...run,
        state: 'running',
        endedAt: null,
        blocks: { ...run.blocks, [block]: { ...was, state: 'done', endedAt: Date.now(), said: PREVIEW_SAID } },
      };
      halt(id);
      written(project, withRun(flow, over));
      later(id, where);
      return Promise.resolve(done(over));
    },

    /* The mock carries an interrupted run on the same way the shell does: the
       blocks that finished stay finished and everything else runs again. */
    flowResume(id: string, where?: Where): Promise<Result<Run>> {
      const project = projectOf(where);
      const flow = previewFlowsIn(project).find((one) => one.id === id);
      if (flow === undefined) return Promise.resolve(previewFail<Run>());
      halt(id);
      const run = latestRun(flow);
      if (run === null) {
        const fresh = minted();
        written(project, withRun(flow, fresh));
        later(id, where);
        return Promise.resolve(done(fresh));
      }
      const blocks: Record<string, BlockRun> = {};
      for (const [was, one] of Object.entries(run.blocks)) {
        if (one.state === 'done') blocks[was] = one;
      }
      const again: Run = { ...run, state: 'running', endedAt: null, blocks };
      written(project, withRun(flow, again));
      later(id, where);
      return Promise.resolve(done(again));
    },

    onFlow(listener: (notice: { project: string; flow: Flow }) => void): () => void {
      flowWatch.add(listener);
      return () => {
        flowWatch.delete(listener);
      };
    },

    /** A whole project, made up, so the panel can be opened and reviewed in a
     *  browser tab — folders inside folders, and the same files the overview
     *  says have moved. */
    projectFiles(): Promise<Result<FilesRead>> {
      // One revision for the whole made-up folder: nothing in a browser tab
      // changes underneath it, so nothing there is ever stale.
      return Promise.resolve(done({ files: PREVIEW_FILES, revision: 'browser-preview' }));
    },

    /** Three of them are written out; the rest say so rather than inventing a
     *  file somebody might believe. */
    fileText(path: string): Promise<Result<TextRead>> {
      const text = PREVIEW_TEXT[path];
      if (text !== undefined) {
        return Promise.resolve({
          ok: true,
          value: { path, text, revision: `browser-preview:${String(text.length)}`, changed: false },
        });
      }
      return Promise.resolve({
        ok: false,
        trouble: {
          what: 'I could not open that file.',
          because:
            'This is Graphe running in a browser tab, so there is no folder underneath and only a few of these have anything in them.',
          actionLabel: 'Got it',
        },
      });
    },

    keepVersion(versionId: string, keep: boolean): Promise<Result<Preferences>> {
      const project = openPath ?? '';
      preferred = { ...preferred, kept: keeping(preferred.kept, project, versionId, keep) };
      return Promise.resolve(done({ ...preferred }));
    },

    /** Named, so the escape hatches can be looked at and reviewed. Pressing
     *  either one says so rather than pretending it opened something. */
    getHelper(): Promise<Result<string>> {
      // Nothing is fetched in a browser tab; the sentence is what matters here.
      return Promise.resolve(done('/Users/you/Library/Application Support/Graphe/helpers'));
    },
    hatches(): Promise<Result<Hatches>> {
      return Promise.resolve(done({ editor: 'VS Code' }));
    },

    openInEditor(): Promise<Result<null>> {
      send({
        type: 'error',
        message:
          'This is Graphe running in a browser tab, so there is no folder underneath and nothing to open. In the app this opens your project in your own editor.',
      });
      return Promise.resolve(done(null));
    },


    /** A conversation that grows the way a real one does, so the ring beside
     *  the box has something to draw and the tidy button something to do. */
    room(): Promise<Result<Room | null>> {
      return Promise.resolve(done(previewRoom));
    },

    tidyNow(): Promise<Result<Room | null>> {
      send({ type: 'tidying' });
      return new Promise((resolve) => {
        setTimeout(() => {
          previewRoom = {
            used: Math.round(previewRoom.total * 0.18),
            total: previewRoom.total,
            part: 0.18,
          };
          send({ type: 'tidied', ok: true });
          resolve(done(previewRoom));
        }, 1400);
      });
    },

    /* Real ones, with the sentences they really carry: a skill's description
       runs to a paragraph, and a row that cannot be seen in a browser tab is a
       row that ships with its text off the side of the window. */
    skills(): Promise<Result<readonly Skill[]>> {
      return Promise.resolve(done(PREVIEW_SKILLS));
    },

    skillText(): Promise<Result<string>> {
      return Promise.resolve(done(''));
    },

    openSkillFile(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    watchBrowser(): Promise<Result<boolean>> {
      return Promise.resolve(done(false));
    },

    onBrowserFrame(): () => void {
      return () => undefined;
    },

    alwaysDoes(): Promise<Result<AlwaysDoes>> {
      return Promise.resolve(done({ file: '', rows: [], trouble: null }));
    },

    alwaysWrite(): Promise<Result<AlwaysDoes>> {
      return Promise.resolve(done({ file: '', rows: [], trouble: null }));
    },

    workflows(): Promise<Result<readonly Workflow[]>> {
      return Promise.resolve(done([]));
    },

    branchSwitch(name?: unknown): Promise<Result<null>> {
      if (typeof name !== 'string' || !previewLines.some((one) => one.name === name)) {
        return Promise.resolve(previewFail<null>());
      }
      previewLine = name;
      return Promise.resolve(done(null));
    },
    branchCreate(name?: unknown): Promise<Result<null>> {
      if (typeof name !== 'string' || name.trim() === '') return Promise.resolve(previewFail<null>());
      const made = name.trim();
      previewLines = [
        ...previewLines,
        { name: made, current: false, upstream: null, ahead: 0, behind: 0, message: '' },
      ];
      previewLine = made;
      return Promise.resolve(done(null));
    },
    /** Nothing to reach in a browser tab, so the fetch itself always works and
     *  the answer is whatever the branch list already says. */
    fetchOrigin(): Promise<Result<Fetched>> {
      return Promise.resolve(done(previewStandsOn()));
    },

    fastForward(): Promise<Result<Fetched>> {
      const before = previewStandsOn();
      if (before.state !== 'behind' || before.dirty) return Promise.resolve(done(before));
      previewLines = previewLines.map((one) =>
        one.name === previewLine ? { ...one, behind: 0 } : one,
      );
      return Promise.resolve(done({ ...previewStandsOn(), moved: before.behind }));
    },

    worktreeLand(): Promise<Result<null>> {
      return Promise.resolve(previewFail<null>());
    },

    worktreeDrop(): Promise<Result<null>> {
      return Promise.resolve(previewFail<null>());
    },

    /* Nothing in a browser tab has a copy of the project, so the band draws its
       own empty line rather than a refusal. */
    checkouts(): Promise<Result<readonly WorkspaceFacts[]>> {
      return Promise.resolve(done([]));
    },

    checkoutFront(): Promise<Result<readonly WorkspaceFacts[]>> {
      return Promise.resolve(previewFail<readonly WorkspaceFacts[]>());
    },

    checkoutLook(): Promise<Result<string>> {
      return Promise.resolve(previewFail<string>());
    },

    checkoutLand(): Promise<Result<readonly WorkspaceFacts[]>> {
      return Promise.resolve(previewFail<readonly WorkspaceFacts[]>());
    },

    checkoutPutAway(): Promise<Result<readonly WorkspaceFacts[]>> {
      return Promise.resolve(previewFail<readonly WorkspaceFacts[]>());
    },

    preparePrWorktree(): Promise<Result<string>> {
      return Promise.resolve(previewFail<string>());
    },

    openPrReview(): Promise<Result<{ folder: string; opened: OpenedProject }>> {
      return Promise.resolve(previewFail<{ folder: string; opened: OpenedProject }>());
    },

    /* One waiting, so the screen can be seen in a browser tab. It could not
       be before, and a screen nobody can look at is a screen that ships with
       its code scrolled off the right edge. */
    reviewQueue(): Promise<Result<readonly ReviewEntry[]>> {
      return Promise.resolve(done(PREVIEW_REVIEW));
    },

    reviewOpen(): Promise<Result<ReviewOpened>> {
      return Promise.resolve(
        done({ entries: PREVIEW_REVIEW, diff: PREVIEW_DIFF, revision: 'browser-preview', changed: false }),
      );
    },

    reviewChoose(): Promise<Result<readonly ReviewEntry[]>> {
      return Promise.resolve(done([]));
    },

    reviewDecide(): Promise<Result<ReviewDecided>> {
      return Promise.resolve(previewFail<ReviewDecided>());
    },

    reviewLand(): Promise<Result<ReviewDecided>> {
      return Promise.resolve(previewFail<ReviewDecided>());
    },

    reviewPr(): Promise<Result<{ url: string; entries: readonly ReviewEntry[] }>> {
      return Promise.resolve(previewFail<{ url: string; entries: readonly ReviewEntry[] }>());
    },

    conflictLook(): Promise<Result<ReviewClash>> {
      return Promise.resolve(previewFail<ReviewClash>());
    },

    conflictSettle(): Promise<Result<null>> {
      return Promise.resolve(previewFail<null>());
    },

    buildStart(): Promise<Result<BuildPlan>> {
      return Promise.resolve(previewFail<BuildPlan>());
    },

    buildPlan(): Promise<Result<BuildPlan | null>> {
      return Promise.resolve(done(null));
    },

    buildAdvance(_op: BuildAdvance): Promise<Result<BuildPlan | null>> {
      return Promise.resolve(done(null));
    },

    chooseDocument(): Promise<Result<{ name: string; text: string } | null>> {
      return Promise.resolve(previewFail<{ name: string; text: string } | null>());
    },

    buildSave(): Promise<Result<BuildPlan | null>> {
      return Promise.resolve(done(null));
    },

    buildCancel(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    appsHere(): Promise<Result<{ editors: readonly string[]; terminals: readonly string[] }>> {
      return Promise.resolve(done({ editors: [], terminals: [] }));
    },

    setOpensIn(which: 'editor' | 'terminal', name: string | null): Promise<Result<Preferences>> {
      preferred = { ...preferred, [which]: name };
      return Promise.resolve(done({ ...preferred }));
    },

    setPreference(which: PlainPreference, value: string | boolean): Promise<Result<Preferences>> {
      preferred = { ...preferred, [which]: value };
      return Promise.resolve(done({ ...preferred }));
    },

    goalLoad(): Promise<Result<import('../work/goal').Goal | null>> {
      try {
        const raw = localStorage.getItem(`graphe:goal:${openPath ?? ''}`);
        if (raw === null) return Promise.resolve(done(null));
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed !== 'object' || parsed === null) return Promise.resolve(done(null));
        const g = parsed as Record<string, unknown>;
        if (typeof g['id'] !== 'string' || typeof g['objective'] !== 'string') return Promise.resolve(done(null));
        return Promise.resolve(done(g as unknown as import('../work/goal').Goal));
      } catch {
        return Promise.resolve(done(null));
      }
    },

    goalSave(goal: import('../work/goal').Goal): Promise<Result<null>> {
      try {
        if (openPath !== null) localStorage.setItem(`graphe:goal:${openPath}`, JSON.stringify(goal));
      } catch { /* quota or private mode: disk store is the real one */ }
      return Promise.resolve(done(null));
    },

    goalClear(): Promise<Result<null>> {
      try {
        if (openPath !== null) localStorage.removeItem(`graphe:goal:${openPath}`);
      } catch { /* already gone */ }
      return Promise.resolve(done(null));
    },

    goalVerify(): Promise<Result<{ passed: boolean; reason: string }>> {
      // Preview has no shell to run checks, so verification did not run.
      return Promise.resolve(done({ passed: false, reason: 'No checks available in preview.' }));
    },

    /** Two, so the band has something to draw: one somebody has said yes to
     *  and one they have not. */
    carried(): Promise<Result<readonly CarriedExtension[]>> {
      return Promise.resolve(done(previewCarried));
    },

    trustCarried(id: string, trust: boolean): Promise<Result<readonly CarriedExtension[]>> {
      previewCarried = previewCarried.map((one) =>
        one.id === id ? { ...one, trusted: trust } : one,
      );
      return Promise.resolve(done(previewCarried));
    },

    stopAsking(on: boolean): Promise<Result<boolean>> {
      previewQuiet = on;
      return Promise.resolve(done(previewQuiet));
    },

    goAsFarAs(howFar: HowFar): Promise<Result<HowFar>> {
      previewHowFar = howFar;
      return Promise.resolve(done(previewHowFar));
    },

    setPlanMode(on: boolean): Promise<Result<boolean>> {
      previewPlanMode = on;
      return Promise.resolve(done(previewPlanMode));
    },

    running(): Promise<Result<readonly RunningPiece[]>> {
      return Promise.resolve(done(previewRunning));
    },

    runningSaid(id: string): Promise<Result<string>> {
      const one = previewRunning.find((piece) => piece.id === id);
      if (one === undefined) return Promise.resolve(done(''));
      // A line with the clock in it, so the drawer's own reading of the tail
      // can be watched moving without a real server anywhere.
      previewSaid = `${previewSaid}ready in ${String(Math.round(Date.now() / 1000) % 1000)}ms\n`;
      return Promise.resolve(done(previewSaid));
    },

    stopRunning(id: string): Promise<Result<readonly RunningPiece[]>> {
      previewRunning = previewRunning.filter((one) => one.id !== id);
      return Promise.resolve(done(previewRunning));
    },

    saveVersion(name?: string): Promise<Result<readonly SavedVersion[]>> {
      previewDirty = false;
      const path = openPath ?? PREVIEW_PROJECTS[0]?.path ?? '';
      const already = previewVersions(path).map((one) => ({ ...one, current: false }));
      const saved: SavedVersion = {
        id: `v-${String(Date.now())}`,
        shortId: previewShortId(path, already.length),
        at: Date.now(),
        title: name === undefined || name.trim() === '' ? 'Saved where you were' : name.trim(),
        by: 'you',
        named: name !== undefined && name.trim() !== '',
        current: true,
        parents: already[0] === undefined ? [] : [already[0].id],
        refs: ['main'],
        wentBackTo: null,
      };
      return Promise.resolve(done([saved, ...already]));
    },

    revealFolder(): Promise<Result<null>> {
      send({
        type: 'error',
        message:
          'This is Graphe running in a browser tab, so there is no folder underneath to show you. In the app this opens it in the Finder.',
      });
      return Promise.resolve(done(null));
    },

    /** The two sentences, in order, and then the honest answer: there is no
     *  folder behind a browser tab, so there is nothing to get ready. */
    async show(): Promise<Result<ShowOutcome>> {
      for (const progress of watching) {
        progress({ says: showWords.puttingTogether, done: false });
      }
      await new Promise((wake) => setTimeout(wake, 900));
      for (const progress of watching) progress({ says: showWords.ready, done: true });
      return done({
        kind: 'unsure',
        question:
          'This is Graphe running in a browser tab, so there is no folder underneath and nothing for me to get ready. Open the desktop app and this button will show you your own site.',
      });
    },

    /** A folder somebody made up, with the shape of a real one, so the rail's
     *  Pages band can be seen and reviewed in a browser tab. */
    pages(): Promise<Result<readonly Page[]>> {
      return Promise.resolve(
        done(
          pagesIn([
            'src/app/page.tsx',
            'src/app/about/page.tsx',
            'src/app/pricing/page.tsx',
            'src/app/(marketing)/case-studies/page.tsx',
            'src/app/work/[slug]/page.tsx',
            'src/components/Hero.tsx',
          ]),
        ),
      );
    },

    /** A browser tab is never full screen in the sense that matters here — it
     *  has no traffic lights to make room for. */
    onWindowState(): () => void {
      return () => {};
    },

    /** Nothing is being served behind a browser tab, so nothing can be
     *  pointed at. */
    onPointed(): () => void {
      return () => {};
    },

    conversations(): Promise<Result<readonly Conversation[]>> {
      return Promise.resolve(
        done([
          { id: 'c1', path: 'a', title: 'Make the pricing page work on a phone', at: started - 4 * MINUTE, messages: 12 },
          { id: 'c2', path: 'b', title: 'Rebuild the hero from the Figma frame', at: started - 40 * MINUTE, messages: 31, state: 'running' },
          { id: 'c4', path: 'd', title: 'Try the hero with a photo instead', at: started - 2 * HOUR, messages: 9, lineage: { from: 'c2', kind: 'fork' } },
          { id: 'c5', path: 'e', title: 'Write tests for the checkout form', at: started - 5 * HOUR, messages: 18 },
          { id: 'c3', path: 'c', title: 'Why is the build slow?', at: started - 26 * HOUR, messages: 6 },
        ]),
      );
    },

    /** Whichever project is in front, never the first one in the list: a
     *  conversation opened onto another project's desk is the bug this whole
     *  path exists to avoid. */
    openConversation(
      path: string | null,
      workspace?: string | null,
      key?: string | null,
    ): Promise<Result<OpenedProject>> {
      const here = PREVIEW_PROJECTS.find((one) => one.path === openPath) ?? PREVIEW_PROJECTS[0];
      // A name of its own even before anything has been written down, which is
      // what lets a brand new conversation have a tab. A press that arrives
      // twice is the same press, so it gets the address the first one made.
      const pressed = typeof key === 'string' && key.trim() !== '' ? key : null;
      const known = pressed === null ? undefined : previewPresses.get(pressed);
      if (known === undefined) {
        previewMade += 1;
        if (pressed !== null) previewPresses.set(pressed, path ?? `new-${String(previewMade)}`);
      }
      front = known ?? path ?? `new-${String(previewMade)}`;
      return Promise.resolve(
        done({
          path: here?.path ?? '',
          name: here?.name ?? '',
          history: path === 'a' ? PREVIEW_HISTORY : [],
          conversation: path,
          address: front,
          // A chat works in the project's own folder unless somebody asked for
          // a copy, which is what the real shell does now.
          ownCopy: typeof workspace === 'string' && workspace !== '',
        }),
      );
    },

    /** A browser tab has no folders at all, so there is nothing to point a
     *  conversation at. The refusal says so rather than pretending to. */
    relinkConversation(): Promise<Result<OpenedProject>> {
      return Promise.resolve(previewFail<OpenedProject>());
    },

    terminalOpen(): Promise<Result<TerminalSession>> {
      return Promise.resolve(previewFail<TerminalSession>());
    },

    terminalScrollback(): Promise<Result<{ data: string; sequence: number }>> {
      return Promise.resolve(previewFail<{ data: string; sequence: number }>());
    },

    terminalWrite(): Promise<Result<null>> {
      return Promise.resolve(previewFail<null>());
    },

    terminalResize(): Promise<Result<null>> {
      return Promise.resolve(previewFail<null>());
    },

    terminalClose(): Promise<Result<null>> {
      return Promise.resolve(previewFail<null>());
    },

    terminalList(): Promise<Result<readonly TerminalSession[]>> {
      return Promise.resolve(done<readonly TerminalSession[]>([]));
    },

    onTerminalData(): () => void {
      // A browser tab has no shell to attach to.
      return () => undefined;
    },

    onTerminalExit(): () => void {
      return () => undefined;
    },

    continueConversation(): Promise<Result<OpenedProject>> {
      return Promise.resolve(previewFail<OpenedProject>());
    },

    forkConversation(): Promise<Result<OpenedProject>> {
      return Promise.resolve(previewFail<OpenedProject>());
    },

    archiveConversation(): Promise<Result<readonly Conversation[]>> {
      return Promise.resolve(previewFail<readonly Conversation[]>());
    },

    onExtensionAsk(): () => void {
      // A browser tab has nothing to ask on behalf of: no extensions load here.
      return () => undefined;
    },

    answerExtension(): Promise<Result<null>> {
      return Promise.resolve({
        ok: false,
        trouble: {
          what: 'There is nothing here to answer.',
          because: 'This is Graphe in a browser tab, and a browser tab loads no add-ons.',
          actionLabel: 'Got it',
        },
      });
    },

    worktreePlan(): Promise<Result<WorktreePlan>> {
      const here = PREVIEW_PROJECTS.find((one) => one.path === openPath) ?? PREVIEW_PROJECTS[0];
      return Promise.resolve(
        done({
          possible: true,
          because: null,
          folder: `${here?.path ?? ''}/.graphe/worktrees/one`,
          baseBranch: 'main',
          baseSha: 'a1b2c3d',
          leftBehind: [],
          setup: { candidates: [], plan: { manager: 'npm', command: 'npm', args: ['install'] } },
        }),
      );
    },

    setupFiles(): Promise<Result<SetupHere>> {
      return Promise.resolve(done(PREVIEW_SETUP));
    },

    setupChoose(): Promise<Result<SetupHere>> {
      return Promise.resolve(done(PREVIEW_SETUP));
    },

    setupInstall(): Promise<Result<SetupState>> {
      return Promise.resolve(done({ state: { how: 'done' }, plan: PREVIEW_SETUP.plan }));
    },

    setupState(): Promise<Result<SetupState>> {
      return Promise.resolve(done({ state: { how: 'not-started' }, plan: PREVIEW_SETUP.plan }));
    },

    worktreeNew(): Promise<Result<OpenedProject>> {
      const here = PREVIEW_PROJECTS.find((one) => one.path === openPath) ?? PREVIEW_PROJECTS[0];
      return Promise.resolve(
        done({
          path: here?.path ?? '',
          name: here?.name ?? '',
          history: [],
          conversation: null,
          address: 'new-copy',
          ownCopy: true,
        }),
      );
    },

    deleteConversation(path: string): Promise<Result<readonly Conversation[]>> {
      return Promise.resolve(
        done([
          { id: 'c1', path: 'a', title: 'Make the header sticky on scroll', at: Date.now() - 40 * 60_000, messages: 14 },
          { id: 'c2', path: 'b', title: 'Rebuild the hero from the Figma frame', at: Date.now() - 3 * 3_600_000, messages: 31 },
          { id: 'c3', path: 'c', title: 'Yesterday afternoon', at: Date.now() - 26 * 3_600_000, messages: 6 },
        ].filter((one) => one.path !== path)),
      );
    },

    /* A preview has no profile to write into, but the identity of an
       attachment is worth keeping honest even here: the same bytes get the
       same id, so a chip that is dropped twice behaves in the browser exactly
       the way it behaves on the desktop. Nothing is stored. */
    async keepAttachments(files: readonly PromptAttachment[]): Promise<Result<KeptAttachments>> {
      const kept = await Promise.all(
        files.map(async (one) => {
          const raw = Uint8Array.from(atob(one.bytes), (letter) => letter.charCodeAt(0));
          const digest = await crypto.subtle.digest('SHA-256', raw);
          return {
            id: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
            name: one.name,
            kind: one.kind,
            mimeType: one.mimeType,
            byteSize: raw.length,
            thumb: null,
            twice: false,
          };
        }),
      );
      return Promise.resolve(done({ kept, refused: [], because: null }));
    },

    attachmentCopy(): Promise<Result<AttachmentCopy | null>> {
      return Promise.resolve(done(null));
    },

    /* No profile, so no trash: an empty list and the rule it would be kept
       under. Inventing rows here would put conversations nobody deleted on a
       screen about deleting them. */
    trashList(): Promise<Result<TrashView>> {
      return Promise.resolve(
        done({
          items: [],
          rule: 'Nothing in the trash is deleted on its own. It stays until you empty it.',
        }),
      );
    },

    trashRestore(): Promise<Result<string | null>> {
      return Promise.resolve(done(null));
    },

    trashEmpty(): Promise<Result<readonly string[]>> {
      return Promise.resolve(done([]));
    },

    packages(): Promise<Result<readonly Pack[]>> {
      return Promise.resolve(done(PREVIEW_PACKS));
    },

    addPackage(id: string): Promise<Result<readonly Pack[]>> {
      return Promise.resolve(
        done(PREVIEW_PACKS.map((one) => (one.id === id ? { ...one, installed: true } : one))),
      );
    },

    removePackage(id: string): Promise<Result<readonly Pack[]>> {
      return Promise.resolve(
        done(PREVIEW_PACKS.map((one) => (one.id === id ? { ...one, installed: false } : one))),
      );
    },

    stopPackage(): Promise<Result<StoppedAddition>> {
      return Promise.resolve(
        done({ stopped: false, says: 'Nothing is being changed just now.' }),
      );
    },

    onShowProgress(listener: (progress: ShowProgress) => void): () => void {
      watching.add(listener);
      return () => {
        watching.delete(listener);
      };
    },

    onEvent(listener: (notice: AgentNotice) => void): () => void {
      listeners.add(listener);
      // A beat, so the interface is mounted and the meter arrives the way it
      // does in the desktop app — as something that appears, not as part of the
      // first paint.
      setTimeout(announceSpend, 60);
      return () => {
        listeners.delete(listener);
      };
    },

    /** The sample connection above, with whatever model the visitor chose
     *  worn over it. */
    connection(): Promise<Result<ConnectionState>> {
      // The shell picks one the first time it finds none, so a visitor who has
      // chosen nothing still sees the app as it actually is rather than with
      // half the row missing.
      const chosen = preferred.model ?? PREVIEW_CONNECTION.chosen;
      return Promise.resolve(
        done({
          ...PREVIEW_CONNECTION,
          chosen,
          chosenThinking:
            chosen === null
              ? 'off'
              : (preferred.thinking[modelKey(chosen)] ?? PREVIEW_CONNECTION.chosenThinking),
        }),
      );
    },

    /** A pretend connection: the steps are real, the browser tab is not. The
     *  window follows along exactly as it would in the app, which is the point
     *  of the exercise. */
    async connect(
      _providerId: string,
      _method: ProviderMethod,
    ): Promise<Result<ConnectOutcome>> {
      for (const listener of connecting) {
        listener({ type: 'progress', message: 'Checking what this account can do…' });
      }
      await new Promise((wake) => setTimeout(wake, 700));
      for (const listener of connecting) {
        listener({ type: 'progress', message: 'Connected.' });
      }
      return Promise.resolve(done({ kind: 'connected' }));
    },

    connectAnswer(_promptId: string, _value: string | null): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    cancelConnect(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    disconnect(_providerId: string): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    /** Remembered for as long as the tab is open, exactly like the switch. */
    selectModel(choice: ModelChoice): Promise<Result<Preferences>> {
      preferred = { ...preferred, model: choice };
      return Promise.resolve(done({ ...preferred }));
    },

    selectAdvisor(choice: ModelChoice | null): Promise<Result<Preferences>> {
      preferred = { ...preferred, advisor: choice };
      return Promise.resolve(done({ ...preferred }));
    },

    setAdvisorThinking(level: ThinkingLevel): Promise<Result<Preferences>> {
      preferred = { ...preferred, advisorThinking: level };
      return Promise.resolve(done({ ...preferred }));
    },

    setAdvisorGate(
      which: 'completionGate' | 'loopGate',
      on: boolean,
    ): Promise<Result<Preferences>> {
      preferred = {
        ...preferred,
        advisorGates: { ...preferred.advisorGates, [which]: on },
      };
      return Promise.resolve(done({ ...preferred }));
    },

    setAddons(choice: 'on' | 'tools-only' | 'off'): Promise<Result<Preferences>> {
      preferred = { ...preferred, addons: choice };
      return Promise.resolve(done({ ...preferred }));
    },

    setThinking(choice: ModelChoice, level: ThinkingLevel): Promise<Result<Preferences>> {
      preferred = { ...preferred, thinking: { ...preferred.thinking, [modelKey(choice)]: level } };
      return Promise.resolve(done({ ...preferred }));
    },

    spendSplit(): Promise<Result<SpendSummary | null>> {
      return Promise.resolve(done(split));
    },

    /** A browser has no transcripts to read, so the grid is drawn from a
     *  fortnight of plausible days — enough to show every intensity step and
     *  the empty ones between, which is what a screenshot of this screen is
     *  for. */
    tokenUsage(): Promise<Result<TokenUsageView | null>> {
      const now = Date.now();
      const DAY = 24 * 60 * 60 * 1000;
      const shape = [0, 41_200, 0, 128_900, 64_300, 0, 12_400, 88_100, 0, 0, 152_700, 45_600, 9_800, 0];
      const models = ['sonnet-4-6', 'gpt-5.6-terra', 'haiku-4-5'];
      const talks = [
        { id: 'one', title: 'Tighten the review screen', path: '/preview/one.jsonl' },
        { id: 'two', title: 'Colour and type pass', path: '/preview/two.jsonl' },
        { id: 'three', title: 'Why is the build slow', path: '/preview/three.jsonl' },
      ];
      const entries = shape.flatMap((tokens, back) => {
        const at = now - (shape.length - 1 - back) * DAY - 3 * 60 * 60 * 1000;
        if (tokens === 0) return [];
        return [0, 1].map((half) => ({
          at,
          tokens: Math.round(tokens / 2),
          cost: tokens / 120_000,
          model: models[(back + half) % models.length] ?? models[0]!,
          input: Math.round(tokens * 0.7),
          output: Math.round(tokens * 0.1),
          cached: Math.round(tokens * 0.2),
          conversation: talks[(back + half) % talks.length] ?? talks[0]!,
        }));
      });
      return Promise.resolve(done(daysFromUsage(entries)));
    },

    /** A browser tab has no Downloads folder of ours to write into. */
    exportSpend(): Promise<Result<string | null>> {
      send({
        type: 'error',
        message:
          'This is Graphe running in a browser tab, so there is nowhere to save a file. In the app this writes a CSV you can expense.',
      });
      return Promise.resolve(done(null));
    },

    closeConversation(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    /** A browser tab has nowhere to put a page, and says nothing rather than
     *  pretending it did. */
    pageAt(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    pageHidden(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    /** The mock has no page, so it has nothing the page said. */
    pageSaid(): Promise<Result<readonly Said[]>> {
      return Promise.resolve(done([]));
    },

    spendLimit(): Promise<Result<SpendLimit | null>> {
      return Promise.resolve(done(previewCeiling));
    },

    setSpendLimit(ceiling: Money | null): Promise<Result<SpendLimit | null>> {
      previewCeiling = ceiling === null ? null : createLimit(ceiling, 'session');
      return Promise.resolve(done(previewCeiling));
    },

    onConnectionChanged(): () => void {
      return () => undefined;
    },

    onConnectStep(listener: (step: ConnectStep) => void): () => void {
      connecting.add(listener);
      return () => {
        connecting.delete(listener);
      };
    },

    /** A browser tab has no shell and no other tool's files; there is nothing
     *  to find, honestly. */
    discoveredAccounts(): Promise<Result<readonly FoundAccount[]>> {
      return Promise.resolve(done([]));
    },

    importAccount(_account: FoundAccount): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    openLink(_url: string): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    setKeepLogins(on: boolean, _where?: Where): Promise<Result<Preferences>> {
      if (openPath !== null) {
        preferred = { ...preferred, keptLogins: { ...preferred.keptLogins, [openPath]: on } };
      }
      return Promise.resolve(done({ ...preferred }));
    },

    setComputerUse(use: ComputerUse): Promise<Result<Preferences>> {
      preferred = { ...preferred, computerUse: asComputerUse(use) };
      return Promise.resolve(done({ ...preferred }));
    },

    computerStatus(): Promise<Result<ComputerStatus>> {
      return Promise.resolve(done({ excelInstalled: false }));
    },

    openComputerSettings(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    /* Real state for as long as the tab is open: pressing the buttons moves the
       board, so what a person does to one of these can actually be looked at. */
    away(_where?: Where): Promise<Result<Away>> {
      return Promise.resolve(done(atWork));
    },

    takeBackQueue(): Promise<Result<{ steering: readonly string[]; followUp: readonly string[] }>> {
      return Promise.resolve(done({ steering: [], followUp: [] }));
    },

    changesLook(): Promise<Result<string>> {
      return Promise.resolve(done(''));
    },
    changesWider(): Promise<Result<string>> {
      return Promise.resolve(done(''));
    },
    changesDrop(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    connectedLook(): Promise<Result<ConnectedState>> {
      return Promise.resolve(
        done({
          tools: [{ name: 'figma', command: 'npx', args: ['figma-developer-mcp', '--stdio'] }],
          file: '/work/this-project/.pi/mcp.json',
          trouble: null,
          skipped: [],
        }),
      );
    },
    connectedCheck(): Promise<Result<ConnectedHealth>> {
      return Promise.resolve(done({ state: 'working', tools: ['get_file', 'get_image'] }));
    },
    connectedSave(tools: readonly Connected[]): Promise<Result<ConnectedState>> {
      return Promise.resolve(done({ tools, file: '/work/this-project/.pi/mcp.json', trouble: null, skipped: [] }));
    },

    keepGoing(text: string, _untilDone?: boolean, _where?: Where): Promise<Result<Away>> {
      atWork = {
        ...atWork,
        pieces: [
          {
            id: `away-${String(atWork.pieces.length + 1)}`,
            doing: text,
            state: 'running',
            at: Date.now(),
            picture: null,
            says: null,
            trouble: null,
            question: null,
          },
          ...atWork.pieces,
        ],
      };
      return Promise.resolve(done(atWork));
    },

    stopAway(id: string, _where?: Where): Promise<Result<Away>> {
      atWork = { ...atWork, pieces: atWork.pieces.filter((one) => one.id !== id) };
      return Promise.resolve(done(atWork));
    },

    keepAway(id: string, _where?: Where): Promise<Result<Away>> {
      atWork = { ...atWork, pieces: atWork.pieces.filter((one) => one.id !== id) };
      return Promise.resolve(done(atWork));
    },

    /* The same rule a browser tab can still demonstrate: nothing answers itself,
       and answering moves that one on. */
    answerAway(
      id: string,
      _callId: string,
      decision: Decision,
      _where?: Where,
    ): Promise<Result<Away>> {
      atWork = {
        ...atWork,
        pieces: atWork.pieces.map((one) =>
          one.id !== id
            ? one
            : {
                ...one,
                question: null,
                state: decision === 'yes' ? 'running' : 'done',
                says:
                  decision === 'yes'
                    ? 'Carrying on now.'
                    : 'You said no, so I left it and carried on without it.',
              },
        ),
      };
      return Promise.resolve(done(atWork));
    },

    /* Heard between steps: the piece keeps going, it just knows one more thing. */
    sayToAway(id: string, text: string, _where?: Where): Promise<Result<Away>> {
      atWork = {
        ...atWork,
        pieces: atWork.pieces.map((one) =>
          one.id !== id ? one : { ...one, says: `Heard you: ${text}` },
        ),
      };
      return Promise.resolve(done(atWork));
    },

    /* Nothing lands on its own behind a browser tab, so nothing is ever pushed
       at the window here. It asks, and it is answered. */
    onBuildPlan(): () => void {
      return () => undefined;
    },

    onContinuation(): () => void {
      return () => undefined;
    },

    onNewerVersion(): () => void {
      return () => undefined;
    },

    appNotices(): Promise<Result<readonly AppNotice[]>> {
      // A browser tab has no machine to report on: nothing is missing here.
      return Promise.resolve(done([]));
    },

    onAppNotice(): () => void {
      return () => undefined;
    },

    continuationStop(): Promise<Result<null>> {
      return Promise.resolve(done(null));
    },

    onMenu(): () => void {
      return () => undefined;
    },

    onEvents(): () => void {
      return () => undefined;
    },

    onPaneKey(): () => void {
      return () => undefined;
    },

    diagnostics(): Promise<Result<string>> {
      return Promise.resolve(done('There is no shell behind this window.'));
    },

    keepCredential(): Promise<Result<{ ok: boolean; why?: string }>> {
      return Promise.resolve(done({ ok: false, why: 'There is no keychain behind this window.' }));
    },

    credentialsKept(): Promise<Result<{ canKeep: boolean; held: readonly string[] }>> {
      return Promise.resolve(done({ canKeep: false, held: [] }));
    },

    appVersion(): Promise<Result<string>> {
      return Promise.resolve(done('preview'));
    },

    longJobs(): Promise<Result<string | null>> {
      return Promise.resolve(done(null));
    },

    addons(): Promise<Result<AddonReport>> {
      return Promise.resolve(
        done({
          says: {},
          each: [],
          running: 0,
          here: [],
          setup: { needed: false, line: '', download: 'https://nodejs.org/en/download', command: null },
          stopping: { canStop: false, says: '' },
        }),
      );
    },

    storage(): Promise<Result<StorageNow>> {
      return Promise.resolve(done({ says: 'Nothing kept on this computer yet.', couldClear: 0, because: '', rows: [] }));
    },

    clearFolder(): Promise<Result<StorageNow>> {
      return Promise.resolve(done({ says: 'Nothing kept on this computer yet.', couldClear: 0, because: '', rows: [] }));
    },

    clearFinishedWork(): Promise<Result<{ removed: number; freed: number; says: string }>> {
      return Promise.resolve(done({ removed: 0, freed: 0, says: 'Nothing to clear.' }));
    },

    /* A browser tab has no profile, so it has never been through a move of
       older chats and there is nothing to check again or go back to. */
    migration(): Promise<Result<MigrationNow>> {
      return Promise.resolve(done(nothingMoved));
    },

    migrationCheck(): Promise<Result<MigrationNow>> {
      return Promise.resolve(done(nothingMoved));
    },

    showBackups(): Promise<Result<null>> {
      send({
        type: 'error',
        message:
          'This is Graphe running in a browser tab, so there is no folder underneath to show you. In the app this opens the copies of your older files in the Finder.',
      });
      return Promise.resolve(done(null));
    },

    onAway(): () => void {
      return () => {};
    },
  };
}

/** Nothing to go back to. Only reachable in the preview, where a person can
 *  press the button before anything has been opened. */
function emptyPutBack(): PutBack {
  return { title: '', at: Date.now(), undoTo: '', versions: [] };
}

/* -------------------------------------------------------------------------- */
/* An account and some models, for a tab with no shell under it                */
/* -------------------------------------------------------------------------- */

/** An agent as the shell would offer it. */
function previewAgent(id: string, name: string, connected: boolean, asksFirst: boolean): ProviderAuth {
  return {
    providerId: `acp:${id}`,
    name,
    methods: [],
    oauthLabel: null,
    apiKeyLabel: null,
    connected,
    available: connected,
    subscription: true,
    models: [
      { id: AGENT_DEFAULT, label: name, available: connected, rates: null, contextWindow: null, thinking: ['off'] },
    ],
    agent: { asksFirst, signIn: `${id} login`, page: 'https://usegraphe.com' },
  };
}

/**
 * Who can think for this tab: the same three providers a real computer offers,
 * in the same shape — Anthropic with an account already there, the other two
 * waiting. The numbers are invented, but the states are the real states: what
 * "connected" looks like against "not yet", and how a chosen model reads when
 * it is the only thing wearing the accent.
 */
const PREVIEW_CONNECTION: ConnectionState = {
  providers: [
    {
      providerId: 'anthropic',
      name: 'Anthropic',
      methods: ['oauth', 'api-key'],
      oauthLabel: 'Sign in with Claude Pro or Max',
      apiKeyLabel: 'Anthropic API key',
      connected: true,
      available: true,
      subscription: false,
      models: [
        { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', available: true, rates: { input: 3, output: 15 }, contextWindow: 1000000, thinking: ['off', 'minimal', 'low', 'medium', 'high'] },
        { id: 'claude-opus-4-5', label: 'Claude Opus 4.5', available: true, rates: { input: 5, output: 25 }, contextWindow: 200000, thinking: ['off', 'minimal', 'low', 'medium', 'high'] },
        { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', available: true, rates: { input: 1, output: 5 }, contextWindow: 200000, thinking: ['off'] },
      ],
    },
    {
      providerId: 'openai-codex',
      name: 'OpenAI Codex',
      methods: ['oauth'],
      oauthLabel: 'Sign in with ChatGPT Plus or Pro',
      apiKeyLabel: null,
      connected: false,
      available: false,
      subscription: false,
      models: [
        { id: 'gpt-5', label: 'GPT-5', available: false, rates: { input: 1.25, output: 10 }, contextWindow: 400000, thinking: ['off', 'low', 'medium', 'high', 'xhigh'] },
        { id: 'gpt-5-mini', label: 'GPT-5 mini', available: false, rates: { input: 0.25, output: 2 }, contextWindow: 400000, thinking: ['off', 'minimal', 'low', 'medium', 'high'] },
      ],
    },
    {
      providerId: 'opencode',
      name: 'OpenCode Zen',
      methods: ['api-key'],
      oauthLabel: null,
      apiKeyLabel: 'OpenCode API key',
      connected: false,
      available: false,
      subscription: false,
      models: [
        { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', available: false, rates: { input: 3, output: 15 }, contextWindow: 1000000, thinking: ['off', 'minimal', 'low', 'medium', 'high'] },
        { id: 'deepseek-v3.1', label: 'DeepSeek V3.1', available: false, rates: { input: 0.435, output: 0.87 }, contextWindow: 1000000, thinking: ['off'] },
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', available: false, rates: { input: 1.25, output: 10 }, contextWindow: 1048576, thinking: ['off', 'low', 'high'] },
      ],
    },
    previewAgent('claude-code', 'Claude Code', true, true),
    previewAgent('codex', 'Codex', true, true),
    previewAgent('opencode', 'OpenCode', true, false),
    previewAgent('gemini', 'Gemini CLI', false, true),
  ],
  chosen: { providerId: 'anthropic', modelId: 'claude-sonnet-4-5' },
  chosenThinking: 'medium',
};

/* -------------------------------------------------------------------------- */
/* The one the app uses                                                        */
/* -------------------------------------------------------------------------- */

function connect(): Bridge {
  const api = typeof window === 'undefined' ? undefined : window.graphe;
  if (api === undefined) return previewBridge();

  return {
    desktop: true,
    pathOf: (file) => api.pathOf(file),
    openProject: (path) => api.openProject(path),
    // The `where` is what names *which conversation* this message belongs to.
    // Dropping it — as a bare `(text, attachments) =>` call but that left them
    // extra and ignored — sent every prompt to whatever the shell happened to
    // have in front, so with two tabs open a message typed into one ran in the
    // other. The where rides through with the options.
    prompt: (text, attachments, options, where) => api.prompt(text, attachments, options, where),
    // Same complaint, same fix: stop must say *which* conversation it is
    // stopping, or press Stop ends the shell's front conversation instead of
    // the one on screen.
    setKeepLogins: (on, where) => api.setKeepLogins(on, where),
    setComputerUse: (use) => api.setComputerUse(use),
    computerStatus: () => api.computerStatus(),
    openComputerSettings: (which) => api.openComputerSettings(which),
    stop: (where) => api.stop(where),
    waitForMe: (on, where) => api.waitForMe(on, where),
    steer: (text, where) => api.steer(text, where),
    answer: (callId, decision, where) => api.answer(callId, decision, where),
    answerAsked: (id, answers, where) => api.answerAsked(id, answers, where),
    chooseFolder: () => api.chooseFolder(),
    recentProjects: () => api.recentProjects(),
    overview: (where) => api.overview(where),
    forgetProject: (path) => api.forgetProject(path),
    versions: (where) => api.versions(where),
    repoLook: (where) => api.repoLook(where),
    repoComment: (number, body, where) => api.repoComment(number, body, where),
    prDiff: (number, where) => api.prDiff(number, where),
    prChecks: (number, where) => api.prChecks(number, where),
    prCheckout: (number, where) => api.prCheckout(number, where),
    prComments: (number, where) => api.prComments(number, where),
    prComment: (number, body, path, line, where) => api.prComment(number, body, path, line, where),
    putBack: (versionId, where) => api.putBack(versionId, where),
    nameVersion: (versionId, name, where) => api.nameVersion(versionId, name, where),
    preferences: () => api.preferences(),
    setShowMe: (on) => api.setShowMe(on),
    keepVersion: (versionId, keep, where) => api.keepVersion(versionId, keep, where),
    setShowFiles: (on) => api.setShowFiles(on),
    setTheme: (theme) => api.setTheme(theme),
    setAppearance: (appearance) => api.setAppearance(appearance),
    ownStyles: () => api.ownStyles(),
    tokensRead: (where) => api.tokensRead(where),
    viewsLook: (where) => api.viewsLook(where),
    viewsNote: (shown, where) => api.viewsNote(shown, where),
    flowList: (where) => api.flowList(where),
    flowSave: (flow, where) => api.flowSave(flow, where),
    flowDelete: (id, where) => api.flowDelete(id, where),
    flowStart: (id, where) => api.flowStart(id, where),
    flowStop: (id, where) => api.flowStop(id, where),
    flowContinue: (id, block, where) => api.flowContinue(id, block, where),
    flowResume: (id, where) => api.flowResume(id, where),
    projectFiles: (where) => api.projectFiles(where),
    fileText: (path, where, expect) => api.fileText(path, where, expect),
    hatches: () => api.hatches(),
    getHelper: (id) => api.getHelper(id),
    openInEditor: (file, where) => api.openInEditor(file, where),
    saveVersion: (name, where) => api.saveVersion(name, where),
    room: (where) => api.room(where),
    tidyNow: (where) => api.tidyNow(where),
    skills: (where) => api.skills(where),
    skillText: (id, where) => api.skillText(id, where),
    openSkillFile: (id, where) => api.openSkillFile(id, where),
    workflows: (where) => api.workflows(where),
    alwaysDoes: (where) => api.alwaysDoes(where),
    alwaysWrite: (rows, where) => api.alwaysWrite(rows, where),
    watchBrowser: (on, where) => api.watchBrowser(on, where),
    onBrowserFrame: (listener) => api.onBrowserFrame(listener),
    branchSwitch: (name, where) => api.branchSwitch(name, where),
    branchCreate: (name, where) => api.branchCreate(name, where),
    fetchOrigin: (where) => api.fetchOrigin(where),
    fastForward: (where) => api.fastForward(where),
    worktreeLand: (where) => api.worktreeLand(where),
    worktreeDrop: (where) => api.worktreeDrop(where),
    checkouts: (where) => api.checkouts(where),
    checkoutFront: (address, where) => api.checkoutFront(address, where),
    checkoutLook: (address, where) => api.checkoutLook(address, where),
    checkoutLand: (address, where) => api.checkoutLand(address, where),
    checkoutPutAway: (address, where) => api.checkoutPutAway(address, where),
    preparePrWorktree: (prNumber, where) => api.preparePrWorktree(prNumber, where),
    openPrReview: (prNumber, where) => api.openPrReview(prNumber, where),
    reviewQueue: (where) => api.reviewQueue(where),
    reviewOpen: (id, where) => api.reviewOpen(id, where),
    reviewChoose: (id, path, choice, where) => api.reviewChoose(id, path, choice, where),
    reviewDecide: (id, verdict, where) => api.reviewDecide(id, verdict, where),
    reviewLand: (id, landing, where) => api.reviewLand(id, landing, where),
    reviewPr: (id, summary, where) => api.reviewPr(id, summary, where),
    conflictLook: (address, path, where) => api.conflictLook(address, path, where),
    conflictSettle: (address, path, text, where) => api.conflictSettle(address, path, text, where),
    buildStart: (source, where) => api.buildStart(source, where),
    buildPlan: (where) => api.buildPlan(where),
    buildAdvance: (op, where) => api.buildAdvance(op, where),
    chooseDocument: (where) => api.chooseDocument(where),
    buildSave: (tasks, where) => api.buildSave(tasks, where),
    buildCancel: (where) => api.buildCancel(where),
    appsHere: () => api.appsHere(),
    setOpensIn: (which, name) => api.setOpensIn(which, name),
    setPreference: (which, value) => api.setPreference(which, value),
    goalLoad: (whereArg) => (api.goalLoad as unknown as (where?: Where) => Promise<Result<import('../work/goal').Goal | null>>)?.(whereArg) ?? Promise.resolve(done(null)),
    goalSave: (goal, whereArg) => (api.goalSave as unknown as (goal: import('../work/goal').Goal, where?: Where) => Promise<Result<null>>)?.(goal, whereArg) ?? Promise.resolve(done(null)),
    goalClear: (whereArg) => (api.goalClear as unknown as (where?: Where) => Promise<Result<null>>)?.(whereArg) ?? Promise.resolve(done(null)),
    goalVerify: (whereArg) => (api.goalVerify as unknown as (where?: Where) => Promise<Result<{ passed: boolean; reason: string }>>)?.(whereArg) ?? Promise.resolve(done({ passed: true, reason: 'No checks.' })),
    stopAsking: (on, where) => api.stopAsking(on, where),
    goAsFarAs: (howFar, where) => api.goAsFarAs(howFar, where),
    setPlanMode: (on, where) => (api.setPlanMode as unknown as (on: boolean, where?: Where) => Promise<Result<boolean>>)?.(on, where) ?? Promise.resolve(done(on)),
    running: (where) => api.running(where),
    runningSaid: (id, where) =>
      (api.runningSaid as unknown as ((id: string, where?: Where) => Promise<Result<string>>) | undefined)?.(id, where) ??
      Promise.resolve(done('')),
    pageSaid: (where) =>
      (api.pageSaid as unknown as ((where?: Where) => Promise<Result<readonly Said[]>>) | undefined)?.(where) ??
      Promise.resolve(done([])),
    stopRunning: (id, where) => api.stopRunning(id, where),
    carried: (where) => api.carried(where),
    trustCarried: (id, trust, where) => api.trustCarried(id, trust, where),
    revealFolder: (where) => api.revealFolder(where),
    show: (at, point, where) => api.show(at, point, where),
    onPointed: (listener) => api.onPointed(listener),
    onPaneKey: (listener) => api.onPaneKey(listener),
    pages: (where) => api.pages(where),
    conversations: (where) => api.conversations(where),
    openConversation: (path, workspace, key, where) =>
      api.openConversation(path, workspace, key, where),
    worktreePlan: (where) => api.worktreePlan(where),
    setupFiles: (where) => api.setupFiles(where),
    setupChoose: (files, where) => api.setupChoose(files, where),
    setupInstall: (where) => api.setupInstall(where),
    setupState: (where) => api.setupState(where),
    terminalOpen: (size, where) => api.terminalOpen(size, where),
    terminalScrollback: (id) => api.terminalScrollback(id),
    terminalWrite: (id, data) => api.terminalWrite(id, data),
    terminalResize: (id, cols, rows) => api.terminalResize(id, cols, rows),
    terminalClose: (id) => api.terminalClose(id),
    terminalList: (where) => api.terminalList(where),
    onTerminalData: (listener) => api.onTerminalData(listener),
    onTerminalExit: (listener) => api.onTerminalExit(listener),
    continueConversation: (source, where) => api.continueConversation(source, where),
    forkConversation: (source, said, where) => api.forkConversation(source, said, where),
    archiveConversation: (id, on, where) => api.archiveConversation(id, on, where),
    relinkConversation: (path, where) =>
      api.relinkConversation?.(path, where) ?? Promise.resolve(previewFail<OpenedProject>()),
    onExtensionAsk: (listener) => api.onExtensionAsk(listener),
    answerExtension: (requestId, answer, where) => api.answerExtension(requestId, answer, where),
    worktreeNew: (wanted, where) => api.worktreeNew(wanted, where),
    deleteConversation: (path, where) =>
      api.deleteConversation?.(path, where) ?? Promise.resolve(done([])),
    // A build whose preload has no store yet keeps the local picture and says
    // so, rather than reporting an empty row that reads as a lost attachment.
    keepAttachments: (files, held) =>
      api.keepAttachments?.(files, held) ??
      Promise.resolve(
        done({
          kept: [],
          refused: [],
          because: 'This build cannot keep attachments yet, so nothing was written down.',
        }),
      ),
    attachmentCopy: (id) => api.attachmentCopy?.(id) ?? Promise.resolve(done(null)),
    trashList: () =>
      api.trashList?.() ??
      Promise.resolve(done({ items: [], rule: 'Nothing in the trash is deleted on its own.' })),
    trashRestore: (name) => api.trashRestore?.(name) ?? Promise.resolve(done(null)),
    trashEmpty: (names) => api.trashEmpty?.(names) ?? Promise.resolve(done([])),
    packages: (term) => api.packages(term),
    addPackage: (id) => api.addPackage(id),
    removePackage: (id) => api.removePackage(id),
    stopPackage: () => api.stopPackage(),
    onWindowState: (listener) => api.onWindowState(listener),
    onShowProgress: (listener) => api.onShowProgress(listener),
    onEvent: (listener) => api.onEvent(listener),
    connection: (fresh, where) => api.connection(fresh, where),
    onConnectionChanged: (listener) => api.onConnectionChanged(listener),
    connect: (providerId, method) => api.connect(providerId, method),
    connectAnswer: (promptId, value) => api.connectAnswer(promptId, value),
    cancelConnect: () => api.cancelConnect(),
    disconnect: (providerId) => api.disconnect(providerId),
    selectModel: (choice, where) => api.selectModel(choice, where),
    selectAdvisor: (choice, where) => api.selectAdvisor(choice, where),
    setAdvisorThinking: (level, where) => api.setAdvisorThinking(level, where),
    setAdvisorGate: (which, on, where) => api.setAdvisorGate(which, on, where),
    setAddons: (choice, where) => api.setAddons(choice, where),
    setThinking: (choice, level, where) => api.setThinking(choice, level, where),
    closeConversation: (where) => api.closeConversation?.(where) ?? Promise.resolve(done(null)),
    pageAt: (address, bounds, again, where) => api.pageAt(address, bounds, again, where),
    pageHidden: (hidden, where) => api.pageHidden(hidden, where),
    spendSplit: (where) => api.spendSplit(where),
    tokenUsage: () => api.tokenUsage(),
    exportSpend: (csv) => api.exportSpend(csv),
    spendLimit: () => api.spendLimit(),
    setSpendLimit: (ceiling) => api.setSpendLimit(ceiling),
    onConnectStep: (listener) => api.onConnectStep(listener),
    discoveredAccounts: () => api.discoveredAccounts(),
    importAccount: (account) => api.importAccount(account),
    openLink: (url) => api.openLink(url),
    connectedLook: (where) => api.connectedLook(where),
    connectedCheck: (name, where) => api.connectedCheck(name, where),
    connectedSave: (tools, where) => api.connectedSave(tools, where),
    changesLook: (where) => api.changesLook(where),
    changesWider: (file, context, where) => api.changesWider(file, context, where),
    changesDrop: (patch, where) => api.changesDrop(patch, where),
    takeBackQueue: (where) => api.takeBackQueue(where),
    away: (where) => api.away(where),
    keepGoing: (text, untilDone, where) => api.keepGoing(text, untilDone, where),
    stopAway: (id, where) => api.stopAway(id, where),
    keepAway: (id, where) => api.keepAway(id, where),
    answerAway: (id, callId, decision, where) => api.answerAway(id, callId, decision, where),
    sayToAway: (id, text, where) => api.sayToAway(id, text, where),
    onAway: (listener) => api.onAway(listener),
    onFlow: (listener) => api.onFlow(listener),
    onBuildPlan: (listener) => api.onBuildPlan(listener),
    onContinuation: (listener) => api.onContinuation(listener),
    onNewerVersion: (listener) => api.onNewerVersion?.(listener) ?? (() => undefined),
    appNotices: () => api.appNotices?.() ?? Promise.resolve(done([])),
    onAppNotice: (listener) => api.onAppNotice?.(listener) ?? (() => undefined),
    continuationStop: (where) => api.continuationStop(where),
    onMenu: (listener) => api.onMenu(listener),
    onEvents: (listener) => api.onEvents(listener),
    diagnostics: () => api.diagnostics(),
    keepCredential: (name, value) => api.keepCredential(name, value),
    credentialsKept: () => api.credentialsKept(),
    appVersion: () => api.appVersion(),
    longJobs: (providerId, modelId) => api.longJobs(providerId, modelId),
    addons: () => api.addons(),
    storage: () => api.storage(),
    clearFolder: (name) => api.clearFolder(name),
    clearFinishedWork: () => api.clearFinishedWork(),
    migration: () => api.migration(),
    migrationCheck: () => api.migrationCheck(),
    showBackups: () => api.showBackups(),
  };
}

/** Read once. Whether there is a shell underneath cannot change while the page
 *  is open, and re-checking on every render would only invite the interface to
 *  behave differently at two moments for no reason. */
export const bridge: Bridge = connect();

// The desktop window hides its title bar, so the layout needs to know to leave
// room for the traffic lights. A stylesheet is the right place for that, and an
// attribute is how a stylesheet finds out.
if (typeof document !== 'undefined' && bridge.desktop) {
  document.documentElement.dataset['shell'] = 'desktop';
}
