/** Settings as pages you can search, rather than one sheet you scroll.
 *
 * One sheet works while there are eleven things on it. The moment there are
 * forty, the only way anybody finds a preference is to read all of them — and
 * the person who knows exactly what they want reads the most. So every
 * preference is a row that knows which page it lives on and what else somebody
 * might call it, and the same search that answers the sidebar answers the
 * command palette: type "dark" anywhere and the theme is one press away.
 *
 * The ranking is the palette's own, so a word typed here and the same word typed
 * into the palette put the same thing at the top.
 *
 * Pure. Nothing here reads or writes a preference — it says what the
 * preferences are and where they are found.
 */

import { policyWords } from '../agent/pi/extension-policy';
import { matches, type Command } from '../lib/commands';
import { THEME_WORDS } from '../lib/theme';

export type Page =
  | 'appearance'
  | 'behaviour'
  | 'notifications'
  | 'keys'
  | 'models'
  | 'add-ons'
  | 'storage'
  | 'computer'
  | 'privacy'
  | 'advanced'
  /** Reached from the Advanced row rather than the sidebar, because it is one
   *  project's list rather than a preference. */
  | 'always';

/** What kind of control the row is. `goes` opens somewhere else, `press` does
 *  something once, `text` is a field somebody types into. */
export type RowKind = 'switch' | 'choice' | 'goes' | 'press' | 'text';

export type Row = {
  id: string;
  page: Page;
  name: string;
  /** The sentence under the name. Always says what the setting does, never what
   *  it is called again. */
  note: string;
  kind: RowKind;
  /** What else somebody might type looking for this. Never shown; only
   *  searched. */
  also?: readonly string[];
  /** Its chord, where it has one. */
  keys?: string;
};

/** Appearance is how it looks and Behaviour is how it acts, so the two pages
 *  about the app itself sit together at the top; Notifications is behaviour
 *  while you are looking elsewhere, and follows it. Everything below is
 *  machinery, and Advanced is still the floor. */
export const PAGES: readonly Page[] = [
  'appearance',
  'behaviour',
  'notifications',
  'keys',
  'models',
  'add-ons',
  'storage',
  'computer',
  'privacy',
  'advanced',
];

export const pageWords: Record<Page, { name: string; note: string }> = {
  appearance: {
    name: 'Appearance',
    note: 'Theme, colour, type and spacing.',
  },
  behaviour: {
    name: 'General',
    note: 'Launch, sending, and the apps your projects open in.',
  },
  notifications: {
    name: 'Notifications',
    note: 'How you hear about work when the window is not in front.',
  },
  keys: { name: 'Keyboard', note: 'Every action and its shortcut.' },
  models: { name: 'Models and agents', note: 'What answers you, whose account it uses, and what it cost.' },
  'add-ons': {
    name: 'Add-ons',
    note: 'Skills, connected tools and extensions.',
  },
  storage: { name: 'Storage', note: 'What Graphe keeps on this computer.' },
  computer: {
    name: 'Computer use',
    note: 'Which apps and sites the agent may use.',
  },
  privacy: {
    name: 'Privacy',
    note: 'What the browser keeps, and what you send with a bug report.',
  },
  advanced: {
    name: 'Advanced',
    note: 'Commands a project runs by itself.',
  },
  always: { name: 'Hooks', note: 'Commands that run without being asked, and when.' },
};

/* -------------------------------------------------------------------------- */
/* The answers two of the behaviour rows offer                                 */
/* -------------------------------------------------------------------------- */

/** Where a launch lands. */
export type OpenTo = 'last' | 'list';

export const OPEN_TO: readonly { id: OpenTo; says: string }[] = [
  { id: 'last', says: 'Last project' },
  { id: 'list', says: 'Project list' },
];

/** Nothing chosen means the list. A launch that jumps straight into the folder
 *  it happened to be in last is a launch that has decided for you, and the one
 *  screen where the app says what it is goes past too fast to read. */
export function asOpenTo(raw: unknown): OpenTo {
  return raw === 'last' ? 'last' : 'list';
}

/** How the shelf comes back at launch. */
export type ShelfAtLaunch = 'remembered' | 'open' | 'closed';

export const SHELF_AT_LAUNCH: readonly { id: ShelfAtLaunch; says: string }[] = [
  { id: 'remembered', says: 'As it was' },
  { id: 'open', says: 'Open' },
  { id: 'closed', says: 'Closed' },
];

export function asShelfAtLaunch(raw: unknown): ShelfAtLaunch {
  return raw === 'open' || raw === 'closed' ? raw : 'remembered';
}

/** What the Reply language field shows while nobody has asked for one. */
export const SAME_LANGUAGE = 'Same as the request';

