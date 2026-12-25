/** The workspace index: which conversation works where, and what it chose. */

import { app } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import type { GrapheSession } from '../../src/agent/pi/adapter';
import type { Opening } from '../../src/agent/pi/conversations';
import { asWorkspaceId, newConversationId } from '../../src/domain/identity';
import type { Checkout } from '../../src/history/checkouts';
import { reopenWorktree, repoKeyOf, sameRepository } from '../../src/history/worktree';
import { writeAtomically } from '../../src/lib/atomic';
import type { ModelChoice, Result, ThinkingLevel, Trouble, Where } from '../../src/lib/ipc';
import type { Workspace } from '../../src/projects/workspaces';
import {
  addConversation,
  addWorkspace,
  attachConversation,
  canonical,
  conversationById,
  emptyIndex,
  ensureProject,
  parseIndex,
  projectAtPath,
  serializeIndex,
  setRepoKey,
  updateConversation,
  verdictOn,
  workspaceAtPath,
  workspaceById,
  workspaceForConversation,
  type WorkspaceIndex,
  type WorkspaceRecord,
} from '../services/workspace-registry';
import { gitRunHereFor } from './git';
import { log } from './log';
import { type Held, named, states } from './projects';
import { done, fail } from './words';

/**
 * The id a conversation is known by for the whole of its life.
 *
 * Minted when the chat is made and kept when it is written down, so a
 * conversation nobody has sent in yet has an identity of its own rather than a
 * name taken from how many chats the process had already made. A counter
 * restarts with the process, so a draft kept under one could resurface in a
 * later launch's new chat; a generated id cannot.
 *
 * The transcript is an attribute of the conversation, not the conversation, so
 * the id does not change when Pi writes one.
 */
function newAddress(): string {
  return newConversationId();
}

/**
 * The id for the conversation a session is, reusing the one already written
 * down for the transcript it holds.
 *
 * A conversation opened again is the conversation already recorded rather than
 * a second row pointing at the same file, so the record is found by the file
 * before an id is made. Found by *either* name it can carry: a profile written
 * before ids existed files a conversation under its transcript, with no
 * `sessionFile` of its own, and resolving only by the field minted a second id
 * for one transcript.
 */
export function addressFor(session: GrapheSession): string {
  const file = session.conversation;
  const known =
    file === null || !workspaceIndexLoaded ? null : conversationById(workspaceIndex, file);
  return known?.conversationId ?? newAddress();
}

/**
 * A checkout row filed under the name a conversation used to be known by.
 *
 * Rows written by an older version are keyed by the Pi transcript, because that
 * is what an address was then. They are moved onto the conversation's own id
 * the first time it is opened, so the row is not orphaned by the change.
 */
export function claimCheckout(held: Held, address: string, session: GrapheSession): void {
  const file = session.conversation;
  if (file === null || file === address) return;
  const row = held.checkouts.get(file) ?? held.checkouts.get(address);
  if (row === undefined) return;
  held.checkouts.delete(file);
  held.checkouts.set(address, row);
}

/**
 * The folder the registry already knows a conversation works in.
 *
 * Read out of the index in memory so a sync caller need not wait for it, and
 * null before it has been read at all. Only ever a workspace of the project the
 * call names: a conversation of another project must not pull this answer into
 * a folder the call never mentioned.
 */
export function recordedFolderNow(open: Workspace<Held>, where: Where): string | null {
  if (where.conversation === undefined || !workspaceIndexLoaded) return null;
  const record = workspaceForConversation(workspaceIndex, where.conversation);
  if (record === null) return null;
  if (record.state === 'deleted' || record.state === 'deleting') return null;
  const project = projectAtPath(workspaceIndex, canonical(open.path));
  return project !== null && project.projectId === record.projectId ? record.cwd : null;
}

/**
 * The project id a folder is filed under, minting the record when this is the
 * first time anybody has asked.
 *
 * Rescued writing is filed under a digest of this rather than the folder's
 * path, because two projects can carry the same name and a shared root is one
 * project's copy written over another's. A project that moves keeps its id, so
 * what somebody has not come back for is still found from where it is now.
 */
