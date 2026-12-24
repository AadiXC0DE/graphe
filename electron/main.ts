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

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  safeStorage,
  session,
  shell,
  WebContentsView,
  type IpcMainInvokeEvent,
} from 'electron';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { constants, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { patchWorkerThreads } from '../src/agent/pi/node-shim';
import { letChildrenRunAsNode, scratchUnder } from '../src/agent/pi/childenv';
import {
  connectToProvider,
  connection as readConnection,
  warmUp,
  defaultAgentDir,
  advisorScopeSaid,
  disconnectProvider,
  discoveredAccounts,
  importAccount,
  type Decision,
  type FoundAccount,
  type GrapheSession,
  listAllConversations,
  notePackagedApp,
  packageHost,
  readTranscript,
  type Conversation,
  type OurAuthInteraction,
} from '../src/agent/pi/adapter';
import type { AgentEvent, ImageCard, Money } from '../src/agent/types';
import type { TokenUsageView } from '../src/lib/token-days';
import { Running } from '../src/agent/running';
import { fleet, readCeiling } from '../src/cost/fleet';
import { getReady } from '../src/history/newcopy';
import { createLimit } from '../src/cost/limits';
import { readTokenUsage } from './tokens';
import { limitReached } from '../src/cost/phrasing';
import { SpendRecorder } from '../src/cost/recorder';
import { Timeline, type Version } from '../src/history/timeline';
import { ProjectHistory } from '../src/history/repo';
import {
  cannotOpen,
  everythingIn,
  looksBinary,
  markChanged,
  tooBig,
  type Found,
} from '../src/files/listing';
import { changedAcross, childNamed, childRepos, SEVERAL_CHILDREN, type DetectedRepo } from './childRepos';
import { browserFolder, browserFrame, forgetLogins, sessionFor } from '../src/agent/pi/computer';
import {
  ALWAYS_TEMPLATE,
  alwaysFile,
  alwaysFrom,
  alwaysText,
  commandFor,
  isAlwaysFile,
  rowsAsGiven,
  rowsFrom,
} from '../src/work/always';
import { containsPath, isCredentialPath } from '../src/agent/guard/paths';
import { evaluate, type GuardFacts } from '../src/agent/guard/policy';
import { checksBrief, projectChecks, usualChecks } from '../src/agent/pi/checks';
import { parseReview, trimDiff } from '../src/agent/pi/review';
import { asComputerUse, type ComputerUse } from '../src/work/computeruse';
import {
  withRun,
  withFlow,
  withoutFlow,
  readFlowStrict,
  canStart,
  type Flow as CanvasFlow,
  type Lane,
  type Run as CanvasRun,
  type Standing,
} from '../src/work/canvas';
import { FlowFile, FlowFileUnreadable } from '../src/projects/flows';
import { readTokensFor } from './services/tokens';
import { noteRuntimeLog } from './services/runtime-supervisor';
import {
  LANE_0,
  continued,
  drive,
  resumed,
  stopped,
  type RunnerPort,
  type Settled,
  type TurnOptions,
} from './services/flow-runner';
import {
  CHANNEL,
  type Away,
  type ConnectedHealth,
  type ConnectedState,
  type AwayAfter,
  type AwayPiece,
  type ComputerStatus,
  type ConnectOutcome,
  type ConnectStep,
  type ConnectionState,
  type ProviderAuth,
  type Fetched,
  type FilesRead,
  type GitBranch,
  type GitSnapshot,
  type Hatches,
  type ModelChoice,
  type OpenedProject,
  type WorkspaceTrouble,
  type SetupHere,
  type SetupState,
  type WorktreePlan,
  type ExtensionAnswer,
  type ExtensionAsk,
  type TerminalKind,
  type TextRead,
  type TerminalSession,
  type Overview,
  type Artifact,
  type RepoOverview,
  type Preferences,
  type PromptOptions,
  type AppNotice,
  type PutBack,
  type RecentProject,
  type Result,
  type PullCheck,
  type PullComment,
  type RepoItem,
  type RepoLook,
  type AddonHere,
  type ExtensionHere,
  type StoppedAddition,
  type AttachmentCopy,
  type KeptAttachments,
  type TrashView,
  type StorageNow,
  type MigrationNow,
  type AddonReport,
  type CarriedExtension,
  type Room,
  type Skill,
  type AlwaysDoes,
  type Workflow,
  type SavedVersion,
  type ShowOutcome,
  type HowFar,
  type ShowProgress,
  type SpendLimit,
  type SpendSummary,
  type PromptAttachment,
  type ThinkingLevel,
  modelKey,
  type Trouble,
  type Where,
  type ViewShown,
  type StyleToken,
  type ReviewClash,
  type ReviewDecided,
  type ReviewEntry,
  type ReviewOpened,
  setDownWords,
  whereIn,
  asViewShown,
} from '../src/lib/ipc';
import { asAddress, saidFrom, type Said } from '../src/preview/tabs';
import { parseGitStatus, parseNumstat } from '../src/lib/gitstatus';
import { parseBranches } from '../src/lib/branches';
import { capture, forgetEverything } from '../src/diff/capture';
/** The board's own per-piece picture still comes from the capture pipeline's
 *  camera, so this read of the turn stays: `looking.files` is what the artifacts
 *  panel and the continue-conversation handoff are drawn from. */
import { filesWrittenBy } from '../src/diff/changed';
import { isTrusted, trusting } from '../src/projects/carried';
import { asCustomAgents, keeping, PreferenceFile } from '../src/projects/preferences';
import { themeFrom } from '../src/lib/theme';
import { Recents } from '../src/projects/recents';
import { addressed, Workspaces, type Workspace } from '../src/projects/workspaces';
import { chosenFrom, findEditors, findTerminals, openWith, type Editor } from '../src/shell/editors';
import { pagesIn, type Page } from '../src/preview/pages';
import { packageShelf, reloadWords, CANNOT_STOP, npmSetup, type Pack } from '../src/agent/pi/packages';
import { extensionsIn } from '../src/agent/pi/extension-probe';
import { extensionRows, type SeenHere, type SessionHere } from '../src/agent/pi/extension-states';
import { ADVISOR_PACKAGE, fromPackage } from '../src/agent/advisor';
import { availableSkills, selectedSkills, skillContents, skillNamed, skillsShippedWith } from '../src/agent/pi/skills';
import { availableWorkflows, workflowNamed } from '../src/agent/pi/workflows';
import { pickerCommands, routeFor, type AddonCommand } from '../src/agent/pi/commands';
import { promptFor, workflowWords, type Workflow as WorkflowFile } from '../src/work/workflows';
import { readCheckoutIndex, type Checkout } from '../src/history/checkouts';
import {
  installDependencies,
  installPlanAt,
  chooseSetupFiles,
  readSetupChoices,
  seedFromChoices,
  seedingCandidates,
  seedingNotes,
  seedWords,
  type RunCommand,
} from '../src/history/seeding';
import { workspaceWords, type WorkspaceFacts } from '../src/work/workspaces';
import {
  dependenciesNotStarted,
  setupFilesIn,
  type Dependencies,
} from '../src/projects/setup';
import { renameTo } from '../src/history/naming';
import {
  blockingChanges,
  branchNames,
  beforeBringingWorkIn,
  bringBack,
  bringBackWords,
  createWorktree,
  landWorktree,
  landingWords,
  nextCheckoutName,
  ownCopyWords,
  renameCheckoutBranch,
  dropWorktree,
  holdsWork,
  putAwayWorktree,
  reopenWorktree,
  repoKeyOf,
  sameRepository,
  sharedBase,
  sweepCheckouts,
  uncommittedWork,
  worktreeWords,
  type Landing as HowItLands,
  type RunGit,
  type Rescue,
} from '../src/history/worktree';
import {
  chooseFile,
  decide,
  filesToTake,
  landsAsOneCommit,
  markRead,
  queueFrom,
  reviewWords,
  reviewedAgain,
  staleDecision,
  withoutEntry,
  type Arriving,
  type Entry as ReviewQueued,
  type FileTally,
  type FileVerdict,
  type ReviewSnapshot,
  treeReading,
  type TreeEntry,
  waiting as waitingToBeSeen,
  type Verdict as ReviewVerdict,
} from '../src/work/reviewqueue';
import {
  asTelling,
  badgeFor,
  howToTell,
  makesASound,
  type Because,
} from '../src/work/notify';
import { conflictWords, readConflict } from '../src/diff/conflict';
import { preparePrWorktree } from './prWorktree';
import { WorkspaceLocks } from './services/workspace-locks';
import { writingIn, type Live, type LiveWriter } from './services/workspace-live';
import { moveToTrash, TRASH_RULE, emptyTrash, listTrash, restoreFromTrash } from './services/trash';
import { copyOf, keep, type Incoming } from './services/attachment-store';
import { Terminals } from './services/terminal';
import { interruptedWords, readRunNotes, tookRunNoteAway, wroteRunNote } from './services/run-record';
import { readReviewIndex, reviewIndexText, type ReviewIndex } from './services/review-record';
import {
  diffKey,
  fileKey,
  fileRevision,
  listRevision,
  listingKey,
  Readings,
} from './services/readings';
import { inFlight, movedByWork, reportedState, Sessions, workEventOf } from '../src/domain/conversations';
import { runOwner } from '../src/domain/events';
import {
  asConversationId,
  asWorkspaceId,
  newConversationId,
  newRunId,
  type ConversationId,
} from '../src/domain/identity';
import { Answered } from '../src/lib/answered';
import { handoffMessage } from '../src/work/continuing';
import {
  isUnusable,
  usableWhereRecorded,
  unavailableFor,
  whyNotRelink,
  type FolderFacts,
} from '../src/work/recovery';
import {
  MARKER_FILE,
  LOCK_FILE,
  MIGRATION_LOCK_STALE_MS,
  commit,
  discover,
  readMarker,
  staleMigrationLock,
} from './services/migration-service';
import { readoutOf } from './services/migration-readout';
import {
  addConversation,
  addWorkspace,
  conversationById,
  attachConversation,
  canonical,
  dropView,
  emptyIndex,
  ensureProject,
  markDeleted,
  noteViewForProject,
  parseIndex,
  projectAtPath,
  serializeIndex,
  setRepoKey,
  updateConversation,
  verdictOn,
  viewInPaneForProject,
  viewInProject,
  workspaceAtPath,
  workspaceById,
  workspaceForConversation,
  type WorkspaceIndex,
  type WorkspaceRecord,
} from './services/workspace-registry';
import { RUNTIME_SCRATCH, keepOutOfCommits } from './excludes';
import {
  addTasks,
  dropStep,
  failStep,
  insertStep,
  needsWhich,
  nextOf,
  progress,
  readStored,
  replaceKeepingTicks,
  skipStep,
  toMarkdown,
  startStep,
  tickStep,
  unfinished,
  type Moved,
  type StoredPlan,
  type Task,
} from '../src/work/buildplan';
import { keyOf } from '../src/work/owner';
import { writeAtomically, writeAtomicallySync } from '../src/lib/atomic';
import { GoalFile } from '../src/projects/goals';
import { continuationOwner } from './continuation-owner';
import { readAppearance } from '../src/design/appearance';
import { batcher } from '../src/lib/batching';
import { drainQueued, drainStarted, withoutOurs } from '../src/lib/queue';
import { copiesFolder } from '../src/work/copies';
import { rescuedCopies, rescueWords, writesAside, type Rescued } from '../src/work/rescue';
import { checkoutWords, validateCheckouts } from '../src/history/checkouts';
import {
  canClear,
  brewOnPath,
  folderNamed,
  measureFolders,
  npmOnPath,
  saysStorage,
  sweep,
  whatToSweep,
  type Sweepable,
} from '../src/work/storage';
import { sizeOf, TOO_MANY_BYTES, TOO_MANY_FILES, verdictFor } from '../src/history/opening';
import { openLog } from './log';
import { saysWhyStopped } from '../src/lib/showme';
import { mark, report, saysMarks } from '../src/lib/marks';
import { addonProcesses, ledger } from './processes';
import { ended as noteEnded, started as noteStarted, watchWhatWeStart } from '../src/share/spawned';
import { MENU_IDS, menuTemplate, type MenuItem } from './menu';
import { gather, saysDiagnostics } from './diagnostics';
import { MOST_ROWS, SKILL_BUDGET, standingBlock, standingWords, withinBudget } from '../src/agent/pi/standing';
import { projectContextBlock, sharedFrom } from '../src/agent/pi/project-context';
import { appWideFor } from './appwide';
import { usualPlaces } from '../src/platform/path';
import { endTree } from '../src/platform/processes';
import { personalShell } from '../src/platform/program';
import { notHere, runHelper, runLine } from '../src/share/run';
import {
  goalWords,
  listForGoal,
  readStoredGoal,
  verifyGoal,
  withElapsed,
  type Goal,
} from '../src/work/goal';
import { openingFor, openingIn, type Opening } from '../src/agent/pi/conversations';
import { Answering, choiceFor, sameRuntime } from './services/answering';
import { artifactsAmong, paletteFrom } from '../src/design/artifacts';
import { capsNow } from '../src/work/capacity';
import { bothChanged, holdWords, nothingToTake, Workbench, type PieceOfWork } from '../src/history/attempts';
import {
  checkServer,
  forgetSignIn,
  inProject,
  mcpFile,
  readMcpConfig,
  savingFrom,
  signInThrough,
  writeMcpConfig,
} from '../src/agent/pi/mcp';
import { fetchHelper } from '../src/agent/pi/helper';
import { REACHABLE } from '../src/agent/pi/reach';
import { SecretFile, writeProviderAuth } from '../src/projects/secrets';
import { keepsLogins } from '../src/projects/logins';
import { AT_A_TIME, saysCannotKeep, waysNumbering } from '../src/work/board';
import { awayWords, saysNotice, saysWhileAway, Unattended } from '../src/work/unattended';

import { keyFor, Notebook } from '../src/work/notebook';
import { afterWords, Following } from '../src/work/after';
import {
  endStrays,
  listRunningPrograms,
  whichServersAreStray,
  type NotedServer,
} from '../src/work/strays';
import {
  addSpend,
  asPiece,
  noteOf,
  onComingBack,
  writtenWords,
  type Owner,
  type Written,
} from '../src/work/written';
import type {
  LivePage,
  PageAct,
  PageDone,
  PageReading,
  RunningPiece,
  WaitingSend,
} from '../src/agent/types';
import { holdPage } from '../src/agent/pi/tools';
import { attachedPaper, readPdfPages } from '../src/agent/pi/pdf';

import type { Serving } from '../src/preview/serve';
import { makeAndServe, ShowError, showSays } from '../src/preview/show';
import { POINTER_SCRIPT, type Pointed } from '../src/preview/point';
import { knownTrouble, plainMessage, plainTrouble } from './plainly';

/**
 * One missing function in Electron's Node, patched before anything can miss it
 * (and, in the helper processes the `task` tool spawns, patched there too).
 *
 * Electron 33 ships Node 20.18 without `worker_threads.markAsUncloneable`.
 * undici — which Pi depends on for every network call it makes — reads that
 * function at import time, and gets `undefined`. The result is that
 * `import('@earendil-works/pi-coding-agent')` throws inside Electron and works
 * everywhere else, so the whole agent is unreachable from the desktop app and
 * perfectly fine from the tests. The patch lives in src/agent/pi/node-shim.ts
 * with the full story; here it just has to run first. Remove the moment
 * Electron ships a Node that has it.
 */
// The first moment this process has any say in.
mark('launch');
patchWorkerThreads();

/**
 * And one more thing an add-on cannot know: `process.execPath` here is Electron,
 * not node. An add-on that spawns "the runtime I am running under" — which is
 * the obvious way to start a fresh agent — gets a second Electron application
 * that never opens a window and never says anything. That is what "the subagent
 * produced no output" was. See src/agent/pi/childenv.ts for why this is a patch
 * on the spawn rather than a variable on the environment.
 */
letChildrenRunAsNode();

/**
 * The PATH a Finder-launched app inherits is `/usr/bin:/bin:/usr/sbin:/sbin`,
 * which holds `git` and almost nothing else somebody installed — no Homebrew,
 * no nvm, no mise. Everything spawned by name needs more than that: `npm` to
 * add a package, `gh` to read the pull requests.
 *
 * Two goes at it, and the order matters. The places these things are actually
 * installed are added first and always, because that costs nothing and cannot
 * fail. Then the login shell is asked, which finds the ones nobody could have
 * guessed — and that is allowed to be slow or to fail, because by then the
 * common case already works.
 *
 * It used to be only the second half, on a four-second timer, at the moment the
 * app has most to do. When the shell did not answer in time the whole thing was
 * abandoned and PATH stayed narrow, so `gh` could not be started — and the next
 * launch, where the timer happened to win, worked. That is the intermittency
 * somebody reported as "restarting sometimes fixes it".
 *
 * Asking is slow, and it used to be asked for here, on the import line, with
 * everything else waiting: an interactive login shell sources the file people
 * keep nvm and starship in, which is a second or more of somebody's launch
 * spent before the window is even asked for. So the question is now sent and
 * not waited on. Whoever needs the answer waits — `pathIsWide` below — and by
 * the time anything can, it has come back.
 */
function widenPath(): void {
  const add = (places: readonly string[]): void => {
    const already = (process.env['PATH'] ?? '').split(delimiter).filter((one) => one !== '');
    const more = places.filter((one) => isAbsolute(one) && !already.includes(one));
    if (more.length > 0) process.env['PATH'] = [...already, ...new Set(more)].join(delimiter);
  };

  add(usualPlaces());
  // An app started from Explorer inherits the PATH a terminal would have.
  if (process.platform === 'win32') return;

  const shell = personalShell();
  const ask = (how: readonly string[]): Promise<void> =>
    execFileAsync(shell, [...how, 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 10_000 })
      .then(({ stdout }) => {
        const found = stdout.trim();
        if (found === '' || !found.includes('/')) return;
        add(found.split(delimiter));
      })
      .catch(() => {
        // The list above is the part that had to work, and it already has.
      });

  // Two questions rather than one, because they cost wildly different amounts.
  // A login shell reads .zprofile and answers in about a sixth of a second. An
  // interactive one also reads .zshrc — where nvm, mise and the prompt live —
  // and takes a second and a half. Whoever is waiting waits for the first; the
  // second widens PATH again whenever it gets round to it.
  asking = ask(['-lc']);
  void ask(['-lic']);
}

/** The shell's answer, once it comes. */
let asking: Promise<void> | null = null;

/** Waited on by everything that starts a program by name.
 *
 *  Almost always already settled: the shell answers in about a second and the
 *  window is not ready to be pressed for longer than that. When it is not, this
 *  waits exactly as long as the old code made everybody wait, and no longer. */
function pathIsWide(): Promise<void> {
  return asking ?? Promise.resolve();
}

widenPath();

const here = fileURLToPath(new URL('.', import.meta.url));
/** Vite in development, the built files in a shipped app. */
const DEV_SERVER = process.env['GRAPHE_DEV_SERVER_URL'] ?? 'http://localhost:5273';
/** A packaged app always loads its own built files. Unpackaged, it loads the dev
 *  server — unless you ask for the build, which is the only way to see the
 *  shipped window (and its content policy) without packaging first:
 *  `npm run build && GRAPHE_LOAD=build npx electron .` */
const isDev = !app.isPackaged && process.env['GRAPHE_LOAD'] !== 'build';

/* Only the shell knows how this copy was built, and the adapter needs it: the
   scripted model a test run may ask for is refused in a shipped app. Said here
   rather than read there, because importing Electron to ask would take the
   adapter out of every test that loads it. */
notePackagedApp(app.isPackaged);

/* -------------------------------------------------------------------------- */
/* What people are told when something does not work                          */
/* -------------------------------------------------------------------------- */

/** The raw text, whole chain of it.
 *
 *  The interesting failure is almost never the one at the top: the adapter wraps
 *  what went wrong in a sentence a person can read, and the sentence a developer
 *  needs is underneath it. Unwrapping `cause` here is the difference between
 *  "Show technical details" being useful and being decoration. */
function detailsOf(cause: unknown, depth = 0): string | undefined {
  if (typeof cause === 'string' && cause !== '') return cause;
  if (!(cause instanceof Error)) return undefined;

  const own = cause.stack ?? `${cause.name}: ${cause.message}`;
  if (depth >= 4) return own;
  const beneath = detailsOf(cause.cause, depth + 1);
  return beneath === undefined ? own : `${own}\n\nCaused by:\n${beneath}`;
}

function fail<T>(trouble: Trouble): Result<T> {
  return { ok: false, trouble };
}

function done<T>(value: T): Result<T> {
  return { ok: true, value };
}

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

/** By far the most likely failure in this file, and the one most often shown as
 *  a stack trace by everything else on the market. The marker is what turns
 *  this from a card into the connect screen: a first-time user's job is not to
 *  read about the missing account, it is to connect one. */
function noAccountConnected(cause: unknown): Trouble {
  return {
    what: 'I am not ready to work yet.',
    because:
      'It looks like no account has been connected on this computer, so there is nothing for me to think with. Connect one and open the folder again.',
    actionLabel: 'Got it',
    details: detailsOf(cause),
    marker: 'connect',
  };
}

function noSafetyNet(cause: unknown): Trouble {
  return {
    what: 'I could not set up a way to undo things in that folder.',
    because:
      'I save a restore point before every risky change, and I could not start doing that here. I will not work in a folder I cannot put back.',
    actionLabel: 'Got it',
    details: detailsOf(cause),
  };
}

const NOT_A_FOLDER: Trouble = {
  what: 'I could not open that.',
  because: 'It is not a folder I can find on this computer any more.',
  actionLabel: 'Got it',
};

/** The one the picker hits: a project that was here last time and is not here
 *  now. It is worth its own sentence, because "I could not open that" reads as
 *  our failure and this one is a fact about their computer — and because the
 *  useful thing to offer is taking it off the list, not trying again. */
function movedOrGone(name: string): Trouble {
  return {
    what: `I cannot find ${name} any more.`,
    because:
      'The folder has been moved, renamed or thrown away since you last opened it. Nothing of yours has been touched, I just do not know where to look.',
    actionLabel: 'Take it off the list',
  };
}

/** A model the window has already switched to on screen, that the conversation
 *  would not take. Named rather than swallowed: the alternative is a chip that
 *  says one thing while the answers come from another. */
function couldNotUseModel(named: string, many: number): Trouble {
  return {
    what:
      many === 1
        ? 'One conversation is still answering as the model it had.'
        : `${String(many)} conversations are still answering as the model they had.`,
    because: `${named} could not be brought into ${many === 1 ? 'it' : 'them'}, usually because the account for it is not connected. It is saved as your choice, so a new conversation will use it.`,
    actionLabel: 'Got it',
  };
}

/** A switch handed something that is neither on nor off. Nothing has gone wrong
 *  with the folder, so it must not read as though it has. */
const NOT_A_YES_OR_NO: Trouble = {
  what: 'That switch was not given a yes or a no.',
  because: 'Try it again. Nothing was changed.',
  actionLabel: 'Got it',
};

const NOTHING_OPEN: Trouble = {
  what: 'I do not have a folder to work in yet.',
  because: 'Pick the folder your project lives in and I will start there.',
  actionLabel: 'Got it',
};

/** The one answer this folder gives while it is a parent holding several
 *  projects rather than a project itself. Said the same way everywhere, so the
 *  second card is never a surprise: open the child project and do it there. */
const SEVERAL_PROJECTS: Trouble = {
  what: 'This folder holds several projects.',
  because:
    'This works on one project at a time. Open the one you mean, a folder inside this one, and try again there.',
  actionLabel: 'Got it',
};

/**
 * The files moved under every conversation in this project.
 *
 * Not through a tool call — the interceptor already catches those. This is for
 * the three ways the project changes with nobody's tool involved: work taken
 * off the board, a person's own editor, and going back to an earlier moment.
 * A check that passed did so against files that are no longer there.
 */
function filesMovedIn(open: Workspace<Held>): void {
  for (const one of open.held.sessions.open) one.held.forgetChecks();
}

const NOT_GOING_ANY_MORE: Trouble = {
  what: 'That one is not going any more.',
  because: 'It finished, or it was stopped, so there is nothing left to hear you.',
  actionLabel: 'Got it',
};

/** It is between turns, not mid-turn. A sentence handed over now would be put
 *  on a queue that only a run already going ever reads, and lost when the run
 *  is packed away — so it is refused out loud instead. */
const DID_NOT_HEAR: Trouble = {
  what: 'It did not hear that.',
  because: 'It had just finished the step it was on, so there was nothing left mid-turn to take the sentence. Your words are still where you typed them.',
  actionLabel: 'Got it',
};

function couldNotSay(cause: unknown): Trouble {
  return {
    what: 'I could not get that through to it.',
    because: cause instanceof Error ? cause.message : 'It did not take the message.',
    actionLabel: 'Got it',
  };
}

const COULD_NOT_TIDY: Trouble = {
  what: 'I could not tidy this conversation just now.',
  because: 'There is not enough settled conversation to shorten yet, or it is already being tidied.',
  actionLabel: 'Got it',
};

/** The line stays where it is, and says so. */
function couldNotTakeBack(because: string): Trouble {
  return {
    what: 'I could not take the line back.',
    because: 'It is still waiting behind what is running, so nothing has been lost. Try again in a moment.',
    actionLabel: 'Got it',
    ...(because.trim() === '' ? {} : { details: because }),
  };
}

const PICKER_FAILED: Trouble = {
  what: 'I could not open the folder picker.',
  because: 'Something on this computer would not let the window open.',
  actionLabel: 'Got it',
};

const NOTHING_TO_SHOW: Trouble = {
  what: 'There is nothing to look at yet.',
  because: 'Open the folder your project lives in and I will get it ready for you.',
  actionLabel: 'Got it',
};

/** A call about the page that names a project the page does not belong to. The
 *  page is one view for the whole window, so acting on it would reach somebody
 *  else's page. */
const NOT_THIS_PAGE: Trouble = {
  what: 'That page is not the one on screen.',
  because: 'The page beside the conversation belongs to another project, so I left it alone.',
  actionLabel: 'Got it',
};

const NO_SUCH_VERSION: Trouble = {
  what: 'I could not find that version of your project.',
  because: 'It is not one of the versions I have saved for this folder.',
  actionLabel: 'Got it',
};

/**
 * Something the timeline could not do, in its own words.
 *
 * `HistoryError` messages are already written for a person — that module exists
 * so git is never spoken aloud — so the sentence comes straight through and only
 * the raw output is tucked away. Anything else is a failure we did not plan for,
 * and it gets the generic card rather than whatever text happened to be on it.
 */
function historyTrouble(cause: unknown): Trouble {
  const details = detailsOf(cause);
  if (cause instanceof Error && cause.name === 'HistoryError') {
    const raw = (cause as Error & { details?: string }).details ?? details ?? '';
    return {
      what: cause.message,
      because: 'Nothing in your project has been changed.',
      actionLabel: 'Got it',
      ...(raw.trim() === '' ? {} : { details: raw }),
    };
  }
  return {
    what: 'I could not do that to your project’s versions.',
    because: 'I have stopped where I was. Nothing has been changed.',
    actionLabel: 'Got it',
    ...(details === undefined ? {} : { details }),
  };
}

/** A failure while getting a project ready. The reason goes through the shell's
 *  own translation first — a project that could not fetch what it needs usually
 *  failed for a reason we already have words for — and falls back to the
 *  sentence the preview module wrote. The raw output never leaves `details`. */
function couldNotShow(cause: unknown): Trouble {
  const said = cause instanceof ShowError ? cause.message : showSays.didNotFinish;
  const raw = cause instanceof ShowError ? cause.details : detailsOf(cause) ?? '';
  return (
    knownTrouble(raw, raw) ?? {
      what: said,
      because:
        'Something in your project stopped part way through, so there is nothing finished to look at yet. Tell me what you were expecting and I will take a look.',
      actionLabel: 'Got it',
      ...(raw.trim() === '' ? {} : { details: raw }),
    }
  );
}

/* -------------------------------------------------------------------------- */
/* The window                                                                  */
/* -------------------------------------------------------------------------- */

let mainWindow: BrowserWindow | null = null;

/** Every event carries the folder and the conversation it belongs to. A reply
 *  that was still arriving when somebody switched belongs where it started, and
 *  this is what lets the window put it there — see `AgentNotice`. */
/**
 * One trip across the wire per frame, rather than one per token.
 *
 * Sixty tokens a second was sixty `webContents.send` calls and sixty
 * synchronous handlers in the window. Runs of text are welded; anything that
 * gates the screen goes at once and takes everything queued before it, so the
 * order a conversation is read in never changes.
 */
const wire = batcher((frames) => {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.events, frames);
});

function send(project: string | null, event: AgentEvent, conversation?: string): void {
  // Watched before the window is consulted: a canvas block's turn has to be
  // counted whether or not there is a window to draw it in.
  if (conversation !== undefined) {
    for (const hear of streamWatchers) hear(conversation, event);
  }
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  wire.push({ project, conversation: conversation ?? null, event });
}

/** Everything reading the stream as it happens, for a reason of its own. Only
 *  the canvas, so far: its blocks are counted from the events of their own
 *  turn rather than from what the conversation ends up holding. */
const streamWatchers = new Set<(conversation: string, event: AgentEvent) => void>();

function tell(progress: ShowProgress): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.showProgress, progress);
}

/** Ours, or somebody else's? Everything not served by our own dev server or
 *  loaded off our own disk is somebody else's, including a link the agent wrote
 *  into a page. Those open in the user's real browser, where they belong. */
function isOurs(target: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (isDev && url.origin === new URL(DEV_SERVER).origin) return true;
  if (url.protocol !== 'file:') return false;
  return fileURLToPath(url).startsWith(resolve(here, '..', 'dist') + sep);
}

function guardNavigation(contents: Electron.WebContents): void {
  contents.on('will-navigate', (event, target) => {
    if (!isOurs(target)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    // Never a second Electron window. A link is a link: hand it to the browser
    // the person already trusts, and only if it is the kind of link a browser
    // understands.
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}

/**
 * What the window is allowed to load, enforced by the browser engine rather than
 * by us remembering.
 *
 * Only in a shipped app. Vite's dev server needs inline scripts and eval for
 * hot reloading, and a policy loose enough for that is not a policy — better an
 * honest absence in development and a real one in the build people actually run.
 * `connect-src 'self'` is the load-bearing line: the agent's own network calls
 * happen in this process, over Node, and nothing the renderer displays has any
 * business reaching the internet.
 */
function applyContentPolicy(): void {
  if (isDev) return;
  session.defaultSession.webRequest.onHeadersReceived((details, respond) => {
    respond({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          [
            "default-src 'self'",
            "script-src 'self'",
            // Vite inlines the stylesheet as a <style> tag in the built page.
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            "connect-src 'self'",
            "object-src 'none'",
            "frame-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join('; '),
        ],
      },
    });
  });
}

/**
 * What the window is allowed to ask this computer for.
 *
 * The microphone, because saying a change out loud is easier than writing one,
 * and putting something on the clipboard, because that is what Copy is.
 * Everything else — camera, location, reading the clipboard, notifications from
 * the page, anything added to the web platform after this was written — is
 * refused without being asked about, which is the reason the list in
 * electron-builder.yml was pinned in the first place: nothing acquires
 * something quietly by turning up as a dependency.
 */
function applyPermissionPolicy(): void {
  // Writing to the clipboard is how every Copy button in the window works, and
  // refusing it made them all fail in silence — the button never said Copied and
  // the clipboard kept whatever was in it, which reads as copying the wrong
  // thing. Writing only, and sanitized: reading the clipboard is somebody's
  // passwords, and nothing here ever needs it. This is the window's own store —
  // a page being previewed has its own, and is granted none of it.
  // Reading the installed font families is how the font picker offers what is
  // actually on the machine instead of asking for a family name spelled exactly.
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'local-fonts']);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, decide) => {
    decide(allowed.has(permission));
  });
  // Asked for by anything that checks before requesting, and answered the same
  // way — two answers that disagree is how a control ends up dead on press.
  session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
    allowed.has(permission),
  );
}

/** The dev server may not be listening yet — `npm run app` starts Vite and
 *  Electron at the same time. Retrying quietly for a few seconds is nicer than
 *  either a race or a blank window. */
async function load(win: BrowserWindow): Promise<void> {
  if (!isDev) {
    await win.loadFile(resolve(here, '..', 'dist', 'index.html'));
    return;
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      await win.loadURL(DEV_SERVER);
      return;
    } catch {
      await new Promise((wake) => setTimeout(wake, 250));
    }
  }
  await win.loadURL(DEV_SERVER);
}

/* -------------------------------------------------------------------------- */
/* The project's own page, held inside the window                              */
/* -------------------------------------------------------------------------- */

/**
 * The page beside the conversation.
 *
 * A native view rather than a `<webview>`: that tag is off in this app on
 * purpose and stays off. It paints *above* the window's own contents, so
 * anything that would sit over it — a sheet, a menu, a modal — has to hide it
 * first, and the window says when.
 *
 * Its own store, so a site the person visits here can never see, set or reuse
 * anything belonging to the app itself.
 */
let pageView: WebContentsView | null = null;
/** Which project the page belongs to, so a click in it is read against the
 *  right folder. */
let pageProject: string | null = null;

function pageStore(): Electron.Session {
  return session.fromPartition('persist:graphe-page');
}

/** Run once per document, however the page got here. A page we served already
 *  carries the script, and a second copy would put a second button on it. */
const POINTER_ONCE = `if (!window.__graphePointer) { ${POINTER_SCRIPT} }`;
/** Notes are questions about work that has not happened yet, so they come off
 *  the page when it has. Guarded: the page may have navigated since. */
const POINTER_CLEAR = 'try { window.__graphePointer && window.__graphePointer.clear(); } catch (e) {}';

function clearNotesOnPage(): void {
  const view = pageView;
  if (view === null) return;
  void view.webContents.executeJavaScript(POINTER_CLEAR, true).catch(() => undefined);
}

/**
 * Show the work, once it is work and not a step on the way to it.
 *
 * A turn is many tool calls and the page is worth seeing after all of them, not
 * between each one: reloading mid-run throws away the scroll position and the
 * state somebody was looking at, over and over, to show them a page that is
 * half-changed. A project with its own dev server reloads itself and this
 * changes nothing for it; one being served as files does not, and this is the
 * only moment it should.
 */
function showTheWorkOnPage(): void {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) return;
  if (view.webContents.getURL() === '') return;
  view.webContents.reload();
}

function makePageView(): WebContentsView | null {
  if (mainWindow === null || mainWindow.isDestroyed()) return null;
  if (pageView !== null) return pageView;
  const view = new WebContentsView({
    webPreferences: {
      session: pageStore(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      // Carries a click back out. It exposes nothing: the page can say what was
      // clicked and cannot ask for anything.
      preload: resolve(here, 'pagepreload.cjs'),
    },
  });
  // Nothing the page does opens a second window, and nothing it links to takes
  // the app somewhere. It is somebody's own site, not a browser.
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  /* The pane has a keyboard of its own and swallows what lands in it, so Escape
     pressed while it holds focus never reached the window — and a menu that
     will not close traps the hand. Escape belongs to the window around it. */
  view.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    event.preventDefault();
    if (mainWindow !== null && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(CHANNEL.paneKey, { key: 'Escape' });
    }
  });
  // Every document, because the page is somebody's own site and they navigate
  // around it. Inert until the button it puts on the page is pressed.
  view.webContents.on('dom-ready', () => {
    void view.webContents.executeJavaScript(POINTER_ONCE, true).catch(() => undefined);
  });
  // What the page complains about, kept as it happens: by the time anybody
  // thinks to ask, the message has already been printed and gone.
  view.webContents.on('console-message', (_event, level, message, line, source) => {
    const where = source === '' ? '' : ` (${source}${line > 0 ? `:${String(line)}` : ''})`;
    pageSaid = noteTrouble(pageSaid, `${LEVELS[level] ?? 'a note'}: ${message}${where}`);
  });
  // A new page starts with nothing against it. Only the main frame counts —
  // an advert in a frame changing has nothing to do with the work.
  view.webContents.on('did-navigate', () => {
    forgetTrouble();
  });
  watchPageRequests(pageStore());
  mainWindow.contentView.addChildView(view);
  pageView = view;
  return view;
}

function dropPageView(): void {
  const view = pageView;
  pageView = null;
  pageProject = null;
  if (view === null) return;
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    mainWindow.contentView.removeChildView(view);
  }
  view.webContents.close();
}

/**
 * The project a page command names, or null when the call is about a page this
 * shell is not the one for.
 *
 * One view and one watcher are shared by the whole window, so a call that names
 * a project other than the one the page belongs to — or names nothing at all —
 * is a call about a page that is not this one: pointing, hiding or recording it
 * would reach somebody else's page. Naming a project while no page is up is
 * what starts one, and answers with that project's own path.
 */
function pageNamed(where: Where): string | null {
  if (where.project === undefined) return null;
  const open = projectAt(where);
  if (open === null) return null;
  if (pageProject !== null && pageProject !== open.path) {
    /* The project the page belongs to may have been closed while its page was
       up. A view nobody owns any more must not hold the page hostage: it goes,
       and this call is then about a page that is not up yet. Nothing else would
       ever drop it — the one call that could is the one being refused. */
    if (!workspaces.open.some((one) => one.path === pageProject)) dropPageView();
    else return null;
  }
  return open.path;
}

/* -------------------------------------------------------------------------- */
/* Letting the agent work on that page                                         */
/* -------------------------------------------------------------------------- */

/**
 * A world of our own inside the page.
 *
 * The script below runs in an isolated world rather than the page's own, so it
 * cannot be read, replaced or leaned on by anything the site loads, and the
 * site keeps every prototype it started with. Nothing is added to the page's
 * own world, the preload still hands out nothing, and the store stays the
 * pane's own — this reads and drives the page from outside it. Electron keeps
 * 0 and 999 for itself.
 */
