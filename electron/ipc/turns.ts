/** A turn: sending it, steering it, stopping it and answering what it asks. */

import { app, nativeImage } from 'electron';
import { type Decision, defaultAgentDir } from '../../src/agent/pi/adapter';
import { type AddonCommand, routeFor } from '../../src/agent/pi/commands';
import { projectContextBlock, sharedFrom } from '../../src/agent/pi/project-context';
import { selectedSkills, skillContents } from '../../src/agent/pi/skills';
import { SKILL_BUDGET, standingWords, withinBudget } from '../../src/agent/pi/standing';
import { workflowNamed } from '../../src/agent/pi/workflows';
import type { RunningPiece, WaitingSend } from '../../src/agent/types';
import { fleet } from '../../src/cost/fleet';
import { limitReached } from '../../src/cost/phrasing';
import {
  type AttachmentCopy,
  CHANNEL,
  type HowFar,
  type KeptAttachments,
  type PromptOptions,
  type Room,
  whereIn,
} from '../../src/lib/ipc';
import { drainQueued } from '../../src/lib/queue';
import { keyOf } from '../../src/work/owner';
import { promptFor, workflowWords } from '../../src/work/workflows';
import { plainTrouble } from '../plainly';
import { copyOf, type Incoming, keep } from '../services/attachment-store';
import { canonical } from '../services/workspace-registry';
import { withdrawAsks } from '../shell/addon-asks';
import { imageCards, paperWords, whatWasAttached } from '../shell/attachments';
import { runWhatCan } from '../shell/away';
import { awayDesks } from '../shell/away-desk';
import { folderFor, nameBranchAfter } from '../shell/checkouts';
import { answered, askingSomebody, continuations, ours } from '../shell/continuations';
import {
  runsHere,
  takeBackFromTheFolder,
  tellTheFolderLine,
  waitingForTheFolder,
  workspaceLocks,
} from '../shell/folder-line';
import { listAddress } from '../shell/plans';
import {
  addressOf,
  conversationAt,
  named,
  projectAt,
  sessionAt,
  states,
  workingAt,
} from '../shell/projects';
import { send } from '../shell/window';
import {
  COULD_NOT_TIDY,
  couldNotTakeBack,
  detailsOf,
  done,
  fail,
  NOT_A_YES_OR_NO,
  NOTHING_OPEN,
} from '../shell/words';
import type { Handle } from './handle';

let runsSoFar = 0;

/**
 * Answers as they arrive from the window, or null.
 *
 * Nothing from a renderer is taken on trust, and this one is handed straight
 * to the model — so anything that is not a question with words against it is
 * dropped rather than passed on. An empty result is null, which is the same
 * as saying "decide for me" and is a real answer rather than a failure.
 */
const asAnswers = (raw: unknown): Record<string, readonly string[]> | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  // No inherited keys: the answers are read back by name, and a question
  // called `__proto__` would otherwise assign through the prototype setter
  // and leave the model reading `length` and `map` off an array.
  const out = Object.create(null) as Record<string, string[]>;
  for (const [question, picked] of Object.entries(raw as Record<string, unknown>)) {
    if (question.trim() === '' || question === '__proto__' || !Array.isArray(picked)) continue;
    const words = picked
      .filter((one): one is string => typeof one === 'string')
      .map((one) => one.replace(/\s+/g, ' ').trim().slice(0, 400))
      .filter((one) => one !== '')
      .slice(0, 8);
    if (words.length > 0) out[question.slice(0, 400)] = words;
  }
  return Object.keys(out).length === 0 ? null : out;
};

