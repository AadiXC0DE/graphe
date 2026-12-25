/** Starting a conversation, and finding the ones a project already has. */

import { app } from 'electron';
import { existsSync } from 'node:fs';
import { basename, sep } from 'node:path';
import {
  type Conversation,
  type GrapheSession,
  listAllConversations,
  readTranscript,
} from '../../src/agent/pi/adapter';
import { type Opening, openingIn } from '../../src/agent/pi/conversations';
import type { AgentEvent } from '../../src/agent/types';
import { reportedState } from '../../src/domain/conversations';
import type { Checkout } from '../../src/history/checkouts';
import { seedFromChoices, seedingNotes, seedWords } from '../../src/history/seeding';
import { Timeline } from '../../src/history/timeline';
import { createWorktree, repoKeyOf } from '../../src/history/worktree';
import { Answered } from '../../src/lib/answered';
import type {
  HowFar,
  ModelChoice,
  OpenedProject,
  Result,
  ThinkingLevel,
  WorkspaceTrouble,
} from '../../src/lib/ipc';
import { keepsLogins } from '../../src/projects/logins';
import { dependenciesNotStarted } from '../../src/projects/setup';
import type { Workspace } from '../../src/projects/workspaces';
import {
  type FolderFacts,
  isUnusable,
  unavailableFor,
  usableWhereRecorded,
} from '../../src/work/recovery';
import { SEVERAL_CHILDREN } from '../childRepos';
import { knownTrouble } from '../plainly';
import { choiceFor, sameRuntime } from '../services/answering';
import {
  canonical,
  conversationById,
  updateConversation,
  workspaceForConversation,
  type WorkspaceRecord,
} from '../services/workspace-registry';
import { figmaCredential, providerAuthPath } from './accounts';
import { askTheWindowFor, cancelAddonAsk } from './addon-asks';
import { answering, thinkingFor } from './answers';
import { keepGoing } from './away';
import {
  dependenciesIn,
  freshCheckout,
  reopenCheckout,
  saveCheckouts,
  sessionsFolder,
  worktreesFolder,
} from './checkouts';
import { continuations } from './continuations';
import { forwardTo, type Speaking } from './forwarding';
import { childRepoNotes, gitRunHereFor, headSha } from './git';
import { cancelThePlan, layOutThePlan, stepMoved } from './plans';
import { computerUseFacts, preferences, preferencesNow, trustsIn } from './preferences';
import {
  conversationAt,
  type Held,
  keepConversation,
  named,
  putDown,
  states,
  tookInterruptedNote,
} from './projects';
import {
  addressFor,
  chosenHere,
  claimCheckout,
  loadWorkspaceIndex,
  localWorkspaceFor,
  namedWorkspaceOf,
  noteConversationWorkspace,
  noteWhereItWorks,
  recordedWorkspace,
  rememberChoice,
  saveWorkspaceIndex,
  setWorkspaceIndex,
  spreadOutAgain,
  workspaceIndex,
  worktreeWorkspaceFor,
} from './registry';
import { noteServers } from './servers';
import { standingBlockFor } from './standing';
import { couldNotUseModel, detailsOf, done, fail, noAccountConnected } from './words';

/**
 * Every saved conversation that belongs to this project.
 *
 * Across all its workspaces, and decided by the registry where the registry
 * knows: Pi's own per-directory listing only ever sees the chats that started
 * in one folder, which left every conversation that worked in a checkout out of
 * the sidebar. A transcript nobody has written down yet falls back to the
 * folder it was started in.
 *
 * A failure to read the list is a failure, not an empty list: "you have no
 * conversations" is the one thing it is not.
 */