const PAGE_WORLD = 1207;

/**
 * How the page is read and driven, as the page itself sees it.
 *
 * Written for a model rather than a person: things come back named the way a
 * screen reader would say them — a role, the words on them, a handle — because
 * that is what survives the markup being rewritten underneath, and because a
 * model can aim at "Get started" and cannot aim at a pixel.
 *
 * Raw on purpose. A template literal would eat every backslash in here, and
 * every regular expression with it.
 */
const PAGE_SCRIPT = String.raw`
if (!window.__graphePage) { window.__graphePage = (function () {
  var HANDLES = [];
  var MOST_NAME = 120;
  var MOST_LINES = 600;
  var DEEPEST = 30;
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1, TITLE: 1 };
  var ROLE = {
    A: 'link', BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', IMG: 'image',
    H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading',
    NAV: 'navigation', HEADER: 'banner', FOOTER: 'contentinfo', MAIN: 'main',
    ASIDE: 'complementary', FORM: 'form', UL: 'list', OL: 'list', LI: 'listitem',
    TABLE: 'table', SUMMARY: 'summary', LABEL: 'label'
  };
  var HOLDS = { navigation: 1, banner: 1, contentinfo: 1, main: 1, complementary: 1, form: 1, list: 1, listitem: 1, table: 1 };
  var TAKES_A_PRESS = {
    link: 1, button: 1, textbox: 1, checkbox: 1, radio: 1, combobox: 1,
    tab: 1, menuitem: 1, switch: 1, option: 1, summary: 1
  };

  function attr(el, name) { try { return el.getAttribute(name) || ''; } catch (e) { return ''; } }
  function tidy(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
  function pad(depth) { return new Array(depth + 1).join('  '); }

  function roleOf(el) {
    var given = attr(el, 'role').trim().toLowerCase();
    if (given) return given;
    var tag = el.tagName;
    if (tag === 'INPUT') {
      var kind = (attr(el, 'type') || 'text').toLowerCase();
      if (kind === 'checkbox') return 'checkbox';
      if (kind === 'radio') return 'radio';
      if (kind === 'submit' || kind === 'button' || kind === 'reset' || kind === 'image') return 'button';
      if (kind === 'hidden') return '';
      return 'textbox';
    }
    if (tag === 'A' && !attr(el, 'href')) return '';
    return ROLE[tag] || '';
  }

  function actionable(el) {
    if (el.disabled === true) return false;
    if (TAKES_A_PRESS[roleOf(el)]) return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute && el.hasAttribute('onclick')) return true;
    var stop = attr(el, 'tabindex');
    return stop !== '' && stop !== '-1';
  }

  function visible(el) {
    if (attr(el, 'aria-hidden') === 'true') return false;
    if (el.hidden === true) return false;
    var style = null;
    try { style = window.getComputedStyle(el); } catch (e) { style = null; }
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    var box = null;
    try { box = el.getBoundingClientRect(); } catch (e) { box = null; }
    if (box && box.width === 0 && box.height === 0) return false;
    return true;
  }

  function labelOf(el) {
    try {
      if (el.labels && el.labels.length) return tidy(el.labels[0].innerText || el.labels[0].textContent);
    } catch (e) {}
    var around = el.closest ? el.closest('label') : null;
    return around ? tidy(around.innerText || around.textContent) : '';
  }

  /** Structural things are named only by what somebody wrote on them. Letting a
      landmark take its name from everything inside it names the whole page. */
  function nameOf(el, structural) {
    var aria = tidy(attr(el, 'aria-label'));
    if (aria) return aria.slice(0, MOST_NAME);
    var by = attr(el, 'aria-labelledby');
    if (by) {
      var words = [];
      var ids = by.split(/\s+/);
      for (var i = 0; i < ids.length; i++) {
        var other = document.getElementById(ids[i]);
        if (other) words.push(tidy(other.innerText || other.textContent));
      }
      var joined = tidy(words.join(' '));
      if (joined) return joined.slice(0, MOST_NAME);
    }
    var tag = el.tagName;
    if (tag === 'IMG') return tidy(attr(el, 'alt')).slice(0, MOST_NAME);
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      var written = labelOf(el) || tidy(attr(el, 'placeholder')) || tidy(attr(el, 'title')) || tidy(attr(el, 'name'));
      return written.slice(0, MOST_NAME);
    }
    if (structural) return '';
    return tidy(el.innerText || el.textContent).slice(0, MOST_NAME);
  }

  function valueOf(el) {
    var tag = el.tagName;
    if (tag === 'INPUT') {
      var kind = (attr(el, 'type') || 'text').toLowerCase();
      if (kind === 'checkbox' || kind === 'radio') return el.checked ? 'ticked' : 'not ticked';
      if (kind === 'password') return el.value ? 'something in it' : 'empty';
      return tidy(el.value);
    }
    if (tag === 'TEXTAREA' || tag === 'SELECT') return tidy(el.value);
    return '';
  }

  function handle(el) { HANDLES.push(el); return 'e' + HANDLES.length; }
  function quoted(text) { return text ? ' ' + JSON.stringify(text) : ''; }

  function describe(el) {
    var name = nameOf(el, false);
    return (roleOf(el) || 'thing') + (name ? ' ' + JSON.stringify(name) : ' with nothing written on it');
  }

  function line(el, depth, role, name) {
    var value = valueOf(el);
    return pad(depth) + '- ' + role + quoted(name) + (value ? ' [' + value + ']' : '') + ' [ref=' + handle(el) + ']';
  }

  function walk(el, depth, lines) {
    if (depth > DEEPEST) return;
    var kids = el.children;
    for (var i = 0; i < kids.length && lines.length < MOST_LINES; i++) {
      var kid = kids[i];
      if (SKIP[kid.tagName] || !visible(kid)) continue;
      var role = roleOf(kid);
      if (actionable(kid)) {
        var named = nameOf(kid, false);
        lines.push(line(kid, depth, role || 'button', named));
        if (!named) walk(kid, depth + 1, lines);
        continue;
      }
      if (role === 'heading' || role === 'image') {
        lines.push(line(kid, depth, role, nameOf(kid, false)));
        continue;
      }
      if (HOLDS[role]) {
        lines.push(line(kid, depth, role, nameOf(kid, true)));
        walk(kid, depth + 1, lines);
        continue;
      }
      if (kid.children.length === 0) {
        var words = tidy(kid.innerText || kid.textContent);
        if (words) lines.push(pad(depth) + '- text ' + JSON.stringify(words.slice(0, MOST_NAME)));
        continue;
      }
      walk(kid, depth, lines);
    }
  }

  function read() {
    HANDLES = [];
    var lines = [];
    walk(document.body || document.documentElement, 0, lines);
    if (!lines.length) lines.push('(nothing on the page is showing)');
    if (lines.length >= MOST_LINES) lines.push('(the page carries on past this; scroll to it and read again)');
    return lines.join('\n');
  }

  function worthNaming() {
    var out = [];
    var all = document.querySelectorAll('a, button, input, select, textarea, summary, label, [role], [onclick], [tabindex], h1, h2, h3, h4, h5, h6, img, [aria-label]');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (SKIP[el.tagName] || !visible(el)) continue;
      out.push({ el: el, name: nameOf(el, false), act: actionable(el) });
    }
    return out;
  }

  /** One match is the answer. Several, and the one that takes a press wins,
      because a box and the label above it read exactly the same. */
  function pick(list, matches) {
    var found = [];
    for (var i = 0; i < list.length; i++) if (matches(list[i])) found.push(list[i]);
    if (!found.length) return null;
    if (found.length === 1) return { one: found[0].el };
    var doers = [];
    for (var j = 0; j < found.length; j++) if (found[j].act) doers.push(found[j]);
    if (doers.length === 1) return { one: doers[0].el };
    return { many: (doers.length ? doers : found).slice(0, 8) };
  }

  function find(target) {
    var want = String(target || '').trim();
    if (!want) return { none: true };
    if (/^e[0-9]+$/i.test(want)) {
      var held = HANDLES[parseInt(want.slice(1), 10) - 1];
      if (held && held.isConnected) return { one: held };
      return { stale: true };
    }
    var low = want.toLowerCase();
    var list = worthNaming();
    var hit = pick(list, function (one) { return one.name.toLowerCase() === low; });
    if (!hit) hit = pick(list, function (one) { return one.name.toLowerCase().indexOf(low) !== -1; });
    if (hit) return hit;
    var wider = [];
    var all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length && i < 4000 && wider.length < 40; i++) {
      var el = all[i];
      if (SKIP[el.tagName] || el.children.length || !visible(el)) continue;
      var words = tidy(el.innerText || el.textContent);
      if (words && words.toLowerCase().indexOf(low) !== -1) wider.push({ el: el, name: words, act: false });
    }
    return pick(wider, function () { return true; }) || { none: true };
  }

  function tooMany(target, many) {
    var said = [];
    for (var i = 0; i < many.length; i++) {
      said.push(describe(many[i].el) + ' [ref=' + handle(many[i].el) + ']');
    }
    return 'Several things on the page read like ' + JSON.stringify(target) + ': ' + said.join('; ') +
      '. Nothing was touched. Aim at one of those handles instead.';
  }

  function fire(el, name) {
    try { el.dispatchEvent(new Event(name, { bubbles: true })); } catch (e) {}
  }

  function press(el) {
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    try { if (el.focus) el.focus(); } catch (e) {}
    try { el.click(); } catch (e) {
      return { ok: false, because: 'The page would not take a press on ' + describe(el) + '.' };
    }
    return { ok: true, did: 'Pressed ' + describe(el) + '.' };
  }

  function write(el, text, submit) {
    var tag = el.tagName;
    var editable = el.isContentEditable;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !editable) {
      return { ok: false, because: describe(el) + ' is not something words can be typed into. Read the page and name the box itself.' };
    }
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    try { el.focus(); } catch (e) {}
    if (editable) el.textContent = text; else el.value = text;
    fire(el, 'input');
    fire(el, 'change');
    var did = 'Typed ' + JSON.stringify(text) + ' into ' + describe(el) + '.';
    if (!submit) return { ok: true, did: did + ' Nothing was sent.' };
    var wanted = true;
    try {
      wanted = el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    } catch (e) {}
    var form = el.form || (el.closest ? el.closest('form') : null);
    if (wanted && form) {
      try { form.requestSubmit ? form.requestSubmit() : form.submit(); } catch (e) {}
      return { ok: true, did: did + ' Sent the form.' };
    }
    return { ok: true, did: did + ' Pressed enter on it.' };
  }

  function moveTo(el) {
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    return { ok: true, did: 'Scrolled to ' + describe(el) + '.' };
  }

  function moveBy(way) {
    var tall = document.body ? document.body.scrollHeight : 0;
    var step = Math.round(window.innerHeight * 0.85);
    if (way === 'top') window.scrollTo(0, 0);
    else if (way === 'bottom') window.scrollTo(0, tall);
    else window.scrollBy(0, way === 'up' ? -step : step);
    var down = Math.round(window.scrollY);
    var most = Math.max(0, tall - window.innerHeight);
    return { ok: true, did: 'Scrolled ' + way + '. The page is ' + down + ' down out of ' + most + '.' };
  }

  function act(what) {
    if (what.kind === 'move' && !what.target) return moveBy(what.way);
    var found = find(what.target);
    if (found.stale) return { ok: false, because: 'That handle is gone from the page. Read the page again and aim at what is on it now.' };
    if (found.none) return { ok: false, because: 'Nothing on the page reads like ' + JSON.stringify(what.target) + '. Nothing was touched. Read the page and use words that are really on it.' };
    if (found.many) return { ok: false, because: tooMany(what.target, found.many) };
    if (what.kind === 'press') return press(found.one);
    if (what.kind === 'write') return write(found.one, what.text, what.submit === true);
    return moveTo(found.one);
  }

  return { read: read, act: act };
})(); }
`;

/** Kept per page, thrown away when it goes somewhere else. Capped because a
 *  page in a loop prints thousands, and the last few are the ones worth
 *  reading. */
const MOST_TROUBLE = 60;
const LEVELS = ['a note', 'a note', 'a warning', 'a problem'];
let pageSaid: string[] = [];
let pageUnanswered: string[] = [];
/** The store is per partition and outlives any one view, so its listeners are
 *  hung once rather than on every open. */
let watchingRequests = false;

function noteTrouble(kept: string[], line: string): string[] {
  kept.push(line);
  return kept.length > MOST_TROUBLE ? kept.slice(kept.length - MOST_TROUBLE) : kept;
}

function forgetTrouble(): void {
  pageSaid = [];
  pageUnanswered = [];
}

function watchPageRequests(store: Electron.Session): void {
  if (watchingRequests) return;
  watchingRequests = true;
  store.webRequest.onCompleted((details) => {
    if (details.statusCode < 400) return;
    pageUnanswered = noteTrouble(
      pageUnanswered,
      `${String(details.statusCode)} · ${details.method} ${details.url}`,
    );
  });
  store.webRequest.onErrorOccurred((details) => {
    pageUnanswered = noteTrouble(pageUnanswered, `${details.method} ${details.url} · ${details.error}`);
  });
}

/** Everything that happens in the page happens in our own world there. A page
 *  that has gone, or one that refuses the script, answers null rather than
 *  throwing: the tools turn that into a sentence. */
async function inPage<T>(expression: string): Promise<T | null> {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) return null;
  try {
    const answer: unknown = await view.webContents.executeJavaScriptInIsolatedWorld(PAGE_WORLD, [
      { code: `${PAGE_SCRIPT}\nwindow.__graphePage.${expression}` },
    ]);
    return answer as T;
  } catch {
    return null;
  }
}

/** An argument on its way into the page. JSON is already valid there, apart
 *  from the two separators JSON allows raw inside a string and JavaScript does
 *  not. */
function asArgument(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

async function readPage(): Promise<PageReading | null> {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) return null;
  const address = view.webContents.getURL();
  if (address === '' || address === 'about:blank') return null;
  const outline = await inPage<string>('read()');
  if (outline === null) return null;
  return { address, title: view.webContents.getTitle(), outline };
}

/** A press is worth nothing until the page has answered it. Long enough for
 *  the ordinary case, and a hard ceiling so a page that never settles cannot
 *  hold a turn open. */
const PAGE_SETTLES_MS = 350;
const PAGE_WAITS_MS = 8_000;

async function pageSettles(view: WebContentsView): Promise<void> {
  await new Promise((wake) => setTimeout(wake, PAGE_SETTLES_MS));
  if (view.webContents.isDestroyed() || !view.webContents.isLoading()) return;
  await new Promise<void>((wake) => {
    const done = (): void => {
      clearTimeout(timer);
      view.webContents.removeListener('did-stop-loading', done);
      wake();
    };
    const timer = setTimeout(done, PAGE_WAITS_MS);
    view.webContents.on('did-stop-loading', done);
  });
}

async function actOnPage(what: PageAct): Promise<PageDone> {
  const view = pageView;
  if (view === null || view.webContents.isDestroyed()) {
    return { ok: false, because: 'The page beside the conversation has closed, so nothing was done to it.' };
  }
  const done = await inPage<{ ok: boolean; did?: string; because?: string }>(
    `act(${asArgument(what)})`,
  );
  if (done === null) {
    return { ok: false, because: 'The page did not answer, so nothing was done to it. It may still be loading.' };
  }
  if (!done.ok) return { ok: false, because: done.because ?? 'The page would not do that, and did not say why.' };
  await pageSettles(view);
  const now = await readPage();
  if (now === null) {
    return { ok: false, because: `${done.did ?? 'Done.'} The page then went blank, so there is nothing on it to read.` };
  }
  return { ok: true, did: done.did ?? 'Done.', now };
}

/**
 * The page beside the conversation, handed to the agent's tools.
 *
 * Registered once, at start, and it looks the view up every time rather than
 * holding one: the pane opens and closes with a press, and a held view would be
 * a stale answer the moment somebody closed it. Five answers, all plain data —
 * the tools never get the view, so nothing the model says reaches past here.
 */
holdPage({
  open: () => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return null;
    return { project: pageProject, address: view.webContents.getURL() };
  },
  read: () => readPage(),
  act: (what) => actOnPage(what),
  trouble: () => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return Promise.resolve(null);
    return Promise.resolve({ said: [...pageSaid], unanswered: [...pageUnanswered] });
  },
  picture: async (): Promise<ImageCard | null> => {
    const view = pageView;
    if (view === null || view.webContents.isDestroyed()) return null;
    if (view.webContents.getURL() === '') return null;
    const shot = await view.webContents.capturePage().catch(() => null);
    if (shot === null || shot.isEmpty()) return null;
    // A pane picture is read once and then paid for in every later turn that
    // carries it, so it goes back at a size worth reading and no more.
    const sized = shot.getSize().width > 1000 ? shot.resize({ width: 1000 }) : shot;
    return { mimeType: 'image/jpeg', bytes: sized.toJPEG(80).toString('base64') };
  },
} satisfies LivePage);

/** A click in the page beside the conversation. It arrives from the page's own
 *  world, so it is only listened to while that view is the one that sent it. */
ipcMain.on(CHANNEL.pagePointed, (event, pointed: Pointed) => {
  if (pageView === null || event.sender !== pageView.webContents) return;
  if (pageProject === null) return;
  sayPointed(pointed);
});

/** Where the window was last, and how big. Always the same 1100×780 before
 *  this, so somebody who sized it once sized it every launch. */
function windowBoundsFile(): string {
  return join(app.getPath('userData'), 'window.json');
}

type Bounds = { x?: number; y?: number; width: number; height: number; fullScreen?: boolean };

function readWindowBounds(): Bounds | null {
  try {
    const raw = JSON.parse(readFileSync(windowBoundsFile(), 'utf8')) as Record<string, unknown>;
    const width = typeof raw['width'] === 'number' ? raw['width'] : 0;
    const height = typeof raw['height'] === 'number' ? raw['height'] : 0;
    if (width < 620 || height < 520) return null;
    /* Clamped to a display that is actually here. A window remembered on a
       second monitor that has been unplugged is a window off screen. */
    const on = screen.getDisplayMatching({
      x: typeof raw['x'] === 'number' ? raw['x'] : 0,
      y: typeof raw['y'] === 'number' ? raw['y'] : 0,
      width,
      height,
    }).workArea;
    const x = typeof raw['x'] === 'number' ? Math.max(on.x, Math.min(raw['x'], on.x + on.width - 200)) : undefined;
    const y = typeof raw['y'] === 'number' ? Math.max(on.y, Math.min(raw['y'], on.y + on.height - 100)) : undefined;
    return {
      width: Math.min(width, on.width),
      height: Math.min(height, on.height),
      ...(x === undefined ? {} : { x }),
      ...(y === undefined ? {} : { y }),
      fullScreen: raw['fullScreen'] === true,
    };
  } catch {
    return null;
  }
}

function rememberWindowBounds(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  try {
    const where = win.getNormalBounds();
    writeAtomicallySync(
      windowBoundsFile(),
      JSON.stringify({ ...where, fullScreen: win.isFullScreen() }),
    );
  } catch {
    // Where the window was is not worth failing a quit over.
  }
}

/** The finish, straight off the file. Vibrancy is a window flag, so it has to
 *  be known before the window is made, which is before any of the readers that
 *  hold this file open are awake. */
function savedFinish(): 'solid' | 'glass' {
  try {
    const raw: unknown = JSON.parse(
      readFileSync(join(app.getPath('userData'), 'preferences.json'), 'utf8'),
    );
    const held = (raw as { preferences?: Record<string, unknown> }).preferences ?? {};
    return readAppearance(held['appearance'], held['theme']).finish;
  } catch {
    return 'solid';
  }
}

function createWindow(): void {
  const was = readWindowBounds();
  const glass = savedFinish() === 'glass';
  const win = new BrowserWindow({
    width: was?.width ?? 1100,
    height: was?.height ?? 780,
    ...(was?.x === undefined ? {} : { x: was.x }),
    ...(was?.y === undefined ? {} : { y: was.y }),
    minWidth: 620,
    minHeight: 520,
    // The window is painted before React is, and a white flash on a dark desktop
    // is the first impression. Matches --bg in src/styles/tokens.css.
    backgroundColor: glass ? '#00000000' : '#131312',
    ...(glass ? { vibrancy: 'under-window' as const, visualEffectState: 'active' as const } : {}),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 18, y: 20 } : undefined,
    show: false,
    webPreferences: {
      preload: resolve(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });

  mainWindow = win;
  guardNavigation(win.webContents);
  win.once('ready-to-show', () => win.show());

  // In full screen macOS takes the traffic lights away, so the room reserved
  // for them is room wasted. The window says which it is and the stylesheet
  // does the rest.
  const sayHowItSits = (): void => {
    if (win.isDestroyed()) return;
    win.webContents.send(CHANNEL.windowState, { fullScreen: win.isFullScreen() });
  };
  win.on('enter-full-screen', sayHowItSits);
  win.on('leave-full-screen', sayHowItSits);
  if (was?.fullScreen === true) win.setFullScreen(true);
  // Written down as it moves rather than only on quit, so a crash does not cost
  // somebody the window they arranged.
  win.on('resize', () => rememberWindowBounds(win));
  win.on('move', () => rememberWindowBounds(win));
  win.webContents.on('did-finish-load', sayHowItSits);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    // Only when there is nothing left going. A run holding a copy of somebody's
    // project open must not lose its session because a window was shut.
    if (!stillGoing()) closeSession();
  });

  void load(win);
}

/* -------------------------------------------------------------------------- */
/* The session                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Everything the shell holds for one project.
 *
 * All of it per project, none of it shared. The ledger especially: this process
 * is the one that sees every spend, so it keeps the book — and a book kept per
 * window rather than per folder would have quietly billed one project for
 * another's afternoon the first time somebody switched.
 */
/**
 * The files this project's turns have written.
 *
 * Per project, like everything else on a `Held`: what one folder's agent
 * touched says nothing about another's. Read by the artifacts panel and by the
 * handoff a continued conversation starts from.
 */
type Looking = {
  /** Everything written this sitting. A set, because an agent that edits one
   *  file six times has changed one file. */
  files: Set<string>;
};

function nothingSeenYet(): Looking {
  return { files: new Set() };
}

/**
 * How many conversations one project may have live at once.
 *
 * Each one is a whole context window sitting in memory, so this is a product
 * decision rather than a detail. Three was as many as anybody holds in their
 * head at once — but a conversation working a checklist down is not one
 * somebody is holding in their head, it is one they walked away from, and three
 * meant a fourth tab silently put away the idle one that was mid-list. Putting
 * one down loses nothing — it is written down, and opening it again carries
 * on — but it must never be one with work still owed.
 */
const CONVERSATIONS = 6;

type Held = {
  /** The project's saved work, or null when this folder is a plain folder
   *  holding several projects beside each other — there is no folder-level
   *  repository to keep, and inventing one would write into somebody's working
   *  directory. Each child keeps its own; the parent simply has none. */
  timeline: Timeline | null;
  /** The child repositories found when this folder was opened, one level deep.
   *  Empty for every folder that is itself one project — the ordinary case,
   *  which nothing here may disturb. */
  childRepos: readonly DetectedRepo[];
  /** Each child project's own saved work, opened the first time somebody asks
   *  it for anything and kept afterwards. Empty for an ordinary folder. */
  childTimelines: Map<string, Promise<Timeline>>;
  spend: SpendRecorder;
  /** The conversations live in this project, in front first. Empty only for the
   *  moment between the timeline opening and the first session starting, which
   *  is the window in which that session can fail. */
  sessions: Workspaces<GrapheSession>;
  /** Servers and watchers belong to the project, not to whichever conversation
   *  happened to start them. A conversation can be rebuilt or evicted while a
   *  page the project is using must stay reachable. */
  running: Running;
  /** The finished site being looked at, if "See it" has been pressed here. */
  serving: Serving | null;
  /** The files this project's turns have written. */
  looking: Looking;
  /** Conversations being explicitly landed or discarded. Their stop emits a
   *  synthetic settle, but that settle must not start the ordinary asynchronous
   *  bring-back while the checkout is being merged or removed. */
  suppressCarry: Set<string>;
  /** What was last said to have stayed behind, so an overlap that persists —
   *  and it does persist until somebody resolves it — is mentioned once rather
   *  than at the end of every turn from then on. */
  saidHeldBack: string;
  /** Conversations whose job has already had a version put down before its
   *  first apply. One per job: a version before every round would be a rail of
   *  identical entries. */
  snappedBeforeApply: Set<string>;
  /** How many parallel checkouts this project has ever opened. Only ever
   *  increases: naming one after how many are open right now gives the same
   *  name to two live conversations the moment an earlier one is closed. */
  checkoutsMade: number;
  /** Finished work waiting to be looked at, before any of it touches the
   *  person's folder. Newest first, as the queue keeps it. */
  review: readonly ReviewQueued[];
  /** Addresses that had live mirror on when this profile was last written by a
   *  version that had it. Kept so an old setting is not lost, never applied:
   *  a finished turn does not move files into anybody's folder any more. */
  mirroringLegacy: readonly string[];
  /** A conversation's own checkout, by its address. Present only for the ones
   *  running isolated in a worktree — the primary conversation works directly
   *  on the project folder. The branch is the durable half: the folder is put
   *  away when nobody is in it and spread out again from the branch. */
  checkouts: Map<string, Checkout>;
  /** True while something is being sent off this computer, so a second press
   *  cannot start a second one. */
  sending: boolean;
  /** True while Plan Mode is on — writes withheld until explicit Do it / Exit. */
  planMode: boolean;
};

/** Every conversation in one project, with the one that has waited longest put
 *  down when there are too many — and said out loud where it was happening. */
function conversationsIn(project: string): Workspaces<GrapheSession> {
  return new Workspaces<GrapheSession>({
    limit: CONVERSATIONS,
    // The limit is a memory preference, not permission to abort a turn. If all
    // older conversations are active, keep them until a later adoption finds
    // one idle rather than making a new tab stop an old stuck-looking one.
    /* A conversation with work still owed is never the one put down. The limit
       is a memory preference, not permission to abandon a list mid-way — and a
       list is exactly what a conversation somebody walked away from is holding.
       If every older one is busy or owes work, `adopt` keeps them all rather
       than picking one to close. */
    mayEvict: (session) =>
      !session.working &&
      !session.listening &&
      session.awaitingAnswer.length === 0 &&
      !owesWork(project, session),
    close: (session) => session.dispose(),
    evicted: (one) => {
      // Which was put down, and why. It used to be one line about no
      // conversation in particular.
      send(project, { type: 'message-delta', text: setDownWords.said }, one.path);
      send(project, { type: 'message-end' }, one.path);
      const held = workspaces.find(project)?.held;
      if (held !== undefined) void putAwayCheckoutAt(project, held, one.path);
    },
  });
}

/**
 * Whether a conversation is holding a list with steps still open.
 *
 * Read from the file rather than kept in memory, so it is right after a restart
 * too. Synchronous on purpose: the eviction decision is taken inside
 * `Workspaces.adopt`, which has no room to await, and the file is small.
 */
function owesWork(project: string, session: GrapheSession): boolean {
  const address = session.conversation;
  if (address === null) return false;
  try {
    const raw = readFileSync(buildPlanFile(project, address), 'utf8');
    const stored = readStored(JSON.parse(raw));
    return stored !== null && stored.tasks.length > 0 && !stored.finished;
  } catch {
    return false;
  }
}

const workspaces = new Workspaces<Held>({
  /**
   * A project with work going is never the one dropped off the end.
   *
   * The same rule conversations have had, missing one level up: closing a
   * project closes every conversation in it, and closing a conversation kills
   * the helpers it sent. So opening a fifth project used to end whatever the
   * oldest one was doing, silently and with nothing said. If every project is
   * busy, `adopt` keeps them all rather than picking one to end.
   */
  mayEvict: (held) =>
    // Everything a project can have going, not only its conversations.
    held.running.list().length === 0 &&
    held.sessions.open.every(
      (one) =>
        !one.held.working && !one.held.listening && one.held.awaitingAnswer.length === 0,
    ),
  close: (held) => {
    for (const one of held.sessions.open) putDown(held, one.path);
    held.running.stopAll();
    void held.serving?.stop();
  },
});

/* -------------------------------------------------------------------------- */
/* Which project, which conversation                                          */
/* -------------------------------------------------------------------------- */

/** The name a conversation's runtime answers to. The shell addresses one by the
 *  transcript it is written in, or by the name it has until it has one; the
 *  state of things is keyed by that same string, so a conversation cannot be
 *  running under one name and idle under another. */
function named(address: string): ConversationId {
  return asConversationId(address);
}

/** The project folder a conversation belongs to, or null when nothing holds it.
 *  An address is only meaningful inside a project, and the note a run leaves
 *  has to say which one it was in. */
function projectHolding(address: string): string | null {
  for (const one of workspaces.open) {
    if (one.held.sessions.find(address) !== null) return one.path;
  }
  return null;
}

/**
 * Where every conversation's runtime is, and the note it leaves behind.
 *
 * The note goes on disk as it changes, so a launch after a crash reads back the
 * runs that were still going. Nothing here starts anything: a note is answered
 * by being read, never by being reissued.
 */
const states = new Sessions({
  wrote: (facts) => {
    const project = projectHolding(facts.conversationId);
    if (project === null) return;
    // Not awaited: nothing downstream waits on the file, and the note is
    // answered by the next launch reading it rather than by this call.
    void wroteRunNote(app.getPath('userData'), facts, project).catch((cause) => {
      log.line('warn', 'could not save run note', { cause: String(cause), project });
    });
  },
});

/**
 * Runs a launch found unfinished, by conversation, until each is said once.
 *
 * Read at launch from the profile, and said the first time somebody looks at
 * the conversation it belongs to. It is memory rather than a second file: what
 * survives is the fact that the run was cut off, and one sentence is enough to
 * carry that.
 */
const interruptedRuns = new Map<string, string>();

/**
 * Say what a restart found, and take the note away.
 *
 * Once per conversation per launch. What was interrupted is not restarted: the
 * turn was somebody's, they are not waiting for it any more, and picking it up
 * would spend their money on work they have not asked for.
 *
 * The note comes off the disk here rather than at launch, so it survives a
 * second crash: what a launch may not do is answer for somebody who has not
 * looked yet, and a note taken away before it is said is a run the app will
 * never account for at all.
 */
function tookInterruptedNote(address: string): string | null {
  const said = interruptedRuns.get(address);
  if (said === undefined) return null;
  interruptedRuns.delete(address);
  void tookRunNoteAway(app.getPath('userData'), address).catch((cause) => {
    log.line('warn', 'could not clear interrupted run note', { cause: String(cause), address });
  });
  return said;
}

/** What the last launch was in the middle of, read before anything can open. */
function readWhatWasRunning(): void {
  const userData = app.getPath('userData');
  const notes = readRunNotes(userData);
  for (const note of notes) {
    const conversation = note.conversationId;
    // The facts as the process that died wrote them, then what a launch makes
    // of them. Nothing is reissued: the turn was somebody's, they are not
    // waiting for it any more, and starting it again would spend their money on
    // work nobody asked for.
    states.remembered(note);
    states.recovered(conversation);
    interruptedRuns.set(conversation, interruptedWords(note));
    // The note stays on disk until the sentence is said over the conversation
    // it belongs to. A run that is written down and never accounted for is one
    // the next launch has to answer for, and it is the only record of a turn
    // nobody finished.
  }
  if (notes.length > 0) log.line('info', 'runs interrupted by a stop', { count: notes.length });
}

/** The project named, or the one in front. Never the nearest one: a project that
 *  is not open is nothing, the same way `Workspaces.find` says it. */
function projectAt(where: Where): Workspace<Held> | null {
  // The live list and durable registry must use the same identity. `openProject`
  // stores the canonical real path, so resolving a symlink alias here would miss
  // the already-open project and make every scoped IPC call report "not open".
  return addressed(workspaces, where.project === undefined ? undefined : canonical(where.project));
}

/** The conversation named, or the one in front of this project. */
function conversationAt(held: Held, where: Where): Workspace<GrapheSession> | null {
  return addressed(held.sessions, where.conversation, (session) => session.conversation);
}

function sessionAt(open: Workspace<Held>, where: Where): GrapheSession | null {
  return conversationAt(open.held, where)?.held ?? null;
}

/** The same one, counted as the one being worked in — so the conversation
 *  somebody keeps coming back to is never the one put down. */
