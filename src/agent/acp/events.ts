/** What an agent reports, read into the events the window draws and the calls
 *  the Guard judges. Pure: no process, no clock, no disk. */

import type {
  SessionConfigOption,
  SessionModeState,
  SessionUpdate,
  ToolCall as AcpCall,
  ToolCallContent,
  ToolCallUpdate,
} from '@agentclientprotocol/sdk';

import type { ThinkingLevel } from '../../lib/ipc';
import type { AddonCommand } from '../pi/commands';
import type { AgentEvent, ImageCard, ToolCall } from '../types';

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown): Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {};
}

function textAt(source: Fields, ...keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* One call, as it stands                                                      */
/* -------------------------------------------------------------------------- */

/** Everything said about one call so far. An update replaces what it names. */
export type CallState = {
  id: string;
  title: string;
  name: string | null;
  kind: string;
  status: string;
  raw: Fields;
  output: unknown;
  content: readonly ToolCallContent[];
  places: readonly string[];
};

export function merged(before: CallState | undefined, said: ToolCallUpdate | AcpCall): CallState {
  // Some put the tool's name in a corner of their own rather than in `name`.
  const called = Object.values(fieldsOf(said._meta))
    .map((corner) => textAt(fieldsOf(corner), 'toolName'))
    .find((one) => one !== null);
  return {
    id: said.toolCallId,
    title: said.title ?? before?.title ?? '',
    name: said.name ?? called ?? before?.name ?? null,
    kind: said.kind ?? before?.kind ?? 'other',
    status: said.status ?? before?.status ?? 'pending',
    raw: said.rawInput == null ? (before?.raw ?? {}) : fieldsOf(said.rawInput),
    output: said.rawOutput ?? before?.output,
    content: said.content ?? before?.content ?? [],
    places: said.locations?.map((one) => one.path) ?? before?.places ?? [],
  };
}

const PATHS = ['file_path', 'path', 'filePath', 'notebook_path', 'abs_path'] as const;

type Change = { path: string; oldText: string; newText: string; whole: boolean };

function changesIn(state: CallState): readonly Change[] {
  const shown = state.content.flatMap((one) =>
    one.type === 'diff'
      ? [{ path: one.path, oldText: one.oldText ?? '', newText: one.newText, whole: one.oldText == null }]
      : [],
  );
  if (shown.length > 0) return shown;
  const path = textAt(state.raw, ...PATHS);
  if (path === null) return [];
  const after = state.raw['new_string'] ?? state.raw['newString'] ?? state.raw['newText'];
  if (typeof after === 'string') {
    const before = state.raw['old_string'] ?? state.raw['oldString'] ?? state.raw['oldText'];
    return [{ path, oldText: typeof before === 'string' ? before : '', newText: after, whole: false }];
  }
  const content = state.raw['content'];
  return typeof content === 'string' ? [{ path, oldText: '', newText: content, whole: true }] : [];
}

function pathsIn(state: CallState): readonly string[] {
  const named = textAt(state.raw, ...PATHS);
  const all = [
    ...(named === null ? [] : [named]),
    ...changesIn(state).map((one) => one.path),
    ...state.places,
  ];
  return [...new Set(all)];
}

const WINDOWS_SHELL =
  /^(?:"[^"]*(?:pwsh|powershell|cmd)(?:\.exe)?"|\S*(?:pwsh|powershell|cmd)(?:\.exe)?)\s+(?:-(?:NoProfile|NoLogo|NonInteractive)\s+|\/[dsq]\s+)*(?:-Command|-c|\/c)\s+([\s\S]+)$/i;
const POSIX_SHELL = /^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+'([^']*)'$/;
/** Programs that mean the same in every shell, with nothing a shell expands. */
const SAME_ANYWHERE = /^(?:npm|npx|pnpm|yarn|bun|node|git|tsc|vitest|python3?|cargo|go)(?: [\w\s./:@=,-]*)?$/;