export async function conversationsInProject(
  path: string,
): Promise<{ ok: true; value: readonly Conversation[] } | { ok: false; because: string }> {
  const listed = await listAllConversations(sessionsFolder());
  if (!listed.ok) return listed;
  const index = await loadWorkspaceIndex();
  const { projectId } = await localWorkspaceFor(path);
  const root = canonical(path);
  const under = canonical(worktreesFolder(path));
  return {
    ok: true,
    value: listed.value.filter((one) => {
      // What the registry says first: a conversation works in a workspace, and
      // a workspace belongs to a project, however the folder is named.
      const workspace =
        workspaceForConversation(index, one.path) ?? workspaceForConversation(index, one.id);
      if (workspace !== null) return workspace.projectId === projectId;
      // Nothing written down yet: the folder it was started in, so a chat from
      // a checkout still belongs to the project that owns the checkout.
      const cwd = one.cwd === null ? '' : canonical(one.cwd);
      return cwd !== '' && (cwd === root || cwd === under || cwd.startsWith(`${under}${sep}`));
    }).map((one) => {
      // Whether somebody put it away is the registry's to know, not Pi's — and
      // with it the state that leaves the conversation in: put away with
      // nothing running is `archived`, whatever the runtime last said. A turn
      // really going is still going, and says so: the window forgets a
      // conversation the moment its tab goes, so one working behind a closed
      // tab would otherwise read as sitting still.
      const putAway =
        conversationById(index, one.path)?.archived === true ||
        conversationById(index, one.id)?.archived === true;
      // The folder this conversation works in, when the shell can tell which
      // one that is. A row can then say the folder is gone before somebody
      // opens it and finds out, which is what the registry was written for and
      // none of what it was reaching.
      const workspace =
        workspaceForConversation(index, one.path) ?? workspaceForConversation(index, one.id);
      const trouble = workspaceTrouble(workspace);
      // Where it came from, when the shell is the one that made it: a canvas
      // lane's chat is grouped under its canvas rather than among ordinary
      // chats, and nothing else in the window can work that out.
      const lineage =
        conversationById(index, one.path)?.lineage ??
        conversationById(index, one.id)?.lineage ??
        null;
      const address =
        conversationById(index, one.path)?.conversationId ??
        conversationById(index, one.id)?.conversationId ??
        one.path;
      return {
        ...one,
        address,
        archived: putAway,
        state: reportedState(states.stateOf(named(address)), putAway),
        ...(trouble === null ? {} : { workspace: trouble }),
        ...(lineage === null ? {} : { lineage }),
      };
    }),
  };
}

/**
 * Start a conversation in a workspace, as a deliberate act.
 *
 * This is the only path that makes a checkout, and it makes one because somebody
 * asked for one: named base, named folder, and the conversation the window is
 * about to show. Everything it can go wrong at is reported as a failure rather
 * than as a quiet fallback to the person's own files.
 */
export async function startInNewWorktree(
  open: { path: string; held: Held },
  wanted: { base: string | null },
): Promise<Result<Started>> {
  const named = freshCheckout(open.held, open.path);
  const made = await createWorktree(gitRunHereFor(), open.path, named.name, wanted.base === null ? null : { ref: wanted.base }, {
    folder: named.folder,
  });
  if (!made.ok || made.value === null) {
    return fail({
      what: 'I could not make a copy of the project to work in.',
      because: made.ok
        ? 'Git did not answer, so nothing was created and your project is untouched.'
        : made.because,
      actionLabel: 'Got it',
    });
  }
  const baseSha = await headSha(open.path);
  const workspace = await worktreeWorkspaceFor(open.path, made.value.folder, made.value.branch, baseSha);
  const started = await startConversation(open, openingIn(workspace.workspaceId));
  if (!started.ok) {
    // The copy exists and the conversation did not. It is left where it is,
    // empty and named, rather than deleted underneath whoever was watching.
    return started;
  }
  await noteConversationWorkspace(started.value.address, workspace.workspaceId);
  return started;
}

/** The first thing a person asked, from the transcript. Null when the
 *  transcript has no words of theirs in it yet. */
export function firstThingAsked(history: readonly AgentEvent[]): string | null {
  for (const one of history) {
    if (one.type === 'user-said' && one.text.trim() !== '') return one.text;
  }
  return null;
}