export const settingsWords = {
  title: 'Settings',
  search: 'Search settings',
  results: 'Results',
  nothing: 'No setting matches that.',
  /** Under a result found from another page, so nobody wonders where it came
   *  from. */
  on: (page: Page): string => pageWords[page].name,
} as const;

/**
 * Every preference, in the order its page draws it.
 *
 * The rows are the ones the sheet has today, sorted onto the pages a person
 * would look on, plus the chords the technical half of the audience goes
 * hunting for.
 */
export const ROWS: readonly Row[] = [
  /* ------------------------------------------------------------ appearance */
  {
    id: 'theme',
    page: 'appearance',
    name: THEME_WORDS.name,
    note: THEME_WORDS.note,
    kind: 'choice',
    also: ['colour', 'color', 'dark', 'light', 'appearance', 'palette', 'finish', 'preset', 'glass'],
  },
  {
    id: 'show-me',
    page: 'appearance',
    name: 'Technical details',
    note: 'Show the command, path and model behind each step.',
    kind: 'switch',
    also: ['technical', 'commands', 'paths', 'developer', 'show me'],
  },

  /* ------------------------------------------------------------- behaviour */
  {
    id: 'open-to',
    page: 'behaviour',
    name: 'When Graphe opens',
    note: 'Open the last project, or the list of all of them.',
    kind: 'choice',
    also: ['startup', 'launch', 'start', 'last project', 'reopen'],
  },
  {
    id: 'shelf-at-launch',
    page: 'behaviour',
    name: 'Sidebar at launch',
    note: 'Open, closed, or as it was when you quit.',
    kind: 'choice',
    also: ['startup', 'launch', 'shelf', 'sidebar', 'panel'],
    keys: 'mod+b',
  },
  {
    id: 'send-with',
    page: 'behaviour',
    name: 'Send with',
    note: 'The other one starts a new line.',
    kind: 'choice',
    also: ['enter', 'return', 'newline', 'composer', 'submit'],
  },
  {
    id: 'name-conversations',
    page: 'behaviour',
    name: 'Name conversations automatically',
    note: 'Use the first message for the conversation and its branch.',
    kind: 'switch',
    also: ['title', 'name', 'rename', 'automatic'],
  },
  {
    id: 'snap-before-apply',
    page: 'behaviour',
    name: 'Snapshot before landing',
    note: 'Save a version of your folder before a worktree lands in it.',
    kind: 'switch',
    also: ['version', 'snapshot', 'undo', 'backup', 'revert'],
  },
  {
    id: 'editor',
    page: 'behaviour',
    name: 'Editor',
    note: 'Used by Open in editor.',
    kind: 'choice',
    also: ['vscode', 'code', 'ide', 'zed', 'cursor', 'open in'],
  },
  {
    id: 'terminal',
    page: 'behaviour',
    name: 'Terminal',
    note: 'Used by Open in terminal.',
    kind: 'choice',
    also: ['iterm', 'warp', 'ghostty', 'shell', 'console', 'open in'],
  },
  {
    id: 'new-model',
    page: 'behaviour',
    name: 'Default model',
    note: 'What a new project starts on.',
    kind: 'choice',
    also: ['llm', 'default', 'new project', 'opus', 'sonnet', 'haiku'],
  },
  {
    id: 'reply-language',
    page: 'behaviour',
    name: 'Reply language',
    note: 'Leave empty to match the language of each message.',
    kind: 'text',
    also: ['language', 'locale', 'translate', 'english', 'french'],
  },

  /* --------------------------------------------------------- notifications */
  {
    id: 'when-finished',
    page: 'notifications',
    name: 'When a run finishes',
    note: 'Only while the window is not in front.',
    kind: 'choice',
    also: ['notification', 'alert', 'dock', 'taskbar', 'bounce', 'finished', 'done'],
  },
  {
    id: 'when-needed',
    page: 'notifications',
    name: 'When a run needs an answer',
    note: 'Always, because the run waits until you reply.',
    kind: 'choice',
    also: ['notification', 'alert', 'dock', 'taskbar', 'bounce', 'question', 'waiting'],
  },
  {
    id: 'notify-sound',
    page: 'notifications',
    name: 'Play a sound',
    note: 'With each notification.',
    kind: 'switch',
    also: ['sound', 'noise', 'chime', 'beep', 'audio'],
  },
  {
    id: 'badge-dock',
    page: 'notifications',
    name: 'Count on the app icon',
    note: 'How many finished changes are waiting for review.',
    kind: 'switch',
    also: ['badge', 'dock', 'taskbar', 'count', 'review', 'icon', 'waiting'],
  },

  /* ------------------------------------------------------------------ keys */
  {
    id: 'shortcuts',
    page: 'keys',
    name: 'Keyboard shortcuts',
    note: 'Change any of them, or add one where there is none.',
    kind: 'goes',
    also: ['chords', 'bindings', 'hotkeys', 'keys', 'shortcut'],
  },
  {
    id: 'palette',
    page: 'keys',
    name: 'Command palette',
    note: 'Find and run any action by name.',
    kind: 'press',
    also: ['search', 'run a command', 'quick open'],
    keys: 'mod+k',
  },

  /* ---------------------------------------------------------------- models */
  {
    id: 'model',
    page: 'models',
    name: 'Model or agent',
    note: 'What this project talks to, and what it falls back to when that is busy.',
    kind: 'choice',
    also: ['llm', 'opus', 'sonnet', 'haiku', 'provider', 'pi'],
  },
  {
    id: 'accounts',
    page: 'models',
    name: 'Accounts and keys',
    note: 'Sign in to a provider or paste an API key. Keys stay on this computer.',
    kind: 'goes',
    also: ['api key', 'sign in', 'token', 'anthropic', 'openai', 'billing', 'login'],
  },
  {
    id: 'custom-agents',
    page: 'models',
    name: 'Your own agents',
    note: 'Any command that speaks the Agent Client Protocol.',
    kind: 'text',
    also: ['acp', 'claude code', 'codex', 'gemini', 'opencode', 'custom agent', 'command'],
  },
  {
    id: 'usage',
    page: 'models',
    name: 'Usage',
    note: 'Tokens and spend, by project and by model.',
    kind: 'goes',
    also: ['spend', 'cost', 'tokens', 'usage', 'billing'],
  },

  /* --------------------------------------------------------------- add-ons */
  {
    id: 'addons',
    page: 'add-ons',
    /* Short on purpose. The palette scores a name by the letters in it, and a
       long one answers to words nobody meant by it. */
    name: 'Add-ons that start turns',
    note: policyWords.note,
    kind: 'choice',
    also: ['hooks', 'turns', 'extensions', 'orchestrating', 'policy'],
  },
  {
    id: 'skills',
    page: 'add-ons',
    name: 'Skills',
    note: 'Instructions you can add to a message with @.',
    kind: 'goes',
    also: ['craft', 'prompts', 'abilities'],
  },
  {
    id: 'connected',
    page: 'add-ons',
    name: 'Connected tools',
    note: 'Design files, databases and services this project can reach over MCP.',
    kind: 'goes',
    also: ['figma', 'database', 'mcp', 'connections', 'services', 'integrations'],
  },
  {
    id: 'add-more',
    page: 'add-ons',
    name: 'Browse add-ons',
    note: 'Find and install extensions, skills and tools.',
    kind: 'goes',
    also: ['packages', 'extensions', 'install', 'marketplace', 'catalogue'],
  },

  /* --------------------------------------------------------------- storage */
  {
    id: 'folders',
    page: 'storage',
    name: 'Disk use',
    note: 'Scratch files and logs can be cleared here. Worktrees may hold work, so Clear finished work handles those.',
    kind: 'choice',
    also: ['disk', 'space', 'size', 'gb', 'worktrees', 'copies', 'scratch', 'logs'],
  },
  {
    id: 'trash',
    page: 'storage',
    name: 'Deleted conversations',
    note: 'Restore one, or delete it for good.',
    kind: 'choice',
    also: ['trash', 'delete', 'deleted', 'restore', 'put back', 'recover', 'empty', 'bin'],
  },
  {
    id: 'moved',
    page: 'storage',
    name: 'Chats from an older version',
    note: 'What was moved, and where the backups are.',
    kind: 'choice',
    also: ['migration', 'migrated', 'moved', 'backup', 'backups', 'rollback', 'older', 'upgrade', 'restore'],
  },
  {
    id: 'storage',
    page: 'storage',
    name: 'Clear finished work',
    note: 'Worktrees that already landed and old transcripts. Work that has not landed is never cleared.',
    kind: 'press',
    also: ['disk', 'space', 'room', 'clean up', 'cache'],
  },
  {
    id: 'folder',
    page: 'storage',
    name: 'App folder',
    note: 'Open the folder Graphe keeps its files in.',
    kind: 'goes',
    also: ['finder', 'directory', 'path', 'where'],
  },

  /* -------------------------------------------------------------- computer */
  {
    id: 'computer-any-app',
    page: 'computer',
    name: 'Any app',
    note: 'Let the agent see and control apps on this computer.',
    kind: 'switch',
    also: ['computer use', 'desktop', 'screen', 'control', 'any app', 'accessibility', 'permissions'],
  },
  {
    id: 'computer-browser',
    page: 'computer',
    name: 'Browser',
    note: 'Let the agent drive the built-in browser.',
    kind: 'switch',
    also: ['computer use', 'browser', 'chrome', 'extension', 'websites', 'sites'],
  },
  {
    id: 'computer-excel',
    page: 'computer',
    name: 'Microsoft Excel',
    note: 'Let the agent work in Excel. There is no add-in to install.',
    kind: 'switch',
    also: ['computer use', 'excel', 'spreadsheet', 'numbers', 'sheets', 'workbook'],
  },
  {
    id: 'computer-locked',
    page: 'computer',
    name: 'While locked',
    note: 'Let background work use this computer when you are away. It never unlocks it.',
    kind: 'switch',
    also: ['computer use', 'locked', 'lock', 'sleep', 'away', 'background'],
  },
  {
    id: 'computer-allowed',
    page: 'computer',
    name: 'Allowed apps',
    note: 'Apps the agent may use without asking each time.',
    kind: 'goes',
    also: ['computer use', 'allowlist', 'allowed', 'trusted', 'always allow', 'approve'],
  },
  {
    id: 'computer-sites',
    page: 'computer',
    name: 'Browser sites',
    note: 'Sites the agent’s browser may open. Empty means any.',
    kind: 'goes',
    also: ['computer use', 'sites', 'allowlist', 'domains', 'hosts', 'manage'],
  },

  /* --------------------------------------------------------------- privacy */
  {
    id: 'keep-logins',
    page: 'privacy',
    name: 'Keep browser sign-ins',
    note: 'The built-in browser stays signed in between visits. Turning this off forgets them.',
    kind: 'switch',
    also: ['cookies', 'session', 'browser', 'sign in'],
  },
  {
    id: 'my-chrome',
    page: 'privacy',
    name: 'Use my Chrome',
    note: 'The agent works in the Chrome you have open, in a tab of its own, signed in as you. Turn on remote debugging at chrome://inspect/#remote-debugging first.',
    kind: 'switch',
    also: ['chrome', 'browser', 'signed in', 'session', 'cdp', 'attach'],
  },
  {
    id: 'diagnostics',
    page: 'privacy',
    name: 'Copy diagnostics',
    note: 'The version, this computer, your add-ons and the end of the log. No conversations and no keys.',
    kind: 'press',
    also: ['bug report', 'logs', 'support', 'version'],
  },

  /* -------------------------------------------------------------- advanced */
  {
    id: 'always',
    page: 'advanced',
    name: 'Hooks',
    note: 'Commands this project runs by itself, such as a formatter after each edit.',
    kind: 'goes',
    also: ['hooks', 'format', 'lint', 'tests', 'automatic'],
  },
];

