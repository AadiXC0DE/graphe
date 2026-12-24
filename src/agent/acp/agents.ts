/** The agents this computer may already have, and how each one is started.
 *
 * Everything particular to one agent is data in this list. No other file may
 * ask which agent it is talking to.
 */

import { whereIs } from '../../platform/program';

export type Command = { command: string; args: readonly string[] };

export type Agent = {
  id: string;
  name: string;
  /** Any one of these on the search path means it is installed. */
  programs: readonly string[];
  /** Null starts the program that was found; a name starts that one instead. */
  through: string | null;
  args: readonly string[];
  /** Null where there is no command for it. */
  signIn: Command | null;
  page: string | null;
  /** Modes that ask before acting, best first. Empty means none is known, and
   *  what it asks about is up to its own settings. */
  asks: readonly string[];
  /** Variables its process must not inherit. */
  without: readonly string[];
};

export type CustomAgent = { name: string; command: string; args: readonly string[] };

export type AgentHere = {
  id: string;
  name: string;
  installed: boolean;
  /** Where the program is, or null when it is not on this computer. */
  program: string | null;
  signIn: Command | null;
  page: string | null;
  /** Whether it can be told to ask first. Without that the Guard only sees
   *  what the agent chooses to ask about. */
  asksFirst: boolean;
  custom: boolean;
};

/** The adapters are pinned: a new one can change what is asked and how. */
const CLAUDE_ADAPTER = '@agentclientprotocol/claude-agent-acp@0.119.2';
const CODEX_ADAPTER = '@agentclientprotocol/codex-acp@2.18.0';

const AGENTS: readonly Agent[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    programs: ['claude'],
    through: 'npx',
    args: ['-y', CLAUDE_ADAPTER],
    signIn: { command: 'claude', args: ['auth', 'login'] },
    page: 'https://claude.com/product/claude-code',
    asks: ['default'],
    // Set when Graphe itself was started from Claude Code, which refuses to nest.
    without: ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'],
  },
  {
    id: 'codex',
    name: 'Codex',
    programs: ['codex'],
    through: 'npx',
    args: ['-y', CODEX_ADAPTER],
    signIn: { command: 'codex', args: ['login'] },
    page: 'https://developers.openai.com/codex/cli',
    // Its default mode approves its own requests, so nothing would reach the Guard.
    asks: ['read-only', 'workspace-write'],
    without: ['INITIAL_AGENT_MODE'],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    programs: ['opencode'],
    through: null,
    args: ['acp'],
    signIn: { command: 'opencode', args: ['auth', 'login'] },
    page: 'https://opencode.ai',
    asks: [],
    without: [],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    programs: ['gemini'],
    through: null,
    args: ['--acp'],
    // Signing in is the first thing it asks when it is opened by hand.
    signIn: { command: 'gemini', args: [] },
    page: 'https://geminicli.com',
    asks: ['default'],
    without: [],
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    programs: ['copilot'],
    through: null,
    args: ['--acp'],
    signIn: { command: 'copilot', args: ['login'] },
    page: 'https://github.com/features/copilot/cli/',
    asks: [],
    without: [],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    programs: ['cursor-agent'],
    through: null,
    args: ['acp'],
    signIn: { command: 'cursor-agent', args: ['login'] },
    page: 'https://cursor.com/docs/cli/acp',
    asks: [],
    without: [],
  },
];

/** An agent somebody added by hand, as the rest of the app holds one. */
export function customAgent(one: CustomAgent): Agent {
  const slug = one.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return {
    id: `custom-${slug === '' ? 'agent' : slug}`,
    name: one.name.trim() === '' ? one.command : one.name.trim(),
    programs: [one.command],
    through: null,
    args: [...one.args],
    signIn: null,
    page: null,
    asks: [],
    without: [],
  };
}

function all(custom: readonly CustomAgent[]): readonly Agent[] {
  return [...AGENTS, ...custom.map(customAgent)];
}

function programOf(agent: Agent, path?: string): string | null {
  for (const name of agent.programs) {
    const found = whereIs(name, path);
    if (found !== null) return found;
  }
  return null;
}

/** Every agent, and whether it is on this computer. Nothing is run. */
export function agentsHere(custom: readonly CustomAgent[] = [], path?: string): readonly AgentHere[] {
  return all(custom).map((agent) => {
    const program = programOf(agent, path);
    return {
      id: agent.id,
      name: agent.name,
      installed: program !== null,
      program,
      signIn: agent.signIn,
      page: agent.page,
      asksFirst: agent.asks.length > 0,
      custom: agent.id.startsWith('custom-'),
    };
  });
}

export function agentById(id: string, custom: readonly CustomAgent[] = []): Agent | null {
  return all(custom).find((one) => one.id === id) ?? null;
}

export type Launch = Command | { missing: string };

/** The program to start, or the name of the one that is not here. */
export function launchOf(agent: Agent, path?: string): Launch {
  const program = programOf(agent, path);
  if (program === null) return { missing: agent.name };
  if (agent.through === null) return { command: program, args: agent.args };
  const through = whereIs(agent.through, path);
  return through === null ? { missing: 'Node.js' } : { command: through, args: agent.args };
}

/** What a model choice calls this agent. Prefixed, because Pi already has
 *  providers of its own named after some of these. */
const PREFIX = 'acp:';

export function providerOf(agent: { id: string }): string {
  return `${PREFIX}${agent.id}`;
}

/** The agent a provider name stands for, or null when it is one of Pi's. */
export function agentIn(providerId: string): string | null {
  return providerId.startsWith(PREFIX) ? providerId.slice(PREFIX.length) : null;
}