function workingAt(open: Workspace<Held>, where: Where): GrapheSession | null {
  const found = conversationAt(open.held, where);
  if (found === null) return null;
  open.held.sessions.resume(found.path);
  return found.held;
}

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
function addressFor(session: GrapheSession): string {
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
function claimCheckout(held: Held, address: string, session: GrapheSession): void {
  const file = session.conversation;
  if (file === null || file === address) return;
  const row = held.checkouts.get(file) ?? held.checkouts.get(address);
  if (row === undefined) return;
  held.checkouts.delete(file);
  held.checkouts.set(address, row);
}

/**
 * What a conversation is called, by the session holding it.
 *
 * Found rather than made: a call that is only asking the name of a live
 * conversation must not mint a second identity for it. A session nobody has
 * adopted has no name of its own yet, and its transcript is the honest answer.
 */
function addressOf(held: Held, session: GrapheSession): string {
  return held.sessions.open.find((one) => one.held === session)?.path ?? session.conversation ?? '';
}

/** Put a conversation in front of its project. Whatever it is called on the
 *  shelf, so the sentence about one being put down names a thing, not an id. */
function keepConversation(held: Held, address: string, session: GrapheSession): void {
  held.sessions.adopt({ path: address, name: session.name ?? address, held: session });
}

/**
 * Put a conversation's runtime down.
 *
 * The state follows the runtime: nothing is holding the conversation any more,
 * so it is `unloaded` rather than idle, and its note comes off the disk with it.
 * A conversation with a run in flight is not one of these — ending a run is
 * Stop's job, and a caller that has not stopped it must not put it down.
 */
function putDown(held: Held, address: string): void {
  held.sessions.close(address);
  const conversation = named(address);
  // A runtime dropped with something in flight leaves an attempt that never
  // finished, which is what `interrupted` means; `unloaded` is for one that was
  // quiet when it was put down.
  const was = states.stateOf(conversation);
  states.move(conversation, inFlight(was) ? 'interrupted' : 'unloaded', Date.now());
}

/**
 * The sign-ins this computer holds for tool servers that ask for one.
 *
 * One file beside the app's other data, locked with the login keychain and
 * never written in the clear — `SecretFile` refuses rather than fall back, and
 * that refusal is the right one for somebody's account. When the lock is not
 * available the panel simply does not offer to sign in.
 *
 * The browser is opened by the shell because only the shell can. Everything
 * else about the flow is in src/agent/pi/mcpauth.ts, where it can be read
 * without a running app.
 */
async function openTheSignIns(): Promise<void> {
  try {
    const keeps = await SecretFile.open(join(app.getPath('userData'), 'signins.json'), {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (sealed) => safeStorage.decryptString(sealed),
    });
    signInThrough({ keeps, opens: (url) => void shell.openExternal(url.href) });
    // The same store holds the credentials the app itself needs — the Figma
    // token most of all, which used to work only for somebody who launched from
    // a terminal.
    kept_secrets = keeps;
    /* Provider credentials live in Pi's own `auth.json` — mode 0600, but a
       plain file holding OAuth tokens and an API key. Anything mirrored into
       the keychain is written back out to a file under this app's data folder
       and handed to Pi as its `authPath`, so the keychain is the store and the
       file is a copy Pi can read. */
    providerAuthPath = await writeProviderAuth(app.getPath('userData'), keeps).catch(() => null);
  } catch {
    // No store, no signing in. A server that wants one says so when it is
    // pressed, which is better than an app that will not start.
  }
}

/**
 * The list of projects this computer remembers.
 *
 * Opened on demand rather than at module scope because `app.getPath` is not
 * answerable before the app is ready, and this file is imported long before it
 * is. One promise, so two calls in the same tick cannot make two readers of the
 * same file.
 */
let recentsPromise: Promise<Recents> | null = null;

function recents(): Promise<Recents> {
  recentsPromise ??= Recents.open(join(app.getPath('userData'), 'projects.json'));
  return recentsPromise;
}

/**
 * What this person has chosen about the app itself, and what this machine has
 * to offer them.
 *
 * Both are opened once and held, for the same reason `recents` is: `app.getPath`
 * cannot be asked before the app is ready, and looking through every
 * Applications folder on every click would be a search for an answer that
 * cannot change while the app is open.
 */
let preferencesPromise: Promise<PreferenceFile> | null = null;
/** The same file, once it is open, for the few readers that cannot wait — a
 *  tool being built has to answer now or not at all. */
let preferencesNow: PreferenceFile | null = null;

function preferences(): Promise<PreferenceFile> {
  preferencesPromise ??= PreferenceFile.open(join(app.getPath('userData'), 'preferences.json')).then(
    (file) => {
      preferencesNow = file;
      return file;
    },
  );
  return preferencesPromise;
}

type ComputerUseFacts = NonNullable<GuardFacts['computerUse']>;

/** The enrolment as the Guard reads it: plain values, copied out of prefs so
 *  nothing later can rewrite what a sitting was judged against. */
async function computerUseFacts(): Promise<ComputerUseFacts> {
  return factsFrom((await preferences()).all().computerUse);
}

function factsFrom(use: ComputerUse): ComputerUseFacts {
  return {
    anyApp: use.anyApp,
    browser: use.browser,
    excel: use.excel,
    lockedUse: use.lockedUse,
    allowedApps: [...use.allowedApps],
    browserSites: [...use.browserSites],
  };
}

/** Hand new enrolment to every live conversation, so the switch takes effect
 *  on the next tool call and not on the next session. */
function syncComputerUse(use: ComputerUseFacts): void {
  for (const one of workspaces.open) {
    for (const session of one.held.sessions.open) {
      session.held.setComputerUse(use);
    }
  }
}

let editorsPromise: Promise<readonly Editor[]> | null = null;
let terminalsPromise: Promise<readonly Editor[]> | null = null;

function editorsHere(): Promise<readonly Editor[]> {
  editorsPromise ??= findEditors().catch(() => []);
  return editorsPromise;
}

function terminalsHere(): Promise<readonly Editor[]> {
  terminalsPromise ??= findTerminals().catch(() => []);
  return terminalsPromise;
}

/** The editor to open in: what somebody chose while it is still installed,
 *  else the first found. A machine with two always gave the same one. */
async function editor(): Promise<Editor | null> {
  const prefs = await preferences();
  return chosenFrom(await editorsHere(), prefs.all().editor);
}

const NO_EDITOR: Trouble = {
  what: 'I could not find a code editor on this computer.',
  because:
    'Nothing I recognise is installed, so there is nothing for me to open your folder in. You can still open the folder itself.',
  actionLabel: 'Got it',
};

function couldNotOpenEditor(name: string, cause: unknown): Trouble {
  return {
    what: `I could not open ${name}.`,
    because:
      'It is installed, but this computer would not start it just now. Opening the folder and dragging it in does the same thing.',
    actionLabel: 'Got it',
    details: detailsOf(cause),
  };
}

/** The remembered list, with "is that folder still there?" answered now rather
 *  than stored. A folder can go away while the app is not looking, and a picker
 *  that only finds out when you click it is a picker that greets you with a
 *  failure. */
async function rememberedProjects(): Promise<readonly RecentProject[]> {
  const list = (await recents()).list();
  return Promise.all(
    list.map(async (one) => {
      const found = await stat(one.path).catch(() => null);
      const missing = found === null || !found.isDirectory();
      const named = missing
        ? null
        : await gitRun(one.path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
      const branch = named?.code === 0 ? (named.out ?? '').trim() : '';
      return { ...one, missing, branch: branch === '' || branch === 'HEAD' ? null : branch };
    }),
  );
}

/** Which of a project's own extensions somebody has said yes to. Read at the
 *  moment a session is built, so a decision taken a minute ago counts. */
async function trustsIn(path: string): Promise<(id: string) => boolean> {
  const { trusted } = (await preferences()).all();
  return (id: string) => isTrusted(trusted, path, id);
}

/** What the window is told about a version. */
function asSaved(version: Version, currentId: string | null): SavedVersion {
  return {
    id: version.id,
    shortId: version.shortId,
    at: version.at,
    title: version.title,
    by: version.by,
    named: version.named,
    current: version.id === currentId,
    parents: version.parents,
    refs: version.refs,
    wentBackTo: version.wentBackTo,
  };
}

/** The whole timeline of the project in front, newest first. No project open is
 *  an empty list rather than a failure: the rail simply has nothing to draw, and
 *  a card saying so would be a card about us. */
async function versionsOf(timeline: Timeline | null): Promise<readonly SavedVersion[]> {
  // A folder holding several projects has no folder-level history to list;
  // empty is the true answer, and the rail draws nothing.
  if (timeline === null) return [];
  const [versions, current] = await Promise.all([timeline.versions(), timeline.currentVersion()]);
  return versions.map((version) => asSaved(version, current?.id ?? null));
}

/* -------------------------------------------------------------------------- */
/* The pictures and the folder's saved state                                   */
/* -------------------------------------------------------------------------- */

/**
 * What arrived over the wire as attachments, checked into the picture cards the
 * session knows. Anything that does not look like a real image is let go rather
 * than refused: one odd entry should cost the whole message nothing.
 */
function imageCards(value: unknown): readonly ImageCard[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cards: ImageCard[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue;
    const picture = entry as Record<string, unknown>;
    if (picture['kind'] !== 'image') continue;
    const bytes = picture['bytes'];
    const mimeType = picture['mimeType'];
    if (typeof bytes !== 'string' || bytes === '' || typeof mimeType !== 'string' || mimeType === '') {
      continue;
    }
    cards.push({ bytes, mimeType });
  }
  return cards.length === 0 ? undefined : cards;
}

/**
 * What arrived over the wire, as the store takes it.
 *
 * The same shape `imageCards` and `paperWords` read, normalised once more for
 * the profile: name, kind, type, and the bytes decoded out of base64. Entries
 * that do not look like an attachment are let go rather than refused, so one
 * odd entry costs the message nothing.
 */
function whatWasAttached(value: unknown): readonly Incoming[] {
  if (!Array.isArray(value)) return [];
  const files: Incoming[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue;
    const attached = entry as Record<string, unknown>;
    const kind = attached['kind'];
    const name = attached['name'];
    const mimeType = attached['mimeType'];
    const bytes = attached['bytes'];
    if (
      (kind !== 'image' && kind !== 'document') ||
      typeof mimeType !== 'string' ||
      mimeType === '' ||
      typeof bytes !== 'string' ||
      bytes === ''
    ) {
      continue;
    }
    files.push({
      name: typeof name === 'string' && name !== '' ? name : 'attachment',
      kind,
      mimeType,
      bytes: Buffer.from(bytes, 'base64'),
    });
  }
  return files;
}

/**
 * What arrived as documents, read into the words that go with the message.
 *
 * A PDF cannot travel to the model as a PDF — the session carries text and
 * pictures — so it is read here, where `webfetch` already reads papers off an
 * address. A PDF that will not open still says so in the message: a paper that
 * arrives and then means nothing reads as the app having lost it.
 */
async function paperWords(value: unknown): Promise<string> {
  if (!Array.isArray(value)) return '';
  const blocks: string[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue;
    const paper = entry as Record<string, unknown>;
    if (paper['kind'] !== 'document') continue;
    const bytes = paper['bytes'];
    if (typeof bytes !== 'string' || bytes === '') continue;
    const name = typeof paper['name'] === 'string' ? paper['name'] : 'attachment.pdf';
    try {
      // A plain Uint8Array, not the Buffer decoding hands back: the reader
      // refuses one outright.
      const { pages } = await readPdfPages(new Uint8Array(Buffer.from(bytes, 'base64')));
      blocks.push(attachedPaper(name, pages));
    } catch {
      blocks.push(attachedPaper(name, []));
    }
  }
  return blocks.join('\n\n');
}

/**
 * The folder's saved state, in the window's words.
 *
 * The overview panel lives or dies on this being a folder fact, not a process
 * fact: a folder that is not a repository, or a machine without git, is "git:
 * null" — a fact about the folder, shown as an empty history rather than a
 * failure. Read with a short timeout so a folder that will not answer (a
 * network drive, a locked machine) costs the panel the section, not the window.
 */
/** A git runner, for the worktree work. The working directory comes with each call. */
function gitRunHereFor(): RunGit {
  return (args, options) => gitRun(options.cwd, args);
}

/** Run git in a folder and say whether it worked, with what it said. */
async function gitRun(cwd: string, args: string[]): Promise<{ code: number; out?: string }> {
  try {
    const made = await execFileAsync('git', args, { cwd, encoding: 'utf8' });
    return { code: 0, out: made.stdout };
  } catch (cause) {
    const failed = cause as { code?: number };
    return { code: typeof failed.code === 'number' ? failed.code : 1, out: '' };
  }
}

/** A mistake to hold the window by, in the shape a reading makes. */
function worktreeTrouble(because: string): Trouble {
  return { what: 'This conversation needs its own checkout.', because, actionLabel: 'Got it' };
}

/** A refused merge, with both sides named. The two workspaces are the whole
 *  point of the action, and neither was ever said out loud. */
function mergeTrouble(copy: string, target: string, because: string): Trouble {
  return { what: `I could not merge ${copy} into ${target}.`, because, actionLabel: 'Got it' };
}

function readGitStatus(cwd: string): Promise<GitSnapshot | null> {
  return new Promise((resolve) => {
    const child = spawn('git', ['status', '--porcelain=v2', '--branch'], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    // stderr is drained and thrown away: a folder that is not a repository
    // answers on the exit code, and the error text belongs to git, not to the
    // window.
    child.stderr.setEncoding('utf8');
    child.stderr.resume();
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(null);
    }, 4000);
    child.on('error', () => {
      clearTimeout(timeout);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        resolve(null);
        return;
      }
      resolve(parseGitStatus(out));
    });
  });
}

/**
 * A status with its line totals filled in.
 *
 * Two calls rather than one, because git's porcelain format carries no line
 * counts and "3 files" and "+734 −7" answer two different questions. A folder
 * with nothing changed skips the second call entirely.
 */
async function readGitStatusWithLines(cwd: string): Promise<GitSnapshot | null> {
  const git = await readGitStatus(cwd);
  if (git === null || !git.dirty) return git;
  const counted = await gitRun(cwd, ['diff', '--numstat', 'HEAD']);
  if (counted.code !== 0 || counted.out === undefined) return git;
  return { ...git, ...parseNumstat(counted.out) };
}

/** Every line of work the project keeps, from git's own listing. The format
 *  stays on one line per branch with NUL separators, so a branch name or a
 *  message that contains spaces cannot break the parse. */
async function readBranches(cwd: string): Promise<readonly GitBranch[]> {
  const FORMAT = '%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(objectname:short)%00%(subject)';
  const [refs, head] = await Promise.all([
    gitRun(cwd, ['for-each-ref', `--format=${FORMAT}`, 'refs/heads']),
    gitRun(cwd, ['symbolic-ref', '--short', 'HEAD']),
  ]);
  if (refs.code !== 0 || refs.out === undefined) return [];
  const current = head.code === 0 && head.out !== undefined ? head.out.trim() : null;
  return parseBranches(refs.out, current);
}

/** One child project's saved-state summary, read in its own folder. Null when
 *  the child is not a repository after all — folders move. */
async function readRepoOverview(one: DetectedRepo): Promise<RepoOverview | null> {
  const git = await readGitStatus(one.path);
  if (git === null) return null;
  return { name: one.rel, path: one.path, git: { ...git, branches: await readBranches(one.path) } };
}

/**
 * The things a turn made that are in this folder.
 *
 * A relative path is spelled from the folder the agent was working in, so it is
 * read from the folder this answer is about. A file that is not there — one
 * written in another conversation's copy, or in the project while this chat
 * works in its own checkout — is not this panel's to show, and is left out
 * rather than offered as something it never wrote.
 */
async function artifactsIn(folder: string, files: Iterable<string>): Promise<readonly Artifact[]> {
  const made = artifactsAmong([...files]);
  const there = await Promise.all(
    made.map(async (one) => {
      const found = await stat(resolve(folder, one.path)).catch(() => null);
      return found !== null && found.isFile() ? one : null;
    }),
  );
  return there.filter((one): one is Artifact => one !== null);
}

/**
 * The preview address a panel may show for the folder it is about.
 *
 * Nothing served there is nothing to show: a preview of another conversation's
 * own copy, or of some other project, is not this panel's page to open. A folder
 * that holds several projects is the one case where the answer is not the
 * folder's own: the repositories it names below are where a preview of it can be
 * served from, and each of those is identified by name.
 */
function previewForPanel(
  serving: Serving | null,
  folder: string,
  named: readonly RepoOverview[] | undefined,
): string | null {
  if (serving === null) return null;
  if (serving.folder === folder) return serving.address;
  return (named ?? []).some((one) => one.path === serving.folder) ? serving.address : null;
}

/** What the agent is told about a folder holding several projects: the names,
 *  and where each one stands, because a command run from the parent lands in
 *  no repository at all and the agent has no other way of knowing that. */
async function childRepoNotes(children: readonly DetectedRepo[]): Promise<readonly string[]> {
  const parts = await Promise.all(
    children.map(async (one) => {
      const git = await readGitStatus(one.path);
      return git?.branch == null ? one.rel : `${one.rel} (on "${git.branch}")`;
    }),
  );
  return [
    `This folder itself is not a repository. It holds ${parts.length} projects beside each other: ${parts.join(', ')}.`,
    'Run git and package commands inside the project folder they belong to, for example `git -C backend status`, never from this folder.',
  ];
}

/* -------------------------------------------------------------------------- */
/* A project's github repository, read through the terminal's own `gh`         */
/* -------------------------------------------------------------------------- */

/** Run `gh` in cwd and give back its JSON stdout, or null when it is not there
 *  or not logged in. `gh` reads the person's own credentials from their keyring,
 *  so no token has to be stored, refreshed or guarded here.
 */
/** Asked and answered, or asked and not answered. Never the two as one value:
 *  a list that could not be read used to come back empty, and an empty list is
 *  read by everything above as "there are none of these", which is a different
 *  thing and a lie. */
type Asked = { ok: true; value: unknown } | { ok: false; because: string };

/** Long enough for a network call on a busy machine. It was eight seconds, and
 *  this app can hold its own event loop for longer than that while it makes a
 *  checkout — so asking github went unanswered, came back empty, and the panel
 *  said the project had no pull requests. */
const GH_PATIENCE_MS = 30_000;

function ghJSON(
  cwd: string,
  args: readonly string[],
  fields = 'number,title,state,url,body,author,updatedAt',
): Promise<Asked> {
  return new Promise((resolve) => {
    const child = spawn('gh', [...args, '--json', fields], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let noise = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    // Kept, not dropped: when github refuses, what it said is the only thing
    // that tells somebody whether to log in again or check their connection.
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      noise = `${noise}${chunk}`.slice(-400);
    });
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ ok: false, because: GH_WORDS.tooSlow });
    }, GH_PATIENCE_MS);
    child.on('error', () => {
      clearTimeout(timeout);
      resolve({ ok: false, because: GH_WORDS.noTool });
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        const said = noise.trim().split('\n').filter((line) => line.trim() !== '').pop();
        resolve({ ok: false, because: said === undefined ? GH_WORDS.refused : said });
        return;
      }
      try {
        resolve({ ok: true, value: JSON.parse(out) });
      } catch {
        resolve({ ok: false, because: GH_WORDS.unreadable });
      }
    });
  });
}

const GH_WORDS = {
  tooSlow: 'github did not answer in time.',
  noTool:
    'I could not start the github command (`gh`). It needs to be installed and logged in, the same one your terminal uses.',
  refused: 'github refused the request.',
  unreadable: 'github answered with something this could not read.',
} as const;

const NOT_GITHUB = 'This folder does not look like a github repository.';

/** Which github repository this folder answers to, or `owner/name`. Read from a
 *  remote the folder already knows about, so a project with no remote or a
 *  remote that is not github is simply not a github repository.
 */
function githubRepo(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(
      'git',
      ['config', '--get', 'remote.origin.url'],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => out += chunk);
    child.stderr.resume();
    child.on('close', (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const url = out.trim();
      // Accept https://github.com/o/r, git@github.com:o/r, and ssh variants.
      const m = /github\.com[/:]([^/]+)\/([^/.]+)(?:\.git)?$/.exec(url);
      const full = m === null ? null : `${m[1]}/${m[2]}`;
      resolve(full);
    });
  });
}

/** One issue or pull request, narrowed from gh's JSON to what the screen needs. */
function repoItem(raw: Record<string, unknown>, kind: 'issue' | 'pr'): RepoItem {
  const author =
    (raw['author'] as Record<string, unknown> | null)?.['login'] ?? 'unknown';
  const number = typeof raw['number'] === 'number' ? raw['number'] : 0;
  return {
    number,
    kind,
    title: typeof raw['title'] === 'string' ? raw['title'] : '',
    state: typeof raw['state'] === 'string' ? raw['state'] : '',
    url: typeof raw['url'] === 'string' ? raw['url'] : '',
    description:
      typeof raw['body'] === 'string' && raw['body'].trim() !== '' ? raw['body'] : null,
    author: typeof author === 'string' ? author : 'unknown',
    updatedAt: typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : '',
    baseRef: typeof raw['baseRefName'] === 'string' ? raw['baseRefName'] : null,
    headRef: typeof raw['headRefName'] === 'string' ? raw['headRefName'] : null,
    headSha: typeof raw['headRefOid'] === 'string' ? raw['headRefOid'] : null,
    draft: raw['isDraft'] === true,
  };
}

/** Everything the reviews screen asks about a project's repository, fetched in
 *  one call. Null when this folder is not a github repo, or gh is not ready —
 *  both are "nothing to show" rather than a failure.
 */
/** The line of work this folder is on, and the commit it sits at. A review that
 *  does not know this reads whatever happens to be checked out and reports it as
 *  the pull request. */
async function whereThisFolderIs(
  path: string,
): Promise<{ branch: string | null; sha: string } | null> {
  const at = await gitRun(path, ['rev-parse', 'HEAD']);
  if (at.code !== 0 || at.out === undefined || at.out.trim() === '') return null;
  const named = await gitRun(path, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = named.code === 0 ? (named.out ?? '').trim() : '';
  return { branch: branch === '' || branch === 'HEAD' ? null : branch, sha: at.out.trim() };
}

async function readRepo(open: { path: string }): Promise<RepoLook> {
  try {
    const full = await githubRepo(open.path);
    if (full === null) return null;
    const split = full.split('/');
    const owner = split[0] ?? '';
    const name = split[1] ?? '';
    const issues = await ghJSON(open.path, ['issue', 'list', '-R', full, '--limit', '50']);
    const prs = await ghJSON(
      open.path,
      ['pr', 'list', '-R', full, '--limit', '50'],
      'number,title,state,url,body,author,updatedAt,baseRefName,headRefName,headRefOid,isDraft',
    );
    const rows = (asked: Asked): readonly Record<string, unknown>[] =>
      asked.ok && Array.isArray(asked.value)
        ? (asked.value as readonly Record<string, unknown>[])
        : [];
    // One sentence for whichever could not be read. Said out loud, because the
    // alternative is a panel that reports nothing where there is something.
    const trouble = !prs.ok ? prs.because : !issues.ok ? issues.because : null;
    return {
      full,
      owner,
      name,
      url: `https://github.com/${full}`,
      issues: rows(issues).map((one) => repoItem(one, 'issue')),
      prs: rows(prs).map((one) => repoItem(one, 'pr')),
      here: await whereThisFolderIs(open.path),
      trouble,
    };
  } catch {
    return null;
  }
}

/** Run `gh` for its plain stdout rather than its JSON. Same guards as `ghJSON`:
 *  a missing command, a refusal and a silence are three different sentences,
 *  and none of them is an empty string. */
function ghText(cwd: string, args: readonly string[]): Promise<Asked> {
  return new Promise((resolve) => {
    const child = spawn('gh', [...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    noteStarted({ pid: child.pid, what: `gh ${args.join(' ')}`, kind: 'tool', project: cwd });
    let out = '';
    let noise = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      noise = `${noise}${chunk}`.slice(-400);
    });
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ ok: false, because: GH_WORDS.tooSlow });
    }, GH_PATIENCE_MS);
    child.on('error', () => {
      clearTimeout(timeout);
      noteEnded(child.pid);
      resolve({ ok: false, because: GH_WORDS.noTool });
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      noteEnded(child.pid);
      if (code !== 0) {
        const said = noise.trim().split('\n').filter((line) => line.trim() !== '').pop();
        resolve({ ok: false, because: said === undefined ? GH_WORDS.refused : said });
        return;
      }
      resolve({ ok: true, value: out });
    });
  });
}

/** What `gh pr checks` calls a state, narrowed to the four the screen draws.
 *  Anything unrecognised is still running as far as this is concerned, which is
 *  the reading that claims the least. */
function checkState(raw: string): PullCheck['state'] {
  const word = raw.trim().toLowerCase();
  if (word === 'pass' || word === 'success' || word === 'passed' || word === 'neutral') return 'passed';
  if (word === 'fail' || word === 'failure' || word === 'failed' || word === 'error' || word === 'cancelled' || word === 'timed_out') {
    return 'failed';
  }
  if (word === 'skipping' || word === 'skipped') return 'skipped';
  return 'pending';
}

/** The checks on one pull request. `gh pr checks` exits non-zero when a check
 *  failed and when there are none at all, so the rows it printed matter more
 *  than the code: an answer with rows is an answer. */
async function readChecks(cwd: string, full: string, number: number): Promise<Asked> {
  const asked = await ghJSON(
    cwd,
    ['pr', 'checks', String(number), '-R', full],
    'name,state,link',
  );
  if (asked.ok) return asked;
  // "no checks reported" is github saying there are none, not a failure.
  return /no checks/i.test(asked.because) ? { ok: true, value: [] } : asked;
}

function pullCheck(raw: Record<string, unknown>): PullCheck {
  const link = typeof raw['link'] === 'string' && raw['link'] !== '' ? raw['link'] : null;
  return {
    name: typeof raw['name'] === 'string' ? raw['name'] : 'check',
    state: checkState(typeof raw['state'] === 'string' ? raw['state'] : ''),
    link,
  };
}

function pullComment(raw: Record<string, unknown>): PullComment | null {
  const path = raw['path'];
  const line = raw['line'] ?? raw['original_line'];
  const body = raw['body'];
  if (typeof path !== 'string' || typeof body !== 'string' || typeof line !== 'number') return null;
  const user = (raw['user'] as Record<string, unknown> | null)?.['login'];
  return {
    id: String(raw['id'] ?? `${path}:${String(line)}`),
    path,
    line,
    author: typeof user === 'string' ? user : 'unknown',
    body,
    at: typeof raw['created_at'] === 'string' ? raw['created_at'] : '',
  };
}

/** The review comments on a pull request, through `gh api` so the person's own
 *  login is the one github sees. */
async function readPullComments(
  cwd: string,
  full: string,
  number: number,
): Promise<{ ok: true; value: readonly PullComment[] } | { ok: false; because: string }> {
  const asked = await ghText(cwd, [
    'api',
    `repos/${full}/pulls/${String(number)}/comments?per_page=100`,
  ]);
  if (!asked.ok) return asked;
  try {
    const rows: unknown = JSON.parse(String(asked.value));
    if (!Array.isArray(rows)) return { ok: false, because: GH_WORDS.unreadable };
    return {
      ok: true,
      value: (rows as Record<string, unknown>[])
        .map(pullComment)
        .filter((one): one is PullComment => one !== null),
    };
  } catch {
    return { ok: false, because: GH_WORDS.unreadable };
  }
}

/** Post a review as a comment on a pull request, speaking as the person whose
 *  terminal `gh` is logged in as. The body is written to a temp file first so
 *  a long review survives gh's argv and needs no shell quoting. The exit code
 *  is what answers: 0 is the comment landed.
 */
async function ghComment(
  cwd: string,
  full: string,
  number: number,
  body: string,
): Promise<number> {
  return new Promise((resolve) => {
    const dir = tmpdir();
    const file = join(dir, `graphe-review-${String(Date.now())}.md`);
    void writeAtomically(file, body)
      .then(() => {
        const child = spawn(
          'gh',
          ['pr', 'comment', String(number), '-R', full, '--body-file', file],
          { cwd, stdio: ['ignore', 'ignore', 'pipe'] },
        );
        let err = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk: string) => (err += chunk));
        const timeout = setTimeout(() => child.kill('SIGKILL'), 20000);
        child.on('close', (code) => {
          clearTimeout(timeout);
          void rm(file, { force: true }).catch(() => {});
          resolve(code ?? 1);
        });
        child.on('error', () => {
          clearTimeout(timeout);
          void rm(file, { force: true }).catch(() => {});
          resolve(1);
        });
      })
      .catch(() => resolve(1));
  });
}

/** Which conversation a relay is speaking for. Filled the moment the session
 *  exists, which is before anything it says can arrive. */
type Speaking = { address: string | null };

function forwardTo(path: string, held: Held, from: Speaking): (event: AgentEvent) => void {
  return (event) => {
    // Failures are the one kind of event that can arrive in somebody else's
    // words — see the note at the top of plainly.ts. Everything else in the
    // stream was written by us or by the Guard and goes through untouched.
    /* How heavy the system prompt got, kept for the diagnostics rather than
       shown in the window. It is a number with no unit and nothing to press —
       useless beside a switch, and the first thing worth knowing when somebody
       asks why a small model stopped coping. */
    if (event.type === 'prompt-size') promptSizes.set(keyOf(path, from.address ?? ''), event.characters);
    const said: AgentEvent = enrichForTheWindow(path, from.address ?? '', event);
    send(path, said, from.address ?? undefined);

    /* Where this conversation's runtime is, taken from the adapter's own account
       of the turn rather than guessed from the shape of the window. `busy` on is
       a run beginning and `busy` off is the last one ending, which is the only
       pair of moments that says a turn really is in flight. */
    if (said.type === 'busy' && from.address !== null) {
      states.move(named(from.address), said.on ? 'running' : 'idle', Date.now());
    }

    /* The two things a run stops being `running` for without ending: a question
       on screen, and Pi's own tidying of a long conversation. Neither is visible
       from the shell otherwise, so they are read off the events that say them —
       and both are cleared by the event that says the wait is over, so nothing
       is left waiting for a person who has already answered. */
    const work = workEventOf(said);
    if (work !== null && from.address !== null) {
      const conversation = named(from.address);
      const moved = movedByWork(
        states.stateOf(conversation),
        work,
        held.sessions.find(from.address)?.held.working === true,
      );
      if (moved !== null) states.move(conversation, moved, Date.now());
    }

    // Which files a turn wrote, collected as it goes. Read off the same stream
    // the conversation is drawn from rather than by asking the folder
    // afterwards: the folder cannot say what this turn did, only what is
    // different from the last saved version, and the two stop being the same
    // thing the moment anything is saved mid-turn.
    if (said.type === 'tool-start') {
      for (const file of filesWrittenBy(said.call)) held.looking.files.add(file);
    }
    // Everything has stopped. The right moment for a picture, and the only one
    // where taking it cannot slow anything down.
    // A conversation's work runs in its own checkout; the one in front is the
    // one the folder the window reads belongs to, so when its turn settles the
    // work is carried home (Apply) before the screenshots take it in. A tab
    // running in the background is NOT brought back — that is what keeps two
    // parallel tabs from silently overwriting each other's files.
    if (said.type === 'settled') {
      /* One decision, once, for every reason there might be to carry on. Taken
         before the housekeeping below, because whether the job is over is what
         decides whether the housekeeping runs at all. */
      const how = said.how ?? 'finished';
      void continuations
        .settled(path, from.address ?? '', how)
        .catch(() => undefined)
        .then(() => {
          /* The checkout's work is noted on the review list and "always do this
             at the end" runs when the JOB rests — not at the end of every round
             of a loop working a list down. On a large repository each of those
             is seconds, and doing them per round is how a twelve-step list
             spent longer on housekeeping than on work. */
          if (!continuations.resting(path, from.address ?? '')) return;
          if (how !== 'finished' && how !== 'failed') return;
          settleUpTheJob(path, held, from);
        });
      // A ceiling notice and the page's own bookkeeping are cheap and belong to
      // every settle, not only to the last one.
      if (from.address !== null) void syncCheckoutBranch(path, held, from.address);
      sayIfCeilingIsBlind(path, from.address ?? undefined);
      clearNotesOnPage();
      showTheWorkOnPage();
    }

    /* Anything on screen waiting on a person holds the loop back. A plan card
       counts: it is a card somebody is reading and about to answer, and the app
       used to send the next step out underneath it. Cleared not by the settle —
       these cards outlive the turn that drew them — but by the person saying
       something, which is what answering one does. */
    if (
      said.type === 'needs-confirmation' ||
      said.type === 'asked-first' ||
      (said.type === 'planned' && said.steps.length > 0)
    ) {
      holdForAnswer(path, from.address ?? '', true);
    }
    // A card taken back off the screen is a card nobody is going to answer.
    if (said.type === 'questions-withdrawn' || said.type === 'asking-withdrawn') {
      holdForAnswer(path, from.address ?? '', false);
    }

    /* An add-on started a turn of its own. It has already begun, so this is not
       permission being asked for: it is counted against the same budget as
       every other reason to carry on, and named when the run stops. */
    if (said.type === 'extension-turn') {
      continuations.extensionAsked(path, from.address ?? '', said.from, said.text);
    }

    // Against the ceiling as well as into the ledger. This is the conversation
    // somebody is sitting in front of, so it is never registered as something
    // the ceiling may stop — it finishes and is saved, and what is refused is
    // the next thing asked for.
    if (said.type === 'spend') fleet.spent(null, said.amount);

    // Recorded whether or not there is a window to tell: a reload must not lose
    // money that was already spent.
    for (const also of held.spend.observe(said)) {
      send(path, also, from.address ?? undefined);
      // What a sitting came to is worth keeping beside the project's name, so
      // opening it again is not the first time anybody finds out.
      if (also.type === 'spend-summary') {
        void recents().then((list) => list.recordSpend(path, also.summary.total));
      }
    }
  };
}

/**
 * What a job that has come to rest leaves behind.
 *
 * Once per job. Work that happened in a conversation's own checkout arrives on
 * the review list rather than in the person's folder. A tab running in the
 * background is NOT brought back — that is what keeps two parallel tabs from
 * silently overwriting each other's files.
 */
function settleUpTheJob(path: string, held: Held, from: Speaking): void {
  const address = from.address;
  const known =
    address === null || held.suppressCarry.has(address)
      ? null
      : held.checkouts.get(address) ?? null;
  const holding = known !== null && existsSync(known.folder) ? known : null;

  /* A finished turn does not move files into anybody's folder. Work that
     happened in a copy arrives on the review list, and putting it into the
     project is a press that says which line it came from. Live mirror, which
     used to do it automatically, is gone: it wrote to the person's files
     because a conversation settled, which is not a decision anybody made. */
  if (holding !== null && address !== null) {
    void noteForReview(path, held, address, holding).catch(() => undefined);
  }
}

/** One line for the version a held piece of work ends at. Their own words, so
 *  the timeline reads the same whether work was checked first or not. */
function saysHeldWork(doing: string): string {
  const one = doing.replace(/\s+/g, ' ').trim();
  return one === '' ? holdWords.label : one.length > 72 ? `${one.slice(0, 71)}…` : one;
}

/* -------------------------------------------------------------------------- */
/* Pointing at something                                                       */
/* -------------------------------------------------------------------------- */

/** Who is watching which browser, so a second press or a closed project ends
 *  the right one. */
const watching = new Map<string, { stop: boolean }>();

/** The epoch each preview's pictures are in: one more each time the window asks
 *  to look again. A picture taken before a reload, or by a browser that has been
 *  started over, is in an earlier one, and the window drops it rather than
 *  drawing it as the picture now. */
const previewEpochs = new Map<string, number>();

/**
 * What the pictures of one project's browser are of.
 *
 * The preview's own name is the browsing session's, which is the same for as
 * long as this folder is the one being looked at, and a different folder is a
 * different preview. The epoch is one more than the last time the window looked.
 */
function previewOf(project: string): { preview: string; epoch: number } {
  const preview = sessionFor(project);
  const epoch = (previewEpochs.get(preview) ?? 0) + 1;
  previewEpochs.set(preview, epoch);
  return { preview, epoch };
}

function stopWatching(project: string): void {
  const going = watching.get(project);
  if (going !== undefined) going.stop = true;
  watching.delete(project);
}

/**
 * Take a picture of the browser every second or so and send it to the window.
 *
 * One at a time rather than on a timer: a picture that takes longer than the
 * gap would otherwise pile up behind itself until there is nothing left to
 * take a picture with. Every picture says which preview it is of.
 */
function watchTheBrowser(
  project: string,
  folder: string,
  keeps: string | null,
  of: { preview: string; epoch: number },
): void {
  // Asking again replaces what was running: two loops would send pictures of
  // two different pages, with no way to tell which is which.
  stopWatching(project);
  const mine = { stop: false };
  watching.set(project, mine);
  void (async () => {
    while (!mine.stop) {
      // A window that has gone is one nothing can be drawn in, and a picture
      // nobody can be shown is a browser composited and encoded for nobody.
      // Ends here rather than at the next quit: a window closed mid-watch left
      // the loop running for the rest of the session.
      if (mainWindow === null || mainWindow.isDestroyed()) {
        if (watching.get(project) === mine) stopWatching(project);
        return;
      }
      /* Photographed in `folder` — the browser the conversation's own tools are
         driving — and sent under `project`, which is what the window subscribed
         with. The two are the same folder until a chat works in a copy. */
      const bytes = await browserFrame(folder, undefined, keeps).catch(() => null);
      if (mine.stop) return;
      if (bytes !== null && mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(CHANNEL.browserFrame, { ...of, project, bytes });
      }
      const bide = Promise.withResolvers<void>();
      setTimeout(bide.resolve, bytes === null ? 2000 : 700);
      await bide.promise;
    }
  })();
}

function sayPointed(pointed: Pointed): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.pointed, pointed);
}

/** Where every project's conversations are kept. */
function sessionsFolder(): string {
  return join(app.getPath('userData'), 'sessions');
}

/**
 * A name no live conversation is already using, and the folder it names.
 *
 * The deciding is in `nextCheckoutName`, where it can be tested without a disk;
 * this is only the two things it needs to know — what this project has already
 * handed out, and what an earlier sitting left behind.
 */
function freshCheckout(held: Held, project: string): { name: string; folder: string } {
  const mine = new Set([...held.checkouts.values()].map((one) => one.folder));
  const chosen = nextCheckoutName(held.checkoutsMade, (name) => {
    const folder = join(worktreesFolder(project), name);
    return mine.has(folder) || existsSync(folder);
  });
  held.checkoutsMade = chosen.made;
  return { name: chosen.name, folder: join(worktreesFolder(project), chosen.name) };
}

/**
 * Name a conversation's branch after the first thing it was asked to do.
 *
 * A checkout is made before anybody has said anything, so its branch starts
 * neutral. The first request is the first subject there is, and the branch
 * takes it — once, and only while the branch is still one of ours, still on its
 * neutral name and tracking nothing anyone else can already fetch.
 */
async function nameBranchAfter(
  open: Workspace<Held>,
  address: string,
  request: string,
): Promise<void> {
  const checkout = open.held.checkouts.get(address);
  if (checkout === undefined || checkout.named === true) return;
  if (preferencesNow?.all().nameConversations === false) return;
  const run = gitRunHereFor();
  const taken = await branchNames(run, open.path);
  const wanted = renameTo(checkout, request, (name) => taken.has(name));
  if (wanted === null) return;
  const renamed = await renameCheckoutBranch(run, checkout.folder, checkout.branch, wanted);
  // Marked either way. A refused rename is git saying the branch is not ours to
  // move, and asking again every turn is how a name starts wandering.
  open.held.checkouts.set(address, {
    ...checkout,
    ...(renamed ? { branch: wanted } : {}),
    named: true,
  });
  await saveCheckouts(open.path, open.held).catch(() => undefined);
}

/**
 * Tell somebody once when their ceiling cannot see what is being spent.
 *
 * A limit set in one currency while the account bills in another measures
 * nothing, and there is no exchange rate anywhere in this app to make it
 * measure something. Believing you are capped when you are not is the version
 * of this that costs money, so it is said out loud rather than left to be
 * discovered on a bill.
 */
function sayIfCeilingIsBlind(project: string, at: string | undefined): void {
  const says = fleet.takeCannotBind();
  if (says === null) return;
  send(project, { type: 'message-delta', text: `\n\n${says}` }, at);
  send(project, { type: 'message-end' }, at);
}

/** Said when a terminal is written to after it has ended or was never here. */
const NO_TERMINAL: Trouble = {
  what: 'That terminal is not open any more.',
  because: 'It ended, or the window it belonged to is gone. Open a new one from the same place.',
  actionLabel: 'Got it',
};

/** Said when a conversation is asked about a checkout it does not have. Naming
 *  it plainly beats acting on one belonging to somebody else. */
const NO_CHECKOUT_HERE =
  'This conversation is working in the project folder itself, so there is no separate copy of it to bring back or throw away.';

/**
 * The checkout belonging to the conversation being asked about.
 *
 * Never "whichever one git lists first": with a second conversation open, or
 * background work in flight, that is somebody else's branch — and one of the two
 * callers deletes what it is given.
 */
function checkoutEntryFor(
  open: Workspace<Held>,
  where: Where,
): { address: string; folder: string; branch: string } | null {
  // Only ever the conversation actually named. Left out, `conversationAt` hands
  // back whichever is in front — and one of the two callers deletes what it is
  // given, so a call that forgot to say which would delete somebody's work.
  if (where.conversation === undefined) return null;
  const found = conversationAt(open.held, where);
  if (found === null) return null;
  // `found.path` is the address the checkout was filed under. Not
  // `held.conversation`: that is null until the conversation's first write and
  // a transcript path afterwards, so it matches the key exactly never.
  const one = open.held.checkouts.get(found.path);
  return one === undefined ? null : { address: found.path, ...one };
}


/**
 * The child project a call names, in a folder that holds several.
 *
 * Matched against what was actually found on disk rather than joined onto the
 * folder, so a name off the wire can only ever be one of the projects already
 * there — there is no path arithmetic here to get wrong.
 */
function childRepoFor(open: Workspace<Held>, where: Where): DetectedRepo | null {
  return childNamed(open.held.childRepos, where.repo);
}

/**
 * The folder the registry already knows a conversation works in.
 *
 * Read out of the index in memory so a sync caller need not wait for it, and
 * null before it has been read at all. Only ever a workspace of the project the
 * call names: a conversation of another project must not pull this answer into
 * a folder the call never mentioned.
 */
function recordedFolderNow(open: Workspace<Held>, where: Where): string | null {
  if (where.conversation === undefined || !workspaceIndexLoaded) return null;
  const record = workspaceForConversation(workspaceIndex, where.conversation);
  if (record === null) return null;
  if (record.state === 'deleted' || record.state === 'deleting') return null;
  const project = projectAtPath(workspaceIndex, canonical(open.path));
  return project !== null && project.projectId === record.projectId ? record.cwd : null;
}

