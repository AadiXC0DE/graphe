/** The only thing the window and the shell can say to each other.
 *
 * This file runs with `contextIsolation: true` and `sandbox: true`, so it has no
 * Node beyond `electron` itself, and everything it hands over goes through
 * `contextBridge` — a structured clone, not a live reference into this world.
 * Page script cannot reach back through it.
 *
 * What is exposed is the whole surface: a dozen verbs and two subscriptions,
 * listed by name. There is no `invoke(channel, ...)`, no `send`, no
 * `ipcRenderer`. See the note on `GrapheApi` in src/lib/ipc.ts for why that
 * matters more here than the convenience costs.
 *
 * Arguments are checked here as well as in the main process. This side of the
 * wall is the cheaper place to reject a mistake, and the main process should
 * never be the only thing standing between a typo and a session.
 */

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import {
  CHANNEL,
  type AgentNotice,
  type Away,
  type AwayNotice,
  type Connected,
  type ConnectedHealth,
  type ConnectedState,
  type ConnectionState,
  type ConnectOutcome,
  type ConnectStep,
  type Decision,
  type FilesRead,
  type Fetched,
  type FoundAccount,
  type GrapheApi,
  type ComputerStatus,
  type ComputerUse,
  type Hatches,
  type ModelChoice,
  type OpenedProject,
  type Overview,
  type SetupHere,
  type SetupState,
  type WorktreePlan,
  type TerminalChunk,
  type TerminalExit,
  type TerminalKind,
  type TerminalSession,
  type TextRead,
  type ExtensionRequest,
  type ExtensionAnswer,
  type Page,
  type Pointed,
  type PlainPreference,
  type Preferences,
  type PromptAttachment,
  type PromptOptions,
  type RunningPiece,
  type Said,
  type ProviderMethod,
  type PutBack,
  type PullCheck,
  type PullComment,
  type RepoLook,
  type RecentProject,
  type Conversation,
  type Pack,
  type Result,
  type AddonReport,
  type StoppedAddition,
  type AttachmentCopy,
  type KeptAttachments,
  type TrashView,
  type CarriedExtension,
  type Room,
  type Skill,
  type AlwaysDoes,
  type AlwaysRow,
  type Workflow,
  type AgentFrame,
  type Appearance,
  type BuildPlan,
  type BuildAdvance,
  type ContinuationNotice,
  type NewerVersion,
  type AppNotice,
  type StorageNow,
  type MigrationNow,
  type SavedVersion,
  type ShowOutcome,
  type HowFar,
  type Money,
  type ShowProgress,
  type SpendLimit,
  type SpendSummary,
  type ThinkingLevel,
  type TokenUsageView,
  type WindowState,
  type Where,
  type ViewShown,
  type StyleToken,
  type Flow,
  type Run,
  type FileVerdict,
  type HowItLands,
  type ReviewClash,
  type ReviewDecided,
  type ReviewEntry,
  type WorkspaceFacts,
  type ReviewOpened,
  type ReviewVerdict,
  type PreviewFrame,
} from '../src/lib/ipc';

/** Refused before it reaches the wire. The shape matches everything else the
 *  bridge returns, so a caller has one thing to handle rather than two. */
function refuse<T>(what: string): Result<T> {
  return {
    ok: false,
    trouble: {
      what,
      because: 'The window asked for something that does not make sense, so I left it alone.',
      actionLabel: 'Got it',
    },
  };
}

/** Said when a call arrives without a usable entry or file on it. */
const NO_ENTRY = 'I could not tell which piece of work you meant.';
const NO_COPY = 'I could not tell which conversation’s copy you meant.';

function isDecision(value: unknown): value is Decision {
  return value === 'yes' || value === 'no';
}

/**
 * The address a call is about, cleaned before it reaches the wire.
 *
 * Sent as the last argument of everything that happens to one project. Nothing
 * named is left off entirely rather than sent empty, so a call that does not
 * care which project it is about looks exactly as it always did.
 */
function named(where?: Where): Where | undefined {
  if (where === null || typeof where !== 'object') return undefined;
  const asked: Where = {};
  if (typeof where.project === 'string' && where.project.trim() !== '') {
    asked.project = where.project;
  }
  if (typeof where.conversation === 'string' && where.conversation.trim() !== '') {
    asked.conversation = where.conversation;
  }
  // Which project inside a folder that holds several. Sent as written; the
  // shell matches it against the children it actually found, so a name that
  // names nothing means the folder itself and never a folder elsewhere.
  if (typeof where.repo === 'string' && where.repo.trim() !== '') {
    asked.repo = where.repo;
  }
  return asked.project === undefined && asked.conversation === undefined && asked.repo === undefined
    ? undefined
    : asked;
}

