/** Add-ons, skills, workflows and the commands a project always runs. */

import { app } from 'electron';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { ADVISOR_PACKAGE, fromPackage } from '../../src/agent/advisor';
import { advisorScopeSaid, defaultAgentDir, packageHost } from '../../src/agent/pi/adapter';
import { type AddonCommand, pickerCommands } from '../../src/agent/pi/commands';
import { openingFor } from '../../src/agent/pi/conversations';
import { extensionsIn } from '../../src/agent/pi/extension-probe';
import {
  extensionRows,
  type SeenHere,
  type SessionHere,
} from '../../src/agent/pi/extension-states';
import {
  CANNOT_STOP,
  npmSetup,
  type Pack,
  packageShelf,
  reloadWords,
} from '../../src/agent/pi/packages';
import { availableSkills, skillContents, skillNamed } from '../../src/agent/pi/skills';
import { availableWorkflows } from '../../src/agent/pi/workflows';
import { writeAtomically } from '../../src/lib/atomic';
import {
  type AddonHere,
  type AddonReport,
  type AlwaysDoes,
  type CarriedExtension,
  CHANNEL,
  type ExtensionHere,
  type Skill,
  type StoppedAddition,
  type Where,
  whereIn,
  type Workflow,
} from '../../src/lib/ipc';
import { trusting } from '../../src/projects/carried';
import { openWith } from '../../src/shell/editors';
import { alwaysFile, alwaysFrom, alwaysText, rowsAsGiven, rowsFrom } from '../../src/work/always';
import { brewOnPath } from '../../src/work/storage';
import type { Workflow as WorkflowFile } from '../../src/work/workflows';
import { plainTrouble } from '../plainly';
import { addonProcesses } from '../processes';
import { addonAsks, readAnswer } from '../shell/addon-asks';
import { folderFor } from '../shell/checkouts';
import { startConversation } from '../shell/conversations';
import { spawned } from '../shell/log';
import { npmInReach } from '../shell/machine';
import { editor, preferences, trustsIn } from '../shell/preferences';
import { conversationAt, projectAt, putDown, sessionAt, workspaces } from '../shell/projects';
import { send, tell } from '../shell/window';
import { couldNotOpenEditor, detailsOf, done, fail, NO_EDITOR, NOTHING_OPEN } from '../shell/words';
import type { Handle } from './handle';

/**
 * The `/` picker's list, and what each row will actually do.
 *
 * A way of working is a prompt file; an add-on's command runs in Pi's command
 * context. Both are rows, because somebody looking for a thing to do should not
 * have to know which of the two wrote it — but the row carries the difference,
 * since one of them is a sentence and the other is not.
 */
function rowsForThePicker(
  workflows: readonly WorkflowFile[],
  addons: readonly AddonCommand[],
): readonly Workflow[] {
  const byCommand = new Map(workflows.map((one) => [one.command, one]));
  return pickerCommands(workflows, addons).map((row) => {
    const workflow = byCommand.get(row.command);
    if (row.runs === 'workflow') {
      return {
        command: row.command,
        name: row.name,
        description: row.description,
        hint: workflow?.hint ?? null,
        source: workflow?.source ?? 'global',
      };
    }
    return {
      command: row.command,
      name: row.name,
      description: row.description,
      hint: null,
      source: 'extension' as const,
      from: row.from,
      shadowed: row.shadowed,
    };
  });
}

/** Whether Homebrew is on the path, asked once. It decides whether the npm line
 *  on the add-ons screen offers `brew install node` or the download page on its
 *  own. */
let brewIsHere: boolean | null = null;

/** One shelf per run. Building it reads settings off disk, and the screen it
 *  feeds is opened over and over. */
let shelf: Awaited<ReturnType<typeof openShelf>> | null = null;

const openShelf = async () => {
  const folder = workspaces.current?.path ?? app.getPath('home');
  const built = packageShelf(await packageHost(await defaultAgentDir(), folder));
  // Every change reports itself while it happens: an install is a minute of
  // npm, and a minute of nothing is what a person reads as broken.
  built.watching((progress) => tell({ says: progress.says, done: progress.done }));
  return built;
};

const theShelf = async () => (shelf ??= await openShelf());

/**
 * Which add-ons a change landed under, per open session.
 *
 * Keyed by the session itself rather than by its path: a conversation opened
 * again later is a session built after the change, which is running what is
 * on disk and has nothing to reload.
 */