export async function projectIdFor(path: string): Promise<string> {
  const index = await loadWorkspaceIndex();
  const ensured = ensureProject(index, path);
  if (ensured.made) {
    workspaceIndex = ensured.index;
    await saveWorkspaceIndex();
  }
  return ensured.project.projectId;
}

/**
 * Where every conversation works, in one file.
 *
 * One index for the whole app rather than one per project: a conversation has to
 * be answerable about its folder before any project is open, and a workspace's
 * identity is only worth having if one writer decides it.
 */
export function workspaceIndexFile(): string {
  return join(app.getPath('userData'), 'workspaces.json');
}

export let workspaceIndex: WorkspaceIndex = emptyIndex();

export function setWorkspaceIndex(next: WorkspaceIndex): void {
  workspaceIndex = next;
}

let workspaceIndexLoaded = false;

/**
 * The profile on disk was written by a newer app than this one.
 *
 * It is read and never written: going back to an older build must not tidy a
 * newer profile away or overwrite it with less than it holds. The shell keeps
 * running without persisting the registry until the newer app is back. See
 * RELEASING.md, "Rolling back".
 */
export let workspaceIndexTooNew = false;

let writingWorkspaceIndex: Promise<void> = Promise.resolve();

/**
 * Read the index once and keep it.
 *
 * A file that cannot be read is moved aside, with the reason in the log, rather
 * than replaced. What is in it is the record of where somebody's work was, and
 * deciding on their behalf what it said is worse than starting empty. A file
 * from a newer app is not moved anywhere: it is left exactly as it is.
 */
export async function loadWorkspaceIndex(): Promise<WorkspaceIndex> {
  if (workspaceIndexLoaded) return workspaceIndex;
  workspaceIndexLoaded = true;
  const file = workspaceIndexFile();
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return workspaceIndex;
  const read = parseIndex(text);
  if (read.problem !== null) {
    const verdict = verdictOn(read);
    if (verdict === 'leave-alone') {
      workspaceIndexTooNew = true;
      log.line('warn', 'workspace index is from a newer app; leaving it as it is', {
        problem: read.problem,
        file,
      });
      return workspaceIndex;
    }
    const kept = `${file}.unreadable-${String(Date.now())}`;
    await rename(file, kept).catch(() => undefined);
    log.line('warn', 'workspace index was unreadable; kept aside', { problem: read.problem, kept });
    return workspaceIndex;
  }
  workspaceIndex = read.index;
  return workspaceIndex;
}

/** Written in the order it was asked for, so two saves cannot interleave and
 *  leave the file holding half of each. Nothing is written at all while the
 *  profile on disk belongs to a newer app. */
export function saveWorkspaceIndex(): Promise<void> {
  if (workspaceIndexTooNew) return Promise.resolve();
  const text = serializeIndex(workspaceIndex);
  // Keep the queue alive after a failed write, while returning that failure to
  // the operation that asked for persistence. Swallowing here made relink,
  // view and conversation updates report success although a restart lost them.
  const write = writingWorkspaceIndex.then(() => writeAtomically(workspaceIndexFile(), text));
  writingWorkspaceIndex = write.catch(() => undefined);
  return write;
}

/**
 * The repository a workspace's folder is, written onto its record.
 *
 * Read when a workspace is made or reopened, which is when the answer can
 * change: a folder replaced by somebody else's repository, a checkout restored
 * from a branch. A record with no key cannot be matched against a folder that
 * has one, so an unfilled record is a gap in every identity check below.
 */
export async function rememberRepo(record: WorkspaceRecord): Promise<WorkspaceRecord> {
  const key = existsSync(record.cwd) ? await repoKeyOf(gitRunHereFor(), record.cwd) : null;
  if (key === null || key === record.repoKey) return record;
  workspaceIndex = setRepoKey(workspaceIndex, record.workspaceId, key, Date.now());
  await saveWorkspaceIndex();
  return workspaceIndex.workspaces[record.workspaceId] ?? record;
}

/** The project's own folder, written down. No git: opening a folder is not an
 *  operation on a repository, and this is what opening one does. */