/** The last thing the agent said: where the conversation had got to. */
export function lastThingSaid(history: readonly AgentEvent[]): string | null {
  let said: string[] = [];
  for (const one of history) {
    if (one.type === 'user-said') {
      said = [];
      continue;
    }
    if (one.type === 'message-delta') said.push(one.text);
    if (one.type === 'message-end') said = [said.join('')];
  }
  const text = said.join('').trim();
  return text === '' ? null : text;
}

/** A conversation just started, in the shape the window opens one. */
export function openedFrom(open: { path: string; name: string; held: Held }, started: Started): OpenedProject {
  const checkout = open.held.checkouts.get(started.address) ?? null;
  return {
    path: open.path,
    name: open.name,
    history: withNote(started.session.history, started.note),
    conversation: started.session.conversation,
    address: started.address,
    howFar: started.session.howFar,
    ownCopy: checkout !== null,
  };
}

/** A saved transcript may be pressed twice before its first open completes.
 * Serialize that address so two Pi sessions can never append to one file. Fresh
 * conversations are serialized by their press instead: two presses are two tabs,
 * one press sent twice is one conversation. */
const openingConversations = new Map<
  string,
  Promise<Result<{ session: GrapheSession; address: string }>>
>();

/** Every New press the shell has answered lately, by the key it came with. Two
 *  requests for one press would otherwise build two sessions and write two
 *  conversation records for one intention. */
const presses = new Answered<Result<Started>>();

export async function startConversation(
  open: { path: string; held: Held },
  how: Opening,
  keep?: string,
): Promise<Result<Started>> {
  const asked = how.kind === 'carry-on' ? how.path : undefined;
  if (asked === undefined) {
    const pressed = how.kind === 'fresh' ? how.key : undefined;
    if (pressed === undefined) return startConversationUnlocked(open, how, keep);
    // Scoped to the project: a key from the window means one press in one
    // folder, and nothing about it may reach into another project's chats.
    return presses.answering(`${open.path}\u0000${pressed}`, () =>
      startConversationUnlocked(open, how, keep),
    );
  }
  const key = `${open.path}\u0000${asked}`;
  const existing = openingConversations.get(key);
  if (existing !== undefined) return existing;
  const attempt = startConversationUnlocked(open, how, keep).finally(() => {
    if (openingConversations.get(key) === attempt) openingConversations.delete(key);
  });
  openingConversations.set(key, attempt);
  return attempt;
}

/** A conversation now live, and anything the window should say over it once. */
export type Started = { session: GrapheSession; address: string; note?: string };

/** A saved conversation read off disk with no session behind it.
 *
 * This is what "open read-only" is: the words are there and nothing can be
 * asked of them. There is no working directory to run in, so no runtime is
 * built, nothing is resumed and no file is touched — which is the honest answer
 * for a conversation whose folder is gone. */
type ReadOnly = { address: string; conversation: string | null; history: readonly AgentEvent[] };

/** Whether a recorded folder is really this conversation's workspace now.
 *
 * Read rather than assumed, and only when there is a key to compare: a folder
 * holding a different repository at the path this conversation recorded is not
 * where its work is, and handing it over would edit somebody else's project. A
 * record with no key has nothing to compare against, which is not a mismatch. */
async function folderFacts(record: WorkspaceRecord): Promise<FolderFacts> {
  if (!existsSync(record.cwd)) return { present: false, sameRepository: false };
  if (record.repoKey === null) return { present: true, sameRepository: true };
  const here = await repoKeyOf(gitRunHereFor(), record.cwd).catch(() => null);
  return { present: true, sameRepository: here === null || here === record.repoKey };
}

/** What the window is told about a workspace it cannot use, or null when there
 *  is nothing to say. `displayPath` is what the record was written with, which
 *  is what somebody recognises. */
export function workspaceTrouble(record: WorkspaceRecord | null): WorkspaceTrouble | null {
  if (record === null) return null;
  const said = unavailableFor({ state: record.state, folder: record.displayPath });
  if (said === null) return null;
  return {
    folder: said.folder,
    state: record.state === 'recovery-required' ? 'recovery-required' : 'missing',
    because: said.because,
  };
}

