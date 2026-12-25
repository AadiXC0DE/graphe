/** The desktop shell.
 *
 * Two jobs, and it is worth being blunt about why they are in the same file.
 *
 * 1. It owns the window, and everything about that window is a security choice
 *    rather than a preference: context isolation on, Node off, sandbox on,
 *    navigation nailed to our own origin. The renderer will eventually be asked
 *    to display a preview of whatever the agent just built, which is to say
 *    somebody else's HTML. A renderer with Node in it is one `require` away from
 *    the user's home directory.
 *
 * 2. It owns the agent session, because Pi is Node-only and the renderer is not
 *    allowed to know Pi exists (notes/strategy/ARCHITECTURE.md). Everything the
 *    window can ask for is the six verbs in src/lib/ipc.ts, and every answer is
 *    a `Result` — nothing throws across the wire, because an exception crossing
 *    IPC arrives on the other side as "Error invoking remote method", and that
 *    is not a sentence we are willing to show anyone.
 *
 * ## Failing without a model connected
 *
 * The common case for anybody opening this for the first time is that they have
 * not connected an account, so `createSession` throws. That is not an error
 * condition to log; it is the most likely thing that will happen, and it gets a
 * written sentence here rather than a stack trace in the window.
 */

import { pathIsWide } from './shell/launch';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  Menu,
  nativeImage,
  shell,
} from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { ADVISOR_PACKAGE, fromPackage } from '../src/agent/advisor';
import {
  advisorScopeSaid,
  connection as readConnection,
  connectToProvider,
  type Conversation,
  type Decision,
  defaultAgentDir,
  disconnectProvider,
  discoveredAccounts,
  type FoundAccount,
  type GrapheSession,
  importAccount,
  packageHost,
  warmUp,
} from '../src/agent/pi/adapter';
import { type AddonCommand, pickerCommands, routeFor } from '../src/agent/pi/commands';
import { browserFolder, forgetLogins } from '../src/agent/pi/computer';
import { openingFor, openingIn } from '../src/agent/pi/conversations';
import { extensionsIn } from '../src/agent/pi/extension-probe';
import { extensionRows, type SeenHere, type SessionHere } from '../src/agent/pi/extension-states';
import { fetchHelper } from '../src/agent/pi/helper';
import {
  checkServer,
  forgetSignIn,
  inProject,
  mcpFile,
  readMcpConfig,
  savingFrom,
  writeMcpConfig,
} from '../src/agent/pi/mcp';
import {
  CANNOT_STOP,
  npmSetup,
  type Pack,
  packageShelf,
  reloadWords,
} from '../src/agent/pi/packages';
import { projectContextBlock, sharedFrom } from '../src/agent/pi/project-context';
import { REACHABLE } from '../src/agent/pi/reach';
import {
  availableSkills,
  selectedSkills,
  skillContents,
  skillNamed,
  skillsShippedWith,
} from '../src/agent/pi/skills';
import { SKILL_BUDGET, standingWords, withinBudget } from '../src/agent/pi/standing';
import { availableWorkflows, workflowNamed } from '../src/agent/pi/workflows';
import type { RunningPiece, WaitingSend } from '../src/agent/types';
import { fleet } from '../src/cost/fleet';
import { createLimit } from '../src/cost/limits';
import { limitReached } from '../src/cost/phrasing';
import { readAppearance } from '../src/design/appearance';
import { paletteFrom } from '../src/design/artifacts';
import { forgetEverything } from '../src/diff/capture';
import { conflictWords, readConflict } from '../src/diff/conflict';
import { inFlight } from '../src/domain/conversations';
import { newRunId } from '../src/domain/identity';
import { cannotOpen, everythingIn, looksBinary, markChanged, tooBig } from '../src/files/listing';
import { bothChanged, nothingToTake } from '../src/history/attempts';
import { ProjectHistory } from '../src/history/repo';
import { chooseSetupFiles, installDependencies, installPlanAt } from '../src/history/seeding';
import { Timeline } from '../src/history/timeline';
import {
  beforeBringingWorkIn,
  blockingChanges,
  bringBack,
  bringBackWords,
  dropWorktree,
  holdsWork,
  type Landing as HowItLands,
  landingWords,
  landWorktree,
  ownCopyWords,
  repoKeyOf,
  sameRepository,
  sharedBase,
  uncommittedWork,
  worktreeWords,
} from '../src/history/worktree';
import { writeAtomically } from '../src/lib/atomic';
import {
  type AddonHere,
  type AddonReport,
  type AlwaysDoes,
  type AppNotice,
  asViewShown,
  type AttachmentCopy,
  type Away,
  type CarriedExtension,
  CHANNEL,
  type ComputerStatus,
  type ConnectedHealth,
  type ConnectedState,
  type ConnectionState,
  type ConnectOutcome,
  type ExtensionHere,
  type Fetched,
  type FilesRead,
  type Hatches,
  type HowFar,
  type KeptAttachments,
  type MigrationNow,
  type ModelChoice,
  modelKey,
  type OpenedProject,
  type Overview,
  type Preferences,
  type PromptOptions,
  type PullCheck,
  type PullComment,
  type PutBack,
  type RecentProject,
  type RepoLook,
  type RepoOverview,
  type Result,
  type ReviewClash,
  type ReviewDecided,
  type ReviewEntry,
  type ReviewOpened,
  type Room,
  type SavedVersion,
  type SetupHere,
  type SetupState,
  type ShowOutcome,
  type Skill,
  type SpendLimit,
  type SpendSummary,
  type StoppedAddition,
  type StorageNow,
  type StyleToken,
  type TerminalKind,
  type TerminalSession,
  type TextRead,
  type ThinkingLevel,
  type TrashView,
  type Trouble,
  type ViewShown,
  type Where,
  whereIn,
  type Workflow,
  type WorktreePlan,
} from '../src/lib/ipc';
import { drainQueued } from '../src/lib/queue';
import { themeFrom } from '../src/lib/theme';
import type { TokenUsageView } from '../src/lib/token-days';
import { type Page, pagesIn } from '../src/preview/pages';
import { makeAndServe } from '../src/preview/show';
import { asAddress, type Said, saidFrom } from '../src/preview/tabs';
import { trusting } from '../src/projects/carried';
import { FlowFile, FlowFileUnreadable } from '../src/projects/flows';
import { GoalFile } from '../src/projects/goals';
import { keepsLogins } from '../src/projects/logins';
import { keeping } from '../src/projects/preferences';
import type { Workspace } from '../src/projects/workspaces';
import { notHere, runHelper } from '../src/share/run';
import { openWith } from '../src/shell/editors';
import { afterWords } from '../src/work/after';
import {
  ALWAYS_TEMPLATE,
  alwaysFile,
  alwaysFrom,
  alwaysText,
  isAlwaysFile,
  rowsAsGiven,
  rowsFrom,
} from '../src/work/always';
import { saysCannotKeep } from '../src/work/board';
import { addTasks, replaceKeepingTicks } from '../src/work/buildplan';
import {
  canStart,
  type Flow as CanvasFlow,
  readFlowStrict,
  type Run as CanvasRun,
  type Standing,
  withFlow,
  withoutFlow,
} from '../src/work/canvas';
import { asComputerUse } from '../src/work/computeruse';
import { handoffMessage } from '../src/work/continuing';
import { type Goal, readStoredGoal } from '../src/work/goal';
import { keyOf } from '../src/work/owner';
import { type FolderFacts, whyNotRelink } from '../src/work/recovery';
import {
  chooseFile,
  decide,
  filesToTake,
  landsAsOneCommit,
  markRead,
  reviewWords,
  staleDecision,
  withoutEntry,
} from '../src/work/reviewqueue';
import {
  brewOnPath,
  canClear,
  folderNamed,
  measureFolders,
  saysStorage,
  sweep,
  whatToSweep,
} from '../src/work/storage';
import { endStrays } from '../src/work/strays';
import { promptFor, type Workflow as WorkflowFile, workflowWords } from '../src/work/workflows';
import { type WorkspaceFacts, workspaceWords } from '../src/work/workspaces';
import { changedAcross, SEVERAL_CHILDREN } from './childRepos';
import { menuTemplate } from './menu';
import { knownTrouble, plainTrouble } from './plainly';
import { preparePrWorktree } from './prWorktree';
import { addonProcesses } from './processes';
import { sameRuntime } from './services/answering';
import { copyOf, type Incoming, keep } from './services/attachment-store';
import { continued, drive, LANE_0, resumed, stopped } from './services/flow-runner';
import { MARKER_FILE, readMarker } from './services/migration-service';
import { diffKey, fileKey, fileRevision, listingKey, listRevision } from './services/readings';
import { readTokensFor } from './services/tokens';
import { emptyTrash, listTrash, moveToTrash, restoreFromTrash, TRASH_RULE } from './services/trash';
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
} from './services/workspace-registry';
import {
  abandonPrompts,
  dialogueFor,
  FIGMA_SECRET,
  figmaCredential,
  kept_secrets,
  openTheSignIns,
  pendingPrompts,
} from './shell/accounts';
import { addonAsks, readAnswer, withdrawAsks } from './shell/addon-asks';
import { answering, chooseAModelIfNoneIs, thinkingFor, whoCanAnswer } from './shell/answers';
import { imageCards, paperWords, whatWasAttached } from './shell/attachments';
import {
  keepGoing,
  pickUpWhereWeLeftOff,
  runWhatCan,
  saysHeldWork,
  stopWhatFollows,
} from './shell/away';
import {
  type AwayDesk,
  awayDesks,
  awayNow,
  forgetNote,
  noteDown,
  stillGoing,
  stopEverythingAway,
  writeDownWhatWasGoing,
} from './shell/away-desk';
import { previewOf, sayPointed, stopWatching, watchTheBrowser } from './shell/browser';
import { runnerPortFor, standingAt } from './shell/canvas-lanes';
import {
  beginRun,
  clearStartingFlowRun,
  driverGate,
  drivingFlowRuns,
  invalidatedFlowRuns,
  keepStoppedOnDisk,
  liveRunKey,
  liveRuns,
  nextFlowRunGeneration,
  NOT_RUNNING,
  pushFlow,
  RUNNING_ALREADY,
  settledRun,
  startingFlowRuns,
  stoppingBarrier,
  stoppingFlowRuns,
  withRunFor,
} from './shell/canvas-runs';
import { watchTheCeiling } from './shell/ceiling';
import {
  checkoutEntryFor,
  childRepoFor,
  dependenciesIn,
  folderFor,
  installs,
  nameBranchAfter,
  planForNewWorktree,
  putAwayCheckoutAt,
  putDownCopyConversation,
  reopenCheckout,
  runInstall,
  saveCheckouts,
  sessionsFolder,
  setupHereOf,
  stopCopyConversation,
  timelineFor,
} from './shell/checkouts';
import { answered, askingSomebody, continuations, ours } from './shell/continuations';
import {
  answerWith,
  conversationsInProject,
  firstThingAsked,
  lastThingSaid,
  openedFrom,
  readOnlyOpening,
  startConversation,
  type Started,
  startInNewWorktree,
  withNote,
  workspaceTrouble,
} from './shell/conversations';
import { copiesOfProject, sweepStrayCheckouts, whatIsLyingAround } from './shell/copies';
import {
  atPage,
  cannotShowFile,
  fileInProject,
  fileReadings,
  filesUnder,
  inside,
  insideFolder,
  listingReadings,
} from './shell/files';
import {
  runsHere,
  takeBackFromTheFolder,
  tellTheFolderLine,
  waitingForTheFolder,
  workspaceLocks,
} from './shell/folder-line';
import { forwardTo, type Speaking } from './shell/forwarding';
import {
  artifactsIn,
  gitRun,
  gitRunHereFor,
  mergeFileText,
  mergeTrouble,
  previewForPanel,
  readBranches,
  readGitStatus,
  readGitStatusWithLines,
  readRepoOverview,
  versionsOf,
  worktreeTrouble,
} from './shell/git';
import {
  GH_WORDS,
  ghComment,
  ghJSON,
  ghOpenPr,
  ghText,
  githubRepo,
  NOT_GITHUB,
  pullCheck,
  readChecks,
  readPullComments,
  readRepo,
  whereThisFolderIs,
} from './shell/github';
import { diagnosticsNow, sayWentWrong, withMenuClicks } from './shell/health';
import { log, spawned } from './shell/log';
import {
  npmInReach,
  runtimeVersion,
  sayAppWide,
  sayIfTheRuntimeIsNotThePinnedOne,
  watchForANewerOne,
  whatIsMissing,
} from './shell/machine';
import { migrateWorkspacesOnce, migrationNow, runWorkspaceMigration } from './shell/migration';
import { showWhatIsWaiting } from './shell/notify';
import { openProject } from './shell/open-project';
import { createWindow } from './shell/open-window';
import {
  dropPageView,
  makePageView,
  pageNamed,
  pageSaid,
  pageView,
  setPageProject,
} from './shell/page';
import {
  buildPlanFile,
  listAddress,
  onePlanAtATime,
  pushBuildPlan,
  readBuildPlan,
  readStoredPlan,
  writeBuildPlan,
} from './shell/plans';
import {
  computerUseFacts,
  editor,
  editorsHere,
  factsFrom,
  onePreference,
  preferences,
  preferencesNow,
  recents,
  rememberedProjects,
  syncComputerUse,
  terminalsHere,
  trustsIn,
} from './shell/preferences';
import {
  addressOf,
  closeSession,
  conversationAt,
  type Held,
  keepConversation,
  named,
  projectAt,
  putDown,
  readWhatWasRunning,
  sessionAt,
  states,
  stillWriting,
  workingAt,
  workspaces,
} from './shell/projects';
import {
  addressFor,
  chosenHere,
  loadWorkspaceIndex,
  localWorkspaceFor,
  recordedWorkspace,
  rememberLineage,
  rememberRepo,
  saveWorkspaceIndex,
  setWorkspaceIndex,
  workspaceIndex,
} from './shell/registry';
import {
  checkoutForReview,
  insideProject,
  isFileVerdict,
  isReviewVerdict,
  readToldAboutReview,
  reviewDiff,
  reviewDiffReadings,
  reviewRepo,
  reviewRows,
  reviewSnapshotOf,
  saveReviewQueue,
  staleTrouble,
} from './shell/review';
import { endStrayServers, noteServers } from './shell/servers';
import { sweepScratch } from './shell/standing';
import { terminals } from './shell/terminals';
import {
  applyContentPolicy,
  applyPermissionPolicy,
  fromOurWindow,
  guardNavigation,
  mainWindow,
  send,
  tell,
  wire,
} from './shell/window';
import {
  COULD_NOT_TIDY,
  couldNotOpenEditor,
  couldNotSay,
  couldNotShow,
  couldNotTakeBack,
  detailsOf,
  DID_NOT_HEAR,
  done,
  fail,
  filesMovedIn,
  historyTrouble,
  NO_CHECKOUT_HERE,
  NO_EDITOR,
  NO_SUCH_ENTRY,
  NO_SUCH_VERSION,
  NO_TERMINAL,
  noAccountConnected,
  NOT_A_FOLDER,
  NOT_A_YES_OR_NO,
  NOT_GOING_ANY_MORE,
  NOT_THIS_PAGE,
  NOTHING_OPEN,
  NOTHING_TO_INSTALL,
  NOTHING_TO_SHOW,
  PICKER_FAILED,
  REVIEW_WORK_GONE,
  SEVERAL_PROJECTS,
} from './shell/words';
import { readTokenUsage } from './tokens';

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

/** A window-typed `FoundAccount` checked at the door: only a handful of
 *  fields, each of them a short string from a closed set. The one field a
 *  person could mistype is `providerId`, and a wrong one simply finds no
 *  credential to carry. */
function isFoundAccount(value: unknown): value is FoundAccount {
  if (typeof value !== 'object' || value === null) return false;
  const one = value as Record<string, unknown>;
  return (
    typeof one.providerId === 'string' &&
    one.providerId !== '' &&
    typeof one.name === 'string' &&
    one.name.length <= 40 &&
    (one.kind === 'api-key' || one.kind === 'sign-in') &&
    (one.source === 'opencode' || one.source === 'codex')
  );
}

let runsSoFar = 0;

/** The window is reloaded once after it stops, never in a loop. */
let reloadedAlready = false;

/** Whether Homebrew is on the path, asked once. It decides whether the npm line
 *  on the add-ons screen offers `brew install node` or the download page on its
 *  own. */
let brewIsHere: boolean | null = null;

/** Everything this project has going, as the window draws it. */
async function connectedNow(path: string): Promise<ConnectedState> {
  const config = await readMcpConfig(path);
  return {
    tools: config.servers.map((one) => ({
      name: one.name,
      command: one.command,
      args: one.args === undefined ? [] : [...one.args],
      ...(one.address === undefined ? {} : { address: one.address }),
    })),
    file: mcpFile(path),
    trouble: config.trouble ?? null,
    skipped: config.skipped === undefined ? [] : [...config.skipped],
  };
}