export async function localWorkspaceFor(
  projectPath: string,
): Promise<{ projectId: string; workspace: WorkspaceRecord }> {
  const index = await loadWorkspaceIndex();
  const ensured = ensureProject(index, projectPath);
  const added = addWorkspace(ensured.index, {
    projectId: ensured.project.projectId,
    path: projectPath,
    kind: 'local',
    managed: false,
    now: Date.now(),
  });
  workspaceIndex = added.index;
  if (ensured.made || added.made) await saveWorkspaceIndex();
  return { projectId: ensured.project.projectId, workspace: await rememberRepo(added.workspace) };
}

/** A checkout this app works in, written down if it is not already known. Used
 *  for a worktree that exists (ours or imported), so a conversation can point at
 *  it without inventing a second record for the same folder. */
export async function worktreeWorkspaceFor(
  projectPath: string,
  folder: string,
  branch: string | null,
  baseSha: string | null,
): Promise<WorkspaceRecord> {
  const index = await loadWorkspaceIndex();
  const ensured = ensureProject(index, projectPath);
  // Read before the record is matched or written: a folder that holds another
  // repository now is a workspace of its own, not the one recorded at this path.
  const repoKey = existsSync(folder) ? await repoKeyOf(gitRunHereFor(), folder) : null;
  const known = workspaceAtPath(ensured.index, ensured.project.projectId, folder, repoKey);
  const added =
    known === null
      ? addWorkspace(ensured.index, {
          projectId: ensured.project.projectId,
          path: folder,
          kind: 'worktree',
          managed: true,
          branch,
          baseSha,
          repoKey,
          now: Date.now(),
        })
      : { index: ensured.index, workspace: known, made: false };
  workspaceIndex = added.index;
  if (ensured.made || added.made) await saveWorkspaceIndex();
  return rememberRepo(added.workspace);
}

/** Remember which workspace a conversation works in. The one line that answers
 *  "which files am I changing" without asking which tab is in front. */
export async function noteConversationWorkspace(
  conversationId: string,
  workspaceId: string,
): Promise<void> {
  await loadWorkspaceIndex();
  const attached = attachConversation(workspaceIndex, conversationId, workspaceId);
  if (attached === workspaceIndex) return;
  workspaceIndex = attached;
  await saveWorkspaceIndex();
}

/** What the registry says about a conversation, or null when it has never been
 *  written down. Null is an answer, not a reason to pick the folder in front. */
export async function recordedWorkspace(conversationId: string): Promise<WorkspaceRecord | null> {
  return workspaceForConversation(await loadWorkspaceIndex(), conversationId);
}

/** The workspace a request named, when it named one. `how` carries it for a New
 *  worktree, which is the only way a chat starts somewhere other than the
 *  project's own folder. */
export async function namedWorkspaceOf(how: Opening): Promise<WorkspaceRecord | null> {
  const id = how.kind === 'fresh' ? how.workspace : undefined;
  if (id === undefined) return null;
  return workspaceById(await loadWorkspaceIndex(), id);
}

/**
 * Write down which workspace a conversation works in, and the transcript it is
 * being written into.
 *
 * One record, under the conversation's own id: the id is minted when the chat
 * is made and the transcript is attached to it, so the record is not a second
 * name for the same conversation and a resume does not make another one.
 */