/**
 * A conversation whose recorded workspace cannot be used, opened read-only.
 *
 * The plan's rule for this state: where the folder and its branch are both gone
 * there is nothing to reconstruct, so the transcript is read and shown and the
 * window is told why. Deliberately not an error card, and deliberately not a
 * silent fallback into the project folder — either would leave somebody
 * believing they were editing their own copy.
 *
 * Null when there is no record, or the record is usable: both are ordinary
 * opens and go on to build a session.
 */
export async function readOnlyOpening(
  asked: string,
  record: WorkspaceRecord | null,
): Promise<ReadOnly | null> {
  if (record === null || !isUnusable(record.state)) return null;
  if (usableWhereRecorded(record.state, await folderFacts(record))) return null;
  const conversation = conversationById(await loadWorkspaceIndex(), asked);
  const file = conversation?.sessionFile ?? null;
  // The words are the whole of it. A transcript that will not read is still not
  // an error to shout about: there is nothing to show, and the band above says
  // the thing worth acting on, which is where the folder went.
  const history =
    file === null
      ? []
      : await readTranscript(file).then((read) => (read.ok ? read.value : []));
  return { address: conversation?.conversationId ?? asked, conversation: file, history };
}

/**
 * Start a conversation in a project, and put it in front of the others.
 *
 * What `how` means is `openingFor`'s to decide; what this adds is that one
 * already live at that address is handed straight back rather than built again.
 */