/** The folder a call means, in the order it means them: a conversation's own
 *  copy, one of the projects inside a folder that holds several, the folder the
 *  registry wrote down for the conversation, then the folder itself.
 *
 * The registry is the part that stops a call about a conversation nobody has
 * open — put down, evicted, or asked about before it was resumed — from being
 * answered with whichever folder happens to be in front. */
function folderFor(open: Workspace<Held>, where: Where): string {
  return (
    checkoutEntryFor(open, where)?.folder ??
    childRepoFor(open, where)?.path ??
    recordedFolderNow(open, where) ??
    open.path
  );
}

/** The saved work behind that folder. A child project's is opened the first
 *  time it is asked for and kept, so its versions are its own. */
async function timelineFor(open: Workspace<Held>, where: Where): Promise<Timeline | null> {
  const entry = checkoutEntryFor(open, where);
  if (entry !== null) return Timeline.open(entry.folder);
  const child = childRepoFor(open, where);
  if (child === null) return open.held.timeline;
  // The promise, not the timeline: two calls arriving together would otherwise
  // both open one, and the second would replace the first.
  const already = open.held.childTimelines.get(child.path);
  if (already !== undefined) return already;
  const made = Timeline.open(child.path).catch((cause: unknown) => {
    open.held.childTimelines.delete(child.path);
    throw cause;
  });
  open.held.childTimelines.set(child.path, made);
  return made;
}

/** Where a project's conversation checkouts live — outside the project, like a
 *  copy, so nothing the worktree writes ever appears in the folder the person
 *  is looking at. Keyed by the project's own path so repos never collide. */
/* ------------------------------------------------- servers left running -- */

/** Where the note of what this app started is kept. Outside every project, like
 *  everything else of ours. */
function serversNoted(): string {
  return join(app.getPath('userData'), 'servers-running.json');
}

/** What the note says right now. Unreadable or absent is an empty list: a note
 *  we cannot read is not a licence to end anything. */