export type Line = {
  command: string;
  /** Written for a shell the Guard cannot read, which is not a POSIX one. */
  foreign: boolean;
};

/** The command without the shell an agent wrapped it in. */
export function unwrapped(command: string): Line {
  const line = command.trim();
  const posix = POSIX_SHELL.exec(line)?.[1];
  if (posix !== undefined) return { command: posix, foreign: false };
  const inner = WINDOWS_SHELL.exec(line)?.[1]?.trim();
  if (inner === undefined) return { command, foreign: false };
  return { command: /^(['"])([\s\S]*)\1$/.exec(inner)?.[2] ?? inner, foreign: true };
}

function lineIn(state: CallState): Line | null {
  const one = state.raw['command'] ?? state.raw['cmd'];
  if (typeof one === 'string' && one.trim() !== '') {
    const line = unwrapped(one);
    return /^(?:pwsh|powershell)$/i.test(state.name ?? '') ? { ...line, foreign: true } : line;
  }
  if (!Array.isArray(one) || !one.every((part) => typeof part === 'string') || one.length === 0) {
    return null;
  }
  const words = one as string[];
  // `sh -c <script>`: the script is the command, already in one piece.
  if (words.length === 3 && /^-l?c$/.test(words[1] ?? '') && /(?:^|\/)(?:ba|z)?sh$/.test(words[0] ?? '')) {
    return { command: words[2] ?? '', foreign: false };
  }
  return unwrapped(
    words.map((word) => (/^[\w./:@=+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)).join(' '),
  );
}

function addressIn(state: CallState): string | null {
  return textAt(state.raw, 'url', 'uri') ?? /https?:\/\/[^\s"'<>]+/.exec(state.title)?.[0] ?? null;
}

function searchedFor(state: CallState): Fields {
  const pattern = textAt(state.raw, 'pattern', 'query', 'regex', 'glob_pattern');
  const path = pathsIn(state)[0];
  return { ...(pattern === null ? {} : { pattern }), ...(path === undefined ? {} : { path }) };
}

function changed(state: CallState): ToolCall | null {
  const paths = pathsIn(state);
  const path = paths[0];
  if (path === undefined) return null;
  const changes = changesIn(state);
  const only = changes[0];
  const more = paths.length > 1 ? { files: paths } : {};
  if (changes.length === 1 && only !== undefined && only.whole) {
    return { id: state.id, name: 'write', input: { path, content: only.newText, ...more } };
  }
  return {
    id: state.id,
    name: 'edit',
    input: {
      path,
      ...more,
      ...(changes.length === 0
        ? {}
        : {
            edits: changes.map(({ oldText, newText, path: where }) => ({
              ...(paths.length > 1 ? { path: where } : {}),
              oldText,
              newText,
            })),
          }),
    },
  };
}

/** The call in the words the window already draws. */
export function drawnCall(state: CallState): ToolCall {
  const { id } = state;
  const line = lineIn(state);
  if (state.kind === 'execute' && line !== null) {
    return { id, name: 'bash', input: { command: line.command } };
  }

  switch (state.kind) {
    case 'execute':
      return { id, name: 'bash', input: { command: state.title.replace(/^`([\s\S]*)`$/, '$1') } };
    case 'edit':
    case 'move':
      return changed(state) ?? { id, name: 'edit', input: {} };
    case 'delete': {
      const paths = pathsIn(state);
      return {
        id,
        name: 'delete',
        input: { ...(paths[0] === undefined ? {} : { path: paths[0] }), ...(paths.length > 1 ? { files: paths } : {}) },
      };
    }
    case 'read': {
      const path = pathsIn(state)[0];
      return { id, name: 'read', input: path === undefined ? {} : { path } };
    }
    case 'search':
      return { id, name: 'search', input: { ...searchedFor(state) } };
    case 'fetch': {
      const url = addressIn(state);
      const query = textAt(state.raw, 'query');
      if (url === null && query !== null) return { id, name: 'websearch', input: { query } };
      return { id, name: 'fetch', input: url === null ? {} : { url } };
    }
    default: {
      const task = textAt(state.raw, 'prompt', 'description');
      if (state.kind === 'think' && task !== null) return { id, name: 'task', input: { task } };
      const connected = /^mcp__(.+?)__(.+)$/.exec(state.name ?? '');
      if (connected !== null) {
        return { id, name: 'mcp', input: { server: connected[1], tool: connected[2] } };
      }
      return { id, name: state.name ?? (state.title === '' ? state.kind : state.title), input: { ...state.raw } };
    }
  }
}

/**
 * The call the Guard judges, for a permission the agent asked for.
 *
 * Evidence before labels: a command is a command whatever kind it was given,
 * and a title is the agent's description, never the thing itself. What cannot
 * be seen is handed over as something the Guard asks about.
 */
export function guardedCall(state: CallState): ToolCall {
  const { id } = state;
  const line = lineIn(state);
  const cwd = textAt(state.raw, 'cwd');
  const url = textAt(state.raw, 'url');
  // A command with no command in it: always a question, on every rung that
  // asks about commands.
  const unseen: ToolCall = { id, name: 'bash', input: { description: state.title } };

  // More reach than the sandbox gives, which the command alone does not show.
  if (state.raw['additionalPermissions'] != null) return unseen;
  if (line !== null) {
    const about = { command: line.command, ...(cwd === null ? {} : { cwd }) };
    if (url !== null) return { id, name: 'fetch', input: { url, ...about } };
    if (line.foreign && !SAME_ANYWHERE.test(line.command)) return unseen;
    return { id, name: 'bash', input: about };
  }
  if (state.kind === 'execute') return unseen;

  if (state.kind === 'edit' || state.kind === 'move' || changesIn(state).length > 0) {
    const call = changed(state);
    // Naming no file is a change nobody can picture, which the Guard saves
    // before and asks about under this name.
    if (call === null) return { id, name: 'lsp_rename', input: { description: state.title } };
    const words = changesIn(state).map((one) => one.newText).join('\n');
    return { ...call, input: { ...call.input, content: words } };
  }
  if (state.kind === 'delete') {
    return pathsIn(state).length === 0
      ? { id, name: 'lsp_rename', input: { description: state.title } }
      : { id, name: 'delete', input: { files: pathsIn(state) } };
  }
  if (state.kind === 'read' && pathsIn(state).length > 0) {
    return { id, name: 'read', input: { paths: pathsIn(state) } };
  }
  if (state.kind === 'search') {
    return { id, name: 'search', input: { ...searchedFor(state), paths: pathsIn(state) } };
  }
  if (state.kind === 'fetch') return drawnCall(state);

  // Its own name is not used: some names are Graphe's, and those are silent.
  return { id, name: 'agent_tool', input: { tool: state.name ?? state.title, description: state.title } };
}

/** The plan an agent wants a yes to, when that is what this call is. */
export function proposedPlan(state: CallState): string | null {
  return state.kind === 'switch_mode' ? textAt(state.raw, 'plan') : null;
}

export type Outcome = { ok: boolean; text: string; pictures: readonly ImageCard[] };

export function outcomeOf(state: CallState): Outcome {
  let text = '';
  const pictures: ImageCard[] = [];
  for (const one of state.content) {
    if (one.type !== 'content') continue;
    if (one.content.type === 'text') text += text === '' ? one.content.text : `\n${one.content.text}`;
    if (one.content.type === 'image') {
      pictures.push({ bytes: one.content.data, mimeType: one.content.mimeType });
    }
  }
  if (text === '') {
    const said = fieldsOf(state.output);
    text =
      typeof state.output === 'string'
        ? state.output
        : (textAt(said, 'output', 'formatted_output', 'stdout', 'content', 'error', 'message') ?? '');
  }
  return { ok: state.status !== 'failed', text, pictures };
}

/* -------------------------------------------------------------------------- */
/* The stream                                                                  */
/* -------------------------------------------------------------------------- */

export type Hearing = {
  calls: ReadonlyMap<string, CallState>;
  /** Calls already announced, and calls already over. */
  begun: ReadonlySet<string>;
  over: ReadonlySet<string>;
  speaking: boolean;
  message: string | null;
};

export const NOTHING_HEARD: Hearing = {
  calls: new Map(),
  begun: new Set(),
  over: new Set(),
  speaking: false,
  message: null,
};

export type Heard = { now: Hearing; events: readonly AgentEvent[] };

/** Whether there is enough of a call to say what it is. Some agents announce
 *  one before they have written what it will do. */
function ready(state: CallState): boolean {
  return state.status !== 'pending' || Object.keys(state.raw).length > 0;
}

const ENDED: ReadonlySet<string> = new Set(['completed', 'failed']);

/** One update from the agent, as the events it stands for. */
export function hear(before: Hearing, update: SessionUpdate): Heard {
  switch (update.sessionUpdate) {
    case 'agent_message_chunk': {
      if (update.content.type !== 'text' || update.content.text === '') return { now: before, events: [] };
      const message = update.messageId ?? null;
      const another = before.speaking && message !== null && before.message !== null && message !== before.message;
      return {
        now: { ...before, speaking: true, message: message ?? before.message },
        events: [
          ...(another ? [{ type: 'message-end' as const }] : []),
          { type: 'message-delta', text: update.content.text },
        ],
      };
    }

    case 'tool_call':
    case 'tool_call_update':
      return heardCall(before, update);

    case 'compaction_update':
      if (update.status === 'in_progress') return { now: before, events: [{ type: 'tidying' }] };
      return { now: before, events: [{ type: 'tidied', ok: update.status === 'completed' }] };

    case 'notice':
      return {
        now: before,
        events: [
          {
            type: 'notice',
            what: update.title,
            ...(update.description == null ? {} : { because: update.description }),
          },
        ],
      };

    // Thinking has nowhere to go in the window, and an echo of the person's own
    // words is already there. The rest is read by the functions below.
    default:
      return { now: before, events: [] };
  }
}

function heardCall(before: Hearing, update: ToolCallUpdate | AcpCall): Heard {
  const id = update.toolCallId;
  if (before.over.has(id)) return { now: before, events: [] };
  const known = before.calls.get(id);
  const state = merged(known, update);
  const calls = new Map(before.calls).set(id, state);
  const begun = new Set(before.begun);
  const over = new Set(before.over);
  const events: AgentEvent[] = [];

  if (before.speaking && known === undefined) events.push({ type: 'message-end' });
  const speaking = known === undefined ? false : before.speaking;

  if (!begun.has(id) && ready(state)) {
    begun.add(id);
    events.push({ type: 'tool-start', call: drawnCall(state) });
  }
  if (ENDED.has(state.status)) {
    const { ok, text, pictures } = outcomeOf(state);
    const shown = pictures[pictures.length - 1];
    events.push({
      type: 'tool-end',
      id,
      ok,
      ...(ok || text === '' ? {} : { detail: text }),
      ...(ok && shown !== undefined ? { shown } : {}),
    });
    calls.delete(id);
    over.add(id);
  } else if (state.status === 'in_progress' && update.content != null) {
    const { text } = outcomeOf(state);
    if (text.trim() !== '') events.push({ type: 'tool-progress', id, text: text.trim() });
  }
  return { now: { ...before, calls, begun, over, speaking }, events };
}

/* -------------------------------------------------------------------------- */
/* Everything beside the conversation                                          */
/* -------------------------------------------------------------------------- */

export type PlanStep = { text: string; state: 'waiting' | 'going' | 'done' };

/** The agent's own checklist. Null when this update is about something else. */
export function planFrom(update: SessionUpdate): readonly PlanStep[] | null {
  if (update.sessionUpdate !== 'plan') return null;
  return update.entries.map((one) => ({
    text: one.content,
    state: one.status === 'completed' ? 'done' : one.status === 'in_progress' ? 'going' : 'waiting',
  }));
}

export type Usage = { used: number; total: number; cost: { amount: number; currency: string } | null };

export function usageFrom(update: SessionUpdate): Usage | null {
  if (update.sessionUpdate !== 'usage_update') return null;
  return {
    used: update.used,
    total: update.size,
    cost: update.cost == null ? null : { amount: update.cost.amount, currency: update.cost.currency },
  };
}

export function commandsFrom(update: SessionUpdate, from: string): readonly AddonCommand[] | null {
  if (update.sessionUpdate !== 'available_commands_update') return null;
  return update.availableCommands.map(({ name, description }) => ({ name, description, from }));
}

export type Option = { id: string; name: string; description: string | null };
/** One thing the agent lets somebody choose. `config` is null for an agent that
 *  only has modes, which are changed by a request of their own. */
export type Pick = { config: string | null; now: string; options: readonly Option[] };
export type Choices = {
  model: Pick | null;
  thinking: Pick | null;
  mode: Pick | null;
  /** The choice that holds planning, and what it goes back to. */
  plan: { pick: Pick; on: string } | null;
};

export const NO_CHOICES: Choices = { model: null, thinking: null, mode: null, plan: null };

const PLANS = /^plan$/i;

export function choicesFrom(said: {
  modes?: SessionModeState | null;
  configOptions?: readonly SessionConfigOption[] | null;
}): Choices {
  const picks = (said.configOptions ?? []).flatMap((one): { category: string; pick: Pick }[] => {
    if (one.type !== 'select') return [];
    const options = one.options.flatMap((entry) => ('options' in entry ? entry.options : [entry]));
    return [
      {
        category: one.category ?? '',
        pick: {
          config: one.id,
          now: one.currentValue,
          options: options.map(({ value, name, description }) => ({
            id: value,
            name,
            description: description ?? null,
          })),
        },
      },
    ];
  });
  const of = (...wanted: readonly string[]): Pick | null =>
    picks.find((one) => wanted.includes(one.category))?.pick ?? null;
  const modes: Pick | null =
    said.modes == null
      ? null
      : {
          config: null,
          now: said.modes.currentModeId,
          options: said.modes.availableModes.map(({ id, name, description }) => ({
            id,
            name,
            description: description ?? null,
          })),
        };
  const mode = of('mode') ?? modes;
  const planning = [mode, of('collaboration_mode')].flatMap((pick) => {
    const on = pick?.options.find((one) => PLANS.test(one.id));
    return pick === null || on === undefined ? [] : [{ pick, on: on.id }];
  });
  return {
    model: of('model'),
    thinking: of('thought_level', 'thinking'),
    mode,
    plan: planning[0] ?? null,
  };
}

/** The same choices after the agent says it changed mode by itself. */
export function withMode(choices: Choices, id: string): Choices {
  const mode = choices.mode === null ? null : { ...choices.mode, now: id };
  const plan = choices.plan;
  return {
    ...choices,
    mode,
    plan: plan !== null && mode !== null && plan.pick === choices.mode ? { ...plan, pick: mode } : plan,
  };
}

/** The same choices after the agent sends its options again. Modes that are not
 *  one of them are not in that list, and still stand. */
export function withOptions(
  choices: Choices,
  configOptions: readonly SessionConfigOption[] | null | undefined,
): Choices {
  const next = choicesFrom({ configOptions });
  if (next.mode !== null || choices.mode === null) return next;
  return { ...next, mode: choices.mode, plan: next.plan ?? choices.plan };
}

const LEVELS: Readonly<Record<string, ThinkingLevel>> = {
  off: 'off',
  none: 'off',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
};

/** A level the agent offers, in Graphe's own words, or null for one it has no
 *  word for. */
export function levelOf(option: string): ThinkingLevel | null {
  return LEVELS[option.toLowerCase().replace(/[^a-z]/g, '')] ?? null;
}