const changedUnder = new WeakMap<object, Set<string>>();

/**
 * Every conversation that was open when the add-ons changed.
 *
 * A session is built with the add-ons that were installed at the moment it
 * opened — their factories ran, their tools were registered into it. Nothing
 * about a change afterwards reaches one that is already going, so each of
 * them is told, and each of them will be built again the next time somebody
 * opens it.
 */
function markActivationPending(says: string, id: string): void {
  // Every open conversation in every open project: an add-on is installed for
  // the whole app, so a session in another project is just as much built from
  // the set of add-ons that no longer matches.
  for (const open of workspaces.open) {
    for (const one of open.held.sessions.open) {
      const under = changedUnder.get(one.held) ?? new Set<string>();
      under.add(id);
      changedUnder.set(one.held, under);
      one.held.markActivationPending(says);
      send(open.path, { type: 'notice', what: says }, one.path);
    }
  }
}

/**
 * Every add-on this project can see, one row each, in the eight states.
 *
 * Three answers that cannot be read off one another: where an add-on lives
 * and where it came from (the disk), whether the project's own copy has been
 * said yes to (this shell), and what each open conversation's loader did with
 * it (only a built session knows). This is where they are joined.
 */
async function addonsHere(where: Where): Promise<readonly ExtensionHere[]> {
  const open = projectAt(where);
  const projectRoot = open?.path ?? '';
  const agentDir = await defaultAgentDir();
  // A folder that cannot be read is nothing to draw, not a failure to report:
  // the list is the answer, and an empty one says so.
  const found = await extensionsIn(agentDir, projectRoot).catch(() => []);
  // The project's own answer, from the store rather than from a session: with
  // no conversation open there is still a decision, and it is this one.
  const trusted = await trustsIn(projectRoot);
  const npmRoot = join(agentDir, 'npm', 'node_modules');
  const root =
    projectRoot === '' ? '' : projectRoot.endsWith(sep) ? projectRoot : projectRoot + sep;

  const seen: SeenHere[] = found.map((one) => {
    const mine = root !== '' && one.where.startsWith(root);
    return {
      id: one.id,
      version: one.version,
      where: one.where,
      cameFrom: mine ? 'carried' : one.where.startsWith(npmRoot) ? 'installed' : 'loose',
      inThisProject: mine,
      // A folder's own copy stays off until this shell records a yes, and one
      // it could not fingerprint is not a yes anybody could have given.
      needsTrust: mine && !trusted(one.id),
      filesMissing: one.missing.length > 0,
      // The advisor keeps one setting for the whole computer, and this is the
      // one place a person can read that. The picker that chooses it cannot
      // say it: what the setting is doing depends on which conversation is
      // holding it, which only the sessions in this process know.
      limit: fromPackage(one.where, ADVISOR_PACKAGE) ? advisorScopeSaid(agentDir) : null,
    };
  });

  const sessions: SessionHere[] =
    open === null
      ? []
      : [...open.held.sessions.open].map((one) => ({
          name: one.name,
          pending: [...(changedUnder.get(one.held) ?? [])],
          reports: one.held.extensions(),
        }));

  return extensionRows(seen, sessions);
}

