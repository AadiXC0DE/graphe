/** Opening, continuing, forking and putting away conversations. */

import { app } from 'electron';
import { rm, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { Conversation } from '../../src/agent/pi/adapter';
import { openingFor, openingIn } from '../../src/agent/pi/conversations';
import { inFlight } from '../../src/domain/conversations';
import { ownCopyWords, repoKeyOf } from '../../src/history/worktree';
import {
  asViewShown,
  CHANNEL,
  type OpenedProject,
  type Result,
  type ViewShown,
  whereIn,
} from '../../src/lib/ipc';
import { handoffMessage } from '../../src/work/continuing';
import { type FolderFacts, whyNotRelink } from '../../src/work/recovery';
import { moveToTrash } from '../services/trash';
import {
  addWorkspace,
  attachConversation,
  canonical,
  dropView,
  ensureProject,
  noteViewForProject,
  projectAtPath,
  updateConversation,
  viewInPaneForProject,
  viewInProject,
} from '../services/workspace-registry';
import { withdrawAsks } from '../shell/addon-asks';
import { folderFor, saveCheckouts, sessionsFolder } from '../shell/checkouts';
import {
  conversationsInProject,
  firstThingAsked,
  lastThingSaid,
  openedFrom,
  readOnlyOpening,
  startConversation,
  type Started,
  withNote,
  workspaceTrouble,
} from '../shell/conversations';
import { gitRunHereFor } from '../shell/git';
import { conversationAt, named, projectAt, putDown, states } from '../shell/projects';
import {
  loadWorkspaceIndex,
  recordedWorkspace,
  rememberLineage,
  rememberRepo,
  saveWorkspaceIndex,
  setWorkspaceIndex,
  workspaceIndex,
} from '../shell/registry';
import { detailsOf, done, fail, NO_SUCH_ENTRY, NOTHING_OPEN } from '../shell/words';
import type { Handle } from './handle';

export function registerConversations(handle: Handle): void {
  handle<OpenedProject>(CHANNEL.openConversation, async (_event, args) => {
    const [path, , pressed] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    // A conversation whose recorded folder is gone opens read-only rather than
    // being quietly opened somewhere else. Checked before anything is built,
    // because the whole of it is that no session is made: there is no working
    // directory to run one in.
    if (typeof path === 'string' && path !== '') {
      const record = await recordedWorkspace(path);
      const read = await readOnlyOpening(path, record);
      if (read !== null) {
        const said = workspaceTrouble(record);
        return done({
          path: open.path,
          name: open.name,
          history: read.history,
          conversation: read.conversation,
          address: read.address,
          readOnly: true,
          ...(said === null ? {} : { unavailable: said }),
        });
      }
    }
    // The one already open stays open. Moving between conversations is moving
    // between things that are both still going on, and the ledger belongs to the
    // sitting rather than to either of them, so it stays too.
    //
    // No path is somebody pressing "new" — a conversation started, not the last
    // one carried on, which is what opening the project already does. The press
    // it came with is what makes a retry of that same press one conversation
    // rather than two.
    const started = await startConversation(open, openingFor(path, true, pressed));
    if (!started.ok) return started;
    // Opening a conversation is looking at it. A copy's work is described
    // rather than carried home: bringing it back on a glance made navigating a
    // write to the project, and merging stays a thing somebody asks for.
    const checkout = open.held.checkouts.get(started.value.address) ?? null;
    const note =
      checkout === null ? started.value.note : ownCopyWords.whereItWorks(checkout.folder, open.path);
    return done({
      path: open.path,
      name: open.name,
      history: withNote(started.value.session.history, note),
      conversation: started.value.session.conversation,
      address: started.value.address,
      howFar: started.value.session.howFar,
      // Only this side knows which conversations work in a copy, and without
      // being told the window cannot offer to bring that work back.
      ownCopy: checkout !== null,
    });
  });

  /**
   * Continue in a new chat.
   *
   * A new conversation with a new identity, in the same workspace, opening with
   * one editable note about where the last one got to. Nothing of the old
   * transcript comes across: what carries the work is the files, which are the
   * same files, and the note, which a person can change before it is sent.
   */
  handle<OpenedProject>(CHANNEL.conversationContinue, async (_event, args) => {
    const [source] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const from = conversationAt(open.held, {
      ...(typeof source === 'string' && source !== '' ? { conversation: source } : {}),
    });
    if (from === null) return fail(NO_SUCH_ENTRY);
    // What it was asked and where it got to are read off the transcript it is
    // holding; a conversation that is not live has no transcript to read.
    const note = handoffMessage({
      from: from.held.name ?? open.name,
      objective: firstThingAsked(from.held.history),
      gotTo: lastThingSaid(from.held.history),
      files: [...open.held.looking.files].slice(-12).reverse(),
      folder: folderFor(open, { conversation: from.path }),
      project: open.name,
    });
    const home = await recordedWorkspace(from.path);
    const started = await startConversation(
      open,
      home === null ? { kind: 'fresh' } : openingIn(home.workspaceId),
    );
    if (!started.ok) return started;
    await rememberLineage(started.value.address, { from: from.path, kind: 'continue' });
    return done({ ...openedFrom(open, started.value), handoff: note });
  });

  /**
   * Fork this conversation.
   *
   * Pi's own fork: the same history written into a conversation of its own, so
   * both carry on from the same words and neither is a copy of the other's
   * folder. Refused while the source is still working — a fork taken mid-turn
   * is a fork of something that had not finished happening.
   */
  handle<OpenedProject>(CHANNEL.conversationFork, async (_event, args) => {
    const [source, said] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const from = conversationAt(open.held, {
      ...(typeof source === 'string' && source !== '' ? { conversation: source } : {}),
    });
    if (from === null) return fail(NO_SUCH_ENTRY);
    /* Which exchange to stop at, when somebody pressed on one message rather
       than on the conversation. Counted rather than named by an id because it
       is the one coordinate the window and the record share: the window has
       counted the things the person said off the same transcript. */
    const boundary =
      typeof said === 'number' && Number.isInteger(said) && said > 0 ? said : null;
    if (boundary !== null && boundary > from.held.moments.length) {
      return fail({
        what: 'That message is not in this conversation any more.',
        because: 'The conversation has changed since it was drawn. Open it again, and press on the message you want.',
        actionLabel: 'Got it',
      });
    }
    if (from.held.working || from.held.listening) {
      // Pressing on the newest message is pressing on a boundary that is still
      // being written, and that is worth its own sentence.
      const atTheEnd = boundary === null || boundary >= from.held.moments.length;
      return fail(
        atTheEnd
          ? {
              what: 'That message is still being written.',
              because: 'Fork here needs a finished exchange to stop at. Stop it first, or wait until this turn ends.',
              actionLabel: 'Got it',
            }
          : {
              what: 'That conversation is still working.',
              because: 'A fork made mid-turn would copy a conversation that had not finished happening. Stop it first, or wait.',
              actionLabel: 'Got it',
            },
      );
    }
    const transcript = from.held.conversation;
    if (transcript === null) {
      return fail({
        what: 'There is nothing to fork yet.',
        because: 'This conversation has not been written down, so there is no history to copy.',
        actionLabel: 'Got it',
      });
    }
    /* A fork from an earlier point is written as a session file of its own
       holding the conversation up to that exchange, and the new conversation is
       copied from that — Pi's own copy, so whatever tidying it did inside the
       history is kept. The file it was cut into is a step, not a conversation,
       so it goes as soon as the copy has been taken from it. */
    let cutFrom = transcript;
    let cut: string | null = null;
    if (boundary !== null && boundary < from.held.moments.length) {
      cut = from.held.forkAfter(boundary);
      if (cut === null) {
        return fail({
          what: 'I could not fork from that message.',
          because: 'The history up to it would not copy. Fork the whole conversation instead, or open it again and try once more.',
          actionLabel: 'Got it',
        });
      }
      cutFrom = cut;
    }
    const home = await recordedWorkspace(from.path);
    let started: Result<Started>;
    try {
      started = await startConversation(
        open,
        home === null
          ? { kind: 'fresh', forkFrom: cutFrom }
          : { kind: 'fresh', workspace: home.workspaceId, forkFrom: cutFrom },
      );
    } finally {
      if (cut !== null) await rm(cut, { force: true }).catch(() => undefined);
    }
    if (!started.ok) return started;
    await rememberLineage(started.value.address, { from: from.path, kind: 'fork' });
    return done(openedFrom(open, started.value));
  });

  /**
   * Archive a conversation, or put it back in the list.
   *
   * Archive is not delete and not close: the transcript stays, the views stay,
   * and only the list stops showing it. Nothing here touches a folder.
   */
  handle<readonly Conversation[]>(CHANNEL.conversationArchive, async (_event, args) => {
    const [id, on] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '' || typeof on !== 'boolean') {
      return fail(NO_SUCH_ENTRY);
    }
    await loadWorkspaceIndex();
    setWorkspaceIndex(updateConversation(workspaceIndex, id, { archived: on, updatedAt: Date.now() }));
    await saveWorkspaceIndex();
    const listed = await conversationsInProject(open.path);
    if (!listed.ok) return fail(NOTHING_OPEN);
    return done(listed.value);
  });

  /**
   * Point a conversation at the folder its work is in now.
   *
   * The one thing that repairs a conversation whose recorded folder is gone,
   * and deliberately the only thing: the record is moved onto the folder
   * somebody chose, so the same conversation carries on in the same transcript
   * with the same runtime, and nothing is copied. A folder that is not there, or
   * that holds a different repository, is refused with a sentence and nothing is
   * changed — the alternative is an agent editing somebody else's files while
   * the window says it is working on this one.
   */
  handle<OpenedProject>(CHANNEL.conversationRelink, async (_event, args) => {
    const [folder] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const asked = where.conversation;
    if (typeof asked !== 'string' || asked === '') return fail(NO_SUCH_ENTRY);
    const record = await recordedWorkspace(asked);
    if (record === null) return fail(NO_SUCH_ENTRY);
    if (typeof folder !== 'string' || folder === '') {
      return fail({
        what: 'No folder was chosen.',
        because: 'Choose the folder this conversation should work in, and press again.',
        actionLabel: 'Got it',
      });
    }
    const chosen = canonical(folder);
    const found = await stat(chosen).catch(() => null);
    const facts: FolderFacts =
      found === null || !found.isDirectory()
        ? { present: false, sameRepository: false }
        : {
            present: true,
            sameRepository:
              record.repoKey === null ||
              (await repoKeyOf(gitRunHereFor(), chosen).catch(() => null)) === record.repoKey,
          };
    const refused = whyNotRelink(facts);
    if (refused !== null) {
      return fail({ what: 'That folder cannot be used.', because: refused, actionLabel: 'Got it' });
    }
    await loadWorkspaceIndex();
    // The workspace the conversation now works in: the folder somebody chose,
    // written down as a workspace of this project. `addWorkspace` hands back the
    // record already there when this folder is one, so pointing twice is one.
    const ensured = ensureProject(workspaceIndex, open.path);
    const added = addWorkspace(ensured.index, {
      projectId: ensured.project.projectId,
      path: chosen,
      kind: 'worktree',
      managed: false,
      createdBy: 'relink',
      now: Date.now(),
    });
    setWorkspaceIndex(added.index);
    const verified = await rememberRepo(added.workspace);
    setWorkspaceIndex(attachConversation(workspaceIndex, asked, verified.workspaceId));
    await saveWorkspaceIndex();
    // A checkout row still filed under the old folder would spread the
    // conversation out somewhere else again, so it goes: the folder just chosen
    // is where its work is, and that is what the record now says.
    if (open.held.checkouts.delete(asked)) {
      await saveCheckouts(open.path, open.held).catch(() => undefined);
    }
    const started = await startConversation(open, openingFor(asked, false));
    if (!started.ok) return started;
    return done(openedFrom(open, started.value));
  });

  /**
   * Put a conversation down.
   *
   * Closing is closing a view. Nothing is thrown away — it stays written down
   * exactly as it was, and opening it again carries on from the last word. A
   * conversation with a run in flight keeps it, and nothing of its is touched:
   * pressing the small x on a tab is putting the tab away, not spending the
   * turn somebody already paid for. Ending a run is what Stop is for, and the
   * conversation stays in the list, saying it is still working, until they do.
   */
  handle<null>(CHANNEL.closeConversation, (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return Promise.resolve(fail(NOTHING_OPEN));
    const found = conversationAt(open.held, where);
    if (found === null) return Promise.resolve(done(null));
    // Closing is closing a view, not workspace cleanup: the copy stays on disk
    // with whatever is uncommitted in it. Putting a copy away is its own press,
    // and that press checks for work nobody has landed first.
    if (inFlight(states.stateOf(named(found.path)))) return Promise.resolve(done(null));
    withdrawAsks(where);
    putDown(open.held, found.path);
    return Promise.resolve(done(null));
  });

  /**
   * A second copy of a conversation, so another direction can be tried without
   * losing the one it came from.
   *
   * Going back over a conversation destroys the direction it was already going
   * in. This is the other answer: everything up to now happened in both, and
   * from here they are two conversations.
   */
  /** Throw a conversation away. Closing only puts the view down; this removes
   *  the file so a long-lived install does not fill the disk with old ones. */
  handle<readonly Conversation[]>(CHANNEL.deleteConversation, async (_event, args) => {
    const [path] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof path !== 'string' || path.trim() === '') {
      return fail({
        what: 'I could not tell which conversation you meant.',
        because: 'Nothing was named.',
        actionLabel: 'Got it',
      });
    }
    const target = resolve(path);
    // Only files under the app's own transcript folder. A path that points
    // somewhere else is not a conversation of ours, and deleting it would be.
    const root = resolve(sessionsFolder());
    if (target !== root && !target.startsWith(`${root}${sep}`)) {
      return fail({
        what: 'That is not one of your conversations.',
        because: 'I only throw away files I wrote myself.',
        actionLabel: 'Got it',
      });
    }
    // Drop any live session on this file first so nothing is still writing it.
    for (const one of open.held.sessions.open) {
      const file = one.held.conversation;
      if (one.path === target || (file !== null && resolve(file) === target)) {
        await one.held.stop().catch(() => undefined);
        // The folder, the branch and the registry row all stay: deleting a chat
        // is not a decision to lose what it wrote, and a forced worktree removal
        // would take the uncommitted work with it. Only the live view of the row
        // is forgotten here; the index on disk still knows where the copy is, so
        // it can be landed or given back deliberately.
        open.held.checkouts.delete(one.path);
        putDown(open.held, one.path);
      }
    }
    try {
      /* Moved, not destroyed. Deleting a chat is a press and a press can be a
         mistake, and the transcript is the only copy of what was said. The
         caller is told it is gone only when it really is out of the sessions
         folder. */
      const kept = await moveToTrash(target, app.getPath('userData'));
      if (kept === null) throw new Error('the transcript would not move');
    } catch (cause) {
      return fail({
        what: 'I could not throw that conversation away.',
        because: 'This computer would not let me move the file.',
        actionLabel: 'Got it',
        details: detailsOf(cause),
      });
    }
    const left = await conversationsInProject(open.path);
    // The list comes from the shell either way: the file is gone, and a list
    // that did not come back is worth saying rather than pretending.
    if (!left.ok) return fail(NOTHING_OPEN);
    return done(left.value);
  });

  handle<readonly Conversation[]>(CHANNEL.conversations, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return done([]);
    const found = await conversationsInProject(open.path);
    if (!found.ok) {
      // Saying "none" would be a lie about somebody's history: the list could
      // not be read, which is a different thing and worth a different answer.
      return fail({
        what: 'I could not read your saved conversations.',
        because: 'The folder they are kept in did not answer. Nothing has been changed.',
        actionLabel: 'Try again',
      });
    }
    return done(found.value);
  });

  /* What the panes were showing when the window was last closed.
     The view record lives in the registry index, which already knows every
     conversation, so a pane put back at launch is one the shell can open. */
  handle<readonly ViewShown[]>(CHANNEL.viewsLook, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return done<readonly ViewShown[]>([]);
    const index = await loadWorkspaceIndex();
    const project = projectAtPath(index, canonical(open.path));
    if (project === null) return done<readonly ViewShown[]>([]);
    const shown: ViewShown[] = [];
    for (const pane of [0, 1] as const) {
      const view = viewInPaneForProject(index, pane, project.projectId);
      if (view !== null) shown.push({ ...view });
    }
    return done(shown);
  });

  handle<null>(CHANNEL.viewsNote, async (_event, args) => {
    const [raw] = args;
    if (!Array.isArray(raw)) return fail(NO_SUCH_ENTRY);
    const wanted = raw.map(asViewShown);
    if (wanted.some((one) => one === null)) return fail(NO_SUCH_ENTRY);
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    await loadWorkspaceIndex();
    const project = projectAtPath(workspaceIndex, canonical(open.path));
    if (project === null) return fail(NO_SUCH_ENTRY);
    // Validate the complete request before changing anything. A stale window
    // from another project must not erase this project's saved panes.
    if ((wanted as readonly ViewShown[]).some(
      (one) => !viewInProject(workspaceIndex, one, project.projectId),
    )) return fail(NO_SUCH_ENTRY);
    /* The whole set, so a pane somebody closed takes its view with it. A view
       the registry does not know a conversation for is dropped rather than
       stored: it is a pane that would fail the moment it was pressed. */
    let next = workspaceIndex;
    for (const one of wanted as readonly ViewShown[]) {
      next = noteViewForProject(next, one, project.projectId).index;
    }
    const keeping = new Set((wanted as readonly ViewShown[]).map((one) => one.viewId));
    for (const id of Object.keys(next.views)) {
      const view = next.views[id];
      if (view !== undefined && viewInProject(next, view, project.projectId) && !keeping.has(id)) {
        next = dropView(next, id);
      }
    }
    if (next === workspaceIndex) return done(null);
    setWorkspaceIndex(next);
    await saveWorkspaceIndex();
    return done(null);
  });
}