const IGNORED: Trouble = {
  what: 'I ignored that.',
  because: 'It did not come from this window.',
  actionLabel: 'Got it',
};

/**
 * Channels that never start a program, so they never wait for the login shell.
 *
 * Widening PATH asks `$SHELL -lc`, which can take up to ten seconds on a shell
 * with a slow profile — and every call went through it, so the first thing
 * somebody did after launch stalled for no reason. Only what spawns waits.
 */
const NEEDS_NO_PROGRAMS = new Set<string>([
  CHANNEL.preferences,
  CHANNEL.setShowMe,
  CHANNEL.setTheme,
  CHANNEL.setThinking,
  CHANNEL.setAdvisorThinking,
  CHANNEL.setAdvisorGate,
  CHANNEL.setAddons,
  CHANNEL.appVersion,
  CHANNEL.diagnostics,
  CHANNEL.credentialsKept,
  CHANNEL.keepCredential,
  CHANNEL.buildPlan,
  CHANNEL.buildSave,
  CHANNEL.buildAdvance,
  CHANNEL.buildCancel,
  CHANNEL.continuationStop,
  CHANNEL.goalLoad,
  CHANNEL.goalSave,
  CHANNEL.goalClear,
  // Neither reaches for a program: reading the record, and showing a folder.
  CHANNEL.migration,
  CHANNEL.showBackups,
]);

function handle<T>(channel: string, run: (event: IpcMainInvokeEvent, args: unknown[]) => Promise<Result<T>>): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<Result<T>> => {
    if (!fromOurWindow(event)) return fail<T>(IGNORED);
    try {
      // Nothing anybody presses should reach for `gh` before we know where it
      // is — but a preference does not reach for anything, and used to wait
      // just the same.
      if (!NEEDS_NO_PROGRAMS.has(channel)) await pathIsWide();
      return await run(event, args);
    } catch (cause) {
      // Nothing below is expected to throw. If one does, the window still gets a
      // sentence rather than a rejected promise it has no way to describe — and
      // the sentence says what is true, which is that this stopped somewhere
      // unknown rather than that the world is unchanged.
      return fail<T>({
        what: 'Something went wrong on my side, and this did not finish.',
        because:
          'Part of it may have gone through already, and I cannot tell from here how much did. Check how things stand before trying again.',
        actionLabel: 'Got it',
        details: detailsOf(cause),
      });
    }
  });
}

/** The connection in progress, if any. One at a time: two browser sign-ins
 *  would be two windows nobody is watching. */
let connecting: AbortController | null = null;