async function startConversationUnlocked(
  open: { path: string; held: Held },
  how: Opening,
  keep?: string,
): Promise<Result<Started>> {
  const held = open.held;
  const asked = how.kind === 'carry-on' ? how.path : undefined;
  // Resolve a durable conversation id to the transcript the registry owns
  // before building the session. The id is an app identity, not a Pi file path;
  // passing it as `sessionPath` opens the wrong file (or creates a new one).
  await loadWorkspaceIndex();
  const written = asked === undefined ? null : conversationById(workspaceIndex, asked);
  const savedSessionPath = asked === undefined
    ? null
    : written === null
      ? asked
      : written.sessionFile ?? (written.conversationId === asked && asked.endsWith('.jsonl') ? asked : null);
  /** The permission rung the conversation being replaced was on, if one was. */
  let rungBefore: HowFar | null = null;
  /* A fresh press names the chat it is asking for before the chat exists, so a
     repeat of that press must not build a second session behind the first: the
     address is the press's own key, and one conversation lives at it. The window
     covers a retry inside a minute; this is what covers the rest, and it is the
     same rule the carry-on path already had. */
  const pressed = how.kind === 'fresh' ? how.key : undefined;
  if (asked === undefined && pressed !== undefined) {
    const already = conversationAt(held, { conversation: pressed });
    if (already !== null) {
      held.sessions.resume(already.path);
      return done({ session: already.held, address: already.path });
    }
  }
  if (asked !== undefined) {
    const already = conversationAt(held, { conversation: asked });
    if (already !== null && already.held.activationPending === null) {
      held.sessions.resume(already.path);
      return done({ session: already.held, address: already.path });
    }
    // Opening is a state, not a thing that happens to nobody: two opens of one
    // conversation would be two writers for one transcript, and the table
    // refuses the second.
    states.move(named(asked), 'opening', Date.now());
    if (already !== null) {
      /*
       * An add-on changed while this conversation was open, so the session
       * holding it is out of date rather than busy being somebody's. It is put
       * down and built again at the same address: the transcript is the file it
       * was already writing to, the model, permissions and workspace are the
       * same records this call reads for any conversation, and the window's own
       * draft belongs to the conversation rather than to the session that
       * happened to be open when it was typed.
       */
      rungBefore = already.held.howFar;
      await already.held.stop().catch(() => undefined);
      putDown(held, already.path);
    }
  }

  const from: Speaking = { address: null };
  const prefs = (await preferences()).all();
  /* Which folder this conversation works in, taken from the record and from
     what was asked for — never from how many conversations are already open.
     That count used to decide it, which made an ordinary second chat copy the
     project and made a failed copy write to the person's folder instead. */
  let checkout: Checkout | null =
    asked === undefined ? null : (held.checkouts.get(asked) ?? null);
  if (checkout !== null) {
    checkout = await reopenCheckout(open.path, checkout);
    // Its work is not in the project any more. The record is dropped here and
    // the registry below decides where this conversation works instead.
    if (checkout === null && asked !== undefined) held.checkouts.delete(asked);
  }
  const wanted = asked === undefined ? await namedWorkspaceOf(how) : undefined;
  if (checkout === null) {
    const recorded =
      asked === undefined
        ? (wanted ?? (await localWorkspaceFor(open.path)).workspace)
        : await recordedWorkspace(asked);
    if (recorded !== null && recorded.kind === 'worktree') {
      const back = await spreadOutAgain(open.path, recorded);
      if (!back.ok) return back;
      checkout = { folder: recorded.cwd, branch: recorded.branch ?? '' };
    }
  }
  // A checkout holds tracked files and nothing else, so the `.env.local` the
  // project needs to run is not in it. Carried from this project's own recorded
  // choices and nothing else, and idempotent, so a checkout spread out again
  // copies nothing twice.
  const seeded =
    checkout === null
      ? null
      : await seedFromChoices(gitRunHereFor(), open.path, checkout.folder, app.getPath('userData'));
  const installHere = checkout === null ? dependenciesNotStarted : dependenciesIn(checkout.folder);
  const notes = [
    ...(held.childRepos.length >= SEVERAL_CHILDREN ? await childRepoNotes(held.childRepos) : []),
    ...(seeded === null ? [] : [seedWords.told(seeded.carried, installHere)]),
  ];
  const chosen = await choiceFor(
    savedSessionPath,
    chosenHere(asked) ?? chosenHere(written?.conversationId),
    prefs.model,
  );
  let session: GrapheSession;
  try {
    session = await answering.open({
      // An evicted conversation is `unloaded`, not `idle`: its runtime is gone,
      // and a row that said idle would read as one sitting still.
      onRuntimeUnloaded: () => {
        if (from.address !== null) states.move(named(from.address), 'unloaded', Date.now());
      },
      projectRoot: checkout?.folder ?? open.path,
      guard: { computerUse: await computerUseFacts() },
      onEvent: forwardTo(open.path, held, from),
      // What an add-on asks goes to the window that is watching this
      // conversation, and nowhere else.
      ask: askTheWindowFor(open, from),
      cancelAsk: cancelAddonAsk,
      // Restore points must describe the tree this session is actually changing.
      timeline:
        checkout === null
          ? // Null only for a folder holding several projects; the session then
            // runs with no restore points, which is the honest answer for a
            // folder with no repository of its own.
            (held.timeline ?? undefined)
          : await Timeline.open(checkout.folder),
      model: chosen,
      advisor: prefs.advisor,
      advisorThinking: prefs.advisorThinking,
      advisorGates: prefs.advisorGates,
      addonsChosen: prefs.addons,
      thinking: thinkingFor(prefs),
      trusts: await trustsIn(open.path),
      running: held.running,
      noteServers,
      // Facts the folder cannot state for itself and the agent would otherwise
      // learn from a command failing: a parent holding several projects, and a
      // checkout that has no install in it.
      ...(notes.length === 0 ? {} : { contextNotes: notes }),
      // Without this the agent's own way into Figma is never built, so pasting
      // a link got its text read back while the panel beside it could open the
      // file. The panel and the agent read the same credential now.
      figmaToken: figmaCredential(),
      // The board, so a request that breaks into pieces can be set going all at
      // once. Only the conversation in front gets this: the runs on the board
      // must not be able to fill the board they are running on.
      putOnBoard: (doing, after, ways) =>
        keepGoing(open.path, basename(open.path), doing, after, false, ways ?? null, null, from.address ?? ''),
      // Whoever is doing the work says which step moved, rather than the window
      // guessing from where one reply ends and the next begins. `from.address`
      // is filled the moment this conversation has a name, which is before any
      // tool of its own can run.
      stepMoved: (op) => stepMoved(open.path, from.address ?? '', op),
      // And can be told to stand the whole list down. Keyed to this project and
      // conversation here, so the tool cannot guess a path that does not match
      // where lists are kept.
      cancelBuild: () => cancelThePlan(open.path, from.address ?? ''),
      // And can write one. A model that can tick a list off but never make one
      // leaves every list to be typed by somebody.
      makeChecklist: (titles, mode) =>
        layOutThePlan(open.path, from.address ?? '', titles, mode),
      /* What Graphe says on every model call, not only on the ones somebody
         typed. A steer used to carry the checklist and a retry after a rate
         limit did not, which is exactly the turn where a long job forgets it
         had a list. */
      standing: () => standingBlockFor(open.path, from.address ?? ''),
      sessionKind: 'conversation',
      // The housekeeping at the end of a turn belongs to the end of the job,
      // not to the end of every round of a loop working a list down.
      jobAtRest: () => continuations.resting(open.path, from.address ?? ''),
      keepsBrowserLogins: () => keepsLogins(preferencesNow?.all().keptLogins ?? {}, open.path),
      browserSites: () => preferencesNow?.all().computerUse.browserSites ?? [],
      planMode: held.planMode,
      // One folder of transcripts for all projects, under the app's own data
      // directory — never inside the user's project, so uninstalling Graphe
      // takes them with it. Pi tells them apart by the folder each was recorded
      // in, not by where the file sits.
      //
      // Two known limits of that, both accepted for now: a project that is
      // renamed or moved no longer matches, so it opens a fresh conversation and
      // the old file stays behind; and nothing prunes this folder, so a
      // long-lived install accumulates transcripts (pictures included, which are
      // the bulk of it). Both want the "forget this conversation" action B1.1
      // asks for, which is not built yet.
      ...(how.kind === 'fresh' && how.forkFrom !== undefined
        ? { sessionDir: sessionsFolder(), forkFrom: how.forkFrom }
        : savedSessionPath !== null
          ? { sessionPath: savedSessionPath }
          : {
              sessionDir: sessionsFolder(),
              // A registry id with no transcript (for example a durable
              // draft) is still a new session. Never let carry-on fall through
              // to Pi's "continue recent" selection and reopen another chat.
              ...(how.kind === 'fresh' || asked !== undefined ? { fresh: true } : {}),
            }),
      ...(providerAuthPath === null ? {} : { authPath: providerAuthPath }),
    });
  } catch (cause) {
    // Nothing is thrown away here. A checkout this app did not just make is
    // somebody's work, and a session that would not start is not a reason to
    // delete the folder it was going to work in.
    // The adapter wraps whatever went wrong in a sentence of its own, so the
    // reason worth reading is down the `cause` chain rather than on top of it.
    // Search the whole chain before falling back to the likeliest explanation.
    const chain = detailsOf(cause);
    // A conversation whose runtime could not be built is `failed`, not idle:
    // that is the difference between a chat that is open and can take a
    // question, and one that is not there at all.
    if (asked !== undefined) states.move(named(asked), 'failed', Date.now());
    return fail(knownTrouble(chain ?? '', chain) ?? noAccountConnected(cause));
  }

  // `keep` is a conversation rebuilt in place — the window is already calling it
  // something, and a new name for the same thread would lose it.
  //
  // Otherwise the talk has one of three shapes. A fresh chat takes the name of
  // the press that asked for it, so the window can keep a draft under the id the
  // conversation will really have, and a retry of that press is the same chat
  // rather than a second one. One the window named by its transcript keeps the
  // id already written down for that file — which is how a profile from before
  // ids existed stays one conversation rather than becoming two. Anything else
  // is found by the file the session is writing, or minted.
  const address =
    keep ??
    written?.conversationId ??
    asked ??
    (how.kind === 'fresh' ? how.key : undefined) ??
    addressFor(session);
  from.address = address;
  // A checkout row filed under the old name — the transcript path — is moved
  // onto the conversation's own id, so the work it points at is not orphaned.
  claimCheckout(held, address, session);
  // How far the agent may go is held on the session, so a conversation built
  // again — a reload after an add-on changed, most of all — would come back at
  // the cautious default rather than at what somebody chose for it. Put back
  // before anything can be asked of this session.
  if (rungBefore !== null) session.goAsFarAs(rungBefore);
  if (checkout !== null) {
    held.checkouts.set(address, checkout);
    await saveCheckouts(open.path, held).catch(() => undefined);
  }
  await noteWhereItWorks(open, address, checkout?.folder ?? null, session);
  keepConversation(held, address, session);
  // Open and quiet: nothing is being asked of it yet, and a restart from here
  // leaves it exactly as it is.
  states.move(named(address), 'idle', Date.now());
  // Said over the history this conversation comes back with, once. The note a
  // run leaves behind is one of them; what the checkout was given, and what the
  // project named that did not arrive, are the others.
  const overIt = [
    ...(seeded === null ? [] : seedingNotes(seeded, open.path)),
    // A run the app died in the middle of, said once, over the transcript it
    // was writing. Nothing is picked up where it left off: the turn was
    // somebody's and they are not waiting for it any more.
    tookInterruptedNote(address),
  ].filter((one): one is string => one !== null);
  return done({
    session,
    address,
    // Carried out to whoever built the conversation, rather than sent now: the
    // window has no thread to put it in until this call has answered.
    ...(overIt.length === 0 ? {} : { note: overIt.join('\n\n') }),
  });
}