export async function noteWhereItWorks(
  open: { path: string; held: Held },
  address: string,
  folder: string | null,
  session: GrapheSession,
  lineage: { from: string; kind: 'continue' | 'fork' } | null = null,
): Promise<void> {
  const home =
    folder === null
      ? (await localWorkspaceFor(open.path)).workspace
      : await worktreeWorkspaceFor(
          open.path,
          folder,
          open.held.checkouts.get(address)?.branch ?? null,
          null,
        );
  await loadWorkspaceIndex();
  // The record first, then the transcript: a conversation exists from the
  // moment it starts, so its folder is answerable before Pi has written a word
  // of it.
  const added = addConversation(workspaceIndex, {
    conversationId: address,
    workspaceId: home.workspaceId,
    title: session.name ?? '',
    lineage,
    now: Date.now(),
  });
  workspaceIndex = updateConversation(added.index, address, {
    // The session is intentionally passed explicitly: this function runs
    // before the new address is adopted by `held.sessions`, so looking it up
    // there records a newly-created conversation with no transcript. That
    // loses the stable id on restart and leaves a blank duplicate tab when a
    // saved view is restored.
    sessionFile: session.conversation,
    updatedAt: Date.now(),
    ...(lineage === null ? {} : { lineage }),
  });
  // The folder is the registry's; the note a run leaves behind names it too, so
  // a launch can say which workspace the interrupted turn was in rather than
  // leaving the field null. Told here because this is where the link is written.
  states.inWorkspace(named(address), asWorkspaceId(home.workspaceId));
  await saveWorkspaceIndex();
}

/**
 * A checkout that exists, spread out again if it was put away.
 *
 * A record with no folder on disk and no branch to bring back is a workspace
 * that is gone: the answer is that, and never the project folder, because an
 * agent that thinks it is editing its own copy while it edits somebody's work
 * is the failure this whole file is arranged around.
 */
export async function spreadOutAgain(
  project: string,
  record: WorkspaceRecord,
): Promise<Result<Checkout>> {
  if (existsSync(record.cwd)) {
    // The folder is there, and it has to be the same repository: a folder
    // holding somebody else's project at the path this conversation recorded is
    // not where its work is, and handing it over would edit the wrong files.
    if (!(await sameRepository(gitRunHereFor(), project, record.cwd))) return fail(workspaceGone(record));
    await rememberRepo(record);
    return done({ folder: record.cwd, branch: record.branch ?? '' });
  }
  if (record.branch === null || record.branch === '') return fail(workspaceGone(record));
  const back = await reopenWorktree(gitRunHereFor(), project, record.branch, record.cwd).catch(
    () => null,
  );
  if (back === null || !back.ok) return fail(workspaceGone(record));
  await rememberRepo(record);
  return done({ folder: record.cwd, branch: record.branch });
}

/** Said when a conversation's workspace is not where it was. It is not opened
 *  somewhere else, and this is the sentence that says so. */
function workspaceGone(record: WorkspaceRecord): Trouble {
  return {
    what: 'The folder this conversation was working in is not there any more.',
    because: `It worked in ${record.displayPath}, and that folder is gone or is no longer a checkout of this project. Nothing has been opened in your project folder instead.`,
    actionLabel: 'Got it',
  };
}

/** What a conversation is called on disk. A lane's chat is named by the shell,
 *  because nobody opened it from the window and so nobody else knows its name. */
export async function nameConversation(address: string, name: string): Promise<void> {
  await loadWorkspaceIndex();
  workspaceIndex = updateConversation(workspaceIndex, address, {
    title: name,
    updatedAt: Date.now(),
  });
  await saveWorkspaceIndex();
}

/** Write down where a conversation came from. A link, never a copy. */
export async function rememberLineage(
  address: string,
  lineage: { from: string; kind: 'continue' | 'fork' | 'flow' },
): Promise<void> {
  await loadWorkspaceIndex();
  // One id, because a conversation has one: the record is keyed by it, and the
  // transcript is an attribute of it rather than a second name for it.
  workspaceIndex = updateConversation(workspaceIndex, address, { lineage });
  await saveWorkspaceIndex();
}

/** What one conversation chose for itself, or null while it has chosen nothing. */
export function chosenHere(address: string | null | undefined): ModelChoice | null {
  if (address == null) return null;
  return workspaceIndex.conversations[address]?.overrides.model ?? null;
}

/** Write down what a conversation answers with, so it opens the same way. */
export async function rememberChoice(address: string, model: ModelChoice, thinking: ThinkingLevel): Promise<void> {
  await loadWorkspaceIndex();
  const record = workspaceIndex.conversations[address];
  if (record === undefined) return;
  workspaceIndex = updateConversation(workspaceIndex, address, {
    overrides: { ...record.overrides, model, thinking },
  });
  await saveWorkspaceIndex();
}
