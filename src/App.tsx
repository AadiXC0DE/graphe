import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { Attachment } from "./components/Attachments";
import ErrorBoundary from "./components/ErrorBoundary";
import Composer from "./components/Composer";
import CostMeter from "./components/CostMeter";
import ErrorCard from "./components/ErrorCard";
import Overview, { type PanelTab } from "./components/Overview";
import WorkingMark from "./components/WorkingMark";
import ProjectPicker from "./components/ProjectPicker";
import { ATTACH_WORDS, pictureType, readsPictures } from "./lib/attachments";
import type { Answers } from "./agent/asking";
import { PLAN_WORDS, decidedMessage, mayApproveWithoutAsking, type PlanDecision } from "./agent/plan";
import { NOTHING_WATCHED, watching, type Watched } from "./preview/watching";
import { liveFrames } from "./preview/live";
import { whenHidden } from "./lib/onscreen";
import { keepsLogins, usesMyChrome } from "./projects/logins";
import { defaultComputerUse } from "./work/computeruse";
import { actionAt, chordFor, readActions, type Bindings, type Chord } from "./lib/actions";
import { saysChord } from "./lib/keys";
import { mark } from "./lib/marks";
import { draftWith } from "./lib/mentions";
import { cssFor, defaultAppearance, type Appearance } from "./design/appearance";
import { lookFirstStore } from "./lib/lookfirst";
import { escapeMeans } from "./lib/escape";
import { drainStarted } from "./lib/queue";
import { AT_FIRST, foldEvents } from "./lib/hydrate";
import { drawnFrom, threadWords } from "./lib/threadview";
import { capsNow, saysCaps } from "./work/capacity";
import type { ReviewVerdict, RunningPiece, WaitingSend } from "./agent/types";
import type {
  AddonHere,
  AddonSetup,
  AgentNotice,
  ComputerStatus,
  ConnectedState,
  ContinuationNotice,
  ExtensionHere,
  Stopping,
} from "./lib/ipc";
import {
  asOpenTo,
  asShelfAtLaunch,
  settingsWords,
  type OpenTo,
  type ShelfAtLaunch,
} from "./work/settingspages";
import type { Telling } from "./work/notify";
import type { SettingsLink } from "./components/Settings";
import Sidebar from "./components/Sidebar";
import Tabs, { type Tab, type TabState } from "./components/Tabs";
import type { BlockAttachment } from "./components/canvas/BlockPanel";
import {
  canStart,
  change,
  latestRun,
  newFlow,
  place,
  withFlow,
  withoutFlow,
  type Flow,
  type Run,
  type Standing,
} from "./work/canvas";
import Steps from "./components/Steps";
import { ThreadRows } from "./components/ThreadRows";
import ThinkingWith from "./components/ThinkingWith";
import Welcome from "./components/Welcome";
import AskAnything from "./components/AskAnything";
import type { Found, Things } from "./lib/anything";
import type { Task } from "./cost/estimate";
import {
  meter,
  nothingSpentYet,
  retryHonesty,
  sessionSummary,
} from "./cost/phrasing";
import { sizeUp } from "./cost/sizing";
import { shouldLookFirst } from "./agent/plan";
import {
  asLinesOfEnquiry,
  asResearch,
  chosenDepth,
  stepsFromReport,
  lookingInto,
} from "./agent/research";
import { goalElapsed, withElapsed } from "./work/goal";
import { keyOf, ownerOf } from "./work/owner";
import { keyed, ON_MAC } from "./lib/here";
import { trashActions } from "./work/trash";
import { migrationActions } from "./work/migration";
import { useResearch } from "./hooks/useResearch";
import { useGoalChip } from "./hooks/useGoalChip";
import { useBoard } from "./hooks/useBoard";
import { useConversationActions } from "./hooks/useConversationActions";
import { useInspector, type HeldPlan } from "./hooks/useInspector";
import { useConnect } from "./hooks/useConnect";
import { useRunLedger } from "./hooks/useRunLedger";
import { usePreview } from "./hooks/usePreview";
import { useProjectFiles } from "./hooks/useProjectFiles";
import { useTabRow } from "./hooks/useTabRow";
import { useWhichProject } from "./hooks/useWhichProject";
import { ADVISOR_PACKAGE } from "./agent/advisor";
import type { Plans } from "./components/HowToWork";
import { bridge } from "./lib/bridge";
import { isAdvisor } from "./lib/describe";
import { quote, smallerFirst } from "./lib/estimating";
import { durationInWords } from "./lib/when";
import { CanvasWrites, canvasWriteKey } from "./lib/canvas-writes";
import { canvasDrafts, clearCanvasDraft, keepCanvasDraft } from "./lib/canvas-drafts";
import {
  showWords,
  swapWords,
  type CarriedExtension,
  type Decision,
  type ModelChoice,
  type Conversation,
  type Pack,
  type Fetched,
  type Page,
  type PlainPreference,
  type Preferences,
  type PromptAttachment,
  type StyleToken,
  type RecentProject,
  type RepoItem,
  type RepoLook,
  type Result,
  type Room as RoomState,
  type Skill,
  type Workflow,
  type HowFar,
  type Money,
  type OpenedProject,
  type WorkspaceTrouble,
  type AlwaysDoes,
  type AlwaysRow,
  type SavedVersion,
  type ShowProgress,
  type SpendLimit,
  type StorageNow,
  type MigrationNow,
  type ThinkingLevel,
  type TrashView,
  type Trouble,
  type ExtensionRequest as AddonAskRequest,
  type Where,
  type HowItLands,
  type ReviewDecided,
  type ReviewEntry,
  type AppNotice,
  type ProjectItem,
  type PromptOptions,
} from "./lib/ipc";
import { modelKey } from "./lib/ipc";
import { reviewWords, waiting as waitingToReview, type FileVerdict, type Verdict as QueueVerdict } from "./work/reviewqueue";
import { useMatches, usePrefersReducedMotion } from "./lib/motion";
import { keeping } from "./projects/kept";
import {
  changeDesk,
  changeTheFront,
  changeThread,
  closeDesk,
  conversationIn,
  parkThread,
  threadsIn,
  currentDesk,
  helpersRunning,
  inFront,
  moveThread,
  noDesks,
  nowDoing,
  openDesk,
  receive,
  researchLog,
  showThread,
  spokenIn,
  tookBack,
  type Conversation as Chat,
  type Desk,
  type Desks,
  type Owned,
  type Reference,
} from "./lib/projects";
import {
  askingYou,
  estimated,
  said,
  withTrouble,
  STOPPED_PART_WAY,
  type EstimateTurn,
  type SentPicture,
  type Turn,
} from "./lib/thread";
import { NOTHING_SAID } from "./state/conversations";
import {
  addPane,
  closePane,
  focusPane,
  focusedConversation,
  focusedPane,
  onePane,
  paneAt,
  panesFrom,
  showIn,
  shownNow,
  withoutConversation,
  type Panes,
  type ViewId,
} from "./domain/views";
import { asMarkdown, COPY_WORDS } from "./lib/transcript";
import { copyText } from "./lib/copying";
import { markFor, showing, themeFrom, type Theme } from "./lib/theme";
import { gitIsMissing, keptAppWide, stillShowing } from "./lib/app-wide";
import { keepShared, keptShared, onlyInThisChat, sharingWithProject } from "./lib/shared-context";
import AppWide from "./components/AppWide";
import "./App.css";

/* Reached from one place each, and none of them is on screen when the window
   opens — so none of them belongs in the bundle somebody waits for. */
/* Reached by a press and none of them on screen at launch, so none of them
   is in the bundle anybody waits for. */
/* The band that says where the hand is, and the band that says a folder is
   gone. Both are reached by a press or by a state nothing is in on a fresh
   launch, so neither is in the bundle anybody waits for. */
const Turnstile = lazy(() => import("./components/Turnstile"));
const PaneBand = lazy(() => import("./components/Panes"));
const Recovery = lazy(() => import("./components/Recovery"));
const ReviewQueue = lazy(() => import("./components/ReviewQueue"));
const Conflict = lazy(() => import("./components/Conflict"));
const Changes = lazy(() => import("./components/Changes"));
const Connected = lazy(() => import("./components/Connected"));
const Skills = lazy(() => import("./components/Skills"));
const Files = lazy(() => import("./components/Files"));
const FileView = lazy(() => import("./components/FileView"));
const Palette = lazy(() => import("./components/Palette"));
const BrowserPane = lazy(() => import("./components/BrowserPane"));
const Settings = lazy(() => import("./components/Settings"));
const HistoryView = lazy(() => import("./components/HistoryView"));
const AddMore = lazy(() => import("./components/AddMore"));
const NewWorktree = lazy(() => import("./components/NewWorktree"));
const AddonAsk = lazy(() => import("./components/ExtensionRequest"));
const Gallery = lazy(() => import("./gallery/Gallery"));
const ConnectModal = lazy(() => import("./components/ConnectModal"));
const HelpersView = lazy(() => import("./components/HelpersView"));
const CanvasView = lazy(() => import("./components/canvas/CanvasView"));
const Usage = lazy(() => import("./components/Usage"));
/* Panels that open over the conversation rather than in it, and one that only
   appears over a build. None is drawn until a press or a running build asks. */
const Commands = lazy(() => import("./components/Commands"));
const ReviewsView = lazy(() => import("./components/ReviewsView"));
const ProjectMenu = lazy(() => import("./components/ProjectMenu"));
const BuildProgress = lazy(() => import("./components/BuildProgress"));
const FindInThread = lazy(() => import("./components/FindInThread"));
/* The three cards a conversation only sometimes carries — a question before any
   file is touched, a plan to agree to, a review to answer. Each is fetched the
   first time a turn of that kind is actually drawn. */
/* Bands and cards that exist only once there is something to say: a question
   waiting on an answer, a run in flight, helpers at work. Nothing draws until
   one of them does. */
const HelperRail = lazy(() => import("./components/HelperRail"));
const InLine = lazy(() => import("./components/InLine"));
const Running = lazy(() => import("./components/Running"));

/** A canvas whose first block is what somebody had already typed. The draft is
 *  a request, so it goes in as an ask; the attachments ride with it as content
 *  ids in the store, which is all a flow file ever holds. */
function placeFirstAsk(
  flow: Flow,
  first: { says: string; attachments: readonly string[] },
): Flow {
  const made = place(flow, 'ask');
  const block = made.blocks[made.blocks.length - 1];
  if (block === undefined) return flow;
  return change(made, block.id, {
    says: first.says,
    attachments: first.attachments,
    name: first.says.trim().split(/\s+/).slice(0, 3).join(' ') || block.name,
  });
}

/** The same list with one run replaced by what the shell just answered. The run
 *  is the shell's, so the window never invents one — this only puts the answer
 *  where the canvas in front will draw it. */
function withRunFlow(held: readonly Flow[], id: string, run: Run): readonly Flow[] {
  const found = held.find((one) => one.id === id);
  return found === undefined ? held : withFlow(held, { ...found, runs: [run, ...found.runs.filter((one) => one.id !== run.id)] });
}

/** What "explain this" and "fix this" say about a change. A static import would
 *  put the whole diff panel in the bundle every launch pays for, and it is only
 *  up while somebody is reading a change. */
async function wordsAboutChanges() {
  const { CHANGE_WORDS } = await import("./components/DiffView");
  return CHANGE_WORDS;
}

/* The screens a press reaches most often. Fetched once the first paint is over
   so the press finds the code already there. */
const VIEWS = [
  () => import("./components/Settings"),
  () => import("./components/HistoryView"),
  () => import("./components/Commands"),
  () => import("./components/ReviewQueue"),
  () => import("./components/Skills"),
  () => import("./components/Usage"),
  () => import("./components/AddMore"),
  () => import("./components/Changes"),
  () => import("./components/Files"),
  () => import("./components/FileView"),
  () => import("./components/HelpersView"),
  () => import("./components/Connected"),
  () => import("./components/Palette"),
  () => import("./components/Conflict"),
  () => import("./components/canvas/CanvasView"),
];

/** What is fetched first when the app goes idle, in the order a sitting is
 *  likely to reach for it. Everything else waits for its own press: fetching
 *  every screen at idle spends a laptop's idle time on panels that may never
 *  be opened, and the ones people do open are the first few here. */
const WARM_FIRST = 4;

/** A sheet-coloured rectangle where the sheet will be, rather than nothing, for
 *  the frame or two a chunk still on its way costs. It carries the sheet's own
 *  heading, so a screen reader says what is busy rather than announcing a blank;
 *  the names are written out here because importing a sheet's module for its
 *  heading would pull that sheet's chunk into the launch bundle. */
function arriving(holding: string) {
  return (
    <div className="sheet sheet--arriving" role="status" aria-busy="true" aria-label={holding} />
  );
}

/** The same rectangle, over the screen being left rather than under the one
 *  arriving. */
const COVER = <div className="sheet sheet--arriving sheet--cover" role="status" aria-busy="true" aria-label="Loading view" />;

/** /?gallery renders every component on one page instead of the app, so the UI
 *  can be screenshotted and reviewed in both themes. Read once, at module load. */
/* A dev surface, and only ever one. Harmless — it holds no data — but a shipped
   app should not answer a query string with its component gallery. Read off the
   page rather than off `import.meta.env`, which this project does not type. */
const inDevelopment = window.location.port !== '' || window.location.protocol === 'http:';

/** Where the chords somebody changed are kept. This machine's, because a chord
 *  is a habit of the hands in front of it. */
const KEYS_STORE = 'graphe:keys';

/** Where a launch lands, how the shelf comes back, and how it was left. Kept
 *  here rather than in the shell: all three are this window's own habits. */
const OPEN_TO_STORE = 'graphe:openTo';
const SHELF_STORE = 'graphe:shelfAtLaunch';
const SHELF_WAS_STORE = 'graphe:shelfWas';
const PANEL_STORE = 'graphe:panel';

/** A name for one press, so every request that press makes answers with the
 *  same conversation — and so the window knows the id of the chat it is
 *  starting before the shell has answered. Two presses carry two names and are
 *  two chats, which is what somebody who pressed New twice asked for; the shell
 *  forgets a name after a minute, so a stale one cannot come back as somebody's
 *  new chat. */
let pressesMade = 0;
function newPress(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `press-${Date.now().toString(36)}-${(pressesMade += 1).toString(36)}`;
}
const showGallery =
  inDevelopment && new URLSearchParams(window.location.search).has("gallery");

/** /?open=<name> opens one of the preview's own projects on load, so the states
 *  that only exist once a folder is open — the version rail, the strip with the
 *  project's name in it — can be screenshotted without a desktop shell under the
 *  page. Ignored by the app: a window loaded by the shell has no query string. */
const openOnLoad = new URLSearchParams(window.location.search).get("open");

/** Whether every screen's code is already here. Until it is, a press has a real
 *  wait behind it and the ground goes up at once; after it, the wait is a frame
 *  and covering it would be the flash rather than the fix. */
let viewsWarm = false;

/** The first fetch of the screens most likely to be pressed. Started at idle,
 *  and again by the first press if that has not happened yet; the same promise
 *  either way, so a handful of presses in a row wait on one fetch rather than
 *  starting several.
 *
 * `viewsWarm` is set by every screen being here, so the first press (which
 *  fetches the rest) still needs one place to ask for the whole set. */
let warming: Promise<void> | null = null;
function warmViews(): Promise<void> {
  warming ??= Promise.all(VIEWS.slice(0, WARM_FIRST).map((load) => load()))
    .then(() => undefined)
    // A chunk that fails to arrive is not a reason to keep a rejected promise
    // forever: the next press tries again. Uncaught, it also became an
    // unhandled rejection with nothing on screen to explain it.
    .catch(() => undefined);
  return warming ?? Promise.resolve();
}

/** Every screen's code, for the press that needs something not fetched yet. */
let fetchingAll: Promise<void> | null = null;
function fetchAllViews(): Promise<void> {
  fetchingAll ??= Promise.all(VIEWS.map((load) => load()))
    .then(() => {
      viewsWarm = true;
    })
    .catch(() => undefined);
  return fetchingAll ?? Promise.resolve();
}

export default function App() {
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 1500));
    const handle = idle(() => {
      void warmViews();
    });
    return () => (window.cancelIdleCallback ?? clearTimeout)(handle as never);
  }, []);

  /* Nothing is drawn while a view arrives: these are all reached by a press,
     and a spinner in place of a sheet that takes a frame to load is more
     motion than the wait it is covering. */
  if (showGallery)
    return (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    );
  // One thrown render used to turn the whole window white, with nothing said
  // and nothing to send. Each large view gets its own, so a view that falls
  // over takes only itself down.
  return (
    <ErrorBoundary what="Graphe">
      <Suspense fallback={null}>
        <Conversation />
      </Suspense>
    </ErrorBoundary>
  );
}

/* -------------------------------------------------------------------------- */
/* What is said when there is no folder yet                                    */
/* -------------------------------------------------------------------------- */

/** Said once, calmly, above anything Graphe did not write. */
const SOMEBODY_ELSES =
  'These are made by other people, and adding one runs their code on your computer alongside your work. Only add things you recognise.';

/** Said once, after the press. What was copied matters more than that it was. */
const DIAGNOSTICS_COPIED =
  'Copied. It carries the version, this machine, the add-ons, the last lines of the log and why the last job stopped. No conversations and no keys.';

/** What the sweep came to. Said in what it freed, because that is the thing
 *  somebody pressed it for. */
function clearedWords(removed: number, freed: number): string {
  if (removed === 0) return 'Nothing needed clearing.';
  const megabytes = Math.round(freed / (1024 * 1024));
  const what = removed === 1 ? '1 finished copy' : `${String(removed)} finished copies`;
  return `Cleared ${what}${megabytes > 0 ? `, freeing about ${String(megabytes)} MB` : ''}. Nothing holding work you had not taken in was touched.`;
}

const NO_FOLDER_YET =
  "Before I can start I need to know which folder your project lives in. Send that again when you have picked one.";

/** The last thing said in a conversation, for the pill that stands in for it
 *  while the page has the window. One line, so it is a reminder of where you
 *  are rather than a second thread to read. */
function lastSaidIn(desk: Desk | null): string | null {
  if (desk === null) return null;
  const turns = inFront(desk).turns;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn?.kind !== 'said') continue;
    const words = turn.text.trim().replace(/\s+/g, ' ');
    if (words === '') continue;
    return words.length > 60 ? `${words.slice(0, 59)}…` : words;
  }
  return null;
}

/** What a conversation is called, on its tab.
 *
 * The first thing the person said, which is what they would call it themselves.
 * A conversation nobody has spoken in yet has no name to take, and saying so is
 * better than borrowing the folder's.
 *
 * Long enough that two asks which begin alike are still two names: at 40
 * characters a pair differing past that point read, tooltipped and announced
 * identically. The tab itself ellipsises to whatever width it has; this is only
 * the point past which a name stops being a name. */
function titleOf(turns: readonly Turn[]): string {
  const first = turns.find((turn) => turn.kind === 'said' && turn.from === 'you');
  if (first === undefined || first.kind !== 'said') return 'New conversation';
  const words = first.text.trim().replace(/\s+/g, ' ');
  return words.length > 120 ? `${words.slice(0, 119)}…` : words;
}

/** Recent-project storage is ordered by last use, which is useful for a picker
 * on first launch but hostile to a sidebar someone is scanning. Once the UI has
 * shown a project order, preserve that spatial order: refresh the entries in
 * place, remove forgotten folders, and put only genuinely new folders at the
 * end. Selecting a project must move the selection, never the list. */
function stableProjectOrder(
  previous: readonly RecentProject[] | null,
  incoming: readonly RecentProject[],
): readonly RecentProject[] {
  if (previous === null) return incoming;
  const byPath = new Map(incoming.map((project) => [project.path, project]));
  const kept = previous.flatMap((project) => {
    const refreshed = byPath.get(project.path);
    return refreshed === undefined ? [] : [refreshed];
  });
  const known = new Set(previous.map((project) => project.path));
  return [...kept, ...incoming.filter((project) => !known.has(project.path))];
}

/** The label on the button that gets a project ready and opens it. */
const PREVIEW = "Open preview";

/** A picture file, read as the base64 the shell expects — no data: prefix,
 *  which is the one thing that would corrupt the card on the other side. Null
 *  when the file cannot be read, in which case the picture simply does not go
 *  (the reference it belongs to is already recorded, so the overview still
 *  tells the true story of what this message was about). */
function pictureBytes(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma === -1 ? null : result.slice(comma + 1));
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/* -------------------------------------------------------------------------- */
/* The app                                                                     */
/* -------------------------------------------------------------------------- */