/**
 * Give a conversation to another model.
 *
 * Within one runtime that is a setting. Between Pi and an agent, or between two
 * agents, the session is put down and opened again on the same transcript: the
 * new one is told what was said, and the window's conversation stays the one it
 * was.
 */
export async function answerWith(
  open: Workspace<Held>,
  here: Workspace<GrapheSession>,
  choice: ModelChoice,
  level: ThinkingLevel,
): Promise<Result<null>> {
  const session = here.held;
  const before = chosenHere(here.path) ?? session.model;
  if (sameRuntime(before, choice)) {
    if (!(await session.useModel(choice))) return fail(couldNotUseModel(choice.modelId, 1));
    session.setThinking(level);
    await rememberChoice(here.path, choice, level);
    return done(null);
  }
  if (session.working) {
    return fail({
      what: 'This conversation is still working.',
      because: 'Changing who answers starts it with somebody else. Stop it, or wait for it to finish.',
      actionLabel: 'Got it',
    });
  }
  const rung = session.howFar;
  const kept = chosenHere(here.path);
  await rememberChoice(here.path, choice, level);
  putDown(open.held, here.path);
  const again = await startConversation(open, { kind: 'carry-on', path: here.path }, here.path);
  if (again.ok) {
    again.value.session.goAsFarAs(rung);
    return done(null);
  }
  // Back to the one that was working, so a conversation is never left with
  // nobody to answer it.
  await loadWorkspaceIndex();
  const record = workspaceIndex.conversations[here.path];
  if (record !== undefined) {
    setWorkspaceIndex(updateConversation(workspaceIndex, here.path, {
      overrides: { ...record.overrides, model: kept },
    }));
    await saveWorkspaceIndex();
  }
  await startConversation(open, { kind: 'carry-on', path: here.path }, here.path);
  return fail(again.trouble);
}

/** A conversation's history with one thing said over it, as the window folds
 *  every other event. */
export function withNote(history: readonly AgentEvent[], note: string | undefined): readonly AgentEvent[] {
  if (note === undefined) return history;
  return [...history, { type: 'message-delta', text: note }, { type: 'message-end' }];
}