/** The rows on one page, in the order it draws them. */
export function rowsOn(page: Page): readonly Row[] {
  return ROWS.filter((one) => one.page === page);
}

export function rowAt(id: string): Row | null {
  return ROWS.find((one) => one.id === id) ?? null;
}

/** Everything else a row can be found by, as one field the palette's ranking
 *  can score. The name is scored on its own and always outweighs this.
 *
 *  The note is deliberately not in here. The weakest way the palette matches is
 *  "these letters appear in order", and against a paragraph almost any word
 *  appears in order — so searching the notes would find every row for
 *  everything. That is what `also` is for: the two or three words somebody
 *  would actually type. */
function otherWords(row: Row): string {
  return [pageWords[row.page].name, ...(row.also ?? [])].join(' ');
}

const NOTHING = (): void => undefined;

function asCommand(row: Row): Command {
  return { id: row.id, name: row.name, where: otherWords(row), keys: row.keys, run: NOTHING };
}

/**
 * The rows a typed word means, best first.
 *
 * The palette's own ranking, so the sidebar's search and the palette agree
 * about what "dark" means. Nothing typed is every row, in page order.
 */
export function search(query: string): readonly Row[] {
  const wanted = query.trim();
  if (wanted === '') return ROWS.slice();
  const found = matches(ROWS.map(asCommand), wanted);
  return found.map((one) => rowAt(one.id)).filter((one): one is Row => one !== null);
}

/** Which page to show for what was typed — the page the best answer is on, so
 *  searching never leaves somebody looking at a page with no results on it. */
export function pageFor(query: string): Page | null {
  return search(query)[0]?.page ?? null;
}

/**
 * Every preference as a palette entry.
 *
 * X-05 in one function: the palette is the keyboard path to every setting, and
 * `open` is handed the row so the caller only has to know how to show one.
 */
export function settingsCommands(open: (row: Row) => void): readonly Command[] {
  return ROWS.map((row) => ({
    id: `settings:${row.id}`,
    name: row.name,
    where: `${settingsWords.title} · ${pageWords[row.page].name}`,
    keys: row.keys,
    run: () => open(row),
  }));
}