function Conversation() {
  /**
   * A desk per project, and nothing shared between them.
   *
   * The conversation, the meter and the versions all live on the desk, so
   * switching folders swaps all three in one `setState` and there is no moment
   * where the thread on screen belongs to one project and the money to another
   * (BACKLOG B2). See src/lib/projects.ts for the whole of it.
   */
  const [desks, setDesks] = useState<Desks>(noDesks);
  const desk = currentDesk(desks);
  /* The conversation on screen, whole. Everything this window draws belongs to
     one conversation, and it is that one's record the screen reads — not a
     handful of fields copied onto the project when it came forward, which is
     how a chat used to lose its draft or its mode on the way to the front.
     See src/lib/projects.ts and src/state/conversations.ts. */
  const chat = inFront(desk);
  /**
   * The panes this window is showing, and which one the hand is in.
   *
   * One pane is the ordinary window and two is the most that fits a transcript
   * worth reading. A pane carries a view id of its own and the conversation it
   * shows; the focused pane is the one the composer, the keyboard and the
   * inspector address. Two panes showing one chat are two views of one
   * conversation, and the shell keeps one runtime because both ask for it by
   * the same address — which is what the plan means by "opening the same chat in
   * another pane does not create a session".
   */
  const [panes, setPanes] = useState<Panes>(() => onePane());
  const [viewsRestored, setViewsRestored] = useState<string | null>(null);
  /* The conversation this window's controls act on. With one pane it is the
     desk's, which is why the ordinary case does not change shape at all. */
  const aimedAt = focusedConversation(panes);
  /* The folder in front, as a plain value. `openProject` is a field on the
     state and not a ref, but a hook list cannot tell those apart by name, so
     every list that wanted it read as a ref nobody should be listing. */
  const openProject = desks.current;
  /* The front conversation is busy when its own stream is live — not when some
     other tab is running, which is different work and must not turn this one's
     Send into Stop. Same test the tab row uses for its working dot. */
  /* Busy is what the turns show, plus the window's own "sent and waiting"
     window — the gap between pressing Send and the first visible step, when
     the model is thinking and nothing has arrived yet. `busyConversation` is
     set in `deliver` and cleared when the shell answers, so a second thought
     in that gap lands on the queue buttons instead of a raw error. */
  /** How many sends each conversation has in the air. `busy` is window-wide (it
   *  also covers picking a folder), so tabs need this narrower identity.
   *
   * A count rather than one name, because two sends overlap all the time: queue
   * a second thought behind a running turn and both belong to this
   * conversation. Holding one name meant the first to finish cleared it while
   * the second was still going, and the quiet mark went out until the next
   * visible step arrived. Read by `frontBusy` below, so it lives above it. */
  const [sendsInTheAir, setSendsInTheAir] = useState<Readonly<Record<string, number>>>({});
  const holdSend = useCallback((owner: string) => {
    setSendsInTheAir((current) => ({ ...current, [owner]: (current[owner] ?? 0) + 1 }));
  }, []);
  const letSendGo = useCallback((owner: string) => {
    setSendsInTheAir((current) => {
      const left = (current[owner] ?? 0) - 1;
      if (left > 0) return { ...current, [owner]: left };
      const { [owner]: _gone, ...rest } = current;
      return rest;
    });
  }, []);
  /** Whether a running row is already on screen carrying the motion — a
   *  streaming reply, a step in progress, a tidy. The quiet mark only fills
   *  the silent gaps of a run, so the two never speak at once. */
  const runningNow = chat.turns.some(
    (turn) =>
      (turn.kind === 'said' && turn.from === 'graphe' && turn.streaming) ||
      (turn.kind === 'did' && turn.state === 'running') ||
      (turn.kind === 'tidying' && turn.state === 'running'),
  );
  const frontBusy =
    chat.turns.some(
      (turn) =>
        (turn.kind === 'said' && turn.from === 'graphe' && turn.streaming) ||
        (turn.kind === 'did' && turn.state === 'running') ||
        (turn.kind === 'tidying' && turn.state === 'running'),
    ) ||
    (desk !== null && (sendsInTheAir[keyOf(desk.path, desk.address ?? '')] ?? 0) > 0) ||
    // A turn nobody typed has no shape to read until its first token. The shell
    // says when one is in flight, and that is what the composer answers to.
    (desk !== null && chat.busy);

  /** What this computer remembers. Null until the shell has been asked — which
   *  is not the same as an empty list, and the two states look different: one is
   *  a first launch, the other is a launch we have not finished yet. */
  /** True from the moment a launch decides which folder to open until it is
   *  open. Neither first screen is drawn under it. */
  const [openingOnLaunch, setOpeningOnLaunch] = useState(false);
  const [recent, setRecent] = useState<readonly RecentProject[] | null>(null);
  /** True while the picker is hanging under the project's name as a switcher. */
  const [switching, setSwitching] = useState(false);
  /** The screens of the project in front, so the bar can open any of them.
   *  Asked for once when a folder opens — pages are a fact about the project,
   *  not about the sitting. */
  const [pages, setPages] = useState<readonly Page[]>([]);
  /** The one bar that reaches everything. Openable by hand as well as by key —
   *  a shortcut nobody is told about is a feature nobody has. */
  const [asking, setAsking] = useState(false);
  /** The conversations this project has had, and which one is on screen. */
  const [conversations, setConversations] = useState<readonly Conversation[]>([]);
  const [inConversation, setInConversation] = useState<string | null>(null);
  /** Whether the conversation on screen works on its own copy of the project.
   *  Only the shell knows, and only about the one it just put in front, so this
   *  is replaced on every swap rather than accumulated. */
  const [ownCopyHere, setOwnCopyHere] = useState(false);
  /**
   * Why the conversation on screen cannot be written to, or null when it can.
   *
   * Set only by the shell, and only for a conversation whose recorded folder is
   * gone: the transcript is shown and nothing is built behind it, because there
   * is no working directory for a session to run in. The band above the thread
   * is what says so, and the box below it is refused — a composer that accepted
   * a sentence nothing could carry out would be the one dishonest thing here.
   */
  const [unavailable, setUnavailable] = useState<WorkspaceTrouble | null>(null);
  /** True while the folder for a relink is being chosen. */
  const [relinking, setRelinking] = useState(false);
  /** The screen where more can be added to Graphe, and what it is showing. */
  const [addMore, setAddMore] = useState(false);
  /** The New worktree card, which is the one deliberate way to make a copy. */
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  /** Something an add-on is waiting on an answer to. Null when nothing is. */
  const [addonAsk, setAddonAsk] = useState<AddonAskRequest | null>(null);
  const [packs, setPacks] = useState<readonly Pack[]>([]);
  const packsNow = useRef<readonly Pack[]>([]);
  packsNow.current = packs;
  /** What the open project brought with it, and which of those are loaded. Read
   *  when the screen opens: it changes only when a session is built. */
  const [carried, setCarried] = useState<readonly CarriedExtension[]>([]);
  const [packBusy, setPackBusy] = useState<string | null>(null);
  /** Whether a message gets a looking-around pass before anything is touched.
   *  `auto` decides from the sentence, which is what almost everybody wants;
   *  the other two are for somebody who has an opinion about this one.
   *
   * Kept per conversation, like everything else about one: a chat left in
   * research or plan does not set the mode for the tab beside it. Before there
   * is a conversation to keep it in — the first screen's composer is drawn with
   * no folder open — it is the window's own, so its chips are not dead. */
  const [loosePlans, setLoosePlans] = useState<Plans>('auto');
  const plans = desk === null ? loosePlans : chat.plans;
  /* Read inside callbacks that were built before the last change to it. */
  const plansNow = useRef(plans);
  plansNow.current = plans;
  /** Write it where it belongs, whichever conversation is in front when a
   *  delayed answer lands — or to the window itself, before there is one. */
  const setPlans = useCallback((next: SetStateAction<Plans>) => {
    const here = currentDesk(desksNow.current);
    if (here === null) {
      setLoosePlans((was) => (typeof next === "function" ? next(was) : next));
      return;
    }
    const owner: Owned = { project: here.path, address: here.address };
    setDesks((current) =>
      changeThread(current, owner, (one) => ({
        ...one,
        plans: typeof next === "function" ? next(one.plans ?? "auto") : next,
      })),
    );
  }, []);
  /** Research is a one-message choice, and only that one reply is read for the
   *  plan it may end with. See src/hooks/useResearch.ts. */
  const researchRuns = useResearch();
  /* Whether a message is the answer to a look-around, and what was asked for,
     both per conversation — see hooks/useLookFirst.ts. It used to be one
     boolean and one string for the whole window, so a look-around in one tab
     exempted the next message in another. */
  const lookAround = useRef(lookFirstStore()).current;
  /** A project that would not open, said beside the picker rather than in a
   *  conversation that does not exist yet. */
  const [pickerTrouble, setPickerTrouble] = useState<{
    path: string;
    trouble: Trouble;
  } | null>(null);

  /**
   * What this person has chosen about the app itself, and what this machine can
   * offer them (BACKLOG D1, D2).
   *
   * Both are asked for once, on the way in. `showMe` starts off — the default is
   * load-bearing, because for the audience this product exists for a second line
   * of machinery under every step is the exact texture of the tools they came
   * here to avoid. Once somebody turns it on, the shell remembers, and it stays
   * on until they say otherwise.
   */
  const [preferences, setPreferences] = useState<Preferences>({
    showMe: false,
    model: null,
    advisor: null,
    advisorThinking: null,
    customAgents: [],
    advisorGates: { completionGate: false, loopGate: false },
    editor: null,
    terminal: null,
    addons: 'on',
    appearance: defaultAppearance,
    thinking: {},
    kept: {},
    keptLogins: {},
    myChrome: {},
    pinnedChats: [],
    ceiling: null,
    theme: 'system',
    nameConversations: true,
    snapBeforeApply: true,
    replyLanguage: '',
    whenRunFinishes: 'system',
    whenSomethingNeedsYou: 'system',
    notifySound: false,
    badgeDock: true,
    computerUse: { ...defaultComputerUse },
  });
  /** The same, read by callbacks that must not be rebuilt every time one of
   *  them changes. */
  const preferencesNow = useRef(preferences);
  preferencesNow.current = preferences;
  const [editor, setEditor] = useState<string | null>(null);

  /* ------------------------------------------------------------- connecting */

  /** Who can think for you, and the screen where that is settled. See
   *  src/hooks/useConnect.ts. */
  const connect = useConnect();
  const {
    open: connectOpen,
    state: connection,
    step: connectStep,
    busy: connectBusy,
    failure: connectFailure,
    discovered,
    importing,
    setState: setConnection,
    about: askAbout,
    refresh: refreshConnection,
    show: openConnect,
    close: closeConnect,
    start: startConnect,
    answer: answerConnect,
    cancel: cancelConnect,
    bringOver: importAccount,
    forget: disconnect,
    resume: resumeWaiting,
    troubled: connectTroubled,
    waitFor: waitForAccount,
    arrived: accountArrived,
  } = connect;

  const refreshSkills = useCallback(() => {
    void bridge.skills().then((answer) => {
      if (answer.ok) setSkills(answer.value);
    });
  }, []);

  /** The other tools this project has plugged in. Read on opening the panel and
   *  after every change, so what is on screen is what is on disk. */
  const refreshConnected = useCallback(async () => {
    const answer = await bridge.connectedLook();
    if (answer.ok) setConnected(answer.value);
  }, []);

  const refreshWorkflows = useCallback(() => {
    void bridge.workflows().then((answer) => {
      if (answer.ok) setWorkflows(answer.value);
    });
  }, []);

  useEffect(() => {
    refreshSkills();
    refreshWorkflows();
  }, [openProject, refreshSkills, refreshWorkflows]);

  /* What is already installed, read once on the way in. Nothing goes out to the
     registry for this — it is the local list — and the two-model chip has to
     know whether the addition it needs is here before anybody opens the shelf. */
  useEffect(() => {
    void bridge.packages().then((answer) => {
      if (answer.ok) setPacks(answer.value);
    });
  }, []);

  /* Opening a screen is a transition, so the one on screen stays put rather
     than blinking out. What it must not do is leave the *wrong* screen up while
     the new one's code arrives: past a frame or two, the ground is covered
     instead. Under that, nothing is drawn at all — a cover that flashes on
     every press is worse than the wait it hides. */
  /* Which screen is in front, and the one thing that took three goes to get
     right.
     A screen used to open in a transition, so the one on screen stayed put
     while the code for the new one arrived. That is the right behaviour for one
     press and the wrong one for two: React holds each transition until it is
     ready and then commits them in the order they were made, so pressing Design
     and then Skills before Design has arrived puts Design up for a moment on
     the way to Skills. Nothing can call a transition off once it is made.
     So the wait is held here instead. A press says what it wants, the code is
     fetched, and only then is anything on screen changed — by the newest press
     and no other. One that was replaced while it waited never touches the
     screen at all. Cold, the ground goes up at once, because a press with a
     real wait behind it has to look like it did something; warm, the swap is a
     frame and there is nothing to cover. */
  const [covering, setCovering] = useState(false);
  const pressAt = useRef(0);
  const pressOpens = useRef<(() => void)[]>([]);
  const pressCloses = useRef<(() => void)[]>([]);
  /**
   * One press, and the order the screen changes in.
   *
   * A press is two calls: what to open, and what to close. Run together they
   * are one commit, which sounds right and is not: for the frame between the
   * old screen being taken down and the new one being painted, whatever was
   * behind them both is what a person sees, and behind them both is the
   * conversation. That is the flash, and it is why it showed leaving the canvas
   * and not arriving at it.
   *
   * So the opening happens first and the closing a frame later, once the new
   * screen is up. The two overlap for one frame, which nobody can see: a screen
   * is drawn over whatever it is replacing, never beside it.
   */
  const startScreen = useCallback((run: () => void, closing = false) => {
    (closing ? pressCloses : pressOpens).current.push(run);
    if (pressOpens.current.length + pressCloses.current.length > 1) return;
    const token = (pressAt.current += 1);
    queueMicrotask(() => {
      const opens = pressOpens.current;
      const closes = pressCloses.current;
      pressOpens.current = [];
      pressCloses.current = [];
      const swap = (): void => {
        for (const one of opens) one();
        if (closes.length === 0) return;
        requestAnimationFrame(() => {
          if (pressAt.current !== token) return;
          for (const one of closes) one();
        });
      };
      if (viewsWarm) {
        swap();
        return;
      }
      setCovering(true);
      // A press the idle fetch has not covered waits for the whole set, not
      // for the first few: the screen being opened may be any of them.
      void fetchAllViews().then(() => {
        if (pressAt.current !== token) return;
        setCovering(false);
        swap();
      });
    });
  }, []);

  /** Reached from the shelf and from the project's name, so it lives here
   *  rather than at either call site. */
  const openAddMore = useCallback(() => {
    setSwitching(false);
    startScreen(() => setAddMore(true));
    void bridge.packages().then((answer) => {
      if (answer.ok) setPacks(answer.value);
    });
    void bridge.carried().then((answer) => {
      if (answer.ok) setCarried(answer.value);
    });
    // Which of the vouched-for tools this project already has, so the shelf
    // says "connected" rather than offering one that is already on.
    void bridge.connectedLook().then((answer) => {
      if (answer.ok) setConnected(answer.value);
    });
  }, [startScreen]);



  /* Each conversation answers with its own model, so the chip follows the one
     in front. */
  const inFrontOf = desk?.path;
  const answeringHere = desk?.address;
  useEffect(() => {
    askAbout({
      ...(inFrontOf === undefined ? {} : { project: inFrontOf }),
      ...(answeringHere == null ? {} : { conversation: answeringHere }),
    });
  }, [askAbout, inFrontOf, answeringHere]);

  const changeThinking = useCallback(
    (choice: ModelChoice, level: ThinkingLevel) => {
      const desk = currentDesk(desksNow.current);
      const where: Where = {
        ...(desk === null ? {} : { project: desk.path }),
        ...(desk?.address == null ? {} : { conversation: desk.address }),
      };
      void bridge.setThinking(choice, level, where).then((answer) => {
        if (!answer.ok) return;
        setPreferences(answer.value);
        setConnection((current) =>
          current === null ? current : { ...current, chosenThinking: level },
        );
      });
    },
    [setConnection],
  );

  /** Read inside the listener below, which is subscribed once and must not be
   *  torn down and rebuilt every time somebody says something. */
  const desksNow = useRef(desks);
  desksNow.current = desks;

  /** What this machine is missing, if anything. Kept here rather than on a desk
   *  because it is true with nothing open: on a first launch there is no
   *  conversation and no project for a missing git to be said in. */
  const [appFacts, setAppFacts] = useState<readonly AppNotice[]>([]);
  /** The ones somebody has read and put away, by id. Away for this sitting
   *  only: the machine is still missing whatever it was missing. */
  const [appAway, setAppAway] = useState<readonly string[]>([]);

  /** What the project on screen offers every chat in it, and what this chat
   *  was given as the project's own list. Read at the moment of sending off a
   *  ref, so a send never carries a list from before somebody edited it. */
  const [sharedContext, setSharedContext] = useState<readonly ProjectItem[]>([]);
  const sharedNow = useRef(sharedContext);
  sharedNow.current = sharedContext;

  /* What this machine is missing, asked for as soon as there is a window to
     draw it in. Being told is not enough on its own: the shell finds this out
     while the window is still loading, and a push into a renderer that has not
     subscribed yet is a push nobody ever sees. */
  useEffect(() => {
    const stop = bridge.onAppNotice((one) => setAppFacts((was) => keptAppWide(was, one)));
    void bridge.appNotices().then((answer) => {
      if (!answer.ok) return;
      setAppFacts((was) => answer.value.reduce<readonly AppNotice[]>(keptAppWide, was));
    });
    return stop;
  }, []);

  /* The project's own list, read the moment a folder comes to the front: two
     projects must never show each other's, and a project must not inherit the
     one before it. */
  useEffect(() => {
    setSharedContext(openProject === null ? [] : keptShared(openProject));
  }, [openProject]);

  /** Share one thing this chat was given with every chat in the project. The
   *  chat keeps it either way — it was given it — and the project's list is the
   *  half that travels to the rest. */
  const shareWithProject = useCallback((one: Reference) => {
    const project = desksNow.current.current;
    if (project === null) return;
    const next = sharingWithProject(sharedNow.current, {
      id: one.id,
      name: one.name,
      note: one.note,
    });
    if (next === sharedNow.current) return;
    sharedNow.current = next;
    keepShared(project, next);
    setSharedContext(next);
  }, []);

  /** Take one thing off the project's list. It does not become this chat's own
   *  reference by doing so: whether this chat was ever given it is the chat's
   *  record, and writing one here would be the app claiming a file was sent
   *  that never was. */
  const stopSharing = useCallback((id: string) => {
    const project = desksNow.current.current;
    if (project === null) return;
    const next = onlyInThisChat(sharedNow.current, id);
    if (next === sharedNow.current) return;
    sharedNow.current = next;
    keepShared(project, next);
    setSharedContext(next);
  }, []);
  /** Last project/conversation navigation request. Only its response may change
   *  what is in front; IPC replies can arrive out of order. */
  const navigation = useRef(0);
  /** The row of tabs as it is drawn, published so the keys can act on the row
   *  somebody is looking at. See src/hooks/useTabRow.ts. */
  const tabRow = useTabRow();
  /* The row's own two presses, as refs: they are declared after the callbacks
     that use them, and a canvas tab is not a conversation either of those can
     answer for on its own. */
  const goToTabRef = useRef<(id: string) => void>(() => undefined);
  const closeTabRef = useRef<(id: string) => void>(() => undefined);

  /** Where a launch lands, and how the shelf comes back. Both are habits of
   *  the hands in front of this machine rather than anything the shell acts
   *  on, so they are kept here beside the chords. */
  const [openTo, setOpenTo] = useState<OpenTo>(() =>
    asOpenTo(typeof localStorage === 'undefined' ? null : localStorage.getItem(OPEN_TO_STORE)),
  );
  const [shelfAtLaunch, setShelfAtLaunch] = useState<ShelfAtLaunch>(() =>
    asShelfAtLaunch(typeof localStorage === 'undefined' ? null : localStorage.getItem(SHELF_STORE)),
  );

  /** Whether the shelf is open. Remembered only where somebody asked for it to
   *  come back the way they left it. */
  const [shelfOpen, setShelfOpen] = useState(() => {
    if (shelfAtLaunch === 'open') return true;
    if (shelfAtLaunch === 'closed') return false;
    try {
      return localStorage.getItem(SHELF_WAS_STORE) !== 'closed';
    } catch {
      return true;
    }
  });

  /* Written on every flip, so "as I left it" means the last thing they did
     rather than the last thing they did before a crash. */
  useEffect(() => {
    try {
      localStorage.setItem(SHELF_WAS_STORE, shelfOpen ? 'open' : 'closed');
    } catch {
      // Private mode. The shelf opens as it always did.
    }
  }, [shelfOpen]);


  /** Light, dark, or whatever the computer is set to. Kept on this computer
   *  rather than per project — it is about the person, not the work. */
  const [theme, setTheme] = useState<Theme>(() =>
    themeFrom(typeof localStorage === 'undefined' ? null : localStorage.getItem('graphe:theme')),
  );

  /* The appearance, as a stylesheet. Written last in the head and matched at
     the same weight as the theme's own block, because `:root[data-theme]` beats
     a bare `:root` and a token that loses a specificity tie is a control that
     does nothing.

     It lands after the stylesheet, so its own `prefers-color-scheme` block
     never gets to decide: following the computer means writing the palette the
     computer asks for, and writing it again when the computer changes. */
  useEffect(() => {
    const darkNow = (): boolean =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const write = (): void => {
      let sheet = document.getElementById('appearance');
      if (sheet === null) {
        sheet = document.createElement('style');
        sheet.id = 'appearance';
        document.head.append(sheet);
      }
      sheet.textContent = cssFor(preferences.appearance, showing(theme, darkNow()));
    };
    write();
    if (theme !== 'system' || typeof window === 'undefined') return;
    if (typeof window.matchMedia !== 'function') return;
    const computer = window.matchMedia('(prefers-color-scheme: dark)');
    computer.addEventListener('change', write);
    return () => computer.removeEventListener('change', write);
  }, [preferences.appearance, theme]);

  /* And whatever somebody wrote themselves, after it. Read once on the way in
     and on a press, never watched — a stylesheet that reloads under somebody
     mid-edit is a stylesheet fighting them. */
  const loadOwnStyles = useCallback(() => {
    void bridge.ownStyles().then((answer) => {
      if (!answer.ok) return;
      let sheet = document.getElementById('own-styles');
      if (sheet === null) {
        sheet = document.createElement('style');
        sheet.id = 'own-styles';
        document.head.append(sheet);
      }
      sheet.textContent = answer.value.css;
      setOwnStyles(answer.value.file);
    });
  }, []);

  useEffect(() => loadOwnStyles(), [loadOwnStyles]);

  useEffect(() => {
    const mark = markFor(theme);
    // Removing it is the point of "follow this computer": the stylesheet's own
    // prefers-color-scheme block then decides, and keeps deciding.
    if (mark === null) document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', mark);
    // Diagrams are drawn in the palette that was on screen when they rendered;
    // this is their cue to draw again.
    window.dispatchEvent(new Event('graphe:theme'));
    try {
      localStorage.setItem('graphe:theme', theme);
    } catch {
      // A window with no storage still gets the theme, just not next time.
    }
  }, [theme]);

  const changeTheme = useCallback(
    (next: Theme) => {
      const wanted = themeFrom(next);
      setTheme(wanted);
      // Persist to preferences.json (desktop) and keep the in-memory copy in sync
      // so the next launch reads the same value without waiting for the async reply.
      // The base is the appearance's own field, so it moves with it.
      setPreferences((was) => ({
        ...was,
        theme: wanted,
        appearance: { ...was.appearance, base: wanted },
      }));
      void bridge.setTheme(wanted).then((answer) => {
        if (answer.ok) setPreferences(answer.value);
      });
    },
    [],
  );

  /** How it looks, saved. A preset carries a base with it, so a press that
   *  changes which way the palette runs lands here as well. */
  const changeAppearance = useCallback(
    (next: Appearance) => {
      setPreferences((was) => ({ ...was, appearance: next, theme: next.base }));
      setTheme(next.base);
      void bridge.setAppearance(next).then((answer) => {
        if (answer.ok) setPreferences(answer.value);
      });
    },
    [],
  );
  /** The panel on the right: whether it is there, and which of its three
   *  readings is in front. */
  const [panelOpen, setPanelOpen] = useState(() => {
    try {
      return localStorage.getItem(PANEL_STORE) !== 'closed';
    } catch {
      return true;
    }
  });
  const [panelTab, setPanelTab] = useState<PanelTab>('work');
  useEffect(() => {
    try {
      localStorage.setItem(PANEL_STORE, panelOpen ? 'open' : 'closed');
    } catch {
      // Private mode: it opens next time.
    }
  }, [panelOpen]);
  /** Too narrow for the panel beside a readable conversation, in the widths
   *  App.css folds it away at. Asked for there, it opens over the conversation. */
  const tight = useMatches(shelfOpen ? '(max-width: 1067px)' : '(max-width: 889px)');
  const [panelOver, setPanelOver] = useState(false);
  useEffect(() => {
    if (!tight) setPanelOver(false);
  }, [tight]);
  const turnPanel = useCallback(() => {
    if (!tight) {
      setPanelOpen((was) => !was);
      return;
    }
    setPanelOpen(true);
    setPanelOver((was) => !was);
  }, [tight]);
  const showFiles = useCallback(() => {
    setPanelOpen(true);
    setPanelOver(true);
    setPanelTab('files');
  }, []);
  /** The drawer along the bottom. Shut until somebody asks for it. */
  const [commandsOpen, setCommandsOpen] = useState(false);
  /** Whether the drawer is showing a shell of somebody's own rather than the
   *  record of what the agent ran. Off until they ask for it: the drawer is a
   *  log first, and a terminal nobody opened must not start a process. */
  const [terminalOpen, setTerminalOpen] = useState(false);
  /* Once a project has earned its right rail, keep that shell mounted for the
     sitting. Snapshot and status refreshes arrive independently of agent events;
     deriving the rail directly from each one made it blink out for a frame and
     reflow the conversation under a running response. */
  const overviewSeen = useRef(new Set<string>());
  const [skillsOpen, setSkillsOpen] = useState(false);
  /** What is waiting behind the run, as pi holds it. Keyed by conversation, so
   *  a second tab's line is never drawn under this one's. */
  const [queued, setQueued] = useState<Readonly<Record<string, readonly string[]>>>({});
  /** What the shell is holding for the workspace: sends from this conversation
   *  that have not begun because another chat holds the folder. Keyed by
   *  conversation, so a wait belonging to one chat is never drawn under
   *  another, and carrying the folder each was queued for. */
  const [queuedForFolder, setQueuedForFolder] = useState<
    Readonly<Record<string, readonly WaitingSend[]>>
  >({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  /** The change in the folder, read when the view opens. Null while reading. */
  const [changeText, setChangeText] = useState<string | null>(null);
  const [connectedOpen, setConnectedOpen] = useState(false);
  const [connected, setConnected] = useState<ConnectedState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Which preference somebody asked for by name, so Settings opens on the page
   *  holding it rather than on the first one. */
  const [settingsAt, setSettingsAt] = useState<string | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [skills, setSkills] = useState<readonly Skill[]>([]);
  const [workflows, setWorkflows] = useState<readonly Workflow[]>([]);
  /** What the open project does without being asked. Null until it is read. */
  const [alwaysNow, setAlwaysNow] = useState<AlwaysDoes | null>(null);
  /** Every editor and terminal on this machine, read when Settings opens. */
  const [appsHere, setAppsHere] = useState<{
    editors: readonly string[];
    terminals: readonly string[];
  }>({ editors: [], terminals: [] });
  /** Whose history the full-screen graph is drawing, in a folder holding
   *  several projects. Null for a folder that is one project. */
  const [graphRepo, setGraphRepo] = useState<string | null>(null);
  /* Which project of a folder that holds several each surface is about — the
     panel, the reviews screen, and a press with nothing else to go on. See
     src/hooks/useWhichProject.ts. */
  const {
    setPanelRepo,
    panelRepoNow,
    reviewsRepo,
    setReviewsRepo,
    reviewsRepoNow,
    actingRepoNow,
  } = useWhichProject();

  /** Which of the whole-width screens is open. They cover the conversation,
   *  and the conversation belongs to this file. */
  const [graphOpen, setGraphOpen] = useState(false);
  /** The github pull requests and issues of the project in front. */
  const [reviewsOpen, setReviewsOpen] = useState(false);
  /** The fetched reading of the open project's repository, and whether a fetch
   *  is in flight. */
  const [repo, setRepo] = useState<RepoLook | null>(null);
  const [reviewsBusy, setReviewsBusy] = useState(false);
  /** Finished work waiting to be looked at, before any of it touches the
   *  folder, and whichever entry is open on the screen. */
  const [reviewQueueOpen, setReviewQueueOpen] = useState(false);
  /** How much of this conversation is drawn. Reopening a long sitting folded
   *  ten thousand turns into the page; it draws the tail and offers the rest.
   *  Per conversation, so asking for more of one does not draw all of the
   *  next. */
  const [drawing, setDrawing] = useState(AT_FIRST);
  /** What is being looked for in this conversation, or null when nobody is
   *  looking. The browser's own find reaches only what is drawn, and a long
   *  conversation draws its tail. */
  /** The chords in force, as saved. Read through a ref by the one key handler,
   *  which is subscribed once and must not be rebuilt every time one changes.
   *  Kept on this machine: a chord is a habit of the hands in front of it, not
   *  a property of the project. */
  const [bindings, setBindings] = useState<Bindings>(() => {
    try {
      const raw = localStorage.getItem(KEYS_STORE);
      return raw === null ? {} : readActions(JSON.parse(raw));
    } catch {
      return {};
    }
  });
  const bindingsNow = useRef(bindings);
  bindingsNow.current = bindings;
  const bindKey = useCallback((id: string, chord: Chord | null) => {
    setBindings((was) => {
      const next = { ...was, [id]: chord };
      try { localStorage.setItem(KEYS_STORE, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, []);
  /** A file read in the thread's own column rather than in a card over it. */
  /* Reading one file in the whole column, which is not offered yet: the mode
     is here and works, the composition around it is not. Held at false rather
     than removed, so the way back in is one press rather than a rebuild. */
  const [readingWhole] = useState(false);
  const [finding, setFinding] = useState<string | null>(null);
  const [foundAt, setFoundAt] = useState<number | null>(null);
  /** The turn a search landed on, by its own id, so the row can be marked and
   *  brought into view once it has been drawn. */
  const foundId = foundAt === null ? null : (chat.turns[foundAt]?.id ?? null);
  const shownConversation = `${openProject ?? ''}\u0000${desk?.address ?? ''}`;
  // Asking for more of one conversation must not draw all of the next.
  useEffect(() => {
    setDrawing(AT_FIRST);
  }, [shownConversation]);
  const [reviewQ, setReviewQ] = useState<readonly ReviewEntry[]>([]);
  const [reviewAt, setReviewAt] = useState<string | null>(null);
  const [reviewDiff, setReviewDiff] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  /** The files a review left for somebody to settle, and the one being read. */
  const [clashes, setClashes] = useState<{ address: string; paths: readonly string[] }>({
    address: '',
    paths: [],
  });
  const [clashPath, setClashPath] = useState<string | null>(null);
  const [clashText, setClashText] = useState<string | null>(null);

  /** True while a turn is still running. */
  const [busyCount, setBusyCount] = useState(0);
  const busy = busyCount > 0;
  /** What the window holds about each run while it is in flight — its clock,
   *  whether it has done real work, its stream of tokens, and the messages the
   *  app queued for itself. See src/hooks/useRunLedger.ts. */
  const runs = useRunLedger();
  /** A run that is finished and was long enough to be worth a line, with how
   *  long it went for in seconds — kept with the project it belongs to so it
   *  is never drawn under another project's conversation. */
  const [finishedRun, setFinishedRun] = useState<{ owner: string; seconds: number } | null>(null);
  /* Busy is how many operations are in flight, so a turn in one tab stopping
     must not clear the busy another tab is still using. Counted, not a flag. */
  const goBusy = (): void => setBusyCount((count) => count + 1);
  const goQuiet = (): void => setBusyCount((count) => Math.max(0, count - 1));
  const [tidying, setTidying] = useState(false);
  /** How full the conversation on screen is. Asked for rather than counted
   *  here: the number is the model's own reckoning, and only the shell can see
   *  it. Held by the window because the shell also reports it unsolicited. */
  const [room, setRoom] = useState<RoomState | null>(null);
  /** Whether the Guard is stopping to ask. Never remembered across launches:
   *  the shell holds it on the session, and a new session asks again. */
  /** How far it may go on its own. Four rungs rather than a switch; it lasts as
   *  long as the window does and is never written down. Somebody who loosened
   *  this a week ago and forgot is the failure this app is a reaction to. */
  const [howFar, setHowFarHere] = useState<HowFar>('asking');
  /** What "See it" is up to, in its own words. Null when it is not up to
   *  anything. */
  const [progress, setProgress] = useState<ShowProgress | null>(null);

  /** Attachments before there is a project to attach them to. Once a folder is
   *  open they live on the conversation that holds them, like everything else
   *  about it. */
  const [loose, setLoose] = useState<readonly Attachment[]>([]);
  const attachments = desk === null ? loose : chat.attachments;

  /** Attachments, read inside `deliver` the same way `desksNow` is read inside
   *  the listener: `deliver` is rebuilt whenever the desk in front changes,
   *  but the attachments it sends are the ones sitting in the box at the
   *  moment it runs. */
  const attachmentsNow = useRef(attachments);
  attachmentsNow.current = attachments;

  /** Everything a press on a conversation does, bound to the conversation it
   *  was pressed in. See src/hooks/useConversationActions.ts. */

  /** The pictures in the box, for the message about to carry them. Object URLs
   *  rather than bytes: the File already holds those, so a conversation full of
   *  them costs nothing to keep. */
  const picturesInTheBox = useCallback(
    (): readonly SentPicture[] =>
      attachmentsNow.current.flatMap((one) =>
        (one.kind === "image" || one.kind === "document") && one.preview !== undefined
          ? [{ name: one.name, src: one.preview, kind: one.kind }]
          : [],
      ),
    [],
  );

  /** A sentence in the box before there is a project to write it in. Once a
   *  folder is open the sentence is the conversation's. */
  const [looseDraft, setLooseDraft] = useState("");
  const actions = useConversationActions({
    desksNow,
    setDesks,
    front: desk === null ? null : { project: desk.path, address: desk.address },
    setLooseDraft,
    emptyLoose: () => {
      setLoose([]);
    },
    fillLoose: setLoose,
  });
  const {
    boxOwner,
    writeDraft,
    handIn,
    keepDraftAt,
    emptyTheBox,
    fillBox,
    putBack: putBackInBox,
    takeBack: takeBackTheLine,
  } = actions;

  const draft = desk === null ? looseDraft : chat.draft;
  /* The box's own words, for the press that turns them into a canvas. A ref
     rather than state: the palette and the composer hatch read it at the moment
     of the press, and neither should redraw on every keystroke. */
  const draftBoxNow = useRef(draft);
  draftBoxNow.current = draft;

  /** A native page must yield to renderer popovers; it cannot be stacked under
     them with CSS alone. */
  const [composerPopoverOpen, setComposerPopoverOpen] = useState(false);
  /** The ceiling somebody set on spending, or null when they have not set one.
   *  Read from the shell once, and again whenever it is changed here. */
  const [ceiling, setCeiling] = useState<SpendLimit | null>(null);

  /** Which helper the sheet is open on, or null when it is shut. `at` of null
   *  means "open on the newest one". */
  const [helpersAt, setHelpersAt] = useState<{ at: string | null } | null>(null);

  /* The canvases this project has, and which one is in front. A canvas is a tab
     like a conversation is: only one thing is in front at a time, and the row
     above says which. */
  const [flows, setFlows] = useState<readonly Flow[]>([]);
  const [flowProject, setFlowProject] = useState<string | null>(null);
  const [openCanvases, setOpenCanvases] = useState<readonly string[]>([]);
  const flowRevision = useRef(new Map<string, number>());
  const flowActions = useRef(new Map<string, number>());
  const dirtyFlows = useRef(new Set<string>());
  const deletingFlows = useRef(new Set<string>());
  const removedFlows = useRef(new Set<string>());
  const flowsNow = useRef<readonly Flow[]>([]);
  flowsNow.current = flowProject === openProject ? flows : [];
  const [canvasAt, setCanvasAt] = useState<string | null>(null);
  const canvasNow = useRef<string | null>(null);
  canvasNow.current = canvasAt;
  /** Whether the canvas is filling the window rather than sitting in the
   *  column a conversation would. */
  const [canvasFull, setCanvasFull] = useState(false);
  /** What a refused Start had to say, in the foot rather than in a sheet. */
  const [canvasTrouble, setCanvasTrouble] = useState<string | null>(null);

  /**
   * Following the reply, until somebody would rather read something else.
   *
   * `use-stick-to-bottom` separates the two cases a scroll effect cannot tell
   * apart: it watches the content with a ResizeObserver, so it knows a scroll it
   * caused from a scroll a person caused, and it lets go the instant the wheel
   * turns upward. Sticking is `instant` in both directions — the thread grows
   * while the reply streams, and animating that would mean the page is
   * permanently gliding under the words somebody is trying to read.
   */
  /** A chat nobody has written in reads from its heading down, so in a short
   *  window it is the top of it that stays in view. */
  const nothingSaid = useRef(true);
  const { scrollRef, contentRef, isAtBottom, scrollToBottom } =
    useStickToBottom({
      initial: "instant",
      resize: "instant",
      targetScrollTop: (bottom) => (nothingSaid.current ? 0 : bottom),
    });
  const reducedMotion = usePrefersReducedMotion();

  /** Sending a note from the page, read inside a listener subscribed once. Set
   *  below, where the sender and whether a turn is running are both known. */
  const handNow = useRef<(text: string) => void>(() => undefined);

  /* Somebody wrote a note on the page, at the thing it is about.
     
     It goes straight to the agent, the way any other message does: now when
     nothing of theirs is running, behind the turn when something is. Writing a
     note about a button and then having to find the message box, and read a
     paragraph of measurements to check we knew which button, was the whole of
     what made this feel like work. */
  useEffect(() => {
    return bridge.onPointed((pointed) => {
      // A note with nothing in it is not a message. Nothing is written into the
      // box either: somebody writing on the page is not writing in the box, and
      // finding a paragraph about an element in there is how this felt broken.
      if ((pointed.said ?? '').trim() === '') return;
      // How a note is worded belongs to the page it was written on, which is a
      // chunk nobody needs until one comes back.
      void import("./preview/point").then(({ asksAbout }) => {
        handNow.current(asksAbout(pointed));
      });
    });
  }, []);

  /* Full screen takes the traffic lights away, so the room reserved for them
     goes too. An attribute, because the thing that needs to know is a
     stylesheet. */
  useEffect(() => {
    return bridge.onWindowState((state) => {
      if (state.fullScreen) document.documentElement.dataset["full"] = "yes";
      else delete document.documentElement.dataset["full"];
    });
  }, []);

  /* Where the conversation's column actually sits, published to CSS so the strip
     along the top can put the project's name over the first word under it and
     the preview pill on its right margin. Measured rather than computed: the
     arithmetic has to know about the shelf, the rail, the cap on the gap and the
     width of a scrollbar, and it was wrong about at least one of them at every
     window size. Observing the scroller catches all four — each of them changes
     its content box. */
  useEffect(() => {
    const app = scrollRef.current;
    if (app === null) return;
    const measure = () => {
      const column = contentRef.current;
      if (column === null) return;
      const box = column.getBoundingClientRect();
      app.style.setProperty("--column-left", `${Math.round(box.left)}px`);
      app.style.setProperty(
        "--column-right",
        `${Math.round(window.innerWidth - box.right)}px`,
      );
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(app);
    return () => watch.disconnect();
  }, [scrollRef, contentRef]);

  /* The one scroll a person asks for by name, so it is allowed to be a movement
     rather than a jump — a spring, damped so it settles instead of bouncing,
     and instant for anyone who has asked for less of that. It is interruptible:
     touching the wheel on the way down stops it where it is. */
  const jumpToLatest = useCallback(() => {
    void scrollToBottom({
      animation: reducedMotion
        ? "instant"
        : { damping: 0.9, stiffness: 0.1, mass: 1 },
    });
  }, [scrollToBottom, reducedMotion]);

  /** Say something on the desk in front. Nothing is said when there is none —
   *  a sentence with nowhere to go is a sentence nobody reads. */
  const say = useCallback((text: string) => {
    setDesks((current) =>
      changeTheFront(current, (one) => ({ ...one, turns: [...one.turns, said("graphe", text)] })),
    );
  }, []);

  /** Goal Mode — one sentence saying what done looks like, kept per folder.
   *  See src/hooks/useGoalChip.ts; the loop toward it lives in the shell. */
  const goalChip = useGoalChip({ desksNow, project: openProject, address: desk?.address ?? null, say, setPlans });

  /** Hold a project read-only, or let it go again. Plan is a gate rather than a
   *  prompt, so the shell has to be told: nothing else can withhold a write. */
  const holdWrites = useCallback((on: boolean, project?: string) => {
    const desk = currentDesk(desksNow.current);
    const path = project ?? desk?.path ?? null;
    if (path === null) return;
    /* The conversation on screen, not the folder. Plan withholds writes from
       the chat it was turned on in; a second chat in the same project carries
       on working, which is what somebody with two chats open expects. */
    void bridge.setPlanMode(on, {
      project: path,
      ...(desk?.address == null ? {} : { conversation: desk.address }),
    });
  }, []);

  /* The gate is the shell's, and it belongs to a conversation — the same one the
     chip beside it belongs to. The shell knows nothing about a chat until it is
     told, so a folder opening is where a chat that was closed and comes back
     saying Plan says so again. Nothing is said for the folder being left: its
     chats keep the gate they were given, and the chip follows each of them. */
  useEffect(() => {
    const path = openProject;
    if (path !== null && plansNow.current === 'plan') holdWrites(true, path);
  }, [openProject, holdWrites]);

  const handlePlans = useCallback((next: Plans) => {
    if (next === 'goal' && plans === 'plan') {
      say('Plan mode is on. Finish or exit plan before starting a goal.');
      return;
    }
    if ((next === 'plan') !== (plans === 'plan')) holdWrites(next === 'plan');
    setPlans(next);
  }, [plans, say, holdWrites, setPlans]);

  /** Which project a review call is about. The panel's own child, when the
   *  folder holds several, so a review lands in the project it came out of. */
  const reviewWhere = useCallback((): Where => {
    const desk = currentDesk(desksNow.current);
    return {
      ...(desk === null ? {} : { project: desk.path }),
      ...(panelRepoNow.current === null ? {} : { repo: panelRepoNow.current }),
    };
  }, [panelRepoNow]);

  const refreshReviewQueue = useCallback(() => {
    void bridge.reviewQueue(reviewWhere()).then((answer) => {
      if (answer.ok) setReviewQ(answer.value);
    });
  }, [reviewWhere]);

  const troubleHere = useCallback((trouble: Trouble) => {
    // A failed connect is not a desk problem — the connect screen is the place
    // where connecting matters, so the failure sentence goes there instead of
    // into whatever conversation this window was having.
    if (trouble.marker === "connect") {
      connectTroubled(trouble.because);
      return;
    }
    setDesks((current) =>
      changeTheFront(current, (one) => ({ ...one, turns: withTrouble(one.turns, trouble) })),
    );
  }, [connectTroubled]);

  /** The project's own page beside the conversation, and everything the window
   *  can say about it. See src/hooks/usePreview.ts. */
  const preview = usePreview({ desksNow, project: openProject, conversation: desk?.address });
  const {
    pane,
    paneNow,
    move: movePane,
    toggle: togglePane,
    pageAt,
    setPageAt,
    pageAtNow,
    movedPage,
    opensItself,
  } = preview;

  /** Put an asynchronous failure back in the conversation that made the call.
   *  A person may have switched tabs while IPC was waiting; "current" at the
   *  end of the await is not ownership. Unknown/closed owners are left alone. */
  const troubleAt = useCallback((where: Where, trouble: Trouble) => {
    if (trouble.marker === 'connect' || where.project === undefined) {
      troubleHere(trouble);
      return;
    }
    setDesks((current) =>
      changeDesk(current, where.project!, (one) => {
        const conversation = where.conversation;
        // No conversation named is the one on screen, and a card that names one
        // belongs to that chat whether or not it is the one in front.
        if (conversation !== undefined && conversation !== (one.address ?? '')) {
          const parked = one.conversations[conversation];
          if (parked === undefined) return one;
          return {
            ...one,
            conversations: {
              ...one.conversations,
              [conversation]: { ...parked, turns: withTrouble(parked.turns, trouble) },
            },
          };
        }
        const here = one.address ?? '';
        const was = one.conversations[here] ?? NOTHING_SAID;
        return {
          ...one,
          conversations: { ...one.conversations, [here]: { ...was, turns: withTrouble(was.turns, trouble) } },
        };
      }),
    );
  }, [troubleHere]);

  const selectModel = useCallback(
    (choice: ModelChoice) => {
      const here = currentDesk(desksNow.current);
      const where: Where = {
        ...(here === null ? {} : { project: here.path }),
        ...(here?.address == null ? {} : { conversation: here.address }),
      };
      void bridge.selectModel(choice, where).then((answer) => {
        // Said, not swallowed: a chip naming one model while the conversation
        // answers as another is the thing this reports.
        if (!answer.ok) {
          troubleHere(answer.trouble);
          return;
        }
        setPreferences(answer.value);
        setConnection((current) =>
          current === null
            ? current
            : {
                ...current,
                chosen: answer.value.model,
                chosenThinking:
                  answer.value.model === null
                    ? 'off'
                    : (answer.value.thinking[modelKey(answer.value.model)] ??
                      current.chosenThinking),
              },
        );
        resumeWaiting();
      });
    },
    [resumeWaiting, setConnection, troubleHere],
  );

  /**
   * Who advises, or nobody.
   *
   * The second opinion is Pi's own addition rather than ours, and it has a
   * permanent place in the model menu — so choosing somebody to advise is what
   * puts it on this computer. Sending people to a package shelf to make a
   * control they just used start working is not a choice, it is an errand.
   */
  /* How long the advisor takes. Not keyed by model like the working model's
     depth: the same model can be doing the work in one place and advising in
     another, and those are different answers. */
  const setAdvisorThinking = useCallback((_choice: ModelChoice, level: ThinkingLevel) => {
    const here = currentDesk(desksNow.current);
    const where: Where = here === null ? {} : { project: here.path };
    void bridge.setAdvisorThinking(level, where).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, []);

  const setAdvisorGate = useCallback((which: 'completionGate' | 'loopGate', on: boolean) => {
    const here = currentDesk(desksNow.current);
    const where: Where = here === null ? {} : { project: here.path };
    void bridge.setAdvisorGate(which, on, where).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, []);

  const setAddons = useCallback((choice: 'on' | 'tools-only' | 'off') => {
    void bridge.setAddons(choice).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, []);

  const selectAdvisor = useCallback(
    (choice: ModelChoice | null) => {
      const here = currentDesk(desksNow.current);
      const where: Where = here === null ? {} : { project: here.path };
      void (async () => {
        if (choice !== null && !packsNow.current.some((one) => one.id === ADVISOR_PACKAGE)) {
          const added = await bridge.addPackage(ADVISOR_PACKAGE);
          if (!added.ok) {
            troubleHere(added.trouble);
            return;
          }
          setPacks(added.value);
        }
        const answer = await bridge.selectAdvisor(choice, where);
        if (answer.ok) setPreferences(answer.value);
        else troubleHere(answer.trouble);
      })();
    },
    [troubleHere],
  );

  /** Saying yes to one of a project's own extensions builds the session again,
   *  which is the only moment extensions are decided. The shell answers with the
   *  list as it stands afterwards. */
  const trustCarried = useCallback(
    (id: string, trust: boolean) => {
      const here = currentDesk(desksNow.current);
      const where: Where = {
        ...(here === null ? {} : { project: here.path }),
        ...(here?.address == null ? {} : { conversation: here.address }),
      };
      void bridge.trustCarried(id, trust, where).then((answer) => {
        if (answer.ok) setCarried(answer.value);
        else troubleHere(answer.trouble);
      });
    },
    [troubleHere],
  );

  /** How full the conversation on screen is. Asked for after anything that
   *  could change it, and never on a timer. */
  /** Anything that puts a conversation on screen puts the conversation on
   *  screen. The full-width surfaces cover it, so asking for a different one
   *  while one is up would otherwise change something nobody can see. */
  const toChat = useCallback(() => {
    setGraphOpen(false);
    setReviewsOpen(false);
    setHelpersAt(null);
    setCanvasAt(null);
  }, []);

  /** The screens that take the whole work over the conversation, so that
   *  opening one closes the rest. "History", the shelf and the others all live
   *  on flags that could otherwise stay set side by side, and two full-width
   *  surfaces on top of each other hide one entirely. */
  const goToScreen = useCallback(
    (
      screen:
        | 'chat'
        | 'graph'
        | 'reviews'
        | 'review'
        | 'skills'
        | 'connected'
        | 'settings'
        | 'usage'
        | 'add-more'
        | 'helpers'
        | 'canvas',
    ) => {
      /* Marked as the closing half of the press, so it happens a frame after
         the new screen is up rather than in the same breath. */
      startScreen(() => {
        /* Each of these names its own screen. Naming the chat's was invisible
           while the close and the open ran in one breath and the open came
           second; a frame apart, it closed the screen it had just opened and
           the press did nothing. */
        if (screen !== 'graph') setGraphOpen(false);
        if (screen !== 'reviews') setReviewsOpen(false);
        if (screen !== 'review') setReviewQueueOpen(false);
        if (screen !== 'skills') setSkillsOpen(false);
        if (screen !== 'settings') setSettingsOpen(false);
        if (screen !== 'usage') setUsageOpen(false);
        if (screen !== 'add-more') setAddMore(false);
        if (screen !== 'helpers') setHelpersAt(null);
        /* The canvas keeps its place for the screen that opens over it, and for
           its own press: helpers sits beside the work rather than replacing it,
           and the canvas is what the press is asking for. */
        if (screen !== 'canvas' && screen !== 'helpers') setCanvasAt(null);
      }, true);
    },
    [startScreen],
  );

  /** Optimistic on screen, confirmed underneath — the same bargain "Show me"
   *  makes: the chip has to change on the click, and the shell's answer is what
   *  survives if the switch did not take. */
  const setLimit = useCallback((amount: Money | null) => {
    void bridge.setSpendLimit(amount).then((answer) => {
      if (answer.ok) setCeiling(answer.value);
    });
  }, []);

  const setHowFar = useCallback((rung: HowFar) => {
    const desk = currentDesk(desksNow.current);
    const where: Where = {
      ...(desk === null ? {} : { project: desk.path }),
      ...(desk?.address == null ? {} : { conversation: desk.address }),
    };
    setHowFarHere(rung);
    void bridge.goAsFarAs(rung, where).then((answer) => {
      if (answer.ok) setHowFarHere(answer.value);
    });
  }, []);

  /** Servers and watchers this conversation has kept up. Drawn from what the
   *  shell last said rather than asked for on a clock. */
  const [running, setRunning] = useState<readonly RunningPiece[]>([]);
  /** The build plan for the project in front, as the tracker draws it. Null
   *  until a document-to-build has produced one. Kept with the folder it came
   *  from, so a plan is never drawn under another project's conversation. */
  const [buildPlan, setBuildPlan] = useState<HeldPlan | null>(null);

  /* The panels beside the conversation, and where their answers go. See
     src/hooks/useInspector.ts — one query per panel, each named for the
     conversation it is about so a slow answer cannot land under another. */
  const inspector = useInspector({
    desksNow,
    setDesks,
    setRunning,
    setRoom,
    setPlan: setBuildPlan,
  });
  const { refreshVersions, refreshOverview, refreshRunning, refreshRoom, refreshBuildPlan } =
    inspector;

  /* ------------------------------------------ everything in this project */

  /** Everything each project holds, and the one file somebody has opened. See
   *  src/hooks/useProjectFiles.ts. */
  const projectFiles = useProjectFiles({
    desksNow,
    project: openProject,
    shown: panelOpen && panelTab === 'files',
  });
  const {
    files,
    setFiles,
    reading,
    setReading,
    refresh: refreshFiles,
    refreshSoon: refreshFilesSoon,
    readFile,
  } = projectFiles;

  /* ------------------------------------------------------------- the folder */

  const open = useCallback(
    async (path: string): Promise<void> => {
      const request = ++navigation.current;
      const opened = await bridge.openProject(path);
      if (request !== navigation.current) return;
      if (!opened.ok) {
        // A connect problem while opening means there is no model to think
        // with; the picker's usual "this folder is a dud" phrasing would be
        // wrong, so the connect screen opens to say what is actually wrong.
        if (opened.trouble.marker === "connect") {
          // Held so that connecting can finish this, rather than leaving
          // somebody on a screen about accounts with the folder still shut.
          waitForAccount(path);
          troubleHere(opened.trouble);
          return;
        }
        // Before there is a conversation the picker is the only place a sentence
        // can go, and the useful thing to offer there is taking the project off
        // the list rather than trying the same folder again.
        if (openProject === null)
          setPickerTrouble({ path, trouble: opened.trouble });
        else troubleHere(opened.trouble);
        return;
      }

      // If this was the folder waiting on an account, the connect screen has
      // done its job and should get out of the way.
      accountArrived(path);

      setSwitching(false);
      setPickerTrouble(null);
      setTidying(false);
      setRoom(null);
      setRepo(null);
      setReviewsBusy(false);
      toChat();
      // A resumed session keeps its real rung; a genuinely new one reports the
      // default. Never show “asks first” while the live session has full access.
      setHowFarHere(opened.value.howFar ?? 'asking');
      // A file of the folder we were in is not a file of this one.
      setReading(null);
      // Which conversation this landed in. Without it nothing in the shelf is
      // marked, and pressing the row you are already in looks like a dead button.
      setInConversation(opened.value.conversation);
      setOwnCopyHere(opened.value.ownCopy === true);
      setUnavailable(opened.value.unavailable ?? null);
      // The shelf and running band are about the project in front. Clear the old
      // project's rows while this project's readings are on their way so they
      // can never briefly appear under the wrong project.
      setConversations([]);
      setRunning([]);
      setDesks((current) => {
        const next = openDesk(current, opened.value);
        const was = next.byPath[opened.value.path];
        // Only the first time. A folder reopened in this sitting comes back
        // exactly as it was left; one with a conversation saved on disk gets
        // that conversation back, folded through the same reducer the live
        // stream runs. A folder where nothing was ever said stays empty, and
        // the first screen is the one that asks what you want to make.
        if (was === undefined) return next;
        const address = opened.value.address ?? was.address;
        const known = conversationIn(was, address);
        // One fold with one accumulator. Folding event by event copied the
        // whole array each time, so a ten-thousand-event transcript took
        // seconds to open with the window doing nothing else.
        const turns = known.turns.length > 0 ? known.turns : foldEvents(opened.value.history);
        // The one way a conversation is shown. The shell has just read this one
        // for us, so it arrives whole; a second hand-written field list here is
        // how a field comes to be dropped by one of the two.
        return showThread(next, opened.value.path, address, { turns });
      });

      void refreshVersions(opened.value.path, opened.value.address);
      void refreshOverview(opened.value.path, opened.value.address);
      void refreshBuildPlan(opened.value.path);
      /* Put the window back the way it was left: the chat the shell opened on,
         and the one the other pane was showing when there was one. Asked after
         the desk is open, because the answer is only useful against the
         conversations this project actually has. */
      setPanes(onePane(opened.value.address ?? null));
      setViewsRestored(null);
      void bridge.viewsLook({ project: opened.value.path }).then(async (answer) => {
        if (request !== navigation.current || !answer.ok) return;
        const held = currentDesk(desksNow.current);
        if (held === null || held.path !== opened.value.path) return;
        const known = new Set(Object.keys(held.conversations));
        for (const view of answer.value) {
          if (known.has(view.conversation)) continue;
          const restored = await bridge.openConversation(view.conversation, null, null, { project: held.path });
          if (request !== navigation.current || desksNow.current.current !== held.path) return;
          if (!restored.ok) continue;
          const address = restored.value.address ?? view.conversation;
          known.add(address);
          setDesks((current) => {
            const front = current.byPath[held.path]?.address ?? null;
            const loaded = showThread(current, held.path, address, { turns: foldEvents(restored.value.history) });
            return showThread(loaded, held.path, front);
          });
        }
        setPanes((current) => {
          const next = panesFrom(answer.value, [...known], held.address);
          return next.open.length === current.open.length &&
            next.open.every((one, at) => one.conversation === current.open[at]?.conversation)
            ? current
            : next;
        });
        setViewsRestored(opened.value.path);
      });
      refreshRoom({
        project: opened.value.path,
        ...(opened.value.address == null ? {} : { conversation: opened.value.address }),
      });
      refreshRunning({
        project: opened.value.path,
        ...(opened.value.address == null ? {} : { conversation: opened.value.address }),
      });
      void bridge.pages().then((answer) => {
        if (answer.ok) setPages(answer.value);
      });
      void bridge.conversations({ project: opened.value.path }).then((answer) => {
        if (answer.ok && desksNow.current.current === opened.value.path) {
          setConversations(answer.value);
        }
      });
      void bridge.recentProjects().then((answer) => {
        if (answer.ok) setRecent((current) => stableProjectOrder(current, answer.value));
      });
    },
    [accountArrived, waitForAccount, openProject, refreshVersions, refreshOverview, refreshBuildPlan, refreshRoom, refreshRunning, setReading, toChat, troubleHere],
  );
  connect.opens.current = open;

  /* A folder dragged onto the window is a project. Taken in the capture phase
     so it never reaches the composer, which would refuse it as an attachment. */
  useEffect(() => {
    const carriesFiles = (event: globalThis.DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");

    const isFolder = (event: globalThis.DragEvent): boolean =>
      event.dataTransfer?.items[0]?.webkitGetAsEntry()?.isDirectory === true;

    const over = (event: globalThis.DragEvent) => {
      if (carriesFiles(event)) event.preventDefault();
    };

    const drop = (event: globalThis.DragEvent) => {
      if (!isFolder(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const file = event.dataTransfer?.files[0];
      const path = file === undefined ? "" : bridge.pathOf(file);
      if (path !== "") void open(path);
    };

    window.addEventListener("dragover", over, true);
    window.addEventListener("drop", drop, true);
    return () => {
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("drop", drop, true);
    };
  }, [open]);

  /**
   * Everything a conversation the shell has just handed back puts on screen.
   *
   * The desk is emptied and refilled from what came back, because a thread half
   * from one conversation and half from another is worse than either. What is
   * known about this conversation alone — whether it works in a copy of the
   * project, how far it may go — is set from the same answer, so no two callers
   * can disagree about it. The versions and the spend belong to the project,
   * not the conversation, so they stay.
   *
   * False when nothing was shown, and then the reason has been said.
   */
  const showOpened = useCallback(
    (opened: OpenedProject): boolean => {
      // Another tab or project choice won the race while this one was opening.
      // It is live in the shell, but must not replace the newer choice.
      if (desksNow.current.current !== opened.path) return false;
      const turns = foldEvents(opened.history);
      // A conversation that was written down but reads back as nothing is a
      // fault, not an empty conversation. Blanking the desk would look like the
      // conversation had been lost, so the desk stays and the reason is said.
      if (opened.history.length > 0 && turns.length === 0) {
        troubleHere(swapWords.unreadable);
        return false;
      }
      setInConversation(opened.conversation);
      setOwnCopyHere(opened.ownCopy === true);
      setUnavailable(opened.unavailable ?? null);
      setDesks((current) => {
        const address = opened.address ?? null;
        const held = conversationIn(current.byPath[opened.path], address);
        // A refused send may exist only in memory. An empty disk snapshot must
        // not erase the words or error the person is coming back to.
        return showThread(current, opened.path, address, {
          turns: turns.length === 0 && held.turns.length > 0 ? held.turns : turns,
        });
      });
      // Two chats in one project can work in two folders, so the panel beside
      // the words is read again with them.
      void refreshVersions(opened.path, opened.address ?? null);
      void refreshOverview(opened.path, opened.address ?? null);
      refreshRoom({
        project: opened.path,
        ...(opened.address == null ? {} : { conversation: opened.address }),
      });
      refreshRunning({
        project: opened.path,
        ...(opened.address == null ? {} : { conversation: opened.address }),
      });
      setHowFarHere(opened.howFar ?? 'asking');
      // The list is this project's and stays up while it is read again.
      const project = desksNow.current.current;
      void bridge.conversations(project === null ? undefined : { project }).then((answer) => {
        if (answer.ok && desksNow.current.current === project) setConversations(answer.value);
      });
      return true;
    },
    [refreshOverview, refreshRoom, refreshRunning, refreshVersions, troubleHere],
  );

  /* ---------------------------------------------------------------- canvas */

  /* The project's own custom properties, read once per project rather than per
     conversation: they are the folder's, not this chat's. Null means the
     stylesheets declare none, and then the band is absent. */
  const [tokensHere, setTokensHere] = useState<{
    tokens: readonly StyleToken[];
    sheets: number;
  } | null>(null);

  useEffect(() => {
    const project = openProject;
    if (project === null) {
      setTokensHere(null);
      return;
    }
    const conversation = desk?.address ?? null;
    let live = true;
    setTokensHere(null);
    void bridge.tokensRead({ project, ...(conversation === null ? {} : { conversation }) }).then((answer) => {
      if (!live || desksNow.current.current !== project) return;
      setTokensHere(answer.ok ? answer.value : null);
    });
    return () => { live = false; };
  }, [openProject, desk?.address]);

  /** The canvas in front, or null when a conversation is. */
  const canvasHere = canvasAt === null ? null : flowsNow.current.find((one) => one.id === canvasAt) ?? null;

  /** Everything the canvas may attach, as the stored rows the picker draws.
   *  Read once when a canvas opens: a flow file holds ids, and the store is
   *  the only side that can turn one back into a row. */
  const [canvasAttachments, setCanvasAttachments] = useState<readonly BlockAttachment[]>([]);

  /* What the run in front is doing this second, for the card that says so.
     Read off the blocks of the newest run rather than asked for again. */
  const canvasLearning =
    canvasHere === null
      ? null
      : (() => {
          const run = latestRun(canvasHere);
          if (run === null || run.state !== 'running') return null;
          const going = Object.entries(run.blocks).find(([, one]) => one.state === 'running');
          if (going === undefined) return null;
          const block = canvasHere.blocks.find((one) => one.id === going[0]);
          return { step: block?.name ?? null, asking: false };
        })();

  /* The Review queue, from the canvas: a worktree lane's branch lands there as
     any worktree's does, and this is the press that goes to look at it. */
  const openTheReviewQueue = useCallback(() => {
    goToScreen('review');
    startScreen(() => setReviewQueueOpen(true));
    refreshReviewQueue();
  }, [goToScreen, refreshReviewQueue, startScreen]);

  /* What the canvas in front can attach: the rows for the ids the run's blocks
     already hold, read when the canvas changes rather than per keystroke. */
  useEffect(() => {
    const ids = [
      ...new Set((canvasHere?.blocks ?? []).flatMap((one) => [...one.attachments])),
    ];
    if (ids.length === 0) {
      setCanvasAttachments([]);
      return;
    }
    let live = true;
    void Promise.all(
      ids.map(async (id) => {
        const kept = await bridge.attachmentCopy(id);
        if (!kept.ok || kept.value === null) return null;
        const one = kept.value;
        return {
          id: one.id,
          name: one.name,
          kind: one.kind,
          mimeType: one.mimeType,
          thumb: null,
        } as BlockAttachment;
      }),
    ).then((rows) => {
      if (live) setCanvasAttachments(rows.filter((one) => one !== null));
    });
    return () => {
      live = false;
    };
  }, [canvasHere?.id, canvasHere?.blocks]);

  /* The canvases this project has, read on the way in. Drawing one changes
     nothing until Start: a canvas is a drawing, and the run is the shell's. */
  useEffect(() => {
    const project = openProject;
    let live = true;
    setCanvasTrouble(null);
    setCanvasAt(null);
    setCanvasFull(false);
    setOpenCanvases([]);
    setFlows([]);
    setFlowProject(project);
    if (project === null) {
      return;
    }
    const revision = flowRevision.current.get(project) ?? 0;
    void bridge.flowList({ project }).then((answer) => {
      if (!live || desksNow.current.current !== project) return;
      if (!answer.ok) { setCanvasTrouble(answer.trouble.because); return; }
      const existing = answer.value.filter((one) => !removedFlows.current.has(canvasWriteKey(project, one.id)));
      setFlows((held) => (flowRevision.current.get(project) ?? 0) === revision
        ? existing : held.reduce<readonly Flow[]>((all, flow) => withFlow(all, flow), existing));
    });
    return () => { live = false; };
  }, [openProject]);

  /* Every run change the shell makes, folded in where it belongs. The shell
     owns the run — it is what sends the turns — so the window draws what it is
     told rather than advancing anything itself. */
  useEffect(
    () =>
      bridge.onFlow((notice) => {
        if (notice.project !== desksNow.current.current) return;
        const key = canvasWriteKey(notice.project, notice.flow.id);
        if (deletingFlows.current.has(key) || removedFlows.current.has(key)) return;
        setFlows((held) => {
          const local = held.find((one) => one.id === notice.flow.id);
          return withFlow(held, dirtyFlows.current.has(key) && local !== undefined
            ? { ...local, runs: notice.flow.runs } : notice.flow);
        });
      }),
    [],
  );

  /* On screen at once, on disk a moment later. A canvas is edited a keystroke at
     a time and a file per keystroke is a file written for nothing. */
  const savingFlows = useRef(new CanvasWrites());
  useEffect(() => {
    const flush = () => { void savingFlows.current.flush().catch(() => undefined); };
    window.addEventListener('beforeunload', flush);
    return () => { window.removeEventListener('beforeunload', flush); flush(); };
  }, []);

  const changeFlow = useCallback((next: Flow, project?: string) => {
    const path = project ?? desksNow.current.current;
    if (path === null) return;
    const key = canvasWriteKey(path, next.id);
    if (deletingFlows.current.has(key)) return;
    const run = latestRun(next);
    if (run?.state === 'running' || run?.state === 'needs-you') return;
    dirtyFlows.current.add(key);
    try { keepCanvasDraft(localStorage, path, next); }
    catch { setCanvasTrouble('The recovery copy could not be saved. Keep this window open until the canvas is saved.'); }
    const revision = (flowRevision.current.get(key) ?? 0) + 1;
    flowRevision.current.set(key, revision);
    flowRevision.current.set(path, (flowRevision.current.get(path) ?? 0) + 1);
    if (desksNow.current.current === path) setFlows((held) => withFlow(held, next));
    savingFlows.current.schedule(key, async () => {
      const answer = await bridge.flowSave(next, { project: path });
      if (!answer.ok) {
        if (desksNow.current.current === path) setCanvasTrouble(answer.trouble.because);
        throw new Error(answer.trouble.because);
      }
      if (flowRevision.current.get(key) !== revision) return;
      dirtyFlows.current.delete(key);
      try { clearCanvasDraft(localStorage, path, next.id, next); } catch { /* Retry recovery on the next launch. */ }
      if (desksNow.current.current !== path) return;
      setFlows((held) => withFlow(held, answer.value));
    });
  }, []);

  useEffect(() => {
    if (openProject === null) return;
    try {
      for (const draft of canvasDrafts(localStorage, openProject)) changeFlow(draft, openProject);
    } catch { setCanvasTrouble('Canvas recovery could not be read.'); }
  }, [openProject, changeFlow]);

  /** What the box was holding, written into the store and answered with the
   *  content ids a canvas block can carry. The same road a send takes, so the
   *  same picture arriving two ways is one stored copy. */
  const keepBoxAttachments = useCallback(
    async (box: readonly Attachment[]): Promise<readonly string[]> => {
      const files: PromptAttachment[] = [];
      for (const one of box) {
        // A Figma link and a file this computer cannot read are not bytes, and
        // a canvas block can only be given bytes.
        if (one.kind === 'figma' || one.file === undefined) continue;
        const bytes = await pictureBytes(one.file);
        if (bytes === null) continue;
        files.push({
          kind: one.kind === 'document' ? 'document' : 'image',
          name: one.name,
          mimeType: pictureType(one.name, one.file.type),
          bytes,
        });
      }
      if (files.length === 0) return [];
      const kept = await bridge.keepAttachments(files);
      if (!kept.ok) throw new Error(kept.trouble.because);
      if (kept.value.kept.length !== files.length) throw new Error('Some attachments could not be saved. Try attaching them again.');
      return kept.value.kept.map((one) => one.id);
    },
    [],
  );

  /** A canvas of its own, open, with the first block already placed when
   *  somebody came from a draft. */
  const newCanvas = useCallback(
    (first: { says: string; attachments: readonly string[] } | null, project?: string) => {
      const path = project ?? desksNow.current.current;
      if (path === null) return;
      const made = first === null ? newFlow() : placeFirstAsk(newFlow(), first);
      changeFlow(made, path);
      if (desksNow.current.current !== path) return;
      setOpenCanvases((held) => [...held, made.id]);
      setCanvasTrouble(null);
      goToScreen('canvas');
      startScreen(() => setCanvasAt(made.id));
    },
    [changeFlow, goToScreen, startScreen],
  );

  /** The one somebody last drew on, or a new one. What the shelf's row does. */
  const openCanvas = useCallback(() => {
    const held = [...flowsNow.current].sort((a, b) => b.updatedAt - a.updatedAt);
    const last = held[0];
    if (last === undefined) {
      newCanvas(null);
      return;
    }
    setCanvasTrouble(null);
    setOpenCanvases((held) => held.includes(last.id) ? held : [...held, last.id]);
    goToScreen('canvas');
    startScreen(() => setCanvasAt(last.id));
  }, [newCanvas, goToScreen, startScreen]);

  const forgetCanvas = useCallback((id: string) => {
    const path = desksNow.current.current;
    if (path === null) return;
    const key = canvasWriteKey(path, id);
    if (deletingFlows.current.has(key)) return;
    const draft = flowsNow.current.find((one) => one.id === id);
    let refused = false;
    deletingFlows.current.add(key);
    flowActions.current.set(key, (flowActions.current.get(key) ?? 0) + 1);
    flowRevision.current.set(path, (flowRevision.current.get(path) ?? 0) + 1);
    flowRevision.current.set(key, (flowRevision.current.get(key) ?? 0) + 1);
    void savingFlows.current.cancel(key).then(() => bridge.flowDelete(id, { project: path })).then((answer) => {
      if (!answer.ok) {
        refused = true;
        if (desksNow.current.current === path) setCanvasTrouble(answer.trouble.because);
        return;
      }
      dirtyFlows.current.delete(key);
      removedFlows.current.add(key);
      try { clearCanvasDraft(localStorage, path, id); } catch { /* The shell has confirmed deletion. */ }
      if (desksNow.current.current !== path) return;
      setFlows((held) => withoutFlow(held, id));
      setOpenCanvases((held) => held.filter((one) => one !== id));
      setCanvasAt((was) => (was === id ? null : was));
    }).catch((cause: unknown) => {
      if (desksNow.current.current === path) setCanvasTrouble(String(cause));
    }).finally(() => {
      deletingFlows.current.delete(key);
      if (refused && draft !== undefined) changeFlow(draft, path);
    });
  }, [changeFlow]);

  /** Where the project stands, for the one refusal that depends on it: a pull
   *  request off the default branch is not a pull request. Read off the desk,
   *  which is the shell's own snapshot of what the folder is on. */
  const branchHere = (desk?.overview?.git ?? null)?.branch ?? null;
  const standingHere: Standing =
    branchHere === null || branchHere === 'main' || branchHere === 'master'
      ? 'default-branch'
      : 'branch';

  /** Start the canvas in front. A refusal is the shell's sentence, said in the
   *  foot where the press was made — never a sheet over the drawing. */
  const startCanvas = useCallback(() => {
    const id = canvasNow.current;
    const path = desksNow.current.current;
    if (id === null || path === null) return;
    const flow = flowsNow.current.find((one) => one.id === id);
    if (flow === undefined) return;
    const may = canStart(flow, standingHere);
    if (!may.ok) {
      setCanvasTrouble(may.because);
      return;
    }
    setCanvasTrouble(null);
    /* What was typed is written before the run reads it. The save is held back
       while somebody draws, and Start pressed in the same breath as the last
       word would otherwise reach a file that does not have it yet — and be
       refused for a sentence that is on screen. */
    const conversation = currentDesk(desksNow.current)?.address;
    const key = canvasWriteKey(path, id);
    const action = (flowActions.current.get(key) ?? 0) + 1;
    flowActions.current.set(key, action);
    void savingFlows.current.flush(key).then(() => {
      if (flowActions.current.get(key) !== action || deletingFlows.current.has(key) || removedFlows.current.has(key)) return null;
      return bridge.flowStart(id, {
        project: path, ...(conversation == null ? {} : { conversation }),
      });
    }).then((answer) => {
      if (answer === null || desksNow.current.current !== path || flowActions.current.get(key) !== action) return;
      if (answer.ok) setFlows((held) => withRunFlow(held, id, answer.value));
      else setCanvasTrouble(answer.trouble.because);
    }).catch((cause: unknown) => {
      if (desksNow.current.current === path && flowActions.current.get(key) === action) setCanvasTrouble(String(cause));
    });
  }, [standingHere]);

  const stopCanvas = useCallback(() => {
    const id = canvasNow.current;
    const path = desksNow.current.current;
    if (id === null || path === null) return;
    const key = canvasWriteKey(path, id);
    const action = (flowActions.current.get(key) ?? 0) + 1;
    flowActions.current.set(key, action);
    void bridge.flowStop(id, { project: path }).then((answer) => {
      if (desksNow.current.current !== path || flowActions.current.get(key) !== action) return;
      if (answer.ok) setFlows((held) => withRunFlow(held, id, answer.value));
      else setCanvasTrouble(answer.trouble.because);
    }).catch((cause: unknown) => {
      if (desksNow.current.current === path && flowActions.current.get(key) === action) setCanvasTrouble(String(cause));
    });
  }, []);

  const continueCanvas = useCallback((block: string) => {
    const id = canvasNow.current;
    const path = desksNow.current.current;
    if (id === null || path === null) return;
    const key = canvasWriteKey(path, id);
    const action = (flowActions.current.get(key) ?? 0) + 1;
    flowActions.current.set(key, action);
    void bridge.flowContinue(id, block, { project: path }).then((answer) => {
      if (desksNow.current.current !== path || flowActions.current.get(key) !== action) return;
      if (answer.ok) setFlows((held) => withRunFlow(held, id, answer.value));
      else setCanvasTrouble(answer.trouble.because);
    }).catch((cause: unknown) => {
      if (desksNow.current.current === path && flowActions.current.get(key) === action) setCanvasTrouble(String(cause));
    });
  }, []);

  const resumeCanvas = useCallback(() => {
    const id = canvasNow.current;
    const path = desksNow.current.current;
    if (id === null || path === null) return;
    const key = canvasWriteKey(path, id);
    const action = (flowActions.current.get(key) ?? 0) + 1;
    flowActions.current.set(key, action);
    setCanvasTrouble(null);
    void bridge.flowResume(id, { project: path }).then((answer) => {
      if (desksNow.current.current !== path || flowActions.current.get(key) !== action) return;
      if (answer.ok) setFlows((held) => withRunFlow(held, id, answer.value));
      else setCanvasTrouble(answer.trouble.because);
    }).catch((cause: unknown) => {
      if (desksNow.current.current === path && flowActions.current.get(key) === action) setCanvasTrouble(String(cause));
    });
  }, []);

  /**
   * A lane's conversation, in the other pane.
   *
   * Watch is not a switch to somewhere else: the canvas stays in front, and the
   * lane it is watching arrives beside it. The conversation is opened first —
   * the shell may never have resumed this one in this window — and only then
   * put in the pane, so a pane is never pointed at a chat the desk has not got.
   */
  const watchLane = useCallback(
    (conversation: string) => {
      const project = desksNow.current.current;
      if (project === null) return;
      void bridge.openConversation(conversation, null, null, { project }).then((answer) => {
        if (!answer.ok) {
          troubleHere(answer.trouble);
          return;
        }
        if (desksNow.current.current !== project) return;
        showOpened(answer.value);
        setPanes((current) => {
          const other = current.open.find((one) => one.id !== focusedPane(current).id);
          return other === undefined
            ? focusPane(addPane(current, conversation), current.focused)
            : showIn(current, other.id, conversation);
        });
      });
    },
    [showOpened, troubleHere],
  );

  /**
   * Put a different conversation on screen, or start a fresh one.
   *
   * The desk is emptied first and refilled from what comes back, because a
   * thread half from one conversation and half from another is worse than
   * either. The versions and the spend belong to the project, not the
   * conversation, so they stay.
   */
  const swapConversation = useCallback(
    async (path: string | null, _force = false) => {
      // Already here. Silent, because pressing the row you are on is a person
      // checking where they are, not asking for anything. A conversation
      // nothing has been said in yet is the same case: "new" from an empty
      // screen would swap it for another empty screen.
      //
      // "Here" is what is on screen, not what the shell was last asked to open:
      // a canvas opening its own conversation moves the second without moving
      // the first, and a guard on the shell's idea then refused the swap that
      // would have caught the two up.
      // Whatever screen is over the conversation, the new tab is the thing
      // being asked for, so the way out of it comes first.
      goToScreen('chat');
      const showing = desksNow.current.byPath[desksNow.current.current ?? '']?.address ?? null;
      if (path !== null && path === inConversation && path === showing) return path;
      // `force` is for the one caller that has just thrown the conversation on
      // screen away: whatever the desk still holds belongs to a transcript that
      // no longer exists, and the empty-thread guard read that as "already
      // looking at a new one" and left the window with nothing.
      toChat();
      setTidying(false);
      setRoom(null);
      // Opening another conversation leaves an in-flight turn where it is,
      // running in the conversation it belongs to. Each conversation is its
      // own agent session, so the turn on the tab being left carries on in the
      // background and stays saved — this is how two tabs work at once. The
      // turn only stops if somebody presses Stop on it.
      const projectAtStart = desksNow.current.current;
      const request = ++navigation.current;
      // A new chat is one press, and this is its name. Two requests for the
      // same name are one conversation; pressing New again is a second press
      // and a second chat.
      const opened = await bridge.openConversation(
        path,
        null,
        path === null ? newPress() : null,
        projectAtStart === null ? undefined : { project: projectAtStart },
      );
      if (request !== navigation.current) return;
      if (!opened.ok) {
        troubleAt(projectAtStart === null ? {} : { project: projectAtStart }, opened.trouble);
        return;
      }
      if (!showOpened(opened.value)) return;
      setViewsRestored(opened.value.path);
      return opened.value.address ?? null;
    },
    [inConversation, showOpened, toChat, troubleAt, goToScreen],
  );

  /** Throw a conversation away. If it is the one on screen, open a fresh one
   *  after so the desk is never left pointing at a file that is gone. */
  const deleteConversation = useCallback(
    async (path: string) => {
      const here = currentDesk(desksNow.current);
      const listed = conversations.find((one) => one.path === path || one.id === path || one.address === path);
      const address = listed?.address ?? (path === inConversation ? here?.address : null) ?? path;
      const wasHere = address === here?.address || path === inConversation;
      const where: Where = {
        ...(here === null ? {} : { project: here.path }),
        ...(here?.address == null ? {} : { conversation: here.address }),
      };
      if (wasHere && busy) {
        await bridge.stop(where);
        goQuiet();
      }
      const answer = await bridge.deleteConversation(path, where);
      if (!answer.ok) {
        troubleHere(answer.trouble);
        return;
      }
      setConversations(answer.value);
      /* Every view of it goes, not only the one that was in front: a tab left
         pointing at a transcript that is not there any more is a tab that
         fails the moment it is pressed. */
      const project = here?.path;
      if (project !== undefined) setDesks((current) => parkThread(current, project, address));
      if (desksNow.current.current === project) setPanes((current) => withoutConversation(current, address, null));
      if (wasHere) await swapConversation(null, true);
    },
    [busy, conversations, inConversation, swapConversation, troubleHere],
  );

  /**
   * Start another conversation out of one this project already has.
   *
   * Continue carries one editable note about where it got to; Fork carries the
   * history itself — all of it, or as far as the exchange `said` names when a
   * message is the thing that was pressed. Either way the shell hands back a
   * whole conversation, and it goes on screen the way any other one does — the
   * note it comes with is put in the box as a draft below, never sent.
   *
   * A row nobody has opened this sitting is only a file on disk, and both the
   * note and the history are read from the session the shell is holding, so it
   * is opened first — quietly, because what was asked for is the new
   * conversation, not that one.
   */
  const startFrom = useCallback(
    async (path: string, how: "continue" | "fork", said?: number): Promise<void> => {
      const here = currentDesk(desksNow.current);
      if (here === null) return;
      const where: Where = { project: here.path };
      if (!here.order.includes(path)) {
        // Carrying a saved conversation on is idempotent by its own address, so
        // there is no press to name.
        const opened = await bridge.openConversation(path, null, null, where);
        if (!opened.ok) {
          troubleAt(where, opened.trouble);
          return;
        }
      }
      // The new conversation is the thing being asked for, so whatever screen
      // is over the old one comes out of the way first.
      goToScreen("chat");
      const request = ++navigation.current;
      const answer =
        how === "continue"
          ? await bridge.continueConversation(path, where)
          : await bridge.forkConversation(path, said ?? null, where);
      if (request !== navigation.current) return;
      if (!answer.ok) {
        troubleAt(where, answer.trouble);
        return;
      }
      setTidying(false);
      setRoom(null);
      if (!showOpened(answer.value)) return;
      // The note is the shell's words about work that happened, and it lands in
      // the box for the person to cut down or throw away. Editing it and
      // pressing send is their press, so nothing is sent from here.
      if (how === "continue" && answer.value.handoff !== undefined) {
        writeDraft(
          { project: answer.value.path, address: answer.value.address ?? null },
          () => answer.value.handoff ?? "",
        );
      }
    },
    [showOpened, troubleAt, goToScreen, writeDraft],
  );

  /**
   * Point this conversation at the folder its work is in now.
   *
   * The repair for a conversation whose recorded folder is gone. The folder is
   * chosen with the same picker everything else uses, and the shell does the
   * rest: the record moves, the same transcript carries on, and the band above
   * the thread goes away because there is nothing left to say. A folder that is
   * not there, or is not a checkout of this project, is refused by the shell and
   * the reason lands where a failure always does.
   */
  const relinkConversation = useCallback(async (): Promise<void> => {
    const here = currentDesk(desksNow.current);
    if (here === null || here.address === null) return;
    const where: Where = { project: here.path, conversation: here.address };
    const picked = await bridge.chooseFolder();
    if (!picked.ok) {
      troubleAt(where, picked.trouble);
      return;
    }
    // Cancelled. Nothing was chosen, so nothing is changed and nothing is said:
    // a sentence about a press nobody completed is noise.
    if (picked.value === null) return;
    setRelinking(true);
    try {
      const answer = await bridge.relinkConversation(picked.value, where);
      if (!answer.ok) {
        troubleAt(where, answer.trouble);
        return;
      }
      setTidying(false);
      setRoom(null);
      showOpened(answer.value);
    } finally {
      setRelinking(false);
    }
  }, [showOpened, troubleAt]);

  /**
   * Start somewhere new, carrying a note about what was said here.
   *
   * The other half of the plan's offer, and deliberately a new conversation
   * rather than a repair: nothing is written where the missing folder used to
   * be, and the note lands in the box for somebody to edit before it is sent.
   */
  const continueFromHere = useCallback((): void => {
    const here = currentDesk(desksNow.current);
    if (here === null || here.address === null) return;
    void startFrom(here.address, "continue");
  }, [startFrom]);

  /**
   * Fork the conversation on screen at one of its messages.
   *
   * The message is named by how many things the person had said by then, which
   * is the one coordinate this window and the record share: both count the
   * things said off the same transcript. What comes back is a conversation of
   * its own holding the history up to that exchange; the files are the same
   * files, because a fork branches the conversation and never the folder.
   */
  const forkHere = useCallback(
    (said: number, owner?: Owned): void => {
      const here = owner ?? currentDesk(desksNow.current);
      if (here === null || here.address === null) return;
      void startFrom(here.address, "fork", said);
    },
    [startFrom],
  );

  /**
   * Out of the list, or back into it.
   *
   * Archive is not close and not delete: the tab, the run and the files are
   * untouched, and only the shelf stops drawing the row among the days. The
   * list that comes back carries that on every row, so the window keeps no
   * second copy of it to fall out of step.
   */
  const archiveConversation = useCallback(
    async (path: string, on: boolean): Promise<void> => {
      const here = currentDesk(desksNow.current);
      const where: Where = here === null ? {} : { project: here.path };
      const answer = await bridge.archiveConversation(path, on, where);
      if (!answer.ok) {
        troubleAt(where, answer.trouble);
        return;
      }
      setConversations(answer.value);
    },
    [troubleAt],
  );

  const pinConversation = useCallback(
    (path: string, on: boolean): void => {
      const others = preferences.pinnedChats.filter((one) => one !== path);
      const next = on ? [path, ...others] : others;
      setPreferences((was) => ({ ...was, pinnedChats: next }));
      void bridge.setPreference('pinnedChats', next).then((answer) => {
        if (answer.ok) setPreferences(answer.value);
      });
    },
    [preferences.pinnedChats],
  );

  /**
   * The two ways out of a conversation's own copy of the project.
   *
   * Both name the conversation they act on. Left unnamed the shell would act on
   * whichever is in front, and one of the two deletes.
   *
   * Either way the copy is gone afterwards, so the offer goes with it, and the
   * project on screen is read again — landing changes the folder underneath it.
   */
  const bringWorkBack = useCallback(
    async (path: string) => {
      const { ownCopyWhere } = await import("./lib/owncopy");
      const answer = await bridge.worktreeLand(ownCopyWhere(path));
      if (!answer.ok) {
        troubleHere(answer.trouble);
        return;
      }
      setOwnCopyHere(false);
      const project = desksNow.current.current;
      if (project !== null) {
        void refreshVersions(project);
        void refreshOverview(project);
      }
    },
    [refreshOverview, refreshVersions, troubleHere],
  );

  const throwWorkAway = useCallback(
    async (path: string) => {
      const { ownCopyWhere } = await import("./lib/owncopy");
      const answer = await bridge.worktreeDrop(ownCopyWhere(path));
      if (!answer.ok) {
        troubleHere(answer.trouble);
        return;
      }
      setOwnCopyHere(false);
    },
    [troubleHere],
  );

  /** Let Figma in, from wherever somebody asked: save the tool if it is not
   *  already saved, then fetch the piece Figma has to be pointed at. Answers
   *  with where that ended up, which is the only part of it worth showing. */
  const letFigmaIn = useCallback(async (): Promise<string | null> => {
    const already = (connected?.tools ?? []).some((one) => one.name === 'figma');
    if (!already) {
      const { REACHABLE, asServer } = await import("./agent/pi/reach");
      const figma = REACHABLE.find((one) => one.id === 'figma');
      if (figma !== undefined) {
        const here = currentDesk(desksNow.current);
        const where: Where = here === null ? {} : { project: here.path };
        const saved = await bridge.connectedSave(
          [...(connected?.tools ?? []), asServer(figma)],
          where,
        );
        if (saved.ok) setConnected(saved.value);
        else troubleHere(saved.trouble);
      }
    }
    const put = await bridge.getHelper('figma');
    if (put.ok) return put.value;
    troubleHere(put.trouble);
    return null;
  }, [connected, troubleHere]);

  const browse = useCallback(async () => {
    const picked = await bridge.chooseFolder();
    if (!picked.ok) {
      if (openProject === null)
        setPickerTrouble({ path: "", trouble: picked.trouble });
      else troubleHere(picked.trouble);
      return;
    }
    if (picked.value === null) return;
    await open(picked.value);
  }, [openProject, open, troubleHere]);

  const forget = useCallback(async (project: { path: string }) => {
    setPickerTrouble(null);
    setDesks((current) => closeDesk(current, project.path));
    setFiles((current) => {
      if (current[project.path] === undefined) return current;
      const next = { ...current };
      delete next[project.path];
      return next;
    });
    const answer = await bridge.forgetProject(project.path);
    if (answer.ok) setRecent((current) => stableProjectOrder(current, answer.value));
  }, [setFiles]);

  /* ------------------------------------------------------------ first paint */

  useEffect(() => {
    let stillHere = true;
    void bridge.preferences().then((answer) => {
      if (stillHere && answer.ok) {
        setPreferences(answer.value);
        // The file knows the theme too. It wins over the localStorage value we
        // used for the first paint — one extra write would still be correct,
        // but this is quieter and keeps the early paint from flashing.
        const fromFile = themeFrom(answer.value.theme);
        setTheme((current) => (current === fromFile ? current : fromFile));
      }
    });
    void bridge.hatches().then((answer) => {
      if (stillHere && answer.ok) setEditor(answer.value.editor);
    });
    void bridge.spendLimit().then((answer) => {
      if (stillHere && answer.ok) setCeiling(answer.value);
    });
    void bridge.recentProjects().then((answer) => {
      if (!stillHere) return;
      setRecent((current) => stableProjectOrder(current, answer.ok ? answer.value : []));
      if (!answer.ok) return;
      /* A launch lands on the project last open unless somebody asked for the
         list. A folder that has since been moved falls through to the list on
         its own, which is where they would have to go anyway. */
      /* Nothing is drawn while a launch is on its way to a folder. Without
         this the list appears, is read, and is taken away a second later by the
         project opening behind it. */
      const goTo = (path: string): void => {
        setOpeningOnLaunch(true);
        void open(path).finally(() => setOpeningOnLaunch(false));
      };
      if (openOnLoad === null) {
        if (openTo !== 'last') return;
        const last = answer.value.find((one) => !one.missing);
        if (last !== undefined) goTo(last.path);
        return;
      }
      const wanted =
        answer.value.find((one) => one.name === openOnLoad && !one.missing) ??
        answer.value.find((one) => !one.missing);
      if (wanted !== undefined) goTo(wanted.path);
    });
    return () => {
      stillHere = false;
    };
    // Once, on the way in. `open` is rebuilt whenever the project in front
    // changes, and this is a first paint rather than a subscription to that.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Where each conversation has got to carrying its job on by itself, as the
   *  shell reports it. Drawn as the one line under the reply. */
  const [carryingOn, setCarryingOn] = useState<Readonly<Record<string, ContinuationNotice>>>({});

  /** What each installed add-on will actually do, worked out by asking it. Read
   *  when the shelf opens: the answer changes only when something is added. */
  const [addonSays, setAddonSays] = useState<Readonly<Record<string, string>>>({});
  const [addonsHere, setAddonsHere] = useState<readonly AddonHere[]>([]);
  const [addonsRunning, setAddonsRunning] = useState<number | null>(null);
  /** Every add-on this project can see, in the eight states, and what installing
   *  one needs from this computer. Same read, same moment. */
  const [extensionsHere, setExtensionsHere] = useState<readonly ExtensionHere[]>([]);
  const [addonSetup, setAddonSetup] = useState<AddonSetup | null>(null);
  const [addonStopping, setAddonStopping] = useState<Stopping | null>(null);
  /** What the last stop left on disk, in the shelf's own words. Cleared when
   *  the next change starts, so it is never read as news about that one. */
  const [stoppedSays, setStoppedSays] = useState<string | null>(null);

  /** What the chosen model was measured doing on a long job, or null for one
   *  nothing has measured — which is most of them. */
  const [longJobs, setLongJobs] = useState<string | null>(null);

  /** Where somebody's own stylesheet lives, so the row can say. */
  const [ownStyles, setOwnStyles] = useState<string | null>(null);

  /** Which build this is. Nothing in the window said it before, so a friend on
   *  an old build had no way to find out and no way to say which. */
  const [version, setVersion] = useState<string | null>(null);

  /** How much room this app is taking. Asked when the sheet opens: it walks
   *  folders, and the sheet is open for seconds. */
  const [storage, setStorage] = useState<StorageNow | null>(null);
  /** What has been deleted, and the rule it is kept under. Listing it walks the
   *  trash folder, so it is asked with the folders above rather than at launch. */
  const [trash, setTrash] = useState<TrashView | null>(null);
  /** What the one-time move of older chats found. Read with the two above, so
   *  the screen somebody opens to ask "what happened to my chat" has it. */
  const [migration, setMigration] = useState<MigrationNow | null>(null);
  /** What this Mac reports about Computer use, or null before it is asked. */
  const [computerStatus, setComputerStatus] = useState<ComputerStatus | null>(null);


  /* Everything the agent does, in order. Subscribed once for the life of the
     window: the bridge outlives any one prompt, and re-subscribing per send
     would drop events that arrive between them. Each event carries the folder
     it belongs to, so a reply that was still arriving when somebody switched
     lands on the desk it started on. */
  useEffect(
    () => {
      /* One event, handled exactly as it always was. What changed is only how
         it arrives: the shell now sends a frame's worth at a time rather than
         one trip across the wire per token. */
      const handle = (notice: AgentNotice): void => {
        const key = notice.project ?? '';
        const runKey = keyOf(key, notice.conversation ?? '');
        const front = currentDesk(desksNow.current);
        const noticeIsHere =
          notice.project === front?.path &&
          (notice.conversation == null || notice.conversation === front?.address);

        // "Digs deep" is one message, not a sticky interpretation of everything
        // said afterwards. Keep that one report long enough to turn the model's
        // explicit IMPLEMENTATION PLAN section into the build checklist. The
        // person's next message is never classified here; it reaches the model
        // unchanged after the switch has returned to Auto.
        if (researchRuns.running(runKey) && notice.event.type === 'message-delta') {
          researchRuns.gather(runKey, notice.event.text);
        }
        if (researchRuns.running(runKey) && notice.event.type === 'settled') {
          const report = researchRuns.finish(runKey);
          /* A card to approve, never a checklist written behind somebody's
             back. Research used to save one on the spot, and then the first
             tool call marked step one as started and the first settle ticked
             it — so the app began executing a plan nobody had said yes to. */
          const found = stepsFromReport(report);
          const project = notice.project;
          if (found.steps.length > 0) {
            /* The card belongs to the conversation whose report produced it, not
               to whatever is in front: a look-around runs while somebody may be
               reading another chat, and a checklist that appears under the wrong
               one is a list they never asked for. */
            setDesks((current) => {
              const owner = spokenIn(current, notice);
              // A notice about no folder at all has nowhere to file it.
              if (owner === null) return current;
              return changeThread(current, owner, (one) => ({
                ...one,
                turns: [
                  ...one.turns,
                  {
                    kind: 'plan' as const,
                    id: `research-${String(Date.now())}`,
                    text: '',
                    steps: found.steps,
                    caveats: [],
                    questions: [],
                    answered: null,
                  },
                ],
              }));
            });
          }
          // Whether "now build it" gets a checklist depends on what came back.
          // Research that laid out steps leaves a card to say yes to. Research
          // that laid out none leaves nothing to work through, so the answer is
          // judged like any other message and a big one still earns its own
          // look-around.
          if (found.steps.length === 0 && project !== null) {
            lookAround.answering(project, notice.conversation ?? null);
          }
        }
        // How long the active run is going for, so a long one ends with a quiet
        // "worked for" line rather than silence. The clock starts on the first
        // real step and stops when the run settles.
        // A step that has finished may have made a folder, and the panel showing
        // it a reply later is the panel being wrong for as long as the reply
        // takes.
        if (notice.event.type === 'tool-end' && notice.project !== null) {
          refreshFilesSoon(notice.project);
        }
        if (notice.event.type === 'tool-start' && runs.stepStarted(runKey)) {
          // A new run makes the old footer's measure history.
          setFinishedRun((was) => (was !== null && was.owner === runKey ? null : was));
          /* Nothing picks a step up here any more. Which step is in hand is
             the model's to say — step_started(n) — and the panel shows the
             first unticked one as current without anything being written. */
        }
        /* Text arrives a token at a time, and every one of them used to copy the
           whole turn array and redraw every row. Gathered instead and committed
           at most every frame; flushed the moment the message ends, because the
           end arm closes the turn and an unflushed tail would be lost. */
        if (notice.event.type === 'message-delta') {
          runs.gather(runKey, notice.event.text, (text) => {
            setDesks((current) =>
              receive(current, { ...notice, event: { type: 'message-delta', text } }),
            );
          });
          return;
        }
        if (
          notice.event.type === 'message-end' ||
          notice.event.type === 'error' ||
          notice.event.type === 'settled'
        ) {
          runs.flush(runKey);
        }
        setDesks((current) => receive(current, notice));
        // A sitting that has settled is a sitting that has been saved, so the
        // timeline and the overview have something new in them — and when a
        // live preview is already being served, the page turns itself on so
        // there is somewhere to see the work.
        if (notice.event.type === "settled") {
          /* A settled session has drained every follow-up. Pi normally follows
             this with an empty queue update, but clearing the local mirror here
             too prevents an old or missed update from leaving “Waiting in line”
             on screen after its message has already run. */
          const queueOwner = keyOf(notice.project ?? '', notice.conversation ?? '');
          setQueued((was) => {
            if (!(queueOwner in was)) return was;
            const { [queueOwner]: _drained, ...withoutDrained } = was;
            return withoutDrained;
          });
          // A long run earns its quiet measure. Short runs stay silent — a
          // line under every quick change is the noise this product removes.
          const seconds = runs.settled(runKey);
          if (seconds !== null && seconds >= 60) setFinishedRun({ owner: runKey, seconds });
        }
        if (notice.event.type === "settled" && notice.project !== null) {
          const where = notice.project;
          void refreshVersions(where, notice.conversation ?? null);
          void refreshOverview(where, notice.conversation);
          void refreshFiles(where);
          refreshReviewQueue();
          refreshRoom({
            project: where,
            ...(notice.conversation == null ? {} : { conversation: notice.conversation }),
          });
          refreshRunning({
            project: where,
            ...(notice.conversation == null ? {} : { conversation: notice.conversation }),
          });
          /* Nothing here moves the list any more. The window used to close a
             step at every reply boundary, on a guess about how the reply went:
             a turn that read three files and wrote a paragraph ticked a step,
             a failing test failed one, and a reply that stopped to ask the
             advisor ticked the step it had not finished. The model says which
             step moved, and the shell decides whether to carry on. */
          if (runs.workedSinceSettle(runKey)) {
            runs.workTakenAccountOf(runKey);
            void refreshBuildPlan(where);
            // Work that is finished is work to be looked at: when a live
            // preview is already being served, the page turns itself on so
            // there is somewhere to see it. Plain answers leave the pane alone.
            const front = currentDesk(desksNow.current);
            if (paneNow.current === 'off' && front?.overview?.preview != null) {
              movePane('split');
            }
          }

        }

        // Pi tidies on its own as well as when asked, and the ring says the
        // same thing either way — from where somebody is sitting it is one
        // event.
        // What is waiting behind the run, as the agent holds it. Kept per
        // conversation so a second tab's line never draws under this one's.
        if (notice.event.type === 'queued') {
          const owner = keyOf(notice.project ?? '', notice.conversation ?? '');
          const words = [...notice.event.steering, ...notice.event.followUp];
          // Our own nudges are behind the run like anything else, and nobody
          // typed them. Drawn in the line they read as somebody's message
          // waiting, which is two wrong things at once.
          // The app's own messages are already out of this: the shell takes
          // them out on the way, because the shell is what queued them.
          setQueued((was) => ({ ...was, [owner]: words }));
        }
        /* Sends waiting for the folder, taken whole from the shell that holds
           them. Added and removed by that one message rather than one event
           each: the window cannot pair a wait with its own start by the words,
           and two sends of the same sentence are two waits. */
        if (notice.event.type === 'queued-for-folder') {
          const waiting = notice.event.waiting;
          const owner = keyOf(notice.project ?? '', notice.conversation ?? '');
          setQueuedForFolder((was) => {
            if (waiting.length > 0) return { ...was, [owner]: waiting };
            if (!(owner in was)) return was;
            const { [owner]: _gone, ...rest } = was;
            return rest;
          });
        }
        // The agent has begun on one of the queued messages, so it is not
        // waiting any more. Pi reports this drain through its own bookkeeping
        // too, but that removal is exact-text and can silently no-op, and the
        // whole reason the line is drawn is that one of the two promises can
        // be kept. When the words match, the message is gone from the line;
        // a message that starts without matching anything is the primary
        // prompt, not one of ours.
        if (notice.event.type === 'message-started') {
          const owner = keyOf(notice.project ?? '', notice.conversation ?? '');
          const started = notice.event.text;
          // Begun, so it is no longer one of ours waiting — and the next round
          // of the same list must not be hidden by this one's entry.
          setQueued((was) => {
            const remaining = drainStarted(was[owner] ?? [], started);
            return remaining === was[owner] ? was : { ...was, [owner]: remaining };
          });
        }
        if (notice.event.type === 'running') {
          if (notice.project === desksNow.current.current) setRunning(notice.event.pieces);
          // A server the agent started is the work, so it opens where the work
          // is looked at. Once per address, and never over a page somebody is
          // already on: the pane is theirs once it is open.
          const up = notice.event.pieces.find(
            (one: RunningPiece) =>
              one.state === 'running' && one.address !== null && one.showsAPage === true,
          );
          if (
            up?.address != null &&
            notice.project !== null &&
            desksNow.current.current === notice.project &&
            pageAtNow.current === null &&
            opensItself(up.address)
          ) {
            setPageAt(up.address);
            movePane('split');
          }
        }
        if (notice.event.type === "tidying" && noticeIsHere) setTidying(true);
        if (notice.event.type === "tidied") {
          if (noticeIsHere) {
            setTidying(false);
            // Pi intentionally has no post-compaction count until the next
            // successful model reply. Keep the meter, but never show the old
            // pre-compaction number as if it described the shortened context.
            setRoom((was) =>
              was === null ? was : { used: null, total: was.total, part: null },
            );
          }
          if (notice.project !== null) {
            refreshRoom({
              project: notice.project,
              ...(notice.conversation == null ? {} : { conversation: notice.conversation }),
            });
            refreshRunning({
              project: notice.project,
              ...(notice.conversation == null ? {} : { conversation: notice.conversation }),
            });
          }
        }
      };
      return bridge.onEvents((frames) => {
        for (const frame of frames) {
          for (const event of frame.events) {
            handle({ project: frame.project, conversation: frame.conversation, event });
          }
        }
      });
    },
    [
      refreshVersions,
      refreshOverview,
      refreshFiles,
      refreshFilesSoon,
      refreshReviewQueue,
      refreshRoom,
      refreshRunning,
      refreshBuildPlan,
      lookAround,
      movePane,
      opensItself,
      pageAtNow,
      paneNow,
      researchRuns,
      runs,
      setPageAt,
    ],
  );

  useEffect(() => {
    void bridge.appVersion().then((answer) => {
      if (answer.ok) setVersion(answer.value);
    });
  }, []);

  useEffect(() => {
    const model = preferences.model;
    if (model === null) {
      setLongJobs(null);
      return;
    }
    void bridge.longJobs(model.providerId, model.modelId).then((answer) => {
      setLongJobs(answer.ok ? answer.value : null);
    });
  }, [preferences.model]);

  useEffect(() => {
    if (!addMore && !settingsOpen) return;
    void bridge.addons().then((answer) => {
      if (!answer.ok) return;
      setAddonSays(answer.value.says);
      setAddonsHere(answer.value.each);
      setAddonsRunning(answer.value.running);
      setExtensionsHere(answer.value.here);
      setAddonSetup(answer.value.setup);
      setAddonStopping(answer.value.stopping);
    });
  }, [addMore, settingsOpen]);

  /** The trash's two presses, wired to the shell. Every press that lands lists
   *  the trash again: what is left in the list is the proof it worked. */
  const trashHere = useMemo(() => trashActions(bridge, setTrash, say), [say]);

  /** The move's two presses: the check again, and showing the copies it kept.
   *  The check is the same run the app does at launch, so what comes back is
   *  the shell's answer and not a hope. */
  const movedHere = useMemo(() => migrationActions(bridge, setMigration, say), [say]);

  /* Only while the sheet is open, and once each time it opens. */
  useEffect(() => {
    if (!settingsOpen) return;
    void bridge.storage().then((answer) => {
      if (answer.ok) setStorage(answer.value);
    });
    trashHere.reload();
    movedHere.reload();
  }, [settingsOpen, trashHere, movedHere]);

  /* The moments the targets are written against, so "under 400ms to first
     paint" is a number somebody can read rather than a hope. */
  useEffect(() => {
    requestAnimationFrame(() => mark('first-paint'));
  }, []);

  useEffect(() => bridge.onShowProgress(setProgress), []);

  /* Escape pressed while the native page pane holds focus. The pane has a
     keyboard of its own and swallows it, so the shell hands it back and it is
     re-dispatched here where every other press already lands. */
  useEffect(
    () =>
      bridge.onPaneKey(({ key }) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key }));
      }),
    [],
  );

  /* The app's own menu. The presses that belong to the window rather than to
     the shell arrive here — Open folder and New conversation are the same two
     actions the screen already offers, reached from where a Mac user looks. */
  useEffect(
    () =>
      bridge.onMenu((notice) => {
        if (notice.id === 'open-folder') void browse();
        if (notice.id === 'new-conversation') void swapConversation(null);
      }),
    [browse, swapConversation],
  );

  /* A dropdown closes when you look away from it. Pointer down rather than
     click, so it is gone by the time the finger lifts. */
  useEffect(() => {
    if (!switching) return;
    const away = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".topbar") !== null)
        return;
      setSwitching(false);
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [switching]);

  /** Which project's browser is being watched, or null when nobody is. */
  const [watchAt, setWatchAt] = useState<string | null>(null);
  const [watched, setWatched] = useState<Watched>(NOTHING_WATCHED);

  /* Who is watching, and whether anybody is, lives in `preview/live.ts`: one
     stream per project however many things look at it, nothing at all while the
     window is minimised or behind another one, and frames nobody asked for
     dropped. This side only says what it wants and draws what arrives. */
  const live = useMemo(
    () =>
      liveFrames({
        watch: (project, on) => {
          void bridge.watchBrowser(on, { project }).then((answer) => {
            // A refused start is not a stream. Saying so beats a pane waiting
            // for a picture that is never coming.
            if (on && !(answer.ok && answer.value)) {
              setWatchAt((was) => (was === project ? null : was));
            }
          });
        },
      }),
    [],
  );

  /* The pictures arrive from the shell, which is the only side of the app that
     can reach a service on this machine. */
  useEffect(() => bridge.onBrowserFrame((frame) => live.deliver(frame)), [live]);

  /* Nothing is asked for while there is nothing to draw it on. */
  useEffect(() => whenHidden((hidden) => live.hidden(hidden)), [live]);

  /* Looking is what asks for the stream, and looking away gives it back. The
     stream belongs to the project, so turning it off reaches the one that
     turned it on even after somebody has switched to another. */
  useEffect(() => {
    if (watchAt === null) return;
    return live.subscribe(watchAt, (frame) => {
      setWatched((was) => watching(was, frame.bytes));
    });
  }, [live, watchAt]);

  /** Watch the browser of whichever project is in front, or stop watching. */
  const watchTheBrowser = useCallback((want: boolean) => {
    setWatched(NOTHING_WATCHED);
    setWatchAt(want ? desksNow.current.current : null);
  }, []);

  /* A browser nobody is watching should not be drawing itself. Switching
     project, or closing the pane, is nobody watching. */
  useEffect(() => {
    if (watchAt === null) return;
    if (openProject === watchAt && pane !== 'off') return;
    watchTheBrowser(false);
  }, [openProject, pane, watchAt, watchTheBrowser]);

  /** Whether each conversation's run is waiting for somebody, by its owner. */
  const [holding, setHolding] = useState<Readonly<Record<string, boolean>>>({});

  const waitForMe = useCallback((on: boolean) => {
    const desk = currentDesk(desksNow.current);
    if (desk === null) return;
    const owner = keyOf(desk.path, desk.address ?? '');
    setHolding((current) => ({ ...current, [owner]: on }));
    void bridge.waitForMe(on, {
      project: desk.path,
      ...(desk.address == null ? {} : { conversation: desk.address }),
    });
  }, []);

  const halt = useCallback(() => {
    // Name *which* conversation is being stopped. Without the `where`, Stop
    // would end whatever the shell has in front — which, with two tabs open,
    // may not be the one on screen (see the `where` fixes in bridge.ts).
    const desk = currentDesk(desksNow.current);
    if (desk !== null) {
      // Optimistic: make the UI feel stopped within the same tick, before the
      // shell answers. Clears the "sends in the air" count and marks any
      // streaming turn as done so frontBusy becomes false immediately.
      const owner = keyOf(desk.path, desk.address ?? '');
      setSendsInTheAir((current) => {
        const { [owner]: _gone, ...rest } = current as Record<string, number>;
        return rest;
      });
      setDesks((current) =>
        changeThread(current, { project: desk.path, address: desk.address }, (one) => ({
          ...one,
          turns: one.turns.map((t) => (t.kind === 'said' && (t as { streaming: boolean }).streaming ? { ...t, streaming: false } : t)),
        })),
      );
    }
    if (desk !== null) {
      const owner = keyOf(desk.path, desk.address ?? '');
      setHolding((current) => ({ ...current, [owner]: false }));
      /* Stop means stop. A list still being worked down must not ask for its
         next step the moment this run settles, or Escape reads as a pause. The
         shell holds that now, so it is told rather than remembered here. */
      void bridge.continuationStop({
        project: desk.path,
        ...(desk.address == null ? {} : { conversation: desk.address }),
      });
      void owner;
    }
    // Stopping a running goal also pauses it so it doesn't quietly keep running.
    const going = goalChip.now();
    if (going !== null && going.status === 'active') {
      goalChip.hold({ ...withElapsed(going), status: 'paused' }, desk?.path ?? null);
      say('Goal paused: Esc stopped the run. /goal resume to carry on.');
    }
    void bridge.stop({
      ...(desk === null ? {} : { project: desk.path }),
      ...(desk?.address == null ? {} : { conversation: desk.address }),
    });
  }, [say, goalChip]);


  /** Shorten the conversation now rather than waiting for it to fill up. The
   *  narration is Pi's own, arriving through the ordinary event stream, so
   *  there is nothing to say here. */
  const tidyNow = useCallback(() => {
    const desk = currentDesk(desksNow.current);
    const where: Where = {
      ...(desk === null ? {} : { project: desk.path }),
      ...(desk?.address == null ? {} : { conversation: desk.address }),
    };
    void bridge
      .tidyNow(where)
      .then((answer) => {
        const current = currentDesk(desksNow.current);
        const stillHere =
          (where.project === undefined || current?.path === where.project) &&
          (where.conversation === undefined || current?.address === where.conversation);
        if (answer.ok && stillHere) setRoom(answer.value);
        // "Not enough to shorten" and "Pi was already shortening it" are
        // ordinary, harmless outcomes. Pi's event stream has already left the
        // truthful activity line in the conversation when there was work to
        // narrate, so a large error card here would only contradict it.
        else if (!answer.ok && answer.trouble.what !== 'I could not tidy this conversation just now.') {
          troubleAt(where, answer.trouble);
        }
      })
      .finally(() => {
        const current = currentDesk(desksNow.current);
        if (
          (where.project === undefined || current?.path === where.project) &&
          (where.conversation === undefined || current?.address === where.conversation)
        ) setTidying(false);
      });
  }, [troubleAt]);

  /** Sticky, so the answer comes back from the shell rather than being assumed
   *  here — if the write failed, the switch shows what was actually kept. */
  const changeShowMe = useCallback((on: boolean) => {
    setPreferences((was) => ({ ...was, showMe: on }));
    void bridge.setShowMe(on).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, []);

  /** Which installed app the two Open in rows go to. */
  const changeOpensIn = useCallback((which: 'editor' | 'terminal', name: string) => {
    setPreferences((was) => ({ ...was, [which]: name }));
    void bridge.setOpensIn(which, name).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, []);

  /** One row on Behaviour or Notifications. Sticky the same way the rest are:
   *  what comes back is what was actually kept. */
  const changePreference = useCallback((which: PlainPreference, value: string | boolean) => {
    setPreferences((was) => ({ ...was, [which]: value }));
    void bridge.setPreference(which, value).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, []);

  const changeOpenTo = useCallback((choice: OpenTo) => {
    setOpenTo(choice);
    try { localStorage.setItem(OPEN_TO_STORE, choice); } catch { /* private mode */ }
  }, []);

  const changeShelfAtLaunch = useCallback((choice: ShelfAtLaunch) => {
    setShelfAtLaunch(choice);
    try { localStorage.setItem(SHELF_STORE, choice); } catch { /* private mode */ }
  }, []);

  /** Both hatches close the menu on the way out: the thing you asked for is
   *  about to appear in front of this window, and a dropdown still hanging open
   *  behind it is litter. */
  /** The chat in front, named. A chat can work in a copy of its own, and a call
   *  about its folder that leaves the chat out is answered with the project's. */
  const whereHere = useCallback((repo?: string | null): Where => {
    const here = currentDesk(desksNow.current);
    return {
      ...(here === null ? {} : { project: here.path }),
      ...(here?.address == null ? {} : { conversation: here.address }),
      ...(repo == null ? {} : { repo }),
    };
  }, []);

  const openInEditor = useCallback(() => {
    setSwitching(false);
    void bridge.openInEditor(undefined, whereHere()).then((answer) => {
      if (!answer.ok) troubleHere(answer.trouble);
    });
  }, [troubleHere, whereHere]);

  const revealFolder = useCallback(() => {
    setSwitching(false);
    void bridge.revealFolder(whereHere()).then((answer) => {
      if (!answer.ok) troubleHere(answer.trouble);
    });
  }, [troubleHere, whereHere]);

  /* Esc cancels the current run and closes the switcher — the keyboard rules in
     UI-DESIGN.md. ⌘O opens a folder · ⌘B folds the shelf · ⌘D the design view ·
     ⌘J the page · ⌘T another conversation · ⌘⇧T another project · ⌘W puts this
     conversation down · ⌘1–9 goes to one of the things open · ⌘⇧[ and ⌘⇧] move
     along the row · ⌘⇧N goes to whatever has stopped to ask you. */
  useEffect(() => {
    /* Escape means "back out of what is in front of me". Only when nothing is
       in front of you does it mean "stop the run", and one press must never do
       both — this listener sits on the window and was registered before any
       panel's, so it ran first: opening Settings, looking, and pressing Escape
       to leave stopped the turn and killed every helper with it, in the same
       frame as the panel closing. */
    const overlayUp = (): boolean =>
      settingsOpen ||
      usageOpen ||
      skillsOpen ||
      connectedOpen ||
      addMore ||
      worktreeOpen ||
      addonAsk !== null ||
      paletteOpen ||
      graphOpen ||
      reviewsOpen ||
      reviewQueueOpen ||
      clashPath !== null ||
      changesOpen ||
      asking ||
      helpersAt !== null;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        /* What Escape means is decided in one place, in an order that can be
           checked — see lib/escape.ts. The order is the whole of it: a press
           meant to close a panel must never stop the work. */
        switch (
          escapeMeans({
            answeredAlready: event.defaultPrevented,
            connectOpen,
            connectBusy,
            switching,
            overlayUp: overlayUp(),
            busy,
          })
        ) {
          case 'cancel-connect':
            cancelConnect();
            return;
          case 'close-connect':
            closeConnect();
            return;
          case 'close-switcher':
            setSwitching(false);
            return;
          case 'stop':
            halt();
            return;
          default:
            return;
        }
      }
      if (!event.metaKey && !event.ctrlKey) return;

      /* One list, read by the keyboard as well as by the palette.
         This was a hand-written chain of key comparisons beside a registry
         only the palette read, which is the same two-lists-that-disagree bug
         one press further in: a chord changed in `lib/actions.ts` would have
         moved the palette's label and left the keyboard where it was. */
      const action = actionAt(
        {
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
        },
        ON_MAC,
        desk === null ? 'anywhere' : 'in a conversation',
        bindingsNow.current,
      );
      if (action === null) return;

      /* ⌘K belongs to "Ask for anything", which takes it at the document
         before this listener can see it. Send and Stop belong to the composer
         and to Escape above. */
      if (action.id === 'ask' || action.id === 'send' || action.id === 'stop') return;

      // Everything below moves something on screen, so nothing reaches the
      // browser's own binding for the same chord.
      event.preventDefault();

      switch (action.id) {
        case 'palette':
          setPaletteOpen((was) => !was);
          return;
        case 'open':
          void browse();
          return;
        case 'next':
        case 'previous': {
          /* The row as drawn, so these land where the eye is rather than on
             some other order. */
          const wanted = tabRow.along(action.id === 'next' ? 1 : -1);
          if (wanted !== null) tabRow.goTo(wanted);
          return;
        }
        case 'needs-you': {
          // The one worth a key of its own: the only state that cannot move on
          // without a person.
          const wanted = tabRow.wantsYou();
          if (wanted !== null) tabRow.goTo(wanted);
          return;
        }
        case 'close': {
          const wanted = tabRow.at();
          if (wanted !== null) tabRow.close(wanted);
          return;
        }
        case 'page':
          // One key between the conversation and the page, from either side,
          // and always the same key. In the split the question does not arise.
          togglePane();
          return;
        case 'shelf':
          setShelfOpen((was) => !was);
          return;
        case 'find':
          setFinding((was) => (was === null ? '' : null));
          return;
        case 'new':
          void swapConversation(null);
          return;
        case 'files':
          showFiles();
          return;
        case 'panel':
          turnPanel();
          return;
        case 'canvas':
          openCanvas();
          return;
        case 'commands':
          setCommandsOpen((was) => !was);
          return;
        case 'go-nth': {
          /* ⌘1 to ⌘9 goes to what is open, not to what is remembered. Recent
             projects are one press away in the name at the top, and a number
             key that jumps to a folder you cannot see is a surprise. */
          const nth = Number.parseInt(event.key, 10);
          const wanted = Number.isFinite(nth) ? tabRow.nth(nth) : null;
          if (wanted !== null) tabRow.goTo(wanted);
          return;
        }
        default:
          return;
      }
    };
      window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    startScreen,
    busy,
    halt,
    switching,
    browse,
    goToScreen,
    tabRow,
    open,
    swapConversation,
    desk,
    connectOpen,
    connectBusy,
    cancelConnect,
    closeConnect,
    togglePane,
    // What is in front of the conversation. Escape belongs to whichever of
    // these is up, and only reaches the run when none of them is.
    settingsOpen,
    usageOpen,
    skillsOpen,
    connectedOpen,
    addMore,
    paletteOpen,
    graphOpen,
    reviewsOpen,
    reviewQueueOpen,
    clashPath,
    changesOpen,
    asking,
    helpersAt,
    addonAsk,
    worktreeOpen,
    openCanvas,
    turnPanel,
  ]);

  /* ----------------------------------------------------------------- saying */

  /**
   * Hand the message over, and remember what kind of job it was.
   *
   * Everything that decides *whether* to send is above this. The task is put on
   * the desk before the work starts so that whatever this turn costs can be
   * filed against it when the sitting settles — which is what turns the next
   * estimate from a guess into a measurement (COST-DESIGN §2).
   */
  const deliver = useCallback(
    async (text: string, task: Task, ways?: PromptOptions, explicitOwner?: Owned) => {
      // Ownership is captured before reading attachments: a large image can
      // take long enough to decode for somebody to switch tabs meanwhile.
      const desk = explicitOwner === undefined ? currentDesk(desksNow.current) : desksNow.current.byPath[explicitOwner.project] ?? null;
      const address = explicitOwner === undefined ? desk?.address ?? null : explicitOwner.address;
      if (explicitOwner !== undefined && (desk === null || address === null || desk.conversations[address] === undefined)) return;
      const source = conversationIn(desk, address);
      const target: Where = {
        ...(desk === null ? {} : { project: desk.path }),
        ...(address === null ? {} : { conversation: address }),
      };
      const owner = desk === null ? null : keyOf(desk.path, address ?? '');
      /* The conversation this message belongs to, as an address rather than a
         key. What was said in it, what it brought in and the mode it is working
         in all go there, whether or not it is still the one on screen. */
      const mine: Owned | null =
        desk === null ? null : { project: desk.path, address };
      // What is in the box at the moment of sending: the box of the
      // conversation in front now — the one this message belongs to — read off
      // the desk here rather than from whenever this callback was last rebuilt
      // (see `attachmentsNow`).
      const inTheBox = desk === null ? attachmentsNow.current : source.attachments;
      const shared = desk === null ? [] : keptShared(desk.path);
      // A model that cannot read pictures never gets sent one, whichever door
      // the message came through. The composer stops this at the box; a note
      // drawn on the page goes straight to here, and used to carry the picture
      // past that check and into the slow provider refusal it exists to
      // pre-empt. The pictures stay put, so the line explaining why is still
      // on screen beside them.
      const blind = explicitOwner === undefined && readsPictures(connection) === false;
      const held = blind && inTheBox.some((one) => one.kind === "image");

      // The pictures go along for the ride: read into the base64 the shell
      // expects, and — the same moment — recorded in the overview as the
      // references this message worked from. The recording happens whether or
      // not the shell could read the bytes, so a reference that did not reach
      // the agent is still a reference somebody meant it to have.
      const reference: Reference[] = [];
      const pictures: PromptAttachment[] = [];
      // The ones the window itself could not read, named if the send fails.
      const unread: string[] = [];
      // Pasting a Figma address turns it into a chip and takes it out of the
      // box, so unless it is put back here the agent never hears the link at
      // all — it sees a message about a design it was never given.
      const links: string[] = [];
      for (const attached of inTheBox) {
        if (attached.kind === "image" || attached.kind === "figma" || attached.kind === "document") {
          reference.push({
            id: attached.id,
            kind: attached.kind,
            name: attached.name,
            note: attached.note,
            preview: attached.preview,
          });
        }
        if (attached.kind === "figma" && attached.url !== undefined) {
          links.push(attached.url);
        }
        // A PDF travels as its words, so a model that cannot read pictures can
        // still be handed one.
        const travels = attached.kind === "document" || (attached.kind === "image" && !blind);
        if (travels && attached.file !== undefined) {
          const bytes = await pictureBytes(attached.file);
          if (bytes === null) unread.push(attached.name);
          else
            pictures.push({
              kind: attached.kind === "document" ? "document" : "image",
              name: attached.name,
              // The shell will not carry a picture whose type is blank, and a
              // file dragged out of some folders arrives with nothing said
              // about it. Its name is the only other thing we know.
              mimeType: pictureType(attached.name, attached.file.type),
              bytes,
            });
        }
      }

      setDesks((current) => {
        const started = { task, startedAt: Date.now() };
        const began = (one: Chat) => ({
          ...one,
          // Never over the top of a job already in flight. Queueing a second
          // message used to replace the running one's task and start time.
          doing: one.doing ?? started,
          references: [...one.references, ...reference],
        });
        return mine === null ? changeTheFront(current, began) : changeThread(current, mine, began);
      });
      /* The sentence and its pictures come back to the box only when the shell
         has refused the message, so it is put back below rather than here. */
      const putBack = (): void => {
        if (mine === null) writeDraft(null, () => text);
        else putBackInBox(mine, text);
      };
      goBusy();
      if (owner !== null) holdSend(owner);
      try {
        const said =
          links.length === 0 ? text : `${text}\n\n${ATTACH_WORDS.alsoLook(links)}`;
        /* What the project shares goes with every message, including the first
           one in a chat nobody has sent in yet — which is the case this is for.
           A new chat carries the project's context and none of another chat's
           attachments, output or questions; those are the other chat's. Read at
           the moment of sending, so a list somebody has just edited travels. */
        const carried: PromptOptions =
          shared.length === 0 ? { ...ways } : { ...ways, context: shared };
        const reply = await bridge.prompt(said, pictures, carried, target);
        if (!reply.ok) {
          // Kept, not thrown away: what somebody wrote is theirs, and asking
          // them to write it again because the provider was busy is the app
          // arguing with them. The pictures were never taken, so they are still
          // in the box beside it.
          putBack();
          troubleAt(
            target,
            unread.length === 0
              ? reply.trouble
              : { ...reply.trouble, because: `${reply.trouble.because} ${ATTACH_WORDS.notRead(unread)}` },
          );
          return;
        }
        // Taken now, and only from the conversation that sent: a box somebody
        // has added to since had a second thought in it, and that stays.
        if (!held) emptyTheBox(mine, inTheBox);
      } catch (cause) {
        // The bridge is not supposed to throw. If it ever does, the window says
        // something calm rather than turning white.
        putBack();
        troubleAt(target, {
          what: STOPPED_PART_WAY,
          because: "The operation did not finish. Review the conversation and files before retrying.",
          actionLabel: "Got it",
          details:
            cause instanceof Error ? (cause.stack ?? cause.message) : undefined,
        });
      } finally {
        goQuiet();
        if (owner !== null) letSendGo(owner);
      }
    },
    [troubleAt, emptyTheBox, putBackInBox, holdSend, letSendGo, connection, writeDraft],
  );

  /**
   * Send one message.
   *
   * The folder is still asked for here when there is not one, because a first
   * launch with nothing remembered is a conversation and nothing else — the
   * picker only exists once there is something to pick.
   *
   * The one thing that can come between typing and sending is an estimate, and
   * only for a job big enough to be worth interrupting for (BACKLOG F7).
   * Everything else goes straight through with nothing said about money at all.
   */
  const send = useCallback(
    async (text: string) => {
      const before = openProject;
      // Read before `deliver` empties the box, or the message shows no picture.
      const sent = picturesInTheBox();
      setDesks((current) =>
        current.current === null
          ? current
          : changeTheFront(current, (one) => ({ ...one, turns: [...one.turns, said("you", text, sent)] })),
      );

      if (before === null) {
        if (!bridge.desktop) return;
        goBusy();
        const picked = await bridge
          .chooseFolder()
          .finally(() => goQuiet());
        if (!picked.ok) {
          setPickerTrouble({ path: "", trouble: picked.trouble });
          return;
        }
        if (picked.value === null) {
          setPickerTrouble({
            path: "",
            trouble: {
              what: "I still do not have a folder to work in.",
              because: NO_FOLDER_YET,
              actionLabel: "Got it",
            },
          });
          return;
        }
        await open(picked.value);
        // The sentence goes on the desk that has just been made, so it is not
        // lost with the screen it was typed on.
        setDesks((current) =>
          changeTheFront(current, (one) => ({ ...one, turns: [...one.turns, said("you", text, sent)] })),
        );
      }

      // Goal commands are handled here, not sent to the model.
      const goalCommand = goalChip.command(text);
      if (plans === 'plan' && goalCommand !== null && goalCommand.kind !== 'show') {
        say('Plan mode is on. Finish or exit plan before starting a goal.');
        return;
      }
      const answeredGoal = goalChip.answer(text);
      if (answeredGoal !== null) {
        const ownerDesk = currentDesk(desksNow.current);
        // A goal has full access: nothing stops it to ask about money.
        if (answeredGoal.fullAccess && howFar !== 'doing') {
          setHowFarHere('doing');
          void bridge.goAsFarAs('doing', {
            ...(ownerDesk === null ? {} : { project: ownerDesk.path }),
            ...(ownerDesk?.address == null ? {} : { conversation: ownerDesk.address }),
          });
        }
        if (answeredGoal.send !== null) {
          const pricedGoal = quote(
            ownerDesk?.jobs ?? [],
            ownerDesk?.spent?.total ?? null,
            answeredGoal.priceOn,
          );
          await deliver(answeredGoal.send, pricedGoal.task, { lookFirst: false });
        }
        return;
      }

      // Priced against what this project has actually cost so far, which on a
      // first visit is nothing — and the estimate then says so in its own words
      // rather than quoting a precision it does not have.
      const desk = currentDesk(desks);
      const priced = quote(desk?.jobs ?? [], desk?.spent?.total ?? null, text);
      // Goal Mode has full access — no money or ask pause.
      const effectiveHowFar: HowFar = plans === 'goal' ? 'doing' : howFar;
      if (plans === 'goal' && howFar !== 'doing') {
        setHowFarHere('doing');
        const where: Where = {
          ...(desk === null ? {} : { project: desk.path }),
          ...(desk?.address == null ? {} : { conversation: desk.address }),
        };
        void bridge.goAsFarAs('doing', where);
      }
      // When Goal Mode is on and no goal exists yet, the sentence just typed
      // becomes the objective itself.
      if (plans === 'goal' && goalChip.adopt(text, currentDesk(desksNow.current)?.path ?? null)) {
        await deliver(text.trim(), priced.task, { lookFirst: false });
        return;
      }
      // Full access is an explicit instruction to proceed. It still records the
      // work, but does not put either kind of large-job pause in its way.
      const asking = effectiveHowFar === 'doing' ? null : priced.prompt;
      if (asking !== null) {
        setDesks((current) =>
          changeTheFront(current, (one) => ({ ...one, turns: [...one.turns, estimated(text, asking)] })),
        );
        return;
      }

      // Research goes out with its method in front of it and no looking-around
      // pass: the brief already says to look, and at more than this turn.
      // It is deliberately one-shot. Once this message has been handed over the
      // switch returns to Auto, so whatever the person says next — implement,
      // research more, challenge this, or anything else — reaches the LLM whole
      // and unclassified. The model, not a word list, decides what they mean.
      if (plans === 'research') {
        const researching = currentDesk(desksNow.current);
        if (researching !== null) {
          researchRuns.begin(keyOf(researching.path, researching.address ?? ''));
          // What comes back is a report to answer, not a request to look around.
          lookAround.asked(researching.path, researching.address);
        }
        setPlans('auto');
        await deliver(asResearch(text, chosenDepth()), priced.task, { lookFirst: false });
        return;
      }
      // A big-sounding request looks around before it touches anything, unless
      // somebody has said otherwise for this message. It is not a mode people
      // switch on: the failure designers fear most is forty files changed
      // without warning, and that is worth a round trip by default.
      const here = currentDesk(desksNow.current);
      const answering =
        here !== null && here !== undefined ? lookAround.answering(here.path, here.address) : false;
      // "Always" means always: somebody who set it gets a look-around for
      // anything they type, and answers the plan with the button. Only the
      // guess — "auto" reading the words — steps aside for its own answer.
      // Full access means do not stop and ask. It never meant work without a
      // list — the biggest jobs are the ones that most need one, and the plan
      // approves itself the moment it lands.
      const lookFirst = shouldLookFirst({ plans, answering, text });
      if (lookFirst && here !== null && here !== undefined) {
        lookAround.remember(here.path, here.address, text);
        lookAround.asked(here.path, here.address);
      }
      await deliver(text, priced.task, { lookFirst });
    },
    [deliver, desks, openProject, howFar, open, plans, say, goalChip, lookAround, picturesInTheBox, researchRuns, setPlans],
  );

  /* ------------------------------------------------------------ in line */

  /**
   * What the composer actually calls.
   *
   * A second thought during a long run used to have nowhere to go: the box took
   * the words and did nothing with them. Now it joins a line, one per project,
   * and goes out on its own the moment the one before it is finished.
   */
  const hand = useCallback(
    (text: string, mode?: 'steer' | 'followUp') => {
      // Read-only is a property of the conversation, not of the box: the
      // keyboard, the palette and a drafted note all arrive here, so the
      // refusal belongs here rather than only on the composer's own press.
      if (unavailable !== null) return;
      if (openProject === null) {
        void send(text);
        return;
      }
      const desk = currentDesk(desksNow.current);
      if (desk === null) {
        void send(text);
        return;
      }
      // Goal commands are instant — even a queued one should pause/clear now.
      if (goalChip.command(text) !== null) {
        void send(text);
        return;
      }
      // Goal Mode has full access without asking.
      if (plans === 'goal' && howFar !== 'doing') {
        setHowFarHere('doing');
        const where: Where = {
          project: desk.path,
          ...(desk.address == null ? {} : { conversation: desk.address }),
        };
        void bridge.goAsFarAs('doing', where);
      }
      // The two quiet choices beside the box, taken at face value: interrupt
      // the live turn with this message, or queue it behind the run. The
      // window owns the person's own words (the shell never sends them back),
      // so the steer is laid down here just as `send` would.
      if (mode === 'steer') {
        setDesks((current) =>
          changeThread(current, { project: desk.path, address: desk.address }, (one) => ({ ...one, turns: [...one.turns, said('you', text)] })),
        );
        // An interrupt carries words only — there is nowhere in a steer to put a
        // picture. So the box is emptied here too: left full, whatever was in it
        // went out with the *next* ordinary message instead, which is the
        // re-sending this was supposed to have ended.
        const staged = conversationIn(desk, desk.address).attachments ?? [];
        if (staged.length > 0) {
          emptyTheBox({ project: desk.path, address: desk.address }, staged);
        }
        void bridge.steer(text, {
          project: desk.path,
          conversation: desk.address ?? undefined,
        });
        return;
      }
      if (mode === 'followUp') {
        // Written into the conversation the moment it is asked for, the same
        // way an interrupt is. It used to go straight out and appear only when
        // the model got round to answering it, so between pressing the button
        // and the reply there was nothing on screen to say it had been said at
        // all — and with a picture attached, which fails slowly, that gap was
        // the whole of the wait.
        setDesks((current) =>
          changeThread(current, { project: desk.path, address: desk.address }, (one) => ({ ...one, turns: [...one.turns, said('you', text, picturesInTheBox())] })),
        );
        // The same two switches the box is showing. A message queued while
        // "research" or "plan first" is on used to go out as a plain one: the
        // setting was visible, deliberate, and quietly ignored.
        //
        // The estimate is deliberately not asked for here. This message was put
        // behind a run on purpose, and a money question that then sits
        // unanswered while that run finishes is not what the button said.
        if (plans === 'research') {
          const owner = keyOf(desk.path, desk.address ?? '');
          researchRuns.begin(owner);
          setPlans('auto');
          // What comes back is a report to answer, not a request to look around.
          lookAround.asked(desk.path, desk.address);
          void deliver(asResearch(text, chosenDepth()), sizeUp(text), { lookFirst: false, queue: 'followUp' });
          return;
        }
        if (plans === 'goal') {
          if (goalChip.adopt(text, desk.path)) {
            void deliver(text, sizeUp(text), { lookFirst: false, queue: 'followUp' });
            return;
          }
          // Already have a goal. Which conversation carries it on is the
          // shell's now, so this only has to send.
          void deliver(text, sizeUp(text), { lookFirst: false, queue: 'followUp' });
          return;
        }
        const answering = lookAround.answering(desk.path, desk.address);
        const lookFirst = shouldLookFirst({ plans, answering, text });
        if (lookFirst) {
          lookAround.remember(desk.path, desk.address, text);
          lookAround.asked(desk.path, desk.address);
        }
        void deliver(text, sizeUp(text), { lookFirst, queue: 'followUp' });
        return;
      }
      // No turn of mine is going — nothing at all is, or another conversation
      // is running its own. Send to my conversation now; two tabs working at
      // once is the point, not a turn that waits for the other's to finish.
      void send(text);
    },
    [deliver, openProject, send, plans, howFar, emptyTheBox, goalChip, lookAround, picturesInTheBox, researchRuns, setPlans, unavailable],
  );

  /* A note written on the page joins the line when a turn of mine is going, and
     goes out now when none is — the same two answers the box gives. */
  useEffect(() => {
    handNow.current = (text: string) => {
      hand(text, frontBusy ? 'followUp' : undefined);
    };
  }, [hand, frontBusy]);

  /** Fetch the open project's github pull requests and issues, and hold the
   *  reading for the reviews screen. Asked whenever that screen opens or its
   *  Refresh is pressed; the shell reads it from the terminal's own `gh`, so it
   *  is never kept past the moment it is fetched. */
  const refreshRepo = useCallback(() => {
    const desk = currentDesk(desksNow.current);
    const project = desk?.path ?? null;
    const inside = desk?.overview?.repos ?? [];
    const named =
      inside.find((one) => one.name === reviewsRepoNow.current)?.name ?? inside[0]?.name ?? null;
    setRepo(null);
    setReviewsBusy(true);
    return bridge
      .repoLook({
        ...(desk === null ? {} : { project: desk.path }),
        ...(desk?.address == null ? {} : { conversation: desk.address }),
        ...(named === null ? {} : { repo: named }),
      })
      .then((answer) => {
        if (currentDesk(desksNow.current)?.path !== project) return;
        if (answer.ok) {
          setRepo(answer.value);
          return;
        }
        // Left alone, this showed the "not a github repository" screen for a
        // reading that failed, which is the same lie one layer up.
        troubleAt(project === null ? {} : { project }, answer.trouble);
      })
      .finally(() => {
        if (currentDesk(desksNow.current)?.path === project) setReviewsBusy(false);
      });
  }, [reviewsRepoNow, troubleAt]);


  /* ------------------------------------------------- work waiting to be read */

  /** Open one to read it. Opening is reading, so it stops counting as waiting
   *  the moment the diff is asked for. */
  const openReviewEntry = useCallback(
    (id: string) => {
      setReviewAt(id);
      setReviewDiff(null);
      void bridge.reviewOpen(id, reviewWhere()).then((answer) => {
        if (!answer.ok) {
          troubleHere(answer.trouble);
          setReviewDiff('');
          return;
        }
        setReviewQ(answer.value.entries);
        setReviewDiff(answer.value.diff);
      });
    },
    [reviewWhere, troubleHere],
  );

  const chooseReviewFile = useCallback(
    (id: string, path: string, choice: FileVerdict | null) => {
      void bridge.reviewChoose(id, path, choice, reviewWhere()).then((answer) => {
        if (answer.ok) setReviewQ(answer.value);
        else troubleHere(answer.trouble);
      });
    },
    [reviewWhere, troubleHere],
  );

  /** What a review leaves behind: the sentence, and any file both sides changed
   *  — which opens the resolver rather than being mentioned and dropped. */
  const afterReview = useCallback(
    (decided: ReviewDecided) => {
      setReviewQ(decided.entries);
      setReviewAt(null);
      setReviewDiff(null);
      say(decided.did);
      if (decided.clashes.length === 0) return;
      setClashes({ address: decided.address, paths: decided.clashes });
      setClashPath(decided.clashes[0] ?? null);
      setReviewQueueOpen(false);
    },
    [say],
  );

  const decideReview = useCallback(
    (id: string, verdict: QueueVerdict) => {
      const entry = reviewQ.find((one) => one.id === id) ?? null;
      setReviewBusy(true);
      void bridge
        .reviewDecide(id, verdict, reviewWhere())
        .then((answer) => {
          if (!answer.ok) {
            troubleHere(answer.trouble);
            return;
          }
          afterReview(answer.value);
          // Sent back to the conversation that made it, not to whichever one
          // happens to be in front.
          if (verdict === 'ask again' && entry !== null) {
            const desk = currentDesk(desksNow.current);
            void bridge.steer(reviewWords.asked(entry.title), {
              ...(desk === null ? {} : { project: desk.path }),
              conversation: entry.address,
            });
          }
        })
        .finally(() => setReviewBusy(false));
    },
    [reviewQ, reviewWhere, troubleHere, afterReview],
  );

  const landReview = useCallback(
    (id: string, landing: HowItLands) => {
      setReviewBusy(true);
      void bridge
        .reviewLand(id, landing, reviewWhere())
        .then((answer) => {
          if (answer.ok) afterReview(answer.value);
          else troubleHere(answer.trouble);
        })
        .finally(() => setReviewBusy(false));
    },
    [reviewWhere, troubleHere, afterReview],
  );

  const openReviewPr = useCallback(
    (id: string, summary: string) => {
      setReviewBusy(true);
      void bridge
        .reviewPr(id, summary, reviewWhere())
        .then((answer) => {
          if (!answer.ok) {
            troubleHere(answer.trouble);
            return;
          }
          setReviewQ(answer.value.entries);
          setReviewAt(null);
          setReviewDiff(null);
          say(reviewWords.prOpened(answer.value.url));
        })
        .finally(() => setReviewBusy(false));
    },
    [reviewWhere, troubleHere, say],
  );

  /** One clash read out of the two versions. Nothing on disk is touched to
   *  produce it, so closing the screen leaves the file as it was. */
  const openClash = useCallback(
    (path: string) => {
      setClashPath(path);
      setClashText(null);
      void bridge.conflictLook(clashes.address, path, reviewWhere()).then((answer) => {
        if (answer.ok) setClashText(answer.value.text);
        else {
          troubleHere(answer.trouble);
          setClashText('');
        }
      });
    },
    [clashes.address, reviewWhere, troubleHere],
  );

  const settleClash = useCallback(
    (path: string, text: string) => {
      setReviewBusy(true);
      void bridge
        .conflictSettle(clashes.address, path, text, reviewWhere())
        .then((answer) => {
          if (!answer.ok) {
            troubleHere(answer.trouble);
            return;
          }
          // The words a settled clash is reported in belong to the screen that
          // shows one, which is not what a launch waits for.
          void import("./diff/conflict").then(({ conflictWords }) => {
            say(conflictWords.wrote(path));
          });
          setClashes((was) => {
            const left = was.paths.filter((one) => one !== path);
            setClashPath(left[0] ?? null);
            setClashText(null);
            return { ...was, paths: left };
          });
        })
        .finally(() => setReviewBusy(false));
    },
    [clashes.address, reviewWhere, troubleHere, say],
  );

  /** The third way out of a clash: hand both sides back to the conversation
   *  that wrote one of them, naming the file. */
  const askAboutClash = useCallback(
    (path: string, places: number) => {
      const desk = currentDesk(desksNow.current);
      void import("./diff/conflict").then(({ conflictWords }) =>
        bridge.steer(conflictWords.reconcile(path, places), {
          ...(desk === null ? {} : { project: desk.path }),
          ...(clashes.address === '' ? {} : { conversation: clashes.address }),
        }),
      );
      setClashPath(null);
      setClashText(null);
      setClashes((was) => ({ ...was, paths: was.paths.filter((one) => one !== path) }));
    },
    [clashes.address],
  );

  /** The first clash is read as soon as the resolver has one to read. */
  useEffect(() => {
    if (clashPath === null || clashText !== null) return;
    openClash(clashPath);
    // Reading one is what `openClash` does; depending on it would read it again
    // the moment it answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clashPath]);

  /** Open a fresh conversation and send the review of one pull request into
   *  it, so the agent reads the whole change on this codebase and posts its
   *  thoughts as the terminal user's github account. */
  const startReview = useCallback(
    (item: RepoItem) => {
      if (repo === null) return;
      const project = currentDesk(desksNow.current)?.path ?? null;
      const repository = repo.full;
      const repoName = reviewsRepoNow.current;
      const request = navigation.current + 1;
      toChat();
      void (async () => {
        if (project === null) return;
        // Root the review in the PR's own checkout: the agent's projectRoot becomes
        // .graphe/worktrees/pr-N so whereToRead is honest and no extra fetch instruction is needed.
        const where = {
          ...(project === null ? {} : { project }),
          ...(repoName === null ? {} : { repo: repoName }),
        };
        let prFolder: string | null = null;
        let opened: import("./lib/ipc").OpenedProject | null = null;
        try {
          const result = await bridge.openPrReview(item.number, where);
          if (!result.ok) {
            troubleAt({ project }, result.trouble);
            return;
          }
          prFolder = result.value.folder;
          opened = result.value.opened;
        } catch {
          // Fallback to old prepare path if new IPC is unavailable (preview)
          try {
            const prep = await bridge.preparePrWorktree(item.number, where);
            if (!prep.ok) {
              troubleAt({ project }, prep.trouble);
              return;
            }
            prFolder = prep.value;
            // Create a fresh conversation in the parent and rely on extra instruction
            await swapConversation(null);
            if (navigation.current !== request || currentDesk(desksNow.current)?.path !== project) return;
            const { reviewPrompt } = await import("./components/ReviewsView");
            const base = reviewPrompt(item, repository, repo?.here ?? null);
            const extra = `\n\nThe PR's code has been checked out at ${prFolder}. Read files from there (for example ${prFolder}/src/App.tsx) and treat that folder as the PR root. Do not read from the open project folder for PR files.`;
            void send(`${base}${extra}`);
            return;
          } catch (cause2) {
            troubleAt({ project }, {
              what: 'I could not prepare the pull request checkout.',
              because: cause2 instanceof Error ? cause2.message : 'Something went wrong fetching it.',
              actionLabel: 'Got it',
            });
            return;
          }
        }
        if (navigation.current !== request || currentDesk(desksNow.current)?.path !== project || opened === null || prFolder === null) return;
        // Put the new PR-rooted conversation on screen, like swapConversation does.
        const turns = foldEvents(opened.history);
        if (opened.history.length > 0 && turns.length === 0) {
          troubleHere(swapWords.unreadable);
          return;
        }
        setInConversation(opened.conversation);
        setOwnCopyHere(opened.ownCopy === true);
        setUnavailable(opened.unavailable ?? null);
        // The one way a conversation comes forward, the same as every other:
        // the record it already had, with the turns the shell read for it. Two
        // hand-written field lists is how a field comes to be dropped by one of
        // them, which is what this was.
        setDesks((current) => showThread(current, opened.path, opened.address ?? null, { turns }));
        refreshRoom({ project: opened.path, ...(opened.address == null ? {} : { conversation: opened.address }) });
        refreshRunning({ project: opened.path, ...(opened.address == null ? {} : { conversation: opened.address }) });
        setHowFarHere(opened.howFar ?? 'asking');
        void bridge.conversations({ project: opened.path }).then((answer) => {
          if (answer.ok && desksNow.current.current === opened.path) setConversations(answer.value);
        });
        // The session is the PR worktree, so the prompt must say the folder *is* the PR.
        // Use the PR's own head as here, not the open folder's here, otherwise
        // whereToRead says "this folder is not this PR" while the files are the PR.
        const prHere =
          item.headSha === null || item.headSha.trim() === ''
            ? null
            : { branch: item.headRef, sha: item.headSha };
        const { reviewPrompt } = await import("./components/ReviewsView");
        const base = reviewPrompt(item, repository, prHere);
        // Add the prompt to the new conversation's desk and send it through the PR-rooted session.
        setDesks((current) =>
          changeThread(current, { project: opened.path, address: opened.address ?? null }, (one) => ({
            ...one,
            turns: [...one.turns, said("you", base)],
          })),
        );
        const promptWhere = { project: opened.path, ...(opened.address == null ? {} : { conversation: opened.address }) };
        void bridge.prompt(base, undefined, undefined, promptWhere).then((answer) => {
          if (!answer.ok) troubleAt(promptWhere, answer.trouble);
        });
      })();
    },
    [repo, reviewsRepoNow, toChat, swapConversation, send, troubleAt, troubleHere, refreshRoom, refreshRunning],
  );

  /** Which project and repository the pull request screen is asking about. */
  const reviewsWhere = useCallback((): Where => {
    const desk = currentDesk(desksNow.current);
    const inside = desk?.overview?.repos ?? [];
    const named =
      inside.find((one) => one.name === reviewsRepoNow.current)?.name ?? inside[0]?.name ?? null;
    return {
      ...(desk === null ? {} : { project: desk.path }),
      ...(desk?.address == null ? {} : { conversation: desk.address }),
      ...(named === null ? {} : { repo: named }),
    };
  }, [reviewsRepoNow]);

  /** Start on an issue: a fresh conversation whose first message is the issue.
   *  The screen closes, because the answer arrives in the thread behind it. */
  const startIssue = useCallback(
    (_item: RepoItem, first: string) => {
      setReviewsOpen(false);
      toChat();
      void (async () => {
        await swapConversation(null);
        void send(first);
      })();
    },
    [toChat, swapConversation, send],
  );

  /* A tab names a conversation inside a project, so going to one is at most two
     moves: bring the project to the front, then bring its conversation. */
  const goToTab = useCallback(
    async (id: string) => {
      const { project, address } = ownerOf(id);
      const here = desksNow.current;
      if (here.current !== project) await open(project);
      const desk = desksNow.current.byPath[project];
      if (desk === undefined) return;
      // Ask the shell to resume it as well as swapping the renderer's words.
      // An idle session may have left the soft live-session cache; a visual-only
      // switch would then show a tab that could no longer receive a prompt.
      //
      if (desk.address !== address) await swapConversation(address);
    },
    [open, swapConversation],
  );

  /** The shelf's list, read again. Which conversations have a turn in flight is
   *  the shell's to know, so the shell is what has to be asked. */
  const refreshShelf = useCallback((): void => {
    const project = desksNow.current.current;
    if (project === null) return;
    void bridge.conversations({ project }).then((answer) => {
      if (answer.ok && desksNow.current.current === project) setConversations(answer.value);
    });
  }, []);

  /* Whenever another folder comes to the front. An answer that beat the window
     to it used to be dropped, and left the shelf empty. */
  useEffect(refreshShelf, [refreshShelf, inFrontOf, answeringHere]);

  /**
   * End the run in one conversation, named rather than the one in front.
   *
   * Stop is its own action, separate from closing a tab: closing is closing a
   * view, and a turn somebody asked for is only ended by asking. The shelf is
   * where a conversation whose tab has gone can still be reached.
   */
  const stopConversation = useCallback(
    async (path: string): Promise<void> => {
      const here = currentDesk(desksNow.current);
      if (here === null) return;
      const where: Where = { project: here.path, conversation: path };
      const answer = await bridge.stop(where);
      if (!answer.ok) {
        troubleAt(where, answer.trouble);
        return;
      }
      refreshShelf();
    },
    [refreshShelf, troubleAt],
  );

  /** Closing a tab puts the view down; it does not throw the conversation away.
   *  Opening it again picks up where it was left, and a turn still running
   *  carries on in the conversation it belongs to — the shelf keeps showing it
   *  as working, and Stop is the press that ends it. */
  const closeTab = useCallback(
    async (id: string) => {
      const { project, address } = ownerOf(id);
      const desk = desksNow.current.byPath[project];
      if (desk === undefined) return;
      // Closing the last tab used to take the whole project off the list with
      // it, which put somebody back on the list of projects for pressing the
      // small x on a tab. Closing a tab is closing a tab: the project stays
      // open and a fresh conversation takes the place of the one put down.
      if ((desk.address ?? '') === address && threadsIn(desk).length <= 1) {
        const replacement = await swapConversation(null);
        if (replacement === undefined || desksNow.current.current !== project) return;
        setDesks((current) => parkThread(current, project, address));
        setPanes((current) => withoutConversation(current, address, replacement));
        void bridge.closeConversation({ project, conversation: address });
        return;
      }
      // Closing the one you are looking at moves to its neighbour first, so
      // there is never a moment with nothing on screen. The window already
      // holds them all, so this is a swap and not a fetch.
      let replacement = desk.address;
      if (desk.address === address) {
        // The neighbour, the way every tab strip has gone for twenty years:
        // the one on the left, or the one on the right when there is no left.
        const row = threadsIn(desk).map((one) => one.address);
        const here = row.indexOf(address);
        const next = row[here - 1] ?? row[here + 1];
        if (next === undefined) return;
        const switched = await swapConversation(next);
        if (switched === undefined || desksNow.current.current !== project) return;
        replacement = switched;
      }
      setDesks((current) => parkThread(current, project, address));
      if (desksNow.current.current === project) setPanes((current) => withoutConversation(current, address, replacement));
      void bridge.closeConversation({ project, conversation: address });
    },
    [swapConversation],
  );

  goToTabRef.current = (id) => void goToTab(id);
  closeTabRef.current = (id) => void closeTab(id);

  /* ---------------------------------------------------------------- panes */

  /**
   * Keep the focused pane pointing at the conversation on screen.
   *
   * The desk is what the transcript is drawn from, so a pane and the desk
   * disagreeing is the bug this prevents: a switch from anywhere — a shelf row,
   * a tab, the palette, the shell starting a chat — moves the desk, and the
   * focused pane follows it. The other pane is untouched, which is the whole
   * point of having two.
   */
  useEffect(() => {
    setPanes((current) => showIn(current, current.focused, desk?.address ?? null));
  }, [desk?.address]);

  /**
   * Write down what the panes are showing, so the next launch puts it back.
   *
   * Held back a moment because a split press and the focus that follows it are
   * two changes in the same breath, and two writes are one file rewritten. The
   * whole set goes each time: a pane somebody closed has to take its view with
   * it, or it opens again at the next launch as a window they did not leave.
   */
  useEffect(() => {
    if (openProject === null || viewsRestored !== openProject) return;
    const shown = shownNow(panes);
    const timer = setTimeout(() => {
      void bridge.viewsNote(shown, { project: openProject });
    }, 400);
    return () => clearTimeout(timer);
  }, [openProject, panes, viewsRestored]);

  /**
   * Put the hand in a pane.
   *
   * This is the whole of "focusing a pane retargets the composer and the
   * keyboard": everything that acts on a conversation reads the focused pane's
   * through the desk, so focusing is not decoration. The desk is moved to the
   * pane's conversation rather than the other way round, because there is one
   * transcript and one runtime behind both views.
   */
  const focusOn = useCallback(
    (id: ViewId) => {
      const wanted = paneAt(panes, id);
      if (wanted === null || wanted.id === panes.focused) return;
      setCanvasAt(null);
      setPanes((current) => focusPane(current, id));
      const desk = currentDesk(desksNow.current);
      if (desk === null || wanted.conversation === null) return;
      if (desk.address === wanted.conversation) return;
      void swapConversation(wanted.conversation);
    },
    [panes, swapConversation],
  );

  /** Open a second pane on the same conversation, and focus it. Nothing is
   *  asked of the shell: the desk already holds every open conversation whole,
   *  so two views of one chat cost no second session. */
  const splitPane = useCallback((): void => {
    setPanes((current) => {
      const next = addPane(current, aimedAt);
      return canvasNow.current === null ? next : focusPane(next, current.focused);
    });
  }, [aimedAt]);

  const dropPane = useCallback((id: ViewId): void => {
    const next = closePane(panes, id);
    if (next === panes) return;
    setPanes(next);
    const remaining = focusedConversation(next);
    if (panes.focused === id && remaining !== null && remaining !== currentDesk(desksNow.current)?.address) {
      void swapConversation(remaining);
    }
  }, [panes, swapConversation]);





  /** Out of the line and back into the box, so a second thought can be changed
   *  rather than only cancelled. */
  /**
   * Take the line back out and put it in the box.
   *
   * Everything at once, because that is the whole of what can honestly be
   * offered: the queue belongs to the agent, and it hands back all of it or
   * none. Taking one and re-queueing the rest would reorder them behind the
   * person's back, which is worse than one press that says what it does.
   */
  const takeBack = useCallback(() => {
    const desk = currentDesk(desksNow.current);
    const target: Where = {
      ...(desk === null ? {} : { project: desk.path }),
      ...(desk?.address == null ? {} : { conversation: desk.address }),
    };
    /* The chat the press was made in, taken now rather than read when the shell
       answers: taking a line back is a round trip, and somebody can switch
       while it is going. The words belong to the conversation that queued them,
       not to whichever one is in front by the time they come back. */
    const mine: Owned | null =
      desk === null ? null : { project: desk.path, address: desk.address };
    const owner = desk === null ? null : keyOf(desk.path, desk.address ?? '');
    void bridge.takeBackQueue(target).then((answer) => {
      // The line did not come back, so it is still waiting behind the run. The
      // screen keeps showing it, and the person is told rather than left with a
      // press that appeared to work.
      if (!answer.ok) {
        troubleAt(target, answer.trouble);
        return;
      }
      const words = tookBack(answer.value);
      // Nothing was queued: nothing to put in the box, and nothing on screen to
      // clear.
      if (words.length === 0) return;
      // Into the box and out of the thread in one write, so the same sentence
      // is never on screen twice — once as though it had been said, once in the
      // box waiting to be. With no folder open there is no thread to clear.
      takeBackTheLine(mine, words);
      if (owner !== null) setQueued((was) => ({ ...was, [owner]: [] }));
    });
  }, [troubleAt, takeBackTheLine]);

  /**
   * The answer to "this is a bigger job".
   *
   * Saying no does not throw the message away and does not send a smaller
   * version of it on somebody's behalf — it says one sentence and leaves the
   * next move with them. Guessing at "smaller" would be us deciding what to
   * build, which is the one thing this confirmation exists to avoid.
   */
  const answerEstimate = useCallback(
    (owner: Owned, answered: EstimateTurn, go: boolean) => {
      setDesks((current) =>
        changeThread(current, owner, (one) => ({
          ...one,
          turns: one.turns.flatMap((turn): Turn[] => {
            if (turn.kind !== "estimate" || turn.id !== answered.id)
              return [turn];
            return go
              ? [{ ...turn, answered: "went-ahead" }]
              : [
                  { ...turn, answered: "smaller" },
                  said("graphe", smallerFirst),
                ];
          }),
        })),
      );
      // The message was never sent, so sending it now is the whole of "go
      // ahead". Sized again rather than remembered: the same sentence gives the
      // same answer, and one fewer thing on the turn is one fewer thing to keep
      // in step.
      if (go) void deliver(answered.text, sizeUp(answered.text), undefined, owner);
    },
    [deliver],
  );

  /**
   * The answer to "here's what I'd do".
   *
   * Going ahead sends the same sentence again with the looking-around pass off,
   * so the plan is carried out rather than described a second time. Changing
   * something first puts their own words back in the box, where they can be
   * edited — nothing is sent on anybody's behalf.
   */
  const answerPlan = useCallback(
    (
      owner: Owned,
      turnId: string,
      go: boolean,
      chosen?: {
        kept: readonly string[];
        dropped: readonly string[];
        decision?: PlanDecision;
      },
    ) => {
      const text = lookAround.said(owner.project, owner.address);
      const mine = conversationIn(desksNow.current.byPath[owner.project] ?? null, owner.address);
      // The steps the agent proposed for this plan, read before the answer is
      // written — the build-plan store wants the real task list.
      const planTurn = mine.turns.find(
        (turn): turn is Extract<typeof turn, { kind: "plan" }> =>
          turn.kind === "plan" && turn.id === turnId,
      );
      const steps = planTurn === undefined ? [] : planTurn.steps;
      setDesks((current) =>
        changeThread(current, owner, (one) => ({
          ...one,
          turns: one.turns.map((turn) =>
            turn.kind === "plan" && turn.id === turnId
              ? { ...turn, answered: go ? ("went-ahead" as const) : ("changing" as const) }
              : turn,
          ),
        })),
      );
      if (text === "") return;
      // The look-around has been answered here. Without this the next thing
      // somebody typed counted as the answer to it and skipped its own list,
      // so every message straight after an accepted plan got none.
      lookAround.answering(owner.project, owner.address);
      if (go) {
        if (mine.plans === 'plan') {
          void bridge.setPlanMode(false, { project: owner.project, ...(owner.address === null ? {} : { conversation: owner.address }) });
          setDesks((current) =>
            changeThread(current, owner, (one) => ({
              ...one,
              plans: 'auto',
              turns: [...one.turns, said('graphe', 'Out of Plan, going ahead with it.')],
            })),
          );
        }
        // A build plan keeps the real task list the agent proposed, so a
        // resumed session knows each step and where it got to.
        // Only what was agreed to. The build plan tracks the same list, so a
        // resumed session does not carry on with a step somebody struck out.
        const dropped = chosen?.dropped ?? [];
        // Already in the order somebody put them in, which is why this reads
        // the kept list even when nothing was struck out.
        const agreed = chosen?.kept ?? steps;
        const path = owner.project;
        if (path !== null && agreed.length > 0) {
          void bridge.buildSave(
            agreed.map((step) => ({ title: step, acceptance: "" })),
            { project: path },
          ).then(() => void refreshBuildPlan(path));
        }
        // Saying which steps to leave out as well as which to do: a model told
        // only what to do will helpfully do the rest of what it proposed.
        // Everything they did to the plan — struck, moved, annotated, answered
        // — in one paragraph. Null when they agreed to it exactly as proposed,
        // which is the common case and sends their own sentence untouched.
        const extra =
          chosen?.decision === undefined
            ? dropped.length === 0
              ? null
              : PLAN_WORDS.doThese(agreed, dropped)
            : decidedMessage(chosen.decision);
        const withExtra = extra === null ? text : `${text}\n\n${extra}`;
        // A list nobody told the model about is a list nobody ticks.
        const say = agreed.length > 0 ? `${withExtra}\n\n${PLAN_WORDS.ticking}` : withExtra;
        void deliver(say, sizeUp(say), { lookFirst: false }, owner);
      } else {
        /* "Change something first" used to put the original sentence back in
           the box, which threw away the strikes, the moves and the notes just
           made and asked for the same plan again. It now goes back as a
           revision — still looking, nothing changing — so the answer is another
           plan to read rather than work already started. */
        const again = chosen?.decision === undefined ? null : decidedMessage(chosen.decision);
        if (again === null) {
          writeDraft(owner, () => text);
          return;
        }
        const revise = `${text}\n\n${again}\n\n${PLAN_WORDS.planAgain}`;
        void deliver(revise, sizeUp(revise), { lookFirst: true }, owner);
      }
    },
    [deliver, lookAround, refreshBuildPlan, writeDraft],
  );

  /**
   * "Fix the blocking ones" from a review card.
   *
   * The card names the findings; the button sends one sentence back asking for
   * the blocking ones fixed. Nothing is sent on anybody's behalf beyond the
   * ask itself — the agent goes and reads the findings it wrote.
   */
  /** Send the findings back to the pull request they are about. The app posts
   *  it rather than the agent, so no shell and no question stand between a
   *  finished review and the people waiting on it. */
  const postReview = useCallback(
    async (verdict: ReviewVerdict): Promise<boolean> => {
      if (verdict.pull === undefined) return false;
      const path = openProject;
      const { reviewAsMarkdown } = await import("./agent/pi/review");
      const sent = await bridge.repoComment(verdict.pull, reviewAsMarkdown(verdict), {
        project: path ?? undefined,
      });
      return sent.ok;
    },
    [openProject],
  );

  const fixReview = useCallback(
    (owner: Owned, turnId: string) => {
      setDesks((current) =>
        changeThread(current, owner, (one) => ({
          ...one,
          turns: one.turns.map((turn) =>
            turn.kind === "review" && turn.id === turnId
              ? { ...turn, asked: true }
              : turn,
          ),
        })),
      );
      const text =
        "Fix the blocking findings from the review I just asked for, the P0 and P1 ones, and tell me what you changed.";
      void deliver(text, sizeUp(text), { lookFirst: false }, owner);
    },
    [deliver],
  );

  /* "Get on with it" means what it says: a plan is there to be built, not to
     sit waiting for a click while somebody stepped away. Where the project's
     hold-back is off, an unanswered plan approves itself the moment it lands,
     so a big document can be kicked off and left alone.*/
  useEffect(() => {
    if (desk === null) return;
    if (!mayApproveWithoutAsking(howFar, chat.plans === 'plan')) return;
    // "Until it's done" is itself the answer: somebody who picked it has
    // already said not to stop and ask.
    const waiting = chat.turns.find((one) => one.kind === 'plan' && one.answered === null);
    if (waiting === undefined || waiting.kind !== 'plan') return;
    // A plan that asked something must never answer itself. Asking two
    // questions and then answering them yourself is worse than never asking.
    if (waiting.questions.length > 0) return;
    // Nothing to get on with. A card with no steps is one asking for a list,
    // not one asking for approval — answering it sends "do these: nothing".
    if (waiting.steps.length === 0) return;
    answerPlan({ project: desk.path, address: desk.address }, waiting.id, true);
  }, [desk, chat.turns, chat.plans, answerPlan, howFar]);

  /** The model answered in prose. The card says so; this is the press under it,
   *  which asks again in the same words the look-around uses rather than
   *  leaving somebody to work out how to phrase it. */
  const askForAPlanAgain = useCallback(
    (owner: Owned, turnId: string) => {
      answerPlan(owner, turnId, false);
      void deliver(PLAN_WORDS.asked, sizeUp(PLAN_WORDS.asked), { lookFirst: true }, owner);
    },
    [answerPlan, deliver],
  );

  const respond = useCallback(
    (owner: Owned, turnId: string, callId: string, decision: Decision) => {
      setDesks((current) =>
        changeThread(current, owner, (one) => ({
          ...one,
          turns: one.turns.map((turn) =>
            turn.kind === "asked" && turn.id === turnId
              ? { ...turn, answered: decision }
              : turn,
          ),
        })),
      );
      // Answered into the conversation the card belongs to, never into
      // whichever one is in front: two panes can hold two questions at once,
      // and a press in one must not answer the other's.
      void bridge.answer(callId, decision, {
        project: owner.project,
        ...(owner.address == null ? {} : { conversation: owner.address }),
      });
    },
    [],
  );

  /**
   * The answer to the questions asked before the work started.
   *
   * Null is a real answer — "just decide for me" — and the shell reads it as
   * one. The turn is closed here rather than waited on: the agent withdraws
   * every ask it answers, and a card still open when that arrives would be
   * marked as never answered at all.
   */
  const answerAsked = useCallback((owner: Owned, turnId: string, answers: Answers | null) => {
    setDesks((current) =>
      changeThread(current, owner, (one) => ({
        ...one,
        turns: one.turns.map((turn) =>
          turn.kind === "asked-first" && turn.id === turnId
            ? {
                ...turn,
                answers: answers ?? {},
                answered:
                  answers === null
                    ? ("waved-through" as const)
                    : ("answered" as const),
              }
            : turn,
        ),
      })),
    );
    void bridge.answerAsked(turnId, answers, {
      project: owner.project,
      ...(owner.address == null ? {} : { conversation: owner.address }),
    });
  }, []);

  const dismiss = useCallback((owner: Owned, turnId: string) => {
    setDesks((current) =>
      changeThread(current, owner, (one) => ({
        ...one,
        turns: one.turns.filter((turn) => turn.id !== turnId),
      })),
    );
  }, []);

  /* -------------------------------------------------------------- versions */

  /** Versions that came back with an answer, kept only while the chat they are
   *  about is still the one in front. */
  const keepVersions = useCallback(
    (where: Where, versions: readonly SavedVersion[], also: Partial<Pick<Desk, 'putBack'>> = {}) => {
      const path = where.project;
      if (path === undefined) return;
      setDesks((current) => {
        if ((current.byPath[path]?.address ?? undefined) !== where.conversation) return current;
        return changeDesk(current, path, (one) => ({
          ...one,
          ...(where.repo === undefined
            ? { versions }
            : { repoVersions: { ...one.repoVersions, [where.repo]: versions } }),
          ...also,
        }));
      });
      void refreshOverview(path, where.conversation ?? null);
    },
    [refreshOverview],
  );

  const putBack = useCallback(
    async (versionId: string, repo?: string) => {
      if (openProject === null) return;
      const where = whereHere(repo);
      goBusy();
      try {
        const answer = await bridge.putBack(versionId, where);
        if (!answer.ok) {
          troubleHere(answer.trouble);
          return;
        }
        keepVersions(where, answer.value.versions, { putBack: answer.value });
      } finally {
        goQuiet();
      }
    },
    [openProject, troubleHere, keepVersions, whereHere],
  );

  const nameVersion = useCallback(
    async (versionId: string, name: string, repo?: string) => {
      if (openProject === null) return;
      const where = whereHere(repo);
      const answer = await bridge.nameVersion(versionId, name, where);
      if (!answer.ok) {
        troubleHere(answer.trouble);
        return;
      }
      keepVersions(where, answer.value);
    },
    [openProject, troubleHere, keepVersions, whereHere],
  );

  /** Keeping is instant on screen and confirmed underneath, like "Show me":
   *  the mark in the corner of a card must land on the click, and the answer
   *  from the shell is what survives if the write did not. */
  const keepVersion = useCallback((versionId: string, keep: boolean) => {
    const path = openProject;
    if (path === null) return;
    setPreferences((was) => ({ ...was, kept: keeping(was.kept, path, versionId, keep) }));
    void bridge.keepVersion(versionId, keep, { project: path }).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, [openProject]);

  /** The folder the change on screen was read out of, so widening it or undoing
   *  part of it cannot land in whichever one is in front by then. */
  const changeFrom = useRef<Where>({});
  const lookAtChanges = useCallback(() => {
    setChangeText(null);
    setChangesOpen(true);
    changeFrom.current = whereHere(actingRepoNow.current);
    void bridge.changesLook(changeFrom.current).then((answer) => {
      // A refusal read as "nothing has changed", which is a different sentence
      // and not a true one.
      if (!answer.ok) {
        setChangesOpen(false);
        troubleHere(answer.trouble);
        return;
      }
      setChangeText(answer.value);
    });
  }, [actingRepoNow, troubleHere, whereHere]);

  const dismissPutBack = useCallback(() => {
    setDesks((current) =>
      changeTheFront(current, (one) => ({ ...one, putBack: null })),
    );
  }, []);

  const changeKeepLogins = useCallback(
    (on: boolean) => {
      const path = openProject;
      setPreferences((was) =>
        path === null ? was : { ...was, keptLogins: { ...was.keptLogins, [path]: on } },
      );
      void bridge.setKeepLogins(on, { project: path ?? undefined }).then((answer) => {
        if (answer.ok) setPreferences(answer.value);
      });
    },
    [openProject],
  );

  const changeComputerUse = useCallback((next: Preferences['computerUse']) => {
    setPreferences((was) => ({ ...was, computerUse: next }));
    void bridge.setComputerUse(next).then((answer) => {
      if (answer.ok) setPreferences(answer.value);
    });
  }, []);

  const refreshComputerStatus = useCallback(() => {
    void bridge.computerStatus().then((answer) => {
      if (answer.ok) setComputerStatus(answer.value);
    });
  }, []);

  const openComputerSettings = useCallback((which: 'see' | 'point') => {
    void bridge.openComputerSettings(which);
  }, []);

  /** The two moves on the lines of work: switch onto another one, or start a
   *  new one. Both change what the project on screen is, so after either one
   *  the readings that describe it are asked for again — the versions, the
   *  overview, and the band that answers "what now?". */
  /* Read the current desk at the press, not the value from the first render.
     A parallel conversation may live in its own checkout: its branch control
     must address that conversation rather than silently moving the project’s
     primary checkout. */
  const branchMove = useCallback(
    (move: (where: Where) => Promise<Result<null>>, repo?: string) => {
      const here = currentDesk(desksNow.current);
      if (here === null) return;
      const where: Where = {
        project: here.path,
        ...(here.address == null ? {} : { conversation: here.address }),
        ...(repo === undefined ? {} : { repo }),
      };
      void move(where).then((answer) => {
        if (!answer.ok) {
          troubleHere(answer.trouble);
          return;
        }
        void refreshVersions(here.path, here.address);
        void refreshOverview(here.path, here.address);
      });
    },
    [refreshVersions, refreshOverview, troubleHere],
  );

  // One place reads which folder/conversation is in front, and it is the one above.
  const switchBranch = useCallback(
    (name: string, repo?: string) => {
      branchMove((where) => bridge.branchSwitch(name, where), repo);
    },
    [branchMove],
  );

  const createBranch = useCallback(
    (name: string, repo?: string) => {
      branchMove((where) => bridge.branchCreate(name, where), repo);
    },
    [branchMove],
  );

  /* Origin, for whichever project the press came from. Same shape as the moves
     above: one place reads which folder and conversation is in front. */
  const fromOrigin = useCallback(
    async (
      ask: (where: Where) => Promise<Result<Fetched>>,
      repo?: string,
    ): Promise<Fetched | null> => {
      const here = currentDesk(desksNow.current);
      if (here === null) return null;
      const where: Where = {
        project: here.path,
        ...(here.address == null ? {} : { conversation: here.address }),
        ...(repo === undefined ? {} : { repo }),
      };
      const answer = await ask(where);
      if (!answer.ok) {
        troubleHere(answer.trouble);
        return null;
      }
      void refreshVersions(here.path, here.address);
      void refreshOverview(here.path, here.address);
      return answer.value;
    },
    [refreshVersions, refreshOverview, troubleHere],
  );

  /* ------------------------------------------- while you are not looking */

  /** What is happening for each project whether or not this window is open,
   *  and every press that can move it. See src/hooks/useBoard.ts. */
  const board = useBoard({
    desksNow,
    project: openProject,
    troubleHere,
    refreshVersions,
    refreshOverview,
  });
  const { keepAway, dropAway, answerAway, sayToAway } = board;
  const awayHere = board.here;
  const now = board.clock;

  /* Everything reachable by name. `ready` is false rather than absent when a
     thing needs a project open — an action that vanishes teaches nobody where
     it went. */
  /* One list. The palette printed ⌘⇧N for a new conversation while the keyboard
     bound ⌘T to it and ⌘⇧N to something else, and advertised ⌘⇧F for a key
     nothing answered — because the palette and the handler were two lists that
     could disagree, and did. The registry is the one place a chord is written
     down; the palette reads it. */
  const everyCommand = useMemo(() => {
    const here = openProject !== null;
    const keysFor = (id: string): string | undefined => {
      const chord = chordFor(id);
      // The one place the window has to know which platform it is on, and it
      // is only for how a key is drawn.
      return chord === null ? undefined : saysChord(chord, ON_MAC);
    };
    const needsProject = 'Open a project first.';
    const made = [
      { id: 'new', name: 'New conversation', where: 'Conversation', keys: keysFor('new'),
        run: () => void swapConversation(null), ready: here, whyNot: needsProject },
      { id: 'files', name: 'Project files', where: 'Project', keys: keysFor('files'),
        run: showFiles, ready: here, whyNot: needsProject },
      { id: 'page', name: 'Toggle preview', where: 'Conversation', keys: keysFor('page'),
        run: () => togglePane(), ready: here, whyNot: needsProject },
      { id: 'shelf', name: 'Toggle sidebar', where: 'Conversation', keys: keysFor('shelf'),
        run: () => setShelfOpen((was) => !was) },
      { id: 'find', name: 'Find in conversation', where: 'Conversation', keys: keysFor('find'),
        run: () => setFinding((was) => (was === null ? '' : was)), ready: here, whyNot: needsProject },
      { id: 'changes', name: 'Changes', where: 'Project',
        run: lookAtChanges, ready: here, whyNot: needsProject },
      { id: 'history', name: 'History', where: 'Project',
        run: () => goToScreen('graph'), ready: here, whyNot: needsProject },
      { id: 'copy', name: COPY_WORDS.whole, where: 'Conversation',
        run: () => { void copyText(asMarkdown(inFront(currentDesk(desksNow.current)).turns)); },
        ready: here, whyNot: needsProject },
      { id: 'canvas', name: 'Canvas', where: 'Project',
        run: () => openCanvas(), ready: here, whyNot: needsProject },
      { id: 'canvas-new', name: 'New canvas from this draft', where: 'Conversation',
        run: () => newCanvas({ says: draftBoxNow.current, attachments: [] }),
        ready: here && draftBoxNow.current.trim() !== '',
        whyNot: 'Type what you want first.' },
      { id: 'reviews', name: 'Pull requests', where: 'Project',
        run: () => { goToScreen('reviews'); refreshRepo(); }, ready: here, whyNot: needsProject },
      { id: 'review-queue', name: 'Review', where: 'Project',
        run: () => { goToScreen('review'); startScreen(() => setReviewQueueOpen(true)); refreshReviewQueue(); },
        ready: here, whyNot: needsProject },
      { id: 'skills', name: 'Skills', where: 'Graphe',
        run: () => { goToScreen('skills'); refreshSkills(); refreshWorkflows(); startScreen(() => setSkillsOpen(true)); } },
      { id: 'connected', name: 'Connected tools', where: 'Graphe',
        run: () => { goToScreen('connected'); setConnectedOpen(true); void refreshConnected(); } },
      { id: 'more', name: 'Browse add-ons', where: 'Graphe', run: () => openAddMore() },
      { id: 'model', name: 'Change model', where: 'Graphe', run: () => openConnect() },
      { id: 'usage', name: 'Usage', where: 'Graphe', run: () => goToScreen('usage') },
      { id: 'open', name: 'Open project', where: 'Project', keys: keysFor('open'), run: () => void browse() },
      { id: 'tidy', name: 'Compact the context', where: 'Conversation',
        run: () => tidyNow(), ready: here, whyNot: needsProject },
      { id: 'stop', name: 'Stop', where: 'Conversation',
        run: () => halt(), ready: busy, whyNot: 'Nothing is running.' },
    ];
    return made.map((one) => ({
      ...one,
      run: () => {
        setPaletteOpen(false);
        one.run();
      },
    }));
  }, [
    startScreen,
    openProject, actingRepoNow, busy, swapConversation, goToScreen, togglePane, refreshRepo,
    openCanvas, newCanvas, refreshReviewQueue,
    refreshSkills, refreshWorkflows, refreshConnected, openAddMore, openConnect, browse,
    tidyNow, halt, troubleHere,
  ]);

  /* The line for the conversation in front, as words with a place each. */
  const waitingHere = useMemo(() => {
    const desk = currentDesk(desks);
    if (desk === null) return [];
    const owner = keyOf(desk.path, desk.address ?? '');
    return (queued[owner] ?? []).map((text, at) => ({ id: `${owner}-${String(at)}`, text }));
  }, [desks, queued]);

  /* What the conversation in front is waiting to send, because another chat
     holds the folder it works in. Nothing of it has begun: this is the shell's
     line, not Pi's, and each send carries the folder it was queued for. */
  const queuedForWorkspace = useMemo(() => {
    const desk = currentDesk(desks);
    if (desk === null) return [];
    return queuedForFolder[keyOf(desk.path, desk.address ?? '')] ?? [];
  }, [desks, queuedForFolder]);

  /* The conversations working right now, by their own path: the one in front
     and any parked one still running. A fork taken mid-turn copies a
     conversation that had not finished happening, so the shelf is told which
     rows those are rather than finding out from a refusal. */
  const workingHere = useMemo(() => {
    const desk = currentDesk(desks);
    if (desk === null) return [] as readonly string[];
    const behind = Object.entries(desk.conversations).flatMap(([path, one]) =>
      one.busy ? [path] : [],
    );
    const here = desk.address ?? '';
    return behind.includes(here) ? [here, ...behind.filter((one) => one !== here)] : behind;
  }, [desks]);

  // A conversation is saved by what is said in it, so the shelf is read again
  // when a turn starts and when it ends.
  const workingNow = workingHere.join("\n");
  useEffect(refreshShelf, [refreshShelf, workingNow]);

  /* The checklist, while the reply is still going. The model ticks its own
     items off now, so this is the only thing that shows it moving. */
  /* An add-on's question, put where the person can see it. Answered once, and
     the answer goes straight back to whatever is waiting on it. */
  useEffect(() => {
    const stop = bridge.onExtensionAsk((ask) => {
      setAddonAsk(ask);
    });
    return stop;
  }, []);

  useEffect(() => {
    const stopPlan = bridge.onBuildPlan((notice) => {
      setBuildPlan(notice.plan === null ? null : { path: notice.project, plan: notice.plan });
    });
    /* Where the shell has got to carrying a job on by itself. Drawn, never
       decided: the window used to hold three loops that each thought they were
       the one deciding, and none of them knew the other two existed. */
    const stopCarryingOn = bridge.onContinuation((notice) => {
      const owner = keyOf(notice.project, notice.address);
      setCarryingOn((current) =>
        notice.resting
          ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== owner))
          : { ...current, [owner]: notice },
      );
      // A turn the app sends for itself is still a turn: it is measured, and
      // the tab spins for it. Without this the screen reads idle until the
      // first token, which is a screen saying the opposite of what is true.
      if (notice.resting) return;
      setDesks((current) =>
        changeThread(current, { project: notice.project, address: notice.address }, (one) => {
          const started = { task: sizeUp(notice.said), startedAt: Date.now() };
          return { ...one, doing: one.doing ?? started, busy: true };
        }),
      );
    });
    return () => {
      stopPlan();
      stopCarryingOn();
    };
  }, []);


  /* A native view paints above the window's own contents, so anything that
     would cover it has to take it off screen first. */
  const covered =
    watchAt !== null ||
    graphOpen ||
    reviewsOpen ||
    reviewQueueOpen ||
    clashPath !== null ||
    helpersAt !== null ||
    connectOpen ||
    addMore ||
    composerPopoverOpen;
  const hideThePage = preview.hidePage;
  useEffect(() => {
    if (pane === 'off') return;
    hideThePage(covered);
  }, [covered, pane, hideThePage]);

  /* ------------------------------------------------------------------ money */

  /**
   * "See where it went": the split between the work and our own retries.
   *
   * It is said in the conversation rather than shown in a panel, because it is
   * us telling somebody something, and because the sentence that admits what
   * our mistakes cost them should sit in the same thread as everything else we
   * said — not in a report they have to go and open.
   */
  const showSplit = useCallback(async () => {
    // Asked for, not waited for. The split arrives as an aside to a settled
    // sitting, so a window that has not seen one yet had a button that did
    // nothing — which is worse than a button that is not there.
    const known = desk?.spent?.split;
    const split = known ?? (await bridge.spendSplit().then((answer) => (answer.ok ? answer.value : null)));
    if (!split) {
      say(nothingSpentYet);
      return;
    }
    const usage = desk?.spent?.usage;
    const extra: string[] = [];
    if (usage?.reusedShare !== null && usage?.reusedShare !== undefined) {
      extra.push(meter.reused(usage.reusedShare));
    }
    const body = [
      ...sessionSummary(split).lines,
      ...extra,
      '',
      retryHonesty,
    ].join('\n');
    say(body);
  }, [desk, say]);

  /** The project the settings sheet was opened on, for the list of things it
   *  always does. */
  const alwaysWhere = useCallback((): Where | undefined => {
    if (openProject === null) return undefined;
    return {
      project: openProject,
      ...(panelRepoNow.current === null ? {} : { repo: panelRepoNow.current }),
    };
  }, [openProject, panelRepoNow]);

  const writeAlways = useCallback(
    (rows: readonly AlwaysRow[]) => {
      void bridge.alwaysWrite(rows, alwaysWhere()).then((answer) => {
        if (answer.ok) setAlwaysNow(answer.value);
      });
    },
    [alwaysWhere],
  );

  const openSettingsLink = useCallback(
    (link: SettingsLink) => {
      switch (link) {
        case 'skills':
          goToScreen("skills");
          refreshSkills();
          refreshWorkflows();
          startScreen(() => setSkillsOpen(true));
          return;
        case 'always': {
          // The file is the whole feature, so this opens the file.
          const file = alwaysNow?.file ?? '';
          const here = currentDesk(desksNow.current);
          if (file !== '') {
            void bridge.openInEditor(file, here === null ? {} : { project: here.path });
          }
          return;
        }
        case 'connected':
          goToScreen("connected");
          setConnectedOpen(true);
          void refreshConnected();
          return;
        case 'add-more':
          goToScreen("add-more");
          openAddMore();
          return;
        case 'usage':
          goToScreen("usage");
          startScreen(() => setUsageOpen(true));
          return;
        case 'accounts':
          openConnect();
          return;
        case 'palette':
          setPaletteOpen(true);
          return;
        case 'folder':
          revealFolder();
          return;
        case 'editor':
          openInEditor();
          return;
        default:
          return;
      }
    },
    /* `alwaysNow` is read, and belongs here: it is null until Settings has been
       opened once, so a callback built without it captured that null and the
       row opened nothing at all. */
    [
      startScreen,
      alwaysNow?.file,
      goToScreen,
      refreshConnected,
      refreshSkills,
      refreshWorkflows,
      openAddMore,
      openConnect,
      revealFolder,
      openInEditor,
    ],
  );

  /* ----------------------------------------------------------------- see it */

  /**
   * Get the project ready and open it.
   *
   * Whatever the project makes, served from this machine and opened in their own
   * browser — never the thing a developer runs while they are working. That
   * decision belongs to notes/strategy/SHARING.md §1 and is not the window's to
   * revisit; all this does is press the button and put the answer in the thread.
   */
  const seeIt = useCallback(async (at?: string, point?: boolean, repo?: string) => {
    const askedFor = openProject;
    if (askedFor === null) return;
    // Said here as well as by the shell, so pressing the button has an answer
    // inside 100ms rather than after a folder has been read.
    setProgress({ says: showWords.puttingTogether, done: false });
    try {
      const answer = await bridge.show(at, point, whereHere(repo));
      if (!answer.ok) {
        setProgress(null);
        troubleHere(answer.trouble);
        return;
      }
      if (answer.value.kind === "unsure") {
        setProgress(null);
        // The question lands in the thread, so the thread is where to be looking.
        // Pressing a button in the shelf and being answered off-screen is the
        // same as not being answered at all.
        say(answer.value.question);
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
        return;
      }
      // "Ready" gets a beat on screen, and the pane beside the conversation
      // opens showing what was served. The page belongs here in the window
      // now, not in a separate browser. Only when the project that asked is
      // still the one in front — a serve that lands after somebody switched
      // must not open the page under a project that did not ask for it.
      const address = answer.value.address;
      if (desksNow.current.current === askedFor) {
        setPageAt(address);
        movePane('split');
      }
      setProgress({ says: showWords.ready, done: true });
      window.setTimeout(() => setProgress(null), 1400);
      // The overview keeps the address of what was just served, so the pill can
      // take you back to it all evening.
      void refreshOverview(askedFor);
    } catch (cause) {
      // Never silent. A progress line that clears on its own is indistinguishable
      // from a preview that opened behind the window.
      setProgress(null);
      troubleHere({
        what: 'I could not put your site together.',
        because: 'Something stopped part-way through, and it did not say what.',
        actionLabel: 'Got it',
        details: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }, [openProject, say, scrollRef, troubleHere, refreshOverview, movePane, setPageAt]);

  /* The commits the bar can search. A folder of several projects keeps them per
     project, so they are gathered up and each one remembers where it came from. */
  const fromRepo = useRef<Record<string, string>>({});
  const barVersions = useMemo(() => {
    const inside = desk?.overview?.repos ?? [];
    if (inside.length === 0) {
      fromRepo.current = {};
      return desk?.versions ?? [];
    }
    const seen: Record<string, string> = {};
    const all: SavedVersion[] = [];
    for (const one of inside) {
      for (const version of desk?.repoVersions[one.name] ?? []) {
        seen[version.id] = one.name;
        all.push(version);
      }
    }
    fromRepo.current = seen;
    return all;
  }, [desk?.overview?.repos, desk?.versions, desk?.repoVersions]);

  /* Everything the bar can reach. Held still between renders so the search does
     not re-run on every keystroke elsewhere. */
  const reachable: Things = useMemo(
    () => ({
      projects: recent ?? [],
      conversations,
      pages,
      versions: barVersions,
    }),
    [recent, conversations, pages, barVersions],
  );

  const pick = useCallback(
    (found: Found) => {
      switch (found.kind) {
        case "project":
          void open(found.project.path);
          return;
        case "conversation":
          void swapConversation(found.conversation.path);
          return;
        case "page":
          void seeIt(found.page.route, undefined, panelRepoNow.current ?? undefined);
          return;
        // Going back is snapshotted first and is itself undoable, which is what
        // makes it safe to reach from here rather than only from the rail.
        case "version":
          void putBack(found.version.id, fromRepo.current[found.version.id]);
          return;
        case "say":
          handIn(() => found.say);
      }
    },
    [open, panelRepoNow, swapConversation, seeIt, putBack, handIn],
  );

  /* ------------------------------------------------------------------- draw */

  // The first screen is a single centred conversation. Nothing else.
  // Regions appear the first time they have something to say — see
  // notes/strategy/UI-DESIGN.md.
  const picking = desk === null && !openingOnLaunch && recent !== null && recent.length > 0;
  /** Nothing has been opened and the list of what was open last time has not
   *  come back yet, so which of the two first screens is right is not known.
   *  Neither is drawn: `recent` is null for "not asked", and reading it as
   *  "none" puts somebody in front of a blank conversation for a moment and
   *  then takes it away. */
  const undecided = desk === null && (recent === null || openingOnLaunch);
  const empty = chat.turns.length === 0;
  nothingSaid.current = empty;
  // Which regions have earned their place (notes/strategy/UI-DESIGN.md):
  // the shelf the moment there is a folder in front; the overview the moment
  // there is anything at all to tell about the work — a git state, a search, a
  // reference, or a second version. Both appear once and then stay.
  const shelved = desk !== null;
  const research = researchLog(chat.turns);
  const helpers = desk === null ? [] : helpersRunning(desk);
  // On the rail, each helper wears the one question it is answering: a run
  // working four angles at once should read as four angles, not as a spinner.
  // The board behind it keeps the whole of what each was asked.
  const angles = asLinesOfEnquiry(helpers);
  const intoIt = lookingInto(helpers);
  const doingNow = nowDoing(chat.turns);

  // What it is looking into takes the band while any of it is still out: that
  // is the thing worth reading, and the step underneath it will come back.
  const nowThere = intoIt === null ? doingNow : { ...doingNow, step: intoIt };

  /* The top row is only the conversations open in this project. Projects are
     switched in the sidebar, where the whole project list stays in one stable
     place. `threadsIn` preserves opening order, so selecting a tab never
     shuffles the row beneath the pointer. */
  const threadTabs: readonly Tab[] = desk === null ? [] : threadsIn(desk).map(({ address }) => {
      const turns = conversationIn(desk, address).turns;
      // `busy` belongs to the window, not a conversation. Applying it to
      // `here` made the spinner jump to whichever tab was clicked while another
      // conversation was doing the work. A live turn is its own evidence.
      const running = turns.some(
        (turn) =>
          (turn.kind === 'said' && turn.from === 'graphe' && turn.streaming) ||
          (turn.kind === 'did' && turn.state === 'running') ||
          turn.kind === 'tidying' && turn.state === 'running',
      );
      return {
        id: keyOf(desk.path, address),
        title: titleOf(turns),
        project: desk.name,
        projectPath: desk.path,
        kind: 'chat' as const,
        state: running || (sendsInTheAir[keyOf(desk.path, address)] ?? 0) > 0
          ? ('working' as const)
          : askingYou(turns) ? ('asking' as const)
          : ('idle' as const),
      };
    });

  /* A canvas rides the same row as a conversation, because it is the same kind
     of thing to the hand: something open, which can be switched to. Its state
     is the run's, read from the newest one — a canvas with no run has never
     done anything and wears no mark. */
  const canvasTabs: readonly Tab[] = desk === null ? [] : flowsNow.current.filter((flow) => openCanvases.includes(flow.id)).flatMap((flow) => {
      const run = latestRun(flow);
      const state: TabState =
        run === null ? 'idle' : run.state === 'running' ? 'working' : run.state === 'needs-you' ? 'asking' : 'idle';
      return [
        {
          id: `canvas:${flow.id}`,
          title: flow.name,
          project: desk.name,
          projectPath: desk.path,
          kind: 'canvas' as const,
          state,
        },
      ];
    });

  const tabs: readonly Tab[] = [...threadTabs, ...canvasTabs];

  /* Which conversation the main column is drawing, and whether its own turn is
     in flight. With one pane this is simply the conversation on screen; with
     two it is the focused pane's, which is what makes focusing a pane retarget
     the whole column rather than only the box. */
  const drawnFor: Owned = { project: openProject ?? '', address: desk?.address ?? null };
  const herePane = focusedPane(panes);
  const otherPane = panes.open.find((one) => one.id !== herePane.id) ?? null;
  /** Whether a named conversation's own turn is running, which is what its rows
   *  answer to: one pane working must not mark the other's newest message as
   *  still being written. */
  const busyIn = (address: string | null): boolean => {
    if (desk === null) return false;
    const turns = conversationIn(desk, address).turns;
    return (
      turns.some(
        (turn) =>
          (turn.kind === 'said' && turn.from === 'graphe' && turn.streaming) ||
          (turn.kind === 'did' && turn.state === 'running') ||
          (turn.kind === 'tidying' && turn.state === 'running'),
      ) ||
      (sendsInTheAir[keyOf(desk.path, address ?? '')] ?? 0) > 0 ||
      (address === desk.address && chat.busy)
    );
  };
  const busyThere = busyIn(otherPane?.conversation ?? null);
  /** Whose cards those are. A press in the pane beside must act on that pane's
   *  conversation, which is the whole difference between two panes and one
   *  window drawn twice. */
  const ownerThere: Owned = { project: openProject ?? '', address: otherPane?.conversation ?? null };
  const allThere = drawnFrom(
    conversationIn(desk, otherPane?.conversation ?? null).turns,
    AT_FIRST,
  ).rows.length;
  /* The beside pane scrolls itself: it is a reading pane, so it keeps its own
     position and needs no stick-to-bottom behaviour. */
  const besideRef = useRef<HTMLDivElement | null>(null);

  /* One row per pane, named for the chat it holds, and the inspector's own line
     while it is pinned. Both are read from the desk, because the desk holds
     every open conversation of this project whole. */
  const paneRows = panes.open.map((one) => ({
    id: one.id,
    title: titleOf(conversationIn(desk, one.conversation).turns),
    focused: one.id === panes.focused,
  }));


  /* Where a tab sits is the person's to decide: the row is spatial memory, and
     a row that cannot be arranged is one nobody can learn. Conversations only,
     because a canvas belongs to the project rather than to this row. */
  const reorderTab = (id: string, to: number): void => {
    if (openProject === null || to >= threadTabs.length) return;
    if (!threadTabs.some((one) => one.id === id)) return;
    setDesks((current) => moveThread(current, openProject, ownerOf(id).address, to));
  };

  /* The row's presses, which have to tell a canvas from a conversation: a
     canvas is opened as a screen and closed as a view, and neither is something
     `ownerOf` can answer for. */
  const openTab = useCallback(
    (id: string) => {
      if (id.startsWith('canvas:')) {
        const which = id.slice('canvas:'.length);
        setOpenCanvases((held) => held.includes(which) ? held : [...held, which]);
        setCanvasTrouble(null);
        goToScreen('canvas');
        startScreen(() => setCanvasAt(which));
        return;
      }
      void goToTabRef.current(id);
    },
    [goToScreen, startScreen],
  );

  const closeTabRow = useCallback((id: string) => {
    if (id.startsWith('canvas:')) {
      const which = id.slice('canvas:'.length);
      setOpenCanvases((held) => held.filter((one) => one !== which));
      // Closing a tab closes the view. The drawing stays, and the run — if one
      // is going — carries on in the shell where nobody's window can lose it.
      setCanvasAt((was) => (was === which ? null : was));
      return;
    }
    void closeTabRef.current(id);
  }, []);

  tabRow.handles(async (id) => openTab(id), async (id) => closeTabRow(id));

  const tabAt =
    openProject === null || desk === null
      ? canvasAt === null
        ? null
        : `canvas:${canvasAt}`
      : canvasAt !== null
        ? `canvas:${canvasAt}`
        : keyOf(openProject, desk.address ?? '');
  tabRow.drawn(
    tabs.map((one) => one.id),
    tabAt,
    tabs.find((one) => one.state === 'asking')?.id,
  );

  /* An account paid for by its own plan is not billed per use, so the meter
     must stop quoting a per-use figure at it as though it were a bill. */
  const onAPlan =
    connection?.providers.find(
      (provider) => provider.providerId === connection.chosen?.providerId,
    )?.subscription === true;
  const hasOverview =
    desk !== null &&
    ((desk.overview?.repos?.length ?? 0) > 0 ||
      desk.overview?.git !== null ||
      research.length > 0 ||
      chat.references.length > 0 ||
      desk.versions.length >= 2);
  if (desk !== null && hasOverview) overviewSeen.current.add(desk.path);
  // The panel steps aside while a file has the column: there is not room for
  // both, and the file is what somebody asked for.
  const overviewed = desk !== null && panelOpen && !(readingWhole && reading !== null);
  const panelShown = overviewed && (!tight || panelOver);

  // The pill that takes you back to the live preview. It earns its place the
  // moment there is an address to go to — nothing here is worth a button before
  // the work is actually being served.
  const previewUrl = desk?.overview?.preview ?? null;
  pageAtNow.current = pageAt ?? previewUrl;
  const pillShown = desk !== null && (previewUrl !== null || progress !== null);
  const pillLabel = progress !== null ? progress.says : PREVIEW;
  // A folder holding several projects has nothing at the top level to serve —
  // what runs lives inside one of them, and its row is where it is started.
  const severalProjects = (desk?.overview?.repos?.length ?? 0) >= 2;

  /* A folder holding several projects has no history of its own, so "no project
     chosen" cannot mean the parent — it means the first one. */
  const actingRepo = ((): string | null => {
    const inside = desk?.overview?.repos ?? [];
    return inside.length === 0 ? null : (inside[0]?.name ?? null);
  })();
  actingRepoNow.current = actingRepo;
  const historyRepo = ((): string | null => {
    const inside = desk?.overview?.repos ?? [];
    if (inside.length === 0) return null;
    return inside.find((one) => one.name === graphRepo)?.name ?? inside[0]?.name ?? null;
  })();

  /* Only over a project: there is nothing to have run anywhere else. */
  const commandsHere = commandsOpen && desk !== null;

  return (
    <main
      className={`app scroll--auto ${empty ? "app--empty" : ""} ${overviewed && canvasHere === null && otherPane === null ? "app--overviewed" : ""} ${panelShown && tight ? "app--panelover" : ""} ${otherPane !== null ? "app--panes" : ""} ${canvasHere !== null ? "app--canvas" : ""} ${shelved ? "app--shelved" : ""} ${shelved && !shelfOpen ? "app--shelfclosed" : ""} ${pane === "split" ? "app--split" : ""} ${pane === "whole" ? "app--whole" : ""} ${readingWhole && reading !== null ? "app--reading" : ""} ${commandsHere ? "app--commands" : ""}`}
      ref={scrollRef}
    >
      {bridge.desktop || desk !== null ? (
        <div className="topbar">
          {/* The row of what is open. It replaces nothing — the project's own
              name stays as the way into its other conversations — but it is
              where switching actually happens once there is more than one. */}
          {desk !== null ? (
            <Tabs
              tabs={tabs}
              at={tabAt}
              onOpen={openTab}
              onClose={closeTabRow}
              onNew={() => {
                void swapConversation(null);
              }}
              onReorder={reorderTab}
              // Beside New, where the hand already is: somebody choosing a
              // conversation is looking at this row, and the second pane shows
              // the same chat beside itself.
              onSplit={splitPane}
            />
          ) : null}

          <div className="topbar__project">
            {desk === null ? null : (
              <button
                type="button"
                className="topbar__name"
                onClick={() => setSwitching((was) => !was)}
                aria-expanded={switching}
                aria-haspopup="menu"
              >
                {desk.name}
                <svg
                  width="9"
                  height="9"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M2.5 4.5 6 8l3.5-3.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}

            {switching && recent !== null ? (
              <div className="topbar__switcher" role="menu">
                <Suspense fallback={null}>
                  <ProjectMenu
                    projects={recent}
                    openPath={openProject}
                    onOpen={(project) => void open(project.path)}
                    onForget={(project) => void forget(project)}
                    onBrowse={() => void browse()}
                    editor={editor}
                    onOpenInEditor={openInEditor}
                    onRevealFolder={revealFolder}
                    showMe={preferences.showMe}
                    onShowMe={changeShowMe}
                    onShowFiles={() => {
                      setSwitching(false);
                      showFiles();
                    }}
                    onPreview={() => {
                      if (!severalProjects) {
                        void seeIt();
                        return;
                      }
                      if (pane === 'off') void seeIt(undefined, undefined, panelRepoNow.current ?? undefined);
                      else movePane('split');
                    }}
                    onAccount={openConnect}
                    onAddMore={openAddMore}
                  />
                </Suspense>
              </div>
            ) : null}
          </div>

          {/* Only where the composer is not: with a project open the chip lives
              in the composer's own row, and two of them saying the same thing
              would be one too many. */}
          {picking ? (
            <div className="topbar__thinking">
              <ThinkingWith
                state={connection}
                onSelect={selectModel}
                onConnect={openConnect}
                onThinking={changeThinking}
                bare
              />
            </div>
          ) : null}

          {desk === null ? null : (
            <div className="topbar__tools">
              {pillShown ? (
                <button
                  type="button"
                  className="previewpill"
                  /* In a folder holding several projects, whichever one the
                     panel is showing is the one meant. */
                  onClick={() => {
                    if (!severalProjects) {
                      void seeIt();
                      return;
                    }
                    if (pane === 'off') void seeIt(undefined, undefined, panelRepoNow.current ?? undefined);
                    else movePane('split');
                  }}
                  disabled={busy || (progress !== null && !progress.done)}
                >
                  {pillLabel}
                </button>
              ) : null}
              <button
                type="button"
                className={`topbar__tool ${commandsHere ? 'topbar__tool--on' : ''}`}
                aria-pressed={commandsHere}
                aria-label="Commands and terminal"
                title={`Commands and terminal ${keyed('mod+`')}`}
                onClick={() => setCommandsOpen((was) => !was)}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="2" y="3" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M4.75 6.25 6.5 8l-1.75 1.75M8.25 10h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                type="button"
                className={`topbar__tool ${panelShown ? 'topbar__tool--on' : ''}`}
                aria-pressed={panelShown}
                aria-label={panelShown ? 'Hide panel' : 'Show panel'}
                title={`${panelShown ? 'Hide' : 'Show'} panel ${keyed('mod+shift+b')}`}
                onClick={turnPanel}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="2" y="3" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M10 3v10" stroke="currentColor" strokeWidth="1.3" />
                  {panelShown ? <path d="M10 3h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2z" fill="currentColor" opacity="0.5" /> : null}
                </svg>
              </button>
            </div>
          )}

        </div>
      ) : null}

      <AskAnything
        things={reachable}
        open={asking}
        onOpenChange={setAsking}
        onPick={pick}
      />

      {shelved ? (
        <Sidebar
          projects={recent ?? []}
          openPath={openProject}
          onOpen={(project) => void open(project.path)}
          onBrowse={() => void browse()}
          pinned={chat.references}
          shared={sharedContext}
          onShare={shareWithProject}
          onStopSharing={stopSharing}
          conversations={conversations}
          openConversation={inConversation}
          onOpenConversation={(path) => void swapConversation(path)}
          onContinueConversation={(path) => void startFrom(path, "continue")}
          onForkConversation={(path) => void startFrom(path, "fork")}
          onArchiveConversation={(path, on) => void archiveConversation(path, on)}
          pinnedChats={preferences.pinnedChats}
          onPinConversation={pinConversation}
          onStopConversation={(path) => void stopConversation(path)}
          working={workingHere}
          // A copy of the project is made with git, and a Mac without it has no
          // other press behind this one. Offered anyway, it is a press that
          // comes back a failure.
          {...(gitIsMissing(appFacts) ? {} : { onNewWorktree: () => setWorktreeOpen(true) })}
          onNewConversation={() => void swapConversation(null)}
          open={shelfOpen}
          onToggle={() => setShelfOpen((was) => !was)}
          onAsk={() => setAsking(true)}
          onHistory={() => {
            goToScreen("graph");
            startScreen(() => setGraphOpen(true));
          }}
          onCanvas={() => openCanvas()}
          onReviewQueue={() => {
            goToScreen("review");
            startScreen(() => setReviewQueueOpen(true));
            refreshReviewQueue();
          }}
          reviewsWaiting={waitingToReview(reviewQ)}
          onReviews={() => {
            goToScreen("reviews");
            startScreen(() => setReviewsOpen(true));
          }}
          onSkills={() => {
            goToScreen("skills");
            refreshSkills();
            refreshWorkflows();
            startScreen(() => setSkillsOpen(true));
          }}
          onAddMore={() => {
            goToScreen("add-more");
            openAddMore();
          }}
          onDeleteConversation={(path) => void deleteConversation(path)}
          ownCopy={ownCopyHere}
          onBringWorkBack={(path) => void bringWorkBack(path)}
          onThrowWorkAway={(path) => void throwWorkAway(path)}
          onSettings={() => {
            goToScreen("settings");
            startScreen(() => setSettingsOpen(true));
            // Read when the sheet opens rather than kept in step: the file is
            // edited outside this window, so the only true reading is a fresh
            // one.
            const path = openProject;
            void bridge
              .alwaysDoes(
                path === null
                  ? undefined
                  : {
                      project: path,
                      ...(panelRepoNow.current === null ? {} : { repo: panelRepoNow.current }),
                    },
              )
              .then((answer) => {
                if (answer.ok) setAlwaysNow(answer.value);
              });
            // Which editors and terminals are installed, for the two rows that
            // offer the choice. Read here for the same reason: apps come and go.
            void bridge.appsHere().then((answer) => {
              if (answer.ok) setAppsHere(answer.value);
            });
          }}
        />
      ) : null}

      {/* Everything this window can do, by name. Built here because every action
          it offers already lives here; the list is the same one the keys use. */}
      {/* The change in the folder, hunk by hunk. Keeping a subset takes the
          rest back out, which is a real edit — so it snapshots first. */}
      <Suspense fallback={changesOpen ? arriving('Changes') : null}>
        <Changes
          open={changesOpen}
          diff={changeText}
          busy={busy}
          onClose={() => setChangesOpen(false)}
          onExplain={(file, line) => {
            setChangesOpen(false);
            void wordsAboutChanges().then((words) => {
              const asked = words.explain(file, line);
              void deliver(asked, sizeUp(asked), { lookFirst: false, queue: 'followUp' });
            });
          }}
          onFix={(file, line) => {
            setChangesOpen(false);
            void wordsAboutChanges().then((words) => {
              const asked = words.fix(file, line);
              void deliver(asked, sizeUp(asked), { lookFirst: false, queue: 'followUp' });
            });
          }}
          onWider={async (file, context) => {
            const answer = await bridge.changesWider(file, context, changeFrom.current);
            return answer.ok ? answer.value : null;
          }}
          onKeep={(kept) => {
            const whole = changeText ?? '';
            setChangesOpen(false);
            void import("./diff/hunks").then(({ parseDiff, undoOf }) => {
              const keeping = new Set(parseDiff(kept).flatMap((one) => one.hunks).map((one) => one.id));
              // What was NOT kept is what to undo. Built from the whole change so
              // the line numbers on the way out are the ones on the way in — and
              // left where they are, because this is applied in reverse against a
              // file that still holds every piece.
              const dropping = undoOf(parseDiff(whole), (hunk) => !keeping.has(hunk.id));
              if (dropping.trim() === '') return;
              void bridge
                .changesDrop(dropping, changeFrom.current)
                .then((answer) => {
                  if (!answer.ok) troubleHere(answer.trouble);
                  else if (openProject !== null) void refreshOverview(openProject);
                });
            });
          }}
        />
      </Suspense>

      <Suspense fallback={null}>
        <Palette
          open={paletteOpen}
          commands={everyCommand}
          onClose={() => setPaletteOpen(false)}
          onOpenSetting={(id) => {
            setSettingsAt(id);
            startScreen(() => setSettingsOpen(true));
          }}
        />
      </Suspense>

      <Suspense fallback={connectedOpen ? arriving('Other tools') : null}>
        <Connected
          open={connectedOpen}
          state={connected}
          onClose={() => setConnectedOpen(false)}
          onCheck={async (name) => {
            const answer = await bridge.connectedCheck(name);
            return answer.ok ? answer.value : { state: 'would-not-start', because: answer.trouble.because };
          }}
          onSave={async (tools) => {
            const answer = await bridge.connectedSave(
              tools,
              openProject === null ? {} : { project: openProject },
            );
            if (answer.ok) setConnected(answer.value);
            else troubleHere(answer.trouble);
          }}
          onGetHelper={async (id) => {
            const answer = await bridge.getHelper(id);
            if (answer.ok) return { ok: true, value: answer.value };
            troubleHere(answer.trouble);
            return { ok: false };
          }}
        />
      </Suspense>

      <Suspense fallback={skillsOpen ? arriving('Skills') : null}>
        <Skills
          open={skillsOpen}
          skills={skills}
          workflows={workflows}
          onClose={() => setSkillsOpen(false)}
          onRefresh={refreshSkills}
          onOpen={async (skill) => {
            const answer = await bridge.skillText(skill.id);
            return answer.ok ? answer.value : null;
          }}
          onUse={(insert) => handIn((was) => draftWith(was, insert))}
          onOpenFile={(skill) => {
            const where: Where = openProject === null ? {} : { project: openProject };
            void bridge.openSkillFile(skill.id, where);
          }}
          onAddMore={openAddMore}
        />
      </Suspense>

      <Suspense fallback={settingsOpen ? arriving(settingsWords.title) : null}>
        <Settings
          open={settingsOpen}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsAt(null);
          }}
          startAt={settingsAt}
          showMe={preferences.showMe}
          theme={theme}
          onTheme={changeTheme}
          onToggleShowMe={() => changeShowMe(!preferences.showMe)}
          always={alwaysNow}
          onAlwaysWrite={writeAlways}
          editors={appsHere.editors}
          terminals={appsHere.terminals}
          opensIn={{ editor: preferences.editor, terminal: preferences.terminal }}
          onOpensIn={changeOpensIn}
          myChrome={usesMyChrome(preferences.myChrome, desk?.path)}
          onToggleMyChrome={() => {
            const path = desk?.path;
            if (path === undefined) return;
            const next = { ...preferences.myChrome, [path]: !usesMyChrome(preferences.myChrome, path) };
            setPreferences((was) => ({ ...was, myChrome: next }));
            void bridge.setPreference('myChrome', next).then((answer) => {
              if (answer.ok) setPreferences(answer.value);
            });
          }}
          keepLogins={keepsLogins(preferences.keptLogins, desk?.path)}
          onToggleKeepLogins={() =>
            changeKeepLogins(!keepsLogins(preferences.keptLogins, desk?.path))
          }
          computerUse={preferences.computerUse}
          onComputerUse={changeComputerUse}
          computerStatus={computerStatus}
          onRefreshComputerStatus={refreshComputerStatus}
          onOpenComputerSettings={openComputerSettings}
          onGo={openSettingsLink}
          customAgents={preferences.customAgents}
          onCustomAgents={(next) => {
            setPreferences((was) => ({ ...was, customAgents: next }));
            void bridge.setPreference('customAgents', next).then((answer) => {
              if (answer.ok) setPreferences(answer.value);
            });
          }}
          version={version ?? undefined}
          storage={storage}
          onCopyDiagnostics={() => {
            void bridge.diagnostics().then((answer) => {
              if (!answer.ok) return;
              void navigator.clipboard.writeText(answer.value).then(
                () => say(DIAGNOSTICS_COPIED),
                () => undefined,
              );
            });
          }}
          onClearFolder={(name) => {
          void bridge.clearFolder(name).then((answer) => {
            if (answer.ok) setStorage(answer.value);
          });
        }}
        trash={trash}
        onTrashRestore={trashHere.restore}
        onTrashEmpty={trashHere.empty}
        migration={migration}
        onMigrationCheck={movedHere.check}
        onShowBackups={movedHere.backups}
        onClearFinishedWork={() => {
            void bridge.clearFinishedWork().then((answer) => {
              if (!answer.ok) return;
              setStorage((was) => (was === null ? was : { ...was, says: answer.value.says, couldClear: 0 }));
              say(clearedWords(answer.value.removed, answer.value.freed));
            });
          }}
          caps={saysCaps(capsNow())}
          appearance={preferences.appearance}
          onAppearance={changeAppearance}
          showingDark={markFor(theme) === 'dark'}
          ownStyles={ownStyles ?? undefined}
          onReloadStyles={loadOwnStyles}
          onMac={ON_MAC}
          bindings={bindings}
          onBind={bindKey}
          connection={connection}
          onSelectModel={selectModel}
          onThinking={changeThinking}
          onConnect={openConnect}
          advisor={preferences.advisor}
          onAdvisor={selectAdvisor}
          advisorThinking={preferences.advisorThinking}
          onAdvisorThinking={setAdvisorThinking}
          advisorGates={preferences.advisorGates}
          onAdvisorGate={setAdvisorGate}
          addons={preferences.addons}
          onAddons={setAddons}
          addonsHere={addonsHere}
          openTo={openTo}
          onOpenTo={changeOpenTo}
          shelfAtLaunch={shelfAtLaunch}
          onShelfAtLaunch={changeShelfAtLaunch}
          nameConversations={preferences.nameConversations}
          snapBeforeApply={preferences.snapBeforeApply}
          replyLanguage={preferences.replyLanguage}
          onReplyLanguage={(says) => changePreference('replyLanguage', says)}
          whenRunFinishes={preferences.whenRunFinishes}
          whenSomethingNeedsYou={preferences.whenSomethingNeedsYou}
          notifySound={preferences.notifySound}
          badgeDock={preferences.badgeDock}
          onBehaviour={changePreference}
          onTelling={(which: 'whenRunFinishes' | 'whenSomethingNeedsYou', told: Telling) =>
            changePreference(which, told)
          }
        />
      </Suspense>

      <Suspense fallback={usageOpen ? arriving('What this cost') : null}>
        <Usage
          open={usageOpen}
          spent={desk?.spent ?? null}
          onClose={() => setUsageOpen(false)}
          onTokens={() =>
            bridge.tokenUsage().then((answer) => (answer.ok ? answer.value : null))
          }
          limit={ceiling}
          onLimit={setLimit}
          onOpenConversation={(path) => {
            setUsageOpen(false);
            void swapConversation(path);
          }}
          onExport={(csv) => void bridge.exportSpend(csv)}
        />
      </Suspense>

      {commandsHere && desk !== null ? (
        <Suspense fallback={null}>
          <Commands
            open
            onClose={() => setCommandsOpen(false)}
            turns={chat.turns}
            servers={running}
            terminal={{
              workspace: desk.path,
              conversation: desk.address,
              open: terminalOpen,
              onOpen: setTerminalOpen,
            }}
            onSaid={(id) =>
              bridge
                .runningSaid(id, {
                  project: desk.path,
                  ...(desk.address == null ? {} : { conversation: desk.address }),
                })
                .then((answer) => (answer.ok ? answer.value : ''))
            }
            page={pane === 'off' ? null : pageAt}
            onPageSaid={() =>
              bridge
                .pageSaid({
                  project: desk.path,
                  ...(desk.address == null ? {} : { conversation: desk.address }),
                })
                .then((answer) => (answer.ok ? answer.value : []))
            }
            onOpenAddress={(address) => {
              setPageAt(address);
              movePane('split');
            }}
            onStop={(id) => {
              void bridge
                .stopRunning(id, {
                  project: desk.path,
                  ...(desk.address == null ? {} : { conversation: desk.address }),
                })
                .then((answer) => {
                  if (answer.ok) setRunning(answer.value);
                });
            }}
          />
        </Suspense>
      ) : null}

      <div className="app__column" ref={contentRef}>
        {/* Above everything, and outside the question of what is open: a
            missing git is not a conversation's problem, and on a first launch
            this is the only thing on screen. */}
        <AppWide
          notices={stillShowing(appFacts, appAway)}
          onPutAway={(id) => setAppAway((was) => (was.includes(id) ? was : [...was, id]))}
        />

        {/* Which pane the hand is in, once there is more than one. The press
            that makes a second lives at the end of the tab strip, where the
            hand already is; what is left here is the row that says where the
            hand is and the pin that decides which chat the panel reads. */}
        {desk === null || panes.open.length < 2 || reading !== null ? null : (
          <Suspense fallback={null}>
            <PaneBand
              panes={paneRows}
              pinned={null}
              onFocus={focusOn}
              onClose={dropPane}
            />
          </Suspense>
        )}

        {/* The file sits where the reading happens rather than squeezed into
            the panel: a column of code is prose-width, not sidebar-width. */}
        {reading !== null ? (
          <div className="app__file">
            <Suspense fallback={null}>
              <FileView
                path={reading.path}
                text={reading.text}
                trouble={reading.trouble}
                onAsk={(path, from, to) => {
                  setReading(null);
                  const asked = `Tell me about @${path}:${String(from)}-${String(to)}`;
                  void deliver(asked, sizeUp(asked), { lookFirst: false, queue: 'followUp' });
                }}
                onClose={() => setReading(null)}
              />
            </Suspense>
          </div>
        ) : null}

        {picking ? (
          <ProjectPicker
            projects={recent ?? []}
            onOpen={(project) => void open(project.path)}
            onForget={(project) => void forget(project)}
            onBrowse={() => void browse()}
          />
        ) : undecided ? null : desk === null || chat.turns.length === 0 ? (
          <Welcome
            onUse={(said) => handIn(() => said)}
            project={desk?.name ?? null}
            onPickDocument={async () => {
              const answer = await bridge.chooseDocument(desk === null ? undefined : { project: desk.path });
              return answer.ok ? answer.value : null;
            }}
            onStartBuild={(source) => {
              // The document is stored under the project, then the build brief
              // goes into the conversation so the agent reads it against the
              // code and plans the work in view, task by task.
              // The brief only goes in once there is a plan behind it. Sent
              // regardless, a start that failed left the agent building against
              // a tracker that never appeared, and nothing said why.
              void bridge
                .buildStart(source, desk === null ? undefined : { project: desk.path })
                .then((answer) => {
                  if (!answer.ok) {
                    troubleAt(desk === null ? {} : { project: desk.path }, answer.trouble);
                    return;
                  }
                  if (desk !== null) void refreshBuildPlan(desk.path);
                  void import("./work/buildbrief").then(({ asBuildRequest }) => {
                    void send(asBuildRequest(source.text, source.instruction));
                  });
                })
                .catch(() => {
                  if (desk !== null) void refreshBuildPlan(desk.path);
                });
            }}
          />
        ) : (
          <>
            {/* Above the thread and outside it: a read-only fact belongs to the
                view, not to the conversation, and a card inside the thread
                would read as something the agent said. The history below is
                still readable, which is the whole of what opening read-only
                means. */}
            {unavailable === null ? null : (
              <Suspense fallback={null}>
                <Recovery
                  trouble={unavailable}
                  onRelink={() => void relinkConversation()}
                  onContinue={continueFromHere}
                  choosing={relinking}
                />
              </Suspense>
            )}

            {finding === null ? null : (
              <Suspense fallback={null}>
                <FindInThread
                  turns={chat.turns}
                  term={finding}
                  at={foundAt}
                  onTerm={(next) => {
                    setFinding(next);
                    setFoundAt(null);
                  }}
                  onAt={(turn, showFrom) => {
                    setFoundAt(turn);
                    // Bringing a result into view has to draw it first.
                    setDrawing((was) => Math.max(was, showFrom));
                  }}
                  onClose={() => {
                    setFinding(null);
                    setFoundAt(null);
                  }}
                />
              </Suspense>
            )}

            {(() => {
              /* Nobody reopens a sitting to read the top of it. A conversation
                 of ten thousand turns draws its last few hundred, and the rest
                 is one press away. */
              /* A step that took a picture stays on its own line: a picture
                 folded into a collapsed run is a picture nobody sees. So does
                 the advisor — nobody asked for a second model, so the line is
                 the only evidence it happened, and a fold hides it. */
              const apart = new Set<string>();
              for (const turn of chat.turns) {
                if (turn.kind !== 'did') continue;
                if (turn.shown !== undefined || isAdvisor(turn.label)) apart.add(turn.id);
              }
              /* Only the rows on screen are in the document; the rest are two
                 blocks of empty room and the arithmetic in `lib/windowed.ts`.
                 The row this draws is the row the thread has always drawn, so
                 the spacing, the mark a search lands on and the last thing said
                 are all unchanged. */
              const {
                rows: all,
                earlier,
                lastReply: lastIdx,
                stands: boundaries,
              } = drawnFrom(chat.turns, drawing, apart);
              /* Only the rows on screen are in the document; the rest are two
                 blocks of empty room and the arithmetic in `lib/windowed.ts`.
                 The row this draws is the row the thread has always drawn, so
                 the spacing, the mark a search lands on and the last thing said
                 are all unchanged. */
              return (
                <ThreadRows
                  rows={all}
                  scroller={scrollRef}
                  hidden={readingWhole && reading !== null}
                  bring={foundId}
                  lead={
                    earlier === 0 ? null : (
                      <button
                        type="button"
                        className="thread__earlier"
                        onClick={() => setDrawing((was) => was + AT_FIRST)}
                      >
                        {threadWords.earlier(earlier)}
                      </button>
                    )
                  }
                  draw={(row, idx, mark) =>
                    row.kind === "steps" ? (
                      <div className="thread__row" ref={mark}>
                        <Steps steps={row.steps} showMe={preferences.showMe} />
                      </div>
                    ) : (
                      <div
                        ref={mark}
                        className={`thread__row ${row.turn.id === foundId ? 'thread__row--found' : ''}`}
                        data-turn={row.turn.id}
                      >
                        {/* Its own boundary: one row's code arriving must not
                            hold up the column, and a row that is not drawn
                            yet is a row that has nothing to say yet. */}
                        <Suspense fallback={null}>
                          <Turnstile
                            turn={row.turn}
                            onRespond={(turnId, callId, decision) =>
                              respond(drawnFor, turnId, callId, decision)
                          }
                          onAnswerAsked={(turnId, answers) =>
                            answerAsked(drawnFor, turnId, answers)
                          }
                          onDismiss={(turnId) => dismiss(drawnFor, turnId)}
                          onAnswerEstimate={(turn, go) => answerEstimate(drawnFor, turn, go)}
                          onAnswerPlan={(turnId, go, chosen) =>
                            answerPlan(drawnFor, turnId, go, chosen)
                          }
                          onAskForAPlanAgain={(turnId) => askForAPlanAgain(drawnFor, turnId)}
                          onFixReview={(turnId) => fixReview(drawnFor, turnId)}
                          onPostReview={postReview}
                          showMe={preferences.showMe}
                          isLast={idx === lastIdx}
                          saidBy={boundaries.get(row.turn.id) ?? null}
                          onForkHere={forkHere}
                          // The newest exchange is the one still being
                          // written while this conversation is working, and
                          // the shell refuses a fork of a boundary that has
                          // not finished happening.
                            forkWaits={frontBusy && idx === all.length - 1}
                          />
                        </Suspense>
                      </div>
                    )
                  }
                  trail={
                    <>
                      {frontBusy && !runningNow ? <WorkingMark /> : null}
                      {/* The run sits at the end of the conversation, next to
                          the box, because it is the newest thing anybody has to
                          say about the page and the next message is usually
                          about it. */}
                      {finishedRun !== null &&
                      finishedRun.owner === keyOf(desk.path, desk.address ?? '') ? (
                        <p className="threadnote">
                          Worked for {durationInWords(finishedRun.seconds)}
                        </p>
                      ) : null}
                    </>
                  }
                />
              );
            })()}
          </>
        )}

        {pickerTrouble === null ? null : (
          <ErrorCard
            what={pickerTrouble.trouble.what}
            because={pickerTrouble.trouble.because}
            actionLabel={pickerTrouble.trouble.actionLabel}
            onAction={() => {
              const gone = pickerTrouble.path;
              setPickerTrouble(null);
              if (gone !== "") void forget({ path: gone });
            }}
            technicalDetails={pickerTrouble.trouble.details}
          />
        )}

        {picking || undecided ? null : (
          <div className="app__composer">
            {/* Only once somebody has scrolled away from the end, and quiet even
                then: it is an offer, not an alert. It stays in the document while
                it is hidden so the transition works in both directions, and goes
                inert so the keyboard cannot land on something invisible. */}
            <button
              type="button"
              className={`jump ${empty || isAtBottom ? "" : "jump--shown"}`}
              onClick={jumpToLatest}
              inert={empty || isAtBottom}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M8 3v10M8 13l-4.5-4.5M8 13l4.5-4.5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Jump to latest
            </button>

            {/* A document-to-build keeps its progress above the box, one quiet
                line collapsed, the checklist behind it. It is the same fold the
                steps have, and nothing about the build is lost if the window
                closes — the plan is written down and reopened. */}
            {buildPlan !== null && buildPlan.path === desk?.path && buildPlan.plan.total > 0 ? (
              <Suspense fallback={null}>
                <BuildProgress
                  plan={buildPlan.plan}
                  running={frontBusy}
                  project={buildPlan.path}
                  carryingOn={
                    carryingOn[keyOf(buildPlan.path, buildPlan.plan.address)] ?? null
                  }
                  onStopCarryingOn={() => {
                    void bridge.continuationStop({
                      project: buildPlan.path,
                      ...(buildPlan.plan.address === ''
                        ? {}
                        : { conversation: buildPlan.plan.address }),
                    });
                  }}
                />
              </Suspense>
            ) : null}

            {/* Both bands sit above the composer rather than in the panel on
                the right: that panel is a reading of what has happened, and
                these two are what is happening. */}
            {angles.length === 0 ? null : (
              <Suspense fallback={null}>
                <HelperRail
                  helpers={angles}
                  onOpen={(at) => {
                    goToScreen("helpers");
                    startScreen(() => setHelpersAt({ at }));
                  }}
                />
              </Suspense>
            )}
            {waitingHere.length === 0 && queuedForWorkspace.length === 0 ? null : (
              <Suspense fallback={null}>
                <InLine
                  waiting={waitingHere}
                  queued={queuedForWorkspace}
                  onTake={takeBack}
                  onNewWorktree={() => setWorktreeOpen(true)}
                />
              </Suspense>
            )}

            {/* Finished work that has not touched the folder yet. One quiet row
                where the hand already is, because a review nobody can see is a
                review nobody does. */}
            {waitingToReview(reviewQ) === 0 ? null : (
              <button
                type="button"
                className="reviewband"
                onClick={() => {
                  goToScreen('review');
                  startScreen(() => setReviewQueueOpen(true));
                  refreshReviewQueue();
                }}
              >
                <span className="reviewband__dot" aria-hidden="true" />
                <span className="reviewband__say">
                  {reviewWords.badge(waitingToReview(reviewQ))}
                </span>
                <span className="reviewband__go">{reviewWords.openDiff}</span>
              </button>
            )}

            {/* Servers and watchers outlive the sentence that started them, so
                they sit above the composer rather than inside the conversation. */}
            {running.length === 0 ? null : (
              <Suspense fallback={null}>
            <Running
              pieces={running}
              onOpen={(address) => {
                setPageAt(address);
                movePane('split');
              }}
              onStop={(id) => {
                const here = currentDesk(desksNow.current);
                void bridge.stopRunning(id, {
                  ...(here === null ? {} : { project: here.path }),
                  ...(here?.address == null ? {} : { conversation: here.address }),
                }).then((answer) => {
                  if (answer.ok) setRunning(answer.value);
                });
              }}
            />
              </Suspense>
            )}

            <Composer
              onSend={hand}
              onQueue={hand}
              onStop={halt}
              // A conversation whose folder is gone can be read and not written
              // to, and the box says so rather than swallowing the message.
              {...(unavailable === null ? {} : { readOnly: unavailable.because })}
              figmaLinked={(connected?.tools ?? []).some((one) => one.name === 'figma')}
              onLinkFigma={letFigmaIn}
              autoFocus
              // Busy is this conversation's own live stream, not a background
              // turn in another tab — a tab working beside you must not turn
              // your Send into Stop or its own work into a wait.
              busy={frontBusy}
              waiting={desk !== null && holding[keyOf(desk.path, desk.address ?? '')] === true}
              onWait={waitForMe}
              draft={draft}
              onDraftChange={keepDraftAt(boxOwner)}
              attachments={attachments}
              onCanvas={(says, box) => {
                // The composer's own rows, kept exactly as its send keeps them:
                // by content id, so a flow file holds ids and never bytes.
                const project = desksNow.current.current;
                if (project === null) return;
                if (says.trim() === '' && box.length === 0) { openCanvas(); return; }
                void keepBoxAttachments(box).then((ids) =>
                  newCanvas({ says, attachments: ids }, project),
                ).catch((cause: unknown) => {
                  if (desksNow.current.current === project) setCanvasTrouble(String(cause));
                });
              }}
              connection={connection}
              room={room}
              tidying={tidying}
              onTidy={tidyNow}
              howFar={howFar}
              onHowFar={setHowFar}
              {...(desk === null ? {} : { project: desk.path, conversation: desk.address })}
              onComposerPopoverOpenChange={setComposerPopoverOpen}
              plans={plans}
              onPlans={handlePlans}
              onSelectModel={selectModel}
              advisor={preferences.advisor}
              onAdvisor={selectAdvisor}
              advisorThinking={preferences.advisorThinking}
              onAdvisorThinking={setAdvisorThinking}
              onMoreAdvisor={() => {
                setSettingsAt('model');
                startScreen(() => setSettingsOpen(true));
              }}
              longJobs={longJobs}
              onConnect={openConnect}
              onThinking={changeThinking}
              skills={skills}
              tree={
                desk === null
                  ? []
                  : (files[desk.path]?.files ?? []).map((one) => ({ path: one.path, folder: false }))
              }
              workflows={workflows}
              onAttachmentsChange={fillBox}
            />
          </div>
        )}
      </div>

      {/* The pane beside the focused one, when there is one.
          
          It is drawn from the same desk as the column — every open conversation
          of this project is held whole — so this is a second view of one
          conversation and never a second session. What it does not do is take
          typing: the hand is in the focused pane, and this one is for reading
          what is happening next to what you are working on. That is what makes
          two panes useful rather than two half-windows. */}
      {otherPane !== null && otherPane.conversation !== null && desk !== null ? (
        <aside className="beside" aria-label={`Pane showing ${titleOf(conversationIn(desk, otherPane.conversation).turns)}`}>
          <header className="beside__head">
            <h2 className="beside__name">
              {titleOf(conversationIn(desk, otherPane.conversation).turns)}
            </h2>
            <button type="button" onClick={() => focusOn(otherPane.id)}>Focus</button>
            <button type="button" aria-label="Close secondary pane" onClick={() => dropPane(otherPane.id)}>Close</button>
          </header>
          <div className="beside__scroll scroll--auto" ref={besideRef}>
            <ThreadRows
              rows={drawnFrom(conversationIn(desk, otherPane.conversation).turns, AT_FIRST).rows}
              scroller={besideRef}
              draw={(row, idx, mark) =>
                row.kind === 'steps' ? (
                  <div className="thread__row" ref={mark}>
                    <Steps steps={row.steps} showMe={preferences.showMe} />
                  </div>
                ) : (
                  <div className="thread__row" ref={mark}>
                    <Suspense fallback={null}>
                      <Turnstile
                        turn={row.turn}
                        onRespond={(turnId, callId, decision) =>
                          respond(ownerThere, turnId, callId, decision)
                        }
                      onAnswerAsked={(turnId, answers) =>
                        answerAsked(ownerThere, turnId, answers)
                      }
                      onDismiss={(turnId) => dismiss(ownerThere, turnId)}
                      onAnswerEstimate={(turn, go) => answerEstimate(ownerThere, turn, go)}
                      onAnswerPlan={(turnId, go, chosen) =>
                        answerPlan(ownerThere, turnId, go, chosen)
                      }
                      onAskForAPlanAgain={(turnId) => askForAPlanAgain(ownerThere, turnId)}
                      onFixReview={(turnId) => fixReview(ownerThere, turnId)}
                      onPostReview={postReview}
                      showMe={preferences.showMe}
                      isLast={idx === allThere - 1}
                      onForkHere={(said) => forkHere(said, ownerThere)}
                        forkWaits={busyThere && idx === allThere - 1}
                      />
                    </Suspense>
                  </div>
                )
              }
              trail={busyThere ? <WorkingMark /> : null}
            />
          </div>
        </aside>
      ) : null}

      {overviewed && canvasHere === null && otherPane === null && desk !== null ? (
        <Overview
          key={keyOf(desk.path, desk.address ?? '')}
          tokens={tokensHere}
          tab={panelTab}
          onTab={setPanelTab}
          files={
            <Suspense fallback={null}>
              <Files
                files={files[desk.path]?.files ?? []}
                selected={reading?.path ?? null}
                onSelect={readFile}
              />
            </Suspense>
          }
          /* Only this conversation's finished work. The queue is the project's,
             but the panel is the chat's, and a project list drawn under a chat
             heading reads as this chat's state. Project-wide work has its own
             screen, which names the chat behind every row. */
          waitingHere={reviewQ.filter(
            (one) => desk.address !== null && one.address === desk.address,
          )}
          view={{
            now: nowThere,
            git: desk.overview?.git ?? null,
            repos: desk.overview?.repos ?? [],
            repoVersions: desk.repoVersions,
            research,
            references: chat.references,
            versions: desk.versions,
            kept: preferences.kept[desk.path] ?? [],
            putBack: desk.putBack,
            spent: desk.spent,
            onAPlan,
            ceiling,
            busy,
            showMe: preferences.showMe,
            artifacts: desk.overview?.artifacts ?? [],
            swatches: desk.overview?.swatches ?? [],
            away: awayHere,
            clock: now,
            /* Four numbers that were on four screens. The steps come from the
               list the model owns, the rest from the goal file. */
            goal:
              goalChip.goal === null
                ? null
                : {
                    objective: goalChip.goal.objective,
                    status: goalChip.goal.status,
                    done: buildPlan?.path === desk?.path ? (buildPlan?.plan.done ?? 0) : 0,
                    total: buildPlan?.path === desk?.path ? (buildPlan?.plan.total ?? 0) : 0,
                    elapsed: goalElapsed(goalChip.goal),
                    rounds: goalChip.goal.iterations,
                  },
          }}
          onPutBack={(versionId, repo) => void putBack(versionId, repo)}
          onName={(versionId, name, repo) => void nameVersion(versionId, name, repo)}
          onKeep={keepVersion}
          onDismissPutBack={dismissPutBack}
          onShowSplit={() => void showSplit()}
          onLimit={setLimit}
          onOpenGraph={(repo) => {
            goToScreen("graph");
            setGraphRepo(repo ?? null);
            startScreen(() => setGraphOpen(true));
          }}
          onSwitchBranch={switchBranch}
          onCreateBranch={createBranch}
          onFetch={(repo) => fromOrigin((where) => bridge.fetchOrigin(where), repo)}
          onFastForward={(repo) => fromOrigin((where) => bridge.fastForward(where), repo)}
          onOpenReview={(id) => {
            goToScreen('review');
            startScreen(() => setReviewQueueOpen(true));
            refreshReviewQueue();
            if (id !== undefined) openReviewEntry(id);
          }}
          onOpenChanges={lookAtChanges}
          onWhose={(name) => {
            panelRepoNow.current = name;
            setPanelRepo((was) => (was === name ? was : name));
          }}
          onOpenFile={(file) => {
            void bridge.openInEditor(file, whereHere());
          }}
          onKeepAway={keepAway}
          onDropAway={dropAway}
          onAnswerAway={answerAway}
          onSayToAway={sayToAway}
          onCommit={async (message, repo) => {
            const where = whereHere(repo);
            const answer = await bridge.commitChanges(message, where);
            if (answer.ok) keepVersions(where, answer.value);
            else troubleAt(where, answer.trouble);
            return answer.ok;
          }}
        />
      ) : null}

      {graphOpen && desk !== null ? (
        <Suspense fallback={arriving('History')}>
          <HistoryView
            versions={historyRepo === null ? desk.versions : (desk.repoVersions[historyRepo] ?? [])}
            git={
              historyRepo === null
                ? (desk.overview?.git ?? null)
                : (desk.overview?.repos?.find((one) => one.name === historyRepo)?.git ?? null)
            }
            busy={busy}
            onClose={() => setGraphOpen(false)}
            onPutBack={(versionId) => void putBack(versionId, historyRepo ?? undefined)}
            onOpenFile={(file) => {
              void bridge.openInEditor(file, whereHere());
            }}
            repos={desk.overview?.repos ?? []}
            repo={historyRepo}
            onRepo={(name) => setGraphRepo(name)}
          />
        </Suspense>
      ) : null}

      {/* The canvas in front, drawn where a conversation would be. It is a tab,
          so the row of tabs stays above it and switching back is one press on
          something you can see. */}
      {canvasHere !== null && desk !== null ? (
        <Suspense fallback={arriving('Canvas')}>
          <CanvasView
            key={canvasHere.id}
            flow={canvasHere}
            onFlow={changeFlow}
            onStart={startCanvas}
            onStop={stopCanvas}
            onContinue={continueCanvas}
            onResume={resumeCanvas}
            connection={connection === null ? null : {
              ...connection,
              chosen: canvasHere.model ?? connection.chosen,
              chosenThinking: canvasHere.thinking ?? connection.chosenThinking,
            }}
            thinking={preferences.thinking}
            onThinking={(choice, level) => changeFlow({ ...canvasHere, model: choice, thinking: level }, desk.path)}
            onModel={(choice) => changeFlow({ ...canvasHere, model: choice, thinking: null }, desk.path)}
            onConnect={openConnect}
            standing={standingHere}
            attachments={canvasAttachments}
            onKeepAttachments={async (files) => {
              const project = desk.path;
              const incoming: PromptAttachment[] = [];
              for (const file of files) {
                const bytes = await pictureBytes(file);
                if (bytes === null) throw new Error(`Could not read ${file.name}.`);
                const mimeType = pictureType(file.name, file.type);
                incoming.push({ kind: mimeType.startsWith('image/') ? 'image' : 'document', name: file.name, mimeType, bytes });
              }
              const saved = await bridge.keepAttachments(incoming);
              if (!saved.ok) throw new Error(saved.trouble.because);
              if (saved.value.kept.length !== incoming.length) throw new Error('Some attachments could not be saved.');
              if (desksNow.current.current !== project) return [];
              const rows: BlockAttachment[] = saved.value.kept.map((one) => ({
                id: one.id, name: one.name, kind: one.kind, mimeType: one.mimeType, thumb: null,
              }));
              setCanvasAttachments((held) => [...held, ...rows.filter((one) => !held.some((known) => known.id === one.id))]);
              return rows;
            }}
            full={canvasFull}
            onFull={setCanvasFull}
            onWatch={watchLane}
            onReview={openTheReviewQueue}
            learning={canvasLearning}
            canvases={flowsNow.current
              .filter((one) => one.id !== canvasHere.id)
              .map((one) => ({ id: one.id, name: one.name }))}
            onOpenCanvas={(id) => {
              setOpenCanvases((held) => held.includes(id) ? held : [...held, id]);
              setCanvasAt(id);
            }}
            onRenameCanvas={(id, name) => {
              const found = flowsNow.current.find((one) => one.id === id);
              if (found !== undefined) changeFlow({ ...found, name });
            }}
            onDeleteCanvas={forgetCanvas}
          />
          {canvasTrouble === null ? null : (
            <p className="canvas__refused" role="status">
              {canvasTrouble}
            </p>
          )}
        </Suspense>
      ) : null}

      {reviewsOpen && desk !== null ? (
        <Suspense fallback={reviewsOpen ? arriving('Pull requests') : null}>
          <ReviewsView
            repo={repo}
            busy={reviewsBusy}
            onRefresh={refreshRepo}
            onClose={() => setReviewsOpen(false)}
            onReview={startReview}
            onWork={startIssue}
            prDiff={(number) => bridge.prDiff(number, reviewsWhere())}
            prChecks={(number) => bridge.prChecks(number, reviewsWhere())}
            prCheckout={(number) => bridge.prCheckout(number, reviewsWhere())}
            prComments={(number) => bridge.prComments(number, reviewsWhere())}
            prComment={(number, body, path, line) =>
              bridge.prComment(number, body, path, line, reviewsWhere())
            }
            repos={desk.overview?.repos ?? []}
            which={
              (desk.overview?.repos ?? []).find((one) => one.name === reviewsRepo)?.name ??
              (desk.overview?.repos ?? [])[0]?.name ??
              null
            }
            onWhich={(name) => {
              setReviewsRepo(name);
              reviewsRepoNow.current = name;
              refreshRepo();
            }}
          />
        </Suspense>
      ) : null}

      {reviewQueueOpen && desk !== null ? (
        <Suspense fallback={arriving(reviewWords.heading)}>
          <ReviewQueue
            entries={reviewQ}
            chosen={reviewAt}
            diff={reviewDiff}
            busy={reviewBusy}
            onChoose={openReviewEntry}
            onFile={chooseReviewFile}
            onDecide={decideReview}
            onLand={landReview}
            onOpenPr={openReviewPr}
            onRefresh={refreshReviewQueue}
            onClose={() => setReviewQueueOpen(false)}
            onExplain={(file, line) => {
              setReviewQueueOpen(false);
              void wordsAboutChanges().then((words) => {
                const asked = words.explain(file, line);
                void deliver(asked, sizeUp(asked), { lookFirst: false, queue: 'followUp' });
              });
            }}
            onFix={(file, line) => {
              setReviewQueueOpen(false);
              void wordsAboutChanges().then((words) => {
                const asked = words.fix(file, line);
                void deliver(asked, sizeUp(asked), { lookFirst: false, queue: 'followUp' });
              });
            }}
          />
        </Suspense>
      ) : null}

      <Suspense fallback={clashPath === null ? null : arriving('Both sides changed the same lines')}>
        <Conflict
          open={clashPath !== null}
          paths={clashes.paths}
          path={clashPath}
          text={clashText}
          busy={reviewBusy}
          onPath={openClash}
          onSettle={settleClash}
          onAsk={askAboutClash}
          onClose={() => {
            setClashPath(null);
            setClashText(null);
          }}
        />
      </Suspense>

      <Suspense fallback={null}>
        <BrowserPane
          room={pane}
          address={pageAt ?? previewUrl}
          onAddress={(address) => {
            setPageAt(address);
            preview.pointAt(address);
          }}
          onElsewhere={(address) => void bridge.openLink(address)}
          onRoom={movePane}
          onClose={() => movePane('off')}
          watched={watched}
          watching={watchAt !== null}
          onWatch={watchTheBrowser}
          onBounds={movedPage}
        />
      </Suspense>

      {/* Mode three keeps a way back that is one key and always the same key. */}
      {pane === 'whole' ? (
        <button type="button" className="chatpill" onClick={() => movePane('split')}>
          <span className="chatpill__last">{lastSaidIn(desk) ?? 'Back to the conversation'}</span>
          <kbd className="chatpill__key">{keyed("mod+j")}</kbd>
        </button>
      ) : null}

      {helpersAt !== null ? (
        <Suspense fallback={arriving('Helpers')}>
          <HelpersView helpers={helpers} at={helpersAt.at} onClose={() => setHelpersAt(null)} />
        </Suspense>
      ) : null}

      {!overviewed && desk !== null && desk.spent !== null ? (
        <CostMeter
          spent={desk.spent.total}
          corner
          onAPlan={onAPlan}
          {...(ceiling === null ? {} : { limit: ceiling })}
          onDetails={() => void showSplit()}
          onLimit={setLimit}
        />
      ) : null}

      {addonAsk === null ? null : (
        <Suspense fallback={null}>
          <AddonAsk
            request={addonAsk}
            onAnswer={(answer) => {
              const asking = addonAsk;
              setAddonAsk(null);
              void bridge.answerExtension(asking.requestId, answer, {
                project: asking.project,
                ...(asking.conversation === null ? {} : { conversation: asking.conversation }),
              });
            }}
          />
        </Suspense>
      )}

      {worktreeOpen ? (
        <Suspense fallback={null}>
          <NewWorktree
            project={desksNow.current.current}
            onClose={() => setWorktreeOpen(false)}
            onMade={(address) => {
              setWorktreeOpen(false);
              if (address !== null) void swapConversation(address);
            }}
          />
        </Suspense>
      ) : null}

      <Suspense fallback={null}>
        <AddMore
          open={addMore}
          packs={packs}
          vouchedFor={Object.fromEntries(
            packs.filter((one) => one.curated).map((one) => [one.id, one.summary]),
          )}
          busy={packBusy}
          warning={SOMEBODY_ELSES}
          capabilities={addonSays}
          addonProcesses={addonsRunning}
          onClose={() => setAddMore(false)}
          /* The vouched-for tools — a real browser among them — with whichever
             this project already has marked as connected. Without these the
             whole shelf never drew, so the one-press way to give the agent a
             browser was invisible. */
          reaches={(connected?.tools ?? []).map((one) => one.name)}
          onConnect={(id) => {
            setPackBusy(id);
            const now = connected?.tools ?? [];
            void import("./agent/pi/reach").then(({ REACHABLE, asServer }) => {
              const wanted = REACHABLE.find((one) => one.id === id);
              if (wanted === undefined) return;
              return bridge
                .connectedSave(
                  [...now.filter((one) => one.name !== id), asServer(wanted)],
                  openProject === null ? {} : { project: openProject },
                )
                .then((answer) => {
                  if (answer.ok) setConnected(answer.value);
                  else troubleHere(answer.trouble);
                })
                .finally(() => setPackBusy(null));
            });
          }}
          onDisconnect={(id) => {
            setPackBusy(id);
            const now = connected?.tools ?? [];
            void bridge
              .connectedSave(
                now.filter((one) => one.name !== id),
                openProject === null ? {} : { project: openProject },
              )
              .then((answer) => {
                if (answer.ok) setConnected(answer.value);
                else troubleHere(answer.trouble);
              })
              .finally(() => setPackBusy(null));
          }}
          onSearch={(term) => {
            void bridge.packages(term).then((answer) => {
              if (answer.ok) setPacks(answer.value);
            });
          }}
          onAdd={(id) => {
            setPackBusy(id);
            setStoppedSays(null);
            void bridge
              .addPackage(id)
              .then((answer) => {
                if (answer.ok) setPacks(answer.value);
                else troubleHere(answer.trouble);
              })
              .finally(() => setPackBusy(null));
          }}
          onRemove={(id) => {
            setPackBusy(id);
            setStoppedSays(null);
            void bridge
              .removePackage(id)
              .then((answer) => {
                if (answer.ok) setPacks(answer.value);
              })
              .finally(() => setPackBusy(null));
          }}
          /* Stopping is the shelf's own answer, in the shelf's own words: what
             a stopped install left on disk is only knowable once it is over. */
          onStop={() => {
            void bridge.stopPackage().then((answer) => {
              if (!answer.ok) {
                troubleHere(answer.trouble);
                return;
              }
              if (answer.value.packs !== undefined) setPacks(answer.value.packs);
              setStoppedSays(answer.value.says);
            });
          }}
          {...(addonStopping === null ? {} : { stopping: addonStopping })}
          stoppedSays={stoppedSays}
          here={extensionsHere}
          {...(addonSetup === null ? {} : { setup: addonSetup })}
          carried={carried}
          onTrustCarried={trustCarried}
        />
      </Suspense>

      <Suspense fallback={null}>
        <ConnectModal
          open={connectOpen}
          state={connection}
          step={connectStep}
          busy={connectBusy}
          failure={connectFailure}
          discovered={discovered}
          importing={importing}
          onClose={closeConnect}
          onConnect={(providerId, method) => startConnect(providerId, method)}
          onAnswer={answerConnect}
          onCancel={cancelConnect}
          onImport={importAccount}
          onSelect={selectModel}
          onDisconnect={disconnect}
          onOpen={(url) => void bridge.openLink(url)}
          onRefresh={() => refreshConnection(true)}
        />
      </Suspense>

      {covering ? COVER : null}
    </main>
  );
}

/* -------------------------------------------------------------------------- */
/* One turn, drawn                                                             */
/* -------------------------------------------------------------------------- */

/** A step's own words on one feed line: what it was asked until it has said
 *  something, and then what it said. Read from whichever end of the text means
 *  something — see `opening`. */
