/** Another agent's conversation, kept in Pi's own session file.
 *
 * The shelf, the replay, a rename and a fork all read that file, so writing it
 * here is what makes them work for every agent, and what lets one conversation
 * pass between Pi and the others.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import type { SessionManager } from '@earendil-works/pi-coding-agent';

import type { AgentEvent, ImageCard, ToolCall } from '../types';
import { agentIn, providerOf } from '../acp/agents';
import { spokenIn, type Spoken } from '../acp/handover';
import type { CreateSessionOptions } from './adapter';
import { namedAs } from './conversations';
import { cutAfter, eventsFromEntries, momentToReturnTo, momentsFromEntries, type Moment } from './history';
import { mask } from './redact';

/** Which agent is answering, and what it calls its own copy of this. */
const AGENT_ENTRY = 'graphe-agent';
/** Pi's own sentence for a step that was stopped, which the replay looks for. */
const ABORTED = 'Operation aborted';
/** What a tool result is allowed to take up in the file. */
const MOST_RESULT = 50_000;

type Link = {
  agent: string;
  /** Null once the conversation went back to an earlier moment: what the agent
   *  remembers no longer matches what is written here. */
  session: string | null;
  /** The conversation it was made for. A fork is a different one. */
  record: string;
  /** What the agent said its session had cost, the last time it said. */
  cost: number;
};

type Entry = ReturnType<SessionManager['getBranch']>[number];
type Block =
  | { kind: 'text'; text: string }
  | { kind: 'call'; call: ToolCall }
  | { kind: 'person'; text: string; images: readonly ImageCard[] };
type Result = { ok: boolean; text: string; pictures: readonly ImageCard[] };
type Written = Parameters<SessionManager['appendMessage']>[0];
/** What a call was given, which came off a wire and so is JSON already. */
type JsonArguments = Extract<
  Extract<Written, { role: 'assistant' }>['content'][number],
  { type: 'toolCall' }
>['arguments'];

export type TurnEnd = { how: 'finished' | 'stopped' | 'failed'; because?: string };