export function registerAddons(handle: Handle): void {
  /* A skill's own file, opened in the editor. The window names the row, never
     the path: a skill lives outside the project as often as in it, so the one
     safe way to reach it is to look it up in the library again. */
  handle<null>(CHANNEL.openSkillFile, async (_event, args) => {
    const [id] = args;
    if (typeof id !== 'string' || id === '') return fail(NOTHING_OPEN);
    const open = projectAt(whereIn(args));
    const skill = await skillNamed(open?.path ?? null, await defaultAgentDir(), id);
    if (skill === null) {
      return fail({
        what: 'That skill is no longer installed.',
        because: 'The library changed since it was opened, so I did not open a different file by mistake.',
        actionLabel: 'Refresh skills',
      });
    }
    const found = await editor();
    if (found === null) return fail(NO_EDITOR);
    try {
      await openWith(found, skill.path);
      return done(null);
    } catch (cause) {
      return fail(couldNotOpenEditor(found.name, cause));
    }
  });

  /** What the open project brought with it. Read off the session that is
   *  already running: the list is worked out while its extensions load, so
   *  there is nothing here to go and look up. */
  handle<readonly CarriedExtension[]>(CHANNEL.carried, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    return done(open === null ? [] : sessionAt(open, where)?.carried ?? []);
  });

  /**
   * Say yes to one of them, or take it back.
   *
   * Extensions are decided when a session is built, so the session is built
   * again — the conversation on screen is reopened by its own path, which is
   * the same door "start a new conversation" goes through. Without that the
   * switch would be a promise about the next time somebody opened the folder.
   */
  handle<readonly CarriedExtension[]>(CHANNEL.trustCarried, async (_event, args) => {
    const [id, trust] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '' || typeof trust !== 'boolean') return fail(NOTHING_OPEN);

    const file = await preferences();
    await file.change({ trusted: trusting(file.all().trusted, open.path, id, trust) });

    const held = open.held;
    const was = conversationAt(held, whereIn(args));
    // Rebuilding the conversation ends it, and ending it kills whatever it has
    // working. The switch is remembered above either way, so it takes effect
    // the moment this conversation is next started rather than by stopping it
    // mid-sentence.
    if (was !== null && (was.held.working || was.held.listening)) {
      return done(was.held.carried);
    }
    const carryOn = was?.held.conversation ?? null;
    if (was !== null) putDown(held, was.path);
    const started = await startConversation(open, openingFor(carryOn), was?.path);
    if (!started.ok) return started;
    return done(started.value.session.carried);
  });

  /**
   * The answer to something an add-on asked.
   *
   * Answered once: a second press, a press after Stop, or an answer to a
   * question that has already gone comes back as "no longer waiting" rather
   * than as a second answer. The shape is checked here because the renderer is
   * not trusted with it, and an answer of the wrong shape is dropped.
   */
  handle<null>(CHANNEL.extensionAnswer, (_event, args) => {
    const [requestId, answer] = args;
    if (typeof requestId !== 'string' || requestId === '') return Promise.resolve(fail(NOTHING_OPEN));
    const waiting = addonAsks.get(requestId);
    if (waiting === undefined) {
      return Promise.resolve(
        fail({
          what: 'That question is no longer waiting.',
          because: 'It was answered already, or the run it belonged to has stopped.',
          actionLabel: 'Got it',
        }),
      );
    }
    const settled = readAnswer(answer);
    if (settled === null) return Promise.resolve(fail(NOTHING_OPEN));
    waiting.settle(settled);
    return Promise.resolve(done(null));
  });

  handle<readonly Pack[]>(CHANNEL.packages, async (_event, args) => {
    const [term] = args;
    try {
      const asked = typeof term === 'string' ? term.trim() : '';
      const found = await (await theShelf())[asked === '' ? 'mine' : 'browse'](asked);
      return done(found);
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause);
      return fail(plainTrouble(raw, detailsOf(cause)));
    }
  });

  handle<readonly Pack[]>(CHANNEL.addPackage, async (_event, args) => {
    const [id] = args;
    if (typeof id !== 'string' || id === '') return fail(NOTHING_OPEN);
    /* The install is ours now, so the only thing that still has to be here
       first is npm itself: no manager means no install, and saying so before
       the press beats the installer's own words after it. */
    if (!(await npmInReach())) {
      return fail({
        what: 'Adding an add-on needs npm, and this computer does not have it on the path.',
        because: 'Install Node, or start Graphe from a terminal that has it.',
        actionLabel: 'Got it',
      });
    }
    const shelved = await theShelf();
    const added = await shelved.add(id);
    if (!added.ok) {
      // Somebody pressed Stop. That is not a failure of the work: the line
      // saying what was left on disk has already gone out, and the list is
      // read again so the row matches the folder.
      if (added.stopped === true) return done(await shelved.mine());
      return fail({
        what: 'I could not add that.',
        because: added.why,
        actionLabel: 'Got it',
        // The installer's own last lines, for whoever wants them: a failure
        // nobody can read is a failure nobody can act on.
        ...(added.logs === undefined ? {} : { details: added.logs.join('\n') }),
      });
    }
    markActivationPending(reloadWords(added.change), added.change.id);
    return done(await shelved.mine());
  });

  handle<readonly Pack[]>(CHANNEL.removePackage, async (_event, args) => {
    const [id] = args;
    if (typeof id !== 'string' || id === '') return fail(NOTHING_OPEN);
    const shelved = await theShelf();
    const change = await shelved.remove(id);
    markActivationPending(reloadWords(change), change.id);
    return done(await shelved.mine());
  });

  /**
   * End the change that is running, and say what it left.
   *
   * The sentence is the shelf's own, because the shelf is the only thing that
   * read the folder once the installer had gone: "nothing was installed" and
   * "1.9.0 is on disk" are different answers, and the person about to press Add
   * again needs the true one.
   */
  handle<StoppedAddition>(CHANNEL.stopPackage, async () => {
    const shelved = await theShelf();
    const outcome = await shelved.stop();
    // Read again so the row matches the folder. A list that cannot be read
    // leaves the screen as it was rather than emptying it.
    const packs = await shelved.mine().catch(() => null);
    return done(packs === null ? { ...outcome } : { ...outcome, packs });
  });

  handle<readonly Skill[]>(CHANNEL.skills, async (_event, args) => {
    const open = projectAt(whereIn(args));
    const skills = await availableSkills(open?.path ?? null, await defaultAgentDir());
    return done(skills);
  });

  /** What this project does without being asked. Read fresh each time: the file
   *  is the whole feature, so a change to it must show at once. */
  handle<AlwaysDoes>(CHANNEL.alwaysDoes, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done({ file: '', rows: [], trouble: null });
    const file = alwaysFile(folderFor(open, where));
    const text = await readFile(file, 'utf8').catch(() => null);
    return done({ file, rows: rowsFrom(text), trouble: alwaysFrom(text).trouble });
  });

  /** The same list, written back whole. The file is the feature, so the window
   *  never patches it: it hands over every row it is showing. */
  handle<AlwaysDoes>(CHANNEL.alwaysWrite, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const file = alwaysFile(folderFor(open, where));
    const rows = rowsAsGiven(args[0]);
    await mkdir(dirname(file), { recursive: true }).catch(() => undefined);
    await writeAtomically(file, alwaysText(rows));
    return done({ file, rows, trouble: null });
  });

  /* The `/word` ways of working. The body stays here — the window gets only
     what it needs to list them in a `/` menu and to hold the typed words. */
  handle<readonly Workflow[]>(CHANNEL.workflows, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    const all = await availableWorkflows(open?.path ?? null, await defaultAgentDir());
    // Both kinds in one list: a `/word` nobody has to know the origin of before
    // typing it. The add-on's commands come from the session in front, read now
    // rather than remembered, so the row cannot outlive what offers it.
    const session = open === null ? null : sessionAt(open, where);
    return done(rowsForThePicker(all, session?.commands() ?? []));
  });

  handle<AddonReport>(CHANNEL.addons, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    const says: Record<string, string> = {};
    /* One entry per add-on, not per session: the same add-on loaded into three
       conversations is one thing somebody sets. */
    const each = new Map<string, AddonHere>();
    for (const one of open?.held.sessions.open ?? []) {
      for (const addon of one.held.addons) {
        says[addon.name] = addon.says;
        each.set(addon.name, addon);
      }
    }
    const running = await addonProcesses(
      process.pid,
      spawned.all().map((one) => one.pid),
    ).catch(() => 0);
    /* Whether a change in flight can be ended is asked before it is drawn, so
       the screen shows a line about a change nobody can stop rather than a
       press that only ever fails. A shelf that cannot even be built is one that
       cannot end anything. */
    const canStop = await theShelf()
      .then((built) => built.canStop)
      .catch(() => false);
    brewIsHere ??= await brewOnPath();
    return done({
      says,
      each: [...each.values()],
      running,
      here: await addonsHere(where),
      setup: npmSetup({ npm: await npmInReach(), brew: brewIsHere }),
      stopping: { canStop, says: CANNOT_STOP },
    });
  });

  handle<string>(CHANNEL.skillText, async (_event, args) => {
    const [id] = args;
    if (typeof id !== 'string' || id === '') return fail(NOTHING_OPEN);
    const open = projectAt(whereIn(args));
    const skill = await skillNamed(open?.path ?? null, await defaultAgentDir(), id);
    if (skill === null) {
      return fail({
        what: 'That skill is no longer installed.',
        because: 'The library changed since it was opened, so I did not read a different file by mistake.',
        actionLabel: 'Refresh skills',
      });
    }
    try {
      return done(await skillContents(skill));
    } catch (cause) {
      return fail(plainTrouble('I could not open that skill.', detailsOf(cause)));
    }
  });
}