function register(): void {

  handle<OpenedProject>(CHANNEL.openProject, async (_event, args) => {
    const [path] = args;
    if (typeof path !== 'string' || path.trim() === '') return fail(NOT_A_FOLDER);
    return openProject(path);
  });

  handle<readonly RecentProject[]>(CHANNEL.recentProjects, async () =>
    done(await rememberedProjects()),
  );

  handle<readonly RecentProject[]>(CHANNEL.forgetProject, async (_event, args) => {
    const [path] = args;
    if (typeof path === 'string' && path.trim() !== '') {
      // The list, and only the list. Nothing of theirs on disk is touched, ever.
      await (await recents()).forget(path);
      workspaces.close(resolve(path));
      // Ours, though, goes. Somebody who has just said "I am done with this
      // project" should not be left holding a folder of our screenshots of it.
      await forgetEverything(resolve(path));
      // And nothing of theirs goes on happening on its own for a project they
      // have just put down.
      const desk = awayDesks.get(resolve(path));
      if (desk !== undefined) {
        for (const run of desk.runs.values()) {
          run.held.stop();
          run.session?.dispose();
        }
        for (const piece of desk.bench.pieces) forgetNote(desk, piece.id);
        for (const held of desk.chain.waiting) forgetNote(desk, held.id);
        await desk.bench.clear().catch(() => undefined);
        awayDesks.delete(resolve(path));
      }
    }
    return done(await rememberedProjects());
  });

  handle<readonly SavedVersion[]>(CHANNEL.versions, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done([]);
    try {
      return done(await versionsOf(await timelineFor(open, where)));
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<RepoLook>(CHANNEL.repoLook, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    try {
      return done(await readRepo({ path: folderFor(open, where) }));
    } catch (cause) {
      return fail(plainTrouble(
        'I could not read the github folder.',
        detailsOf(cause),
      ));
    }
  });

  handle<null>(CHANNEL.repoComment, async (_event, args) => {
    const [number, body] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0 || typeof body !== 'string' || body.trim() === '') {
      return fail(plainTrouble('There was nothing to post.'));
    }
    const folder = folderFor(open, whereIn(args));
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble('This folder does not look like a github repository.'));
    const exit = await ghComment(folder, full, number, body);
    return exit === 0 ? done(null) : fail(plainTrouble('The comment did not reach github.'));
  });

  /* The pull request screen's own reads. Each one resolves the repository first,
     because a folder with no github remote is a different answer from a `gh`
     that would not talk, and only one of the two is worth retrying. */

  handle<string>(CHANNEL.prDiff, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await ghText(folder, ['pr', 'diff', String(number), '-R', full]);
    if (!asked.ok) return fail(plainTrouble('I could not read this pull request.', asked.because));
    return done(String(asked.value));
  });

  handle<readonly PullCheck[]>(CHANNEL.prChecks, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await readChecks(folder, full, number);
    if (!asked.ok) return fail(plainTrouble('I could not read the checks.', asked.because));
    if (!Array.isArray(asked.value)) return done([]);
    return done((asked.value as Record<string, unknown>[]).map(pullCheck));
  });

  handle<string>(CHANNEL.prCheckout, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await ghText(folder, ['pr', 'checkout', String(number), '-R', full]);
    if (!asked.ok) {
      return fail(plainTrouble('I could not check out this pull request.', asked.because));
    }
    const at = await whereThisFolderIs(folder);
    return done(
      at?.branch == null
        ? `This folder is now on pull request #${String(number)}.`
        : `This folder is now on ${at.branch}.`,
    );
  });

  handle<readonly PullComment[]>(CHANNEL.prComments, async (_event, args) => {
    const [number] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    const asked = await readPullComments(folder, full, number);
    if (!asked.ok) return fail(plainTrouble('I could not read the comments.', asked.because));
    return done(asked.value);
  });

  handle<readonly PullComment[]>(CHANNEL.prComment, async (_event, args) => {
    const [number, body, path, line] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof number !== 'number' || number <= 0) {
      return fail(plainTrouble('I could not tell which pull request you meant.'));
    }
    if (typeof body !== 'string' || body.trim() === '') {
      return fail(plainTrouble('There was nothing to post.'));
    }
    if (typeof path !== 'string' || path === '' || typeof line !== 'number' || line <= 0) {
      return fail(plainTrouble('I could not tell which line you meant.'));
    }
    const folder = folderFor(open, where);
    const full = await githubRepo(folder);
    if (full === null) return fail(plainTrouble(NOT_GITHUB));
    // github wants the commit the comment is against, and it has to be the head
    // of the pull request or the comment lands on nothing.
    const head = await ghJSON(folder, ['pr', 'view', String(number), '-R', full], 'headRefOid');
    const sha =
      head.ok && typeof (head.value as Record<string, unknown>)['headRefOid'] === 'string'
        ? String((head.value as Record<string, unknown>)['headRefOid'])
        : null;
    if (sha === null) {
      const why = head.ok ? GH_WORDS.unreadable : head.because;
      return fail(plainTrouble('I could not find the commit to comment on.', why));
    }
    const posted = await ghText(folder, [
      'api',
      '--method',
      'POST',
      `repos/${full}/pulls/${String(number)}/comments`,
      '-f',
      `body=${body}`,
      '-f',
      `commit_id=${sha}`,
      '-f',
      `path=${path}`,
      '-F',
      `line=${String(line)}`,
      '-f',
      'side=RIGHT',
    ]);
    if (!posted.ok) return fail(plainTrouble('The comment did not reach github.', posted.because));
    const after = await readPullComments(folder, full, number);
    return done(after.ok ? after.value : []);
  });

  handle<Overview>(CHANNEL.overview, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) {
      return done({ git: null, preview: null, artifacts: [], swatches: [], styles: null });
    }
    // A parallel conversation works in its own checkout. The right panel must
    // describe the folder its agent is actually changing, not always the
    // project's primary checkout — otherwise a successful `git switch` looks
    // like it never happened.
    // The same folder the design view saves into, so what is shown and what is
    // written are never two different projects.
    //
    // This one folder is the whole answer: the branch, the files behind the
    // artifacts, the palette and the preview address are all read out of it, so
    // one panel can never describe two folders at once.
    const cwd = folderFor(open, where);
    // Several projects in one folder: each child answers where it lives, so the
    // panel can say which repositories the folder holds. The parent has no
    // repository of its own, and nothing at the parent is served.
    const many = open.held.childRepos.length >= SEVERAL_CHILDREN;
    const repos = many
      ? (await Promise.all(open.held.childRepos.map(readRepoOverview))).filter(
          (one): one is RepoOverview => one !== null,
        )
      : undefined;
    const made = await artifactsIn(cwd, open.held.looking.files);
    // A palette is only a palette once its colours have been read, and it is the
    // one artifact worth opening a file for.
    const palette = made.find((one) => one.kind === 'palette') ?? null;
    const swatches =
      palette === null
        ? []
        : paletteFrom(await readFile(join(cwd, palette.path), 'utf8').catch(() => ''));
    const git = many ? null : await readGitStatusWithLines(cwd);
    return done({
      git:
        git === null
          ? null
          : { ...git, branches: await readBranches(cwd) },
      ...(repos === undefined ? {} : { repos }),
      preview: previewForPanel(open.held.serving, cwd, repos),
      artifacts: made,
      swatches,
    });
  });

  handle<PutBack>(CHANNEL.putBack, async (_event, args) => {
    const [versionId] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof versionId !== 'string' || versionId.trim() === '') return fail(NO_SUCH_VERSION);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      const restored = await timeline.restoreTo(versionId);
      filesMovedIn(open);
      return done({
        title: restored.wentBackTo.title,
        at: restored.wentBackTo.at,
        undoTo: restored.undoTo,
        versions: await versionsOf(timeline),
      });
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<readonly SavedVersion[]>(CHANNEL.nameVersion, async (_event, args) => {
    const [versionId, name] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof versionId !== 'string' || typeof name !== 'string') return fail(NO_SUCH_VERSION);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      await timeline.nameVersion(versionId, name);
      return done(await versionsOf(timeline));
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<Preferences>(CHANNEL.preferences, async () => done((await preferences()).all()));

  handle<Preferences>(CHANNEL.setShowMe, async (_event, args) => {
    const [on] = args;
    if (typeof on !== 'boolean') return done((await preferences()).all());
    return done(await (await preferences()).change({ showMe: on }));
  });

  handle<Preferences>(CHANNEL.setShowFiles, async (_event, args) => {
    const [on] = args;
    if (typeof on !== 'boolean') return done((await preferences()).all());
    return done(await (await preferences()).change({ showFiles: on }));
  });

  /** Everything the project holds. Nothing open is an empty list rather than a
   *  failure: the panel simply has nothing to draw. */
  handle<FilesRead>(CHANNEL.projectFiles, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done({ files: [], revision: '' });
    // The folder the conversation works in, not the project root: a chat in its
    // own copy is shown the files it is actually changing.
    const folder = folderFor(open, where);
    const children = open.held.childRepos;
    // A folder holding several projects has no git of its own to ask; each
    // child is asked where it lives, and its files are spelled the way the
    // parent's listing spells them — `backend/src/app.ts` — so the markers
    // land on the right rows. Only while the listing is the parent folder
    // itself: a named child or a chat's own copy is marked from its own status.
    const several = children.length >= SEVERAL_CHILDREN && folder === open.path;
    const [walked, changed] = await Promise.all([
      everythingIn(folder, insideFolder),
      several
        ? Promise.all(children.map((one) => readGitStatus(one.path))).then((statuses) =>
            changedAcross(
              children.map((one, at) => ({ rel: one.rel, files: statuses[at]?.files ?? [] })),
            ),
          )
        : readGitStatus(folder).then((status) => status?.files ?? []),
    ]);
    const files = markChanged(walked.files, changed);
    /* What this listing was read from, so the window can tell whether the
       folder has moved under it: the folder, and every name and size in it. An
       editor writing a file of the same length is not in here — that is what
       the open file's own revision is for, since it is the bytes that matter
       once somebody is reading one. */
    const revision = listRevision([
      folder,
      ...files.map((one) => `${one.path} ${String(one.size)}`),
      ...changed.map((one) => one.path),
    ]);
    listingReadings.note(listingKey(folder), revision);
    return done({ files, revision });
  });

  /** One file, to read. Everything that could go wrong here — a location
   *  outside the project, a file too big, bytes that are not text — comes back
   *  as a sentence instead of content.
   *
   *  `args[1]` is the revision the window last read this file at, when it has
   *  one. A file that no longer matches it is answered as it is now, with
   *  `changed` set: an editor or a terminal writing the same path between two
   *  looks must not leave the old bytes drawn as the current ones. */
  handle<TextRead>(CHANNEL.fileText, async (_event, args) => {
    const [path, expect] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof path !== 'string' || path.trim() === '') {
      return fail(cannotShowFile(cannotOpen.gone));
    }
    // Out of the conversation's own folder, so a chat working in a copy opens
    // the version it is changing rather than the project's.
    const folder = folderFor(open, where);
    const full = await fileInProject(folder, path);
    if (full.full === undefined) return fail(cannotShowFile(full.because));

    const found = await stat(full.full).catch(() => null);
    if (found === null || !found.isFile()) return fail(cannotShowFile(cannotOpen.gone));
    if (tooBig(found.size)) return fail(cannotShowFile(cannotOpen.tooBig));

    const bytes = await readFile(full.full).catch(() => null);
    if (bytes === null) return fail(cannotShowFile(cannotOpen.gone));
    if (looksBinary(bytes)) return fail(cannotShowFile(cannotOpen.notText));
    const revision = fileRevision(bytes);
    const read = fileReadings.note(fileKey(folder, path), revision);
    return done({
      path,
      text: bytes.toString('utf8'),
      revision,
      changed: read.changed && typeof expect === 'string' && expect !== revision,
    });
  });

  /** Against the project in front, so the window never has to name a folder to
   *  keep something in it. Nothing open means nothing to keep, said by leaving
   *  the preferences as they were. */
  handle<Preferences>(CHANNEL.keepVersion, async (_event, args) => {
    const [versionId, keep] = args;
    const prefs = await preferences();
    const open = projectAt(whereIn(args));
    if (open === null || typeof versionId !== 'string' || typeof keep !== 'boolean') {
      return done(prefs.all());
    }
    return done(await prefs.change({ kept: keeping(prefs.all().kept, open.path, versionId, keep) }));
  });

  handle<Hatches>(CHANNEL.hatches, async () => done({ editor: (await editor())?.name ?? null }));

  /* The piece a tool needs inside another app. Fetched, checked against the
     version we meant, unpacked, and then shown in Finder — because the step
     after this one is a file chooser in somebody else's menu, and the kindest
     thing to do is have the file already sitting under their cursor. */
  handle<string>(CHANNEL.getHelper, async (_event, args) => {
    const [id] = args;
    const reach = REACHABLE.find((one) => one.id === id);
    if (reach?.helper === undefined) return fail(plainTrouble('There is nothing to fetch for that one.'));
    try {
      const where = await fetchHelper(app.getPath('userData'), reach.helper);
      shell.showItemInFolder(where);
      return done(where);
    } catch (cause) {
      return fail(plainTrouble(cause instanceof Error ? cause.message : 'I could not fetch it.'));
    }
  });

  /**
   * The escape hatch, D2.
   *
   * `open -a` rather than a CLI shim, and the folder rather than a file: an app
   * launched from the Dock has none of a shell's PATH, so `code` is missing on
   * machines that plainly have VS Code — see src/shell/editors.ts.
   *
   * `shell.openPath` is deliberately not used for the editor case, because it
   * would open the folder in whatever the *system* has associated with folders,
   * which is the Finder, which is the other button.
   */
  /** Every editor and terminal on this machine, so a row can offer the choice
   *  rather than the app taking whichever it found first. */
  handle<{ editors: readonly string[]; terminals: readonly string[] }>(
    CHANNEL.appsHere,
    async () =>
      done({
        editors: (await editorsHere()).map((one) => one.name),
        terminals: (await terminalsHere()).map((one) => one.name),
      }),
  );

  handle<Preferences>(CHANNEL.setOpensIn, async (_event, args) => {
    const [which, name] = args;
    if (which !== 'editor' && which !== 'terminal') {
      const prefs = await preferences();
      return done(prefs.all());
    }
    const prefs = await preferences();
    return done(await prefs.change({ [which]: typeof name === 'string' ? name : null }));
  });

  /* One road for the plain rows on Behaviour and Notifications. Each is
     narrowed to the shape it is, so a window that asks for nonsense gets the
     preferences back unchanged rather than writing it. */
  handle<Preferences>(CHANNEL.setPreference, async (_event, args) => {
    const [which, value] = args;
    const prefs = await preferences();
    const some = onePreference(which, value);
    if (some === null) return done(prefs.all());
    const saved = await prefs.change(some);
    showWhatIsWaiting();
    return done(saved);
  });

  handle<null>(CHANNEL.openInEditor, async (_event, args) => {
    const [file] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const found = await editor();
    if (found === null) return fail(NO_EDITOR);
    // One file when one was named, and only ever one inside the project — a
    // path from the window is not a path to trust with `open -a`.
    const target = typeof file === 'string' && file !== '' ? inside(open.path, file) : open.path;
    if (target === null) return fail(NOTHING_OPEN);
    // A file the project has not written yet opens as nothing at all, which is
    // what "Things this project always does" did before anybody had any. It is
    // made first, with enough in it to edit.
    if (isAlwaysFile(target)) {
      await mkdir(dirname(target), { recursive: true }).catch(() => undefined);
      await writeFile(target, ALWAYS_TEMPLATE, { flag: 'wx' }).catch(() => undefined);
    }
    try {
      await openWith(found, target);
      return done(null);
    } catch (cause) {
      return fail(couldNotOpenEditor(found.name, cause));
    }
  });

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

  /* The shell keeps one flat line per message; `saidFrom` reads them back into
     the console model, so repeats collapse and the ceiling is the model's. */
  handle<readonly Said[]>(CHANNEL.pageSaid, () => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return Promise.resolve(done([]));
    return Promise.resolve(done(saidFrom(pageSaid)));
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

  handle<readonly SavedVersion[]>(CHANNEL.saveVersion, async (_event, args) => {
    const [name] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      await timeline.snapshot({
        boundary: 'user-asked',
        by: 'you',
        name: typeof name === 'string' && name.trim() !== '' ? name.trim() : undefined,
        evenIfNothingChanged: true,
      });
      return done(await versionsOf(timeline));
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause);
      return fail(plainTrouble(raw, detailsOf(cause)));
    }
  });

  handle<Preferences>(CHANNEL.setKeepLogins, async (_event, args) => {
    const [on] = args;
    if (typeof on !== 'boolean') return fail(NOTHING_OPEN);
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const kept = (await preferences()).all().keptLogins;
    // Turning it off throws away what was kept, rather than leaving somebody's
    // signed-in accounts on this disk under a switch that says they are not.
    if (!on) await forgetLogins(await defaultAgentDir(), open.path);
    return done(await (await preferences()).change({ keptLogins: { ...kept, [open.path]: on } }));
  });

  handle<Preferences>(CHANNEL.setComputerUse, async (_event, args) => {
    const [raw] = args;
    // Read back defensively: a renderer putting nonsense here must not become
    // a switch that turns itself on.
    const use = asComputerUse(raw);
    const changed = await (await preferences()).change({ computerUse: use });
    syncComputerUse(factsFrom(use));
    return done(changed);
  });

  handle<ComputerStatus>(CHANNEL.computerStatus, async () => {
    const excel = await stat('/Applications/Microsoft Excel.app')
      .then((found) => found.isDirectory())
      .catch(() => false);
    return done({ excelInstalled: excel });
  });

  handle<null>(CHANNEL.openComputerSettings, async (_event, args) => {
    const [which] = args;
    const page =
      which === 'point'
        ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
        : 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
    // The settings pages, by the names the computer knows them under — the
    // same pages the desktop tools open when a permission is missing.
    await shell.openExternal(page).catch(() => undefined);
    return done(null);
  });

  handle<Preferences>(CHANNEL.setTheme, async (_event, args) => {
    const [theme] = args;
    const base = themeFrom(theme);
    const prefs = await preferences();
    // The base belongs to the appearance; the theme is its mirror.
    return done(
      await prefs.change({ theme: base, appearance: { ...prefs.all().appearance, base } }),
    );
  });

  /* The other tools a project has plugged in. Reading the list is free; asking
     whether one works starts a real process, so it happens once, on a press. */
  handle<ConnectedState>(CHANNEL.connectedLook, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    return done(await connectedNow(open.path));
  });

  handle<ConnectedHealth>(CHANNEL.connectedCheck, async (_event, args) => {
    const [name] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof name !== 'string' || name.trim() === '') return done({ state: 'unknown' });
    const config = inProject(await readMcpConfig(open.path), open.path);
    const server = config.servers.find((one: { name: string }) => one.name === name);
    if (server === undefined) return done({ state: 'unknown' });
    return done(await checkServer(server));
  });

  handle<ConnectedState>(CHANNEL.connectedSave, async (_event, args) => {
    const [tools] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (!Array.isArray(tools)) return done(await connectedNow(open.path));
    const wanted: { name: string; command: string; args?: readonly string[]; address?: string }[] = [];
    for (const entry of tools) {
      if (entry === null || typeof entry !== 'object') continue;
      const one = entry as Record<string, unknown>;
      if (typeof one.name !== 'string' || one.name.trim() === '') continue;
      const command = typeof one.command === 'string' ? one.command.trim() : '';
      const address = typeof one.address === 'string' ? one.address.trim() : '';
      // One or the other is enough: a tool we start, or one already listening.
      // Insisting on a command dropped every listening tool on the floor.
      if (command === '' && address === '') continue;
      wanted.push({
        name: one.name.trim(),
        command,
        ...(address === '' ? {} : { address }),
        args: Array.isArray(one.args) ? (one.args as string[]).filter((x) => typeof x === 'string') : undefined,
      });
    }
    try {
      // The file as it stands, not the aimed copy: keys and folders never go out
      // to the window, so they are carried over from here. Aiming it first would
      // write a folder into the file that nobody put there. A file that would
      // not read has nothing to carry across, and is refused rather than
      // replaced — whatever any window offered.
      const current = await readMcpConfig(open.path);
      const saving = savingFrom(wanted, current);
      if (!saving.ok) return fail(saving.refused);
      await writeMcpConfig(open.path, saving.servers);
      // A server nobody has any more is a sign-in nobody needs. Keeping one is
      // keeping a key to a door that has been taken off the list.
      const kept = new Set(saving.servers.map((one) => one.address?.trim() ?? ''));
      for (const gone of current.servers) {
        const address = gone.address?.trim() ?? '';
        if (address !== '' && !kept.has(address)) await forgetSignIn(address);
      }
    } catch (cause) {
      return fail(plainTrouble(cause instanceof Error ? cause.message : 'The list could not be saved.'));
    }
    return done(await connectedNow(open.path));
  });

  handle<string>(CHANNEL.changesLook, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    try {
      return done(
        await new ProjectHistory(folderFor(open, where)).diffFor({ kind: 'working' }),
      );
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<string>(CHANNEL.changesWider, async (_event, args) => {
    const [file, context] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof file !== 'string' || typeof context !== 'number') return done('');
    try {
      return done(await new ProjectHistory(folderFor(open, where)).diffWider(file, context));
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  handle<null>(CHANNEL.changesDrop, async (_event, args) => {
    const [patch] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof patch !== 'string') return done(null);
    try {
      // A version first, so taking part of a change back out is one press from
      // undone like everything else here — and if that cannot be done, neither
      // is this. Swallowed, the sentence above became untrue in the one case it
      // was written for, and nothing said so. The agent's own path has refused
      // on this since it was written; this is the same rule for the press.
      const saved = await (await timelineFor(open, where))
        ?.snapshot({ boundary: 'before-risky-change' })
        .then(() => true)
        .catch(() => false);
      if (!saved) {
        return fail({
          what: 'I have left that change alone.',
          because:
            'I could not save the moment before taking part of it out, and doing that is only safe because it can be undone. Nothing has changed.',
          actionLabel: 'Got it',
        });
      }
      const answer = await new ProjectHistory(folderFor(open, where)).dropChanges(patch);
      if (!answer.ok) return fail(plainTrouble(answer.because));
      return done(null);
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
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

  handle<Away>(CHANNEL.away, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    // Asking is coming back to it, so whatever was waiting has now been seen.
    const answer = awayNow(open.path);
    const desk = awayDesks.get(open.path);
    if (desk !== undefined) desk.unseen = false;
    return done(answer);
  });

  handle<Away>(CHANNEL.keepGoing, async (_event, args) => {
    const [text, untilDone] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof text !== 'string' || text.trim() === '') return done(awayNow(open.path));
    await keepGoing(open.path, open.name, text, null, untilDone === true);
    return done(awayNow(open.path));
  });

  handle<Away>(CHANNEL.stopAway, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const desk = awayDesks.get(open.path);
    if (desk === undefined || typeof id !== 'string') return done(awayNow(open.path));
    const run = desk.runs.get(id);
    // Turned down rather than left hanging, and only ever down.
    run?.held.stop();
    void run?.session?.stop();
    run?.session?.dispose();
    desk.runs.delete(id);
    desk.chain.take(id);
    await desk.bench.drop(id);
    forgetNote(desk, id);
    // Nothing that was waiting for this one can happen now, so it says so rather
    // than sitting on the board waiting for something that will never come.
    stopWhatFollows(desk, id, afterWords.thrownAway);
    await runWhatCan(desk);
    return done(awayNow(open.path));
  });

  /** Stop what is working in one copy, and wait for it to actually be stopped.
   *
   *  Its own step of the way for one reason: the copy is about to be deleted,
   *  and an agent still mid-tool-call writes into a folder that has gone. The
   *  board bookkeeping is deliberately left out — that happens after the work
   *  has landed, and this has to happen before. */
  async function stopWorkIn(desk: AwayDesk, id: string): Promise<void> {
    const run = desk.runs.get(id);
    if (run === undefined) return;
    run.held.stop();
    await run.session?.stop().catch(() => undefined);
    run.session?.dispose();
    desk.runs.delete(id);
  }

  /** End one run and everything hanging off it. The same five things throwing
   *  a piece away does, so a piece ended any other way is not left half-ended. */
  function letGoOfRun(desk: AwayDesk, id: string, because: string): void {
    const run = desk.runs.get(id);
    run?.held.stop();
    void run?.session?.stop();
    run?.session?.dispose();
    desk.runs.delete(id);
    desk.chain.take(id);
    forgetNote(desk, id);
    stopWhatFollows(desk, id, because);
  }

  handle<Away>(CHANNEL.keepAway, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const desk = awayDesks.get(open.path);
    if (desk === undefined || typeof id !== 'string') return done(awayNow(open.path));
    const piece = desk.bench.pieces.find((one) => one.id === id);
    if (piece === undefined) return done(awayNow(open.path));
    // Nothing to hand over until it has finished, and saying which of the two
    // reasons it is matters: "it changed nothing" about work still going is a
    // lie about work somebody was just watching.
    const cannot = saysCannotKeep(piece.doing, piece.state);
    if (cannot !== null) return fail(cannot);
    try {
      // Anything unfinished in the folder becomes a version first, the same way
      // going back does, so keeping this can never write over it.
      await open.held.timeline?.snapshot({ boundary: 'turn-ended' }).catch(() => null);
      const kept = await desk.bench.keep(id, saysHeldWork(piece.doing), {
        lettingGo: async (ids) => {
          for (const one of ids) await stopWorkIn(desk, one);
        },
      });
      // Finished without changing a file — an answer rather than an edit. There
      // is nothing to take, and saying so is better than a press that appears
      // to do nothing while quietly losing the piece.
      if (kept === null) return fail(nothingToTake(piece.doing));
      // A file two pieces both changed is the one case somebody has to look at.
      // The piece stays on the board, so the work is still there to open.
      if (kept.version === null) return fail(bothChanged(kept.conflicted));
      filesMovedIn(open);
      // The other goes at the same thing went with the decision. Their copies
      // are already gone, so their agents have to be ended too — otherwise they
      // carry on writing into a folder that is not there, spending against the
      // ceiling with nothing left to stop them.
      for (const other of kept.insteadOf ?? []) letGoOfRun(desk, other, afterWords.thrownAway);
      desk.runs.delete(id);
      desk.chain.take(id);
      forgetNote(desk, id);
      await runWhatCan(desk);
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
    return done(awayNow(open.path));
  });

  /**
   * A person answering a question one of those runs stopped on.
   *
   * The only door. Everything else about an unattended run either records a
   * question or turns it down; nothing else can say yes, and this cannot say
   * yes without a person having pressed the button that sends it.
   */
  handle<Away>(CHANNEL.answerAway, async (_event, args) => {
    const [id, callId, decision] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (
      typeof id !== 'string' ||
      typeof callId !== 'string' ||
      (decision !== 'yes' && decision !== 'no')
    ) {
      return done(awayNow(open.path));
    }
    const desk = awayDesks.get(open.path);
    const run = desk?.runs.get(id);
    const piece = desk?.bench.pieces.find((one) => one.id === id);
    if (run === undefined || desk === undefined || piece === undefined) {
      return done(awayNow(open.path));
    }
    run.held.answer(callId, decision as Decision);
    if (!run.held.isWaiting && piece.state === 'needs-you') piece.state = 'running';
    noteDown(desk, id);
    return done(awayNow(open.path));
  });

  /**
   * Say something to a piece of work without stopping it.
   *
   * The whole point is that it does not interrupt: the agent hears this between
   * one step and the next, so nothing half-done is thrown away. A piece that has
   * already finished has nothing left to hear, and says so rather than swallowing
   * the sentence.
   */
  handle<Away>(CHANNEL.sayToAway, async (_event, args) => {
    const [id, text] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || typeof text !== 'string' || text.trim() === '') {
      return done(awayNow(open.path));
    }
    const desk = awayDesks.get(open.path);
    const run = desk?.runs.get(id);
    if (desk === undefined || run?.session == null) return fail(NOT_GOING_ANY_MORE);
    // Asked of the session rather than the card: the board paints "Going" from
    // the moment a turn settles until the copy has been read and put away,
    // which is seconds in which nothing is listening.
    if (!run.session.listening) return fail(DID_NOT_HEAR);
    try {
      await run.session.steer(text.trim());
    } catch (cause) {
      return fail(couldNotSay(cause));
    }
    noteDown(desk, id);
    return done(awayNow(open.path));
  });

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
   * A terminal in the workspace this call names.
   *
   * The folder comes from the same resolver every other call uses, so it is the
   * workspace somebody selected and never a path off the wire. Nothing about
   * the call can choose a command: what starts is the person's own shell.
   */
  handle<TerminalSession>(CHANNEL.terminalOpen, async (_event, args) => {
    const [size] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const asked = (size ?? {}) as { cols?: unknown; rows?: unknown; kind?: unknown };
    const kind: TerminalKind =
      asked.kind === 'agent' || asked.kind === 'server' ? asked.kind : 'shell';
    const made = terminals.open({
      workspace: folderFor(open, where),
      kind,
      cols: typeof asked.cols === 'number' ? asked.cols : 80,
      rows: typeof asked.rows === 'number' ? asked.rows : 24,
    });
    if (!made.ok) {
      const state = terminals.available();
      return fail({
        what: 'I could not start a terminal here.',
        because: state.yes === false ? state.because : made.because,
        actionLabel: 'Got it',
      });
    }
    return done(made.session);
  });

  handle<{ data: string; sequence: number }>(CHANNEL.terminalScrollback, (_event, args) => {
    const [id] = args;
    return Promise.resolve(done(typeof id === 'string' ? terminals.snapshot(id) : { data: '', sequence: 0 }));
  });

  handle<null>(CHANNEL.terminalWrite, (_event, args) => {
    const [id, data] = args;
    if (typeof id !== 'string' || typeof data !== 'string') return Promise.resolve(fail(NO_TERMINAL));
    if (data.length > 64 * 1024) return Promise.resolve(fail(NO_TERMINAL));
    return Promise.resolve(terminals.write(id, data) ? done(null) : fail(NO_TERMINAL));
  });

  handle<null>(CHANNEL.terminalResize, (_event, args) => {
    const [id, cols, rows] = args;
    if (typeof id !== 'string' || typeof cols !== 'number' || typeof rows !== 'number') {
      return Promise.resolve(fail(NO_TERMINAL));
    }
    return Promise.resolve(terminals.resize(id, cols, rows) ? done(null) : fail(NO_TERMINAL));
  });

  handle<null>(CHANNEL.terminalClose, (_event, args) => {
    const [id] = args;
    if (typeof id !== 'string') return Promise.resolve(fail(NO_TERMINAL));
    terminals.close(id);
    return Promise.resolve(done(null));
  });

  handle<readonly TerminalSession[]>(CHANNEL.terminalList, (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return Promise.resolve(done<readonly TerminalSession[]>([]));
    const folder = canonical(folderFor(open, where));
    return Promise.resolve(
      done(terminals.list().filter((one) => canonical(one.workspace) === folder)),
    );
  });

  /**
   * What a New worktree would make, before anybody commits to it.
   *
   * Read only: no folder, no branch and no counter is spent, so asking twice
   * gives the same answer and a dialog can be opened and closed for free.
   */
  handle<WorktreePlan>(CHANNEL.worktreePlan, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    return done(await planForNewWorktree(open));
  });

  /**
   * What this project carries into a checkout, and what one would still need.
   *
   * The same reading the plan carries, on its own so the flow can re-ask after
   * somebody changes their mind without planning a copy again.
   */
  handle<SetupHere>(CHANNEL.setupFiles, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    return done(await setupHereOf(open.path));
  });

  /**
   * Write down which files this project carries.
   *
   * Answered with the reading as it is now, so the flow draws what is true
   * rather than what it hoped, and a file somebody edited by hand between the
   * two is dropped rather than copied.
   */
  handle<SetupHere>(CHANNEL.setupChoose, async (_event, args) => {
    const [files] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const wanted = Array.isArray(files) ? files.filter((one) => typeof one === 'string') : [];
    try {
      await chooseSetupFiles(app.getPath('userData'), open.path, wanted);
    } catch {
      return fail({
        what: 'I could not write down which files to carry.',
        because: `Your choices are kept beside the rest of what this app remembers, and that file could not be written. The copy would otherwise carry the wrong files, so nothing has been made.`,
        actionLabel: 'Got it',
      });
    }
    return done(await setupHereOf(open.path));
  });

  /**
   * Install what this checkout needs.
   *
   * Its own operation rather than part of making a checkout: it takes minutes,
   * it fails for reasons that have nothing to do with git, and what it leaves
   * behind is an install rather than a copy. Where it got to is kept for
   * whoever asks next, and a checkout created a moment ago has not run it.
   */
  handle<SetupState>(CHANNEL.setupInstall, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const folder = folderFor(open, where);
    const plan = await installPlanAt(folder);
    if (plan === null) return fail(NOTHING_TO_INSTALL);
    const state = await installDependencies(runInstall, folder, plan, (one) => {
      installs.set(canonical(folder), one);
    });
    installs.set(canonical(folder), state);
    return done({ state, plan });
  });

  /** Where that install stands, for a window that was not there when it ran. */
  handle<SetupState>(CHANNEL.setupState, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const folder = folderFor(open, where);
    return done({ state: dependenciesIn(folder), plan: await installPlanAt(folder) });
  });

  /**
   * Make the copy, and start a conversation in it.
   *
   * The only thing in the app that makes a checkout without being asked to
   * bring one back, and it makes one because somebody pressed this.
   */
  handle<OpenedProject>(CHANNEL.worktreeNew, async (_event, args) => {
    const [base] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const started = await startInNewWorktree(open, {
      base: typeof base === 'string' && base.trim() !== '' ? base : null,
    });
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

  /** What is in the trash, and the rule it is kept under. The rule travels with
   *  the list so the screen states it rather than guessing at it: nothing is
   *  emptied on its own, and emptying happens when somebody asks. */
  handle<TrashView>(CHANNEL.trashList, async () => {
    try {
      return done({ items: await listTrash(app.getPath('userData')), rule: TRASH_RULE });
    } catch (cause) {
      return fail({
        what: 'I could not read the trash.',
        because: 'The folder the deleted conversations are kept in did not answer. Nothing has been changed.',
        actionLabel: 'Try again',
        details: detailsOf(cause),
      });
    }
  });

  /** Put one conversation back where the shell lists conversations from, under
   *  its own name. Nothing is written over: a name that is taken leaves the
   *  kept copy exactly where it is. */
  handle<string | null>(CHANNEL.trashRestore, async (_event, args) => {
    const [name] = args;
    const back = await restoreFromTrash(
      typeof name === 'string' ? name : '',
      app.getPath('userData'),
      sessionsFolder(),
    );
    if (back === null) {
      return fail({
        what: 'I could not put that conversation back.',
        because:
          'Either it is not in the trash any more, or a conversation with that name is open already. Nothing has been changed, and anything still in the trash is still there.',
        actionLabel: 'Got it',
      });
    }
    return done(back);
  });

  /** Delete exactly the kept conversations named — never the rest of the trash,
   *  and never anything a person did not point at. What comes back is what
   *  actually went, so the count on screen is the count that happened. */
  handle<readonly string[]>(CHANNEL.trashEmpty, async (_event, args) => {
    const [names] = args;
    const asked = (Array.isArray(names) ? names : []).filter(
      (one): one is string => typeof one === 'string' && one !== '',
    );
    return done(await emptyTrash(app.getPath('userData'), asked));
  });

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

  handle<null>(CHANNEL.revealFolder, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    // Opens the folder itself rather than selecting it in its parent. Somebody
    // asking to see their project wants to be inside it.
    const trouble = await shell.openPath(open.path);
    if (trouble !== '') {
      return fail({
        what: 'I could not open that folder.',
        because: 'This computer would not show it to me just now.',
        actionLabel: 'Got it',
        details: trouble,
      });
    }
    return done(null);
  });

  handle<readonly Page[]>(CHANNEL.pages, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done([]);
    return done(pagesIn(await filesUnder(folderFor(open, where))));
  });

  handle<ShowOutcome>(CHANNEL.show, async (_event, args) => {
    const [at] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_TO_SHOW);
    // Several projects in one folder: there is nothing at the parent to serve,
    // so the call has to name the project whose row was pressed.
    const folder = folderFor(open, where);
    if (folder === open.path && open.held.childRepos.length >= SEVERAL_CHILDREN) {
      return fail(SEVERAL_PROJECTS);
    }

    // One at a time per project. Pressing it again means "show me what it looks
    // like now", so the old one goes and a new one takes its place.
    await open.held.serving?.stop();
    open.held.serving = null;

    try {
      const outcome = await makeAndServe({
        folder,
        says: tell,
        // Every serving can be pointed at; the page only listens once the
        // address says so, which is what the button does.
        onPointed: sayPointed,
      });
      if (outcome.kind === 'unsure') return done({ kind: 'unsure', question: outcome.question });
      open.held.serving = outcome.serving;
      // The page belongs inside this app now, drawn in the pane beside the
      // conversation. The window points the pane at the served address and
      // opens it; nothing opens in a separate browser window. Pointing is
      // already wired into the pane's view, so only the address needs to
      // travel back.
      const address = atPage(outcome.serving.address, at);
      return done({ kind: 'showing', name: open.name, address });
    } catch (cause) {
      return fail(couldNotShow(cause));
    }
  });

  handle<readonly Skill[]>(CHANNEL.skills, async (_event, args) => {
    const open = projectAt(whereIn(args));
    const skills = await availableSkills(open?.path ?? null, await defaultAgentDir());
    return done(skills);
  });

  /* The `/word` ways of working. The body stays here — the window gets only
     what it needs to list them in a `/` menu and to hold the typed words. */
  handle<boolean>(CHANNEL.watchBrowser, async (_event, args) => {
    const [on] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof on !== 'boolean') return done(false);
    /* The folder the conversation works in: a chat in a copy drives that copy's
       browser, and the pictures are of the browser it drives. They are sent to
       the window under the project it asked about, which is what it subscribed
       with — the two are the same folder until a chat works in a copy. */
    const folder = folderFor(open, where);
    stopWatching(folder);
    if (!on) return done(false);
    const keeps = keepsLogins(preferencesNow?.all().keptLogins ?? {}, open.path)
      ? browserFolder(await defaultAgentDir(), folder)
      : null;
    watchTheBrowser(open.path, folder, keeps, previewOf(folder));
    return done(true);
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

  /** Move the project onto another of its lines of work. The one rule is the
   *  same as going back to an older version: work that is not saved yet is
   *  saved first, never left behind. Only work still being written stops it. */
  handle<null>(CHANNEL.branchSwitch, async (_event, args) => {
    const [name] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof name !== 'string' || name.trim() === '') {
      return fail(NOTHING_OPEN);
    }
    const entry = checkoutEntryFor(open, where);
    const cwd = folderFor(open, where);
    const git = await readGitStatus(cwd);
    if (git === null || git.branch === null) {
      return fail({ what: 'There is nothing to switch between yet.', because: 'This project has no saved work, so it has no lines of work.', actionLabel: 'Got it' });
    }
    if (stillWriting(open.held)) {
      return fail({ what: 'Not yet. This is still being written.', because: 'Let it finish and switch then. A line of work is only moved when nothing is still changing the files.', actionLabel: 'Got it' });
    }
    // Saved, not refused. Refusing on anything unsaved made this impossible to
    // come back from: moving to a line without a folder leaves that folder
    // behind untouched, which counts as unsaved, which blocks the way back.
    // A folder holding several projects has no line of its own to move: the
    // call has to say which project, and it does when the row it came from is
    // that project's own.
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    await timeline.snapshot({ boundary: 'before-going-back' }).catch(() => null);
    const switched = await gitRun(cwd, ['checkout', name]);
    if (switched.code !== 0) {
      return fail({ what: 'I could not move onto that line of work.', because: 'git refused the switch. Check the name, and that nothing here holds the files open.', actionLabel: 'Got it' });
    }
    if (entry !== null) {
      const remembered = open.held.checkouts.get(entry.address);
      if (remembered !== undefined) {
        remembered.branch = name;
        await saveCheckouts(open.path, open.held).catch(() => undefined);
      }
    }
    return done(null);
  });

  /** Fetch from origin. Nothing in the folder moves — this only brings the
   *  remote-tracking branches up to date and answers with where that leaves
   *  the branch, up to date included. */
  handle<Fetched>(CHANNEL.fetchOrigin, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    try {
      return done(await new ProjectHistory(folderFor(open, where)).fetchShared());
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  /** Fast-forward the branch onto its upstream. Refuses a dirty tree and a
   *  branch that has diverged: both want a decision, and this is not one. */
  handle<Fetched>(CHANNEL.fastForward, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    if (stillWriting(open.held)) {
      return fail({
        what: 'Not yet. This is still being written.',
        because: 'Let it finish and fast-forward then, so nothing lands under files that are still changing.',
        actionLabel: 'Got it',
      });
    }
    try {
      return done(await new ProjectHistory(folderFor(open, where)).fastForward());
    } catch (cause) {
      return fail(historyTrouble(cause));
    }
  });

  /** Start a new line of work and move the project onto it. A name is checked
   *  before it is used: spaces and leading dashes are the mistakes that make a
   *  name mean something other than what it says. */
  handle<null>(CHANNEL.branchCreate, async (_event, args) => {
    const [name] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null || typeof name !== 'string') return fail(NOTHING_OPEN);
    const clean = name.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(clean)) {
      return fail({ what: 'That is not a usable name for a line of work.', because: 'Letters, numbers, dots, dashes and slashes, and it cannot start with a dash.', actionLabel: 'Got it' });
    }
    if (stillWriting(open.held)) {
      return fail({ what: 'Not yet. This is still being written.', because: 'Let it finish, then start the new line.', actionLabel: 'Got it' });
    }
    const entry = checkoutEntryFor(open, where);
    const cwd = folderFor(open, where);
    const timeline = await timelineFor(open, where);
    if (timeline === null) return fail(SEVERAL_PROJECTS);
    await timeline.snapshot({ boundary: 'before-going-back' }).catch(() => null);
    const made = await gitRun(cwd, ['checkout', '-b', clean]);
    if (made.code !== 0) {
      return fail({ what: 'I could not start that line of work.', because: 'git refused the new branch. The name may already exist.', actionLabel: 'Got it' });
    }
    if (entry !== null) {
      const remembered = open.held.checkouts.get(entry.address);
      if (remembered !== undefined) {
        remembered.branch = clean;
        await saveCheckouts(open.path, open.held).catch(() => undefined);
      }
    }
    return done(null);
  });

  handle<null>(CHANNEL.worktreeLand, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const entry = checkoutEntryFor(open, where);
    if (entry === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    return landTheCopy(open, where, entry);
  });

  /**
   * Merge one conversation's copy into a target workspace and give the copy
   * back.
   *
   * Named apart from the handler because two presses reach it: the one in the
   * conversation that owns the copy, and the one on that copy's card in the
   * panel, which names a conversation that need not be in front. Both sides are
   * named in what it says, because "merge the worktree back" never told anybody
   * which folder the work would land in.
   */
  async function landTheCopy(
    open: Workspace<Held>,
    where: Where,
    entry: { address: string; folder: string; branch: string },
  ): Promise<Result<null>> {
    // Reviews run in a pr worktree — they are read-only and must not be landed.
    if (entry.branch.startsWith('graphe/pr-')) {
      return fail({
        what: 'This is a pull request review checkout.',
        because: 'Reviews are read-only. Close the tab when you are done: it will be dropped, not merged into the project.',
        actionLabel: 'Got it',
      });
    }
    // Per-child when a repo is named: folder and timeline come from there.
    // A folder holding several projects has no folder-level history to land into
    // — unless where.repo names one child, then that child's timeline is used.
    // Must not use folderFor() or timelineFor() here: both prefer the checkout's
    // own folder (entry.folder), which would make bringBack(worktree, worktree)
    // and snapshot the worktree then delete it — landed files would sit
    // uncommitted with no restore point. Use the real project (or named child).
    const child = childRepoFor(open as unknown as Workspace<Held>, where);
    const repo = child?.path ?? open.path;
    const source = basename(entry.folder);
    const target = basename(repo);
    if (!existsSync(entry.folder)) return fail(mergeTrouble(source, target, worktreeWords.gone));
    // Checked before the conversation is put down: a folder holding another
    // repository is not this copy's work, and nothing may be moved into it.
    if (!(await sameRepository(gitRunHereFor(), repo, entry.folder))) {
      return fail(mergeTrouble(source, target, worktreeWords.otherRepo));
    }
    /* A destination with work of its own in it blocks the merge, and the files
       are named: a squash merge stages what it brings, and somebody told to
       "save your work first" has to go looking for which of it. */
    const blocked = await blockingChanges(gitRunHereFor(), repo);
    if (blocked.length > 0) {
      return fail(
        mergeTrouble(
          source,
          target,
          `${worktreeWords.dirtyAbout(blocked)} Nothing has been merged, and the copy is still there.`,
        ),
      );
    }
    let history: Timeline | null = null;
    if (child !== null) {
      const existing = open.held.childTimelines.get(child.path);
      if (existing !== undefined) {
        try {
          history = await existing;
        } catch {
          history = null;
        }
      } else {
        try {
          const created = Timeline.open(child.path);
          open.held.childTimelines.set(child.path, created);
          history = await created;
        } catch {
          history = null;
        }
      }
    } else {
      history = open.held.timeline;
    }
    if (history === null) return fail(SEVERAL_PROJECTS);
    await stopCopyConversation(open, entry.address);
    if ((await reopenCheckout(repo, entry)) === null) {
      return fail(mergeTrouble(source, target, worktreeWords.gone));
    }
    /* Work this copy has not saved is not on any branch, so git has nothing to
       merge. Either the copy's own saves are the whole of it and git's merge
       carries them, or the writing is still in the folder and the files are
       carried over as they are — never both, which would apply the same work
       twice and fight over the same paths. */
    const unsaved = await blockingChanges(gitRunHereFor(), entry.folder);
    if (unsaved.length > 0) {
      // Committed and uncommitted alike, diffed against where the copy started.
      const applied = await bringBack(gitRunHereFor(), repo, entry.folder);
      if (!applied.ok) return fail(mergeTrouble(source, target, applied.because));
      if (applied.value.conflicted.length > 0) {
        return fail(
          mergeTrouble(source, target, bringBackWords.heldBack(applied.value.conflicted)),
        );
      }
      const dropped = await dropWorktree(gitRunHereFor(), repo, entry.folder);
      if (!dropped.ok) return fail(mergeTrouble(source, target, dropped.because));
    } else {
      // All of it is on the branch, so this is git's own merge into the target
      // workspace: one commit as the person, and the copy given back with it.
      const landed = await landWorktree(gitRunHereFor(), repo, entry.folder);
      if (!landed.ok) {
        return fail(
          mergeTrouble(
            source,
            target,
            landed.paths === undefined
              ? landed.because
              : `${worktreeWords.dirtyAbout(landed.paths)} Nothing has been merged.`,
          ),
        );
      }
    }
    try {
      await history.snapshot({ boundary: 'turn-ended' });
    } catch (cause) {
      return fail(
        mergeTrouble(
          source,
          target,
          cause instanceof Error ? cause.message : 'The project could not be saved.',
        ),
      );
    }
    await putDownCopyConversation(open, entry.address);
    open.held.checkouts.delete(entry.address);
    await saveCheckouts(open.path, open.held).catch(() => undefined);
    return done(null);
  }

  handle<null>(CHANNEL.worktreeDrop, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    // The same rule as landing, and it matters more here: this one deletes.
    const entry = checkoutEntryFor(open, where);
    if (entry === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    const repo = (childRepoFor(open as unknown as Workspace<Held>, where)?.path ?? open.path);
    await stopCopyConversation(open, entry.address);
    await reopenCheckout(repo, entry);
    const dropped = await dropWorktree(gitRunHereFor(), repo, entry.folder);
    if (dropped.ok) {
      await putDownCopyConversation(open, entry.address);
      open.held.checkouts.delete(entry.address);
      await saveCheckouts(open.path, open.held).catch(() => undefined);
    }
    return dropped.ok ? done(null) : fail(worktreeTrouble(dropped.because));
  });

  /* ------------------------------------------ every copy of this project     */

  /** The copy a card names. Read straight off the index rather than through the
   *  open conversations, so a card still works when its conversation is not. */
  function copyNamed(
    open: Workspace<Held>,
    address: unknown,
  ): { address: string; folder: string; branch: string } | null {
    if (typeof address !== 'string' || address === '') return null;
    const one = open.held.checkouts.get(address);
    return one === undefined ? null : { address, folder: one.folder, branch: one.branch };
  }

  const HOLDS_WRITING: Trouble = {
    what: 'This copy is keeping its folder.',
    because: `${workspaceWords.holds} Land it, or open the conversation and deal with what is in it.`,
    actionLabel: 'Got it',
  };

  handle<readonly WorkspaceFacts[]>(CHANNEL.checkouts, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return done<readonly WorkspaceFacts[]>([]);
    return done(await copiesOfProject(open));
  });

  /**
   * Put the project folder itself on that conversation's branch.
   *
   * A branch is only ever spread out in one place, so the copy is given back
   * first. A copy holding writing its branch does not carry keeps its folder,
   * and this says so rather than moving anything.
   */
  handle<readonly WorkspaceFacts[]>(CHANNEL.checkoutFront, async (_event, args) => {
    const [address] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const one = copyNamed(open, address);
    if (one === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    if (stillWriting(open.held)) {
      return fail({
        what: 'Not yet. This is still being written.',
        because: 'Let it finish, then bring that copy to the front.',
        actionLabel: 'Got it',
      });
    }
    if (existsSync(one.folder) && (await holdsWork(gitRunHereFor(), one.folder))) {
      return fail(HOLDS_WRITING);
    }
    const history = open.held.timeline;
    if (history === null) return fail(SEVERAL_PROJECTS);
    await history.snapshot({ boundary: 'before-going-back' }).catch(() => null);
    await putDownCopyConversation(open, one.address);
    await putAwayCheckoutAt(open.path, open.held, one.address);
    if (existsSync(one.folder)) return fail(HOLDS_WRITING);
    const switched = await gitRun(open.path, ['checkout', one.branch]);
    if (switched.code !== 0) {
      return fail({
        what: 'I could not move onto that line of work.',
        because: 'git refused the switch. Check that nothing here holds the files open.',
        actionLabel: 'Got it',
      });
    }
    return done(await copiesOfProject(open));
  });

  /** What one copy changed, against where it started. The same reading the
   *  review queue opens, so one change is never two different diffs. */
  handle<string>(CHANNEL.checkoutLook, async (_event, args) => {
    const [address] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof address !== 'string' || address === '') {
      return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    }
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, address);
    if (checkout === null) return fail(worktreeTrouble(worktreeWords.gone));
    const base = await sharedBase(gitRunHereFor(), checkout.folder, repo);
    return done(base === null ? '' : await reviewDiff(checkout.folder, base));
  });

  handle<readonly WorkspaceFacts[]>(CHANNEL.checkoutLand, async (_event, args) => {
    const [address] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const one = copyNamed(open, address);
    if (one === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    const landed = await landTheCopy(open, where, one);
    return landed.ok ? done(await copiesOfProject(open)) : fail(landed.trouble);
  });

  /**
   * Give one copy's folder back and keep its branch.
   *
   * This is the whole of what the card offers to remove: the folder. The branch
   * stays, and a copy holding writing no branch is carrying keeps its folder
   * too, so there is no press here that can lose work.
   */
  handle<readonly WorkspaceFacts[]>(CHANNEL.checkoutPutAway, async (_event, args) => {
    const [address] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    const one = copyNamed(open, address);
    if (one === null) return fail(worktreeTrouble(NO_CHECKOUT_HERE));
    if (!existsSync(one.folder)) return done(await copiesOfProject(open));
    if (await holdsWork(gitRunHereFor(), one.folder)) return fail(HOLDS_WRITING);
    await putDownCopyConversation(open, one.address);
    await putAwayCheckoutAt(open.path, open.held, one.address);
    if (existsSync(one.folder)) return fail(HOLDS_WRITING);
    return done(await copiesOfProject(open));
  });

  /* ------------------------------------------------- work waiting to be read */

  handle<readonly ReviewEntry[]>(CHANNEL.reviewQueue, (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return Promise.resolve(done<readonly ReviewEntry[]>([]));
    return Promise.resolve(done(reviewRows(open.held)));
  });

  /** Open one to read it. Opening is reading, and reading is not agreeing: the
   *  entry stops counting as waiting and nothing else about it changes. */
  handle<ReviewOpened>(CHANNEL.reviewOpen, async (_event, args) => {
    const [id] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string') return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);

    open.held.review = markRead(open.held.review, id);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);

    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, entry.address);
    if (checkout === null) return done({ entries: reviewRows(open.held), diff: '', revision: null, changed: false });
    const base = await sharedBase(gitRunHereFor(), checkout.folder, repo);
    if (base === null) {
      return done({ entries: reviewRows(open.held), diff: '', revision: null, changed: false });
    }
    /* What this diff is of, read the same way a decision is checked: the copy's
       revision and its working tree together, since a copy's work is usually
       uncommitted. A second look at the same entry compares, and one that has
       moved is reported as moved rather than drawn as the change somebody
       already read. */
    const now = await reviewSnapshotOf(checkout.folder, repo);
    const diff = await reviewDiff(checkout.folder, base);
    if (now === null) {
      return done({ entries: reviewRows(open.held), diff, revision: null, changed: false });
    }
    const read = reviewDiffReadings.note(diffKey(checkout.folder, base), now.source);
    return done({
      entries: reviewRows(open.held),
      diff,
      revision: now.source,
      changed: read.changed && entry.snapshot !== undefined && entry.snapshot.source !== now.source,
    });
  });

  handle<readonly ReviewEntry[]>(CHANNEL.reviewChoose, async (_event, args) => {
    const [id, path, choice] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || typeof path !== 'string') return fail(NO_SUCH_ENTRY);
    if (choice !== null && !isFileVerdict(choice)) return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);
    // Deciding one file is deciding about the files that were read, so the same
    // check as the whole entry's: a tick against a state that has moved is not
    // an answer about what is there now.
    if (choice !== null) {
      const repo = reviewRepo(open, where);
      const checkout = await checkoutForReview(repo, open.held, entry.address);
      if (checkout === null) return fail(REVIEW_WORK_GONE);
      const now = await reviewSnapshotOf(checkout.folder, repo);
      if (staleDecision(entry, now)) return fail(await staleTrouble(open, entry, now));
    }
    open.held.review = chooseFile(open.held.review, id, path, choice);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done(reviewRows(open.held));
  });

  /**
   * Answer a whole entry, and carry whatever it says to carry.
   *
   * The files arrive uncommitted, which is what makes a review reversible: a
   * version is put down first, so the moment before somebody's folder changed
   * is one press away. A file this folder has also changed is left exactly as
   * it is and named back, for the resolver to settle place by place.
   */
  handle<ReviewDecided>(CHANNEL.reviewDecide, async (_event, args) => {
    const [id, verdict] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || !isReviewVerdict(verdict)) return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);

    const repo = reviewRepo(open, where);
    const taking = filesToTake(entry, verdict);
    let clashes: readonly string[] = [];
    if (taking.length > 0) {
      const checkout = await checkoutForReview(repo, open.held, entry.address);
      if (checkout === null) return fail(REVIEW_WORK_GONE);
      /* The files somebody agreed to are the files they were shown. Read again
         here, and refuse when either side has moved since: carrying a decision
         out against a state nobody saw is how the wrong version wins. */
      const now = await reviewSnapshotOf(checkout.folder, repo);
      if (staleDecision(entry, now)) return fail(await staleTrouble(open, entry, now));
      await (await timelineFor(open, { ...where, conversation: undefined }))
        ?.snapshot({ name: beforeBringingWorkIn, boundary: 'turn-ended' })
        .catch(() => undefined);
      const carried = await bringBack(gitRunHereFor(), repo, checkout.folder, taking);
      if (!carried.ok) return fail(worktreeTrouble(carried.because));
      clashes = carried.value.conflicted;
    }

    const after = decide(open.held.review, id, verdict);
    open.held.review = after.entries;
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done({
      entries: reviewRows(open.held),
      did: clashes.length === 0 ? after.did : `${after.did} ${reviewWords.clashed(clashes)}`,
      clashes,
      address: entry.address,
    });
  });

  /**
   * The same yes, committed.
   *
   * One commit as the person, with their hooks and their signing, unless they
   * asked for the conversation's own saves. Once any file is held back there is
   * no branch to bring across, only a subset of one, so a partial landing is
   * always the single commit and says so on the control.
   */
  handle<ReviewDecided>(CHANNEL.reviewLand, async (_event, args) => {
    const [id, asked] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string') return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, entry.address);
    if (checkout === null) return fail(REVIEW_WORK_GONE);
    // Landed against the state it was reviewed at, or not at all: a branch
    // merged after the copy moved on carries work nobody agreed to.
    const now = await reviewSnapshotOf(checkout.folder, repo);
    if (staleDecision(entry, now)) return fail(await staleTrouble(open, entry, now));

    const said = asked === null || typeof asked !== 'object' ? {} : (asked as Record<string, unknown>);
    const message = typeof said['message'] === 'string' ? said['message'] : '';
    const everyVersion = said['how'] === 'every-version' && !landsAsOneCommit(entry);
    const landing: HowItLands = {
      how: everyVersion ? 'every-version' : 'squash',
      ...(message.trim() === '' ? {} : { message }),
    };

    const taking = filesToTake(entry, 'take it');
    if (taking.length === 0) {
      return fail({
        what: reviewWords.nothingChosen,
        because: 'Take at least one file, or keep your own version and let this go.',
        actionLabel: 'Got it',
      });
    }

    let clashes: readonly string[] = [];
    // A branch merge cannot carry source working-tree edits. In that case use
    // the same file-by-file path as a partial review: tracked and untracked
    // files shown in the entry are copied into the project, while ignored
    // notes/checkpoints remain in the checkout rather than being force-dropped.
    let sourceChanges = await uncommittedWork(gitRunHereFor(), checkout.folder);
    if (sourceChanges.length > 0) {
      // Stop a live source before taking byte-level snapshots. Otherwise the
      // runtime can write another checkpoint between reviewSnapshotOf and
      // bringBack, and the decision would land a state nobody approved.
      await stopCopyConversation(open, entry.address);
      const stopped = await reviewSnapshotOf(checkout.folder, repo);
      if (staleDecision(entry, stopped)) return fail(await staleTrouble(open, entry, stopped));
      sourceChanges = await uncommittedWork(gitRunHereFor(), checkout.folder);
    }
    const canMergeBranch =
      taking.length === entry.files.length && checkout.branch !== '' && sourceChanges.length === 0;
    if (canMergeBranch) {
      // Nothing held back, so the branch itself goes in and the copy is given
      // back. Its conversation is put down first: the session is rooted in that
      // folder, and left open the next thing it was asked to do would run
      // somewhere that no longer exists.
      await stopCopyConversation(open, entry.address);
      const landed = await landWorktree(gitRunHereFor(), repo, checkout.folder, landing);
      if (!landed.ok) {
        return fail(mergeTrouble(basename(checkout.folder), basename(repo), landed.because));
      }
      await putDownCopyConversation(open, entry.address);
      open.held.checkouts.delete(entry.address);
      await saveCheckouts(open.path, open.held).catch(() => undefined);
    } else {
      const carried = await bringBack(gitRunHereFor(), repo, checkout.folder, taking);
      if (!carried.ok) return fail(worktreeTrouble(carried.because));
      clashes = carried.value.conflicted;
      const paths = [...carried.value.applied];
      if (paths.length > 0) {
        await gitRun(repo, ['add', '--', ...paths]);
        const text =
          message.trim() === ''
            ? landingWords.message(checkout.branch === '' ? entry.title : checkout.branch)
            : message;
        const committed = await gitRun(repo, ['commit', '--cleanup=verbatim', '--message', text, '--', ...paths]);
        if (committed.code !== 0) return fail(worktreeTrouble(landingWords.failed));
      }
    }

    open.held.review = withoutEntry(open.held.review, id);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done({
      entries: reviewRows(open.held),
      did: clashes.length === 0 ? reviewWords.landed(entry.title) : `${reviewWords.landed(entry.title)} ${reviewWords.clashed(clashes)}`,
      clashes,
      address: entry.address,
    });
  });

  /** Send the branch and open a pull request from it, with what the
   *  conversation said it did as the description. */
  handle<{ url: string; entries: readonly ReviewEntry[] }>(CHANNEL.reviewPr, async (_event, args) => {
    const [id, summary] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string') return fail(NO_SUCH_ENTRY);
    const entry = open.held.review.find((one) => one.id === id);
    if (entry === undefined) return fail(NO_SUCH_ENTRY);
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, entry.address);
    if (checkout === null) return fail(REVIEW_WORK_GONE);
    if (checkout.branch === '') {
      return fail({
        what: 'This work is not on a branch.',
        because: 'A piece from the board works in a detached copy, so there is nothing to push. Take it in first, then open a pull request from your own branch.',
        actionLabel: 'Got it',
      });
    }

    const sent = await gitRun(checkout.folder, [
      'push',
      '--set-upstream',
      'origin',
      `${checkout.branch}:${checkout.branch}`,
    ]);
    if (sent.code !== 0) {
      return fail({
        what: 'I could not send that branch to github.',
        because: 'The project may have no github remote, or this computer is not allowed to write to it.',
        actionLabel: 'Got it',
      });
    }
    const made = await ghOpenPr(
      repo,
      checkout.branch,
      entry.title,
      typeof summary === 'string' && summary.trim() !== '' ? summary : entry.title,
    );
    if (!('url' in made)) {
      return fail({ what: 'I could not open the pull request.', because: made.because, actionLabel: 'Got it' });
    }
    open.held.review = withoutEntry(open.held.review, id);
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
    return done({ url: made.url, entries: reviewRows(open.held) });
  });

  /**
   * One file both sides changed, written out with markers to decide over.
   *
   * Nothing on disk is touched to make it: the three versions are read, git is
   * asked to put them together in memory, and what comes back is the text the
   * resolver reads. So a clash somebody never settles leaves the project
   * exactly as it was.
   */
  handle<ReviewClash>(CHANNEL.conflictLook, async (_event, args) => {
    const [address, path] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof address !== 'string' || typeof path !== 'string') return fail(NO_SUCH_ENTRY);
    const repo = reviewRepo(open, where);
    const checkout = await checkoutForReview(repo, open.held, address);
    if (checkout === null) return fail(REVIEW_WORK_GONE);
    const mine = insideProject(repo, path);
    const theirs = insideProject(checkout.folder, path);
    if (mine === null || theirs === null) return fail(NO_SUCH_ENTRY);

    const base = await sharedBase(gitRunHereFor(), checkout.folder, repo);
    const started = base === null ? { code: 1, out: '' } : await gitRun(repo, ['show', `${base}:${path}`]);
    const three = join(tmpdir(), `graphe-clash-${String(Date.now())}`);
    await mkdir(three, { recursive: true });
    try {
      const files = {
        mine: join(three, 'mine'),
        base: join(three, 'base'),
        theirs: join(three, 'theirs'),
      };
      await writeAtomically(files.mine, await readFile(mine, 'utf8').catch(() => ''));
      await writeAtomically(files.base, started.code === 0 ? (started.out ?? '') : '');
      await writeAtomically(files.theirs, await readFile(theirs, 'utf8').catch(() => ''));
      const text = await mergeFileText(repo, [
        'merge-file',
        '-p',
        '--diff3',
        '-L',
        conflictWords.mine,
        '-L',
        conflictWords.base,
        '-L',
        conflictWords.theirs,
        files.mine,
        files.base,
        files.theirs,
      ]);
      if (text === null) {
        return fail({
          what: 'I could not read that file’s two versions.',
          because: conflictWords.unreadable,
          actionLabel: 'Got it',
        });
      }
      return done({ path, text });
    } finally {
      await rm(three, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  /** Write the decided version of one file into the project. Refused while it
   *  still carries markers: a half-decided file is not a file. */
  handle<null>(CHANNEL.conflictSettle, async (_event, args) => {
    const [address, path, text] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof address !== 'string' || typeof path !== 'string' || typeof text !== 'string') {
      return fail(NO_SUCH_ENTRY);
    }
    const target = insideProject(reviewRepo(open, where), path);
    if (target === null) return fail(NO_SUCH_ENTRY);
    const read = readConflict(text);
    if (!read.ok || read.clashes > 0) {
      return fail({
        what: 'I have left that file alone.',
        because: read.ok ? conflictWords.stillOpen(read.clashes) : conflictWords.unreadable,
        actionLabel: 'Got it',
      });
    }
    await (await timelineFor(open, { ...where, conversation: undefined }))
      ?.snapshot({ name: beforeBringingWorkIn, boundary: 'turn-ended' })
      .catch(() => undefined);
    await mkdir(dirname(target), { recursive: true });
    await writeAtomically(target, text);
    return done(null);
  });

  handle<string>(CHANNEL.prWorktreePrepare, async (_event, args) => {
    const [prRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const prNumber = typeof prRaw === 'number' ? prRaw : Number(prRaw);
    if (!Number.isFinite(prNumber) || prNumber <= 0) {
      return fail({ what: 'I could not tell which pull request you meant.', because: 'The number was missing or not a number.', actionLabel: 'Got it' });
    }
    const project = (childRepoFor(open as unknown as Workspace<Held>, where)?.path ?? open.path);
    try {
      const { folder } = await preparePrWorktree(project, prNumber);
      return done(folder);
    } catch (cause) {
      const details = detailsOf(cause);
      return fail({
        what: 'I could not prepare the pull request checkout.',
        because: cause instanceof Error ? cause.message : 'Something went wrong fetching it.',
        actionLabel: 'Got it',
        ...(details === undefined ? {} : { details }),
      });
    }
  });

  // Root a PR review in its own checkout: the session's project is the PR
  // worktree, so the model reads the right code by construction rather than
  // by instruction (#12). Events still flow to the open project's desk, and
  // the conversation registers as an own-copy so landing/put-away behave.
  handle<{ folder: string; opened: OpenedProject }>(CHANNEL.prReviewOpen, async (_event, args) => {
    const [prRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const prNumber = typeof prRaw === 'number' ? prRaw : Number(prRaw);
    if (!Number.isFinite(prNumber) || prNumber <= 0) {
      return fail({ what: 'I could not tell which pull request you meant.', because: 'The number was missing or not a number.', actionLabel: 'Got it' });
    }
    const project = (childRepoFor(open as unknown as Workspace<Held>, where)?.path ?? open.path);
    let folder: string;
    let branch = '';
    try {
      const made = await preparePrWorktree(project, prNumber);
      folder = made.folder;
      // The branch carries the fetched head, so a review is pinned to the
      // commit it was opened at rather than to whatever the PR is now.
      branch = made.branch;
    } catch (cause) {
      const details = detailsOf(cause);
      return fail({
        what: 'I could not prepare the pull request checkout.',
        because: cause instanceof Error ? cause.message : 'Something went wrong fetching it.',
        actionLabel: 'Got it',
        ...(details === undefined ? {} : { details }),
      });
    }
    const prefs = (await preferences()).all();
    const from: Speaking = { address: null };
    let session: GrapheSession;
    try {
      session = await answering.open({
          onRuntimeUnloaded: () => {
          if (from.address !== null) states.move(named(from.address), 'unloaded', Date.now());
        },
        projectRoot: folder,
        guard: { computerUse: await computerUseFacts() },
        browserSites: () => preferencesNow?.all().computerUse.browserSites ?? [],
        onEvent: forwardTo(open.path, open.held, from),
        timeline: await Timeline.open(folder),
        model: prefs.model,
        advisor: prefs.advisor,
      advisorThinking: prefs.advisorThinking,
      advisorGates: prefs.advisorGates,
      addonsChosen: prefs.addons,
        thinking: thinkingFor(prefs),
        trusts: await trustsIn(open.path),
        running: open.held.running,
        noteServers,
        figmaToken: figmaCredential(),
        planMode: open.held.planMode,
        sessionDir: sessionsFolder(),
        fresh: true,
      });
    } catch (cause) {
      const chain = detailsOf(cause);
      return fail(knownTrouble(chain ?? '', chain) ?? noAccountConnected(cause));
    }
    const address = addressFor(session);
    from.address = address;
    open.held.checkouts.set(address, { folder, branch });
    await saveCheckouts(open.path, open.held).catch(() => undefined);
    keepConversation(open.held, address, session);
    return done({
      folder,
      opened: {
        path: open.path,
        name: open.name,
        history: session.history,
        conversation: session.conversation,
        address,
        howFar: session.howFar,
        // Derived, not fixed: this conversation works in the PR checkout, so
        // it is an own-copy exactly when that checkout is registered.
        ownCopy: open.held.checkouts.has(address),
      },
    });
  });

  handle<import('../src/lib/ipc').BuildPlan | null>(CHANNEL.buildPlan, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    return done(address === null ? null : await readBuildPlan(open.path, address));
  });

  handle<{ name: string; text: string } | null>(CHANNEL.chooseDocument, async (_event, _args) => {
    if (mainWindow === null || mainWindow.isDestroyed()) return fail(PICKER_FAILED);
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Which requirements document?',
      buttonLabel: 'Build from this',
      properties: ['openFile'],
      filters: [
        { name: 'Documents', extensions: ['md', 'txt', 'markdown', 'rst', 'html'] },
      ],
    });
    const file = picked.filePaths[0];
    if (picked.canceled || file === undefined) return done(null);
    const text = await readFile(file, 'utf8').catch(() => '');
    if (text === '') return fail({ what: 'I could not read that document.', because: 'It may be empty or not plain text.', actionLabel: 'Got it' });
    return done({ name: basename(file), text });
  });

  handle<import('../src/lib/ipc').BuildPlan>(CHANNEL.buildStart, async (_event, args) => {
    const [sourceRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    return onePlanAtATime(open.path, address, async () => {
      if (typeof sourceRaw !== 'object' || sourceRaw === null) return fail(NOTHING_OPEN);
      const source = sourceRaw as { name?: unknown; text?: unknown; instruction?: unknown };
      const name = typeof source.name === 'string' ? source.name : 'A document';
      if (typeof source.text !== 'string') return fail(NOTHING_OPEN);
      // Start the plan empty — the planning turn that fills it runs in the
      // conversation, where its steps show themselves before anything changes.
      // Empty is a list being worked out, not the absence of one, which is why
      // it now reads back rather than looking like nothing.
      await writeBuildPlan(open.path, address, name, []);
      const read = await readBuildPlan(open.path, address);
      return done(
        read ?? {
          source: name,
          tasks: [],
          next: null,
          done: 0,
          total: 0,
          finished: false,
          address,
          elsewhere: 0,
        },
      );
    });
  });

  handle<import('../src/lib/ipc').BuildPlan | null>(CHANNEL.buildSave, async (_event, args) => {
    const [stepsRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    return onePlanAtATime(open.path, address, async () => {
      // A document-to-build brings its own plan; a plan approved in the
      // conversation creates one of its own when there is none yet — a normal
      // long task gets the same checklist above the box.
      const prior = await readStoredPlan(open.path, address);
      const source = prior?.source ?? 'The plan';
      const steps = Array.isArray(stepsRaw)
        ? (stepsRaw as { title?: unknown }[])
        : [];
      const titles = steps
        .map((one) => (typeof one.title === 'string' ? one.title : ''))
        .filter((one) => one.trim() !== '');
      if (titles.length === 0) return done(await readBuildPlan(open.path, address));
      // A step whose words survive keeps its tick; one that failed comes back as
      // still to do, because a failure is work owed.
      const tasks = replaceKeepingTicks(prior?.tasks ?? [], titles);
      await writeBuildPlan(open.path, address, source, tasks);
      pushBuildPlan(open.path, address, await readBuildPlan(open.path, address));
      return done(await readBuildPlan(open.path, address));
    });
  });

  /* Steps found while building. The only thing left of the old tracker: the
     window never closes a step any more — the model says which one moved, and
     `step_done` is the one hand on the list. */
  handle<import('../src/lib/ipc').BuildPlan | null>(CHANNEL.buildAdvance, async (_event, args) => {
    const [opRaw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    return onePlanAtATime(open.path, address, async () => {
      const stored = await readStoredPlan(open.path, address);
      if (stored === null) return fail(NOTHING_OPEN);
      const op = opRaw as import('../src/lib/ipc').BuildAdvance | null;
      if (op === null || typeof op !== 'object' || op.kind !== 'add' || !Array.isArray(op.titles)) {
        return done(await readBuildPlan(open.path, address));
      }
      const tasks = addTasks(
        stored.tasks,
        op.titles.filter((one) => typeof one === 'string'),
      );
      await writeBuildPlan(open.path, address, stored.source, tasks);
      pushBuildPlan(open.path, address, await readBuildPlan(open.path, address));
      return done(await readBuildPlan(open.path, address));
    });
  });

  handle<null>(CHANNEL.buildCancel, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    if (address === null) return done(null);
    return onePlanAtATime(open.path, address, async () => {
      await rm(buildPlanFile(open.path, address), { force: true }).catch(() => undefined);
      pushBuildPlan(open.path, address, null);
      return done(null);
    });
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

  handle<string>(CHANNEL.diagnostics, async () => done(await diagnosticsNow()));

  handle<string>(CHANNEL.appVersion, async () => done(app.getVersion()));

  /**
   * What this machine is missing, so a window with nothing open can say it.
   *
   * Asked rather than only pushed: this is found out while the window is still
   * loading, and a notice sent into a renderer that has not subscribed is a
   * notice nobody ever sees. The answer is the same list the push carries.
   */
  handle<readonly AppNotice[]>(CHANNEL.appNotices, async () => done(await whatIsMissing()));

  /* What a model was actually measured doing on a long job. Written by
     `scripts/long-horizon-bench.mjs`, read here, said in the model chip — so a
     model known to stop early says so before somebody starts a night's work on
     it rather than after. */
  handle<string | null>(CHANNEL.longJobs, async (_event, args) => {
    const [providerId, modelId] = args;
    if (typeof providerId !== 'string' || typeof modelId !== 'string') return done(null);
    const id = `${providerId}--${modelId}`.replace(/[^a-zA-Z0-9._-]+/g, '-');
    const raw = await readFile(
      join(app.getPath('userData'), 'models', `${id}.json`),
      'utf8',
    ).catch(() => null);
    if (raw === null) return done(null);
    try {
      const held = JSON.parse(raw) as { longHorizon?: { says?: unknown } };
      const says = held.longHorizon?.says;
      return done(typeof says === 'string' ? says : null);
    } catch {
      return done(null);
    }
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

  handle<StorageNow>(CHANNEL.storage, async () => {
    const folders = await measureFolders(app.getPath('userData'));
    const { sweep: could, because } = whatToSweep(await whatIsLyingAround(), Date.now());
    return done({
      says: saysStorage(folders),
      couldClear: could.length,
      because,
      // A sentence naming six folders is a sentence nobody reads. The rows are
      // the same reading, each with its own size and its own way out.
      rows: folders.map((one) => ({
        name: one.name,
        bytes: one.bytes,
        files: one.files,
        clearable: canClear(one.name),
      })),
    });
  });

  /** Empty one row outright. Only the rows that never hold anybody's work. */
  handle<StorageNow>(CHANNEL.clearFolder, async (_event, args) => {
    const [name] = args;
    const userData = app.getPath('userData');
    const where = typeof name === 'string' && canClear(name) ? folderNamed(userData, name) : null;
    if (where !== null) {
      await rm(where, { recursive: true, force: true }).catch(() => undefined);
      await mkdir(where, { recursive: true }).catch(() => undefined);
    }
    const folders = await measureFolders(userData);
    const { sweep: could, because } = whatToSweep(await whatIsLyingAround(), Date.now());
    return done({
      says: saysStorage(folders),
      couldClear: could.length,
      because,
      rows: folders.map((one) => ({
        name: one.name,
        bytes: one.bytes,
        files: one.files,
        clearable: canClear(one.name),
      })),
    });
  });

  handle<{ removed: number; freed: number; says: string }>(
    CHANNEL.clearFinishedWork,
    async () => {
      const { sweep: picked } = whatToSweep(await whatIsLyingAround(), Date.now());
      const gone = await sweep(picked);
      log.line('info', 'cleared finished work', gone);
      return done({
        ...gone,
        says: saysStorage(await measureFolders(app.getPath('userData'))),
      });
    },
  );

  /* What the one-time move found. The record was written by the run itself and
     only ever reached the log; this is the same reading, in front of somebody
     who might need it. */
  handle<MigrationNow>(CHANNEL.migration, async () => done(await migrationNow()));

  /**
   * The check again, on somebody's word.
   *
   * The same run the app does at launch, so it can only ever find the same
   * folders and write the same counts. It is offered because "check again" is
   * the first thing anybody does with a number they do not like, and a press
   * that answers with the same number is an answer.
   */
  handle<MigrationNow>(CHANNEL.migrationCheck, async () => {
    await runWorkspaceMigration();
    return done(await migrationNow());
  });

  /** The copies the move kept, in the Finder, so a recovery is one press rather
   *  than a path somebody has to find by hand. */
  handle<null>(CHANNEL.showBackups, async () => {
    const dir = app.getPath('userData');
    const marker = await readFile(join(dir, MARKER_FILE), 'utf8').catch(() => null);
    const named = marker === null ? null : readMarker(marker);
    // The files themselves, when there are any: opening the profile folder and
    // leaving somebody to guess which of forty files is the copy is not a way
    // back. Nothing named means the folder is still the honest place.
    const first = named?.backups?.[0];
    if (first !== undefined && existsSync(`${first}.bak`)) {
      shell.showItemInFolder(`${first}.bak`);
      return done(null);
    }
    const trouble = await shell.openPath(dir);
    if (trouble !== '') {
      return fail({
        what: 'I could not open that folder.',
        because: 'This computer would not show it to me just now.',
        actionLabel: 'Got it',
        details: trouble,
      });
    }
    return done(null);
  });

  handle<{ ok: boolean; why?: string }>(CHANNEL.keepCredential, async (_event, args) => {
    const [name, value] = args;
    if (typeof name !== 'string' || typeof value !== 'string') return fail(NOTHING_OPEN);
    if (kept_secrets === null) {
      return done({ ok: false, why: 'This machine will not let me keep a credential.' });
    }
    const kept = await kept_secrets.keep(name, value);
    return done(kept.ok ? { ok: true } : { ok: false, why: kept.why });
  });

  handle<{ canKeep: boolean; held: readonly string[] }>(CHANNEL.credentialsKept, async () => {
    if (kept_secrets === null) return done({ canKeep: false, held: [] });
    const held = [FIGMA_SECRET].filter((one) => kept_secrets?.has(one) === true);
    return done({ canKeep: kept_secrets.canKeep(), held });
  });

  handle<Goal | null>(CHANNEL.goalLoad, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    if (address === null) return done(null);
    const userData = app.getPath('userData');
    const found = await GoalFile.read(open.path, userData, address);
    if (found !== null) return done(found);
    // A goal written when there was one per project belongs to whichever
    // conversation asks for it first, and only once.
    const older = await GoalFile.read(open.path, userData);
    if (older === null) return done(null);
    await GoalFile.write(open.path, userData, older, address);
    await GoalFile.clear(open.path, userData);
    return done(older);
  });

  handle<null>(CHANNEL.goalSave, async (_event, args) => {
    const [raw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const address = listAddress(open, where);
    if (address === null) return fail(NOTHING_OPEN);
    // Read the same way it is read back, so nothing half-shaped reaches disk.
    const goal = readStoredGoal(raw);
    if (goal === null) return fail(NOTHING_OPEN);
    await GoalFile.write(open.path, app.getPath('userData'), goal, address);
    return done(null);
  });

  handle<null>(CHANNEL.goalClear, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return done(null);
    const address = listAddress(open, where);
    if (address === null) return done(null);
    await GoalFile.clear(open.path, app.getPath('userData'), address);
    return done(null);
  });

  handle<{ passed: boolean; reason: string }>(CHANNEL.goalVerify, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    // A check that did not run is not a check that passed: a goal must never
    // be marked met on the strength of verification that never happened.
    if (open === null) return done({ passed: false, reason: 'No project open to check.' });
    const folder = folderFor(open, where);
    const entries = await readdir(folder).catch(() => [] as string[]);
    const hasTs = entries.includes('tsconfig.json') || entries.includes('tsconfig.base.json');
    if (!hasTs) return done({ passed: false, reason: 'No typecheck config in this project, so the check did not run.' });
    const ran = await runHelper('npx', ['--no-install', 'tsc', '--noEmit'], { folder, patience: 90_000 });
    if (notHere(ran)) return done({ passed: false, reason: 'TypeScript is not installed here, so the check did not run.' });
    if (ran.code === 0) return done({ passed: true, reason: 'typecheck passed.' });
    const reason = ran.said.trim().slice(0, 2000) || 'typecheck failed';
    return done({ passed: false, reason });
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

  handle<string | null>(CHANNEL.chooseFolder, async () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return fail(PICKER_FAILED);
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Which folder should I work in?',
      buttonLabel: 'Work here',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: workspaces.current?.path ?? app.getPath('home'),
    });
    if (picked.canceled) return done(null);
    return done(picked.filePaths[0] ?? null);
  });

  /* -------------------------------------------------------------- connecting */

  handle<ConnectionState>(CHANNEL.connection, async (_event, args) => {
    // `fresh` is somebody pressing refresh: read the catalogue off disk again
    // rather than the copy this app loaded when it started.
    const fresh = args[0] === true;
    const [providers, prefs] = await Promise.all([whoCanAnswer({ fresh }), preferences()]);
    const all = prefs.all();
    const where = whereIn(args);
    const open = projectAt(where);
    const here = open === null ? null : conversationAt(open.held, where);
    const kept = chosenHere(here?.path);
    // The conversation in front answers with what it was given, whatever new
    // ones have been set to since.
    const live = here?.held.model ?? null;
    const selected = kept ?? (here !== null && !sameRuntime(live, all.model) ? live : all.model);
    const model =
      selected === null
        ? null
        : providers
            .find((provider) => provider.providerId === selected.providerId)
            ?.models.find((one) => one.id === selected.modelId) ?? null;
    const chosenThinking =
      selected === null
        ? 'off'
        : all.thinking[modelKey(selected)] ?? model?.thinking?.[0] ?? 'off';
    return done({ providers, chosen: selected, chosenThinking });
  });

  handle<ConnectOutcome>(CHANNEL.connect, async (_event, args) => {
    const [providerId, method] = args;
    if (typeof providerId !== 'string' || providerId.trim() === '') {
      return done({ kind: 'failed', because: 'I could not tell which provider you meant.' });
    }
    if (method !== 'oauth' && method !== 'api-key') {
      return done({ kind: 'failed', because: 'I could not tell how you wanted to connect.' });
    }
    if (connecting !== null) {
      return done({ kind: 'failed', because: 'A connection is already in progress.' });
    }

    const controller = new AbortController();
    connecting = controller;
    try {
      await connectToProvider(await defaultAgentDir(), providerId, method, dialogueFor(controller));
      await chooseAModelIfNoneIs();
      return done({ kind: 'connected' });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (cause instanceof Error && (cause.name === 'AbortError' || message === 'Login cancelled')) {
        return done({ kind: 'cancelled' });
      }
      return done({ kind: 'failed', because: message });
    } finally {
      connecting = null;
      abandonPrompts();
    }
  });

  handle<null>(CHANNEL.connectAnswer, async (_event, args) => {
    const [promptId, value] = args;
    const pending =
      typeof promptId === 'string' && promptId !== '' ? pendingPrompts.get(promptId) : undefined;
    if (pending === undefined) return done(null);
    if (typeof value === 'string' && value.trim() !== '') pending.resolve(value);
    else pending.reject(new Error('Login cancelled'));
    return done(null);
  });

  handle<null>(CHANNEL.cancelConnect, async () => {
    connecting?.abort();
    return done(null);
  });

  handle<null>(CHANNEL.disconnect, async (_event, args) => {
    const [providerId] = args;
    if (typeof providerId === 'string' && providerId.trim() !== '') {
      try {
        await disconnectProvider(await defaultAgentDir(), providerId);
      } catch {
        // Forgetting an account that was already gone is not worth a sentence.
      }
      const prefs = await preferences();
      if (prefs.all().model?.providerId === providerId) {
        await prefs.change({ model: null });
      }
    }
    return done(null);
  });

  handle<Preferences>(CHANNEL.selectModel, async (_event, args) => {
    const [providerId, modelId] = args;
    const prefs = await preferences();
    if (typeof providerId !== 'string' || typeof modelId !== 'string') return done(prefs.all());
    // A model that does not exist is not a preference. The list the window
    // drew is the list the shell reads, so a stray id means a stale window.
    const model = (await whoCanAnswer())
      .find((provider) => provider.providerId === providerId)
      ?.models.find((one) => one.id === modelId);
    if (model === undefined) return done(prefs.all());
    const choice = { providerId, modelId };
    const levels = model.thinking ?? ['off'];
    const current = prefs.all();
    const remembered = current.thinking[modelKey(choice)];
    const level =
      remembered !== undefined && levels.includes(remembered) ? remembered : (levels[0] ?? 'off');

    // The conversation in front first: a choice it cannot take is said, and is
    // not then what every new conversation starts with.
    const where = whereIn(args);
    const open = projectAt(where);
    const here = open === null ? null : conversationAt(open.held, where);
    if (open !== null && here !== null) {
      const moved = await answerWith(open, here, choice, level);
      if (!moved.ok) return fail(moved.trouble);
    }
    return done(
      await prefs.change({
        model: choice,
        thinking: { ...current.thinking, [modelKey(choice)]: level },
      }),
    );
  });

  handle<Preferences>(CHANNEL.selectAdvisor, async (_event, args) => {
    const [providerId, modelId] = args;
    const prefs = await preferences();
    const off = providerId === null || modelId === null;
    if (!off && (typeof providerId !== 'string' || typeof modelId !== 'string')) {
      return done(prefs.all());
    }
    // A model the window drew from a stale list is not a preference. Turning it
    // off needs no such check — nobody has to exist for nobody to be asked.
    let choice: ModelChoice | null = null;
    if (!off) {
      const providers = await readConnection(await defaultAgentDir());
      const known = providers.some(
        (provider) =>
          provider.providerId === providerId &&
          provider.models.some((model) => model.id === modelId),
      );
      if (!known) return done(prefs.all());
      choice = { providerId: providerId as string, modelId: modelId as string };
    }
    const saved = await prefs.change({ advisor: choice });
    // On the conversations already open, not only the next one: one press is
    // the whole promise of the control.
    const open = projectAt(whereIn(args));
    for (const one of open?.held.sessions.open ?? []) {
      await one.held.useAdvisor(choice, saved.advisorThinking ?? undefined);
    }
    return done(saved);
  });

  /* Not keyed by model like `setThinking`: the same model can be doing the work
     in one place and advising in another, and the two are different answers. */
  handle<Preferences>(CHANNEL.setAdvisorThinking, async (_event, args) => {
    const [level] = args;
    const prefs = await preferences();
    if (!['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level as string)) {
      return done(prefs.all());
    }
    const saved = await prefs.change({ advisorThinking: level as ThinkingLevel });
    const open = projectAt(whereIn(args));
    for (const one of open?.held.sessions.open ?? []) {
      await one.held.useAdvisor(saved.advisor, level as ThinkingLevel);
    }
    return done(saved);
  });

  /* Both off unless somebody says otherwise. Turning one on rewrites the
     advisor's own settings file for every conversation, which is the only place
     that gate is actually read. */
  handle<Preferences>(CHANNEL.setAdvisorGate, async (_event, args) => {
    const [which, on] = args;
    const prefs = await preferences();
    if (which !== 'completionGate' && which !== 'loopGate') return done(prefs.all());
    const gates = { ...prefs.all().advisorGates, [which]: on === true };
    const saved = await prefs.change({ advisorGates: gates });
    const open = projectAt(whereIn(args));
    for (const one of open?.held.sessions.open ?? []) {
      await one.held.useAdvisor(saved.advisor, saved.advisorThinking ?? undefined);
    }
    return done(saved);
  });

  /* Off keeps an add-on's tools and drops its hooks; it takes effect on the
     next conversation, because what an extension registered is decided while
     the session is being built. */
  handle<Preferences>(CHANNEL.setAddons, async (_event, args) => {
    const [choice] = args;
    const prefs = await preferences();
    if (choice !== 'on' && choice !== 'tools-only' && choice !== 'off') return done(prefs.all());
    return done(await prefs.change({ addons: choice }));
  });

  /* How it looks. Read forgivingly — anything unreadable falls back to the
     shipped answer for that one field, so a hand-edited file costs the field
     it broke rather than the whole appearance. */
  handle<Preferences>(CHANNEL.setAppearance, async (_event, args) => {
    const [raw] = args;
    const prefs = await preferences();
    const appearance = readAppearance(raw);
    return done(await prefs.change({ appearance, theme: appearance.base }));
  });

  /* Somebody's own stylesheet, loaded last so it wins. The precise control
     behind the Appearance row: every value the builder sets is a token, and
     this is where a token the builder does not offer gets written. */
  handle<{ css: string; file: string }>(CHANNEL.ownStyles, async () => {
    const file = join(app.getPath('userData'), 'graphe.css');
    const css = await readFile(file, 'utf8').catch(() => '');
    return done({ css, file });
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

  /* ---------------------------------------------------------------- canvas */

  /** The canvases of one project, newest first.
   *
   * Read on every ask rather than cached: the runner writes this file on every
   * step of a run, and a window holding a copy of its own would draw a card
   * that stopped moving. */
  handle<readonly CanvasFlow[]>(CHANNEL.flowList, async (_event, args) => {
    const open = projectAt(whereIn(args));
    if (open === null) return done<readonly CanvasFlow[]>([]);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    try {
      const held = await FlowFile.read(projectId, userData, open.path);
      const now = Date.now();
      const recovered = held.map((flow) => {
        const last = flow.runs[0];
        const key = liveRunKey(open.path, flow.id);
        if ((last?.state !== 'running' && last?.state !== 'needs-you') || liveRuns.has(key) || startingFlowRuns.has(key)) return flow;
        return {
          ...flow,
          runs: [{ ...last, state: 'interrupted' as const, endedAt: now }, ...flow.runs.slice(1)],
          updatedAt: now,
        };
      });
      if (recovered.some((flow, index) => flow !== held[index])) {
        await FlowFile.transact(projectId, userData, open.path, (current) => current.map((flow) => {
          const last = flow.runs[0];
          const key = liveRunKey(open.path, flow.id);
          if ((last?.state !== 'running' && last?.state !== 'needs-you') || liveRuns.has(key) || startingFlowRuns.has(key)) return flow;
          return { ...flow, runs: [{ ...last, state: 'interrupted' as const, endedAt: now }, ...flow.runs.slice(1)], updatedAt: now };
        }));
      }
      return done(recovered);
    } catch (cause) {
      if (cause instanceof FlowFileUnreadable) {
        return fail({ what: 'I could not read these canvases.', because: 'The canvas file was kept unchanged. Move it aside or restore a valid copy, then try again.', actionLabel: 'Try again' });
      }
      throw cause;
    }
  });

  /**
   * Write one canvas back.
   *
   * The runs are the runner's, so a save from the window never carries them:
   * a drawing changes what a flow *would* do, and the record of what it did is
   * replaced only by the thing that did it. The answer is the flow as kept,
   * runs included, so the window draws the same one the shell holds.
   */
  handle<CanvasFlow>(CHANNEL.flowSave, async (_event, args) => {
    const [raw] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const wanted = readFlowStrict(raw);
    if (wanted === null) {
      return fail(NO_SUCH_ENTRY);
    }
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const key = liveRunKey(open.path, wanted.id);
    if (liveRuns.has(key) || startingFlowRuns.has(key) || stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    let kept: CanvasFlow | null = null;
    await FlowFile.transact(projectId, userData, open.path, (held) => {
      const known = held.find((one) => one.id === wanted.id);
      kept = {
        ...wanted,
        runs: known?.runs ?? [],
        createdAt: known?.createdAt ?? wanted.createdAt,
        updatedAt: Date.now(),
      };
      return withFlow(held, kept);
    });
    if (kept === null) return fail(NO_SUCH_ENTRY);
    return done(kept);
  });

  handle<null>(CHANNEL.flowDelete, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    // A run that is going is stopped first: a canvas somebody threw away must
    // not still be sending turns into a conversation nobody can see.
    const key = liveRunKey(open.path, id);
    if (startingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    if (stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    invalidatedFlowRuns.add(key);
    const live = liveRuns.get(key);
    const barrier = live === undefined
      ? (stoppingFlowRuns.get(key) ?? Promise.resolve())
      : stoppingBarrier(key, live);
    // Keep this generation invalidated for the rest of the sitting. A late
    // callback must not repopulate a just-deleted flow after the barrier.
    const deletion = (async () => {
      // This await is inside the reserved operation: Start/Delete cannot slip
      // through while stopped() is still asking the provider to cancel.
      if (live !== undefined) await stopped(live.flow, live.run, live.port).catch(() => undefined);
      await barrier;
      if (live !== undefined && liveRuns.get(key) === live) {
        await settledRun(live, { ...live.run, state: 'stopped', endedAt: Date.now() });
      }
      await FlowFile.transact(projectId, userData, open.path, (current) => withoutFlow(current, id));
    })();
    stoppingFlowRuns.set(key, deletion);
    try {
      await deletion;
    } finally {
      if (stoppingFlowRuns.get(key) === deletion) stoppingFlowRuns.delete(key);
    }
    return done(null);
  });

  /**
   * Start a run.
   *
   * The whole of what a canvas is: a record with a run id, driven by the shell
   * and advanced on the settle of the turns it sent. The window is told every
   * change and is not what moves any of it. */
  handle<CanvasRun>(CHANNEL.flowStart, async (_event, args) => {
    const [id] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const origin = where.conversation === undefined ? null : await recordedWorkspace(where.conversation);
    const originWorkspaceId = origin !== null && origin.projectId === projectId ? origin.workspaceId : null;
    const held = await FlowFile.read(projectId, userData, open.path);
    const flow = held.find((one) => one.id === id);
    if (flow === undefined) return fail(NO_SUCH_ENTRY);
    const key = liveRunKey(open.path, id);
    if (liveRuns.has(key) || startingFlowRuns.has(key) || stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    invalidatedFlowRuns.delete(key);
    const generation = nextFlowRunGeneration(key);
    startingFlowRuns.set(key, generation);
    let standing: Standing;
    try {
      standing = await standingAt(origin?.projectId === projectId ? origin.cwd : open.path);
    } catch {
      clearStartingFlowRun(key, generation);
      return fail({ what: 'I could not read this branch.', because: 'Git did not answer, so the canvas was not started.', actionLabel: 'Try again' });
    }
    const may = canStart(flow, standing);
    if (!may.ok) {
      clearStartingFlowRun(key, generation);
      return fail({ what: 'This canvas cannot start yet.', because: may.because, actionLabel: 'Got it' });
    }
    const run: CanvasRun = {
      id: newRunId(),
      state: 'running',
      startedAt: Date.now(),
      endedAt: null,
      lanes: [{ id: LANE_0, workspaceId: '', conversationId: null, branch: null }],
      blocks: {},
      spent: null,
    };
    try {
      return done(await beginRun(open.path, projectId, userData, flow, run, generation, originWorkspaceId));
    } finally {
      clearStartingFlowRun(key, generation);
    }
  });

  handle<CanvasRun>(CHANNEL.flowStop, async (_event, args) => {
    const [id] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const key = liveRunKey(open.path, id);
    const live = liveRuns.get(key);
    if (live === undefined) return fail(NOT_RUNNING);
    if (stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    const barrier = stoppingBarrier(key, live);
    let over = live.run;
    let persistenceFailure: unknown = null;
    const stopping = (async () => {
      over = await stopped(live.flow, live.run, live.port);
      await barrier;
      try {
        await keepStoppedOnDisk(open.path, projectId, userData, live.flow, over, live.generation);
      } catch (cause) {
        persistenceFailure = cause;
        log.line('warn', 'could not persist stopped canvas', {
          project: open.path,
          flow: id,
          cause: cause instanceof Error ? cause.message : String(cause),
        });
      } finally {
        if (liveRuns.get(key) === live) await settledRun(live, over);
      }
    })();
    // Keep Start blocked through the terminal stopped write and lease cleanup,
    // not merely through the driver's own promise.
    stoppingFlowRuns.set(key, stopping);
    try {
      await stopping;
    } finally {
      if (stoppingFlowRuns.get(key) === stopping) stoppingFlowRuns.delete(key);
    }
    // The normal runner callback is generation-invalidated during Stop, so
    // publish the terminal snapshot explicitly after its persistence attempt;
    // this also keeps the renderer truthful when that persistence attempt fails.
    pushFlow(open.path, withRunFor(live.flow, over));
    if (persistenceFailure !== null) {
      return fail({
        what: 'The canvas stopped, but its final state was not saved.',
        because: persistenceFailure instanceof Error ? persistenceFailure.message : String(persistenceFailure),
        actionLabel: 'Try again',
      });
    }
    return done(over);
  });

  handle<CanvasRun>(CHANNEL.flowContinue, async (_event, args) => {
    const [id, block] = args;
    const open = projectAt(whereIn(args));
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || typeof block !== 'string') return fail(NO_SUCH_ENTRY);
    const key = liveRunKey(open.path, id);
    const live = liveRuns.get(key);
    if (live === undefined) return fail(NOT_RUNNING);
    if (stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    if (drivingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    const driver = driverGate();
    live.driverDone = driver.promise;
    // The gate opens in the live run, which `changed` has already written and
    // pushed, so the wave below starts from where the run really is.
    let over: CanvasRun;
    try {
      over = continued(live.flow, live.run, live.port, block);
    } catch (cause) {
      driver.resolve();
      throw cause;
    }
    live.run = over;
    if (over.state !== 'running') {
      driver.resolve();
      return done(over);
    }
    drivingFlowRuns.add(key);
    try {
      return done(
        await drive(live.flow, over, live.port).then((run) => settledRun(live, run)),
      );
    } finally {
      driver.resolve();
      drivingFlowRuns.delete(key);
    }
  });

  /**
   * Carry on a run the app did not finish.
   *
   * The lanes are kept, so every conversation — and every worktree branch — is
   * the one the run was already working in. What did not finish runs again from
   * its beginning, which is the only honest thing to do with a turn nobody is
   * waiting on any more. */
  handle<CanvasRun>(CHANNEL.flowResume, async (_event, args) => {
    const [id] = args;
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    if (typeof id !== 'string' || id === '') return fail(NO_SUCH_ENTRY);
    const userData = app.getPath('userData');
    const { projectId } = await localWorkspaceFor(open.path);
    const held = await FlowFile.read(projectId, userData, open.path);
    const flow = held.find((one) => one.id === id);
    if (flow === undefined) return fail(NO_SUCH_ENTRY);
    const last = flow.runs[0];
    if (last === undefined) return fail(NOT_RUNNING);
    const key = liveRunKey(open.path, id);
    if (liveRuns.has(key) || startingFlowRuns.has(key) || stoppingFlowRuns.has(key)) return fail(RUNNING_ALREADY);
    invalidatedFlowRuns.delete(key);
    const generation = nextFlowRunGeneration(key);
    startingFlowRuns.set(key, generation);
    // Everything that did not finish is cleared so it runs again from its own
    // beginning: a turn nobody was waiting on any more is not half done.
    const carried = { ...flow, runs: flow.runs.slice(1) };
    const port = runnerPortFor(open.path, carried, () => undefined, last.id);
    const recoverable = last.state === 'running'
      ? { ...last, state: 'interrupted' as const, endedAt: Date.now() }
      : last;
    const going = resumed(recoverable, port);
    try {
      return done(await beginRun(open.path, projectId, userData, carried, going, generation));
    } finally {
      clearStartingFlowRun(key, generation);
    }
  });

  /** The custom properties this project's stylesheets declare.
   *
   * Read from the lane's own folder, so a conversation working in a copy reads
   * the sheet that copy is styled by rather than the project's. */
  handle<{ tokens: StyleToken[]; sheets: number } | null>(CHANNEL.tokensRead, async (_event, args) => {
    const where = whereIn(args);
    const open = projectAt(where);
    if (open === null) return fail(NOTHING_OPEN);
    const read = await readTokensFor(folderFor(open, where)).catch(() => null);
    return done(read === null ? null : { tokens: [...read.tokens], sheets: read.sheets });
  });

  handle<Preferences>(CHANNEL.setThinking, async (_event, args) => {
    const [providerId, modelId, level] = args;
    const prefs = await preferences();
    if (
      typeof providerId !== 'string' ||
      typeof modelId !== 'string' ||
      !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level as string)
    ) {
      return done(prefs.all());
    }
    const choice = { providerId, modelId };
    const model = (await whoCanAnswer())
      .find((provider) => provider.providerId === providerId)
      ?.models.find((one) => one.id === modelId);
    if (model?.thinking?.includes(level as ThinkingLevel) !== true) return done(prefs.all());
    const saved = await prefs.change({
      thinking: { ...prefs.all().thinking, [modelKey(choice)]: level as ThinkingLevel },
    });
    const where = whereIn(args);
    const open = projectAt(where);
    const session = open === null ? null : sessionAt(open, where);
    if (session?.model?.providerId === providerId && session.model.modelId === modelId) {
      session.setThinking(level as ThinkingLevel);
    }
    return done(saved);
  });

  /* Read when it is asked for, not when a sitting happens to settle. The window
     only ever heard the split as an aside to a `spend-summary`, so "See where
     it went" was dead for the whole of the first sitting and after any reload. */
  handle<SpendSummary | null>(CHANNEL.spendSplit, (_event, args) => {
    const open = projectAt(whereIn(args));
    return Promise.resolve(done(open?.held.spend.ledger?.summary() ?? null));
  });

  /* Tokens by day, read when the cost screen opens rather than kept warm —
     the transcripts are on this disk already and nobody needs them twice a
     minute. Not per project: the question the grid answers is "how much work
     went through my account", which is bigger than one folder. */
  handle<TokenUsageView | null>(CHANNEL.tokenUsage, async () =>
    done(await readTokenUsage(sessionsFolder())),
  );

  /* The same days as a CSV, saved where the person says. Written by the shell
     because the window has no disk of its own. */
  handle<string | null>(CHANNEL.exportSpend, async (_event, args) => {
    const [csv] = args;
    if (typeof csv !== 'string' || csv === '') return fail(NOTHING_OPEN);
    const where = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      defaultPath: join(app.getPath('downloads'), 'graphe-spend.csv'),
      filters: [{ name: 'Comma separated values', extensions: ['csv'] }],
    });
    if (where.canceled || where.filePath === undefined) return done(null);
    try {
      await writeAtomically(where.filePath, csv);
      shell.showItemInFolder(where.filePath);
      return done(where.filePath);
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause);
      return fail(plainTrouble(raw, detailsOf(cause)));
    }
  });

  /* Where the window has drawn its placeholder, in window coordinates. The
     native view is glued to it: nothing here guesses the rectangle, because a
     view that drifts from the space kept for it is worse than none. */
  handle<null>(CHANNEL.pageAt, async (_event, args) => {
    const [address, bounds] = args;
    const again = args[2] === true;
    const box = bounds as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
    /* One view for the whole window, so the call says which project's page this
       is. A call that names another one, or none, is about a page that is not
       this one — refused rather than pointed at whichever page happens to be
       up. */
    const named = pageNamed(whereIn(args));
    if (named === null) return fail(NOT_THIS_PAGE);
    // No box and no press means there is nowhere to draw it, which is how the
    // pane says it has closed. No box *with* a press means "the same place,
    // again" — the one thing the reload button asks for.
    if (typeof address !== 'string' || address.trim() === '' || (box === null && !again)) {
      dropPageView();
      return done(null);
    }
    if (
      box !== null &&
      (typeof box.x !== 'number' ||
        typeof box.y !== 'number' ||
        typeof box.width !== 'number' ||
        typeof box.height !== 'number')
    ) {
      return done(null);
    }
    /* The address rule, at the one place that would load it. The window's address
       bar hands over what somebody typed, and this view is not a way to read
       this machine's own files: anything the rule turns down leaves the pane
       empty rather than loading. */
    if (asAddress(address) === null) {
      dropPageView();
      return done(null);
    }
    const view = makePageView();
    if (view === null) return done(null);
    setPageProject(named);
    if (box !== null) {
      view.setBounds({
        x: Math.round(box.x as number),
        y: Math.round(box.y as number),
        width: Math.max(0, Math.round(box.width as number)),
        height: Math.max(0, Math.round(box.height as number)),
      });
    }
    // Moving the page is not reloading it. The box is reported every time the
    // window changes shape — which a turn full of tool calls does over and over
    // — and reloading on each of those threw the page away while somebody was
    // reading it. Only a press asks for it again.
    if (view.webContents.getURL() !== address) {
      await view.webContents.loadURL(address).catch(() => undefined);
    } else if (again) {
      view.webContents.reload();
    }
    return done(null);
  });

  /* A sheet, a menu or a modal would be painted under a native view, so the
     window says when one is open and the page steps out of the way. The call
     names the project whose page it is: a call about another project's page is
     refused rather than hiding the one on screen. */
  handle<null>(CHANNEL.pageHidden, (_event, args) => {
    const [hidden] = args;
    if (pageNamed(whereIn(args)) === null) return Promise.resolve(fail(NOT_THIS_PAGE));
    pageView?.setVisible(hidden !== true);
    return Promise.resolve(done(null));
  });

  handle<SpendLimit | null>(CHANNEL.spendLimit, () => Promise.resolve(done(fleet.ceiling)));

  /* The technical audience reaches in through GRAPHE_SPEND_LIMIT; this is the
     same ceiling, set from the meter where the hand already is. */
  handle<SpendLimit | null>(CHANNEL.setSpendLimit, async (_event, args) => {
    const [ceiling] = args;
    if (ceiling === null) {
      fleet.hold(null);
      await (await preferences()).change({ ceiling: null });
      return done(null);
    }
    const money = ceiling as { minor?: unknown; currency?: unknown };
    if (
      typeof money.minor !== 'number' ||
      !Number.isFinite(money.minor) ||
      money.minor <= 0 ||
      typeof money.currency !== 'string' ||
      money.currency === ''
    ) {
      return done(fleet.ceiling);
    }
    const held = createLimit({ minor: Math.round(money.minor), currency: money.currency }, 'session');
    fleet.hold(held);
    await (await preferences()).change({ ceiling: held.ceiling });
    return done(fleet.ceiling);
  });

  handle<null>(CHANNEL.openLink, async (_event, args) => {
    const [url] = args;
    // Locked addresses, and this machine. This window must never become
    // somebody's browser: the only two things it may open are a link a person
    // asked for, and something they are running here — which is plain http and
    // would otherwise be dropped without a word.
    const allowed =
      typeof url === 'string' &&
      (/^https:\/\//.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?(\/|$)/.test(url));
    if (!allowed) return done(null);
    await shell.openExternal(url);
    return done(null);
  });

  handle<readonly FoundAccount[]>(CHANNEL.discoveredAccounts, async () => {
    try {
      return done(await discoveredAccounts(await defaultAgentDir()));
    } catch {
      // A machine without opencode or Codex is not a failure — it is a list of
      // nothing. Only a broken Pi runtime would get here, and that is better
      // left unspoken than announced as if the person had done something.
      return done([]);
    }
  });

  handle<null>(CHANNEL.importAccount, async (_event, args) => {
    const [raw] = args;
    const account = isFoundAccount(raw) ? raw : null;
    if (account === null) {
      return fail({
        what: 'I could not tell which account you meant.',
        because: 'The window asked for an account that does not make sense, so I left it alone.',
        actionLabel: 'Got it',
      });
    }
    try {
      await importAccount(await defaultAgentDir(), account);
      await chooseAModelIfNoneIs();
      return done(null);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return fail({
        what: 'I could not bring that account over.',
        because: message,
        actionLabel: 'Got it',
      });
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Start                                                                       */
/* -------------------------------------------------------------------------- */

// One copy of the app, so two windows cannot hold sessions on the same folder.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  // Belt and braces: the rules in guardNavigation are applied to every web
  // contents that ever exists, not only the one we remembered to wire up.
  app.on('web-contents-created', (_event, contents) => guardNavigation(contents));

  /**
   * Something went wrong on our side.
   *
   * There were no handlers at all before this, and thirty-four fire-and-forget
   * promises in this file, so a rejection in any of them was an unhandled
   * rejection and a crash nobody could report. Nothing here quits: the window
   * stays, the log gets a line, and the person gets one calm card with
   * something they can send.
   */
  process.on('uncaughtException', (cause: unknown) => {
    const said = cause instanceof Error ? cause.message : String(cause);
    log.line('error', 'uncaught', { because: said });
    sayWentWrong(said);
  });
  process.on('unhandledRejection', (cause: unknown) => {
    const said = cause instanceof Error ? cause.message : String(cause);
    log.line('error', 'unhandled rejection', { because: said });
    sayWentWrong(said);
  });
  app.on('render-process-gone', (_event, _contents, details) => {
    log.line('error', 'the window stopped', { reason: details.reason });
    // Once. A window that reloads itself in a loop is worse than one that is
    // gone, because it never settles long enough to be read.
    if (reloadedAlready) return;
    reloadedAlready = true;
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.reload();
  });
  app.on('child-process-gone', (_event, details) => {
    log.line('warn', 'a child process stopped', { kind: details.type, reason: details.reason });
  });

  void app.whenReady().then(async () => {
    log.line('info', 'started', {
      version: app.getVersion(),
      electron: process.versions.electron,
      node: process.versions.node,
      runtime: await runtimeVersion(),
    });
    await sayIfTheRuntimeIsNotThePinnedOne();
    /* Graphe's own menu. Electron's default ships View → Reload, and ⌘R
       reloads the window mid-run: the run carries on in this process and the
       window comes back showing steps that will never close. */
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        withMenuClicks(
          menuTemplate({
            appName: app.getName(),
            version: app.getVersion(),
            debug: process.env['GRAPHE_DEBUG'] === '1',
            onMac: process.platform === 'darwin',
          }),
        ) as Electron.MenuItemConstructorOptions[],
      ),
    );
    // The skills the app brought with it. A checkout has them beside the source;
    // a packaged app has them beside the licences.
    // Signing in to a tool that lives on somebody else's computer. The keychain
    // and the browser both belong here, so this is where they are handed over —
    // see src/agent/pi/mcpauth.ts for what is done with them.
    await openTheSignIns();
    skillsShippedWith(
      app.isPackaged ? join(process.resourcesPath, 'skills') : join(app.getAppPath(), 'skills'),
    );
    applyContentPolicy();
    applyPermissionPolicy();
    watchTheCeiling();
    // Before the window can open anything: what the last launch was in the
    // middle of. Nothing it finds is started again.
    readWhatWasRunning();
    register();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
    // Before anything of ours starts: helpers left running by a copy of the app
    // that went away. Nothing above them to report to, nothing to stop them, and
    // they spend until they are done.
    await endStrays().catch(() => 0);
    // And the shells this app started: they are the person's, but they are
    // children of this process, and leaving them orphaned is not tidying up.
    terminals.closeAll();
    // And servers. A helper is known by its filename; a server is whatever
    // somebody asked for, so it is known only because we wrote it down.
    await endStrayServers().catch(() => 0);
    // Where every conversation's files are, written down from the copies this
    // app already kept. Runs once, on the profile that predates the registry.
    await migrateWorkspacesOnce().catch((cause: unknown) => {
      log.line('warn', 'workspace migration did not finish', { cause: String(cause) });
    });
    // And the copies of the project those conversations were working in.
    await sweepStrayCheckouts().catch(() => 0);
    /* And everything else this app leaves behind. Only the safe categories,
       only past their keep-days, and never a copy still holding work. */
    void whatIsLyingAround()
      .then((all) => sweep(whatToSweep(all, Date.now()).sweep))
      .then((gone) => {
        if (gone.removed > 0) log.line('info', 'swept', gone);
      })
      .catch(() => undefined);
    // Add-ons install through Pi's package manager, which shells out to npm.
    // Saying so on the page beats failing on the press.
    void npmInReach().then((here) => {
      log.line('info', 'npm', { here });
    });
    // Work that was going when this last closed, back on its board. It starts
    // programs by name like anything else, so it waits for the shell first.
    await pathIsWide();
    await pickUpWhereWeLeftOff().catch(() => undefined);
    /* The agent runtime is 810ms of import, and it used to be paid by whoever
       opened the first project — so the slowest thing the app does was the
       first thing anybody asked of it. The window is up by now and nothing is
       being asked of the machine. */
    setImmediate(() => warmUp());
    /* A fresh Mac has no git, and finding that out inside "open folder" reads
       as the app failing rather than as one thing missing. Said app-wide rather
       than into a conversation: on that machine there is no conversation yet,
       and the window is the one that draws the sentence. */
    for (const one of await whatIsMissing()) sayAppWide(one);
    readToldAboutReview();
    void sweepScratch();
    watchForANewerOne();
  });

  /**
   * The last window has gone.
   *
   * Work that was asked to carry on carries on: closing the window is not the
   * same as changing your mind, and stopping a run half-way would leave a copy
   * of somebody's project behind with nothing to show for it. When it lands they
   * are told, and pressing that brings the window back.
   *
   * Nothing here is ever an app you cannot end. Quitting is never prevented,
   * anywhere; and off macOS, where a windowless app is not a thing people
   * expect, the moment the work is done the app lets itself go.
   */
  app.on('window-all-closed', () => {
    if (stillGoing()) return;
    closeSession();
    if (process.platform !== 'darwin') app.quit();
  });

  // Quitting is allowed at any moment, and this is what it costs: anything
  // still waiting on an answer is turned down, which changes nothing, because a
  // question is always asked before the thing it is about happens.
  app.on('before-quit', () => {
    writeDownWhatWasGoing();
    stopEverythingAway();
    closeSession();
    // Last, and not politely: whatever is still serving has to be gone before
    // this process is, or it outlives the app that started it with nobody left
    // who can stop it. The ordinary stop leans on a timer there is no time for.
    for (const one of workspaces.open) one.held.running.stopAllNow();
    // Whatever is still waiting for its frame goes now, or the last thing said
    // is lost between the tick and the quit.
    wire.flush();
    // Everything else this app started — helpers, checks, language servers,
    // browsers, the servers an add-on's tool spawned. None of them used to be
    // written down anywhere, and none of them died with the app.
    spawned.killAllNow();
    log.line('info', 'quit');
    log.close();
  });
}