const api: GrapheApi = {
  /** A folder dropped from Finder is a project; naming it is the shell's job,
   *  because the window is only ever handed a File. */
  pathOf(file: File): string {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  openProject(path: string): Promise<Result<OpenedProject>> {
    if (typeof path !== 'string' || path.trim() === '') {
      return Promise.resolve(refuse<OpenedProject>('I did not get a folder to open.'));
    }
    return ipcRenderer.invoke(CHANNEL.openProject, path) as Promise<Result<OpenedProject>>;
  },

  prompt(
    text: string,
    attachments?: readonly PromptAttachment[],
    options?: PromptOptions,
    where?: Where,
  ): Promise<Result<null>> {
    if (typeof text !== 'string' || text.trim() === '') {
      return Promise.resolve(refuse<null>('There was nothing to send.'));
    }
    const clean =
      attachments === undefined
        ? undefined
        : attachments.filter(
            (one) =>
              one !== null &&
              typeof one === 'object' &&
              (one.kind === 'image' || one.kind === 'document') &&
              typeof one.name === 'string' &&
              typeof one.mimeType === 'string' &&
              typeof one.bytes === 'string' &&
              one.bytes !== '',
          );
    const ways: PromptOptions = {
      lookFirst: options?.lookFirst === true,
      ...(options?.queue === 'followUp' ? { queue: 'followUp' as const } : {}),
    };
    return ipcRenderer.invoke(CHANNEL.prompt, text, clean, ways, named(where)) as Promise<Result<null>>;
  },

  stop(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.stop, named(where)) as Promise<Result<null>>;
  },

  waitForMe(on: boolean, where?: Where): Promise<Result<null>> {
    if (typeof on !== 'boolean') {
      return Promise.resolve(refuse<null>('I could not tell whether that was on or off.'));
    }
    return ipcRenderer.invoke(CHANNEL.waitForMe, on, named(where)) as Promise<Result<null>>;
  },

  steer(text: string, where?: Where): Promise<Result<null>> {
    if (typeof text !== 'string' || text.trim() === '') {
      return Promise.resolve({
        ok: true,
        value: null,
      });
    }
    return ipcRenderer.invoke(CHANNEL.steer, text, named(where)) as Promise<Result<null>>;
  },

  answer(callId: string, decision: Decision, where?: Where): Promise<Result<boolean>> {
    if (typeof callId !== 'string' || callId === '' || !isDecision(decision)) {
      return Promise.resolve(refuse<boolean>('I could not tell which question that answered.'));
    }
    return ipcRenderer.invoke(CHANNEL.answer, callId, decision, named(where)) as Promise<Result<boolean>>;
  },

  answerAsked(
    id: string,
    answers: Readonly<Record<string, readonly string[]>> | null,
    where?: Where,
  ): Promise<Result<boolean>> {
    if (typeof id !== 'string' || id === '') {
      return Promise.resolve(refuse<boolean>('I could not tell which question that answered.'));
    }
    return ipcRenderer.invoke(CHANNEL.answerAsked, id, answers, named(where)) as Promise<
      Result<boolean>
    >;
  },

  chooseFolder(): Promise<Result<string | null>> {
    return ipcRenderer.invoke(CHANNEL.chooseFolder) as Promise<Result<string | null>>;
  },

  recentProjects(): Promise<Result<readonly RecentProject[]>> {
    return ipcRenderer.invoke(CHANNEL.recentProjects) as Promise<Result<readonly RecentProject[]>>;
  },

  overview(where?: Where): Promise<Result<Overview>> {
    return ipcRenderer.invoke(CHANNEL.overview, named(where)) as Promise<Result<Overview>>;
  },

  forgetProject(path: string): Promise<Result<readonly RecentProject[]>> {
    if (typeof path !== 'string' || path.trim() === '') {
      return Promise.resolve(refuse<readonly RecentProject[]>('I did not get a project to forget.'));
    }
    return ipcRenderer.invoke(CHANNEL.forgetProject, path) as Promise<
      Result<readonly RecentProject[]>
    >;
  },

  versions(where?: Where): Promise<Result<readonly SavedVersion[]>> {
    return ipcRenderer.invoke(CHANNEL.versions, named(where)) as Promise<Result<readonly SavedVersion[]>>;
  },

  repoLook(where?: Where): Promise<Result<RepoLook>> {
    return ipcRenderer.invoke(CHANNEL.repoLook, named(where)) as Promise<Result<RepoLook>>;
  },

  repoComment(number: number, body: string, where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.repoComment, number, body, named(where)) as Promise<Result<null>>;
  },

  prDiff(number: number, where?: Where): Promise<Result<string>> {
    return ipcRenderer.invoke(CHANNEL.prDiff, number, named(where)) as Promise<Result<string>>;
  },

  prChecks(number: number, where?: Where): Promise<Result<readonly PullCheck[]>> {
    return ipcRenderer.invoke(CHANNEL.prChecks, number, named(where)) as Promise<
      Result<readonly PullCheck[]>
    >;
  },

  prCheckout(number: number, where?: Where): Promise<Result<string>> {
    return ipcRenderer.invoke(CHANNEL.prCheckout, number, named(where)) as Promise<Result<string>>;
  },

  prComments(number: number, where?: Where): Promise<Result<readonly PullComment[]>> {
    return ipcRenderer.invoke(CHANNEL.prComments, number, named(where)) as Promise<
      Result<readonly PullComment[]>
    >;
  },

  prComment(
    number: number,
    body: string,
    path: string,
    line: number,
    where?: Where,
  ): Promise<Result<readonly PullComment[]>> {
    if (typeof body !== 'string' || body.trim() === '') {
      return Promise.resolve(refuse<readonly PullComment[]>('There was nothing to post.'));
    }
    return ipcRenderer.invoke(
      CHANNEL.prComment,
      number,
      body,
      path,
      line,
      named(where),
    ) as Promise<Result<readonly PullComment[]>>;
  },

  putBack(versionId: string, where?: Where): Promise<Result<PutBack>> {
    if (typeof versionId !== 'string' || versionId.trim() === '') {
      return Promise.resolve(refuse<PutBack>('I could not tell which version you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.putBack, versionId, named(where)) as Promise<Result<PutBack>>;
  },

  nameVersion(
    versionId: string,
    name: string,
    where?: Where,
  ): Promise<Result<readonly SavedVersion[]>> {
    if (typeof versionId !== 'string' || versionId.trim() === '' || typeof name !== 'string') {
      return Promise.resolve(
        refuse<readonly SavedVersion[]>('I could not tell which version you meant.'),
      );
    }
    return ipcRenderer.invoke(CHANNEL.nameVersion, versionId, name, named(where)) as Promise<
      Result<readonly SavedVersion[]>
    >;
  },

  preferences(): Promise<Result<Preferences>> {
    return ipcRenderer.invoke(CHANNEL.preferences) as Promise<Result<Preferences>>;
  },

  keepVersion(versionId: string, keep: boolean, where?: Where): Promise<Result<Preferences>> {
    if (typeof versionId !== 'string' || versionId.trim() === '' || typeof keep !== 'boolean') {
      return Promise.resolve(refuse<Preferences>('I could not tell which version you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.keepVersion, versionId, keep, named(where)) as Promise<Result<Preferences>>;
  },

  setShowMe(on: boolean): Promise<Result<Preferences>> {
    if (typeof on !== 'boolean') {
      return Promise.resolve(refuse<Preferences>('I could not tell whether that was on or off.'));
    }
    return ipcRenderer.invoke(CHANNEL.setShowMe, on) as Promise<Result<Preferences>>;
  },

  setShowFiles(on: boolean): Promise<Result<Preferences>> {
    if (typeof on !== 'boolean') {
      return Promise.resolve(refuse<Preferences>('I could not tell whether that was on or off.'));
    }
    return ipcRenderer.invoke(CHANNEL.setShowFiles, on) as Promise<Result<Preferences>>;
  },

  projectFiles(where?: Where): Promise<Result<FilesRead>> {
    return ipcRenderer.invoke(CHANNEL.projectFiles, named(where)) as Promise<Result<FilesRead>>;
  },

  fileText(path: string, where?: Where, expect?: string): Promise<Result<TextRead>> {
    if (typeof path !== 'string' || path.trim() === '') {
      return Promise.resolve(refuse<TextRead>('I could not tell which file you meant.'));
    }
    // The revision travels in front of the where: `whereIn` reads the last
    // argument, so nothing may follow it that is not the target.
    return ipcRenderer.invoke(
      CHANNEL.fileText,
      path,
      typeof expect === 'string' ? expect : null,
      named(where),
    ) as Promise<Result<TextRead>>;
  },

  hatches(): Promise<Result<Hatches>> {
    return ipcRenderer.invoke(CHANNEL.hatches) as Promise<Result<Hatches>>;
  },
  getHelper(id: string): Promise<Result<string>> {
    return ipcRenderer.invoke(CHANNEL.getHelper, id) as Promise<Result<string>>;
  },

  openInEditor(file?: string, where?: Where): Promise<Result<null>> {
    const one = typeof file === 'string' && file.trim() !== '' ? file : undefined;
    return ipcRenderer.invoke(CHANNEL.openInEditor, one, named(where)) as Promise<Result<null>>;
  },

  saveVersion(name?: string, where?: Where): Promise<Result<readonly SavedVersion[]>> {
    const chosen = typeof name === 'string' ? name : undefined;
    return ipcRenderer.invoke(CHANNEL.saveVersion, chosen, named(where)) as Promise<
      Result<readonly SavedVersion[]>
    >;
  },

  room(where?: Where): Promise<Result<Room | null>> {
    return ipcRenderer.invoke(CHANNEL.room, named(where)) as Promise<Result<Room | null>>;
  },

  tidyNow(where?: Where): Promise<Result<Room | null>> {
    return ipcRenderer.invoke(CHANNEL.tidyNow, named(where)) as Promise<Result<Room | null>>;
  },

  skills(where?: Where): Promise<Result<readonly Skill[]>> {
    return ipcRenderer.invoke(CHANNEL.skills, named(where)) as Promise<Result<readonly Skill[]>>;
  },

  skillText(id: string, where?: Where): Promise<Result<string>> {
    if (typeof id !== 'string' || id === '') return Promise.resolve(refuse<string>('I could not tell which skill to open.'));
    return ipcRenderer.invoke(CHANNEL.skillText, id, named(where)) as Promise<Result<string>>;
  },

  openSkillFile(id: string, where?: Where): Promise<Result<null>> {
    if (typeof id !== 'string' || id === '') return Promise.resolve(refuse<null>('I could not tell which skill to open.'));
    return ipcRenderer.invoke(CHANNEL.openSkillFile, id, named(where)) as Promise<Result<null>>;
  },

  watchBrowser(on: boolean, where?: Where): Promise<Result<boolean>> {
    if (typeof on !== 'boolean') {
      return Promise.resolve(refuse<boolean>('I could not tell whether that was on or off.'));
    }
    return ipcRenderer.invoke(CHANNEL.watchBrowser, on, named(where)) as Promise<Result<boolean>>;
  },

  onBrowserFrame(listener: (frame: PreviewFrame) => void): () => void {
    const hear = (_event: unknown, frame: PreviewFrame): void => listener(frame);
    ipcRenderer.on(CHANNEL.browserFrame, hear);
    return () => ipcRenderer.removeListener(CHANNEL.browserFrame, hear);
  },

  alwaysDoes(where?: Where): Promise<Result<AlwaysDoes>> {
    return ipcRenderer.invoke(CHANNEL.alwaysDoes, named(where)) as Promise<Result<AlwaysDoes>>;
  },

  alwaysWrite(rows: readonly AlwaysRow[], where?: Where): Promise<Result<AlwaysDoes>> {
    return ipcRenderer.invoke(CHANNEL.alwaysWrite, rows, named(where)) as Promise<Result<AlwaysDoes>>;
  },

  workflows(where?: Where): Promise<Result<readonly Workflow[]>> {
    return ipcRenderer.invoke(CHANNEL.workflows, named(where)) as Promise<Result<readonly Workflow[]>>;
  },

  branchSwitch(name: string, where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.branchSwitch, name, named(where)) as Promise<Result<null>>;
  },
  branchCreate(name: string, where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.branchCreate, name, named(where)) as Promise<Result<null>>;
  },
  fetchOrigin(where?: Where): Promise<Result<Fetched>> {
    return ipcRenderer.invoke(CHANNEL.fetchOrigin, named(where)) as Promise<Result<Fetched>>;
  },
  fastForward(where?: Where): Promise<Result<Fetched>> {
    return ipcRenderer.invoke(CHANNEL.fastForward, named(where)) as Promise<Result<Fetched>>;
  },
  worktreeLand(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.worktreeLand, named(where)) as Promise<Result<null>>;
  },

  worktreeDrop(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.worktreeDrop, named(where)) as Promise<Result<null>>;
  },

  checkouts(where?: Where): Promise<Result<readonly WorkspaceFacts[]>> {
    return ipcRenderer.invoke(CHANNEL.checkouts, named(where)) as Promise<
      Result<readonly WorkspaceFacts[]>
    >;
  },

  checkoutFront(address: string, where?: Where): Promise<Result<readonly WorkspaceFacts[]>> {
    if (typeof address !== 'string' || address === '') {
      return Promise.resolve(refuse<readonly WorkspaceFacts[]>(NO_COPY));
    }
    return ipcRenderer.invoke(CHANNEL.checkoutFront, address, named(where)) as Promise<
      Result<readonly WorkspaceFacts[]>
    >;
  },

  checkoutLook(address: string, where?: Where): Promise<Result<string>> {
    if (typeof address !== 'string' || address === '') {
      return Promise.resolve(refuse<string>(NO_COPY));
    }
    return ipcRenderer.invoke(CHANNEL.checkoutLook, address, named(where)) as Promise<
      Result<string>
    >;
  },

  checkoutLand(address: string, where?: Where): Promise<Result<readonly WorkspaceFacts[]>> {
    if (typeof address !== 'string' || address === '') {
      return Promise.resolve(refuse<readonly WorkspaceFacts[]>(NO_COPY));
    }
    return ipcRenderer.invoke(CHANNEL.checkoutLand, address, named(where)) as Promise<
      Result<readonly WorkspaceFacts[]>
    >;
  },

  checkoutPutAway(address: string, where?: Where): Promise<Result<readonly WorkspaceFacts[]>> {
    if (typeof address !== 'string' || address === '') {
      return Promise.resolve(refuse<readonly WorkspaceFacts[]>(NO_COPY));
    }
    return ipcRenderer.invoke(CHANNEL.checkoutPutAway, address, named(where)) as Promise<
      Result<readonly WorkspaceFacts[]>
    >;
  },

  preparePrWorktree(prNumber: number, where?: Where): Promise<Result<string>> {
    if (typeof prNumber !== 'number' || !Number.isFinite(prNumber) || prNumber <= 0) {
      return Promise.resolve(refuse<string>('I could not tell which pull request you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.prWorktreePrepare, prNumber, named(where)) as Promise<Result<string>>;
  },

  openPrReview(prNumber: number, where?: Where): Promise<Result<{ folder: string; opened: OpenedProject }>> {
    if (typeof prNumber !== 'number' || !Number.isFinite(prNumber) || prNumber <= 0) {
      return Promise.resolve(refuse<{ folder: string; opened: OpenedProject }>('I could not tell which pull request you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.prReviewOpen, prNumber, named(where)) as Promise<Result<{ folder: string; opened: OpenedProject }>>;
  },

  reviewQueue(where?: Where): Promise<Result<readonly ReviewEntry[]>> {
    return ipcRenderer.invoke(CHANNEL.reviewQueue, named(where)) as Promise<Result<readonly ReviewEntry[]>>;
  },

  reviewOpen(id: string, where?: Where): Promise<Result<ReviewOpened>> {
    if (typeof id !== 'string' || id === '') {
      return Promise.resolve(refuse<ReviewOpened>(NO_ENTRY));
    }
    return ipcRenderer.invoke(CHANNEL.reviewOpen, id, named(where)) as Promise<Result<ReviewOpened>>;
  },

  reviewChoose(id: string, path: string, choice: FileVerdict | null, where?: Where): Promise<Result<readonly ReviewEntry[]>> {
    if (typeof id !== 'string' || id === '' || typeof path !== 'string' || path === '') {
      return Promise.resolve(refuse<readonly ReviewEntry[]>(NO_ENTRY));
    }
    if (choice !== null && choice !== 'take theirs' && choice !== 'keep mine') {
      return Promise.resolve(refuse<readonly ReviewEntry[]>('I could not tell what to do with that file.'));
    }
    return ipcRenderer.invoke(CHANNEL.reviewChoose, id, path, choice, named(where)) as Promise<Result<readonly ReviewEntry[]>>;
  },

  reviewDecide(id: string, verdict: ReviewVerdict, where?: Where): Promise<Result<ReviewDecided>> {
    if (typeof id !== 'string' || id === '') return Promise.resolve(refuse<ReviewDecided>(NO_ENTRY));
    return ipcRenderer.invoke(CHANNEL.reviewDecide, id, verdict, named(where)) as Promise<Result<ReviewDecided>>;
  },

  reviewLand(id: string, landing: HowItLands, where?: Where): Promise<Result<ReviewDecided>> {
    if (typeof id !== 'string' || id === '') return Promise.resolve(refuse<ReviewDecided>(NO_ENTRY));
    return ipcRenderer.invoke(CHANNEL.reviewLand, id, landing, named(where)) as Promise<Result<ReviewDecided>>;
  },

  reviewPr(id: string, summary: string, where?: Where): Promise<Result<{ url: string; entries: readonly ReviewEntry[] }>> {
    if (typeof id !== 'string' || id === '') {
      return Promise.resolve(refuse<{ url: string; entries: readonly ReviewEntry[] }>(NO_ENTRY));
    }
    return ipcRenderer.invoke(CHANNEL.reviewPr, id, summary, named(where)) as Promise<Result<{ url: string; entries: readonly ReviewEntry[] }>>;
  },

  conflictLook(address: string, path: string, where?: Where): Promise<Result<ReviewClash>> {
    if (typeof address !== 'string' || address === '' || typeof path !== 'string' || path === '') {
      return Promise.resolve(refuse<ReviewClash>(NO_ENTRY));
    }
    return ipcRenderer.invoke(CHANNEL.conflictLook, address, path, named(where)) as Promise<Result<ReviewClash>>;
  },

  conflictSettle(address: string, path: string, text: string, where?: Where): Promise<Result<null>> {
    if (typeof address !== 'string' || address === '' || typeof path !== 'string' || path === '' || typeof text !== 'string') {
      return Promise.resolve(refuse<null>(NO_ENTRY));
    }
    return ipcRenderer.invoke(CHANNEL.conflictSettle, address, path, text, named(where)) as Promise<Result<null>>;
  },

  buildStart(source: { name: string; text: string; instruction?: string }, where?: Where): Promise<Result<BuildPlan>> {
    return ipcRenderer.invoke(CHANNEL.buildStart, source, named(where)) as Promise<Result<BuildPlan>>;
  },

  buildPlan(where?: Where): Promise<Result<BuildPlan | null>> {
    return ipcRenderer.invoke(CHANNEL.buildPlan, named(where)) as Promise<Result<BuildPlan | null>>;
  },

  buildAdvance(op: BuildAdvance, where?: Where): Promise<Result<BuildPlan | null>> {
    if (
      typeof op !== 'object' ||
      op === null ||
      (op.kind !== 'start' && op.kind !== 'finish' && op.kind !== 'add')
    ) {
      return Promise.resolve(
        refuse<BuildPlan | null>('I could not tell how the work moved on.'),
      );
    }
    return ipcRenderer.invoke(CHANNEL.buildAdvance, op, named(where)) as Promise<
      Result<BuildPlan | null>
    >;
  },

  chooseDocument(where?: Where): Promise<Result<{ name: string; text: string } | null>> {
    return ipcRenderer.invoke(CHANNEL.chooseDocument, named(where)) as Promise<
      Result<{ name: string; text: string } | null>
    >;
  },

  buildSave(tasks: readonly { title: string; acceptance: string }[], where?: Where): Promise<Result<BuildPlan | null>> {
    return ipcRenderer.invoke(CHANNEL.buildSave, tasks, named(where)) as Promise<Result<BuildPlan | null>>;
  },

  buildCancel(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.buildCancel, named(where)) as Promise<Result<null>>;
  },

  appsHere(): Promise<Result<{ editors: readonly string[]; terminals: readonly string[] }>> {
    return ipcRenderer.invoke(CHANNEL.appsHere) as Promise<
      Result<{ editors: readonly string[]; terminals: readonly string[] }>
    >;
  },

  setOpensIn(which: 'editor' | 'terminal', name: string | null): Promise<Result<Preferences>> {
    return ipcRenderer.invoke(CHANNEL.setOpensIn, which, name) as Promise<Result<Preferences>>;
  },

  setPreference(which: PlainPreference, value: string | boolean): Promise<Result<Preferences>> {
    return ipcRenderer.invoke(CHANNEL.setPreference, which, value) as Promise<Result<Preferences>>;
  },

  goalLoad(where?: Where): Promise<Result<import('../src/work/goal').Goal | null>> {
    return ipcRenderer.invoke(CHANNEL.goalLoad, named(where)) as Promise<Result<import('../src/work/goal').Goal | null>>;
  },

  goalSave(goal: import('../src/work/goal').Goal, where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.goalSave, goal, named(where)) as Promise<Result<null>>;
  },

  goalClear(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.goalClear, named(where)) as Promise<Result<null>>;
  },

  goalVerify(where?: Where): Promise<Result<{ passed: boolean; reason: string }>> {
    return ipcRenderer.invoke(CHANNEL.goalVerify, named(where)) as Promise<Result<{ passed: boolean; reason: string }>>;
  },

  carried(where?: Where): Promise<Result<readonly CarriedExtension[]>> {
    return ipcRenderer.invoke(CHANNEL.carried, named(where)) as Promise<Result<readonly CarriedExtension[]>>;
  },

  trustCarried(
    id: string,
    trust: boolean,
    where?: Where,
  ): Promise<Result<readonly CarriedExtension[]>> {
    if (typeof id !== 'string' || id.trim() === '' || typeof trust !== 'boolean') {
      return Promise.resolve(refuse<readonly CarriedExtension[]>('That is not one of them.'));
    }
    return ipcRenderer.invoke(CHANNEL.trustCarried, id, trust, named(where)) as Promise<
      Result<readonly CarriedExtension[]>
    >;
  },

  stopAsking(on: boolean, where?: Where): Promise<Result<boolean>> {
    if (typeof on !== 'boolean') return Promise.resolve(refuse<boolean>('That is not a yes or a no.'));
    return ipcRenderer.invoke(CHANNEL.stopAsking, on, named(where)) as Promise<Result<boolean>>;
  },

  goAsFarAs(howFar: HowFar, where?: Where): Promise<Result<HowFar>> {
    const RUNGS: readonly string[] = ['looking', 'asking', 'changing', 'doing'];
    if (!RUNGS.includes(howFar)) return Promise.resolve(refuse<HowFar>('I could not apply that.'));
    return ipcRenderer.invoke(CHANNEL.goAsFarAs, howFar, named(where)) as Promise<Result<HowFar>>;
  },

  setPlanMode(on: boolean, where?: Where): Promise<Result<boolean>> {
    if (typeof on !== 'boolean') return Promise.resolve(refuse<boolean>('That is not a yes or a no.'));
    return ipcRenderer.invoke(CHANNEL.setPlanMode, on, named(where)) as Promise<Result<boolean>>;
  },

  running(where?: Where): Promise<Result<readonly RunningPiece[]>> {
    return ipcRenderer.invoke(CHANNEL.running, named(where)) as Promise<Result<readonly RunningPiece[]>>;
  },

  runningSaid(id: string, where?: Where): Promise<Result<string>> {
    if (typeof id !== 'string' || id.trim() === '') {
      return Promise.resolve(refuse<string>('I could not tell which one you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.runningSaid, id, named(where)) as Promise<Result<string>>;
  },

  pageSaid(where?: Where): Promise<Result<readonly Said[]>> {
    return ipcRenderer.invoke(CHANNEL.pageSaid, named(where)) as Promise<Result<readonly Said[]>>;
  },

  stopRunning(id: string, where?: Where): Promise<Result<readonly RunningPiece[]>> {
    if (typeof id !== 'string' || id.trim() === '') {
      return Promise.resolve(refuse<readonly RunningPiece[]>('I could not tell which one you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.stopRunning, id, named(where)) as Promise<
      Result<readonly RunningPiece[]>
    >;
  },

  revealFolder(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.revealFolder, named(where)) as Promise<Result<null>>;
  },

  show(at?: string, point?: boolean, where?: Where): Promise<Result<ShowOutcome>> {
    return ipcRenderer.invoke(CHANNEL.show, at, point === true, named(where)) as Promise<Result<ShowOutcome>>;
  },

  onPointed(listener: (pointed: Pointed) => void): () => void {
    const forward = (_source: IpcRendererEvent, pointed: Pointed): void => {
      listener(pointed);
    };
    ipcRenderer.on(CHANNEL.pointed, forward);
    return () => {
      ipcRenderer.off(CHANNEL.pointed, forward);
    };
  },

  onPaneKey(listener: (press: { key: string }) => void): () => void {
    const forward = (_source: IpcRendererEvent, press: { key: string }): void => {
      listener(press);
    };
    ipcRenderer.on(CHANNEL.paneKey, forward);
    return () => {
      ipcRenderer.off(CHANNEL.paneKey, forward);
    };
  },

  pages(where?: Where): Promise<Result<readonly Page[]>> {
    return ipcRenderer.invoke(CHANNEL.pages, named(where)) as Promise<Result<readonly Page[]>>;
  },

  conversations(where?: Where): Promise<Result<readonly Conversation[]>> {
    return ipcRenderer.invoke(CHANNEL.conversations, named(where)) as Promise<Result<readonly Conversation[]>>;
  },

  openConversation(
    path: string | null,
    workspace?: string | null,
    key?: string | null,
    where?: Where,
  ): Promise<Result<OpenedProject>> {
    const one = typeof path === 'string' && path.trim() !== '' ? path : null;
    // A workspace means a new conversation in it, so a path and a workspace
    // together would be two answers to one question. The path loses.
    const wanted = typeof workspace === 'string' && workspace.trim() !== '' ? workspace : null;
    // The press is only carried for a fresh conversation: a saved one is
    // already idempotent by its own address.
    const pressed = typeof key === 'string' && key.trim() !== '' ? key : null;
    const fresh = wanted !== null || one === null;
    return ipcRenderer.invoke(
      CHANNEL.openConversation,
      wanted === null ? one : null,
      wanted,
      fresh ? pressed : null,
      named(where),
    ) as Promise<Result<OpenedProject>>;
  },

  terminalOpen(
    size: { cols: number; rows: number; kind: TerminalKind },
    where?: Where,
  ): Promise<Result<TerminalSession>> {
    return ipcRenderer.invoke(CHANNEL.terminalOpen, size, named(where)) as Promise<
      Result<TerminalSession>
    >;
  },

  terminalScrollback(id: string): Promise<Result<{ data: string; sequence: number }>> {
    return ipcRenderer.invoke(CHANNEL.terminalScrollback, id) as Promise<Result<{ data: string; sequence: number }>>;
  },

  terminalWrite(id: string, data: string): Promise<Result<null>> {
    if (typeof data !== 'string') return Promise.resolve(refuse<null>('Nothing to type.'));
    return ipcRenderer.invoke(CHANNEL.terminalWrite, id, data) as Promise<Result<null>>;
  },

  terminalResize(id: string, cols: number, rows: number): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.terminalResize, id, cols, rows) as Promise<Result<null>>;
  },

  terminalClose(id: string): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.terminalClose, id) as Promise<Result<null>>;
  },

  terminalList(where?: Where): Promise<Result<readonly TerminalSession[]>> {
    return ipcRenderer.invoke(CHANNEL.terminalList, named(where)) as Promise<
      Result<readonly TerminalSession[]>
    >;
  },

  onTerminalData(listener: (chunk: TerminalChunk) => void): () => void {
    const forward = (_event: IpcRendererEvent, chunk: TerminalChunk): void => {
      listener(chunk);
    };
    ipcRenderer.on(CHANNEL.terminalData, forward);
    return () => {
      ipcRenderer.off(CHANNEL.terminalData, forward);
    };
  },

  onTerminalExit(listener: (exit: TerminalExit) => void): () => void {
    const forward = (_event: IpcRendererEvent, exit: TerminalExit): void => {
      listener(exit);
    };
    ipcRenderer.on(CHANNEL.terminalExit, forward);
    return () => {
      ipcRenderer.off(CHANNEL.terminalExit, forward);
    };
  },

  continueConversation(source?: string | null, where?: Where): Promise<Result<OpenedProject>> {
    return ipcRenderer.invoke(CHANNEL.conversationContinue, source ?? null, named(where)) as Promise<
      Result<OpenedProject>
    >;
  },

  forkConversation(
    source?: string | null,
    said?: number | null,
    where?: Where,
  ): Promise<Result<OpenedProject>> {
    return ipcRenderer.invoke(
      CHANNEL.conversationFork,
      source ?? null,
      typeof said === 'number' ? said : null,
      named(where),
    ) as Promise<Result<OpenedProject>>;
  },

  archiveConversation(
    id: string,
    on: boolean,
    where?: Where,
  ): Promise<Result<readonly Conversation[]>> {
    return ipcRenderer.invoke(CHANNEL.conversationArchive, id, on, named(where)) as Promise<
      Result<readonly Conversation[]>
    >;
  },

  relinkConversation(path: string | null, where?: Where): Promise<Result<OpenedProject>> {
    const folder = typeof path === 'string' && path.trim() !== '' ? path : null;
    return ipcRenderer.invoke(CHANNEL.conversationRelink, folder, named(where)) as Promise<
      Result<OpenedProject>
    >;
  },

  onExtensionAsk(listener: (ask: ExtensionRequest) => void): () => void {
    const forward = (_event: IpcRendererEvent, ask: ExtensionRequest): void => {
      listener(ask);
    };
    ipcRenderer.on(CHANNEL.extensionAsk, forward);
    return () => {
      ipcRenderer.off(CHANNEL.extensionAsk, forward);
    };
  },

  answerExtension(
    requestId: string,
    answer: ExtensionAnswer,
    where?: Where,
  ): Promise<Result<null>> {
    if (typeof requestId !== 'string' || requestId === '') {
      return Promise.resolve(refuse<null>('That question is no longer waiting.'));
    }
    return ipcRenderer.invoke(CHANNEL.extensionAnswer, requestId, answer, named(where)) as Promise<
      Result<null>
    >;
  },

  worktreePlan(where?: Where): Promise<Result<WorktreePlan>> {
    return ipcRenderer.invoke(CHANNEL.worktreePlan, named(where)) as Promise<Result<WorktreePlan>>;
  },

  setupFiles(where?: Where): Promise<Result<SetupHere>> {
    return ipcRenderer.invoke(CHANNEL.setupFiles, named(where)) as Promise<Result<SetupHere>>;
  },

  setupChoose(files: readonly string[], where?: Where): Promise<Result<SetupHere>> {
    const wanted = Array.isArray(files) ? files.filter((one) => typeof one === 'string') : [];
    return ipcRenderer.invoke(CHANNEL.setupChoose, wanted, named(where)) as Promise<
      Result<SetupHere>
    >;
  },

  setupInstall(where?: Where): Promise<Result<SetupState>> {
    return ipcRenderer.invoke(CHANNEL.setupInstall, named(where)) as Promise<Result<SetupState>>;
  },

  setupState(where?: Where): Promise<Result<SetupState>> {
    return ipcRenderer.invoke(CHANNEL.setupState, named(where)) as Promise<Result<SetupState>>;
  },

  worktreeNew(wanted: { base?: string | null }, where?: Where): Promise<Result<OpenedProject>> {
    const base = typeof wanted.base === 'string' && wanted.base.trim() !== '' ? wanted.base : null;
    return ipcRenderer.invoke(CHANNEL.worktreeNew, base, named(where)) as Promise<
      Result<OpenedProject>
    >;
  },

  closeConversation(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.closeConversation, named(where)) as Promise<Result<null>>;
  },

  deleteConversation(path: string, where?: Where): Promise<Result<readonly Conversation[]>> {
    return ipcRenderer.invoke(CHANNEL.deleteConversation, path, named(where)) as Promise<
      Result<readonly Conversation[]>
    >;
  },

  keepAttachments(
    files: readonly PromptAttachment[],
    held?: readonly string[],
  ): Promise<Result<KeptAttachments>> {
    const clean = (Array.isArray(files) ? files : []).filter(
      (one) =>
        one !== null &&
        typeof one === 'object' &&
        (one.kind === 'image' || one.kind === 'document') &&
        typeof one.name === 'string' &&
        typeof one.mimeType === 'string' &&
        typeof one.bytes === 'string' &&
        one.bytes !== '',
    );
    const carrying = (Array.isArray(held) ? held : []).filter(
      (one): one is string => typeof one === 'string' && one !== '',
    );
    return ipcRenderer.invoke(CHANNEL.keepAttachments, clean, carrying) as Promise<
      Result<KeptAttachments>
    >;
  },

  attachmentCopy(id: string): Promise<Result<AttachmentCopy | null>> {
    if (typeof id !== 'string' || id === '') {
      return Promise.resolve(refuse<AttachmentCopy | null>('I could not tell which picture you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.attachmentCopy, id) as Promise<Result<AttachmentCopy | null>>;
  },

  trashList(): Promise<Result<TrashView>> {
    return ipcRenderer.invoke(CHANNEL.trashList) as Promise<Result<TrashView>>;
  },

  trashRestore(name: string): Promise<Result<string | null>> {
    if (typeof name !== 'string' || name === '') {
      return Promise.resolve(refuse<string | null>('I could not tell which conversation you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.trashRestore, name) as Promise<Result<string | null>>;
  },

  trashEmpty(names: readonly string[]): Promise<Result<readonly string[]>> {
    const clean = (Array.isArray(names) ? names : []).filter(
      (one): one is string => typeof one === 'string' && one !== '',
    );
    // Nothing named means nothing to throw away, and it must never mean all of
    // it: the trash empties what a person pointed at and nothing else.
    if (clean.length === 0) return Promise.resolve({ ok: true, value: [] });
    return ipcRenderer.invoke(CHANNEL.trashEmpty, clean) as Promise<Result<readonly string[]>>;
  },

  packages(term?: string): Promise<Result<readonly Pack[]>> {
    const asked = typeof term === 'string' ? term : undefined;
    return ipcRenderer.invoke(CHANNEL.packages, asked) as Promise<Result<readonly Pack[]>>;
  },

  addPackage(id: string): Promise<Result<readonly Pack[]>> {
    if (typeof id !== 'string' || id.trim() === '') {
      return Promise.resolve(refuse<readonly Pack[]>('I could not tell which one you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.addPackage, id) as Promise<Result<readonly Pack[]>>;
  },

  removePackage(id: string): Promise<Result<readonly Pack[]>> {
    if (typeof id !== 'string' || id.trim() === '') {
      return Promise.resolve(refuse<readonly Pack[]>('I could not tell which one you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.removePackage, id) as Promise<Result<readonly Pack[]>>;
  },

  /** Nothing to name: one change runs at a time, and the shelf answers for
   *  whichever one that is. */
  stopPackage(): Promise<Result<StoppedAddition>> {
    return ipcRenderer.invoke(CHANNEL.stopPackage) as Promise<Result<StoppedAddition>>;
  },

  onWindowState(listener: (state: WindowState) => void): () => void {
    const forward = (_source: IpcRendererEvent, state: WindowState): void => {
      listener(state);
    };
    ipcRenderer.on(CHANNEL.windowState, forward);
    return () => {
      ipcRenderer.off(CHANNEL.windowState, forward);
    };
  },

  onShowProgress(listener: (progress: ShowProgress) => void): () => void {
    const forward = (_source: IpcRendererEvent, progress: ShowProgress): void => {
      listener(progress);
    };
    ipcRenderer.on(CHANNEL.showProgress, forward);
    return () => {
      ipcRenderer.off(CHANNEL.showProgress, forward);
    };
  },

  onEvent(listener: (notice: AgentNotice) => void): () => void {
    const forward = (_source: IpcRendererEvent, notice: AgentNotice): void => {
      listener(notice);
    };
    ipcRenderer.on(CHANNEL.event, forward);
    return () => {
      ipcRenderer.off(CHANNEL.event, forward);
    };
  },

  onEvents(listener: (frames: readonly AgentFrame[]) => void): () => void {
    const forward = (_source: IpcRendererEvent, frames: readonly AgentFrame[]): void => {
      listener(frames);
    };
    ipcRenderer.on(CHANNEL.events, forward);
    return () => {
      ipcRenderer.off(CHANNEL.events, forward);
    };
  },

  connection(fresh?: boolean, where?: Where): Promise<Result<ConnectionState>> {
    return ipcRenderer.invoke(CHANNEL.connection, fresh === true, named(where)) as Promise<
      Result<ConnectionState>
    >;
  },

  onConnectionChanged(listener: () => void): () => void {
    const forward = (): void => listener();
    ipcRenderer.on(CHANNEL.connectionChanged, forward);
    return () => {
      ipcRenderer.off(CHANNEL.connectionChanged, forward);
    };
  },

  connect(providerId: string, method: ProviderMethod): Promise<Result<ConnectOutcome>> {
    if (
      typeof providerId !== 'string' ||
      providerId.trim() === '' ||
      (method !== 'oauth' && method !== 'api-key')
    ) {
      return Promise.resolve(
        refuse<ConnectOutcome>('I could not tell who you wanted to connect.'),
      );
    }
    return ipcRenderer.invoke(CHANNEL.connect, providerId, method) as Promise<
      Result<ConnectOutcome>
    >;
  },

  connectAnswer(promptId: string, value: string | null): Promise<Result<null>> {
    if (typeof promptId !== 'string' || promptId.trim() === '') {
      return Promise.resolve(refuse<null>('I could not tell which question you answered.'));
    }
    return ipcRenderer.invoke(CHANNEL.connectAnswer, promptId, value) as Promise<Result<null>>;
  },

  cancelConnect(): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.cancelConnect) as Promise<Result<null>>;
  },

  disconnect(providerId: string): Promise<Result<null>> {
    if (typeof providerId !== 'string' || providerId.trim() === '') {
      return Promise.resolve(refuse<null>('I could not tell which account you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.disconnect, providerId) as Promise<Result<null>>;
  },

  selectModel(choice: ModelChoice, where?: Where): Promise<Result<Preferences>> {
    if (
      typeof choice !== 'object' ||
      choice === null ||
      typeof choice.providerId !== 'string' ||
      typeof choice.modelId !== 'string'
    ) {
      return Promise.resolve(refuse<Preferences>('I could not tell which model you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.selectModel, choice.providerId, choice.modelId, named(where)) as Promise<
      Result<Preferences>
    >;
  },

  selectAdvisor(choice: ModelChoice | null, where?: Where): Promise<Result<Preferences>> {
    if (choice === null) {
      return ipcRenderer.invoke(CHANNEL.selectAdvisor, null, null, named(where)) as Promise<
        Result<Preferences>
      >;
    }
    if (
      typeof choice !== 'object' ||
      typeof choice.providerId !== 'string' ||
      typeof choice.modelId !== 'string'
    ) {
      return Promise.resolve(refuse<Preferences>('I could not tell which model you meant.'));
    }
    return ipcRenderer.invoke(
      CHANNEL.selectAdvisor,
      choice.providerId,
      choice.modelId,
      named(where),
    ) as Promise<Result<Preferences>>;
  },

  setAdvisorThinking(level: ThinkingLevel, where?: Where): Promise<Result<Preferences>> {
    if (typeof level !== 'string') {
      return Promise.resolve(refuse<Preferences>('I could not tell how long you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.setAdvisorThinking, level, named(where)) as Promise<
      Result<Preferences>
    >;
  },

  setAdvisorGate(
    which: 'completionGate' | 'loopGate',
    on: boolean,
    where?: Where,
  ): Promise<Result<Preferences>> {
    return ipcRenderer.invoke(CHANNEL.setAdvisorGate, which, on, named(where)) as Promise<
      Result<Preferences>
    >;
  },

  setAddons(choice: 'on' | 'tools-only' | 'off', where?: Where): Promise<Result<Preferences>> {
    return ipcRenderer.invoke(CHANNEL.setAddons, choice, named(where)) as Promise<
      Result<Preferences>
    >;
  },

  setThinking(
    choice: ModelChoice,
    level: ThinkingLevel,
    where?: Where,
  ): Promise<Result<Preferences>> {
    const LEVELS: readonly string[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    if (
      typeof choice !== 'object' ||
      choice === null ||
      typeof choice.providerId !== 'string' ||
      typeof choice.modelId !== 'string' ||
      !LEVELS.includes(level)
    ) {
      return Promise.resolve(refuse<Preferences>('I could not apply that.'));
    }
    return ipcRenderer.invoke(CHANNEL.setThinking, choice.providerId, choice.modelId, level, named(where)) as Promise<
      Result<Preferences>
    >;
  },

  spendSplit(where?: Where): Promise<Result<SpendSummary | null>> {
    return ipcRenderer.invoke(CHANNEL.spendSplit, named(where)) as Promise<Result<SpendSummary | null>>;
  },

  tokenUsage(): Promise<Result<TokenUsageView | null>> {
    return ipcRenderer.invoke(CHANNEL.tokenUsage) as Promise<Result<TokenUsageView | null>>;
  },

  exportSpend(csv: string): Promise<Result<string | null>> {
    if (typeof csv !== 'string' || csv === '') return Promise.resolve(refuse<string | null>('There is nothing to write out yet.'));
    return ipcRenderer.invoke(CHANNEL.exportSpend, csv) as Promise<Result<string | null>>;
  },

  pageAt(
    address: string | null,
    bounds: { x: number; y: number; width: number; height: number } | null,
    again: boolean,
    where: Where,
  ): Promise<Result<null>> {
    const fine =
      bounds === null ||
      (typeof bounds === 'object' &&
        ['x', 'y', 'width', 'height'].every(
          (side) => typeof (bounds as Record<string, unknown>)[side] === 'number',
        ));
    if ((address !== null && typeof address !== 'string') || !fine) {
      return Promise.resolve(refuse<null>('I could not tell where to put the page.'));
    }
    return ipcRenderer.invoke(
      CHANNEL.pageAt,
      address,
      bounds,
      again === true,
      named(where),
    ) as Promise<Result<null>>;
  },

  pageHidden(hidden: boolean, where: Where): Promise<Result<null>> {
    if (typeof hidden !== 'boolean') {
      return Promise.resolve(refuse<null>('I could not tell whether that was on or off.'));
    }
    return ipcRenderer.invoke(CHANNEL.pageHidden, hidden, named(where)) as Promise<Result<null>>;
  },

  spendLimit(): Promise<Result<SpendLimit | null>> {
    return ipcRenderer.invoke(CHANNEL.spendLimit) as Promise<Result<SpendLimit | null>>;
  },

  setSpendLimit(ceiling: Money | null): Promise<Result<SpendLimit | null>> {
    const fine =
      ceiling === null ||
      (typeof ceiling === 'object' &&
        typeof ceiling.minor === 'number' &&
        Number.isFinite(ceiling.minor) &&
        ceiling.minor > 0 &&
        typeof ceiling.currency === 'string' &&
        ceiling.currency !== '');
    if (!fine) return Promise.resolve(refuse<SpendLimit | null>('That is not an amount I can hold you to.'));
    return ipcRenderer.invoke(CHANNEL.setSpendLimit, ceiling) as Promise<Result<SpendLimit | null>>;
  },

  onConnectStep(listener: (step: ConnectStep) => void): () => void {
    const forward = (_source: IpcRendererEvent, step: ConnectStep): void => {
      listener(step);
    };
    ipcRenderer.on(CHANNEL.connectStep, forward);
    return () => {
      ipcRenderer.off(CHANNEL.connectStep, forward);
    };
  },

  discoveredAccounts(): Promise<Result<readonly FoundAccount[]>> {
    return ipcRenderer.invoke(CHANNEL.discoveredAccounts) as Promise<
      Result<readonly FoundAccount[]>
    >;
  },

  importAccount(account: FoundAccount): Promise<Result<null>> {
    if (
      typeof account !== 'object' ||
      account === null ||
      typeof account.providerId !== 'string' ||
      account.providerId.trim() === '' ||
      (account.kind !== 'api-key' && account.kind !== 'sign-in') ||
      (account.source !== 'opencode' && account.source !== 'codex')
    ) {
      return Promise.resolve(refuse<null>('I could not tell which account you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.importAccount, account) as Promise<Result<null>>;
  },

  openLink(url: string): Promise<Result<null>> {
    if (typeof url !== 'string' || !/^https:\/\//.test(url)) {
      return Promise.resolve(refuse<null>('I could not open that link.'));
    }
    return ipcRenderer.invoke(CHANNEL.openLink, url) as Promise<Result<null>>;
  },

  setKeepLogins(on: boolean, where?: Where): Promise<Result<Preferences>> {
    if (typeof on !== 'boolean') {
      return Promise.resolve(refuse<Preferences>('I could not tell whether that was on or off.'));
    }
    return ipcRenderer.invoke(CHANNEL.setKeepLogins, on, named(where)) as Promise<Result<Preferences>>;
  },

  setComputerUse(use: ComputerUse): Promise<Result<Preferences>> {
    return ipcRenderer.invoke(CHANNEL.setComputerUse, use) as Promise<Result<Preferences>>;
  },

  computerStatus(): Promise<Result<ComputerStatus>> {
    return ipcRenderer.invoke(CHANNEL.computerStatus) as Promise<Result<ComputerStatus>>;
  },

  openComputerSettings(which: 'see' | 'point'): Promise<Result<null>> {
    if (which !== 'see' && which !== 'point') {
      return Promise.resolve(refuse<null>('I could not tell which setting you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.openComputerSettings, which) as Promise<Result<null>>;
  },

  setTheme(theme: string): Promise<Result<Preferences>> {
    const known = ['system', 'light', 'graphe', 'super', 'pink', 'slate', 'dark'];
    if (typeof theme !== 'string' || !known.includes(theme)) {
      return Promise.resolve(refuse<Preferences>('I could not tell which theme you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.setTheme, theme) as Promise<Result<Preferences>>;
  },

  setAppearance(appearance: Appearance, where?: Where): Promise<Result<Preferences>> {
    return ipcRenderer.invoke(CHANNEL.setAppearance, appearance, named(where)) as Promise<
      Result<Preferences>
    >;
  },

  ownStyles(): Promise<Result<{ css: string; file: string }>> {
    return ipcRenderer.invoke(CHANNEL.ownStyles) as Promise<Result<{ css: string; file: string }>>;
  },

  viewsLook(where?: Where): Promise<Result<readonly ViewShown[]>> {
    return ipcRenderer.invoke(CHANNEL.viewsLook, named(where)) as Promise<Result<readonly ViewShown[]>>;
  },
  viewsNote(shown: readonly ViewShown[], where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.viewsNote, shown, named(where)) as Promise<Result<null>>;
  },

  /* ------------------------------------------------------------------ canvas */

  flowList(where?: Where): Promise<Result<readonly Flow[]>> {
    return ipcRenderer.invoke(CHANNEL.flowList, named(where)) as Promise<Result<readonly Flow[]>>;
  },
  flowSave(flow: Flow, where?: Where): Promise<Result<Flow>> {
    return ipcRenderer.invoke(CHANNEL.flowSave, flow, named(where)) as Promise<Result<Flow>>;
  },
  flowDelete(id: string, where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.flowDelete, id, named(where)) as Promise<Result<null>>;
  },
  flowStart(id: string, where?: Where): Promise<Result<Run>> {
    return ipcRenderer.invoke(CHANNEL.flowStart, id, named(where)) as Promise<Result<Run>>;
  },
  flowStop(id: string, where?: Where): Promise<Result<Run>> {
    return ipcRenderer.invoke(CHANNEL.flowStop, id, named(where)) as Promise<Result<Run>>;
  },
  flowContinue(id: string, block: string, where?: Where): Promise<Result<Run>> {
    return ipcRenderer.invoke(CHANNEL.flowContinue, id, block, named(where)) as Promise<Result<Run>>;
  },
  flowResume(id: string, where?: Where): Promise<Result<Run>> {
    return ipcRenderer.invoke(CHANNEL.flowResume, id, named(where)) as Promise<Result<Run>>;
  },
  onFlow(listener: (notice: { project: string; flow: Flow }) => void): () => void {
    const forward = (_source: IpcRendererEvent, notice: { project: string; flow: Flow }): void => {
      listener(notice);
    };
    ipcRenderer.on(CHANNEL.flowChanged, forward);
    return () => {
      ipcRenderer.off(CHANNEL.flowChanged, forward);
    };
  },

  /* ------------------------------------------------------------------ tokens */

  tokensRead(
    where?: Where,
  ): Promise<Result<{ tokens: StyleToken[]; sheets: number } | null>> {
    return ipcRenderer.invoke(CHANNEL.tokensRead, named(where)) as Promise<
      Result<{ tokens: StyleToken[]; sheets: number } | null>
    >;
  },

  /* ---------------------------------------------- while you are not looking */

  connectedLook(where?: Where): Promise<Result<ConnectedState>> {
    return ipcRenderer.invoke(CHANNEL.connectedLook, named(where)) as Promise<Result<ConnectedState>>;
  },
  connectedCheck(name: string, where?: Where): Promise<Result<ConnectedHealth>> {
    return ipcRenderer.invoke(CHANNEL.connectedCheck, name, named(where)) as Promise<Result<ConnectedHealth>>;
  },
  connectedSave(tools: readonly Connected[], where?: Where): Promise<Result<ConnectedState>> {
    return ipcRenderer.invoke(CHANNEL.connectedSave, tools, named(where)) as Promise<Result<ConnectedState>>;
  },
  changesLook(where?: Where): Promise<Result<string>> {
    return ipcRenderer.invoke(CHANNEL.changesLook, named(where)) as Promise<Result<string>>;
  },
  changesWider(file: string, context: number, where?: Where): Promise<Result<string>> {
    return ipcRenderer.invoke(CHANNEL.changesWider, file, context, named(where)) as Promise<
      Result<string>
    >;
  },
  changesDrop(patch: string, where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.changesDrop, patch, named(where)) as Promise<Result<null>>;
  },
  takeBackQueue(where?: Where): Promise<Result<{ steering: readonly string[]; followUp: readonly string[] }>> {
    return ipcRenderer.invoke(CHANNEL.takeBackQueue, named(where)) as Promise<
      Result<{ steering: readonly string[]; followUp: readonly string[] }>
    >;
  },
  away(where?: Where): Promise<Result<Away>> {
    return ipcRenderer.invoke(CHANNEL.away, named(where)) as Promise<Result<Away>>;
  },

  keepGoing(text: string, untilDone?: boolean, where?: Where): Promise<Result<Away>> {
    if (typeof text !== 'string' || text.trim() === '') {
      return Promise.resolve(refuse<Away>('There was nothing to get on with.'));
    }
    return ipcRenderer.invoke(CHANNEL.keepGoing, text, untilDone === true, named(where)) as Promise<
      Result<Away>
    >;
  },

  stopAway(id: string, where?: Where): Promise<Result<Away>> {
    if (typeof id !== 'string' || id.trim() === '') {
      return Promise.resolve(refuse<Away>('I could not tell which one you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.stopAway, id, named(where)) as Promise<Result<Away>>;
  },

  keepAway(id: string, where?: Where): Promise<Result<Away>> {
    if (typeof id !== 'string' || id.trim() === '') {
      return Promise.resolve(refuse<Away>('I could not tell which one you meant.'));
    }
    return ipcRenderer.invoke(CHANNEL.keepAway, id, named(where)) as Promise<Result<Away>>;
  },

  /* The one call that resolves a question a run stopped on. Checked here as
     well as on the other side: a decision that is not one of the two answers
     never reaches the wire, and there is no third answer to send. */
  answerAway(
    id: string,
    callId: string,
    decision: Decision,
    where?: Where,
  ): Promise<Result<Away>> {
    if (
      typeof id !== 'string' ||
      id.trim() === '' ||
      typeof callId !== 'string' ||
      callId.trim() === '' ||
      !isDecision(decision)
    ) {
      return Promise.resolve(refuse<Away>('I could not tell which question that answered.'));
    }
    return ipcRenderer.invoke(CHANNEL.answerAway, id, callId, decision, named(where)) as Promise<Result<Away>>;
  },

  sayToAway(id: string, text: string, where?: Where): Promise<Result<Away>> {
    if (typeof id !== 'string' || id.trim() === '' || typeof text !== 'string' || text.trim() === '') {
      return Promise.resolve(refuse<Away>('There was nothing to say.'));
    }
    return ipcRenderer.invoke(CHANNEL.sayToAway, id, text, named(where)) as Promise<Result<Away>>;
  },

  onAway(listener: (notice: AwayNotice) => void): () => void {
    const forward = (_source: IpcRendererEvent, notice: AwayNotice): void => {
      listener(notice);
    };
    ipcRenderer.on(CHANNEL.awayChanged, forward);
    return () => {
      ipcRenderer.off(CHANNEL.awayChanged, forward);
    };
  },

  onBuildPlan(
    listener: (notice: { project: string; address: string; plan: BuildPlan | null }) => void,
  ): () => void {
    const forward = (
      _source: IpcRendererEvent,
      notice: { project: string; address: string; plan: BuildPlan | null },
    ): void => {
      listener(notice);
    };
    ipcRenderer.on(CHANNEL.buildPlanChanged, forward);
    return () => {
      ipcRenderer.off(CHANNEL.buildPlanChanged, forward);
    };
  },

  onContinuation(listener: (notice: ContinuationNotice) => void): () => void {
    const forward = (_source: IpcRendererEvent, notice: ContinuationNotice): void => {
      listener(notice);
    };
    ipcRenderer.on(CHANNEL.continuation, forward);
    return () => {
      ipcRenderer.off(CHANNEL.continuation, forward);
    };
  },

  onNewerVersion(listener: (one: NewerVersion) => void): () => void {
    const forward = (_source: IpcRendererEvent, one: NewerVersion): void => {
      listener(one);
    };
    ipcRenderer.on(CHANNEL.newerVersion, forward);
    return () => {
      ipcRenderer.off(CHANNEL.newerVersion, forward);
    };
  },

  appNotices(): Promise<Result<readonly AppNotice[]>> {
    return ipcRenderer.invoke(CHANNEL.appNotices) as Promise<Result<readonly AppNotice[]>>;
  },

  onAppNotice(listener: (notice: AppNotice) => void): () => void {
    const forward = (_source: IpcRendererEvent, notice: AppNotice): void => {
      listener(notice);
    };
    ipcRenderer.on(CHANNEL.appNotice, forward);
    return () => {
      ipcRenderer.off(CHANNEL.appNotice, forward);
    };
  },

  continuationStop(where?: Where): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.continuationStop, where);
  },

  onMenu(listener: (notice: { id: string }) => void): () => void {
    const forward = (_source: IpcRendererEvent, notice: { id: string }): void => {
      listener(notice);
    };
    ipcRenderer.on(CHANNEL.fromMenu, forward);
    return () => {
      ipcRenderer.off(CHANNEL.fromMenu, forward);
    };
  },

  diagnostics(): Promise<Result<string>> {
    return ipcRenderer.invoke(CHANNEL.diagnostics);
  },

  keepCredential(name: string, value: string): Promise<Result<{ ok: boolean; why?: string }>> {
    return ipcRenderer.invoke(CHANNEL.keepCredential, name, value);
  },

  credentialsKept(): Promise<Result<{ canKeep: boolean; held: readonly string[] }>> {
    return ipcRenderer.invoke(CHANNEL.credentialsKept);
  },

  appVersion(): Promise<Result<string>> {
    return ipcRenderer.invoke(CHANNEL.appVersion);
  },

  longJobs(providerId: string, modelId: string): Promise<Result<string | null>> {
    return ipcRenderer.invoke(CHANNEL.longJobs, providerId, modelId);
  },

  addons(): Promise<Result<AddonReport>> {
    return ipcRenderer.invoke(CHANNEL.addons);
  },

  storage(): Promise<Result<StorageNow>> {
    return ipcRenderer.invoke(CHANNEL.storage) as Promise<Result<StorageNow>>;
  },

  clearFolder(name: string): Promise<Result<StorageNow>> {
    return ipcRenderer.invoke(CHANNEL.clearFolder, name) as Promise<Result<StorageNow>>;
  },


  clearFinishedWork(): Promise<Result<{ removed: number; freed: number; says: string }>> {
    return ipcRenderer.invoke(CHANNEL.clearFinishedWork);
  },

  migration(): Promise<Result<MigrationNow>> {
    return ipcRenderer.invoke(CHANNEL.migration) as Promise<Result<MigrationNow>>;
  },

  migrationCheck(): Promise<Result<MigrationNow>> {
    return ipcRenderer.invoke(CHANNEL.migrationCheck) as Promise<Result<MigrationNow>>;
  },

  showBackups(): Promise<Result<null>> {
    return ipcRenderer.invoke(CHANNEL.showBackups) as Promise<Result<null>>;
  },
};

contextBridge.exposeInMainWorld('graphe', api);