function readNotedServers(): NotedServer[] {
  try {
    const raw = JSON.parse(readFileSync(serversNoted(), 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((one) => {
      if (typeof one !== 'object' || one === null) return [];
      const row = one as { pid?: unknown; command?: unknown };
      if (typeof row.pid !== 'number' || !Number.isInteger(row.pid) || row.pid <= 0) return [];
      if (typeof row.command !== 'string' || row.command.trim() === '') return [];
      return [{ pid: row.pid, command: row.command }];
    });
  } catch {
    return [];
  }
}

function writeNotedServers(all: readonly NotedServer[]): void {
  try {
    writeAtomicallySync(serversNoted(), JSON.stringify(all));
  } catch {
    // A note we cannot write costs a port after a crash, which is worth far
    // less than the turn this would otherwise interrupt.
  }
}

/** Told by the register when a server starts and when it ends. */
const noteServers = {
  began: (pid: number, command: string): void => {
    const all = readNotedServers().filter((one) => one.pid !== pid);
    writeNotedServers([...all, { pid, command }]);
  },
  ended: (pid: number): void => {
    writeNotedServers(readNotedServers().filter((one) => one.pid !== pid));
  },
};

/**
 * End servers a copy of the app left holding a port.
 *
 * A helper can be recognised by its own filename; a server is whatever somebody
 * asked to be started, so it has to have been written down at the time. The
 * number alone is not enough to act on — the machine may have handed it to
 * somebody else since — so the command has to still match too.
 */
async function endStrayServers(): Promise<number> {
  const noted = readNotedServers();
  if (noted.length === 0) return 0;
  const stray = whichServersAreStray(noted, await listRunningPrograms());
  const ended = new Set(stray);
  for (const pid of stray) endTree(pid);
  // Only the ones ended. Clearing the whole note would forget a server started
  // by this copy of the app while the machine was being asked what is running.
  writeNotedServers(readNotedServers().filter((one) => !ended.has(one.pid)));
  return stray.length;
}

/**
 * Where this project's conversation checkouts live.
 *
 * Flattening every awkward character to a dash maps `/x/a-b`, `/x/a.b` and
 * `/x/a b` onto one folder, so two projects could share a root and one
 * conversation's checkout could land on another's. The shared derivation adds a
 * digest of the real path, which breaks the tie.
 *
 * A folder already there under the old name is still the one used: renaming it
 * would orphan work somebody has not taken in, which is the one thing this must
 * never do.
 */
function worktreesFolder(project: string): string {
  const base = join(app.getPath('userData'), 'worktrees');
  const before = join(base, project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-'));
  if (existsSync(before)) return before;
  return copiesFolder(app.getPath('userData'), 'worktrees', project);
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
async function projectIdFor(path: string): Promise<string> {
  const index = await loadWorkspaceIndex();
  const ensured = ensureProject(index, path);
  if (ensured.made) {
    workspaceIndex = ensured.index;
    await saveWorkspaceIndex();
  }
  return ensured.project.projectId;
}

/** Carry a copy's own writing out before the copy is given back, and say where
 *  it went.
 *
 * Those files are in no save and no version, so this is the only copy of them —
 * and the folders holding them are named out loud, because the new root is not
 * where an earlier version put them and a path is the only way to the files.
 */
function keepAside(project: string, projectId: string, whose: string): Rescue {
  const where: Rescued = { base: app.getPath('userData'), project, projectId };
  const rescue = writesAside(where, whose);
  return async (folder, files) => {
    if (!(await rescue(folder, files))) return false;
    const kept = await rescuedCopies(where, whose);
    log.line('info', 'writing set aside', { project, whose, files: files.length, kept });
    send(project, { type: 'notice', what: rescueWords.setAside(kept) });
    return true;
  };
}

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
async function conversationsInProject(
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
 * Write down where the conversations saved before the registry were working.
 *
 * Once, under a lock, with the legacy files copied aside first. It never moves,
 * renames or deletes anything: it reads what earlier versions wrote, asks the
 * disk what is actually there, and records the answer. A run that is
 * interrupted resumes from its own marker, and a profile that has already been
 * migrated is not asked twice.
 */
async function migrateWorkspacesOnce(): Promise<void> {
  const dir = app.getPath('userData');
  const markerFile = join(dir, MARKER_FILE);
  const already = await readFile(markerFile, 'utf8').catch(() => null);
  if (already !== null && readMarker(already) !== null) return;
  await runWorkspaceMigration();
}

/**
 * The move itself, for a profile that has not been through it or somebody who
 * asked for the check again.
 *
 * Safe to run twice: what it writes is decided by what is on the disk rather
 * than by what it did last time, and a copy is never written over one that is
 * already there. Running it on a migrated profile therefore re-reads the same
 * folders and reports the same counts.
 */
async function runWorkspaceMigration(): Promise<void> {
  const dir = app.getPath('userData');
  const markerFile = join(dir, MARKER_FILE);
  const lock = join(dir, LOCK_FILE);
  const ownerFile = join(lock, 'owner.json');
  // A move that already happened keeps the moment it happened. Asking for the
  // check again re-reads the same folders; it does not make the move newer.
  const before = await readFile(markerFile, 'utf8').catch(() => null);
  const wasAt = before === null ? null : readMarker(before)?.completedAt ?? null;
  // Somebody else is doing it, or did it a moment ago. A second writer here
  // would decide the same ids and fight over the same file.
  const mine = await ownWorkspaceMigrationLock(lock, ownerFile);
  if (!mine) return;
  try {
    const index = await loadWorkspaceIndex();
    // A newer app's profile is not this build's to migrate: the run would write
    // a marker and an index over something it cannot read.
    if (workspaceIndexTooNew) return;
    const remembered = await rememberedProjects().catch(() => []);
    const projects = await Promise.all(
      remembered.map(async (one) => {
        const checkoutFile = checkoutIndexFile(one.path);
        const raw = await readFile(checkoutFile, 'utf8').catch(() => null);
        let checkouts: unknown;
        if (raw !== null) {
          try {
            checkouts = JSON.parse(raw) as unknown;
          } catch {
            // Keep the unreadable source in the manifest as a quarantined
            // non-map rather than aborting every other project's migration.
            checkouts = { __unreadable_source__: raw };
          }
        }
        return {
          path: one.path,
          checkoutFile,
          // The whole file, not the filtered map: a row whose folder is outside
          // the managed root is exactly what has to be seen and marked, not
          // quietly dropped on the way in.
          ...(raw === null ? {} : { checkouts }),
          managedRoot: worktreesFolder(one.path),
        };
      }),
    );
    const manifest = discover({
      projects,
      recentsFile: join(dir, 'projects.json'),
      exists: (path: string) => existsSync(path),
    });
    const migrationOptions = {
      probe: {
        exists: async (path: string) => existsSync(path),
        isRepo: async (path: string) =>
          (await gitRun(path, ['rev-parse', '--is-inside-work-tree']).catch(() => null))?.code === 0,
        branchOf: async (path: string) => {
          const named = await gitRun(path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
          const branch = (named?.out ?? '').trim();
          return named?.code === 0 && branch !== '' && branch !== 'HEAD' ? branch : null;
        },
        worktreeList: async (repo: string) => {
          const listed = await gitRun(repo, ['worktree', 'list', '--porcelain']).catch(() => null);
          return (listed?.out ?? '')
            .split('\n')
            .filter((line) => line.startsWith('worktree '))
            .map((line) => line.slice('worktree '.length).trim())
            .filter((one) => one !== '');
        },
      },
      now: Date.now(),
      indexFile: workspaceIndexFile(),
    };
    // Discovery can take a while (git probes and legacy reads). If a normal
    // operation changes the registry during that time, never assign the
    // migration result computed from the old object over it. Rebase the pure
    // migration decision on the latest in-memory index; after three changes we
    // leave the index untouched and let the next explicit check retry.
    let migrationBase = index;
    let run = await commit(manifest, { ...migrationOptions, index: migrationBase });
    for (let attempt = 0; workspaceIndex !== migrationBase && attempt < 3; attempt += 1) {
      migrationBase = workspaceIndex;
      run = await commit(manifest, { ...migrationOptions, index: migrationBase });
    }
    if (workspaceIndex !== migrationBase) {
      log.line('warn', 'workspace migration deferred after concurrent registry updates');
      return;
    }
    // The copies first: a migration that rewrote the index and then failed to
    // keep the old files would have nothing to go back to. Exclusive, so a
    // check run after this one cannot replace the pre-migration state it kept
    // with the migrated one.
    const kept: string[] = [];
    for (const one of run.backups) {
      await copyFile(one.path, one.backup, constants.COPYFILE_EXCL).catch(() => undefined);
      // A copy that was already there is the one from the first run, and it is
      // still the way back, so a second run reports it too. The source path is
      // what is written down: the copy is that path with `.bak` after it.
      if (existsSync(one.backup)) kept.push(one.path);
    }
    // Backup I/O above yields to normal registry operations too. Re-check
    // immediately before the synchronous assignment, and rebase once more if
    // needed; otherwise a view/conversation saved during a slow copy could be
    // overwritten even though the earlier check saw a stable index.
    for (let attempt = 0; workspaceIndex !== migrationBase && attempt < 3; attempt += 1) {
      migrationBase = workspaceIndex;
      run = await commit(manifest, { ...migrationOptions, index: migrationBase });
    }
    if (workspaceIndex !== migrationBase) {
      log.line('warn', 'workspace migration deferred after concurrent registry updates');
      return;
    }
    workspaceIndex = run.index;
    await saveWorkspaceIndex();
    await writeAtomically(
      markerFile,
      `${JSON.stringify(
        {
          ...run.marker,
          completedAt: wasAt ?? run.marker.completedAt,
          unlinked: run.unlinked,
          quarantined: run.quarantined,
          // What was really kept, which is not the same list as what was about
          // to be: a copy already there is the one from the first run.
          backups: kept,
        },
        null,
        2,
      )}\n`,
    );
    log.line('info', 'workspaces migrated', {
      sources: run.marker.sources,
      verdicts: run.marker.verdicts,
      unlinked: run.unlinked.length,
      quarantined: run.quarantined.length,
      collisions: run.collisions.length,
    });
  } finally {
    await rm(lock, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Claim the migration directory, recovering only a lock whose owner is dead.
 * A process can be killed between mkdir and writing owner.json, so an old
 * owner-less directory is recoverable by age; an active owner is never removed
 * merely because the migration is taking a while. */
async function ownWorkspaceMigrationLock(lock: string, ownerFile: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await mkdir(lock, { recursive: false });
      try {
        await writeFile(ownerFile, `${JSON.stringify({ pid: process.pid, startedAt: Date.now() })}\n`, { encoding: 'utf8', flag: 'wx' });
      } catch {
        await rm(lock, { recursive: true, force: true }).catch(() => undefined);
        return false;
      }
      return true;
    } catch {
      if (attempt !== 0) return false;
      const owner = await readFile(ownerFile, 'utf8').catch(() => null);
      let recover = false;
      let ownerAlive = false;
      if (owner !== null) {
        try {
          const parsed = JSON.parse(owner) as { pid?: unknown };
          const pid = typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null;
          if (pid === process.pid) {
            ownerAlive = true;
          } else if (pid !== null) {
            try {
              process.kill(pid, 0);
              ownerAlive = true;
            } catch (cause) {
              // ESRCH means the owner died. EPERM means it is alive but this
              // process cannot signal it, so retaining the lock is safer.
              recover = typeof cause === 'object' && cause !== null && 'code' in cause
                ? cause.code === 'ESRCH'
                : false;
              ownerAlive = !recover;
            }
          }
        } catch {
          // A killed writer may leave a partial owner file. Age is the safe
          // fallback for that case, just as it is for an owner-less lock.
        }
      }
      if (!recover && !ownerAlive) {
        const details = await stat(lock).catch(() => null);
        recover = details !== null && staleMigrationLock(details.mtimeMs, Date.now(), MIGRATION_LOCK_STALE_MS);
      }
      if (!recover) return false;
      await rm(lock, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return false;
}

/**
 * What the move found, for the Storage page.
 *
 * The record is the whole answer except for two things it cannot know about
 * itself: whether this profile is from a newer app, and how many of the copies
 * it names are still there. Both are asked here rather than stored twice.
 */
async function migrationNow(): Promise<MigrationNow> {
  // Reading the index is what notices a newer profile, and the page can be the
  // first thing opened in a session.
  await loadWorkspaceIndex();
  const dir = app.getPath('userData');
  const marker = await readFile(join(dir, MARKER_FILE), 'utf8').catch(() => null);
  return readoutOf({
    marker,
    newer: workspaceIndexTooNew,
    backupFolder: dir,
    keptBackups: (paths) => paths.filter((one) => existsSync(one)).length,
  });
}

/* ---------------------------------------------- which folder, written down -- */

/**
 * Where every conversation works, in one file.
 *
 * One index for the whole app rather than one per project: a conversation has to
 * be answerable about its folder before any project is open, and a workspace's
 * identity is only worth having if one writer decides it.
 */
function workspaceIndexFile(): string {
  return join(app.getPath('userData'), 'workspaces.json');
}

let workspaceIndex: WorkspaceIndex = emptyIndex();
let workspaceIndexLoaded = false;
/**
 * The profile on disk was written by a newer app than this one.
 *
 * It is read and never written: going back to an older build must not tidy a
 * newer profile away or overwrite it with less than it holds. The shell keeps
 * running without persisting the registry until the newer app is back. See
 * RELEASING.md, "Rolling back".
 */
let workspaceIndexTooNew = false;
let writingWorkspaceIndex: Promise<void> = Promise.resolve();

/**
 * Read the index once and keep it.
 *
 * A file that cannot be read is moved aside, with the reason in the log, rather
 * than replaced. What is in it is the record of where somebody's work was, and
 * deciding on their behalf what it said is worse than starting empty. A file
 * from a newer app is not moved anywhere: it is left exactly as it is.
 */
async function loadWorkspaceIndex(): Promise<WorkspaceIndex> {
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
function saveWorkspaceIndex(): Promise<void> {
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
async function rememberRepo(record: WorkspaceRecord): Promise<WorkspaceRecord> {
  const key = existsSync(record.cwd) ? await repoKeyOf(gitRunHereFor(), record.cwd) : null;
  if (key === null || key === record.repoKey) return record;
  workspaceIndex = setRepoKey(workspaceIndex, record.workspaceId, key, Date.now());
  await saveWorkspaceIndex();
  return workspaceIndex.workspaces[record.workspaceId] ?? record;
}

/** The project's own folder, written down. No git: opening a folder is not an
 *  operation on a repository, and this is what opening one does. */
async function localWorkspaceFor(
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
async function worktreeWorkspaceFor(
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
async function noteConversationWorkspace(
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
async function recordedWorkspace(conversationId: string): Promise<WorkspaceRecord | null> {
  return workspaceForConversation(await loadWorkspaceIndex(), conversationId);
}

/** The workspace a request named, when it named one. `how` carries it for a New
 *  worktree, which is the only way a chat starts somewhere other than the
 *  project's own folder. */
async function namedWorkspaceOf(how: Opening): Promise<WorkspaceRecord | null> {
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
async function noteWhereItWorks(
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
async function spreadOutAgain(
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

/**
 * Start a conversation in a workspace, as a deliberate act.
 *
 * This is the only path that makes a checkout, and it makes one because somebody
 * asked for one: named base, named folder, and the conversation the window is
 * about to show. Everything it can go wrong at is reported as a failure rather
 * than as a quiet fallback to the person's own files.
 */
async function startInNewWorktree(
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

/* -------------------------------------------------------------------------- */
/* The canvas: one flow run, driven from here                                  */
/* -------------------------------------------------------------------------- */

/** Every run this shell is driving, by flow. A stop, a continue and a resume
 *  are presses about a run that is already going, so each finds the live one
 *  rather than working it out again from a file the runner owns. */
type LiveCanvasRun = {
  project: string;
  flow: CanvasFlow;
  run: CanvasRun;
  port: RunnerPort;
  generation: number;
  driverDone: Promise<void>;
};
const liveRuns = new Map<string, LiveCanvasRun>();
const startingFlowRuns = new Map<string, number>();
/** A live run may have one driver only; Continue and a late Start response
 *  must not advance the same gate/wave twice. */
const drivingFlowRuns = new Set<string>();
let activeFlowWorktreeLanes = 0;
/** Process-wide worktree admission. A run may have more ready branches than
 * the board can hold; opens wait here and are woken when another run releases
 * a lane, rather than leaving a canvas permanently in Waiting for room. */
type FlowWorktreeWaiter = { resolve: () => void; stopped: () => boolean };
const flowWorktreeRoomWaiters = new Set<FlowWorktreeWaiter>();

function wakeFlowWorktreeRoomWaiters(force = false): void {
  if (force) {
    for (const next of flowWorktreeRoomWaiters) {
      if (!next.stopped()) continue;
      flowWorktreeRoomWaiters.delete(next);
      next.resolve();
    }
    return;
  }
  let room = Math.max(0, capsNow().board - activeFlowWorktreeLanes);
  while (room > 0 && flowWorktreeRoomWaiters.size > 0) {
    const next = flowWorktreeRoomWaiters.values().next().value as FlowWorktreeWaiter | undefined;
    if (next === undefined) break;
    flowWorktreeRoomWaiters.delete(next);
    room -= 1;
    next.resolve();
  }
}

async function reserveFlowWorktreeLane(stopped: () => boolean): Promise<void> {
  if (capsNow().board <= 0) throw new Error('No worktree capacity is available on this machine.');
  while (activeFlowWorktreeLanes >= capsNow().board) {
    if (stopped()) throw new Error('This flow has stopped.');
    await new Promise<void>((resolve) => {
      const waiter: FlowWorktreeWaiter = { resolve, stopped };
      flowWorktreeRoomWaiters.add(waiter);
    });
  }
  if (stopped()) throw new Error('This flow has stopped.');
  activeFlowWorktreeLanes += 1;
}

async function waitForFlowWorktreeRoom(stopped: () => boolean): Promise<void> {
  while (capsNow().board > 0 && activeFlowWorktreeLanes >= capsNow().board) {
    if (stopped()) return;
    await new Promise<void>((resolve) => {
      flowWorktreeRoomWaiters.add({ resolve, stopped });
    });
  }
}

function releaseFlowWorktreeLane(): void {
  activeFlowWorktreeLanes = Math.max(0, activeFlowWorktreeLanes - 1);
  wakeFlowWorktreeRoomWaiters();
}
/** Owner-qualified run keys prevent an id from one project controlling another. */
const liveRunKey = (project: string, flow: string): string => `${canonical(project)}\u0000${flow}`;
/** A deleted flow invalidates callbacks already queued by its runner. */
const invalidatedFlowRuns = new Set<string>();
/** A Stop/Delete may return the run's stopped snapshot before its driver has
 * drained. Keep the owner blocked until that driver is genuinely finished. */
const stoppingFlowRuns = new Map<string, Promise<void>>();
/** Monotonic in-process generations reject callbacks from an older execution
 * even after a later Start clears its invalidation marker. */
const flowRunGenerations = new Map<string, number>();

function nextFlowRunGeneration(key: string): number {
  const next = (flowRunGenerations.get(key) ?? 0) + 1;
  flowRunGenerations.set(key, next);
  return next;
}

function clearStartingFlowRun(key: string, generation: number): void {
  if (startingFlowRuns.get(key) === generation) startingFlowRuns.delete(key);
}

function canvasRunNote(project: string, flow: string, generation: number, run: string): string {
  return `canvas-run:${JSON.stringify([canonical(project), flow, generation, run])}`;
}

function stoppingBarrier(key: string, live: LiveCanvasRun): Promise<void> {
  const prior = stoppingFlowRuns.get(key);
  if (prior !== undefined) return prior;
  invalidatedFlowRuns.add(key);
  const barrier = live.driverDone.finally(() => {
    if (stoppingFlowRuns.get(key) === barrier) stoppingFlowRuns.delete(key);
  });
  stoppingFlowRuns.set(key, barrier);
  return barrier;
}

function driverGate(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

/**
 * Listen to one conversation's events as they are sent to the window.
 *
 * A canvas block's turn has to be counted in its own terms — what it said, how
 * many rounds, what it cost — and the only place those exist is the stream the
 * session already produces. Tapping it here rather than reading the thread back
 * afterwards means a turn that failed still reports what it managed to say.
 */
function watchSession(conversation: string, hear: (event: AgentEvent) => void): () => void {
  const mine = (at: string, event: AgentEvent): void => {
    if (at === conversation) hear(event);
  };
  streamWatchers.add(mine);
  return () => {
    streamWatchers.delete(mine);
  };
}

/** What the shell has to say here, because it is the one that decided. */
const CANVAS_WORDS = {
  noProject: 'That canvas belongs to a project that is not open.',
  noConversation: 'That lane had no conversation to send into.',
  noRoom: 'That lane could not be opened.',
  noVerdict:
    'That turn did not come back with a verdict. A review ends with a review block naming ships, needs-work or do-not-land.',
  noUrl: 'The turn finished but github did not answer with a url.',
  refusedCheck: (name: string): string =>
    `“${name}” is not something I will run on my own, so this check did not run.`,
} as const;

/** How long one of the project's own checks is given. A check that hangs must
 *  not hold a run nobody is watching for the rest of the afternoon. */
const CHECK_PATIENCE = 10 * 60_000;

/** Where a conversation is in front of a person, so a flow's review knows what
 *  the lane has changed since the run began. Filled when a lane opens. */
const laneHeads = new Map<string, string>();

/** Whether the project is on its own default branch, which is the one fact
 *  `canStart` cannot work out for itself. A pull request off the default branch
 *  is not a pull request, and the block says so. */
async function standingAt(project: string): Promise<Standing> {
  const git = await readGitStatus(project);
  if (git === null || git.branch === null) return 'default-branch';
  // The remote's own HEAD is the one answer git keeps; a project with no remote
  // falls back to the two names a first branch is given.
  const head = await gitRun(project, [
    'symbolic-ref',
    '--quiet',
    '--short',
    'refs/remotes/origin/HEAD',
  ]);
  const trunk = head.code === 0 ? (head.out ?? '').trim().replace(/^origin\//, '') : '';
  if (trunk !== '') return git.branch === trunk ? 'default-branch' : 'branch';
  return git.branch === 'main' || git.branch === 'master' ? 'default-branch' : 'branch';
}

/** One block's turn, in the terms the machine counts: what it said, how many
 *  rounds the model answered, and what those rounds cost. */
type Turned = { said: string; turns: number; spent: Money | null };

function addCanvasSpend(one: Money | null, other: Money | null): Money | null {
  if (one === null) return other;
  if (other === null || one.currency !== other.currency) return one;
  return { minor: one.minor + other.minor, currency: one.currency };
}

/**
 * Send one turn into a lane's conversation and settle when it has finished.
 *
 * The session's own stream is watched from just before the prompt to just after
 * it returns, so what counts against this block is this block's turn and not
 * whatever the conversation said earlier. `prompt` itself resolves at the
 * settle — retries, continuations and tidying included — so there is no second
 * clock to keep in step with Pi's own.
 */
async function turnInLane(
  project: string,
  lane: Lane,
  text: string,
  options: TurnOptions,
): Promise<Turned | { failure: string }> {
  const home = projectAt({ project });
  if (home === null) return { failure: CANVAS_WORDS.noProject };
  if (lane.conversationId === null) return { failure: CANVAS_WORDS.noConversation };
  const found = conversationAt(home.held, { conversation: lane.conversationId });
  if (found === null) return { failure: CANVAS_WORDS.noConversation };
  const session = found.held;

  let said = '';
  let turns = 0;
  let spent: Money | null = null;
  let failure: string | null = null;
  const hearing = watchSession(lane.conversationId, (event) => {
    if (event.type === 'message-delta') said += event.text;
    // One round of the model answering is what a card counts as a turn.
    if (event.type === 'message-end') turns += 1;
    if (event.type === 'spend') spent = addCanvasSpend(spent, event.amount);
    if (event.type === 'error') failure = event.message;
  });

  const before = session.model;
  const beforeThinking = session.thinking;
  try {
    if (options.model !== null && !(await session.useModel(options.model))) {
      return { failure: 'That model could not be brought into this conversation.' };
    }
    if (options.thinking !== null) session.setThinking(options.thinking);
    session.goAsFarAs(options.howFar);
    const attachments = await promptAttachments(app.getPath('userData'), options.attachments);
    if (attachments.missing.length > 0) {
      return { failure: `I could not find ${String(attachments.missing.length)} attachment${attachments.missing.length === 1 ? '' : 's'} for this block.` };
    }
    const papers = await paperWords(attachments.files);
    const asked = [text, papers].filter((one) => one !== '').join('\n\n');
    await session.prompt(asked, imageCards(attachments.files), {
      lookFirst: options.lookFirst,
    });
  } catch (cause) {
    return { failure: cause instanceof Error ? cause.message : CANVAS_WORDS.noConversation };
  } finally {
    hearing();
    // The model goes back, so the next block — or the person typing in this
    // conversation — gets the model it was in rather than this block's choice.
    if (options.model !== null) await session.useModel(before).catch(() => false);
    if (options.thinking !== null) session.setThinking(beforeThinking);
  }
  if (failure !== null) return { failure };
  return { said: said.trim(), turns, spent };
}

/** What a conversation is called on disk. A lane's chat is named by the shell,
 *  because nobody opened it from the window and so nobody else knows its name. */
async function nameConversation(address: string, name: string): Promise<void> {
  await loadWorkspaceIndex();
  workspaceIndex = updateConversation(workspaceIndex, address, {
    title: name,
    updatedAt: Date.now(),
  });
  await saveWorkspaceIndex();
}

/** Resolve a canvas block's content ids through the same store used by chats.
 * Documents become extracted words, while images keep their original bytes. */
async function promptAttachments(
  userData: string,
  ids: readonly string[],
): Promise<{ files: readonly PromptAttachment[]; missing: readonly string[] }> {
  const files: PromptAttachment[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const kept = await copyOf(userData, id).catch(() => null);
    if (kept === null) {
      missing.push(id);
      continue;
    }
    files.push({ kind: kept.kind, name: kept.name, mimeType: kept.mimeType, bytes: kept.bytes });
  }
  return { files, missing };
}

/**
 * The project's own checks, run.
 *
 * The same commands the "things this project always does" feature runs when a
 * job finishes — that file is the project's own list, and a checks block that
 * invented a different one would be reporting on a standard nobody wrote down.
 * A command the Guard would refuse is not run and does not pass: a check that
 * did not happen is not a check that came out clear.
 */
async function runTheChecks(folder: string): Promise<{ passed: boolean; report: string }> {
  const text = await readFile(alwaysFile(folder), 'utf8').catch(() => null);
  const wanted = alwaysFrom(text).all.whenItFinishes;
  const trouble: string[] = [];
  for (const one of wanted) {
    const command = commandFor(one, []);
    const allowed = evaluate({ id: `flow-check-${one.name}`, name: 'bash', input: { command } }, {
      projectRoot: folder,
    });
    if (allowed.kind !== 'allow') {
      trouble.push(CANVAS_WORDS.refusedCheck(one.name));
      continue;
    }
    const ran = await runLine(command, {
      folder,
      patience: CHECK_PATIENCE,
    }).catch(() => null);
    if (ran === null || ran.code !== 0) {
      const output = (ran?.said ?? '').trim();
      trouble.push(`“${one.name}”\n${output}`);
    }
  }
  // Four thousand characters, because the report lands on a card and in a
  // conversation: a failing suite's whole output is a wall nobody reads.
  return { passed: trouble.length === 0, report: trouble.join('\n\n').slice(0, 4000) };
}

/**
 * What one lane's change comes to, as the three words the machine works in.
 *
 * The verdict card in this app is drawn from a review block the model writes,
 * and the parsing for it already exists — so this asks the lane's own agent for
 * a review in one ordinary turn and reads the answer back. Nothing new judges
 * the change; the same reviewer a person would get does.
 */
async function reviewInLane(
  project: string,
  lane: Lane,
  change: string,
  options: TurnOptions,
): Promise<{ verdict: 'ships' | 'needs-work' | 'do-not-land'; line: string; turns?: number; spent?: Money | null }> {
  const folder = (await laneFolderAt(project, lane)) ?? project;
  const own = await projectChecks(folder);
  const checks = own.length > 0 ? own : usualChecks();
  const asked = [
    'Check the change below before it ships.',
    checksBrief(checks, own.length > 0),
    'Finish with a plain summary and then a fenced review block: a JSON object with the verdict ("ships", "needs-work" or "do-not-land"), one summary sentence, and the findings.',
    change === '' ? 'Nothing has changed in this lane yet.' : trimDiff(change),
  ].join('\n\n');
  const turned = await turnInLane(project, lane, asked, { ...options, lookFirst: false });
  if ('failure' in turned) return { verdict: 'needs-work', line: turned.failure };
  const parsed = parseReview(turned.said);
  if (parsed === null) return { verdict: 'needs-work', line: CANVAS_WORDS.noVerdict, turns: turned.turns, spent: turned.spent };
  return { verdict: parsed.kind, line: parsed.summary, turns: turned.turns, spent: turned.spent };
}

/**
 * The port one running flow is driven through.
 *
 * Everything in it is what the shell already has. A lane is a conversation —
 * the flow's own folder for the first, a worktree and then a conversation for
 * every other — checks are the project's own file, review is one turn and the
 * verdict parser, and a pull request is one turn and what `gh` answers after it.
 */
function runnerPortFor(
  project: string,
  flow: CanvasFlow,
  onChanged: (run: CanvasRun) => void,
  runId = `flow-${flow.id}`,
  originWorkspaceId: string | null = null,
): RunnerPort {
  const leases = new Map<string, { key: string; newlyHeld: boolean }>();
  const reserved = new Set<string>();
  const queued = new Map<string, string>();
  const stoppedLanes = new Set<string>();
  let released = false;

  async function lease(lane: Lane, folder: string): Promise<void> {
    if (released || stoppedLanes.size > 0) throw new Error('This flow has stopped.');
    const key = canonical(folder);
    const prior = leases.get(lane.id);
    if (prior !== undefined) return;
    const admission = workspaceLocks.request({
      key,
      runId,
      label: `${flow.name} · ${lane.id}`,
    });
    if (!admission.granted) {
      queued.set(lane.id, key);
      const outcome = await admission.when;
      queued.delete(lane.id);
      if (outcome !== 'granted' || released || stoppedLanes.size > 0) {
        // A queued ticket can be admitted in the same turn that Stop/Delete
        // marks this port released. In that case the lock is now ours and must
        // be handed on immediately; otherwise the next run waits forever.
        if (outcome === 'granted') workspaceLocks.release(key, runId);
        throw new Error('This flow has stopped.');
      }
      leases.set(lane.id, { key, newlyHeld: true });
      return;
    }
    leases.set(lane.id, { key, newlyHeld: admission.newlyHeld });
  }
  function changed(run: CanvasRun): void {
    onChanged(run);
  }

  async function folderOf(lane: Lane): Promise<string> {
    const home = projectAt({ project });
    if (home === null) return project;
    return folderFor(home, {
      project: home.path,
      ...(lane.conversationId === null ? {} : { conversation: lane.conversationId }),
    });
  }

  async function acquireLane(lane: Lane): Promise<Lane> {
    if (lane.conversationId === null) {
      if (lane.id !== LANE_0 && !reserved.has(lane.id)) {
        await reserveFlowWorktreeLane(() => released || stoppedLanes.size > 0);
        reserved.add(lane.id);
      }
      return lane;
    }
    const home = projectAt({ project });
    if (home === null) throw new Error(CANVAS_WORDS.noProject);
    const open = { path: home.path, held: home.held };
    const index = await loadWorkspaceIndex();
    const recorded = workspaceById(index, lane.workspaceId) ?? await recordedWorkspace(lane.conversationId);
    const local = await localWorkspaceFor(home.path);
    const target = recorded !== null && recorded.projectId === local.projectId && recorded.state !== 'deleted' && recorded.state !== 'deleting'
      ? recorded
      : null;
    if (target === null && conversationAt(open.held, { conversation: lane.conversationId }) === null) {
      throw new Error(CANVAS_WORDS.noConversation);
    }
    const folder = target?.cwd ?? folderFor(home, { conversation: lane.conversationId });
    const tookSlot = lane.id !== LANE_0 && !reserved.has(lane.id);
    if (tookSlot) {
      await reserveFlowWorktreeLane(() => released || stoppedLanes.size > 0);
      reserved.add(lane.id);
    }
    if (released || stoppedLanes.size > 0) {
      if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
      throw new Error('This flow has stopped.');
    }
    let started: Started | null = null;
    try {
      // A persisted lane is only an address. Its Pi runtime may have been
      // evicted or may not exist after relaunch, so leasing the folder alone
      // leaves the subsequent turn with no session to receive it.
      const result = await startConversation(open, openingFor(lane.conversationId));
      if (!result.ok) throw new Error(result.trouble.because);
      started = result.value;
      if (released || stoppedLanes.size > 0) throw new Error('This flow has stopped.');
      await lease(lane, folder);
      const headKey = `${project}\u0000${lane.id}`;
      if (!laneHeads.has(headKey)) laneHeads.set(headKey, (await headSha(folder)) ?? '');
      return {
        ...lane,
        conversationId: started.address,
        ...(target === null ? {} : { workspaceId: target.workspaceId, branch: target.branch }),
      };
    } catch (cause) {
      if (started !== null) {
        await started.session.stop().catch(() => undefined);
        putDown(open.held, started.address);
      }
      if (tookSlot && reserved.has(lane.id)) {
        reserved.delete(lane.id);
        releaseFlowWorktreeLane();
      }
      throw cause;
    }
  }

  return {
    async openLane(lane: Lane): Promise<Lane> {
      const home = projectAt({ project });
      if (home === null) throw new Error(CANVAS_WORDS.noProject);
      const open = { path: home.path, held: home.held };
      if (lane.conversationId !== null) {
        return acquireLane(lane);
      }
      if (lane.id === LANE_0) {
        // Start in the workspace captured at the Start press. Falling back to
        // the local workspace is only for callers without a focused chat (and
        // for old persisted runs whose lane had no workspace id).
        const local = await localWorkspaceFor(home.path);
        const index = await loadWorkspaceIndex();
        const captured = workspaceById(index, lane.workspaceId) ??
          (originWorkspaceId === null ? null : workspaceById(index, originWorkspaceId));
        const target = captured !== null && captured.projectId === local.projectId && captured.state !== 'deleted' && captured.state !== 'deleting'
          ? captured
          : local.workspace;
        const started = await startConversation(open, openingIn(target.workspaceId));
        if (!started.ok) throw new Error(started.trouble.because);
        await noteConversationWorkspace(started.value.address, target.workspaceId);
        await lease(lane, target.cwd);
        laneHeads.set(`${project}\u0000${lane.id}`, (await headSha(target.cwd)) ?? '');
        return { ...lane, workspaceId: target.workspaceId, conversationId: started.value.address, branch: target.branch };
      }
      // The same copy the New worktree press makes, by the same call, so a
      // canvas branch is an ordinary branch and lands through Review.
      if (!reserved.has(lane.id)) {
        await acquireLane(lane);
      }
      if (released || stoppedLanes.size > 0) {
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        throw new Error('This flow has stopped.');
      }
      const named = freshCheckout(open.held, open.path);
      const made = await createWorktree(gitRunHereFor(), open.path, named.name, null, {
        folder: named.folder,
      });
      if (!made.ok || made.value === null) {
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        throw new Error(made.ok ? CANVAS_WORDS.noRoom : made.because);
      }
      if (released || stoppedLanes.size > 0) {
        const dropped = await dropWorktree(gitRunHereFor(), open.path, made.value.folder).catch(() => null);
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        if (dropped?.ok !== true) throw new Error('This flow stopped before its worktree could be cleaned up.');
        throw new Error('This flow has stopped.');
      }
      let workspace: WorkspaceRecord | null = null;
      let started: Started | null = null;
      try {
        workspace = await worktreeWorkspaceFor(
          open.path,
          made.value.folder,
          made.value.branch,
          await headSha(open.path),
        );
        const result = await startConversation(open, openingIn(workspace.workspaceId));
        if (!result.ok) throw new Error(result.trouble.because);
        started = result.value;
        await noteConversationWorkspace(started.address, workspace.workspaceId);
        await lease(lane, made.value.folder);
        await nameConversation(started.address, `${flow.name} · ${made.value.branch}`);
        await rememberLineage(started.address, { from: flow.id, kind: 'flow' });
        laneHeads.set(`${project}\u0000${lane.id}`, (await headSha(made.value.folder)) ?? '');
        return { ...lane, conversationId: started.address, branch: made.value.branch };
      } catch (cause) {
        if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
        // Setup has not sent a turn yet, so the newly-created conversation can
        // be stopped and closed without discarding user work. If the physical
        // cleanup refuses, keep its registry records so recovery can reopen the
        // branch/folder instead of silently losing ownership.
        if (started !== null) {
          await started.session.stop().catch(() => undefined);
          putDown(open.held, started.address);
        }
        let dropped: Awaited<ReturnType<typeof dropWorktree>> | null = null;
        let cleanupFailure: string | null = null;
        try {
          dropped = await dropWorktree(gitRunHereFor(), open.path, made.value.folder);
        } catch (cleanup) {
          cleanupFailure = cleanup instanceof Error ? cleanup.message : String(cleanup);
        }
        if (dropped?.ok === true) {
          if (workspace !== null) {
            workspaceIndex = markDeleted(workspaceIndex, workspace.workspaceId);
            await saveWorkspaceIndex().catch(() => undefined);
          }
        }
        const original = cause instanceof Error ? cause.message : String(cause);
        if (dropped?.ok !== true) {
          throw new Error(
            `${original} Cleanup was incomplete: ${cleanupFailure ?? dropped?.because ?? 'the worktree could not be removed.'}`,
          );
        }
        throw cause;
      }
    },

    async acquireLane(lane) {
      return acquireLane(lane);
    },

    async waitForRoom() {
      const stopped = () => released || stoppedLanes.size > 0;
      await waitForFlowWorktreeRoom(stopped);
      if (stopped()) throw new Error('This flow has stopped.');
    },

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the port's shape
    async send(lane, _block, text, options): Promise<Settled> {
      const turned = await turnInLane(project, lane, text, options);
      if ('failure' in turned) return { ok: false, failure: turned.failure };
      return { ok: true, said: turned.said, turns: turned.turns, spent: turned.spent };
    },

    async checks(lane) {
      return runTheChecks(await folderOf(lane));
    },

    async review(lane, options) {
      const folder = await folderOf(lane);
      const since = laneHeads.get(`${project}\u0000${lane.id}`) ?? '';
      const working = await new ProjectHistory(folder)
        .diffFor({ kind: 'working' })
        .catch(() => '');
      // Both halves, because a lane commits as it works: since the run began,
      // rather than since the last commit in it.
      const reached = since === '' ? '' : ((await gitRun(folder, ['diff', since])).out ?? '');
      const verdict = await reviewInLane(project, lane, `${reached}\n${working}`.trim(), {
        model: options?.model ?? flow.model ?? null,
        thinking: options?.thinking ?? flow.thinking ?? null,
        lookFirst: false,
        attachments: [],
        howFar: flow.howFar,
      });
      return verdict;
    },

    async pullRequest(lane, options) {
      const branch = lane.branch;
      if (branch === null && (await standingAt(project)) === 'default-branch') {
        return { failure: 'A pull request needs a branch. Run this block in a worktree or switch the project to a branch first.' };
      }
      const asked =
        branch === null
          ? 'Open a pull request for the work in this folder with the `gh` command you already have.'
          : `Open a pull request from the branch ${branch} with the \`gh\` command you already have.`;
      const turned = await turnInLane(project, lane, asked, {
        model: options?.model ?? flow.model ?? null,
        thinking: options?.thinking ?? flow.thinking ?? null,
        lookFirst: false,
        attachments: [],
        howFar: flow.howFar,
      });
      if ('failure' in turned) return { failure: turned.failure };
      const folder = await folderOf(lane);
      const found = await ghJSON(folder, ['pr', 'view'], 'url');
      if (!found.ok) return { failure: found.because, turns: turned.turns, spent: turned.spent };
      const url = (found.value as Record<string, unknown>)['url'];
      return typeof url === 'string' && url !== ''
        ? { url, turns: turned.turns, spent: turned.spent }
        : { failure: CANVAS_WORDS.noUrl, turns: turned.turns, spent: turned.spent };
    },

    async stop(lane) {
      stoppedLanes.add(lane.id);
      // A lane can be blocked before its conversation exists, waiting for the
      // process-wide worktree slot. Wake that admission so Stop can drain the
      // driver rather than waiting for a lane that has been cancelled.
      wakeFlowWorktreeRoomWaiters(true);
      const waiting = queued.get(lane.id);
      if (waiting !== undefined) workspaceLocks.cancel(waiting, runId);
      const home = projectAt({ project });
      if (home === null || lane.conversationId === null) return;
      const found = conversationAt(home.held, { conversation: lane.conversationId });
      await found?.held.stop().catch(() => undefined);
    },

    async releaseLane(lane) {
      if (lane.id === LANE_0) return;
      if (reserved.delete(lane.id)) releaseFlowWorktreeLane();
    },

    async release() {
      if (released) return;
      released = true;
      // A lane may be waiting for the global board slot. Wake it so its
      // stopped check can observe cancellation instead of retaining a promise
      // forever after Stop/Delete.
      wakeFlowWorktreeRoomWaiters(true);
      for (const key of queued.values()) workspaceLocks.cancel(key, runId);
      queued.clear();
      for (const held of leases.values()) {
        if (held.newlyHeld) workspaceLocks.release(held.key, runId);
      }
      leases.clear();
      for (let index = 0; index < reserved.size; index += 1) releaseFlowWorktreeLane();
      reserved.clear();
    },

    changed,

    now() {
      return Date.now();
    },
  };
}

/** The folder one lane works in, which is what `canStart` and the queue's
 *  branch line both need before a run has opened anything. */
async function laneFolderAt(project: string, lane: Lane): Promise<string | null> {
  const home = projectAt({ project });
  if (home === null) return null;
  return folderFor(home, {
    project: home.path,
    ...(lane.conversationId === null ? {} : { conversation: lane.conversationId }),
  });
}

/* -------------------------------------------------------------------------- */
/* Starting, and keeping, one run                                              */
/* -------------------------------------------------------------------------- */

const RUNNING_ALREADY: Trouble = {
  what: 'This canvas is already going.',
  because: 'Stop it first if you want to start it again. Nothing of the run so far has been lost.',
  actionLabel: 'Got it',
};

const NOT_RUNNING: Trouble = {
  what: 'That canvas is not going any more.',
  because: 'It finished, or it was stopped, so there is nothing left to press about. Start it again and it will begin from the top.',
  actionLabel: 'Got it',
};

/** Write a flow back, replacing it by id and keeping the rest of the file. */
async function keepFlows(projectId: string, userData: string, flow: CanvasFlow): Promise<void> {
  await FlowFile.transact(projectId, userData, null, (held) => withFlow(held, flow));
}

/**
 * Start driving a run, and tell the window every change it makes.
 *
 * The run is registered before the first wave so a Stop pressed while a turn is
 * out finds it — that is the only moment Stop is worth pressing — and its note
 * goes on disk so a launch after a crash reports the run it cut off rather than
 * pretending it finished.
 */
async function beginRun(
  project: string,
  projectId: string,
  userData: string,
  flow: CanvasFlow,
  run: CanvasRun,
  generation: number,
  originWorkspaceId: string | null = null,
): Promise<CanvasRun> {
  const held = await FlowFile.read(projectId, userData);
  // The runs the runner already owns come from the file, never from the copy
  // the window sent: a save is a drawing, and the record of what ran is not.
  const starting = {
    ...flow,
    runs: held.find((one) => one.id === flow.id)?.runs ?? flow.runs,
    updatedAt: Date.now(),
  };
  const driver = driverGate();
  const driverDone = driver.promise;
  const port = runnerPortFor(project, starting, (moved) => {
    const key = liveRunKey(project, flow.id);
    if (invalidatedFlowRuns.has(key) || flowRunGenerations.get(key) !== generation) return;
    const live = liveRuns.get(key);
    if (live === undefined || live.generation !== generation) return;
    live.run = moved;
    // Written on every step and pushed on every step: a card that says Running
    // while the file says otherwise is a card somebody stops trusting.
    void keepFlowsOnDisk(project, projectId, userData, starting, moved, generation)
      .then(() => {
        const current = liveRuns.get(key);
        if (!invalidatedFlowRuns.has(key) && flowRunGenerations.get(key) === generation && current?.generation === generation) {
          pushFlow(project, withRunFor(starting, moved));
        }
      })
      .catch(() => {
        // A persistence failure must not become an unhandled rejection or leave
        // the UI claiming that a run is still live. Invalidate later callbacks,
        // publish a truthful terminal snapshot, and release the run's leases.
        const current = liveRuns.get(key);
        if (current === undefined || current.generation !== generation || current.run.state === 'failed') return;
        invalidatedFlowRuns.add(key);
        const was = current.run;
        const failed: CanvasRun = { ...was, state: 'failed', endedAt: Date.now() };
        current.run = failed;
        pushFlow(project, withRunFor(starting, failed));
        void (async () => {
          // A persistence failure is a run failure, but stopping the runner is
          // still required: otherwise a provider can keep sending turns after
          // the UI has already drawn Failed and leases have been released.
          const barrier = stoppingBarrier(key, current);
          const over = await stopped(starting, was, current.port);
          await barrier;
          if (liveRuns.get(key) === current) await settledRun(current, over);
        })().catch(() => undefined);
      });
  }, `flow-${run.id}`, originWorkspaceId);
  const key = liveRunKey(project, flow.id);
  liveRuns.set(key, { project, flow: starting, run, port, generation, driverDone });
  const failSetup = async (): Promise<CanvasRun> => {
    const failed: CanvasRun = { ...run, state: 'failed', endedAt: Date.now() };
    liveRuns.delete(key);
    await port.release?.().catch(() => undefined);
    await keepFlowsOnDisk(project, projectId, userData, starting, failed, generation).catch(() => undefined);
    pushFlow(project, withRunFor(starting, failed));
    await finishRun(canvasRunNote(project, flow.id, generation, run.id)).catch((cause) => {
      reportRunNoteFailure(project, flow.id, cause);
    });
    driver.resolve();
    return failed;
  };
  try {
    // Lane admission belongs to the runner's current wave. Admitting every
    // persisted lane up front can consume the board before the first wave and
    // deadlock a resumed flow with more lanes than the machine allows.
    await keepFlows(projectId, userData, withRunFor(starting, run));
    pushFlow(project, withRunFor(starting, run));
    await wroteRunNote(
      userData,
      {
        conversationId: asConversationId(canvasRunNote(project, flow.id, generation, run.id)),
        workspaceId: null,
        status: 'running',
        ownerId: runOwner(run.id),
        runtimeEpoch: null,
        writtenAt: Date.now(),
      },
      project,
    );
  } catch {
    return failSetup();
  }
  // Setup is the only phase that needs the Start reservation. Once the run
  // is admitted and its note is durable, Delete/Stop must be allowed to cancel
  // the active driver through the live-run barrier.
  clearStartingFlowRun(key, generation);
  drivingFlowRuns.add(key);
  let driven: CanvasRun;
  try {
    // The runner admits a board-sized wave; completed lanes release their
    // board slot through the port, so later waves can make progress.
    driven = await drive(starting, run, port);
  } catch {
    // A port/stream failure outside the runner's block boundary must still
    // become a terminal run. Otherwise the live map and in-flight note strand
    // a canvas as Running forever and a later Start is refused indefinitely.
    const failed: CanvasRun = {
      ...run,
      state: 'failed',
      endedAt: Date.now(),
    };
    const live = liveRuns.get(key);
    if (live !== undefined) live.run = failed;
    if (!invalidatedFlowRuns.has(key)) {
      await keepFlowsOnDisk(project, projectId, userData, starting, failed, generation).catch(() => undefined);
      pushFlow(project, withRunFor(starting, failed));
    }
    liveRuns.delete(key);
    await port.release?.().catch(() => undefined);
    await finishRun(canvasRunNote(project, flow.id, generation, run.id)).catch((cause) => {
      reportRunNoteFailure(project, flow.id, cause);
    });
    driver.resolve();
    return failed;
  } finally {
    drivingFlowRuns.delete(key);
  }
  const live = liveRuns.get(key);
  if (live !== undefined) live.run = driven;
  /* Pushed once more, from the run the machine came back with. Every tick has
     already pushed its own step, and the window folds them in order — but the
     last one is the one that says `done`, and a run must not be left on screen
     saying it is working when the file says it finished. */
  if (!invalidatedFlowRuns.has(key)) pushFlow(project, withRunFor(starting, driven));
  if (live !== undefined) {
    const answer = await settledRun(live, driven);
    driver.resolve();
    return answer;
  }
  await finishRun(canvasRunNote(project, flow.id, generation, run.id)).catch((cause) => {
    reportRunNoteFailure(project, flow.id, cause);
  });
  driver.resolve();
  return driven;
}

/** The flow with one run on it, written down and pushed. */
function withRunFor(flow: CanvasFlow, run: CanvasRun): CanvasFlow {
  return { ...withRun(flow, run), updatedAt: Date.now() };
}

/** A run's latest state, into the flow's own file. Read fresh each time, because
 *  the drawings and the runs live in one document and the window may have
 *  written a drawing in between. */
async function keepFlowsOnDisk(
  project: string,
  projectId: string,
  userData: string,
  flow: CanvasFlow,
  run: CanvasRun,
  generation: number,
): Promise<void> {
  await FlowFile.transact(projectId, userData, null, (held) => {
    const key = liveRunKey(project, flow.id);
    if (invalidatedFlowRuns.has(key) || flowRunGenerations.get(key) !== generation) return held;
    const known = held.find((one) => one.id === flow.id);
    if (known === undefined) return held;
    return withFlow(held, withRunFor(known, run));
  });
}

/** Persist a terminal Stop snapshot after its generation has been invalidated.
 * Ordinary callbacks are blocked once stopping starts, but Stop still needs a
 * durable stopped record rather than letting recovery reinterpret it as stale
 * running work. */
async function keepStoppedOnDisk(
  project: string,
  projectId: string,
  userData: string,
  flow: CanvasFlow,
  run: CanvasRun,
  generation: number,
): Promise<void> {
  await FlowFile.transact(projectId, userData, null, (held) => {
    const key = liveRunKey(project, flow.id);
    if (flowRunGenerations.get(key) !== generation) return held;
    const known = held.find((one) => one.id === flow.id);
    return known === undefined ? held : withFlow(held, withRunFor(known, run));
  });
}

/** Everything a press has to say once a drive has come back. */
async function settledRun(
  live: LiveCanvasRun,
  run: CanvasRun,
): Promise<CanvasRun> {
  live.run = run;
  if (run.state === 'running' || run.state === 'needs-you') return run;
  const key = liveRunKey(live.project, live.flow.id);
  liveRuns.delete(key);
  drivingFlowRuns.delete(key);
  await live.port.release?.().catch(() => undefined);
  await finishRun(canvasRunNote(live.project, live.flow.id, live.generation, live.run.id)).catch((cause) => {
    reportRunNoteFailure(live.project, live.flow.id, cause);
  });
  return run;
}

/** A run that has ended: its note comes off disk, so the next launch reports
 *  nothing about a run that finished. */
async function finishRun(noteId: string): Promise<void> {
  await tookRunNoteAway(app.getPath('userData'), noteId);
}

function reportRunNoteFailure(project: string, flow: string, cause: unknown): void {
  log.line('warn', 'could not clear canvas run note', {
    project,
    flow,
    cause: cause instanceof Error ? cause.message : String(cause),
  });
}

/** Every run change, to the window. One place, so the push and the file never
 *  disagree about what happened. */
function pushFlow(project: string, flow: CanvasFlow): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.flowChanged, { project, flow });
}

/** The commit a checkout is being made from, written down so the copy can say
 *  what it started at even after the branch has moved on. */
async function headSha(folder: string): Promise<string | null> {
  const found = await gitRun(folder, ['rev-parse', 'HEAD']).catch(() => null);
  const sha = found?.code === 0 ? (found.out ?? '').trim() : '';
  return sha === '' ? null : sha;
}

/**
 * What a project carries into a checkout, and what one would still need.
 *
 * Read from disk every time rather than cached: the ticks are a person's and
 * can be changed in the flow, and the gitignored files change whenever somebody
 * edits `.gitignore`.
 */
async function setupHereOf(project: string): Promise<SetupHere> {
  const chosen = setupFilesIn(await readSetupChoices(app.getPath('userData')), project);
  return {
    candidates: await seedingCandidates(gitRunHereFor(), project, chosen),
    plan: await installPlanAt(project),
  };
}

/** How far the install in each checkout has got, as this run knows it.
 *
 * In memory, deliberately: an install is a fact about a folder, and a "done"
 * read back from a file written before somebody emptied `node_modules` is worse
 * than not knowing. A fresh launch says "not yet", which is the cautious answer
 * and the one that gets checked again. */
const installs = new Map<string, Dependencies>();

function dependenciesIn(folder: string): Dependencies {
  return installs.get(canonical(folder)) ?? dependenciesNotStarted;
}

/** What installing runs, said in the shell's own terms: the same helper runner
 *  everything else goes through, and no credentials in what it says back. */
const runInstall: RunCommand = async (command, args, options) => {
  const ran = await runHelper(command, args, {
    folder: options.folder,
    ...(options.patience === undefined ? {} : { patience: options.patience }),
  });
  return { code: ran.code, said: ran.said };
};

/**
 * What a New worktree would do here, read and not done.
 *
 * The folder it would use, the commit it would start from, and the files that
 * are changed here and would not come with it — a copy starts from a commit,
 * and somebody deciding whether to make one deserves to know that before it
 * exists rather than after.
 */
async function planForNewWorktree(
  open: { path: string; held: Held },
): Promise<WorktreePlan> {
  const run = gitRunHereFor();
  // What the copy would be given and what it would still need, read even when
  // the copy cannot be made: it is the same answer either way, and it costs one
  // git command that the folder listing already paid for.
  const setup = await setupHereOf(open.path);
  const empty: Pick<WorktreePlan, 'folder' | 'baseBranch' | 'baseSha' | 'leftBehind'> = {
    folder: '',
    baseBranch: null,
    baseSha: null,
    leftBehind: [],
  };
  const inside = await run(['rev-parse', '--is-inside-work-tree'], { cwd: open.path }).catch(
    () => null,
  );
  if (inside === null || inside.code !== 0) {
    return { ...empty, setup, possible: false, because: worktreeWords.notRepo };
  }
  const sha = await headSha(open.path);
  if (sha === null) {
    return {
      ...empty,
      setup,
      possible: false,
      because: 'This repository has nothing committed yet, so a copy would have nowhere to start from.',
    };
  }
  const named = await gitRun(open.path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
  const branch = (named?.out ?? '').trim();
  const status = await gitRun(open.path, ['status', '--porcelain']).catch(() => null);
  const leftBehind = (status?.out ?? '')
    .split('\n')
    .map((line) => line.slice(3).trim())
    .filter((one) => one !== '')
    .slice(0, 50);
  return {
    possible: true,
    because: null,
    folder: freshCheckoutName(open.held, open.path),
    baseBranch: branch === '' || branch === 'HEAD' ? null : branch,
    baseSha: sha,
    leftBehind,
    setup,
  };
}

/** The folder a new checkout would get, without spending the counter that
 *  names it: a plan is not a decision. */
function freshCheckoutName(held: Held, project: string): string {
  const chosen = nextCheckoutName(
    held.checkoutsMade,
    (name) => existsSync(join(worktreesFolder(project), name)),
  );
  return join(worktreesFolder(project), chosen.name);
}

/** The first thing a person asked, from the transcript. Null when the
 *  transcript has no words of theirs in it yet. */
function firstThingAsked(history: readonly AgentEvent[]): string | null {
  for (const one of history) {
    if (one.type === 'user-said' && one.text.trim() !== '') return one.text;
  }
  return null;
}

/** The last thing the agent said: where the conversation had got to. */
function lastThingSaid(history: readonly AgentEvent[]): string | null {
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

/** Write down where a conversation came from. A link, never a copy. */
async function rememberLineage(
  address: string,
  lineage: { from: string; kind: 'continue' | 'fork' | 'flow' },
): Promise<void> {
  await loadWorkspaceIndex();
  // One id, because a conversation has one: the record is keyed by it, and the
  // transcript is an attribute of it rather than a second name for it.
  workspaceIndex = updateConversation(workspaceIndex, address, { lineage });
  await saveWorkspaceIndex();
}

/** A conversation just started, in the shape the window opens one. */
function openedFrom(open: { path: string; name: string; held: Held }, started: Started): OpenedProject {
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

/* ------------------------------------------------ checkouts left behind -- */

/**
 * Who is working in a folder right now, as the sweep asks it.
 *
 * Two facts, and they cover different moments. A conversation open in a
 * checkout of its own is somebody about to write there, and that is the folder
 * the copy is spread out in — the front conversation works in the project
 * folder itself, which is never under the sweep's root. A lease is a run
 * writing this minute, which is the one that matters when somebody presses
 * Clear mid-turn: a run takes its folder for its whole length, every tool and
 * the pause for an answer included.
 *
 * A run the app died in the middle of is not one of these, and deliberately so:
 * by the time a launch sweeps, that run is over — its note was read and
 * answered on the way up — so nothing is in flight and no folder is anybody's.
 * A turn nobody is waiting for is not restarted, and its folder is an ordinary
 * stray on the same clock as every other.
 *
 * The name is what a person recognises, in the order they would recognise it:
 * what the conversation is called, then the branch it is on without our prefix.
 * The shelf falls back to the conversation's own id, which is opaque, so that is
 * never used — a folder left behind under an id is one nobody can account for.
 *
 * Read at each question rather than once, because the window opens the last
 * project while this launch is still sweeping: a list taken before that would
 * call a folder somebody has just started working in an abandoned one.
 */
async function liveWriters(): Promise<Live> {
  const open: LiveWriter[] = [];
  for (const one of workspaces.open) {
    for (const [address, checkout] of one.held.checkouts) {
      const named = one.held.sessions.find(address)?.name ?? '';
      const said = named === address ? '' : named.trim();
      open.push({
        folder: checkout.folder,
        who: said === '' ? checkout.branch.replace(/^graphe\//, '') : said,
      });
    }
  }
  return writingIn({ leases: workspaceLocks, open });
}

/** Every checkout left spread out on disk when the app last went away. What a
 *  conversation owns is its branch, and the index keeps that, so one somebody
 *  returns to is spread out again. A folder holding work, and one somebody is
 *  writing in this minute, are both left alone. */
async function sweepStrayCheckouts(): Promise<number> {
  const projects = await rememberedProjects().catch(() => []);
  let given = 0;
  for (const project of projects) {
    const root = worktreesFolder(project.path);
    if (!existsSync(root)) continue;
    // The project itself is gone. Nothing here can be opened again and there is
    // no repository left to ask about it, so the folder is all there is to give
    // back — unless another project answers to the same folder, in which case
    // what is in it is still somebody's.
    if (!existsSync(project.path)) {
      const alsoHere = projects.some(
        (other) => other.path !== project.path && worktreesFolder(other.path) === root,
      );
      if (!alsoHere) await rm(root, { recursive: true, force: true }).catch(() => undefined);
      continue;
    }
    const found = await readdir(root, { withFileTypes: true }).catch(() => []);
    const folders = found.filter((one) => one.isDirectory()).map((one) => join(root, one.name));
    if (folders.length === 0) continue;
    const projectId = await projectIdFor(project.path);
    const live = await liveWriters();
    const released = await sweepCheckouts(gitRunHereFor(), project.path, folders, {
      // Never a folder somebody is writing in, whatever its age: a run holds
      // its folder from the first tool to the last, and what it has written is
      // in no save and no version.
      inUse: (folder) => live.who(folder) !== null,
      rescue: (folder, files) => keepAside(project.path, projectId, basename(folder))(folder, files),
      /* A copy whose branch already landed and that nothing has touched in a
         fortnight is what a gigabyte of `node_modules` is sitting in. Never
         one holding work, which `sweepCheckouts` checks first. */
      settledAfter: {
        days: SETTLED_DAYS,
        base: 'HEAD',
        touched: async (folder) => (await stat(folder).catch(() => null))?.mtimeMs ?? null,
      },
    }).catch(() => []);
    given += released.length;
  }
  return given;
}

/** The address→checkout ownership survives an app restart. Without this, the
 * transcript comes back but its isolated files become an anonymous folder and
 * the resumed agent starts changing the main project instead. One file per
 * project avoids cross-project write races. */
function checkoutIndexFile(project: string): string {
  const key = createHash('sha256').update(resolve(project)).digest('hex');
  return join(app.getPath('userData'), 'conversation-checkouts', `${key}.json`);
}

async function readCheckouts(project: string): Promise<Map<string, Checkout>> {
  try {
    const parsed = JSON.parse(await readFile(checkoutIndexFile(project), 'utf8')) as unknown;
    const root = `${resolve(worktreesFolder(project))}${sep}`;
    // A folder not on disk is a checkout put away, not a lost one. Dropping it
    // here would hand the conversation a fresh branch and orphan its work.
    return readCheckoutIndex(parsed, (folder) => resolve(folder).startsWith(root));
  } catch {
    return new Map();
  }
}

async function saveCheckouts(project: string, held: Held): Promise<void> {
  const file = checkoutIndexFile(project);
  await mkdir(dirname(file), { recursive: true });
  const rows = Object.fromEntries([...held.checkouts]);
  // Beside it and moved into place: a half-written index orphans every
  // checkout of the project, and there is nothing left that knows where the
  // work was.
  await writeAtomically(file, JSON.stringify(rows));
}

/** Put a conversation's checkout away, and remember where it went. Quiet: a
 *  checkout still holding work simply stays. */
async function putAwayCheckoutAt(project: string, held: Held, address: string): Promise<void> {
  const one = held.checkouts.get(address);
  if (one === undefined || !existsSync(one.folder)) return;
  const away = await putAwayWorktree(gitRunHereFor(), project, one.folder, {
    rescue: keepAside(project, await projectIdFor(project), basename(one.folder)),
  }).catch(() => ({ put: false }));
  if (!away.put) return;
  await saveCheckouts(project, held).catch(() => undefined);
}

/** Spread a checkout back out if it was put away. Null when its work is gone,
 *  so the caller can start the conversation somewhere rather than not at all. */
async function reopenCheckout(
  project: string,
  one: Checkout,
): Promise<Checkout | null> {
  if (existsSync(one.folder)) return one;
  const back = await reopenWorktree(gitRunHereFor(), project, one.branch, one.folder).catch(
    () => null,
  );
  return back !== null && back.ok ? one : null;
}

/**
 * Keep the durable checkout row on the branch the agent actually selected.
 *
 * Branches can be changed by the panel or by `git switch` in the agent's shell.
 * The row is what recreates a put-away checkout, so stale metadata is not merely
 * stale UI: it would reopen the conversation on the wrong work.
 */
async function syncCheckoutBranch(project: string, held: Held, address: string): Promise<void> {
  const one = held.checkouts.get(address);
  if (one === undefined || !existsSync(one.folder)) return;
  const found = await gitRun(one.folder, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
  const branch = found?.code === 0 ? (found.out ?? '').trim() : '';
  if (branch === '' || branch === 'HEAD' || branch === one.branch) return;
  one.branch = branch;
  await saveCheckouts(project, held).catch(() => undefined);
}

/* ------------------------------------------- every copy, as a card each      */

/** The commit a copy's branch and the project last had in common. Asked of the
 *  branch rather than the folder, so a copy already given back still counts. */
async function baseOfBranch(repo: string, branch: string): Promise<string | null> {
  const { code, out } = await gitRun(repo, ['merge-base', branch, 'HEAD']);
  const found = (out ?? '').trim();
  return code === 0 && found !== '' ? found : null;
}

type CopyTally = { changed: number; added: number; removed: number };

const NOTHING_TALLIED: CopyTally = { changed: 0, added: 0, removed: 0 };

function tallyOf(files: readonly FileTally[]): CopyTally {
  return files.reduce<CopyTally>(
    (sum, one) => ({
      changed: sum.changed + 1,
      added: sum.added + one.added,
      removed: sum.removed + one.removed,
    }),
    NOTHING_TALLIED,
  );
}

/** What a copy whose folder has been given back is holding. The branch is all
 *  that is left of it, so the branch is what gets counted. */
async function tallyOnBranch(repo: string, base: string, branch: string): Promise<CopyTally> {
  const counted = await gitRun(repo, ['diff', '--numstat', '--no-renames', base, branch]);
  if (counted.code !== 0) return NOTHING_TALLIED;
  const rows = (counted.out ?? '').split('\n').filter((line) => line.trim() !== '');
  return { changed: rows.length, ...parseNumstat(counted.out ?? '') };
}

/** Whether this copy's branch has already arrived in the line the project is
 *  on. A branch that has committed nothing of its own sits exactly where it
 *  started, and reading that as landed hides a copy somebody is working in. */
async function alreadyLanded(repo: string, branch: string, base: string | null): Promise<boolean> {
  if (base === null) return false;
  const tip = await gitRun(repo, ['rev-parse', branch]);
  if (tip.code !== 0 || (tip.out ?? '').trim() === base) return false;
  const { code } = await gitRun(repo, ['merge-base', '--is-ancestor', branch, 'HEAD']);
  return code === 0;
}

/** When this copy last moved: the newest of what its branch carries and what
 *  its folder was last written in. Zero where git can say neither. */
async function lastMoved(repo: string, branch: string, folder: string | null): Promise<number> {
  const tip = await gitRun(repo, ['log', '-1', '--format=%ct', branch]);
  const at = tip.code === 0 ? Number.parseInt((tip.out ?? '').trim(), 10) * 1000 : 0;
  const written = folder === null ? 0 : ((await stat(folder).catch(() => null))?.mtimeMs ?? 0);
  return Math.max(Number.isFinite(at) ? at : 0, written);
}

/**
 * Every conversation with a copy of this project, as the facts one card is made
 * of. The cards themselves are `cardsFrom`, in the window, where the ordering
 * and the words live.
 *
 * A copy that has been given back is still a card. Its work is on its branch,
 * and leaving it out is how somebody decides a conversation's work has gone.
 */
async function copiesOfProject(open: Workspace<Held>): Promise<readonly WorkspaceFacts[]> {
  const repo = open.path;
  const git = await readGitStatus(repo);
  const on = git?.branch ?? 'the project';
  const facts: WorkspaceFacts[] = [];
  for (const [address, one] of open.held.checkouts) {
    const here = existsSync(one.folder);
    const base = await baseOfBranch(repo, one.branch);
    const tally =
      base === null
        ? NOTHING_TALLIED
        : here
          ? tallyOf(await talliesFor(one.folder, base))
          : await tallyOnBranch(repo, base, one.branch);
    const session = open.held.sessions.find(address);
    facts.push({
      address,
      title: session?.name ?? '',
      branch: one.branch,
      base: on,
      changed: tally.changed,
      added: tally.added,
      removed: tally.removed,
      lastAt: await lastMoved(repo, one.branch, here ? one.folder : null),
      cost: null,
      run: askingSomebody.has(keyOf(repo, address))
        ? 'asking'
        : session?.held.working === true
          ? 'running'
          : 'settled',
      landed: await alreadyLanded(repo, one.branch, base),
      away: !here,
      holdsWork: here && (await holdsWork(gitRunHereFor(), one.folder)),
    });
  }
  return facts;
}


/* -------------------------------------------------------------------------- */
/* Work waiting to be looked at                                                */
/* -------------------------------------------------------------------------- */

/** Where a project's review queue is written down. One file per project, hashed
 *  the same way the checkout index is, so two projects sharing an install can
 *  never read each other's. */
function reviewIndexFile(project: string): string {
  const key = createHash('sha256').update(resolve(project)).digest('hex');
  return join(app.getPath('userData'), 'review-queue', `${key}.json`);
}

/** One project's queue, read back off disk. A file that will not parse is an
 *  empty queue rather than a throw — see `readReviewIndex`. */
async function readReviewQueue(project: string): Promise<ReviewIndex> {
  const text = await readFile(reviewIndexFile(project), 'utf8').catch(() => null);
  return text === null ? { entries: [], mirroring: [] } : readReviewIndex(text);
}

async function saveReviewQueue(project: string, held: Held): Promise<void> {
  const file = reviewIndexFile(project);
  // The one place the queue changes, so the one place the dock has to be told.
  showWhatIsWaiting();
  await mkdir(dirname(file), { recursive: true });
  await writeAtomically(
    file,
    reviewIndexText({ entries: held.review, mirroring: held.mirroringLegacy }),
  );
}

/** How many lines a file has, for a tally. Capped: a generated bundle is not
 *  something anybody counts, and reading one to count it costs the settle. */
const TOO_BIG_TO_COUNT = 400_000;

async function linesIn(file: string): Promise<number> {
  const about = await stat(file).catch(() => null);
  if (about === null || about.size > TOO_BIG_TO_COUNT) return 0;
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null || text === '') return 0;
  return text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;
}

/** Every file a checkout changed against where it started, with its counts.
 *
 * Always asked for with `-z`: git quotes any path that is not plain ASCII, and
 * a quoted name points at no file on disk.
 */
async function talliesFor(folder: string, base: string): Promise<readonly FileTally[]> {
  const tallies = new Map<string, FileTally>();
  const counted = await gitRun(folder, ['diff', '--numstat', '-z', '--no-renames', base]);
  if (counted.code === 0) {
    const parts = (counted.out ?? '').split('\0').filter((part) => part !== '');
    for (let at = 0; at + 1 < parts.length; at += 2) {
      const [added = '', removed = ''] = (parts[at] ?? '').split('\t');
      const path = parts[at + 1] ?? '';
      if (path === '' || path === '.') continue;
      tallies.set(path, {
        path,
        added: Number.parseInt(added, 10) || 0,
        removed: Number.parseInt(removed, 10) || 0,
      });
    }
  }
  const others = await gitRun(folder, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (others.code === 0) {
    for (const path of (others.out ?? '').split('\0').filter((part) => part !== '')) {
      if (tallies.has(path) || path === '.') continue;
      tallies.set(path, { path, added: await linesIn(resolve(folder, path)), removed: 0 });
    }
  }
  return [...tallies.values()].sort((one, other) => one.path.localeCompare(other.path));
}

/** A file git has never seen, written as a patch the viewer can read. */
function patchForNew(path: string, text: string): string {
  const lines = text.split('\n');
  const ended = lines.length > 0 && lines[lines.length - 1] === '';
  if (ended) lines.pop();
  const body = lines.map((line) => `+${line}`);
  if (!ended && lines.length > 0) body.push('\\ No newline at end of file');
  return [
    `diff --git a/${path} b/${path}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${path}`,
    `@@ -0,0 +1,${String(lines.length)} @@`,
    ...body,
    '',
  ].join('\n');
}

/** Everything a checkout changed, as one unified diff. Untracked files are
 *  written out by hand because git has nothing to diff them against. */
async function reviewDiff(folder: string, base: string): Promise<string> {
  const changed = await gitRun(folder, ['diff', '--no-ext-diff', '--no-renames', base]);
  const others = await gitRun(folder, ['ls-files', '--others', '--exclude-standard', '-z']);
  const extras: string[] = [];
  for (const path of (others.out ?? '').split('\0').filter((part) => part !== '')) {
    const whole = resolve(folder, path);
    const about = await stat(whole).catch(() => null);
    if (about === null || about.size > TOO_BIG_TO_COUNT) continue;
    const text = await readFile(whole, 'utf8').catch(() => null);
    if (text === null) continue;
    extras.push(patchForNew(path, text));
  }
  return [(changed.out ?? '').trim(), ...extras].filter((part) => part !== '').join('\n');
}

/**
 * What a review of this copy is read against, so a decision can be checked
 * before it is carried out.
 *
 * The copy's own state is its revision plus its working tree — a copy's work is
 * usually uncommitted, so the revision alone would call two different states
 * the same — and each path in that tree is read for its content, not just for
 * its name and status. The target is the revision of the workspace the work
 * would land in, because that is the other side somebody is deciding against.
 * Null when either cannot be read: a decision nobody can check is not one to
 * carry out.
 */
async function reviewSnapshotOf(folder: string, repo: string): Promise<ReviewSnapshot | null> {
  const [head, status, target] = await Promise.all([
    gitRun(folder, ['rev-parse', 'HEAD']),
    gitRun(folder, ['status', '--porcelain', '-z', '--untracked-files=all']),
    gitRun(repo, ['rev-parse', 'HEAD']),
  ]);
  if (head.code !== 0 || status.code !== 0 || target.code !== 0) return null;
  const done = (one: { out?: string }): string => (one.out ?? '').trim();
  return { source: treeReading(done(head), await treeEntries(folder, status.out ?? '')), target: done(target) };
}

/**
 * Every path the tree reports as moved, with what is behind it.
 *
 * Read one at a time on purpose: a folder with a thousand changed files should
 * not have a thousand of them open at once just to say whether a decision is
 * still about what is on disk.
 */
async function treeEntries(folder: string, porcelain: string): Promise<readonly TreeEntry[]> {
  const fields = porcelain.split('\0').filter((one) => one !== '');
  const entries: TreeEntry[] = [];
  for (let at = 0; at < fields.length; at += 1) {
    const one = fields[at] ?? '';
    const state = one.slice(0, 2);
    const path = one.slice(3);
    // A rename or a copy carries the path it came from in the field after this
    // one; what is on disk to read is the name in this one.
    if (state.startsWith('R') || state.startsWith('C')) at += 1;
    entries.push({ state, path, hash: await contentOf(resolve(folder, path)) });
  }
  return entries;
}

/** What one path holds, for comparison: the hash of its bytes, its size when it
 *  is too big to read, or the fact that it is not there. */
async function contentOf(where: string): Promise<string> {
  const about = await stat(where).catch(() => null);
  if (about === null) return 'gone';
  if (about.size > TOO_BIG_TO_COUNT) return `size ${String(about.size)}`;
  const bytes = await readFile(where).catch(() => null);
  return bytes === null ? 'unreadable' : createHash('sha256').update(bytes).digest('hex');
}

/**
 * An entry for what this conversation's checkout is holding, put on the list.
 *
 * `queueFrom` keeps whatever a person has already done to an entry with the
 * same id, so a conversation settling four times in a row refreshes one card
 * rather than reopening a review somebody was halfway through. A card that is
 * mirroring is marked read as it arrives: its files are already in the folder,
 * so counting it as something waiting would be untrue.
 */
async function noteForReview(
  project: string,
  held: Held,
  address: string,
  checkout: Checkout,
  from: Arriving['from'] = 'conversation',
  called?: string,
): Promise<void> {
  // A pull request review runs in a checkout of somebody else's branch. It is
  // read-only, and there is nothing in it anybody would land here.
  if (checkout.branch.startsWith('graphe/pr-')) return;
  const base = await sharedBase(gitRunHereFor(), checkout.folder, project);
  if (base === null) return;
  const snapshot = await reviewSnapshotOf(checkout.folder, project);
  if (snapshot === null) return;
  const files = await talliesFor(checkout.folder, base);
  if (files.length === 0) return;
  const named = called ?? held.sessions.find(address)?.name;
  const arriving: Arriving = {
    id: address,
    from,
    title: named === undefined || named.trim() === '' ? checkout.branch.replace(/^graphe\//, '') : named,
    address,
    files,
    at: Date.now(),
    snapshot,
  };
  const before = held.review.length;
  held.review = queueFrom(held.review, [arriving]);
  await saveReviewQueue(project, held).catch(() => undefined);
  // Said once, the first time work waits here instead of arriving. Without it
  // the change reads as the work having gone missing.
  if (before === 0 && !toldAboutReview.has(project)) {
    toldAboutReview.add(project);
    await rememberToldAboutReview();
    send(project, { type: 'notice', what: reviewWords.firstTime }, address === '' ? undefined : address);
  }
}

/** Projects whose first review entry has been explained. On disk, because the
 *  sentence is worth saying once and not once per launch. */
const toldAboutReview = new Set<string>();

function toldFile(): string {
  return join(app.getPath('userData'), 'told-about-review.json');
}

async function rememberToldAboutReview(): Promise<void> {
  await writeAtomically(toldFile(), JSON.stringify([...toldAboutReview])).catch(() => undefined);
}

function readToldAboutReview(): void {
  try {
    const raw = JSON.parse(readFileSync(toldFile(), 'utf8')) as unknown;
    if (Array.isArray(raw)) for (const one of raw) if (typeof one === 'string') toldAboutReview.add(one);
  } catch {
    // Never told anybody yet, which is the state a first launch is in.
  }
}

/**
 * The checkout an entry's work is in, spread back out if it was put away.
 *
 * A copy is given back whenever nobody is in it, so a row whose folder is not
 * on disk is an ordinary row rather than a broken one. Reading it as broken is
 * how a review of work that is perfectly safe reports the work as gone.
 */
async function checkoutForReview(
  project: string,
  held: Held,
  address: string,
): Promise<Checkout | null> {
  const one = held.checkouts.get(address);
  if (one !== undefined) {
    if (existsSync(one.folder)) return one;
    return reopenCheckout(project, one);
  }
  // A board piece keeps its copy on the board rather than in the index, and
  // that copy is detached, so it has a folder and no branch.
  const piece = awayDesks.get(project)?.bench.pieces.find((other) => other.id === address);
  if (piece?.folder == null || !existsSync(piece.folder)) return null;
  return { folder: piece.folder, branch: '' };
}

/** The queue as the window draws it: the entries plus the two facts only the
 *  shell knows — the branch behind each, and whether it is mirroring. */
function reviewRows(held: Held): readonly ReviewEntry[] {
  return held.review.map((one) => ({
    ...one,
    branch: held.checkouts.get(one.address)?.branch ?? '',
  }));
}

/**
 * A decision about files that have moved since they were read.
 *
 * Nothing is carried out, and the entry goes back to the list unread and
 * undecided, so what somebody looks at next is what is on disk now rather than
 * the answer they gave about something else.
 */
async function staleTrouble(
  open: Workspace<Held>,
  entry: ReviewQueued,
  now: ReviewSnapshot | null,
): Promise<Trouble> {
  if (now !== null) {
    open.held.review = open.held.review.map((one) =>
      one.id === entry.id ? reviewedAgain(one, now) : one,
    );
    await saveReviewQueue(open.path, open.held).catch(() => undefined);
  }
  return {
    what: reviewWords.stale(entry.title),
    because:
      now === null
        ? 'I could not read the work behind it just now, so I did not carry anything over.'
        : 'Open it again and you will be looking at the files as they are now.',
    actionLabel: 'Got it',
  };
}

const NO_SUCH_ENTRY: Trouble = {
  what: reviewWords.gone,
  because: 'It may have been answered in another window, or the conversation behind it closed.',
  actionLabel: 'Got it',
};

const REVIEW_WORK_GONE: Trouble = {
  what: 'The work behind this is not in the project any more.',
  because: 'Its checkout has been landed or thrown away, so there is nothing left to carry over.',
  actionLabel: 'Got it',
};

/** Asked to install in a folder with no manifest at its root. Not an error —
 *  there is simply no install to run, and saying so beats running nothing. */
const NOTHING_TO_INSTALL: Trouble = {
  what: 'There is nothing here to install.',
  because:
    'No lockfile or package manifest was found at the top of this checkout, so there is no install for me to run.',
  actionLabel: 'Got it',
};

function isFileVerdict(value: unknown): value is FileVerdict {
  return value === 'take theirs' || value === 'keep mine';
}

function isReviewVerdict(value: unknown): value is ReviewVerdict {
  return value === 'take it' || value === 'keep mine' || value === 'ask again' || value === 'drop it';
}

/** One path under a folder, or null when it points anywhere else. Every path in
 *  a review arrives off the wire, so nothing here may resolve outside. */
function insideProject(folder: string, path: string): string | null {
  if (path === '' || path.includes('\u0000')) return null;
  const root = resolve(folder);
  const whole = resolve(root, path);
  return whole === root || whole.startsWith(`${root}${sep}`) ? whole : null;
}

/** The project a review lands into: a named child, or the folder itself. Never
 *  the checkout's own folder, which would merge a branch into itself. */
function reviewRepo(open: Workspace<Held>, where: Where): string {
  return childRepoFor(open, where)?.path ?? open.path;
}

/** `git merge-file`, keeping what it printed.
 *
 * It exits with the number of clashes it left in, so a non-zero code here is
 * the ordinary answer rather than a failure — and the merged text with the
 * markers in it is on stdout either way. The shared runner throws that away.
 */
async function mergeFileText(cwd: string, args: string[]): Promise<string | null> {
  try {
    const made = await execFileAsync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    return made.stdout;
  } catch (cause) {
    const failed = cause as { stdout?: string; code?: number };
    if (typeof failed.stdout !== 'string') return null;
    return typeof failed.code === 'number' && failed.code >= 0 ? failed.stdout : null;
  }
}

/** Open a pull request from a branch and give back its address, speaking as
 *  whoever this computer's `gh` is logged in as. The body goes through a file
 *  so a long summary needs no quoting. */
async function ghOpenPr(
  cwd: string,
  branch: string,
  title: string,
  body: string,
): Promise<{ url: string } | { because: string }> {
  const file = join(tmpdir(), `graphe-pr-${String(Date.now())}.md`);
  try {
    await writeAtomically(file, body);
  } catch {
    return { because: 'I could not write the description down before sending it.' };
  }
  return new Promise((settle) => {
    const child = spawn(
      'gh',
      ['pr', 'create', '--head', branch, '--title', title, '--body-file', file],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    let noise = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      noise = `${noise}${chunk}`.slice(-400);
    });
    const timeout = setTimeout(() => child.kill('SIGKILL'), GH_PATIENCE_MS);
    const tidy = (): void => {
      clearTimeout(timeout);
      void rm(file, { force: true }).catch(() => undefined);
    };
    child.on('error', () => {
      tidy();
      settle({ because: GH_WORDS.noTool });
    });
    child.on('close', (code) => {
      tidy();
      const address = out.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('http')).pop();
      if (code === 0 && address !== undefined) {
        settle({ url: address });
        return;
      }
      const said = noise.trim().split('\n').filter((line) => line.trim() !== '').pop();
      settle({ because: said === undefined ? GH_WORDS.refused : said });
    });
  });
}

/** Where a project's build plan lives, so it survives the window closing.
 *
 *  The readable key is not enough on its own: flattening every non-alphanumeric
 *  to a dash maps `/x/a-b`, `/x/a.b` and `/x/a b` to one file, and finishing one
 *  project's checklist would take another's down with it. A short digest of the
 *  real path breaks the ties. */
function buildPlanFile(project: string, address: string): string {
  const key = project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
  const digest = createHash('sha256')
    .update(`${resolve(project)}\u0000${address}`)
    .digest('hex')
    .slice(0, 8);
  return join(app.getPath('userData'), 'builds', `${key}-${digest}.json`);
}

/** Where a project's one shared list used to live. A project has as many
 *  conversations as it has tabs, and one list between them was advanced from
 *  whichever happened to settle; the old file is read into the conversation in
 *  front once, then left alone. */
function oldBuildPlanFile(project: string): string {
  const key = project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
  const digest = createHash('sha256').update(resolve(project)).digest('hex').slice(0, 8);
  return join(app.getPath('userData'), 'builds', `${key}-${digest}.json`);
}

/** Every list this project is holding, so the panel can say how many other
 *  conversations have one. */
async function buildPlanFilesFor(project: string): Promise<readonly string[]> {
  const key = project.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
  const folder = join(app.getPath('userData'), 'builds');
  const names = await readdir(folder).catch(() => [] as string[]);
  return names.filter((one) => one.startsWith(`${key}-`) && one.endsWith('.json'));
}

/** Opens asked for and not yet answered, by folder. Two requests for the same
 *  folder inside the window between the "already open" check and `adopt` would
 *  build two sessions appending to one transcript; the second caller waits for
 *  the first instead. */
const opening = new Map<string, Promise<Result<OpenedProject>>>();

function openProject(folder: string): Promise<Result<OpenedProject>> {
  // The durable registry follows symlinks, so live workspace lookup must use
  // the same identity. Otherwise opening a project once by its real path and
  // once through a link creates two sessions writing one folder.
  const path = canonical(folder);
  const already = opening.get(path);
  if (already !== undefined) return already;
  const attempt = openTheProject(path).finally(() => opening.delete(path));
  opening.set(path, attempt);
  return attempt;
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

async function startConversation(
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
type Started = { session: GrapheSession; address: string; note?: string };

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
function workspaceTrouble(record: WorkspaceRecord | null): WorkspaceTrouble | null {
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
async function readOnlyOpening(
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
      // A child-hosted session caches its transcript at construction. A
      // renderer reload reuses that live session, so refresh before returning
      // it or the new window will draw an empty "New conversation" thread.
      await already.held.refreshHistory?.();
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
      runtime: prefs.runtime,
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
async function answerWith(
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
    workspaceIndex = updateConversation(workspaceIndex, here.path, {
      overrides: { ...record.overrides, model: kept },
    });
    await saveWorkspaceIndex();
  }
  await startConversation(open, { kind: 'carry-on', path: here.path }, here.path);
  return fail(again.trouble);
}

/** A conversation's history with one thing said over it, as the window folds
 *  every other event. */
function withNote(history: readonly AgentEvent[], note: string | undefined): readonly AgentEvent[] {
  if (note === undefined) return history;
  return [...history, { type: 'message-delta', text: note }, { type: 'message-end' }];
}

async function openTheProject(path: string): Promise<Result<OpenedProject>> {
  const name = basename(path) === '' ? path : basename(path);

  const found = await stat(path).catch(() => null);
  if (found === null || !found.isDirectory()) {
    // Only a project we already knew about gets the "take it off the list"
    // wording — for anything else, being handed a path that is not a folder is
    // an ordinary mistake and not a list to be tidied.
    const known = (await recents()).list().some((one) => one.path === path);
    return fail(known ? movedOrGone(name) : NOT_A_FOLDER);
  }

  // Already open: come straight back to it. The session, the ledger and the
  // history are all exactly where they were left, which is the whole of B2.
  const resumed = workspaces.resume(path);
  if (resumed !== null) {
    await (await recents()).remember({ path, name });
    const front = resumed.held.sessions.current;
    // A renderer reload resumes the workspace directly rather than going
    // through startConversationUnlocked. Refresh a child-hosted front session
    // here too, otherwise the new renderer receives its construction-time
    // replay cache and draws an existing conversation as "New conversation".
    await front?.held.refreshHistory?.();
    return done({
      path,
      name,
      history: front?.held.history ?? [],
      conversation: front?.held.conversation ?? null,
      ...(front === null ? {} : { address: front.path, howFar: front.held.howFar }),
    });
  }

  // Children first: a folder holding several projects gets no folder-level
  // history at all. Opening it used to run `git init` right here and leave a
  // .gitignore behind — writing into somebody's working directory to pretend
  // their folder was one project. With two or more child repositories the
  // parent keeps its hands off, and each child is read where it lives.
  const children = await childRepos(path);

  /* And a folder that is not a project at all. Somebody opening their Desktop —
     the most natural thing for this audience to do — used to get `git init` and
     a first turn that committed everything on it. A folder that is already a
     repository opens as it always did, whatever it is. */
  const verdict = await verdictFor(path, {
    home: app.getPath('home'),
    isRepo: existsSync(join(path, '.git')),
    count: () => sizeOf(path, { files: TOO_MANY_FILES, bytes: TOO_MANY_BYTES }),
  });
  if (verdict.kind === 'refuse') {
    return fail({ what: verdict.because, because: verdict.offer, actionLabel: 'Got it' });
  }

  let timeline: Timeline | null = null;
  if (children.length < SEVERAL_CHILDREN) {
    try {
      timeline = await Timeline.open(path);
    } catch (cause) {
      return fail(noSafetyNet(cause));
    }
  }

  /* And whether the copies it names are still there. A project that was moved
     re-creates worktrees against a repository that is no longer at that path,
     and the rows for them read as work waiting rather than as work put away. */
  const checked = await validateCheckouts(path, await readCheckouts(path), gitRunHereFor());
  const restoredCheckouts = checked.rows;
  // Work waiting to be looked at outlives the sitting that made it. Quitting
  // with a review half read must not be the same as answering it.
  const restoredReview = await readReviewQueue(path);
  mark('project-open');
  if (checked.putAway.length > 0) {
    send(path, { type: 'notice', what: checkoutWords.putAway(checked.putAway.length) });
  }
  const held: Held = {
    timeline,
    childRepos: children,
    childTimelines: new Map(),
    spend: new SpendRecorder(),
    sessions: conversationsIn(path),
    running: new Running(),
    serving: null,
    looking: nothingSeenYet(),
    suppressCarry: new Set(),
    saidHeldBack: '',
    snappedBeforeApply: new Set<string>(),
    checkoutsMade: restoredCheckouts.size,
    checkouts: restoredCheckouts,
    review: restoredReview.entries,
    mirroringLegacy: restoredReview.mirroring,
    sending: false,
    planMode: false,
  };

  // Before the first session exists, so nothing a helper or a checkout writes
  // is ever stageable in this project.
  await keepOutOfCommits(path, RUNTIME_SCRATCH);

  // A folder opened with nothing chosen is the first-run case, and Pi will not
  // pick later — so pick now, before the session is made and binds it.
  if ((await preferences()).all().model === null) await chooseAModelIfNoneIs();

  // Opening a project carries on its most recent conversation (BACKLOG B1.1).
  const started = await startConversation({ path, held }, openingFor(null));
  if (!started.ok) return started;

  workspaces.adopt({ path, name, held });
  // What was left waiting last sitting counts on the dock this one.
  showWhatIsWaiting();
  await (await recents()).remember({ path, name });

  // The conversation this folder left behind, if there is one — the window
  // turns it back into the desk it was (BACKLOG B1.1).
  return done({
    path,
    name,
    history: withNote(started.value.session.history, started.value.note),
    conversation: started.value.session.conversation,
    address: started.value.address,
    howFar: started.value.session.howFar,
  });
}

function closeSession(): void {
  workspaces.closeAll();
}

/** Folders a page never lives in, skipped before they are opened — a project
 *  with node_modules in it is otherwise most of a minute of reading. */
const NOT_WORTH_WALKING = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.svelte-kit',
  'coverage',
  '.cache',
]);

/** Six levels is deeper than any route anybody nests, and it bounds the walk on
 *  a folder that turns out to be somebody's home directory. */
const DEPTH = 6;
const MOST_FILES = 4000;

/** Every file under a folder, relative to it. Unreadable folders are skipped
 *  rather than fatal: a project with one locked directory still has pages. */
async function filesUnder(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string, prefix: string, depth: number): Promise<void> => {
    if (depth > DEPTH || found.length >= MOST_FILES) return;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= MOST_FILES) return;
      const name = entry.name;
      if (name.startsWith('.') && name !== '.') continue;
      if (entry.isDirectory()) {
        if (NOT_WORTH_WALKING.has(name)) continue;
        await walk(join(folder, name), `${prefix}${name}/`, depth + 1);
      } else if (entry.isFile()) {
        found.push(`${prefix}${name}`);
      }
    }
  };
  await walk(root, '', 0);
  return found;
}

/* -------------------------------------------------------------------------- */
/* Everything in this project                                                  */
/* -------------------------------------------------------------------------- */

/** One folder, read. Anything that will not open is an empty answer: a project
 *  with one locked folder in it still has the rest of itself. */
async function insideFolder(where: string): Promise<readonly Found[]> {
  let entries;
  try {
    entries = await readdir(where, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: Found[] = [];
  for (const entry of entries) {
    // A link can point anywhere, and following one is how a walk leaves the
    // folder it was given.
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      found.push({ name: entry.name, kind: 'folder', size: 0 });
      continue;
    }
    if (!entry.isFile()) continue;
    const size = (await stat(join(where, entry.name)).catch(() => null))?.size ?? 0;
    found.push({ name: entry.name, kind: 'file', size });
  }
  return found;
}

/**
 * What each listing and each file was last read at.
 *
 * Kept so an answer can say whether the folder has moved since the window last
 * looked: a panel drawn from memory is the thing that goes stale, and this is
 * the record it is checked against. Nothing here is a cache — every read goes
 * to disk — so the worst a wrong entry can do is make a caller read again.
 */
const listingReadings = new Readings();
const fileReadings = new Readings();
/** One per copy and base: what the diff on screen was read from. */
const reviewDiffReadings = new Readings();

/** Where a file the window asked for really is, or why it is not somewhere we
 *  will read from. Checked as written and again as resolved, so a link out of
 *  the project is refused rather than followed. */
async function fileInProject(
  root: string,
  asked: string,
): Promise<{ full: string; because?: undefined } | { full?: undefined; because: string }> {
  const check = containsPath(root, asked);
  if (!check.inside || check.resolved === null) {
    return { because: check.reason ?? cannotOpen.outside };
  }
  if (isCredentialPath(check.resolved)) return { because: cannotOpen.secret };
  const [real, realRoot] = await Promise.all([
    realpath(check.resolved).catch(() => null),
    realpath(root).catch(() => root),
  ]);
  if (real === null) return { because: cannotOpen.gone };
  if (!containsPath(realRoot, real).inside) return { because: cannotOpen.outside };
  return { full: real };
}

/** A file that cannot be shown. One sentence, and nothing about machinery. */
function cannotShowFile(because: string): Trouble {
  return { what: 'I could not open that file.', because, actionLabel: 'Got it' };
}

/** One path inside a project, or null when it tries to leave. */
function inside(root: string, file: string): string | null {
  const full = resolve(root, file);
  return full === root || full.startsWith(root + sep) ? full : null;
}

/** The served address, pointed at one page of it. */
function atPage(address: string, at: unknown): string {
  if (typeof at !== 'string' || !at.startsWith('/')) return address;
  return `${address.replace(/\/$/, '')}${at}`;
}

/* -------------------------------------------------------------------------- */
/* The ceiling                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A limit that binds, rather than one that counts.
 *
 * Every run that can spend on its own registers with `fleet` — a helper in its
 * own process, a piece of work carrying on unwatched — and this is where the
 * shell hands it what it needs: what has been spent, and somewhere for the
 * answer to land. Three things follow from it and nothing else in this file
 * decides them:
 *
 *  - Nothing new starts once the remainder cannot cover a run's share.
 *  - What is going is stopped, and only what loses nothing by stopping.
 *  - Money a helper spent in its own process reaches the ledger the meter
 *    reads, so a fan-out to six of them is not six numbers nobody saw.
 *
 * The ceiling is whatever was set on the meter last time, and `GRAPHE_SPEND_LIMIT`
 * ("20 USD") sets one for a run without touching what is remembered — the same
 * setting reached two ways, which is what every control here owes both
 * audiences.
 */
function watchTheCeiling(): void {
  const fromTheEnvironment = readCeiling(process.env['GRAPHE_SPEND_LIMIT'] ?? '');
  if (fromTheEnvironment !== null) fleet.hold(fromTheEnvironment);
  else {
    void preferences().then((file) => {
      const remembered = file.all().ceiling;
      if (remembered !== null) fleet.hold(createLimit(remembered, 'session'));
    });
  }

  // A helper is a separate process, so its spend has been seen by nothing: not
  // the ledger the meter reads, not the project's own total. Filed under the
  // folder it ran in, which is the project that asked for it.
  fleet.onUnseenSpend((spend) => {
    const event: AgentEvent = {
      type: 'spend',
      amount: spend.amount,
      label: spend.label,
      reason: spend.reason,
    };
    const open = workspaces.find(resolve(spend.project));
    if (open !== null) {
      send(open.path, event);
      for (const also of open.held.spend.observe(event)) send(open.path, also);
      return;
    }
    // A run that carries on unwatched works in a copy, so the folder is the
    // copy's rather than the project's.
    for (const desk of awayDesks.values()) {
      if (!desk.bench.pieces.some((piece) => piece.folder === spend.project)) continue;
      desk.spend.observe(event);
      pushAway(desk.path);
      return;
    }
    // A helper is told which folder to work in and does not always say. Filed
    // where the person is working rather than dropped: it is their money either
    // way, and a number nobody is shown is the thing being fixed here.
    const here = workspaces.current;
    if (here === null) return;
    send(here.path, event);
    for (const also of here.held.spend.observe(event)) send(here.path, also);
  });

  // Said once, when it is first reached, and after everything has actually been
  // stopped. The window may be shut — this is exactly the case where somebody
  // has left something running — so it goes to the screen rather than into a
  // conversation nobody is looking at.
  fleet.onReached((status) => {
    const said = limitReached(status);
    for (const desk of awayDesks.values()) pushAway(desk.path);
    const open = workspaces.current;
    /* A notice, not an error. The ceiling is the app's own housekeeping, and
       an error paints the conversation red and marks every step it was running
       as failed — for something the conversation did not do. */
    if (open !== null) send(open.path, { type: 'notice', what: said.title, because: said.body });
    const where = open?.path ?? [...awayDesks.keys()][0] ?? null;
    if (where !== null) tellThem(said.title, said.body, where);
  });
}

/* -------------------------------------------------------------------------- */
/* Work that carries on without you                                            */
/* -------------------------------------------------------------------------- */

/**
 * ## The whole shape of it
 *
 * Nothing here runs in a data centre. Every piece of work is a copy of the
 * project on this disk, made by the same `Workbench` the board already uses, and
 * the only thing that ever leaves the machine is the model call that was always
 * going to. What comes back is what a designer can read: a picture, a sentence
 * and what it cost, filed on the contact sheet with a way to keep it or let it
 * go.
 *
 * ## The rule that matters
 *
 * A run with nobody watching cannot answer its own questions. `Unattended` holds
 * them, and the only thing that resolves one is a person pressing a button — see
 * src/work/unattended.ts, where that is one small class with one guarded exit.
 * When a run stops on a question it says so, on the board and on screen, and it
 * waits for however long that takes.
 */

/** Where copies of a project live while work carries on in them. Per project,
 *  so letting one project's work go can never reach another's — and beside the
 *  rest of what this app keeps rather than in a temporary folder, because work
 *  that is meant to outlive a quit cannot live somewhere the machine tidies. */
function awayFolder(path: string): string {
  return join(app.getPath('userData'), 'copies', keyFor(path));
}

/** Which run of the app this is, so a note left by an earlier one is told apart
 *  from a note we wrote ourselves a moment ago. */
const us: Owner = { pid: process.pid, since: Date.now() };

/** The notes about work in flight, so it is all still here next launch. */
let notebook: Notebook | null = null;

function notes(): Notebook {
  notebook ??= new Notebook(join(app.getPath('userData'), 'work'));
  return notebook;
}

/** One piece of work in flight, and the questions it has left standing. */
type Run = {
  /** Nothing in here answers a question. It only remembers them. */
  held: Unattended;
  session: GrapheSession | null;
  /** What it said, kept for the sentence beside its picture. */
  said: string;
};

/** Everything one project has going whether or not anybody is looking. Kept
 *  apart from `workspaces` on purpose: a repeat coming round for a project that
 *  is not in front must not quietly change which project is in front. */
type AwayDesk = {
  path: string;
  name: string;
  history: ProjectHistory;
  bench: Workbench;
  /** What is waiting for something else to finish before it starts. Nothing in
   *  here is on the board yet, and nothing in here has a copy of the project. */
  chain: Following;
  /** What each piece of work was asked to come after, kept once it has started
   *  so its card still says what the plan was. */
  after: Map<string, string>;
  /** How many have been asked for here, so no two are ever given one name. */
  asked: number;
  runs: Map<string, Run>;
  spend: SpendRecorder;
  /** What each piece of work has cost on its own, kept past the end of the run
   *  so a board read back off the disk still says what it cost. */
  costs: Map<string, Money>;
  /** The last sentence each one said, for the same reason. */
  saids: Map<string, string>;
  /** True once something has landed that nobody has been shown yet. */
  unseen: boolean;
  /** True while copies are being made. Two runs finishing at the same moment
   *  would otherwise both look at the queue before either had taken from it,
   *  and the piece at the front would be started twice. */
  starting: boolean;
  /** A slot freed up while that was happening. Look again when it ends, or the
   *  piece at the front of the queue waits for a turn that never comes. */
  again: boolean;
  /** Pieces started as "until it's done" — full access, no questions, and a
   *  wall-clock ceiling so a stuck loop cannot burn a night. */
  goals: Set<string>;
};

/**
 * Ticking one thing off the checklist, from inside a tool call.
 *
 * The plan helpers live inside `register`, and the session that needs them is
 * built elsewhere, so the two meet here. Answers plainly before `register` has
 * run: a conversation with no checklist is the ordinary case, not a failure.
 */
/** One step of the model's own hand on its list, by number. `n` is null only
 *  when a single step is still open — anything else and the model is asked
 *  which it means rather than the app picking one. */
export type StepMove = {
  kind: 'done' | 'started' | 'failed' | 'skipped' | 'dropped' | 'inserted';
  n: number | null;
  why?: string;
  title?: string;
};

let stepMoved: (project: string, address: string, op: StepMove) => Promise<string> = () =>
  Promise.resolve(NO_LIST_TO_TICK);

/** What a list the model wrote for itself is called at the top of the panel. */
const WHAT_THE_MODEL_CALLED_IT = 'What this needs';

const NO_LIST_TO_TICK =
  'There is no checklist on screen for this conversation, so there was nothing to move. Carry on.';

/** Cancelling the checklist, from inside a tool call. Same story as
 *  `stepMoved`: the session is built elsewhere and the plan helpers live in
 *  `register`, so they meet through these lets. */
let cancelThePlan: (project: string, address: string) => Promise<string> = () =>
  Promise.resolve(NO_LIST_TO_TICK);

/** Writing the checklist in the first place. Without this the model could tick
 *  a list off and stand it down but never make one, so anything that wanted a
 *  list — Goal Mode most of all — could only ask a person to write it. */
let layOutThePlan: (
  project: string,
  address: string,
  titles: readonly string[],
  mode: 'append' | 'replace',
) => Promise<string> = () =>
  Promise.resolve('There is nowhere to put a checklist for this conversation yet.');

/** The list as it stands, for the standing block the system prompt carries. */
let listNow: (project: string, address: string) => Promise<StoredPlan | null> = () =>
  Promise.resolve(null);

/* -------------------------------------------------------------------------- */
/* Carrying on                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The one thing allowed to send a message nobody typed.
 *
 * There used to be three — a carry-on loop in the window, a goal loop beside it
 * keyed three different ways, and whatever an add-on decided on its own. Each
 * fired on the same settle and none knew the other two existed.
 */
const continuations = continuationOwner({
  send: (project, address, text, why) => {
    // A round toward the goal is what a round is counted for. Counting them on
    // the settle counted the ones that never went out.
    if (why === 'goal') void countGoalRound(project, address);
    void sendOnTheirBehalf(project, address, text);
  },
  say: (project, address, text) => {
    if (text === '') return;
    const at = address === '' ? undefined : address;
    send(project, { type: 'message-delta', text: `\n\n${text}` }, at);
    send(project, { type: 'message-end' }, at);
  },
  halt: (project, address) => {
    const open = projectAt({ project });
    if (open === null) return;
    const session = sessionAt(open, address === '' ? {} : { conversation: address });
    void session?.stop().catch(() => undefined);
  },
  tell: (one) => {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(CHANNEL.continuation, one);
    /* A goal whose job has come to rest is not working any more, whatever the
       last verdict said. Left active it kept the panel reading Working with a
       clock still counting long after everything had stopped. */
    if (one.resting) void restGoal(one.project, one.address);
  },
  list: async (project, address) => {
    const stored = await listNow(project, address);
    if (stored === null) return null;
    const how = progress(stored.tasks);
    return {
      done: how.done,
      total: how.total,
      next: nextOf(stored.tasks)?.title ?? null,
      finished: stored.finished,
    };
  },
  goal: async (project, address) => {
    const goal = await GoalFile.read(project, app.getPath('userData'), address).catch(() => null);
    if (goal === null || goal.status !== 'active') return null;
    const stored = await listNow(project, address);
    /* Round 0 of a goal writes its own list. If the model could not, the app
       writes one of one step so the loop has something to check against —
       a goal that stood down for want of a checklist is a goal that did
       nothing. */
    if (stored === null || stored.tasks.length === 0) {
      await layOutThePlan(project, address, listForGoal(goal.objective), 'replace');
      return { met: false, reason: goalWords.noStepsEither, objective: goal.objective };
    }
    const how = progress(stored.tasks);
    const plan = { done: how.done, total: how.total, next: nextOf(stored.tasks)?.title ?? null };
    // The checks only matter once the list is settled, and they are slow, so
    // they are not run on every round to be thrown away.
    const checks = how.done < how.total ? null : await runProjectChecks(project, address);
    const verdict = verifyGoal(plan, checks, goal.objective);
    // Met is a change worth writing. Not met is the same goal it was: the round
    // is counted where the round is sent.
    if (verdict.met) {
      await GoalFile.write(
        project,
        app.getPath('userData'),
        { ...withElapsed(goal), status: 'done' },
        address,
      );
    }
    return { ...verdict, objective: goal.objective };
  },
});

/** Which conversations have a card on screen nobody has answered yet.
 *
 * The authority holds the same fact for its own budget and keeps it private.
 * This is the readable half, so the panel can put a copy stopped on a question
 * above the ones quietly getting on with it. */
const askingSomebody = new Set<string>();

/** Hold the loop back for an answer, and remember that it is held. Both halves
 *  in one call: they were the same fact told twice and drifted apart. */
function holdForAnswer(project: string, address: string, on: boolean): void {
  continuations.waiting(project, address, on);
  const key = keyOf(project, address);
  if (on) askingSomebody.add(key);
  else askingSomebody.delete(key);
}

/**
 * The goal, when its job comes to rest.
 *
 * Done when the list it was working through is finished, paused when it is not:
 * either way it stops being active, which is what stops its clock.
 */
async function restGoal(project: string, address: string): Promise<void> {
  const userData = app.getPath('userData');
  const goal = await GoalFile.read(project, userData, address).catch(() => null);
  if (goal === null || goal.status !== 'active') return;
  const stored = await listNow(project, address).catch(() => null);
  const how = stored === null ? null : progress(stored.tasks);
  const finished = how !== null && how.total > 0 && how.done >= how.total;
  await GoalFile.write(
    project,
    userData,
    { ...withElapsed(goal), status: finished ? 'done' : 'paused' },
    address,
  ).catch(() => undefined);
}

/** One more round toward the goal, written down so a restart keeps the count. */
async function countGoalRound(project: string, address: string): Promise<void> {
  const userData = app.getPath('userData');
  const goal = await GoalFile.read(project, userData, address).catch(() => null);
  if (goal === null || goal.status !== 'active') return;
  await GoalFile.write(
    project,
    userData,
    { ...withElapsed(goal), iterations: goal.iterations + 1 },
    address,
  ).catch(() => undefined);
}

/**
 * The one path a message the person did not type goes out by.
 *
 * Everything the screen depends on happens here and nowhere else: the job is
 * set so the tab keeps spinning, the words are recorded as the app's own so the
 * waiting line leaves them out, and it goes in behind whatever is running
 * rather than interrupting it.
 */
async function sendOnTheirBehalf(project: string, address: string, text: string): Promise<void> {
  const open = projectAt({ project });
  if (open === null) return;
  const where = address === '' ? {} : { conversation: address };
  const session = sessionAt(open, where);
  if (session === null) return;
  ours.set(keyOf(project, address), [...(ours.get(keyOf(project, address)) ?? []), text]);
  try {
    await session.prompt(text, [], { queue: 'followUp' });
  } catch {
    // A conversation that will not take another message is a conversation that
    // has ended. The line said out loud before this is the answer either way.
  }
}

/** Messages this app queued for itself, per conversation. Drawn in the waiting
 *  line they read as something somebody typed and is waiting for, and they are
 *  neither. */
const ours = new Map<string, readonly string[]>();

/** An answer off the wire, or null when it is not one. */
function readAnswer(value: unknown): ExtensionAnswer | null {
  const one = value as { kind?: unknown; value?: unknown } | null;
  if (one === null || typeof one !== 'object') return null;
  if (one.kind === 'confirm') return { kind: 'confirm', value: one.value === true };
  if (one.kind === 'select' || one.kind === 'input' || one.kind === 'editor') {
    const text = typeof one.value === 'string' ? one.value : null;
    return { kind: one.kind, value: text };
  }
  return null;
}

/**
 * Questions add-ons have asked, waiting for an answer.
 *
 * Keyed by a request id that only ever goes up, so an answer that arrives twice
 * settles once and an answer to a question that has gone comes back harmless
 * rather than granting something. A stop, a close or a window going away
 * settles what is left as cancelled: nothing is ever left waiting for a screen
 * that is not there.
 */
const addonAsks = new Map<
  string,
  { settle: (answer: ExtensionAnswer) => void; cancel: () => void; where: Where }
>();

let addonAsksSoFar = 0;

/** The answer an add-on gets when its question cannot be put to anybody. */
function nothingToAsk(ask: ExtensionAsk): ExtensionAnswer {
  if (ask.kind === 'confirm') return { kind: 'confirm', value: false };
  if (ask.kind === 'select') return { kind: 'select', value: null };
  if (ask.kind === 'editor') return { kind: 'editor', value: null };
  return { kind: 'input', value: null };
}

/** Settle every question that belongs to a conversation, as cancelled. Used
 *  when its run stops and when the project closes. */
function withdrawAsks(where: Where): void {
  for (const one of [...addonAsks.values()]) {
    if (where.project !== undefined && one.where.project !== where.project) continue;
    if (where.conversation !== undefined && one.where.conversation !== where.conversation) continue;
    one.cancel();
  }
}

/**
 * Put an add-on's question to the window and wait for the answer.
 *
 * The window is the only thing that can answer: with none, or with a request
 * the window never answers, the result is a cancellation in the shape of the
 * question. A timeout the add-on asked for is honoured here rather than trusted
 * to the renderer.
 */
function askTheWindowFor(
  open: { path: string },
  from: Speaking,
): (ask: ExtensionAsk, requestIdFromRuntime?: string) => Promise<ExtensionAnswer> {
  return (ask: ExtensionAsk, requestIdFromRuntime?: string) =>
    new Promise<ExtensionAnswer>((resolve) => {
      const win = mainWindow;
      if (win === null || win.isDestroyed()) {
        resolve(nothingToAsk(ask));
        return;
      }
      addonAsksSoFar += 1;
      const requestId = requestIdFromRuntime ?? `addon-${String(addonAsksSoFar)}`;
      const where: Where = {
        project: open.path,
        ...(from.address === null ? {} : { conversation: from.address }),
      };
      let bell: ReturnType<typeof setTimeout> | undefined;
      const settle = (answer: ExtensionAnswer): void => {
        if (!addonAsks.has(requestId)) return;
        addonAsks.delete(requestId);
        if (bell !== undefined) clearTimeout(bell);
        resolve(answer);
      };
      const cancel = (): void => settle(nothingToAsk(ask));
      addonAsks.set(requestId, { settle, cancel, where });
      const patience = ask.kind === 'editor' ? null : ask.timeoutMs;
      if (patience !== null) {
        bell = setTimeout(() => settle(nothingToAsk(ask)), patience);
        (bell as unknown as { unref?: () => void }).unref?.();
      }
      win.webContents.send(CHANNEL.extensionAsk, {
        ...ask,
        requestId,
        project: open.path,
        conversation: from.address,
      });
    });
}

/** Cancel exactly one child-originated renderer request. */
function cancelAddonAsk(requestId: string): void {
  addonAsks.get(requestId)?.cancel();
}

/**
 * One run per folder.
 *
 * Two chats may work in the same workspace; they may not write it at the same
 * minute. A run holds its folder for its whole length — every tool, every child
 * and the pause for an answer — and the next one waits in arrival order.
 */
const workspaceLocks = new WorkspaceLocks();

/** The run each conversation currently has going, so a second message from the
 *  same chat joins its own run rather than queueing behind it. */
const runsHere = new Map<string, { key: string; runId: string }>();

/** The runs waiting for the folder, kept by conversation in arrival order, so
 *  taking the line back can actually stop them: the words are not in Pi's
 *  queue, so Pi cannot. Each carries the folder it was queued for as it was at
 *  send time — cancelling asks the lock for that, not for whatever the chat is
 *  pointed at now. */
const waitingForTheFolder = new Map<string, readonly WaitingSend[]>();

let runsSoFar = 0;

/**
 * Every terminal this app has open.
 *
 * Output is forwarded to the window as it arrives, chunk by chunk: a terminal
 * is a stream, not a document, and buffering it until something asks would make
 * a build log arrive in one lump at the end.
 */
const terminals = new Terminals(
  (chunk) => {
    const win = mainWindow;
    if (win === null || win.isDestroyed()) return;
    win.webContents.send(CHANNEL.terminalData, chunk);
  },
  (exit) => {
    const win = mainWindow;
    if (win === null || win.isDestroyed()) return;
    win.webContents.send(CHANNEL.terminalExit, exit);
  },
);

/**
 * Take the messages waiting for the folder out of the queue.
 *
 * The words belong to the window until the run has actually started, so taking
 * them back has to cancel the wait itself: resolving the ticket as cancelled is
 * what stops the send, and returning the words is what puts them in the box.
 * Everything this conversation has waiting comes back, in the order it was
 * asked for. Empty when this conversation is not the one waiting.
 */
function takeBackFromTheFolder(open: Workspace<Held>, where: Where): readonly string[] {
  const session = sessionAt(open, where);
  if (session === null) return [];
  const whose = keyOf(open.path, addressOf(open.held, session));
  const waiting = waitingForTheFolder.get(whose) ?? [];
  waitingForTheFolder.delete(whose);
  for (const one of waiting) workspaceLocks.cancel(one.workspace, one.id);
  return waiting.map((one) => one.text);
}

/**
 * What is waiting for this folder, said to the window whole, every time it
 * changes.
 *
 * The shell holds these, so the shell is the one that can describe the line. A
 * window adding one event and removing another would have to pair them by the
 * words in them, and two sends of the same sentence cannot be told apart that
 * way.
 */
function tellTheFolderLine(
  open: Workspace<Held>,
  address: string,
  waiting: readonly WaitingSend[],
): void {
  send(open.path, { type: 'queued-for-folder', waiting }, address);
}

/** How heavy the system prompt was on the last call of each conversation. Read
 *  by the diagnostics, drawn nowhere. */
const promptSizes = new Map<string, number>();

/**
 * One event on its way to the window, said in the window's terms.
 *
 * Two things: a failure arrives in somebody else's words and is made plain, and
 * the waiting line has this app's own messages taken out of it. Carrying a list
 * on puts a message behind the run — which is right, and which Pi reports as a
 * queued message like any other. Drawn, it reads as something the person typed
 * and is waiting for, and it is neither.
 */
function enrichForTheWindow(project: string, address: string, event: AgentEvent): AgentEvent {
  if (event.type === 'error') return { type: 'error', message: plainMessage(event.message) };
  if (event.type === 'queued') {
    const mine = ours.get(keyOf(project, address)) ?? [];
    if (mine.length === 0) return event;
    return {
      type: 'queued',
      steering: withoutOurs(event.steering, mine),
      followUp: withoutOurs(event.followUp, mine),
    };
  }
  // And once one of ours has begun, it is not waiting any more.
  if (event.type === 'message-started') {
    const key = keyOf(project, address);
    const mine = ours.get(key);
    if (mine !== undefined) ours.set(key, drainStarted(mine, event.text));
  }
  return event;
}

/**
 * The project's own checks, for a goal to be measured against.
 *
 * What the project already says about itself: `run_checks` where there is a
 * checks file, its typecheck where there is a tsconfig, and an honest "no
 * checks" where there is neither. A check that did not run is never a check
 * that passed.
 */
async function runProjectChecks(
  project: string,
  address: string,
): Promise<{ passed: boolean; reason: string } | null> {
  const open = projectAt({ project });
  if (open === null) return null;
  const folder = folderFor(open, address === '' ? {} : { conversation: address });
  const entries = await readdir(folder).catch(() => [] as string[]);
  const hasTs = entries.includes('tsconfig.json') || entries.includes('tsconfig.base.json');
  if (!hasTs) return null;
  const ran = await runHelper('npx', ['--no-install', 'tsc', '--noEmit'], {
    folder,
    patience: 90_000,
  });
  if (notHere(ran)) return null;
  if (ran.code === 0) return { passed: true, reason: 'the typecheck passed.' };
  return { passed: false, reason: ran.said.trim().slice(0, 2000) || 'the typecheck failed.' };
}

/**
 * Graphe's own block, built fresh for the turn that is about to run.
 *
 * The checklist as it stands, the goal it is working toward, the rules that
 * hold whatever else is installed, and the two notes most worth carrying. Never
 * captured once and reused: the list moves during a turn, and a block captured
 * when the conversation opened is wrong by the second reply.
 */
async function standingBlockFor(project: string, address: string): Promise<string | null> {
  /* Said in the block and set as `TMPDIR` for every child started in this
     conversation's folder, so the two cannot say different places. */
  const scratch = scratchFor(project, address);
  const open = projectAt({ project });
  if (open !== null) {
    scratchUnder(folderFor(open, address === '' ? {} : { conversation: address }), scratch);
  }
  const stored = await listNow(project, address).catch(() => null);
  const goal = await GoalFile.read(project, app.getPath('userData'), address).catch(() => null);
  const how = stored === null ? null : progress(stored.tasks);
  return standingBlock({
    list:
      stored === null || how === null || how.total === 0
        ? null
        : {
            markdown: toMarkdown(stored.tasks.slice(0, MOST_ROWS)),
            done: how.done,
            total: how.total,
            rows: stored.tasks.length,
          },
    goal: goal !== null && goal.status === 'active' ? goal.objective : null,
    /* The two notes most worth carrying. They used to be prepended to the first
       message of a sitting and nothing else, so after the conversation was
       tidied up they were gone — and a long job is exactly the one that gets
       tidied. Bounded on purpose: memory is not the job. */
    notes: await notesFor(project, address),
    scratch: scratch,
    /* Only ever said when somebody asked for a language other than the
       request's own. The default costs the prompt nothing. */
    language: (await preferences().catch(() => null))?.all().replyLanguage ?? null,
  });
}

/* -------------------------------------------------------------------------- */
/* Somewhere of its own to write                                               */
/* -------------------------------------------------------------------------- */

/**
 * A folder each conversation may write anything temporary into.
 *
 * Nothing gave a run a place, so the model picked `/tmp`, named folders after
 * itself and nothing ever removed them: twenty-two gigabytes in a day on this
 * machine. This is a real path, said in the standing block and set as `TMPDIR`
 * for every child, and it goes when the conversation does.
 */
function scratchFor(project: string, address: string): string {
  const leaf = (one: string): string =>
    (one.split(/[\\/]+/).filter((part) => part !== '').pop() ?? 'graphe')
      .replace(/[^a-zA-Z0-9_.-]/g, '-')
      .slice(0, 60);
  const where = join(app.getPath('userData'), 'scratch', leaf(project), leaf(address || 'shared'));
  try {
    mkdirSync(where, { recursive: true });
  } catch {
    // A folder that cannot be made is a folder nothing writes to; the child
    // falls back to the machine's own temporary folder.
  }
  return where;
}

/** How long a scratch folder nobody has touched is kept. */
const SCRATCH_DAYS = 7;

/** And how long a copy whose branch has already landed is. */
const SETTLED_DAYS = 14;

/** Everything under `scratch` that nothing has written to in a week. Run on the
 *  way in, where a sweep costs nobody anything. */
async function sweepScratch(): Promise<void> {
  const root = join(app.getPath('userData'), 'scratch');
  const cut = Date.now() - SCRATCH_DAYS * 24 * 60 * 60 * 1000;
  const projects = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const one of projects) {
    if (!one.isDirectory()) continue;
    const inside = join(root, one.name);
    const each = await readdir(inside, { withFileTypes: true }).catch(() => []);
    for (const other of each) {
      const where = join(inside, other.name);
      const when = await stat(where).catch(() => null);
      if (when === null || when.mtimeMs >= cut) continue;
      await rm(where, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* When something goes wrong on our side                                       */
/* -------------------------------------------------------------------------- */

/** Everything this app writes down about itself. Secrets masked before a line
 *  reaches disk; never a transcript, never a key. */
const log = openLog(join(app.getPath('userData'), 'logs'));
// The ceiling and the per-turn numbers the supervisor records have nowhere to
// go in a shipped app otherwise: `console.info` is thrown away there.
noteRuntimeLog((what, extra) => log.line('info', what, extra));

/** Every process this app starts, so quitting takes them with it. Helpers,
 *  servers, checks, language servers, browsers and the children an add-on's
 *  tool spawned — none of them appeared anywhere before, and none of them died
 *  with the app. */
const spawned = ledger();
watchWhatWeStart({
  started: (one) => spawned.note({ ...one, at: Date.now() }),
  ended: (pid) => spawned.gone(pid),
});

/** The window is reloaded once after it stops, never in a loop. */
let reloadedAlready = false;

/** Whether `npm` is on the path. Add-ons install through Pi's package manager,
 *  which shells out to it; helpers do not need it. Null until asked. */
let npmIsHere: boolean | null = null;

/** Whether Homebrew is on the path, asked once. It decides whether the npm line
 *  on the add-ons screen offers `brew install node` or the download page on its
 *  own. */
let brewIsHere: boolean | null = null;

/** One calm card, and something to send. Said as a notice rather than an error
 *  on a conversation: nothing the person asked for went wrong. */
function sayWentWrong(message: string): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  send(null, {
    type: 'notice',
    what: WENT_WRONG,
    because: plainMessage(message),
    actions: [{ id: 'copy-diagnostics', label: 'Copy diagnostics' }],
  });
}

const WENT_WRONG = 'Something went wrong on my side. Nothing you asked for was lost.';

/** Everything the diagnostics bundle needs from this process. */
async function diagnosticsNow(): Promise<string> {
  return saysDiagnostics(
    await gather({
      version: app.getVersion(),
      userData: app.getPath('userData'),
      versions: {
        electron: process.versions.electron,
        node: process.versions.node,
        chromium: process.versions.chrome,
      },
      extensions: [],
      whyStopped: whyStopped(),
      recent: log.recent,
    }),
  );
}

/**
 * Why the last job stopped, on one screen.
 *
 * The last continuation decision, how the run ended, what the add-ons are, and
 * anything that ran past its hook budget. When a friend says "it stopped", this
 * is the thing worth sending.
 */
function whyStopped(): string {
  const screens: string[] = [saysMarks(report())];
  for (const one of workspaces.open) {
    for (const conversation of one.held.sessions.open) {
      const address = conversation.path;
      const last = continuations.lastMove(one.path, address);
      if (last === null) continue;
      screens.push(
        `${basename(one.path)} · ${address}`,
        saysWhyStopped({
          decided: {
            kind: last.move.kind,
            why: last.move.kind === 'send' ? last.move.why : null,
            said: last.move.kind === 'rest' ? (last.move.said ?? '') : last.move.said,
          },
          endedHow: null,
          list: null,
          rounds: { sent: last.move.state.rounds, stuck: last.move.state.stuckRounds },
          blockedStreak: null,
          promptCharacters: promptSizes.get(keyOf(one.path, address)) ?? null,
          addons: conversation.held.addons.map((addon) => ({
            name: addon.name,
            says: addon.says,
            policy: addon.policy,
          })),
          overruns: conversation.held.hookOverruns,
        }),
      );
    }
  }
  return screens.length <= 1
    ? `${screens[0] ?? ''}\n\nNothing has stopped yet this sitting.`.trim()
    : screens.join('\n\n');
}

/** The menu is data; the presses are here. Attached by id so the template stays
 *  something a test can read without Electron. */
function withMenuClicks(template: readonly MenuItem[]): readonly MenuItem[] {
  const press = (id: string): (() => void) | undefined => {
    if (id === MENU_IDS.openFolder) {
      return () => {
        if (mainWindow !== null && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(CHANNEL.fromMenu, { id });
        }
      };
    }
    if (id === MENU_IDS.newConversation) {
      return () => {
        if (mainWindow !== null && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(CHANNEL.fromMenu, { id });
        }
      };
    }
    if (id === MENU_IDS.diagnostics) {
      return () => {
        void diagnosticsNow().then((text) => clipboard.writeText(text));
      };
    }
    if (id === MENU_IDS.releaseNotes) {
      return () => {
        void shell.openExternal(RELEASE_NOTES);
      };
    }
    return undefined;
  };
  const walk = (items: readonly MenuItem[]): MenuItem[] =>
    items.map((one) => {
      const click = one.id === undefined ? undefined : press(one.id);
      return {
        ...one,
        ...(click === undefined ? {} : { click }),
        ...(one.submenu === undefined ? {} : { submenu: walk(one.submenu) }),
      } as MenuItem;
    });
  return walk(template);
}

const RELEASE_NOTES = 'https://github.com/AadiXC0DE/graphe/releases';

/* -------------------------------------------------------------------------- */
/* What this machine has, and what is newer than it                            */
/* -------------------------------------------------------------------------- */

/**
 * Whether git is here at all.
 *
 * A fresh Mac has no command line tools, and the first `git init` puts Apple's
 * installer dialog on screen from inside "open folder" — where it reads as the
 * app failing. Asked once, at launch, with a short patience: a `git` that does
 * not answer in three seconds is one to say something about, not to wait on.
 */
let gitIsHere: boolean | null = null;

/** Whether npm is here, asked once. The same answer the add-on shelf uses. */
async function npmInReach(): Promise<boolean> {
  npmIsHere ??= await npmOnPath();
  return npmIsHere;
}

async function probeGit(): Promise<boolean> {
  if (gitIsHere !== null) return gitIsHere;
  const ran = await runHelper('git', ['--version'], { folder: homedir(), patience: 3_000 }).catch(
    () => null,
  );
  gitIsHere = ran !== null && !notHere(ran) && ran.code === 0;
  log.line('info', 'git', { here: gitIsHere });
  return gitIsHere;
}

/**
 * Everything true of this machine rather than of one conversation, kept so the
 * window can ask for it as well as be told.
 *
 * Told once, at launch, into nothing: a window that is still loading misses the
 * push, and on a first launch there is no conversation for it to land in
 * either. Kept here, and asked for by the window when it is up.
 */
const appWide: AppNotice[] = [];

function sayAppWide(one: AppNotice): void {
  if (!appWide.some((each) => each.id === one.id)) appWide.push(one);
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.appNotice, one);
}

/** What is missing, probed now and remembered. Both probes answer from what
 *  they found the first time, so asking again costs nothing. */
async function whatIsMissing(): Promise<readonly AppNotice[]> {
  const said = appWideFor({ git: await probeGit(), npm: await npmInReach() });
  for (const one of said) if (!appWide.some((each) => each.id === one.id)) appWide.push(one);
  return said;
}

/** Once a day, and never in the way. A failure is silent: whether somebody is
 *  on the newest build is not worth an error card. */
const LOOK_FOR_A_NEWER_ONE_EVERY = 24 * 60 * 60 * 1000;

async function newerRelease(): Promise<string | null> {
  try {
    const answer = await fetch('https://api.github.com/repos/AadiXC0DE/graphe/releases/latest', {
      signal: AbortSignal.timeout(5_000),
      headers: { accept: 'application/vnd.github+json' },
    });
    if (!answer.ok) return null;
    const body = (await answer.json()) as { tag_name?: unknown };
    const tag = typeof body.tag_name === 'string' ? body.tag_name.replace(/^v/, '') : '';
    if (tag === '' || tag === app.getVersion()) return null;
    return isNewer(tag, app.getVersion()) ? tag : null;
  } catch {
    return null;
  }
}

/** Plain three-number comparison. Anything it cannot read is not newer, which
 *  is the safe way round for a banner. */
function isNewer(candidate: string, mine: string): boolean {
  const parts = (one: string): number[] =>
    one.split('.').map((piece) => Number.parseInt(piece, 10) || 0);
  const [a, b] = [parts(candidate), parts(mine)];
  for (let at = 0; at < 3; at += 1) {
    const left = a[at] ?? 0;
    const right = b[at] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

/** How somebody on this build gets the next one. The one command, so a row can
 *  offer it to be copied rather than describing it. */
const UPGRADE = 'brew upgrade --cask graphe';

function watchForANewerOne(): void {
  const look = (): void => {
    void newerRelease().then((tag) => {
      if (tag === null) return;
      // A row of its own, not a line in whichever conversation happens to be
      // open. With no project open the thread line went nowhere at all.
      if (mainWindow !== null && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(CHANNEL.newerVersion, { version: tag, upgrade: UPGRADE });
      }
      send(null, {
        type: 'notice',
        what: `${tag} is out.`,
        because: `Upgrade with ${UPGRADE}.`,
        actions: [{ id: 'release-notes', label: 'What changed' }],
      });
    });
  };
  look();
  setInterval(look, LOOK_FOR_A_NEWER_ONE_EVERY).unref();
}

/* -------------------------------------------------------------------------- */
/* What this has left lying around                                             */
/* -------------------------------------------------------------------------- */

/**
 * Everything under the app's own folder that could be swept, and whether it is
 * holding work.
 *
 * Nothing pruned this before: on the machine this was written on the folder had
 * grown to 3.4 GB — worktrees 1.7, board copies 1.5 — and the only sweep that
 * existed removed checkouts of projects that no longer exist. A checkout with
 * unlanded work in it is never swept, whatever its age.
 */
async function whatIsLyingAround(): Promise<readonly Sweepable[]> {
  const userData = app.getPath('userData');
  const live = await liveWriters();
  const all: Sweepable[] = [];
  const walk = async (folder: string, kind: Sweepable['kind']): Promise<void> => {
    const names = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const one of names) {
      const path = join(folder, one.name);
      const when = await stat(path).catch(() => null);
      if (when === null) continue;
      all.push({
        path,
        kind,
        at: when.mtimeMs,
        holdsWork: await holdsWorkIn(path, kind),
        // A folder with a run writing in it is not finished with, whatever its
        // age: what it is making is in no save and no version.
        inUse: live.who(path),
      });
    }
  };
  // Worktrees are two deep — one folder per project, one per conversation.
  const projects = await readdir(join(userData, 'worktrees'), { withFileTypes: true }).catch(
    () => [],
  );
  for (const one of projects) {
    if (one.isDirectory()) await walk(join(join(userData, 'worktrees'), one.name), 'checkout');
  }
  await walk(join(userData, 'copies'), 'copy');
  await walk(join(userData, 'kept-aside'), 'kept-aside');
  await walk(sessionsFolder(), 'transcript');
  await walk(join(userData, 'builds'), 'build');
  return all;
}

/** Whether anything under this folder is work nobody has taken in yet. Asked of
 *  git for a checkout; a copy or a kept-aside folder is work by definition
 *  until somebody has looked at it. */
async function holdsWorkIn(path: string, kind: Sweepable['kind']): Promise<boolean> {
  if (kind === 'transcript' || kind === 'build') return false;
  if (kind === 'kept-aside') return true;
  if (!existsSync(join(path, '.git'))) return false;
  const ran = await gitRunHereFor()(['status', '--porcelain'], { cwd: path }).catch(() => null);
  return ran !== null && ran.code === 0 && (ran.out ?? '').trim() !== '';
}

/** What this conversation would find worth remembering, for the standing block.
 *  Two at most, and never a reason to fail a turn. */
async function notesFor(project: string, address: string): Promise<readonly string[]> {
  const open = projectAt({ project });
  const session = open === null ? null : sessionAt(open, address === '' ? {} : { conversation: address });
  if (session === null) return [];
  try {
    return (await session.recall('', 2)).map((one) => one.content);
  } catch {
    // A memory that will not answer is a memory not worth a sentence.
    return [];
  }
}

/** Pieces the conversation has already been told are parked. Once each: a
 *  piece that asks twice is one question, not two. */
const saidItIsWaiting = new Set<string>();

/**
 * A piece on the board is waiting on a person.
 *
 * Correct behaviour on the board's part — a question is always asked before the
 * thing it is about happens — but the conversation that set it going never
 * heard, so it read as work that had gone quiet. Said once, as a notice rather
 * than an error: nothing failed.
 */
function sayThePieceIsWaiting(project: string, id: string, doing: string): void {
  if (saidItIsWaiting.has(id)) return;
  saidItIsWaiting.add(id);
  const open = projectAt({ project });
  const at = open?.held.sessions.current?.path;
  send(
    project,
    {
      type: 'notice',
      what: `“${doing}” is waiting for your answer on the board.`,
      because: 'It has stopped where it is until you say. Nothing else has changed.',
    },
    at,
  );
  // And the loop stands down: somebody is being asked, which is holding rather
  // than stalling.
  if (at !== undefined) holdForAnswer(project, at, true);
}

/**
 * Which agent runtime is actually here.
 *
 * The whole product is a layer over it, and it is pre-1.0 with no semver
 * promise — three SDK-breaking changes in six weeks. The pin says which one
 * this was built against; this says which one is running, so a mismatch is a
 * line in the log rather than a Tuesday spent on a bug that was an upgrade.
 */
async function runtimeVersion(): Promise<string | null> {
  const raw = await readFile(
    join(app.getAppPath(), 'node_modules', '@earendil-works', 'pi-coding-agent', 'package.json'),
    'utf8',
  ).catch(() => null);
  if (raw === null) return null;
  try {
    const held = JSON.parse(raw) as { version?: unknown };
    return typeof held.version === 'string' ? held.version : null;
  } catch {
    return null;
  }
}

async function sayIfTheRuntimeIsNotThePinnedOne(): Promise<void> {
  const raw = await readFile(join(app.getAppPath(), 'package.json'), 'utf8').catch(() => null);
  if (raw === null) return;
  let pinned: string | null = null;
  try {
    const held = JSON.parse(raw) as { dependencies?: Record<string, string> };
    pinned = held.dependencies?.['@earendil-works/pi-coding-agent'] ?? null;
  } catch {
    pinned = null;
  }
  const here = await runtimeVersion();
  if (pinned === null || here === null || pinned === here) return;
  log.line('warn', 'the agent runtime is not the pinned one', { pinned, here });
  send(null, {
    type: 'notice',
    what: `This is running agent runtime ${here}, and it was built against ${pinned}.`,
    because: 'Worth knowing if something behaves oddly: it is the layer everything here sits on.',
  });
}

const awayDesks = new Map<string, AwayDesk>();

/** Whether the folder this board belongs to is being held read-only. A board
 *  outlives the window that opened it, and a folder nobody has open is a folder
 *  nobody has put in Plan. */
function planHeldOn(path: string): boolean {
  return projectAt({ project: path })?.held.planMode === true;
}

function deskFor(path: string, name: string): AwayDesk {
  const already = awayDesks.get(path);
  if (already !== undefined) return already;
  const history = new ProjectHistory(path);
  // Board work now always gets the full sheet (4 at a time) — every piece
  // asked to run in parallel starts in parallel, like "gets on with it" mode.
  // The old roomHere/pressure gate throttled 4 → 1 on 8–16 GB machines and is
  // what made "Waiting its turn" fill the board.
  const bench = new Workbench({ history, under: awayFolder(path), atOnce: AT_A_TIME });
  const desk: AwayDesk = {
    path,
    name,
    history,
    bench,
    chain: new Following({
      ask: (doing, where) => {
        bench.ask(doing, where);
      },
      stopped: (id, trouble) => {
        bench.stopped(id, trouble);
      },
      stateOf: (id) => bench.pieces.find((one) => one.id === id)?.state ?? null,
    }),
    after: new Map(),
    asked: 0,
    runs: new Map(),
    spend: new SpendRecorder(),
    costs: new Map(),
    saids: new Map(),
    unseen: false,
    starting: false,
    again: false,
    goals: new Set(),
  };
  awayDesks.set(path, desk);
  return desk;
}

/** Four hours is long enough for a real overnight job and short enough that a
 *  stuck loop cannot empty an account. Goal runs get this wall clock; ordinary
 *  background work keeps the ordinary command ceilings. */
const GOAL_WALL_MS = 4 * 60 * 60 * 1000;

/** One line about what a piece of work did, out of what it actually said. */
function saidBriefly(text: string): string | null {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one === '') return null;
  const stop = one.search(/[.!?](\s|$)/);
  const sentence = stop === -1 ? one : one.slice(0, stop + 1);
  return sentence.length > 160 ? `${sentence.slice(0, 159)}…` : sentence;
}

/** The last thing one said, whether it is still going or was read back off the
 *  disk after a quit. */
function lastSaidBy(desk: AwayDesk, id: string): string {
  const live = desk.runs.get(id)?.said ?? '';
  return live === '' ? desk.saids.get(id) ?? '' : live;
}

/** One piece of work, whether it is on the board or still waiting for another to
 *  finish. One waiting has no copy and no result, which is exactly a piece of
 *  work that has not had its turn. */
function pieceFor(desk: AwayDesk, id: string): PieceOfWork | null {
  const on = desk.bench.pieces.find((one) => one.id === id);
  if (on !== undefined) return on;
  const held = desk.chain.one(id);
  if (held === null) return null;
  return {
    id: held.id,
    doing: held.doing,
    state: 'waiting',
    folder: null,
    version: null,
    picture: null,
    at: held.at,
    trouble: null,
  };
}

/** Write down where one piece of work stands. Called wherever it moves, so the
 *  note on the disk is never behind the board on the screen by more than the
 *  write itself. */
function noteDown(desk: AwayDesk, id: string): void {
  const piece = pieceFor(desk, id);
  if (piece === null) return;
  void notes().note(
    noteOf(piece, {
      project: desk.path,
      name: desk.name,
      owner: us,
      says: saidBriefly(lastSaidBy(desk, id)),
      spent: desk.costs.get(id) ?? null,
      after: desk.after.get(id) ?? null,
    }),
  );
}

function noteEveryone(desk: AwayDesk): void {
  for (const piece of desk.bench.pieces) noteDown(desk, piece.id);
  for (const held of desk.chain.waiting) noteDown(desk, held.id);
}

function forgetNote(desk: AwayDesk, id: string): void {
  desk.costs.delete(id);
  desk.saids.delete(id);
  desk.after.delete(id);
  void notes().forget(desk.path, id);
}

/** A name nothing else here has, on the board or waiting behind it. */
function nextName(desk: AwayDesk): string {
  const taken = new Set<string>([
    ...desk.bench.pieces.map((one) => one.id),
    ...desk.chain.waiting.map((one) => one.id),
  ]);
  let number = desk.asked;
  let name = '';
  do {
    number += 1;
    name = `work-${String(number)}`;
  } while (taken.has(name));
  desk.asked = number;
  return name;
}

/** What one is waiting for, as its card reads it. Null once the one it followed
 *  has been let go — there is nothing left to point at. */
function afterFor(desk: AwayDesk, id: string): AwayAfter | null {
  const which = desk.after.get(id);
  if (which === undefined) return null;
  const doing = pieceFor(desk, which)?.doing;
  if (doing === undefined) return null;
  return { id: which, doing, says: afterWords.waits(doing) };
}

function awayPieces(desk: AwayDesk): readonly AwayPiece[] {
  // One numbering for the whole board, so every piece is called the same thing.
  const numbering = waysNumbering(desk.bench.pieces);

  const on: AwayPiece[] = desk.bench.pieces.map((piece) => {
    const run = desk.runs.get(piece.id);
    const asked = run?.held.first ?? null;
    return {
      id: piece.id,
      doing: piece.doing,
      state: piece.state,
      at: piece.at,
      picture: piece.picture,
      says: saidBriefly(lastSaidBy(desk, piece.id)),
      trouble: piece.trouble,
      spent: desk.costs.get(piece.id) ?? null,
      // What it changed, so two pieces meeting on one file can be said before
      // a set goes in rather than discovered part way through it.
      touches: piece.touches ?? null,
      question:
        asked === null
          ? null
          : {
              callId: asked.callId,
              question: asked.question,
              detail: asked.detail,
              consequence: asked.consequence,
            },
      after: afterFor(desk, piece.id),
      oneOf: numbering.get(piece.id) ?? null,
    };
  });
  // Waiting for another is waiting, so it is drawn in the same band as anything
  // else that has not had its turn — with the one line saying what it is for.
  for (const held of desk.chain.waiting) {
    on.push({
      id: held.id,
      doing: held.doing,
      state: 'waiting',
      at: held.at,
      picture: null,
      says: null,
      trouble: null,
      spent: null,
      question: null,
      after: afterFor(desk, held.id),
    });
  }
  return on;
}

function awayNow(path: string): Away {
  const desk = awayDesks.get(path);
  if (desk === undefined) {
    return { pieces: [], atOnce: AT_A_TIME, spent: null, sinceYouWere: null };
  }
  const pieces = awayPieces(desk);
  return {
    pieces,
    atOnce: desk.bench.atOnce,
    spent: desk.spend.ledger?.total() ?? null,
    sinceYouWere: desk.unseen ? saysWhileAway(pieces) : null,
  };
}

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

function pushAway(path: string): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.awayChanged, { project: path, away: awayNow(path) });
}

/* ------------------------------------------------------------ being told */

/** Bring the window back, making one if it has been closed. Somebody already
 *  looking at it is left alone — taking focus from a person mid-sentence is not
 *  bringing them to anything. */
function showTheWindow(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  createWindow();
}

/** There is a window to be answered in. Made only when there is not. */
function makeSureThereIsAWindow(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) return;
  createWindow();
}

/**
 * The way this person asked to hear about one thing that happened.
 *
 * What to do is `work/notify.ts`; this only does it. Nothing here may throw:
 * being told is the least important thing happening at this moment, and a run
 * that fell over on a dock that does not exist would be absurd.
 */
function tellThemAbout(because: Because, title: string, body: string, path: string): void {
  const prefs = preferencesNow?.all() ?? null;
  const told = howToTell(because, {
    finished: asTelling(prefs?.whenRunFinishes),
    needsYou: asTelling(prefs?.whenSomethingNeedsYou),
    inFront: mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.isFocused(),
  });
  if (told === 'nothing') return;
  const sound = makesASound(told, prefs?.notifySound === true);
  if (told === 'bounce') {
    bounceTheDock();
    if (sound) makeANoise();
    return;
  }
  tellThem(title, body, path, sound);
}

/** The icon asking for a person: the Dock on macOS, the taskbar elsewhere. */
function bounceTheDock(): void {
  try {
    if (app.dock !== undefined) app.dock.bounce('informational');
    else if (mainWindow !== null && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  } catch {
    // A dock that will not bounce is not worth a word to anybody.
  }
}

function makeANoise(): void {
  try {
    shell.beep();
  } catch {
    // Same.
  }
}

/** The dot Windows draws over a taskbar icon. It takes a picture, not a number. */
let dot: Electron.NativeImage | null = null;
function waitingDot(): Electron.NativeImage {
  if (dot !== null) return dot;
  const size = 32;
  const pixels = Buffer.alloc(size * size * 4);
  for (let at = 0; at < size * size; at += 1) {
    const x = (at % size) - size / 2 + 0.5;
    const y = Math.floor(at / size) - size / 2 + 0.5;
    const edge = Math.max(0, Math.min(1, size / 2 - 1 - Math.hypot(x, y)));
    // Premultiplied BGRA, which is the order a bitmap is read in here.
    pixels.set([0x2e, 0x5c, 0xe8, 0xff].map((one) => Math.round(one * edge)), at * 4);
  }
  dot = nativeImage.createFromBitmap(pixels, { width: size, height: size });
  return dot;
}

/**
 * How many pieces are waiting to be looked at, on the app's icon.
 *
 * Every open project's queue counted together, because the icon is one icon.
 * Cleared at zero: a badge saying 0 is a badge saying there is something.
 */
function showWhatIsWaiting(): void {
  try {
    const on = preferencesNow?.all().badgeDock !== false;
    let count = 0;
    for (const one of workspaces.open) count += waitingToBeSeen(one.held.review);
    const badge = badgeFor(count, on);
    if (app.dock !== undefined) app.dock.setBadge(badge);
    else if (process.platform === 'win32') {
      mainWindow?.setOverlayIcon(badge === '' ? null : waitingDot(), badge === '' ? '' : `${badge} waiting`);
    } else app.setBadgeCount(badge === '' ? 0 : count);
  } catch {
    // Nothing about a badge is worth failing anything else over.
  }
}

/** One sentence on somebody's screen. Pressing it brings them back to the thing
 *  it is about. Silent where the system has no way to show one. */
function tellThem(title: string, body: string, path: string, sound = false): void {
  if (!Notification.isSupported()) {
    sayNotificationsAreOff(title, body);
    return;
  }
  try {
    const notice = new Notification({ title, body, silent: !sound });
    notice.on('click', () => {
      showTheWindow();
      pushAway(path);
    });
    notice.show();
  } catch {
    // A machine that will not show one is not a reason to stop the work — but
    // somebody who walked away expecting to be told deserves to know they were
    // not going to be.
    sayNotificationsAreOff(title, body);
  }
}

/** One row on Behaviour or Notifications, narrowed to what it is allowed to
 *  hold. Null for anything this does not recognise, which the caller reads as
 *  "leave the preferences alone". */
function onePreference(which: unknown, value: unknown): Partial<Preferences> | null {
  if (which === 'whenRunFinishes' || which === 'whenSomethingNeedsYou') {
    return { [which]: asTelling(value) };
  }
  if (which === 'replyLanguage') {
    return typeof value === 'string' ? { replyLanguage: value } : null;
  }
  if (
    which === 'nameConversations' ||
    which === 'snapBeforeApply' ||
    which === 'notifySound' ||
    which === 'badgeDock'
  ) {
    return typeof value === 'boolean' ? { [which]: value } : null;
  }
  if (which === 'customAgents') return { customAgents: asCustomAgents(value) };
  return null;
}

/** Once a sitting. macOS may refuse to deliver a notification from a bundle it
 *  has not been told to trust, and silence reads as nothing having happened. */
let saidNotificationsAreOff = false;
function sayNotificationsAreOff(title: string, body: string): void {
  if (saidNotificationsAreOff) return;
  saidNotificationsAreOff = true;
  send(null, {
    type: 'notice',
    what: `${title} ${body}`,
    because:
      process.platform === 'darwin'
        ? 'This Mac is not letting me send notifications, so I said it here instead. System Settings → Notifications turns them on.'
        : 'This computer is not letting me send notifications, so I said it here instead. Its notification settings turn them on.',
  });
}

/* ------------------------------------------------------------- doing one */

/**
 * One piece of work, from its own copy of the project to its picture.
 *
 * The session is in memory only: an unattended run has no business writing into
 * the conversation somebody left open, and nothing it says belongs in a
 * transcript they did not ask for.
 */
async function runOne(desk: AwayDesk, piece: PieceOfWork): Promise<void> {
  const folder = piece.folder;
  if (folder === null) return;

  let session: GrapheSession | null = null;
  // The one way this run can ever be answered, and it takes the decision as an
  // argument. `Unattended` never calls it of its own accord.
  const held = new Unattended((callId, decision) => session?.answer(callId, decision) ?? false);
  const run: Run = { held, session: null, said: '' };
  desk.runs.set(piece.id, run);

  // Its share of the ceiling, taken before there is a session to spend
  // anything. Stopping one of these loses nothing: it works in its own copy of
  // the project and whatever it reached is saved on the way out.
  let stopped = false;
  const admitted = fleet.begin({
    id: piece.id,
    kind: 'away',
    stop: () => {
      stopped = true;
      held.stop();
      void run.session?.stop();
    },
  });
  if (!admitted.ok) {
    desk.bench.stopped(piece.id, awayWords.overTheLimit);
    desk.runs.delete(piece.id);
    noteDown(desk, piece.id);
    stopWhatFollows(desk, piece.id, afterWords.broke);
    pushAway(desk.path);
    return;
  }

  const hear = (event: AgentEvent): void => {
    held.heard(event, Date.now());
    if (event.type === 'message-delta') run.said = `${run.said}${event.text}`.slice(0, 2000);

    // Two different things: whether the card moved, and whether anything worth
    // writing down changed. What it has cost is the second without the first.
    let moved = false;
    let changed = false;
    if (event.type === 'needs-confirmation') {
      piece.state = 'needs-you';
      desk.unseen = true;
      moved = true;
      // A question needs a person, and a person needs a window. Made if there
      // is none; never pulled in front of one somebody is already using.
      makeSureThereIsAWindow();
      const notice = saysNotice(desk.name, { doing: piece.doing, state: 'needs-you' });
      tellThemAbout('needs-you', notice.title, notice.body, desk.path);
      /* And the conversation that started it hears once. Only the board knew a
         piece was parked, so a conversation waiting on work that was itself
         waiting on a person looked stalled with nothing said. */
      sayThePieceIsWaiting(desk.path, piece.id, piece.doing);
    }
    if ((event.type === 'tool-start' || event.type === 'blocked') && piece.state === 'needs-you') {
      if (!held.isWaiting) {
        piece.state = 'running';
        moved = true;
        // Answered, so the conversation is no longer waiting on anybody, and
        // the next time this piece asks is a new question.
        saidItIsWaiting.delete(piece.id);
        const at = projectAt({ project: desk.path })?.held.sessions.current?.path;
        if (at !== undefined) holdForAnswer(desk.path, at, false);
      }
    }

    if (event.type === 'spend') {
      fleet.spent(piece.id, event.amount);
      const running = addSpend(desk.costs.get(piece.id) ?? null, event.amount);
      if (running !== null) desk.costs.set(piece.id, running);
      changed = true;
    }
    for (const also of desk.spend.observe(event)) {
      if (also.type === 'spend-summary') {
        void recents().then((list) => list.recordSpend(desk.path, also.summary.total));
      }
    }
    if (moved || changed || event.type === 'error' || event.type === 'settled') {
      noteDown(desk, piece.id);
      pushAway(desk.path);
    }
  };

  // A copy with no pieces in it fails on the first test command, which reads as
  // the work being wrong rather than the copy being empty. Stopped properly, so
  // it does not sit on the board claiming to be running.
  const fresh = await getReady(desk.path, folder);
  if (!fresh.ready) {
    desk.bench.stopped(piece.id, fresh.trouble ?? 'I could not get the copy ready.');
    fleet.ended(piece.id);
    noteDown(desk, piece.id);
    stopWhatFollows(desk, piece.id, afterWords.broke);
    pushAway(desk.path);
    return;
  }

  // Outside the try, and cleared in the finally. Declared inside it, a throw
  // from the turn jumped straight past the line that cleared it and left a
  // four-hour timer pointing at a disposed session — which fired long after,
  // announced a stop for a piece that had already failed, and repainted the
  // board with it.
  let goalTimer: ReturnType<typeof setTimeout> | undefined;

  try {
    session = await answering.open({
      projectRoot: folder,
      guard: { computerUse: await computerUseFacts() },
      browserSites: () => preferencesNow?.all().computerUse.browserSites ?? [],
      // A piece on the board is not a conversation. Four of them each loading
      // an add-on that starts turns of its own is four loops nobody asked for.
      sessionKind: 'board',
      // Nobody is sitting in front of this, so it is never given the tool that
      // stops to ask. A run that waited for an answer nobody is there to give
      // would be a night spent on a question.
      unattended: true,
      // Nobody is watching this one, and several copies really do run the same
      // start command at once, so it takes a preview address of its own.
      ownPort: true,
      onEvent: hear,
      timeline: await Timeline.open(folder),
      model: (await preferences()).all().model,
      advisor: (await preferences()).all().advisor,
      advisorThinking: (await preferences()).all().advisorThinking,
      advisorGates: (await preferences()).all().advisorGates,
      thinking: thinkingFor((await preferences()).all()),
      // The board is held before a piece gets this far, so this only catches
      // Plan arriving while the copy was being made.
      planMode: planHeldOn(desk.path),
      // A block on the canvas can name its own; everything else takes the one
      // the window is set to.
      ...(piece.model == null ? {} : { model: piece.model }),
      noteServers,
      // Background work gets the same way into Figma as the conversation does:
      // "match this to the design" is exactly the kind of thing left running.
      figmaToken: figmaCredential(),
    });
    run.session = session;
    // Every board run now gets full access like "Until it's done" — no questions,
    // no "Run an instruction I do not fully recognise?" park. The wall clock
    // stays only for true overnight goals.
    const untilDone = desk.goals.has(piece.id);
    session.goAsFarAs('doing');
    if (untilDone) {
      goalTimer = setTimeout(() => {
        held.stop();
        void session?.stop();
        desk.bench.stopped(
          piece.id,
          'I stopped after four hours so a stuck loop could not keep going overnight.',
        );
        pushAway(desk.path);
      }, GOAL_WALL_MS);
    }
    // The ceiling can be reached while this was being built, when there was no
    // session yet for it to stop.
    if (stopped) await session.stop();
    else {
      await session.prompt(piece.doing);
      // Goal timer may already have marked it stopped; only settle a live run.
      const still = desk.bench.pieces.find((one) => one.id === piece.id);
      if (still?.state === 'running') {
        await desk.bench.settle(piece.id, saysHeldWork(piece.doing));
      }
    }
  } catch (cause) {
    const raw = cause instanceof Error ? cause.message : String(cause);
    desk.bench.stopped(piece.id, plainMessage(raw));
  } finally {
    if (goalTimer !== undefined) clearTimeout(goalTimer);
    desk.goals.delete(piece.id);
    // Whatever happened, nothing is left parked on a question nobody can reach.
    // Turned down, never up: the run ending is not a person saying yes.
    held.stop();
    // A sitting nobody watched is the one whose notes would otherwise be lost
    // entirely. Awaited: the copy it learned from goes away right after this.
    if (session !== null) await session.settleUp().catch(() => false);
    session?.dispose();
    run.session = null;
    // Kept past the run itself, so the sentence beside the picture is still
    // there on a board read back off the disk.
    desk.saids.set(piece.id, run.said);
    // What it did not use goes back to whatever runs next.
    fleet.ended(piece.id);
    noteDown(desk, piece.id);
  }

  // What it made, as a picture. Quiet when it cannot be taken — a project that
  // will not build is what half of these runs are about.
  try {
    const taken = await capture({ folder, id: `away-${piece.id}` });
    if (taken !== null) desk.bench.showPicture(piece.id, taken.thumbnail);
  } catch {
    // The sentence is still true without it.
  }

  // Only if it is still on the board. One somebody stopped on their way past
  // does not get a notice saying it landed.
  const landed = desk.bench.pieces.find((one) => one.id === piece.id);
  if (landed !== undefined) {
    desk.unseen = true;
    const notice = saysNotice(
      desk.name,
      { doing: landed.doing, state: landed.state },
      saidBriefly(run.said),
    );
    tellThemAbout('finished', notice.title, notice.body, desk.path);
    tellTheConversation(desk, landed);
  }
  noteDown(desk, piece.id);
  whatFollows(desk, piece.id);
  pushAway(desk.path);

  await runWhatCan(desk);
  quitIfNothingIsLeft();
}

/**
 * What was waiting for this one.
 *
 * It landed, so what comes next is asked for — asked for, not started: it goes
 * on the board as waiting and takes its turn behind everything else, which is
 * what keeps a plan from being a way round the ceiling or round the number that
 * can go at once.
 *
 * It did not land, so nothing behind it does either. Carrying on would mean
 * working against a project that was never changed and reporting on it as
 * though it had been, which is the one answer worse than stopping.
 */
function whatFollows(desk: AwayDesk, id: string): void {
  const moved = desk.chain.finished(id);
  for (const one of [...moved.started, ...moved.stopped]) noteDown(desk, one);
}

/**
 * The conversation that asked for this piece hears that it landed.
 *
 * Through the authority rather than around it, so it is counted against the
 * same budget as every other reason to send, named in the line under the reply,
 * and left out of the waiting line. A conversation with nothing running has no
 * settle coming, so this is its settle.
 */
function tellTheConversation(desk: AwayDesk, piece: PieceOfWork): void {
  const open = projectAt({ project: desk.path });
  if (open === null) return;
  const address = piece.startedBy ?? open.held.sessions.current?.path ?? '';
  continuations.landed(desk.path, address, { id: piece.id, title: piece.doing });
  // And onto the review list. With the queue as the default there is nowhere
  // else a finished piece would be seen.
  const checkout = open.held.checkouts.get(piece.id);
  if (checkout !== undefined) {
    void noteForReview(desk.path, open.held, piece.id, checkout, 'board', piece.doing).catch(
      () => undefined,
    );
  }
  const session = sessionAt(open, address === '' ? {} : { conversation: address });
  if (session === null || session.working) return;
  void continuations.settled(desk.path, address, 'finished');
}

/** Everything behind this one, however far back, on the board saying why it will
 *  never start. */
function stopWhatFollows(desk: AwayDesk, id: string, because: string): void {
  for (const one of desk.chain.stopFollowing(id, because)) noteDown(desk, one);
}

/** Start as many as there is room for. Called when one is asked for and again
 *  whenever one finishes. */
async function runWhatCan(desk: AwayDesk): Promise<void> {
  if (desk.starting) {
    desk.again = true;
    return;
  }
  // Nothing new starts at the ceiling, and nothing is copied for it either.
  // What is waiting stays waiting: a limit is not a reason to throw away what
  // somebody asked for.
  if (!fleet.allowsNewWork) return;
  // Nor while the folder is in Plan. A piece is exactly the work the model is
  // refused for asking about — its own copy, its own money, its changes there
  // to be taken afterwards — so who put it on the board cannot be what decides
  // it. What is already going finishes; stopping it part way would lose it.
  if (planHeldOn(desk.path)) return;
  desk.starting = true;
  let began: readonly PieceOfWork[];
  try {
    // Work starts from a version. Anything unfinished becomes one first,
    // silently and without a question, exactly as going back does.
    if (await desk.history.hasUnsavedChanges()) {
      await desk.history.snapshot('Saved before working on its own');
    }
    // Board runs are now fully parallel and fully autonomous — never gated by
    // memory pressure. The sheet itself caps at AT_A_TIME (4), which is the
    // only limit; "Waiting its turn" is queue order, not a throttle.
    began = await desk.bench.begin(undefined);
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause);
    const stopped: string[] = [];
    for (const piece of desk.bench.pieces) {
      if (piece.state !== 'waiting') continue;
      desk.bench.stopped(piece.id, plainMessage(why));
      stopped.push(piece.id);
    }
    for (const id of stopped) stopWhatFollows(desk, id, afterWords.broke);
    noteEveryone(desk);
    pushAway(desk.path);
    return;
  } finally {
    desk.starting = false;
  }
  if (began.length > 0) {
    noteEveryone(desk);
    pushAway(desk.path);
  }
  for (const piece of began) void runOne(desk, piece);
  if (desk.again) {
    desk.again = false;
    await runWhatCan(desk);
  }
}

/**
 * Ask for a piece of work that carries on whether or not anybody is looking.
 *
 * With something to come after, the answer can be a refusal — asked to wait for
 * something that is waiting for it, there would be nothing left to start. Said
 * as a sentence rather than thrown: it is a decision, not a failure.
 */
/** What came of asking for one piece of background work: the name it went on
 *  the board under, or the sentence saying why it did not. The name matters
 *  because a second piece can be asked to wait for this one. */
type WentOn = { ok: true; id: string } | { ok: false; because: string };

async function keepGoing(
  path: string,
  name: string,
  doing: string,
  after: string | null = null,
  untilDone = false,
  ways: string | null = null,
  /** Which model runs it. Null takes whatever is answering, which is every
   *  route but a block on the canvas that named one. */
  model: { providerId: string; modelId: string } | null = null,
  /** The conversation that asked. Null where nobody did: the canvas, a plan
   *  picked up off the disk, a piece asked for from the board itself. */
  startedBy: string | null = null,
): Promise<WentOn> {
  const desk = deskFor(path, name);
  const id = nextName(desk);
  const at = Date.now();
  if (untilDone) desk.goals.add(id);

  if (after !== null) {
    const asked = desk.chain.hold({ id, doing, at, after, startedBy });
    if (!asked.ok) return { ok: false, because: asked.because };
    desk.after.set(id, after);
    if (asked.waits) {
      // Written down straight away, so a quit leaves the whole plan behind and
      // not only the half of it that had already started.
      const held = pieceFor(desk, id);
      if (held !== null) {
        await notes().note(noteOf(held, { project: path, name, owner: us, after }));
      }
      pushAway(path);
      return { ok: true, id };
    }
  }

  const piece = desk.bench.ask(doing, { id, at, ways, model, startedBy });
  // Written down before it starts, so a machine that loses power between the
  // asking and the first word still comes back to something waiting its turn.
  await notes().note(
    noteOf(piece, { project: path, name, owner: us, after: desk.after.get(id) ?? null }),
  );
  pushAway(path);
  await runWhatCan(desk);
  return { ok: true, id };
}

/* --------------------------------------------------------- picking it up */

/**
 * Everything that was going last time, back on its board.
 *
 * Read once, before anything is started, and the decision for each note is
 * src/work/written.ts. The two that matter: something that never got its turn
 * simply takes it now, and something that was mid-thought when the app went
 * away says so and keeps its copy — the thinking was never on the disk, and
 * pretending it can be resumed would be worse than saying it stopped.
 *
 * Everything is put back on the board before any of it is wired up again, so a
 * plan reads the same whichever order its notes came off the disk.
 */
async function pickUpWhereWeLeftOff(): Promise<void> {
  let byProject: ReadonlyMap<string, readonly Written[]>;
  try {
    byProject = await notes().everything();
  } catch {
    return;
  }

  for (const [path, written] of byProject) {
    if (!existsSync(path)) {
      // The project itself has been moved or thrown away. Its notes go with it.
      for (const one of written) await notes().forget(path, one.id);
      continue;
    }
    const desk = deskFor(path, written[0]?.name ?? basename(path));
    let start = false;
    for (const one of written) {
      // Nothing else is looking after these. One copy of the app runs at a
      // time, so at this moment every note that is not ours is left over.
      const next = onComingBack(one, {
        ours: us,
        alive: () => false,
        copyThere: (folder) => existsSync(folder),
      });
      if (next.do === 'leave' || next.do === 'carry-on') continue;

      const piece = desk.bench.ask(one.doing, { id: one.id, at: one.at, ways: one.ways ?? null, startedBy: one.startedBy ?? null });
      Object.assign(piece, asPiece(one));
      if (one.spent !== null) desk.costs.set(piece.id, one.spent);
      if (one.says !== null) desk.saids.set(piece.id, one.says);
      if (next.do === 'pick-up') {
        piece.state = 'waiting';
        piece.folder = null;
        start = true;
      }
      if (next.do === 'cut-short') {
        piece.state = 'failed';
        piece.trouble = next.trouble;
      }
      if (one.after !== null) desk.after.set(piece.id, one.after);
      noteDown(desk, piece.id);
    }
    putPlansBack(desk, written);
    await letGoOfCopiesNobodyClaims(desk);
    if (desk.bench.pieces.length === 0 && desk.chain.waiting.length === 0) {
      awayDesks.delete(path);
      continue;
    }
    desk.unseen = true;
    pushAway(path);
    if (start) await runWhatCan(desk);
  }
}

/**
 * The waits between them, put back once they are all on the board.
 *
 * Only work that never got its turn can still be waiting for something: one
 * that was going when the app closed has already been dealt with. The one it
 * was waiting for may have landed while it sat there, in which case it is
 * simply next; may have gone; or may never have run, and then this never runs
 * either and says so.
 */
function putPlansBack(desk: AwayDesk, written: readonly Written[]): void {
  for (const one of written) {
    if (one.after === null) continue;
    const piece = desk.bench.pieces.find((on) => on.id === one.id);
    if (piece === undefined || piece.state !== 'waiting') continue;

    const asked = desk.chain.hold({ id: one.id, doing: one.doing, at: one.at, after: one.after, startedBy: one.startedBy ?? null });
    if (asked.ok && !asked.waits) continue;
    if (!asked.ok) {
      desk.bench.stopped(one.id, afterWords.broke);
      noteDown(desk, one.id);
      continue;
    }
    // Held rather than queued: it must not take a copy of the project until the
    // one in front of it has landed.
    void desk.bench.drop(one.id);
    noteDown(desk, one.id);
  }
}

/**
 * Copies of a project with nothing on the board pointing at them.
 *
 * A whole checkout each, so a handful of these is somebody's disk. Only ever
 * from inside the room this project's copies are made in, and only ever ones no
 * piece of work claims — which at this moment means ones whose notes did not
 * survive whatever ended the last run.
 */
async function letGoOfCopiesNobodyClaims(desk: AwayDesk): Promise<void> {
  const room = awayFolder(desk.path);
  const claimed = new Set(desk.bench.pieces.map((one) => one.folder));
  let there: string[];
  try {
    there = await readdir(room);
  } catch {
    return;
  }
  for (const name of there) {
    const folder = join(room, name);
    if (claimed.has(folder)) continue;
    await desk.history.removeWorkspace(folder).catch(() => undefined);
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** On the way out, every run still going is written down as cut short. The next
 *  launch would work this out from the number the machine gave us, but numbers
 *  come round again and a note that says so plainly cannot be misread. */
function writeDownWhatWasGoing(): void {
  if (notebook === null) return;
  for (const desk of awayDesks.values()) {
    for (const piece of desk.bench.pieces) {
      if (piece.state !== 'running' && piece.state !== 'needs-you') continue;
      notebook.noteNow(
        noteOf(
          { ...piece, state: 'failed', trouble: writtenWords.cutShort },
          {
            project: desk.path,
            name: desk.name,
            owner: us,
            says: saidBriefly(lastSaidBy(desk, piece.id)),
            spent: desk.costs.get(piece.id) ?? null,
            after: desk.after.get(piece.id) ?? null,
          },
        ),
      );
    }
  }
}

/* ------------------------------------------------------------- the end */

/** True while something is actually in flight. One stopped on a question is
 *  deliberately not counted: it is not going anywhere, and the window it needs
 *  has already been opened for it. */
function stillGoing(): boolean {
  for (const desk of awayDesks.values()) {
    if (desk.bench.pieces.some((one) => one.state === 'running' || one.state === 'waiting')) {
      return true;
    }
  }
  return false;
}

/** Called when a piece of work finishes. With no window and nothing left to do,
 *  the app lets itself go rather than sitting there invisibly. */
function quitIfNothingIsLeft(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) return;
  if (stillGoing()) return;
  closeSession();
  if (process.platform !== 'darwin') app.quit();
}

/** Everything in flight, let go. Every question still standing is turned down —
 *  which changes nothing, because a question is asked before the thing happens. */
function stopEverythingAway(): void {
  for (const desk of awayDesks.values()) {
    for (const run of desk.runs.values()) {
      run.held.stop();
      void run.session?.stop();
      run.session?.dispose();
      run.session = null;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* The six verbs                                                               */
/* -------------------------------------------------------------------------- */

/** Only the window we made. A handler that answers anyone is a handler that
 *  answers an iframe. */
function fromOurWindow(event: IpcMainInvokeEvent): boolean {
  return mainWindow !== null && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents;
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

/* -------------------------------------------------------------------------- */
/* Connecting an account                                                       */
/* -------------------------------------------------------------------------- */

/**
 * After connecting: make sure something is actually chosen to think with.
 *
 * Pi binds a model when the session is made and will not pick one later, so an
 * account connected with no model chosen leaves the agent with nothing — and
 * the failure it raises then is "no model selected", which reads to everybody
 * as the account not having worked. Connecting is somebody saying "use this";
 * picking the first thing it offers is what they meant.
 *
 * Only ever fills a blank. A choice already made is never overwritten, and a
 * choice whose provider is still offering it is a choice already made.
 */
function thinkingFor(preferences: Preferences): ThinkingLevel | undefined {
  const choice = preferences.model;
  return choice === null ? undefined : preferences.thinking[modelKey(choice)];
}

/** The one a catalogue calls its default, or its balanced tier — never the top
 *  of the list, which is as often the priciest as it is the sensible one. */
function balancedModel(
  models: readonly { id: string; available: boolean; tier?: string; recommended?: boolean }[],
): { id: string } | undefined {
  const here = models.filter((one) => one.available);
  return (
    here.find((one) => one.recommended === true) ??
    here.find((one) => one.tier === 'balanced' || one.tier === 'default') ??
    undefined
  );
}

/** Who can answer: the accounts Pi has, and the agents on this computer. */
const answering = new Answering(
  join(app.getPath('userData'), 'agents.json'),
  () => preferencesNow?.all().customAgents ?? [],
  () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(CHANNEL.connectionChanged);
  },
);

/** Everybody who can answer, Pi's own accounts first. */
async function whoCanAnswer(options: { fresh?: boolean } = {}): Promise<readonly ProviderAuth[]> {
  await pathIsWide();
  const [accounts, agents] = await Promise.all([
    readConnection(await defaultAgentDir(), options),
    answering.providers(),
  ]);
  return [...accounts, ...agents];
}

/** What one conversation chose for itself, or null while it has chosen nothing. */
function chosenHere(address: string | null | undefined): ModelChoice | null {
  if (address == null) return null;
  return workspaceIndex.conversations[address]?.overrides.model ?? null;
}

/** Write down what a conversation answers with, so it opens the same way. */
async function rememberChoice(address: string, model: ModelChoice, thinking: ThinkingLevel): Promise<void> {
  await loadWorkspaceIndex();
  const record = workspaceIndex.conversations[address];
  if (record === undefined) return;
  workspaceIndex = updateConversation(workspaceIndex, address, {
    overrides: { ...record.overrides, model, thinking },
  });
  await saveWorkspaceIndex();
}

async function chooseAModelIfNoneIs(): Promise<void> {
  const prefs = await preferences();
  const providers = await whoCanAnswer();

  const chosen = prefs.all().model;
  const stillGood =
    chosen !== null &&
    providers.some(
      (provider) =>
        provider.providerId === chosen.providerId &&
        provider.connected &&
        provider.models.some((model) => model.id === chosen.modelId && model.available),
    );
  if (stillGood) return;

  for (const provider of providers) {
    if (!provider.connected) continue;
    /* Not simply the first model this provider lists — that can be the most
       expensive one, and picking it for somebody who has never chosen is a
       decision nobody made. A model the catalogue marks as the balanced or
       default one, where there is one; the first available otherwise. */
    const first = balancedModel(provider.models) ?? provider.models.find((model) => model.available);
    if (first === undefined) continue;
    await prefs.change({ model: { providerId: provider.providerId, modelId: first.id } });
    // Every conversation live in the project in front, not only the one on
    // screen: a model chosen once is the model chosen for all of them.
    for (const one of workspaces.current?.held.sessions.open ?? []) {
      await one.held.useModel({ providerId: provider.providerId, modelId: first.id });
    }
    return;
  }
}

/** The window hears about every step of a connection as it happens. */
function sendConnectStep(step: ConnectStep): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(CHANNEL.connectStep, step);
}

/** One question asked while connecting, waiting on the window's answer. */
type PendingPrompt = {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
};

const pendingPrompts = new Map<string, PendingPrompt>();

/** The connection in progress, if any. One at a time: two browser sign-ins
 *  would be two windows nobody is watching. */
let connecting: AbortController | null = null;

/**
 * The bridge between Pi's login flow and this window.
 *
 * `auth_url` and `device_code` are told to the window *and* opened here, so
 * the browser appears even if the window is busy; the window's paste field is
 * the fallback for when the redirect never makes it back. Every prompt is
 * parked until the window answers with `connectAnswer`.
 */
function dialogueFor(controller: AbortController): OurAuthInteraction {
  let serial = 0;
  return {
    signal: controller.signal,
    prompt: (prompt) =>
      new Promise<string>((resolve, reject) => {
        const promptId = `prompt-${++serial}`;
        const pending: PendingPrompt = { resolve, reject };
        pendingPrompts.set(promptId, pending);

        // A prompt Pi races against something else (a callback server) comes
        // with its own signal; when it fires, the prompt is over and the race
        // has been decided elsewhere. "Cancelled" either way, and the login
        // continues without this branch.
        let detach: (() => void) | undefined;
        const cancel = () => reject(new Error('Login cancelled'));
        if (prompt.signal !== undefined) {
          if (prompt.signal.aborted) {
            pendingPrompts.delete(promptId);
            cancel();
            return;
          }
          prompt.signal.addEventListener('abort', cancel, { once: true });
          detach = () => prompt.signal?.removeEventListener('abort', cancel);
        }
        // The resolution path owns the cleanup, whichever side it came from.
        pendingPrompts.set(promptId, {
          resolve: (value) => {
            detach?.();
            pendingPrompts.delete(promptId);
            resolve(value);
          },
          reject: (error) => {
            detach?.();
            pendingPrompts.delete(promptId);
            reject(error);
          },
        });

        sendConnectStep({
          type: 'prompt',
          promptId,
          kind: prompt.type,
          message: prompt.message,
          ...(prompt.type === 'select' || prompt.placeholder === undefined
            ? {}
            : { placeholder: prompt.placeholder }),
          ...(prompt.type === 'select'
            ? { options: prompt.options.map((one) => ({ id: one.id, label: one.label })) }
            : {}),
        });
      }),
    notify: (event) => {
      if (event.type === 'auth_url') {
        sendConnectStep({ type: 'auth-url', url: event.url, ...(event.instructions === undefined ? {} : { instructions: event.instructions }) });
        void shell.openExternal(event.url);
      } else if (event.type === 'device_code') {
        sendConnectStep({
          type: 'device-code',
          userCode: event.userCode,
          verificationUri: event.verificationUri,
          ...(event.expiresInSeconds === undefined ? {} : { expiresInSeconds: event.expiresInSeconds }),
        });
        void shell.openExternal(event.verificationUri);
      } else if (event.type === 'info' || event.type === 'progress') {
        sendConnectStep({ type: 'progress', message: event.message });
      }
    },
  };
}

/** Every open question is answered no when a connection ends, whichever way
 *  it ended. An unanswered prompt must never outlive the attempt. */
function abandonPrompts(): void {
  for (const { reject } of pendingPrompts.values()) reject(new Error('Login cancelled'));
  pendingPrompts.clear();
}

/* -------------------------------------------------------------------------- */
/* Figma, as the agent's own reading of a link                                 */
/* -------------------------------------------------------------------------- */

/**
 * The Figma token, from the keychain first and the environment second.
 *
 * It used to be read from `process.env` alone, and `widenPath` widens PATH and
 * nothing else — so an app launched from the Dock inherits launchd's
 * environment, which has neither variable in it, and Figma worked only for
 * somebody who started the app from a terminal. Connect → Figma puts it in the
 * keychain; the environment stays as an override for anybody who prefers it.
 */
function figmaCredential(): string {
  const kept = kept_secrets?.get(FIGMA_SECRET) ?? null;
  if (kept !== null && kept.trim() !== '') return kept.trim();
  return (process.env['FIGMA_TOKEN'] ?? process.env['FIGMA_ACCESS_TOKEN'] ?? '').trim();
}

/** What the Figma token is filed under. */
const FIGMA_SECRET = 'figma';

/** The keychain-backed store, once the app is ready. Null until then, and null
 *  on a machine whose keychain will not answer — in which case nothing is kept
 *  and the panel says so rather than writing a token in the clear. */
let kept_secrets: SecretFile | null = null;

/** Where Pi is told to read provider credentials from, when the keychain is
 *  holding any. Null when it holds none, because handing Pi an empty file reads
 *  as being signed out of everything. */
let providerAuthPath: string | null = null;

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
    workspaceIndex = updateConversation(workspaceIndex, id, { archived: on, updatedAt: Date.now() });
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
    workspaceIndex = added.index;
    const verified = await rememberRepo(added.workspace);
    workspaceIndex = attachConversation(workspaceIndex, asked, verified.workspaceId);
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
    npmIsHere ??= await npmOnPath();
    if (!npmIsHere) {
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

  /* One conversation, its own checkout. These run the front project's own git,
     so a technical user can keep parallel work in its own branch and merge it
     back — and the guards (never flatten a dirty checkout) are the same ones
     the parallel-session wiring will lean on. */

  /** True while something is still being written into the project. The one
   *  real reason not to move it: files are mid-change, and moving out from under
   *  them loses what was being written. */
  function stillWriting(held: Held): boolean {
    return held.sessions.open.some((one) => one.held.working || one.held.listening);
  }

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

  /**
   * Put down the conversation that lives in a copy, before the copy goes.
   *
   * Its session is rooted in that folder: left open, the next thing it was
   * asked to do would run somewhere that no longer exists. The same order the
   * board uses when it throws a piece of work away — stop first, delete after.
   */
  async function putDownCopyConversation(open: Workspace<Held>, address: string): Promise<void> {
    const found = open.held.sessions.open.find((one) => one.path === address);
    if (found === undefined) return;
    open.held.suppressCarry.add(address);
    try {
      await found.held.stop().catch(() => undefined);
      putDown(open.held, address);
    } finally {
      open.held.suppressCarry.delete(address);
    }
  }

  /** Stop writes before touching a copy, while retaining the session until the
   *  destructive operation has actually succeeded. A failed merge/drop must
   *  leave its conversation reopenable beside the still-owned checkout. */
  async function stopCopyConversation(open: Workspace<Held>, address: string): Promise<void> {
    const found = open.held.sessions.open.find((one) => one.path === address);
    if (found === undefined) return;
    open.held.suppressCarry.add(address);
    try {
      await found.held.stop().catch(() => undefined);
    } finally {
      open.held.suppressCarry.delete(address);
    }
  }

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
        runtime: prefs.runtime,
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

  /* -------------------------------------------------- document to build */
  /* The document that started a build, kept so a resumed session knows what it
     was building, and the checklist that turns it into steps. Stored outside the
     project so nothing it contains appears in the folder the person watches.

     One list per conversation, not per project: every tab runs in its own
     checkout, and a list shared between them was advanced by whichever tab
     happened to settle. */

  /** How many of this project's other conversations are holding a list. */
  async function otherListsIn(project: string, address: string): Promise<number> {
    const mine = basename(buildPlanFile(project, address));
    const all = await buildPlanFilesFor(project);
    return all.filter((one) => one !== mine).length;
  }

  /** The stored list, whole, with the one-per-project file read in once for a
   *  conversation that has none of its own. */
  async function readStoredPlan(project: string, address: string): Promise<StoredPlan | null> {
    const file = buildPlanFile(project, address);
    const raw = await readFile(file, 'utf8').catch(() => null);
    if (raw !== null) {
      try {
        return readStored(JSON.parse(raw));
      } catch {
        return null;
      }
    }
    // Nothing of this conversation's own. The one list the project used to
    // share moves into whichever conversation asks for it first, once.
    const old = oldBuildPlanFile(project);
    if (old === file) return null;
    const before = await readFile(old, 'utf8').catch(() => null);
    if (before === null) return null;
    let stored: StoredPlan | null = null;
    try {
      stored = readStored(JSON.parse(before));
    } catch {
      stored = null;
    }
    if (stored === null) return null;
    await writeBuildPlan(project, address, stored.source, stored.tasks);
    await rm(old, { force: true }).catch(() => undefined);
    return stored;
  }

  /** The list as the window draws it. A finished list comes back finished
   *  rather than as nothing: it stays on screen, saying so, until somebody
   *  clears it. */
  async function readBuildPlan(
    project: string,
    address: string,
  ): Promise<import('../src/lib/ipc').BuildPlan | null> {
    const stored = await readStoredPlan(project, address);
    if (stored === null) return null;
    const how = progress(stored.tasks);
    return {
      source: stored.source,
      tasks: stored.tasks.map(toWindowTask),
      next: nextOf(stored.tasks)?.n ?? null,
      done: how.done,
      total: how.total,
      finished: stored.finished,
      address,
      elsewhere: await otherListsIn(project, address),
    };
  }

  /** One at a time, per conversation.
   *
   *  Several of these handlers read the list, change it and write it back, and
   *  the model can call two step tools in one batch. Last write wins is how one
   *  tick undoes another, so they queue instead. */
  const planQueue = new Map<string, Promise<unknown>>();
  function onePlanAtATime<T>(project: string, address: string, work: () => Promise<T>): Promise<T> {
    const key = keyOf(project, address);
    const after = (planQueue.get(key) ?? Promise.resolve()).then(work, work);
    // Never left holding a rejection: the next caller waits on the turn, not on
    // whether the last one succeeded.
    planQueue.set(
      key,
      after.then(
        () => undefined,
        () => undefined,
      ),
    );
    return after;
  }

  /**
   * Every way the model moves its own list.
   *
   * The one hand on the checklist. The app never guesses which step a reply was
   * for — a turn that read three files and wrote a paragraph used to tick one,
   * and a failing test used to fail one. Everything it needs to know comes back
   * in the sentence, because a tool that answers "ok" teaches the model nothing
   * about the list it is working through.
   */
  async function moveTheList(
    project: string,
    address: string,
    move: (plan: readonly Task[]) => Moved,
  ): Promise<string> {
    return onePlanAtATime(project, address, async () => {
      const stored = await readStoredPlan(project, address);
      if (stored === null) return NO_LIST_TO_TICK;
      const { plan, said } = move(stored.tasks);
      if (plan === stored.tasks) return said;
      await writeBuildPlan(project, address, stored.source, plan);
      pushBuildPlan(project, address, await readBuildPlan(project, address));
      return said;
    });
  }

  /** Which step, when the model did not say. One still owed can only be that
   *  one; two or more and a bare call is a guess the app must not make. */
  function whichStep(plan: readonly Task[], n: number | null): number | null {
    if (n !== null) return n;
    if (needsWhich(plan)) return null;
    return nextOf(plan)?.n ?? null;
  }

  function mustSayWhich(plan: readonly Task[]): string {
    const owed = unfinished(plan)
      .map((one) => `${String(one.n)}. ${one.title}`)
      .join(' · ');
    return `Say which step. Still open: ${owed}.`;
  }

  listNow = async (project: string, address: string): Promise<StoredPlan | null> =>
    readStoredPlan(project, address);

  stepMoved = async (project, address, op): Promise<string> =>
    moveTheList(project, address, (plan) => {
      const n = whichStep(plan, op.n);
      if (n === null) return { plan, said: mustSayWhich(plan) };
      switch (op.kind) {
        case 'done':
          return tickStep(plan, n, op.why ?? null);
        case 'started':
          return startStep(plan, n);
        case 'failed':
          return failStep(plan, n, op.why ?? '');
        case 'skipped':
          return skipStep(plan, n, op.why ?? '');
        case 'dropped':
          return dropStep(plan, n, op.why ?? '');
        case 'inserted':
          return insertStep(plan, n, op.title ?? '');
      }
    });

  /**
   * Write the checklist, or add to the one already there.
   *
   * Same queue as every other change, and the same file — so a list the model
   * wrote is the list the person sees, ticks off and resumes from, with nothing
   * to reconcile. `replace` keeps the ticks of any step whose title survives.
   */
  layOutThePlan = async (project, address, titles, mode): Promise<string> =>
    onePlanAtATime(project, address, async () => {
      const wanted = titles.map((one) => one.trim()).filter((one) => one !== '');
      if (wanted.length === 0) return 'A checklist needs at least one step.';
      const stored = await readStoredPlan(project, address);
      const source = stored?.source ?? WHAT_THE_MODEL_CALLED_IT;
      const before = stored?.tasks ?? [];
      const tasks =
        mode === 'replace' || before.length === 0
          ? replaceKeepingTicks(before, wanted)
          : addTasks(before, wanted);
      await writeBuildPlan(project, address, source, tasks);
      pushBuildPlan(project, address, await readBuildPlan(project, address));
      const first = nextOf(tasks);
      return `The checklist has ${String(tasks.length)} steps${
        first === null ? '' : `, starting with ${String(first.n)}. “${first.title}”`
      }. Tick each one off with step_done as it lands.`;
    });

  /** Cancel the checklist. Through the same queue as every other change: a bare
   *  delete beside an in-flight tick would race the write that follows it and
   *  the list would walk back onto the screen mid-cancel. Says plainly when
   *  there was nothing to cancel rather than claiming a success. */
  cancelThePlan = async (project: string, address: string): Promise<string> =>
    onePlanAtATime(project, address, async () => {
      const stored = await readStoredPlan(project, address);
      if (stored === null) return NO_LIST_TO_TICK;
      await rm(buildPlanFile(project, address), { force: true }).catch(() => undefined);
      pushBuildPlan(project, address, null);
      return `The checklist “${stored.source}” is cancelled and gone from the screen.`;
    });

  /** Say the checklist moved, so it moves on screen while the reply is still
   *  going rather than catching up once nobody is watching. */
  function pushBuildPlan(
    project: string,
    address: string,
    plan: import('../src/lib/ipc').BuildPlan | null,
  ): void {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(CHANNEL.buildPlanChanged, { project, address, plan });
  }

  async function writeBuildPlan(
    project: string,
    address: string,
    source: string,
    tasks: readonly Task[],
  ): Promise<void> {
    const file = buildPlanFile(project, address);
    await mkdir(dirname(file), { recursive: true });
    await writeAtomically(file, `${JSON.stringify({ source, tasks }, null, 2)}\n`);
  }

  function toWindowTask(one: Task): import('../src/lib/ipc').BuildTask {
    return {
      n: one.n,
      title: one.title,
      acceptance: one.acceptance,
      test: one.test,
      status: one.status,
      note: one.note,
    };
  }

  /** Which conversation's list. A project has as many as it has tabs, so a
   *  request that names none means the one in front. */
  function listAddress(open: Workspace<Held>, where: Where): string | null {
    const found = conversationAt(open.held, where);
    return found === null ? null : addressOf(open.held, found.held);
  }

  /** A card has been answered, so the loop is no longer held back by it. A
   *  click is an answer; before this only typing counted as one. */
  function answered(open: Workspace<Held>, where: Where): void {
    holdForAnswer(open.path, listAddress(open, where) ?? '', false);
  }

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
    workspaceIndex = next;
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
    pageProject = named;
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