export function registerTurns(handle: Handle): void {
  /** How full the conversation is. Null rather than a failure when there is no
   *  session yet or the model has not answered once — the ring simply has
   *  nothing to draw, which is not something to put a card in front of. */
  handle<Room | null>(CHANNEL.room, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    return done(open === null ? null : sessionAt(open, where)?.room ?? null);
  });

  /** Shorten it now. The window hears about the tidying itself through the
   *  ordinary event stream; this answers with the room there is afterwards. */
  handle<Room | null>(CHANNEL.tidyNow, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const session = workingAt(open, where);
    if (session === null) return done(null);
    const didTidy = await session.tidyNow();
    if (!didTidy) return fail(COULD_NOT_TIDY);
    return done(session.room);
  });

  /** Stop asking, or start again. Session-scoped on purpose: it is not written
   *  down anywhere, so a window opened tomorrow asks again. */
  handle<boolean>(CHANNEL.stopAsking, async (_event, args) => {
    const [on] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof on !== 'boolean') return fail(NOTHING_OPEN);
    const session = sessionAt(open, where);
    session?.stopAsking(on);
    return done(session?.quiet === true);
  });

  handle<readonly RunningPiece[]>(CHANNEL.running, (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return Promise.resolve(done([]));
    return Promise.resolve(done(sessionAt(open, whereIn(args))?.running ?? []));
  });

  handle<string>(CHANNEL.runningSaid, (_event, args) => {
    const [id] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof id !== 'string') return Promise.resolve(done(''));
    return Promise.resolve(done(sessionAt(open, where)?.runningSaid(id) ?? ''));
  });

  handle<readonly RunningPiece[]>(CHANNEL.stopRunning, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string') return fail(NOTHING_OPEN);
    const session = sessionAt(open, whereIn(args));
    await session?.stopRunning(id);
    return done(session?.running ?? []);
  });

  handle<HowFar>(CHANNEL.goAsFarAs, (_event, args) => {
    const [howFar] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return Promise.resolve(fail(NOTHING_OPEN));
    const rungs: readonly HowFar[] = ['looking', 'asking', 'changing', 'doing'];
    const rung = rungs.find((one) => one === howFar);
    if (rung === undefined) return Promise.resolve(fail(NOTHING_OPEN));
    const session = sessionAt(open, where);
    session?.goAsFarAs(rung);
    return Promise.resolve(done(session?.howFar ?? 'asking'));
  });

  /**
   * Plan is held on the conversation it was turned on in.
   *
   * It used to be a project-wide switch that reached into every open session, so
   * turning it on in one chat made a second chat stop writing too, with nothing
   * on that chat's screen saying why. The project default still seeds a new
   * conversation, which is what Settings edits; the switch itself is this
   * conversation's.
   */
  handle<boolean>(CHANNEL.setPlanMode, (_event, args) => {
    const [on] = args;
    if (typeof on !== 'boolean') return Promise.resolve(fail<boolean>(NOT_A_YES_OR_NO));
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return Promise.resolve(fail(NOTHING_OPEN));
    const session = workingAt(open, where);
    if (session === null) {
      // Nobody named a conversation, which is the Settings case: this is the
      // default a new chat starts with, not a change to whoever is open.
      open.held.planMode = on;
      return Promise.resolve(done(on));
    }
    session.setPlanMode(on);
    // What the board was holding is only waiting, so leaving Plan is what lets
    // it go — without this the queue waits for a turn that never comes.
    if (!on) {
      const desk = awayDesks.get(open.path);
      if (desk !== undefined) void runWhatCan(desk);
    }
    return Promise.resolve(done(on));
  });

  handle<{ steering: readonly string[]; followUp: readonly string[] }>(
    CHANNEL.takeBackQueue,
    async (_event, args) => {
      const where = whereIn(args);
      const open = projectAt(where);
      const session = open === null ? null : sessionAt(open, where);
      // A message waiting for the folder is not in Pi's queue, so Pi cannot
      // give it back. It is taken out here, or the line would sit on screen
      // with a press that does nothing.
      const waiting = open === null ? [] : takeBackFromTheFolder(open, where);
      if (session === null) return Promise.resolve(done({ steering: waiting, followUp: [] }));
      const taken = session.takeBackQueue();
      // A line that would not come back is still queued. Answering with an
      // empty one took the words off the screen while the agent still had them.
      if (!taken.ok) return Promise.resolve(fail(couldNotTakeBack(taken.because)));
      return Promise.resolve(
        done({
          steering: [...waiting, ...taken.steering],
          followUp: taken.followUp,
        }),
      );
    },
  );

  /**
   * Write down what somebody attached, under the profile, by content id.
   *
   * The wire carries base64, because that is what the window has; from here on
   * an attachment is a file named by the hash of its own bytes, which is what
   * makes a retry after a failed send, a reload, and the same picture sent from
   * two conversations one stored copy with one id.
   *
   * The small copy is made here rather than in the store because decoding a PNG
   * is Electron's job, not the profile's; a document gets none, and a picture
   * this computer cannot read gets none either and keeps its name on the chip.
   */
  handle<KeptAttachments>(CHANNEL.keepAttachments, async (_event, args) => {
    const [given, holding] = args;
    const files: Incoming[] = [];
    for (const one of Array.isArray(given) ? given : []) {
      const picture = one as Partial<Record<'kind' | 'name' | 'mimeType' | 'bytes', unknown>> | null;
      if (picture === null || typeof picture !== 'object') continue;
      const { kind, name, mimeType, bytes } = picture;
      if (
        (kind !== 'image' && kind !== 'document') ||
        typeof name !== 'string' ||
        typeof mimeType !== 'string' ||
        typeof bytes !== 'string' ||
        bytes === ''
      ) {
        continue;
      }
      const raw = Buffer.from(bytes, 'base64');
      let thumb: Buffer | null = null;
      if (kind === 'image') {
        const drawn = nativeImage.createFromBuffer(raw);
        if (!drawn.isEmpty()) {
          // A chip is drawn at about this size, and every one of these is kept
          // in memory for the life of the row: 320 wide is what reads and no
          // more.
          thumb = (drawn.getSize().width > 320 ? drawn.resize({ width: 320 }) : drawn).toJPEG(72);
        }
      }
      files.push({ name, kind, mimeType, bytes: raw, ...(thumb === null ? {} : { thumb }) });
    }
    const carrying = (Array.isArray(holding) ? holding : []).filter(
      (one): one is string => typeof one === 'string' && one !== '',
    );
    return done(await keep(app.getPath('userData'), files, carrying));
  });

  /** The original bytes of a kept attachment, for sending the same one again or
   *  opening it. Null when nothing is stored under that id. */
  handle<AttachmentCopy | null>(CHANNEL.attachmentCopy, async (_event, args) => {
    const [id] = args;
    return done(await copyOf(app.getPath('userData'), id));
  });

  /* Stop carrying on. Escape and the Stop beside the line it draws both land
     here: the loop is in the shell now, so the window says so rather than
     remembering it. */
  handle<null>(CHANNEL.continuationStop, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    continuations.stopped(open.path, listAddress(open, where) ?? '');
    return done(null);
  });

  handle<null>(CHANNEL.prompt, async (_event, args) => {
    const [textIn, attachments, ways] = args;
    if (typeof textIn !== 'string' || textIn.trim() === '') return done(null);
    let text = textIn;
    const where = whereIn(args);
    const open = projectAt(where);
    const conversation = open === null ? null : conversationAt(open.held, where);
    if (open === null || conversation === null) return fail(NOTHING_OPEN);
    // Saying something is the clearest sign of which conversation is being
    // worked in, so it is the one that keeps its place.
    open.held.sessions.resume(conversation.path);
    const agent = conversation.held;
    // A `/word` at the start is a workflow, not a sentence. Turn it into the
    // workflow's own prompt before it goes anywhere, so a workflow is exactly
    // the file that named it and the words somebody typed after it. Anything
    // that is not a known `/word` is left as the plain message it looks like.
    /* A `/word` at the start is a command, not a sentence — and there are two
       kinds. Graphe's own are files: the workflow's prompt is put together here
       and sent as the message. An add-on's runs in Pi's command context
       instead: the handler gets the words after the slash, and sending it as
       prose would be the app taking a command and quietly asking a model to
       read it out. Which one it is decided against what this session holds
       right now, and asked again once the folder is free of whoever else was
       working in it. */
    let addonCommand: AddonCommand | null = null;
    const leadingSlash = /^\/([a-z][a-z0-9-]*)(?:\s|$)/i.exec(text);
    if (leadingSlash !== null) {
      const wanted = leadingSlash[1] ?? '';
      const here = agent.commands();
      const workflow = await workflowNamed(open.path, await defaultAgentDir(), wanted);
      const route = routeFor(wanted, { workflows: workflow === null ? [] : [workflow], addons: here });
      if (route === 'addon') {
        addonCommand = here.find((one) => one.name === wanted) ?? null;
      } else if (route === 'workflow' && workflow !== null) {
        const rest = text.slice(wanted.length + 1).trim();
        if (workflow.hint !== null && rest === '') {
          return fail({
            what: `Say what you want ${workflow.command} to do.`,
            because: workflow.hint,
            actionLabel: 'Got it',
          });
        }
        text = promptFor(workflow, rest);
      } else {
        // Unknown /word is not a chat message — surface as a workflow miss
        // rather than sending literal "/unknown" to the model.
        return fail({
          what: workflowWords.noPage,
          because: `There is no workflow named /${wanted}.`,
          actionLabel: 'Got it',
        });
      }
    }
    // A new turn is a new thing started, which is the one thing the ceiling
    // refuses. Whatever was running finished and was saved to get here.
    const ceiling = fleet.status;
    if (ceiling !== null && !ceiling.allowsNewWork) {
      const said = limitReached(ceiling);
      return fail({ what: said.title, because: said.body, actionLabel: 'Got it' });
    }
    /* Somebody has said something, so the rounds the app was allowed to send by
       itself start again from zero and whatever they stopped is behind them.
       The ceiling is there to stop a loop nobody is watching, not to ration a
       person who is. */
    continuations.spoke(open.path, addressOf(open.held, conversation.held));
    askingSomebody.delete(keyOf(open.path, addressOf(open.held, conversation.held)));
    // A new job, so the next apply puts a version down again, and whatever the
    // app had queued for itself is behind us.
    open.held.snappedBeforeApply.delete(addressOf(open.held, conversation.held));
    ours.delete(keyOf(open.path, addressOf(open.held, conversation.held)));
    // Their words, not the workflow's expansion of them: the branch is named
    // after what was asked for.
    await nameBranchAfter(open, conversation.path, textIn).catch(() => undefined);
    /* One writer per folder. A second chat working in the same files waits its
       turn here — before anything is sent, so nothing it asked for has begun —
       and the waiting line beside the composer is where that is said. */
    const whose = keyOf(open.path, addressOf(open.held, conversation.held));
    const workspaceKey = canonical(folderFor(open, where));
    const own = runsHere.get(whose);
    const runId = `run-${String((runsSoFar += 1))}`;
    // Whoever is ahead is a conversation, so that is what somebody waiting is
    // told: the folder's own name says nothing about who has it.
    const held = open.held.sessions.find(addressOf(open.held, conversation.held))?.name;
    const admission = workspaceLocks.request(
      { key: workspaceKey, runId, label: held === undefined || held.trim() === '' ? open.name : held },
      own !== undefined && own.key === workspaceKey ? own.runId : undefined,
    );
    // `Admission.granted` describes only the instant request. A queued ticket
    // becomes a newly-held lock when `when` resolves; keeping that fact separate
    // is essential because the original admission object remains `granted:false`.
    let newlyHeld = admission.granted && admission.newlyHeld;
    if (!admission.granted) {
      // The folder is recorded as it is now, before the wait: a workspace this
      // chat is pointed at afterwards is a different request, not this one.
      const asking: WaitingSend = {
        id: runId,
        text: textIn,
        workspace: workspaceKey,
        ahead: admission.holder ?? '',
      };
      let line: readonly WaitingSend[] = [...(waitingForTheFolder.get(whose) ?? []), asking];
      waitingForTheFolder.set(whose, line);
      tellTheFolderLine(open, conversation.path, line);
      // Waiting behind another chat in the same folder is its own state: the
      // words are held, nothing of them has begun, and the window says so.
      states.move(named(conversation.path), 'queued', Date.now());
      const outcome = await admission.when;
      line = drainQueued(waitingForTheFolder.get(whose) ?? [], runId);
      if (line.length === 0) waitingForTheFolder.delete(whose);
      else waitingForTheFolder.set(whose, line);
      tellTheFolderLine(open, conversation.path, line);
      if (outcome === 'cancelled') {
        states.move(named(conversation.path), 'idle', Date.now());
        return done(null);
      }
      newlyHeld = true;
      // The folder is free, so what was waiting begins: the adapter's own `busy`
      // says when, and `forwardTo` moves the state there.
    }
    if (addonCommand !== null) {
      /* It was offered when the picker was read and it is not offered now, so
         Pi would take `/tally` as an ordinary sentence about tallying and a
         model would answer the words as prose. The session is asked again by
         name rather than trusted from before the wait: a chat rebuilt while
         this message sat behind another one is not the chat that offered it. */
      const now = sessionAt(open, where);
      const stillHere = now === agent && now.commands().some((one) => one.name === addonCommand.name);
      if (!stillHere) {
        // A queued request may have just been granted. Release the lock before
        // returning from this validation path; the normal send try/finally is
        // below and therefore cannot clean up this early exit.
        if (newlyHeld) {
          workspaceLocks.release(workspaceKey, runId);
        }
        states.move(named(conversation.path), 'idle', Date.now());
        return fail({
          what: `/${addonCommand.name} is not here any more.`,
          because: `${addonCommand.from} is not loaded in this chat any more, so nothing was sent. Reload the chat to pick up what is loaded now.`,
          actionLabel: 'Got it',
        });
      }
    }
    if (newlyHeld) runsHere.set(whose, { key: workspaceKey, runId });
    send(open.path, { type: 'message-started', text: textIn }, conversation.path);
    try {
      // Written down under the profile before the message goes, by the hash of
      // the bytes. The same picture sent twice — a retry after a refusal, the
      // same screenshot in two chats — is then one stored copy with one id, and
      // a row that holds it points at bytes still there next week. No ceiling is
      // applied here: this message is already on its way, and a store that
      // refused would be the app arguing with what somebody just sent.
      await keep(app.getPath('userData'), whatWasAttached(attachments)).catch(() => null);
      // A PDF has become words by the time the message goes. Read here rather
      // than in the window: the extraction is Node's, and the same reader
      // already serves `webfetch`.
      const papers = await paperWords(attachments);
      /* What the project shares with every chat in it, in front of the person's
         own words: the model reads a brief before the request about it, and the
         words last are the words it answers. Read off the turn rather than kept
         here, so a project's list is the window's to edit and there is no second
         copy of it in this process to fall out of step.

         Behind the words instead when the message is an add-on's `/command`:
         Pi dispatches a command from the start of the text, and anything in
         front of it turns a command into a sentence about one. */
      const shared = projectContextBlock(
        sharedFrom(ways !== null && typeof ways === 'object' ? (ways as PromptOptions).context : null),
      );
      // The checklist used to be appended here, to the person's own words. A
      // steer carried it, a retry after a rate limit did not, and neither did
      // anything after the conversation was tidied up — which are exactly the
      // turns where a long job forgets it had a list. It is in the system
      // prompt now, on every call, through `standing.ts`.
      const asked = [text, papers].filter((one) => one !== '').join('\n\n');
      const lookFirst =
        ways !== null && typeof ways === 'object' && (ways as PromptOptions).lookFirst === true;
      const queue =
        ways !== null && typeof ways === 'object' && (ways as PromptOptions).queue === 'followUp'
          ? ('followUp' as const)
          : undefined;
      // `@name` is a deliberate, per-turn selection — stronger than hoping a
      // model notices a description in the system prompt. Keep the original
      // words visible in the thread, but give the agent the selected complete
      // instructions. This also makes a project-local skill safe to use without
      // turning on passive loading of every instruction a cloned folder carries.
      const selected = await selectedSkills(open.path, await defaultAgentDir(), text);
      const loaded = await Promise.all(
        selected.map(async (skill) => ({ skill, text: await skillContents(skill).catch(() => '') })),
      );
      const chosen = loaded.filter((one) => one.text !== '').slice(0, 4);
      /* What the project shares, in front of the person's own words — the model
         reads a brief before the request about it, and the words last are the
         words it answers. Behind them when the message is an add-on's
         `/command`: Pi dispatches a command from the start of the text, and
         anything in front of it turns a command into a sentence about one. */
      const withContext =
        shared === null ? asked : addonCommand === null ? `${shared}\n\n${asked}` : `${asked}\n\n${shared}`;
      const withSkills =
        chosen.length === 0
          ? withContext
          : `${withContext}\n\n<graphe-selected-skills>\n${chosen
              .map(
                ({ skill, text: instructions }) =>
                  `The user explicitly selected @${skill.handle}. Follow these instructions for this request:\n<skill name="${skill.name}">\n${withinBudget(instructions, SKILL_BUDGET, standingWords.skillTrimmed)}\n</skill>`,
              )
              .join('\n\n')}\n</graphe-selected-skills>`;
      await agent.prompt(withSkills, imageCards(attachments), { lookFirst, queue });
      return done(null);
    } catch (cause) {
      // The adapter has already relayed this as an `error` event, worded by the
      // same translation, so the window sees the same sentence twice and shows
      // one card — see the note on duplicate troubles in src/App.tsx. This one
      // is the copy carrying the raw text, and the window keeps the richer of
      // the two.
      const raw = cause instanceof Error ? cause.message : String(cause);
      return fail(plainTrouble(raw, detailsOf(cause)));
    } finally {
      /* The run is over — answered, stopped, or failed — so the folder is
         somebody else's turn. Only a run that took the lock gives it up: a
         second message that joined its own running chat never had it. */
      const mine = runsHere.get(whose);
      if (mine !== undefined && mine.runId === runId) {
        runsHere.delete(whose);
        // The folder this run took, as it was recorded then: the release goes
        // to the lock that was actually held, not to one worked out again now.
        workspaceLocks.release(mine.key, runId);
      }
    }
  });

  handle<null>(CHANNEL.steer, async (_event, args) => {
    const [text] = args;
    if (typeof text !== 'string' || text.trim() === '') return done(null);
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const session = sessionAt(open, where);
    if (session === null) return fail(NOTHING_OPEN);
    try {
      await session.steer(text);
      return done(null);
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause);
      return fail(plainTrouble(raw, detailsOf(cause)));
    }
  });

  handle<null>(CHANNEL.stop, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    // An add-on waiting on a person is waiting on a run that is over. Its
    // question is settled as cancelled rather than left hanging on a screen
    // that has moved on.
    withdrawAsks(where);
    const found = conversationAt(open.held, where);
    /* Stop ends the run, so everything this app had decided to do next in it
       ends with it: the epoch moves on, and a board piece or an add-on's ask
       that arrives afterwards is a result to read rather than a reason to
       start again. Told here as well as from the carrying-on Stop, because a
       caller that only stops the run must not leave the loop able to restart
       it. */
    continuations.stopped(open.path, found === null ? '' : addressOf(open.held, found.held));
    if (found === null) return done(null);
    // Stopping is its own state, said before the run ends rather than after: a
    // window drawing a turn being ended is not a window drawing a turn that is
    // going. The adapter's `busy` off moves it to idle when it really is over;
    // the move at the end is the answer for a conversation with nothing to stop.
    states.move(named(found.path), 'stopping', Date.now());
    await found.held.stop();
    states.move(named(found.path), 'idle', Date.now());
    return done(null);
  });

  /** Hold the run between steps, or let it go on. A press holds everything the
   *  person can see. */
  handle<null>(CHANNEL.waitForMe, (_event, args) => {
    const [on] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof on !== 'boolean') return Promise.resolve(done(null));
    sessionAt(open, where)?.holdOn(on);
    return Promise.resolve(done(null));
  });

  /** The answers to the questions asked before the work started. Null is a
   *  real answer: it is somebody saying to decide for them, and the run is
   *  told so rather than being left waiting. */
  handle<boolean>(CHANNEL.answerAsked, async (_event, args) => {
    const [id, answers] = args;
    if (typeof id !== 'string' || id === '') return done(false);
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(false);
    const picked = asAnswers(answers);
    const took = sessionAt(open, where)?.answerAsked(id, picked) ?? false;
    if (took) answered(open, where);
    return done(took);
  });

  handle<boolean>(CHANNEL.answer, async (_event, args) => {
    const [callId, decision] = args;
    if (typeof callId !== 'string' || (decision !== 'yes' && decision !== 'no')) return done(false);
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(false);
    const took = sessionAt(open, where)?.answer(callId, decision as Decision) ?? false;
    if (took) answered(open, where);
    return done(took);
  });
}