const NO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function fieldsOf(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function linkIn(entry: unknown): Link | null {
  const source = fieldsOf(entry);
  if (source['type'] !== 'custom' || source['customType'] !== AGENT_ENTRY) return null;
  const { agent, session, record, cost } = fieldsOf(source['data']);
  if (typeof agent !== 'string' || typeof record !== 'string') return null;
  return {
    agent,
    record,
    session: typeof session === 'string' ? session : null,
    cost: typeof cost === 'number' && Number.isFinite(cost) ? cost : 0,
  };
}

/** Who wrote an answer, or null for an entry that is not one. */
function answeredBy(entry: unknown): string | null {
  const message = fieldsOf(fieldsOf(entry)['message']);
  if (message['role'] !== 'assistant') return null;
  return typeof message['provider'] === 'string' ? message['provider'] : '';
}

/** The words of a stretch of the record. A summary Pi wrote stands for what it
 *  shortened, so it is carried rather than skipped. */
function spokenOf(entries: readonly Entry[]): readonly Spoken[] {
  const spoken: Spoken[] = [];
  let run: Entry[] = [];
  const flush = (): void => {
    spoken.push(...spokenIn(eventsFromEntries(run)));
    run = [];
  };
  for (const entry of entries) {
    if (entry.type === 'compaction' || entry.type === 'branch_summary') {
      flush();
      spoken.push({ who: 'notes', text: entry.summary });
    } else run.push(entry);
  }
  flush();
  return spoken;
}

function pictures(images: readonly ImageCard[]): { type: 'image'; data: string; mimeType: string }[] {
  return images.map(({ bytes, mimeType }) => ({ type: 'image', data: bytes, mimeType }));
}

export class AgentRecord {
  /** Waiting to be written, in the order it was said. */
  private blocks: Block[] = [];
  private results = new Map<string, Result>();
  /** The call whose result has not been written yet. A second one waits for
   *  it: a provider reading this back refuses results out of order. */
  private open: ToolCall | null = null;
  private wrote = false;
  private broken = false;

  constructor(
    private readonly manager: SessionManager,
    private readonly reopen: (file: string) => SessionManager,
    private readonly agentId: string,
    private readonly trouble: () => void,
  ) {}

  /** The model named on what is written next. */
  model = '';

  /* -- which agent, and what it already knows ------------------------------ */

  /** The agent's own session, when it is still about this conversation, and
   *  what was said here without it. */
  linked(): { session: string; cost: number; missed: readonly Spoken[] } | null {
    const entries = this.manager.getBranch();
    let link: Link | null = null;
    let from = 0;
    for (let at = entries.length - 1; at >= 0 && link === null; at -= 1) {
      const found = linkIn(entries[at]);
      if (found === null) continue;
      if (found.session === null) return null;
      if (found.agent === this.agentId) {
        link = found;
        from = at + 1;
      }
    }
    if (link?.session == null || link.record !== this.manager.getSessionId()) return null;
    const mine = providerOf({ id: this.agentId });
    for (let at = from; at < entries.length; at += 1) {
      if (answeredBy(entries[at]) === mine) from = at + 1;
    }
    return { session: link.session, cost: link.cost, missed: spokenOf(entries.slice(from)) };
  }

  link(session: string | null, cost: number): void {
    const link: Link = {
      agent: this.agentId,
      session,
      record: this.manager.getSessionId(),
      cost,
    };
    this.keep(() => this.manager.appendCustomEntry(AGENT_ENTRY, link));
  }

  spoken(): readonly Spoken[] {
    return spokenOf(this.manager.buildContextEntries());
  }

  /* -- what is said -------------------------------------------------------- */

  person(text: string, images: readonly ImageCard[] = []): void {
    this.blocks.push({ kind: 'person', text, images });
    this.write();
  }

  text(text: string): void {
    const last = this.blocks[this.blocks.length - 1];
    if (last?.kind === 'text') last.text += text;
    else this.blocks.push({ kind: 'text', text });
  }

  began(call: ToolCall): void {
    this.blocks.push({ kind: 'call', call });
    this.write();
  }

  ended(id: string, result: Result): void {
    this.results.set(id, result);
    this.write();
  }

  /** The turn is over. Always leaves an answer behind, because Pi writes
   *  nothing to disk until there is one. */
  finish(end: TurnEnd): void {
    const aborted = { ok: false, text: ABORTED, pictures: [] };
    if (this.open !== null && !this.results.has(this.open.id)) this.results.set(this.open.id, aborted);
    for (const block of this.blocks) {
      if (block.kind === 'call' && !this.results.has(block.call.id)) this.results.set(block.call.id, aborted);
    }
    this.write();
    const words = this.blocks.flatMap((one) => (one.kind === 'text' ? [one.text] : [])).join('');
    if (words !== '' || end.how !== 'finished' || !this.wrote) {
      const how = end.how === 'finished' ? 'stop' : end.how === 'stopped' ? 'aborted' : 'error';
      this.answer(words === '' ? [] : [{ type: 'text', text: words }], how, end.because);
    }
    this.blocks = [];
    this.results.clear();
    this.open = null;
    this.wrote = false;
  }

  private write(): void {
    for (;;) {
      if (this.open !== null) {
        const result = this.results.get(this.open.id);
        if (result === undefined) return;
        this.results.delete(this.open.id);
        const { id, name } = this.open;
        const text = mask(result.text.slice(0, MOST_RESULT));
        this.append({
          role: 'toolResult',
          toolCallId: id,
          toolName: name,
          content: [
            ...(text === '' ? [] : [{ type: 'text' as const, text }]),
            ...pictures(result.pictures),
          ],
          isError: !result.ok,
          timestamp: Date.now(),
        });
        this.open = null;
      }
      const at = this.blocks.findIndex((one) => one.kind !== 'text');
      const next = this.blocks[at];
      if (next === undefined || next.kind === 'text') return;
      const before = this.blocks.slice(0, at).flatMap((one) => (one.kind === 'text' ? [one.text] : []));
      this.blocks.splice(0, at + 1);
      const said = before.map((text) => ({ type: 'text' as const, text }));
      if (next.kind === 'person') {
        if (said.length > 0) this.answer(said, 'stop');
        this.append({
          role: 'user',
          content: [{ type: 'text', text: next.text }, ...pictures(next.images)],
          timestamp: Date.now(),
        });
        continue;
      }
      const { id, name, input } = next.call;
      this.answer([...said, { type: 'toolCall', id, name, arguments: input as JsonArguments }], 'toolUse');
      this.open = next.call;
    }
  }

  private answer(
    content: Extract<Written, { role: 'assistant' }>['content'],
    stopReason: 'stop' | 'toolUse' | 'aborted' | 'error',
    because?: string,
  ): void {
    this.wrote = true;
    this.append({
      role: 'assistant',
      content,
      api: 'acp',
      provider: providerOf({ id: this.agentId }),
      model: this.model === '' ? this.agentId : this.model,
      usage: NO_USAGE,
      stopReason,
      ...(because === undefined ? {} : { errorMessage: because }),
      timestamp: Date.now(),
    });
  }

  private append(message: Written): void {
    this.keep(() => this.manager.appendMessage(message));
  }

  /** A disk that will not take it is said once and does not end the turn. */
  private keep(write: () => unknown): void {
    try {
      write();
    } catch {
      if (!this.broken) this.trouble();
      this.broken = true;
    }
  }

  /* -- the conversation, as the window reaches it --------------------------- */

  get file(): string | null {
    return this.manager.getSessionFile() ?? null;
  }

  get history(): readonly AgentEvent[] {
    return eventsFromEntries(this.manager.buildContextEntries());
  }

  get name(): string | null {
    return namedAs(this.manager.getSessionName());
  }

  rename(name: string): boolean {
    const kept = namedAs(name);
    if (kept === null) return false;
    this.keep(() => this.manager.appendSessionInfo(kept));
    return true;
  }

  get moments(): readonly Moment[] {
    return momentsFromEntries(
      this.manager.buildContextEntries(),
      (id) => this.manager.getLabel(id) ?? null,
    );
  }

  mark(id: string, note: string): boolean {
    if (momentToReturnTo(this.moments, id) === null) return false;
    this.keep(() => this.manager.appendLabelChange(id, namedAs(note) ?? undefined));
    return true;
  }

  /** A copy in a file of its own. Made from the file rather than from the
   *  conversation in hand, which Pi would otherwise move onto the copy. */
  forkAfter(said: number): string | null {
    const file = this.file;
    if (file === null) return null;
    try {
      const copy = this.reopen(file);
      const cut = cutAfter(copy.buildContextEntries(), said);
      return cut === null ? null : (copy.createBranchedSession(cut) ?? null);
    } catch {
      return null;
    }
  }

  /** Back to just before one of the things that was said, handing its words
   *  back. The agent has to be told the story again after this. */
  backTo(id: string): string | null {
    const moment = momentToReturnTo(this.moments, id);
    const entry = moment === null ? undefined : this.manager.getEntry(moment.id);
    if (moment === null || entry === undefined) return null;
    if (entry.parentId === null) this.manager.resetLeaf();
    else this.manager.branch(entry.parentId);
    this.link(null, 0);
    return moment.said;
  }
}

/** The folder to open a conversation in when nothing has been said in it yet.
 *  It has a name and no file, and Pi would take the folder the app runs in. */
export function folderIfNew(sessionPath: string, projectRoot: string): string | undefined {
  return existsSync(sessionPath) ? undefined : projectRoot;
}

/** Open the record a conversation is kept in, on the same terms Pi's own
 *  sessions are opened. */
export async function openRecord(
  options: Pick<CreateSessionOptions, 'projectRoot' | 'sessionPath' | 'sessionDir' | 'forkFrom' | 'fresh'>,
  agentId: string,
  trouble: () => void,
): Promise<AgentRecord> {
  const { SessionManager: Pi } = await import('@earendil-works/pi-coding-agent');
  const { projectRoot, sessionPath, sessionDir, forkFrom, fresh } = options;
  const manager =
    forkFrom !== undefined
      ? Pi.forkFrom(forkFrom, projectRoot, sessionDir)
      : sessionPath !== undefined
        ? Pi.open(sessionPath, dirname(sessionPath), folderIfNew(sessionPath, projectRoot))
        : sessionDir === undefined
          ? Pi.inMemory(projectRoot)
          : fresh === true
            ? Pi.create(projectRoot, sessionDir)
            : Pi.continueRecent(projectRoot, sessionDir);
  return new AgentRecord(manager, (file) => Pi.open(file, dirname(file), folderIfNew(file, projectRoot)), agentId, trouble);
}

/** Which agent last answered a saved conversation, or null for Pi and for a
 *  file that cannot be read. */
export async function agentOf(sessionPath: string): Promise<string | null> {
  const text = await readFile(sessionPath, 'utf8').catch(() => '');
  const lines = text.split('\n');
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = lines[at] ?? '';
    if (line.trim() === '') continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const provider = answeredBy(entry);
    if (provider !== null) return agentIn(provider);
    const link = linkIn(entry);
    if (link !== null) return link.agent;
  }
  return null;
}
